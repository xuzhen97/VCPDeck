import type {
	NotificationChannelCreateInput,
	NotificationChannelInfo,
	NotificationChannelListResponse,
	NotificationChannelUpdateInput,
	NotificationLogListResponse,
	NotificationProviderMeta,
	NotificationTestInput,
	SendNotificationInput,
	SendNotificationResult,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 创建统一消息通知系统 REST API（ADR-0081）。 */
export function createNotificationsApi(
	client: Pick<VcpDeckClient, "request">,
) {
	return {
		listKinds: (signal?: AbortSignal) =>
			client.request<NotificationProviderMeta[]>(
				"GET",
				"/api/notifications/kinds",
				undefined,
				signal,
			),

		listChannels: (
			options?: { page?: number; pageSize?: number },
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options?.page) params.set("page", String(options.page));
			if (options?.pageSize) params.set("pageSize", String(options.pageSize));
			const qs = params.toString();
			return client.request<NotificationChannelListResponse>(
				"GET",
				`/api/notifications/channels${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		getChannel: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<NotificationChannelInfo>(
				"GET",
				`/api/notifications/channels/${encodeURIComponent(idOrSlug)}`,
				undefined,
				signal,
			),

		createChannel: (
			input: NotificationChannelCreateInput,
			signal?: AbortSignal,
		) =>
			client.request<NotificationChannelInfo>(
				"POST",
				"/api/notifications/channels",
				input,
				signal,
			),

		updateChannel: (
			idOrSlug: string,
			input: NotificationChannelUpdateInput,
			signal?: AbortSignal,
		) =>
			client.request<NotificationChannelInfo>(
				"PATCH",
				`/api/notifications/channels/${encodeURIComponent(idOrSlug)}`,
				input,
				signal,
			),

		deleteChannel: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<{ deleted: true }>(
				"DELETE",
				`/api/notifications/channels/${encodeURIComponent(idOrSlug)}`,
				undefined,
				signal,
			),

		testChannel: (
			idOrSlug: string,
			input?: NotificationTestInput,
			signal?: AbortSignal,
		) =>
			client.request<SendNotificationResult>(
				"POST",
				`/api/notifications/channels/${encodeURIComponent(idOrSlug)}/test`,
				input ?? {},
				signal,
			),

		send: (input: SendNotificationInput, signal?: AbortSignal) =>
			client.request<SendNotificationResult>(
				"POST",
				"/api/notifications/send",
				input,
				signal,
			),

		listLogs: (
			options?: {
				channel?: string;
				status?: string;
				source?: string;
				page?: number;
				pageSize?: number;
			},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options?.channel) params.set("channel", options.channel);
			if (options?.status) params.set("status", options.status);
			if (options?.source) params.set("source", options.source);
			if (options?.page) params.set("page", String(options.page));
			if (options?.pageSize) params.set("pageSize", String(options.pageSize));
			const qs = params.toString();
			return client.request<NotificationLogListResponse>(
				"GET",
				`/api/notifications/logs${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
	};
}
