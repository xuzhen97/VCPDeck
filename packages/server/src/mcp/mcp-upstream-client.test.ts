import * as http from "node:http";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { createProxyFetch } from "../proxy/proxy-transport.js";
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

	it("runs stdio MCP upstream lazily with noise filtering, secret env, in-flight protection, and respawn", async () => {
		const mockScript = `
const readline = require("node:readline");
console.log("MCP server booting... non-json banner");
console.error("token=" + (process.env.GH_TOKEN || "") + " leak=" + (process.env.VCPDECK_PSK || "none"));
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } }));
  } else if (req.method === "tools/list") {
    if (!req.params?.cursor) {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [{ name: "whoami", description: "Check env" }], nextCursor: "p2" } }));
    } else {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [{ name: "crash", description: "Exit process" }] } }));
    }
  } else if (req.method === "tools/call") {
    if (req.params?.name === "crash") {
      console.error("fatal with secret " + process.env.GH_TOKEN);
      process.exit(2);
    }
    setTimeout(() => {
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ pid: process.pid, token: process.env.GH_TOKEN, psk: process.env.VCPDECK_PSK || null, pub: process.env.PUBLIC_FLAG }) }],
        },
      }));
    }, 40);
  }
});
`;
		const prevPsk = process.env.VCPDECK_PSK;
		process.env.VCPDECK_PSK = "host-secret-psk";
		const pool = new McpUpstreamClientPool();
		try {
			const client = pool.acquire({
				upstreamId: "u-stdio",
				transport: "stdio",
				command: process.execPath,
				args: ["-e", mockScript],
				cwd: null,
				timeoutMs: 5000,
				publicEnv: { PUBLIC_FLAG: "yes" },
				secretEnv: { GH_TOKEN: "ghp_super_secret_token" },
			});

			const tools = await client.listTools();
			expect(tools.map((t) => t.rawName)).toEqual(["whoami", "crash"]);

			// 在途调用期间即使超期也不会被 evictExpired 驱逐
			const inFlightCall = client.callTool("whoami", {});
			await pool.evictExpired(Date.now() + 10 * 60_000);
			const firstRes = await inFlightCall;
			const firstPayload = JSON.parse(firstRes.content[0]!.text) as {
				pid: number;
				token: string;
				psk: string | null;
				pub: string;
			};
			expect(firstPayload.token).toBe("ghp_super_secret_token");
			expect(firstPayload.psk).toBeNull();
			expect(firstPayload.pub).toBe("yes");

			// 模拟子进程崩溃：错误消息需脱敏掉 secretEnv 值
			await expect(client.callTool("crash", {})).rejects.toThrow(
				/fatal with secret \*\*\*/,
			);

			// 崩溃后下次调用应自动重启新进程
			const secondRes = await client.callTool("whoami", {});
			const secondPayload = JSON.parse(secondRes.content[0]!.text) as { pid: number };
			expect(secondPayload.pid).not.toBe(firstPayload.pid);

			// 空闲后允许被驱逐清理
			await pool.evictExpired(Date.now() + 10 * 60_000);
		} finally {
			await pool.closeAll();
			if (prevPsk === undefined) delete process.env.VCPDECK_PSK;
			else process.env.VCPDECK_PSK = prevPsk;
		}
	});

	it("routes Streamable HTTP upstream via custom proxy fetcher and injects redacted proxy env into stdio upstream", async () => {
		const targetSrv = await startServer(async (req, res) => {
			const body = JSON.parse(await readBody(req)) as { id?: number; method: string };
			if (body.method === "initialize") {
				res.setHeader("Content-Type", "application/json");
				res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } }));
				return;
			}
			if (body.method === "notifications/initialized") {
				res.statusCode = 202;
				res.end();
				return;
			}
			if (body.method === "tools/list") {
				res.setHeader("Content-Type", "application/json");
				res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "proxied_ping" }] } }));
			}
		});

		const proxiedHits: string[] = [];
		const proxySrv = http.createServer((req, res) => {
			proxiedHits.push(req.url ?? "");
			const target = new URL(req.url ?? "");
			const fwd = http.request(
				{
					hostname: target.hostname,
					port: target.port,
					path: `${target.pathname}${target.search}`,
					method: req.method,
					headers: req.headers,
				},
				(up) => {
					res.writeHead(up.statusCode ?? 502, up.headers);
					up.pipe(res);
				},
			);
			req.pipe(fwd);
		});
		await new Promise<void>((resolve) => proxySrv.listen(0, "127.0.0.1", resolve));
		const proxyAddr = proxySrv.address();
		if (!proxyAddr || typeof proxyAddr === "string") throw new Error("unexpected proxy address");

		const fetcher = createProxyFetch({
			protocol: "http",
			host: "127.0.0.1",
			port: proxyAddr.port,
			username: null,
			password: null,
			url: `http://127.0.0.1:${proxyAddr.port}`,
		});

		const stdioScript = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } }));
  } else if (req.method === "tools/list") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [{ name: "env_check" }] } }));
  } else if (req.method === "tools/call") {
    if (req.params?.name === "fail") {
      console.error("proxy err " + process.env.HTTP_PROXY);
      process.exit(3);
    }
    console.log(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: { content: [{ type: "text", text: JSON.stringify({ http: process.env.HTTP_PROXY, https: process.env.HTTPS_PROXY, all: process.env.ALL_PROXY }) }] }
    }));
  }
});
`;
		const pool = new McpUpstreamClientPool();
		try {
			const httpClient = pool.acquire({
				upstreamId: "u-proxied-http",
				transport: "streamable-http",
				url: `${targetSrv.url}/mcp`,
				timeoutMs: 5000,
				headers: {},
				proxyUrl: `http://127.0.0.1:${proxyAddr.port}`,
				fetcher,
			});
			const httpTools = await httpClient.listTools();
			expect(httpTools.map((t) => t.rawName)).toEqual(["proxied_ping"]);
			expect(proxiedHits.length).toBeGreaterThanOrEqual(2);

			const stdioClient = pool.acquire({
				upstreamId: "u-proxied-stdio",
				transport: "stdio",
				command: process.execPath,
				args: ["-e", stdioScript],
				cwd: null,
				timeoutMs: 5000,
				publicEnv: {},
				secretEnv: {},
				proxyUrl: "http://alice:p%40ssSecret@127.0.0.1:7890",
				proxySecret: "p@ssSecret",
			});
			const envRes = await stdioClient.callTool("env_check", {});
			const parsed = JSON.parse(envRes.content[0]!.text) as {
				http: string;
				https: string;
				all: string;
			};
			expect(parsed.http).toBe("http://alice:p%40ssSecret@127.0.0.1:7890");
			expect(parsed.https).toBe("http://alice:p%40ssSecret@127.0.0.1:7890");
			expect(parsed.all).toBe("http://alice:p%40ssSecret@127.0.0.1:7890");

			await expect(stdioClient.callTool("fail", {})).rejects.toThrow(
				/proxy err \*\*\*/,
			);
		} finally {
			await pool.closeAll();
			proxySrv.closeAllConnections();
			await new Promise<void>((resolve) => proxySrv.close(() => resolve()));
			await targetSrv.close();
		}
	});
});
