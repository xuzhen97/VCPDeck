/**
 * VCPDeck MCP Server 与懒加载 MCP Gateway 跨运行时契约（ADR-0068）。
 *
 * 统一维护 MCP 协议解析、上游与网关包 DTO、错误码与白/黑名单匹配规则；
 * 零第三方依赖，供 Shared / Server / SDK / CLI / Frontend 共用。
 */

/** 支持协商的 MCP 协议版本（按优先级排序）。 */
export const MCP_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;
export type McpProtocolVersion = (typeof MCP_PROTOCOL_VERSIONS)[number];

/** 支持的上游传输类型。 */
export const MCP_UPSTREAM_TRANSPORTS = [
	"builtin",
	"vcp-human",
	"streamable-http",
	"sse",
	"stdio",
] as const;
export type McpUpstreamTransport = (typeof MCP_UPSTREAM_TRANSPORTS)[number];

/** 外部可创建的传输类型（builtin 由控制面自动托管）。 */
export const MCP_EXTERNAL_TRANSPORTS = [
	"streamable-http",
	"sse",
	"stdio",
] as const;
export type McpExternalTransport = (typeof MCP_EXTERNAL_TRANSPORTS)[number];

/** 远程 HTTP 类传输类型。 */
export const MCP_HTTP_TRANSPORTS = ["streamable-http", "sse"] as const;
export type McpHttpTransport = (typeof MCP_HTTP_TRANSPORTS)[number];

/** Profile 对外暴露模式：lazy-meta（默认省 Token）或 eager（直出全量工具）。 */
export const MCP_EXPOSURE_MODES = ["lazy-meta", "eager"] as const;
export type McpExposureMode = (typeof MCP_EXPOSURE_MODES)[number];

/** 工具风险级别标注。 */
export const MCP_TOOL_RISK_LEVELS = ["read", "write", "unknown"] as const;
export type McpToolRiskLevel = (typeof MCP_TOOL_RISK_LEVELS)[number];

/** 上游健康状态。 */
export const MCP_UPSTREAM_HEALTH_STATUSES = [
	"unknown",
	"healthy",
	"error",
] as const;
export type McpUpstreamHealthStatus =
	(typeof MCP_UPSTREAM_HEALTH_STATUSES)[number];

/** 调用审计结果状态。 */
export const MCP_AUDIT_STATUSES = ["ok", "error", "denied"] as const;
export type McpAuditStatus = (typeof MCP_AUDIT_STATUSES)[number];

/** 内建 VCPDeck 上游固定标识与 slug。 */
export const MCP_BUILTIN_UPSTREAM_ID = "mcp-upstream-vcpdeck";
export const MCP_BUILTIN_UPSTREAM_SLUG = "vcpdeck";

/** 受管 VCPToolBox 生态插件虚拟上游固定标识与 slug（ADR-0088）。 */
export const MCP_VCP_UPSTREAM_ID = "mcp-upstream-vcp";
export const MCP_VCP_UPSTREAM_SLUG = "vcp";

/** 判断上游传输类型是否由控制面自动托管（禁止外部创建、删除或改写凭据）。 */
export function isManagedMcpTransport(transport: string): boolean {
	return transport === "builtin" || transport === "vcp-human";
}

/** 默认开箱即用 Profile 固定标识与 slug。 */
export const MCP_DEFAULT_PROFILE_ID = "mcp-profile-default";
export const MCP_DEFAULT_PROFILE_SLUG = "default";

/** 懒加载元工具名称清单（禁止与业务工具同名冲突）。 */
export const MCP_META_TOOL_NAMES = [
	"mcp_list_catalog",
	"mcp_search_tools",
	"mcp_describe_tools",
	"mcp_call_tool",
] as const;
export type McpMetaToolName = (typeof MCP_META_TOOL_NAMES)[number];

/** 稳定错误码集合。 */
export const MCP_ERROR_CODES = {
	INVALID_INPUT: "MCP_INVALID_INPUT",
	UPSTREAM_NOT_FOUND: "MCP_UPSTREAM_NOT_FOUND",
	PROFILE_NOT_FOUND: "MCP_PROFILE_NOT_FOUND",
	SLUG_CONFLICT: "MCP_SLUG_CONFLICT",
	KEY_UNAVAILABLE: "MCP_KEY_UNAVAILABLE",
	UPSTREAM_UNREACHABLE: "MCP_UPSTREAM_UNREACHABLE",
	UPSTREAM_PROTOCOL_ERROR: "MCP_UPSTREAM_PROTOCOL_ERROR",
	TOOL_NOT_FOUND: "MCP_TOOL_NOT_FOUND",
	TOOL_DENIED: "MCP_TOOL_DENIED",
	INVALID_TOOL_ARGS: "MCP_INVALID_TOOL_ARGS",
	BUILTIN_IMMUTABLE: "MCP_BUILTIN_IMMUTABLE",
	STDIO_DISABLED: "MCP_STDIO_DISABLED",
} as const;
export type McpErrorCode =
	(typeof MCP_ERROR_CODES)[keyof typeof MCP_ERROR_CODES];

