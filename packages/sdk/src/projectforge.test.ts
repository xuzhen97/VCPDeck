import { describe, expect, it, vi } from "vitest";
import { VcpDeckClient } from "./client.js";

describe("SDK projectforge domain", () => {
	it("calls expected REST endpoints for clients, projects, workspaces, and invoke", async () => {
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

		await sdk.projectforge.listClients();
		await sdk.projectforge.listProjects({
			clientId: "c1",
			status: "active",
			q: "demo",
			includeDeleted: true,
			onlineOnly: true,
			page: 2,
			pageSize: 50,
		});
		await sdk.projectforge.upsertWorkspace("c1", {
			alias: "repo",
			path: "D:/repo",
			setActive: true,
		});
		await sdk.projectforge.invoke("c1", "EditCode", {
			projectId: "p1",
			path: "a.ts",
		});

		expect(calls[0]).toMatchObject({
			method: "GET",
			url: "http://127.0.0.1:3001/api/projectforge/clients",
		});
		expect(calls[1]?.url).toContain("/api/projectforge/projects?");
		expect(calls[1]?.url).toContain("clientId=c1");
		expect(calls[1]?.url).toContain("includeDeleted=true");
		expect(calls[2]).toMatchObject({
			method: "POST",
			url: "http://127.0.0.1:3001/api/clients/c1/projectforge/workspaces",
		});
		expect(calls[3]).toMatchObject({
			method: "POST",
			url: "http://127.0.0.1:3001/api/clients/c1/projectforge/invoke",
		});

		await sdk.projectforge.getLocalAuth();
		await sdk.projectforge.getLocalAuth({ reveal: true });
		await sdk.projectforge.setLocalAuth("vcp_pf_custom_token_1234567890");
		await sdk.projectforge.rotateLocalAuth();
		expect(calls[4]).toMatchObject({
			method: "GET",
			url: "http://127.0.0.1:3001/api/projectforge/local-auth",
		});
		expect(calls[5]).toMatchObject({
			method: "GET",
			url: "http://127.0.0.1:3001/api/projectforge/local-auth?reveal=true",
		});
		expect(calls[6]).toMatchObject({
			method: "PUT",
			url: "http://127.0.0.1:3001/api/projectforge/local-auth",
		});
		expect(calls[7]).toMatchObject({
			method: "POST",
			url: "http://127.0.0.1:3001/api/projectforge/local-auth/rotate",
		});
	});
});
