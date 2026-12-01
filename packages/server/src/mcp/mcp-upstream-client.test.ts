import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { McpUpstreamClientPool } from "./mcp-upstream-client.js";

function readBody(req: IncomingMessage): Promise<string> {
	return new Promise((resolve) => {
		const chunks: Buffer[] = [];
		req.on("data", (c: Buffer) => chunks.push(c));
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
	});
}

async function startServer(
	handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void,
): Promise<{ url: string; close: () => Promise<void> }> {
	const server = createServer((req, res) => {
		void handler(req, res);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	if (!addr || typeof addr === "string") throw new Error("unexpected address");
	return {
		url: `http://127.0.0.1:${addr.port}`,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

describe("McpUpstreamClientPool", () => {
	it("communicates with Streamable HTTP upstream including pagination, SSE response, and DELETE close", async () => {
		let deletedSession: string | null = null;
		const srv = await startServer(async (req, res) => {
			if (req.method === "DELETE") {
				deletedSession = req.headers["mcp-session-id"] as string;
				res.statusCode = 204;
				res.end();
				return;
			}
			const body = JSON.parse(await readBody(req)) as {
				id?: number;
				method: string;
				params?: { cursor?: string; name?: string; arguments?: Record<string, unknown> };
			};
			if (body.method === "initialize") {
				res.setHeader("Mcp-Session-Id", "sess-123");
				res.setHeader("Content-Type", "application/json");
				res.end(
					JSON.stringify({
						jsonrpc: "2.0",
						id: body.id,
						result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } },
					}),
				);
				return;
			}
			if (body.method === "notifications/initialized") {
				res.statusCode = 202;
				res.end();
				return;
			}
			if (body.method === "tools/list") {
				res.setHeader("Content-Type", "application/json");
				if (!body.params?.cursor) {
					res.end(
						JSON.stringify({
							jsonrpc: "2.0",
							id: body.id,
							result: {
								tools: [{ name: "ping", description: "Ping tool", inputSchema: { type: "object" } }],
								nextCursor: "p2",
							},
						}),
					);
				} else {
					res.end(
						JSON.stringify({
							jsonrpc: "2.0",
							id: body.id,
							result: {
								tools: [{ name: "echo", description: "Echo tool", inputSchema: { type: "object" } }],
							},
						}),
					);
				}
				return;
			}
			if (body.method === "tools/call") {
				res.setHeader("Content-Type", "text/event-stream");
				res.write(
					`data: ${JSON.stringify({
						jsonrpc: "2.0",
						id: body.id,
						result: {
							content: [{ type: "text", text: `called:${body.params?.name}:${body.params?.arguments?.msg}` }],
						},
					})}\n\n`,
				);
				res.end();
			}
		});

		const pool = new McpUpstreamClientPool();
		try {
			const client = pool.acquire({
				upstreamId: "u1",
				transport: "streamable-http",
				url: `${srv.url}/mcp`,
				timeoutMs: 5000,
				headers: { Authorization: "Bearer tok" },
			});
			const tools = await client.listTools();
			expect(tools.map((t) => t.rawName)).toEqual(["ping", "echo"]);

			const result = await client.callTool("echo", { msg: "hello" });
			expect(result.content[0]?.text).toBe("called:echo:hello");

			await pool.closeAll();
			expect(deletedSession).toBe("sess-123");
		} finally {
			await srv.close();
		}
	});

	it("communicates with Legacy HTTP+SSE upstream via endpoint event", async () => {
		let sseRes: ServerResponse | null = null;
		const srv = await startServer(async (req, res) => {
			if (req.method === "GET" && req.url === "/sse") {
				res.setHeader("Content-Type", "text/event-stream");
				res.write("event: endpoint\ndata: /messages?sid=abc\n\n");
				sseRes = res;
				return;
			}
			if (req.method === "POST" && req.url?.startsWith("/messages")) {
				const body = JSON.parse(await readBody(req)) as {
					id?: number;
					method: string;
					params?: { name?: string };
				};
				res.statusCode = 202;
				res.end();
				if (body.method === "initialize") {
					sseRes?.write(
						`data: ${JSON.stringify({
							jsonrpc: "2.0",
							id: body.id,
							result: { protocolVersion: "2024-11-05", capabilities: { tools: {} } },
						})}\n\n`,
					);
				} else if (body.method === "tools/list") {
					sseRes?.write(
						`data: ${JSON.stringify({
							jsonrpc: "2.0",
							id: body.id,
							result: { tools: [{ name: "legacy_tool", description: "Legacy" }] },
						})}\n\n`,
					);
				} else if (body.method === "tools/call") {
					sseRes?.write(
						`data: ${JSON.stringify({
							jsonrpc: "2.0",
							id: body.id,
							result: { content: [{ type: "text", text: `ok:${body.params?.name}` }] },
						})}\n\n`,
					);
				}
			}
		});

		const pool = new McpUpstreamClientPool();
		try {
			const client = pool.acquire({
				upstreamId: "u2",
				transport: "sse",
				url: `${srv.url}/sse`,
				timeoutMs: 5000,
				headers: {},
			});
			const tools = await client.listTools();
			expect(tools.map((t) => t.rawName)).toEqual(["legacy_tool"]);

			const callRes = await client.callTool("legacy_tool", {});
			expect(callRes.content[0]?.text).toBe("ok:legacy_tool");
			await pool.closeAll();
		} finally {
			(sseRes as ServerResponse | null)?.end();
			await srv.close();
		}
	});
});