/** 契约校验上限与格式约束。 */
export const MCP_LIMITS = {
	slugPattern: /^[a-z][a-z0-9_-]{0,31}$/,
	maxNameLength: 80,
	maxDescriptionLength: 500,
	maxUrlLength: 2048,
	maxHeaderCount: 20,
	maxHeaderNameLength: 128,
	maxHeaderValueLength: 4096,
	minTimeoutMs: 1000,
	maxTimeoutMs: 300_000,
	defaultTimeoutMs: 30_000,
	stdioDefaultTimeoutMs: 60_000,
	maxCommandLength: 512,
	maxArgsCount: 64,
	maxArgLength: 2048,
	maxCwdLength: 1024,
	maxEnvCount: 64,
	maxEnvNameLength: 128,
	maxEnvValueLength: 8192,
	envNamePattern: /^[A-Za-z_][A-Za-z0-9_]*$/,
	minOutputBytes: 1024,
	defaultOutputBytes: 16_384,
	maxOutputBytes: 262_144,
	maxToolNameLength: 64,
	maxPinnedTools: 20,
	maxRulePatterns: 100,
	maxRulePatternLength: 128,
} as const;

/** MCP 协议或入参校验错误。 */
export class McpProtocolError extends Error {
	readonly code = MCP_ERROR_CODES.INVALID_INPUT;

	constructor(
		message: string,
		readonly rpcCode: number = -32600,
	) {
		super(message);
		this.name = "McpProtocolError";
	}
}

/** 合法 slug 校验（允许单下划线与短横线，禁止连续双下划线 '__' 以免与工具名分隔符冲突）。 */
export function isValidMcpSlug(value: unknown): value is string {
	return (
		typeof value === "string" &&
		MCP_LIMITS.slugPattern.test(value) &&
		!value.includes("__")
	);
}

function parseMcpSlug(raw: unknown): string {
	const slug = parseRequiredString(raw, "slug", 32);
	if (!isValidMcpSlug(slug)) {
		throw new McpProtocolError(
			"slug 必须以小写字母开头，仅含小写字母、数字、下划线和短横线，且不能包含连续双下划线 '__'（最长 32 位）",
			-32602,
		);
	}
	return slug;
}

/** 校验远程 MCP URL（只允许 http/https，且不允许空白或用户信息嵌入）。 */
export function validateUpstreamHttpUrl(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new McpProtocolError("上游 url 必须是字符串", -32602);
	}
	const trimmed = raw.trim();
	if (trimmed.length === 0 || trimmed.length > MCP_LIMITS.maxUrlLength) {
		throw new McpProtocolError("上游 url 长度无效", -32602);
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new McpProtocolError("上游 url 格式无效", -32602);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new McpProtocolError("上游 url 仅支持 http 或 https 协议", -32602);
	}
	if (parsed.username || parsed.password) {
		throw new McpProtocolError(
			"上游 url 不允许内嵌用户名/密码，请使用 headers 传入凭据",
			-32602,
		);
	}
	return parsed.toString();
}

// ── 管理面 DTO ──

/** 上游列表与详情安全投影；绝不回显密文、敏感 Header 值或敏感环境变量值。 */
export interface McpUpstreamInfo {
	id: string;
	slug: string;
	name: string;
	description: string;
	transport: McpUpstreamTransport;
	enabled: boolean;
	url: string | null;
	command: string | null;
	args: string[];
	cwd: string | null;
	timeoutMs: number;
	publicHeaders: Record<string, string>;
	hasSecrets: boolean;
	secretHeaderNames: string[];
	publicEnv: Record<string, string>;
	secretEnvNames: string[];
	/** 关联的受管出站代理 ID（null 表示直连，ADR-0074）。 */
	proxyId: string | null;
	proxySlug: string | null;
	proxyName: string | null;
	healthStatus: McpUpstreamHealthStatus;
	lastSyncedAt: string | null;
	lastErrorCode: string | null;
	lastErrorMessage: string | null;
	toolCount: number;
	createdAt: string;
	updatedAt: string;
}

/** 创建外部上游入参。 */
export interface McpUpstreamCreateInput {
	slug: string;
	name: string;
	description?: string;
	transport: McpExternalTransport;
	url?: string;
	command?: string;
	args?: string[];
	cwd?: string | null;
	timeoutMs?: number;
	enabled?: boolean;
	publicHeaders?: Record<string, string>;
	secretHeaders?: Record<string, string>;
	publicEnv?: Record<string, string>;
	secretEnv?: Record<string, string>;
	/** 可选绑定的受管出站代理 ID（null 或省略表示直连）。 */
	proxyId?: string | null;
}

