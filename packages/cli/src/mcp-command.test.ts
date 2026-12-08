import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { runMcpCommand, runMcpStdioBridge } from "./mcp-command.js";

function makeMockClient() {
	const upstreamItem = {
		id: "up-1",
		slug: "siyuan",
		name: "思源笔记",
		description: "",
		transport: "streamable-http",
		enabled: true,
		url: "https://siyuan.example.com/mcp",
		command: null,
		args: [],
		cwd: null,
		timeoutMs: 30000,
		publicHeaders: {},
		hasSecrets: true,
		secretHeaderNames: ["Authorization"],
		publicEnv: {},
		secretEnvNames: [],
		healthStatus: "healthy",
		lastSyncedAt: null,
		lastErrorCode: null,
		lastErrorMessage: null,
		toolCount: 2,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
	};

	const profileItem = {
		id: "prof-1",
		slug: "notes",
		name: "笔记包",
		description: "",
		exposureMode: "lazy-meta",
		pinnedTools: [],
		maxOutputBytes: 16384,
		enabled: true,
		bindings: [],
		resolvedToolCount: 2,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
	};

	return {
		mcp: {
			callRpc: vi.fn(async (_profile: string, _method: string, params: any) => ({
				content: [{ type: "text", text: JSON.stringify({ called: params.name, args: params.arguments }) }],
			})),
			upstreams: {
				list: vi.fn(async () => ({
					data: [upstreamItem],
					total: 1,
					page: 1,
					pageSize: 100,
					totalPages: 1,
				})),
				create: vi.fn(async (input: any) => ({ ...upstreamItem, ...input, id: "up-new" })),
				update: vi.fn(async (_id: string, input: any) => ({ ...upstreamItem, ...input })),
				delete: vi.fn(async (id: string) => ({ id, deleted: true })),
				sync: vi.fn(async () => ({
					upstreamId: "up-new",
					upstreamSlug: "siyuan",
					toolCount: 3,
					added: 3,
					updated: 0,
					removed: 0,
					syncedAt: "2026-12-01T00:00:00.000Z",
				})),
				listTools: vi.fn(async () => ({
					data: [
						{
							id: "t1",
							upstreamId: "up-1",
							upstreamSlug: "siyuan",
							rawName: "search",
							exposedName: "siyuan__search",
							summary: "检索笔记",
							description: "检索笔记",
							compactedSchema: { type: "object" },
							riskLevel: "read",
							schemaHash: "h1",
							updatedAt: "2026-12-01T00:00:00.000Z",
						},
					],
					total: 1,
					page: 1,
					pageSize: 50,
					totalPages: 1,
				})),
			},
			profiles: {
				list: vi.fn(async () => ({
					data: [profileItem],
					total: 1,
					page: 1,
					pageSize: 100,
					totalPages: 1,
				})),
				create: vi.fn(async (input: any) => ({ ...profileItem, ...input, id: "prof-new" })),
				update: vi.fn(async (_id: string, input: any) => ({ ...profileItem, ...input })),
				delete: vi.fn(async (id: string) => ({ id, deleted: true })),
				resolvedTools: vi.fn(async () => ({
					profileId: "prof-1",
					profileSlug: "notes",
					exposureMode: "lazy-meta",
					totalTools: 1,
					exposedOnListCount: 4,
					estimatedEagerTokens: 200,
					estimatedCurrentTokens: 900,
					tools: [
						{
							id: "t1",
							upstreamId: "up-1",
							upstreamSlug: "siyuan",
							rawName: "search",
							exposedName: "siyuan__search",
							summary: "检索笔记",
							description: "检索笔记",
							compactedSchema: { type: "object" },
							riskLevel: "read",
							schemaHash: "h1",
							updatedAt: "2026-12-01T00:00:00.000Z",
						},
					],
				})),
			},
			auditLogs: {
				list: vi.fn(async () => ({
					data: [
						{
							id: 1,
							profileSlug: "default",
							upstreamSlug: "vcpdeck",
							toolName: "vcpdeck__list_machines",
							identityId: "id-1",
							actorName: "admin",
							status: "ok",
							errorCode: null,
							durationMs: 12,
							outputBytes: 512,
							truncated: false,
							createdAt: "2026-12-01T00:00:00.000Z",
						},
					],
					total: 1,
					page: 1,
					pageSize: 20,
					totalPages: 1,
				})),
			},
		},
	} as unknown as VcpDeckClient;
}

