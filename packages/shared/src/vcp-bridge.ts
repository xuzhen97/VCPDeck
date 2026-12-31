/**
 * VCPToolBox 记忆（RiverMemo / DailyNote）与 OneRing 控制面桥接契约（ADR-0077）。
 *
 * 本模块零 Node 依赖，供 Shared / Server / SDK / CLI / Frontend 共用。
 * 所有跨信任边界载荷须经过 `parse*` 严格校验，并统一实施 URL 与字段防越界校验。
 */

export const VCP_BRIDGE_CONNECTION_ID = "default" as const;
export const VCP_BRIDGE_DEFAULT_VCP_URL = "http://127.0.0.1:6005";
export const VCP_BRIDGE_DEFAULT_HUMAN_TOOL_URL = "http://127.0.0.1:6007";
export const VCP_BRIDGE_DEFAULT_FRONTEND_SOURCE = "VCPDeck";
export const VCP_BRIDGE_DEFAULT_SENDER_NAME = "User";

export const VCP_BRIDGE_LIMITS = {
	maxNameLength: 64,
	maxDiaries: 32,
	maxCoreTags: 16,
	maxQueryLength: 2000,
	maxConversationMessages: 12,
	maxConversationMessageLength: 4000,
	maxK: 100,
	maxOneRingLimit: 50,
	maxDiaryContentLength: 20_000,
	maxOneRingTextLength: 4000,
	maxTitleLength: 64,
	maxPersonaTextLength: 64_000,
} as const;

export const VCP_BRIDGE_ERROR_CODES = {
	PROTOCOL_INVALID: "VCP_PROTOCOL_INVALID",
	NOT_CONFIGURED: "VCP_NOT_CONFIGURED",
	DISABLED: "VCP_DISABLED",
	ADMIN_REQUIRED: "VCP_ADMIN_REQUIRED",
	KEY_UNAVAILABLE: "VCP_KEY_UNAVAILABLE",
	SSRF_BLOCKED: "VCP_SSRF_BLOCKED",
	COOLDOWN_ACTIVE: "VCP_COOLDOWN_ACTIVE",
	AGENT_NOT_FOUND: "VCP_AGENT_NOT_FOUND",
	AGENT_CONFLICT: "VCP_AGENT_CONFLICT",
	AUTO_DIARY_DISABLED: "VCP_AUTO_DIARY_DISABLED",
	PLUGIN_NOT_FOUND: "VCP_PLUGIN_NOT_FOUND",
	SKILL_NOT_FOUND: "VCP_SKILL_NOT_FOUND",
	SKILLS_UNSUPPORTED: "VCP_SKILLS_UNSUPPORTED",
	UPSTREAM_FAILED: "VCP_UPSTREAM_FAILED",
} as const;

export type VcpBridgeErrorCode =
	(typeof VCP_BRIDGE_ERROR_CODES)[keyof typeof VCP_BRIDGE_ERROR_CODES];

export class VcpBridgeProtocolError extends Error {
	readonly code = VCP_BRIDGE_ERROR_CODES.PROTOCOL_INVALID;
	constructor(message: string) {
		super(message);
		this.name = "VcpBridgeProtocolError";
	}
}

export interface VcpBridgeHealthStatus {
	checkedAt: string;
	memoryApi: boolean;
	humanTool: boolean;
	oneRingBridge: boolean;
	memoryError?: string;
	humanToolError?: string;
	oneRingError?: string;
	pluginCatalogCount?: number;
	skillsSupported?: boolean;
}

export interface VcpBridgeConfigInfo {
	configured: boolean;
	enabled: boolean;
	vcpUrl: string;
	humanToolUrl: string;
	hasMemoryToken: boolean;
	hasHumanToolToken: boolean;
	allowPrivateHttp: boolean;
	outboundProxyId: string | null;
	defaultFrontendSource: string;
	defaultSenderName: string;
	lastHealthAt: string | null;
	lastHealthOk: boolean | null;
	lastHealthDetail: VcpBridgeHealthStatus | null;
	updatedAt: string | null;
}

export interface VcpBridgeConfigUpsertInput {
	enabled?: boolean;
	vcpUrl?: string;
	humanToolUrl?: string;
	/** 非空字符串写入覆盖，null 清空，undefined 保持原值。 */
	memoryToken?: string | null;
	/** 非空字符串写入覆盖，null 清空，undefined 保持原值。 */
	humanToolToken?: string | null;
	allowPrivateHttp?: boolean;
	outboundProxyId?: string | null;
	defaultFrontendSource?: string;
	defaultSenderName?: string;
}