/** 更新上游入参；builtin 上游仅允许调整部分说明/开关字段。 */
export interface McpUpstreamUpdateInput {
	name?: string;
	description?: string;
	transport?: McpExternalTransport;
	url?: string;
	command?: string;
	args?: string[];
	cwd?: string | null;
	timeoutMs?: number;
	enabled?: boolean;
	publicHeaders?: Record<string, string>;
	/** 传入对象时按新密钥全量覆盖；传入 null 表示清空全部敏感 Header；省略则保留原密文。 */
	secretHeaders?: Record<string, string> | null;
	publicEnv?: Record<string, string>;
	/** 传入对象时按新密钥全量覆盖；传入 null 表示清空全部敏感环境变量；省略则保留原密文。 */
	secretEnv?: Record<string, string> | null;
	/** 传入代理 ID 绑定，传入 null 解除绑定，省略则保持原值。 */
	proxyId?: string | null;
}

/** 从标准 `mcpServers` JSON 解析出的 stdio 候选配置。 */
export interface ParsedStdioServerCandidate {
	key: string;
	suggestedSlug: string;
	name: string;
	command: string;
	args: string[];
	cwd: string | null;
	env: Record<string, string>;
}

/** 缓存的工具摘要与瘦身 Schema 信息。 */
export interface McpToolInfo {
	id: string;
	upstreamId: string;
	upstreamSlug: string;
	rawName: string;
	exposedName: string;
	summary: string;
	description: string;
	compactedSchema: Record<string, unknown>;
	riskLevel: McpToolRiskLevel;
	schemaHash: string;
	updatedAt: string;
}

/** 同步上游工具目录结果。 */
export interface McpSyncResult {
	upstreamId: string;
	upstreamSlug: string;
	toolCount: number;
	added: number;
	updated: number;
	removed: number;
	syncedAt: string;
}

/** Profile 绑定输入。 */
export interface McpProfileBindingInput {
	upstreamId: string;
	allowTools?: string[];
	denyTools?: string[];
}

/** Profile 绑定投影。 */
export interface McpProfileBindingInfo {
	id: string;
	upstreamId: string;
	upstreamSlug: string;
	upstreamName: string;
	allowTools: string[];
	denyTools: string[];
}

/** 虚拟网关包（Profile）投影。 */
export interface McpProfileInfo {
	id: string;
	slug: string;
	name: string;
	description: string;
	exposureMode: McpExposureMode;
	pinnedTools: string[];
	maxOutputBytes: number;
	enabled: boolean;
	bindings: McpProfileBindingInfo[];
	resolvedToolCount: number;
	createdAt: string;
	updatedAt: string;
}

/** 创建 Profile 入参。 */
export interface McpProfileCreateInput {
	slug: string;
	name: string;
	description?: string;
	exposureMode?: McpExposureMode;
	pinnedTools?: string[];
	maxOutputBytes?: number;
	enabled?: boolean;
	bindings?: McpProfileBindingInput[];
}

/** 更新 Profile 入参。 */
export interface McpProfileUpdateInput {
	name?: string;
	description?: string;
	exposureMode?: McpExposureMode;
	pinnedTools?: string[];
	maxOutputBytes?: number;
	enabled?: boolean;
	bindings?: McpProfileBindingInput[];
}

/** Profile 实际生效工具预览与 Token 估算。 */
export interface McpResolvedToolsPreview {
	profileId: string;
	profileSlug: string;
	exposureMode: McpExposureMode;
	totalTools: number;
	exposedOnListCount: number;
	estimatedEagerTokens: number;
	estimatedCurrentTokens: number;
	tools: McpToolInfo[];
}

/** MCP 调用最小审计投影（不含入参和输出正文）。 */
export interface McpAuditLogInfo {
	id: number;
	profileSlug: string;
	upstreamSlug: string;
	toolName: string;
	identityId: string | null;
	actorName: string | null;
	status: McpAuditStatus;
	errorCode: string | null;
	durationMs: number;
	outputBytes: number;
	truncated: boolean;
	createdAt: string;
}

// ── JSON-RPC 2.0 & MCP 协议体 ──

/** 解析后的 JSON-RPC 2.0 请求/通知。 */
export interface McpJsonRpcRequest {
	jsonrpc: "2.0";
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
}

/** 标准 JSON-RPC 2.0 响应。 */
export interface McpJsonRpcResponse {
	jsonrpc: "2.0";
	id: string | number | null;
	result?: unknown;
	error?: {
		code: number;
		message: string;
		data?: unknown;
	};
}

/** MCP Tool 定义。 */
export interface McpToolDefinition {
	name: string;
	description?: string;
	inputSchema: Record<string, unknown>;
}

/** MCP 工具调用内容块。 */
export interface McpTextContent {
	type: "text";
	text: string;
}

/** MCP `tools/call` 返回结构。 */
export interface McpCallToolResult {
	content: McpTextContent[];
	isError?: boolean;
}

// ── Glob 匹配工具（Profile 裁剪规则与前端预览共用） ──

