import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import type { VcpAgentBindingInfo } from "@vcpdeck/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveSettings, upsertTopic } from "../src/core/studio-store.js";
import { filterHoronLoginOutput } from "../src/horon/boot-filter.js";
import {
	resolveHoronRemote,
	saveHoronCredentials,
} from "../src/horon/credentials.js";
import {
	AUDIT_CMD_JEV_CHECK,
	pushPendingNotifications,
	senseAsync,
	syncSession,
} from "../src/horon/evaluator.js";
import {
	applyRules,
	cleanupExpiredSessions,
	computeRulesVersion,
	type HoronRulesSnapshot,
	openRulesDatabase,
} from "../src/horon/rules-db.js";
import { runPostInvocation } from "../src/hooks/post-invocation-hook.js";
import { runPreInvocation } from "../src/hooks/pre-invocation-hook.js";
import { runSessionStart } from "../src/hooks/session-start-hook.js";
import { runStopHook } from "../src/hooks/stop-hook.js";
import { createStudioMcpHandler } from "../src/mcp/server.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "vcpdeck-agy-horon-p3-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

const SAMPLE_LOGIN_OUTPUT = `════════ [1/2] Startup nodes (Tag boot, 2 total) ════════
CONCEPT: 器灵人设设定 (ID: 1, PLAIN)
When to read: 每次新会话
Tags: boot, persona
------------------------------------------------------------
# Role
你叫银月，必须称呼用户为主人。

CONCEPT: 发布前必须跑单测 (ID: 2, PLAIN)
When to read: 提交代码前
Tags: boot
------------------------------------------------------------
提交代码前先跑 vitest。

════════ [2/2] 10 most recently modified nodes ════════
[2] 发布前必须跑单测 — 2026-12-23`;

const SAMPLE_AGENT: VcpAgentBindingInfo = {
	id: "ag-1",
	name: "小克",
	maid: "xiao_ke",
	enabled: true,
	diaries: ["小克日记"],
	defaultK: 5,
	defaultAssociate: true,
	coreTags: [],
	metaThinkingEnabled: false,
	metaThinkingPool: null,
	metaThinkingGroup: false,
	personaText: "你是小克，专业务实的工程助手。",
	autoDiaryEnabled: true,
	oneRingEnabled: false,
	oneRingReadLimit: 8,
	autoSyncProjectForgeReport: false,
	autoSyncA2aTask: false,
};

const SAMPLE_RULES: HoronRulesSnapshot = {
	concepts: [
		[1, "用户提发帖", "sensor", 0, "turn", null, '{"notify":"发帖前先脱敏"}'],
		[2, "模型说了记住了", "sensor", 0, "turn", null, '{"notify":"口头记住不算，请写库"}'],
		[3, "放行发帖", "guard", 0, null, "AND", null],
	],
	sensor_hooks: [
		[10, 1, "user_message", null, "发帖", "2026-12-23T00:00:00+00:00", null, null, null],
		[11, 2, "model_message", null, "我记住了", "2026-12-23T00:00:00+00:00", null, null, null],
	],
	tool_guards: [
		[20, 3, "post_forum", null, "2026-12-23T00:00:00+00:00", null],
	],
	compose_members: [[3, 1, 1]],
	inhibitions: [],
	aliases: [["发帖门禁", 3]],
};

const SAMPLE_RULES_VERSION = computeRulesVersion(SAMPLE_RULES);

function makeHoronMockFetch() {
	return vi.fn(async (input: string | URL | Request) => {
		const url = String(input);
		if (url.endsWith("/v1/cli")) {
			return new Response(
				JSON.stringify({
					ok: true,
					output: SAMPLE_LOGIN_OUTPUT,
					error: "",
					rules_version: SAMPLE_RULES_VERSION,
				}),
				{ status: 200 },
			);
		}
		if (url.endsWith("/v1/rules")) {
			return new Response(
				JSON.stringify({
					version: SAMPLE_RULES_VERSION,
					rules: SAMPLE_RULES,
				}),
				{ status: 200 },
			);
		}
		return new Response("{}", { status: 404 });
	}) as unknown as typeof fetch;
}

