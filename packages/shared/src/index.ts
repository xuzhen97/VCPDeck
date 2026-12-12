export { VERSION } from "./version.js";

// ── 传输层错误展开（Server/Client 共用诊断） ──
export { describeTransportError } from "./network.js";

// ── Client 退役/收尾生命周期（ADR-0070） ──
export {
	CLIENT_LIFECYCLE_ERROR_CODES,
	CLIENT_LIST_STATUSES,
	CLIENT_PRUNE_OFFLINE_DAYS_MAX,
	CLIENT_PRUNE_OFFLINE_DAYS_MIN,
	CLIENT_PURGE_BLOCKER_TABLES,
	ClientLifecycleProtocolError,
	parseClientListStatus,
	parseClientPruneInput,
	parseClientRetireInput,
} from "./client-lifecycle.js";
export type {
	ClientListStatus,
	ClientLifecycleErrorCode,
	ClientPruneCandidate,
	ClientPruneInput,
	ClientPrunePreview,
	ClientPruneRunResult,
	ClientPurgeBlockerTable,
	ClientPurgePreview,
	ClientPurgeResult,
	ClientRetireInput,
	ClientRetirePreview,
	ClientRetireResourceSummary,
	ClientRetireResult,
	ClientRestoreResult,
} from "./client-lifecycle.js";

// ── Client 操作者注解（ADR-0055） ──
export {
	hasClientAnnotations,
	parseClientAnnotations,
	parseClientAnnotationsInput,
} from "./client-annotations.js";
export type {
	ClientAnnotations,
	ClientAnnotationsInput,
	ClientPublicAddress,
} from "./client-annotations.js";

// ── Client 一键安装协议 ──
export {
	ClientInstallerErrorCode,
	parseClientInstallerConfigUpdate,
	parseClientInstallerNameUpdate,
	parseClientInstallerPlatform,
} from "./client-installer.js";
export type {
	ClientInstallerBootstrap,
	ClientInstallerClientStatus,
	ClientInstallerConfigInfo,
	ClientInstallerErrorCode as ClientInstallerErrorCodeType,
	ClientInstallerPlatform,
	ClientInstallerPlatformStatus,
	ClientInstallerPreflight,
	ClientLauncherInventoryEntry,
} from "./client-installer.js";

// ── 自更新协议 ──
export * from "./update.js";
export * from "./release-target.js";

// ── Git SSH 共享密钥分发协议（ADR-0037 / ADR-0038） ──
export {
	GIT_SSH_FAILURE_CODES,
	GIT_SSH_MAX_TARGETS,
	GIT_SSH_PROTOCOL_VERSION,
	GIT_SSH_TARGET_STATES,
	GitSshProtocolError,
	isGitSshFailureCode,
	isGitSshTargetState,
	parseGitSshAck,
	parseGitSshCapability,
	parseGitSshCommand,
	parseGitSshTargetInput,
} from "./git-ssh.js";
export type {
	GitSshAck,
	GitSshCapability,
	GitSshClearCommand,
	GitSshCommand,
	GitSshFailureCode,
	GitSshInstallCommand,
	GitSshPublicInfo,
	GitSshStatus,
	GitSshTargetInput,
	GitSshTargetState,
	GitSshTargetStatus,
} from "./git-ssh.js";

// ── Tailnet 管理协议（ADR-0062） ──
export {
	TAILNET_CAPABILITY,
	TAILNET_ERROR_CODES,
	TAILNET_PROTOCOL_VERSION,
	assertTailnetSecretUsable,
	isTailnetErrorCode,
	parseTailnetCapability,
	parseTailnetJobPayload,
	parseTailnetJobResult,
	parseTailnetKeyInfo,
	parseTailnetKeyInput,
	parseTailnetSecretRequest,
	parseTailnetSecretResponse,
	parseTailnetSnapshot,
	parseTailnetStatus,
} from "./tailnet.js";
export type {
	TailnetCapability,
	TailnetErrorCode,
	TailnetJobPayload,
	TailnetJobResult,
	TailnetKeyInfo,
	TailnetKeyInput,
	TailnetKeyUse,
	TailnetReuse,
	TailnetSecretExpectation,
	TailnetSecretRequest,
	TailnetSecretResponse,
	TailnetSnapshot,
	TailnetStatus,
} from "./tailnet.js";

// ── 远程 Pi 协议 ──

// ── 交互式终端协议 ──
export * from "./terminal.js";