/** 将简单 glob（仅支持 `*` 与 `?`）编译为正则。 */
export function compileMcpGlob(pattern: string): RegExp {
	const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	const regexBody = escaped.replace(/\*/g, ".*").replace(/\?/g, ".");
	return new RegExp(`^${regexBody}$`);
}

/**
 * 判断某工具（同时比对 `rawName` 与 `exposedName`）是否允许通过规则。
 *
 * 规则：黑名单（denyTools）永远优先于白名单（allowTools）；
 * 当 allowTools 为空数组时表示默认允许该上游下的全部工具。
 */
export function isMcpToolAllowed(
	rawName: string,
	exposedName: string,
	allowTools: readonly string[],
	denyTools: readonly string[],
): boolean {
	for (const pattern of denyTools) {
		const re = compileMcpGlob(pattern);
		if (re.test(rawName) || re.test(exposedName)) {
			return false;
		}
	}
	if (allowTools.length === 0) return true;
	for (const pattern of allowTools) {
		const re = compileMcpGlob(pattern);
		if (re.test(rawName) || re.test(exposedName)) {
			return true;
		}
	}
	return false;
}

// ── 严格运行时解析器 ──

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRequiredString(
	value: unknown,
	field: string,
	maxLength: number,
): string {
	if (typeof value !== "string") {
		throw new McpProtocolError(`${field} 必须是字符串`, -32602);
	}
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > maxLength) {
		throw new McpProtocolError(
			`${field} 长度必须在 1–${maxLength} 之间`,
			-32602,
		);
	}
	return trimmed;
}

function parseOptionalDescription(value: unknown, field: string): string {
	if (value === undefined) return "";
	if (typeof value !== "string") {
		throw new McpProtocolError(`${field} 必须是字符串`, -32602);
	}
	const trimmed = value.trim();
	if (trimmed.length > MCP_LIMITS.maxDescriptionLength) {
		throw new McpProtocolError(
			`${field} 不能超过 ${MCP_LIMITS.maxDescriptionLength} 字符`,
			-32602,
		);
	}
	return trimmed;
}

function parseOptionalBoolean(value: unknown, field: string): boolean | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "boolean") {
		throw new McpProtocolError(`${field} 必须是布尔值`, -32602);
	}
	return value;
}

function parseHeadersMap(
	value: unknown,
	field: string,
): Record<string, string> {
	if (!isPlainObject(value)) {
		throw new McpProtocolError(`${field} 必须是键值对对象`, -32602);
	}
	const entries = Object.entries(value);
	if (entries.length > MCP_LIMITS.maxHeaderCount) {
		throw new McpProtocolError(
			`${field} 不能超过 ${MCP_LIMITS.maxHeaderCount} 项`,
			-32602,
		);
	}
	const out: Record<string, string> = {};
	for (const [rawKey, rawVal] of entries) {
		const key = rawKey.trim();
		if (
			key.length === 0 ||
			key.length > MCP_LIMITS.maxHeaderNameLength ||
			/[\r\n:]/.test(key)
		) {
			throw new McpProtocolError(`${field} 包含非法 Header 名`, -32602);
		}
		if (
			typeof rawVal !== "string" ||
			rawVal.length === 0 ||
			rawVal.length > MCP_LIMITS.maxHeaderValueLength ||
			/[\r\n]/.test(rawVal)
		) {
			throw new McpProtocolError(`${field}["${key}"] 值非法`, -32602);
		}
		out[key] = rawVal;
	}
	return out;
}

function parseTimeoutMs(value: unknown): number | undefined {
	if (value === undefined) return undefined;
	if (
		typeof value !== "number" ||
		!Number.isInteger(value) ||
		value < MCP_LIMITS.minTimeoutMs ||
		value > MCP_LIMITS.maxTimeoutMs
	) {
		throw new McpProtocolError(
			`timeoutMs 必须是 ${MCP_LIMITS.minTimeoutMs}–${MCP_LIMITS.maxTimeoutMs} 的整数`,
			-32602,
		);
	}
	return value;
}

function parseMaxOutputBytes(value: unknown): number | undefined {
	if (value === undefined) return undefined;
	if (
		typeof value !== "number" ||
		!Number.isInteger(value) ||
		value < MCP_LIMITS.minOutputBytes ||
		value > MCP_LIMITS.maxOutputBytes
	) {
		throw new McpProtocolError(
			`maxOutputBytes 必须是 ${MCP_LIMITS.minOutputBytes}–${MCP_LIMITS.maxOutputBytes} 的整数`,
			-32602,
		);
	}
	return value;
}

function parseStringList(
	value: unknown,
	field: string,
	maxItems: number,
	maxItemLen: number,
): string[] {
	if (!Array.isArray(value)) {
		throw new McpProtocolError(`${field} 必须是字符串数组`, -32602);
	}
	if (value.length > maxItems) {
		throw new McpProtocolError(`${field} 不能超过 ${maxItems} 项`, -32602);
	}
	const out: string[] = [];
	const seen = new Set<string>();
	for (const item of value) {
		const text = parseRequiredString(item, `${field}[]`, maxItemLen);
		if (!seen.has(text)) {
			seen.add(text);
			out.push(text);
		}
	}
	return out;
}