export interface VcpAgentBindingInfo {
	id: string;
	name: string;
	maid: string;
	diaries: string[];
	defaultK: number;
	defaultAssociate: boolean;
	coreTags: string[];
	metaThinkingEnabled: boolean;
	metaThinkingPool: string | null;
	metaThinkingGroup: boolean;
	personaText: string | null;
	autoDiaryEnabled: boolean;
	oneRingEnabled: boolean;
	oneRingReadLimit: number;
	autoSyncProjectForgeReport: boolean;
	autoSyncA2aTask: boolean;
	enabled: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface VcpAgentBindingCreateInput {
	name: string;
	maid?: string;
	diaries?: string[];
	defaultK?: number;
	defaultAssociate?: boolean;
	coreTags?: string[];
	metaThinkingEnabled?: boolean;
	metaThinkingPool?: string | null;
	metaThinkingGroup?: boolean;
	personaText?: string | null;
	autoDiaryEnabled?: boolean;
	oneRingEnabled?: boolean;
	oneRingReadLimit?: number;
	autoSyncProjectForgeReport?: boolean;
	autoSyncA2aTask?: boolean;
	enabled?: boolean;
}

export type VcpAgentBindingUpdateInput = Partial<VcpAgentBindingCreateInput>;

export interface VcpMemoryMetaThinkingOptions {
	pool?: string;
	group?: boolean;
}

export interface VcpMemoryConversationMessage {
	role: "user" | "assistant" | "system";
	content: string;
}

export interface VcpMemorySearchInput {
	query: string;
	agentName?: string;
	diaries?: string[];
	k?: number;
	associate?: boolean;
	coreTags?: string[];
	metaThinking?: boolean | VcpMemoryMetaThinkingOptions;
	conversation?: VcpMemoryConversationMessage[];
}

export interface VcpMemorySearchResult {
	agentName: string | null;
	diaries: string[];
	k: number;
	associate: boolean;
	metaThinkingFallback: boolean;
	data: unknown;
}

export interface VcpDiaryWriteInput {
	agentName: string;
	mode?: "create" | "update";
	folder?: string;
	date?: string;
	title?: string;
	content?: string;
	tags?: string[];
	target?: string;
	replace?: string;
}

export interface VcpDiaryWriteResult {
	agentName: string;
	maid: string;
	folder: string;
	mode: "create" | "update";
	ok: boolean;
	raw: unknown;
}

export interface VcpOneRingReadInput {
	agentName: string;
	limit?: number;
	sinceId?: number;
	excludeSource?: string;
}

export interface VcpOneRingMessage {
	id?: number | string;
	role: string;
	senderName?: string;
	frontendSource?: string;
	content: string;
	timestamp?: string;
}

export interface VcpOneRingMemo {
	summary: string;
	generatedAt: string | null;
	sourceMessageCount: number | null;
}

export interface VcpOneRingReadResult {
	agentName: string;
	memo: VcpOneRingMemo | null;
	messageCount: number;
	latestMessageId?: number;
	messages: VcpOneRingMessage[];
}

export interface VcpOneRingSyncInput {
	agentName: string;
	userText?: string;
	assistantText?: string;
	senderName?: string;
	frontendSource?: string;
	maxRecords?: number;
}

export interface VcpOneRingSyncResult {
	agentName: string;
	frontendSource: string;
	insertedCount: number;
	inserted?: Array<{ role: string; id: number | string }>;
	raw: unknown;
}

// ── VCPToolBox 生态插件与 SkillBridge 技能桥接契约（ADR-0088） ──

/** VCPToolBox HumanTool V2 单命令路由元数据。 */
export interface VcpHumanCommandInvocation {
	injectCommand: boolean;
	routeKey: string | null;
	routeValue: string | null;
}

/** 经控制面编译后的单条可调用 VCP 生态插件命令。 */
export interface VcpHumanPluginCommandInfo {
	/** 控制面内部唯一键（如 `AnySearch` 或 `NanoBananaGen2__generate`）。 */
	rawName: string;
	pluginName: string;
	displayName: string;
	commandId: string;
	label: string;
	category: string;
	source: "local" | "distributed";
	description: string;
	invocation: VcpHumanCommandInvocation;
	hasExplicitMaid: boolean;
	parametersSchema: Record<string, unknown>;
}

/** VCP 生态插件目录查询结果。 */
export interface VcpHumanPluginsListResult {
	etag: string | null;
	generatedAt: string | null;
	cached: boolean;
	pluginCount: number;
	commandCount: number;
	commands: VcpHumanPluginCommandInfo[];
}

/** 调用 VCP 生态插件入参（支持传 `rawName` 或 `pluginName`）。 */
export interface VcpPluginCallInput {
	rawName?: string;
	pluginName?: string;
	arguments?: Record<string, unknown>;
	agentName?: string;
	timeoutMs?: number;
}

/** 归一化后的 VCP 生态插件媒体条目。 */
export interface VcpPluginMediaItem {
	type: string;
	url: string;
	mime?: string;
	alt?: string;
}

/** 调用 VCP 生态插件归一化结果。 */
export interface VcpPluginCallResult {
	ok: boolean;
	status: "succeeded" | "failed" | "rejected";
	rawName: string;
	pluginName: string;
	text: string;
	data?: unknown;
	media: VcpPluginMediaItem[];
	omittedInlineMediaCount: number;
	meta?: {
		tcrId?: string | null;
		maid?: string | null;
		timestamp?: string | null;
		errorCode?: string | null;
		errorMessage?: string | null;
	};
}

/** SkillBridge 单条技能摘要。 */
export interface VcpSkillSummary {
	name: string;
	description: string;
	triggers: string[];
	category: string;
	threshold: number;
	hasScripts: boolean;
	files: string[];
}

/** SkillBridge 技能目录查询结果。 */
export interface VcpSkillsListResult {
	version: string;
	etag: string | null;
	generatedAt: string | null;
	cached: boolean;
	skills: VcpSkillSummary[];
}

/** SkillBridge 单条技能完整详情（含 `SKILL.md` 正文与目录文件清单）。 */
export interface VcpSkillDetail extends VcpSkillSummary {
	skillMd: string;
	body: string;
}

/** SkillBridge 附属文件读取结果。 */
export interface VcpSkillFileResult {
	name: string;
	path: string;
	size: number;
	content: string;
}

function asPlainObject(value: unknown, label: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new VcpBridgeProtocolError(`${label} 必须是 JSON 对象`);
	}
	return value as Record<string, unknown>;
}

