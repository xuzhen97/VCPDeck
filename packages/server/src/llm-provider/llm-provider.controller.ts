/**
 * LLM 模型分级池 REST Controller（`/api/llm-providers`，ADR-0089）。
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
	LLM_MODEL_TIERS,
	LlmProviderProtocolError,
	type ActorContext,
	type LlmModelTier,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { LlmProviderService } from "./llm-provider.service.js";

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
	if (error instanceof LlmProviderProtocolError) {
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
		{ code: "LLM_PROVIDER_INTERNAL_ERROR", message: fallback },
		500,
	);
}

@Controller("api/llm-providers")
export class LlmProviderController {
	constructor(
		@Inject(LlmProviderService)
		private readonly providers: LlmProviderService,
	) {}

	@Get()
	list(
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
		@Query("tier") tier?: string,
	) {
		const p = parsePagination(page, pageSize);
		const validTier =
			tier && (LLM_MODEL_TIERS as readonly string[]).includes(tier)
				? (tier as LlmModelTier)
				: undefined;
		return this.providers.list(p.page, p.pageSize, validTier);
	}

	@Get(":idOrSlug")
	async get(@Param("idOrSlug") idOrSlug: string) {
		try {
			return await this.providers.get(idOrSlug);
		} catch (error) {
			throw mapHttpError(error, "查询 LLM 模型配置失败");
		}
	}

	@Post()
	async create(@Body() body: unknown, @Actor() actor: ActorContext) {
		try {
			return await this.providers.create(body, actor);
		} catch (error) {
			throw mapHttpError(error, "创建 LLM 模型配置失败");
		}
	}

	@Patch(":idOrSlug")
	async update(
		@Param("idOrSlug") idOrSlug: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.providers.update(idOrSlug, body, actor);
		} catch (error) {
			throw mapHttpError(error, "更新 LLM 模型配置失败");
		}
	}

	@Delete(":idOrSlug")
	async remove(@Param("idOrSlug") idOrSlug: string, @Actor() actor: ActorContext) {
		try {
			await this.providers.delete(idOrSlug, actor);
			return { deleted: true };
		} catch (error) {
			throw mapHttpError(error, "删除 LLM 模型配置失败");
		}
	}

	@Post(":idOrSlug/test")
	async test(
		@Param("idOrSlug") idOrSlug: string,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.providers.testConnection(idOrSlug, actor);
		} catch (error) {
			throw mapHttpError(error, "测试 LLM 模型连通性失败");
		}
	}
}
