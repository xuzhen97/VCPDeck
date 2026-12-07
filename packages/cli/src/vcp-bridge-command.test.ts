import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { saveCliConfig, type ConfigPaths } from "./config.js";
import { runVcpBridgeCommand } from "./vcp-bridge-command.js";

const tempDirs: string[] = [];
const servers: Server[] = [];

async function fixture(port: number): Promise<{
	paths: ConfigPaths;
	processEnv: NodeJS.ProcessEnv;
}> {
	const root = await mkdtemp(join(tmpdir(), "vcpdeck-vcp-cli-"));
	tempDirs.push(root);
	const paths = { globalConfigPath: join(root, "config.json"), cwd: root };
	await saveCliConfig(paths.globalConfigPath, {
		version: 1,
		defaultEnvironment: "test",
		environments: {
			test: {
				server: `http://127.0.0.1:${port}`,
				auth: { type: "bearer", token: "vcp_test_token" },
			},
		},
	});
	return {
		paths,
		processEnv: {
			VCPDECK_TEST_TOKEN: "vcp_test_token",
			MEM_TOKEN: "mem-secret-from-env",
		},
	};
}

async function listen(
	handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ port: number }> {
	const server = createServer(handler);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	if (!addr || typeof addr === "string") throw new Error("server not listening");
	return { port: addr.port };
}

afterEach(async () => {
	await Promise.all(
		servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))),
	);
	await Promise.all(
		tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
	);
});