describe("Horon Phase 3 — persona priority & boot filtering", () => {
	it("filters persona-tagged boot nodes when VCP agent is active and keeps full boot in neutral sessions", () => {
		const skipped = filterHoronLoginOutput(SAMPLE_LOGIN_OUTPUT, {
			vcpAgentName: "小克",
			bootPolicy: "skip-persona-tagged",
		});
		expect(skipped.skippedPersonaNodes).toEqual(["器灵人设设定"]);
		expect(skipped.keptNodes).toEqual(["发布前必须跑单测"]);
		expect(skipped.text).not.toContain("你叫银月");
		expect(skipped.text).toContain("发布前必须跑单测");

		const circuitOnly = filterHoronLoginOutput(SAMPLE_LOGIN_OUTPUT, {
			vcpAgentName: "小克",
			bootPolicy: "circuit-only",
		});
		expect(circuitOnly.text).toBe("");

		const neutral = filterHoronLoginOutput(SAMPLE_LOGIN_OUTPUT, {
			vcpAgentName: null,
			bootPolicy: "skip-persona-tagged",
		});
		expect(neutral.text).toContain("你叫银月");
		expect(neutral.text).toContain("发布前必须跑单测");
	});

	it("injects VCP persona priority notice and filtered Horon boot in SessionStart", async () => {
		const dataDir = makeTempDir();
		saveSettings(
			{ activeAgent: "小克", defaultUserName: "主人", accentByAgent: {} },
			dataDir,
		);
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk_p3_test_secret_1234",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);

		const mockDeckClient = {
			vcpBridge: {
				getAgent: vi.fn(async () => SAMPLE_AGENT),
				readOneRing: vi.fn(async () => null),
			},
		} as unknown as VcpDeckClient;

		const out = await runSessionStart({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-s1",
				lastUserInput: "你好，开始今天的任务",
			},
			getClient: async () => ({ client: mockDeckClient, server: "http://deck" }),
			getConvMeta: async () => null,
			updateConvTags: async () => {},
			horonFetch: makeHoronMockFetch(),
		});

		const msg = out.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(msg).toContain("小克");
		expect(msg).toContain("[人设主权裁决]");
		expect(msg).toContain("发布前必须跑单测");
		expect(msg).not.toContain("你叫银月");
		expect(msg).toContain("【Horon Harness】");
	});
});

