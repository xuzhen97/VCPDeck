/**
 * 固化脚本沉淀 REST Controller（`/api/solidified-scripts`，ADR-0089）。
 */
import {
	BadRequestException,
	Body,
	Controller,
	Get,
	HttpException,
	Inject,
	Param,
	Post,
	Query,
} from "@nestjs/common";
import {
	SOLIDIFIED_SCRIPT_STATUSES,
	SolidifiedScriptProtocolError,
	type ActorContext,
	type SolidifiedScriptStatus,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { SolidifiedScriptService } from "./solidified-script.service.js";

function parsePagination(page?: string, pageSize?: string) {
	const p = page ? Number.parseInt(page, 10) : 1;
	const ps = pageSize ? Number.parseInt(pageSize, 10) : 20;
	return {
		page: Number.isInteger(p) && p >= 1 ? p : 1,
		pageSize: Number.isInteger(ps) ? Math.min(100, Math.max(1, ps)) : 20,
	};
}

function mapHttpError(error: unknown, fallback: string): HttpException {
	if (error instanceof HttpException) return error;
	if (error instanceof SolidifiedScriptProtocolError) {
		return new BadRequestException({ code: error.code, message: error.message });
	}
	const failure = error as {
		code?: string;
		statusCode?: number;
		message?: string;
	};
	if (
		typeof failure.code === "string" &&
		typeof failure.statusCode === "number"
	) {
		return new HttpException(
			{ code: failure.code, message: failure.message ?? fallback },
			failure.statusCode,
		);
	}
	return new HttpException(
		{ code: "SOLIDIFIED_SCRIPT_INTERNAL_ERROR", message: fallback },
		500,
	);
}

@Controller("api/solidified-scripts")
export class SolidifiedScriptController {
	constructor(
		@Inject(SolidifiedScriptService)
		private readonly scripts: SolidifiedScriptService,
	) {}

	@Get()
	list(
		@Query("agentSpecId") agentSpecId?: string,
		@Query("status") status?: string,
		@Query("runnerClientId") runnerClientId?: string,
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		const p = parsePagination(page, pageSize);
		const validStatus =
			status && (SOLIDIFIED_SCRIPT_STATUSES as readonly string[]).includes(status)
				? (status as SolidifiedScriptStatus)
				: undefined;
		return this.scripts.list(
			{
				...(agentSpecId ? { agentSpecId } : {}),
				...(validStatus ? { status: validStatus } : {}),
				...(runnerClientId ? { runnerClientId } : {}),
			},
			p.page,
			p.pageSize,
		);
	}

	@Get(":id")
	async get(@Param("id") id: string) {
		try {
			return await this.scripts.get(id);
		} catch (error) {
			throw mapHttpError(error, "查询固化脚本失败");
		}
	}

	@Post()
	async propose(@Body() body: unknown, @Actor() actor: ActorContext) {
		try {
			return await this.scripts.proposeDraft(body, actor);
		} catch (error) {
			throw mapHttpError(error, "提交固化脚本草案失败");
		}
	}

	@Post(":id/verify")
	async verify(
		@Param("id") id: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.scripts.verifyVersion(id, body, actor);
		} catch (error) {
			throw mapHttpError(error, "回放验证固化脚本失败");
		}
	}

	@Post(":id/approve")
	async approve(
		@Param("id") id: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.scripts.approveVersion(id, body, actor);
		} catch (error) {
			throw mapHttpError(error, "审批转正固化脚本失败");
		}
	}

	@Post(":id/rollback")
	async rollback(
		@Param("id") id: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.scripts.rollbackVersion(id, body, actor);
		} catch (error) {
			throw mapHttpError(error, "回滚固化脚本版本失败");
		}
	}

	@Post(":id/deprecate")
	async deprecate(@Param("id") id: string, @Actor() actor: ActorContext) {
		try {
			return await this.scripts.deprecate(id, actor);
		} catch (error) {
			throw mapHttpError(error, "停用固化脚本失败");
		}
	}

	@Post(":id/run")
	async run(
		@Param("id") id: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.scripts.executeActive(id, body, actor);
		} catch (error) {
			throw mapHttpError(error, "执行固化脚本失败");
		}
	}
}