function parseBindings(value: unknown): McpProfileBindingInput[] {
	if (!Array.isArray(value)) {
		throw new McpProtocolError("bindings 必须是数组", -32602);
	}
	const seen = new Set<string>();
	const out: McpProfileBindingInput[] = [];
	for (const item of value) {
		if (!isPlainObject(item)) {
			throw new McpProtocolError("bindings 元素必须是对象", -32602);
		}
		const upstreamId = parseRequiredString(item.upstreamId, "upstreamId", 128);
		if (seen.has(upstreamId)) {
			throw new McpProtocolError(`bindings 中存在重复的 upstreamId: ${upstreamId}`, -32602);
		}
		seen.add(upstreamId);
		const allowTools =
			item.allowTools === undefined
				? []
				: parseStringList(
						item.allowTools,
						"allowTools",
						MCP_LIMITS.maxRulePatterns,
						MCP_LIMITS.maxRulePatternLength,
					);
		const denyTools =
			item.denyTools === undefined
				? []
				: parseStringList(
						item.denyTools,
						"denyTools",
						MCP_LIMITS.maxRulePatterns,
						MCP_LIMITS.maxRulePatternLength,
					);
		out.push({ upstreamId, allowTools, denyTools });
	}
	return out;
}

function parseCommandString(value: unknown): string {
	if (typeof value !== "string") {
		throw new McpProtocolError("command 必须是字符串", -32602);
	}
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > MCP_LIMITS.maxCommandLength) {
		throw new McpProtocolError(
			`command 长度必须在 1–${MCP_LIMITS.maxCommandLength} 之间`,
			-32602,
		);
	}
	if (/[\0\r\n]/.test(trimmed)) {
		throw new McpProtocolError("command 不能包含空字节或换行符", -32602);
	}
	return trimmed;
}

function parseCommandArgsList(value: unknown): string[] {
	if (!Array.isArray(value)) {
		throw new McpProtocolError("args 必须是字符串数组", -32602);
	}
	if (value.length > MCP_LIMITS.maxArgsCount) {
		throw new McpProtocolError(
			`args 不能超过 ${MCP_LIMITS.maxArgsCount} 项`,
			-32602,
		);
	}
	const out: string[] = [];
	for (const item of value) {
		if (typeof item !== "string") {
			throw new McpProtocolError("args[] 必须是字符串", -32602);
		}
		if (item.length > MCP_LIMITS.maxArgLength) {
			throw new McpProtocolError(
				`args[] 单项长度不能超过 ${MCP_LIMITS.maxArgLength}`,
				-32602,
			);
		}
		if (item.includes("\0")) {
			throw new McpProtocolError("args[] 不能包含空字节", -32602);
		}
		out.push(item);
	}
	return out;
}

function parseOptionalCwd(value: unknown): string | null | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	if (typeof value !== "string") {
		throw new McpProtocolError("cwd 必须是字符串或 null", -32602);
	}
	const trimmed = value.trim();
	if (trimmed.length === 0) return null;
	if (trimmed.length > MCP_LIMITS.maxCwdLength) {
		throw new McpProtocolError(
			`cwd 不能超过 ${MCP_LIMITS.maxCwdLength} 字符`,
			-32602,
		);
	}
	if (/[\0\r\n]/.test(trimmed)) {
		throw new McpProtocolError("cwd 不能包含空字节或换行符", -32602);
	}
	return trimmed;
}

function parseEnvMap(value: unknown, field: string): Record<string, string> {
	if (!isPlainObject(value)) {
		throw new McpProtocolError(`${field} 必须是键值对对象`, -32602);
	}
	const entries = Object.entries(value);
	if (entries.length > MCP_LIMITS.maxEnvCount) {
		throw new McpProtocolError(
			`${field} 不能超过 ${MCP_LIMITS.maxEnvCount} 项`,
			-32602,
		);
	}
	const out: Record<string, string> = {};
	for (const [rawKey, rawVal] of entries) {
		const key = rawKey.trim();
		if (
			key.length === 0 ||
			key.length > MCP_LIMITS.maxEnvNameLength ||
			!MCP_LIMITS.envNamePattern.test(key)
		) {
			throw new McpProtocolError(`${field} 包含非法环境变量名: ${rawKey}`, -32602);
		}
		if (
			typeof rawVal !== "string" ||
			rawVal.length > MCP_LIMITS.maxEnvValueLength ||
			rawVal.includes("\0")
		) {
			throw new McpProtocolError(`${field}["${key}"] 值非法`, -32602);
		}
		out[key] = rawVal;
	}
	return out;
}

