import type {
	BatchDeleteStorageResourcesRequest,
	BatchDeleteStorageResourcesResult,
	BatchUpdateStorageResourcesRequest,
	BatchUpdateStorageResourcesResult,
	PaginatedResult,
	StorageGcRunRequest,
	StorageGcRunResult,
	StorageGcPreview,
	StorageReleaseArchivesSummary,
	StorageResourceDetail,
	StorageResourceItem,
	StorageResourceListQuery,
	StorageResourceUploadResult,
	StorageStatsSummary,
	UpdateStorageResourceRequest,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** Storage 可用后端。 */
export type StorageBackendKind = "local" | "alibaba";

/** 当前激活 Storage 后端的安全摘要。 */
export interface StorageBackendStatus {
	kind: StorageBackendKind;
	updatedAt: string | null;
}

/** Storage 签名 URL。 */
export interface StorageToken {
	url: string;
	expiresAt: number;
}

/** Storage 上传 URL 请求。 */
export interface StorageUploadTokenRequest {
	jobId: string;
	clientId: string;
	filename: string;
	size: number;
	mimeType?: string;
	ttlSeconds?: number;
}

/** 手动上传资源参数。 */
export interface StorageResourceUploadInput {
	filename: string;
	body: BodyInit;
	mimeType?: string;
	namespace?: string;
	purpose?: string;
	tags?: string[];
	note?: string;
	pinned?: boolean;
	ttlSeconds?: number;
	clientId?: string;
	/** Node.js 流式 body 必须声明为 half。 */
	duplex?: "half";
}

/** 创建 Storage API；有意不暴露原始配置读取。 */
export function createStorageApi(
	client: Pick<VcpDeckClient, "request"> &
		Partial<Pick<VcpDeckClient, "requestRaw" | "requestBinary">>,
) {
	return {
		getBackendConfig: (signal?: AbortSignal) =>
			client.request<StorageBackendStatus>(
				"GET",
				"/api/storage/config",
				undefined,
				signal,
			),
		createUploadToken: (
			input: StorageUploadTokenRequest,
			signal?: AbortSignal,
		) =>
			client.request<StorageToken>(
				"POST",
				"/api/storage/upload-token",
				input,
				signal,
			),
		/** 构造受鉴权的稳定下载地址；不提前签发临时 URL。 */
		downloadUrl: (key: string) =>
			`/api/storage/download-redirect/${encodeURIComponent(key)}`,
		/** 构造受鉴权的安全内联预览地址。 */
		previewUrl: (key: string) =>
			`/api/storage/preview/${encodeURIComponent(key)}`,
		createDownloadToken: (
			input: { key: string; ttlSeconds?: number },
			signal?: AbortSignal,
		) =>
			client.request<StorageToken>(
				"POST",
				"/api/storage/download-token",
				input,
				signal,
			),
		delete: (key: string, signal?: AbortSignal) =>
			client.request<{ ok: true }>(
				"DELETE",
				`/api/storage/raw/${encodeURIComponent(key)}`,
				undefined,
				signal,
			),
		setBackend: (input: { kind: StorageBackendKind }, signal?: AbortSignal) =>
			client.request<StorageBackendStatus>(
				"PUT",
				"/api/storage/config",
				input,
				signal,
			),

		// ── 存储资源管理 ──

		getStats: (signal?: AbortSignal) =>
			client.request<StorageStatsSummary>(
				"GET",
				"/api/storage/stats",
				undefined,
				signal,
			),

		listFiles: (
			query: Partial<StorageResourceListQuery> = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (query.q) params.set("q", query.q);
			if (query.namespace) params.set("namespace", query.namespace);
			if (query.purpose) params.set("purpose", query.purpose);
			if (query.tag) params.set("tag", query.tag);
			if (query.category) params.set("category", query.category);
			if (query.status) params.set("status", query.status);
			if (query.pinned !== undefined) params.set("pinned", String(query.pinned));
			if (query.expired !== undefined) {
				params.set("expired", String(query.expired));
			}
			if (query.sortBy) params.set("sortBy", query.sortBy);
			if (query.sortOrder) params.set("sortOrder", query.sortOrder);
			if (query.page) params.set("page", String(query.page));
			if (query.pageSize) params.set("pageSize", String(query.pageSize));
			const qs = params.toString();
			return client.request<PaginatedResult<StorageResourceItem>>(
				"GET",
				`/api/storage/files${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		getFile: (id: string, signal?: AbortSignal) =>
			client.request<StorageResourceDetail>(
				"GET",
				`/api/storage/files/${encodeURIComponent(id)}`,
				undefined,
				signal,
			),

		uploadFile: async (
			input: StorageResourceUploadInput,
			signal?: AbortSignal,
		): Promise<StorageResourceUploadResult> => {
			if (!client.requestRaw) {
				throw new Error("SDK client does not support requestRaw");
			}
			const params = new URLSearchParams({ filename: input.filename });
			if (input.namespace) params.set("namespace", input.namespace);
			if (input.purpose) params.set("purpose", input.purpose);
			if (input.tags && input.tags.length > 0) {
				params.set("tags", input.tags.join(","));
			}
			if (input.note) params.set("note", input.note);
			if (input.pinned !== undefined) params.set("pinned", String(input.pinned));
			if (input.ttlSeconds !== undefined) {
				params.set("ttlSeconds", String(input.ttlSeconds));
			}
			if (input.clientId) params.set("clientId", input.clientId);
			if (input.mimeType) params.set("mimeType", input.mimeType);

			const headers: Record<string, string> = {
				"Content-Type": "application/octet-stream",
			};
			if (input.mimeType) {
				headers["X-File-Mime-Type"] = input.mimeType;
			}
			const res = await client.requestRaw<StorageResourceUploadResult>(
				"POST",
				`/api/storage/files/upload?${params.toString()}`,
				{
					body: input.body,
					headers,
					signal,
					duplex: input.duplex,
				},
			);
			return res.data;
		},

		updateFile: (
			id: string,
			patch: UpdateStorageResourceRequest,
			signal?: AbortSignal,
		) =>
			client.request<StorageResourceItem>(
				"PATCH",
				`/api/storage/files/${encodeURIComponent(id)}`,
				patch,
				signal,
			),

		deleteFile: (
			id: string,
			options: { force?: boolean } = {},
			signal?: AbortSignal,
		) => {
			const qs = options.force ? "?force=true" : "";
			return client.request<{
				id: string;
				deleted: true;
				invalidatedShares: number;
			}>(
				"DELETE",
				`/api/storage/files/${encodeURIComponent(id)}${qs}`,
				undefined,
				signal,
			);
		},

		batchUpdateFiles: (
			input: BatchUpdateStorageResourcesRequest,
			signal?: AbortSignal,
		) =>
			client.request<BatchUpdateStorageResourcesResult>(
				"POST",
				"/api/storage/files/batch-update",
				input,
				signal,
			),

		batchDeleteFiles: (
			input: BatchDeleteStorageResourcesRequest,
			signal?: AbortSignal,
		) =>
			client.request<BatchDeleteStorageResourcesResult>(
				"POST",
				"/api/storage/files/batch-delete",
				input,
				signal,
			),

		previewGc: (
			options: { stalePendingHours?: number; includeLocalScan?: boolean } = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.stalePendingHours !== undefined) {
				params.set("stalePendingHours", String(options.stalePendingHours));
			}
			if (options.includeLocalScan !== undefined) {
				params.set("includeLocalScan", String(options.includeLocalScan));
			}
			const qs = params.toString();
			return client.request<StorageGcPreview>(
				"GET",
				`/api/storage/gc/preview${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		runGc: (input: StorageGcRunRequest, signal?: AbortSignal) =>
			client.request<StorageGcRunResult>(
				"POST",
				"/api/storage/gc/run",
				input,
				signal,
			),

		listReleaseArchives: (signal?: AbortSignal) =>
			client.request<StorageReleaseArchivesSummary>(
				"GET",
				"/api/storage/releases",
				undefined,
				signal,
			),

		downloadBinary: (path: string, signal?: AbortSignal) => {
			if (!client.requestBinary) {
				throw new Error("SDK client does not support requestBinary");
			}
			return client.requestBinary("GET", path, { signal });
		},
	};
}
