/**
 * 分布式 ProjectForge（V 工程）跨运行时协议契约（ADR-0076）。
 *
 * 本模块零 Node 依赖，供 Shared / Server / Client / SDK / CLI / Frontend 共用。
 * 所有跨信任边界载荷必须先经过 `parse*` 严格校验，拒绝未知命令、越界字段或伪造身份。
 */

export const PROJECTFORGE_CAPABILITY = "projectforge" as const;
export const PROJECTFORGE_PROTOCOL_VERSION = 1 as const;
/** 本机直连 ProjectForge HTTP 端点默认回环端口（ADR-0085）。 */
export const PROJECTFORGE_LOCAL_DEFAULT_PORT = 28765 as const;
/** 本机发现文件 `local-endpoint.json` 结构版本。 */
export const PROJECTFORGE_LOCAL_ENDPOINT_VERSION = 1 as const;
/** 集群本机直连认证 Token 最小字符长度。 */
export const PROJECTFORGE_LOCAL_TOKEN_MIN_LENGTH = 24 as const;
export const PROJECTFORGE_LOCAL_TOKEN_MAX_LENGTH = 256 as const;

export const PROJECTFORGE_DEFAULT_TIMEOUT_MS = 30_000;
export const PROJECTFORGE_MIN_TIMEOUT_MS = 1_000;
export const PROJECTFORGE_MAX_TIMEOUT_MS = 180_000;
export const PROJECTFORGE_MAX_SYNC_PROJECTS = 1000;

export const PROJECTFORGE_ERROR_CODES = {
	CLIENT_OFFLINE: "PF_CLIENT_OFFLINE",
	UNSUPPORTED: "PF_UNSUPPORTED",
	BINARY_NOT_FOUND: "PF_BINARY_NOT_FOUND",
	SCHEMA_MISMATCH: "PF_SCHEMA_MISMATCH",
	REQUEST_TIMEOUT: "PF_REQUEST_TIMEOUT",
	PROTOCOL_INVALID: "PF_PROTOCOL_INVALID",
	COMMAND_FAILED: "PF_COMMAND_FAILED",
	RESPONSE_TOO_LARGE: "PF_RESPONSE_TOO_LARGE",
	WORKSPACE_NOT_FOUND: "PF_WORKSPACE_NOT_FOUND",
	PROJECT_NOT_FOUND: "PF_PROJECT_NOT_FOUND",
	UNAUTHORIZED: "PF_UNAUTHORIZED",
	LOCAL_AUTH_NOT_READY: "PF_LOCAL_AUTH_NOT_READY",
} as const;

export type ProjectForgeErrorCode =
	(typeof PROJECTFORGE_ERROR_CODES)[keyof typeof PROJECTFORGE_ERROR_CODES];

export class ProjectForgeProtocolError extends Error {
	readonly code = PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID;
	constructor(message: string) {
		super(message);
		this.name = "ProjectForgeProtocolError";
	}
}

export const PROJECTFORGE_COMMANDS = [
	// 工作区治理（由 Server 统一管理，Client 持久化）
	"ListWorkspaces",
	"UpsertWorkspace",
	"RemoveWorkspace",
	"SetActiveWorkspace",
	// 工程与待办/报告
	"CreateProject",
	"ListProjects",
	"SearchProjects",
	"GetProject",
	"UpdateTodos",
	"SubmitReport",
	"DeleteProjects",
	"RestoreProjects",
	"PurgeProjects",
	// 代码检索与链路分析
	"ReadCode",
	"Outline",
	"FindSymbol",
	"References",
	"Trace",
	"Query",
	// 原子编辑与代码搬运
	"EditCode",
	"ResolveEdit",
	"CreateFile",
	"RemoveFile",
	"MoveFile",
	"MoveCode",
	"CopyCode",
	// 历史与回退
	"Rollback",
	"SearchHistory",
	"GetNodeDiff",
	// 试跑与终端执行
	"EvalSymbol",
	"Bash",
] as const;

export type ProjectForgeCommand = (typeof PROJECTFORGE_COMMANDS)[number];

