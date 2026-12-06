import {
	createHash,
	createSign,
	generateKeyPairSync,
	randomBytes,
} from "node:crypto";
import * as http from "node:http";
import type { ExecutionContext } from "@nestjs/common";
import { UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { MCP_OAUTH_ERROR_CODES } from "@vcpdeck/shared";
import { afterEach, describe, expect, it } from "vitest";
import { AuthGuard } from "../../auth/auth.guard.js";
import { createProxyFetch } from "../../proxy/proxy-transport.js";
import { mcpCipherFromKey } from "../mcp-crypto.js";
import { McpOAuthGoogleService } from "./mcp-oauth-google.service.js";
import { McpOAuthService, sha256Hex } from "./mcp-oauth.service.js";

function createPkcePair() {
	const verifier = randomBytes(32).toString("base64url");
	const challenge = createHash("sha256").update(verifier, "utf8").digest("base64url");
	return { verifier, challenge };
}

function createMemoryPrisma() {
	const state = {
		oauthConfig: null as Record<string, unknown> | null,
		oauthClients: new Map<string, Record<string, unknown>>(),
		oauthCodes: new Map<string, Record<string, unknown>>(),
		oauthTokens: new Map<string, Record<string, unknown>>(),
		profiles: new Map<string, Record<string, unknown>>([
			["default", { id: "prof-default", slug: "default", name: "Default", enabled: true }],
			["per", { id: "prof-per", slug: "per", name: "Personal", enabled: true }],
		]),
		identities: new Map<string, Record<string, unknown>>([
			[
				"id-owner",
				{
					id: "id-owner",
					username: "owner",
					displayName: "主人",
					role: "admin",
					isAdmin: true,
					disabledAt: null,
				},
			],
		]),
		authSessions: new Map<string, Record<string, unknown>>(),
		credentials: new Map<string, Record<string, unknown>>(),
	};

	const prisma = {
		mcpOAuthConfig: {
			findUnique: async () => {
				if (!state.oauthConfig) return null;
				return {
					...state.oauthConfig,
					googleProxy: state.oauthConfig.googleProxyId
						? { id: state.oauthConfig.googleProxyId, slug: "gproxy", name: "Google Proxy" }
						: null,
				};
			},
			upsert: async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
				const base = state.oauthConfig
					? { ...state.oauthConfig, ...update, updatedAt: new Date() }
					: { ...create, updatedAt: new Date() };
				state.oauthConfig = base;
				return base;
			},
		},
		mcpOAuthClient: {
			count: async () => state.oauthClients.size,
			findUnique: async ({ where }: { where: { clientId: string } }) =>
				state.oauthClients.get(where.clientId) ?? null,
			findMany: async () => Array.from(state.oauthClients.values()),
			create: async ({ data }: { data: Record<string, unknown> }) => {
				const row = { ...data, createdAt: new Date(), lastUsedAt: null };
				state.oauthClients.set(String(data.clientId), row);
				return row;
			},
			update: async ({ where, data }: { where: { clientId: string }; data: Record<string, unknown> }) => {
				const row = state.oauthClients.get(where.clientId);
				if (!row) throw new Error("not found");
				const updated = { ...row, ...data };
				state.oauthClients.set(where.clientId, updated);
				return updated;
			},
			delete: async ({ where }: { where: { clientId: string } }) => {
				if (!state.oauthClients.delete(where.clientId)) throw new Error("not found");
				return { deleted: true };
			},
		},
		mcpOAuthCode: {
			create: async ({ data }: { data: Record<string, unknown> }) => {
				const row = { ...data, consumedAt: null, createdAt: new Date() };
				state.oauthCodes.set(String(data.codeHash), row);
				return row;
			},
			findUnique: async ({ where }: { where: { codeHash: string } }) =>
				state.oauthCodes.get(where.codeHash) ?? null,
			updateMany: async ({ where, data }: { where: { codeHash: string; consumedAt: null }; data: Record<string, unknown> }) => {
				const row = state.oauthCodes.get(where.codeHash);
				if (!row || row.consumedAt !== null) return { count: 0 };
				Object.assign(row, data);
				return { count: 1 };
			},
		},
		mcpOAuthToken: {
			create: async ({ data }: { data: Record<string, unknown> }) => {
				const row = { ...data, revokedAt: null, lastUsedAt: null, createdAt: new Date() };
				state.oauthTokens.set(String(data.id), row);
				return row;
			},
			findUnique: async ({ where }: { where: { id?: string; accessTokenHash?: string; refreshTokenHash?: string } }) => {
				for (const row of state.oauthTokens.values()) {
					if (where.id && row.id === where.id) {
						return {
							...row,
							identity: state.identities.get(String(row.identityId)),
						};
					}
					if (where.accessTokenHash && row.accessTokenHash === where.accessTokenHash) {
						return {
							...row,
							identity: state.identities.get(String(row.identityId)),
						};
					}
					if (where.refreshTokenHash && row.refreshTokenHash === where.refreshTokenHash) {
						return {
							...row,
							identity: state.identities.get(String(row.identityId)),
						};
					}
				}
				return null;
			},
			findMany: async () =>
				Array.from(state.oauthTokens.values()).map((row) => ({
					...row,
					client: state.oauthClients.get(String(row.clientId)) ?? { clientName: "unknown" },
					identity: state.identities.get(String(row.identityId)) ?? { displayName: "unknown" },
				})),
			update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
				const row = state.oauthTokens.get(where.id);
				if (!row) throw new Error("not found");
				const updated = { ...row, ...data };
				state.oauthTokens.set(where.id, updated);
				return updated;
			},
			updateMany: async ({
				where,
				data,
			}: {
				where: { revokedAt?: null; OR?: Array<{ accessTokenHash?: string; refreshTokenHash?: string }> };
				data: Record<string, unknown>;
			}) => {
				let count = 0;
				for (const row of state.oauthTokens.values()) {
					if (where.revokedAt === null && row.revokedAt !== null) continue;
					if (where.OR) {
						const matched = where.OR.some(
							(cond) =>
								(cond.accessTokenHash && row.accessTokenHash === cond.accessTokenHash) ||
								(cond.refreshTokenHash && row.refreshTokenHash === cond.refreshTokenHash),
						);
						if (!matched) continue;
					}
					Object.assign(row, data);
					count += 1;
				}
				return { count };
			},
		},
		mcpProfile: {
			findUnique: async ({ where }: { where: { slug: string } }) =>
				state.profiles.get(where.slug) ?? null,
		},
		identity: {
			findUnique: async ({ where }: { where: { id: string } }) =>
				state.identities.get(where.id) ?? null,
		},
		authSession: {
			create: async ({ data }: { data: Record<string, unknown> }) => {
				const key = String(data.sessionHash ?? data.tokenHash ?? "");
				state.authSessions.set(key, {
					...data,
					revokedAt: null,
					identity: state.identities.get(String(data.identityId)),
				});
				return data;
			},
			findUnique: async ({ where }: { where: { sessionHash?: string; tokenHash?: string } }) =>
				state.authSessions.get(where.sessionHash ?? where.tokenHash ?? "") ?? null,
		},
		credential: {
			findUnique: async ({ where }: { where: { tokenHash?: string; secretHash?: string } }) =>
				state.credentials.get(where.tokenHash ?? where.secretHash ?? "") ?? null,
			update: async () => ({}),
		},
	};

	return { state, prisma };
}

