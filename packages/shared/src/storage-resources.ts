/**
 * Storage 资源管理跨运行时契约（仅管理当前激活后端）。
 *
 * 零第三方依赖，供 Shared / Server / SDK / CLI / Frontend 共用。
 */

/** 当前支持的存储后端标识。 */
export type ActiveStorageBackendKind = "local" | "alibaba";

/** 媒体资产分类，用于空间分布统计与前端筛选。 */
export const STORAGE_MEDIA_CATEGORIES = [
	"image",
	"video",
	"audio",
	"document",
	"archive",
	"other",
] as const;
export type StorageMediaCategory = (typeof STORAGE_MEDIA_CATEGORIES)[number];

/** 存储文件生命周期状态。 */
export const STORAGE_FILE_STATUSES = [
	"pending",
	"completed",
	"failed",
] as const;
export type StorageFileStatus = (typeof STORAGE_FILE_STATUSES)[number];

/** 资源列表排序字段。 */
export const STORAGE_RESOURCE_SORT_FIELDS = [
	"createdAt",
	"size",
	"filename",
] as const;
export type StorageResourceSortField =
	(typeof STORAGE_RESOURCE_SORT_FIELDS)[number];

/** 资源列表排序方向。 */
export const STORAGE_SORT_ORDERS = ["asc", "desc"] as const;
export type StorageSortOrder = (typeof STORAGE_SORT_ORDERS)[number];

/** 存储资源管理稳定错误码。 */
export const STORAGE_RESOURCE_ERROR_CODES = {
	INVALID_INPUT: "STORAGE_RESOURCE_INVALID_INPUT",
	FILE_NOT_FOUND: "STORAGE_FILE_NOT_FOUND",
	FILE_PINNED: "STORAGE_FILE_PINNED",
	FILE_HAS_ACTIVE_SHARES: "FILE_HAS_ACTIVE_SHARES",
	STORAGE_PROVIDER_MISMATCH: "STORAGE_PROVIDER_MISMATCH",
	GC_DISK_SCAN_UNSUPPORTED: "STORAGE_GC_DISK_SCAN_UNSUPPORTED",
	UPLOAD_TOO_LARGE: "STORAGE_UPLOAD_TOO_LARGE",
} as const;
export type StorageResourceErrorCode =
	(typeof STORAGE_RESOURCE_ERROR_CODES)[keyof typeof STORAGE_RESOURCE_ERROR_CODES];

/** 格式与体积上限常量。 */
export const STORAGE_RESOURCE_LIMITS = {
	namespacePattern: /^[a-z0-9][a-z0-9._-]{0,63}$/,
	maxFilenameLength: 255,
	maxTags: 16,
	maxTagLength: 32,
	maxNoteLength: 500,
	maxBatchDeleteIds: 100,
	maxMcpInlineBytes: 10 * 1024 * 1024,
	defaultStalePendingHours: 24,
	maxStalePendingHours: 24 * 30,
	defaultPageSize: 20,
	maxPageSize: 100,
} as const;

/** 存储资源管理契约校验异常。 */
export class StorageResourceProtocolError extends Error {
	readonly code = STORAGE_RESOURCE_ERROR_CODES.INVALID_INPUT;

	constructor(message: string) {
		super(message);
		this.name = "StorageResourceProtocolError";
	}
}

