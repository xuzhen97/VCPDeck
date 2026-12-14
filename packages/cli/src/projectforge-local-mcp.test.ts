import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { handleLocalProjectForgeMcpRequest } from "./projectforge-local-mcp.js";

describe("projectforge local stdio MCP", () => {
	const closers: Array<() => Promise<void>> = [];

	afterEach(async () => {
		while (closers.length > 0) {
			const close = closers.pop();
			await close?.();
		}
	});

	it("handles initialize, tools/list, and tools/call against local HTTP endpoint", async () => {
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
		expect(
			(initResp?.result as { serverInfo?: { name?: string }; instructions?: string } | undefined)
				?.serverInfo?.name,
		).toBe("vcpdeck-projectforge-local");
		expect(
			(initResp?.result as { instructions?: string } | undefined)?.instructions,
		).toContain("pf_local_ensure_workspace");

		const listResp = await handleLocalProjectForgeMcpRequest(
			{ jsonrpc: "2.0", id: 2, method: "tools/list" },
			opts,
		);
		const tools =
			(listResp?.result as { tools?: Array<{ name: string }> } | undefined)
				?.tools ?? [];
		expect(tools.map((t) => t.name)).toEqual([
			"pf_local_ensure_workspace",
			"pf_local_health",
			"pf_local_workspaces",
			"pf_local_projects",
			"pf_local_inspect",
			"pf_local_edit",
			"pf_local_history",
			"pf_local_run",
		]);

		const healthResp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: { name: "pf_local_health", arguments: {} },
			},
			opts,
		);
		expect(
			(healthResp?.result as { content?: Array<{ text: string }> } | undefined)
				?.content?.[0]?.text,
		).toContain("28765");

		const inspectResp = await handleLocalProjectForgeMcpRequest(
			{
				jsonrpc: "2.0",
				id: 4,
				method: "tools/call",
				params: {
					name: "pf_local_inspect",
					arguments: {
						command: "Outline",
						params: { projectId: "p1", path: "src/index.ts" },
					},
				},
			},
			opts,
		);
		expect(
			(inspectResp?.result as { content?: Array<{ text: string }> } | undefined)
				?.content?.[0]?.text,
		).toBe("Outline ok");
		expect(received[1]?.auth).toBe(
			"Bearer vcp_pf_mcp_test_token_1234567890",
		);
		expect(received[1]?.body).toEqual({
			command: "Outline",
			params: { projectId: "p1", path: "src/index.ts" },
		});
	});

	it("auto-mounts and activates workspace in pf_local_ensure_workspace", async () => {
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
					name: "pf_local_ensure_workspace",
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
});
