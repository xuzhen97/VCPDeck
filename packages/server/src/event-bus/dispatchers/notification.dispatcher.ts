import { Inject, Injectable } from "@nestjs/common";
import type {
	DomainEventInfo,
	NotificationLevel,
	NotificationTargetConfig,
	PreviewNotificationRenderResult,
} from "@vcpdeck/shared";
import { NotificationService } from "../../notification/notification.service.js";
import { renderNotificationTemplate } from "../event-matcher.js";

export interface NotificationDispatchResult {
	ok: boolean;
	summary?: string;
	error?: string;
}

export function resolveNotificationLevel(
	configLevel: NotificationTargetConfig["level"],
	eventSeverity: DomainEventInfo["severity"],
): NotificationLevel {
	if (!configLevel || configLevel === "auto") {
		switch (eventSeverity) {
			case "warn":
				return "warn";
			case "critical":
				return "urgent";
			default:
				return "info";
		}
	}
	return configLevel;
}

function sanitizeHttpUrl(raw: string): string | undefined {
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol === "http:" || parsed.protocol === "https:") {
			return parsed.toString();
		}
		return undefined;
	} catch {
		return undefined;
	}
}

export function renderNotificationPreview(
	event: DomainEventInfo,
	config: NotificationTargetConfig,
): PreviewNotificationRenderResult {
	const level = resolveNotificationLevel(config.level, event.severity);
	const title = config.titleTemplate
		? renderNotificationTemplate(config.titleTemplate, event, config.maps).trim() ||
			undefined
		: undefined;
	const body = renderNotificationTemplate(
		config.bodyTemplate,
		event,
		config.maps,
	);
	let tags: string[] | undefined;
	if (config.tags && config.tags.length > 0) {
		const renderedTags = config.tags
			.map((t) => renderNotificationTemplate(t, event, config.maps).trim())
			.filter((t) => t.length > 0);
		if (renderedTags.length > 0) {
			tags = Array.from(new Set(renderedTags));
		}
	}
	const clickUrl = config.clickUrlTemplate
		? sanitizeHttpUrl(
				renderNotificationTemplate(config.clickUrlTemplate, event, config.maps),
			)
		: undefined;
	const skipped = Boolean(config.skipIfEmptyBody && body.trim() === "");

	return {
		channel: config.channel?.trim() || "(default)",
		level,
		...(title ? { title } : {}),
		body,
		...(tags ? { tags } : {}),
		...(clickUrl ? { clickUrl } : {}),
		...(config.markdown !== undefined ? { markdown: config.markdown } : {}),
		skipped,
	};
}

@Injectable()
export class NotificationDispatcher {
	constructor(
		@Inject(NotificationService)
		private readonly notificationService: NotificationService,
	) {}

	render(
		event: DomainEventInfo,
		config: NotificationTargetConfig,
	): PreviewNotificationRenderResult {
		return renderNotificationPreview(event, config);
	}

	async dispatch(
		_deliveryId: string,
		_subscriptionName: string,
		event: DomainEventInfo,
		config: NotificationTargetConfig,
	): Promise<NotificationDispatchResult> {
		const rendered = this.render(event, config);
		if (rendered.skipped) {
			return {
				ok: true,
				summary: "skipped: empty body",
			};
		}
		if (!rendered.body.trim()) {
			return {
				ok: false,
				error: "Rendered notification body is empty",
			};
		}

		try {
			const res = await this.notificationService.send(
				{
					...(config.channel ? { channel: config.channel } : {}),
					...(rendered.title ? { title: rendered.title } : {}),
					body: rendered.body,
					level: rendered.level,
					...(rendered.tags ? { tags: rendered.tags } : {}),
					...(rendered.clickUrl ? { clickUrl: rendered.clickUrl } : {}),
					...(rendered.markdown !== undefined
						? { markdown: rendered.markdown }
						: {}),
				},
				{ source: "event-bus" },
			);
			if (res.ok) {
				return {
					ok: true,
					summary: `Notification sent via ${res.channelSlug} (log:${res.logId})`,
				};
			}
			return {
				ok: false,
				error: res.errorMessage ?? "Notification delivery failed",
			};
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	}
}
