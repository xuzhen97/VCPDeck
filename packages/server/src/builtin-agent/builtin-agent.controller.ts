/**
 * 内置特化子 Agent REST Controller（`/api/builtin-agents`，ADR-0089）。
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
	Put,
	Query,
} from "@nestjs/common";
import {
	BUILTIN_AGENT_SCOPES,
	BuiltinAgentProtocolError,
	parseBuiltinAgentSteerInput,
	parseBuiltinAgentTriggerInput,
	type ActorContext,
	type BuiltinAgentScope,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { BuiltinAgentRuntimeService } from "./builtin-agent-runtime.service.js";
import { BuiltinAgentService } from "./builtin-agent.service.js";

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
	if (error instanceof BuiltinAgentProtocolError) {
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
		{ code: "BUILTIN_AGENT_INTERNAL_ERROR", message: fallback },
		500,
	);
}

@Controller("api/builtin-agents")
export class BuiltinAgentController {
	constructor(
		@Inject(BuiltinAgentService)
		private readonly specs: BuiltinAgentService,
		@Inject(BuiltinAgentRuntimeService)
		private readonly runtime: BuiltinAgentRuntimeService,
	) {}

	@Get()
	list(
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
		@Query("scope") scope?: string,
	) {
		const p = parsePagination(page, pageSize);
		const validScope =
			scope && (BUILTIN_AGENT_SCOPES as readonly string[]).includes(scope)
				? (scope as BuiltinAgentScope)
				: undefined;
		return this.specs.list(p.page, p.pageSize, validScope);
	}

	@Get(":idOrSlug")
	async get(@Param("idOrSlug") idOrSlug: string) {
		try {
			return await this.specs.get(idOrSlug);
		} catch (error) {
			throw mapHttpError(error, "查询内置特化子 Agent 失败");
		}
	}

	@Post()
	async create(@Body() body: unknown, @Actor() actor: ActorContext) {
		try {
			return await this.specs.create(body, actor);
		} catch (error) {
			throw mapHttpError(error, "创建内置特化子 Agent 失败");
		}
	}

	@Patch(":idOrSlug")
	async update(
		@Param("idOrSlug") idOrSlug: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.specs.update(idOrSlug, body, actor);
		} catch (error) {
			throw mapHttpError(error, "更新内置特化子 Agent 失败");
		}
	}

	@Delete(":idOrSlug")
	async remove(
		@Param("idOrSlug") idOrSlug: string,
		@Actor() actor: ActorContext,
	) {
		try {
			await this.specs.delete(idOrSlug, actor);
			return { deleted: true };
		} catch (error) {
			throw mapHttpError(error, "删除内置特化子 Agent 失败");
		}
	}

	@Get(":idOrSlug/state")
	async listStates(@Param("idOrSlug") idOrSlug: string) {
		try {
			return await this.specs.listStates(idOrSlug);
		} catch (error) {
			throw mapHttpError(error, "查询特化子 Agent 状态 KV 失败");
		}
	}

	@Put(":idOrSlug/state")
	async setState(
		@Param("idOrSlug") idOrSlug: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.specs.setState(idOrSlug, body, actor);
		} catch (error) {
			throw mapHttpError(error, "写入特化子 Agent 状态 KV 失败");
		}
	}

	@Delete(":idOrSlug/state/:key")
	async deleteState(
		@Param("idOrSlug") idOrSlug: string,
		@Param("key") key: string,
		@Actor() actor: ActorContext,
	) {
		try {
			await this.specs.deleteState(idOrSlug, key, actor);
			return { deleted: true };
		} catch (error) {
			throw mapHttpError(error, "删除特化子 Agent 状态 KV 失败");
		}
	}

	@Post(":idOrSlug/trigger")
	async trigger(
		@Param("idOrSlug") idOrSlug: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			const input = parseBuiltinAgentTriggerInput(body);
			return await this.runtime.triggerSpec(idOrSlug, input, actor);
		} catch (error) {
			throw mapHttpError(error, "触发内置特化子 Agent 失败");
		}
	}

	@Post("tasks/:taskId/steer")
	async steer(
		@Param("taskId") taskId: string,
		@Body() body: unknown,
	) {
		try {
			const input = parseBuiltinAgentSteerInput(body);
			await this.runtime.steerOrContinue(taskId, input.message);
			return { steered: true };
		} catch (error) {
			throw mapHttpError(error, "向内置特化子 Agent 注入纠偏指令失败");
		}
	}
}
