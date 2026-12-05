// ── 自更新协议（server ↔ client 经 WebSocket，launcher 经本地控制通道） ──
// 详见 docs/design/release-and-update.md
import {
	parseReleasePlatform,
	REQUIRED_RELEASE_PLATFORMS,
} from "./release-target.js";

/** 控制协议版本；破坏性协议变更时递增，Launcher 与 Server 双向校验。 */
export const CONTROL_PROTOCOL_VERSION = 2;

/**
 * 能消费 `/update` 更新计划的 Launcher 最低版本。
 * 该版本起 Launcher 才内置 v2 清单解析、清单验签、`/prepare` 状态查询与增量组装；
 * 更早的 Launcher 只认 `/file` 全量下载，调用 `/update` 一律返回 `LAUNCHER_UPGRADE_REQUIRED`。
 * 注意：这是 Launcher 的三段版本号，与控制协议号 `CONTROL_PROTOCOL_VERSION` 无关。
 */
export const MIN_UPDATE_PLAN_LAUNCHER_VERSION = "0.23.6";

/** 发布构件种类：full 为旧格式整包，delta 为内容寻址增量包。 */
export type ReleaseArtifactKind = "full" | "delta";

/** 目标版本完整清单中的单个文件条目。 */
export interface ReleaseFileEntry {
	/** 相对 apps/<version>/ 的 POSIX 路径，禁止 ..、绝对路径与盘符 */
	path: string;
	/** 文件字节 sha256（64 位小写十六进制） */
	sha256: string;
	/** 文件字节数（非负安全整数） */
	size: number;
	/** POSIX 权限位 */
	mode: number;
}

/** 平台归档记录内的增量构件信息。 */
export interface ReleaseArchiveDelta {
	fromVersion: string;
	sha256: string;
	size: number;
	fileName: string;
}

/** delta 包内的清单（由发布者签名，Launcher 解压前校验）。 */
export interface ReleaseDeltaManifest {
	version: string;
	protocolVersion: 2;
	kind: "delta";
	fromVersion: string;
	files: ReleaseFileEntry[];
}

/** Server 下发给 Launcher 的候选增量包信息。 */
export interface ReleaseDeltaCandidate {
	fromVersion: string;
	url: string;
	sha256: string;
	size: number;
}

/** Launcher 后台 prepare 状态。 */
export type LauncherPrepareState = "idle" | "preparing" | "ready" | "failed";

/** Launcher 后台 prepare 状态快照（经本地控制通道回报）。 */
export interface LauncherPrepareStatus {
	state: LauncherPrepareState;
	version: string | null;
	errorCode?: string;
}

/** 内容寻址发布构件稳定错误码（ADR-0063）。 */
export const ReleaseArtifactErrorCode = {
	LAUNCHER_UPGRADE_REQUIRED: "LAUNCHER_UPGRADE_REQUIRED",
	MANIFEST_SIGNATURE_INVALID: "MANIFEST_SIGNATURE_INVALID",
	MANIFEST_PATH_UNSAFE: "MANIFEST_PATH_UNSAFE",
	FILE_HASH_MISMATCH: "FILE_HASH_MISMATCH",
	DELTA_BASELINE_UNAVAILABLE: "DELTA_BASELINE_UNAVAILABLE",
	ASSEMBLE_FAILED: "ASSEMBLE_FAILED",
	RELEASE_ARTIFACTS_INCOMPLETE: "RELEASE_ARTIFACTS_INCOMPLETE",
	DEPS_INSTALL_FAILED: "DEPS_INSTALL_FAILED",
	DOWNLOAD_FAILED: "DOWNLOAD_FAILED",
	SHA256_MISMATCH: "SHA256_MISMATCH",
	EXTRACT_FAILED: "EXTRACT_FAILED",
} as const;

/** 目标机运行依赖交付模式（ADR-0067）。 */
export type ReleaseArtifactDeps =
	| { mode: "bundled" }
	| { mode: "vendored"; dir: string }
	| {
			mode: "npm";
			packageJson: string;
			lockfile: string;
			hash: string;
			verifyEntries: string[];
	  };

/** Launcher 上报给业务进程/Server 的受支持特性白名单。 */
export const LAUNCHER_FEATURES = ["universal-layout", "deps-cache"] as const;
export type LauncherFeature = (typeof LAUNCHER_FEATURES)[number];

/** 更新包 manifest（打包时生成，随 archive 携带） */
export interface UpdateManifest {
	version: string;
	/** 所需 Node 版本约束（如 ">=24"），launcher ensure-node 使用 */
	nodeVersion: string;
	/** launcher 最低兼容版本（由 `/update` 计划端点校验；`/file` 下载路径不校验） */
	launcherMinVersion: string;
	/** 随发布包提供的稳定 Launcher 入口；首次安装时复制到 app-dir 外部路径 */
	launcher?: {
		dir: string;
		entry: string;
	};
	/** archive 整体 sha256（当前 manifest 内留空，权威值存于 Release 并随更新请求下发） */
	sha256: string;
	artifacts: {
		server?: {
			dir: string;
			entry: string;
			/** 启动前钩子，如 "prisma db push" */
			preStart?: string;
			deps?: ReleaseArtifactDeps;
		};
		client?: {
			dir: string;
			entry: string;
			deps?: ReleaseArtifactDeps;
		};
	};
	/** 发布包布局：旧格式缺省或 "platform"，统一单包为 "universal" */
	layout?: "platform" | "universal";
	/** 清单协议版本（内容寻址方案起为 2；旧 full 包缺省视为 1） */
	protocolVersion?: number;
	/** 构件种类；旧 full 包缺省 */
	kind?: ReleaseArtifactKind;
	/** 目标版本完整文件清单；签名与验签共用同一对象 */
	files?: ReleaseFileEntry[];
}

