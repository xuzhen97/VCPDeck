import { describe, expect, it, vi } from "vitest";
import { NtfyNotificationProvider } from "./ntfy.provider.js";

describe("NtfyNotificationProvider", () => {
	it("publishes JSON body with non-ASCII Chinese title and bearer auth", async () => {
		const provider = new NtfyNotificationProvider();
		const fetcher = vi.fn(async () =>
			new Response(JSON.stringify({ id: "ntfy-msg-1" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);

		const res = await provider.send(
			{
				title: "部署完成通知 🚀",
				body: "全部服务运行正常",
				level: "warn",
				tags: ["vcpdeck", "deploy"],
				clickUrl: "https://example.com/jobs/1",
				markdown: true,
			},
			{
				config: {
					serverUrl: "https://ntfy.example.com/",
					topic: "vcpdeck-ops",
					authType: "bearer",
					defaultTags: ["vcpdeck", "server"],
					timeoutMs: 5000,
				},
				secret: { token: "tk_super_secret" },
				fetcher,
			},
		);

		expect(res).toEqual({
			ok: true,
			providerMessageId: "ntfy-msg-1",
			statusCode: 200,
			errorMessage: null,
		});
		expect(fetcher).toHaveBeenCalledTimes(1);
		const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe("https://ntfy.example.com");
		expect(init.method).toBe("POST");
		const headers = init.headers as Record<string, string>;
		expect(headers["Content-Type"]).toBe("application/json");
		expect(headers.Authorization).toBe("Bearer tk_super_secret");
		expect(headers["X-Title"]).toBeUndefined();

		const body = JSON.parse(String(init.body));
		expect(body).toEqual({
			topic: "vcpdeck-ops",
			title: "部署完成通知 🚀",
			message: "全部服务运行正常",
			priority: 4,
			tags: ["vcpdeck", "server", "deploy"],
			click: "https://example.com/jobs/1",
			markdown: true,
		});
	});

	it("supports basic auth, extras.priority override, and redacts secrets on error", async () => {
		const provider = new NtfyNotificationProvider();
		const basicCred = Buffer.from("alice:p@ssword123", "utf8").toString("base64");
		const fetcher = vi.fn(async () =>
			new Response(
				JSON.stringify({
					error: `unauthorized basic ${basicCred} password p@ssword123`,
				}),
				{ status: 401, headers: { "Content-Type": "application/json" } },
			),
		);

		const res = await provider.send(
			{
				body: "test",
				level: "info",
				extras: { priority: 5 },
			},
			{
				config: {
					serverUrl: "https://ntfy.sh",
					topic: "alerts",
					authType: "basic",
					username: "alice",
					defaultPriority: 2,
				},
				secret: { password: "p@ssword123" },
				fetcher,
			},
		);

		const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
		const headers = init.headers as Record<string, string>;
		expect(headers.Authorization).toBe(`Basic ${basicCred}`);
		expect(JSON.parse(String(init.body)).priority).toBe(5);

		expect(res.ok).toBe(false);
		expect(res.statusCode).toBe(401);
		expect(res.errorMessage).not.toContain("p@ssword123");
		expect(res.errorMessage).not.toContain(basicCred);
		expect(res.errorMessage).toContain("***");
	});

	it("handles network/timeout exceptions with token redaction", async () => {
		const provider = new NtfyNotificationProvider();
		const fetcher = vi.fn(async () => {
			throw new Error("connect failed with token tk_secret_xyz");
		});

		const res = await provider.send(
			{ body: "hello", level: "urgent" },
			{
				config: {
					serverUrl: "https://ntfy.sh",
					topic: "alerts",
					authType: "bearer",
				},
				secret: { token: "tk_secret_xyz" },
				fetcher,
			},
		);

		expect(res.ok).toBe(false);
		expect(res.statusCode).toBeNull();
		expect(res.errorMessage).not.toContain("tk_secret_xyz");
		expect(res.errorMessage).toContain("***");
	});
});