function normalizeMcpSlugCandidate(rawKey: string): string {
	let slug = rawKey
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/_{2,}/g, "_")
		.replace(/-+/g, "-")
		.replace(/^[-_]+|[-_]+$/g, "");
	if (!slug || !/^[a-z]/.test(slug)) {
		slug = `mcp-${slug || "server"}`.replace(/[-_]+$/g, "");
	}
	if (slug === MCP_BUILTIN_UPSTREAM_SLUG) {
		slug = "vcpdeck-ext";
	}
	if (slug.length > 32) {
		slug = slug.slice(0, 32).replace(/[-_]+$/g, "");
	}
	return slug || "mcp-server";
}

function parseSingleStdioEntry(
	key: string,
	raw: unknown,
): ParsedStdioServerCandidate {
	if (!isPlainObject(raw)) {
		throw new McpProtocolError(`MCP 配置 "${key}" 必须是对象`, -32602);
	}
	const command = parseCommandString(raw.command);
	const args = raw.args === undefined ? [] : parseCommandArgsList(raw.args);
	const cwd = parseOptionalCwd(raw.cwd) ?? null;
	const env = raw.env === undefined ? {} : parseEnvMap(raw.env, "env");
	return {
		key,
		suggestedSlug: normalizeMcpSlugCandidate(key),
		name: key,
		command,
		args,
		cwd,
		env,
	};
}

/**
 * 解析标准 `mcpServers` JSON（支持 `{ mcpServers: { ... } }`、单对象 `{ command, args, env }` 或 `{ key: { command, ... } }`）。
 */
export function parseMcpServersJson(
	rawText: string,
): ParsedStdioServerCandidate[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch {
		throw new McpProtocolError("JSON 格式无效", -32602);
	}
	if (!isPlainObject(parsed)) {
		throw new McpProtocolError("MCP 配置根节点必须是 JSON 对象", -32602);
	}
	if (typeof parsed.command === "string") {
		return [parseSingleStdioEntry("mcp-server", parsed)];
	}
	const serversNode = isPlainObject(parsed.mcpServers)
		? parsed.mcpServers
		: parsed;
	const entries = Object.entries(serversNode);
	if (entries.length === 0) {
		throw new McpProtocolError("未在配置中找到任何 MCP 服务条目", -32602);
	}
	const out: ParsedStdioServerCandidate[] = [];
	for (const [key, val] of entries) {
		if (!isPlainObject(val) || val.command === undefined) {
			throw new McpProtocolError(
				`服务 "${key}" 缺少 command 字段（当前仅支持导入 stdio MCP 配置）`,
				-32602,
			);
		}
		out.push(parseSingleStdioEntry(key, val));
	}
	return out;
}

function parseOptionalProxyId(raw: unknown): string | null | undefined {
	if (raw === undefined) return undefined;
	if (raw === null || raw === "") return null;
	if (typeof raw !== "string") {
		throw new McpProtocolError("proxyId 必须是字符串或 null", -32602);
	}
	const trimmed = raw.trim();
	if (trimmed.length > 128 || /[\r\n\0]/.test(trimmed)) {
		throw new McpProtocolError("proxyId 格式无效", -32602);
	}
	return trimmed;
}