/** 服务端 → 客户端：请求更新（含下载地址与校验值） */
export interface UpdateRequest {
	releaseVersion: string;
	/** 更新包下载 URL（客户端 launcher 使用） */
	url: string;
	sha256: string;
	/** 优雅停机等待上限（ms），缺省 10 分钟 */
	timeoutMs?: number;
	/** 候选增量包；Server 不判断 Client 版本，由 Launcher 自行挑选基线 */
	candidates?: ReleaseDeltaCandidate[];
}

/** 客户端 → 服务端：优雅停机完成，launcher 即将接管 */
export interface UpdateReady {
	clientId: string;
	releaseVersion: string;
}

/** 客户端 → 服务端：更新失败（原因仅安全摘要，不含文件内容） */
export interface UpdateFailed {
	clientId: string;
	releaseVersion: string;
	reason: string;
}

/** 服务端 → 广播：服务端即将重启（客户端保持运行，稍后自动重连） */
export interface ServerShutdownNotice {
	expectedVersion?: string;
	reconnectDelayMs?: number;
}

/** Release 状态机：uploaded → updating_server → updating_clients → done/failed */
export enum ReleaseStatus {
	UPLOADED = "uploaded",
	UPDATING_SERVER = "updating_server",
	UPDATING_CLIENTS = "updating_clients",
	DONE = "done",
	FAILED = "failed",
}

/** 单客户端在某个 release 中的更新状态 */
export enum ReleaseClientState {
	PENDING = "pending",
	UPDATING = "updating",
	DONE = "done",
	FAILED = "failed",
}

/** 客户端更新失败类别：瞬时失败值得重试，永久失败重试无用。 */
export type ReleaseFailureKind = "transient" | "permanent";

/** 单客户端更新条目（含失败原因与时间戳，审计用） */
export interface ReleaseClientEntry {
	state: ReleaseClientState;
	/** 客户端当前显示名称（服务端查询 Client 表动态注入，不落盘 clientStates JSON） */
	clientName?: string;
	/** 失败原因摘要（仅 failed 时非空，安全脱敏） */
	reason?: string;
	/** 最后状态变更时间（ISO 字符串） */
	at: string;
	/** 失败类别；缺省视为 transient，使存量记录天然可重试 */
	kind?: ReleaseFailureKind;
	/** 已尝试次数；用于退避与上限判定 */
	attempts?: number;
}

/** 发布包支持的目标平台（打包脚本产出对应的分发 zip） */
export type ReleasePlatform =
	| "win-x64"
	| "linux-x64"
	| "linux-x64-musl"
	| "universal";

/** Release 上传会话稳定错误码。 */
export const ReleaseUploadErrorCode = {
	DIRECT_UPLOAD_REQUIRED: "RELEASE_DIRECT_UPLOAD_REQUIRED",
	SESSION_NOT_FOUND: "RELEASE_UPLOAD_SESSION_NOT_FOUND",
	SESSION_EXPIRED: "RELEASE_UPLOAD_SESSION_EXPIRED",
	SESSION_CONFLICT: "RELEASE_UPLOAD_SESSION_CONFLICT",
	SIZE_MISMATCH: "RELEASE_UPLOAD_SIZE_MISMATCH",
	PROVIDER_FAILED: "RELEASE_UPLOAD_PROVIDER_FAILED",
} as const;

/** Release 人工重试稳定错误码。 */
export const ReleaseRetryErrorCode = {
	NOT_FOUND: "RELEASE_NOT_FOUND",
	CLIENT_NOT_FOUND: "RELEASE_CLIENT_NOT_FOUND",
	RETRY_NOT_ALLOWED: "RELEASE_RETRY_NOT_ALLOWED",
} as const;

/** Server 托管发布签名与构建资产稳定错误码（ADR-0071）。 */
export const ReleaseSigningErrorCode = {
	KEY_UNAVAILABLE: "RELEASE_SIGNING_KEY_UNAVAILABLE",
	MANIFEST_INVALID: "RELEASE_MANIFEST_INVALID",
	BUILD_ASSET_NOT_FOUND: "RELEASE_BUILD_ASSET_NOT_FOUND",
	BUILD_ASSET_INVALID: "RELEASE_BUILD_ASSET_INVALID",
	BASELINE_INVALID: "RELEASE_BASELINE_INVALID",
} as const;

/** 允许远程签名或作为基线的清单最大文件条目数。 */
export const RELEASE_SIGNING_FILES_MAX = 50_000;
/** 受管 musl `pty.node` 单文件体积极限（10 MiB）。 */
export const MUSL_PTY_MAX_BYTES = 10 * 1024 * 1024;
/** 单次请求最多拉取的历史基线数量。 */
export const RELEASE_BASELINE_LIMIT_MAX = 10;

/** 支持增量基线清单托管的发布变体。 */
export const RELEASE_BASELINE_VARIANTS = [
	"universal",
	"win-x64",
	"linux-x64",
] as const;

/** 增量基线变体。 */
export type ReleaseBaselineVariant = (typeof RELEASE_BASELINE_VARIANTS)[number];

/** Server 签名私钥就绪状态（绝不返回私钥正文或磁盘路径）。 */
export interface ReleaseSigningKeyStatus {
	configured: boolean;
	keyFingerprint: string | null;
	publicKeyPem: string | null;
}

/** 远程清单签名请求。 */
export interface ReleaseSignManifestInput {
	manifest: Record<string, unknown>;
}