/** 会影响工程列表/进度摘要的命令集合（执行成功后触发增量投影同步）。 */
export const PROJECTFORGE_MUTATING_COMMANDS: ReadonlySet<ProjectForgeCommand> =
	new Set<ProjectForgeCommand>([
		"CreateProject",
		"UpdateTodos",
		"SubmitReport",
		"DeleteProjects",
		"RestoreProjects",
		"PurgeProjects",
		"EditCode",
		"ResolveEdit",
		"CreateFile",
		"RemoveFile",
		"MoveFile",
		"MoveCode",
		"CopyCode",
		"Rollback",
	]);

export const PROJECTFORGE_PROJECT_STATUSES = [
	"active",
	"review",
	"accepted",
] as const;
export type ProjectForgeProjectStatus =
	(typeof PROJECTFORGE_PROJECT_STATUSES)[number];

export interface ProjectForgeCapabilityStatus {
	available: boolean;
	protocolVersion: number;
	serviceSchemaVersion?: number;
	binaryFound: boolean;
	workspaceCount: number;
	/** 本机回环 ProjectForge 监听端口（ADR-0087，由 Client 上报便于跨用户发现）。 */
	localPort?: number;
	code?: "BINARY_NOT_FOUND" | "SCHEMA_MISMATCH" | "DISABLED";
}

export interface ProjectForgeWorkspaceInfo {
	id: string;
	alias: string;
	path: string;
	enabled: boolean;
	active?: boolean;
}

export interface ProjectForgeWorkspaceUpsertInput {
	id?: string;
	alias: string;
	path: string;
	enabled?: boolean;
	setActive?: boolean;
}

export interface ProjectForgeInvokeInput {
	command: ProjectForgeCommand;
	params: Record<string, unknown>;
	timeoutMs?: number;
}

export interface ProjectForgeClientRequest {
	requestId: string;
	protocolVersion: number;
	command: ProjectForgeCommand;
	/** 经 Server 鉴权并强制注入的操作者署名（Client 不接受调用方伪造） */
	actorName: string;
	params: Record<string, unknown>;
	timeoutMs: number;
}

export interface ProjectForgeClientResponse {
	requestId: string;
	ok: boolean;
	data?: unknown;
	error?: {
		code: string;
		message: string;
		statusCode?: number;
	};
	durationMs: number;
}

export interface ProjectForgeProjectSummary {
	projectId: string;
	name: string;
	workspaceId: string | null;
	workspaceAlias: string | null;
	status: ProjectForgeProjectStatus;
	deletedAt: string | null;
	todoDone: number;
	todoTotal: number;
	hasReport: boolean;
	latestBatchId: number | null;
	latestReason: string | null;
	updatedAt: string;
}

export interface ProjectForgeProjectsSyncPayload {
	protocolVersion: number;
	full: boolean;
	projects: ProjectForgeProjectSummary[];
	purgedProjectIds?: string[];
}

export interface ProjectForgeRemoteProjectItem extends ProjectForgeProjectSummary {
	clientId: string;
	clientName: string;
	clientOnline: boolean;
	syncedAt: string;
}

export interface ProjectForgeClientOverview {
	clientId: string;
	name: string;
	hostname: string;
	os: string;
	online: boolean;
	projectforge: ProjectForgeCapabilityStatus | null;
	projectCount: number;
}

export interface ProjectForgeAuditInfo {
	id: string;
	clientId: string;
	command: string;
	projectId: string | null;
	actorName: string;
	ok: boolean;
	errorCode: string | null;
	durationMs: number;
	createdAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireNonEmptyString(
	value: unknown,
	field: string,
	maxLength: number,
): string {
	if (typeof value !== "string") {
		throw new ProjectForgeProtocolError(`${field} 必须为字符串`);
	}
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > maxLength) {
		throw new ProjectForgeProtocolError(
			`${field} 长度必须在 1-${maxLength} 之间`,
		);
	}
	if (trimmed.includes("\0")) {
		throw new ProjectForgeProtocolError(`${field} 不能包含 NUL 字节`);
	}
	return trimmed;
}