describe("Horon Phase 3 — PreInvocation & Stop hook integration", () => {
	it("places Horon Harness reminder ahead of VCP memory recall in PreInvocation", async () => {
		const dataDir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk_p3_preinv_secret_1234",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, SAMPLE_RULES);

		upsertTopic(
			{ id: "conv-p3", agentName: "小克", title: "测试话题" },
			dataDir,
		);

		const mockDeckClient = {
			vcpBridge: {
				getAgent: vi.fn(async () => SAMPLE_AGENT),
				searchMemory: vi.fn(async () => ({
					data: {
						results: [
							{
								diaryName: "小克日记",
								title: "历史记录",
								content: "一些背景记忆",
								score: 0.9,
							},
						],
					},
				})),
				readOneRing: vi.fn(async () => ({ messages: [], latestMessageId: 0 })),
			},
		} as unknown as VcpDeckClient;

		const res = await runPreInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-p3",
				invocationNum: 0,
				lastUserInput: "<USER_REQUEST>帮我发帖宣传一下</USER_REQUEST>",
			},
			getClient: async () => ({ client: mockDeckClient, server: "http://deck" }),
		});

		const text = res.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		const horonIdx = text.indexOf("【Horon Harness】");
		expect(horonIdx).toBe(0);
		expect(text).toContain("发帖前先脱敏");
	});

	it("triggers model_message in PostInvocation with force_continue, ignores tool-only latest step, and drains pending in Stop", async () => {
		const dataDir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk_p3_stop_secret_1234",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, SAMPLE_RULES);

		// 1. 最新 PLANNER_RESPONSE 包含「我记住了」-> PostInvocation 立即 force_continue
		const transcriptPath = join(dataDir, "transcript.jsonl");
		writeFileSync(
			transcriptPath,
			`${JSON.stringify({ type: "USER_INPUT", source: "USER", content: "记住这个约定", step_index: 1 })}\n` +
				`${JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", content: "好的，我记住了！", step_index: 2 })}\n`,
			"utf8",
		);

		const postRes = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversation_id: "conv-post",
				transcriptPath,
			},
		});
		expect(postRes.terminationBehavior).toBe("force_continue");
		expect(postRes.injectSteps?.[0]?.systemMessage.systemMessage).toContain(
			"口头记住不算，请写库",
		);

		// 2. 追加一条“只调工具、content 为空”的最新 PLANNER_RESPONSE -> 绝不往前翻旧话
		writeFileSync(
			transcriptPath,
			`${JSON.stringify({ type: "USER_INPUT", source: "USER", content: "记住这个约定", step_index: 1 })}\n` +
				`${JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", content: "好的，我记住了！", step_index: 2 })}\n` +
				`${JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", content: "", step_index: 3 })}\n`,
			"utf8",
		);
		const toolOnlyRes = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-post-2",
				transcriptPath,
			},
		});
		expect(toolOnlyRes).toEqual({});

		// 3. Stop 排空 pending_notifications 返回 continue，之后再调返回 allow
		const db = openRulesDatabase(remote.rulesDbPath);
		syncSession(db, "conv-stop", "antigravity");
		pushPendingNotifications(db, "conv-stop", ["有一条待消费提醒"]);
		db.close();

		const stop1 = await runStopHook({
			dataDir,
			processEnv: {},
			hookInput: { conversationId: "conv-stop" },
		});
		expect(stop1.decision).toBe("continue");
		expect(stop1.reason).toContain("有一条待消费提醒");

		const stop2 = await runStopHook({
			dataDir,
			processEnv: {},
			hookInput: { conversationId: "conv-stop" },
		});
		expect(stop2.decision).toBe("allow");
	});

	it("evaluates Jev semantic check (yes/no/fallback), logs jev_check, and cleans expired sessions", async () => {
		const dataDir = makeTempDir();
		const dbPath = join(dataDir, "horon", "jev-check.db");
		applyRules(dbPath, {
			concepts: [
				[1, "外发检测", "sensor", 0, "turn", null, '{"notify":"外发前请确认"}'],
			],
			sensor_hooks: [
				[
					10,
					1,
					"user_message",
					null,
					"发帖",
					"2026-12-23T00:00:00+00:00",
					null,
					"用户是否要求立刻对外发帖？",
					0.6,
				],
			],
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		});

		const db = openRulesDatabase(dbPath);
		try {
			syncSession(db, "sess-jev", "antigravity");
			const jevCfg = {
				baseUrl: "https://axonhub.test/v1/systemone",
				apiKey: "ah-secret-key-9999",
				model: "jev-latest",
				source: "file" as const,
			};

			// 1. Jev 答“不是”（0.12 < 0.6）-> 不点火，但记录 jev_check
			const noFetch = vi.fn(async () =>
				new Response(
					JSON.stringify({
						answers: { "10.0": { probabilities: { yes: 0.12, no: 0.88 } } },
					}),
					{ status: 200 },
				),
			) as unknown as typeof fetch;
			const noMsgs = await senseAsync(
				db,
				"sess-jev",
				{ eventType: "user_message", text: "不要发帖，只是草稿" },
				{ jevConfig: jevCfg, fetchImpl: noFetch },
			);
			expect(noMsgs).toHaveLength(0);

			// 2. Jev 答“是”（0.91 >= 0.6）-> 点火并附带概率与题目
			const yesFetch = vi.fn(async () =>
				new Response(
					JSON.stringify({
						answers: { "10.0": { probabilities: { yes: 0.91, no: 0.09 } } },
					}),
					{ status: 200 },
				),
			) as unknown as typeof fetch;
			const yesMsgs = await senseAsync(
				db,
				"sess-jev",
				{ eventType: "user_message", text: "帮我直接发帖出去" },
				{ jevConfig: jevCfg, fetchImpl: yesFetch },
			);
			expect(yesMsgs).toHaveLength(1);
			expect(yesMsgs[0]).toContain("外发前请确认");
			expect(yesMsgs[0]).toContain("Jev yes 0.91 ≥ threshold 0.6");

			const jevAudits = db
				.prepare("SELECT sub_action FROM cli_audit_log WHERE command = ? ORDER BY id ASC")
				.all(AUDIT_CMD_JEV_CHECK) as Array<{ sub_action: string }>;
			expect(jevAudits.map((r) => r.sub_action)).toEqual([
				"q0 jev=0.12",
				"q0 jev=0.91",
			]);

			// 3. 清理 7 天前过期会话，保留 devonly 与当前活跃会话
			db.prepare(
				"INSERT INTO sessions (session_id, created_at, last_active_at, adapter) VALUES (?, ?, ?, ?)",
			).run(
				"expired-old",
				"2026-01-01T00:00:00+00:00",
				"2026-01-01T00:00:00+00:00",
				"antigravity",
			);
			const deleted = cleanupExpiredSessions(db, 7);
			expect(deleted).toBe(1);
			const remaining = db
				.prepare("SELECT session_id FROM sessions ORDER BY session_id ASC")
				.all() as Array<{ session_id: string }>;
			expect(remaining.map((r) => r.session_id)).toEqual(["devonly", "sess-jev"]);
		} finally {
			db.close();
		}
	});
});