/** 远程清单签名响应。 */
export interface ReleaseSignManifestResult {
	signature: string;
	publicKeyPem: string;
	keyFingerprint: string;
}

/** 托管的增量基线清单记录。 */
export interface ReleaseBaselineEntry {
	version: string;
	variant: ReleaseBaselineVariant;
	manifest: Record<string, unknown>;
	updatedAt: string;
}

/** musl `pty.node` 构建来源元数据（与 `scripts/build/build-musl-pty.sh` 对齐）。 */
export interface MuslPtyBuildMeta {
	schema: 1;
	platform: "linux-x64-musl";
	role: "client";
	runtime: {
		version: string;
		sha256: string;
	};
	node: {
		version: string;
		abi: string;
	};
	compiler: string;
	source: string;
	ptySha256: string;
}

/** 发版作用域枚举：all（更新 Server 与全部 Client）、server-only（仅更新 Server，跳过 Client）。 */
export const RELEASE_SCOPES = ["all", "server-only"] as const;

/** 发版作用域（ADR-0069）。 */
export type ReleaseScope = (typeof RELEASE_SCOPES)[number];

/** 严格解析可选发版作用域；未知值或非字符串抛错，缺省返回 undefined。 */
export function parseReleaseScope(value: unknown): ReleaseScope | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") {
		throw new Error("scope 应为 all 或 server-only");
	}
	const trimmed = value.trim();
	if (!trimmed) return undefined;
	if (trimmed !== "all" && trimmed !== "server-only") {
		throw new Error("scope 应为 all 或 server-only");
	}
	return trimmed;
}

/** 归一化 Release 作用域（存量记录缺省视为 all）。 */
export function resolveReleaseScope(
	release: Pick<ReleaseInfo, "scope">,
): ReleaseScope {
	return release.scope === "server-only" ? "server-only" : "all";
}

/** 发版说明最大字符数（同时兼顾直传 JSON 与 legacy 查询串限制）。 */
export const RELEASE_NOTES_MAX_LENGTH = 2_000;

/** 严格解析可选发版说明；非字符串或超长抛错，空白串归一化为 undefined。 */
export function parseReleaseNotes(value: unknown): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") {
		throw new Error("notes 应为字符串");
	}
	const trimmed = value.trim();
	if (!trimmed) return undefined;
	if (trimmed.length > RELEASE_NOTES_MAX_LENGTH) {
		throw new Error(`notes 长度不能超过 ${RELEASE_NOTES_MAX_LENGTH} 字符`);
	}
	return trimmed;
}

/** 创建 Release 上传会话的严格输入。 */
export interface ReleaseUploadCreateInput {
	version: string;
	platform: ReleasePlatform;
	sha256: string;
	size: number;
	/** 构件种类；缺省按存量 full 会话处理 */
	artifactKind?: ReleaseArtifactKind;
	/** delta 包的基线版本；full 包为空串 */
	fromVersion?: string;
	/** 该版本声明应齐备的 delta 基线集合；仅首个 full 会话携带 */
	expectedFromVersions?: string[];
	/** 发版说明（本次发版变更内容摘要；可选） */
	notes?: string;
	/** 发版作用域（默认 all；server-only 仅更新 Server 并跳过 Client，ADR-0069） */
	scope?: ReleaseScope;
}

/** 外部 Provider 的单个直传分片。 */
export interface ReleaseUploadPart {
	partNumber: number;
	url: string;
}

/** Release 上传会话协商结果。 */
export type ReleaseUploadSession =
	| { mode: "server" }
	| { mode: "existing"; release: ReleaseInfo }
	| {
			mode: "direct";
			sessionId: string;
			partSize: number;
			parts: ReleaseUploadPart[];
			expiresAt: string;
	  };

/** 严格解析 Release 上传会话创建输入。 */
export function parseReleaseUploadCreateInput(
	value: unknown,
): ReleaseUploadCreateInput {
	const shapeError =
		"body 必须且只能包含 version/platform/sha256/size（可附 artifactKind/fromVersion/expectedFromVersions/notes/scope）";
	const requiredKeys: readonly string[] = [
		"version",
		"platform",
		"sha256",
		"size",
	];
	const allowedKeys: readonly string[] = [
		...requiredKeys,
		"artifactKind",
		"fromVersion",
		"expectedFromVersions",
		"notes",
		"scope",
	];
	if (
		!isRecord(value) ||
		Object.keys(value).some((key) => !allowedKeys.includes(key)) ||
		requiredKeys.some((key) => !Object.keys(value).includes(key))
	) {
		throw new Error(shapeError);
	}
	if (
		typeof value.version !== "string" ||
		!/^\d+\.\d+\.\d+$/.test(value.version)
	) {
		throw new Error("version 格式应为 x.y.z");
	}
	// musl 变体是合法上传平台（ADR-0065）；其余未知值严格拒绝。
	const platform = parseReleasePlatform(value.platform);
	if (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) {
		throw new Error("sha256 应为 64 位小写十六进制");
	}
	if (
		typeof value.size !== "number" ||
		!Number.isSafeInteger(value.size) ||
		value.size < 1 ||
		value.size > 2_147_483_647
	) {
		throw new Error("size 应为 1–2147483647 的整数");
	}
	const result: ReleaseUploadCreateInput = {
		version: value.version,
		platform,
		sha256: value.sha256,
		size: value.size,
	};
	if (value.artifactKind !== undefined) {
		const kind = value.artifactKind;
		if (typeof kind !== "string" || (kind !== "full" && kind !== "delta")) {
			throw new Error("artifactKind 应为 full 或 delta");
		}
		result.artifactKind = kind;
	}
	if (value.fromVersion !== undefined) {
		const fromVersion = value.fromVersion;
		if (
			typeof fromVersion !== "string" ||
			(fromVersion !== "" && !/^\d+\.\d+\.\d+$/.test(fromVersion))
		) {
			throw new Error("fromVersion 应为空串或 x.y.z 格式");
		}
		result.fromVersion = fromVersion;
	}
	if (value.expectedFromVersions !== undefined) {
		const list = value.expectedFromVersions;
		if (
			!Array.isArray(list) ||
			list.length > 3 ||
			list.some(
				(item) => typeof item !== "string" || !/^\d+\.\d+\.\d+$/.test(item),
			) ||
			new Set(list).size !== list.length
		) {
			throw new Error("expectedFromVersions 应为至多 3 个不重复的 x.y.z 版本");
		}
		result.expectedFromVersions = list as string[];
	}
	if (
		platform === "linux-x64-musl" &&
		(result.artifactKind === "delta" ||
			(result.fromVersion !== undefined && result.fromVersion !== "") ||
			(result.expectedFromVersions !== undefined &&
				result.expectedFromVersions.length > 0))
	) {
		// 跨 libc 无法用二进制差集拼包，服务端同样只接受 musl 全量构件。
		throw new Error("linux-x64-musl 只接受完整构件，不接受增量包或基线列表");
	}
	if (value.notes !== undefined) {
		const notes = parseReleaseNotes(value.notes);
		if (notes !== undefined) {
			result.notes = notes;
		}
	}
	if (value.scope !== undefined) {
		const scope = parseReleaseScope(value.scope);
		if (scope !== undefined) {
			result.scope = scope;
		}
	}
	return result;
}