describe("vcpdeck vcp CLI command", () => {
	it("updates config from env token, searches memory, and reads OneRing", async () => {
		let updatedBody: unknown = null;
		const { port } = await listen(async (req, res) => {
			let bodyStr = "";
			for await (const chunk of req) bodyStr += chunk;
			const parsed = bodyStr ? JSON.parse(bodyStr) : undefined;
			res.setHeader("content-type", "application/json");
			if (req.method === "PUT" && req.url === "/api/vcp-bridge/config") {
				updatedBody = parsed;
				res.end(
					JSON.stringify({
						configured: true,
						enabled: true,
						vcpUrl: "http://127.0.0.1:6005",
						humanToolUrl: "http://127.0.0.1:6007",
						hasMemoryToken: true,
						hasHumanToolToken: false,
						allowPrivateHttp: false,
						outboundProxyId: null,
						defaultFrontendSource: "VCPDeck",
						defaultSenderName: "User",
						lastHealthAt: null,
						lastHealthOk: null,
						lastHealthDetail: null,
						updatedAt: "2026-12-07T00:00:00.000Z",
					}),
				);
				return;
			}
			if (req.method === "POST" && req.url === "/api/vcp-bridge/memory/search") {
				res.end(
					JSON.stringify({
						agentName: "Kerr",
						diaries: ["Kerr"],
						k: 5,
						associate: false,
						metaThinkingFallback: false,
						data: { results: [{ id: "1" }] },
					}),
				);
				return;
			}
			if (req.method === "GET" && req.url === "/api/vcp-bridge/onering/Kerr?limit=8") {
				res.end(
					JSON.stringify({
						agentName: "Kerr",
						memo: { summary: "Phase 2 done", generatedAt: null, sourceMessageCount: 2 },
						messageCount: 1,
						messages: [
							{
								role: "assistant",
								senderName: "Kerr",
								frontendSource: "VCPDeck",
								content: "记忆桥接已上线",
								timestamp: "2026-12-07 16:45",
							},
						],
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end("{}");
		});

		const { paths, processEnv } = await fixture(port);
		const logs: string[] = [];

		await runVcpBridgeCommand(
			"config",
			["set", "--enable", "--memory-token-env=MEM_TOKEN", "--json"],
			{ paths, processEnv, log: (m) => logs.push(m) },
		);
		expect(updatedBody).toMatchObject({
			enabled: true,
			memoryToken: "mem-secret-from-env",
		});

		await runVcpBridgeCommand(
			"memory",
			["ProjectForge 架构", "--agent=Kerr", "--json"],
			{ paths, processEnv, log: (m) => logs.push(m) },
		);
		expect(logs[1]).toContain('"agentName": "Kerr"');

		await runVcpBridgeCommand(
			"onering",
			["read", "Kerr", "--limit=8"],
			{ paths, processEnv, log: (m) => logs.push(m) },
		);
		expect(logs[2]).toContain("[Memo] Phase 2 done");
		expect(logs[2]).toContain("记忆桥接已上线");
	});

	it("imports and cleans personaText from file when updating an agent binding", async () => {
		let patchedBody: unknown = null;
		const { port } = await listen(async (req, res) => {
			let bodyStr = "";
			for await (const chunk of req) bodyStr += chunk;
			const parsed = bodyStr ? JSON.parse(bodyStr) : undefined;
			res.setHeader("content-type", "application/json");
			if (req.method === "PATCH" && req.url === "/api/vcp-bridge/agents/Kerr") {
				patchedBody = parsed;
				res.end(
					JSON.stringify({
						id: "vcp_ag_1",
						name: "Kerr",
						maid: "Kerr",
						diaries: ["Kerr的知识"],
						defaultK: 5,
						defaultAssociate: true,
						coreTags: [],
						metaThinkingEnabled: false,
						metaThinkingPool: null,
						metaThinkingGroup: false,
						personaText: (parsed as { personaText?: string | null })?.personaText ?? null,
						autoDiaryEnabled: true,
						oneRingEnabled: true,
						oneRingReadLimit: 8,
						autoSyncProjectForgeReport: true,
						autoSyncA2aTask: false,
						enabled: true,
						createdAt: "2026-12-07T00:00:00.000Z",
						updatedAt: "2026-12-07T00:00:00.000Z",
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end("{}");
		});

		const { paths, processEnv } = await fixture(port);
		const personaPath = join(paths.cwd, "Kerr.txt");
		await writeFile(
			personaPath,
			"<---VCP记忆思维区Start--->ignore<---VCP记忆思维区End--->\n我是 Kerr {{slot}}。\n",
			"utf8",
		);
		const logs: string[] = [];

		await runVcpBridgeCommand(
			"agents",
			["update", "Kerr", `--persona-file=${personaPath}`, "--clean-persona", "--json"],
			{ paths, processEnv, log: (m) => logs.push(m) },
		);
		expect(patchedBody).toEqual({ personaText: "我是 Kerr 。" });
		expect(logs[0]).toContain("我是 Kerr 。");
	});

	it("passes metaThinking, coreTags, OneRing watermark filters and maxRecords in CLI commands", async () => {
		let capturedMemoryBody: unknown = null;
		let capturedReadUrl = "";
		let capturedSyncBody: unknown = null;
		let capturedAgentPatch: unknown = null;
		const { port } = await listen(async (req, res) => {
			let bodyStr = "";
			for await (const chunk of req) bodyStr += chunk;
			const parsed = bodyStr ? JSON.parse(bodyStr) : undefined;
			res.setHeader("content-type", "application/json");
			if (req.method === "POST" && req.url === "/api/vcp-bridge/memory/search") {
				capturedMemoryBody = parsed;
				res.end(JSON.stringify({ agentName: "Kerr", diaries: ["Kerr"], k: 5, associate: false, metaThinkingFallback: false, data: {} }));
				return;
			}
			if (req.method === "GET" && req.url?.startsWith("/api/vcp-bridge/onering/Kerr")) {
				capturedReadUrl = req.url;
				res.end(JSON.stringify({ agentName: "Kerr", memo: null, messageCount: 0, latestMessageId: 42, messages: [] }));
				return;
			}
			if (req.method === "POST" && req.url === "/api/vcp-bridge/onering/sync") {
				capturedSyncBody = parsed;
				res.end(JSON.stringify({ agentName: "Kerr", frontendSource: "ClaudeCode", insertedCount: 2, inserted: [{ role: "user", id: 43 }, { role: "assistant", id: 44 }], raw: {} }));
				return;
			}
			if (req.method === "PATCH" && req.url === "/api/vcp-bridge/agents/Kerr") {
				capturedAgentPatch = parsed;
				res.end(JSON.stringify({ id: "vcp_ag_1", name: "Kerr", maid: "Kerr", diaries: [], defaultK: 5, defaultAssociate: false, coreTags: [], metaThinkingEnabled: true, metaThinkingPool: "core", metaThinkingGroup: true, personaText: null, autoDiaryEnabled: true, oneRingEnabled: true, oneRingReadLimit: 12, autoSyncProjectForgeReport: true, autoSyncA2aTask: false, enabled: true, createdAt: "", updatedAt: "" }));
				return;
			}
			res.statusCode = 404;
			res.end("{}");
		});

		const { paths, processEnv } = await fixture(port);
		const logs: string[] = [];

		await runVcpBridgeCommand(
			"memory",
			["测试检索", "--agent=Kerr", "--core-tags=VCPDeck,ADR", "--meta-pool=core", "--meta-group", "--json"],
			{ paths, processEnv, log: (m) => logs.push(m) },
		);
		expect(capturedMemoryBody).toEqual({
			query: "测试检索",
			agentName: "Kerr",
			coreTags: ["VCPDeck", "ADR"],
			metaThinking: { pool: "core", group: true },
		});

		await runVcpBridgeCommand(
			"onering",
			["read", "Kerr", "--limit=8", "--since-id=40", "--exclude-source=ClaudeCode", "--json"],
			{ paths, processEnv, log: (m) => logs.push(m) },
		);
		expect(capturedReadUrl).toBe("/api/vcp-bridge/onering/Kerr?limit=8&sinceId=40&excludeSource=ClaudeCode");

		await runVcpBridgeCommand(
			"onering",
			["sync", "Kerr", "--user=u", "--assistant=a", "--source=ClaudeCode", "--max-records=300", "--json"],
			{ paths, processEnv, log: (m) => logs.push(m) },
		);
		expect(capturedSyncBody).toEqual({
			agentName: "Kerr",
			userText: "u",
			assistantText: "a",
			frontendSource: "ClaudeCode",
			maxRecords: 300,
		});

		await runVcpBridgeCommand(
			"agents",
			["update", "Kerr", "--meta-thinking", "--meta-pool=core", "--meta-group", "--onering-limit=12", "--json"],
			{ paths, processEnv, log: (m) => logs.push(m) },
		);
		expect(capturedAgentPatch).toEqual({
			metaThinkingEnabled: true,
			metaThinkingPool: "core",
			metaThinkingGroup: true,
			oneRingReadLimit: 12,
		});
	});
});
