/**
 * MCP OAuth 授权页集成的 Google OAuth2 登录校验服务（ADR-0075）。
 *
 * 经受管出站代理（或直连）调用 Google `/token` 与 JWKS 接口，
 * 使用 Node.js 原生 `node:crypto` 本地验证 RSA-SHA256 `id_token` 并匹配白名单邮箱，
 * 通过后颁发 VCPDeck Web 会话完成 `/oauth/authorize` 授权确认。
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
	createHash,
	createPublicKey,
	randomBytes,
	timingSafeEqual,
	verify as verifySignature,
	type JsonWebKey,
} from "node:crypto";
import {
	MCP_OAUTH_ERROR_CODES,
	type McpOAuthGoogleEmailBinding,
} from "@vcpdeck/shared";
import { AuthService } from "../../auth/auth.service.js";
import { PrismaService } from "../../prisma/prisma.service.js";
import { ProxyService } from "../../proxy/proxy.service.js";
import { McpCatalogService, safeJsonParse } from "../mcp-catalog.service.js";
import { mcpServiceError } from "../mcp-crypto.js";
import { McpOAuthService } from "./mcp-oauth.service.js";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const DEFAULT_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_TX_TTL_MS = 10 * 60_000;
const JWKS_DEFAULT_TTL_MS = 300_000;

interface PendingGoogleLogin {
	state: string;
	txId: string;
	nonce: string;
	codeVerifier: string;
	redirectUri: string;
	expiresAt: number;
}

export interface GoogleOAuthEndpoints {
	tokenUrl?: string;
	jwksUrl?: string;
	fetcher?: typeof globalThis.fetch;
}

function decodeJwtPart<T>(b64Url: string): T {
	const json = Buffer.from(b64Url, "base64url").toString("utf8");
	return JSON.parse(json) as T;
}

function safeEqual(a: string, b: string): boolean {
	const ab = Buffer.from(a, "utf8");
	const bb = Buffer.from(b, "utf8");
	return ab.length === bb.length && timingSafeEqual(ab, bb);
}

@Injectable()
export class McpOAuthGoogleService {
	private readonly pendingLogins = new Map<string, PendingGoogleLogin>();
	private jwksCache: { keys: Array<JsonWebKey & { kid?: string }>; expiresAt: number } | null = null;
	private readonly tokenUrl: string;
	private readonly jwksUrl: string;
	private readonly overrideFetcher?: typeof globalThis.fetch;

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(McpOAuthService) private readonly oauth: McpOAuthService,
		@Inject(McpCatalogService) private readonly catalog: McpCatalogService,
		@Inject(AuthService) private readonly auth: AuthService,
		@Optional() @Inject(ProxyService) private readonly proxies?: ProxyService,
		@Optional() endpoints: GoogleOAuthEndpoints = {},
	) {
		this.tokenUrl = endpoints.tokenUrl ?? DEFAULT_GOOGLE_TOKEN_URL;
		this.jwksUrl = endpoints.jwksUrl ?? DEFAULT_GOOGLE_JWKS_URL;
		this.overrideFetcher = endpoints.fetcher;
	}

	private pruneExpired(now = Date.now()): void {
		for (const [k, v] of this.pendingLogins) {
			if (v.expiresAt <= now) this.pendingLogins.delete(k);
		}
	}

	private async resolveGoogleFetcher(
		proxyId: string | null | undefined,
	): Promise<typeof globalThis.fetch> {
		if (this.overrideFetcher) return this.overrideFetcher;
		if (!proxyId) return globalThis.fetch.bind(globalThis);
		if (!this.proxies) {
			throw mcpServiceError(
				"SERVICE_UNAVAILABLE",
				"Google OAuth 配置了出站代理但 ProxyService 不可用",
				503,
			);
		}
		const { fetcher } = await this.proxies.createFetcherForProxy(proxyId);
		return fetcher;
	}

	/** 构造跳往 Google 登录页的授权链接，并生成防 Login CSRF 的 `state`。 */
	async startLogin(
		txId: string,
		origin: string,
	): Promise<{ authUrl: string; state: string }> {
		if (!this.oauth.hasActiveTx(txId)) {
			throw mcpServiceError(
				"INVALID_REQUEST",
				"MCP OAuth 授权事务不存在或已过期",
				400,
			);
		}
		const cfg = await this.oauth.getRawConfigRow();
		if (
			!cfg?.enabled ||
			!cfg.googleEnabled ||
			!cfg.googleClientId ||
			!cfg.googleClientSecretCiphertext
		) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_DISABLED,
				"尚未启用或配置 Google OAuth2 登录",
				400,
			);
		}

		this.pruneExpired();
		const state = randomBytes(18).toString("base64url");
		const nonce = randomBytes(18).toString("base64url");
		const codeVerifier = randomBytes(32).toString("base64url");
		const codeChallenge = createHash("sha256")
			.update(codeVerifier, "utf8")
			.digest("base64url");
		const baseOrigin = cfg.publicOrigin || origin;
		const redirectUri = `${baseOrigin}/api/mcp/oauth/google/callback`;

		this.pendingLogins.set(state, {
			state,
			txId,
			nonce,
			codeVerifier,
			redirectUri,
			expiresAt: Date.now() + GOOGLE_TX_TTL_MS,
		});

		const url = new URL(GOOGLE_AUTH_URL);
		url.searchParams.set("client_id", cfg.googleClientId);
		url.searchParams.set("redirect_uri", redirectUri);
		url.searchParams.set("response_type", "code");
		url.searchParams.set("scope", "openid email profile");
		url.searchParams.set("state", state);
		url.searchParams.set("nonce", nonce);
		url.searchParams.set("code_challenge", codeChallenge);
		url.searchParams.set("code_challenge_method", "S256");
		url.searchParams.set("prompt", "select_account");
		return { authUrl: url.toString(), state };
	}

	private async fetchJwks(
		fetcher: typeof globalThis.fetch,
		forceRefresh = false,
	): Promise<Array<JsonWebKey & { kid?: string }>> {
		if (!forceRefresh && this.jwksCache && this.jwksCache.expiresAt > Date.now()) {
			return this.jwksCache.keys;
		}
		const res = await fetcher(this.jwksUrl, {
			method: "GET",
			signal: AbortSignal.timeout(15_000),
		});
		if (!res.ok) {
			throw mcpServiceError(
				"UPSTREAM_ERROR",
				`拉取 Google 公钥失败 (HTTP ${res.status})`,
				502,
			);
		}
		const body = (await res.json()) as {
			keys?: Array<JsonWebKey & { kid?: string }>;
		};
		const keys = Array.isArray(body.keys) ? body.keys : [];
		if (keys.length === 0) {
			throw mcpServiceError("UPSTREAM_ERROR", "Google JWKS 公钥列表为空", 502);
		}
		const cacheHeader = res.headers.get("cache-control") ?? "";
		const maxAgeMatch = /max-age=(\d+)/i.exec(cacheHeader);
		const ttlMs = maxAgeMatch
			? Math.min(3_600_000, Number(maxAgeMatch[1]) * 1000)
			: JWKS_DEFAULT_TTL_MS;
		this.jwksCache = { keys, expiresAt: Date.now() + ttlMs };
		return keys;
	}

	private async verifyGoogleIdToken(
		idToken: string,
		expectedClientId: string,
		expectedNonce: string,
		fetcher: typeof globalThis.fetch,
	): Promise<{ email: string }> {
		const parts = idToken.split(".");
		if (parts.length !== 3) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google id_token JWT 格式无效",
				401,
			);
		}
		const [headerB64, payloadB64, sigB64] = parts;
		const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerB64);
		if (header.alg !== "RS256" || !header.kid) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google id_token 算法或 kid 不受支持",
				401,
			);
		}

		let keys = await this.fetchJwks(fetcher, false);
		let jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
		if (!jwk) {
			keys = await this.fetchJwks(fetcher, true);
			jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
		}
		if (!jwk) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"未匹配到 Google id_token 签名公钥",
				401,
			);
		}

		const publicKey = createPublicKey({ key: jwk, format: "jwk" });
		const validSig = verifySignature(
			"RSA-SHA256",
			Buffer.from(`${headerB64}.${payloadB64}`, "utf8"),
			publicKey,
			Buffer.from(sigB64, "base64url"),
		);
		if (!validSig) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google id_token 签名校验失败",
				401,
			);
		}

		const claims = decodeJwtPart<{
			iss?: string;
			aud?: string;
			exp?: number;
			nonce?: string;
			email?: string;
			email_verified?: boolean;
		}>(payloadB64);
		if (
			claims.iss !== "https://accounts.google.com" &&
			claims.iss !== "accounts.google.com"
		) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google id_token iss 非法",
				401,
			);
		}
		if (claims.aud !== expectedClientId) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google id_token aud 不匹配当前应用",
				401,
			);
		}
		const nowSec = Math.floor(Date.now() / 1000);
		if (typeof claims.exp !== "number" || claims.exp + 60 < nowSec) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google id_token 已过期",
				401,
			);
		}
		if (!claims.nonce || !safeEqual(claims.nonce, expectedNonce)) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google id_token nonce 不匹配",
				401,
			);
		}
		if (claims.email_verified !== true || !claims.email) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google 账号邮箱未完成验证",
				403,
			);
		}
		return { email: claims.email.trim().toLowerCase() };
	}

	/** 处理 Google OAuth2 回调：走受管代理换票、验签 `id_token` 并签发 Web Session。 */
	async handleCallback(params: {
		code?: string;
		state?: string;
		cookieState?: string;
	}): Promise<{ sessionToken: string; txId: string }> {
		this.pruneExpired();
		const { code, state, cookieState } = params;
		if (!code || !state || !cookieState || !safeEqual(state, cookieState)) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google 登录 state 校验失败",
				400,
			);
		}
		const loginTx = this.pendingLogins.get(state);
		if (!loginTx) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google 登录事务已过期，请返回重试",
				400,
			);
		}
		this.pendingLogins.delete(state);

		const cfg = await this.oauth.getRawConfigRow();
		if (
			!cfg?.enabled ||
			!cfg.googleEnabled ||
			!cfg.googleClientId ||
			!cfg.googleClientSecretCiphertext ||
			!cfg.googleClientSecretKeyVersion
		) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_DISABLED,
				"Google OAuth2 登录未启用或缺少配置",
				400,
			);
		}
		const cipher = await this.catalog.requireCipher();
		const clientSecret = cipher.decrypt(
			cfg.googleClientSecretCiphertext,
			cfg.googleClientSecretKeyVersion,
		);
		const fetcher = await this.resolveGoogleFetcher(cfg.googleProxyId);

		const form = new URLSearchParams({
			code,
			client_id: cfg.googleClientId,
			client_secret: clientSecret,
			redirect_uri: loginTx.redirectUri,
			grant_type: "authorization_code",
			code_verifier: loginTx.codeVerifier,
		});
		let tokenRes: Response;
		try {
			tokenRes = await fetcher(this.tokenUrl, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: form.toString(),
				signal: AbortSignal.timeout(15_000),
			});
		} catch (error) {
			const raw = error instanceof Error ? error.message : String(error);
			throw mcpServiceError(
				"UPSTREAM_ERROR",
				`连接 Google 授权端点失败: ${raw}`,
				502,
			);
		}
		if (!tokenRes.ok) {
			throw mcpServiceError(
				"UPSTREAM_ERROR",
				`Google 换票失败 (HTTP ${tokenRes.status})`,
				502,
			);
		}
		const tokenBody = (await tokenRes.json()) as { id_token?: string };
		if (!tokenBody.id_token) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"Google 未返回 id_token",
				401,
			);
		}

		const { email } = await this.verifyGoogleIdToken(
			tokenBody.id_token,
			cfg.googleClientId,
			loginTx.nonce,
			fetcher,
		);

		const allowed = safeJsonParse<McpOAuthGoogleEmailBinding[]>(
			cfg.googleAllowedEmailsJson,
			[],
		);
		const matched = allowed.find((b) => b.email.toLowerCase() === email);
		if (!matched) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				`Google 邮箱 '${email}' 不在允许登录白名单内`,
				403,
			);
		}
		const identity = await this.prisma.identity.findUnique({
			where: { id: matched.identityId },
		});
		if (!identity || identity.disabledAt) {
			throw mcpServiceError(
				MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN,
				"映射的 VCPDeck 身份不存在或已禁用",
				403,
			);
		}

		const sessionToken = await this.auth.createSessionForIdentity(identity.id);
		return { sessionToken, txId: loginTx.txId };
	}
}
