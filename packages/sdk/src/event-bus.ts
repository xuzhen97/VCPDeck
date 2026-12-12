import type {
	AckDeliveryInput,
	CreateEventSubscriptionInput,
	DomainEventInfo,
	EventBusCatalog,
	EventCatalogAnnotationInfo,
	EventDeliveryInfo,
	EventDeliveryStatus,
	EventProbeConfig,
	EventSeverity,
	EventSubscriptionInfo,
	EventTargetType,
	NackDeliveryInput,
	PaginatedResult,
	PreviewSubscriptionInput,
	PreviewSubscriptionResult,
	PruneEventsInput,
	PruneEventsResult,
	PublishEventInput,
	PublishEventResult,
	PullEventsInput,
	PullEventsResult,
	UpdateEventProbeConfigInput,
	UpdateEventSubscriptionInput,
	UpsertEventAnnotationInput,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

export interface ListDomainEventsOptions {
	domain?: string;
	type?: string;
	source?: string;
	subject?: string;
	severity?: EventSeverity;
	since?: string;
	page?: number;
	pageSize?: number;
}

export interface ListEventSubscriptionsOptions {
	domain?: string;
	targetType?: EventTargetType;
	enabled?: boolean;
}

export interface ListEventDeliveriesOptions {
	eventId?: string;
	subscriptionId?: string;
	status?: EventDeliveryStatus;
	targetType?: EventTargetType;
	page?: number;
	pageSize?: number;
}

/** VCPDeck 领域事件总线 REST API（ADR-0080）。 */
export function createEventBusApi(client: Pick<VcpDeckClient, "request">) {
	return {
		publish: (input: PublishEventInput, signal?: AbortSignal) =>
			client.request<PublishEventResult>(
				"POST",
				"/api/event-bus/events",
				input,
				signal,
			),

		listEvents: (
			options: ListDomainEventsOptions = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.domain) params.set("domain", options.domain);
			if (options.type) params.set("type", options.type);
			if (options.source) params.set("source", options.source);
			if (options.subject) params.set("subject", options.subject);
			if (options.severity) params.set("severity", options.severity);
			if (options.since) params.set("since", options.since);
			if (options.page !== undefined) params.set("page", String(options.page));
			if (options.pageSize !== undefined) {
				params.set("pageSize", String(options.pageSize));
			}
			const qs = params.toString();
			return client.request<PaginatedResult<DomainEventInfo>>(
				"GET",
				`/api/event-bus/events${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		getEvent: (eventId: string, signal?: AbortSignal) =>
			client.request<DomainEventInfo>(
				"GET",
				`/api/event-bus/events/${encodeURIComponent(eventId)}`,
				undefined,
				signal,
			),

		listSubscriptions: (
			options: ListEventSubscriptionsOptions = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.domain) params.set("domain", options.domain);
			if (options.targetType) params.set("targetType", options.targetType);
			if (options.enabled !== undefined) {
				params.set("enabled", String(options.enabled));
			}
			const qs = params.toString();
			return client.request<EventSubscriptionInfo[]>(
				"GET",
				`/api/event-bus/subscriptions${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		getSubscription: (idOrName: string, signal?: AbortSignal) =>
			client.request<EventSubscriptionInfo>(
				"GET",
				`/api/event-bus/subscriptions/${encodeURIComponent(idOrName)}`,
				undefined,
				signal,
			),

		createSubscription: (
			input: CreateEventSubscriptionInput,
			signal?: AbortSignal,
		) =>
			client.request<EventSubscriptionInfo>(
				"POST",
				"/api/event-bus/subscriptions",
				input,
				signal,
			),

		updateSubscription: (
			idOrName: string,
			input: UpdateEventSubscriptionInput,
			signal?: AbortSignal,
		) =>
			client.request<EventSubscriptionInfo>(
				"PATCH",
				`/api/event-bus/subscriptions/${encodeURIComponent(idOrName)}`,
				input,
				signal,
			),

		deleteSubscription: (idOrName: string, signal?: AbortSignal) =>
			client.request<{ deleted: true; id: string }>(
				"DELETE",
				`/api/event-bus/subscriptions/${encodeURIComponent(idOrName)}`,
				undefined,
				signal,
			),

		listDeliveries: (
			options: ListEventDeliveriesOptions = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.eventId) params.set("eventId", options.eventId);
			if (options.subscriptionId) {
				params.set("subscriptionId", options.subscriptionId);
			}
			if (options.status) params.set("status", options.status);
			if (options.targetType) params.set("targetType", options.targetType);
			if (options.page !== undefined) params.set("page", String(options.page));
			if (options.pageSize !== undefined) {
				params.set("pageSize", String(options.pageSize));
			}
			const qs = params.toString();
			return client.request<PaginatedResult<EventDeliveryInfo>>(
				"GET",
				`/api/event-bus/deliveries${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		pull: (
			queue: string,
			input: PullEventsInput = {},
			signal?: AbortSignal,
		) =>
			client.request<PullEventsResult>(
				"POST",
				`/api/event-bus/queues/${encodeURIComponent(queue)}/pull`,
				input,
				signal,
			),

		ack: (
			deliveryId: string,
			input: AckDeliveryInput = {},
			signal?: AbortSignal,
		) =>
			client.request<EventDeliveryInfo>(
				"POST",
				`/api/event-bus/deliveries/${encodeURIComponent(deliveryId)}/ack`,
				input,
				signal,
			),

		nack: (
			deliveryId: string,
			input: NackDeliveryInput = {},
			signal?: AbortSignal,
		) =>
			client.request<EventDeliveryInfo>(
				"POST",
				`/api/event-bus/deliveries/${encodeURIComponent(deliveryId)}/nack`,
				input,
				signal,
			),

		replay: (deliveryId: string, signal?: AbortSignal) =>
			client.request<EventDeliveryInfo>(
				"POST",
				`/api/event-bus/deliveries/${encodeURIComponent(deliveryId)}/replay`,
				undefined,
				signal,
			),

		getProbeConfig: (signal?: AbortSignal) =>
			client.request<EventProbeConfig>(
				"GET",
				"/api/event-bus/probe-config",
				undefined,
				signal,
			),

		updateProbeConfig: (
			input: UpdateEventProbeConfigInput,
			signal?: AbortSignal,
		) =>
			client.request<EventProbeConfig>(
				"PATCH",
				"/api/event-bus/probe-config",
				input,
				signal,
			),

		pruneEvents: (input: PruneEventsInput, signal?: AbortSignal) =>
			client.request<PruneEventsResult>(
				"POST",
				"/api/event-bus/events/prune",
				input,
				signal,
			),

		getCatalog: (signal?: AbortSignal) =>
			client.request<EventBusCatalog>(
				"GET",
				"/api/event-bus/catalog",
				undefined,
				signal,
			),

		upsertCatalogAnnotation: (
			input: UpsertEventAnnotationInput,
			signal?: AbortSignal,
		) =>
			client.request<EventCatalogAnnotationInfo>(
				"PUT",
				"/api/event-bus/catalog/annotations",
				input,
				signal,
			),

		previewSubscription: (
			input: PreviewSubscriptionInput,
			signal?: AbortSignal,
		) =>
			client.request<PreviewSubscriptionResult>(
				"POST",
				"/api/event-bus/subscriptions/preview",
				input,
				signal,
			),
	};
}
