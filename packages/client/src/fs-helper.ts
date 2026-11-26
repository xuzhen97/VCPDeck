import { createInterface } from "node:readline";
import { createWriteStream, type WriteStream } from "node:fs";
import { open, rename, stat, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
	FILE_PREVIEW_MAX_BYTES,
	FileErrorCode,
	type FileExecutionContext,
} from "@vcpdeck/shared";
import {
	deleteFile,
	discoverRootsInfo,
	getCurrentExecutionContext,
	listFiles,
	mapFsError,
	mkdirFile,
	moveFile,
	readRangeFile,
	readTextFile,
	resolveSafePath,
	statFile,
	writeTextFile,
} from "./fs-ops.js";

interface HelperRequest {
	id: number;
	op: string;
	payload?: Record<string, unknown>;
}

interface ImportSession {
	tmpPath: string;
	targetPath: string;
	stream: WriteStream;
	written: number;
}

const DEFAULT_IDLE_TIMEOUT_MS = 60_000;

function writeFrame(frame: Record<string, unknown>): void {
	process.stdout.write(`${JSON.stringify(frame)}\n`);
}

function resolveIdleMs(): number {
	const raw = Number(process.env.VCPDECK_FS_HELPER_IDLE_MS);
	return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_IDLE_TIMEOUT_MS;
}

/**
 * `--fs-helper` 特权文件操作子进程主入口（ADR-0066）。
 *
 * 通过 stdin/stdout NDJSON 帧协议执行文件与流式导入导出操作，
 * 绝不执行 Shell 拼装，空闲超时或父进程断开后自动退出并清理临时文件。
 */
