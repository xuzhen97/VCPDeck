import { describe, expect, it, vi } from "vitest";
import { QqbotNotificationProvider } from "./qqbot.provider.js";

describe("QqbotNotificationProvider", () => {
	it("fetches access_token once, caches it across multi-group delivery, and formats message", async () => {
		const provider = new QqbotNotificationProvider();
		const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
			const url = String(input);
			if (url.endsWith("/app/getAppAccessToken")) {
				return new Response(
					JSON.stringify({ access_token: "qq_tok_1", expires_in: 7200 }),
					{ status: 200 },
				);
			}
			if (url.includes("/v2/groups/GROUP_A/messages")) {
				return new Response(JSON.stringify({ id: "m-a" }), { status: 200 });
			}
			if (url.includes("/v2/groups/GROUP_B/messages")) {
				return new Response(JSON.stringify({ id: "m-b" }), { status: 200 });
			}
			return new Response("not found", { status: 404 });
		});

		const res = await provider.send(
			{
				title: "系统告警",
				body: "CPU 持续高于 90%",
				level: "urgent",
				clickUrl: "https://vcpdeck.local/nodes/1",
			},
			{
				config: {
					appId: "1906812435",
					groupOpenIds: ["GROUP_A", "GROUP_B"],
				},
				secret: { appSecret: "sec_qq_1" },
				fetcher: fetcher as unknown as typeof fetch,
			},
		);

		expect(res).toEqual({
			ok: true,
			providerMessageId: "m-a,m-b",
			statusCode: 200,
			errorMessage: null,
		});

		// 1 次 token 请求 + 2 次群发送
		expect(fetcher).toHaveBeenCalledTimes(3);
		const [, groupACall] = fetcher.mock.calls;
		expect(String(groupACall?.[0])).toBe(
			"https://api.sgroup.qq.com/v2/groups/GROUP_A/messages",
		);
		const initA = groupACall?.[1] as RequestInit;
		expect((initA.headers as Record<string, string>).Authorization).toBe(
			"QQBot qq_tok_1",
		);
		expect(JSON.parse(String(initA.body))).toEqual({
			msg_type: 0,
			content:
				"[URGENT] 【系统告警】\nCPU 持续高于 90%\n详情: https://vcpdeck.local/nodes/1",
		});

		// 再次发送命中缓存，不再请求 getAppAccessToken
		const res2 = await provider.send(
			{
				body: "恢复正常",
				level: "info",
				extras: { groupOpenIds: ["GROUP_B"] },
			},
			{
				config: {
					appId: "1906812435",
					groupOpenIds: ["GROUP_A", "GROUP_B"],
				},
				secret: { appSecret: "sec_qq_1" },
				fetcher: fetcher as unknown as typeof fetch,
			},
		);
		expect(res2.ok).toBe(true);
		expect(res2.providerMessageId).toBe("m-b");
		expect(fetcher).toHaveBeenCalledTimes(4);
	});

	it("routes to sandbox host, retries once on 401 token expiration, and translates 40034105", async () => {
		const provider = new QqbotNotificationProvider();
		let tokenSeq = 0;
		let groupAFirstAttempt = true;

		const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.endsWith("/app/getAppAccessToken")) {
				tokenSeq += 1;
				return new Response(
					JSON.stringify({ access_token: `tok_${tokenSeq}`, expires_in: 7200 }),
					{ status: 200 },
				);
			}
			if (url.startsWith("https://sandbox.api.sgroup.qq.com/v2/groups/GROUP_A/messages")) {
				if (groupAFirstAttempt) {
					groupAFirstAttempt = false;
					return new Response(
						JSON.stringify({ err_code: 40012002, message: "Token错误" }),
						{ status: 401 },
					);
				}
				expect(
					(init?.headers as Record<string, string> | undefined)?.Authorization,
				).toBe("QQBot tok_2");
				return new Response(JSON.stringify({ id: "m-retry-ok" }), { status: 200 });
			}
			if (url.startsWith("https://sandbox.api.sgroup.qq.com/v2/groups/GROUP_B/messages")) {
				return new Response(
					JSON.stringify({ code: 40034105, message: "no active permission" }),
					{ status: 400 },
				);
			}
			return new Response("unexpected", { status: 500 });
		});

		const res = await provider.send(
			{ body: "沙箱测试", level: "warn" },
			{
				config: {
					appId: "1906812435",
					groupOpenIds: ["GROUP_A", "GROUP_B"],
					sandbox: true,
				},
				secret: { appSecret: "sec_sandbox" },
				fetcher: fetcher as unknown as typeof fetch,
			},
		);

		expect(res.ok).toBe(false);
		expect(res.providerMessageId).toBe("m-retry-ok");
		expect(res.statusCode).toBe(400);
		expect(res.errorMessage).toContain("部分群发送失败 (成功 1/2)");
		expect(res.errorMessage).toContain("[GROUP_B]");
		expect(res.errorMessage).toContain("40034105");
		expect(res.errorMessage).toContain("手机端 QQ");
	});

	it("redacts appSecret and access_token from error responses", async () => {
		const provider = new QqbotNotificationProvider();
		const fetcher = vi.fn(async () =>
			new Response(
				JSON.stringify({
					code: 100016,
					message: "invalid secret super_secret_xyz",
				}),
				{ status: 200 },
			),
		);

		const res = await provider.send(
			{ body: "hello", level: "info" },
			{
				config: {
					appId: "1906812435",
					groupOpenIds: ["GROUP_A"],
				},
				secret: { appSecret: "super_secret_xyz" },
				fetcher: fetcher as unknown as typeof fetch,
			},
		);

		expect(res.ok).toBe(false);
		expect(res.statusCode).toBe(200);
		expect(res.errorMessage).toContain("code=100016");
		expect(res.errorMessage).toContain("***");
		expect(res.errorMessage).not.toContain("super_secret_xyz");
	});
});