function asOptionalBoolean(value: unknown, field: string): boolean | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "boolean") {
		throw new VcpBridgeProtocolError(`${field} 必须是布尔值`);
	}
	return value;
}

function asBoundedInt(
	value: unknown,
	field: string,
	min: number,
	max: number,
): number | undefined {
	if (value === undefined) return undefined;
	if (
		typeof value !== "number" ||
		!Number.isInteger(value) ||
		value < min ||
		value > max
	) {
		throw new VcpBridgeProtocolError(
			`${field} 必须是 ${min}..${max} 之间的整数`,
		);
	}
	return value;
}

function sanitizeSegment(raw: string, field: string, maxLen: number): string {
	const trimmed = raw.trim();
	if (
		!trimmed ||
		trimmed.length > maxLen ||
		/[\\/:*?"<>|\r\n]/.test(trimmed) ||
		trimmed.includes("..")
	) {
		throw new VcpBridgeProtocolError(
			`${field} 非法（禁止空值、路径分隔符或 ..，最长 ${maxLen} 字符）`,
		);
	}
	return trimmed;
}

function normalizeStringArray(
	raw: unknown,
	field: string,
	maxItems: number,
	maxItemLen = 128,
): string[] {
	let items: string[];
	if (Array.isArray(raw)) {
		items = raw.map((item) => {
			if (typeof item !== "string") {
				throw new VcpBridgeProtocolError(`${field} 成员必须是字符串`);
			}
			return item.trim();
		});
	} else if (typeof raw === "string") {
		items = raw
			.split(/[,，\n]/)
			.map((item) => item.trim());
	} else {
		throw new VcpBridgeProtocolError(`${field} 必须是字符串数组或逗号分隔字符串`);
	}

	const unique: string[] = [];
	const seen = new Set<string>();
	for (const item of items) {
		if (!item) continue;
		if (item.length > maxItemLen || /[\r\n]/.test(item)) {
			throw new VcpBridgeProtocolError(
				`${field} 条目长度不得超过 ${maxItemLen} 且不能含换行`,
			);
		}
		if (!seen.has(item)) {
			seen.add(item);
			unique.push(item);
		}
		if (unique.length > maxItems) {
			throw new VcpBridgeProtocolError(`${field} 最多允许 ${maxItems} 项`);
		}
	}
	return unique;
}

export function isLoopbackHostname(hostname: string): boolean {
	const h = hostname.toLowerCase();
	return (
		h === "localhost" ||
		h === "::1" ||
		h === "[::1]" ||
		/^127(?:\.\d{1,3}){3}$/.test(h)
	);
}

function isBlockedMetadataHost(hostname: string): boolean {
	const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
	return (
		h === "0.0.0.0" ||
		h === "::" ||
		h.startsWith("169.254.") ||
		h.startsWith("fe80:")
	);
}

/**
 * 清洗从 VCPToolBox `Agent/<name>.txt` 导入的原始人设文本：
 * 去除 VCPChat 专属记忆占位区、视觉交互协议/工具箱段、`{{...}}` / `[[...]]` / `《《...》》` 等占位符。
 */
export function cleanVcpPersonaText(rawText: string): string {
	let text = String(rawText ?? "").replace(/\r\n/g, "\n");
	text = text.replace(
		/<---VCP记忆思维区Start--->[\s\S]*?<---VCP记忆思维区End--->/g,
		"",
	);
	text = text.replace(
		/##\s*核心视觉交互协议[\s\S]*?(?=\n##\s|\n我是你的主人|\n————|$)/g,
		"",
	);
	text = text.replace(
		/————工具箱————[\s\S]*?(?=\n##\s*自主学习|\n##\s*运行原则|$)/g,
		"",
	);
	text = text.replace(/\{\{[^}]+\}\}/g, "");
	text = text.replace(/\[\[[^\]]+\]\]/g, "");
	text = text.replace(/《《[^》]+》》/g, "");
	text = text.replace(/默认\s*archery\s*:\s*no_reply[。.]?/gi, "");
	text = text.replace(/archery\s*:\s*(?:「始」)?no_reply(?:「末」)?,?/gi, "");
	return text.replace(/\n{3,}/g, "\n\n").trim();
}