describe("vcpdeck mcp stdio bridge", () => {
	it("forwards NDJSON lines to Streamable HTTP, preserves session headers, and deletes session on EOF", async () => {
		const stdin = new PassThrough();
		const stdout = new PassThrough();
		const stderr = vi.fn();

		const outChunks: string[] = [];
		stdout.on("data", (chunk: Buffer) => outChunks.push(chunk.toString("utf8")));

		const calls: Array<{ method: string; headers: Record<string, string>; body?: string }> = [];
		const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			const headers = (init?.headers ?? {}) as Record<string, string>;
			calls.push({
				method: init?.method ?? "GET",
				headers,
				body: typeof init?.body === "string" ? init.body : undefined,
			});

			if (init?.method === "DELETE") {
				return new Response(null, { status: 204 });
			}
			const req = JSON.parse(String(init?.body)) as { id?: number; method: string };
			if (req.method === "initialize") {
				return new Response(
					JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2025-03-26" } }),
					{
						status: 200,
						headers: {
							"Content-Type": "application/json",
							"Mcp-Session-Id": "sess-cli-1",
							"MCP-Protocol-Version": "2025-03-26",
						},
					},
				);
			}
			if (req.method === "notifications/initialized") {
				return new Response(null, { status: 202 });
			}
			return new Response(
				JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [] } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const runPromise = runMcpStdioBridge(
			["--server=http://127.0.0.1:3001", "--token=tok-123", "--profile=default"],
			{ stdin, stdout, error: stderr, fetch: fetchMock as unknown as typeof globalThis.fetch },
		);

		stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n');
		stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
		stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
		stdin.end();

		await runPromise;

		const lines = outChunks
			.join("")
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l) as { id: number; result: unknown });
		expect(lines).toHaveLength(2);
		expect(lines[0]?.id).toBe(1);
		expect(lines[1]?.id).toBe(2);

		expect(calls[2]?.headers["Mcp-Session-Id"]).toBe("sess-cli-1");
		expect(calls[3]?.method).toBe("DELETE");
		expect(calls[3]?.headers["Mcp-Session-Id"]).toBe("sess-cli-1");
		expect(stderr).not.toHaveBeenCalled();
	});
});

