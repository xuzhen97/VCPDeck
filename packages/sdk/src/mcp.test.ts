import { describe, expect, it, vi } from "vitest";
import { VcpDeckClient } from "./client.js";

describe("sdk mcp api", () => {
	it("calls mcp-admin endpoints with URLSearchParams", async () => {
		const fetchMock = vi.fn(async () =>
			new Response(
				JSON.stringify({ data: [], total: 0, page: 1, pageSize: 10, totalPages: 1 }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);
		const client = new VcpDeckClient({
			baseUrl: "http://localhost:3001",
			auth: { type: "bearer", token: "tok" },
			fetch: fetchMock,
		});

		await client.mcp.upstreams.list({ page: 2, pageSize: 10 });
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://localhost:3001/api/mcp-admin/upstreams?page=2&pageSize=10",
			expect.objectContaining({ method: "GET" }),
		);

		await client.mcp.upstreams.sync("siyuan");
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://localhost:3001/api/mcp-admin/upstreams/siyuan/sync",
			expect.objectContaining({ method: "POST" }),
		);

		await client.mcp.profiles.resolvedTools("p1");
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://localhost:3001/api/mcp-admin/profiles/p1/resolved-tools",
			expect.objectContaining({ method: "GET" }),
		);

		await client.mcp.auditLogs.list({ profileSlug: "default", status: "ok" });
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://localhost:3001/api/mcp-admin/audit-logs?profileSlug=default&status=ok",
			expect.objectContaining({ method: "GET" }),
		);

		fetchMock.mockImplementationOnce(
			async () =>
				new Response(
					JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		);
		const rpcRes = await client.mcp.callRpc<{ tools: unknown[] }>(
			"default",
			"tools/list",
			{},
		);
		expect(rpcRes.tools).toEqual([]);
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://localhost:3001/api/mcp/default",
			expect.objectContaining({ method: "POST" }),
		);

		await client.mcp.upstreams.create({
			slug: "github",
			name: "GitHub MCP",
			transport: "stdio",
			command: "npx",
			args: ["-y", "@modelcontextprotocol/server-github"],
			secretEnv: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_tok" },
		});
		expect(fetchMock).toHaveBeenLastCalledWith(
			"http://localhost:3001/api/mcp-admin/upstreams",
			expect.objectContaining({
				method: "POST",
				body: JSON.stringify({
					slug: "github",
					name: "GitHub MCP",
					transport: "stdio",
					command: "npx",
					args: ["-y", "@modelcontextprotocol/server-github"],
					secretEnv: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_tok" },
				}),
			}),
		);
	});
});