// ── Job 日志事件链（ADR-0054） ──
export {
	JOB_LOG_CLIENT_EVENTS,
	JOB_LOG_LEVELS,
	JOB_LOG_LIMITS,
	JOB_LOG_SERVER_EVENTS,
	JobLogProtocolError,
	parseJobLogLine,
} from "./job-log.js";
export type {
	JobLogClientEvent,
	JobLogData,
	JobLogDataValue,
	JobLogEvent,
	JobLogEventName,
	JobLogLevel,
	JobLogLine,
	JobLogPage,
	JobLogServerEvent,
} from "./job-log.js";
import type { TerminalCapabilityStatus } from "./terminal.js";
import type { FrpCapabilityStatus } from "./frp-runtime.js";
import type { GitSshCapability } from "./git-ssh.js";
import type { ClientAnnotations } from "./client-annotations.js";
import type { LauncherFeature, ReleasePlatform } from "./update.js";
import type {
	TailnetCapability,
	TailnetSnapshot,
} from "./tailnet.js";
// 显式 re-export 常用类型（部分工具链不解析 export * 通配转发）
export type {
	ReleaseArchiveAvailableInfo,
	ReleaseArchiveDeletingInfo,
	ReleaseArchiveInfo,
	ReleaseArchiveStorage,
	ReleaseArchiveStorageSummary,
	ReleaseArchiveAvailability,
	ReleaseCleanupArchiveCandidate,
	ReleaseCleanupIssue,
	ReleaseCleanupPolicy,
	ReleaseCleanupPreview,
	ReleaseCleanupReason,
	ReleaseCleanupRunResult,
	ReleaseClientEntry,
	ReleaseInfo,
	ReleasePlatform,
	ReleaseUploadCreateInput,
	ReleaseUploadPart,
	ReleaseUploadSession,
	ServerShutdownNotice,
	UpdateFailed,
	UpdateManifest,
	UpdateReady,
	UpdateRequest,
	LauncherPrepareState,
	LauncherPrepareStatus,
	ReleaseArchiveDelta,
	ReleaseArtifactKind,
	ReleaseDeltaCandidate,
	ReleaseDeltaManifest,
	ReleaseFileEntry,
	ReleaseBaselineEntry,
	ReleaseBaselineVariant,
	ReleaseSignManifestInput,
	ReleaseSignManifestResult,
	ReleaseSigningKeyStatus,
	MuslPtyBuildMeta,
} from "./update.js";
export {
	ReleaseClientState,
	ReleaseStatus,
	ReleaseUploadErrorCode,
	ReleaseSigningErrorCode,
	RELEASE_SIGNING_FILES_MAX,
	MUSL_PTY_MAX_BYTES,
	RELEASE_BASELINE_LIMIT_MAX,
	RELEASE_BASELINE_VARIANTS,
	RELEASE_NOTES_MAX_LENGTH,
	parseReleaseNotes,
	parseReleaseUploadComplete,
	parseReleaseUploadCreateInput,
	parseReleaseUploadPartRefresh,
	platformFromOs,
	isReleaseArchiveAvailable,
	CONTROL_PROTOCOL_VERSION,
	ReleaseArtifactErrorCode,
	isSafeReleaseFilePath,
	canonicalReleaseManifestJson,
	parseReleaseFileEntry,
	parseReleaseDeltaManifest,
	parseReleaseBaselineVariant,
	parseMuslPtyBuildMeta,
	parseReleaseSignableManifest,
	parseReleaseSignManifestInput,
	parseReleaseBaselineWriteInput,
} from "./update.js";

// ── Event names ──
export const Events = {
	REGISTER: "register",
	HEARTBEAT: "heartbeat",
	JOB_DISPATCH: "job:dispatch",
	JOB_STDOUT: "job:stdout",
	JOB_STDERR: "job:stderr",
	JOB_DONE: "job:done",
	JOB_PROGRESS: "job:progress",
	JOB_CANCEL: "job:cancel",
	JOB_CANCELLED: "job:cancelled",
	JOB_CANCEL_FAILED: "job:cancel-failed",
	JOB_UPDATE: "job:update",
	/** Client → Server：Job 生命周期相位（ADR-0054），只承载相位不承载输出正文。 */
	JOB_LOG: "job:log",
	STATUS_REPORT: "status:report",
	TERMINAL_REQUEST: "terminal:request",
	TERMINAL_RESPONSE: "terminal:response",
	TERMINAL_OUTPUT: "terminal:output",
	TERMINAL_EXIT: "terminal:exit",
	TERMINAL_STATE: "terminal:state",
	TERMINAL_ATTACH: "terminal:attach",
	TERMINAL_DETACH: "terminal:detach",
	TERMINAL_INPUT: "terminal:input",
	TERMINAL_RESIZE: "terminal:resize",
	TERMINAL_TAKEOVER: "terminal:takeover",
	TERMINAL_ACK_OUTPUT: "terminal:ack-output",
	TERMINAL_RESYNC: "terminal:resync",
	TERMINAL_ATTACHED: "terminal:attached",
	TERMINAL_SNAPSHOT: "terminal:snapshot",
	TERMINAL_CONTROL: "terminal:control",
	TERMINAL_SESSION_STATE: "terminal:session-state",
	TERMINAL_RESYNC_REQUIRED: "terminal:resync-required",
	TERMINAL_ERROR: "terminal:error",
	UPDATE_REQUEST: "update:request",
	UPDATE_READY: "update:ready",
	UPDATE_FAILED: "update:failed",
	SERVER_SHUTDOWN: "server:shutdown",
	FRP_STATE: "frp:state",
	FRP_STATE_ACK: "frp:state-ack",
	GIT_SSH_COMMAND: "git-ssh:command",
	GIT_SSH_ACK: "git-ssh:ack",
	TASK_COMMAND: "task:command",
	TASK_COMMAND_RESULT: "task:command-result",
	TASK_EVENT: "task:event",
	/** Server ⇄ Client：Tailnet 凭据短时交付（ADR-0062），正文仅目标 socket 接收 */
	TAILNET_SECRET_REQUEST: "tailnet:secret-request",
	TAILNET_SECRET_RESPONSE: "tailnet:secret-response",
	/** Server ⇄ Client：分布式 ProjectForge 专线（ADR-0076） */
	PF_REQUEST: "pf:request",
	PF_RESPONSE: "pf:response",
	PF_PROJECTS_SYNC: "pf:projects-sync",
	/** Server → /app 浏览器：领域事件总线实时推送（ADR-0080） */
	EVENTBUS_EVENT: "eventbus:event",
} as const;