const IMAGE_EXTS = new Set([
	"png",
	"jpg",
	"jpeg",
	"webp",
	"gif",
	"svg",
	"avif",
	"bmp",
	"ico",
]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mkv", "mov", "avi"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "flac", "aac", "m4a"]);
const DOCUMENT_EXTS = new Set([
	"pdf",
	"txt",
	"log",
	"md",
	"json",
	"csv",
	"xml",
	"yaml",
	"yml",
	"doc",
	"docx",
	"xls",
	"xlsx",
	"ppt",
	"pptx",
]);
const ARCHIVE_EXTS = new Set([
	"zip",
	"tar",
	"gz",
	"tgz",
	"bz2",
	"xz",
	"7z",
	"rar",
]);

const PREVIEWABLE_EXTS = new Set([
	"png",
	"jpg",
	"jpeg",
	"webp",
	"gif",
	"svg",
	"avif",
	"bmp",
	"ico",
	"pdf",
	"mp4",
	"webm",
	"mp3",
	"wav",
	"ogg",
	"txt",
	"log",
	"md",
	"json",
	"csv",
	"xml",
]);

function fileExtension(filename: string): string {
	const idx = filename.lastIndexOf(".");
	if (idx <= 0 || idx === filename.length - 1) return "";
	return filename.slice(idx + 1).toLowerCase();
}

/** 依据 MIME 与扩展名归类媒体类型，供统计与前端筛选共用。 */
export function classifyStorageMimeCategory(
	mimeType: string | null | undefined,
	filename: string,
): StorageMediaCategory {
	const mime = (mimeType ?? "").toLowerCase();
	if (mime.startsWith("image/")) return "image";
	if (mime.startsWith("video/")) return "video";
	if (mime.startsWith("audio/")) return "audio";
	if (
		mime === "application/pdf" ||
		mime.startsWith("text/") ||
		mime === "application/json" ||
		mime === "application/xml"
	) {
		return "document";
	}
	if (
		mime === "application/zip" ||
		mime === "application/x-tar" ||
		mime === "application/gzip" ||
		mime === "application/x-7z-compressed"
	) {
		return "archive";
	}
	const ext = fileExtension(filename);
	if (IMAGE_EXTS.has(ext)) return "image";
	if (VIDEO_EXTS.has(ext)) return "video";
	if (AUDIO_EXTS.has(ext)) return "audio";
	if (DOCUMENT_EXTS.has(ext)) return "document";
	if (ARCHIVE_EXTS.has(ext)) return "archive";
	return "other";
}

/** 判断文件扩展名是否支持安全内联预览。 */
export function isStoragePreviewable(filename: string): boolean {
	return PREVIEWABLE_EXTS.has(fileExtension(filename));
}

/** 单个存储资源项（列表与详情共用基线）。 */
export interface StorageResourceItem {
	id: string;
	key: string;
	filename: string;
	mimeType: string | null;
	category: StorageMediaCategory;
	size: number;
	sha256: string;
	status: string;
	storageKind: string;
	purpose: string;
	namespace: string;
	tags: string[];
	note: string | null;
	pinned: boolean;
	jobId: string | null;
	clientId: string;
	expiresAt: string | null;
	expired: boolean;
	createdAt: string;
	updatedAt: string;
	activeShareCount: number;
	previewable: boolean;
	previewUrl: string;
	downloadUrl: string;
}

/** 上传后返回的资源信息，附带同内容 sha256 重复提示。 */
export interface StorageResourceUploadResult {
	item: StorageResourceItem;
	duplicateOf: string[];
}

/** 存储资源详情，附带历史与有效分享摘要。 */
export interface StorageResourceDetail extends StorageResourceItem {
	shares: Array<{
		id: string;
		status: "active" | "revoked" | "invalid";
		createdAt: string;
		revokedAt: string | null;
		invalidatedAt: string | null;
		invalidReason: string | null;
	}>;
}

/** 存储统计桶。 */
export interface StorageDistributionBucket<T extends string = string> {
	key: T;
	count: number;
	bytes: number;
}

/** 当前激活后端的存储空间总览（含 Release 归档）。 */
export interface StorageStatsSummary {
	activeBackend: ActiveStorageBackendKind;
	files: {
		totalCount: number;
		completedCount: number;
		pendingCount: number;
		failedCount: number;
		expiredCount: number;
		pinnedCount: number;
		totalBytes: number;
	};
	releases: {
		versionCount: number;
		archiveCount: number;
		totalBytes: number;
	};
	combinedBytes: number;
	activeShareCount: number;
	inactiveBackendFileCount: number;
	byNamespace: StorageDistributionBucket[];
	byPurpose: StorageDistributionBucket[];
	byCategory: StorageDistributionBucket<StorageMediaCategory>[];
}

/** 存储资源分页列表查询参数。 */
export interface StorageResourceListQuery {
	q?: string;
	namespace?: string;
	purpose?: string;
	tag?: string;
	category?: StorageMediaCategory;
	status?: StorageFileStatus;
	pinned?: boolean;
	expired?: boolean;
	sortBy: StorageResourceSortField;
	sortOrder: StorageSortOrder;
	page: number;
	pageSize: number;
}

/** 更新存储资源元数据请求。 */
export interface UpdateStorageResourceRequest {
	filename?: string;
	namespace?: string;
	tags?: string[];
	note?: string | null;
	pinned?: boolean;
	expiresAt?: string | null;
}

/** 批量更新存储资源元数据请求（不含 filename 以避免重名混乱）。 */
export interface BatchUpdateStorageResourcesRequest {
	ids: string[];
	namespace?: string;
	tags?: string[];
	note?: string | null;
	pinned?: boolean;
	expiresAt?: string | null;
}

/** 批量更新结果。 */
export interface BatchUpdateStorageResourcesResult {
	updatedIds: string[];
	skipped: Array<{
		id: string;
		code: string;
		message: string;
	}>;
}

/** 批量删除请求。 */
export interface BatchDeleteStorageResourcesRequest {
	ids: string[];
	force?: boolean;
}

/** 批量删除结果。 */
export interface BatchDeleteStorageResourcesResult {
	deletedIds: string[];
	skipped: Array<{
		id: string;
		code: string;
		message: string;
	}>;
}

/** 批量撤销公开分享请求。 */
export interface BatchRevokeStorageSharesRequest {
	ids: string[];
}

/** 批量撤销公开分享结果。 */
export interface BatchRevokeStorageSharesResult {
	revokedIds: string[];
	skipped: Array<{
		id: string;
		code: string;
		message: string;
	}>;
}

/** GC 对账预览项。 */
export interface StorageGcFileCandidate {
	id: string;
	key: string;
	filename: string;
	size: number;
	purpose: string;
	namespace: string;
	createdAt: string;
	expiresAt: string | null;
}

/** 本地磁盘孤儿文件项。 */
export interface StorageGcDiskOrphan {
	key: string;
	size: number;
	modifiedAt: string;
}

/** 存储 GC 与对账预览结果。 */
export interface StorageGcPreview {
	activeBackend: ActiveStorageBackendKind;
	diskScanSupported: boolean;
	stalePendingHours: number;
	expiredFiles: StorageGcFileCandidate[];
	stalePendingFiles: StorageGcFileCandidate[];
	dbGhostFiles: StorageGcFileCandidate[];
	diskOrphanFiles: StorageGcDiskOrphan[];
	estimatedReclaimableBytes: number;
}

/** 执行存储 GC 请求。 */
export interface StorageGcRunRequest {
	cleanExpired?: boolean;
	cleanStalePending?: boolean;
	cleanDbGhosts?: boolean;
	cleanDiskOrphans?: boolean;
	stalePendingHours?: number;
	orphanKeys?: string[];
}

/** 存储 GC 执行结果。 */
export interface StorageGcRunResult {
	activeBackend: ActiveStorageBackendKind;
	cleanedExpiredCount: number;
	cleanedPendingCount: number;
	cleanedGhostCount: number;
	cleanedOrphanCount: number;
	reclaimedBytes: number;
	skipped: Array<{ idOrKey: string; code: string; message: string }>;
}

/** 批量移除已撤销/已失效分享历史记录请求。 */
export interface PurgeInactiveStorageSharesRequest {
	ids?: string[];
	statuses?: Array<"revoked" | "invalid">;
}

/** 批量移除已撤销/已失效分享历史记录结果。 */
export interface PurgeInactiveStorageSharesResult {
	purgedCount: number;
}

/** 按版本号清理 Release 归档正文请求（硬保护版本自动跳过）。 */
export interface CleanupReleaseVersionsRequest {
	versions: string[];
}

/** 按版本号清理 Release 归档正文结果。 */
export interface CleanupReleaseVersionsResult {
	cleanedVersions: string[];
	cleanedItems: number;
	cleanedBytes: number;
	skipped: Array<{
		version: string;
		code: string;
		message: string;
	}>;
}

/** 单个 Release 版本在当前后端上的归档占用摘要。 */
export interface StorageReleaseArchiveGroup {
	version: string;
	status: string;
	createdAt: string;
	protected: boolean;
	hardProtected: boolean;
	hardProtectedReason:
		| "current_server"
		| "active_release"
		| "latest_client_target"
		| null;
	archiveCount: number;
	totalBytes: number;
	platforms: Array<{
		platform: string;
		fileName: string;
		size: number;
		deltaCount: number;
		deltaBytes: number;
		availability: string;
	}>;
}

/** 当前后端 Release 归档汇总。 */
export interface StorageReleaseArchivesSummary {
	activeBackend: ActiveStorageBackendKind;
	versionCount: number;
	archiveCount: number;
	totalBytes: number;
	groups: StorageReleaseArchiveGroup[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 校验并规范化命名空间名称。 */
export function parseStorageNamespace(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new StorageResourceProtocolError("namespace must be a string");
	}
	const trimmed = raw.trim().toLowerCase();
	if (!STORAGE_RESOURCE_LIMITS.namespacePattern.test(trimmed)) {
		throw new StorageResourceProtocolError(
			"namespace must match /^[a-z0-9][a-z0-9._-]{0,63}$/",
		);
	}
	return trimmed;
}

/** 校验并去重标签数组。 */
export function parseStorageTags(raw: unknown): string[] {
	if (!Array.isArray(raw)) {
		throw new StorageResourceProtocolError("tags must be an array of strings");
	}
	const seen = new Set<string>();
	const result: string[] = [];
	for (const item of raw) {
		if (typeof item !== "string") {
			throw new StorageResourceProtocolError("each tag must be a string");
		}
		const trimmed = item.trim();
		if (!trimmed) continue;
		if (trimmed.length > STORAGE_RESOURCE_LIMITS.maxTagLength) {
			throw new StorageResourceProtocolError(
				`tag exceeds max length (${STORAGE_RESOURCE_LIMITS.maxTagLength})`,
			);
		}
		if (!seen.has(trimmed)) {
			seen.add(trimmed);
			result.push(trimmed);
		}
	}
	if (result.length > STORAGE_RESOURCE_LIMITS.maxTags) {
		throw new StorageResourceProtocolError(
			`tags count exceeds max (${STORAGE_RESOURCE_LIMITS.maxTags})`,
		);
	}
	return result;
}

/** 校验显示文件名（禁止路径分隔符与控制字符）。 */
export function parseStorageFilename(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new StorageResourceProtocolError("filename must be a string");
	}
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > STORAGE_RESOURCE_LIMITS.maxFilenameLength) {
		throw new StorageResourceProtocolError(
			`filename must be 1..${STORAGE_RESOURCE_LIMITS.maxFilenameLength} characters`,
		);
	}
	if (/[\\/\0\r\n]/.test(trimmed)) {
		throw new StorageResourceProtocolError(
			"filename cannot contain path separators or control characters",
		);
	}
	return trimmed;
}

