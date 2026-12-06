/**
 * MCP 网关 OAuth 2.1 Authorization Server + RFC 9728 / 8414 / 7591(DCR) 服务（ADR-0075）。
 *
 * 与原有 Cookie / `vcp_...` Bearer Token 完全双轨隔离，仅签发绑定特定 `profileSlug`
 * 的 `vcp_oa_...` 受限令牌；支持本地账号与可选 Google OAuth2 登录确认授权。
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
	createHash,
	randomBytes,
	randomUUID,
	timingSafeEqual,
} from "node:crypto";
import {
	MCP_DEFAULT_PROFILE_SLUG,
	MCP_OAUTH_ERROR_CODES,
	isAllowedOAuthRedirectUri,
	parseMcpOAuthConfigUpdateInput,
	type ActorContext,
	type McpOAuthAuthorizationTxInfo,
	type McpOAuthClientInfo,
	type McpOAuthConfigInfo,
	type McpOAuthGoogleEmailBinding,
	type McpOAuthTokenInfo,
} from "@vcpdeck/shared";
import { PrismaService } from "../../prisma/prisma.service.js";
import { ProxyService } from "../../proxy/proxy.service.js";
import { McpCatalogService, safeJsonParse } from "../mcp-catalog.service.js";
import { mcpServiceError } from "../mcp-crypto.js";

const DEFAULT_ACCESS_TTL_SEC = 3600;
const DEFAULT_REFRESH_TTL_SEC = 2_592_000;
const AUTH_CODE_TTL_MS = 3 * 60_000;
const AUTH_TX_TTL_MS = 10 * 60_000;
const MAX_ACTIVE_TX = 1000;
const MAX_DCR_CLIENTS = 500;
const ACCESS_TOKEN_PREFIX = "vcp_oa_";
const REFRESH_TOKEN_PREFIX = "vcp_or_";

interface PendingAuthorizationTx {
	txId: string;
	clientId: string;
	clientName: string;
	profileSlug: string;
	resource: string;
	redirectUri: string;
	state: string | null;
	codeChallenge: string;
	scope: string;
	expiresAt: number;
}

export function sha256Hex(raw: string): string {
	return createHash("sha256").update(raw, "utf8").digest("hex");
}

function base64UrlSha256(raw: string): string {
	return createHash("sha256").update(raw, "utf8").digest("base64url");
}

function safeStrEqual(a: string, b: string): boolean {
	const ab = Buffer.from(a, "utf8");
	const bb = Buffer.from(b, "utf8");
	if (ab.length !== bb.length) return false;
	return timingSafeEqual(ab, bb);
}

function oauthError(
	oauthCode: string,
	description: string,
	statusCode = 400,
): Error {
	return Object.assign(new Error(description), {
		code: oauthCode,
		oauthError: oauthCode,
		error_description: description,
		statusCode,
	});
}

@Injectable()
export class McpOAuthService {
	private readonly pendingTx = new Map<string, PendingAuthorizationTx>();
	private readonly dcrRateWindow = new Map<string, { count: number; resetAt: number }>();

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(McpCatalogService) private readonly catalog: McpCatalogService,
		@Optional() @Inject(ProxyService) private readonly proxies?: ProxyService,
	) {}

	/** 解析对外可见公网 Origin（配置优先，其次受信任反代请求头）。 */
	resolvePublicOrigin(
		req: {
			protocol?: string;
			headers?: Record<string, string | string[] | undefined>;
		},
		configuredOrigin?: string | null,
	): string {
		if (configuredOrigin) return configuredOrigin;
		const xfProtoRaw = req.headers?.["x-forwarded-proto"];
		const xfProto = Array.isArray(xfProtoRaw) ? xfProtoRaw[0] : xfProtoRaw;
		const proto =
			xfProto === "http" || xfProto === "https"
				? xfProto
				: req.protocol === "https"
					? "https"
					: "http";
		const xfHostRaw = req.headers?.["x-forwarded-host"] ?? req.headers?.host;
		const host =
			(Array.isArray(xfHostRaw) ? xfHostRaw[0] : xfHostRaw) || "127.0.0.1:3001";
		return `${proto}://${host}`;
	}

	async getRawConfigRow() {
		return this.prisma.mcpOAuthConfig.findUnique({
			where: { id: "default" },
			include: {
				googleProxy: { select: { id: true, slug: true, name: true } },
			},
		});
	}

	/** 读取管理面配置视图（不含 Google Client Secret 明文）。 */
	async getConfigInfo(): Promise<McpOAuthConfigInfo> {
		const row = await this.getRawConfigRow();
		if (!row) {
			return {
				enabled: false,
				publicOrigin: null,
				allowDynamicRegistration: true,
				accessTokenTtlSec: DEFAULT_ACCESS_TTL_SEC,
				refreshTokenTtlSec: DEFAULT_REFRESH_TTL_SEC,
				googleEnabled: false,
				googleClientId: null,
				hasGoogleClientSecret: false,
				googleAllowedEmails: [],
				googleProxyId: null,
				googleProxySlug: null,
				googleProxyName: null,
				updatedAt: new Date(0).toISOString(),
			};
		}
		return {
			enabled: row.enabled,
			publicOrigin: row.publicOrigin,
			allowDynamicRegistration: row.allowDynamicRegistration,
			accessTokenTtlSec: row.accessTokenTtlSec,
			refreshTokenTtlSec: row.refreshTokenTtlSec,
			googleEnabled: row.googleEnabled,
			googleClientId: row.googleClientId,
			hasGoogleClientSecret: Boolean(row.googleClientSecretCiphertext),
			googleAllowedEmails: safeJsonParse<McpOAuthGoogleEmailBinding[]>(
				row.googleAllowedEmailsJson,
				[],
			),
			googleProxyId: row.googleProxyId ?? null,
			googleProxySlug: row.googleProxy?.slug ?? null,
			googleProxyName: row.googleProxy?.name ?? null,
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	/** 更新 OAuth 全局与 Google 登录配置（仅 admin）。 */
	async updateConfig(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<McpOAuthConfigInfo> {
		if (!actor?.isAdmin) {
			throw mcpServiceError("FORBIDDEN", "仅管理员可修改 MCP OAuth 配置", 403);
		}
		const patch = parseMcpOAuthConfigUpdateInput(rawInput);

		if (patch.googleAllowedEmails) {
			for (const binding of patch.googleAllowedEmails) {
				const found = await this.prisma.identity.findUnique({
					where: { id: binding.identityId },
					select: { id: true },
				});
				if (!found) {
					throw mcpServiceError(
						"INVALID_INPUT",
						`邮箱白名单引用的身份不存在: ${binding.identityId}`,
						400,
					);
				}
			}
		}

		let resolvedGoogleProxyId: string | null | undefined;
		if (patch.googleProxyId !== undefined) {
			if (!patch.googleProxyId) {
				resolvedGoogleProxyId = null;
			} else {
				if (!this.proxies) {
					throw mcpServiceError("SERVICE_UNAVAILABLE", "出站代理服务不可用", 503);
				}
				const bound = await this.proxies.assertBindableProxy(patch.googleProxyId);
				resolvedGoogleProxyId = bound.id;
			}
		}

		let secretUpdate: {
			googleClientSecretCiphertext?: string | null;
			googleClientSecretKeyVersion?: number | null;
		} = {};
		if (patch.googleClientSecret === null) {
			secretUpdate = {
				googleClientSecretCiphertext: null,
				googleClientSecretKeyVersion: null,
			};
		} else if (patch.googleClientSecret !== undefined) {
			const cipher = await this.catalog.requireCipher();
			const enc = cipher.encrypt(patch.googleClientSecret);
			secretUpdate = {
				googleClientSecretCiphertext: enc.ciphertext,
				googleClientSecretKeyVersion: enc.keyVersion,
			};
		}

		const existing = await this.getRawConfigRow();
		const nextGoogleEnabled = patch.googleEnabled ?? existing?.googleEnabled ?? false;
		const nextClientId =
			patch.googleClientId !== undefined
				? patch.googleClientId
				: (existing?.googleClientId ?? null);
		const nextHasSecret =
			patch.googleClientSecret === null
				? false
				: patch.googleClientSecret !== undefined
					? true
					: Boolean(existing?.googleClientSecretCiphertext);
		if (nextGoogleEnabled && (!nextClientId || !nextHasSecret)) {
			throw mcpServiceError(
				"INVALID_INPUT",
				"启用 Google 登录前请填写 googleClientId 与 googleClientSecret",
				400,
			);
		}

		await this.prisma.mcpOAuthConfig.upsert({
			where: { id: "default" },
			create: {
				id: "default",
				enabled: patch.enabled ?? false,
				publicOrigin: patch.publicOrigin ?? null,
				allowDynamicRegistration: patch.allowDynamicRegistration ?? true,
				accessTokenTtlSec: patch.accessTokenTtlSec ?? DEFAULT_ACCESS_TTL_SEC,
				refreshTokenTtlSec: patch.refreshTokenTtlSec ?? DEFAULT_REFRESH_TTL_SEC,
				googleEnabled: nextGoogleEnabled,
				googleClientId: nextClientId,
				googleClientSecretCiphertext:
					secretUpdate.googleClientSecretCiphertext ?? null,
				googleClientSecretKeyVersion:
					secretUpdate.googleClientSecretKeyVersion ?? null,
				googleAllowedEmailsJson: JSON.stringify(
					patch.googleAllowedEmails ?? [],
				),
				googleProxyId: resolvedGoogleProxyId ?? null,
			},
			update: {
				...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
				...(patch.publicOrigin !== undefined
					? { publicOrigin: patch.publicOrigin }
					: {}),
				...(patch.allowDynamicRegistration !== undefined
					? { allowDynamicRegistration: patch.allowDynamicRegistration }
					: {}),
				...(patch.accessTokenTtlSec !== undefined
					? { accessTokenTtlSec: patch.accessTokenTtlSec }
					: {}),
				...(patch.refreshTokenTtlSec !== undefined
					? { refreshTokenTtlSec: patch.refreshTokenTtlSec }
					: {}),
				...(patch.googleEnabled !== undefined
					? { googleEnabled: patch.googleEnabled }
					: {}),
				...(patch.googleClientId !== undefined
					? { googleClientId: patch.googleClientId }
					: {}),
				...secretUpdate,
				...(patch.googleAllowedEmails !== undefined
					? {
							googleAllowedEmailsJson: JSON.stringify(
								patch.googleAllowedEmails,
							),
						}
					: {}),
				...(resolvedGoogleProxyId !== undefined
					? { googleProxyId: resolvedGoogleProxyId }
					: {}),
			},
		});
		return this.getConfigInfo();
	}

	/** RFC 9728 Protected Resource Metadata。 */
	async getProtectedResourceMetadata(origin: string, profileSlug?: string) {
		const cfg = await this.getRawConfigRow();
		if (!cfg?.enabled) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.DISABLED,
				"MCP OAuth 2.1 认证未启用",
				404,
			);
		}
		const baseOrigin = cfg.publicOrigin || origin;
		const resource = profileSlug
			? `${baseOrigin}/api/mcp/${encodeURIComponent(profileSlug)}`
			: `${baseOrigin}/api/mcp`;
		return {
			resource,
			authorization_servers: [baseOrigin],
			bearer_methods_supported: ["header"],
			scopes_supported: ["mcp:tools"],
		};
	}

	/** RFC 8414 Authorization Server Metadata。 */
	async getAuthorizationServerMetadata(origin: string) {
		const cfg = await this.getRawConfigRow();
		if (!cfg?.enabled) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.DISABLED,
				"MCP OAuth 2.1 认证未启用",
				404,
			);
		}
		const baseOrigin = cfg.publicOrigin || origin;
		return {
			issuer: baseOrigin,
			authorization_endpoint: `${baseOrigin}/api/mcp/oauth/authorize`,
			token_endpoint: `${baseOrigin}/api/mcp/oauth/token`,
			revocation_endpoint: `${baseOrigin}/api/mcp/oauth/revoke`,
			...(cfg.allowDynamicRegistration
				? { registration_endpoint: `${baseOrigin}/api/mcp/oauth/register` }
				: {}),
			response_types_supported: ["code"],
			grant_types_supported: ["authorization_code", "refresh_token"],
			code_challenge_methods_supported: ["S256"],
			token_endpoint_auth_methods_supported: [
				"none",
				"client_secret_post",
				"client_secret_basic",
			],
			scopes_supported: ["mcp:tools"],
		};
	}

	/** RFC 7591 Dynamic Client Registration（含单 IP 速率限制与客户端总数上限）。 */
	async registerClient(rawBody: unknown, remoteIp = "unknown") {
		const cfg = await this.getRawConfigRow();
		if (!cfg?.enabled || !cfg.allowDynamicRegistration) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.ACCESS_DENIED,
				"动态客户端注册未启用",
				403,
			);
		}

		const now = Date.now();
		const bucket = this.dcrRateWindow.get(remoteIp);
		if (!bucket || bucket.resetAt <= now) {
			this.dcrRateWindow.set(remoteIp, { count: 1, resetAt: now + 60_000 });
		} else if (bucket.count >= 20) {
			throw oauthError("invalid_client_metadata", "客户端注册过于频繁", 429);
		} else {
			bucket.count++;
		}

		const count = await this.prisma.mcpOAuthClient.count();
		if (count >= MAX_DCR_CLIENTS) {
			throw oauthError(
				"invalid_client_metadata",
				"已达到动态注册客户端数量上限，请先清理旧客户端",
				429,
			);
		}

		if (typeof rawBody !== "object" || rawBody === null || Array.isArray(rawBody)) {
			throw oauthError("invalid_client_metadata", "请求体必须是 JSON 对象");
		}
		const body = rawBody as Record<string, unknown>;
		if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
			throw oauthError("invalid_redirect_uri", "redirect_uris 必须是非空数组");
		}
		if (body.redirect_uris.length > 10) {
			throw oauthError("invalid_redirect_uri", "redirect_uris 最多允许 10 条");
		}
		const redirectUris: string[] = [];
		for (const uri of body.redirect_uris) {
			if (!isAllowedOAuthRedirectUri(uri)) {
				throw oauthError(
					"invalid_redirect_uri",
					`不允许的重定向地址（仅限 https 或 localhost 回环）: ${String(uri)}`,
				);
			}
			redirectUris.push(uri.trim());
		}

		const clientName =
			typeof body.client_name === "string" && body.client_name.trim()
				? body.client_name.trim().slice(0, 120)
				: "MCP OAuth Client";
		const authMethod =
			body.token_endpoint_auth_method === "client_secret_post" ||
			body.token_endpoint_auth_method === "client_secret_basic"
				? body.token_endpoint_auth_method
				: "none";
		const grantTypes = ["authorization_code", "refresh_token"];
		const clientId = `mcp_cli_${randomBytes(12).toString("hex")}`;
		const rawSecret =
			authMethod === "none" ? null : `mcp_sec_${randomBytes(24).toString("hex")}`;

		await this.prisma.mcpOAuthClient.create({
			data: {
				clientId,
				clientSecretHash: rawSecret ? sha256Hex(rawSecret) : null,
				clientName,
				redirectUrisJson: JSON.stringify(redirectUris),
				grantTypesJson: JSON.stringify(grantTypes),
				tokenEndpointAuthMethod: authMethod,
				registrationSource: "dcr",
			},
		});

		return {
			client_id: clientId,
			...(rawSecret ? { client_secret: rawSecret, client_secret_expires_at: 0 } : {}),
			client_name: clientName,
			redirect_uris: redirectUris,
			grant_types: grantTypes,
			response_types: ["code"],
			token_endpoint_auth_method: authMethod,
			client_id_issued_at: Math.floor(Date.now() / 1000),
		};
	}

	private pruneExpiredTx(now = Date.now()): void {
		for (const [id, tx] of this.pendingTx) {
			if (tx.expiresAt <= now) this.pendingTx.delete(id);
		}
		while (this.pendingTx.size >= MAX_ACTIVE_TX) {
			const oldest = this.pendingTx.keys().next().value;
			if (!oldest) break;
			this.pendingTx.delete(oldest);
		}
	}

	private resolveProfileSlugFromResource(
		resource: string | undefined,
		fallbackOrigin: string,
	): { profileSlug: string; normalizedResource: string } {
		if (!resource) {
			return {
				profileSlug: MCP_DEFAULT_PROFILE_SLUG,
				normalizedResource: `${fallbackOrigin}/api/mcp/${MCP_DEFAULT_PROFILE_SLUG}`,
			};
		}
		let parsed: URL;
		try {
			parsed = new URL(resource);
		} catch {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				"resource 参数必须是合法 URL",
			);
		}
		const match = /^\/api\/mcp\/([^/]+)\/?$/.exec(parsed.pathname);
		if (!match) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				"resource 必须指向具体的 /api/mcp/<profile> 资源地址",
			);
		}
		return {
			profileSlug: decodeURIComponent(match[1]),
			normalizedResource: `${parsed.origin}/api/mcp/${encodeURIComponent(decodeURIComponent(match[1]))}`,
		};
	}

	/** 校验 OAuth `/authorize` 请求并创建待确认事务，返回前端确认页路由路径。 */
	async beginAuthorize(
		query: Record<string, string | undefined>,
		origin: string,
	): Promise<{ txId: string; redirectTo: string }> {
		const cfg = await this.getRawConfigRow();
		if (!cfg?.enabled) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.ACCESS_DENIED,
				"MCP OAuth 2.1 未启用",
				403,
			);
		}
		const baseOrigin = cfg.publicOrigin || origin;
		if (query.response_type !== "code") {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				"response_type 必须为 code",
			);
		}
		const clientId = query.client_id?.trim();
		const redirectUri = query.redirect_uri?.trim();
		const codeChallenge = query.code_challenge?.trim();
		const method = query.code_challenge_method ?? "plain";
		if (!clientId || !redirectUri) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				"缺少 client_id 或 redirect_uri",
			);
		}
		if (!codeChallenge || method !== "S256") {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				"OAuth 2.1 强制要求 PKCE S256 (code_challenge_method=S256)",
			);
		}

		const client = await this.prisma.mcpOAuthClient.findUnique({
			where: { clientId },
		});
		if (!client) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_CLIENT,
				`未注册的 client_id: ${clientId}`,
			);
		}
		const allowedUris = safeJsonParse<string[]>(client.redirectUrisJson, []);
		if (!allowedUris.includes(redirectUri)) {
			throw oauthError(
				"invalid_redirect_uri",
				"redirect_uri 与客户端登记列表不匹配",
			);
		}

		const { profileSlug, normalizedResource } =
			this.resolveProfileSlugFromResource(query.resource, baseOrigin);
		const profile = await this.prisma.mcpProfile.findUnique({
			where: { slug: profileSlug },
			select: { slug: true, enabled: true },
		});
		if (!profile || !profile.enabled) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				`MCP Profile '${profileSlug}' 不存在或已停用`,
			);
		}

		this.pruneExpiredTx();
		const txId = randomBytes(18).toString("base64url");
		this.pendingTx.set(txId, {
			txId,
			clientId: client.clientId,
			clientName: client.clientName,
			profileSlug,
			resource: normalizedResource,
			redirectUri,
			state: query.state ?? null,
			codeChallenge,
			scope: query.scope?.trim() || "mcp:tools",
			expiresAt: Date.now() + AUTH_TX_TTL_MS,
		});

		return {
			txId,
			redirectTo: `/oauth/authorize?tx=${encodeURIComponent(txId)}`,
		};
	}

	async getTransactionInfo(
		txId: string,
		actor?: ActorContext | null,
	): Promise<McpOAuthAuthorizationTxInfo> {
		this.pruneExpiredTx();
		const tx = this.pendingTx.get(txId);
		if (!tx) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				"授权会话已过期或不存在，请从客户端重新发起连接",
				404,
			);
		}
		const cfg = await this.getRawConfigRow();
		return {
			txId: tx.txId,
			clientId: tx.clientId,
			clientName: tx.clientName,
			profileSlug: tx.profileSlug,
			resource: tx.resource,
			scope: tx.scope,
			redirectUri: tx.redirectUri,
			googleEnabled: Boolean(cfg?.enabled && cfg?.googleEnabled && cfg?.googleClientId),
			authenticated: Boolean(actor?.identityId),
			actorDisplayName: actor?.displayName ?? null,
		};
	}

	/** 供 Google 回调校验待审批 tx 是否仍然有效（不暴露私密字段）。 */
	hasActiveTx(txId: string): boolean {
		this.pruneExpiredTx();
		return this.pendingTx.has(txId);
	}

	/** 用户点击同意授权：生成一次性 Authorization Code 并返回回调 Redirect URL。 */
	async approveTransaction(
		txId: string,
		actor: ActorContext,
	): Promise<{ redirectUrl: string }> {
		if (actor.source === "mcp-oauth") {
			throw mcpServiceError("FORBIDDEN", "不允许使用 OAuth 令牌再签发 OAuth 授权", 403);
		}
		this.pruneExpiredTx();
		const tx = this.pendingTx.get(txId);
		if (!tx) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				"授权会话已过期或不存在",
				404,
			);
		}
		this.pendingTx.delete(txId);

		const rawCode = `vcp_oc_${randomBytes(24).toString("base64url")}`;
		await this.prisma.mcpOAuthCode.create({
			data: {
				codeHash: sha256Hex(rawCode),
				clientId: tx.clientId,
				identityId: actor.identityId,
				profileSlug: tx.profileSlug,
				resource: tx.resource,
				redirectUri: tx.redirectUri,
				codeChallenge: tx.codeChallenge,
				codeChallengeMethod: "S256",
				scope: tx.scope,
				expiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
			},
		});

		const url = new URL(tx.redirectUri);
		url.searchParams.set("code", rawCode);
		if (tx.state !== null) url.searchParams.set("state", tx.state);
		return { redirectUrl: url.toString() };
	}

	/** 用户拒绝授权：消费事务并返回带 `error=access_denied` 的回调地址。 */
	denyTransaction(txId: string): { redirectUrl: string } {
		this.pruneExpiredTx();
		const tx = this.pendingTx.get(txId);
		if (!tx) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
				"授权会话已过期或不存在",
				404,
			);
		}
		this.pendingTx.delete(txId);
		const url = new URL(tx.redirectUri);
		url.searchParams.set("error", "access_denied");
		if (tx.state !== null) url.searchParams.set("state", tx.state);
		return { redirectUrl: url.toString() };
	}

	private extractClientCredentials(
		body: Record<string, string | undefined>,
		authHeader?: string,
	): { clientId: string; clientSecret?: string } {
		let clientId = body.client_id?.trim();
		let clientSecret = body.client_secret;
		if (authHeader?.startsWith("Basic ")) {
			try {
				const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
				const idx = decoded.indexOf(":");
				if (idx > 0) {
					const basicId = decodeURIComponent(decoded.slice(0, idx));
					const basicSecret = decodeURIComponent(decoded.slice(idx + 1));
					if (!clientId) clientId = basicId;
					if (clientSecret === undefined) clientSecret = basicSecret;
				}
			} catch {
				// 忽略格式损坏的 Basic 头，由下方认证校验拦截
			}
		}
		if (!clientId) {
			throw oauthError(MCP_OAUTH_ERROR_CODES.INVALID_CLIENT, "缺少 client_id", 401);
		}
		return { clientId, clientSecret };
	}

	private async verifyClient(
		clientId: string,
		clientSecret: string | undefined,
	) {
		const client = await this.prisma.mcpOAuthClient.findUnique({
			where: { clientId },
		});
		if (!client) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.INVALID_CLIENT,
				"client_id 无效",
				401,
			);
		}
		if (client.tokenEndpointAuthMethod !== "none" && client.clientSecretHash) {
			if (!clientSecret || !safeStrEqual(sha256Hex(clientSecret), client.clientSecretHash)) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_CLIENT,
					"client_secret 校验失败",
					401,
				);
			}
		}
		return client;
	}

	/** OAuth 2.1 `/token` 端点（支持 `authorization_code` + PKCE S256 与 `refresh_token` 轮换）。 */
	async exchangeToken(
		body: Record<string, string | undefined>,
		authHeader?: string,
	) {
		const cfg = await this.getRawConfigRow();
		if (!cfg?.enabled) {
			throw oauthError(
				MCP_OAUTH_ERROR_CODES.ACCESS_DENIED,
				"MCP OAuth 2.1 未启用",
				403,
			);
		}

		const grantType = body.grant_type;
		const { clientId, clientSecret } = this.extractClientCredentials(
			body,
			authHeader,
		);
		const client = await this.verifyClient(clientId, clientSecret);
		const now = new Date();
		const accessTtlSec = cfg.accessTokenTtlSec || DEFAULT_ACCESS_TTL_SEC;
		const refreshTtlSec = cfg.refreshTokenTtlSec || DEFAULT_REFRESH_TTL_SEC;

		if (grantType === "authorization_code") {
			const code = body.code?.trim();
			const redirectUri = body.redirect_uri?.trim();
			const verifier = body.code_verifier?.trim();
			if (!code || !redirectUri || !verifier) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
					"缺少 code、redirect_uri 或 code_verifier",
				);
			}

			const codeHash = sha256Hex(code);
			const codeRow = await this.prisma.mcpOAuthCode.findUnique({
				where: { codeHash },
			});
			if (!codeRow || codeRow.consumedAt || codeRow.expiresAt <= now) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_GRANT,
					"授权码无效或已过期",
				);
			}
			if (codeRow.clientId !== client.clientId || codeRow.redirectUri !== redirectUri) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_GRANT,
					"client_id 或 redirect_uri 与授权码不匹配",
				);
			}
			if (body.resource && body.resource.trim() !== codeRow.resource) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_GRANT,
					"resource 参数与授权时绑定的资源不一致",
				);
			}
			if (!safeStrEqual(base64UrlSha256(verifier), codeRow.codeChallenge)) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_GRANT,
					"PKCE code_verifier 校验失败",
				);
			}

			// 原子消费授权码，防重放并发竞态
			const consumed = await this.prisma.mcpOAuthCode.updateMany({
				where: { codeHash, consumedAt: null },
				data: { consumedAt: now },
			});
			if (consumed.count !== 1) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_GRANT,
					"授权码已被消费",
				);
			}

			const identity = await this.prisma.identity.findUnique({
				where: { id: codeRow.identityId },
			});
			if (!identity || identity.disabledAt) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.ACCESS_DENIED,
					"关联操作者身份已被禁用",
				);
			}

			const accessToken = `${ACCESS_TOKEN_PREFIX}${randomBytes(32).toString("hex")}`;
			const refreshToken = `${REFRESH_TOKEN_PREFIX}${randomBytes(32).toString("hex")}`;
			await this.prisma.mcpOAuthToken.create({
				data: {
					id: randomUUID(),
					clientId: client.clientId,
					identityId: identity.id,
					profileSlug: codeRow.profileSlug,
					resource: codeRow.resource,
					scope: codeRow.scope,
					accessTokenHash: sha256Hex(accessToken),
					refreshTokenHash: sha256Hex(refreshToken),
					accessExpiresAt: new Date(now.getTime() + accessTtlSec * 1000),
					refreshExpiresAt: new Date(now.getTime() + refreshTtlSec * 1000),
				},
			});
			await this.prisma.mcpOAuthClient.update({
				where: { clientId: client.clientId },
				data: { lastUsedAt: now },
			});

			return {
				access_token: accessToken,
				token_type: "Bearer",
				expires_in: accessTtlSec,
				refresh_token: refreshToken,
				scope: codeRow.scope,
			};
		}

		if (grantType === "refresh_token") {
			const refresh = body.refresh_token?.trim();
			if (!refresh) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_REQUEST,
					"缺少 refresh_token",
				);
			}
			const existing = await this.prisma.mcpOAuthToken.findUnique({
				where: { refreshTokenHash: sha256Hex(refresh) },
				include: { identity: true },
			});
			if (
				!existing ||
				existing.revokedAt ||
				existing.refreshExpiresAt <= now ||
				existing.clientId !== client.clientId ||
				existing.identity.disabledAt
			) {
				throw oauthError(
					MCP_OAUTH_ERROR_CODES.INVALID_GRANT,
					"refresh_token 无效或已过期",
				);
			}

			const nextAccess = `${ACCESS_TOKEN_PREFIX}${randomBytes(32).toString("hex")}`;
			const nextRefresh = `${REFRESH_TOKEN_PREFIX}${randomBytes(32).toString("hex")}`;
			await this.prisma.mcpOAuthToken.update({
				where: { id: existing.id },
				data: {
					accessTokenHash: sha256Hex(nextAccess),
					refreshTokenHash: sha256Hex(nextRefresh),
					accessExpiresAt: new Date(now.getTime() + accessTtlSec * 1000),
					refreshExpiresAt: new Date(now.getTime() + refreshTtlSec * 1000),
					lastUsedAt: now,
				},
			});
			return {
				access_token: nextAccess,
				token_type: "Bearer",
				expires_in: accessTtlSec,
				refresh_token: nextRefresh,
				scope: existing.scope,
			};
		}

		throw oauthError(
			MCP_OAUTH_ERROR_CODES.UNSUPPORTED_GRANT_TYPE,
			`不支持的 grant_type: ${String(grantType)}`,
		);
	}

	/** RFC 7009 撤销令牌（匹配不到按规范仍回 200）。 */
	async revokeToken(token: string | undefined): Promise<void> {
		if (!token?.trim()) return;
		const hash = sha256Hex(token.trim());
		await this.prisma.mcpOAuthToken.updateMany({
			where: {
				revokedAt: null,
				OR: [{ accessTokenHash: hash }, { refreshTokenHash: hash }],
			},
			data: { revokedAt: new Date() },
		});
	}

	async listClients(actor?: ActorContext): Promise<McpOAuthClientInfo[]> {
		if (!actor?.isAdmin) {
			throw mcpServiceError("FORBIDDEN", "仅管理员可查看已注册 OAuth 客户端", 403);
		}
		const rows = await this.prisma.mcpOAuthClient.findMany({
			orderBy: { createdAt: "desc" },
			take: 100,
		});
		return rows.map((r) => ({
			clientId: r.clientId,
			clientName: r.clientName,
			redirectUris: safeJsonParse<string[]>(r.redirectUrisJson, []),
			grantTypes: safeJsonParse<string[]>(r.grantTypesJson, []),
			tokenEndpointAuthMethod: r.tokenEndpointAuthMethod,
			registrationSource: r.registrationSource as "dcr" | "manual",
			createdAt: r.createdAt.toISOString(),
			lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
		}));
	}

	async deleteClient(clientId: string, actor?: ActorContext) {
		if (!actor?.isAdmin) {
			throw mcpServiceError("FORBIDDEN", "仅管理员可删除 OAuth 客户端", 403);
		}
		await this.prisma.mcpOAuthClient.delete({ where: { clientId } }).catch(() => {
			throw mcpServiceError("NOT_FOUND", `OAuth 客户端不存在: ${clientId}`, 404);
		});
		return { deleted: true as const };
	}

	async listTokens(actor?: ActorContext): Promise<McpOAuthTokenInfo[]> {
		if (!actor?.isAdmin) {
			throw mcpServiceError("FORBIDDEN", "仅管理员可查看已颁发 OAuth 令牌", 403);
		}
		const rows = await this.prisma.mcpOAuthToken.findMany({
			orderBy: { createdAt: "desc" },
			take: 100,
			include: {
				client: { select: { clientName: true } },
				identity: { select: { displayName: true } },
			},
		});
		return rows.map((r) => ({
			id: r.id,
			clientId: r.clientId,
			clientName: r.client.clientName,
			identityId: r.identityId,
			actorName: r.identity.displayName,
			profileSlug: r.profileSlug,
			scope: r.scope,
			accessExpiresAt: r.accessExpiresAt.toISOString(),
			refreshExpiresAt: r.refreshExpiresAt.toISOString(),
			revokedAt: r.revokedAt?.toISOString() ?? null,
			lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
			createdAt: r.createdAt.toISOString(),
		}));
	}

	async revokeTokenById(tokenId: string, actor?: ActorContext) {
		if (!actor?.isAdmin) {
			throw mcpServiceError("FORBIDDEN", "仅管理员可吊销 OAuth 令牌", 403);
		}
		const found = await this.prisma.mcpOAuthToken.findUnique({
			where: { id: tokenId },
			select: { id: true },
		});
		if (!found) {
			throw mcpServiceError("NOT_FOUND", `OAuth 令牌不存在: ${tokenId}`, 404);
		}
		await this.prisma.mcpOAuthToken.update({
			where: { id: tokenId },
			data: { revokedAt: new Date() },
		});
		return { revoked: true as const };
	}
}