// ── Job type ──
export enum JobType {
	EXEC = "exec",
	FILE_LIST = "file.list",
	FILE_STAT = "file.stat",
	FILE_READ_TEXT = "file.readText",
	FILE_READ_RANGE = "file.readRange",
	FILE_WRITE_TEXT = "file.writeText",
	FILE_MKDIR = "file.mkdir",
	FILE_DELETE = "file.delete",
	FILE_MOVE = "file.move",
	FILE_EXPORT = "file.export",
	FILE_IMPORT = "file.import",
	FRP_CREATE = "frp.create",
	FRP_DELETE = "frp.delete",
	FRP_LIST = "frp.list",
	FRP_RECONCILE = "frp.reconcile",
	FILE_ROOTS = "file.roots",
	TAILNET_MANAGE = "tailnet.manage",
}

// ── Job status ──
export enum JobStatus {
	IDLE = "idle",
	PENDING = "pending",
	RUNNING = "running",
	WAITING_INPUT = "waiting_input",
	DONE = "done",
	ERROR = "error",
	DISCONNECTED = "disconnected",
	CANCELLED = "cancelled",
}

// ── Register / Heartbeat ──
import {
	ClientInstallationComplianceReason,
	MachineInstallationMode,
	PrivilegedCapabilityMode,
	getClientInstallationCompliance,
	parseAcpCapabilityStatus,
	parseRemoteDevCapabilityStatus,
	parseMachineInstallation,
	parseMachineFingerprint,
	parseMachineRegister,
	parsePrivilegedCapabilityStatus,
} from "./machine-register.js";
import type {
	AcpCapabilityStatus,
	ClientInstallationCompliance,
	MachineInstallationStatus,
	MachineRegister,
	PrivilegedCapabilityStatus,
	RemoteDevCapabilityStatus,
} from "./machine-register.js";
export {
	ClientInstallationComplianceReason,
	MachineInstallationMode,
	PrivilegedCapabilityMode,
	getClientInstallationCompliance,
	parseAcpCapabilityStatus,
	parseRemoteDevCapabilityStatus,
	parseMachineInstallation,
	parseMachineFingerprint,
	parseMachineRegister,
	parsePrivilegedCapabilityStatus,
	type AcpCapabilityStatus,
	type ClientInstallationCompliance,
	type MachineInstallationStatus,
	type MachineRegister,
	type PrivilegedCapabilityStatus,
	type RemoteDevCapabilityStatus,
};

/** 单盘容量与占用率（容量与使用率来自同一次 statfs） */
export interface DiskInfo {
	name: string; // Windows: "C:" / "D:"；Linux: 挂载点 "/"、"/home"
	totalMB: number; // MiB（bytes ÷ 1024²，与 totalMemMB 同口径）
	usedPercent: number; // 0-100
}

export interface Heartbeat {
	clientId: string;
	cpuPercent: number;
	memPercent: number;
	disks: DiskInfo[];
	runningJobs: string[];
	uptime: number;
}

// ── Job payloads ──
// ── Exec job dispatch（Server → Client） ──
export type ExecJobDispatch =
	| {
			jobId: string;
			type: "exec";
			mode: "command";
			command: string;
			cwd?: string;
			timeout?: number;
	  }
	| {
			jobId: string;
			type: "exec";
			mode: "script";
			executable: string;
			args: string[];
			script: string;
			cwd?: string;
			timeout?: number;
	  };

// ── Job dispatch（Server → Client，判别联合） ──
export type JobDispatch =
	| ExecJobDispatch
	| {
			jobId: string;
			type: string;
			payload: Record<string, unknown>;
			timeout?: number;
	  };

export interface JobOutput {
	jobId: string;
	text: string;
}

// ── Exec job done（Client → Server） ──
export type ExecJobDone =
	| {
			jobId: string;
			type: "exec";
			exitCode: number;
			stdout?: string;
			stderr?: string;
	  }
	| {
			jobId: string;
			type: "exec";
			error: JobError;
			stdout?: string;
			stderr?: string;
	  };

// ── Job done（Client → Server，判别联合） ──
export type JobDone =
	| ExecJobDone
	| { jobId: string; type: string; result: Record<string, unknown> }
	| { jobId: string; type: string; error: JobError };

export interface JobUpdate {
	jobId: string;
	type: string;
	status: JobStatus;
	result?: Record<string, unknown>;
	errorCode?: string;
	errorMessage?: string;
}

export interface JobCancel {
	jobId: string;
}

export interface JobCancelled {
	jobId: string;
}

export interface JobCancelFailed {
	jobId: string;
	reason: string;
}

export interface JobCreate {
	clientId: string;
	type: string;
	payload: Record<string, unknown>;
	timeout?: number;
}

export interface JobCreateResult {
	jobId: string;
	status: JobStatus;
	type: string;
}

// ── Dispatch result (internal, returned by scheduler) ──
export interface DispatchPayload {
	jobId: string;
	clientId: string;
	type: string;
	payload: Record<string, unknown>;
	timeout?: number;
}

// ── Status report (reconnect) ──
export interface JobStatusReport {
	jobId: string;
	status: "running" | "waiting_input" | "done" | "error";
	exitCode: number | null;
}

export interface StatusReport {
	clientId: string;
	jobs: JobStatusReport[];
}