function parseOptionalBooleanQuery(
	value: unknown,
	field: string,
): boolean | undefined {
	if (value === undefined || value === "") return undefined;
	if (typeof value === "boolean") return value;
	if (value === "true") return true;
	if (value === "false") return false;
	throw new StorageResourceProtocolError(`${field} must be a boolean`);
}

function parsePositiveInt(
	value: unknown,
	fallback: number,
	min: number,
	max: number,
	field: string,
): number {
	if (value === undefined || value === "") return fallback;
	const parsed = typeof value === "number" ? value : Number(value);
	if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
		throw new StorageResourceProtocolError(
			`${field} must be an integer between ${min} and ${max}`,
		);
	}
	return parsed;
}

/** 校验存储资源列表查询参数（支持 REST Query 字符串与结构化对象）。 */
export function parseStorageResourceListQuery(
	raw: Record<string, unknown>,
): StorageResourceListQuery {
	const allowed = new Set([
		"q",
		"namespace",
		"purpose",
		"tag",
		"category",
		"status",
		"pinned",
		"expired",
		"sortBy",
		"sortOrder",
		"page",
		"pageSize",
	]);
	for (const key of Object.keys(raw)) {
		if (!allowed.has(key)) {
			throw new StorageResourceProtocolError(`Unknown query parameter: ${key}`);
		}
	}

	const q = typeof raw.q === "string" && raw.q.trim() ? raw.q.trim() : undefined;
	const namespace =
		typeof raw.namespace === "string" && raw.namespace.trim()
			? parseStorageNamespace(raw.namespace)
			: undefined;
	const purpose =
		typeof raw.purpose === "string" && raw.purpose.trim()
			? raw.purpose.trim()
			: undefined;
	const tag =
		typeof raw.tag === "string" && raw.tag.trim() ? raw.tag.trim() : undefined;

	let category: StorageMediaCategory | undefined;
	if (raw.category !== undefined && raw.category !== "") {
		if (
			typeof raw.category !== "string" ||
			!STORAGE_MEDIA_CATEGORIES.includes(raw.category as StorageMediaCategory)
		) {
			throw new StorageResourceProtocolError("Invalid category");
		}
		category = raw.category as StorageMediaCategory;
	}

	let status: StorageFileStatus | undefined;
	if (raw.status !== undefined && raw.status !== "") {
		if (
			typeof raw.status !== "string" ||
			!STORAGE_FILE_STATUSES.includes(raw.status as StorageFileStatus)
		) {
			throw new StorageResourceProtocolError("Invalid status");
		}
		status = raw.status as StorageFileStatus;
	}

	let sortBy: StorageResourceSortField = "createdAt";
	if (raw.sortBy !== undefined && raw.sortBy !== "") {
		if (
			typeof raw.sortBy !== "string" ||
			!STORAGE_RESOURCE_SORT_FIELDS.includes(
				raw.sortBy as StorageResourceSortField,
			)
		) {
			throw new StorageResourceProtocolError("Invalid sortBy");
		}
		sortBy = raw.sortBy as StorageResourceSortField;
	}

	let sortOrder: StorageSortOrder = "desc";
	if (raw.sortOrder !== undefined && raw.sortOrder !== "") {
		if (
			typeof raw.sortOrder !== "string" ||
			!STORAGE_SORT_ORDERS.includes(raw.sortOrder as StorageSortOrder)
		) {
			throw new StorageResourceProtocolError("Invalid sortOrder");
		}
		sortOrder = raw.sortOrder as StorageSortOrder;
	}

	return {
		...(q ? { q } : {}),
		...(namespace ? { namespace } : {}),
		...(purpose ? { purpose } : {}),
		...(tag ? { tag } : {}),
		...(category ? { category } : {}),
		...(status ? { status } : {}),
		...(raw.pinned !== undefined && raw.pinned !== ""
			? { pinned: parseOptionalBooleanQuery(raw.pinned, "pinned") }
			: {}),
		...(raw.expired !== undefined && raw.expired !== ""
			? { expired: parseOptionalBooleanQuery(raw.expired, "expired") }
			: {}),
		sortBy,
		sortOrder,
		page: parsePositiveInt(raw.page, 1, 1, 100_000, "page"),
		pageSize: parsePositiveInt(
			raw.pageSize,
			STORAGE_RESOURCE_LIMITS.defaultPageSize,
			1,
			STORAGE_RESOURCE_LIMITS.maxPageSize,
			"pageSize",
		),
	};
}

