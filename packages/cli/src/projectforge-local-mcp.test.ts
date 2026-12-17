import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
	handleLocalProjectForgeMcpRequest,
	LOCAL_TOOLS,
	PROJECTFORGE_PROMPT_NAME,
	PROJECTFORGE_PROMPT_URI,
} from "./projectforge-local-mcp.js";

describe("projectforge local stdio MCP (aligned with upstream VCPChat mcpbridge)", () => {
	const closers: Array<() => Promise<void>> = [];

	afterEach(async () => {
		while (closers.length > 0) {
			const close = closers.pop();
			await close?.();
		}
	});

	it("handles initialize, tools/list, prompts, resources, and direct typed tools/call", async () => {
		const received: Array<{ path: string; body?: unknown; auth?: string }> = [];
		const server = createServer(async (req, res) => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(chunk as Buffer);
			const text = Buffer.concat(chunks).toString("utf8");
			received.push({
				path: req.url ?? "",
				auth: req.headers.authorization,
				...(text ? { body: JSON.parse(text) } : {}),
			});
			res.setHeader("content-type", "application/json");
			if (req.url === "/health") {
				res.end(
					JSON.stringify({
						ok: true,
						port: 28765,
						projectforge: { available: true, workspaceCount: 2 },
					}),
				);
				return;
			}
			if (req.url === "/pf/invoke") {
				res.end(
					JSON.stringify({
						ok: true,
						data: { content: [{ type: "text", text: "Outline ok" }] },
						durationMs: 4,
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end();
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", () => resolve()),
		);
		closers.push(
			() => new Promise<void>((resolve) => server.close(() => resolve())),
		);
		const addr = server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;

		const opts = {
			baseUrl: `http://127.0.0.1:${port}`,
			token: "vcp_pf_mcp_test_token_1234567890",
		};

		const initResp = await handleLocalProjectForgeMcpRequest(
			{ jsonrpc: "2.0", id: 1, method: "initialize" },
			opts,
		);
		const initResult = initResp?.result as
			| {
					serverInfo?: { name?: string };
					capabilities?: Record<string, unknown>;
					instructions?: string;
			  }
			| undefined;
		expect(initResult?.serverInfo?.name).toBe("vcpdeck-projectforge-local");
		expect(initResult?.capabilities).toEqual({
			tools: {},
			prompts: {},
			resources: {},
		});
		expect(initResult?.instructions).toContain("pf_ensure_workspace");
		expect(initResult?.instructions).toContain("pf_query");

		const listResp = await handleLocalProjectForgeMcpRequest(
			{ jsonrpc: "2.0", id: 2, method: "tools/list" },
			opts,
		);
		const tools =
			(
				listResp?.result as
					| {
							tools?: Array<{
								name: string;
								inputSchema: { required?: string[]; properties?: Record<string, unknown> };
							}>;
					  }
					| undefined
			)?.tools ?? [];
		expect(tools.length).toBe(LOCAL_TOOLS.length);
		const names = tools.map((t) => t.name);
		expect(names).toContain("pf_ensure_workspace");
		expect(names).toContain("pf_health");
		expect(names).toContain("pf_manage_workspaces");
		expect(names).toContain("pf_outline");
		expect(names).toContain("pf_read_code");
		expect(names).toContain("pf_references");
		expect(names).toContain("pf_query");
		expect(names).toContain("pf_trace");
		expect(names).toContain("pf_update_todos");
		expect(names).toContain("pf_edit_code");

		// 关键工具强类型 Schema 校验
		const queryTool = tools.find((t) => t.name === "pf_query");
		expect(queryTool?.inputSchema.required).toEqual(["code"]);
		const editTool = tools.find((t) => t.name === "pf_edit_code");
		expect(editTool?.inputSchema.required).toEqual(["projectId", "reason"]);
		const ensureTool = tools.find((t) => t.name === "pf_ensure_workspace");
		expect(ensureTool?.inputSchema.required).toEqual(["path"]);
		const todosTool = tools.find((t) => t.name === "pf_update_todos");
		expect(Object.keys(todosTool?.inputSchema.properties ?? {})).toEqual(
			expect.arrayContaining(["projectId", "add", "done", "doing", "pending", "blocked", "remove", "seq", "title", "note"]),
		);

		// Prompts & Resources 与上游 server.cjs 对齐
		const promptResp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 20,
				method: "prompts/get",
				params: { name: PROJECTFORGE_PROMPT_NAME },
			},
			opts,
		);
		expect(
			(
				promptResp?.result as
					| { messages?: Array<{ content?: { text?: string } }> }
					| undefined
			)?.messages?.[0]?.content?.text,
		).toContain("q.graph()");

		const resResp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 21,
				method: "resources/read",
				params: { uri: PROJECTFORGE_PROMPT_URI },
			},
			opts,
		);
		expect(
			(
				resResp?.result as
					| { contents?: Array<{ uri?: string; text?: string }> }
					| undefined
			)?.contents?.[0]?.uri,
		).toBe(PROJECTFORGE_PROMPT_URI);

		// 直接调用 pf_health 与 pf_outline（顶层强类型参数）
		const healthResp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: { name: "pf_health", arguments: {} },
			},
			opts,
		);
		expect(
			(healthResp?.result as { content?: Array<{ text: string }> } | undefined)
				?.content?.[0]?.text,
		).toContain("28765");

		const outlineResp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 4,
				method: "tools/call",
				params: {
					name: "pf_outline",
					arguments: { projectId: "p1", path: "src/index.ts", depth: 2 },
				},
			},
			opts,
		);
		expect(
			(outlineResp?.result as { content?: Array<{ text: string }> } | undefined)
				?.content?.[0]?.text,
		).toBe("Outline ok");
		expect(received[1]?.auth).toBe(
			"Bearer vcp_pf_mcp_test_token_1234567890",
		);
		expect(received[1]?.body).toEqual({
			command: "Outline",
			params: { projectId: "p1", path: "src/index.ts", depth: 2 },
		});
	});

	it("validates required args, upstream semantic rules, and legacy tool migration hints", async () => {
		const opts = {
			baseUrl: "http://127.0.0.1:1",
			token: "vcp_pf_mcp_test_token_1234567890",
		};

		// pf_ensure_workspace 必须显式传 path，防止回退到宿主进程 cwd
		const missingPath = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 10,
				method: "tools/call",
				params: { name: "pf_ensure_workspace", arguments: {} },
			},
			opts,
		);
		expect((missingPath?.result as { isError?: boolean })?.isError).toBe(true);
		expect(
			(missingPath?.result as { content?: Array<{ text: string }> })?.content?.[0]
				?.text,
		).toContain('"path"');

		// pf_update_todos 无任何操作时在客户端直接拦截提示
		const emptyTodos = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 11,
				method: "tools/call",
				params: { name: "pf_update_todos", arguments: { projectId: "p1" } },
			},
			opts,
		);
		expect((emptyTodos?.result as { isError?: boolean })?.isError).toBe(true);
		expect(
			(emptyTodos?.result as { content?: Array<{ text: string }> })?.content?.[0]
				?.text,
		).toContain("add/done/doing/pending/blocked/remove");

		// pf_query 缺 code 时直接提示必填 code（projectId 对只读工具可选）
		const badQuery = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 12,
				method: "tools/call",
				params: { name: "pf_query", arguments: { projectId: "p1" } },
			},
			opts,
		);
		expect((badQuery?.result as { isError?: boolean })?.isError).toBe(true);
		expect(
			(badQuery?.result as { content?: Array<{ text: string }> })?.content?.[0]
				?.text,
		).toContain('"code"');

		// 写操作 pf_edit_code 仍严格要求 projectId
		const missingEditProject = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 14,
				method: "tools/call",
				params: {
					name: "pf_edit_code",
					arguments: { path: "src/a.ts", reason: "test", target: "a", replace: "b" },
				},
			},
			opts,
		);
		expect((missingEditProject?.result as { isError?: boolean })?.isError).toBe(true);
		expect(
			(missingEditProject?.result as { content?: Array<{ text: string }> })
				?.content?.[0]?.text,
		).toContain('"projectId"');

		// 调用旧聚合工具名给出明确迁移提示
		const legacyCall = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 13,
				method: "tools/call",
				params: { name: "pf_local_inspect", arguments: {} },
			},
			opts,
		);
		expect((legacyCall?.result as { isError?: boolean })?.isError).toBe(true);
		expect(
			(legacyCall?.result as { content?: Array<{ text: string }> })?.content?.[0]
				?.text,
		).toContain("pf_outline");
	});

	it("auto-mounts and activates workspace in pf_ensure_workspace", async () => {
		const commands: Array<{ command: string; params: Record<string, unknown> }> =
			[];
		const server = createServer(async (req, res) => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(chunk as Buffer);
			const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
				command: string;
				params: Record<string, unknown>;
			};
			commands.push(body);
			res.setHeader("content-type", "application/json");
			if (body.command === "ListWorkspaces") {
				res.end(JSON.stringify({ ok: true, data: { workspaces: [] } }));
				return;
			}
			if (body.command === "UpsertWorkspace") {
				res.end(
					JSON.stringify({
						ok: true,
						data: {
							workspace: {
								id: "ws_new",
								alias: body.params.alias,
								path: body.params.path,
								enabled: true,
								active: true,
							},
						},
					}),
				);
				return;
			}
			if (body.command === "ListProjects") {
				res.end(
					JSON.stringify({
						ok: true,
						data: {
							projects: [
								{
									id: "p999",
									name: "my-repo",
									workspace_id: "ws_new",
									status: "active",
								},
							],
						},
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end();
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", () => resolve()),
		);
		closers.push(
			() => new Promise<void>((resolve) => server.close(() => resolve())),
		);
		const addr = server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;

		const resp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 1,
				method: "tools/call",
				params: {
					name: "pf_ensure_workspace",
					arguments: { path: process.cwd() },
				},
			},
			{
				baseUrl: `http://127.0.0.1:${port}`,
				token: "vcp_pf_mcp_test_token_1234567890",
			},
		);
		const text =
			(resp?.result as { content?: Array<{ text: string }> } | undefined)
				?.content?.[0]?.text ?? "{}";
		const parsed = JSON.parse(text) as {
			createdWorkspace: boolean;
			activeProjectId: string;
			workspace: { id: string };
		};
		expect(parsed.createdWorkspace).toBe(true);
		expect(parsed.workspace.id).toBe("ws_new");
		expect(parsed.activeProjectId).toBe("p999");
		expect(commands.map((c) => c.command)).toEqual([
			"ListWorkspaces",
			"UpsertWorkspace",
			"ListProjects",
		]);
	});

	it("auto-resolves or creates default project for read-only inspection without projectId", async () => {
		const commands: Array<{ command: string; params: Record<string, unknown> }> =
			[];
		let projectsInDb: Array<Record<string, unknown>> = [];
		const server = createServer(async (req, res) => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(chunk as Buffer);
			const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
				command: string;
				params: Record<string, unknown>;
			};
			commands.push(body);
			res.setHeader("content-type", "application/json");
			if (body.command === "ListWorkspaces") {
				res.end(
					JSON.stringify({
						ok: true,
						data: {
							workspaces: [
								{
									id: "ws_1",
									alias: "demo-repo",
									path: "D:\\work\\demo-repo",
									enabled: true,
									active: true,
								},
							],
						},
					}),
				);
				return;
			}
			if (body.command === "ListProjects") {
				res.end(JSON.stringify({ ok: true, data: { projects: projectsInDb } }));
				return;
			}
			if (body.command === "CreateProject") {
				const created = {
					id: "p_auto_1",
					name: body.params.name,
					workspace_id: "ws_1",
					status: "active",
				};
				projectsInDb = [created];
				res.end(JSON.stringify({ ok: true, data: { project: created } }));
				return;
			}
			if (body.command === "Outline" || body.command === "ReadCode") {
				res.end(
					JSON.stringify({
						ok: true,
						data: {
							content: [
								{
									type: "text",
									text: `${body.command}:${String(body.params.workspace ?? body.params.projectId)}`,
								},
							],
						},
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end();
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", () => resolve()),
		);
		closers.push(
			() => new Promise<void>((resolve) => server.close(() => resolve())),
		);
		const addr = server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;
		const opts = {
			baseUrl: `http://127.0.0.1:${port}`,
			token: "vcp_pf_mcp_test_token_1234567890",
		};

		// 1. 首次无 projectId 调 pf_outline：直接透传激活工作区 workspace，不触发 CreateProject
		const outlineResp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 1,
				method: "tools/call",
				params: {
					name: "pf_outline",
					arguments: { path: "src/index.ts" },
				},
			},
			opts,
		);
		expect(
			(outlineResp?.result as { content?: Array<{ text: string }> })?.content?.[0]
				?.text,
		).toBe("Outline:ws_1");
		expect(commands.some((c) => c.command === "CreateProject")).toBe(false);

		// 2. 再次无 projectId 并传 workspacePath 调 pf_read_code：对齐工作区后透传 workspace，不造隐式工程且不透传 workspacePath
		const readResp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 2,
				method: "tools/call",
				params: {
					name: "pf_read_code",
					arguments: {
						workspacePath: "D:\\work\\demo-repo",
						path: "src/index.ts:1-20",
					},
				},
			},
			opts,
		);
		expect(
			(readResp?.result as { content?: Array<{ text: string }> })?.content?.[0]
				?.text,
		).toBe("ReadCode:ws_1");
		expect(commands.some((c) => c.command === "CreateProject")).toBe(false);
		expect(commands.some((c) => c.command === "ListProjects")).toBe(false);
		const readCall = commands.find((c) => c.command === "ReadCode");
		expect(readCall?.params).toEqual({
			workspace: "ws_1",
			path: "src/index.ts:1-20",
		});
	});
});