// ── Client info (REST response) ──
export interface ClientInfo {
	clientId: string;
	/** 别名：默认取 hostname（重名自动加后缀），可由服务端修改；后续 CLI 寻址依据 */
	name: string;
	hostname: string;
	os: string;
	cpuModel: string;
	totalMemMB: number;
	clientVersion: string;
	capabilities: string[];
	/** 解析后的能力摘要（terminal/frp/privileged/gitSsh；无探测/损坏时为 {}） */
	capabilityDetails: {
		terminal?: TerminalCapabilityStatus;
		frp?: FrpCapabilityStatus;
		/** 可选：非交互特权能力摘要（旧 Client 缺省） */
		privileged?: PrivilegedCapabilityStatus;
		/**
		 * 可选：Git SSH 受管密钥能力摘要（ADR-0037，旧 Client 缺省即未报告）。
		 * 写入路径（register parser）与本读路径必须同时声明该字段，
		 * 否则 Server 严格投影会把 Client 已上报的 gitSsh 能力静默丢弃。
		 */
		gitSsh?: GitSshCapability;
		/** 可选：ACP Host 能力摘要（ADR-0057，旧 Client 缺省即未报告） */
		acp?: AcpCapabilityStatus;
		/** 可选：Remote Dev Session 能力摘要（ADR-0058，旧 Client 缺省即未报告） */
		remoteDev?: RemoteDevCapabilityStatus;
		/** 可选：Tailnet 管理协议能力（ADR-0062，旧 Client 缺省即未报告） */
		tailnet?: TailnetCapability;
		/** 可选：分布式 ProjectForge 能力摘要（ADR-0076，旧 Client 缺省即未报告） */
		projectforge?: import("./projectforge.js").ProjectForgeCapabilityStatus;
	};
	/** 可选：Client 实际运行的发布目标平台（ADR-0065；旧 Client 缺省即未报告） */
	releasePlatform?: ReleasePlatform;
	/** 可选：Client 本机 Launcher 上报的特性（ADR-0067；旧 Client/Launcher 缺省即未报告） */
	launcherFeatures?: LauncherFeature[];
	/** 可选：Client 最后一次在线上报的本机 Launcher 版本（x.y.z；离线持久化保留，旧 Launcher 缺省） */
	launcherVersion?: string;
	/** 可选：安装模式摘要（旧 Client 缺省表示未报告，不推断为任何模式） */
	installation?: MachineInstallationStatus;
	/** 可选：OS 确定性机器指纹（64 位 SHA-256 hex，ADR-0078；旧 Client/旧 Server 缺省） */
	machineFingerprint?: string;
	/** 可选：操作者声明的公网地址与备注（ADR-0055；旧 Server 缺省即未补充） */
	annotations?: ClientAnnotations;
	/** 可选：最近一次 Tailnet 观测摘要（ADR-0062；旧 Client/旧 Server 缺省即未报告） */
	tailnet?: TailnetSnapshot;
	online: boolean;
	cpuPercent: number | null;
	memPercent: number | null;
	disks: DiskInfo[];
	lastHeartbeatAt: string | null;
	/** 可选：退役时间 ISO（ADR-0070；活跃视图缺省，已退役视图返回）。 */
	retiredAt?: string;
	/** 可选：退役前别名快照；历史显示名回退 name → retiredName → hostname（ADR-0070）。 */
	retiredName?: string;
	/** 可选：执行退役的操作者名（ADR-0070）。 */
	retiredByName?: string | null;
	/** 可选：退役备注（ADR-0070）。 */
	retireReason?: string | null;
}

// ── Job info (REST response) ──
/** Job 传输段进度：浏览器上传或 Client 导入阶段已传输字节 / 总字节 */
export interface JobProgress {
	loaded: number;
	total: number;
}

export interface JobInfo {
	jobId: string;
	clientId: string;
	clientName: string | null;
	type: string;
	status: JobStatus;
	payload: Record<string, unknown>;
	result: Record<string, unknown> | null;
	/** 传输段进度（Storage 上传或 Client 导入时上报，无则 null） */
	progress: JobProgress | null;
	/** 远端进程超时（毫秒）；旧 Server 可能省略。 */
	timeout?: number | null;
	errorCode: string | null;
	errorMessage: string | null;
	createdAt: string;
	startedAt: string | null;
	finishedAt: string | null;
	createdByIdentityId: string | null;
	createdByName: string | null;
	createdVia: string | null;
}

// ── Job error ──
export interface JobError {
	code: string;
	message: string;
}

// ── FileRef ──
export interface FileRef {
	id: string; // DB File 表主键
	key: string; // Storage 对象路径
	url: string; // 预签名 URL（local）；外部直连 URL（alibaba，direct=true）
	method: "GET" | "PUT";
	expiresAt: number;
	headers?: Record<string, string>;
	direct?: boolean; // true = 外部直连 URL（阿里云），Client 不做同源限制
}

// ── UploadTarget ──
// local：Server 签名 URL 中转；alibaba：OSS 分片直传（预签名 URL 列表）
export type UploadTarget =
	| { kind: "proxy"; url: string; expiresAt: number }
	| {
			kind: "direct";
			fileId: string;
			uploadId: string;
			partSize: number;
			parts: Array<{ partNumber: number; url: string }>;
	  };

export interface FileUploadSessionCreate {
	clientId: string;
	rootDir: string;
	targetPath: string;
	filename: string;
	size: number;
	mimeType?: string;
	overwrite?: boolean;
}

