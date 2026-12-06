/**
 * 受管出站代理 REST Controller（`/api/proxies/*`，ADR-0074）。
 */
import {
	BadRequestException,
	Body,
	Controller,
	Delete,
	Get,
	Header,
	HttpException,
	Inject,
	Param,
	Patch,
	Post,
	Query,
} from "@nestjs/common";
import { ProxyProtocolError, type ActorContext } from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { ProxyService } from "./proxy.service.js";

function parsePagination(page?: string, pageSize?: string) {
	const p = page ? Number.parseInt(page, 10) : 1;
	const ps = pageSize ? Number.parseInt(pageSize, 10) : 20;
	return {
		page: Number.isInteger(p) && p >= 1 ? p : 1,
		pageSize: Number.isInteger(ps) ? Math.min(100, Math.max(1, ps)) : 20,
	};
}

function mapProxyHttpError(error: unknown, fallbackMessage: string): HttpException {
	if (error instanceof HttpException) return error;
	if (error instanceof ProxyProtocolError) {
		return new BadRequestException({ code: error.code, message: error.message });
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
		{ code: "PROXY_INTERNAL_ERROR", message: fallbackMessage },
		500,
	);
}

@Controller("api/proxies")
export class ProxyController {
	constructor(@Inject(ProxyService) private readonly proxies: ProxyService) {}

	@Get()
	list(
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		const p = parsePagination(page, pageSize);
		return this.proxies.list(p.page, p.pageSize);
	}

	@Get(":idOrSlug")
	async get(@Param("idOrSlug") idOrSlug: string) {
		try {
			return await this.proxies.get(idOrSlug);
		} catch (error) {
			throw mapProxyHttpError(error, "查询出站代理失败");
		}
	}

	@Post()
	async create(@Body() body: unknown, @Actor() actor: ActorContext) {
		try {
			return await this.proxies.create(body, actor);
		} catch (error) {
			throw mapProxyHttpError(error, "创建出站代理失败");
		}
	}

	@Patch(":idOrSlug")
	async update(
		@Param("idOrSlug") idOrSlug: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.proxies.update(idOrSlug, body, actor);
		} catch (error) {
			throw mapProxyHttpError(error, "更新出站代理失败");
		}
	}

	@Delete(":idOrSlug")
	async remove(
		@Param("idOrSlug") idOrSlug: string,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.proxies.delete(idOrSlug, actor);
		} catch (error) {
			throw mapProxyHttpError(error, "删除出站代理失败");
		}
	}

	@Post(":idOrSlug/test")
	async test(
		@Param("idOrSlug") idOrSlug: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.proxies.test(idOrSlug, body, actor);
		} catch (error) {
			throw mapProxyHttpError(error, "测试出站代理连通性失败");
		}
	}

	@Post(":idOrSlug/resolve")
	@Header("Cache-Control", "no-store")
	async resolve(
		@Param("idOrSlug") idOrSlug: string,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.proxies.resolveForExternal(idOrSlug, actor);
		} catch (error) {
			throw mapProxyHttpError(error, "解析出站代理失败");
		}
	}
}