describe("vcpdeck mcp management and consumption commands", () => {
	it("supports catalog, search, describe, and call against gateway profile", async () => {
		const client = makeMockClient();
		const logs: string[] = [];
		const log = (m: string) => logs.push(m);

		await runMcpCommand("catalog", ["--upstream=vcpdeck"], { client, log });
		await runMcpCommand("search", ["machines", "--schema"], { client, log });
		await runMcpCommand("describe", ["vcpdeck__list_machines"], { client, log });
		await runMcpCommand(
			"call",
			["vcpdeck__list_machines", '--args-json={"onlineOnly":true}', "--json"],
			{ client, log },
		);

		const callRpc = (client as any).mcp.callRpc as ReturnType<typeof vi.fn>;
		expect(callRpc).toHaveBeenNthCalledWith(1, "default", "tools/call", {
			name: "mcp_list_catalog",
			arguments: { upstream: "vcpdeck" },
		});
		expect(callRpc).toHaveBeenNthCalledWith(2, "default", "tools/call", {
			name: "mcp_search_tools",
			arguments: { query: "machines", includeSchema: true },
		});
		expect(callRpc).toHaveBeenNthCalledWith(3, "default", "tools/call", {
			name: "mcp_describe_tools",
			arguments: { names: ["vcpdeck__list_machines"] },
		});
		expect(callRpc).toHaveBeenNthCalledWith(4, "default", "tools/call", {
			name: "mcp_call_tool",
			arguments: { name: "vcpdeck__list_machines", arguments: { onlineOnly: true } },
		});
	});

	it("manages upstreams via slug/id, reads secret headers from stdin safely, and rejects TTY", async () => {
		const client = makeMockClient();
		const logs: string[] = [];
		const log = (m: string) => logs.push(m);

		await expect(
			runMcpCommand(
				"upstreams",
				[
					"add",
					"--slug=notes",
					"--name=Notes",
					"--transport=streamable-http",
					"--url=https://notes.example.com/mcp",
					"--secret-headers-stdin",
				],
				{ client, log, stdinIsTTY: true },
			),
		).rejects.toThrow(/拒绝终端交互输入/);

		const stdin = new PassThrough();
		stdin.end("Authorization: Bearer top-secret\n");
		await runMcpCommand(
			"upstreams",
			[
				"add",
				"--slug=notes",
				"--name=Notes",
				"--transport=streamable-http",
				"--url=https://notes.example.com/mcp",
				"--secret-headers-stdin",
				"--sync",
			],
			{ client, log, stdin, stdinIsTTY: false },
		);

		expect((client as any).mcp.upstreams.create).toHaveBeenCalledWith(
			expect.objectContaining({
				slug: "notes",
				secretHeaders: { Authorization: "Bearer top-secret" },
			}),
		);
		expect((client as any).mcp.upstreams.sync).toHaveBeenCalledWith("up-new");

		await runMcpCommand("upstreams", ["update", "siyuan", "--disable", "--clear-secrets"], {
			client,
			log,
		});
		expect((client as any).mcp.upstreams.update).toHaveBeenCalledWith("up-1", {
			enabled: false,
			secretHeaders: null,
		});

		await runMcpCommand("upstreams", ["tools", "siyuan"], { client, log });
		expect(logs.at(-1)).toContain("siyuan__search");

		await runMcpCommand("upstreams", ["delete", "siyuan"], { client, log });
		expect((client as any).mcp.upstreams.delete).toHaveBeenCalledWith("up-1");
	});

	it("adds stdio upstreams via flags or --from-mcp-json with secret env protection", async () => {
		const client = makeMockClient();
		const logs: string[] = [];
		const log = (m: string) => logs.push(m);

		const dir = await mkdtemp(join(tmpdir(), "vcp-cli-mcp-"));
		const cfgPath = join(dir, "mcp.json");
		await writeFile(
			cfgPath,
			JSON.stringify({
				mcpServers: {
					github: {
						command: "npx",
						args: ["-y", "@modelcontextprotocol/server-github"],
						env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_from_json" },
					},
				},
			}),
			"utf8",
		);

		try {
			await runMcpCommand(
				"upstreams",
				["add", `--from-mcp-json=${cfgPath}`, "--sync"],
				{ client, log },
			);
			expect((client as any).mcp.upstreams.create).toHaveBeenCalledWith(
				expect.objectContaining({
					slug: "github",
					name: "github",
					transport: "stdio",
					command: "npx",
					args: ["-y", "@modelcontextprotocol/server-github"],
					secretEnv: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_from_json" },
				}),
			);

			const stdin = new PassThrough();
			stdin.end("GITHUB_PERSONAL_ACCESS_TOKEN=ghp_from_stdin\n");
			await runMcpCommand(
				"upstreams",
				[
					"add",
					"--slug=gh-manual",
					"--name=GitHub Manual",
					"--transport=stdio",
					"--command=npx",
					"--arg=-y",
					"--arg=@modelcontextprotocol/server-github",
					"--public-env=NODE_ENV=production",
					"--secret-env-stdin",
				],
				{ client, log, stdin, stdinIsTTY: false },
			);
			expect((client as any).mcp.upstreams.create).toHaveBeenLastCalledWith(
				expect.objectContaining({
					slug: "gh-manual",
					transport: "stdio",
					command: "npx",
					args: ["-y", "@modelcontextprotocol/server-github"],
					publicEnv: { NODE_ENV: "production" },
					secretEnv: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_from_stdin" },
				}),
			);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("creates/updates/previews/deletes profiles with --bind glob rules and lists audit logs", async () => {
		const client = makeMockClient();
		const logs: string[] = [];
		const log = (m: string) => logs.push(m);

		await runMcpCommand(
			"profiles",
			[
				"create",
				"--slug=readonly",
				"--name=只读包",
				"--mode=lazy-meta",
				"--bind=siyuan:search*,list_*:*delete*",
			],
			{ client, log },
		);
		expect((client as any).mcp.profiles.create).toHaveBeenCalledWith(
			expect.objectContaining({
				slug: "readonly",
				bindings: [
					{
						upstreamId: "up-1",
						allowTools: ["search*", "list_*"],
						denyTools: ["*delete*"],
					},
				],
			}),
		);

		await runMcpCommand("profiles", ["preview", "notes"], { client, log });
		expect(logs.join("\n")).toContain("siyuan__search");

		await runMcpCommand("profiles", ["update", "notes", "--mode=eager"], {
			client,
			log,
		});
		expect((client as any).mcp.profiles.update).toHaveBeenCalledWith("prof-1", {
			exposureMode: "eager",
		});

		await runMcpCommand("profiles", ["delete", "notes"], { client, log });
		expect((client as any).mcp.profiles.delete).toHaveBeenCalledWith("prof-1");

		await runMcpCommand("audit", ["--profile=default", "--status=ok"], {
			client,
			log,
		});
		expect((client as any).mcp.auditLogs.list).toHaveBeenCalledWith(
			expect.objectContaining({ profileSlug: "default", status: "ok" }),
		);
		expect(logs.join("\n")).toContain("共 1 条（第 1/1 页，每页 20 条）");
		expect(logs.at(-1)).toContain("vcpdeck__list_machines");
		expect(logs.at(-1)).toContain("UPSTREAM");
		expect(logs.at(-1)).toContain("ERROR");
	});

	it("mcp stdio 自动识别本机 Client 并在 POST 请求附带 X-VCPDeck-Client-Id", async () => {
		const { PassThrough } = await import("node:stream");
		const stdin = new PassThrough();
		const stdout = new PassThrough();
		const seenHeaders: Array<Record<string, string>> = [];

		const mockFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.endsWith("/api/clients")) {
				return new Response(
					JSON.stringify([
						{
							clientId: "c-local-1",
							name: "wujie14",
							hostname: "wujie14",
							os: "win32 10.0.26200",
							cpuModel: "AMD",
							totalMemMB: 32000,
							clientVersion: "0.36.4",
							capabilities: [],
							capabilityDetails: {},
							online: true,
							cpuPercent: null,
							memPercent: null,
							disks: [],
							lastHeartbeatAt: null,
						},
					]),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.endsWith("/api/mcp/default") && init?.method === "POST") {
				seenHeaders.push((init.headers as Record<string, string>) ?? {});
				return new Response(
					JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(null, { status: 202 });
		}) as unknown as typeof globalThis.fetch;

		const runPromise = runMcpCommand(
			"stdio",
			[
				"--server=https://deck.example.com",
				"--token=tok-1",
				"--client=wujie14",
			],
			{
				fetch: mockFetch,
				stdin,
				stdout,
				error: () => {},
			},
		);

		stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "vcpdeck__self_client", arguments: {} } })}\n`);
		stdin.end();
		await runPromise;

		expect(seenHeaders).toHaveLength(1);
		expect(seenHeaders[0]?.["x-vcpdeck-client-id"]).toBe("c-local-1");
	});
});