/** 校验并规范化 VCPToolBox 端点 URL（默认仅放行 HTTPS 与回环 HTTP）。 */
export function validateVcpBridgeUrl(
	rawUrl: unknown,
	options: {
		allowPrivateHttp?: boolean;
		field?: string;
		preserveQuery?: boolean;
	} = {},
): string {
	const field = options.field ?? "url";
	if (typeof rawUrl !== "string" || !rawUrl.trim()) {
		throw new VcpBridgeProtocolError(`${field} 必须是非空 URL`);
	}
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch {
		throw new VcpBridgeProtocolError(`${field} 不是合法 URL`);
	}
	if (parsed.username || parsed.password) {
		throw new VcpBridgeProtocolError(`${field} 不允许包含用户名或密码`);
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		throw new VcpBridgeProtocolError(`${field} 仅支持 http 或 https 协议`);
	}
	if (isBlockedMetadataHost(parsed.hostname)) {
		throw new VcpBridgeProtocolError(`${field} 命中禁止访问的保留地址`);
	}
	if (
		parsed.protocol === "http:" &&
		!isLoopbackHostname(parsed.hostname) &&
		!options.allowPrivateHttp
	) {
		throw new VcpBridgeProtocolError(
			`${field} 使用非本机 HTTP 时须显式启用 allowPrivateHttp 或改用 HTTPS`,
		);
	}
	const pathname = parsed.pathname.replace(/\/+$/, "");
	const search = options.preserveQuery ? parsed.search : "";
	return `${parsed.origin}${pathname === "/" ? "" : pathname}${search}`;
}

/** 解析并校验 `VcpBridgeConfigUpsertInput`。 */
export function parseVcpBridgeConfigInput(
	raw: unknown,
): VcpBridgeConfigUpsertInput {
	const obj = asPlainObject(raw, "VcpBridgeConfig");
	const out: VcpBridgeConfigUpsertInput = {};
	const allowPrivateHttp = asOptionalBoolean(
		obj.allowPrivateHttp,
		"allowPrivateHttp",
	);
	if (allowPrivateHttp !== undefined) {
		out.allowPrivateHttp = allowPrivateHttp;
	}
	if (obj.enabled !== undefined) {
		out.enabled = asOptionalBoolean(obj.enabled, "enabled");
	}
	if (obj.vcpUrl !== undefined) {
		out.vcpUrl = validateVcpBridgeUrl(obj.vcpUrl, {
			allowPrivateHttp: allowPrivateHttp ?? true,
			field: "vcpUrl",
		});
	}
	if (obj.humanToolUrl !== undefined) {
		out.humanToolUrl = validateVcpBridgeUrl(obj.humanToolUrl, {
			allowPrivateHttp: allowPrivateHttp ?? true,
			field: "humanToolUrl",
		});
	}
	for (const tokenField of ["memoryToken", "humanToolToken"] as const) {
		const value = obj[tokenField];
		if (value === undefined) continue;
		if (value === null) {
			out[tokenField] = null;
			continue;
		}
		if (typeof value !== "string") {
			throw new VcpBridgeProtocolError(`${tokenField} 必须是字符串或 null`);
		}
		const trimmed = value.trim();
		if (trimmed.length > 4096) {
			throw new VcpBridgeProtocolError(`${tokenField} 长度过长`);
		}
		out[tokenField] = trimmed.length > 0 ? trimmed : null;
	}
	if (obj.outboundProxyId !== undefined) {
		if (obj.outboundProxyId === null || obj.outboundProxyId === "") {
			out.outboundProxyId = null;
		} else if (typeof obj.outboundProxyId === "string") {
			out.outboundProxyId = obj.outboundProxyId.trim();
		} else {
			throw new VcpBridgeProtocolError("outboundProxyId 必须是字符串或 null");
		}
	}
	if (obj.defaultFrontendSource !== undefined) {
		if (typeof obj.defaultFrontendSource !== "string") {
			throw new VcpBridgeProtocolError("defaultFrontendSource 必须是字符串");
		}
		out.defaultFrontendSource = sanitizeSegment(
			obj.defaultFrontendSource,
			"defaultFrontendSource",
			64,
		);
	}
	if (obj.defaultSenderName !== undefined) {
		if (typeof obj.defaultSenderName !== "string") {
			throw new VcpBridgeProtocolError("defaultSenderName 必须是字符串");
		}
		out.defaultSenderName = sanitizeSegment(
			obj.defaultSenderName,
			"defaultSenderName",
			64,
		);
	}
	return out;
}