function optionalString(
	value: unknown,
	field: string,
	maxLength: number,
): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "string") {
		throw new ProjectForgeProtocolError(`${field} 必须为字符串或 null`);
	}
	if (value.includes("\0")) {
		throw new ProjectForgeProtocolError(`${field} 不能包含 NUL 字节`);
	}
	return value.slice(0, maxLength);
}

export function isProjectForgeCommand(
	value: unknown,
): value is ProjectForgeCommand {
	return (
		typeof value === "string" &&
		(PROJECTFORGE_COMMANDS as readonly string[]).includes(value)
	);
}

export function normalizeProjectForgeTimeout(value: unknown): number {
	if (value === undefined) return PROJECTFORGE_DEFAULT_TIMEOUT_MS;
	if (
		typeof value !== "number" ||
		!Number.isInteger(value) ||
		value < PROJECTFORGE_MIN_TIMEOUT_MS ||
		value > PROJECTFORGE_MAX_TIMEOUT_MS
	) {
		throw new ProjectForgeProtocolError(
			`timeoutMs 必须为 ${PROJECTFORGE_MIN_TIMEOUT_MS}-${PROJECTFORGE_MAX_TIMEOUT_MS} 的整数`,
		);
	}
	return value;
}

export function parseProjectForgeCapabilityStatus(
	value: unknown,
): ProjectForgeCapabilityStatus {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("projectforge capability 必须为对象");
	}
	const allowed = new Set([
		"available",
		"protocolVersion",
		"serviceSchemaVersion",
		"binaryFound",
		"workspaceCount",
		"localPort",
		"code",
	]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(
				`projectforge capability 含未知字段 ${key}`,
			);
		}
	}
	if (typeof value.available !== "boolean") {
		throw new ProjectForgeProtocolError("projectforge.available 必须为 boolean");
	}
	if (
		typeof value.protocolVersion !== "number" ||
		!Number.isInteger(value.protocolVersion) ||
		value.protocolVersion < 1
	) {
		throw new ProjectForgeProtocolError(
			"projectforge.protocolVersion 必须为正整数",
		);
	}
	if (typeof value.binaryFound !== "boolean") {
		throw new ProjectForgeProtocolError(
			"projectforge.binaryFound 必须为 boolean",
		);
	}
	if (
		typeof value.workspaceCount !== "number" ||
		!Number.isInteger(value.workspaceCount) ||
		value.workspaceCount < 0
	) {
		throw new ProjectForgeProtocolError(
			"projectforge.workspaceCount 必须为非负整数",
		);
	}
	let serviceSchemaVersion: number | undefined;
	if (value.serviceSchemaVersion !== undefined) {
		if (
			typeof value.serviceSchemaVersion !== "number" ||
			!Number.isInteger(value.serviceSchemaVersion) ||
			value.serviceSchemaVersion < 1
		) {
			throw new ProjectForgeProtocolError(
				"projectforge.serviceSchemaVersion 必须为正整数",
			);
		}
		serviceSchemaVersion = value.serviceSchemaVersion;
	}
	let localPort: number | undefined;
	if (value.localPort !== undefined) {
		if (
			typeof value.localPort !== "number" ||
			!Number.isInteger(value.localPort) ||
			value.localPort < 1 ||
			value.localPort > 65535
		) {
			throw new ProjectForgeProtocolError(
				"projectforge.localPort 必须为 1–65535 的整数",
			);
		}
		localPort = value.localPort;
	}
	let code: ProjectForgeCapabilityStatus["code"];
	if (value.code !== undefined) {
		if (
			value.code !== "BINARY_NOT_FOUND" &&
			value.code !== "SCHEMA_MISMATCH" &&
			value.code !== "DISABLED"
		) {
			throw new ProjectForgeProtocolError(
				`projectforge.code 非法: ${String(value.code)}`,
			);
		}
		code = value.code;
	}
	return {
		available: value.available,
		protocolVersion: value.protocolVersion,
		...(serviceSchemaVersion !== undefined ? { serviceSchemaVersion } : {}),
		binaryFound: value.binaryFound,
		workspaceCount: value.workspaceCount,
		...(localPort !== undefined ? { localPort } : {}),
		...(code !== undefined ? { code } : {}),
	};
}

