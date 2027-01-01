/**
 * LLM 模型分级池跨运行时契约（ADR-0089）。
 *
 * 零第三方依赖，供 Shared / Server / SDK / Frontend 共用。
 * API Key 仅在服务端以独立根密钥 AES-256-GCM 密文落盘，绝不回传明文。
 */

/** 支持的模型能力档位：small 适合高频盯盘与初筛，strong 适合复杂排障与纠错。 */
export const LLM_MODEL_TIERS = [
	"small",
	"balanced",
	"strong",
	"local",
] as const;
export type LlmModelTier = (typeof LLM_MODEL_TIERS)[number];

/** 支持的模型接口协议。 */
export const LLM_PROTOCOLS = ["openai-compatible", "anthropic"] as const;
export type LlmProtocol = (typeof LLM_PROTOCOLS)[number];

/** 支持的推理思考级别（可选；留空沿用上游默认）。 */
export const LLM_REASONING_EFFORTS = [
	"none",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
] as const;
export type LlmReasoningEffort = (typeof LLM_REASONING_EFFORTS)[number];

/** 模型分级池稳定错误码。 */
export const LLM_PROVIDER_ERROR_CODES = {
	INVALID_INPUT: "LLM_PROVIDER_INVALID_INPUT",
	NOT_FOUND: "LLM_PROVIDER_NOT_FOUND",
	SLUG_CONFLICT: "LLM_PROVIDER_SLUG_CONFLICT",
	IN_USE: "LLM_PROVIDER_IN_USE",
	DISABLED: "LLM_PROVIDER_DISABLED",
	KEY_UNAVAILABLE: "LLM_PROVIDER_KEY_UNAVAILABLE",
	PROXY_INVALID: "LLM_PROVIDER_PROXY_INVALID",
	TEST_FAILED: "LLM_PROVIDER_TEST_FAILED",
	ADMIN_REQUIRED: "LLM_PROVIDER_ADMIN_REQUIRED",
} as const;
export type LlmProviderErrorCode =
	(typeof LLM_PROVIDER_ERROR_CODES)[keyof typeof LLM_PROVIDER_ERROR_CODES];

/** 模型分级池校验上限。 */
export const LLM_PROVIDER_LIMITS = {
	slugPattern: /^[a-z][a-z0-9_-]{0,31}$/,
	maxSlugLength: 32,
	maxNameLength: 80,
	maxModelLength: 160,
	maxBaseUrlLength: 2048,
	maxApiKeyLength: 1024,
	minTimeoutMs: 1_000,
	maxTimeoutMs: 300_000,
	defaultTimeoutMs: 60_000,
	minOutputTokens: 64,
	maxOutputTokens: 128_000,
	defaultMaxOutputTokens: 4_096,
} as const;

/** 模型配置契约异常。 */
export class LlmProviderProtocolError extends Error {
	readonly code = LLM_PROVIDER_ERROR_CODES.INVALID_INPUT;

	constructor(message: string) {
		super(message);
		this.name = "LlmProviderProtocolError";
	}
}

/** 列表与详情返回的脱敏模型配置（不含明文 API Key）。 */
export interface LlmModelProfileInfo {
	id: string;
	slug: string;
	name: string;
	tier: LlmModelTier;
	protocol: LlmProtocol;
	baseUrl: string;
	model: string;
	hasApiKey: boolean;
	apiKeyMasked: string;
	proxyId: string | null;
	timeoutMs: number;
	maxOutputTokens: number;
	temperature: number | null;
	reasoningEffort: LlmReasoningEffort | null;
	enabled: boolean;
	lastTestedAt: string | null;
	lastTestOk: boolean | null;
	lastTestError: string | null;
	createdAt: string;
	updatedAt: string;
}

/** 创建模型配置入参。 */
export interface LlmModelProfileCreateInput {
	slug: string;
	name: string;
	tier: LlmModelTier;
	protocol: LlmProtocol;
	baseUrl: string;
	model: string;
	apiKey?: string | null;
	proxyId?: string | null;
	timeoutMs?: number;
	maxOutputTokens?: number;
	temperature?: number | null;
	reasoningEffort?: LlmReasoningEffort | null;
	enabled?: boolean;
}

/** 更新模型配置入参。 */
export interface LlmModelProfileUpdateInput {
	name?: string;
	tier?: LlmModelTier;
	protocol?: LlmProtocol;
	baseUrl?: string;
	model?: string;
	/** 传入非空字符串覆盖密钥；传入 null 或空串清空；省略则保留原密钥。 */
	apiKey?: string | null;
	proxyId?: string | null;
	timeoutMs?: number;
	maxOutputTokens?: number;
	temperature?: number | null;
	reasoningEffort?: LlmReasoningEffort | null;
	enabled?: boolean;
}

/** 模型连通性探测结果。 */
export interface LlmModelTestResult {
	ok: boolean;
	latencyMs: number;
	statusCode: number | null;
	replyPreview?: string;
	errorMessage: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
	value: Record<string, unknown>,
	allowed: readonly string[],
	context: string,
): void {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) {
			throw new LlmProviderProtocolError(`${context} 含未知字段 ${key}`);
		}
	}
}