/** 校验创建外部 MCP 上游的请求体。 */
export function parseMcpUpstreamCreateInput(
	raw: unknown,
): McpUpstreamCreateInput {
	if (!isPlainObject(raw)) {
		throw new McpProtocolError("请求体必须是对象", -32602);
	}
	const slug = parseMcpSlug(raw.slug);
	if (slug === MCP_BUILTIN_UPSTREAM_SLUG) {
		throw new McpProtocolError("slug 'vcpdeck' 为内建上游保留", -32602);
	}
	const name = parseRequiredString(raw.name, "name", MCP_LIMITS.maxNameLength);
	const description = parseOptionalDescription(raw.description, "description");
	if (
		typeof raw.transport !== "string" ||
		!(MCP_EXTERNAL_TRANSPORTS as readonly string[]).includes(raw.transport)
	) {
		throw new McpProtocolError(
			`transport 必须是 ${MCP_EXTERNAL_TRANSPORTS.join(" 或 ")}`,
			-32602,
		);
	}
	const transport = raw.transport as McpExternalTransport;
	const enabled = parseOptionalBoolean(raw.enabled, "enabled") ?? true;
	const proxyId = parseOptionalProxyId(raw.proxyId) ?? null;

	if (transport === "stdio") {
		if (raw.url !== undefined && raw.url !== null && raw.url !== "") {
			throw new McpProtocolError("stdio 上游不允许设置 url", -32602);
		}
		const hasHeaders =
			(isPlainObject(raw.publicHeaders) &&
				Object.keys(raw.publicHeaders).length > 0) ||
			(isPlainObject(raw.secretHeaders) &&
				Object.keys(raw.secretHeaders).length > 0);
		if (hasHeaders) {
			throw new McpProtocolError("stdio 上游不支持 HTTP Headers", -32602);
		}
		const command = parseCommandString(raw.command);
		const args = raw.args === undefined ? [] : parseCommandArgsList(raw.args);
		const cwd = parseOptionalCwd(raw.cwd) ?? null;
		const timeoutMs =
			parseTimeoutMs(raw.timeoutMs) ?? MCP_LIMITS.stdioDefaultTimeoutMs;
		const publicEnv =
			raw.publicEnv === undefined ? {} : parseEnvMap(raw.publicEnv, "publicEnv");
		const secretEnv =
			raw.secretEnv === undefined ? {} : parseEnvMap(raw.secretEnv, "secretEnv");

		return {
			slug,
			name,
			description,
			transport,
			command,
			args,
			cwd,
			timeoutMs,
			enabled,
			publicEnv,
			secretEnv,
			proxyId,
		};
	}

	const hasStdioFields =
		raw.command !== undefined ||
		(Array.isArray(raw.args) && raw.args.length > 0) ||
		(raw.cwd !== undefined && raw.cwd !== null && raw.cwd !== "") ||
		(isPlainObject(raw.publicEnv) && Object.keys(raw.publicEnv).length > 0) ||
		(isPlainObject(raw.secretEnv) && Object.keys(raw.secretEnv).length > 0);
	if (hasStdioFields) {
		throw new McpProtocolError(`${transport} 上游不支持 command/args/env 字段`, -32602);
	}

	const url = validateUpstreamHttpUrl(raw.url);
	const timeoutMs = parseTimeoutMs(raw.timeoutMs) ?? MCP_LIMITS.defaultTimeoutMs;
	const publicHeaders =
		raw.publicHeaders === undefined
			? {}
			: parseHeadersMap(raw.publicHeaders, "publicHeaders");
	const secretHeaders =
		raw.secretHeaders === undefined
			? {}
			: parseHeadersMap(raw.secretHeaders, "secretHeaders");

	return {
		slug,
		name,
		description,
		transport,
		url,
		timeoutMs,
		enabled,
		publicHeaders,
		secretHeaders,
		proxyId,
	};
}

/** 校验更新 MCP 上游的请求体。 */
export function parseMcpUpstreamUpdateInput(
	raw: unknown,
): McpUpstreamUpdateInput {
	if (!isPlainObject(raw)) {
		throw new McpProtocolError("请求体必须是对象", -32602);
	}
	const out: McpUpstreamUpdateInput = {};
	if (raw.name !== undefined) {
		out.name = parseRequiredString(raw.name, "name", MCP_LIMITS.maxNameLength);
	}
	if (raw.description !== undefined) {
		out.description = parseOptionalDescription(raw.description, "description");
	}
	if (raw.transport !== undefined) {
		if (
			typeof raw.transport !== "string" ||
			!(MCP_EXTERNAL_TRANSPORTS as readonly string[]).includes(raw.transport)
		) {
			throw new McpProtocolError(
				`transport 必须是 ${MCP_EXTERNAL_TRANSPORTS.join(" 或 ")}`,
				-32602,
			);
		}
		out.transport = raw.transport as McpExternalTransport;
	}
	if (raw.url !== undefined) {
		out.url = validateUpstreamHttpUrl(raw.url);
	}
	if (raw.command !== undefined) {
		out.command = parseCommandString(raw.command);
	}
	if (raw.args !== undefined) {
		out.args = parseCommandArgsList(raw.args);
	}
	if (raw.cwd !== undefined) {
		out.cwd = parseOptionalCwd(raw.cwd) ?? null;
	}
	if (raw.timeoutMs !== undefined) {
		out.timeoutMs = parseTimeoutMs(raw.timeoutMs);
	}
	if (raw.enabled !== undefined) {
		out.enabled = parseOptionalBoolean(raw.enabled, "enabled");
	}
	if (raw.publicHeaders !== undefined) {
		out.publicHeaders = parseHeadersMap(raw.publicHeaders, "publicHeaders");
	}
	if (raw.secretHeaders !== undefined) {
		out.secretHeaders =
			raw.secretHeaders === null
				? null
				: parseHeadersMap(raw.secretHeaders, "secretHeaders");
	}
	if (raw.publicEnv !== undefined) {
		out.publicEnv = parseEnvMap(raw.publicEnv, "publicEnv");
	}
	if (raw.secretEnv !== undefined) {
		out.secretEnv =
			raw.secretEnv === null
				? null
				: parseEnvMap(raw.secretEnv, "secretEnv");
	}
	const proxyId = parseOptionalProxyId(raw.proxyId);
	if (proxyId !== undefined) {
		out.proxyId = proxyId;
	}
	if (out.transport === "stdio" && out.url !== undefined) {
		throw new McpProtocolError("stdio 上游不允许设置 url", -32602);
	}
	if (
		(out.transport === "streamable-http" || out.transport === "sse") &&
		(out.command !== undefined ||
			(out.args !== undefined && out.args.length > 0) ||
			(out.cwd !== undefined && out.cwd !== null))
	) {
		throw new McpProtocolError(`${out.transport} 上游不支持 command/args/cwd`, -32602);
	}
	return out;
}

