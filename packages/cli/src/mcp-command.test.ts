import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { runMcpStdioBridge } from "./mcp-command.js";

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
			{ stdin, stdout, error: stderr, fetch: fetchMock as any },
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