export function parseWorkspaceUpsertInput(
	value: unknown,
): ProjectForgeWorkspaceUpsertInput {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("工作区请求体必须为对象");
	}
	const allowed = new Set(["id", "alias", "path", "enabled", "setActive"]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`工作区请求含未知字段 ${key}`);
		}
	}
	const id =
		value.id === undefined
			? undefined
			: requireNonEmptyString(value.id, "id", 128);
	const alias = requireNonEmptyString(value.alias, "alias", 64);
	const wsPath = requireNonEmptyString(value.path, "path", 1024);
	if (value.enabled !== undefined && typeof value.enabled !== "boolean") {
		throw new ProjectForgeProtocolError("enabled 必须为 boolean");
	}
	if (value.setActive !== undefined && typeof value.setActive !== "boolean") {
		throw new ProjectForgeProtocolError("setActive 必须为 boolean");
	}
	return {
		...(id !== undefined ? { id } : {}),
		alias,
		path: wsPath,
		...(value.enabled !== undefined ? { enabled: value.enabled } : {}),
		...(value.setActive !== undefined ? { setActive: value.setActive } : {}),
	};
}

export function parseProjectForgeInvokeInput(
	value: unknown,
): ProjectForgeInvokeInput {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("ProjectForge 调用体必须为对象");
	}
	const allowed = new Set(["command", "params", "timeoutMs"]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`ProjectForge 调用体含未知字段 ${key}`);
		}
	}
	if (!isProjectForgeCommand(value.command)) {
		throw new ProjectForgeProtocolError(
			`不支持的 ProjectForge 命令: ${String(value.command)}`,
		);
	}
	let params: Record<string, unknown> = {};
	if (value.params !== undefined) {
		if (!isRecord(value.params)) {
			throw new ProjectForgeProtocolError("params 必须为普通对象");
		}
		params = { ...value.params };
	}
	const timeoutMs = normalizeProjectForgeTimeout(value.timeoutMs);
	return {
		command: value.command,
		params,
		timeoutMs,
	};
}

export function parseProjectForgeClientRequest(
	value: unknown,
): ProjectForgeClientRequest {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("pf:request 必须为对象");
	}
	const allowed = new Set([
		"requestId",
		"protocolVersion",
		"command",
		"actorName",
		"params",
		"timeoutMs",
	]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`pf:request 含未知字段 ${key}`);
		}
	}
	const requestId = requireNonEmptyString(value.requestId, "requestId", 128);
	if (value.protocolVersion !== PROJECTFORGE_PROTOCOL_VERSION) {
		throw new ProjectForgeProtocolError(
			`不支持的协议版本: ${String(value.protocolVersion)}`,
		);
	}
	if (!isProjectForgeCommand(value.command)) {
		throw new ProjectForgeProtocolError(
			`不支持的命令: ${String(value.command)}`,
		);
	}
	const actorName = requireNonEmptyString(value.actorName, "actorName", 100);
	if (!isRecord(value.params)) {
		throw new ProjectForgeProtocolError("pf:request.params 必须为对象");
	}
	const timeoutMs = normalizeProjectForgeTimeout(value.timeoutMs);
	return {
		requestId,
		protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
		command: value.command,
		actorName,
		params: value.params,
		timeoutMs,
	};
}