/** 校验创建 MCP Profile 的请求体。 */
export function parseMcpProfileCreateInput(
	raw: unknown,
): McpProfileCreateInput {
	if (!isPlainObject(raw)) {
		throw new McpProtocolError("请求体必须是对象", -32602);
	}
	const slug = parseMcpSlug(raw.slug);
	const name = parseRequiredString(raw.name, "name", MCP_LIMITS.maxNameLength);
	const description = parseOptionalDescription(raw.description, "description");
	let exposureMode: McpExposureMode = "lazy-meta";
	if (raw.exposureMode !== undefined) {
		if (
			typeof raw.exposureMode !== "string" ||
			!(MCP_EXPOSURE_MODES as readonly string[]).includes(raw.exposureMode)
		) {
			throw new McpProtocolError(
				`exposureMode 必须是 ${MCP_EXPOSURE_MODES.join(" 或 ")}`,
				-32602,
			);
		}
		exposureMode = raw.exposureMode as McpExposureMode;
	}
	const pinnedTools =
		raw.pinnedTools === undefined
			? []
			: parseStringList(
					raw.pinnedTools,
					"pinnedTools",
					MCP_LIMITS.maxPinnedTools,
					MCP_LIMITS.maxToolNameLength,
				);
	const maxOutputBytes =
		parseMaxOutputBytes(raw.maxOutputBytes) ?? MCP_LIMITS.defaultOutputBytes;
	const enabled = parseOptionalBoolean(raw.enabled, "enabled") ?? true;
	const bindings = raw.bindings === undefined ? [] : parseBindings(raw.bindings);

	return {
		slug,
		name,
		description,
		exposureMode,
		pinnedTools,
		maxOutputBytes,
		enabled,
		bindings,
	};
}

/** 校验更新 MCP Profile 的请求体。 */
export function parseMcpProfileUpdateInput(
	raw: unknown,
): McpProfileUpdateInput {
	if (!isPlainObject(raw)) {
		throw new McpProtocolError("请求体必须是对象", -32602);
	}
	const out: McpProfileUpdateInput = {};
	if (raw.name !== undefined) {
		out.name = parseRequiredString(raw.name, "name", MCP_LIMITS.maxNameLength);
	}
	if (raw.description !== undefined) {
		out.description = parseOptionalDescription(raw.description, "description");
	}
	if (raw.exposureMode !== undefined) {
		if (
			typeof raw.exposureMode !== "string" ||
			!(MCP_EXPOSURE_MODES as readonly string[]).includes(raw.exposureMode)
		) {
			throw new McpProtocolError(
				`exposureMode 必须是 ${MCP_EXPOSURE_MODES.join(" 或 ")}`,
				-32602,
			);
		}
		out.exposureMode = raw.exposureMode as McpExposureMode;
	}
	if (raw.pinnedTools !== undefined) {
		out.pinnedTools = parseStringList(
			raw.pinnedTools,
			"pinnedTools",
			MCP_LIMITS.maxPinnedTools,
			MCP_LIMITS.maxToolNameLength,
		);
	}
	if (raw.maxOutputBytes !== undefined) {
		out.maxOutputBytes = parseMaxOutputBytes(raw.maxOutputBytes);
	}
	if (raw.enabled !== undefined) {
		out.enabled = parseOptionalBoolean(raw.enabled, "enabled");
	}
	if (raw.bindings !== undefined) {
		out.bindings = parseBindings(raw.bindings);
	}
	return out;
}

/** 严格解析单条 MCP JSON-RPC 2.0 请求或通知。 */
export function parseMcpJsonRpcRequest(raw: unknown): McpJsonRpcRequest {
	if (!isPlainObject(raw)) {
		throw new McpProtocolError("JSON-RPC 请求体必须是对象", -32600);
	}
	if (raw.jsonrpc !== "2.0") {
		throw new McpProtocolError("jsonrpc 必须为 '2.0'", -32600);
	}
	if (typeof raw.method !== "string" || raw.method.trim().length === 0) {
		throw new McpProtocolError("method 必须是非空字符串", -32600);
	}
	let id: string | number | null | undefined;
	if ("id" in raw && raw.id !== undefined) {
		if (
			typeof raw.id !== "string" &&
			typeof raw.id !== "number" &&
			raw.id !== null
		) {
			throw new McpProtocolError("id 必须是 string、number 或 null", -32600);
		}
		id = raw.id;
	}
	let params: Record<string, unknown> | undefined;
	if ("params" in raw && raw.params !== undefined) {
		if (!isPlainObject(raw.params)) {
			throw new McpProtocolError("params 必须是对象", -32602);
		}
		params = raw.params;
	}
	return {
		jsonrpc: "2.0",
		...(id !== undefined ? { id } : {}),
		method: raw.method,
		...(params !== undefined ? { params } : {}),
	};
}
