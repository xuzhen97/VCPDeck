import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VcpDeckClient } from "@vcpdeck/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { runSessionStart } from "../src/hooks/session-start-hook.js";
import { saveHoronCredentials } from "../src/horon/credentials.js";
import { computeRulesVersion } from "../src/horon/rules-db.js";
import { createStudioMcpHandler } from "../src/mcp/server.js";

const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

async function startMockServer(
	handler: (req: IncomingMessage, body: unknown, res: ServerResponse) => void,
): Promise<string> {
	const server = createServer(async (req, res) => {
		let raw = "";
		for await (const c of req) raw += c;
		const parsed = raw ? JSON.parse(raw) : undefined;
		res.setHeader("content-type", "application/json");
		handler(req, parsed, res);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	const port = typeof addr === "object" && addr ? addr.port : 0;
	cleanups.push(
		() =>
			new Promise<void>((resolve, reject) =>
				server.close((err) => (err ? reject(err) : resolve())),
			),
	);
	return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
	while (cleanups.length > 0) {
		const fn = cleanups.pop();
		if (fn) await fn();
	}
});

describe("VCPDeck Studio MCP Server", () => {
	it("serves MCP App ui:// resource, activates agent, forwards vcp_memory_search, and logs redacted TCR", async () => {
		const dataDir = makeTempDir("vcp-agy-mcp-");
		const appHtml = join(dataDir, "app.html");
		writeFileSync(appHtml, "<html><body>Mock Studio UI</body></html>", "utf8");

		const url = await startMockServer((req, body, res) => {
			if (req.method === "GET" && req.url?.startsWith("/api/vcp-bridge/agents?")) {
				res.end(
					JSON.stringify({
						data: [
							{
								id: "vcp_ag_1",
								name: "Kerr",
								maid: "Kerr",
								diaries: ["Kerr的知识"],
								defaultK: 5,
								defaultAssociate: true,
								coreTags: ["VCPDeck"],
								metaThinkingEnabled: true,
								metaThinkingPool: null,
								metaThinkingGroup: false,
								personaText: "Kerr人设正文",
								autoDiaryEnabled: true,
								oneRingEnabled: true,
								oneRingReadLimit: 8,
								autoSyncProjectForgeReport: true,
								autoSyncA2aTask: false,
								enabled: true,
								createdAt: "",
								updatedAt: "",
							},
						],
						total: 1,
						page: 1,
						pageSize: 100,
						totalPages: 1,
					}),
				);
				return;
			}
			if (req.method === "GET" && req.url === "/api/vcp-bridge/agents/Kerr") {
				res.end(
					JSON.stringify({
						id: "vcp_ag_1",
						name: "Kerr",
						maid: "Kerr",
						diaries: ["Kerr的知识"],
						defaultK: 5,
						defaultAssociate: true,
						coreTags: ["VCPDeck"],
						metaThinkingEnabled: true,
						metaThinkingPool: null,
						metaThinkingGroup: false,
						personaText: "Kerr人设正文",
						autoDiaryEnabled: true,
						oneRingEnabled: true,
						oneRingReadLimit: 8,
						autoSyncProjectForgeReport: true,
						autoSyncA2aTask: false,
						enabled: true,
						createdAt: "",
						updatedAt: "",
					}),
				);
				return;
			}
			if (req.method === "GET" && req.url?.startsWith("/api/vcp-bridge/onering/Kerr")) {
				res.end(
					JSON.stringify({
						agentName: "Kerr",
						memo: null,
						messageCount: 0,
						latestMessageId: 10,
						messages: [],
					}),
				);
				return;
			}
			if (req.method === "POST" && req.url === "/api/vcp-bridge/memory/search") {
				const b = body as { query?: string; agentName?: string };
				res.end(
					JSON.stringify({
						agentName: b.agentName ?? "Kerr",
						diaries: ["Kerr的知识"],
						k: 5,
						associate: true,
						metaThinkingFallback: false,
						data: { direct: [{ rank: 1, text: `hit for ${b.query}` }] },
					}),
				);
				return;
			}
			if (req.method === "GET" && req.url === "/api/clients") {
				res.end(
					JSON.stringify([
						{
							clientId: "c-wujie14",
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
				);
				return;
			}
			res.statusCode = 404;
			res.end("{}");
		});

		const client = new VcpDeckClient({
			baseUrl: url,
			auth: { type: "bearer", token: "tok" },
		});
		const studio = createStudioMcpHandler({
			dataDir,
			appHtmlPath: appHtml,
			resolveClient: async () => ({
				client,
				summary: {
					name: "deck",
					server: url,
					authType: "bearer",
					maskedCredential: "tok...****",
					source: "test",
				},
			}),
		});

		const initReply = (await studio.handleJsonRpc({
			id: 1,
			method: "initialize",
		})) as { result: { capabilities: Record<string, unknown> } };
		expect(initReply.result.capabilities).toHaveProperty("resources");

		const readUi = (await studio.handleJsonRpc({
			id: 2,
			method: "resources/read",
			params: { uri: "ui://vcpdeck-studio/app.html" },
		})) as { result: { contents: Array<{ mimeType: string; text: string }> } };
		expect(readUi.result.contents[0].mimeType).toBe("text/html;profile=mcp-app");
		expect(readUi.result.contents[0].text).toContain("Mock Studio UI");

		const act = await studio.handleToolCall("vcpdeck_studio_activate_agent", {
			agentName: "Kerr",
		});
		expect(act.isError).toBeUndefined();
		expect(act.structuredContent?.activeAgent).toBe("Kerr");
		expect(String(act.structuredContent?.contextBlock)).toContain("Kerr人设正文");

		const search = await studio.handleToolCall("vcp_memory_search", {
			query: "架构边界",
			agentName: "Kerr",
			apiToken: "should-be-redacted",
		});
		expect(search.isError).toBeUndefined();

		const tcr = await studio.handleToolCall("vcpdeck_studio_list_tool_calls", {
			limit: 10,
		});
		const recs = tcr.structuredContent?.records as Array<{
			toolName: string;
			argsPreview: Record<string, unknown>;
		}>;
		expect(recs).toHaveLength(1);
		expect(recs[0].toolName).toBe("vcp_memory_search");
		expect(recs[0].argsPreview.apiToken).toBe("***");

		const stateRes = await studio.handleToolCall("vcpdeck_studio_get_state", {
			skipHealth: true,
		});
		expect(stateRes.isError).toBeUndefined();
		expect(stateRes.structuredContent?.localClient).toMatchObject({
			availableClients: [
				expect.objectContaining({ clientId: "c-wujie14", name: "wujie14" }),
			],
		});
	});

	it("switches to Horon-only (no VCP persona) mode via activate_agent('') and keeps full Horon boot on next SessionStart", async () => {
		const dataDir = makeTempDir("vcp-agy-horon-only-");
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk_test_horon_only_9999",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);

		const studio = createStudioMcpHandler({
			dataDir,
			processEnv: {},
			resolveClient: async () => {
				throw new Error("VCPDeck offline");
			},
		});

		const res = await studio.handleToolCall("vcpdeck_studio_activate_agent", {
			agentName: "",
		});
		expect(res.isError).toBeUndefined();
		expect(res.structuredContent?.activeAgent).toBe("");
		expect(res.structuredContent?.contextBlock).toBe("");
		expect(res.structuredContent?.horon).toMatchObject({
			config: {
				enabled: true,
				source: "file",
				hasRemoteKey: true,
			},
		});

		const emptyRules = {
			concepts: [],
			sensor_hooks: [],
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		};
		const ver = computeRulesVersion(emptyRules);
		const bootOutput = [
			"════════ [1/2] Startup nodes (Tag boot, 2 total) ════════",
			"CONCEPT: HoronSelf (ID: 1)",
			"Tags: boot, persona",
			"Horon 自带人设内容",
			"CONCEPT: WorkRule (ID: 2)",
			"Tags: boot, rule",
			"Horon 工作规范",
		].join("\n");

		const startOut = await runSessionStart({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-horon-only-1",
				lastUserInput: "你好，开始排查问题",
			},
			getConvMeta: async () => null,
			horonFetch: async (url) =>
				new Response(
					JSON.stringify(
						String(url).endsWith("/v1/cli")
							? { ok: true, output: bootOutput, error: "", rules_version: ver }
							: { version: ver, rules: emptyRules },
					),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});

		const injected = startOut.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
		expect(injected).not.toContain("[VCP_AGENT_ACTIVE:");
		expect(injected).not.toContain("[人设主权裁决]");
		expect(injected).toContain("Horon 自带人设内容");
		expect(injected).toContain("Horon 工作规范");
	});
});
