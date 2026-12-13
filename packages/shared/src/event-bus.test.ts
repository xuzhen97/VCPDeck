import { describe, expect, it } from "vitest";
import {
	EVENT_TARGET_TYPES,
	EventBusProtocolError,
	parseCreateEventSubscriptionInput,
	parsePreviewSubscriptionInput,
	parseTargetConfig,
	parseUpdateEventSubscriptionInput,
} from "./event-bus.js";

describe("event-bus shared contracts (ADR-0082)", () => {
	it("includes notification in EVENT_TARGET_TYPES", () => {
		expect(EVENT_TARGET_TYPES).toContain("notification");
	});

	it("parses valid notification targetConfig with maps and inIgnoreCase condition", () => {
		const sub = parseCreateEventSubscriptionInput({
			name: "lan-watch",
			domain: "home",
			topicPatterns: ["lan.device.*"],
			condition: {
				"payload.mac": { inIgnoreCase: ["FE:9D:65:EC:A5:4E", "aa:bb:cc:dd:ee:ff"] },
			},
			targetType: "notification",
			targetConfig: {
				channel: "personal-ntfy",
				level: "auto",
				titleTemplate: "{{event.payload.mac | lower | map:person}}动态",
				bodyTemplate: "{{event.payload.mac | lower | map:person ?? event.payload.alias}} {{event.type | map:action}}",
				tags: ["house", "wifi"],
				clickUrlTemplate: "https://router.local/device/{{event.payload.mac}}",
				markdown: true,
				skipIfEmptyBody: true,
				maps: {
					person: {
						"fe:9d:65:ec:a5:4e": "时鎏",
					},
					action: {
						"lan.device.online": "回来了",
						"lan.device.offline": "离开了",
					},
				},
			},
		});

		expect(sub.targetType).toBe("notification");
		expect(sub.targetConfig).toEqual({
			channel: "personal-ntfy",
			level: "auto",
			titleTemplate: "{{event.payload.mac | lower | map:person}}动态",
			bodyTemplate: "{{event.payload.mac | lower | map:person ?? event.payload.alias}} {{event.type | map:action}}",
			tags: ["house", "wifi"],
			clickUrlTemplate: "https://router.local/device/{{event.payload.mac}}",
			markdown: true,
			skipIfEmptyBody: true,
			maps: {
				person: {
					"fe:9d:65:ec:a5:4e": "时鎏",
				},
				action: {
					"lan.device.online": "回来了",
					"lan.device.offline": "离开了",
				},
			},
		});
	});

	it("rejects notification targetConfig without bodyTemplate", () => {
		expect(() =>
			parseTargetConfig("notification", {
				titleTemplate: "only title",
			}),
		).toThrow(EventBusProtocolError);
	});

	it("rejects invalid notification level and invalid maps table name", () => {
		expect(() =>
			parseTargetConfig("notification", {
				level: "fatal",
				bodyTemplate: "hello",
			}),
		).toThrow(EventBusProtocolError);

		expect(() =>
			parseTargetConfig("notification", {
				bodyTemplate: "hello",
				maps: {
					"bad table!": { a: "b" },
				},
			}),
		).toThrow(EventBusProtocolError);
	});

	it("rejects blank clickUrlTemplate when explicitly whitespace", () => {
		expect(() =>
			parseTargetConfig("notification", {
				bodyTemplate: "hello",
				clickUrlTemplate: "   ",
			}),
		).toThrow(EventBusProtocolError);
	});

	it("rejects invalid inIgnoreCase condition", () => {
		expect(() =>
			parseCreateEventSubscriptionInput({
				name: "bad-cond",
				topicPatterns: ["*"],
				condition: {
					"payload.mac": { inIgnoreCase: [] },
				},
				targetType: "notification",
				targetConfig: { bodyTemplate: "ok" },
			}),
		).toThrow(EventBusProtocolError);

		expect(() =>
			parseUpdateEventSubscriptionInput(
				{
					condition: {
						"payload.mac": { inIgnoreCase: ["   "] },
					},
				},
				"notification",
			),
		).toThrow(EventBusProtocolError);
	});

	it("parses preview subscription input with eventId or sampleEvent", () => {
		const byId = parsePreviewSubscriptionInput({
			eventId: "evt_123",
			domain: "home",
			topicPatterns: ["lan.*"],
			targetType: "notification",
			targetConfig: { bodyTemplate: "{{event.type}}" },
		});
		expect(byId.eventId).toBe("evt_123");
		expect(byId.sampleEvent).toBeUndefined();

		const bySample = parsePreviewSubscriptionInput({
			sampleEvent: {
				domain: "home",
				type: "lan.device.online",
				payload: { mac: "FE:9D:65:EC:A5:4E" },
			},
			domain: "home",
			topicPatterns: ["lan.device.*"],
			condition: {
				"payload.mac": { inIgnoreCase: ["fe:9d:65:ec:a5:4e"] },
			},
			targetType: "notification",
			targetConfig: { bodyTemplate: "{{event.payload.mac}}" },
		});
		expect(bySample.sampleEvent?.source).toBe("preview");
		expect(bySample.sampleEvent?.domain).toBe("home");

		expect(() =>
			parsePreviewSubscriptionInput({
				topicPatterns: ["*"],
				targetType: "notification",
				targetConfig: { bodyTemplate: "x" },
			}),
		).toThrow(EventBusProtocolError);
	});

	it("parses cooldownScope and notification quietHours (ADR-0083)", () => {
		const created = parseCreateEventSubscriptionInput({
			name: "dundun-home-presence",
			domain: "network",
			topicPatterns: ["lan.device.*"],
			cooldownSec: 300,
			cooldownScope: "subject",
			targetType: "notification",
			targetConfig: {
				bodyTemplate: "{{event.type}}",
				quietHours: {
					enabled: true,
					start: "23:00",
					end: "07:00",
					mode: "suppress",
					allowTypes: ["lan.device.online"],
					timezoneOffsetMin: 480,
				},
			},
		});

		expect(created.cooldownScope).toBe("subject");
		expect(created.targetConfig).toMatchObject({
			quietHours: {
				enabled: true,
				start: "23:00",
				end: "07:00",
				mode: "suppress",
				allowTypes: ["lan.device.online"],
				timezoneOffsetMin: 480,
			},
		});

		expect(() =>
			parseCreateEventSubscriptionInput({
				name: "bad-scope",
				topicPatterns: ["*"],
				cooldownScope: "global" as never,
				targetType: "notification",
				targetConfig: { bodyTemplate: "x" },
			}),
		).toThrow(EventBusProtocolError);

		expect(() =>
			parseTargetConfig("notification", {
				bodyTemplate: "x",
				quietHours: {
					enabled: true,
					start: "25:00",
					end: "07:00",
					mode: "suppress",
				},
			}),
		).toThrow(EventBusProtocolError);

		const onceCfg = parseTargetConfig("notification", { bodyTemplate: "x", quietHours: { enabled: true, start: "22:00", end: "08:00", mode: "once", allowTypes: ["lan.device.offline"], timezoneOffsetMin: 480 } });
		expect((onceCfg as { quietHours?: { mode: string } }).quietHours?.mode).toBe("once");
	});

	it("parses settleSec (0..3600) and notification pairGuard (ADR-0084)", () => {
		const created = parseCreateEventSubscriptionInput({
			name: "dundun-settle",
			domain: "network",
			topicPatterns: ["lan.device.*"],
			settleSec: 180,
			targetType: "notification",
			targetConfig: {
				bodyTemplate: "{{event.type}}",
				pairGuard: true,
			},
		});
		expect(created.settleSec).toBe(180);
		expect(created.targetConfig).toMatchObject({ pairGuard: true });

		const zeroSettle = parseCreateEventSubscriptionInput({
			name: "zero-settle",
			topicPatterns: ["*"],
			settleSec: 0,
			targetType: "notification",
			targetConfig: { bodyTemplate: "ok", pairGuard: false },
		});
		expect(zeroSettle.settleSec).toBe(0);
		expect(zeroSettle.targetConfig).toMatchObject({ pairGuard: false });

		const updated = parseUpdateEventSubscriptionInput(
			{ settleSec: 3600 },
			"notification",
		);
		expect(updated.settleSec).toBe(3600);

		expect(() =>
			parseCreateEventSubscriptionInput({
				name: "neg-settle",
				topicPatterns: ["*"],
				settleSec: -1,
				targetType: "notification",
				targetConfig: { bodyTemplate: "ok" },
			}),
		).toThrow(EventBusProtocolError);

		expect(() =>
			parseCreateEventSubscriptionInput({
				name: "huge-settle",
				topicPatterns: ["*"],
				settleSec: 3601,
				targetType: "notification",
				targetConfig: { bodyTemplate: "ok" },
			}),
		).toThrow(EventBusProtocolError);
	});
});