/** 校验更新存储资源元数据请求体。 */
export function parseUpdateStorageResourceRequest(
	raw: unknown,
): UpdateStorageResourceRequest {
	if (!isPlainRecord(raw)) {
		throw new StorageResourceProtocolError("Request body must be an object");
	}
	const allowed = new Set([
		"filename",
		"namespace",
		"tags",
		"note",
		"pinned",
		"expiresAt",
	]);
	for (const key of Object.keys(raw)) {
		if (!allowed.has(key)) {
			throw new StorageResourceProtocolError(`Unknown field: ${key}`);
		}
	}
	const result: UpdateStorageResourceRequest = {};
	if (raw.filename !== undefined) {
		result.filename = parseStorageFilename(raw.filename);
	}
	if (raw.namespace !== undefined) {
		result.namespace = parseStorageNamespace(raw.namespace);
	}
	if (raw.tags !== undefined) {
		result.tags = parseStorageTags(raw.tags);
	}
	if (raw.note !== undefined) {
		if (raw.note === null) {
			result.note = null;
		} else if (typeof raw.note === "string") {
			const trimmed = raw.note.trim();
			if (trimmed.length > STORAGE_RESOURCE_LIMITS.maxNoteLength) {
				throw new StorageResourceProtocolError(
					`note exceeds max length (${STORAGE_RESOURCE_LIMITS.maxNoteLength})`,
				);
			}
			result.note = trimmed ? trimmed : null;
		} else {
			throw new StorageResourceProtocolError("note must be a string or null");
		}
	}
	if (raw.pinned !== undefined) {
		if (typeof raw.pinned !== "boolean") {
			throw new StorageResourceProtocolError("pinned must be a boolean");
		}
		result.pinned = raw.pinned;
	}
	if (raw.expiresAt !== undefined) {
		if (raw.expiresAt === null) {
			result.expiresAt = null;
		} else if (typeof raw.expiresAt === "string") {
			const parsed = Date.parse(raw.expiresAt);
			if (!Number.isFinite(parsed)) {
				throw new StorageResourceProtocolError("expiresAt must be an ISO date");
			}
			result.expiresAt = new Date(parsed).toISOString();
		} else {
			throw new StorageResourceProtocolError(
				"expiresAt must be an ISO string or null",
			);
		}
	}
	if (Object.keys(result).length === 0) {
		throw new StorageResourceProtocolError("At least one field is required");
	}
	return result;
}

