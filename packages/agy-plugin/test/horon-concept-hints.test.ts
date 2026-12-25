import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveSettings, upsertTopic } from "../src/core/studio-store.js";
import { runPreInvocation } from "../src/hooks/pre-invocation-hook.js";
import {
	buildVcpDiaryHoronSyncHint,
	matchLocalHoronConceptHints,
	parseSkippedHoronHintIds,
} from "../src/horon/concept-hints.js";
import {
	resolveHoronRemote,
	saveHoronCredentials,
} from "../src/horon/credentials.js";
import {
	applyRules,
	type HoronRulesSnapshot,
	openRulesDatabase,
	writeLocalRulesVersion,
} from "../src/horon/rules-db.js";
import { STARTER_WROTE_SENSOR } from "../src/horon/starter-circuits.js";
import { createStudioMcpHandler } from "../src/mcp/server.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "vcp-horon-hints-"));
	tempDirs.push(dir);
	return dir;
}

function sampleRulesSnapshot(): HoronRulesSnapshot {
	return {
		concepts: [
			[1, "器灵银月的身份设定与对话准则", "plain", 0, null, null, null],
			[7, "用户 VCPToolBox 的部署现状与运维要点", "plain", 0, null, null, null],
			[10, "操作思源笔记时优先用 VCPDeck MCP，不直接改文件", "plain", 0, null, null, null],
			[15, "开发新模块时严禁修改老代码", "sensor", 0, "turn", null, null],
			[16, "OptiMinder 光路施工状态方案 v2 的落点核对结论", "plain", 0, null, null, null],
			[17, "已归档旧方案 [已删除]", "plain", 0, null, null, null],
			[18, "拉取 OptiMinder 最新代码时先备份本地脏配置再 ff-only 合并并还原", "plain", 0, null, null, null],
			[20, STARTER_WROTE_SENSOR, "sensor", 0, "turn", null, null],
			[23, "persona", "plain", 0, null, null, null],
		],
		sensor_hooks: [],
		tool_guards: [],
		compose_members: [],
		inhibitions: [],
		aliases: [["siyuan-note", 10]],
	};
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("Horon local concept hints & diary sync hint", () => {
	it("matches plain concepts by ASCII identifiers, CJK phrases, and aliases without noisy false positives", () => {
		const dataDir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.example",
				remoteKey: "hk_hints_unit_1234",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, sampleRulesSnapshot());

		const db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
		try {
			// 1. 英文项目名 + 中文词组精准排序，过滤 sensor / [已删除] / persona 元概念
			const optiRes = matchLocalHoronConceptHints(
				db,
				"帮我看下 OptiMinder 光路施工状态接口怎么落地",
			);
			expect(optiRes.hits.map((h) => h.id)).toEqual([16, 18]);
			expect(optiRes.text).toContain("[horon-concept-hints]");
			expect(optiRes.text).toContain("[16] OptiMinder 光路施工状态方案 v2 的落点核对结论");
			expect(optiRes.keys).toEqual(["horon-hint:16", "horon-hint:18"]);

			// 2. 纯中文专名匹配（思源笔记）与别名匹配（siyuan-note）
			const siyuanRes = matchLocalHoronConceptHints(db, "思源笔记里帮我记一下");
			expect(siyuanRes.hits.map((h) => h.id)).toEqual([10]);

			const aliasRes = matchLocalHoronConceptHints(db, "check siyuan-note sync");
			expect(aliasRes.hits.map((h) => h.id)).toEqual([10]);

			// 3. 泛化聊天 / 通用词不误触发，且不会误命中 sensor、已删除、persona 元节点或单字“银月”
			expect(
				matchLocalHoronConceptHints(db, "帮我修改一下这个配置文件的代码").hits,
			).toEqual([]);
			expect(
				matchLocalHoronConceptHints(db, "银月，今天天气真不错，聊聊天").hits,
			).toEqual([]);
			expect(
				matchLocalHoronConceptHints(db, "persona boot 已归档旧方案").hits,
			).toEqual([]);

			// 4. 滑窗 skipIds 去重
			const skipIds = parseSkippedHoronHintIds(new Set(optiRes.keys));
			const deduped = matchLocalHoronConceptHints(
				db,
				"OptiMinder 光路施工",
				{ skipIds },
			);
			expect(deduped.hits).toEqual([]);
			expect(deduped.text).toBe("");
		} finally {
			db.close();
		}
	});

	it("PreInvocation injects [horon-concept-hints] with 5-turn dedup and respects bootPolicy=circuit-only", async () => {
		const dataDir = makeTempDir();
		saveSettings({ activeAgent: "yinyue" }, dataDir);
		upsertTopic(
			{
				id: "conv-hints-1",
				agentName: "yinyue",
				title: "[yinyue] OptiMinder",
			},
			dataDir,
		);
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.example",
				remoteKey: "hk_hints_pre_1234",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, sampleRulesSnapshot());
		writeLocalRulesVersion(remote.versionPath, "v-hints-1");

		const mockClient = {
			vcpBridge: {
				getAgent: vi.fn(async () => ({
					id: "ag-1",
					name: "yinyue",
					enabled: true,
					diaries: ["yinyue"],
					oneRingEnabled: false,
				})),
				searchMemory: vi.fn(async () => ({ data: { direct: [], associated: [] } })),
				readOneRing: vi.fn(async () => ({ messages: [], latestMessageId: 0 })),
			},
		} as any;

		// 首轮命中并注入 [horon-concept-hints]
		const turn1 = await runPreInvocation({
			dataDir,
			processEnv: {},
			getClient: async () => ({ client: mockClient, server: "https://vcp.example" }),
			hookInput: {
				conversationId: "conv-hints-1",
				invocationNum: 0,
				lastUserInput: "OptiMinder 光路施工状态接口还要不要补字段？",
			},
		});
		const msg1 = turn1.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
		expect(msg1).toContain("[horon-concept-hints]");
		expect(msg1).toContain("[16] OptiMinder 光路施工状态方案 v2 的落点核对结论");

		// 紧接着第 2 轮同主题应被 5 轮滑窗去重，不重复刷屏
		const turn2 = await runPreInvocation({
			dataDir,
			processEnv: {},
			getClient: async () => ({ client: mockClient, server: "https://vcp.example" }),
			hookInput: {
				conversationId: "conv-hints-1",
				invocationNum: 0,
				lastUserInput: "再复核一遍 OptiMinder 光路施工的接口细节",
			},
		});
		const msg2 = turn2.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
		expect(msg2).not.toContain("[horon-concept-hints]");

		// 切到 circuit-only 后，VCP 会话不再注入 [horon-concept-hints]
		saveHoronCredentials({ bootPolicy: "circuit-only" }, dataDir);
		upsertTopic(
			{
				id: "conv-hints-circuit-only",
				agentName: "yinyue",
				title: "[yinyue] circuit-only",
			},
			dataDir,
		);
		const turnCircuitOnly = await runPreInvocation({
			dataDir,
			processEnv: {},
			getClient: async () => ({ client: mockClient, server: "https://vcp.example" }),
			hookInput: {
				conversationId: "conv-hints-circuit-only",
				invocationNum: 0,
				lastUserInput: "看看 VCPToolBox 的部署情况",
			},
		});
		const msgCircuitOnly =
			turnCircuitOnly.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
		expect(msgCircuitOnly).not.toContain("[horon-concept-hints]");

		// 仅 Horon（无人设）会话不受 VCP circuit-only 限制，仍可命中本地概念索引
		const turnHoronOnly = await runPreInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-horon-only-1",
				invocationNum: 0,
				lastUserInput: "看看 VCPToolBox 的部署情况",
			},
		});
		const msgHoronOnly =
			turnHoronOnly.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
		expect(msgHoronOnly).toContain("[horon-concept-hints]");
		expect(msgHoronOnly).toContain("[7] 用户 VCPToolBox 的部署现状与运维要点");
	});

	it("vcp_diary_write appends horonSyncHint only when Horon is active, not circuit-only, and not yet written this turn", async () => {
		const dataDir = makeTempDir();
		saveSettings({ activeAgent: "yinyue" }, dataDir);
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.example",
				remoteKey: "hk_diary_hint_1234",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, sampleRulesSnapshot());

		// 直接单测 helper 边界
		expect(
			buildVcpDiaryHoronSyncHint({ horonRemote: null, sessionId: "s1" }),
		).toBeNull();
		expect(
			buildVcpDiaryHoronSyncHint({
				horonRemote: { ...remote, bootPolicy: "circuit-only" },
				sessionId: "s1",
				isVcpSession: true,
			}),
		).toBeNull();

		const mockClient = {
			vcpBridge: {
				writeDiary: vi.fn(async () => ({
					ok: true,
					folder: "yinyue",
					file: "2026-12-25-test.txt",
				})),
			},
		} as any;

		const srv = createStudioMcpHandler({
			dataDir,
			processEnv: { ANTIGRAVITY_CONVERSATION_ID: "sess-diary-1" },
			resolveClient: async () => ({
				client: mockClient,
				summary: {
					name: "deck",
					server: "https://vcp.example",
					authType: "bearer",
					maskedCredential: "tok...****",
					source: "test",
				},
			}),
		});

		// 1. 本回合未写 Horon -> 返回温和同步提示且保持合法 JSON
		const res1 = await srv.handleToolCall("vcp_diary_write", {
			agentName: "yinyue",
			mode: "create",
			title: "OptiMinder 巡检交付",
			content: "完成 H5 巡检页面落地",
		});
		expect(res1.isError).toBe(false);
		const parsed1 = JSON.parse(res1.content[0].text) as Record<string, unknown>;
		expect(parsed1.ok).toBe(true);
		expect(typeof parsed1.horonSyncHint).toBe("string");
		expect(String(parsed1.horonSyncHint)).toContain("horon_cli");

		// 2. 本回合已点亮 `本回合已调用记忆写入工具` 传感器 -> 不再重复提醒
		const db = openRulesDatabase(remote.rulesDbPath);
		try {
			const now = new Date().toISOString();
			db.prepare(
				"INSERT OR IGNORE INTO sessions (session_id, created_at, last_active_at) VALUES (?, ?, ?)",
			).run("sess-diary-1", now, now);
			db.prepare(
				"INSERT OR IGNORE INTO session_active_sensors (session_id, concept_id, activated_at) VALUES (?, 20, ?)",
			).run("sess-diary-1", now);
		} finally {
			db.close();
		}

		const res2 = await srv.handleToolCall("vcp_diary_write", {
			agentName: "yinyue",
			mode: "create",
			title: "OptiMinder 巡检交付补充",
			content: "补充记录",
		});
		const parsed2 = JSON.parse(res2.content[0].text) as Record<string, unknown>;
		expect(parsed2.horonSyncHint).toBeUndefined();

		// 3. bootPolicy 切到 circuit-only -> 即使未写 Horon 也不再附带提醒
		saveHoronCredentials({ bootPolicy: "circuit-only" }, dataDir);
		const res3 = await srv.handleToolCall(
			"vcp_diary_write",
			{
				agentName: "yinyue",
				mode: "create",
				title: "纯电路模式写日记",
				content: "测试",
			},
			{ conversationId: "sess-diary-circuit" },
		);
		const parsed3 = JSON.parse(res3.content[0].text) as Record<string, unknown>;
		expect(parsed3.horonSyncHint).toBeUndefined();
	});
});
