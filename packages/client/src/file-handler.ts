import type { Socket } from "socket.io-client";
import {
	Events,
	FileErrorCode,
	parseFileJobPayload,
	type JobDone,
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
import {
	getSharedFsHelperClient,
	shouldUsePrivilegedHelper,
} from "./fs-helper-client.js";

export { resolveSafePath };

const activeFileJobs = new Set<string>();

/** 正在执行的轻量文件 Job id 快照（供心跳与租约对账合并）。 */
export function getActiveFileJobIds(): string[] {
	return [...activeFileJobs];
}

function emitDone(
	socket: Socket,
	jobId: string,
	type: string,
	result: Record<string, unknown>,
) {
	socket.emit(Events.JOB_DONE, { jobId, type, result } satisfies JobDone);
}

function emitError(
	socket: Socket,
	jobId: string,
	type: string,
	code: string,
	message: string,
) {
	socket.emit(Events.JOB_DONE, {
		jobId,
		type,
		error: { code, message },
	} satisfies JobDone);
}

/** 处理轻量文件操作（按需自动经 Linux `--fs-helper` 提权或进程内执行）。 */
export async function handleFileOp(
	job: {
		jobId: string;
		type: string;
		payload: Record<string, unknown>;
		timeout?: number;
	},
	socket: Socket,
) {
	const { jobId, type } = job;
	activeFileJobs.add(jobId);

	try {
		let payload: Record<string, unknown>;
		try {
			payload = parseFileJobPayload(type, job.payload ?? {}, "dispatch");
		} catch (err) {
			emitError(
				socket,
				jobId,
				type,
				FileErrorCode.IO_ERROR,
				err instanceof Error ? err.message : String(err),
			);
			return;
		}

		const useHelper = shouldUsePrivilegedHelper();
		const helper = useHelper ? getSharedFsHelperClient() : null;
		const executionContext = useHelper ? undefined : getCurrentExecutionContext();

		let result: unknown;
		switch (type) {
			case "file.roots": {
				result = helper
					? await helper.call("roots")
					: await discoverRootsInfo(executionContext);
				break;
			}
			case "file.list": {
				result = helper
					? await helper.call("list", {
							rootDir: payload.rootDir,
							path: payload.path,
						})
					: await listFiles(
							payload.rootDir as string,
							payload.path as string,
							executionContext,
						);
				break;
			}
			case "file.stat": {
				result = helper
					? await helper.call("stat", {
							rootDir: payload.rootDir,
							path: payload.path,
						})
					: await statFile(
							payload.rootDir as string,
							payload.path as string,
							executionContext,
						);
				break;
			}
			case "file.readText": {
				result = helper
					? await helper.call("readText", {
							rootDir: payload.rootDir,
							path: payload.path,
							...(payload.maxBytes !== undefined
								? { maxBytes: payload.maxBytes }
								: {}),
						})
					: await readTextFile(
							payload.rootDir as string,
							payload.path as string,
							typeof payload.maxBytes === "number"
								? payload.maxBytes
								: undefined,
							executionContext,
						);
				break;
			}
			case "file.readRange": {
				result = helper
					? await helper.call("readRange", {
							rootDir: payload.rootDir,
							path: payload.path,
							...(payload.offset !== undefined
								? { offset: payload.offset }
								: {}),
							...(payload.length !== undefined
								? { length: payload.length }
								: {}),
							...(payload.fromEnd !== undefined
								? { fromEnd: payload.fromEnd }
								: {}),
						})
					: await readRangeFile(
							payload.rootDir as string,
							payload.path as string,
							{
								offset:
									typeof payload.offset === "number"
										? payload.offset
										: undefined,
								length:
									typeof payload.length === "number"
										? payload.length
										: undefined,
								fromEnd:
									typeof payload.fromEnd === "boolean"
										? payload.fromEnd
										: undefined,
							},
							executionContext,
						);
				break;
			}
			case "file.writeText": {
				result = helper
					? await helper.call("writeText", {
							rootDir: payload.rootDir,
							path: payload.path,
							content: payload.content,
							...(payload.expectedMtimeMs !== undefined
								? { expectedMtimeMs: payload.expectedMtimeMs }
								: {}),
							...(payload.force !== undefined ? { force: payload.force } : {}),
							...(payload.createOnly !== undefined
								? { createOnly: payload.createOnly }
								: {}),
						})
					: await writeTextFile(
							payload.rootDir as string,
							payload.path as string,
							{
								content: payload.content as string,
								expectedMtimeMs:
									typeof payload.expectedMtimeMs === "number"
										? payload.expectedMtimeMs
										: undefined,
								force: payload.force === true,
								createOnly: payload.createOnly === true,
							},
							executionContext,
						);
				break;
			}
			case "file.mkdir": {
				result = helper
					? await helper.call("mkdir", {
							rootDir: payload.rootDir,
							path: payload.path,
						})
					: await mkdirFile(
							payload.rootDir as string,
							payload.path as string,
							executionContext,
						);
				break;
			}
			case "file.delete": {
				result = helper
					? await helper.call("delete", {
							rootDir: payload.rootDir,
							path: payload.path,
							recursive: payload.recursive === true,
						})
					: await deleteFile(
							payload.rootDir as string,
							payload.path as string,
							payload.recursive === true,
							executionContext,
						);
				break;
			}
			case "file.move": {
				result = helper
					? await helper.call("move", {
							rootDir: payload.rootDir,
							source: payload.source,
							destination: payload.destination,
							overwrite: payload.overwrite === true,
						})
					: await moveFile(
							payload.rootDir as string,
							payload.source as string,
							payload.destination as string,
							payload.overwrite === true,
							executionContext,
						);
				break;
			}
			default:
				throw new Error(`Unknown file op: ${type}`);
		}

		emitDone(socket, jobId, type, result as Record<string, unknown>);
	} catch (err) {
		const mapped = mapFsError(err);
		emitError(socket, jobId, type, mapped.code, mapped.message);
	} finally {
		activeFileJobs.delete(jobId);
	}
}
