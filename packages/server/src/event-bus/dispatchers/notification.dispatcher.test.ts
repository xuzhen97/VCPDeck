import type { DomainEventInfo, NotificationTargetConfig } from "@vcpdeck/shared";
import { describe, expect, it, vi } from "vitest";
import type { NotificationService } from "../../notification/notification.service.js";
import {
	NotificationDispatcher,
	renderNotificationPreview,
	resolveNotificationLevel,
} from "./notification.dispatcher.js";

function makeEvent(overrides: Partial<DomainEventInfo> = {}): DomainEventInfo {
	return {
		id: "01TESTEV",
		domain: "network",
		type: "lan.device.online",
		source: "istoreos:lan-monitor",
		severity: "info",
		subject: "mac:aa:bb:cc:dd:ee:01",
		dedupeKey: null,
		idempotencyKey: null,
		correlationId: "01TESTEV",
		causationId: null,
		hopCount: 0,
		payload: {
			mac: "AA:BB:CC:DD:EE:01",
			ip: "192.168.1.23",
			onlineDurationSec: 450,
		},
		actorId: null,
		occurredAt: "2026-12-12T10:00:00.000Z",
		createdAt: "2026-12-12T10:00:00.000Z",
		...overrides,
	};
}

describe("NotificationDispatcher", () => {
	it("maps auto level from event severity and preserves explicit level", () => {
		expect(resolveNotificationLevel("auto", "info")).toBe("info");
		expect(resolveNotificationLevel(undefined, "warn")).toBe("warn");
		expect(resolveNotificationLevel("auto", "critical")).toBe("urgent");
		expect(resolveNotificationLevel("error", "info")).toBe("error");
	});

	it("renders preview with maps, tags filtering, clickUrl sanitization and skipIfEmptyBody", () => {
		const ev = makeEvent();
		const cfg: NotificationTargetConfig = {
			level: "auto",
			titleTemplate: "{{event.payload.mac | lower | map:person}}{{event.type | map:action}}",
			bodyTemplate: "IP={{event.payload.ip}}",
			tags: ["{{event.domain}}", "", "lan"],
			clickUrlTemplate: "javascript:alert(1)",
			markdown: true,
			maps: {
				person: { "aa:bb:cc:dd:ee:01": "时鎏" },
				action: { "lan.device.online": "回来了" },
			},
		};
		const preview = renderNotificationPreview(ev, cfg);
		expect(preview).toEqual({
			channel: "(default)",
			level: "info",
			title: "时鎏回来了",
			body: "IP=192.168.1.23",
			tags: ["network", "lan"],
			markdown: true,
			skipped: false,
		});

		const skippedPreview = renderNotificationPreview(ev, {
			bodyTemplate: "{{event.payload.missing}}",
			skipIfEmptyBody: true,
		});
		expect(skippedPreview.skipped).toBe(true);
	});

	it("dispatches to default or named channel, handles skipIfEmptyBody and send failures", async () => {
		const sendMock = vi.fn<
			() => Promise<{
				ok: boolean;
				channelId: string;
				channelSlug: string;
				logId: string;
				errorMessage?: string;
			}>
		>(async () => ({
			ok: true,
			channelId: "ch-1",
			channelSlug: "ntfy-home",
			logId: "log-123",
		}));
		const dispatcher = new NotificationDispatcher({
			send: sendMock,
		} as unknown as NotificationService);

		const ev = makeEvent({ severity: "critical" });
		const res1 = await dispatcher.dispatch("del-1", "sub-1", ev, {
			level: "auto",
			titleTemplate: "Alert {{event.domain}}",
			bodyTemplate: "Body {{event.payload.ip}}",
			clickUrlTemplate: "https://example.com/events/{{event.id}}",
		});
		expect(res1).toEqual({
			ok: true,
			summary: "Notification sent via ntfy-home (log:log-123)",
		});
		expect(sendMock).toHaveBeenCalledWith(
			{
				title: "Alert network",
				body: "Body 192.168.1.23",
				level: "urgent",
				clickUrl: "https://example.com/events/01TESTEV",
			},
			{ source: "event-bus" },
		);

		// skipIfEmptyBody skips calling notificationService.send
		sendMock.mockClear();
		const skipped = await dispatcher.dispatch("del-2", "sub-1", ev, {
			channel: "ntfy-ops",
			bodyTemplate: "{{event.payload.none}}",
			skipIfEmptyBody: true,
		});
		expect(skipped).toEqual({ ok: true, summary: "skipped: empty body" });
		expect(sendMock).not.toHaveBeenCalled();

		// Send failure returns ok: false
		sendMock.mockResolvedValueOnce({
			ok: false,
			channelId: "ch-2",
			channelSlug: "ntfy-ops",
			logId: "log-124",
			errorMessage: "upstream 502",
		});
		const failed = await dispatcher.dispatch("del-3", "sub-1", ev, {
			channel: "ntfy-ops",
			bodyTemplate: "hello",
		});
		expect(failed).toEqual({ ok: false, error: "upstream 502" });
	});
});
