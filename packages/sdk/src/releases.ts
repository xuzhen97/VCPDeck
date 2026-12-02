import type {
	PaginatedResult,
	ReleaseCleanupPreview,
	ReleaseCleanupRunResult,
	ReleaseInfo,
	ReleasePlatform,
	ReleaseScope,
	ReleaseUploadCreateInput,
	ReleaseUploadPart,
	ReleaseUploadSession,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 服务端状态信息（GET /api/status） */
export interface ServerStatus {
	serverVersion: string;
	activeRelease: ReleaseInfo | null;
}

/** Release archive 上传参数；调用方负责计算 SHA-256。 */
export interface ReleaseUploadInput {
	version: string;
	platform: ReleasePlatform;
	sha256: string;
	archive: BodyInit;
	notes?: string;
	scope?: ReleaseScope;
	contentType?: string;
	/** Node.js Readable 等流式 body 需要设置为 half。 */
	duplex?: "half";
}

/** 创建发版 REST API。 */
export function createReleasesApi(
	client: Pick<VcpDeckClient, "request" | "requestRaw">,
) {
	return {
		list: (
			options?: { page?: number; pageSize?: number },
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options?.page) params.set("page", String(options.page));
			if (options?.pageSize) params.set("pageSize", String(options.pageSize));
			const qs = params.toString();
			return client.request<PaginatedResult<ReleaseInfo>>(
				"GET",
				`/api/releases${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
		/** 人工强制重试某个客户端的补更；永久失败会被服务端拒绝。 */
		retryClient: (
			version: string,
			clientId: string,
			signal?: AbortSignal,
		) =>
			client.request<{ version: string; clientId: string; state: string }>(
				"POST",
				`/api/releases/${encodeURIComponent(version)}/clients/${encodeURIComponent(clientId)}/retry`,
				undefined,
				signal,
			),
		createUploadSession: (
			input: ReleaseUploadCreateInput,
			signal?: AbortSignal,
		) =>
			client.request<ReleaseUploadSession>(
				"POST",
				"/api/releases/uploads",
				input,
				signal,
			),
		refreshUploadParts: (
			sessionId: string,
			partNumbers: number[],
			signal?: AbortSignal,
		) =>
			client.request<{ parts: ReleaseUploadPart[] }>(
				"POST",
				`/api/releases/uploads/${encodeURIComponent(sessionId)}/parts`,
				{ partNumbers },
				signal,
			),
		completeUploadSession: (
			sessionId: string,
			uploadedBytes: number,
			signal?: AbortSignal,
		) =>
			client.request<{ release: ReleaseInfo }>(
				"POST",
				`/api/releases/uploads/${encodeURIComponent(sessionId)}/complete`,
				{ uploadedBytes },
				signal,
			),
		/** Local 后端及旧 Server 引导使用的 legacy raw 上传。 */
		upload: async (input: ReleaseUploadInput, signal?: AbortSignal) => {
			const params = new URLSearchParams({
				version: input.version,
				platform: input.platform,
				sha256: input.sha256,
			});
			if (input.notes) params.set("notes", input.notes);
			if (input.scope) params.set("scope", input.scope);
			const result = await client.requestRaw<{ release: ReleaseInfo }>(
				"POST",
				`/api/releases/upload?${params.toString()}`,
				{
					body: input.archive,
					headers: {
						"Content-Type": input.contentType ?? "application/zip",
					},
					signal,
					duplex: input.duplex,
				},
			);
			return result.data;
		},
		cleanupPreview: (signal?: AbortSignal) =>
			client.request<ReleaseCleanupPreview>(
				"GET",
				"/api/releases/cleanup/preview",
				undefined,
				signal,
			),
		cleanupRun: (signal?: AbortSignal) =>
			client.request<ReleaseCleanupRunResult>(
				"POST",
				"/api/releases/cleanup/run",
				undefined,
				signal,
			),
		status: (signal?: AbortSignal) =>
			client.request<ServerStatus>("GET", "/api/status", undefined, signal),
	};
}