export interface FileUploadSession {
	jobId: string;
	fileId: string;
	status: JobStatus;
	upload: UploadTarget;
}

// ── 导出直传会话（client 协商） ──
export interface FileExportSessionCreate {
	jobId: string;
	size: number;
}

export interface FileExportSession {
	fileId: string;
	uploadId: string;
	partSize: number;
	parts: Array<{ partNumber: number; url: string }>;
}

// ── File job payload ──
import {
	FILE_PATH_MAX_LENGTH,
	FILE_PREVIEW_MAX_BYTES,
	FILE_RANGE_MAX_BYTES,
	FILE_TEXT_MAX_BYTES,
	parseFileJobPayload,
} from "./files.js";
import type {
	FileEntry,
	FileExecutionContext,
	FileExecutionMode,
	FileExportPurpose,
	FileReadRangePayload,
	FileReadRangeResult,
	FileShortcut,
} from "./files.js";
export {
	FILE_PATH_MAX_LENGTH,
	FILE_PREVIEW_MAX_BYTES,
	FILE_RANGE_MAX_BYTES,
	FILE_TEXT_MAX_BYTES,
	parseFileJobPayload,
	type FileEntry,
	type FileExecutionContext,
	type FileExecutionMode,
	type FileExportPurpose,
	type FileReadRangePayload,
	type FileReadRangeResult,
	type FileShortcut,
};

export interface FileListPayload {
	path: string;
	rootDir: string;
}
export interface FileStatPayload {
	path: string;
	rootDir: string;
}
export interface FileReadTextPayload {
	path: string;
	rootDir: string;
	maxBytes?: number;
}
export interface FileWriteTextPayload {
	path: string;
	rootDir: string;
	content: string;
	expectedMtimeMs?: number;
	force?: boolean;
	createOnly?: boolean;
}
export interface FileMkdirPayload {
	path: string;
	rootDir: string;
}
export interface FileDeletePayload {
	path: string;
	rootDir: string;
	recursive?: boolean;
}
export interface FileMovePayload {
	source: string;
	destination: string;
	rootDir: string;
	overwrite?: boolean;
}
export interface FileExportPayload {
	path: string;
	rootDir: string;
	uploadRef: FileRef;
	purpose?: FileExportPurpose;
}
export interface FileImportPayload {
	targetPath: string;
	rootDir: string;
	downloadRef: FileRef;
	size: number;
	overwrite?: boolean;
}

// ── File roots result ──
export interface FileRootsResult {
	roots: string[];
	shortcuts?: FileShortcut[];
	executionContext?: FileExecutionContext;
}

// ── File job result ──
export interface FileListResult {
	entries: FileEntry[];
	executionContext?: FileExecutionContext;
}
export type FileStatResult = FileEntry & {
	executionContext?: FileExecutionContext;
};
export interface FileReadTextResult {
	content: string;
	size: number;
	mtimeMs?: number;
	isBinary?: boolean;
	lineEnding?: "lf" | "crlf";
	mimeGuess?: string;
	executionContext?: FileExecutionContext;
}
export interface FileChangeResult {
	path: string;
	size?: number;
	mtimeMs?: number;
	executionContext?: FileExecutionContext;
}
export interface FileTransferResult {
	fileId: string;
	key: string;
	size: number;
	sha256: string;
}

// ── File 稳定错误码 ──
export const FileErrorCode = {
	PATH_NOT_FOUND: "PATH_NOT_FOUND",
	PATH_NOT_ALLOWED: "PATH_NOT_ALLOWED",
	PATH_CONFLICT: "PATH_CONFLICT",
	IO_ERROR: "IO_ERROR",
	SIZE_EXCEEDED: "SIZE_EXCEEDED",
	SHA256_MISMATCH: "SHA256_MISMATCH",
	PROTECTED_PATH: "PROTECTED_PATH",
	PERMISSION_DENIED: "PERMISSION_DENIED",
	FILE_BUSY: "FILE_BUSY",
	FILE_MODIFIED: "FILE_MODIFIED",
	BINARY_FILE: "BINARY_FILE",
	UNSUPPORTED_FILE_TYPE: "UNSUPPORTED_FILE_TYPE",
	ELEVATION_UNAVAILABLE: "ELEVATION_UNAVAILABLE",
	EPHEMERAL_CONTENT_LOST: "EPHEMERAL_CONTENT_LOST",
} as const;
export type FileErrorCode = (typeof FileErrorCode)[keyof typeof FileErrorCode];

// ── 认证 ──

export interface ActorContext {
	identityId: string;
	displayName: string;
	isAdmin: boolean;
	credentialId: string | null;
	sessionId: string | null;
	source: "web" | "cli" | "mcp-oauth";
	/** MCP OAuth 令牌绑定的目标 Profile；非 mcp-oauth 为 undefined。 */
	oauthProfileSlug?: string;
	requestId: string;
}

export const AuthErrorCode = {
	AUTH_REQUIRED: "AUTH_REQUIRED",
	AUTH_INVALID: "AUTH_INVALID",
	AUTH_EXPIRED: "AUTH_EXPIRED",
	AUTH_REVOKED: "AUTH_REVOKED",
	IDENTITY_DISABLED: "IDENTITY_DISABLED",
	FORBIDDEN: "FORBIDDEN",
} as const;

export interface LoginRequest {
	username: string;
	password: string;
}

export interface LoginResponse {
	identity: {
		id: string;
		username: string;
		displayName: string;
		isAdmin: boolean;
	};
}

