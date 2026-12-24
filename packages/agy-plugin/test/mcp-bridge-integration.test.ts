import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectGlobalMcpConflicts } from "../src/core/mcp-conflict-detector.js";
import { listToolCallRecords, loadSettings } from "../src/core/studio-store.js";
import { createStudioMcpHandler } from "../src/mcp/server.js";

function createMockGatewayFetch(options?: {
	tools?: Array<{
		name: string;
		description: string;
		inputSchema: Record<string, unknown>;
	}>;
	fail?: boolean;
}) {
	const tools = options?.tools ?? [
		{
			name: "mcp_list_catalog",
			description: "list catalog",
			inputSchema: { type: "object", properties: {} },
		},
		{
			name: "mcp_search_tools",
			description: "search tools",
			inputSchema: { type: "object", properties: {} },
		},
		{
			name: "mcp_describe_tools",
			description: "describe tools",
			inputSchema: { type: "object", properties: {} },
		},
		{
			name: "mcp_call_tool",
			description: "call tool",
			inputSchema: { type: "object", properties: {} },
		},
		{
			name: "vcpdeck__pinned_demo",
			description: "pinned tool from gateway",
			inputSchema: { type: "object", properties: {} },
		},
		// 测试同名去重：不应覆盖内置 vcp_agents 或本机 pf_health
		{
			name: "vcp_agents",
			description: "shadowed",
			inputSchema: { type: "object", properties: {} },
		},
		{
			name: "pf_health",
			description: "shadowed pf",
			inputSchema: { type: "object", properties: {} },
		},
	];

	return vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
		if (options?.fail) {
			throw new Error("ECONNREFUSED");
		}
		const body = JSON.parse(String(init?.body || "{}")) as {
			id?: number;
			method?: string;
			params?: Record<string, unknown>;
		};
		if (body.method === "initialize") {
			return new Response(
				JSON.stringify({
					jsonrpc: "2.0",
					id: body.id,
					result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } },
				}),
				{
					status: 200,
					headers: {
						"Content-Type": "application/json",
						"Mcp-Session-Id": "sess-gw-1",
					},
				},
			);
		}
		if (body.method === "tools/list") {
			return new Response(
				JSON.stringify({
					jsonrpc: "2.0",
					id: body.id,
					result: { tools },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}
		if (body.method === "tools/call") {
			return new Response(
				JSON.stringify({
					jsonrpc: "2.0",
					id: body.id,
					result: {
						content: [
							{
								type: "text",
								text: JSON.stringify({
									forwarded: body.params?.name,
									args: body.params?.arguments,
								}),
							},
						],
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}
		return new Response(
			JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	}) as unknown as typeof fetch;
}

function createMockPfFetch() {
	return vi.fn(async (input: string | URL | Request) => {
		const url = String(input);
		if (url.endsWith("/health")) {
			return new Response(
				JSON.stringify({ ok: true, data: { status: "ok", version: "0.45.0" } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}
		return new Response(
			JSON.stringify({ ok: true, data: { echoed: true } }),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	}) as unknown as typeof fetch;
}

describe("vcpdeck-studio MCP 网关与本机 PF 集成", () => {
	let dataDir: string;

	beforeEach(() => {
		dataDir = mkdtempSync(join(tmpdir(), "vcpdeck-studio-mcp-bridge-"));
	});

	afterEach(() => {
		rmSync(dataDir, { recursive: true, force: true });
	});

	it("默认开启网关与本机 PF：tools/list 动态聚合、去重且可转发调用并记录实况", async () => {
		const notifications: Array<Record<string, unknown>> = [];
		const gwFetch = createMockGatewayFetch();
		const pfFetch = createMockPfFetch();

		const handler = createStudioMcpHandler({
			dataDir,
			resolveAuth: async () => ({
				server: "https://deck.example.test",
				headers: { Authorization: "Bearer vcp_secret_token_do_not_leak" },
				summary: {
					name: "prod",
					server: "https://deck.example.test",
					authType: "bearer",
					maskedCredential: "vcp_sec...****",
					source: "test",
				},
			}),
			gatewayFetch: gwFetch,
			pfClientOptions: {
				baseUrl: "http://127.0.0.1:49321",
				token: "vcp_pf_secret_token",
				fetch: pfFetch,
			},
			onNotify: (n) => notifications.push(n),
		});

		// 1. initialize 声明 tools.listChanged 与 prompts
		const initRes = (await handler.handleJsonRpc({
			id: 1,
			method: "initialize",
		})) as { result: { capabilities: { tools?: { listChanged?: boolean }; prompts?: unknown } } };
		expect(initRes.result.capabilities.tools?.listChanged).toBe(true);
		expect(initRes.result.capabilities.prompts).toBeDefined();

		// 2. 默认 settings 为双开
		const settings = loadSettings(dataDir);
		expect(settings.mcpGatewayEnabled).toBe(true);
		expect(settings.mcpGatewayProfile).toBe("default");
		expect(settings.pfLocalEnabled).toBe(true);

		// 3. tools/list 包含核心工具、PF 工具、网关工具，且去重不重复暴露同名工具
		const listRes = (await handler.handleJsonRpc({
			id: 2,
			method: "tools/list",
		})) as { result: { tools: Array<{ name: string; description?: string }> } };
		const names = listRes.result.tools.map((t) => t.name);
		expect(names).toContain("vcp_agents");
		expect(names).toContain("pf_health");
		expect(names).toContain("pf_read_code");
		expect(names).toContain("mcp_list_catalog");
		expect(names).toContain("vcpdeck__pinned_demo");
		expect(names.filter((n) => n === "vcp_agents")).toHaveLength(1);
		expect(names.filter((n) => n === "pf_health")).toHaveLength(1);
		expect(
			listRes.result.tools.find((t) => t.name === "pf_health")?.description,
		).not.toBe("shadowed pf");

		// 4. prompts/list 与 resources/list 包含 PF 开发指南
		const promptsRes = (await handler.handleJsonRpc({
			id: 3,
			method: "prompts/list",
		})) as { result: { prompts: Array<{ name: string }> } };
		expect(promptsRes.result.prompts.map((p) => p.name)).toContain(
			"projectforge_development",
		);

		// 5. 转发 pf_health 与 mcp_list_catalog
		const pfCall = await handler.handleToolCall("pf_health", {});
		expect(pfCall.isError).toBeUndefined();
		expect(pfCall.content[0]?.text).toContain('"status": "ok"');

		const gwCall = await handler.handleToolCall("mcp_list_catalog", {
			upstream: "vcpdeck",
		});
		expect(gwCall.isError).toBeUndefined();
		expect(gwCall.content[0]?.text).toContain("mcp_list_catalog");

		// 6. 调用实况记录且无明文 Token 泄露
		const logs = listToolCallRecords({ limit: 10 }, dataDir);
		expect(logs.some((r) => r.toolName === "pf_health")).toBe(true);
		expect(logs.some((r) => r.toolName === "mcp_list_catalog")).toBe(true);
		expect(JSON.stringify(logs)).not.toContain("vcp_secret_token_do_not_leak");
		expect(JSON.stringify(logs)).not.toContain("vcp_pf_secret_token");
	});

	it("可通过 mcpBridgeAction 关闭/开启开关，即时发出 list_changed 通知并拦截已关闭工具", async () => {
		const notifications: Array<Record<string, unknown>> = [];
		const handler = createStudioMcpHandler({
			dataDir,
			resolveAuth: async () => ({
				server: "https://deck.example.test",
				headers: { Authorization: "Bearer test-token" },
				summary: {
					name: "prod",
					server: "https://deck.example.test",
					authType: "bearer",
					maskedCredential: "test...****",
					source: "test",
				},
			}),
			gatewayFetch: createMockGatewayFetch(),
			pfClientOptions: {
				baseUrl: "http://127.0.0.1:49321",
				token: "vcp_pf_test",
				fetch: createMockPfFetch(),
			},
			onNotify: (n) => notifications.push(n),
		});

		// 关闭 PF 与网关
		const saveRes = await handler.handleToolCall("vcpdeck_studio_get_state", {
			mcpBridgeAction: "save",
			mcpBridgeConfig: {
				pfLocalEnabled: false,
				mcpGatewayEnabled: false,
				mcpGatewayProfile: "ops-team",
			},
		});
		expect(saveRes.isError).toBeUndefined();
		expect(notifications).toContainEqual({
			jsonrpc: "2.0",
			method: "notifications/tools/list_changed",
		});

		const saved = loadSettings(dataDir);
		expect(saved.pfLocalEnabled).toBe(false);
		expect(saved.mcpGatewayEnabled).toBe(false);
		expect(saved.mcpGatewayProfile).toBe("ops-team");

		// tools/list 不再暴露 pf_* 与 mcp_*
		const listRes = (await handler.handleJsonRpc({
			id: 10,
			method: "tools/list",
		})) as { result: { tools: Array<{ name: string }> } };
		const names = listRes.result.tools.map((t) => t.name);
		expect(names).toContain("vcp_agents");
		expect(names).not.toContain("pf_health");
		expect(names).not.toContain("mcp_list_catalog");

		// prompts/list 隐藏 PF 指南
		const promptsRes = (await handler.handleJsonRpc({
			id: 11,
			method: "prompts/list",
		})) as { result: { prompts: Array<{ name: string }> } };
		expect(promptsRes.result.prompts).toHaveLength(0);

		// 直接调用被关闭的工具返回清晰错误
		const pfDenied = await handler.handleToolCall("pf_health", {});
		expect(pfDenied.isError).toBe(true);
		expect(pfDenied.content[0]?.text).toContain("中关闭");

		const gwDenied = await handler.handleToolCall("mcp_list_catalog", {});
		expect(gwDenied.isError).toBe(true);
		expect(gwDenied.content[0]?.text).toContain("中关闭");
	});

	it("网关离线时 tools/list 自动回落 4 元工具兜底，不阻塞启动", async () => {
		const handler = createStudioMcpHandler({
			dataDir,
			resolveAuth: async () => ({
				server: "https://deck.example.test",
				headers: { Authorization: "Bearer test-token" },
				summary: {
					name: "prod",
					server: "https://deck.example.test",
					authType: "bearer",
					maskedCredential: "test...****",
					source: "test",
				},
			}),
			gatewayFetch: createMockGatewayFetch({ fail: true }),
			pfClientOptions: {
				baseUrl: "http://127.0.0.1:49321",
				token: "vcp_pf_test",
				fetch: createMockPfFetch(),
			},
		});

		const listRes = (await handler.handleJsonRpc({
			id: 20,
			method: "tools/list",
		})) as { result: { tools: Array<{ name: string }> } };
		const names = listRes.result.tools.map((t) => t.name);
		expect(names).toContain("mcp_list_catalog");
		expect(names).toContain("mcp_search_tools");
		expect(names).toContain("mcp_describe_tools");
		expect(names).toContain("mcp_call_tool");
		expect(names).toContain("vcp_agents");
	});

	it("detectGlobalMcpConflicts 准确识别全局 mcp_config.json 中的重复配置", () => {
		const cfgPath = join(dataDir, "mcp_config.json");
		writeFileSync(
			cfgPath,
			JSON.stringify({
				mcpServers: {
					"vcpdeck-default": {
						type: "streamable-http",
						url: "https://vcpdeck.example.com/api/mcp/default",
					},
					"vcpdeck-pf-local": {
						command: "node",
						args: ["C:\\Users\\demo\\.vcpdeck\\bin\\vcpdeck.cjs", "pf", "mcp"],
					},
					"other-server": {
						command: "npx",
						args: ["some-other-mcp"],
					},
				},
			}),
			"utf8",
		);

		const report = detectGlobalMcpConflicts({ configPath: cfgPath });
		expect(report.exists).toBe(true);
		expect(report.duplicateGatewayServers).toEqual(["vcpdeck-default"]);
		expect(report.duplicatePfServers).toEqual(["vcpdeck-pf-local"]);
	});
});