function parseAgentBindingFields(
	obj: Record<string, unknown>,
	requireName: boolean,
): VcpAgentBindingUpdateInput {
	const out: VcpAgentBindingUpdateInput = {};
	if (obj.name !== undefined) {
		if (typeof obj.name !== "string") {
			throw new VcpBridgeProtocolError("name 必须是字符串");
		}
		out.name = sanitizeSegment(
			obj.name,
			"name",
			VCP_BRIDGE_LIMITS.maxNameLength,
		);
	} else if (requireName) {
		throw new VcpBridgeProtocolError("缺少必填字段: name");
	}

	if (obj.maid !== undefined) {
		if (typeof obj.maid !== "string") {
			throw new VcpBridgeProtocolError("maid 必须是字符串");
		}
		out.maid = sanitizeSegment(
			obj.maid,
			"maid",
			VCP_BRIDGE_LIMITS.maxNameLength,
		);
	}
	if (obj.diaries !== undefined) {
		out.diaries = normalizeStringArray(
			obj.diaries,
			"diaries",
			VCP_BRIDGE_LIMITS.maxDiaries,
		);
	}
	if (obj.defaultK !== undefined) {
		out.defaultK = asBoundedInt(obj.defaultK, "defaultK", 1, VCP_BRIDGE_LIMITS.maxK);
	}
	if (obj.defaultAssociate !== undefined) {
		out.defaultAssociate = asOptionalBoolean(
			obj.defaultAssociate,
			"defaultAssociate",
		);
	}
	if (obj.coreTags !== undefined) {
		out.coreTags = normalizeStringArray(
			obj.coreTags,
			"coreTags",
			VCP_BRIDGE_LIMITS.maxCoreTags,
			64,
		);
	}
	if (obj.metaThinkingEnabled !== undefined) {
		out.metaThinkingEnabled = asOptionalBoolean(
			obj.metaThinkingEnabled,
			"metaThinkingEnabled",
		);
	}
	if (obj.metaThinkingPool !== undefined) {
		if (obj.metaThinkingPool === null || obj.metaThinkingPool === "") {
			out.metaThinkingPool = null;
		} else if (typeof obj.metaThinkingPool === "string") {
			out.metaThinkingPool = obj.metaThinkingPool.trim().slice(0, 128);
		} else {
			throw new VcpBridgeProtocolError("metaThinkingPool 必须是字符串或 null");
		}
	}
	if (obj.metaThinkingGroup !== undefined) {
		out.metaThinkingGroup = asOptionalBoolean(
			obj.metaThinkingGroup,
			"metaThinkingGroup",
		);
	}
	if (obj.personaText !== undefined) {
		if (obj.personaText === null) {
			out.personaText = null;
		} else if (typeof obj.personaText === "string") {
			const normalized = obj.personaText.replace(/\r\n/g, "\n").trim();
			if (normalized.length > VCP_BRIDGE_LIMITS.maxPersonaTextLength) {
				throw new VcpBridgeProtocolError(
					`personaText 长度不能超过 ${VCP_BRIDGE_LIMITS.maxPersonaTextLength}`,
				);
			}
			out.personaText = normalized.length > 0 ? normalized : null;
		} else {
			throw new VcpBridgeProtocolError("personaText 必须是字符串或 null");
		}
	}
	if (obj.autoDiaryEnabled !== undefined) {
		out.autoDiaryEnabled = asOptionalBoolean(
			obj.autoDiaryEnabled,
			"autoDiaryEnabled",
		);
	}
	if (obj.oneRingEnabled !== undefined) {
		out.oneRingEnabled = asOptionalBoolean(obj.oneRingEnabled, "oneRingEnabled");
	}
	if (obj.oneRingReadLimit !== undefined) {
		out.oneRingReadLimit = asBoundedInt(
			obj.oneRingReadLimit,
			"oneRingReadLimit",
			1,
			VCP_BRIDGE_LIMITS.maxOneRingLimit,
		);
	}
	if (obj.autoSyncProjectForgeReport !== undefined) {
		out.autoSyncProjectForgeReport = asOptionalBoolean(
			obj.autoSyncProjectForgeReport,
			"autoSyncProjectForgeReport",
		);
	}
	if (obj.autoSyncA2aTask !== undefined) {
		out.autoSyncA2aTask = asOptionalBoolean(
			obj.autoSyncA2aTask,
			"autoSyncA2aTask",
		);
	}
	if (obj.enabled !== undefined) {
		out.enabled = asOptionalBoolean(obj.enabled, "enabled");
	}
	return out;
}

