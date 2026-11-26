import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { platform } from "node:os";
import { createInterface } from "node:readline";
import { FileErrorCode } from "@vcpdeck/shared";
import { hasNonInteractiveSudo, needsEscalation } from "./privileged-command.js";

export interface HelperSpawnSpec {
	command: string;
	args: string[];
}

export interface FsHelperClientOptions {
	spawnSpec?: () => HelperSpawnSpec;
	requestTimeoutMs?: number;
}

interface PendingCall {
	resolve: (value: unknown) => void;
	reject: (reason: unknown) => void;
	timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

let cachedSudoAvailable: boolean | null = null;

/** 重置 sudo 探测缓存（仅用于单元测试）。 */
export function resetPrivilegedHelperCache(): void {
	cachedSudoAvailable = null;
}

/**
 * 判定当前 Client 是否应通过 Linux `sudo -n --fs-helper` 执行文件操作。
 * 仅在 Linux 非 root（`uid !== 0`）且免密 sudo 可用时返回 true。
 */
export function shouldUsePrivilegedHelper(
	env: {
		needsEscalation?: () => boolean;
		hasNonInteractiveSudo?: () => boolean;
	} = {},
): boolean {
	if (!env.needsEscalation && platform() !== "linux") return false;
	const need = env.needsEscalation ? env.needsEscalation() : needsEscalation();
	if (!need) return false;
	if (env.hasNonInteractiveSudo) {
		return env.hasNonInteractiveSudo();
	}
	if (cachedSudoAvailable === null) {
		cachedSudoAvailable = hasNonInteractiveSudo();
	}
	return cachedSudoAvailable;
}

function defaultSpawnSpec(): HelperSpawnSpec {
	const entryScript = process.argv[1];
	if (!entryScript) {
		throw new Error("Missing client entrypoint script path for fs-helper");
	}
	return {
		command: "sudo",
		args: ["-n", process.execPath, entryScript, "--fs-helper"],
	};
}

/**
 * 管理单个 `--fs-helper` 特权子进程的懒启动、NDJSON 请求关联与优雅销毁。
 */
export class FsHelperClient {
	private child: ChildProcessWithoutNullStreams | null = null;
	private nextId = 1;
	private readonly pending = new Map<number, PendingCall>();
	private readonly spawnSpec: () => HelperSpawnSpec;
	private readonly requestTimeoutMs: number;

	constructor(options: FsHelperClientOptions = {}) {
		this.spawnSpec = options.spawnSpec ?? defaultSpawnSpec;
		this.requestTimeoutMs =
			options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
	}

	private ensureChild(): ChildProcessWithoutNullStreams {
		if (this.child && !this.child.killed && this.child.exitCode === null) {
			return this.child;
		}
		const spec = this.spawnSpec();
		const child = spawn(spec.command, spec.args, {
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		this.child = child;

		const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
		rl.on("line", (line) => {
			const trimmed = line.trim();
			if (!trimmed) return;
			let frame: {
				id?: number;
				ok?: boolean;
				result?: unknown;
				error?: { code?: string; message?: string };
			};
			try {
				frame = JSON.parse(trimmed);
			} catch {
				return;
			}
			if (typeof frame.id !== "number") return;
			const call = this.pending.get(frame.id);
			if (!call) return;
			this.pending.delete(frame.id);
			clearTimeout(call.timer);
			if (frame.ok) {
				call.resolve(frame.result);
			} else {
				call.reject({
					code: frame.error?.code || FileErrorCode.IO_ERROR,
					message: frame.error?.message || "fs-helper operation failed",
				});
			}
		});

		const failAllPending = (reason: string) => {
			if (this.child === child) {
				this.child = null;
			}
			for (const [id, call] of this.pending.entries()) {
				this.pending.delete(id);
				clearTimeout(call.timer);
				call.reject({
					code: FileErrorCode.IO_ERROR,
					message: reason,
				});
			}
		};

		child.on("error", (err) => {
			failAllPending(`fs-helper 启动失败: ${err.message}`);
		});
		child.on("exit", (code, signal) => {
			failAllPending(
				`fs-helper 已退出 (code=${code ?? "null"}, signal=${signal ?? "null"})`,
			);
		});
		return child;
	}

	/** 向特权子进程发送单条操作请求。 */
	call<T>(op: string, payload: Record<string, unknown> = {}): Promise<T> {
		const child = this.ensureChild();
		const id = this.nextId++;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject({
					code: FileErrorCode.IO_ERROR,
					message: `fs-helper 请求超时: ${op}`,
				});
			}, this.requestTimeoutMs);
			(timer as { unref?: () => void }).unref?.();

			this.pending.set(id, {
				resolve: (v) => resolve(v as T),
				reject,
				timer,
			});
			child.stdin.write(`${JSON.stringify({ id, op, payload })}\n`, (err) => {
				if (err) {
					const call = this.pending.get(id);
					if (call) {
						this.pending.delete(id);
						clearTimeout(call.timer);
						call.reject({
							code: FileErrorCode.IO_ERROR,
							message: `fs-helper 写入失败: ${err.message}`,
						});
					}
				}
			});
		});
	}

	/** 优雅停止特权子进程并等待退出（超时强杀）。 */
	async shutdown(): Promise<void> {
		const child = this.child;
		if (!child || child.exitCode !== null) {
			this.child = null;
			return;
		}
		this.child = null;
		await new Promise<void>((resolveDone) => {
			let settled = false;
			const finish = () => {
				if (settled) return;
				settled = true;
				clearTimeout(forceTimer);
				resolveDone();
			};
			const forceTimer = setTimeout(() => {
				try {
					child.kill("SIGKILL");
				} catch {
					// 忽略
				}
				finish();
			}, 2_000);
			child.once("exit", finish);
			try {
				child.stdin.end();
			} catch {
				try {
					child.kill("SIGTERM");
				} catch {
					finish();
				}
			}
		});
	}
}

let sharedHelperClient: FsHelperClient | null = null;

/** 获取全局共享的特权文件 helper 客户端实例。 */
export function getSharedFsHelperClient(): FsHelperClient {
	if (!sharedHelperClient) {
		sharedHelperClient = new FsHelperClient();
	}
	return sharedHelperClient;
}

/** 停机与自更新前销毁共享的特权文件 helper 子进程。 */
export async function shutdownFsHelper(): Promise<void> {
	if (!sharedHelperClient) return;
	await sharedHelperClient.shutdown();
}
