import { describe, expect, it } from "vitest";
import {
	isMcpToolAllowed,
	McpProtocolError,
	parseMcpJsonRpcRequest,
	parseMcpProfileCreateInput,
	parseMcpServersJson,
	parseMcpUpstreamCreateInput,
	parseMcpUpstreamUpdateInput,
	validateUpstreamHttpUrl,
} from "./mcp.js";

describe("shared mcp contracts", () => {
	it("validates upstream http/https URLs and rejects unsafe schemes or embedded credentials", () => {
		expect(validateUpstreamHttpUrl("https://example.com/mcp")).toBe(
			"https://example.com/mcp",
		);
		expect(() => validateUpstreamHttpUrl("file:///etc/passwd")).toThrow(
			McpProtocolError,
		);
		expect(() =>
			validateUpstreamHttpUrl("https://user:pass@example.com/mcp"),
		).toThrow(McpProtocolError);
	});

	it("parses upstream create/update inputs strictly and reserves 'vcpdeck' slug", () => {
		const created = parseMcpUpstreamCreateInput({
			slug: "siyuan",
			name: "思源笔记",
			transport: "streamable-http",
			url: "https://siyuan.example.com/mcp",
			secretHeaders: { Authorization: "Bearer secret" },
		});
		expect(created.slug).toBe("siyuan");
		expect(created.timeoutMs).toBe(30_000);
		expect(created.secretHeaders).toEqual({ Authorization: "Bearer secret" });

		const withUnderscore = parseMcpUpstreamCreateInput({
			slug: "nocturne_memory",
			name: "Nocturne Memory",
			transport: "streamable-http",
			url: "https://example.com/nocturne",
		});
		expect(withUnderscore.slug).toBe("nocturne_memory");

		expect(() =>
			parseMcpUpstreamCreateInput({
				slug: "vcpdeck",
				name: "Reserved",
				transport: "sse",
				url: "https://example.com/sse",
			}),
		).toThrow(McpProtocolError);

		for (const badSlug of ["Bad_Slug", "_leading", "bad__slug"]) {
			expect(() =>
				parseMcpUpstreamCreateInput({
					slug: badSlug,
					name: "Bad",
					transport: "sse",
					url: "https://example.com/sse",
				}),
			).toThrow(McpProtocolError);
		}

		const cleared = parseMcpUpstreamUpdateInput({ secretHeaders: null });
		expect(cleared.secretHeaders).toBeNull();
	});

	it("validates stdio upstream inputs and rejects mixed or unsafe fields", () => {
		const stdioCreated = parseMcpUpstreamCreateInput({
			slug: "github",
			name: "GitHub MCP",
			transport: "stdio",
			command: "npx",
			args: ["-y", "@modelcontextprotocol/server-github"],
			secretEnv: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_secret" },
		});
		expect(stdioCreated.transport).toBe("stdio");
		expect(stdioCreated.command).toBe("npx");
		expect(stdioCreated.args).toEqual(["-y", "@modelcontextprotocol/server-github"]);
		expect(stdioCreated.timeoutMs).toBe(60_000);
		expect(stdioCreated.secretEnv).toEqual({
			GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_secret",
		});

		expect(() =>
			parseMcpUpstreamCreateInput({
				slug: "github",
				name: "GitHub",
				transport: "stdio",
				command: "npx",
				url: "https://example.com/mcp",
			}),
		).toThrow(McpProtocolError);

		expect(() =>
			parseMcpUpstreamCreateInput({
				slug: "github",
				name: "GitHub",
				transport: "stdio",
				command: "npx",
				secretEnv: { "INVALID-KEY": "1" },
			}),
		).toThrow(McpProtocolError);

		expect(() =>
			parseMcpUpstreamCreateInput({
				slug: "github",
				name: "GitHub",
				transport: "stdio",
				command: "npx\nrm -rf",
			}),
		).toThrow(McpProtocolError);

		expect(() =>
			parseMcpUpstreamCreateInput({
				slug: "http-bad",
				name: "HttpBad",
				transport: "streamable-http",
				url: "https://example.com/mcp",
				command: "npx",
			}),
		).toThrow(McpProtocolError);

		const clearedEnv = parseMcpUpstreamUpdateInput({ secretEnv: null });
		expect(clearedEnv.secretEnv).toBeNull();
	});

	it("parses standard mcpServers JSON and single-server objects cleanly", () => {
		const multi = parseMcpServersJson(
			JSON.stringify({
				mcpServers: {
					GitHub: {
						command: "npx",
						args: ["-y", "@modelcontextprotocol/server-github"],
						env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_123" },
					},
					"123_Tool": {
						command: "node",
						args: ["server.mjs"],
					},
				},
			}),
		);
		expect(multi).toHaveLength(2);
		expect(multi[0]).toEqual({
			key: "GitHub",
			suggestedSlug: "github",
			name: "GitHub",
			command: "npx",
			args: ["-y", "@modelcontextprotocol/server-github"],
			cwd: null,
			env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_123" },
		});
		expect(multi[1]?.suggestedSlug).toBe("mcp-123_tool");

		const single = parseMcpServersJson(
			JSON.stringify({ command: "uvx", args: ["mcp-server-fetch"] }),
		);
		expect(single).toHaveLength(1);
		expect(single[0]?.command).toBe("uvx");
	});

	it("parses profile create inputs with defaults and validates bindings", () => {
		const profile = parseMcpProfileCreateInput({
			slug: "readonly",
			name: "只读包",
			bindings: [
				{
					upstreamId: "mcp-upstream-vcpdeck",
					allowTools: ["list_*", "read_*"],
					denyTools: ["run_*"],
				},
			],
		});
		expect(profile.exposureMode).toBe("lazy-meta");
		expect(profile.maxOutputBytes).toBe(16_384);
		expect(profile.bindings).toHaveLength(1);

		const underscoreProfile = parseMcpProfileCreateInput({
			slug: "memory_pack",
			name: "Memory Pack",
		});
		expect(underscoreProfile.slug).toBe("memory_pack");

		expect(() =>
			parseMcpProfileCreateInput({
				slug: "bad__profile",
				name: "Bad",
			}),
		).toThrow(McpProtocolError);

		expect(() =>
			parseMcpProfileCreateInput({
				slug: "dup",
				name: "Dup",
				bindings: [{ upstreamId: "a" }, { upstreamId: "a" }],
			}),
		).toThrow(McpProtocolError);
	});

	it("applies deny-first glob rules accurately", () => {
		expect(
			isMcpToolAllowed(
				"list_machines",
				"vcpdeck__list_machines",
				["list_*"],
				["*delete*"],
			),
		).toBe(true);
		expect(
			isMcpToolAllowed(
				"delete_file",
				"vcpdeck__delete_file",
				["*"],
				["*delete*"],
			),
		).toBe(false);
		expect(
			isMcpToolAllowed(
				"run_command",
				"vcpdeck__run_command",
				["list_*", "read_*"],
				[],
			),
		).toBe(false);
	});

	it("parses JSON-RPC 2.0 requests and rejects invalid versions/params", () => {
		const req = parseMcpJsonRpcRequest({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list",
			params: {},
		});
		expect(req.method).toBe("tools/list");

		const notify = parseMcpJsonRpcRequest({
			jsonrpc: "2.0",
			method: "notifications/initialized",
		});
		expect(notify.id).toBeUndefined();

		expect(() =>
			parseMcpJsonRpcRequest({ jsonrpc: "1.0", id: 1, method: "ping" }),
		).toThrow(McpProtocolError);
		expect(() =>
			parseMcpJsonRpcRequest({
				jsonrpc: "2.0",
				id: 1,
				method: "ping",
				params: ["not-an-object"],
			}),
		).toThrow(McpProtocolError);
	});
});
