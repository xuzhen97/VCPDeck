import { describe, expect, it, vi } from "vitest";
import type { ActorContext, McpToolInfo } from "@vcpdeck/shared";
import { McpGatewayService } from "./mcp-gateway.service.js";
import type { ResolvedProfileContext } from "./mcp-catalog.service.js";

const ACTOR: ActorContext = {
	identityId: "id-1",
	displayName: "tester",
	isAdmin: true,
	credentialId: "cred-1",
	sessionId: null,
	source: "cli",
	requestId: "req-1",
};

function makeTool(
	upstreamSlug: string,
	rawName: string,
	summary: string,
	required: string[] = [],
): McpToolInfo {
	return {
		id: `t-${upstreamSlug}-${rawName}`,
		upstreamId: `u-${upstreamSlug}`,
		upstreamSlug,
		rawName,
		exposedName: `${upstreamSlug}__${rawName}`,
		summary,
		description: summary,
		compactedSchema: {
			type: "object",
			required,
			properties: Object.fromEntries(
				required.map((k) => [k, { type: "string" }]),
			),
		},
		riskLevel: "read",
		schemaHash: "hash",
		updatedAt: new Date().toISOString(),
	};
}

function makeResolved(mode: "lazy-meta" | "eager"): ResolvedProfileContext {
	return {
		profileId: "p1",
		profileSlug: "default",
		profileName: "Default",
		exposureMode: mode,
		pinnedTools: mode === "lazy-meta" ? ["vcpdeck__list_machines"] : [],
		maxOutputBytes: 1024,
		bindings: [
			{
				id: "b1",
				upstreamId: "u-vcpdeck",
				upstreamSlug: "vcpdeck",
				upstreamName: "VCPDeck",
				allowTools: [],
				denyTools: [],
			},
			{
				id: "b2",
				upstreamId: "u-notes",
				upstreamSlug: "notes",
				upstreamName: "Notes",
				allowTools: [],
				denyTools: [],
			},
		],
		tools: [
			makeTool("vcpdeck", "list_machines", "列出所有在线机器"),
			makeTool("notes", "search_docs", "检索笔记文档", ["query"]),
			makeTool("notes", "read_doc", "读取指定笔记正文", ["id"]),
		],
	};
}

describe("McpGatewayService", () => {
	it("exposes 4 meta tools + pinned tools in lazy-meta mode and supports initialize/DELETE", async () => {
		const resolved = makeResolved("lazy-meta");
		const catalog = {
			resolveProfile: vi.fn().mockResolvedValue(resolved),
			invokeResolvedTool: vi.fn(),
		};
		const prisma = { mcpAuditLog: { create: vi.fn().mockResolvedValue({}) } };
		const gw = new McpGatewayService(catalog as any, prisma as any);

		const init = await gw.handleRpc(
			"default",
			{
				jsonrpc: "2.0",
				id: 1,
				method: "initialize",
				params: { protocolVersion: "2025-03-26" },
			},
			ACTOR,
		);
		expect(init.statusCode).toBe(200);
		expect(init.sessionId).toBeTruthy();
		expect(init.protocolVersion).toBe("2025-03-26");

		const list = await gw.handleRpc(
			"default",
			{ jsonrpc: "2.0", id: 2, method: "tools/list" },
			ACTOR,
			init.sessionId,
		);
		const tools = (list.body!.result as { tools: Array<{ name: string }> }).tools;
		expect(tools.map((t) => t.name)).toEqual([
			"mcp_list_catalog",
			"mcp_search_tools",
			"mcp_describe_tools",
			"mcp_call_tool",
			"vcpdeck__list_machines",
		]);

		expect(gw.deleteSession(init.sessionId!)).toBe(true);
		expect(gw.deleteSession(init.sessionId!)).toBe(false);
	});

	it("supports search with schema, validation error guidance, and concrete routing via meta tools", async () => {
		const resolved = makeResolved("lazy-meta");
		const invokeResolvedTool = vi.fn().mockResolvedValue({
			result: { content: [{ type: "text", text: '{"hits":[]}' }] },
			outputBytes: 11,
			truncated: false,
			durationMs: 5,
			errorCode: null,
		});
		const catalog = {
			resolveProfile: vi.fn().mockResolvedValue(resolved),
			invokeResolvedTool,
		};
		const prisma = { mcpAuditLog: { create: vi.fn().mockResolvedValue({}) } };
		const gw = new McpGatewayService(catalog as any, prisma as any);

		// 1. 搜索笔记，命中<=3 自动附带 schema
		const searchRes = await gw.handleRpc(
			"default",
			{
				jsonrpc: "2.0",
				id: 10,
				method: "tools/call",
				params: { name: "mcp_search_tools", arguments: { query: "笔记" } },
			},
			ACTOR,
		);
		const searchText = (
			searchRes.body!.result as { content: Array<{ text: string }> }
		).content[0]!.text;
		const parsedSearch = JSON.parse(searchText) as {
			tools: Array<{ name: string; inputSchema?: unknown }>;
		};
		expect(parsedSearch.tools).toHaveLength(2);
		expect(parsedSearch.tools[0]?.inputSchema).toBeDefined();

		// 2. 缺参调用应被网关本地拦截并返回 schema，不打向上游
		const badCall = await gw.handleRpc(
			"default",
			{
				jsonrpc: "2.0",
				id: 11,
				method: "tools/call",
				params: {
					name: "mcp_call_tool",
					arguments: { name: "notes__search_docs", arguments: {} },
				},
			},
			ACTOR,
		);
		expect((badCall.body!.result as { isError?: boolean }).isError).toBe(true);
		expect(invokeResolvedTool).not.toHaveBeenCalled();

		// 3. 正确参数调用应路由到 catalog.invokeResolvedTool
		const goodCall = await gw.handleRpc(
			"default",
			{
				jsonrpc: "2.0",
				id: 12,
				method: "tools/call",
				params: {
					name: "mcp_call_tool",
					arguments: {
						name: "notes__search_docs",
						arguments: { query: "mcp" },
					},
				},
			},
			ACTOR,
		);
		expect((goodCall.body!.result as { isError?: boolean }).isError).toBeUndefined();
		expect(invokeResolvedTool).toHaveBeenCalledTimes(1);

		// 4. 调用未在 Profile 中的工具被拒绝并记录 denied 审计
		const deniedCall = await gw.handleRpc(
			"default",
			{
				jsonrpc: "2.0",
				id: 13,
				method: "tools/call",
				params: {
					name: "mcp_call_tool",
					arguments: { name: "notes__delete_all", arguments: {} },
				},
			},
			ACTOR,
		);
		expect((deniedCall.body!.result as { isError?: boolean }).isError).toBe(
			true,
		);
		expect(prisma.mcpAuditLog.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({ status: "denied" }),
			}),
		);
	});

	it("exposes all concrete tools directly in eager mode", async () => {
		const resolved = makeResolved("eager");
		const catalog = {
			resolveProfile: vi.fn().mockResolvedValue(resolved),
			invokeResolvedTool: vi.fn(),
		};
		const gw = new McpGatewayService(catalog as any, {} as any);

		const list = await gw.handleRpc(
			"default",
			{ jsonrpc: "2.0", id: 20, method: "tools/list" },
			ACTOR,
		);
		const tools = (list.body!.result as { tools: Array<{ name: string }> }).tools;
		expect(tools.map((t) => t.name)).toEqual([
			"vcpdeck__list_machines",
			"notes__search_docs",
			"notes__read_doc",
		]);
	});
});