/** 严格解析需要刷新的分片编号。 */
export function parseReleaseUploadPartRefresh(value: unknown): {
	partNumbers: number[];
} {
	if (
		!isRecord(value) ||
		!hasOnlyKeys(value, ["partNumbers"]) ||
		!Array.isArray(value.partNumbers)
	) {
		throw new Error("body 必须且只能包含 partNumbers 数组");
	}
	const partNumbers = value.partNumbers;
	if (
		partNumbers.length < 1 ||
		partNumbers.length > 100 ||
		partNumbers.some(
			(part) => !Number.isInteger(part) || part < 1 || part > 10_000,
		) ||
		new Set(partNumbers).size !== partNumbers.length
	) {
		throw new Error("partNumbers 必须包含 1–100 个不重复的 1–10000 整数");
	}
	return { partNumbers: partNumbers as number[] };
}

/** 严格解析 Release 直传完成输入。 */
export function parseReleaseUploadComplete(value: unknown): {
	uploadedBytes: number;
} {
	if (
		!isRecord(value) ||
		!hasOnlyKeys(value, ["uploadedBytes"]) ||
		typeof value.uploadedBytes !== "number" ||
		!Number.isSafeInteger(value.uploadedBytes) ||
		value.uploadedBytes < 1 ||
		value.uploadedBytes > 2_147_483_647
	) {
		throw new Error("body 必须且只能包含有效整数 uploadedBytes");
	}
	return { uploadedBytes: value.uploadedBytes };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
	const actual = Object.keys(value);
	return (
		actual.length === keys.length && actual.every((key) => keys.includes(key))
	);
}

/** 清单签名规范化的固定键序（ADR-0063:24）；签名与验签必须共用。 */
const RELEASE_MANIFEST_KEY_ORDER = [
	"version",
	"protocolVersion",
	"kind",
	"fromVersion",
	"files",
	"nodeVersion",
	"launcherMinVersion",
	"launcher",
	"sha256",
	"artifacts",
	"layout",
] as const;

/** 判断清单文件路径是否为相对 apps/<version>/ 的安全 POSIX 路径。 */
export function isSafeReleaseFilePath(path: string): boolean {
	if (typeof path !== "string" || path.length === 0) return false;
	if (path.includes("\0") || path.includes("\\")) return false;
	if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return false;
	return path
		.split("/")
		.every(
			(segment) =>
				segment.length > 0 && segment !== "." && segment !== "..",
		);
}

/** 按固定键序生成清单规范化字节；与对象自身键序无关。 */
export function canonicalReleaseManifestJson(
	manifest: Record<string, unknown>,
): string {
	const ordered: Record<string, unknown> = {};
	for (const key of RELEASE_MANIFEST_KEY_ORDER) {
		if (Object.prototype.hasOwnProperty.call(manifest, key)) {
			ordered[key] = manifest[key];
		}
	}
	return JSON.stringify(ordered);
}

/** 严格解析清单文件条目，拒绝未知字段与不安全路径。 */
export function parseReleaseFileEntry(value: unknown): ReleaseFileEntry {
	if (
		!isRecord(value) ||
		!hasOnlyKeys(value, ["path", "sha256", "size", "mode"])
	) {
		throw new Error("文件条目必须且只能包含 path/sha256/size/mode");
	}
	if (typeof value.path !== "string" || !isSafeReleaseFilePath(value.path)) {
		throw new Error("path 应为相对 apps/<version>/ 的安全 POSIX 路径");
	}
	if (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) {
		throw new Error("sha256 应为 64 位小写十六进制");
	}
	if (
		typeof value.size !== "number" ||
		!Number.isSafeInteger(value.size) ||
		value.size < 0
	) {
		throw new Error("size 应为非负安全整数");
	}
	if (
		typeof value.mode !== "number" ||
		!Number.isInteger(value.mode) ||
		value.mode < 0 ||
		value.mode > 0o7777
	) {
		throw new Error("mode 应为合法 POSIX 权限位");
	}
	return {
		path: value.path,
		sha256: value.sha256,
		size: value.size,
		mode: value.mode,
	};
}