export async function runFsHelperMain(): Promise<void> {
	const executionContext: FileExecutionContext =
		getCurrentExecutionContext("sudo-helper");
	const importSessions = new Map<string, ImportSession>();
	const idleMs = resolveIdleMs();
	let idleTimer: ReturnType<typeof setTimeout> | null = null;
	let shuttingDown = false;

	const cleanupImportSessions = async (): Promise<void> => {
		const sessions = [...importSessions.values()];
		importSessions.clear();
		await Promise.allSettled(
			sessions.map(async (session) => {
				try {
					session.stream.destroy();
				} catch {
					// 忽略流销毁异常
				}
				await unlink(session.tmpPath).catch(() => {});
			}),
		);
	};

	const resetIdleTimer = (): void => {
		if (idleTimer) clearTimeout(idleTimer);
		if (shuttingDown) return;
		idleTimer = setTimeout(() => {
			if (importSessions.size > 0) {
				resetIdleTimer();
				return;
			}
			void shutdown(0);
		}, idleMs);
		(idleTimer as { unref?: () => void }).unref?.();
	};

	const shutdown = async (code: number): Promise<void> => {
		if (shuttingDown) return;
		shuttingDown = true;
		if (idleTimer) {
			clearTimeout(idleTimer);
			idleTimer = null;
		}
		await cleanupImportSessions();
		process.exit(code);
	};

	const handleRequest = async (
		req: HelperRequest,
	): Promise<unknown> => {
		const p = req.payload ?? {};
		switch (req.op) {
			case "ping":
				return { executionContext };
			case "roots":
				return await discoverRootsInfo(executionContext);
			case "list":
				return await listFiles(
					p.rootDir as string,
					p.path as string,
					executionContext,
				);
			case "stat":
				return await statFile(
					p.rootDir as string,
					p.path as string,
					executionContext,
				);
			case "readText":
				return await readTextFile(
					p.rootDir as string,
					p.path as string,
					typeof p.maxBytes === "number" ? p.maxBytes : undefined,
					executionContext,
				);
			case "readRange":
				return await readRangeFile(
					p.rootDir as string,
					p.path as string,
					{
						offset: typeof p.offset === "number" ? p.offset : undefined,
						length: typeof p.length === "number" ? p.length : undefined,
						fromEnd: typeof p.fromEnd === "boolean" ? p.fromEnd : undefined,
					},
					executionContext,
				);
			case "writeText":
				return await writeTextFile(
					p.rootDir as string,
					p.path as string,
					{
						content: p.content as string,
						expectedMtimeMs:
							typeof p.expectedMtimeMs === "number"
								? p.expectedMtimeMs
								: undefined,
						force: p.force === true,
						createOnly: p.createOnly === true,
					},
					executionContext,
				);
			case "mkdir":
				return await mkdirFile(
					p.rootDir as string,
					p.path as string,
					executionContext,
				);
			case "delete":
				return await deleteFile(
					p.rootDir as string,
					p.path as string,
					p.recursive === true,
					executionContext,
				);
			case "move":
				return await moveFile(
					p.rootDir as string,
					p.source as string,
					p.destination as string,
					p.overwrite === true,
					executionContext,
				);
			case "exportStat": {
				const safePath = await resolveSafePath(
					p.rootDir as string,
					p.path as string,
				);
				const st = await stat(safePath);
				if (!st.isFile()) {
					throw {
						code: FileErrorCode.UNSUPPORTED_FILE_TYPE,
						message: "仅支持导出普通文件",
					};
				}
				if (
					p.purpose === "preview" &&
					st.size > FILE_PREVIEW_MAX_BYTES
				) {
					throw {
						code: FileErrorCode.SIZE_EXCEEDED,
						message: `预览文件超过上限 (${FILE_PREVIEW_MAX_BYTES} bytes)`,
					};
				}
				return { safePath, size: st.size };
			}
			case "readChunk": {
				const safePath = await resolveSafePath(
					p.rootDir as string,
					p.path as string,
				);
				const offset = Number(p.offset ?? 0);
				const length = Math.min(Number(p.length ?? 262144), 1024 * 1024);
				const buf = Buffer.allocUnsafe(length);
				const fh = await open(safePath, "r");
				let bytesRead = 0;
				try {
					const res = await fh.read(buf, 0, length, offset);
					bytesRead = res.bytesRead;
				} finally {
					await fh.close();
				}
				return {
					dataBase64: buf.subarray(0, bytesRead).toString("base64"),
					bytesRead,
				};
			}
			case "importBegin": {
				const targetPath = await resolveSafePath(
					p.rootDir as string,
					p.targetPath as string,
					{ allowRoot: false },
				);
				const tmpPath = `${targetPath}.vcpdeck-tmp-${randomUUID()}`;
				const sessionId = randomUUID();
				const stream = createWriteStream(tmpPath);
				await new Promise<void>((resolveReady, rejectReady) => {
					stream.once("open", () => resolveReady());
					stream.once("error", rejectReady);
				});
				importSessions.set(sessionId, {
					tmpPath,
					targetPath,
					stream,
					written: 0,
				});
				return { sessionId };
			}
			case "importChunk": {
				const session = importSessions.get(p.sessionId as string);
				if (!session) {
					throw { code: FileErrorCode.IO_ERROR, message: "Import session not found" };
				}
				const chunk = Buffer.from(p.dataBase64 as string, "base64");
				session.written += chunk.length;
				await new Promise<void>((resolveWrite, rejectWrite) => {
					const canContinue = session.stream.write(chunk, (err) => {
						if (err) rejectWrite(err);
						else if (!canContinue) return;
						else resolveWrite();
					});
					if (!canContinue) {
						session.stream.once("drain", resolveWrite);
					}
				});
				return { written: session.written };
			}
			case "importCommit": {
				const sessionId = p.sessionId as string;
				const session = importSessions.get(sessionId);
				if (!session) {
					throw { code: FileErrorCode.IO_ERROR, message: "Import session not found" };
				}
				importSessions.delete(sessionId);
				await new Promise<void>((resolveEnd, rejectEnd) => {
					session.stream.once("error", rejectEnd);
					session.stream.end(() => resolveEnd());
				});
				const expectedSize = Number(p.expectedSize ?? 0);
				if (session.written !== expectedSize) {
					await unlink(session.tmpPath).catch(() => {});
					throw {
						code: FileErrorCode.IO_ERROR,
						message: `Size mismatch: expected ${expectedSize}, got ${session.written}`,
					};
				}
				const overwrite = p.overwrite === true;
				const existing = await stat(session.targetPath).catch(() => null);
				if (existing?.isDirectory() || (existing && !overwrite)) {
					await unlink(session.tmpPath).catch(() => {});
					throw {
						code: FileErrorCode.PATH_CONFLICT,
						message: "Destination exists; set overwrite=true",
					};
				}
				if (existing && overwrite) {
					await unlink(session.targetPath);
				}
				await rename(session.tmpPath, session.targetPath);
				return { path: session.targetPath, size: session.written };
			}
			case "importAbort": {
				const sessionId = p.sessionId as string;
				const session = importSessions.get(sessionId);
				if (session) {
					importSessions.delete(sessionId);
					try {
						session.stream.destroy();
					} catch {
						// 忽略
					}
					await unlink(session.tmpPath).catch(() => {});
				}
				return { ok: true };
			}
			default:
				throw {
					code: FileErrorCode.IO_ERROR,
					message: `Unknown helper op: ${req.op}`,
				};
		}
	};

	const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
	resetIdleTimer();

	rl.on("line", (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;
		resetIdleTimer();
		let req: HelperRequest;
		try {
			req = JSON.parse(trimmed) as HelperRequest;
		} catch {
			return;
		}
		void handleRequest(req)
			.then((result) => {
				writeFrame({ id: req.id, ok: true, result });
			})
			.catch((err) => {
				writeFrame({ id: req.id, ok: false, error: mapFsError(err) });
			});
	});

	rl.on("close", () => {
		void shutdown(0);
	});
	process.on("SIGINT", () => {
		void shutdown(0);
	});
	process.on("SIGTERM", () => {
		void shutdown(0);
	});
}