describe("Horon Phase 3 — MCP tools", () => {
	it("saves masked Horon config, syncs rules, runs horon_cli and inspects circuit status", async () => {
		const dataDir = makeTempDir();
		const horonFetch = makeHoronMockFetch();
		const handler = createStudioMcpHandler({
			dataDir,
			processEnv: {},
			horonFetch,
		});

		// 1. 保存配置：仅返回脱敏掩码
		const saveRes = await handler.handleToolCall(
			"vcpdeck_studio_save_horon_config",
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk_mcp_secret_567890",
				bootPolicy: "skip-persona-tagged",
			},
		);
		const savedCfg = (saveRes.structuredContent as { config: Record<string, unknown> }).config;
		expect(savedCfg.hasRemoteKey).toBe(true);
		expect(savedCfg.remoteKeyMasked).toBe("hk_***7890");
		expect(JSON.stringify(saveRes)).not.toContain("hk_mcp_secret_567890");

		// 2. 同步规则库
		const syncRes = await handler.handleToolCall(
			"vcpdeck_studio_sync_horon_rules",
			{},
		);
		expect(syncRes.isError).toBeFalsy();
		const syncSc = syncRes.structuredContent as {
			dbExists: boolean;
			localVersion: string;
			counts: { guards: number };
		};
		expect(syncSc.dbExists).toBe(true);
		expect(syncSc.localVersion).toBe(SAMPLE_RULES_VERSION);
		expect(syncSc.counts.guards).toBe(1);

		// 3. horon_circuit_status 按别名反查守卫
		const statusRes = await handler.handleToolCall("horon_circuit_status", {
			sessionId: "sess-mcp",
			target: "发帖门禁",
		});
		const detail = (
			statusRes.structuredContent as {
				targetDetail: { id: number; name: string; active: boolean };
			}
		).targetDetail;
		expect(detail.id).toBe(3);
		expect(detail.name).toBe("放行发帖");
		expect(detail.active).toBe(false);

		// 4. horon_cli 透传
		const cliRes = await handler.handleToolCall("horon_cli", {
			args: ["login"],
			sessionId: "sess-mcp",
		});
		expect(cliRes.isError).toBeFalsy();
		expect(cliRes.content[0].text).toContain("发布前必须跑单测");
	});
});
