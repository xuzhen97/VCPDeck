import {
	BadRequestException,
	Body,
	ConflictException,
	Controller,
	Delete,
	Get,
	Headers,
	Inject,
	NotFoundException,
	Optional,
	Param,
	Patch,
	Post,
	Put,
	Query,
} from "@nestjs/common";
import {
	EventBusProtocolError,
	type ActorContext,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { EventBusService } from "./event-bus.service.js";
import { EventProbesService } from "./event-probes.service.js";

function mapEventBusError(error: unknown): never {
	if (error instanceof EventBusProtocolError) {
		const payload = { code: error.code, message: error.message };
		if (
			error.code === "EVENT_NOT_FOUND" ||
			error.code === "EVENT_SUBSCRIPTION_NOT_FOUND" ||
			error.code === "EVENT_DELIVERY_NOT_FOUND"
		) {
			throw new NotFoundException(payload);
		}
		if (
			error.code === "EVENT_SUBSCRIPTION_CONFLICT" ||
			error.code === "EVENT_DELIVERY_STATE_INVALID"
		) {
			throw new ConflictException(payload);
		}
		throw new BadRequestException(payload);
	}
	throw error;
}

function parseOptionalPositiveInt(raw?: string): number | undefined {
	if (raw === undefined || raw === "") return undefined;
	const n = Number(raw);
	return Number.isInteger(n) && n >= 1 ? n : undefined;
}

@Controller("api/event-bus")
export class EventBusController {
	constructor(
		@Inject(EventBusService) private readonly eventBus: EventBusService,
		@Optional()
		@Inject(EventProbesService)
		private readonly probes?: EventProbesService,
	) {}

	@Get("probe-config")
	async getProbeConfig() {
		if (!this.probes) {
			throw new NotFoundException({
				code: "EVENT_PROBE_UNAVAILABLE",
				message: "探针服务未启用",
			});
		}
		return await this.probes.getProbeConfig();
	}

	@Patch("probe-config")
	async updateProbeConfig(@Body() body: unknown) {
		if (!this.probes) {
			throw new NotFoundException({
				code: "EVENT_PROBE_UNAVAILABLE",
				message: "探针服务未启用",
			});
		}
		try {
			return await this.probes.updateProbeConfig(body);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Post("events/prune")
	async pruneEvents(@Body() body: unknown) {
		try {
			return await this.eventBus.pruneEvents(body);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Get("catalog")
	async getCatalog() {
		return await this.eventBus.getCatalog();
	}

	@Put("catalog/annotations")
	async upsertCatalogAnnotation(@Body() body: unknown) {
		try {
			return await this.eventBus.upsertCatalogAnnotation(body);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Post("events")
	async publishEvent(
		@Body() body: unknown,
		@Headers("idempotency-key") idempotencyHeader: string | undefined,
		@Actor() actor: ActorContext,
	) {
		try {
			const payload =
				body && typeof body === "object" && !Array.isArray(body)
					? {
							...(body as Record<string, unknown>),
							...(idempotencyHeader &&
							!(body as Record<string, unknown>).idempotencyKey
								? { idempotencyKey: idempotencyHeader }
								: {}),
						}
					: body;
			return await this.eventBus.publish(payload, actor);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Get("events")
	async listEvents(
		@Query("domain") domain?: string,
		@Query("type") type?: string,
		@Query("source") source?: string,
		@Query("subject") subject?: string,
		@Query("severity") severity?: string,
		@Query("since") since?: string,
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		return await this.eventBus.listEvents({
			domain: domain || undefined,
			type: type || undefined,
			source: source || undefined,
			subject: subject || undefined,
			severity: severity || undefined,
			since: since || undefined,
			page: parseOptionalPositiveInt(page),
			pageSize: parseOptionalPositiveInt(pageSize),
		});
	}

	@Get("events/:id")
	async getEvent(@Param("id") id: string) {
		try {
			return await this.eventBus.getEvent(id);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Get("subscriptions")
	async listSubscriptions(
		@Query("domain") domain?: string,
		@Query("targetType") targetType?: string,
		@Query("enabled") enabled?: string,
	) {
		return await this.eventBus.listSubscriptions({
			domain: domain || undefined,
			targetType: targetType || undefined,
			enabled:
				enabled === "true" ? true : enabled === "false" ? false : undefined,
		});
	}

	@Post("subscriptions/preview")
	async previewSubscription(@Body() body: unknown) {
		try {
			return await this.eventBus.previewSubscription(body);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Get("subscriptions/:idOrName")
	async getSubscription(@Param("idOrName") idOrName: string) {
		try {
			return await this.eventBus.getSubscription(idOrName);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Post("subscriptions")
	async createSubscription(@Body() body: unknown) {
		try {
			return await this.eventBus.createSubscription(body);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Patch("subscriptions/:idOrName")
	async updateSubscription(
		@Param("idOrName") idOrName: string,
		@Body() body: unknown,
	) {
		try {
			return await this.eventBus.updateSubscription(idOrName, body);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Delete("subscriptions/:idOrName")
	async deleteSubscription(@Param("idOrName") idOrName: string) {
		try {
			return await this.eventBus.deleteSubscription(idOrName);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Get("deliveries")
	async listDeliveries(
		@Query("eventId") eventId?: string,
		@Query("subscriptionId") subscriptionId?: string,
		@Query("status") status?: string,
		@Query("targetType") targetType?: string,
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
	) {
		return await this.eventBus.listDeliveries({
			eventId: eventId || undefined,
			subscriptionId: subscriptionId || undefined,
			status: status || undefined,
			targetType: targetType || undefined,
			page: parseOptionalPositiveInt(page),
			pageSize: parseOptionalPositiveInt(pageSize),
		});
	}

	@Post("queues/:name/pull")
	async pullQueue(
		@Param("name") name: string,
		@Body() body: unknown,
		@Actor() actor: ActorContext,
	) {
		try {
			return await this.eventBus.pullQueue(name, body, actor);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Post("deliveries/:id/ack")
	async ackDelivery(@Param("id") id: string, @Body() body: unknown) {
		try {
			return await this.eventBus.ackDelivery(id, body);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Post("deliveries/:id/nack")
	async nackDelivery(@Param("id") id: string, @Body() body: unknown) {
		try {
			return await this.eventBus.nackDelivery(id, body);
		} catch (error) {
			mapEventBusError(error);
		}
	}

	@Post("deliveries/:id/replay")
	async replayDelivery(@Param("id") id: string) {
		try {
			return await this.eventBus.replayDelivery(id);
		} catch (error) {
			mapEventBusError(error);
		}
	}
}