function hasControlChars(value: string): boolean {
	for (const ch of value) {
		const code = ch.codePointAt(0) ?? 0;
		if (code <= 0x1f || code === 0x7f) return true;
	}
	return false;
}

function parseRequiredString(
	raw: unknown,
	field: string,
	maxLen: number,
): string {
	if (typeof raw !== "string") {
		throw new LlmProviderProtocolError(`${field} 必须是字符串`);
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new LlmProviderProtocolError(`${field} 不能为空`);
	}
	if (trimmed.length > maxLen) {
		throw new LlmProviderProtocolError(`${field} 不能超过 ${maxLen} 字符`);
	}
	if (hasControlChars(trimmed)) {
		throw new LlmProviderProtocolError(`${field} 不能包含控制字符`);
	}
	return trimmed;
}

function parseSlug(raw: unknown): string {
	const slug = parseRequiredString(
		raw,
		"slug",
		LLM_PROVIDER_LIMITS.maxSlugLength,
	);
	if (!LLM_PROVIDER_LIMITS.slugPattern.test(slug) || slug.includes("__")) {
		throw new LlmProviderProtocolError(
			"slug 必须以小写字母开头，仅含小写字母、数字、下划线和短横线，且不能包含 '__'",
		);
	}
	return slug;
}

function parseTier(raw: unknown): LlmModelTier {
	if (
		typeof raw !== "string" ||
		!(LLM_MODEL_TIERS as readonly string[]).includes(raw)
	) {
		throw new LlmProviderProtocolError(
			`tier 必须是 ${LLM_MODEL_TIERS.join(" / ")} 之一`,
		);
	}
	return raw as LlmModelTier;
}

function parseProtocol(raw: unknown): LlmProtocol {
	if (
		typeof raw !== "string" ||
		!(LLM_PROTOCOLS as readonly string[]).includes(raw)
	) {
		throw new LlmProviderProtocolError(
			`protocol 必须是 ${LLM_PROTOCOLS.join(" / ")} 之一`,
		);
	}
	return raw as LlmProtocol;
}

function parseBaseUrl(raw: unknown): string {
	const urlStr = parseRequiredString(
		raw,
		"baseUrl",
		LLM_PROVIDER_LIMITS.maxBaseUrlLength,
	);
	let parsed: URL;
	try {
		parsed = new URL(urlStr);
	} catch {
		throw new LlmProviderProtocolError("baseUrl 不是合法 URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new LlmProviderProtocolError("baseUrl 仅支持 http/https");
	}
	if (parsed.username !== "" || parsed.password !== "") {
		throw new LlmProviderProtocolError("baseUrl 不得包含 userinfo");
	}
	return urlStr.replace(/\/+$/, "");
}

function parseOptionalNullableString(
	raw: unknown,
	field: string,
	maxLen: number,
): string | null | undefined {
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	if (typeof raw !== "string") {
		throw new LlmProviderProtocolError(`${field} 必须是字符串或 null`);
	}
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (trimmed.length > maxLen) {
		throw new LlmProviderProtocolError(`${field} 不能超过 ${maxLen} 字符`);
	}
	if (hasControlChars(trimmed)) {
		throw new LlmProviderProtocolError(`${field} 不能包含控制字符`);
	}
	return trimmed;
}

function parseTimeoutMs(raw: unknown): number {
	if (
		typeof raw !== "number" ||
		!Number.isInteger(raw) ||
		raw < LLM_PROVIDER_LIMITS.minTimeoutMs ||
		raw > LLM_PROVIDER_LIMITS.maxTimeoutMs
	) {
		throw new LlmProviderProtocolError(
			`timeoutMs 必须是 ${LLM_PROVIDER_LIMITS.minTimeoutMs}-${LLM_PROVIDER_LIMITS.maxTimeoutMs} 的整数`,
		);
	}
	return raw;
}

function parseMaxOutputTokens(raw: unknown): number {
	if (
		typeof raw !== "number" ||
		!Number.isInteger(raw) ||
		raw < LLM_PROVIDER_LIMITS.minOutputTokens ||
		raw > LLM_PROVIDER_LIMITS.maxOutputTokens
	) {
		throw new LlmProviderProtocolError(
			`maxOutputTokens 必须是 ${LLM_PROVIDER_LIMITS.minOutputTokens}-${LLM_PROVIDER_LIMITS.maxOutputTokens} 的整数`,
		);
	}
	return raw;
}

function parseTemperature(raw: unknown): number | null {
	if (raw === null) return null;
	if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 2) {
		throw new LlmProviderProtocolError("temperature 必须是 0–2 之间的数值或 null");
	}
	return raw;
}