function parseBatchIds(rawIds: unknown): string[] {
	if (!Array.isArray(rawIds) || rawIds.length === 0) {
		throw new StorageResourceProtocolError("ids must be a non-empty array");
	}
	const ids: string[] = [];
	const seen = new Set<string>();
	for (const item of rawIds) {
		if (typeof item !== "string" || !item.trim()) {
			throw new StorageResourceProtocolError("each id must be a non-empty string");
		}
		const trimmed = item.trim();
		if (!seen.has(trimmed)) {
			seen.add(trimmed);
			ids.push(trimmed);
		}
	}
	if (ids.length > STORAGE_RESOURCE_LIMITS.maxBatchDeleteIds) {
		throw new StorageResourceProtocolError(
			`ids exceeds max (${STORAGE_RESOURCE_LIMITS.maxBatchDeleteIds})`,
		);
	}
	return ids;
}

/** 校验批量更新元数据请求体。 */
export function parseBatchUpdateStorageResourcesRequest(
	raw: unknown,
): BatchUpdateStorageResourcesRequest {
	if (!isPlainRecord(raw)) {
		throw new StorageResourceProtocolError("Request body must be an object");
	}
	const allowed = new Set([
		"ids",
		"namespace",
		"tags",
		"note",
		"pinned",
		"expiresAt",
	]);
	for (const key of Object.keys(raw)) {
		if (!allowed.has(key)) {
			throw new StorageResourceProtocolError(`Unknown field: ${key}`);
		}
	}
	const ids = parseBatchIds(raw.ids);
	const patchRaw: Record<string, unknown> = {};
	for (const field of ["namespace", "tags", "note", "pinned", "expiresAt"]) {
		if (raw[field] !== undefined) patchRaw[field] = raw[field];
	}
	const patch = parseUpdateStorageResourceRequest(patchRaw);
	return { ids, ...patch };
}

