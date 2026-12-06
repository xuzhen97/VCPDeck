/**
 * MCP OAuth 2.1 管理面控制器（`/api/mcp-admin/oauth/*`，ADR-0075）。
 *
 * 提供 OAuth / Google 登录开关、代理绑定、邮箱白名单配置，以及已注册客户端与令牌吊销管理。
 */
import {
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Inject,
	Param,
	Put,
} from "@nestjs/common";
import { McpProtocolError, type ActorContext } from "@vcpdeck/shared";
import { Actor } from "../../auth/actor.decorator.js";
import { McpOAuthService } from "./mcp-oauth.service.js";

function mapAdminError(error: unknown, fallback: string): HttpException {
	if (error instanceof HttpException) return error;
	if (error instanceof McpProtocolError) {
		return new HttpException({ code: error.code, message: error.message }, 400);
	}
	const failure = error as { code?: string; statusCode?: number; message?: string };
	if (typeof failure.code === "string" && typeof failure.statusCode === "number") {
		return new HttpException(
			{ code: failure.code, message: failure.message ?? fallback },
			failure.statusCode,
		);
	}
	return new HttpException({ code: "MCP_ADMIN_ERROR", message: fallback }, 500);
}

@Controller("api/mcp-admin/oauth")
export class McpOAuthAdminController {
	constructor(@Inject(McpOAuthService) private readonly oauth: McpOAuthService) {}

	@Get("config")
	async getConfig(@Actor() actor: ActorContext) {
		if (!actor.isAdmin) {
			throw new HttpException(
				{ code: "FORBIDDEN", message: "仅管理员可读取 MCP OAuth 配置" },
				403,
			);
		}
		try {
			return await this.oauth.getConfigInfo();
		} catch (error) {
			throw mapAdminError(error, "读取 MCP OAuth 配置失败");
		}
	}

	@Put("config")
	async updateConfig(@Actor() actor: ActorContext, @Body() body: unknown) {
		try {
			return await this.oauth.updateConfig(body, actor);
		} catch (error) {
			throw mapAdminError(error, "更新 MCP OAuth 配置失败");
		}
	}

	@Get("clients")
	async listClients(@Actor() actor: ActorContext) {
		try {
			return await this.oauth.listClients(actor);
		} catch (error) {
			throw mapAdminError(error, "读取 OAuth 客户端列表失败");
		}
	}

	@Delete("clients/:clientId")
	async deleteClient(
		@Actor() actor: ActorContext,
		@Param("clientId") clientId: string,
	) {
		try {
			return await this.oauth.deleteClient(clientId, actor);
		} catch (error) {
			throw mapAdminError(error, "删除 OAuth 客户端失败");
		}
	}

	@Get("tokens")
	async listTokens(@Actor() actor: ActorContext) {
		try {
			return await this.oauth.listTokens(actor);
		} catch (error) {
			throw mapAdminError(error, "读取 OAuth 令牌列表失败");
		}
	}

	@Delete("tokens/:tokenId")
	async revokeToken(
		@Actor() actor: ActorContext,
		@Param("tokenId") tokenId: string,
	) {
		try {
			return await this.oauth.revokeTokenById(tokenId, actor);
		} catch (error) {
			throw mapAdminError(error, "吊销 OAuth 令牌失败");
		}
	}
}