/** 严格解析 delta 包清单；键集合与协议版本均固定。 */
export function parseReleaseDeltaManifest(value: unknown): ReleaseDeltaManifest {
	if (
		!isRecord(value) ||
		!hasOnlyKeys(value, [
			"version",
			"protocolVersion",
			"kind",
			"fromVersion",
			"files",
		])
	) {
		throw new Error(
			"delta 清单必须且只能包含 version/protocolVersion/kind/fromVersion/files",
		);
	}
	if (
		typeof value.version !== "string" ||
		!/^\d+\.\d+\.\d+$/.test(value.version)
	) {
		throw new Error("version 格式应为 x.y.z");
	}
	if (value.protocolVersion !== CONTROL_PROTOCOL_VERSION) {
		throw new Error("protocolVersion 应为 2");
	}
	if (value.kind !== "delta") {
		throw new Error("kind 应为 delta");
	}
	if (
		typeof value.fromVersion !== "string" ||
		!/^\d+\.\d+\.\d+$/.test(value.fromVersion)
	) {
		throw new Error("fromVersion 格式应为 x.y.z");
	}
	if (!Array.isArray(value.files)) {
		throw new Error("files 应为数组");
	}
	return {
		version: value.version,
		protocolVersion: CONTROL_PROTOCOL_VERSION,
		kind: "delta",
		fromVersion: value.fromVersion,
		files: value.files.map(parseReleaseFileEntry),
	};
}

const RELEASE_VERSION_STR_RE = /^\d+\.\d+\.\d+$/;
const HEX_SHA256_STR_RE = /^[a-f0-9]{64}$/;
const ALLOWED_SIGNABLE_KEYS = new Set<string>(RELEASE_MANIFEST_KEY_ORDER);

/** 严格解析增量基线变体名称。 */
export function parseReleaseBaselineVariant(
	value: unknown,
): ReleaseBaselineVariant {
	if (
		typeof value !== "string" ||
		!(RELEASE_BASELINE_VARIANTS as readonly string[]).includes(value)
	) {
		throw new Error("variant 必须为 universal、win-x64 或 linux-x64");
	}
	return value as ReleaseBaselineVariant;
}

/** 严格解析 `musl-pty` 构建来源元数据（fail closed 拒绝伪造或非 musl 描述）。 */
export function parseMuslPtyBuildMeta(value: unknown): MuslPtyBuildMeta {
	if (
		!isRecord(value) ||
		!hasOnlyKeys(value, [
			"schema",
			"platform",
			"role",
			"runtime",
			"node",
			"compiler",
			"source",
			"ptySha256",
		])
	) {
		throw new Error(
			"build-meta 必须且只能包含 schema/platform/role/runtime/node/compiler/source/ptySha256",
		);
	}
	if (value.schema !== 1) throw new Error("build-meta.schema 必须为 1");
	if (value.platform !== "linux-x64-musl") {
		throw new Error("build-meta.platform 必须为 linux-x64-musl");
	}
	if (value.role !== "client") {
		throw new Error("build-meta.role 必须为 client");
	}
	if (
		!isRecord(value.runtime) ||
		!hasOnlyKeys(value.runtime, ["version", "sha256"]) ||
		typeof value.runtime.version !== "string" ||
		!RELEASE_VERSION_STR_RE.test(value.runtime.version) ||
		typeof value.runtime.sha256 !== "string" ||
		!HEX_SHA256_STR_RE.test(value.runtime.sha256)
	) {
		throw new Error("build-meta.runtime 必须包含合法 version 与 64 位 sha256");
	}
	if (
		!isRecord(value.node) ||
		!hasOnlyKeys(value.node, ["version", "abi"]) ||
		typeof value.node.version !== "string" ||
		value.node.version.trim().length === 0 ||
		typeof value.node.abi !== "string" ||
		value.node.abi.trim().length === 0
	) {
		throw new Error("build-meta.node 必须包含非空 version 与 abi");
	}
	if (
		typeof value.compiler !== "string" ||
		value.compiler.trim().length === 0 ||
		typeof value.source !== "string" ||
		value.source.trim().length === 0
	) {
		throw new Error("build-meta.compiler 与 source 必须为非空字符串");
	}
	if (
		typeof value.ptySha256 !== "string" ||
		!HEX_SHA256_STR_RE.test(value.ptySha256)
	) {
		throw new Error("build-meta.ptySha256 应为 64 位小写十六进制");
	}
	return {
		schema: 1,
		platform: "linux-x64-musl",
		role: "client",
		runtime: {
			version: value.runtime.version,
			sha256: value.runtime.sha256,
		},
		node: {
			version: value.node.version.trim(),
			abi: value.node.abi.trim(),
		},
		compiler: value.compiler.trim(),
		source: value.source.trim(),
		ptySha256: value.ptySha256,
	};
}

function validateArtifactDesc(value: unknown, label: string): void {
	if (!isRecord(value)) throw new Error(`${label} 必须为对象`);
	for (const key of Object.keys(value)) {
		if (!["dir", "entry", "preStart", "deps"].includes(key)) {
			throw new Error(`${label} 含未知字段: ${key}`);
		}
	}
	if (typeof value.dir !== "string" || !isSafeReleaseFilePath(value.dir)) {
		throw new Error(`${label}.dir 应为安全相对 POSIX 路径`);
	}
	if (typeof value.entry !== "string" || !isSafeReleaseFilePath(value.entry)) {
		throw new Error(`${label}.entry 应为安全相对 POSIX 路径`);
	}
	if (
		value.preStart !== undefined &&
		(typeof value.preStart !== "string" || value.preStart.trim().length === 0)
	) {
		throw new Error(`${label}.preStart 应为非空字符串`);
	}
	if (value.deps !== undefined) {
		parseReleaseArtifactDeps(value.deps);
	}
}