export interface IdentityInfo {
	id: string;
	username: string;
	displayName: string;
	isAdmin: boolean;
	disabledAt: string | null;
	createdAt: string;
}

export interface CreateIdentityRequest {
	username: string;
	password: string;
	displayName: string;
}

export interface UpdateMeRequest {
	username?: string;
	password?: string;
	currentPassword: string;
}

/** Token 加密托管与查看相关稳定错误码（ADR-0072）。 */
export const AuthTokenErrorCode = {
	SESSION_REQUIRED: "AUTH_SESSION_REQUIRED",
	NOT_FOUND: "AUTH_TOKEN_NOT_FOUND",
	NOT_REVEALABLE: "AUTH_TOKEN_NOT_REVEALABLE",
	KEY_UNAVAILABLE: "AUTH_TOKEN_KEY_UNAVAILABLE",
} as const;
export type AuthTokenErrorCode =
	(typeof AuthTokenErrorCode)[keyof typeof AuthTokenErrorCode];

export interface CreateTokenRequest {
	label: string;
}

export interface TokenInfo {
	id: string;
	label: string;
	lastUsedAt: string | null;
	expiresAt: string | null;
	revokedAt: string | null;
	createdAt: string;
	/** 服务端是否托管了该 Token 的可解密密文（历史仅哈希记录为 false）。 */
	canReveal: boolean;
}

export interface CreateTokenResponse {
	id: string;
	token: string;
	label: string;
}

export interface RevealTokenResponse {
	id: string;
	label: string;
	token: string;
	revokedAt: string | null;
}

// ── 存储后端类型 ──
export const StorageProviderKind = {
	LOCAL: "local",
} as const;
export type StorageProviderKind =
	(typeof StorageProviderKind)[keyof typeof StorageProviderKind];

// ── FRP 端口映射 ──

/** FRP 映射控制面状态。 */
export const FRP_MAPPING_STATUSES = [
	"provisioning",
	"active",
	"inactive",
	"deleting",
	"error",
	"reconciling",
] as const;
export type FrpMappingStatus = (typeof FRP_MAPPING_STATUSES)[number];

/** FRP 写操作稳定错误码。 */
export const FRP_ERROR_CODES = [
	"FRPS_DASHBOARD_REQUIRED",
	"FRPS_DASHBOARD_UNREACHABLE",
	"FRPS_DASHBOARD_AUTH_FAILED",
	"FRP_PROXY_NAME_CONFLICT",
	"FRP_PROXY_CONFIRM_TIMEOUT",
	"FRP_PROXY_REMOVE_TIMEOUT",
	"FRP_OPERATION_TIMEOUT",
	"FRP_ROLLBACK_FAILED",
	"FRPC_NOT_FOUND",
	"FRPC_START_FAILED",
	"FRPC_STOP_FAILED",
	"FRP_RECONCILE_BUSY",
	"FRP_RECONCILE_FAILED",
	"FRP_RUNTIME_GENERATION_STALE",
	"FRP_RUNTIME_STATE_INVALID",
	"FRP_RECONCILE_TIMEOUT",
	"FRP_CLIENT_NOT_FOUND",
	"FRP_CLIENT_OFFLINE",
	"FRP_CLIENT_NO_FRP_CAPABILITY",
	"FRP_PORT_OUT_OF_RANGE",
	"FRP_PORT_CONFLICT",
	"FRP_INSTANCE_NOT_FOUND",
	"FRP_INSTANCE_CONFLICT",
] as const;
export type FrpErrorCode = (typeof FRP_ERROR_CODES)[number];

/** FRP 信任边界输入错误。 */
export class FrpProtocolError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "FrpProtocolError";
	}
}

export const FrpJobType = {
	FRP_CREATE: "frp.create",
	FRP_DELETE: "frp.delete",
	FRP_LIST: "frp.list",
	FRP_RECONCILE: "frp.reconcile",
} as const;
export type FrpJobType = (typeof FrpJobType)[keyof typeof FrpJobType];

/** frp.create payload（Server → Client） */
export interface FrpCreatePayload {
	mappingId: string;
	name: string;
	proxyType: "tcp" | "http" | "https";
	localIp: string;
	localPort: number;
	remotePort?: number;
	customDomain?: string;
	frpsInfo: {
		serverAddr: string;
		serverPort: number;
		authToken: string;
	};
}

/** frp.delete payload（Server → Client） */
export interface FrpDeletePayload {
	mappingId: string;
	name: string;
	/** 创建确认失败时，关联等待回滚结果的原始 create Job。 */
	rollbackOfJobId?: string;
}

/** frp.create / frp.delete 的 JOB_DONE 结果 */
export interface FrpCreateResult {
	mappingId: string;
	status: "active" | "error";
}

export interface FrpDeleteResult {
	mappingId: string;
	deleted: boolean;
}

/** frp.list 的 JOB_DONE 结果 */
export interface FrpListResult {
	mappings: {
		id: string;
		name: string;
		proxyType: string;
		localPort: number;
		remotePort: number | null;
		status: string;
	}[];
}

/** REST API 返回的映射信息。 */
export interface FrpMappingInfo {
	id: string;
	clientId: string;
	frpsInstanceId: string | null;
	name: string;
	proxyType: "tcp" | "http" | "https";
	localIp: string;
	localPort: number;
	remotePort: number | null;
	customDomain: string | null;
	status: FrpMappingStatus;
	publicUrl: string | null;
	operationJobId: string | null;
	errorCode: FrpErrorCode | null;
	errorMessage: string | null;
	createdAt: string;
	updatedAt: string;
}

