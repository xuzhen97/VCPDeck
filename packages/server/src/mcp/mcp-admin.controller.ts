/**
 * MCP 管理面 REST Controller（`/api/mcp-admin/*`，ADR-0068）。
 */
import {
	BadRequestException,
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Inject,
	Param,
	Patch,
	Post,
	Query,
} from "@nestjs/common";
import {
	MCP_AUDIT_STATUSES,
	McpProtocolError,
	parseMcpProfileCreateInput,
	parseMcpProfileUpdateInput,
	parseMcpUpstreamCreateInput,
	parseMcpUpstreamUpdateInput,
	type ActorContext,
	type McpAuditStatus,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { McpAdminService } from "./mcp-admin.service.js";

function parsePagination(page?: string, pageSize?: string) {
	const p = page ? Number.parseInt(page, 10) : 1;
	const ps = pageSize ? Number.parseInt(pageSize, 10) : 20;
	return {
		page: Number.isInteger(p) && p >= 1 ? p : 1,
		pageSize: Number.isInteger(ps) ? Math.min(100, Math.max(1, ps)) : 20,
	};
}

function mapMcpHttpError(error: unknown, fallbackMessage: string): HttpException {
	if (error instanceof HttpException) {
		return error;
	}
	if (error instanceof McpProtocolError) {
		return new BadRequestException({
			code: error.code,
			message: error.message,
		});
	}
	const failure = error as {
		code?: string;
		statusCode?: number;
		message?: string;
	};
	if (typeof failure.code === "string" && typeof failure.statusCode === "number") {
		return new HttpException(
			{ code: failure.code, message: failure.message ?? fallbackMessage },
			failure.statusCode,
		);
	}
	return new HttpException(
		{ code: "MCP_ADMIN_ERROR", message: fallbackMessage },
		500,
	);
}

@Controller("api/mcp-admin")
export class McpAdminController {
	constructor(
		@Inject(McpAdminService) private readonly admin: McpAdminService,
	) {}

	@Get("upstreams")
	listUpstreams(
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		const p = parsePagination(page, pageSize);
		return this.admin.listUpstreams(p.page, p.pageSize);
	}

	@Post("upstreams")
	async createUpstream(@Actor() actor: ActorContext, @Body() body: unknown) {
		try {
			const input = parseMcpUpstreamCreateInput(body);
			return await this.admin.createUpstream(input, actor);
		} catch (error) {
			throw mapMcpHttpError(error, "创建 MCP 上游失败");
		}
	}

	@Patch("upstreams/:id")
	async updateUpstream(
		@Actor() actor: ActorContext,
		@Param("id") id: string,
		@Body() body: unknown,
	) {
		try {
			const input = parseMcpUpstreamUpdateInput(body);
			return await this.admin.updateUpstream(id, input, actor);
		} catch (error) {
			throw mapMcpHttpError(error, "更新 MCP 上游失败");
		}
	}

	@Delete("upstreams/:id")
	async deleteUpstream(@Actor() actor: ActorContext, @Param("id") id: string) {
		try {
			return await this.admin.deleteUpstream(id, actor);
		} catch (error) {
			throw mapMcpHttpError(error, "删除 MCP 上游失败");
		}
	}

	@Post("upstreams/:id/sync")
	async syncUpstream(@Param("id") id: string) {
		try {
			return await this.admin.syncUpstream(id);
		} catch (error) {
			throw mapMcpHttpError(error, "同步 MCP 上游工具失败");
		}
	}

	@Get("upstreams/:id/tools")
	async listUpstreamTools(
		@Param("id") id: string,
		@Query("query") query?: string,
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		try {
			const p = parsePagination(page, pageSize);
			return await this.admin.listUpstreamTools(id, query, p.page, p.pageSize);
		} catch (error) {
			throw mapMcpHttpError(error, "查询上游工具目录失败");
		}
	}

	@Get("profiles")
	listProfiles(
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		const p = parsePagination(page, pageSize);
		return this.admin.listProfiles(p.page, p.pageSize);
	}

	@Post("profiles")
	async createProfile(@Body() body: unknown) {
		try {
			const input = parseMcpProfileCreateInput(body);
			return await this.admin.createProfile(input);
		} catch (error) {
			throw mapMcpHttpError(error, "创建 MCP Profile 失败");
		}
	}

	@Patch("profiles/:id")
	async updateProfile(@Param("id") id: string, @Body() body: unknown) {
		try {
			const input = parseMcpProfileUpdateInput(body);
			return await this.admin.updateProfile(id, input);
		} catch (error) {
			throw mapMcpHttpError(error, "更新 MCP Profile 失败");
		}
	}

	@Delete("profiles/:id")
	async deleteProfile(@Param("id") id: string) {
		try {
			return await this.admin.deleteProfile(id);
		} catch (error) {
			throw mapMcpHttpError(error, "删除 MCP Profile 失败");
		}
	}

	@Get("profiles/:id/resolved-tools")
	async previewResolvedTools(@Param("id") id: string) {
		try {
			return await this.admin.previewResolvedTools(id);
		} catch (error) {
			throw mapMcpHttpError(error, "预览 Profile 工具列表失败");
		}
	}

	@Get("audit-logs")
	listAuditLogs(
		@Query("profileSlug") profileSlug?: string,
		@Query("upstreamSlug") upstreamSlug?: string,
		@Query("status") status?: string,
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		const p = parsePagination(page, pageSize);
		const safeStatus =
			status && (MCP_AUDIT_STATUSES as readonly string[]).includes(status)
				? (status as McpAuditStatus)
				: undefined;
		return this.admin.listAuditLogs({
			profileSlug: profileSlug?.trim() || undefined,
			upstreamSlug: upstreamSlug?.trim() || undefined,
			status: safeStatus,
			page: p.page,
			pageSize: p.pageSize,
		});
	}
}
