import type { VcpDeckClient } from "@vcpdeck/sdk";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { NotificationsPanel } from "./notifications-panel";

describe("NotificationsPanel", () => {
	it("renders channels, triggers test push, and sends manual notification", async () => {
		const listKinds = vi.fn(async () => [
			{
				kind: "ntfy",
				displayName: "ntfy",
				description: "ntfy 推送服务",
				supportsMarkdown: true,
				supportsTags: true,
				supportsClickUrl: true,
				fields: [],
			},
		]);
		const listChannels = vi.fn(async () => ({
			items: [
				{
					id: "ch-1",
					slug: "ntfy-main",
					name: "主力通知",
					description: "",
					kind: "ntfy",
					enabled: true,
					isDefault: true,
					config: {
						serverUrl: "https://ntfy.sh",
						topic: "vcpdeck-ops",
						authType: "bearer",
					},
					hasSecret: true,
					proxyId: null,
					proxySlug: null,
					proxyName: null,
					lastTestedAt: null,
					lastTestOk: null,
					lastTestError: null,
					createdAt: "2026-12-12T00:00:00.000Z",
					updatedAt: "2026-12-12T00:00:00.000Z",
				},
			],
			total: 1,
			page: 1,
			pageSize: 100,
		}));
		const listLogs = vi.fn(async () => ({
			items: [
				{
					id: "log-1",
					channelId: "ch-1",
					channelSlug: "ntfy-main",
					channelKind: "ntfy",
					source: "api",
					title: "构建完成",
					level: "info",
					status: "sent",
					providerMessageId: "msg-1",
					statusCode: 200,
					errorMessage: null,
					latencyMs: 36,
					createdAt: "2026-12-12T01:00:00.000Z",
				},
			],
			total: 1,
			page: 1,
			pageSize: 15,
		}));
		const testChannel = vi.fn(async () => ({
			ok: true,
			logId: "log-2",
			channelId: "ch-1",
			channelSlug: "ntfy-main",
			channelKind: "ntfy",
			providerMessageId: "msg-2",
			statusCode: 200,
			latencyMs: 42,
			errorMessage: null,
		}));
		const send = vi.fn(async () => ({
			ok: true,
			logId: "log-3",
			channelId: "ch-1",
			channelSlug: "ntfy-main",
			channelKind: "ntfy",
			providerMessageId: "msg-3",
			statusCode: 200,
			latencyMs: 28,
			errorMessage: null,
		}));

		const sdk = {
			auth: {
				me: async () => ({
					id: "id1",
					username: "admin",
					displayName: "Admin",
					isAdmin: true,
					disabledAt: null,
					createdAt: "2026-12-12T00:00:00.000Z",
				}),
			},
			proxies: {
				list: vi.fn(async () => ({
					data: [],
					total: 0,
					page: 1,
					pageSize: 100,
					totalPages: 0,
				})),
			},
			notifications: {
				listKinds,
				listChannels,
				listLogs,
				testChannel,
				send,
				createChannel: vi.fn(),
				updateChannel: vi.fn(),
				deleteChannel: vi.fn(),
			},
		};

		render(
			<SdkProvider client={sdk as unknown as VcpDeckClient}>
				<AuthProvider>
					<NotificationsPanel />
				</AuthProvider>
			</SdkProvider>,
		);

		expect(await screen.findByText("主力通知")).toBeVisible();
		expect(screen.getByText(/topic=vcpdeck-ops/)).toBeVisible();
		expect(await screen.findByText("构建完成")).toBeVisible();

		await userEvent.click(screen.getByRole("button", { name: "测试推送" }));
		expect(testChannel).toHaveBeenCalledWith("ch-1", {});
		expect(await screen.findByText(/测试推送成功/)).toBeVisible();

		await userEvent.click(screen.getByRole("button", { name: "手动发送" }));
		await userEvent.type(screen.getByLabelText("标题（可选）"), "紧急告警");
		await userEvent.type(screen.getByLabelText("正文"), "磁盘使用率超过 90%");
		await userEvent.click(screen.getByRole("button", { name: "发送" }));

		expect(send).toHaveBeenCalledWith({
			title: "紧急告警",
			body: "磁盘使用率超过 90%",
			level: "info",
		});
		expect(await screen.findByText(/通知已发送至 ntfy-main/)).toBeVisible();
	});
});