/** 严格校验待签名或用作基线的 Release 清单；拒绝未知键与越界路径。 */
export function parseReleaseSignableManifest(
	value: unknown,
): Record<string, unknown> {
	if (!isRecord(value)) {
		throw new Error("manifest 必须为对象");
	}
	for (const key of Object.keys(value)) {
		if (!ALLOWED_SIGNABLE_KEYS.has(key)) {
			throw new Error(`manifest 含未知字段: ${key}`);
		}
	}
	if (
		typeof value.version !== "string" ||
		!RELEASE_VERSION_STR_RE.test(value.version)
	) {
		throw new Error("manifest.version 格式应为 x.y.z");
	}
	if (value.protocolVersion !== CONTROL_PROTOCOL_VERSION) {
		throw new Error("manifest.protocolVersion 必须为 2");
	}
	if (
		value.kind !== undefined &&
		value.kind !== "full" &&
		value.kind !== "delta"
	) {
		throw new Error("manifest.kind 仅支持 full 或 delta");
	}
	if (value.kind === "delta") {
		if (
			typeof value.fromVersion !== "string" ||
			!RELEASE_VERSION_STR_RE.test(value.fromVersion)
		) {
			throw new Error("delta 清单的 fromVersion 格式应为 x.y.z");
		}
	} else if (
		value.fromVersion !== undefined &&
		(typeof value.fromVersion !== "string" ||
			!RELEASE_VERSION_STR_RE.test(value.fromVersion))
	) {
		throw new Error("manifest.fromVersion 格式应为 x.y.z");
	}
	if (
		!Array.isArray(value.files) ||
		value.files.length === 0 ||
		value.files.length > RELEASE_SIGNING_FILES_MAX
	) {
		throw new Error(
			`manifest.files 必须为长度 1-${RELEASE_SIGNING_FILES_MAX} 的数组`,
		);
	}
	const files = value.files.map(parseReleaseFileEntry);
	if (value.nodeVersion !== undefined && typeof value.nodeVersion !== "string") {
		throw new Error("manifest.nodeVersion 应为字符串");
	}
	if (
		value.launcherMinVersion !== undefined &&
		(typeof value.launcherMinVersion !== "string" ||
			!RELEASE_VERSION_STR_RE.test(value.launcherMinVersion))
	) {
		throw new Error("manifest.launcherMinVersion 格式应为 x.y.z");
	}
	if (value.sha256 !== undefined && typeof value.sha256 !== "string") {
		throw new Error("manifest.sha256 应为字符串");
	}
	if (value.layout !== undefined && value.layout !== "universal") {
		throw new Error("manifest.layout 仅支持 universal");
	}
	if (value.launcher !== undefined) {
		if (!isRecord(value.launcher) || !hasOnlyKeys(value.launcher, ["dir", "entry"])) {
			throw new Error("manifest.launcher 必须且只能包含 dir/entry");
		}
		if (
			typeof value.launcher.dir !== "string" ||
			!isSafeReleaseFilePath(value.launcher.dir) ||
			typeof value.launcher.entry !== "string" ||
			!isSafeReleaseFilePath(value.launcher.entry)
		) {
			throw new Error("manifest.launcher.dir/entry 应为安全相对 POSIX 路径");
		}
	}
	if (value.artifacts !== undefined) {
		if (!isRecord(value.artifacts)) {
			throw new Error("manifest.artifacts 必须为对象");
		}
		for (const [k, v] of Object.entries(value.artifacts)) {
			if (k !== "server" && k !== "client") {
				throw new Error(`manifest.artifacts 含未知构件: ${k}`);
			}
			validateArtifactDesc(v, `manifest.artifacts.${k}`);
		}
	}
	return { ...value, files };
}

/** 严格解析远程清单签名请求体。 */
export function parseReleaseSignManifestInput(
	value: unknown,
): ReleaseSignManifestInput {
	if (!isRecord(value) || !hasOnlyKeys(value, ["manifest"])) {
		throw new Error("请求体必须且只能包含 manifest");
	}
	return { manifest: parseReleaseSignableManifest(value.manifest) };
}

/** 严格解析增量基线清单写入请求体。 */
export function parseReleaseBaselineWriteInput(value: unknown): {
	manifest: Record<string, unknown>;
} {
	if (!isRecord(value) || !hasOnlyKeys(value, ["manifest"])) {
		throw new Error("请求体必须且只能包含 manifest");
	}
	return { manifest: parseReleaseSignableManifest(value.manifest) };
}

