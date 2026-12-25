import type { ProjectForgeLocalAuthSyncPayload } from "./projectforge.js";

/** Studio 插件配置中心错误码（ADR-0087）。 */
export const STUDIO_CONFIG_ERROR_CODES = {
	PROTOCOL_INVALID: "STUDIO_CONFIG_PROTOCOL_INVALID",
	FORBIDDEN: "STUDIO_CONFIG_FORBIDDEN",
	KEY_UNAVAILABLE: "STUDIO_CONFIG_KEY_UNAVAILABLE",
	INTERNAL_ERROR: "STUDIO_CONFIG_INTERNAL_ERROR",
} as const;

export type StudioConfigErrorCode =
	(typeof STUDIO_CONFIG_ERROR_CODES)[keyof typeof STUDIO_CONFIG_ERROR_CODES];

export class StudioConfigProtocolError extends Error {
	readonly code = STUDIO_CONFIG_ERROR_CODES.PROTOCOL_INVALID;
	constructor(message: string) {
		super(message);
		this.name = "StudioConfigProtocolError";
	}
}

export const STUDIO_HORON_BOOT_POLICIES = [
	"skip-persona-tagged",
	"circuit-only",
	"full",
] as const;

export type StudioHoronBootPolicy =
	(typeof STUDIO_HORON_BOOT_POLICIES)[number];

export const DEFAULT_STUDIO_HORON_REMOTE_URL = "https://aisoulkeeper.com";
export const DEFAULT_STUDIO_JEV_BASE_URL = "https://openrouter.ai/api/alpha";
export const DEFAULT_STUDIO_JEV_MODEL = "perplexity/pplx-decider-v1.2";

