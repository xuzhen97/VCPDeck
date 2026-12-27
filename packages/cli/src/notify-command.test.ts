import { describe, expect, it, vi } from "vitest";
import { runNotifyCommand } from "./notify-command.js";

function createMockClient() {
	return {
		notifications: {
			listKinds: vi.fn(async () => [
				{
					kind: "ntfy",
					displayName: "ntfy",
					description: "ntfy push",
					supportsMarkdown: true,
					supportsTags: true,
					supportsClickUrl: true,
					fields: [],
				},
			]),
			listChannels: vi.fn(async () => ({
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
							topic: "vcpdeck",
							authType: "none",
						},
						hasSecret: false,
						proxyId: null,
						proxySlug: null,
						proxyName: null,
						lastTestedAt: null,
						lastTestOk: true,
						lastTestError: null,
						createdAt: "2026-12-12T00:00:00.000Z",
						updatedAt: "2026-12-12T00:00:00.000Z",
					},
				],
				total: 1,
				page: 1,
				pageSize: 20,
			})),
			getChannel: vi.fn(async () => ({
				id: "ch-1",
				slug: "ntfy-main",
				name: "主力通知",
				description: "",
				kind: "ntfy",
				enabled: true,
				isDefault: true,
				config: {
					serverUrl: "https://ntfy.sh",
					topic: "vcpdeck",
					authType: "none",
				},
				hasSecret: false,
				proxyId: null,
				proxySlug: null,
				proxyName: null,
				lastTestedAt: null,
				lastTestOk: null,
				lastTestError: null,
				createdAt: "2026-12-12T00:00:00.000Z",
				updatedAt: "2026-12-12T00:00:00.000Z",
			})),
			createChannel: vi.fn(async (input: unknown) => ({
				id: "ch-2",
				...(input as object),
			})),
			updateChannel: vi.fn(async (id: string, input: unknown) => ({
				id,
				slug: id,
				...(input as object),
			})),
			deleteChannel: vi.fn(async () => ({ deleted: true as const })),
			testChannel: vi.fn(async () => ({
				ok: true,
				logId: "log-1",
				channelId: "ch-1",
				channelSlug: "ntfy-main",
				channelKind: "ntfy" as const,
				providerMessageId: "msg-1",
				statusCode: 200,
				latencyMs: 32,
				errorMessage: null,
			})),
			send: vi.fn(async () => ({
				ok: true,
				logId: "log-2",
				channelId: "ch-1",
				channelSlug: "ntfy-main",
				channelKind: "ntfy" as const,
				providerMessageId: "msg-2",
				statusCode: 200,
				latencyMs: 45,
				errorMessage: null,
			})),
			listLogs: vi.fn(async () => ({
				items: [],
				total: 0,
				page: 1,
				pageSize: 20,
			})),
		},
	};
}

