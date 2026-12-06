/**
 * MCP OAuth 2.1 / DCR 与可选 Google OAuth2 登录跨运行时契约（ADR-0075）。
 *
 * 零第三方依赖，供 Shared / Server / SDK / Frontend 共用。
 */

/** MCP OAuth 固定错误码集合。 */
export const MCP_OAUTH_ERROR_CODES = {
	DISABLED: "MCP_OAUTH_DISABLED",
	INVALID_REQUEST: "invalid_request",
	INVALID_CLIENT: "invalid_client",
	INVALID_GRANT: "invalid_grant",
	UNAUTHORIZED_CLIENT: "unauthorized_client",
	UNSUPPORTED_GRANT_TYPE: "unsupported_grant_type",
	ACCESS_DENIED: "access_denied",
	GOOGLE_DISABLED: "MCP_OAUTH_GOOGLE_DISABLED",
	GOOGLE_FORBIDDEN: "MCP_OAUTH_GOOGLE_FORBIDDEN",
} as const;

/** Google 登录允许邮箱与目标 VCPDeck 身份的绑定规则。 */
export interface McpOAuthGoogleEmailBinding {
	email: string;
	identityId: string;
}

/** 控制台查询与保存的 OAuth 全局配置视图（不含 Google Client Secret 明文）。 */
export interface McpOAuthConfigInfo {
	enabled: boolean;
	publicOrigin: string | null;
	allowDynamicRegistration: boolean;
	accessTokenTtlSec: number;
	refreshTokenTtlSec: number;
	googleEnabled: boolean;
	googleClientId: string | null;
	hasGoogleClientSecret: boolean;
	googleAllowedEmails: McpOAuthGoogleEmailBinding[];
	googleProxyId: string | null;
	googleProxySlug: string | null;
	googleProxyName: string | null;
	updatedAt: string;
}

/** 更新 OAuth 配置请求体。 */
export interface McpOAuthConfigUpdateInput {
	enabled?: boolean;
	publicOrigin?: string | null;
	allowDynamicRegistration?: boolean;
	accessTokenTtlSec?: number;
	refreshTokenTtlSec?: number;
	googleEnabled?: boolean;
	googleClientId?: string | null;
	/** 传入非空字符串覆盖，传入 null/空串清空，省略则保留原密文。 */
	googleClientSecret?: string | null;
	googleAllowedEmails?: McpOAuthGoogleEmailBinding[];
	googleProxyId?: string | null;
}

/** 已注册 OAuth 客户端摘要（不含 Secret）。 */
export interface McpOAuthClientInfo {
	clientId: string;
	clientName: string;
	redirectUris: string[];
	grantTypes: string[];
	tokenEndpointAuthMethod: string;
	registrationSource: "dcr" | "manual";
	createdAt: string;
	lastUsedAt: string | null;
}

/** 活跃 OAuth 授权令牌摘要（不含 Token 原文）。 */
export interface McpOAuthTokenInfo {
	id: string;
	clientId: string;
	clientName: string;
	identityId: string;
	actorName: string;
	profileSlug: string;
	scope: string;
	accessExpiresAt: string;
	refreshExpiresAt: string;
	revokedAt: string | null;
	lastUsedAt: string | null;
	createdAt: string;
}

/** 授权页拉取待审批 OAuth 事务摘要（公开，不含凭据）。 */
export interface McpOAuthAuthorizationTxInfo {
	txId: string;
	clientId: string;
	clientName: string;
	profileSlug: string;
	resource: string;
	scope: string;
	redirectUri: string;
	googleEnabled: boolean;
	authenticated: boolean;
	actorDisplayName: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 校验 OAuth 重定向 URI：允许 https，或仅限本机回环 http://localhost / http://127.0.0.1 / http://[::1]。 */
export function isAllowedOAuthRedirectUri(raw: unknown): raw is string {
	if (typeof raw !== "string") return false;
	const trimmed = raw.trim();
	if (trimmed.length === 0 || trimmed.length > 2048 || /[\r\n\0]/.test(trimmed)) {
		return false;
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return false;
	}
	if (parsed.hash) return false;
	if (parsed.protocol === "https:") return true;
	if (
		parsed.protocol === "http:" &&
		(parsed.hostname === "localhost" ||
			parsed.hostname === "127.0.0.1" ||
			parsed.hostname === "[::1]")
	) {
		return true;
	}
	return false;
}

/** 校验 `publicOrigin`（需为 http/https Origin，无路径与参数）。 */
export function parseOptionalPublicOrigin(raw: unknown): string | null {
	if (raw === undefined || raw === null) return null;
	if (typeof raw !== "string") {
		throw new Error("publicOrigin 必须是字符串或 null");
	}
	const trimmed = raw.trim();
	if (trimmed.length === 0) return null;
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error("publicOrigin 必须是合法 URL Origin");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error("publicOrigin 仅支持 http 或 https");
	}
	return parsed.origin;
}