/** 严格解析构件依赖描述；拒绝未知字段、非法路径与非法 sha256。 */
export function parseReleaseArtifactDeps(value: unknown): ReleaseArtifactDeps {
	if (!isRecord(value) || typeof value.mode !== "string") {
		throw new Error("deps 必须为含 mode 的对象");
	}
	if (value.mode === "bundled") {
		if (!hasOnlyKeys(value, ["mode"])) {
			throw new Error("bundled 模式不得含额外字段");
		}
		return { mode: "bundled" };
	}
	if (value.mode === "vendored") {
		if (!hasOnlyKeys(value, ["mode", "dir"])) {
			throw new Error("vendored 模式必须且只能包含 mode/dir");
		}
		if (
			typeof value.dir !== "string" ||
			value.dir.length === 0 ||
			value.dir.length > 256 ||
			!isSafeReleaseFilePath(value.dir)
		) {
			throw new Error("deps.dir 应为安全相对 POSIX 路径");
		}
		return { mode: "vendored", dir: value.dir };
	}
	if (value.mode === "npm") {
		if (
			!hasOnlyKeys(value, [
				"mode",
				"packageJson",
				"lockfile",
				"hash",
				"verifyEntries",
			])
		) {
			throw new Error(
				"npm 模式必须且只能包含 mode/packageJson/lockfile/hash/verifyEntries",
			);
		}
		if (
			typeof value.packageJson !== "string" ||
			!isSafeReleaseFilePath(value.packageJson)
		) {
			throw new Error("deps.packageJson 应为安全相对路径");
		}
		if (
			typeof value.lockfile !== "string" ||
			!isSafeReleaseFilePath(value.lockfile)
		) {
			throw new Error("deps.lockfile 应为安全相对路径");
		}
		if (typeof value.hash !== "string" || !/^[a-f0-9]{64}$/.test(value.hash)) {
			throw new Error("deps.hash 应为 64 位小写十六进制");
		}
		if (
			!Array.isArray(value.verifyEntries) ||
			value.verifyEntries.length === 0 ||
			value.verifyEntries.length > 32 ||
			value.verifyEntries.some(
				(entry) => typeof entry !== "string" || !isSafeReleaseFilePath(entry),
			)
		) {
			throw new Error("deps.verifyEntries 应为 1-32 条安全相对路径");
		}
		return {
			mode: "npm",
			packageJson: value.packageJson,
			lockfile: value.lockfile,
			hash: value.hash,
			verifyEntries: [...value.verifyEntries],
		};
	}
	throw new Error("deps.mode 必须为 bundled、vendored 或 npm");
}

/** 严格解析 Launcher 特性白名单列表（去重、上限 16 项、未知项拒绝）。 */
export function parseLauncherFeatures(value: unknown): LauncherFeature[] {
	if (!Array.isArray(value) || value.length > 16) {
		throw new Error("launcherFeatures 必须为长度 0-16 的数组");
	}
	const out: LauncherFeature[] = [];
	const seen = new Set<LauncherFeature>();
	for (const item of value) {
		if (
			typeof item !== "string" ||
			!(LAUNCHER_FEATURES as readonly string[]).includes(item)
		) {
			throw new Error(`launcherFeatures 含未知特性: ${String(item)}`);
		}
		const feature = item as LauncherFeature;
		if (!seen.has(feature)) {
			seen.add(feature);
			out.push(feature);
		}
	}
	return out;
}

const LAUNCHER_VERSION_RE = /^\d+\.\d+\.\d+$/;

/** 严格解析 Launcher 语义化版本号（x.y.z）；非法值或非字符串抛错。 */
export function parseLauncherVersion(value: unknown): string {
	if (typeof value !== "string") {
		throw new Error("launcherVersion 应为 x.y.z 字符串");
	}
	const trimmed = value.trim();
	if (!LAUNCHER_VERSION_RE.test(trimmed)) {
		throw new Error("launcherVersion 格式应为 x.y.z");
	}
	return trimmed;
}

/** 可用发布构件（旧记录允许缺失 availability）。 */
export type ReleaseArchiveAvailableInfo = ReleaseArchiveBase & {
	/** 旧 Release JSON 缺失该字段时按 available 兼容解析。 */
	availability?: "available";
	/** 外部存储直连信息（ADR-0019；Local 后端无此字段） */
	storage?: ReleaseArchiveStorage;
	/** 该平台已上传的增量构件；旧记录缺省 */
	deltas?: ReleaseArchiveDelta[];
	/** 清单协议版本；旧记录缺省按 1 处理 */
	protocolVersion?: number;
	/** 该版本声明应齐备的 delta 基线版本集合；缺省按空集兼容存量 Release */
	expectedFromVersions?: string[];
};

/** 正在清理的发布构件。 */
export type ReleaseArchiveDeletingInfo = ReleaseArchiveBase & {
	availability: "deleting";
	/** 对外仅保留后端摘要；Server 内部记录另行保留定位信息用于重启恢复。 */
	storage?: ReleaseArchiveStorage;
};

/** 单个平台的发布构件信息（校验值、体积与生命周期）。 */
export type ReleaseArchiveInfo =
	| ReleaseArchiveAvailableInfo
	| ReleaseArchiveDeletingInfo
	| (ReleaseArchiveBase & {
			availability: "cleaned";
			/** 清理态禁止保留实际对象定位信息。 */
			storage?: never;
			/** 清理后保留的非敏感存储摘要，不包含对象 key。 */
			storageSummary?: ReleaseArchiveStorageSummary;
			cleanedAt: string;
			cleanupReason: ReleaseCleanupReason;
		  });

interface ReleaseArchiveBase {
	sha256: string;
	size: number;
	fileName: string;
}

/** 发布构件存储信息（ADR-0019：外部存储上传/下载双向直连）。
 * Local 后端无此字段；目标机经统一入口 302 直连存储下载。 */
export interface ReleaseArchiveStorage {
	/** 存储后端 kind（local / alibaba 等）；不包含 Provider 对象 key */
	provider: string;
	/** 分发模式：direct = 目标机经统一入口 302 直连存储 */
	mode: "direct";
}

/** 清理后保留的发布构件存储摘要。 */
export interface ReleaseArchiveStorageSummary {
	/** 原存储后端 kind */
	provider: string;
	/** 原分发模式 */
	mode: "direct";
}