export function parseProjectForgeClientResponse(
	value: unknown,
): ProjectForgeClientResponse {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("pf:response 必须为对象");
	}
	const allowed = new Set(["requestId", "ok", "data", "error", "durationMs"]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`pf:response 含未知字段 ${key}`);
		}
	}
	const requestId = requireNonEmptyString(value.requestId, "requestId", 128);
	if (typeof value.ok !== "boolean") {
		throw new ProjectForgeProtocolError("pf:response.ok 必须为 boolean");
	}
	if (
		typeof value.durationMs !== "number" ||
		!Number.isFinite(value.durationMs) ||
		value.durationMs < 0
	) {
		throw new ProjectForgeProtocolError("pf:response.durationMs 必须为非负数字");
	}
	let parsedError: ProjectForgeClientResponse["error"];
	if (value.error !== undefined) {
		if (!isRecord(value.error)) {
			throw new ProjectForgeProtocolError("pf:response.error 必须为对象");
		}
		const code = requireNonEmptyString(value.error.code, "error.code", 128);
		const message = requireNonEmptyString(
			value.error.message,
			"error.message",
			2000,
		);
		let statusCode: number | undefined;
		if (value.error.statusCode !== undefined) {
			if (
				typeof value.error.statusCode !== "number" ||
				!Number.isInteger(value.error.statusCode) ||
				value.error.statusCode < 400 ||
				value.error.statusCode > 599
			) {
				throw new ProjectForgeProtocolError(
					"error.statusCode 必须为 400-599 的整数",
				);
			}
			statusCode = value.error.statusCode;
		}
		parsedError = {
			code,
			message,
			...(statusCode !== undefined ? { statusCode } : {}),
		};
	}
	return {
		requestId,
		ok: value.ok,
		...(value.data !== undefined ? { data: value.data } : {}),
		...(parsedError !== undefined ? { error: parsedError } : {}),
		durationMs: value.durationMs,
	};
}

export function parseProjectForgeProjectSummary(
	value: unknown,
): ProjectForgeProjectSummary {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("project summary 必须为对象");
	}
	const allowed = new Set([
		"projectId",
		"name",
		"workspaceId",
		"workspaceAlias",
		"status",
		"deletedAt",
		"todoDone",
		"todoTotal",
		"hasReport",
		"latestBatchId",
		"latestReason",
		"updatedAt",
	]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`project summary 含未知字段 ${key}`);
		}
	}
	const projectId = requireNonEmptyString(value.projectId, "projectId", 64);
	const name = requireNonEmptyString(value.name, "name", 256);
	const workspaceId = optionalString(value.workspaceId, "workspaceId", 128);
	const workspaceAlias = optionalString(
		value.workspaceAlias,
		"workspaceAlias",
		128,
	);
	if (
		typeof value.status !== "string" ||
		!(PROJECTFORGE_PROJECT_STATUSES as readonly string[]).includes(value.status)
	) {
		throw new ProjectForgeProtocolError(
			`project.status 非法: ${String(value.status)}`,
		);
	}
	const deletedAt = optionalString(value.deletedAt, "deletedAt", 64);
	if (
		typeof value.todoDone !== "number" ||
		!Number.isInteger(value.todoDone) ||
		value.todoDone < 0
	) {
		throw new ProjectForgeProtocolError("todoDone 必须为非负整数");
	}
	if (
		typeof value.todoTotal !== "number" ||
		!Number.isInteger(value.todoTotal) ||
		value.todoTotal < 0
	) {
		throw new ProjectForgeProtocolError("todoTotal 必须为非负整数");
	}
	if (typeof value.hasReport !== "boolean") {
		throw new ProjectForgeProtocolError("hasReport 必须为 boolean");
	}
	let latestBatchId: number | null = null;
	if (value.latestBatchId !== undefined && value.latestBatchId !== null) {
		if (
			typeof value.latestBatchId !== "number" ||
			!Number.isInteger(value.latestBatchId) ||
			value.latestBatchId < 0
		) {
			throw new ProjectForgeProtocolError("latestBatchId 必须为非负整数或 null");
		}
		latestBatchId = value.latestBatchId;
	}
	const latestReason = optionalString(value.latestReason, "latestReason", 512);
	const updatedAt = requireNonEmptyString(value.updatedAt, "updatedAt", 64);
	return {
		projectId,
		name,
		workspaceId,
		workspaceAlias,
		status: value.status as ProjectForgeProjectStatus,
		deletedAt,
		todoDone: value.todoDone,
		todoTotal: value.todoTotal,
		hasReport: value.hasReport,
		latestBatchId,
		latestReason,
		updatedAt,
	};
}

