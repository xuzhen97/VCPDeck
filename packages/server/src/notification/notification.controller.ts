/**
 * 统一消息通知 REST Controller（`/api/notifications/*`，ADR-0081）。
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
import { NotificationProtocolError, type ActorContext } from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { NotificationService } from "./notification.service.js";

function parsePagination(page?: string, pageSize?: string) {
	const p = page ? Number.parseInt(page, 10) : 1;
	const ps = pageSize ? Number.parseInt(pageSize, 10) : 20;
	return {
		page: Number.isInteger(p) && p >= 1 ? p : 1,
		pageSize: Number.isInteger(ps) ? Math.min(100, Math.max(1, ps)) : 20,
	};
}

function mapNotificationHttpError(
	error: unknown,
	fallbackMessage: string,
): HttpException {
	if (error instanceof HttpException) return error;
	if (error instanceof NotificationProtocolError) {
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
			{ code: failure.code, message: failure.message ?? fallbackMessage },
			failure.statusCode,
		);
	}
	return new HttpException(
		{ code: "NOTIFICATION_INTERNAL_ERROR", message: fallbackMessage },
		500,
	);
}

@Controller("api/notifications")
export class NotificationController {
	constructor(
		@Inject(NotificationService)
		private readonly notifications: NotificationService,
	) {}

	@Get("kinds")
	listKinds() {
		return this.notifications.listKinds();
	}

	@Get("channels")
	listChannels(
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		const p = parsePagination(page, pageSize);
		return this.notifications.listChannels(p.page, p.pageSize);
	}

	@Get("channels/:idOrSlug")
	async getChannel(@Param("idOrSlug") idOrSlug: string) {
		try {
			return await this.notifications.getChannel(idOrSlug);
		} catch (error) {
			throw mapNotificationHttpError(error, "查询通知渠道失败");
		}
	}

	@Post("channels")
	async createChannel(@Body() body: unknown, @Actor() actor: ActorContext) {
		try {
			return await this.notifications.createChannel(body, actor);
		} catch (error) {
			throw mapNotificationHttpError(error, "创建通知渠道失败");
		}
	}

	@Patch("channels/:idOrSlug")
	async updateChannel(
		@Param("idOrSlug") idOrSlug: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.notifications.updateChannel(idOrSlug, body, actor);
		} catch (error) {
			throw mapNotificationHttpError(error, "更新通知渠道失败");
		}
	}

	@Delete("channels/:idOrSlug")
	async deleteChannel(
		@Param("idOrSlug") idOrSlug: string,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.notifications.deleteChannel(idOrSlug, actor);
		} catch (error) {
			throw mapNotificationHttpError(error, "删除通知渠道失败");
		}
	}

	@Post("channels/:idOrSlug/test")
	async testChannel(
		@Param("idOrSlug") idOrSlug: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.notifications.testChannel(idOrSlug, body, actor);
		} catch (error) {
			throw mapNotificationHttpError(error, "测试通知渠道失败");
		}
	}

	@Post("send")
	async send(@Body() body: unknown, @Actor() actor: ActorContext) {
		try {
			const source = actor?.source === "cli" ? "cli" : "api";
			return await this.notifications.send(body, { source, actor });
		} catch (error) {
			throw mapNotificationHttpError(error, "发送通知失败");
		}
	}

	@Get("logs")
	listLogs(
		@Query("channel") channel?: string,
		@Query("status") status?: string,
		@Query("source") source?: string,
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		const p = parsePagination(page, pageSize);
		return this.notifications.listLogs({
			channel,
			status,
			source,
			page: p.page,
			pageSize: p.pageSize,
		});
	}
}
