import type { DomainEventInfo, NotificationTargetConfig } from "@vcpdeck/shared";
import { describe, expect, it, vi } from "vitest";
import type { NotificationService } from "../../notification/notification.service.js";
import {
	NotificationDispatcher,
	getActiveQuietHoursWindowStart,
	getOppositeEventType,
	isRecoveryEventType,
	isTransientProneType,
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

	it("evaluates cross-midnight quietHours with suppress, silent downgrade, and allowTypes whitelist", async () => {
		const sendMock = vi.fn<
			() => Promise<{
				ok: boolean;
				channelId: string;
				channelSlug: string;
				logId: string;
			}>
		>(async () => ({
			ok: true,
			channelId: "ch-1",
			channelSlug: "ntfy-home",
			logId: "log-qh",
		}));
		const dispatcher = new NotificationDispatcher({
			send: sendMock,
		} as unknown as NotificationService);

		// 2026-12-12T16:30:00.000Z + 480min (UTC+8) = 2026-12-13 00:30 (inside 23:00-07:00)
		const midnightUtc = new Date("2026-12-12T16:30:00.000Z");
		// 2026-12-12T10:00:00.000Z + 480min (UTC+8) = 2026-12-12 18:00 (outside 23:00-07:00)
		const eveningUtc = new Date("2026-12-12T10:00:00.000Z");

		const evOffline = makeEvent({ type: "lan.device.offline", severity: "warn" });
		const evOnline = makeEvent({ type: "lan.device.online", severity: "info" });

		const suppressCfg: NotificationTargetConfig = {
			bodyTemplate: "{{event.type}}",
			quietHours: {
				enabled: true,
				start: "23:00",
				end: "07:00",
				mode: "suppress",
				allowTypes: ["lan.device.online"],
				timezoneOffsetMin: 480,
			},
		};

		// Preview reflects quietHoursApplied
		expect(renderNotificationPreview(evOffline, suppressCfg, midnightUtc).quietHoursApplied).toBe(
			"suppressed",
		);
		expect(renderNotificationPreview(evOnline, suppressCfg, midnightUtc).quietHoursApplied).toBeUndefined();

		// Suppressed during quietHours
		const suppressed = await dispatcher.dispatch("del-q1", "sub-1", evOffline, suppressCfg, midnightUtc);
		expect(suppressed.ok).toBe(true);
    expect(suppressed.summary).toContain("quiet hours");
		expect(sendMock).not.toHaveBeenCalled();

		// Whitelisted allowTypes still dispatches during quietHours
		await dispatcher.dispatch("del-q2", "sub-1", evOnline, suppressCfg, midnightUtc);
		expect(sendMock).toHaveBeenCalledTimes(1);

        // Silent mode downgrades level to info
        sendMock.mockClear();
        const silentCfg: NotificationTargetConfig = {
            level: "auto",
            bodyTemplate: "{{event.type}}",
            quietHours: {
                enabled: true,
                start: "23:00",
                end: "07:00",
                mode: "silent",
                timezoneOffsetMin: 480,
            },
        };
        expect(renderNotificationPreview(evOffline, silentCfg, midnightUtc).quietHoursApplied).toBe(
            "silenced",
        );
        await dispatcher.dispatch("del-q3", "sub-1", evOffline, silentCfg, midnightUtc);
        expect(sendMock).toHaveBeenCalledWith(
            expect.objectContaining({ level: "info" }),
            { source: "event-bus" },
        );
		// Outside quietHours dispatches with original level
		sendMock.mockClear();
		await dispatcher.dispatch("del-q4", "sub-1", evOffline, silentCfg, eveningUtc);
		expect(sendMock).toHaveBeenCalledWith(
			expect.objectContaining({ level: "warn" }),
			{ source: "event-bus" },
		);
		const onceCfg: NotificationTargetConfig = { level: "info", bodyTemplate: "{{event.type}}", quietHours: { enabled: true, start: "22:00", end: "08:00", mode: "once", allowTypes: ["lan.device.offline"], timezoneOffsetMin: 480 } };
		const utc0230 = new Date("2026-12-13T18:30:00.000Z");
		expect(getActiveQuietHoursWindowStart(onceCfg.quietHours, utc0230)?.toISOString()).toBe("2026-12-13T14:00:00.000Z");
		expect(renderNotificationPreview(evOnline, onceCfg, utc0230).quietHoursApplied).toBe("suppressed");
		expect(renderNotificationPreview(evOffline, onceCfg, utc0230).quietHoursApplied).toBeUndefined();
	});

	it("classifies opposite, transient-prone, and recovery event types for settle/pairGuard", () => {
		expect(getOppositeEventType("lan.device.offline")).toBe("lan.device.online");
		expect(getOppositeEventType("lan.device.online")).toBe("lan.device.offline");
		expect(getOppositeEventType("service.down")).toBe("service.up");
		expect(getOppositeEventType("service.up")).toBe("service.down");
		expect(getOppositeEventType("client.cpu.high")).toBe("client.cpu.recovered");
		expect(getOppositeEventType("client.cpu.recovered")).toBe("client.cpu.high");
		expect(getOppositeEventType("repo.updated")).toBeNull();

		expect(isTransientProneType("lan.device.offline")).toBe(true);
		expect(isTransientProneType("service.down")).toBe(true);
		expect(isTransientProneType("client.mem.high")).toBe(true);
		expect(isTransientProneType("lan.device.online")).toBe(false);
		expect(isTransientProneType("repo.updated")).toBe(false);

		expect(isRecoveryEventType("lan.device.online")).toBe(true);
		expect(isRecoveryEventType("service.up")).toBe(true);
		expect(isRecoveryEventType("client.mem.recovered")).toBe(true);
		expect(isRecoveryEventType("lan.device.offline")).toBe(false);
		expect(isRecoveryEventType("repo.updated")).toBe(false);
	});
});
