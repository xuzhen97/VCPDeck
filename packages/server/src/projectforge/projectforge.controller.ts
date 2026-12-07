import {
	BadRequestException,
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Inject,
	Param,
	Post,
	Query,
} from "@nestjs/common";
import {
	PROJECTFORGE_ERROR_CODES,
	ProjectForgeProtocolError,
	type ActorContext,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { ProjectForgeService } from "./projectforge.service.js";

function mapProjectForgeError(error: unknown): HttpException {
	if (error instanceof ProjectForgeProtocolError) {
		return new BadRequestException({
			code: PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID,
			message: error.message,
		});
	}
	if (error instanceof HttpException) return error;
	const err = error as { code?: string; message?: string; statusCode?: number };
	const status =
		typeof err.statusCode === "number" &&
		err.statusCode >= 400 &&
		err.statusCode <= 599
			? err.statusCode
			: 400;
	return new HttpException(
		{
			code: err.code || PROJECTFORGE_ERROR_CODES.COMMAND_FAILED,
			message: err.message || "ProjectForge 请求失败",
		},
		status,
	);
}

function parseOptionalPage(raw: string | undefined, fallback: number): number {
	if (!raw) return fallback;
	const n = Number.parseInt(raw, 10);
	return Number.isInteger(n) && n >= 1 ? n : fallback;
}

function parseOptionalPageSize(raw: string | undefined): number {
	if (!raw) return 20;
	const n = Number.parseInt(raw, 10);
	if (!Number.isInteger(n)) return 20;
	return Math.min(100, Math.max(1, n));
}

@Controller("api")
export class ProjectForgeController {
	constructor(
		@Inject(ProjectForgeService)
		private readonly projectForge: ProjectForgeService,
	) {}

	@Get("projectforge/clients")
	async listClients() {
		return this.projectForge.listClients();
	}

	@Get("projectforge/projects")
	async listProjects(
		@Query("clientId") clientId?: string,
		@Query("status") status?: string,
		@Query("q") q?: string,
		@Query("includeDeleted") includeDeleted?: string,
		@Query("onlineOnly") onlineOnly?: string,
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		return this.projectForge.listProjects({
			clientId,
			status,
			q,
			includeDeleted: includeDeleted === "true",
			onlineOnly: onlineOnly === "true",
			page: parseOptionalPage(page, 1),
			pageSize: parseOptionalPageSize(pageSize),
		});
	}

	@Get("projectforge/audits")
	async listAudits(
		@Query("clientId") clientId?: string,
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		return this.projectForge.listAudits({
			clientId,
			page: parseOptionalPage(page, 1),
			pageSize: parseOptionalPageSize(pageSize),
		});
	}

	@Get("clients/:clientId/projectforge/workspaces")
	async listWorkspaces(
		@Param("clientId") clientId: string,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.projectForge.listWorkspaces(clientId, actor);
		} catch (error) {
			throw mapProjectForgeError(error);
		}
	}

	@Post("clients/:clientId/projectforge/workspaces")
	async upsertWorkspace(
		@Param("clientId") clientId: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.projectForge.upsertWorkspace(clientId, body, actor);
		} catch (error) {
			throw mapProjectForgeError(error);
		}
	}

	@Delete("clients/:clientId/projectforge/workspaces/:workspaceRef")
	async removeWorkspace(
		@Param("clientId") clientId: string,
		@Param("workspaceRef") workspaceRef: string,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.projectForge.removeWorkspace(
				clientId,
				workspaceRef,
				actor,
			);
		} catch (error) {
			throw mapProjectForgeError(error);
		}
	}

	@Post("clients/:clientId/projectforge/invoke")
	async invoke(
		@Param("clientId") clientId: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.projectForge.invoke(clientId, body, actor);
		} catch (error) {
			throw mapProjectForgeError(error);
		}
	}
}
