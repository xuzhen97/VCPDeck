import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { VCP_BRIDGE_ERROR_CODES, type ActorContext } from "@vcpdeck/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../../generated/client/index.js";
import { VcpBridgeService } from "./vcp-bridge.service.js";

const SERVER_ROOT = process.cwd();
const PRISMA_CLI = join(SERVER_ROOT, "node_modules", "prisma", "build", "index.js");
const SCHEMA_PATH = join(SERVER_ROOT, "prisma", "schema.prisma");

const ADMIN_ACTOR: ActorContext = {
	identityId: "id-admin",
	displayName: "Kerr",
	isAdmin: true,
	credentialId: "cred-admin",
	sessionId: null,
	source: "cli",
	requestId: "req-admin",
};

const OPERATOR_ACTOR: ActorContext = {
	identityId: "id-op",
	displayName: "alice",
	isAdmin: false,
	credentialId: "cred-op",
	sessionId: null,
	source: "cli",
	requestId: "req-op",
};

const MCP_OAUTH_ACTOR: ActorContext = {
	identityId: "id-admin",
	displayName: "Kerr",
	isAdmin: true,
	credentialId: null,
	sessionId: null,
	source: "mcp-oauth",
	oauthProfileSlug: "vcpdeck",
	requestId: "req-oauth",
};

