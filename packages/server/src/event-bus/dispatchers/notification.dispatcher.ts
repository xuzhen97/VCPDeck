import { Inject, Injectable } from "@nestjs/common";
import type {
	DomainEventInfo,
	NotificationLevel,
	NotificationQuietHoursConfig,
	NotificationTargetConfig,
	PreviewNotificationRenderResult,
} from "@vcpdeck/shared";
import { NotificationService } from "../../notification/notification.service.js";
import {
	matchAnyTopic,
	renderNotificationTemplate,
} from "../event-matcher.js";

export interface NotificationDispatchResult {
	ok: boolean;
	summary?: string;
	error?: string;
}

export function getOppositeEventType(type: string): string | null {
	if (type.endsWith(".offline")) return `${type.slice(0, -".offline".length)}.online`;
	if (type.endsWith(".online")) return `${type.slice(0, -".online".length)}.offline`;
	if (type.endsWith(".down")) return `${type.slice(0, -".down".length)}.up`;
	if (type.endsWith(".up")) return `${type.slice(0, -".up".length)}.down`;
	if (type.endsWith(".high")) return `${type.slice(0, -".high".length)}.recovered`;
	if (type.endsWith(".recovered")) return `${type.slice(0, -".recovered".length)}.high`;
	return null;
}

export function isTransientProneType(type: string): boolean {
	return type.endsWith(".offline") || type.endsWith(".down") || type.endsWith(".high");
}

export function isRecoveryEventType(type: string): boolean {
	return type.endsWith(".online") || type.endsWith(".up") || type.endsWith(".recovered");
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

function parseHhMmToMinutes(raw: string): number | null {
	const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
	if (!m) return null;
	return Number(m[1]) * 60 + Number(m[2]);
}

export function getActiveQuietHoursWindowStart(
	quietHours?: NotificationQuietHoursConfig,
	now = new Date(),
): Date | null {
	if (!quietHours?.enabled) return null;
	const startMin = parseHhMmToMinutes(quietHours.start);
	const endMin = parseHhMmToMinutes(quietHours.end);
	if (startMin === null || endMin === null || startMin === endMin) return null;
	const startH = Math.floor(startMin / 60);
	const startM = startMin % 60;
	if (typeof quietHours.timezoneOffsetMin === "number") {
		const offsetMs = quietHours.timezoneOffsetMin * 60_000;
		const shifted = new Date(now.getTime() + offsetMs);
		const curMin = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
		const inWindow = startMin < endMin ? curMin >= startMin && curMin < endMin : curMin >= startMin || curMin < endMin;
		if (!inWindow) return null;
		const baseUtcMs = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), startH, startM, 0, 0);
		const windowShiftedMs = startMin > endMin && curMin < endMin ? baseUtcMs - 86_400_000 : baseUtcMs;
		return new Date(windowShiftedMs - offsetMs);
	}
	const curMin = now.getHours() * 60 + now.getMinutes();
	const inWindow = startMin < endMin ? curMin >= startMin && curMin < endMin : curMin >= startMin || curMin < endMin;
	if (!inWindow) return null;
	const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), startH, startM, 0, 0);
	if (startMin > endMin && curMin < endMin) dt.setDate(dt.getDate() - 1);
	return dt;
}

export function evaluateQuietHours(
	event: DomainEventInfo,
	quietHours?: NotificationQuietHoursConfig,
	now = new Date(),
): "suppressed" | "silenced" | undefined {
	const windowStart = getActiveQuietHoursWindowStart(quietHours, now);
	if (!windowStart || !quietHours) return undefined;
	const hasAllowTypes = Boolean(quietHours.allowTypes && quietHours.allowTypes.length > 0);
	const typeAllowed = hasAllowTypes ? matchAnyTopic(quietHours.allowTypes!, event.type) : false;
	if (quietHours.mode === "once") {
		if (hasAllowTypes && !typeAllowed) return "suppressed";
		return undefined;
	}
	if (typeAllowed) return undefined;
	return quietHours.mode === "silent" ? "silenced" : "suppressed";
}

export function renderNotificationPreview(
	event: DomainEventInfo,
	config: NotificationTargetConfig,
	now = new Date(),
): PreviewNotificationRenderResult {
	const quietHoursApplied = evaluateQuietHours(event, config.quietHours, now);
	const baseLevel = resolveNotificationLevel(config.level, event.severity);
	const level: NotificationLevel =
		quietHoursApplied === "silenced" ? "info" : baseLevel;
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
	const emptyBodySkipped = Boolean(config.skipIfEmptyBody && body.trim() === "");
	const skipped = emptyBodySkipped || quietHoursApplied === "suppressed";

	return {
		channel: config.channel?.trim() || "(default)",
		level,
		...(title ? { title } : {}),
		body,
		...(tags ? { tags } : {}),
		...(clickUrl ? { clickUrl } : {}),
		...(config.markdown !== undefined ? { markdown: config.markdown } : {}),
		skipped,
		...(quietHoursApplied ? { quietHoursApplied } : {}),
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
		now = new Date(),
	): PreviewNotificationRenderResult {
		return renderNotificationPreview(event, config, now);
	}

	async dispatch(
		_deliveryId: string,
		_subscriptionName: string,
		event: DomainEventInfo,
		config: NotificationTargetConfig,
		now = new Date(),
	): Promise<NotificationDispatchResult> {
		const rendered = this.render(event, config, now);
		if (rendered.quietHoursApplied === "suppressed") {
			return {
				ok: true,
				summary: "suppressed: quiet hours",
			};
		}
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
				const suffix =
					rendered.quietHoursApplied === "silenced"
						? " [quiet-hours:silenced]"
						: "";
				return {
					ok: true,
					summary: `Notification sent via ${res.channelSlug} (log:${res.logId})${suffix}`,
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