/** 解析新建 Agent 绑定参数。 */
export function parseVcpAgentBindingCreateInput(
	raw: unknown,
): VcpAgentBindingCreateInput {
	return parseAgentBindingFields(
		asPlainObject(raw, "VcpAgentBinding"),
		true,
	) as VcpAgentBindingCreateInput;
}

/** 解析更新 Agent 绑定参数。 */
export function parseVcpAgentBindingUpdateInput(
	raw: unknown,
): VcpAgentBindingUpdateInput {
	return parseAgentBindingFields(asPlainObject(raw, "VcpAgentBinding"), false);
}

/** 解析 RiverMemo 语义检索参数。 */
export function parseVcpMemorySearchInput(raw: unknown): VcpMemorySearchInput {
	const obj = asPlainObject(raw, "VcpMemorySearchInput");
	if (typeof obj.query !== "string" || !obj.query.trim()) {
		throw new VcpBridgeProtocolError("query 必须是非空字符串");
	}
	const query = obj.query.trim();
	if (query.length > VCP_BRIDGE_LIMITS.maxQueryLength) {
		throw new VcpBridgeProtocolError(
			`query 长度不能超过 ${VCP_BRIDGE_LIMITS.maxQueryLength}`,
		);
	}
	const out: VcpMemorySearchInput = { query };
	if (obj.agentName !== undefined && obj.agentName !== null && obj.agentName !== "") {
		if (typeof obj.agentName !== "string") {
			throw new VcpBridgeProtocolError("agentName 必须是字符串");
		}
		out.agentName = sanitizeSegment(
			obj.agentName,
			"agentName",
			VCP_BRIDGE_LIMITS.maxNameLength,
		);
	}
	if (obj.diaries !== undefined) {
		out.diaries = normalizeStringArray(
			obj.diaries,
			"diaries",
			VCP_BRIDGE_LIMITS.maxDiaries,
		);
	}
	if (obj.k !== undefined) {
		out.k = asBoundedInt(obj.k, "k", 1, VCP_BRIDGE_LIMITS.maxK);
	}
	if (obj.associate !== undefined) {
		out.associate = asOptionalBoolean(obj.associate, "associate");
	}
	if (obj.coreTags !== undefined) {
		out.coreTags = normalizeStringArray(
			obj.coreTags,
			"coreTags",
			VCP_BRIDGE_LIMITS.maxCoreTags,
			64,
		);
	}
	if (obj.metaThinking !== undefined) {
		if (typeof obj.metaThinking === "boolean") {
			out.metaThinking = obj.metaThinking;
		} else {
			const mt = asPlainObject(obj.metaThinking, "metaThinking");
			const normalized: VcpMemoryMetaThinkingOptions = {};
			if (mt.pool !== undefined) {
				if (typeof mt.pool !== "string" || !mt.pool.trim()) {
					throw new VcpBridgeProtocolError("metaThinking.pool 必须是非空字符串");
				}
				normalized.pool = mt.pool.trim().slice(0, 128);
			}
			if (mt.group !== undefined) {
				normalized.group = asOptionalBoolean(mt.group, "metaThinking.group");
			}
			out.metaThinking = normalized;
		}
	}
	if (obj.conversation !== undefined) {
		if (!Array.isArray(obj.conversation)) {
			throw new VcpBridgeProtocolError("conversation 必须是消息数组");
		}
		if (obj.conversation.length > VCP_BRIDGE_LIMITS.maxConversationMessages) {
			throw new VcpBridgeProtocolError(
				`conversation 最多允许 ${VCP_BRIDGE_LIMITS.maxConversationMessages} 条消息`,
			);
		}
		const normalizedConv: VcpMemoryConversationMessage[] = [];
		for (const item of obj.conversation) {
			const msg = asPlainObject(item, "conversation 消息");
			if (
				msg.role !== "user" &&
				msg.role !== "assistant" &&
				msg.role !== "system"
			) {
				throw new VcpBridgeProtocolError(
					"conversation[].role 必须是 user、assistant 或 system",
				);
			}
			if (typeof msg.content !== "string") {
				throw new VcpBridgeProtocolError("conversation[].content 必须是字符串");
			}
			const content = msg.content
				.trim()
				.slice(0, VCP_BRIDGE_LIMITS.maxConversationMessageLength);
			if (content) {
				normalizedConv.push({ role: msg.role, content });
			}
		}
		if (normalizedConv.length > 0) {
			out.conversation = normalizedConv;
		}
	}
	return out;
}