function makeExecContext(opts: {
	url: string;
	headers?: Record<string, string>;
	cookies?: Record<string, string>;
	protocol?: string;
}) {
	const responseHeaders: Record<string, string> = {};
	const req: Record<string, unknown> = {
		originalUrl: opts.url,
		url: opts.url,
		path: opts.url.split("?")[0],
		protocol: opts.protocol ?? "https",
		headers: opts.headers ?? { host: "vcpdeck.example.com" },
		cookies: opts.cookies ?? {},
	};
	const res = {
		setHeader(name: string, val: string) {
			responseHeaders[name.toLowerCase()] = val;
		},
	};
	const ctx = {
		getHandler: () => () => undefined,
		getClass: () => class Dummy {},
		switchToHttp: () => ({
			getRequest: () => req,
			getResponse: () => res,
		}),
	} as unknown as ExecutionContext;
	return { ctx, req, responseHeaders };
}

describe("McpOAuthService + AuthGuard + McpOAuthGoogleService", () => {
	const cleanups: Array<() => Promise<void> | void> = [];

	afterEach(async () => {
		while (cleanups.length > 0) {
			const fn = cleanups.pop();
			if (fn) await fn();
		}
	});

	it("runs full OAuth 2.1 + DCR + PKCE S256 flow and strictly scopes vcp_oa_ tokens without breaking existing Bearer/Cookie", async () => {
		const { state, prisma } = createMemoryPrisma();
		const masterKey = randomBytes(32);
		const cipher = mcpCipherFromKey(masterKey);
		const oauth = new McpOAuthService(
			prisma as never,
			{ requireCipher: async () => cipher } as never,
		);
		const adminActor = {
			identityId: "id-owner",
			displayName: "主人",
			isAdmin: true,
			credentialId: null,
			sessionId: "sess-admin",
			source: "web" as const,
			requestId: "req-admin-1",
		};

		// 1. 启用 OAuth
		const cfg = await oauth.updateConfig(
			{
				enabled: true,
				publicOrigin: "https://vcpdeck.example.com",
				allowDynamicRegistration: true,
			},
			adminActor,
		);
		expect(cfg.enabled).toBe(true);
		expect(cfg.publicOrigin).toBe("https://vcpdeck.example.com");

		// 2. 元数据发现
		const prm = await oauth.getProtectedResourceMetadata("http://localhost", "per");
		expect(prm.resource).toBe("https://vcpdeck.example.com/api/mcp/per");
		const asMeta = await oauth.getAuthorizationServerMetadata("http://localhost");
		expect(asMeta.registration_endpoint).toBe(
			"https://vcpdeck.example.com/api/mcp/oauth/register",
		);
		expect(asMeta.code_challenge_methods_supported).toEqual(["S256"]);

		// 3. DCR 注册（成功 + 拦截不可信非 localhost HTTP 回调）
		await expect(
			oauth.registerClient({
				client_name: "Bad Client",
				redirect_uris: ["http://evil.example.com/cb"],
			}),
		).rejects.toThrow();

		const dcr = await oauth.registerClient({
			client_name: "Gemini MCP Client",
			redirect_uris: ["https://gemini.google.com/oauth/callback"],
		});
		expect(dcr.client_id).toMatch(/^mcp_cli_/);

		// 4. /authorize + /approve
		const pkce = createPkcePair();
		const authStart = await oauth.beginAuthorize(
			{
				response_type: "code",
				client_id: dcr.client_id,
				redirect_uri: "https://gemini.google.com/oauth/callback",
				state: "st-xyz",
				code_challenge: pkce.challenge,
				code_challenge_method: "S256",
				resource: "https://vcpdeck.example.com/api/mcp/per",
			},
			"https://vcpdeck.example.com",
		);
		expect(authStart.redirectTo).toContain(`/oauth/authorize?tx=${encodeURIComponent(authStart.txId)}`);

		// 禁止用 oauth token 二次授权
		await expect(
			oauth.approveTransaction(authStart.txId, {
				...adminActor,
				source: "mcp-oauth",
				oauthProfileSlug: "per",
			}),
		).rejects.toThrow();

		const approved = await oauth.approveTransaction(authStart.txId, adminActor);
		const cbUrl = new URL(approved.redirectUrl);
		expect(cbUrl.searchParams.get("state")).toBe("st-xyz");
		const code = cbUrl.searchParams.get("code")!;
		expect(code).toBeTruthy();

		// 5. PKCE 验证与换票
		await expect(
			oauth.exchangeToken({
				grant_type: "authorization_code",
				code,
				client_id: dcr.client_id,
				redirect_uri: "https://gemini.google.com/oauth/callback",
				code_verifier: "wrong-verifier-0000000000000000000000000000000000000",
			}),
		).rejects.toThrow();

		const tokenPair = await oauth.exchangeToken({
			grant_type: "authorization_code",
			code,
			client_id: dcr.client_id,
			redirect_uri: "https://gemini.google.com/oauth/callback",
			code_verifier: pkce.verifier,
		});
		expect(tokenPair.access_token).toMatch(/^vcp_oa_/);
		expect(tokenPair.refresh_token).toMatch(/^vcp_or_/);

		// 授权码不可二次消费
		await expect(
			oauth.exchangeToken({
				grant_type: "authorization_code",
				code,
				client_id: dcr.client_id,
				redirect_uri: "https://gemini.google.com/oauth/callback",
				code_verifier: pkce.verifier,
			}),
		).rejects.toThrow();

		// 6. AuthGuard 验证双轨行为
		const staticBearer = "vcp_static_test_key";
		state.credentials.set(sha256Hex(staticBearer), {
			id: "cred-1",
			identityId: "id-owner",
			revokedAt: null,
			expiresAt: null,
			identity: state.identities.get("id-owner"),
		});
		const cookieToken = "cookie_sess_test";
		state.authSessions.set(sha256Hex(cookieToken), {
			id: "sess-1",
			sessionHash: sha256Hex(cookieToken),
			identityId: "id-owner",
			revokedAt: null,
			expiresAt: new Date(Date.now() + 60_000),
			identity: state.identities.get("id-owner"),
		});

		const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
		const guard = new AuthGuard(reflector, prisma as never);

		// 6a. 未认证请求 /api/mcp/per -> 401 + WWW-Authenticate
		const unauthMcp = makeExecContext({ url: "/api/mcp/per" });
		await expect(guard.canActivate(unauthMcp.ctx)).rejects.toBeInstanceOf(
			UnauthorizedException,
		);
		expect(unauthMcp.responseHeaders["www-authenticate"]).toContain(
			'resource_metadata="https://vcpdeck.example.com/.well-known/oauth-protected-resource/api/mcp/per"',
		);

		// 6b. 未认证请求 /api/clients -> 401 但不含 WWW-Authenticate
		const unauthApi = makeExecContext({ url: "/api/clients" });
		await expect(guard.canActivate(unauthApi.ctx)).rejects.toBeInstanceOf(
			UnauthorizedException,
		);
		expect(unauthApi.responseHeaders["www-authenticate"]).toBeUndefined();

		// 6c. 原有 static vcp_... Bearer 在 /api/mcp/per 与 /api/clients 与 /api/proxies/*/resolve 全通
		const staticMcp = makeExecContext({
			url: "/api/mcp/per",
			headers: { host: "vcpdeck.example.com", authorization: `Bearer ${staticBearer}` },
		});
		await expect(guard.canActivate(staticMcp.ctx)).resolves.toBe(true);
		expect((staticMcp.req.actor as { source: string }).source).toBe("cli");

		const staticProxyResolve = makeExecContext({
			url: "/api/proxies/p1/resolve",
			headers: { host: "vcpdeck.example.com", authorization: `Bearer ${staticBearer}` },
		});
		await expect(guard.canActivate(staticProxyResolve.ctx)).resolves.toBe(true);

		// 6d. 原有 Web Cookie 全通
		const cookieReq = makeExecContext({
			url: "/api/mcp/default",
			cookies: { vcpdeck_session: cookieToken },
		});
		await expect(guard.canActivate(cookieReq.ctx)).resolves.toBe(true);

		// 6e. vcp_oa_ 仅放行 /api/mcp/per，严格拦截其他 profile、/api/clients、/api/proxies/*/resolve
		const oaAllowed = makeExecContext({
			url: "/api/mcp/per",
			headers: { host: "vcpdeck.example.com", authorization: `Bearer ${tokenPair.access_token}` },
		});
		await expect(guard.canActivate(oaAllowed.ctx)).resolves.toBe(true);
		expect(oaAllowed.req.actor).toMatchObject({
			source: "mcp-oauth",
			oauthProfileSlug: "per",
		});

		for (const blockedUrl of [
			"/api/mcp/default",
			"/api/clients",
			"/api/proxies/p1/resolve",
		]) {
			const blockedCtx = makeExecContext({
				url: blockedUrl,
				headers: {
					host: "vcpdeck.example.com",
					authorization: `Bearer ${tokenPair.access_token}`,
				},
			});
			await expect(guard.canActivate(blockedCtx.ctx)).rejects.toBeInstanceOf(
				UnauthorizedException,
			);
		}

		// 7. Refresh Token 轮换与撤销
		const refreshed = await oauth.exchangeToken({
			grant_type: "refresh_token",
			refresh_token: tokenPair.refresh_token,
			client_id: dcr.client_id,
		});
		expect(refreshed.access_token).not.toBe(tokenPair.access_token);
		expect(refreshed.refresh_token).not.toBe(tokenPair.refresh_token);

		await oauth.revokeToken(refreshed.access_token);
		const revokedCtx = makeExecContext({
			url: "/api/mcp/per",
			headers: {
				host: "vcpdeck.example.com",
				authorization: `Bearer ${refreshed.access_token}`,
			},
		});
		await expect(guard.canActivate(revokedCtx.ctx)).rejects.toBeInstanceOf(
			UnauthorizedException,
		);
	});

	it("authenticates Google OAuth2 callback through managed proxy and verifies RSA-SHA256 id_token + email allowlist", async () => {
		const { state, prisma } = createMemoryPrisma();
		const { privateKey, publicKey } = generateKeyPairSync("rsa", {
			modulusLength: 2048,
		});
		const pubJwk = publicKey.export({ format: "jwk" });

		const signIdToken = (claims: Record<string, unknown>, kid = "google-kid-1") => {
			const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
			const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
			const signer = createSign("RSA-SHA256");
			signer.update(`${header}.${payload}`);
			const sig = signer.sign(privateKey).toString("base64url");
			return `${header}.${payload}.${sig}`;
		};

		let currentEmail = "owner@gmail.com";
		let currentNonce = "";
		let currentAud = "google-client-123.apps.googleusercontent.com";

		const googleMockSrv = http.createServer((req, res) => {
			if (req.url === "/jwks") {
				res.setHeader("Content-Type", "application/json");
				res.end(JSON.stringify({ keys: [{ ...pubJwk, kid: "google-kid-1", use: "sig", alg: "RS256" }] }));
				return;
			}
			if (req.url === "/token" && req.method === "POST") {
				const idToken = signIdToken({
					iss: "https://accounts.google.com",
					aud: currentAud,
					exp: Math.floor(Date.now() / 1000) + 300,
					nonce: currentNonce,
					email: currentEmail,
					email_verified: true,
				});
				res.setHeader("Content-Type", "application/json");
				res.end(JSON.stringify({ access_token: "g-acc", id_token: idToken }));
				return;
			}
			res.statusCode = 404;
			res.end();
		});
		await new Promise<void>((resolve) => googleMockSrv.listen(0, "127.0.0.1", resolve));
		cleanups.push(() => {
			googleMockSrv.closeAllConnections();
			return new Promise<void>((resolve) => googleMockSrv.close(() => resolve()));
		});
		const gAddr = googleMockSrv.address() as { port: number };

		const proxyHits: string[] = [];
		const proxySrv = http.createServer((req, res) => {
			proxyHits.push(req.url ?? "");
			const target = new URL(req.url ?? "");
			const fwd = http.request(
				{
					hostname: target.hostname,
					port: target.port,
					path: `${target.pathname}${target.search}`,
					method: req.method,
					headers: req.headers,
				},
				(up) => {
					res.writeHead(up.statusCode ?? 502, up.headers);
					up.pipe(res);
				},
			);
			req.pipe(fwd);
		});
		await new Promise<void>((resolve) => proxySrv.listen(0, "127.0.0.1", resolve));
		cleanups.push(() => {
			proxySrv.closeAllConnections();
			return new Promise<void>((resolve) => proxySrv.close(() => resolve()));
		});
		const pAddr = proxySrv.address() as { port: number };

		const fetcher = createProxyFetch({
			protocol: "http",
			host: "127.0.0.1",
			port: pAddr.port,
			username: null,
			password: null,
			url: `http://127.0.0.1:${pAddr.port}`,
		});

		const cipher = mcpCipherFromKey(randomBytes(32));
		const mockProxySvc = {
			assertBindableProxy: async (id: string) => ({ id }),
			createFetcherForProxy: async (id: string) => {
				expect(id).toBe("proxy-google");
				return { fetcher };
			},
		};
		const oauth = new McpOAuthService(
			prisma as never,
			{ requireCipher: async () => cipher } as never,
			mockProxySvc as never,
		);
		const authSvc = {
			createSessionForIdentity: async (identityId: string) => {
				const token = `sess_for_${identityId}`;
				state.authSessions.set(sha256Hex(token), {
					id: "s-new",
					tokenHash: sha256Hex(token),
					identityId,
					expiresAt: new Date(Date.now() + 60_000),
				});
				return token;
			},
		};
		const googleSvc = new McpOAuthGoogleService(
			prisma as never,
			oauth,
			{ requireCipher: async () => cipher } as never,
			authSvc as never,
			mockProxySvc as never,
			{
				tokenUrl: `http://127.0.0.1:${gAddr.port}/token`,
				jwksUrl: `http://127.0.0.1:${gAddr.port}/jwks`,
			},
		);

		const adminActor = {
			identityId: "id-owner",
			displayName: "主人",
			isAdmin: true,
			credentialId: null,
			sessionId: "sess-admin",
			source: "web" as const,
			requestId: "req-admin-1",
		};
		await oauth.updateConfig(
			{
				enabled: true,
				publicOrigin: "https://vcpdeck.example.com",
				googleEnabled: true,
				googleClientId: currentAud,
				googleClientSecret: "google-secret-xyz",
				googleProxyId: "proxy-google",
				googleAllowedEmails: [{ email: "owner@gmail.com", identityId: "id-owner" }],
			},
			adminActor,
		);

		const dcr = await oauth.registerClient({
			client_name: "Gemini",
			redirect_uris: ["https://gemini.google.com/oauth/callback"],
		});
		const pkce = createPkcePair();
		const tx = await oauth.beginAuthorize(
			{
				response_type: "code",
				client_id: dcr.client_id,
				redirect_uri: "https://gemini.google.com/oauth/callback",
				code_challenge: pkce.challenge,
				code_challenge_method: "S256",
			},
			"https://vcpdeck.example.com",
		);

		// 成功链路：经代理换票 + RSA-SHA256 验签 + 白名单匹配
		const gStart1 = await googleSvc.startLogin(tx.txId, "https://vcpdeck.example.com");
		const gUrl1 = new URL(gStart1.authUrl);
		currentNonce = gUrl1.searchParams.get("nonce")!;
		expect(gUrl1.searchParams.get("redirect_uri")).toBe(
			"https://vcpdeck.example.com/api/mcp/oauth/google/callback",
		);

		const cbRes = await googleSvc.handleCallback({
			code: "google-auth-code",
			state: gStart1.state,
			cookieState: gStart1.state,
		});
		expect(cbRes.sessionToken).toBe("sess_for_id-owner");
		expect(cbRes.txId).toBe(tx.txId);
		expect(proxyHits).toEqual([
			`http://127.0.0.1:${gAddr.port}/token`,
			`http://127.0.0.1:${gAddr.port}/jwks`,
		]);

		// 非白名单邮箱拦截
		const gStart2 = await googleSvc.startLogin(tx.txId, "https://vcpdeck.example.com");
		currentNonce = new URL(gStart2.authUrl).searchParams.get("nonce")!;
		currentEmail = "stranger@gmail.com";
		await expect(
			googleSvc.handleCallback({
				code: "c2",
				state: gStart2.state,
				cookieState: gStart2.state,
			}),
		).rejects.toMatchObject({ code: MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN });

		// State 不匹配拦截
		await expect(
			googleSvc.handleCallback({
				code: "c3",
				state: "bad-state",
				cookieState: "other-state",
			}),
		).rejects.toMatchObject({ code: MCP_OAUTH_ERROR_CODES.GOOGLE_FORBIDDEN });
	});
});