/** 通用分页包装 */
export interface PaginatedResult<T> {
	data: T[];
	total: number;
	page: number;
	pageSize: number;
	totalPages: number;
}

/** Storage 分享状态。 */
export type StorageShareStatus = "active" | "revoked" | "invalid";

/** Storage 分享管理信息；不包含 Token 或 Provider URL。 */
export interface StorageShareInfo {
	id: string;
	fileId: string | null;
	filename: string;
	mimeType: string | null;
	storageKind: string;
	status: StorageShareStatus;
	previewable: boolean;
	createdByIdentityId: string | null;
	createdByName: string | null;
	createdVia: string | null;
	createdAt: string;
	revokedAt: string | null;
	revokedByIdentityId: string | null;
	invalidatedAt: string | null;
	invalidReason: string | null;
}

/** 创建 Storage 分享请求。 */
export interface CreateStorageShareRequest {
	fileId: string;
}

/** 创建 Storage 分享结果；sharePath 只在创建响应返回。 */
export interface CreateStorageShareResult extends StorageShareInfo {
	sharePath: string;
}

/** Storage 分享相关稳定错误码。 */
export const StorageShareErrorCode = {
	FILE_NOT_SHAREABLE: "FILE_NOT_SHAREABLE",
	STORAGE_PROVIDER_MISMATCH: "STORAGE_PROVIDER_MISMATCH",
	STORAGE_SHARE_NOT_FOUND: "STORAGE_SHARE_NOT_FOUND",
	FILE_HAS_ACTIVE_SHARES: "FILE_HAS_ACTIVE_SHARES",
} as const;
export type StorageShareErrorCode =
	(typeof StorageShareErrorCode)[keyof typeof StorageShareErrorCode];

/** 创建映射 REST 请求体。 */
export interface FrpMappingCreateRequest {
	clientId: string;
	name?: string;
	proxyType: "tcp" | "http" | "https";
	localIp?: string;
	localPort: number;
	remotePort?: number;
	customDomain?: string;
	frpsInstanceId?: string;
	timeoutSeconds?: number;
}

/** 解析 FRP Dashboard 确认时限，默认 30 秒。 */
export function parseFrpOperationTimeout(value: unknown): number {
	const parsed = value === undefined ? 30 : Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > 300) {
		throw new FrpProtocolError("timeoutSeconds 必须是 1–300 的整数");
	}
	return parsed;
}

/** 严格解析创建映射 REST 请求。 */
export function parseFrpMappingCreateRequest(
	value: unknown,
): FrpMappingCreateRequest & { localIp: string; timeoutSeconds: number } {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new FrpProtocolError("FRP 创建请求必须是对象");
	}
	const input = value as Record<string, unknown>;
	const allowed = new Set([
		"clientId",
		"name",
		"proxyType",
		"localIp",
		"localPort",
		"remotePort",
		"customDomain",
		"frpsInstanceId",
		"timeoutSeconds",
	]);
	for (const key of Object.keys(input)) {
		if (!allowed.has(key)) throw new FrpProtocolError(`FRP 创建请求含未知字段 ${key}`);
	}
	const clientId = frpString(input.clientId, "clientId", 128);
	const proxyType = input.proxyType;
	if (proxyType !== "tcp" && proxyType !== "http" && proxyType !== "https") {
		throw new FrpProtocolError("proxyType 必须是 tcp、http 或 https");
	}
	const localPort = frpPort(input.localPort, "localPort");
	const name = optionalFrpString(input.name, "name", 64, /^[A-Za-z0-9._-]+$/);
	const localIp = optionalFrpString(
		input.localIp,
		"localIp",
		255,
		/^[A-Za-z0-9.:%_-]+$/,
	) ?? "127.0.0.1";
	const frpsInstanceId = optionalFrpString(
		input.frpsInstanceId,
		"frpsInstanceId",
		128,
	);
	const remotePort =
		input.remotePort === undefined
			? undefined
			: frpPort(input.remotePort, "remotePort");
	const customDomain = optionalFrpString(
		input.customDomain,
		"customDomain",
		253,
		/^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/,
	);
	if (proxyType === "tcp" && customDomain) {
		throw new FrpProtocolError("TCP 映射不允许 customDomain");
	}
	if (proxyType !== "tcp" && remotePort !== undefined) {
		throw new FrpProtocolError("HTTP/HTTPS 映射不允许 remotePort");
	}
	if (proxyType !== "tcp" && !customDomain) {
		throw new FrpProtocolError("HTTP/HTTPS 映射必须提供 customDomain");
	}
	return {
		clientId,
		...(name ? { name } : {}),
		proxyType,
		localIp,
		localPort,
		...(remotePort !== undefined ? { remotePort } : {}),
		...(customDomain ? { customDomain } : {}),
		...(frpsInstanceId ? { frpsInstanceId } : {}),
		timeoutSeconds: parseFrpOperationTimeout(input.timeoutSeconds),
	};
}

function frpString(
	value: unknown,
	field: string,
	maxLength: number,
	pattern?: RegExp,
): string {
	if (
		typeof value !== "string" ||
		value.length < 1 ||
		value.length > maxLength ||
		value !== value.trim() ||
		(pattern && !pattern.test(value))
	) {
		throw new FrpProtocolError(`${field} 格式无效`);
	}
	return value;
}