export function parseProjectForgeProjectsSync(
	value: unknown,
): ProjectForgeProjectsSyncPayload {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("pf:projects-sync 必须为对象");
	}
	const allowed = new Set([
		"protocolVersion",
		"full",
		"projects",
		"purgedProjectIds",
	]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`pf:projects-sync 含未知字段 ${key}`);
		}
	}
	if (value.protocolVersion !== PROJECTFORGE_PROTOCOL_VERSION) {
		throw new ProjectForgeProtocolError(
			`不支持的同步协议版本: ${String(value.protocolVersion)}`,
		);
	}
	if (typeof value.full !== "boolean") {
		throw new ProjectForgeProtocolError("pf:projects-sync.full 必须为 boolean");
	}
	if (
		!Array.isArray(value.projects) ||
		value.projects.length > PROJECTFORGE_MAX_SYNC_PROJECTS
	) {
		throw new ProjectForgeProtocolError(
			`pf:projects-sync.projects 必须为长度 <= ${PROJECTFORGE_MAX_SYNC_PROJECTS} 的数组`,
		);
	}
	const projects = value.projects.map(parseProjectForgeProjectSummary);
	let purgedProjectIds: string[] | undefined;
	if (value.purgedProjectIds !== undefined) {
		if (
			!Array.isArray(value.purgedProjectIds) ||
			value.purgedProjectIds.length > PROJECTFORGE_MAX_SYNC_PROJECTS
		) {
			throw new ProjectForgeProtocolError(
				"purgedProjectIds 必须为字符串数组",
			);
		}
		purgedProjectIds = value.purgedProjectIds.map((id, i) =>
			requireNonEmptyString(id, `purgedProjectIds[${i}]`, 64),
		);
	}
	return {
		protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
		full: value.full,
		projects,
		...(purgedProjectIds !== undefined ? { purgedProjectIds } : {}),
	};
}

/** Server → Client 推送的集群统一本机认证 Token 载荷（ADR-0085）。 */
export interface ProjectForgeLocalAuthSyncPayload {
	version: number;
	token: string;
	updatedAt: string;
}

/** Server 管理面返回的集群本机认证 Token 状态摘要。 */
export interface ProjectForgeLocalAuthInfo {
	configured: boolean;
	version: number;
	tokenPreview: string | null;
	token?: string;
	updatedAt: string | null;
	updatedBy: string | null;
	connectedSyncedClients?: number;
}

/** 管理员设置自定义集群本机认证 Token 请求体。 */
export interface ProjectForgeLocalAuthSetInput {
	token: string;
}

/** 本机 Client 写入的非敏感端点发现指针（绝对不含 Token）。 */
export interface ProjectForgeLocalEndpointPointer {
	version: number;
	pid: number;
	clientId: string;
	host: "127.0.0.1";
	port: number;
	protocolVersion: number;
	updatedAt: string;
}

/** 本机直连 `POST /pf/invoke` 请求体。 */
export interface ProjectForgeLocalInvokeRequest {
	command: ProjectForgeCommand;
	params: Record<string, unknown>;
	actorName: string;
}

/** 校验集群本机认证 Token 格式（长度 24–256 且不含空白或控制字符）。 */
export function validateProjectForgeLocalToken(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new ProjectForgeProtocolError("token 必须为字符串");
	}
	const trimmed = raw.trim();
	if (
		trimmed.length < PROJECTFORGE_LOCAL_TOKEN_MIN_LENGTH ||
		trimmed.length > PROJECTFORGE_LOCAL_TOKEN_MAX_LENGTH
	) {
		throw new ProjectForgeProtocolError(
			`token 长度必须在 ${PROJECTFORGE_LOCAL_TOKEN_MIN_LENGTH} 到 ${PROJECTFORGE_LOCAL_TOKEN_MAX_LENGTH} 个字符之间`,
		);
	}
	if (/\s/.test(trimmed)) {
		throw new ProjectForgeProtocolError("token 不得包含空白或控制字符");
	}
	for (let i = 0; i < trimmed.length; i += 1) {
		const code = trimmed.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) {
			throw new ProjectForgeProtocolError("token 不得包含空白或控制字符");
		}
	}
	return trimmed;
}

