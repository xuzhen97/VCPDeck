/**
 * RFC 9728 / RFC 8414 `/.well-known/*` 发现端点控制器（ADR-0075）。
 *
 * `frontend-static.ts` 已对 `/\.well-known/` 放行，确保 SPA fallback 不会吞掉这些发现响应。
 */
import {
	Controller,
	Get,
	Header,
	HttpException,
	Inject,
	Param,
	Req,
} from "@nestjs/common";
import type { Request } from "express";
import { Public } from "../../auth/public.decorator.js";
import { McpOAuthService } from "./mcp-oauth.service.js";

function mapWellKnownError(error: unknown, fallback: string): HttpException {
	if (error instanceof HttpException) return error;
	const failure = error as { code?: string; statusCode?: number; message?: string };
	if (typeof failure.code === "string" && typeof failure.statusCode === "number") {
		return new HttpException(
			{ code: failure.code, message: failure.message ?? fallback },
			failure.statusCode,
		);
	}
	return new HttpException({ code: "OAUTH_INTERNAL_ERROR", message: fallback }, 500);
}

@Public()
@Controller(".well-known")
export class McpOAuthWellKnownController {
	constructor(@Inject(McpOAuthService) private readonly oauth: McpOAuthService) {}

	@Get("oauth-protected-resource")
	@Header("Cache-Control", "no-store")
	async getDefaultProtectedResource(@Req() req: Request) {
		try {
			const origin = this.oauth.resolvePublicOrigin(req);
			return await this.oauth.getProtectedResourceMetadata(origin);
		} catch (error) {
			throw mapWellKnownError(error, "读取 Protected Resource Metadata 失败");
		}
	}

	@Get("oauth-protected-resource/api/mcp/:profile")
	@Header("Cache-Control", "no-store")
	async getProfileProtectedResource(
		@Req() req: Request,
		@Param("profile") profile: string,
	) {
		try {
			const origin = this.oauth.resolvePublicOrigin(req);
			return await this.oauth.getProtectedResourceMetadata(origin, profile);
		} catch (error) {
			throw mapWellKnownError(error, "读取 Profile Protected Resource Metadata 失败");
		}
	}

	@Get("oauth-authorization-server")
	@Header("Cache-Control", "no-store")
	async getAuthorizationServer(@Req() req: Request) {
		try {
			const origin = this.oauth.resolvePublicOrigin(req);
			return await this.oauth.getAuthorizationServerMetadata(origin);
		} catch (error) {
			throw mapWellKnownError(error, "读取 Authorization Server Metadata 失败");
		}
	}
}