function optionalFrpString(
	value: unknown,
	field: string,
	maxLength: number,
	pattern?: RegExp,
): string | undefined {
	return value === undefined ? undefined : frpString(value, field, maxLength, pattern);
}

function frpPort(value: unknown, field: string): number {
	if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 65535) {
		throw new FrpProtocolError(`${field} 必须是 1–65535 的整数`);
	}
	return value as number;
}

// ── FRP 实例配置 ──

/** DB 中存储的 frps 实例信息（REST 返回） */
export interface FrpsInstanceInfo {
	id: string;
	name: string;
	serverAddr: string;
	serverPort: number;
	authToken: string;
	dashboardScheme: string;
	dashboardHost: string | null;
	dashboardPort: number;
	dashboardUser: string;
	dashboardPassword: string;
	portRangeStart: number;
	portRangeEnd: number;
	isDefault: boolean;
	createdAt: string;
	updatedAt: string;
}

/** 创建 frps 实例请求体 */
export interface FrpsInstanceCreateRequest {
	name: string;
	serverAddr: string;
	serverPort?: number;
	authToken?: string;
	dashboardScheme?: "http" | "https";
	dashboardHost?: string;
	dashboardPort?: number;
	dashboardUser?: string;
	dashboardPassword?: string;
	portRangeStart?: number;
	portRangeEnd?: number;
	isDefault?: boolean;
}

/** 更新 frps 实例请求体（所有字段可选） */
export interface FrpsInstanceUpdateRequest {
	name?: string;
	serverAddr?: string;
	serverPort?: number;
	authToken?: string;
	dashboardScheme?: "http" | "https";
	dashboardHost?: string | null;
	dashboardPort?: number;
	dashboardUser?: string;
	dashboardPassword?: string;
	portRangeStart?: number;
	portRangeEnd?: number;
	isDefault?: boolean;
}

/** 健康检查返回体 */
export interface ProbeResult {
	ok: boolean;
	tcpReachable: boolean;
	tcpLatencyMs: number;
	dashboardReachable: boolean;
	authValid: boolean;
	serverInfo?: { version: string };
	error?: string;
	proxies: {
		/** 在线隧道数（FRPS 已建立） */
		online: number;
		/** 历史残留数：frpc 已断开，FRPS 仍保留其统计条目（conf 为空、端口已释放） */
		offline: number;
		/** online + offline，等于 list 长度 */
		total: number;
		byType: { tcp: number; http: number; https: number };
		/** status: online = FRPS 已建立隧道；offline = 残留条目（frpc 已断开，尚未从列表移除） */
		list: { name: string; proxyType: string; remotePort: number | null; status: "online" | "offline" }[];
		usedPorts: number[];
	} | null;
}

// ── FRP Runtime Reconciliation Protocol v1 ──
export {
	FRP_RECONCILE_PROTOCOL_VERSION,
	parseFrpCapabilityStatus,
	parseFrpReconcilePayload,
	parseFrpReconcileResult,
	parseFrpRuntimeStateAck,
	parseFrpRuntimeStateReport,
} from "./frp-runtime.js";
export type {
	FrpCapabilityStatus,
	FrpReconcilePayload,
	FrpReconcileResult,
	FrpRecoveryOwner,
	FrpRuntimeMappingSnapshot,
	FrpRuntimeStateAck,
	FrpRuntimeStateReport,
	FrpRuntimeStatus,
} from "./frp-runtime.js";

// ── 功能条目（ADR-0056）：操作者/Agent 声明的调用契约与验证证据 ──
export {
	FEATURE_ERROR_CODES,
	FEATURE_SCOPES,
	FEATURE_STALE_AFTER_DAYS,
	FEATURE_STATUSES,
	FEATURE_VERIFICATION_SOURCES,
	FeatureProtocolError,
	getFeatureFreshness,
	parseFeatureContract,
	parseFeatureCreateInput,
	parseFeatureInputs,
	parseFeatureInvocation,
	parseFeatureUpdateInput,
	parseFeatureVerificationReport,
} from "./feature.js";
export type {
	FeatureCreateInput,
	FeatureErrorCode,
	FeatureFreshness,
	FeatureInfo,
	FeatureInputParam,
	FeatureInvocation,
	FeatureScope,
	FeatureStatus,
	FeatureUpdateInput,
	FeatureVerification,
	FeatureVerificationSource,
} from "./feature.js";

// ── A2A v1.0 对外契约与 ACP 适配器事件（ADR-0057） ──
export * from "./a2a.js";
export * from "./acp.js";
export * from "./task-client.js";

// ── MCP Server 与懒加载 Gateway 契约（ADR-0068 / ADR-0073 / ADR-0075） ──
export * from "./mcp.js";
export * from "./mcp-oauth.js";

// ── 受管出站代理池契约（ADR-0074） ──
export * from "./proxy.js";

// ── 分布式 ProjectForge 契约（ADR-0076） ──
export * from "./projectforge.js";

// ── VCPToolBox 记忆与 OneRing 桥接契约（ADR-0077） ──
export * from "./vcp-bridge.js";

// ── 工作机本机 Client 感知契约（ADR-0078） ──
export * from "./local-client.js";

// ── VCP Hook 跨宿主纯逻辑内核（ADR-0077 / ADR-0079） ──
export * from "./vcp-hook-core.js";

// ── 统一领域事件总线契约（ADR-0080） ──
export * from "./event-bus.js";

// ── 统一消息通知系统契约（ADR-0081） ──
export * from "./notification.js";