/** 发布构件生命周期状态。 */
export type ReleaseArchiveAvailability = "available" | "deleting" | "cleaned";

/** 发布构件清理原因。 */
export type ReleaseCleanupReason = "retention_policy";

/** 只有正文仍可用的构件才可参与下载、编排、安装和补更。 */
export function isReleaseArchiveAvailable(
	archive: ReleaseArchiveInfo | undefined,
): archive is ReleaseArchiveAvailableInfo {
	return Boolean(
		archive &&
		(archive.availability === undefined || archive.availability === "available"),
	);
}

function isArchiveComplete(archive: ReleaseArchiveInfo | undefined): boolean {
	if (!isReleaseArchiveAvailable(archive)) return false;
	const deltas = archive.deltas ?? [];
	const present = new Set(deltas.map((delta) => delta.fromVersion));
	const expected = archive.expectedFromVersions ?? [];
	return expected.every((fromVersion) => present.has(fromVersion));
}

/**
 * release 是否已包含全部支持平台的可用构件。
 * 这是「是否可以开始编排」的判据，**不含状态条件**：上传刚完成时状态仍是 uploaded。
 * 满足以下任一即视为齐备：
 * - universal 通用构件可用且声明的 delta 基线均已到齐；
 * - 传统双平台（win-x64 与 linux-x64）构件均可用且声明的 delta 基线均已到齐。
 */
export function hasAllReleaseArchives(release: ReleaseInfo): boolean {
	const archives = release.archives ?? {};
	if (isArchiveComplete(archives.universal)) return true;
	// 双平台齐备规则不变；musl 是可选附加构件，不参与「齐备」判定（ADR-0065）。
	return REQUIRED_RELEASE_PLATFORMS.every((platform) =>
		isArchiveComplete(archives[platform]),
	);
}

/**
 * release 是否可作为补更目标：构件已齐备（universal 或双平台），且已进入客户端更新阶段或已完成。
 * 这是 Server 与 CLI 共用的唯一判定，避免两端各自复制规则产生偏差。
 */
export function isCatchUpTarget(release: ReleaseInfo): boolean {
	if (release.scope === "server-only") {
		return false;
	}
	if (
		release.status !== ReleaseStatus.UPDATING_CLIENTS &&
		release.status !== ReleaseStatus.DONE
	) {
		return false;
	}
	return hasAllReleaseArchives(release);
}

/** 从候选列表中选出最近一条补更目标（按 createdAt）；无候选时返回 null。 */
export function selectLatestCatchUpTarget(
	releases: ReleaseInfo[],
): ReleaseInfo | null {
	let latest: ReleaseInfo | null = null;
	let latestAt = Number.NEGATIVE_INFINITY;
	for (const release of releases) {
		if (!isCatchUpTarget(release)) continue;
		const at = Date.parse(release.createdAt);
		if (!Number.isFinite(at) || at <= latestAt) continue;
		latest = release;
		latestAt = at;
	}
	return latest;
}

/** Release 清理固定策略。 */
export interface ReleaseCleanupPolicy {
	successfulReleaseCount: 3;
	minimumAgeDays: 30;
	uploadSessionGraceHours: 24;
}

/** Release 清理预览中的归档候选。 */
export interface ReleaseCleanupArchiveCandidate {
	version: string;
	status: ReleaseStatus;
	archives: Array<{
		platform: ReleasePlatform;
		bytes: number;
		providerState: "ready" | "provider_unavailable";
	}>;
	bytes: number;
	reason: "retention_policy";
}

/** Release 清理预览结果。 */
export interface ReleaseCleanupPreview {
	policy: ReleaseCleanupPolicy;
	candidates: ReleaseCleanupArchiveCandidate[];
	expiredUploadSessions: { count: number; bytes: number };
	estimatedReclaimableBytes: number;
}

/** Release 清理执行中的安全问题摘要。 */
export interface ReleaseCleanupIssue {
	version?: string;
	platform?: ReleasePlatform;
	code: string;
}

/** Release 清理执行结果。 */
export interface ReleaseCleanupRunResult {
	startedAt: string;
	finishedAt: string;
	cleanedItems: number;
	cleanedBytes: number;
	alreadyMissing: number;
	failed: number;
	skipped: number;
	providerUnavailable: number;
	retryable: boolean;
	issues: ReleaseCleanupIssue[];
}

/** 由客户端注册的 os 字符串（如 "win32 10.0.26200"）映射到发布平台，未知平台返回 null */
export function platformFromOs(
	os: string | undefined | null,
): ReleasePlatform | null {
	if (!os) return null;
	const lower = os.toLowerCase();
	if (lower.startsWith("win32") || lower === "win") return "win-x64";
	if (lower.startsWith("linux")) return "linux-x64";
	return null;
}

/** release 列表项（REST 返回） */
export interface ReleaseInfo {
	version: string;
	/** 平台 -> 构件信息（上传两个平台后完整；缺失平台的目标机无法更新） */
	archives: Partial<Record<ReleasePlatform, ReleaseArchiveInfo>>;
	status: ReleaseStatus;
	/** 发版作用域（all：更新 Server 与 Client；server-only：仅更新 Server，缺省按 all） */
	scope?: ReleaseScope;
	/** 发版说明（本次发版变更内容摘要；可为空） */
	notes?: string | null;
	errorMessage?: string | null;
	/** 发版操作者（上传者身份；由 AuthGuard 注入） */
	createdByName?: string | null;
	createdVia?: string | null;
	createdAt: string;
	updatedAt: string;
	/** clientId -> 更新条目（JSON 字符串在 DB，API 层解析为对象） */
	clientStates: Record<string, ReleaseClientEntry>;
}
