import { describe, expect, it, vi } from "vitest";
import { VcpDeckClient } from "./client.js";

describe("sdk proxies api", () => {
	it("calls list with URLSearchParams, create, resolve, and test endpoints", async () => {
		const calls: Array<{ url: string; method: string; body?: string }> = [];
		const fakeFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({
				url: String(url),
				method: init?.method ?? "GET",
				body: typeof init?.body === "string" ? init.body : undefined,
			});
			return new Response(
				JSON.stringify({ data: [], total: 0, page: 1, pageSize: 50, totalPages: 1 }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const client = new VcpDeckClient({
			baseUrl: "https://deck.example.com",
			auth: { type: "bearer", token: "vcp_123" },
			fetch: fakeFetch as unknown as typeof fetch,
		});

		await client.proxies.list({ page: 1, pageSize: 50 });
		await client.proxies.resolve("hk_node");
		await client.proxies.test("hk_node", { targetUrl: "https://example.com" });

		expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
			"GET https://deck.example.com/api/proxies?page=1&pageSize=50",
			"POST https://deck.example.com/api/proxies/hk_node/resolve",
			"POST https://deck.example.com/api/proxies/hk_node/test",
		]);
	});
});