/** 解析 DailyNote 日记写入/更新参数。 */
export function parseVcpDiaryWriteInput(raw: unknown): VcpDiaryWriteInput {
	const obj = asPlainObject(raw, "VcpDiaryWriteInput");
	if (typeof obj.agentName !== "string" || !obj.agentName.trim()) {
		throw new VcpBridgeProtocolError("agentName 必填");
	}
	const agentName = sanitizeSegment(
		obj.agentName,
		"agentName",
		VCP_BRIDGE_LIMITS.maxNameLength,
	);
	const mode = obj.mode === undefined ? "create" : obj.mode;
	if (mode !== "create" && mode !== "update") {
		throw new VcpBridgeProtocolError("mode 仅支持 create 或 update");
	}
	const out: VcpDiaryWriteInput = { agentName, mode };
	if (obj.folder !== undefined && obj.folder !== null && obj.folder !== "") {
		if (typeof obj.folder !== "string") {
			throw new VcpBridgeProtocolError("folder 必须是字符串");
		}
		out.folder = sanitizeSegment(obj.folder, "folder", 128);
	}
	if (obj.title !== undefined && obj.title !== null && obj.title !== "") {
		if (typeof obj.title !== "string") {
			throw new VcpBridgeProtocolError("title 必须是字符串");
		}
		out.title = sanitizeSegment(
			obj.title,
			"title",
			VCP_BRIDGE_LIMITS.maxTitleLength,
		);
	}
	if (mode === "update") {
		if (typeof obj.target !== "string" || obj.target.length < 15) {
			throw new VcpBridgeProtocolError(
				"DailyNote update 要求 target 至少 15 个字符",
			);
		}
		if (typeof obj.replace !== "string") {
			throw new VcpBridgeProtocolError("DailyNote update 要求 replace 为字符串");
		}
		out.target = obj.target;
		out.replace = obj.replace;
		return out;
	}
	if (obj.date !== undefined && obj.date !== null && obj.date !== "") {
		if (typeof obj.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(obj.date.trim())) {
			throw new VcpBridgeProtocolError("date 必须符合 YYYY-MM-DD 格式");
		}
		out.date = obj.date.trim();
	}
	if (typeof obj.content !== "string" || !obj.content.trim()) {
		throw new VcpBridgeProtocolError("DailyNote create 要求非空 content");
	}
	if (obj.content.trim().length > VCP_BRIDGE_LIMITS.maxDiaryContentLength) {
		throw new VcpBridgeProtocolError(
			`content 长度不能超过 ${VCP_BRIDGE_LIMITS.maxDiaryContentLength}`,
		);
	}
	out.content = obj.content.trim();
	const tags = obj.tags === undefined ? [] : normalizeStringArray(obj.tags, "tags", 24, 64);
	if (tags.length === 0 && !/(?:^|\n)Tag\s*:/i.test(out.content)) {
		throw new VcpBridgeProtocolError(
			"DailyNote create 须提供至少一个 tag（或在正文末尾包含 Tag: 行）",
		);
	}
	out.tags = tags;
	return out;
}

/** 解析 OneRing 读取参数。 */
export function parseVcpOneRingReadInput(raw: unknown): VcpOneRingReadInput {
	const obj = asPlainObject(raw, "VcpOneRingReadInput");
	if (typeof obj.agentName !== "string" || !obj.agentName.trim()) {
		throw new VcpBridgeProtocolError("agentName 必填");
	}
	const out: VcpOneRingReadInput = {
		agentName: sanitizeSegment(
			obj.agentName,
			"agentName",
			VCP_BRIDGE_LIMITS.maxNameLength,
		),
	};
	if (obj.limit !== undefined) {
		out.limit = asBoundedInt(
			obj.limit,
			"limit",
			1,
			VCP_BRIDGE_LIMITS.maxOneRingLimit,
		);
	}
	if (obj.sinceId !== undefined) {
		out.sinceId = asBoundedInt(
			obj.sinceId,
			"sinceId",
			0,
			Number.MAX_SAFE_INTEGER,
		);
	}
	if (
		obj.excludeSource !== undefined &&
		obj.excludeSource !== null &&
		obj.excludeSource !== ""
	) {
		if (typeof obj.excludeSource !== "string") {
			throw new VcpBridgeProtocolError("excludeSource 必须是字符串");
		}
		const excludeSource = obj.excludeSource.trim().slice(0, 64);
		if (excludeSource) {
			out.excludeSource = excludeSource;
		}
	}
	return out;
}