function toUrl(filePath: string): string {
	return `file:${filePath.replace(/\\/g, "/")}`;
}

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("VcpBridgeService", () => {
	let dir: string;
	let prisma: PrismaClient;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "vcp-bridge-server-"));
		const dbUrl = toUrl(join(dir, "test.db"));
		execFileSync(
			process.execPath,
			[PRISMA_CLI, "db", "push", "--schema", SCHEMA_PATH, "--url", dbUrl],
			{ cwd: SERVER_ROOT, stdio: "pipe" },
		);
		prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: dbUrl }, {}) });
	});

	afterAll(async () => {
		await prisma.$disconnect();
		if (dir) {
			try {
				rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
			} catch {
				// Windows 上 libsql 句柄由系统临时目录清理兜底。
			}
		}
	});

	beforeEach(async () => {
		await prisma.vcpAgentBinding.deleteMany();
		await prisma.vcpBridgeConnection.deleteMany();
	});

	function createService(options: {
		fetcher?: typeof globalThis.fetch;
		keyDirSuffix?: string;
		now?: () => Date;
	} = {}) {
		const workDir = join(dir, options.keyDirSuffix ?? `run-${Date.now()}-${Math.random()}`);
		return VcpBridgeService.withDeps({
			prisma: prisma as never,
			env: {},
			cwd: workDir,
			fetcher: options.fetcher ?? vi.fn(async () => jsonResponse({ ok: true })),
			now: options.now,
		});
	}

	it("encrypts tokens at rest, hides plaintext on getConfig, and enforces admin & fail-closed key rules", async () => {
		const keySuffix = "crypto-run";
		const service = createService({ keyDirSuffix: keySuffix });

		await expect(
			service.updateConfig(
				{ vcpUrl: "http://127.0.0.1:6005", memoryToken: "secret" },
				OPERATOR_ACTOR,
			),
		).rejects.toMatchObject({ code: VCP_BRIDGE_ERROR_CODES.ADMIN_REQUIRED });

		const saved = await service.updateConfig(
			{
				enabled: true,
				vcpUrl: "http://127.0.0.1:6005/",
				humanToolUrl: "http://127.0.0.1:6007/",
				memoryToken: "mem-secret-123",
				humanToolToken: "ht-secret-456",
			},
			ADMIN_ACTOR,
		);
		expect(saved.hasMemoryToken).toBe(true);
		expect(saved.hasHumanToolToken).toBe(true);
		expect(JSON.stringify(saved)).not.toContain("mem-secret-123");
		expect(JSON.stringify(saved)).not.toContain("ht-secret-456");

		const rawRow = await prisma.vcpBridgeConnection.findUnique({
			where: { id: "default" },
		});
		expect(rawRow?.memoryTokenCiphertext).toBeTruthy();
		expect(rawRow?.memoryTokenCiphertext).not.toContain("mem-secret-123");

		// 模拟根密钥缺失，有历史密文时必须 fail closed
		const broken = VcpBridgeService.withDeps({
			prisma: prisma as never,
			env: {},
			cwd: join(dir, "missing-key-dir"),
		});
		await expect(broken.probeHealth(ADMIN_ACTOR)).rejects.toMatchObject({
			code: VCP_BRIDGE_ERROR_CODES.KEY_UNAVAILABLE,
		});
	});

	it("probes health, searches RiverMemo with 403 metaThinking fallback & 30s cooldown", async () => {
		let nowMs = 1_700_000_000_000;
		const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
		let memoryMode: "ok" | "fallback403" | "down503" = "ok";

		const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			calls.push({ url, body });

			if (url.endsWith("/v1/memory/search")) {
				if (Object.keys(body).length === 0) {
					return jsonResponse({ error: "query required" }, 400);
				}
				if (memoryMode === "fallback403" && body.metaThinking !== undefined) {
					return jsonResponse({ error: "metaThinking forbidden" }, 403);
				}
				if (memoryMode === "down503") {
					return jsonResponse({ error: "down" }, 503);
				}
				return jsonResponse({ results: [{ id: "m1", score: 0.91 }] }, 200);
			}
			if (url.endsWith("/v1/human/tool") && body.name === "OneRingBridge") {
				return jsonResponse({
					status: "success",
					result: JSON.stringify({ agents: ["Kerr"] }),
				});
			}
			return jsonResponse({ error: "unknown" }, 404);
		}) as unknown as typeof globalThis.fetch;

		const service = createService({
			fetcher,
			keyDirSuffix: "mem-run",
			now: () => new Date(nowMs),
		});

		await service.updateConfig(
			{
				enabled: true,
				memoryToken: "tok-m",
				humanToolToken: "tok-h",
			},
			ADMIN_ACTOR,
		);
		await service.createAgent(
			{
				name: "Kerr",
				diaries: ["Kerr", "公共的知识"],
				defaultK: 6,
				metaThinkingEnabled: true,
				metaThinkingPool: "core",
			},
			ADMIN_ACTOR,
		);

		const health = await service.probeHealth(ADMIN_ACTOR);
		expect(health.memoryApi).toBe(true);
		expect(health.humanTool).toBe(true);
		expect(health.oneRingBridge).toBe(true);

		memoryMode = "fallback403";
		const res = await service.searchMemory(
			{ agentName: "Kerr", query: "ProjectForge 双进程锁" },
			OPERATOR_ACTOR,
		);
		expect(res.metaThinkingFallback).toBe(true);
		expect(res.diaries).toEqual(["Kerr", "公共的知识"]);
		expect(res.k).toBe(6);

		// 连续两次 503 后进入 30s 冷却熔断
		memoryMode = "down503";
		await expect(
			service.searchMemory({ agentName: "Kerr", query: "a" }, OPERATOR_ACTOR),
		).rejects.toMatchObject({ code: VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED });
		await expect(
			service.searchMemory({ agentName: "Kerr", query: "b" }, OPERATOR_ACTOR),
		).rejects.toMatchObject({ code: VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED });
		await expect(
			service.searchMemory({ agentName: "Kerr", query: "c" }, OPERATOR_ACTOR),
		).rejects.toMatchObject({ code: VCP_BRIDGE_ERROR_CODES.COOLDOWN_ACTIVE });

		// 31 秒后冷却解除恢复
		nowMs += 31_000;
		memoryMode = "ok";
		const recovered = await service.searchMemory(
			{ agentName: "Kerr", query: "recovered", metaThinking: false },
			OPERATOR_ACTOR,
		);
		expect((recovered.data as { results: unknown[] }).results).toHaveLength(1);
	});

	it("writes DailyNote, syncs OneRing, handles ProjectForge SubmitReport hook & A2A context recall", async () => {
		const recordedCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
		const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			if (url.endsWith("/v1/memory/search")) {
				return jsonResponse({
					results: [{ note: "历史决策: 单信任域" }],
					metaFormula: "Kerr ⊗ VCPBridge ⇒ 记忆桥接",
				}, 200);
			}
			if (url.endsWith("/v1/human/tool")) {
				const args = (body.arguments ?? {}) as Record<string, unknown>;
				recordedCalls.push({ name: String(body.name), arguments: args });
				if (body.name === "OneRingBridge" && args.command === "read") {
					return jsonResponse({
						status: "success",
						result: JSON.stringify({
							agentName: "Kerr",
							memo: { summary: "刚落地 Phase 1", generatedAt: "2026-12-07 16:00", sourceMessageCount: 4 },
							messageCount: 1,
							messages: [
								{ role: "user", senderName: "徐震", frontendSource: "VCPChat", content: "推进 Phase 2" },
							],
						}),
					});
				}
				if (body.name === "OneRingBridge" && args.command === "record") {
					return jsonResponse({
						status: "success",
						result: JSON.stringify({ insertedCount: 2 }),
					});
				}
				return jsonResponse({ status: "success", file: "2026-12-07.txt" });
			}
			return jsonResponse({}, 404);
		}) as unknown as typeof globalThis.fetch;

		const service = createService({ fetcher, keyDirSuffix: "hooks-run" });
		await service.updateConfig(
			{
				enabled: true,
				memoryToken: "tok-m",
				humanToolToken: "tok-h",
				defaultFrontendSource: "VCPDeck",
			},
			ADMIN_ACTOR,
		);
		await service.createAgent(
			{
				name: "Kerr",
				diaries: ["Kerr"],
				personaText: "你是 Kerr，擅长架构排查与工程落地。",
				autoDiaryEnabled: true,
				oneRingEnabled: true,
				autoSyncProjectForgeReport: true,
				autoSyncA2aTask: true,
			},
			ADMIN_ACTOR,
		);

		const createdAgent = await service.getAgent("Kerr", OPERATOR_ACTOR);
		expect(createdAgent.personaText).toBe("你是 Kerr，擅长架构排查与工程落地。");

		const diaryRes = await service.writeDiary(
			{
				agentName: "Kerr",
				title: "VCPBridge 测试",
				content: "通过 RiverMemo / DailyNote / OneRing 联调。",
				tags: ["VCPDeck", "VCPBridge"],
			},
			OPERATOR_ACTOR,
		);
		expect(diaryRes.ok).toBe(true);
		expect(recordedCalls[0].name).toBe("DailyNote");
		expect(recordedCalls[0].arguments.Tag).toBe("VCPDeck, VCPBridge");

		// 测试 ProjectForge SubmitReport 自动回写 OneRing
		const synced = await service.onProjectForgeReportSubmitted({
			clientId: "win-1",
			clientName: "alpha",
			actorName: "Kerr",
			projectId: "p100",
			params: { projectId: "p100", status: "accepted", report: "全部单测通过" },
			result: { ok: true },
		});
		expect(synced).toBe(true);
		const recordCall = recordedCalls.find(
			(c) => c.name === "OneRingBridge" && c.arguments.command === "record",
		);
		expect(recordCall?.arguments.frontendSource).toBe("VCPDeck");
		expect(String(recordCall?.arguments.assistantText)).toContain("p100");

		// 测试 A2A 启动上下文召回（含人设 + OneRing + RiverMemo）
		const a2aCtx = await service.buildA2aStartupContext(["Kerr"], "继续施工 VCPBridge");
		expect(a2aCtx).toContain('<vcp_persona agent="Kerr">');
		expect(a2aCtx).toContain("你是 Kerr，擅长架构排查与工程落地。");
		expect(a2aCtx).toContain('<vcp_context agent="Kerr">');
		expect(a2aCtx).toContain("OneRing 近期跨端流水");
		expect(a2aCtx).toContain("RiverMemo 相关记忆");
		expect(a2aCtx).toContain("元思考推理链 (metaFormula)");
		expect(a2aCtx).toContain("Kerr ⊗ VCPBridge ⇒ 记忆桥接");

		// 即使关闭 autoSyncA2aTask，保留的 personaText 仍可作为角色前置人设注入
		await service.updateAgent("Kerr", { autoSyncA2aTask: false }, ADMIN_ACTOR);
		const personaOnlyCtx = await service.buildA2aStartupContext(["Kerr"], "任意任务");
		expect(personaOnlyCtx).toContain('<vcp_persona agent="Kerr">');
		expect(personaOnlyCtx).not.toContain("<vcp_context");

		// 清空 personaText 且 autoSyncA2aTask=false 时不注入额外前缀
		await service.updateAgent("Kerr", { personaText: null }, ADMIN_ACTOR);
		expect(await service.buildA2aStartupContext(["Kerr"], "任意任务")).toBeNull();

		// 关闭 autoDiaryEnabled 后必须拦截日记写入
		await service.updateAgent("Kerr", { autoDiaryEnabled: false }, ADMIN_ACTOR);
		await expect(
			service.writeDiary(
				{
					agentName: "Kerr",
					content: "blocked",
					tags: ["Test"],
				},
				OPERATOR_ACTOR,
			),
		).rejects.toMatchObject({ code: VCP_BRIDGE_ERROR_CODES.AUTO_DIARY_DISABLED });
	});

	it("forwards conversation history, filters OneRing deltas by sinceId/excludeSource, and returns inserted IDs", async () => {
		const captured: { memoryBody: Record<string, unknown> | null } = {
			memoryBody: null,
		};
		const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			if (url.endsWith("/v1/memory/search")) {
				captured.memoryBody = body;
				return jsonResponse({ results: [{ note: "上下文命中" }] }, 200);
			}
			if (url.endsWith("/v1/human/tool")) {
				const args = (body.arguments ?? {}) as Record<string, unknown>;
				if (body.name === "OneRingBridge" && args.command === "read") {
					return jsonResponse({
						status: "success",
						result: JSON.stringify({
							agentName: "Kerr",
							memo: null,
							messages: [
								{ id: 10, role: "user", frontendSource: "VCPChat", content: "old" },
								{ id: 11, role: "user", frontendSource: "ClaudeCode", content: "self-echo" },
								{ id: 12, role: "assistant", frontendSource: "VCPChat", content: "external-delta" },
							],
						}),
					});
				}
				if (body.name === "OneRingBridge" && args.command === "record") {
					return jsonResponse({
						status: "success",
						result: JSON.stringify({
							insertedCount: 2,
							inserted: [
								{ role: "user", id: 13 },
								{ role: "assistant", id: 14 },
							],
						}),
					});
				}
			}
			return jsonResponse({}, 404);
		}) as unknown as typeof globalThis.fetch;

		const service = createService({ fetcher, keyDirSuffix: "delta-align" });
		await service.updateConfig(
			{ enabled: true, memoryToken: "tok-m", humanToolToken: "tok-h" },
			ADMIN_ACTOR,
		);
		await service.createAgent({ name: "Kerr", diaries: ["Kerr"] }, ADMIN_ACTOR);

		await service.searchMemory(
			{
				agentName: "Kerr",
				query: "继续排查",
				conversation: [
					{ role: "user", content: "先看日志" },
					{ role: "assistant", content: "已定位报错" },
				],
			},
			OPERATOR_ACTOR,
		);
		expect(captured.memoryBody?.conversation).toEqual([
			{ role: "user", content: "先看日志" },
			{ role: "assistant", content: "已定位报错" },
		]);

		const delta = await service.readOneRing(
			{ agentName: "Kerr", limit: 8, sinceId: 10, excludeSource: "claudecode" },
			OPERATOR_ACTOR,
		);
		expect(delta.latestMessageId).toBe(12);
		expect(delta.messageCount).toBe(1);
		expect(delta.messages).toEqual([
			{ id: 12, role: "assistant", frontendSource: "VCPChat", content: "external-delta" },
		]);

		const synced = await service.recordOneRing(
			{
				agentName: "Kerr",
				userText: "完成修复",
				assistantText: "测试全绿",
				frontendSource: "ClaudeCode",
				maxRecords: 300,
			},
			OPERATOR_ACTOR,
		);
		expect(synced.insertedCount).toBe(2);
		expect(synced.inserted).toEqual([
			{ role: "user", id: 13 },
			{ role: "assistant", id: 14 },
		]);
	});

	it("allows mcp-oauth actor to invoke VCPBridge business capabilities while still blocking config/admin mutations", async () => {
		const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			if (url.endsWith("/v1/memory/search")) {
				return jsonResponse({ results: [{ note: "oauth 检索命中" }] }, 200);
			}
			if (url.endsWith("/v1/human/tool")) {
				const args = (body.arguments ?? {}) as Record<string, unknown>;
				if (body.name === "DailyNote" && args.command === "create") {
					return jsonResponse({ status: "success", result: "created" });
				}
				if (body.name === "OneRingBridge" && args.command === "read") {
					return jsonResponse({
						status: "success",
						result: JSON.stringify({
							agentName: "Kerr",
							memo: { summary: "oauth-summary" },
							messages: [
								{ id: 21, role: "assistant", frontendSource: "VCPChat", content: "hi" },
							],
						}),
					});
				}
				if (body.name === "OneRingBridge" && args.command === "record") {
					return jsonResponse({
						status: "success",
						result: JSON.stringify({
							insertedCount: 2,
							inserted: [
								{ role: "user", id: 22 },
								{ role: "assistant", id: 23 },
							],
						}),
					});
				}
			}
			return jsonResponse({}, 404);
		}) as unknown as typeof globalThis.fetch;

		const service = createService({ fetcher, keyDirSuffix: "oauth-parity" });
		await service.updateConfig(
			{ enabled: true, memoryToken: "tok-m", humanToolToken: "tok-h" },
			ADMIN_ACTOR,
		);
		await service.createAgent({ name: "Kerr", diaries: ["Kerr"] }, ADMIN_ACTOR);

		const agents = await service.listAgents({ enabledOnly: true }, MCP_OAUTH_ACTOR);
		expect(agents.total).toBe(1);
		const kerr = await service.getAgent("Kerr", MCP_OAUTH_ACTOR);
		expect(kerr.name).toBe("Kerr");

		const searchRes = await service.searchMemory(
			{ agentName: "Kerr", query: "OAuth2 能力对齐" },
			MCP_OAUTH_ACTOR,
		);
		expect(searchRes.agentName).toBe("Kerr");

		const diaryRes = await service.writeDiary(
			{
				agentName: "Kerr",
				mode: "create",
				content: "通过 OAuth2 写入日记",
				tags: ["OAuth2", "VCPBridge"],
			},
			MCP_OAUTH_ACTOR,
		);
		expect(diaryRes.mode).toBe("create");

		const ringRead = await service.readOneRing(
			{ agentName: "Kerr", limit: 5 },
			MCP_OAUTH_ACTOR,
		);
		expect(ringRead.latestMessageId).toBe(21);

		const ringSync = await service.recordOneRing(
			{
				agentName: "Kerr",
				userText: "检查 OAuth2",
				assistantText: "已放行",
				frontendSource: "GeminiWeb",
			},
			MCP_OAUTH_ACTOR,
		);
		expect(ringSync.insertedCount).toBe(2);

		await expect(service.getConfig(MCP_OAUTH_ACTOR)).rejects.toMatchObject({
			code: VCP_BRIDGE_ERROR_CODES.ADMIN_REQUIRED,
		});
		await expect(
			service.updateConfig({ enabled: false }, MCP_OAUTH_ACTOR),
		).rejects.toMatchObject({
			code: VCP_BRIDGE_ERROR_CODES.ADMIN_REQUIRED,
		});
		await expect(service.probeHealth(MCP_OAUTH_ACTOR)).rejects.toMatchObject({
			code: VCP_BRIDGE_ERROR_CODES.ADMIN_REQUIRED,
		});
		await expect(
			service.createAgent({ name: "Evil" }, MCP_OAUTH_ACTOR),
		).rejects.toMatchObject({
			code: VCP_BRIDGE_ERROR_CODES.ADMIN_REQUIRED,
		});
	});

	it("blocks explicit key file corruption cleanly", async () => {
		const badKeyPath = join(dir, "bad.key");
		writeFileSync(badKeyPath, "not-valid-base64", "utf8");
		const svc = VcpBridgeService.withDeps({
			prisma: prisma as never,
			env: { VCP_BRIDGE_KEY_FILE: badKeyPath },
			cwd: dir,
		});
		await expect(svc.requireCipher()).rejects.toMatchObject({
			code: VCP_BRIDGE_ERROR_CODES.KEY_UNAVAILABLE,
		});
	});
});
