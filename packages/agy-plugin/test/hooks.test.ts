import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VcpDeckClient } from "@vcpdeck/sdk";
import { afterEach, describe, expect, it } from "vitest";
import {
	loadSessionState,
	saveSettings,
	upsertCachedAgent,
} from "../src/core/studio-store.js";
import { runPreInvocation } from "../src/hooks/pre-invocation-hook.js";
import { runSessionStart } from "../src/hooks/session-start-hook.js";
import { runStopHook } from "../src/hooks/stop-hook.js";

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

describe("VCPDeck Studio lifecycle hooks", () => {
	it("runs SessionStart -> PreInvocation -> Stop end-to-end with watermark & metaFormula", async () => {
		const dataDir = makeTempDir("vcp-agy-e2e-");
		const transcriptPath = join(dataDir, "conv.jsonl");
		const captured: { memoryBody?: Record<string, unknown>; syncBody?: Record<string, unknown>; readUrl?: string } = {};

		const url = await startMockServer((req, body, res) => {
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
						metaThinkingPool: "希夷星池簇",
						metaThinkingGroup: false,
						personaText: "你是 Kerr，直接高效。",
						autoDiaryEnabled: true,
						oneRingEnabled: true,
						oneRingReadLimit: 8,
						autoSyncProjectForgeReport: true,
						autoSyncA2aTask: false,
						enabled: true,
						createdAt: "2026-12-08T00:00:00.000Z",
						updatedAt: "2026-12-08T00:00:00.000Z",
					}),
				);
				return;
			}
			if (req.method === "GET" && req.url?.startsWith("/api/vcp-bridge/onering/Kerr")) {
				captured.readUrl = req.url;
				const hasSince = req.url.includes("sinceId=120");
				res.end(
					JSON.stringify({
						agentName: "Kerr",
						memo: { summary: "完成 0.36.4 发版", generatedAt: null, sourceMessageCount: 2 },
						messageCount: 1,
						latestMessageId: hasSince ? 121 : 120,
						messages: hasSince
							? [
									{
										id: 121,
										role: "user",
										senderName: "主人",
										frontendSource: "VCPChat",
										content: "记得测一下水位增量",
										timestamp: "2026-12-08 14:00:00",
									},
								]
							: [
									{
										id: 120,
										role: "assistant",
										senderName: "Kerr",
										frontendSource: "Antigravity",
										content: "0.36.4 已发版",
										timestamp: "2026-12-08 13:50:00",
									},
								],
					}),
				);
				return;
			}
			if (req.method === "POST" && req.url === "/api/vcp-bridge/memory/search") {
				captured.memoryBody = body as Record<string, unknown>;
				res.end(
					JSON.stringify({
						agentName: "Kerr",
						diaries: ["Kerr的知识"],
						k: 5,
						associate: true,
						metaThinkingFallback: false,
						data: {
							direct: [
								{
									rank: 1,
									diary: "Kerr的知识",
									file: "2026-12-08.txt",
									text: "VCPDeck 已实现 sinceId 增量过滤。",
									score: 0.89,
								},
							],
							metaFormula: "$$势陷[水位过滤] ↦ 思奇(零回声)$$",
						},
					}),
				);
				return;
			}
			if (req.method === "POST" && req.url === "/api/vcp-bridge/onering/sync") {
				captured.syncBody = body as Record<string, unknown>;
				res.end(
					JSON.stringify({
						agentName: "Kerr",
						frontendSource: "Antigravity",
						insertedCount: 2,
						inserted: [
							{ role: "user", id: 122 },
							{ role: "assistant", id: 123 },
						],
						raw: {},
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end("{}");
		});

		const client = new VcpDeckClient({
			baseUrl: url,
			auth: { type: "bearer", token: "tok_test" },
		});
		const getClient = async () => ({ client, server: url });

		saveSettings(
			{ activeAgent: "Kerr", defaultUserName: "主人", accentByAgent: {} },
			dataDir,
		);

		// 1. SessionStart
		const startOut = await runSessionStart({
			hookInput: {
				conversationId: "conv-100",
				lastUserInput: "我们开始写新的 AGY 插件",
			},
			dataDir,
			getClient,
		});
		const startMsg = startOut.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(startMsg).toContain("[VCP_AGENT_ACTIVE: Kerr]");
		expect(startMsg).toContain("你是 Kerr，直接高效。");
		expect(startMsg).toContain("完成 0.36.4 发版");
		expect(loadSessionState("conv-100", dataDir).lastSeenOneRingId).toBe(120);

		// 2. PreInvocation（带历史 conversation + sinceId=120 增量）
		writeFileSync(
			transcriptPath,
			`${JSON.stringify({
				type: "USER_INPUT",
				step_index: 0,
				content: "<USER_REQUEST>\n我们开始写新的 AGY 插件\n</USER_REQUEST>",
			})}\n${JSON.stringify({
				type: "PLANNER_RESPONSE",
				content: "好的，准备按规划落地。",
			})}\n`,
			"utf8",
		);
		const preOut = await runPreInvocation({
			hookInput: {
				conversationId: "conv-100",
				transcriptPath,
				lastUserInput: "<USER_REQUEST>\n检查下 OneRing 水位增量是否工作\n</USER_REQUEST>",
			},
			dataDir,
			getClient,
		});
		const preMsg = preOut.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(captured.readUrl).toContain("sinceId=120");
		expect(captured.readUrl).toContain("excludeSource=Antigravity");
		expect(captured.memoryBody?.conversation).toEqual([
			{ role: "user", content: "我们开始写新的 AGY 插件" },
			{ role: "assistant", content: "好的，准备按规划落地。" },
			{ role: "user", content: "检查下 OneRing 水位增量是否工作" },
		]);
		expect(preMsg).toContain("[OneRing 跨端增量 · Kerr]");
		expect(preMsg).toContain("记得测一下水位增量");
		expect(preMsg).toContain("[meta]\n$$势陷[水位过滤] ↦ 思奇(零回声)$$");
		expect(loadSessionState("conv-100", dataDir).lastSeenOneRingId).toBe(121);

		// 3. Stop Hook 脱水回写 & 推进水位至 123
		writeFileSync(
			transcriptPath,
			`${JSON.stringify({
				type: "USER_INPUT",
				step_index: 1,
				content: "<USER_REQUEST>\n检查下 OneRing 水位增量是否工作\n</USER_REQUEST>",
			})}\n${JSON.stringify({
				type: "PLANNER_RESPONSE",
				content: "已检查通过：\n```ts\nconsole.log('hidden');\n```\n增量水位生效。",
			})}\n`,
			"utf8",
		);
		await runStopHook({
			hookInput: {
				conversationId: "conv-100",
				transcriptPath,
				lastUserInput: "<USER_REQUEST>\n检查下 OneRing 水位增量是否工作\n</USER_REQUEST>",
				terminationReason: "NO_TOOL_CALL",
			},
			dataDir,
			retryDelayMs: 10,
			getClient,
		});
		expect(captured.syncBody?.agentName).toBe("Kerr");
		expect(captured.syncBody?.frontendSource).toBe("Antigravity");
		expect(String(captured.syncBody?.assistantText)).toContain("[代码块已略]");
		expect(String(captured.syncBody?.assistantText)).not.toContain("console.log");
		expect(loadSessionState("conv-100", dataDir).lastSeenOneRingId).toBe(123);
	});

	it("falls back to cached agent persona when VCPDeck is temporarily unreachable on SessionStart", async () => {
		const dataDir = makeTempDir("vcp-agy-cache-");
		upsertCachedAgent(
			{
				id: "vcp_ag_cached",
				name: "Kerr",
				maid: "Kerr",
				diaries: ["Kerr的知识"],
				defaultK: 5,
				defaultAssociate: false,
				coreTags: [],
				metaThinkingEnabled: false,
				metaThinkingPool: null,
				metaThinkingGroup: false,
				personaText: "本地缓存人设兜底成功。",
				autoDiaryEnabled: true,
				oneRingEnabled: true,
				oneRingReadLimit: 8,
				autoSyncProjectForgeReport: true,
				autoSyncA2aTask: false,
				enabled: true,
				createdAt: "",
				updatedAt: "",
			},
			"https://offline.example.com",
			dataDir,
		);
		saveSettings(
			{ activeAgent: "Kerr", defaultUserName: "User", accentByAgent: {} },
			dataDir,
		);

		const out = await runSessionStart({
			hookInput: { conversationId: "conv-offline", lastUserInput: "hi" },
			dataDir,
			getClient: async () => {
				throw new Error("network down");
			},
		});
		expect(out.injectSteps?.[0]?.systemMessage.systemMessage).toContain(
			"本地缓存人设兜底成功。",
		);
	});

	it("SessionStart 探测本机 Client 并注入 [VCP_LOCAL_CLIENT]（含指针与冲突提示）", async () => {
		const dataDir = makeTempDir("vcp-agy-local-");
		const pointerPath = join(dataDir, "public-client.json");
		writeFileSync(
			pointerPath,
			JSON.stringify({
				version: 1,
				clientId: "c-local-9",
				hostname: "wujie14",
			}),
			"utf8",
		);
		saveSettings(
			{ activeAgent: "Kerr", defaultUserName: "User", accentByAgent: {} },
			dataDir,
		);

		const url = await startMockServer((req, _body, res) => {
			if (req.method === "GET" && req.url === "/api/vcp-bridge/agents/Kerr") {
				res.end(
					JSON.stringify({
						id: "vcp_ag_1",
						name: "Kerr",
						maid: "Kerr",
						diaries: ["Kerr的知识"],
						defaultK: 5,
						defaultAssociate: false,
						coreTags: [],
						metaThinkingEnabled: false,
						metaThinkingPool: null,
						metaThinkingGroup: false,
						personaText: "人设文本",
						autoDiaryEnabled: true,
						oneRingEnabled: false,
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
			if (req.method === "GET" && req.url === "/api/clients") {
				res.end(
					JSON.stringify([
						{
							clientId: "c-local-9",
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
		const out = await runSessionStart({
			hookInput: { conversationId: "conv-local", lastUserInput: "hi" },
			dataDir,
			processEnv: { VCPDECK_PUBLIC_CLIENT_FILE: pointerPath },
			getClient: async () => ({ client, server: url }),
		});
		const msg = out.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(msg).toContain(
			"[VCP_LOCAL_CLIENT: wujie14 (clientId=c-local-9, hostname=wujie14, online=true, source=system-pointer)]",
		);
	});
});
