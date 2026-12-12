import { describe, expect, it } from "vitest";
import {
	mapNotificationLevelToNtfyPriority,
	NotificationProtocolError,
	parseNotificationChannelCreateInput,
	parseNotificationChannelUpdateInput,
	parseNotificationSlug,
	parseNtfyChannelConfig,
	parseSendNotificationInput,
	redactNotificationText,
} from "./notification.js";

describe("shared notification contracts", () => {
	it("validates slugs strictly like outbound proxies", () => {
		expect(parseNotificationSlug("ntfy-main")).toBe("ntfy-main");
		expect(parseNotificationSlug("ops_alert_1")).toBe("ops_alert_1");
		expect(() => parseNotificationSlug("1bad")).toThrow(
			NotificationProtocolError,
		);
		expect(() => parseNotificationSlug("BadCase")).toThrow(
			NotificationProtocolError,
		);
		expect(() => parseNotificationSlug("has space")).toThrow(
			NotificationProtocolError,
		);
	});

	it("validates ntfy config and auth-specific secret requirements", () => {
		const noneChannel = parseNotificationChannelCreateInput({
			slug: "ntfy-public",
			name: "公网 ntfy",
			kind: "ntfy",
			config: {
				serverUrl: "https://ntfy.sh/",
				topic: "vcpdeck-alerts",
				authType: "none",
				defaultTags: ["robot", "vcpdeck"],
			},
		});
		expect(noneChannel.config).toEqual({
			serverUrl: "https://ntfy.sh",
			topic: "vcpdeck-alerts",
			authType: "none",
			defaultTags: ["robot", "vcpdeck"],
		});
		expect(noneChannel.secret).toBeNull();

		expect(() =>
			parseNotificationChannelCreateInput({
				slug: "ntfy-bearer",
				name: "Bearer",
				kind: "ntfy",
				config: {
					serverUrl: "https://ntfy.example.com",
					topic: "ops",
					authType: "bearer",
				},
			}),
		).toThrow(/必须提供对应凭据/);
		const basicChannel = parseNotificationChannelCreateInput({
			slug: "ntfy-basic",
			name: "Basic",
			kind: "ntfy",
			config: {
				serverUrl: "https://ntfy.example.com",
				topic: "ops",
				authType: "basic",
				username: "admin",
				defaultPriority: 4,
			},
			secret: { password: "s3cret-password" },
		});
		expect(basicChannel.secret).toEqual({ password: "s3cret-password" });
		expect(basicChannel.config.defaultPriority).toBe(4);

		expect(() =>
			parseNtfyChannelConfig({
				serverUrl: "https://user:pass@ntfy.sh",
				topic: "ops",
			}),
		).toThrow();
		expect(() =>
			parseNtfyChannelConfig({
				serverUrl: "https://ntfy.sh",
				topic: "bad/topic",
			}),
		).toThrow();
	});

	it("parses update patches preserving omitted secret and clearing null secret", () => {
		const keepSecret = parseNotificationChannelUpdateInput({
			enabled: false,
			isDefault: true,
		});
		expect(keepSecret).toEqual({ enabled: false, isDefault: true });

		const clearSecret = parseNotificationChannelUpdateInput({
			secret: null,
		});
		expect(clearSecret).toEqual({ secret: null });
	});

	it("parses send input, maps levels to ntfy priority, and redacts secrets", () => {
		const input = parseSendNotificationInput({
			channel: "ntfy-main",
			title: "构建完成：VCPDeck",
			body: "全部测试已通过",
			level: "warn",
			tags: "white_check_mark, rocket",
			clickUrl: "https://vcpdeck.local/jobs/123",
			markdown: true,
		});
		expect(input).toEqual({
			channel: "ntfy-main",
			title: "构建完成：VCPDeck",
			body: "全部测试已通过",
			level: "warn",
			tags: ["white_check_mark", "rocket"],
			clickUrl: "https://vcpdeck.local/jobs/123",
			markdown: true,
		});

		expect(mapNotificationLevelToNtfyPriority("info")).toBe(3);
		expect(mapNotificationLevelToNtfyPriority("warn")).toBe(4);
		expect(mapNotificationLevelToNtfyPriority("error")).toBe(5);
		expect(mapNotificationLevelToNtfyPriority("urgent")).toBe(5);

		expect(
			redactNotificationText("Bearer tk_live_12345 failed with pass_abc", [
				"tk_live_12345",
				"pass_abc",
			]),
		).toBe("Bearer *** failed with ***");
	});
});
