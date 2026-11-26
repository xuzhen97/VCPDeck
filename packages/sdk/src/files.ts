import {
	FILE_TEXT_MAX_BYTES,
	type FileChangeResult,
	type FileExportPurpose,
	type FileExportSession,
	type FileListResult,
	type FileReadRangePayload,
	type FileReadRangeResult,
	type FileReadTextResult,
	type FileRootsResult,
	type FileStatResult,
	type FileTransferResult,
	type FileUploadSession,
	type FileUploadSessionCreate,
	type JobCreate,
	type JobCreateResult,
} from "@vcpdeck/shared";
import type { createJobsApi } from "./jobs.js";
import type { VcpDeckClient } from "./client.js";

type JobsApi = ReturnType<typeof createJobsApi>;

const FAST_FILE_POLL_DELAYS = [80, 150, 300, 600, 1000, 2000] as const;

/** 创建远程文件 Job API。 */
export function createFilesApi(
	client: Pick<VcpDeckClient, "request">,
	jobs: Pick<JobsApi, "create" | "wait">,
) {
	async function run<T>(
		input: JobCreate,
		signal?: AbortSignal,
		fast = true,
	): Promise<T> {
		const created = await jobs.create(input, signal);
		const job = await jobs.wait(created.jobId, {
			signal,
			...(fast ? { delays: FAST_FILE_POLL_DELAYS } : {}),
		});
		if (job.status !== "done") throw job;
		return job.result as T;
	}

	return {
		createUploadSession: (
			input: FileUploadSessionCreate,
			signal?: AbortSignal,
		) =>
			client.request<FileUploadSession>(
				"POST",
				"/api/files/upload-sessions",
				input,
				signal,
			),
		completeUpload: (
			jobId: string,
			body: { uploadedBytes: number },
			signal?: AbortSignal,
		) =>
			client.request<JobCreateResult>(
				"POST",
				`/api/files/upload-sessions/${encodeURIComponent(jobId)}/complete`,
				body,
				signal,
			),
		/** 导出直传会话协商（Client stat 文件后调用） */
		createExportSession: (jobId: string, size: number, signal?: AbortSignal) =>
			client.request<FileExportSession>(
				"POST",
				"/api/files/export-sessions",
				{ jobId, size },
				signal,
			),
		/** 完成导出直传，返回真实 storage key */
		completeExportUpload: (
			jobId: string,
			uploadedBytes: number,
			signal?: AbortSignal,
		) =>
			client.request<{ key: string }>(
				"POST",
				`/api/files/export-sessions/${encodeURIComponent(jobId)}/complete`,
				{ uploadedBytes },
				signal,
			),
		/** 续期直传会话指定分片的上传 URL */
		refreshUploadPartUrls: (
			jobId: string,
			partNumbers: number[],
			signal?: AbortSignal,
		) =>
			client.request<Array<{ partNumber: number; url: string }>>(
				"POST",
				`/api/files/upload-sessions/${encodeURIComponent(jobId)}/part-urls`,
				{ partNumbers },
				signal,
			),
		/** 直传分片进度上报（节流由调用方控制） */
		updateUploadProgress: (
			jobId: string,
			loaded: number,
			signal?: AbortSignal,
		) =>
			client.request<void>(
				"POST",
				`/api/files/upload-sessions/${encodeURIComponent(jobId)}/progress`,
				{ loaded },
				signal,
			),
		roots: async (clientId: string, signal?: AbortSignal) =>
			(
				await run<FileRootsResult>(
					{ clientId, type: "file.roots", payload: {} },
					signal,
				)
			).roots,
		/** 获取根目录列表、常用快捷入口与 Client 真实执行身份摘要。 */
		rootsInfo: (clientId: string, signal?: AbortSignal) =>
			run<FileRootsResult>(
				{ clientId, type: "file.roots", payload: {} },
				signal,
			),
		list: (
			clientId: string,
			rootDir: string,
			path: string,
			signal?: AbortSignal,
		) =>
			run<FileListResult>(
				{ clientId, type: "file.list", payload: { rootDir, path } },
				signal,
			),
		stat: (
			clientId: string,
			rootDir: string,
			path: string,
			signal?: AbortSignal,
		) =>
			run<FileStatResult>(
				{ clientId, type: "file.stat", payload: { rootDir, path } },
				signal,
			),
		readText: (
			clientId: string,
			rootDir: string,
			path: string,
			maxBytes = FILE_TEXT_MAX_BYTES,
			signal?: AbortSignal,
		) =>
			run<FileReadTextResult>(
				{
					clientId,
					type: "file.readText",
					payload: { rootDir, path, maxBytes },
				},
				signal,
			),
		/** 分段/尾查只读接口，用于大日志文件秒开与翻页。 */
		readRange: (
			clientId: string,
			payload: FileReadRangePayload,
			signal?: AbortSignal,
		) =>
			run<FileReadRangeResult>(
				{
					clientId,
					type: "file.readRange",
					payload: { ...payload },
				},
				signal,
			),
		writeText: (
			clientId: string,
			payload: {
				rootDir: string;
				path: string;
				content: string;
				expectedMtimeMs?: number;
				force?: boolean;
				createOnly?: boolean;
			},
			signal?: AbortSignal,
		) =>
			run<FileChangeResult>(
				{ clientId, type: "file.writeText", payload },
				signal,
			),
		/** 创建新文件（若目标已存在则返回 PATH_CONFLICT）。 */
		createFile: (
			clientId: string,
			payload: { rootDir: string; path: string; content?: string },
			signal?: AbortSignal,
		) =>
			run<FileChangeResult>(
				{
					clientId,
					type: "file.writeText",
					payload: {
						rootDir: payload.rootDir,
						path: payload.path,
						content: payload.content ?? "",
						createOnly: true,
					},
				},
				signal,
			),
		mkdir: (
			clientId: string,
			payload: { rootDir: string; path: string },
			signal?: AbortSignal,
		) =>
			run<FileChangeResult>({ clientId, type: "file.mkdir", payload }, signal),
		delete: (
			clientId: string,
			payload: { rootDir: string; path: string; recursive?: boolean },
			signal?: AbortSignal,
		) =>
			run<FileChangeResult>({ clientId, type: "file.delete", payload }, signal),
		move: (
			clientId: string,
			payload: {
				rootDir: string;
				source: string;
				destination: string;
				overwrite?: boolean;
			},
			signal?: AbortSignal,
		) =>
			run<FileChangeResult>({ clientId, type: "file.move", payload }, signal),
		export: (
			clientId: string,
			payload: { rootDir: string; path: string; purpose?: FileExportPurpose },
			signal?: AbortSignal,
		) =>
			run<FileTransferResult>(
				{ clientId, type: "file.export", payload },
				signal,
				false,
			),
		import: (
			clientId: string,
			payload: {
				rootDir: string;
				targetPath: string;
				fileId: string;
				overwrite?: boolean;
			},
			signal?: AbortSignal,
		) =>
			run<{ path: string; size: number; sha256: string }>(
				{ clientId, type: "file.import", payload },
				signal,
				false,
			),
	};
}