function parseReasoningEffort(raw: unknown): LlmReasoningEffort | null {
	if (raw === null) return null;
	if (
		typeof raw !== "string" ||
		!(LLM_REASONING_EFFORTS as readonly string[]).includes(raw)
	) {
		throw new LlmProviderProtocolError(
			`reasoningEffort 必须是 ${LLM_REASONING_EFFORTS.join(" / ")} 或 null`,
		);
	}
	return raw as LlmReasoningEffort;
}

const CREATE_ALLOWED = [
	"slug",
	"name",
	"tier",
	"protocol",
	"baseUrl",
	"model",
	"apiKey",
	"proxyId",
	"timeoutMs",
	"maxOutputTokens",
	"temperature",
	"reasoningEffort",
	"enabled",
] as const;

const UPDATE_ALLOWED = [
	"name",
	"tier",
	"protocol",
	"baseUrl",
	"model",
	"apiKey",
	"proxyId",
	"timeoutMs",
	"maxOutputTokens",
	"temperature",
	"reasoningEffort",
	"enabled",
] as const;

/** 严格解析创建 LLM 模型配置入参。 */
export function parseLlmModelProfileCreateInput(
	raw: unknown,
): LlmModelProfileCreateInput {
	if (!isPlainObject(raw)) {
		throw new LlmProviderProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, CREATE_ALLOWED, "llmProvider.create");
	const result: LlmModelProfileCreateInput = {
		slug: parseSlug(raw.slug),
		name: parseRequiredString(raw.name, "name", LLM_PROVIDER_LIMITS.maxNameLength),
		tier: raw.tier === undefined ? "small" : parseTier(raw.tier),
		protocol:
			raw.protocol === undefined
				? "openai-compatible"
				: parseProtocol(raw.protocol),
		baseUrl: parseBaseUrl(raw.baseUrl),
		model: parseRequiredString(
			raw.model,
			"model",
			LLM_PROVIDER_LIMITS.maxModelLength,
		),
	};
	if (raw.apiKey !== undefined) {
		result.apiKey = parseOptionalNullableString(
			raw.apiKey,
			"apiKey",
			LLM_PROVIDER_LIMITS.maxApiKeyLength,
		);
	}
	if (raw.proxyId !== undefined) {
		result.proxyId = parseOptionalNullableString(raw.proxyId, "proxyId", 128);
	}
	if (raw.timeoutMs !== undefined) {
		result.timeoutMs = parseTimeoutMs(raw.timeoutMs);
	}
	if (raw.maxOutputTokens !== undefined) {
		result.maxOutputTokens = parseMaxOutputTokens(raw.maxOutputTokens);
	}
	if (raw.temperature !== undefined) {
		result.temperature = parseTemperature(raw.temperature);
	}
	if (raw.reasoningEffort !== undefined) {
		result.reasoningEffort = parseReasoningEffort(raw.reasoningEffort);
	}
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") {
			throw new LlmProviderProtocolError("enabled 必须是布尔值");
		}
		result.enabled = raw.enabled;
	}
	return result;
}

/** 严格解析更新 LLM 模型配置入参。 */
export function parseLlmModelProfileUpdateInput(
	raw: unknown,
): LlmModelProfileUpdateInput {
	if (!isPlainObject(raw)) {
		throw new LlmProviderProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, UPDATE_ALLOWED, "llmProvider.update");
	if (Object.keys(raw).length === 0) {
		throw new LlmProviderProtocolError("更新字段不能为空");
	}
	const result: LlmModelProfileUpdateInput = {};
	if (raw.name !== undefined) {
		result.name = parseRequiredString(
			raw.name,
			"name",
			LLM_PROVIDER_LIMITS.maxNameLength,
		);
	}
	if (raw.tier !== undefined) result.tier = parseTier(raw.tier);
	if (raw.protocol !== undefined) result.protocol = parseProtocol(raw.protocol);
	if (raw.baseUrl !== undefined) result.baseUrl = parseBaseUrl(raw.baseUrl);
	if (raw.model !== undefined) {
		result.model = parseRequiredString(
			raw.model,
			"model",
			LLM_PROVIDER_LIMITS.maxModelLength,
		);
	}
	if (raw.apiKey !== undefined) {
		result.apiKey = parseOptionalNullableString(
			raw.apiKey,
			"apiKey",
			LLM_PROVIDER_LIMITS.maxApiKeyLength,
		);
	}
	if (raw.proxyId !== undefined) {
		result.proxyId = parseOptionalNullableString(raw.proxyId, "proxyId", 128);
	}
	if (raw.timeoutMs !== undefined) {
		result.timeoutMs = parseTimeoutMs(raw.timeoutMs);
	}
	if (raw.maxOutputTokens !== undefined) {
		result.maxOutputTokens = parseMaxOutputTokens(raw.maxOutputTokens);
	}
	if (raw.temperature !== undefined) {
		result.temperature = parseTemperature(raw.temperature);
	}
	if (raw.reasoningEffort !== undefined) {
		result.reasoningEffort = parseReasoningEffort(raw.reasoningEffort);
	}
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") {
			throw new LlmProviderProtocolError("enabled 必须是布尔值");
		}
		result.enabled = raw.enabled;
	}
	return result;
}