/** 校验清理非活跃分享记录请求体。 */
export function parsePurgeInactiveStorageSharesRequest(
	raw: unknown,
): PurgeInactiveStorageSharesRequest {
	if (!isPlainRecord(raw)) {
		throw new StorageResourceProtocolError("Request body must be an object");
	}
	for (const key of Object.keys(raw)) {
		if (key !== "ids" && key !== "statuses") {
			throw new StorageResourceProtocolError(`Unknown field: ${key}`);
		}
	}
	let ids: string[] | undefined;
	if (raw.ids !== undefined) {
		ids = parseBatchIds(raw.ids);
	}
	let statuses: Array<"revoked" | "invalid"> | undefined;
	if (raw.statuses !== undefined) {
		if (!Array.isArray(raw.statuses) || raw.statuses.length === 0) {
			throw new StorageResourceProtocolError(
				"statuses must be a non-empty array",
			);
		}
		const seen = new Set<"revoked" | "invalid">();
		for (const s of raw.statuses) {
			if (s !== "revoked" && s !== "invalid") {
				throw new StorageResourceProtocolError(
					"statuses items must be revoked or invalid",
				);
			}
			seen.add(s);
		}
		statuses = Array.from(seen);
	}
	if (!ids && !statuses) {
		throw new StorageResourceProtocolError(
			"ids or statuses must be provided",
		);
	}
	return {
		...(ids ? { ids } : {}),
		...(statuses ? { statuses } : {}),
	};
}

