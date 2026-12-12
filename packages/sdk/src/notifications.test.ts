import { describe, expect, it, vi } from "vitest";
import { VcpDeckClient } from "./client.js";

describe("sdk notifications api", () => {
	it("calls notification REST endpoints with expected methods, paths, and payloads", async () => {
		const fetchMock = vi.fn(async () => {
			return new Response(JSON.stringify({ ok: true, items: [], total: 0 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});

		const client = new VcpDeckClient({
			baseUrl: "http://127.0.0.1:3000",
			auth: { type: "bearer", token: "tok-1" },
			fetch: fetchMock as unknown as typeof fetch,
		});

		await client.notifications.listKinds();
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://127.0.0.1:3000/api/notifications/kinds",
			expect.objectContaining({ method: "GET" }),
		);

		await client.notifications.listChannels({ page: 2, pageSize: 10 });
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://127.0.0.1:3000/api/notifications/channels?page=2&pageSize=10",
			expect.objectContaining({ method: "GET" }),
		);

		await client.notifications.createChannel({
			slug: "ntfy-main",
			name: "主力通知",
			kind: "ntfy",
			config: {
				serverUrl: "https://ntfy.sh",
				topic: "vcpdeck-test",
				authType: "none",
			},
			isDefault: true,
		});
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://127.0.0.1:3000/api/notifications/channels",
			expect.objectContaining({ method: "POST" }),
		);

		await client.notifications.testChannel("ntfy-main", {
			title: "测试",
			body: "hello",
		});
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://127.0.0.1:3000/api/notifications/channels/ntfy-main/test",
			expect.objectContaining({ method: "POST" }),
		);

		await client.notifications.send({
			title: "任务完成",
			body: "构建通过",
			level: "info",
			tags: ["white_check_mark"],
		});
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://127.0.0.1:3000/api/notifications/send",
			expect.objectContaining({ method: "POST" }),
		);

		await client.notifications.listLogs({
			channel: "ntfy-main",
			status: "sent",
			source: "cli",
			page: 1,
			pageSize: 20,
		});
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://127.0.0.1:3000/api/notifications/logs?channel=ntfy-main&status=sent&source=cli&page=1&pageSize=20",
			expect.objectContaining({ method: "GET" }),
		);
	});
});