/** 校验 Google 白名单邮箱映射表。 */
export function parseGoogleEmailBindings(
	raw: unknown,
): McpOAuthGoogleEmailBinding[] {
	if (!Array.isArray(raw)) {
		throw new Error("googleAllowedEmails 必须是数组");
	}
	if (raw.length > 100) {
		throw new Error("googleAllowedEmails 最多 100 条");
	}
	const seen = new Set<string>();
	const out: McpOAuthGoogleEmailBinding[] = [];
	for (const item of raw) {
		if (!isPlainObject(item)) {
			throw new Error("googleAllowedEmails 元素必须是对象");
		}
		if (
			typeof item.email !== "string" ||
			typeof item.identityId !== "string"
		) {
			throw new Error("每条映射必须包含字符串 email 与 identityId");
		}
		const email = item.email.trim().toLowerCase();
		const identityId = item.identityId.trim();
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			throw new Error(`邮箱格式无效: ${email}`);
		}
		if (identityId.length === 0 || identityId.length > 128) {
			throw new Error("identityId 无效");
		}
		if (seen.has(email)) continue;
		seen.add(email);
		out.push({ email, identityId });
	}
	return out;
}

/** 校验并解析 OAuth 配置更新请求体。 */
export function parseMcpOAuthConfigUpdateInput(
	raw: unknown,
): McpOAuthConfigUpdateInput {
	if (!isPlainObject(raw)) {
		throw new Error("请求体必须是对象");
	}
	const out: McpOAuthConfigUpdateInput = {};
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") throw new Error("enabled 必须是布尔值");
		out.enabled = raw.enabled;
	}
	if (raw.publicOrigin !== undefined) {
		out.publicOrigin = parseOptionalPublicOrigin(raw.publicOrigin);
	}
	if (raw.allowDynamicRegistration !== undefined) {
		if (typeof raw.allowDynamicRegistration !== "boolean") {
			throw new Error("allowDynamicRegistration 必须是布尔值");
		}
		out.allowDynamicRegistration = raw.allowDynamicRegistration;
	}
	if (raw.accessTokenTtlSec !== undefined) {
		if (
			typeof raw.accessTokenTtlSec !== "number" ||
			!Number.isInteger(raw.accessTokenTtlSec) ||
			raw.accessTokenTtlSec < 300 ||
			raw.accessTokenTtlSec > 86_400
		) {
			throw new Error("accessTokenTtlSec 必须是 300–86400 之间的整数");
		}
		out.accessTokenTtlSec = raw.accessTokenTtlSec;
	}
	if (raw.refreshTokenTtlSec !== undefined) {
		if (
			typeof raw.refreshTokenTtlSec !== "number" ||
			!Number.isInteger(raw.refreshTokenTtlSec) ||
			raw.refreshTokenTtlSec < 3600 ||
			raw.refreshTokenTtlSec > 31_536_000
		) {
			throw new Error("refreshTokenTtlSec 必须是 3600–31536000 之间的整数");
		}
		out.refreshTokenTtlSec = raw.refreshTokenTtlSec;
	}
	if (raw.googleEnabled !== undefined) {
		if (typeof raw.googleEnabled !== "boolean") {
			throw new Error("googleEnabled 必须是布尔值");
		}
		out.googleEnabled = raw.googleEnabled;
	}
	if (raw.googleClientId !== undefined) {
		if (raw.googleClientId === null || raw.googleClientId === "") {
			out.googleClientId = null;
		} else if (typeof raw.googleClientId === "string") {
			const trimmed = raw.googleClientId.trim();
			if (trimmed.length > 256 || /[\r\n\0]/.test(trimmed)) {
				throw new Error("googleClientId 格式无效");
			}
			out.googleClientId = trimmed;
		} else {
			throw new Error("googleClientId 必须是字符串或 null");
		}
	}
	if (raw.googleClientSecret !== undefined) {
		if (raw.googleClientSecret === null || raw.googleClientSecret === "") {
			out.googleClientSecret = null;
		} else if (typeof raw.googleClientSecret === "string") {
			if (
				raw.googleClientSecret.length > 512 ||
				/[\r\n\0]/.test(raw.googleClientSecret)
			) {
				throw new Error("googleClientSecret 格式无效");
			}
			out.googleClientSecret = raw.googleClientSecret;
		} else {
			throw new Error("googleClientSecret 必须是字符串或 null");
		}
	}
	if (raw.googleAllowedEmails !== undefined) {
		out.googleAllowedEmails = parseGoogleEmailBindings(raw.googleAllowedEmails);
	}
	if (raw.googleProxyId !== undefined) {
		if (raw.googleProxyId === null || raw.googleProxyId === "") {
			out.googleProxyId = null;
		} else if (typeof raw.googleProxyId === "string") {
			const trimmed = raw.googleProxyId.trim();
			if (trimmed.length > 128 || /[\r\n\0]/.test(trimmed)) {
				throw new Error("googleProxyId 格式无效");
			}
			out.googleProxyId = trimmed;
		} else {
			throw new Error("googleProxyId 必须是字符串或 null");
		}
	}
	return out;
}
