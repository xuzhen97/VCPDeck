import type {
	CleanupReleaseVersionsResult,
	MuslPtyBuildMeta,
	PaginatedResult,
	ReleaseBaselineEntry,
	ReleaseBaselineVariant,
	ReleaseCleanupPreview,
	ReleaseCleanupRunResult,
	ReleaseInfo,
	ReleasePlatform,
	ReleaseScope,
	ReleaseSigningKeyStatus,
	ReleaseSignManifestResult,
	ReleaseUploadCreateInput,
	ReleaseUploadPart,
	ReleaseUploadSession,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

function encodeBase64Utf8(value: string): string {
	const bytes = new TextEncoder().encode(value);
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary);
}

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
	client: Pick<VcpDeckClient, "request" | "requestRaw" | "requestBinary">,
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
		/** 查询 Server 托管的发布签名密钥状态（ADR-0071）。 */
		signingStatus: (signal?: AbortSignal) =>
			client.request<ReleaseSigningKeyStatus>(
				"GET",
				"/api/releases/signing/status",
				undefined,
				signal,
			),
		/** 请求 Server 使用托管私钥对清单规范化字节做 Ed25519 签名（ADR-0071）。 */
		signManifest: (manifest: Record<string, unknown>, signal?: AbortSignal) =>
			client.request<ReleaseSignManifestResult>(
				"POST",
				"/api/releases/signing/manifest",
				{ manifest },
				signal,
			),
		/** 拉取指定变体最近的历史增量基线清单（ADR-0071）。 */
		listBaselines: (
			variant: ReleaseBaselineVariant,
			limit?: number,
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams({ variant });
			if (limit !== undefined) params.set("limit", String(limit));
			return client.request<{ baselines: ReleaseBaselineEntry[] }>(
				"GET",
				`/api/releases/build-assets/baselines?${params.toString()}`,
				undefined,
				signal,
			);
		},
		/** 将已发布的 sidecar 清单写入 Server 基线仓库（ADR-0071）。 */
		saveBaseline: (
			version: string,
			variant: ReleaseBaselineVariant,
			manifest: Record<string, unknown>,
			signal?: AbortSignal,
		) =>
			client.request<ReleaseBaselineEntry>(
				"PUT",
				`/api/releases/build-assets/baselines/${encodeURIComponent(variant)}/${encodeURIComponent(version)}`,
				{ manifest },
				signal,
			),
		/** 查询 Server 托管的 `musl-pty` 元数据（ADR-0071）。 */
		getMuslPtyMeta: (signal?: AbortSignal) =>
			client.request<MuslPtyBuildMeta>(
				"GET",
				"/api/releases/build-assets/musl-pty/meta",
				undefined,
				signal,
			),
		/** 下载 Server 托管的 `musl-pty` 预编译二进制（ADR-0071）。 */
		downloadMuslPtyBinary: async (signal?: AbortSignal) => {
			const result = await client.requestBinary(
				"GET",
				"/api/releases/build-assets/musl-pty/binary",
				{ signal },
			);
			return {
				bytes: result.data,
				sha256: result.response.headers.get("x-content-sha256") ?? undefined,
			};
		},
		/** 上传本地校验通过的 `musl-pty` 到 Server 托管（ADR-0071）。 */
		uploadMuslPty: async (
			ptyBytes: Uint8Array,
			meta: MuslPtyBuildMeta,
			signal?: AbortSignal,
		) => {
			const result = await client.requestRaw<MuslPtyBuildMeta>(
				"PUT",
				"/api/releases/build-assets/musl-pty",
				{
					body: ptyBytes as unknown as BodyInit,
					headers: {
						"Content-Type": "application/octet-stream",
						"X-Vcpdeck-Musl-Meta": encodeBase64Utf8(JSON.stringify(meta)),
					},
					signal,
				},
			);
			return result.data;
		},
		/** 手动按版本号清理当前激活后端的历史归档正文（硬保护版本自动跳过）。 */
		cleanupVersions: (versions: string[], signal?: AbortSignal) =>
			client.request<CleanupReleaseVersionsResult>(
				"POST",
				"/api/releases/cleanup/versions",
				{ versions },
				signal,
			),
	};
}