const PROFILE_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validateHttpUrl(raw: unknown, field: string): string {
	if (typeof raw !== "string") {
		throw new StudioConfigProtocolError(`${field} 必须为字符串`);
	}
	const trimmed = raw.trim().replace(/\/+$/, "");
	if (!trimmed || trimmed.length > 512) {
		throw new StudioConfigProtocolError(`${field} 不能为空且不得超过 512 字符`);
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new StudioConfigProtocolError(`${field} 不是有效的 URL`);
	}
	if (
		(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
		!parsed.hostname
	) {
		throw new StudioConfigProtocolError(`${field} 仅支持 http/https URL`);
	}
	if (parsed.username || parsed.password) {
		throw new StudioConfigProtocolError(`${field} 不得内嵌用户名或密码`);
	}
	return trimmed;
}

/** 驾驶台查看用的脱敏插件配置视图（绝不含明文密钥）。 */
export interface StudioPluginConfigInfo {
	id: string;
	configVersion: number;
	defaultActiveAgent: string;
	defaultUserName: string;
	accentByAgent: Record<string, string>;
	horonEnabled: boolean;
	horonRemoteUrl: string;
	hasHoronRemoteKey: boolean;
	horonRemoteKeyMasked: string;
	horonBootPolicy: StudioHoronBootPolicy;
	jevBaseUrl: string;
	hasJevApiKey: boolean;
	jevApiKeyMasked: string;
	jevModel: string;
	mcpGatewayEnabled: boolean;
	mcpGatewayProfile: string;
	pfLocalEnabled: boolean;
	pfLocalAuthReady: boolean;
	pfLocalTokenMasked: string;
	updatedBy: string | null;
	updatedAt: string;
}

/** 更新/推送插件中心配置的请求载荷。 */
export interface StudioPluginConfigUpsertInput {
	defaultActiveAgent?: string;
	defaultUserName?: string;
	accentByAgent?: Record<string, string>;
	horonEnabled?: boolean;
	horonRemoteUrl?: string;
	horonRemoteKey?: string;
	clearHoronRemoteKey?: boolean;
	horonBootPolicy?: StudioHoronBootPolicy;
	jevBaseUrl?: string;
	jevApiKey?: string;
	clearJevApiKey?: boolean;
	jevModel?: string;
	mcpGatewayEnabled?: boolean;
	mcpGatewayProfile?: string;
	pfLocalEnabled?: boolean;
}

/** 下发给已认证插件/CLI 端侧的运行期完整配置。 */
export interface StudioPluginRuntimeConfig {
	configVersion: number;
	defaultActiveAgent: string;
	defaultUserName: string;
	accentByAgent: Record<string, string>;
	horonEnabled: boolean;
	horonRemoteUrl: string;
	horonRemoteKey: string;
	horonBootPolicy: StudioHoronBootPolicy;
	jevBaseUrl: string;
	jevApiKey: string;
	jevModel: string;
	mcpGatewayEnabled: boolean;
	mcpGatewayProfile: string;
	pfLocalEnabled: boolean;
	pfLocalAuth: ProjectForgeLocalAuthSyncPayload | null;
	updatedAt: string;
}

/** 端侧拉取接口 `POST /api/studio-config/pull` 请求体。 */
export interface StudioPluginConfigPullInput {
	knownVersion?: number;
	includePfLocalToken?: boolean;
}

/** 端侧拉取接口 `POST /api/studio-config/pull` 响应体。 */
export interface StudioPluginConfigPullResponse {
	upToDate: boolean;
	configVersion: number;
	config: StudioPluginRuntimeConfig | null;
}

const UPSERT_ALLOWED_KEYS = new Set([
	"defaultActiveAgent",
	"defaultUserName",
	"accentByAgent",
	"horonEnabled",
	"horonRemoteUrl",
	"horonRemoteKey",
	"clearHoronRemoteKey",
	"horonBootPolicy",
	"jevBaseUrl",
	"jevApiKey",
	"clearJevApiKey",
	"jevModel",
	"mcpGatewayEnabled",
	"mcpGatewayProfile",
	"pfLocalEnabled",
]);

/** 严格校验 `PUT /api/studio-config` 与 `POST /api/studio-config/push` 请求载荷。 */
export function parseStudioPluginConfigUpsertInput(
	value: unknown,
): StudioPluginConfigUpsertInput {
	if (!isRecord(value)) {
		throw new StudioConfigProtocolError("请求体必须为对象");
	}
	for (const key of Object.keys(value)) {
		if (!UPSERT_ALLOWED_KEYS.has(key)) {
			throw new StudioConfigProtocolError(`包含未知字段: ${key}`);
		}
	}

	const out: StudioPluginConfigUpsertInput = {};

	if (value.defaultActiveAgent !== undefined) {
		if (typeof value.defaultActiveAgent !== "string") {
			throw new StudioConfigProtocolError("defaultActiveAgent 必须为字符串");
		}
		const trimmed = value.defaultActiveAgent.trim();
		if (trimmed.length > 120) {
			throw new StudioConfigProtocolError("defaultActiveAgent 不得超过 120 字符");
		}
		out.defaultActiveAgent = trimmed;
	}

	if (value.defaultUserName !== undefined) {
		if (typeof value.defaultUserName !== "string") {
			throw new StudioConfigProtocolError("defaultUserName 必须为字符串");
		}
		const trimmed = value.defaultUserName.trim();
		if (!trimmed || trimmed.length > 80) {
			throw new StudioConfigProtocolError(
				"defaultUserName 不能为空且不得超过 80 字符",
			);
		}
		out.defaultUserName = trimmed;
	}

	if (value.accentByAgent !== undefined) {
		if (!isRecord(value.accentByAgent)) {
			throw new StudioConfigProtocolError("accentByAgent 必须为对象映射");
		}
		const entries = Object.entries(value.accentByAgent);
		if (entries.length > 100) {
			throw new StudioConfigProtocolError("accentByAgent 条目过多");
		}
		const normalized: Record<string, string> = {};
		for (const [k, v] of entries) {
			const name = k.trim();
			if (!name || name.length > 120) {
				throw new StudioConfigProtocolError("accentByAgent key 非法");
			}
			if (typeof v !== "string" || !v.trim() || v.trim().length > 32) {
				throw new StudioConfigProtocolError(
					`accentByAgent[${name}] 必须为合法颜色字符串`,
				);
			}
			normalized[name] = v.trim();
		}
		out.accentByAgent = normalized;
	}

	for (const boolKey of [
		"horonEnabled",
		"clearHoronRemoteKey",
		"clearJevApiKey",
		"mcpGatewayEnabled",
		"pfLocalEnabled",
	] as const) {
		if (value[boolKey] !== undefined) {
			if (typeof value[boolKey] !== "boolean") {
				throw new StudioConfigProtocolError(`${boolKey} 必须为 boolean`);
			}
			out[boolKey] = value[boolKey];
		}
	}

	if (value.horonRemoteUrl !== undefined) {
		out.horonRemoteUrl = validateHttpUrl(value.horonRemoteUrl, "horonRemoteUrl");
	}
	if (value.horonRemoteKey !== undefined) {
		if (typeof value.horonRemoteKey !== "string") {
			throw new StudioConfigProtocolError("horonRemoteKey 必须为字符串");
		}
		const trimmed = value.horonRemoteKey.trim();
		if (trimmed.length > 512) {
			throw new StudioConfigProtocolError("horonRemoteKey 长度不得超过 512");
		}
		if (trimmed) out.horonRemoteKey = trimmed;
	}

	if (value.horonBootPolicy !== undefined) {
		if (
			value.horonBootPolicy !== "skip-persona-tagged" &&
			value.horonBootPolicy !== "circuit-only" &&
			value.horonBootPolicy !== "full"
		) {
			throw new StudioConfigProtocolError(
				`horonBootPolicy 非法: ${String(value.horonBootPolicy)}`,
			);
		}
		out.horonBootPolicy = value.horonBootPolicy;
	}

	if (value.jevBaseUrl !== undefined) {
		out.jevBaseUrl = validateHttpUrl(value.jevBaseUrl, "jevBaseUrl");
	}
	if (value.jevApiKey !== undefined) {
		if (typeof value.jevApiKey !== "string") {
			throw new StudioConfigProtocolError("jevApiKey 必须为字符串");
		}
		const trimmed = value.jevApiKey.trim();
		if (trimmed.length > 512) {
			throw new StudioConfigProtocolError("jevApiKey 长度不得超过 512");
		}
		if (trimmed) out.jevApiKey = trimmed;
	}

	if (value.jevModel !== undefined) {
		if (typeof value.jevModel !== "string") {
			throw new StudioConfigProtocolError("jevModel 必须为字符串");
		}
		const trimmed = value.jevModel.trim();
		if (!trimmed || trimmed.length > 160) {
			throw new StudioConfigProtocolError("jevModel 不能为空且不得超过 160 字符");
		}
		out.jevModel = trimmed;
	}

	if (value.mcpGatewayProfile !== undefined) {
		if (typeof value.mcpGatewayProfile !== "string") {
			throw new StudioConfigProtocolError("mcpGatewayProfile 必须为字符串");
		}
		const trimmed = value.mcpGatewayProfile.trim();
		if (!PROFILE_SLUG_RE.test(trimmed)) {
			throw new StudioConfigProtocolError(
				"mcpGatewayProfile 仅支持字母/数字起始的 1–64 位字母数字及 _-",
			);
		}
		out.mcpGatewayProfile = trimmed;
	}

	return out;
}

/** 严格校验 `POST /api/studio-config/pull` 请求体。 */
export function parseStudioPluginConfigPullInput(
	value: unknown,
): StudioPluginConfigPullInput {
	if (value === undefined || value === null) return {};
	if (!isRecord(value)) {
		throw new StudioConfigProtocolError("pull 请求体必须为对象");
	}
	const allowed = new Set(["knownVersion", "includePfLocalToken"]);
	for (const key of Object.keys(value)) {
		if (!allowed.has(key)) {
			throw new StudioConfigProtocolError(`pull 请求体含未知字段: ${key}`);
		}
	}
	const out: StudioPluginConfigPullInput = {};
	if (value.knownVersion !== undefined) {
		if (
			typeof value.knownVersion !== "number" ||
			!Number.isInteger(value.knownVersion) ||
			value.knownVersion < 0
		) {
			throw new StudioConfigProtocolError("knownVersion 必须为非负整数");
		}
		out.knownVersion = value.knownVersion;
	}
	if (value.includePfLocalToken !== undefined) {
		if (typeof value.includePfLocalToken !== "boolean") {
			throw new StudioConfigProtocolError("includePfLocalToken 必须为 boolean");
		}
		out.includePfLocalToken = value.includePfLocalToken;
	}
	return out;
}