/** 校验 `pf:local-auth-sync` 同步载荷。 */
export function parseProjectForgeLocalAuthSyncPayload(
	value: unknown,
): ProjectForgeLocalAuthSyncPayload {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("pf:local-auth-sync 必须为对象");
	}
	const allowed = new Set(["version", "token", "updatedAt"]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`pf:local-auth-sync 含未知字段 ${key}`);
		}
	}
	if (
		typeof value.version !== "number" ||
		!Number.isInteger(value.version) ||
		value.version < 1
	) {
		throw new ProjectForgeProtocolError("pf:local-auth-sync.version 必须为正整数");
	}
	const token = validateProjectForgeLocalToken(value.token);
	const updatedAt = requireNonEmptyString(value.updatedAt, "updatedAt", 64);
	return { version: value.version, token, updatedAt };
}

/** 校验管理员设置自定义集群本机认证 Token 的请求体。 */
export function parseProjectForgeLocalAuthSetInput(
	value: unknown,
): ProjectForgeLocalAuthSetInput {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("请求体必须为对象");
	}
	const allowed = new Set(["token"]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`请求体含未知字段 ${key}`);
		}
	}
	return { token: validateProjectForgeLocalToken(value.token) };
}

/** 校验本机非敏感端点发现指针 `local-endpoint.json`。 */
export function parseProjectForgeLocalEndpointPointer(
	value: unknown,
): ProjectForgeLocalEndpointPointer {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("local-endpoint 必须为对象");
	}
	const allowed = new Set([
		"version",
		"pid",
		"clientId",
		"host",
		"port",
		"protocolVersion",
		"updatedAt",
	]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`local-endpoint 含未知字段 ${key}`);
		}
	}
	if (value.version !== PROJECTFORGE_LOCAL_ENDPOINT_VERSION) {
		throw new ProjectForgeProtocolError(
			`不支持的 local-endpoint 版本: ${String(value.version)}`,
		);
	}
	if (
		typeof value.pid !== "number" ||
		!Number.isInteger(value.pid) ||
		value.pid < 1
	) {
		throw new ProjectForgeProtocolError("local-endpoint.pid 必须为正整数");
	}
	const clientId = requireNonEmptyString(value.clientId, "clientId", 128);
	if (value.host !== "127.0.0.1") {
		throw new ProjectForgeProtocolError("local-endpoint.host 必须为 127.0.0.1");
	}
	if (
		typeof value.port !== "number" ||
		!Number.isInteger(value.port) ||
		value.port < 1 ||
		value.port > 65535
	) {
		throw new ProjectForgeProtocolError("local-endpoint.port 必须为 1–65535 的整数");
	}
	if (value.protocolVersion !== PROJECTFORGE_PROTOCOL_VERSION) {
		throw new ProjectForgeProtocolError(
			`不支持的协议版本: ${String(value.protocolVersion)}`,
		);
	}
	const updatedAt = requireNonEmptyString(value.updatedAt, "updatedAt", 64);
	return {
		version: PROJECTFORGE_LOCAL_ENDPOINT_VERSION,
		pid: value.pid,
		clientId,
		host: "127.0.0.1",
		port: value.port,
		protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
		updatedAt,
	};
}

/** 校验本机直连 `POST /pf/invoke` 请求体。 */
export function parseProjectForgeLocalInvokeRequest(
	value: unknown,
): ProjectForgeLocalInvokeRequest {
	if (!isRecord(value)) {
		throw new ProjectForgeProtocolError("local invoke 请求体必须为对象");
	}
	const allowed = new Set(["command", "params", "actorName"]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new ProjectForgeProtocolError(`local invoke 含未知字段 ${key}`);
		}
	}
	if (!isProjectForgeCommand(value.command)) {
		throw new ProjectForgeProtocolError(
			`不支持的 ProjectForge 命令: ${String(value.command)}`,
		);
	}
	let params: Record<string, unknown> = {};
	if (value.params !== undefined) {
		if (!isRecord(value.params)) {
			throw new ProjectForgeProtocolError("params 必须为普通对象");
		}
		params = { ...value.params };
	}
	const actorName =
		optionalString(value.actorName, "actorName", 128) ?? "local-operator";
	return {
		command: value.command,
		params,
		actorName,
	};
}
