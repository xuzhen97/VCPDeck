import {
	BadRequestException,
	Body,
	Controller,
	Get,
	HttpException,
	Inject,
	Post,
	Put,
} from "@nestjs/common";
import {
	STUDIO_CONFIG_ERROR_CODES,
	StudioConfigProtocolError,
	type ActorContext,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { StudioConfigService } from "./studio-config.service.js";

function mapStudioConfigError(error: unknown): HttpException {
	if (error instanceof StudioConfigProtocolError) {
		return new BadRequestException({
			code: STUDIO_CONFIG_ERROR_CODES.PROTOCOL_INVALID,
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
			code: err.code || STUDIO_CONFIG_ERROR_CODES.INTERNAL_ERROR,
			message: err.message || "插件配置中心请求失败",
		},
		status,
	);
}

/** 跨宿主 Agent Studio 插件统一配置中心 REST 接口（ADR-0087）。 */
@Controller("api/studio-config")
export class StudioConfigController {
	constructor(
		@Inject(StudioConfigService)
		private readonly studioConfig: StudioConfigService,
	) {}

	@Get()
	async getConfig(@Actor() actor?: ActorContext) {
		try {
			return await this.studioConfig.getConfig(actor);
		} catch (error) {
			throw mapStudioConfigError(error);
		}
	}

	@Put()
	async updateConfig(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.studioConfig.updateConfig(body, actor);
		} catch (error) {
			throw mapStudioConfigError(error);
		}
	}

	@Post("pull")
	async pullConfig(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.studioConfig.pullConfig(body, actor);
		} catch (error) {
			throw mapStudioConfigError(error);
		}
	}

	@Post("push")
	async pushConfig(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.studioConfig.updateConfig(body, actor);
		} catch (error) {
			throw mapStudioConfigError(error);
		}
	}
}