/** 校验按版本号清理 Release 归档请求体。 */
export function parseCleanupReleaseVersionsRequest(
	raw: unknown,
): CleanupReleaseVersionsRequest {
	if (!isPlainRecord(raw)) {
		throw new StorageResourceProtocolError("Request body must be an object");
	}
	for (const key of Object.keys(raw)) {
		if (key !== "versions") {
			throw new StorageResourceProtocolError(`Unknown field: ${key}`);
		}
	}
	if (!Array.isArray(raw.versions) || raw.versions.length === 0) {
		throw new StorageResourceProtocolError(
			"versions must be a non-empty array",
		);
	}
	const seen = new Set<string>();
	const versions: string[] = [];
	for (const v of raw.versions) {
		if (typeof v !== "string" || !/^\d+\.\d+\.\d+$/.test(v.trim())) {
			throw new StorageResourceProtocolError(
				"each version must be in x.y.z format",
			);
		}
		const trimmed = v.trim();
		if (!seen.has(trimmed)) {
			seen.add(trimmed);
			versions.push(trimmed);
		}
	}
	if (versions.length > 50) {
		throw new StorageResourceProtocolError("versions exceeds max (50)");
	}
	return { versions };
}

/** 校验批量撤销分享请求体。 */
export function parseBatchRevokeStorageSharesRequest(
	raw: unknown,
): BatchRevokeStorageSharesRequest {
	if (!isPlainRecord(raw)) {
		throw new StorageResourceProtocolError("Request body must be an object");
	}
	for (const key of Object.keys(raw)) {
		if (key !== "ids") {
			throw new StorageResourceProtocolError(`Unknown field: ${key}`);
		}
	}
	return { ids: parseBatchIds(raw.ids) };
}