/** 解析 OneRing 写入参数。 */
export function parseVcpOneRingSyncInput(raw: unknown): VcpOneRingSyncInput {
	const obj = asPlainObject(raw, "VcpOneRingSyncInput");
	if (typeof obj.agentName !== "string" || !obj.agentName.trim()) {
		throw new VcpBridgeProtocolError("agentName 必填");
	}
	const agentName = sanitizeSegment(
		obj.agentName,
		"agentName",
		VCP_BRIDGE_LIMITS.maxNameLength,
	);
	const userText =
		typeof obj.userText === "string"
			? obj.userText.trim().slice(0, VCP_BRIDGE_LIMITS.maxOneRingTextLength)
			: "";
	const assistantText =
		typeof obj.assistantText === "string"
			? obj.assistantText.trim().slice(0, VCP_BRIDGE_LIMITS.maxOneRingTextLength)
			: "";
	if (!userText && !assistantText) {
		throw new VcpBridgeProtocolError(
			"userText 与 assistantText 至少一项非空",
		);
	}
	const out: VcpOneRingSyncInput = {
		agentName,
		...(userText ? { userText } : {}),
		...(assistantText ? { assistantText } : {}),
	};
	if (obj.senderName !== undefined && obj.senderName !== null && obj.senderName !== "") {
		if (typeof obj.senderName !== "string") {
			throw new VcpBridgeProtocolError("senderName 必须是字符串");
		}
		out.senderName = obj.senderName.trim().slice(0, 64);
	}
	if (
		obj.frontendSource !== undefined &&
		obj.frontendSource !== null &&
		obj.frontendSource !== ""
	) {
		if (typeof obj.frontendSource !== "string") {
			throw new VcpBridgeProtocolError("frontendSource 必须是字符串");
		}
		out.frontendSource = obj.frontendSource.trim().slice(0, 64);
	}
	if (obj.maxRecords !== undefined) {
		out.maxRecords = asBoundedInt(obj.maxRecords, "maxRecords", 10, 1000);
	}
	return out;
}

const SAFE_VCP_SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** 校验 SkillBridge 技能名。 */
export function parseVcpSkillName(raw: unknown): string {
	if (typeof raw !== "string" || !SAFE_VCP_SKILL_NAME_RE.test(raw.trim())) {
		throw new VcpBridgeProtocolError(
			"skill name 非法（仅允许字母、数字、点、下划线与短横线，最长 100 字符）",
		);
	}
	return raw.trim();
}

/** 校验 SkillBridge 技能内相对文件路径（严格防越界与隐藏文件）。 */
export function parseVcpSkillRelPath(raw: unknown): string {
	if (typeof raw !== "string" || !raw.trim()) {
		throw new VcpBridgeProtocolError("skill file path 不能为空");
	}
	const normalized = raw.trim().replace(/\\/g, "/").replace(/^\/+/, "");
	if (!normalized || normalized.length > 240 || normalized.includes("\0")) {
		throw new VcpBridgeProtocolError("skill file path 非法");
	}
	const segments = normalized.split("/");
	for (const seg of segments) {
		if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) {
			throw new VcpBridgeProtocolError("skill file path 禁止包含路径穿越或隐藏目录");
		}
	}
	return segments.join("/");
}

/** 校验调用 VCP 生态插件的请求载荷。 */
export function parseVcpPluginCallInput(raw: unknown): VcpPluginCallInput {
	const obj = asPlainObject(raw, "VcpPluginCallInput");
	const rawName =
		typeof obj.rawName === "string" && obj.rawName.trim()
			? obj.rawName.trim()
			: undefined;
	const pluginName =
		typeof obj.pluginName === "string" && obj.pluginName.trim()
			? obj.pluginName.trim()
			: undefined;
	if (!rawName && !pluginName) {
		throw new VcpBridgeProtocolError("rawName 与 pluginName 至少需提供一项");
	}
	if (rawName && (rawName.length > 160 || /[\r\n\0]/.test(rawName))) {
		throw new VcpBridgeProtocolError("rawName 格式非法");
	}
	if (pluginName && !/^[A-Za-z][A-Za-z0-9_-]{0,99}$/.test(pluginName)) {
		throw new VcpBridgeProtocolError("pluginName 格式非法");
	}
	let args: Record<string, unknown> = {};
	if (obj.arguments !== undefined && obj.arguments !== null) {
		args = asPlainObject(obj.arguments, "arguments");
	}
	const out: VcpPluginCallInput = {
		...(rawName ? { rawName } : {}),
		...(pluginName ? { pluginName } : {}),
		arguments: args,
	};
	if (
		obj.agentName !== undefined &&
		obj.agentName !== null &&
		obj.agentName !== ""
	) {
		if (typeof obj.agentName !== "string") {
			throw new VcpBridgeProtocolError("agentName 必须是字符串");
		}
		out.agentName = sanitizeSegment(
			obj.agentName,
			"agentName",
			VCP_BRIDGE_LIMITS.maxNameLength,
		);
	}
	if (obj.timeoutMs !== undefined) {
		out.timeoutMs = asBoundedInt(obj.timeoutMs, "timeoutMs", 1000, 300_000);
	}
	return out;
}
