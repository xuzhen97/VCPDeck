import { describe, expect, it, vi } from "vitest";
import { VcpDeckClient } from "./client.js";

describe("SDK vcpBridge domain", () => {
	it("calls expected REST endpoints for config, agents, memory search, diary write, and OneRing", async () => {
		const calls: Array<{ url: string; method: string; body?: string }> = [];
		const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({
				url: String(input),
				method: init?.method ?? "GET",
				body: typeof init?.body === "string" ? init.body : undefined,
			});
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		});

		const sdk = new VcpDeckClient({
			baseUrl: "http://127.0.0.1:3001",
			auth: { type: "bearer", token: "vcp_tok" },
			fetch: fetchMock as typeof fetch,
		});

		await sdk.vcpBridge.getConfig();
		await sdk.vcpBridge.updateConfig({ enabled: true, vcpUrl: "http://127.0.0.1:6005" });
		await sdk.vcpBridge.probeHealth();
		await sdk.vcpBridge.listAgents({ enabledOnly: true, q: "Kerr", page: 1, pageSize: 50 });
		await sdk.vcpBridge.createAgent({ name: "Kerr", diaries: ["Kerr"] });
		await sdk.vcpBridge.searchMemory({
			agentName: "Kerr",
			query: "ProjectForge",
			conversation: [{ role: "user", content: "hi" }],
		});
		await sdk.vcpBridge.writeDiary({
			agentName: "Kerr",
			content: "测试记录",
			tags: ["VCPDeck"],
		});
		await sdk.vcpBridge.readOneRing("Kerr", {
			limit: 15,
			sinceId: 10,
			excludeSource: "ClaudeCode",
		});
		await sdk.vcpBridge.recordOneRing({
			agentName: "Kerr",
			assistantText: "已完成测试",
		});

		expect(calls[0]).toMatchObject({ method: "GET", url: "http://127.0.0.1:3001/api/vcp-bridge/config" });
		expect(calls[1]).toMatchObject({ method: "PUT", url: "http://127.0.0.1:3001/api/vcp-bridge/config" });
		expect(calls[2]).toMatchObject({ method: "POST", url: "http://127.0.0.1:3001/api/vcp-bridge/probe" });
		expect(calls[3]?.url).toContain("/api/vcp-bridge/agents?");
		expect(calls[3]?.url).toContain("enabledOnly=true");
		expect(calls[4]).toMatchObject({ method: "POST", url: "http://127.0.0.1:3001/api/vcp-bridge/agents" });
		expect(calls[5]).toMatchObject({ method: "POST", url: "http://127.0.0.1:3001/api/vcp-bridge/memory/search" });
		expect(calls[6]).toMatchObject({ method: "POST", url: "http://127.0.0.1:3001/api/vcp-bridge/diary" });
		expect(calls[7]).toMatchObject({
			method: "GET",
			url: "http://127.0.0.1:3001/api/vcp-bridge/onering/Kerr?limit=15&sinceId=10&excludeSource=ClaudeCode",
		});
		expect(calls[8]).toMatchObject({ method: "POST", url: "http://127.0.0.1:3001/api/vcp-bridge/onering/sync" });
	});
});