/** 校验批量删除请求体。 */
export function parseBatchDeleteStorageResourcesRequest(
	raw: unknown,
): BatchDeleteStorageResourcesRequest {
	if (!isPlainRecord(raw)) {
		throw new StorageResourceProtocolError("Request body must be an object");
	}
	for (const key of Object.keys(raw)) {
		if (key !== "ids" && key !== "force") {
			throw new StorageResourceProtocolError(`Unknown field: ${key}`);
		}
	}
	const ids = parseBatchIds(raw.ids);
	if (raw.force !== undefined && typeof raw.force !== "boolean") {
		throw new StorageResourceProtocolError("force must be a boolean");
	}
	return {
		ids,
		...(raw.force !== undefined ? { force: raw.force } : {}),
	};
}

/** 校验 GC 预览查询参数。 */
export function parseStorageGcPreviewOptions(
	raw: Record<string, unknown>,
): { stalePendingHours: number; includeLocalScan: boolean } {
	for (const key of Object.keys(raw)) {
		if (key !== "stalePendingHours" && key !== "includeLocalScan") {
			throw new StorageResourceProtocolError(`Unknown query parameter: ${key}`);
		}
	}
	const stalePendingHours = parsePositiveInt(
		raw.stalePendingHours,
		STORAGE_RESOURCE_LIMITS.defaultStalePendingHours,
		1,
		STORAGE_RESOURCE_LIMITS.maxStalePendingHours,
		"stalePendingHours",
	);
	const includeLocalScan =
		parseOptionalBooleanQuery(raw.includeLocalScan, "includeLocalScan") ?? true;
	return { stalePendingHours, includeLocalScan };
}

/** 校验执行 GC 请求体。 */
export function parseStorageGcRunRequest(raw: unknown): StorageGcRunRequest {
	if (!isPlainRecord(raw)) {
		throw new StorageResourceProtocolError("Request body must be an object");
	}
	const allowed = new Set([
		"cleanExpired",
		"cleanStalePending",
		"cleanDbGhosts",
		"cleanDiskOrphans",
		"stalePendingHours",
		"orphanKeys",
	]);
	for (const key of Object.keys(raw)) {
		if (!allowed.has(key)) {
			throw new StorageResourceProtocolError(`Unknown field: ${key}`);
		}
	}
	const boolField = (k: string): boolean | undefined => {
		const v = raw[k];
		if (v === undefined) return undefined;
		if (typeof v !== "boolean") {
			throw new StorageResourceProtocolError(`${k} must be a boolean`);
		}
		return v;
	};
	let orphanKeys: string[] | undefined;
	if (raw.orphanKeys !== undefined) {
		if (!Array.isArray(raw.orphanKeys)) {
			throw new StorageResourceProtocolError("orphanKeys must be an array");
		}
		orphanKeys = raw.orphanKeys.map((item) => {
			if (typeof item !== "string" || !item.trim()) {
				throw new StorageResourceProtocolError(
					"each orphanKey must be a non-empty string",
				);
			}
			return item.trim();
		});
	}
	return {
		...(boolField("cleanExpired") !== undefined
			? { cleanExpired: boolField("cleanExpired") }
			: {}),
		...(boolField("cleanStalePending") !== undefined
			? { cleanStalePending: boolField("cleanStalePending") }
			: {}),
		...(boolField("cleanDbGhosts") !== undefined
			? { cleanDbGhosts: boolField("cleanDbGhosts") }
			: {}),
		...(boolField("cleanDiskOrphans") !== undefined
			? { cleanDiskOrphans: boolField("cleanDiskOrphans") }
			: {}),
		...(raw.stalePendingHours !== undefined
			? {
					stalePendingHours: parsePositiveInt(
						raw.stalePendingHours,
						STORAGE_RESOURCE_LIMITS.defaultStalePendingHours,
						1,
						STORAGE_RESOURCE_LIMITS.maxStalePendingHours,
						"stalePendingHours",
					),
				}
			: {}),
		...(orphanKeys !== undefined ? { orphanKeys } : {}),
	};
}