describe("cli notify command", () => {
	it("dispatches send, channel add/test, and logs with --json", async () => {
		const client = createMockClient();
		const output: string[] = [];
		const log = (msg: string) => output.push(msg);

		await runNotifyCommand(
			"send",
			[
				"--title=部署完成",
				"--body=全部服务正常",
				"--channel=ntfy-main",
				"--level=warn",
				"--tags=rocket,vcp",
				"--markdown",
				"--json",
			],
			{ client: client as any, log },
		);
		expect(client.notifications.send).toHaveBeenCalledWith({
			channel: "ntfy-main",
			title: "部署完成",
			body: "全部服务正常",
			level: "warn",
			tags: ["rocket", "vcp"],
			clickUrl: undefined,
			markdown: true,
		});
		expect(JSON.parse(output.at(-1)!)).toMatchObject({ ok: true, logId: "log-2" });

		await runNotifyCommand(
			"channel",
			[
				"add",
				"--slug=ntfy-ops",
				"--name=运维告警",
				"--server-url=https://ntfy.example.com",
				"--topic=ops",
				"--auth=bearer",
				"--token=tk_secret",
				"--priority=4",
				"--default",
				"--json",
			],
			{ client: client as any, log },
		);
		expect(client.notifications.createChannel).toHaveBeenCalledWith(
			expect.objectContaining({
				slug: "ntfy-ops",
				isDefault: true,
				config: expect.objectContaining({
					serverUrl: "https://ntfy.example.com",
					topic: "ops",
					authType: "bearer",
					defaultPriority: 4,
				}),
				secret: { token: "tk_secret" },
			}),
		);

		await runNotifyCommand(
			"channel",
			["test", "ntfy-main", "--json"],
			{ client: client as any, log },
		);
		expect(client.notifications.testChannel).toHaveBeenCalledWith("ntfy-main", {
			title: undefined,
			body: undefined,
		});

		await runNotifyCommand(
			"logs",
			["--channel=ntfy-main", "--status=sent", "--page=2", "--json"],
			{ client: client as any, log },
		);
		expect(client.notifications.listLogs).toHaveBeenCalledWith({
			channel: "ntfy-main",
			status: "sent",
			source: undefined,
			page: 2,
			pageSize: undefined,
		});
	});

	it("supports qqbot multi-group channel add, update, and list", async () => {
		const client = createMockClient();
		client.notifications.listChannels.mockResolvedValueOnce({
			items: [
				{
					id: "ch-qq",
					slug: "qq-yinyue",
					name: "银月群推送",
					description: "",
					kind: "qqbot",
					enabled: true,
					isDefault: false,
					config: {
						appId: "1906812435",
						groupOpenIds: ["GROUP_1", "GROUP_2"],
					},
					hasSecret: true,
					proxyId: null,
					proxySlug: null,
					proxyName: null,
					lastTestedAt: null,
					lastTestOk: true,
					lastTestError: null,
					createdAt: "2026-12-27T00:00:00.000Z",
					updatedAt: "2026-12-27T00:00:00.000Z",
				} as any,
			],
			total: 1,
			page: 1,
			pageSize: 20,
		});
		client.notifications.getChannel.mockResolvedValueOnce({
			id: "ch-qq",
			slug: "qq-yinyue",
			name: "银月群推送",
			description: "",
			kind: "qqbot",
			enabled: true,
			isDefault: false,
			config: {
				appId: "1906812435",
				groupOpenIds: ["GROUP_1"],
			},
			hasSecret: true,
			proxyId: null,
			proxySlug: null,
			proxyName: null,
			lastTestedAt: null,
			lastTestOk: null,
			lastTestError: null,
			createdAt: "2026-12-27T00:00:00.000Z",
			updatedAt: "2026-12-27T00:00:00.000Z",
		} as any);

		const output: string[] = [];
		const log = (msg: string) => output.push(msg);

		await runNotifyCommand("channel", ["list"], { client: client as any, log });
		expect(output.at(-1)).toContain("app=1906812435 (2群)");

		await runNotifyCommand(
			"channel",
			[
				"add",
				"--kind=qqbot",
				"--slug=qq-yinyue",
				"--name=银月群推送",
				"--app-id=1906812435",
				"--app-secret=sec_qq",
				"--group-open-ids=GROUP_1,GROUP_2",
				"--sandbox",
				"--json",
			],
			{ client: client as any, log },
		);
		expect(client.notifications.createChannel).toHaveBeenCalledWith(
			expect.objectContaining({
				kind: "qqbot",
				slug: "qq-yinyue",
				config: {
					appId: "1906812435",
					groupOpenIds: ["GROUP_1", "GROUP_2"],
					sandbox: true,
				},
				secret: { appSecret: "sec_qq" },
			}),
		);

		await runNotifyCommand(
			"channel",
			[
				"update",
				"qq-yinyue",
				"--group-open-ids=GROUP_1,GROUP_3",
				"--app-secret=sec_new",
				"--json",
			],
			{ client: client as any, log },
		);
		expect(client.notifications.updateChannel).toHaveBeenCalledWith(
			"qq-yinyue",
			expect.objectContaining({
				config: {
					appId: "1906812435",
					groupOpenIds: ["GROUP_1", "GROUP_3"],
				},
				secret: { appSecret: "sec_new" },
			}),
		);
	});
});
