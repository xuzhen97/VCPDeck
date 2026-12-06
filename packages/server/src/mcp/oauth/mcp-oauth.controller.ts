/**
 * MCP OAuth 2.1 Authorization Server 协议控制器（`/api/mcp/oauth/*`，ADR-0075）。
 *
 * 覆盖 RFC 7591 DCR、OAuth 2.1 + PKCE `/authorize`、授权同意页事务与批准、
 * `/token`、RFC 7009 `/revoke`，以及可选的 Google OAuth2 登录跳转与回调。
 */
import {
	Body,
	Controller,
	Get,
	Header,
	Headers,
	HttpCode,
	HttpException,
	Inject,
	Param,
	Post,
	Query,
	Req,
	Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { ActorContext } from "@vcpdeck/shared";
import { Actor } from "../../auth/actor.decorator.js";
import { Public } from "../../auth/public.decorator.js";
import { McpOAuthGoogleService } from "./mcp-oauth-google.service.js";
import { McpOAuthService } from "./mcp-oauth.service.js";

const COOKIE_SECURE = process.env.VCPDECK_COOKIE_SECURE !== "false";
const SESSION_TTL =
	parseInt(process.env.VCPDECK_SESSION_TTL_SECONDS || "604800", 10) * 1000;
const GOOGLE_STATE_COOKIE = "vcpdeck_oauth_gstate";

function mapOAuthHttpError(error: unknown, fallback: string): HttpException {
	if (error instanceof HttpException) return error;
	const failure = error as {
		oauthError?: string;
		error_description?: string;
		code?: string;
		statusCode?: number;
		message?: string;
	};
	if (typeof failure.oauthError === "string") {
		return new HttpException(
			{
				error: failure.oauthError,
				error_description: failure.error_description ?? failure.message ?? fallback,
			},
			typeof failure.statusCode === "number" ? failure.statusCode : 400,
		);
	}
	if (typeof failure.code === "string" && typeof failure.statusCode === "number") {
		return new HttpException(
			{ code: failure.code, message: failure.message ?? fallback },
			failure.statusCode,
		);
	}
	return new HttpException(
		{ error: "server_error", error_description: fallback },
		500,
	);
}

@Controller("api/mcp/oauth")
export class McpOAuthController {
	constructor(
		@Inject(McpOAuthService) private readonly oauth: McpOAuthService,
		@Inject(McpOAuthGoogleService) private readonly google: McpOAuthGoogleService,
	) {}

	/** RFC 7591 Dynamic Client Registration。 */
	@Public()
	@Post("register")
	@HttpCode(201)
	@Header("Cache-Control", "no-store")
	async registerClient(@Req() req: Request, @Body() body: unknown) {
		try {
			const remoteIp =
				(req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
				req.ip;
			return await this.oauth.registerClient(body, remoteIp);
		} catch (error) {
			throw mapOAuthHttpError(error, "动态客户端注册失败");
		}
	}

	/** OAuth 2.1 Authorization Endpoint：校验参数并重定向到前端授权确认页。 */
	@Public()
	@Get("authorize")
	async authorize(
		@Req() req: Request,
		@Res() res: Response,
		@Query() query: Record<string, string | undefined>,
	) {
		try {
			const origin = this.oauth.resolvePublicOrigin(req);
			const result = await this.oauth.beginAuthorize(query, origin);
			res.redirect(302, result.redirectTo);
		} catch (error) {
			throw mapOAuthHttpError(error, "OAuth 授权请求无效");
		}
	}

	/** 前端 `/oauth/authorize` 读取待审批授权事务信息。 */
	@Public()
	@Get("tx/:txId")
	@Header("Cache-Control", "no-store")
	async getTransaction(@Param("txId") txId: string) {
		try {
			return await this.oauth.getTransactionInfo(txId, null);
		} catch (error) {
			throw mapOAuthHttpError(error, "查询授权会话失败");
		}
	}

	/** 已登录操作员同意授权并签发一次性 Authorization Code。 */
	@Post("authorize/approve")
	@HttpCode(200)
	async approve(
		@Actor() actor: ActorContext,
		@Body() body: { txId?: string },
	) {
		try {
			if (!body?.txId?.trim()) {
				throw new HttpException(
					{ error: "invalid_request", error_description: "缺少 txId" },
					400,
				);
			}
			return await this.oauth.approveTransaction(body.txId.trim(), actor);
		} catch (error) {
			throw mapOAuthHttpError(error, "同意授权失败");
		}
	}

	/** 用户拒绝授权。 */
	@Public()
	@Post("authorize/deny")
	@HttpCode(200)
	deny(@Body() body: { txId?: string }) {
		try {
			if (!body?.txId?.trim()) {
				throw new HttpException(
					{ error: "invalid_request", error_description: "缺少 txId" },
					400,
				);
			}
			return this.oauth.denyTransaction(body.txId.trim());
		} catch (error) {
			throw mapOAuthHttpError(error, "拒绝授权失败");
		}
	}

	/** OAuth 2.1 Token Endpoint（支持 `authorization_code` + PKCE S256 与 `refresh_token`）。 */
	@Public()
	@Post("token")
	@HttpCode(200)
	@Header("Cache-Control", "no-store")
	@Header("Pragma", "no-cache")
	async token(
		@Body() body: Record<string, string | undefined>,
		@Headers("authorization") authorization?: string,
	) {
		try {
			return await this.oauth.exchangeToken(body ?? {}, authorization);
		} catch (error) {
			throw mapOAuthHttpError(error, "换取 OAuth 访问令牌失败");
		}
	}

	/** RFC 7009 Token Revocation。 */
	@Public()
	@Post("revoke")
	@HttpCode(200)
	async revoke(@Body() body: { token?: string }) {
		try {
			await this.oauth.revokeToken(body?.token);
			return { revoked: true };
		} catch (error) {
			throw mapOAuthHttpError(error, "撤销令牌失败");
		}
	}

	/** 发起 Google OAuth2 登录（在 `/oauth/authorize` 页点击"使用 Google 登录"）。 */
	@Public()
	@Get("google/start")
	async startGoogleLogin(
		@Req() req: Request,
		@Res() res: Response,
		@Query("tx") tx?: string,
	) {
		try {
			if (!tx?.trim()) {
				throw new HttpException(
					{ code: "INVALID_REQUEST", message: "缺少 tx 参数" },
					400,
				);
			}
			const origin = this.oauth.resolvePublicOrigin(req);
			const { authUrl, state } = await this.google.startLogin(tx.trim(), origin);
			res.cookie(GOOGLE_STATE_COOKIE, state, {
				httpOnly: true,
				sameSite: "lax",
				secure: COOKIE_SECURE,
				path: "/",
				maxAge: 600_000,
			});
			res.redirect(302, authUrl);
		} catch (error) {
			const msg =
				error instanceof Error ? error.message : "发起 Google 登录失败";
			const fallbackTx = tx?.trim() ? `tx=${encodeURIComponent(tx.trim())}&` : "";
			res.redirect(
				302,
				`/oauth/authorize?${fallbackTx}google_error=${encodeURIComponent(msg)}`,
			);
		}
	}

	/** Google OAuth2 回调：校验 state / id_token / 邮箱白名单并签发 VCPDeck Web 会话 Cookie。 */
	@Public()
	@Get("google/callback")
	async handleGoogleCallback(
		@Req() req: Request,
		@Res() res: Response,
		@Query("code") code?: string,
		@Query("state") state?: string,
		@Query("error") oauthErr?: string,
	) {
		const cookieState = (req.cookies as Record<string, string | undefined> | undefined)?.[
			GOOGLE_STATE_COOKIE
		];
		res.clearCookie(GOOGLE_STATE_COOKIE, {
			httpOnly: true,
			sameSite: "lax",
			secure: COOKIE_SECURE,
			path: "/",
		});

		if (oauthErr) {
			res.redirect(
				302,
				`/oauth/authorize?google_error=${encodeURIComponent(`Google 登录未完成: ${oauthErr}`)}`,
			);
			return;
		}

		try {
			const { sessionToken, txId } = await this.google.handleCallback({
				code,
				state,
				cookieState,
			});
			res.cookie("vcpdeck_session", sessionToken, {
				httpOnly: true,
				sameSite: "lax",
				secure: COOKIE_SECURE,
				path: "/",
				maxAge: SESSION_TTL,
			});
			res.redirect(302, `/oauth/authorize?tx=${encodeURIComponent(txId)}`);
		} catch (error) {
			const msg =
				error instanceof Error ? error.message : "Google 登录校验失败";
			res.redirect(
				302,
				`/oauth/authorize?google_error=${encodeURIComponent(msg)}`,
			);
		}
	}
}
