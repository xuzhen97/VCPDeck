import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	getTopicById,
	loadSessionState,
	saveSettings,
	upsertCachedAgent,
	upsertTopic,
} from "../src/core/studio-store.js";
import { isSubagentSession } from "../src/core/transcript-parser.js";
import { runPostInvocation } from "../src/hooks/post-invocation-hook.js";
import { runPreInvocation } from "../src/hooks/pre-invocation-hook.js";
import { runPreToolUse } from "../src/hooks/pre-tool-use-hook.js";
import { runSessionStart } from "../src/hooks/session-start-hook.js";
import {
	compileConcept,
	formatCompileResult,
	parseCompileCliArgs,
} from "../src/horon/compiler.js";
import {
	resolveHoronRemote,
	saveHoronCredentials,
} from "../src/horon/credentials.js";
import {
	HoronEvaluator,
	resolveToolNameCandidates,
	syncSession,
} from "../src/horon/evaluator.js";
import {
	readHoronLoginCache,
	writeHoronLoginCache,
} from "../src/horon/login-cache.js";
import {
	applyRules,
	computeRulesVersion,
	type HoronRulesSnapshot,
	openRulesDatabase,
	writeLocalRulesVersion,
} from "../src/horon/rules-db.js";
import {
	installHoronStarterCircuits,
	STARTER_FORGOT_WRITE_LOGIC,
	STARTER_HORON_WRITE_PATTERN,
	STARTER_PROMISED_SENSOR,
	STARTER_WROTE_DIARY_SENSOR,
	STARTER_WROTE_SENSOR,
} from "../src/horon/starter-circuits.js";
import { createStudioMcpHandler } from "../src/mcp/server.js";

function makeTempDir(): string {
	return mkdtempSync(join(tmpdir(), "vcpdeck-horon-closed-loop-"));
}

function makeChainAndGuardSnapshot(): HoronRulesSnapshot {
	return {
		concepts: [
			[1, "本会话已读规范", "sensor", 0, "session", null, null],
			[2, "本回合已跑测试", "sensor", 0, "turn", null, null],
			[3, "发现高危冲突", "sensor", 0, "turn", null, null],
			[4, "放行提交代码", "guard", 0, null, "CHAIN", null],
			[5, "放行调用MCP工具", "guard", 0, null, "AND", null],
			[6, "普通资料节点", "plain", 0, null, null, null],
		],
		sensor_hooks: [
			[
				10,
				1,
				"tool_call",
				"read_file",
				"AGENTS\\.md",
				"2026-12-24T00:00:00+00:00",
				"antigravity",
				null,
				null,
			],
			[
				11,
				2,
				"tool_call",
				"run_command",
				"pnpm.*test",
				"2026-12-24T00:00:00+00:00",
				"antigravity",
				null,
				null,
			],
		],
		tool_guards: [
			[
				20,
				4,
				"run_command",
				"git commit",
				"2026-12-24T00:00:00+00:00",
				"antigravity",
			],
			[
				21,
				5,
				"mcp__vcpdeck-studio__vcp_diary_write",
				null,
				"2026-12-24T00:00:00+00:00",
				null,
			],
		],
		compose_members: [
			[4, 1, 1],
			[4, 2, 2],
			[5, 1, 1],
		],
		inhibitions: [[4, 3, "2026-12-24T00:00:00+00:00"]],
		aliases: [],
	};
}

function makeStarterRulesSnapshot(): HoronRulesSnapshot {
	return {
		concepts: [
			[101, STARTER_PROMISED_SENSOR, "sensor", 0, "turn", null, null],
			[102, STARTER_WROTE_SENSOR, "sensor", 0, "turn", null, null],
			[104, STARTER_WROTE_DIARY_SENSOR, "sensor", 0, "turn", null, null],
			[
				103,
				STARTER_FORGOT_WRITE_LOGIC,
				"logic",
				0,
				null,
				"AND",
				JSON.stringify({
					notify: "你口头承诺记下了但本回合尚未调用写入工具，请立即补写！",
				}),
			],
		],
		sensor_hooks: [
			[
				201,
				101,
				"model_message",
				null,
				"我?(?:已经?)?记下(?:了|来)|我记住了|下次(?:一定)?注意",
				"2026-12-24T00:00:00+00:00",
				null,
				null,
				null,
			],
			[
				202,
				102,
				"tool_call",
				"mcp__vcpdeck-studio(?:_vcpdeck-studio)?__horon_cli",
				STARTER_HORON_WRITE_PATTERN,
				"2026-12-24T00:00:00+00:00",
				null,
				null,
				null,
			],
			[
				203,
				104,
				"tool_call",
				"mcp__vcpdeck-studio(?:_vcpdeck-studio)?__vcp_diary_write",
				".",
				"2026-12-24T00:00:00+00:00",
				null,
				null,
				null,
			],
		],
		tool_guards: [],
		compose_members: [[103, 101, 1]],
		inhibitions: [
			[103, 102, "2026-12-24T00:00:00+00:00"],
			[103, 104, "2026-12-24T00:00:00+00:00"],
		],
		aliases: [],
	};
}

describe("Horon VCP closed-loop enhancements", () => {
	let dataDir: string;

	beforeEach(() => {
		dataDir = makeTempDir();
	});

	afterEach(() => {
		rmSync(dataDir, { recursive: true, force: true });
	});

	it("compileConcept performs zero-side-effect SAVEPOINT probe with CHAIN, --assume, and inhibitions", () => {
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-compile-test",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, makeChainAndGuardSnapshot());

		const db = openRulesDatabase(remote.rulesDbPath);
		try {
			syncSession(db, "conv-compile", "antigravity");

			// 1. 初始状态：CHAIN 停在 0/2，等待步骤 1
			const r0 = compileConcept(db, "conv-compile", {
				target: "放行提交代码",
			});
			expect(r0.status).toBe("unmet_prerequisites");
			expect(r0.chainProgress).toEqual({
				currentStep: 0,
				totalSteps: 2,
				waitingFor: "本会话已读规范",
			});
			expect(r0.missingPrerequisites).toEqual(["本会话已读规范"]);
			expect(formatCompileResult(r0)).toContain("CHAIN 进度 0/2");

			// 2. --assume 按顺序点亮 [1, 2] -> CHAIN 导通放行
			const rAssumed = compileConcept(db, "conv-compile", {
				target: "放行提交代码",
				assume: ["本会话已读规范", "本回合已跑测试"],
			});
			expect(rAssumed.status).toBe("active");
			expect(formatCompileResult(rAssumed)).toContain("[✓ 导通放行]");

			// 3. 验证零副作用：数据库里传感器 1/2 依然熄灭
			const statesAfter = new HoronEvaluator(db, "conv-compile").deriveActiveStates();
			expect(statesAfter.get(1)).toBe(0);
			expect(statesAfter.get(2)).toBe(0);
			expect(statesAfter.get(4)).toBe(0);

			// 4. 点亮 1, 2 并点亮抑制源 3 -> inhibited
			const rInh = compileConcept(db, "conv-compile", {
				target: "放行提交代码",
				assume: ["本会话已读规范", "本回合已跑测试", "发现高危冲突"],
			});
			expect(rInh.status).toBe("inhibited");
			expect(rInh.activeInhibitors).toEqual(["发现高危冲突"]);

			// 5. plain 节点或 assume 非 sensor 必须明确拒绝
			expect(() =>
				compileConcept(db, "conv-compile", { target: "普通资料节点" }),
			).toThrow(/plain/);
			expect(() =>
				compileConcept(db, "conv-compile", {
					target: "放行提交代码",
					assume: ["放行提交代码"],
				}),
			).toThrow(/--assume 只接受 sensor/);
		} finally {
			db.close();
		}

		expect(
			parseCompileCliArgs([
				"compile",
				"--target",
				"放行提交代码",
				"--assume",
				"本会话已读规范",
				"本回合已跑测试",
			]),
		).toEqual({
			target: "放行提交代码",
			assume: ["本会话已读规范", "本回合已跑测试"],
		});
	});

	it("MCP Server extracts _meta conversation_id, routes compile/reset locally, and overlays read_concept", async () => {
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-meta-test",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		const snap = makeChainAndGuardSnapshot();
		const ver = computeRulesVersion(snap);
		applyRules(remote.rulesDbPath, snap);
		writeLocalRulesVersion(remote.versionPath, ver);

		// Hook 在真实会话 conv-real-88 点亮传感器 1（本会话已读规范）
		const preRes = await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-real-88",
				toolCall: { name: "read_file", args: { Path: "d:/VCPDeck/AGENTS.md" } },
			},
		});
		expect(preRes.decision).toBe("allow");

		const cloudCalls: Array<{ path: string; body?: Record<string, unknown> }> =
			[];
		const mockFetch: typeof fetch = async (input, init) => {
			const url = String(input);
			const body = init?.body
				? (JSON.parse(String(init.body)) as Record<string, unknown>)
				: undefined;
			cloudCalls.push({ path: url.replace("https://horon.test", ""), body });
			if (url.endsWith("/v1/cli")) {
				const args = (body?.args ?? []) as string[];
				if (args[0] === "read_concept") {
					return new Response(
						JSON.stringify({
							ok: true,
							output: "CONCEPT: 放行调用MCP工具 (ID: 5, GUARD, BLOCKED)\n----\n需要本会话已读规范。",
							rules_version: ver,
							audit_rows_saved: 0,
						}),
						{ status: 200 },
					);
				}
			}
			return new Response(JSON.stringify({ ok: true, output: "", rules_version: ver }), {
				status: 200,
			});
		};

		const handler = createStudioMcpHandler({
			dataDir,
			processEnv: {},
			horonFetch: mockFetch,
		});

		// 1. 不传显式 sessionId，仅凭 JSON-RPC _meta["antigravity.google/conversation_id"]
		const statusReply = (await handler.handleJsonRpc({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: {
				name: "horon_circuit_status",
				arguments: {},
				_meta: { "antigravity.google/conversation_id": "conv-real-88" },
			},
		})) as { result: { structuredContent: Record<string, unknown> } };
		expect(statusReply.result.structuredContent.sessionId).toBe("conv-real-88");
		const activeSensors = statusReply.result.structuredContent
			.activeSensors as Array<{ name: string }>;
		expect(activeSensors.map((s) => s.name)).toContain("本会话已读规范");

		// 2. compile 走本地 rules.db（绝不发云端），且能看到 conv-real-88 已点亮传感器 1 -> 守卫 5 已导通
		const compileReply = (await handler.handleJsonRpc({
			jsonrpc: "2.0",
			id: 2,
			method: "tools/call",
			params: {
				name: "horon_cli",
				arguments: { args: ["compile", "--target", "放行调用MCP工具"] },
				_meta: { "antigravity.google/conversation_id": "conv-real-88" },
			},
		})) as { result: { content: Array<{ text: string }>; structuredContent: Record<string, unknown> } };
		expect(cloudCalls.length).toBe(0);
		expect(compileReply.result.structuredContent.local).toBe(true);
		expect(compileReply.result.content[0].text).toContain("[✓ 导通放行]");

		// 3. read_concept 走云端，但在末尾自动附注本会话实时电位 PASS，且云端收到的 session_id 也是 conv-real-88
		const readReply = (await handler.handleJsonRpc({
			jsonrpc: "2.0",
			id: 3,
			method: "tools/call",
			params: {
				name: "horon_cli",
				arguments: { args: ["read_concept", "放行调用MCP工具"] },
				_meta: { "antigravity.google/conversation_id": "conv-real-88" },
			},
		})) as { result: { content: Array<{ text: string }> } };
		expect(cloudCalls.length).toBe(1);
		expect(cloudCalls[0].body?.session_id).toBe("conv-real-88");
		expect(readReply.result.content[0].text).toContain(
			"[Local Session Circuit State · session: conv-real-88]",
		);
		expect(readReply.result.content[0].text).toContain("PASS");

		// 4. reset 走本地清空 conv-real-88 临时传感器
		await handler.handleJsonRpc({
			jsonrpc: "2.0",
			id: 4,
			method: "tools/call",
			params: {
				name: "horon_cli",
				arguments: { args: ["reset"] },
				_meta: { "antigravity.google/conversation_id": "conv-real-88" },
			},
		});
		const afterReset = (await handler.handleJsonRpc({
			jsonrpc: "2.0",
			id: 5,
			method: "tools/call",
			params: {
				name: "horon_cli",
				arguments: { args: ["compile", "--target", "放行调用MCP工具"] },
				_meta: { "antigravity.google/conversation_id": "conv-real-88" },
			},
		})) as { result: { content: Array<{ text: string }> } };
		// 5. compile --help 与 reset --help 本地直接返回清晰用法
		const helpReply = (await handler.handleJsonRpc({
			jsonrpc: "2.0",
			id: 6,
			method: "tools/call",
			params: {
				name: "horon_cli",
				arguments: { args: ["compile", "--help"] },
				_meta: { "antigravity.google/conversation_id": "conv-real-88" },
			},
		})) as { result: { isError?: boolean; content: Array<{ text: string }> } };
		expect(helpReply.result.isError).toBeFalsy();
		expect(helpReply.result.content[0].text).toContain("usage: compile --target");

		// 6. 多窗口人设隔离 + login --help 不毒化缓存 + reset 拒绝多余参数
		upsertTopic(
			{
				id: "conv-real-88",
				agentName: "yinyue",
				title: "[yinyue] 排障会话",
			},
			dataDir,
		);
		// 全局设置切到别的角色甚至清空，conv-real-88 仍严格以自身登记的 yinyue 为主权裁决
		saveSettings(
			{ activeAgent: "other-agent", defaultUserName: "主人", accentByAgent: {} },
			dataDir,
		);
		const loginMockFetch: typeof fetch = async (_input, init) => {
			const reqBody = JSON.parse(String(init?.body ?? "{}")) as { args?: string[] };
			if ((reqBody.args ?? []).includes("--help")) {
				return new Response(
					JSON.stringify({
						ok: true,
						output: "usage: horon login [-h] [--recent RECENT_N]",
						rules_version: ver,
						audit_rows_saved: 0,
					}),
					{ status: 200 },
				);
			}
			return new Response(
				JSON.stringify({
					ok: true,
					output:
						"════════ [1/2] Startup nodes (Tag boot, 2 total) ════════\n" +
						"CONCEPT: 旧人设设定 (ID: 1, PLAIN)\nTags: boot, persona\n----\n你是另一个旧角色。\n\n" +
						"CONCEPT: 工程守则 (ID: 2, PLAIN)\nTags: boot\n----\n改完代码先跑测试。",
					rules_version: ver,
					audit_rows_saved: 0,
				}),
				{ status: 200 },
			);
		};
		const vcpHandler = createStudioMcpHandler({
			dataDir,
			processEnv: {},
			horonFetch: loginMockFetch,
		});
		const loginReply = await vcpHandler.handleToolCall(
			"horon_cli",
			{ args: ["login"] },
			{ conversationId: "conv-real-88" },
		);
		expect(loginReply.isError).toBeFalsy();
		expect(loginReply.content[0].text).toContain("VCP 角色「yinyue」为准");
		expect(loginReply.content[0].text).not.toContain("other-agent");
		expect(loginReply.content[0].text).toContain("工程守则");
		expect(loginReply.content[0].text).not.toContain("你是另一个旧角色");
		// 本地缓存保留原始完整输出供中立会话复用
		expect(readHoronLoginCache(remote.loginCachePath)?.output).toContain(
			"你是另一个旧角色",
		);

		// 6b. 未登记在 topics.json 的中立会话即使全局激活了角色，也绝不串台过滤 persona 或错加主权裁决
		const neutralLoginReply = await vcpHandler.handleToolCall(
			"horon_cli",
			{ args: ["login"] },
			{ conversationId: "conv-neutral-99" },
		);
		expect(neutralLoginReply.isError).toBeFalsy();
		expect(neutralLoginReply.content[0].text).not.toContain("[人设主权裁决]");
		expect(neutralLoginReply.content[0].text).toContain("你是另一个旧角色");

		// 6c. horon_cli(["login", "--help"]) 绝不覆盖毒化 login 缓存，也不误写 horonLoginInjectedAt
		const loginHelpReply = await vcpHandler.handleToolCall(
			"horon_cli",
			{ args: ["login", "--help"] },
			{ conversationId: "conv-help-only" },
		);
		expect(loginHelpReply.isError).toBeFalsy();
		expect(loginHelpReply.content[0].text).toContain("usage: horon login");
		expect(loginHelpReply.content[0].text).not.toContain("[人设主权裁决]");
		expect(readHoronLoginCache(remote.loginCachePath)?.output).toContain(
			"工程守则",
		);
		expect(
			loadSessionState("conv-help-only", dataDir).horonLoginInjectedAt,
		).toBeUndefined();

		// 6d. reset 带多余参数必须拒绝执行，不清空会话状态；parseCompileCliArgs 拒绝未知 flag
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-real-88",
				toolCall: { name: "read_file", args: { Path: "d:/VCPDeck/AGENTS.md" } },
			},
		});
		const badReset = await vcpHandler.handleToolCall(
			"horon_cli",
			{ args: ["reset", "本会话已读规范"] },
			{ conversationId: "conv-real-88" },
		);
		expect(badReset.isError).toBe(true);
		expect(badReset.content[0].text).toContain("reset takes no arguments");
		const stillLit = await vcpHandler.handleToolCall(
			"horon_cli",
			{ args: ["compile", "--target", "放行调用MCP工具"] },
			{ conversationId: "conv-real-88" },
		);
		expect(stillLit.content[0].text).toContain("[✓ 导通放行]");
		expect(() =>
			parseCompileCliArgs(["compile", "--target", "放行提交代码", "--assum", "S1"]),
		).toThrow(/unrecognized option/);
		expect(() =>
			parseCompileCliArgs(["compile", "--target"]),
		).toThrow(/requires a value/);
	});

	it("SessionStart passes --without-manual, caches login, falls back to cache on timeout, and emits wakeup reminder when cold", async () => {
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-cache-test",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		const snap = makeChainAndGuardSnapshot();
		const ver = computeRulesVersion(snap);
		applyRules(remote.rulesDbPath, snap);
		writeLocalRulesVersion(remote.versionPath, ver);

		// 1. 首次冷启动且网络报错、无缓存 -> 注入一次性唤醒提醒
		const coldFailFetch: typeof fetch = async () => {
			throw new Error("network timeout");
		};
		const coldRes = await runSessionStart({
			dataDir,
			processEnv: {},
			getConvMeta: async () => null,
			hookInput: {
				conversationId: "conv-cold-1",
				lastUserInput: "你好，开始排查",
			},
			horonFetch: coldFailFetch,
		});
		const coldMsg = coldRes.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(coldMsg).toContain("Horon 开局唤醒");
		expect(coldMsg).toContain('horon_cli(args=["login"])');

		// 2. 在线 login 成功 -> 传 ["--without-manual"]、落盘缓存、并附内置技能指引
		let capturedArgs: string[] = [];
		const okFetch: typeof fetch = async (_input, init) => {
			const body = JSON.parse(String(init?.body ?? "{}")) as { args?: string[] };
			capturedArgs = body.args ?? [];
			return new Response(
				JSON.stringify({
					ok: true,
					output:
						"════════ [1/2] Startup nodes (Tag boot, 1 total) ════════\n" +
						"CONCEPT: 核心纪律 (ID: 9, PLAIN)\nTags: boot\n----\n先写再回复。\n\n" +
						"════════ [2/2] 1 most recently modified nodes ════════\n[9] 核心纪律",
					rules_version: ver,
					audit_rows_saved: 0,
				}),
				{ status: 200 },
			);
		};
		const onlineRes = await runSessionStart({
			dataDir,
			processEnv: {},
			getConvMeta: async () => null,
			hookInput: {
				conversationId: "conv-online-2",
				lastUserInput: "你好，在线加载启动记忆",
			},
			horonFetch: okFetch,
		});
		expect(capturedArgs).toEqual(["login", "--without-manual"]);
		const onlineMsg = onlineRes.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(onlineMsg).toContain("CONCEPT: 核心纪律");
		expect(onlineMsg).toContain("horon-memory");
		expect(readHoronLoginCache(remote.loginCachePath)?.output).toContain(
			"CONCEPT: 核心纪律",
		);

		// 3. 下次开局网络再次超时 -> 自动降级命中本地缓存，不再空开局
		const cachedRes = await runSessionStart({
			dataDir,
			processEnv: {},
			getConvMeta: async () => null,
			hookInput: {
				conversationId: "conv-cached-3",
				lastUserInput: "你好，离线缓存降级",
			},
			horonFetch: coldFailFetch,
		});
		const cachedMsg = cachedRes.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(cachedMsg).toContain("[Horon 启动记忆 · 本地缓存降级]");
		expect(cachedMsg).toContain("CONCEPT: 核心纪律");

		// 4. 跳过 SessionStart 直接进入 PreInvocation -> 自动补发一次性唤醒提示，第二轮不重复轰炸
		const pre1 = await runPreInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-missed-start",
				invocationNum: 0,
				lastUserInput: "你好",
			},
		});
		const pre1Msg = pre1.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(pre1Msg).toContain("Horon 开局唤醒");

		const pre2 = await runPreInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-missed-start",
				invocationNum: 0,
				lastUserInput: "第二句",
			},
		});
		expect(pre2.injectSteps?.[0]?.systemMessage.systemMessage ?? "").not.toContain(
			"Horon 开局唤醒",
		);
	});

	it("PreToolUse supports tool_call Jev screening and normalizes call_mcp_tool to mcp__<server>__<tool>", async () => {
		expect(
			resolveToolNameCandidates("call_mcp_tool", {
				ServerName: "vcpdeck-studio_vcpdeck-studio",
				ToolName: "vcp_diary_write",
				Arguments: { agentName: "yinyue" },
			}),
		).toEqual([
			"call_mcp_tool",
			"mcp__vcpdeck-studio_vcpdeck-studio__vcp_diary_write",
			"mcp__vcpdeck-studio__vcp_diary_write",
		]);

		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-pretool-test",
				jevBaseUrl: "https://jev.test",
				jevApiKey: "jev-secret",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		const snap = makeChainAndGuardSnapshot();
		// 增加一条挂了 Jev 的 tool_call 传感器（检测 write_file 含疑似泄露）
		snap.concepts.push([
			7,
			"写入疑似密钥",
			"sensor",
			0,
			"turn",
			null,
			JSON.stringify({ notify: "检测到疑似明文密钥写入！" }),
		]);
		snap.sensor_hooks.push([
			12,
			7,
			"tool_call",
			"write_file",
			"SECRET_",
			"2026-12-24T00:00:00+00:00",
			"antigravity",
			"这次写入是否包含真实的生产密钥？",
			0.7,
		]);
		applyRules(remote.rulesDbPath, snap);

		// 0. 第三方 MCP 工具同名 read_file 绝不误命中内置 read_file 传感器（命名空间隔离反证）
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-mcp-guard",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "ext-fs",
						ToolName: "read_file",
						Arguments: { Path: "d:/VCPDeck/AGENTS.md" },
					},
				},
			},
		});
		const dbIso = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
		try {
			expect(
				new HoronEvaluator(dbIso, "conv-mcp-guard").deriveActiveStates().get(1),
			).toBe(0);
		} finally {
			dbIso.close();
		}

		// 1. Antigravity call_mcp_tool 调 vcp_diary_write 命中 mcp__vcpdeck-studio__vcp_diary_write 守卫拦截
		const denyMcp = await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-mcp-guard",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "vcpdeck-studio_vcpdeck-studio",
						ToolName: "vcp_diary_write",
						Arguments: { agentName: "yinyue" },
					},
				},
			},
		});
		expect(denyMcp.decision).toBe("deny");
		expect(denyMcp.reason).toContain("放行调用MCP工具");

		// 2. tool_call Jev 返回 low prob (0.12 < 0.7) -> 不点火，无待发通知
		let jevCalled = 0;
		const lowJevFetch: typeof fetch = async () => {
			jevCalled++;
			return new Response(
				JSON.stringify({
					answers: {
						"12.0": { probabilities: { yes: 0.12, no: 0.88 } },
					},
				}),
				{ status: 200 },
			);
		};
		const allowLow = await runPreToolUse({
			dataDir,
			processEnv: {},
			jevFetch: lowJevFetch,
			hookInput: {
				conversationId: "conv-mcp-guard",
				toolCall: {
					name: "write_file",
					args: { Path: "README.md", Content: "SECRET_EXAMPLE=placeholder" },
				},
			},
		});
		expect(allowLow.decision).toBe("allow");
		expect(jevCalled).toBe(1);

		let db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
		try {
			const pendingCount = (
				db
					.prepare(
						"SELECT COUNT(*) AS c FROM pending_notifications WHERE session_id = ?",
					)
					.get("conv-mcp-guard") as { c: number }
			).c;
			expect(pendingCount).toBe(0);
		} finally {
			db.close();
		}

		// 3. tool_call Jev 返回 high prob (0.91 >= 0.7) -> 点火并入队通知
		const highJevFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					answers: {
						"12.0": { probabilities: { yes: 0.91, no: 0.09 } },
					},
				}),
				{ status: 200 },
			);
		const allowHigh = await runPreToolUse({
			dataDir,
			processEnv: {},
			jevFetch: highJevFetch,
			hookInput: {
				conversationId: "conv-mcp-guard",
				toolCall: {
					name: "write_file",
					args: { Path: ".env", Content: "SECRET_KEY=sk-live-real-prod-999" },
				},
			},
		});
		expect(allowHigh.decision).toBe("allow");
		db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
		try {
			const pendingRows = db
				.prepare(
					"SELECT message FROM pending_notifications WHERE session_id = ?",
				)
				.all("conv-mcp-guard") as Array<{ message: string }>;
			expect(pendingRows.length).toBe(1);
			expect(pendingRows[0].message).toContain("检测到疑似明文密钥写入");
		} finally {
			db.close();
		}
	});

	it("install-starter is idempotent and starter circuit catches 'promised without writing' in PostInvocation", async () => {
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-starter-test",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		writeHoronLoginCache(remote.loginCachePath, {
			output: "old cached login",
			stale: false,
		});

		const createdNodes = new Map<string, string>();
		const starterSnap = makeStarterRulesSnapshot();
		const starterVer = computeRulesVersion(starterSnap);

		const mockFetch: typeof fetch = async (input, init) => {
			const url = String(input);
			if (url.endsWith("/v1/rules")) {
				return new Response(
					JSON.stringify({ version: starterVer, rules: starterSnap }),
					{ status: 200 },
				);
			}
			const body = JSON.parse(String(init?.body ?? "{}")) as { args?: string[] };
			const args = body.args ?? [];
			if (args[0] === "list_concepts") {
				const lines = [...createdNodes.entries()].map(
					([n, role], idx) => `[${101 + idx}] ${n} (${role}, OFF)`,
				);
				return new Response(
					JSON.stringify({
						ok: true,
						output: lines.join("\n") || "(no concepts)",
						rules_version: starterVer,
						audit_rows_saved: 0,
					}),
					{ status: 200 },
				);
			}
			if (args[0] === "create_concept" && args[1]) {
				const roleIdx = args.indexOf("--role");
				const role = roleIdx >= 0 && args[roleIdx + 1] ? args[roleIdx + 1] : "plain";
				createdNodes.set(args[1], role);
			}
			return new Response(
				JSON.stringify({
					ok: true,
					output: "ok",
					rules_version: starterVer,
					audit_rows_saved: 0,
				}),
				{ status: 200 },
			);
		};

		const handler = createStudioMcpHandler({
			dataDir,
			processEnv: {},
			horonFetch: mockFetch,
		});

		// 1. 首次装配：新建 4 个节点并同步 rules.db、标记缓存待刷新
		const first = await handler.handleToolCall("vcpdeck_studio_get_state", {
			skipHealth: true,
			horonAction: "install-starter",
		});
		expect(first.isError).toBeFalsy();
		expect(first.content[0].text).toContain("新建 4 个节点");
		expect(existsSync(remote.rulesDbPath)).toBe(true);
		expect(readHoronLoginCache(remote.loginCachePath)?.stale).toBe(true);

		// 2. 二次装配：幂等跳过全部 4 个节点
		const second = await handler.handleToolCall("vcpdeck_studio_get_state", {
			skipHealth: true,
			horonAction: "install-starter",
		});
		expect(second.content[0].text).toContain("跳过已存在 4 个");

		// 3. 端到端验证：本回合未调写入工具，模型只回复“好的我记下了” -> PostInvocation 抓包 force_continue
		const transcript1 = join(dataDir, "t1.jsonl");
		writeFileSync(
			transcript1,
			`${JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", content: "好的主人，我记下了，下次一定注意。" })}\n`,
			"utf8",
		);
		const postCaught = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-forgot-1",
				transcriptPath: transcript1,
			},
		});
		expect(postCaught.terminationBehavior).toBe("force_continue");
		expect(
			postCaught.injectSteps?.[0]?.systemMessage.systemMessage ?? "",
		).toContain("尚未调用写入工具");

		// 4. 反证：只读搜索 horon_cli(["search_keyword", "set"]) 与其他 MCP 工具 update 参数都绝不误放行
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-readonly-1",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "vcpdeck-studio_vcpdeck-studio",
						ToolName: "horon_cli",
						Arguments: { args: ["search_keyword", "set"] },
					},
				},
			},
		});
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-readonly-1",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "other-mcp",
						ToolName: "some_tool",
						Arguments: { action: "update" },
					},
				},
			},
		});
		const postReadOnlyStillCaught = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-readonly-1",
				transcriptPath: transcript1,
			},
		});
		expect(postReadOnlyStillCaught.terminationBehavior).toBe("force_continue");

		// 5. 端到端验证：本回合先经 call_mcp_tool 调了 horon_cli create_concept，再回复“我记下了” -> 被抑制放行
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-wrote-2",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "vcpdeck-studio_vcpdeck-studio",
						ToolName: "horon_cli",
						Arguments: { args: ["create_concept", "新规矩", "--content", "内容"] },
					},
				},
			},
		});
		const postAllowed = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-wrote-2",
				transcriptPath: transcript1,
			},
		});
		expect(postAllowed.terminationBehavior).toBeUndefined();
		expect(postAllowed.injectSteps).toBeUndefined();

		// 6. 端到端验证：直调 Eager MCP mcp__vcpdeck-studio__vcp_diary_write（无 call_mcp_tool 包装）-> 同样精准抑制放行
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-wrote-diary-3",
				toolCall: {
					name: "mcp__vcpdeck-studio__vcp_diary_write",
					args: { agentName: "yinyue", mode: "create", content: "验收总结" },
				},
			},
		});
		const postDiaryAllowed = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-wrote-diary-3",
				transcriptPath: transcript1,
			},
		});
		expect(postDiaryAllowed.terminationBehavior).toBeUndefined();
		expect(postDiaryAllowed.injectSteps).toBeUndefined();

		// 7. 同名异角前置校验：若云端已有同名 plain 节点，提前报错不创建半成品
		const conflictFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					ok: true,
					output: `[99] ${STARTER_PROMISED_SENSOR} (plain)`,
					rules_version: starterVer,
					audit_rows_saved: 0,
				}),
				{ status: 200 },
			);
		const conflictHandler = createStudioMcpHandler({
			dataDir,
			processEnv: {},
			horonFetch: conflictFetch,
		});
		await expect(
			conflictHandler.handleToolCall("vcpdeck_studio_get_state", {
				skipHealth: true,
				horonAction: "install-starter",
			}),
		).rejects.toThrow(/角色为 plain/);

		// 8. 反证：只读 batch 绝不误放行；含写命令的 batch 与 delete 正常放行
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-readonly-batch",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "vcpdeck-studio_vcpdeck-studio",
						ToolName: "horon_cli",
						Arguments: {
							args: ["batch"],
							batchText: "search_keyword 规范\nread_concept 1",
						},
					},
				},
			},
		});
		const postReadOnlyBatch = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-readonly-batch",
				transcriptPath: transcript1,
			},
		});
		expect(postReadOnlyBatch.terminationBehavior).toBe("force_continue");

		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-write-batch",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "vcpdeck-studio_vcpdeck-studio",
						ToolName: "horon_cli",
						Arguments: {
							args: ["batch"],
							batchText: 'create_concept "新规" --content "正文"',
						},
					},
				},
			},
		});
		const postWriteBatch = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-write-batch",
				transcriptPath: transcript1,
			},
		});
		expect(postWriteBatch.terminationBehavior).toBeUndefined();

		// 9. Eager 双段插件工具名归一化（mcp_vcpdeck-studio_vcpdeck-studio_horon_cli）也能精准点亮传感器 B
		expect(
			resolveToolNameCandidates("mcp_vcpdeck-studio_vcpdeck-studio_horon_cli"),
		).toEqual([
			"mcp_vcpdeck-studio_vcpdeck-studio_horon_cli",
			"mcp__vcpdeck-studio_vcpdeck-studio__horon_cli",
			"mcp__vcpdeck-studio__horon_cli",
			"mcp__vcpdeck-studio__vcpdeck-studio_horon_cli",
		]);
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-eager-dup",
				toolCall: {
					name: "mcp_vcpdeck-studio_vcpdeck-studio_horon_cli",
					args: { args: ["delete", "过期旧节点"] },
				},
			},
		});
		const postEagerDelete = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-eager-dup",
				transcriptPath: transcript1,
			},
		});
		expect(postEagerDelete.terminationBehavior).toBeUndefined();

		// 10. [H-2] 反证回归：
		// 10a. 只读 batch 含写命令关键词（search_keyword update）绝不误放行
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-readonly-batch-kw",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "vcpdeck-studio_vcpdeck-studio",
						ToolName: "horon_cli",
						Arguments: {
							args: ["batch"],
							batchText: "search_keyword update\nread_concept 1",
						},
					},
				},
			},
		});
		const postReadOnlyKwBatch = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-readonly-batch-kw",
				transcriptPath: transcript1,
			},
		});
		expect(postReadOnlyKwBatch.terminationBehavior).toBe("force_continue");

		// 10b. 首行含引号的真实写 batch（read_concept "部署拓扑"\nupdate ...）绝不因 \" 截断而漏判
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-quoted-write-batch",
				toolCall: {
					name: "call_mcp_tool",
					args: {
						ServerName: "vcpdeck-studio_vcpdeck-studio",
						ToolName: "horon_cli",
						Arguments: {
							args: ["batch"],
							batchText:
								'read_concept "部署拓扑"\nupdate "部署拓扑" content --append "新IP"',
						},
					},
				},
			},
		});
		const postQuotedWriteBatch = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-quoted-write-batch",
				transcriptPath: transcript1,
			},
		});
		expect(postQuotedWriteBatch.terminationBehavior).toBeUndefined();

		// 10c. Eager 直调 vcp_diary_write 省略 agentName/title/mode/replace 仍必须精准抑制放行
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-eager-diary-minimal",
				toolCall: {
					name: "mcp_vcpdeck-studio_vcpdeck-studio_vcp_diary_write",
					args: { folder: "yinyue", content: "已完成验收", tags: ["Horon"] },
				},
			},
		});
		const postMinimalDiary = await runPostInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-eager-diary-minimal",
				transcriptPath: transcript1,
			},
		});
		expect(postMinimalDiary.terminationBehavior).toBeUndefined();

		// 10d. 从旧版 3 节点升级到 4 节点时，自动新建 B2 并给既有逻辑节点补挂 inhibition
		const upgradeCalls: string[][] = [];
		const legacyNodes = new Map<string, string>([
			[STARTER_PROMISED_SENSOR, "sensor"],
			[STARTER_WROTE_SENSOR, "sensor"],
			[STARTER_FORGOT_WRITE_LOGIC, "logic"],
		]);
		const upgradeHandler = createStudioMcpHandler({
			dataDir,
			processEnv: {},
			horonFetch: async (input, init) => {
				if (String(input).endsWith("/v1/rules")) {
					return new Response(
						JSON.stringify({ version: starterVer, rules: starterSnap }),
						{ status: 200 },
					);
				}
				const body = JSON.parse(String(init?.body ?? "{}")) as {
					args?: string[];
				};
				const args = body.args ?? [];
				upgradeCalls.push(args);
				if (args[0] === "list_concepts") {
					const lines = [...legacyNodes.entries()].map(
						([n, role], idx) => `[${101 + idx}] ${n} (${role}, OFF)`,
					);
					return new Response(
						JSON.stringify({
							ok: true,
							output: lines.join("\n"),
							rules_version: starterVer,
							audit_rows_saved: 0,
						}),
						{ status: 200 },
					);
				}
				return new Response(
					JSON.stringify({
						ok: true,
						output: "ok",
						rules_version: starterVer,
						audit_rows_saved: 0,
					}),
					{ status: 200 },
				);
			},
		});
		const upgradeRes = await upgradeHandler.handleToolCall(
			"vcpdeck_studio_get_state",
			{ skipHealth: true, horonAction: "install-starter" },
		);
		expect(upgradeRes.content[0].text).toContain("新建 1 个节点");
		expect(upgradeRes.content[0].text).toContain("跳过已存在 3 个");
		expect(
			upgradeCalls.some(
				(c) =>
					c[0] === "add" &&
					c[1] === STARTER_WROTE_DIARY_SENSOR &&
					c[2] === "inhibition" &&
					c[3] === STARTER_FORGOT_WRITE_LOGIC,
			),
		).toBe(true);
	});

	it("SessionStart(source=compact) resets session state and PreInvocation wakes neutral sessions even without rules.db", async () => {
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-compact-test",
				bootPolicy: "circuit-only",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;

		// 1. 尚无 rules.db 且配置了 circuit-only 时，中立会话跳过 SessionStart 进入 PreInvocation 仍应收到一次性唤醒提醒
		const preNoDb = await runPreInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-neutral-nodb",
				invocationNum: 0,
				lastUserInput: "你好，查一下状态",
			},
		});
		expect(
			preNoDb.injectSteps?.[0]?.systemMessage.systemMessage ?? "",
		).toContain("Horon 开局唤醒");

		// 第二轮不重复提醒
		const preNoDb2 = await runPreInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-neutral-nodb",
				invocationNum: 0,
				lastUserInput: "第二句",
			},
		});
		expect(
			preNoDb2.injectSteps?.[0]?.systemMessage.systemMessage ?? "",
		).not.toContain("Horon 开局唤醒");

		// 2. SessionStart(source=compact) 必须复位该会话已点亮的 session 传感器
		const snap = makeChainAndGuardSnapshot();
		const ver = computeRulesVersion(snap);
		applyRules(remote.rulesDbPath, snap);
		writeLocalRulesVersion(remote.versionPath, ver);
		await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-compact-1",
				toolCall: { name: "read_file", args: { Path: "d:/VCPDeck/AGENTS.md" } },
			},
		});
		let db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
		try {
			expect(
				new HoronEvaluator(db, "conv-compact-1").deriveActiveStates().get(1),
			).toBe(1);
		} finally {
			db.close();
		}

		const compactRes = await runSessionStart({
			dataDir,
			processEnv: {},
			getConvMeta: async () => null,
			hookInput: {
				conversationId: "conv-compact-1",
				source: "compact",
				lastUserInput: "压缩后继续",
			},
			horonFetch: async () =>
				new Response(
					JSON.stringify({
						ok: true,
						output:
							"════════ [1/2] Startup nodes (Tag boot, 1 total) ════════\nCONCEPT: 纪律 (ID: 9, PLAIN)\nTags: boot\n----\n先写再回复。",
						rules_version: ver,
						audit_rows_saved: 0,
					}),
					{ status: 200 },
				),
		});
		const compactMsg =
			compactRes.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(compactMsg).toContain("compacted");
		expect(compactMsg).toContain("CONCEPT: 纪律");

		db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
		try {
			expect(
				new HoronEvaluator(db, "conv-compact-1").deriveActiveStates().get(1),
			).toBe(0);
		} finally {
			db.close();
		}
	});

	it("[H-1] SessionStart(source=compact) preserves per-session VCP/neutral identity without leaking global activeAgent", async () => {
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-compact-isolation",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		const snap = makeChainAndGuardSnapshot();
		const ver = computeRulesVersion(snap);
		applyRules(remote.rulesDbPath, snap);
		writeLocalRulesVersion(remote.versionPath, ver);

		const makeAgent = (name: string) => ({
			id: `ag-${name}`,
			name,
			maid: name,
			enabled: true,
			diaries: [],
			defaultK: 5,
			defaultAssociate: true,
			coreTags: [],
			metaThinkingEnabled: false,
			metaThinkingPool: null,
			metaThinkingGroup: false,
			personaText: `我是${name}的专属人设`,
			autoDiaryEnabled: true,
			oneRingEnabled: false,
			oneRingReadLimit: 10,
			autoSyncProjectForgeReport: false,
			autoSyncA2aTask: false,
		});
		upsertCachedAgent(makeAgent("yinyue"), "https://deck.test", dataDir);
		upsertCachedAgent(makeAgent("aria"), "https://deck.test", dataDir);

		const horonFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					ok: true,
					output:
						"════════ [1/2] Startup nodes (Tag boot, 2 total) ════════\n" +
						"CONCEPT: 旧人设 (ID: 1, PLAIN)\nTags: boot, persona\n----\n这是Horon旧人设。\n\n" +
						"CONCEPT: 通用守则 (ID: 2, PLAIN)\nTags: boot\n----\n先查再改。",
					rules_version: ver,
					audit_rows_saved: 0,
				}),
				{ status: 200 },
			);

		// 1. VCP 会话 conv-vcp-A 绑定 yinyue；全局切换为 aria 后触发 compact -> 仍恢复 yinyue，不篡改台账
		upsertTopic(
			{ id: "conv-vcp-A", agentName: "yinyue", title: "[yinyue] 排障" },
			dataDir,
		);
		saveSettings(
			{ activeAgent: "aria", defaultUserName: "主人", accentByAgent: {} },
			dataDir,
		);
		const resSwitchOther = await runSessionStart({
			dataDir,
			processEnv: {},
			getConvMeta: async () => null,
			getClient: async () => {
				throw new Error("offline cache fallback");
			},
			hookInput: {
				conversationId: "conv-vcp-A",
				source: "compact",
				lastUserInput: "压缩后继续",
			},
			horonFetch,
		});
		const msgOther =
			resSwitchOther.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(msgOther).toContain("[VCP_AGENT_ACTIVE: yinyue]");
		expect(msgOther).toContain("VCP 角色「yinyue」为准");
		expect(msgOther).not.toContain("aria");
		expect(msgOther).not.toContain("这是Horon旧人设");
		expect(getTopicById("conv-vcp-A", dataDir)?.agentName).toBe("yinyue");

		// 2. 全局切回中性 "" 后 conv-vcp-A 触发 compact -> 仍恢复 yinyue，且仍过滤 Horon persona
		saveSettings(
			{ activeAgent: "", defaultUserName: "主人", accentByAgent: {} },
			dataDir,
		);
		const resSwitchNeutral = await runSessionStart({
			dataDir,
			processEnv: {},
			getConvMeta: async () => null,
			getClient: async () => {
				throw new Error("offline cache fallback");
			},
			hookInput: {
				conversationId: "conv-vcp-A",
				source: "compact",
				lastUserInput: "再次压缩",
			},
			horonFetch,
		});
		const msgNeutralGlobal =
			resSwitchNeutral.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(msgNeutralGlobal).toContain("[VCP_AGENT_ACTIVE: yinyue]");
		expect(msgNeutralGlobal).not.toContain("这是Horon旧人设");

		// 3. 中立会话 conv-neutral-B 在全局激活 yinyue 后触发 compact -> 仍保持中立，不注入 yinyue，不过滤 Horon persona
		saveSettings(
			{ activeAgent: "yinyue", defaultUserName: "主人", accentByAgent: {} },
			dataDir,
		);
		const resNeutralCompact = await runSessionStart({
			dataDir,
			processEnv: {},
			getConvMeta: async () => null,
			getClient: async () => {
				throw new Error("offline cache fallback");
			},
			hookInput: {
				conversationId: "conv-neutral-B",
				source: "compact",
				lastUserInput: "中立压缩",
			},
			horonFetch,
		});
		const msgNeutralB =
			resNeutralCompact.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(msgNeutralB).not.toContain("[VCP_AGENT_ACTIVE:");
		expect(msgNeutralB).not.toContain("[人设主权裁决]");
		expect(msgNeutralB).toContain("这是Horon旧人设");
		expect(getTopicById("conv-neutral-B", dataDir)).toBeNull();
	});

	it("[M-1][M-2][L-1] normalizes JSON-string call_mcp_tool & mcp_git_git_push, fails closed on SQLITE_BUSY, and syncs MCP version", async () => {
		// M-1: JSON 字符串形态 call_mcp_tool 与普通单段 mcp_git_git_push 规范名保留
		expect(
			resolveToolNameCandidates(
				"call_mcp_tool",
				JSON.stringify({
					ServerName: "vcpdeck-studio_vcpdeck-studio",
					ToolName: "vcp_diary_write",
					Arguments: { content: "hi" },
				}),
			),
		).toEqual([
			"call_mcp_tool",
			"mcp__vcpdeck-studio_vcpdeck-studio__vcp_diary_write",
			"mcp__vcpdeck-studio__vcp_diary_write",
		]);
		expect(resolveToolNameCandidates("mcp_git_git_push")).toContain(
			"mcp__git__git_push",
		);
		// DSH 原生裸工具名归一化：确保与云端 mcp__vcpdeck-studio__* 种子规则互通
		expect(resolveToolNameCandidates("horon_cli")).toEqual(
			expect.arrayContaining([
				"horon_cli",
				"mcp__vcpdeck-studio__horon_cli",
				"mcp__vcpdeck-studio_vcpdeck-studio__horon_cli",
			]),
		);
		expect(resolveToolNameCandidates("horon")).toEqual(
			expect.arrayContaining([
				"horon",
				"horon_cli",
				"mcp__vcpdeck-studio__horon_cli",
			]),
		);
		expect(resolveToolNameCandidates("vcp_diary_write")).toEqual(
			expect.arrayContaining([
				"vcp_diary_write",
				"mcp__vcpdeck-studio__vcp_diary_write",
			]),
		);
		expect(resolveToolNameCandidates("pf_edit_code")).toContain(
			"mcp__vcpdeck-studio__pf_edit_code",
		);
		expect(resolveToolNameCandidates("mcp_call_tool")).toContain(
			"mcp__vcpdeck-studio__mcp_call_tool",
		);

		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-lock-test",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, makeChainAndGuardSnapshot());

		// JSON 字符串 arguments 也能命中守卫拦截
		const denyStringArgs = await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-str-args",
				toolCall: {
					name: "call_mcp_tool",
					arguments: JSON.stringify({
						ServerName: "vcpdeck-studio_vcpdeck-studio",
						ToolName: "vcp_diary_write",
						Arguments: { agentName: "yinyue" },
					}),
				},
			},
		});
		expect(denyStringArgs.decision).toBe("deny");

		// M-2: 另一连接持写锁制造 SQLITE_BUSY 时，PreToolUse 通过只读快照兜底：
		// - 命中带 adapter="antigravity" 的未通电守卫（即使新会话未入 sessions 表）仍必须 deny；
		// - 未命中任何守卫的普通工具仍正常 allow。
		const lockDb = openRulesDatabase(remote.rulesDbPath, {
			fastOpen: true,
			skipCleanup: true,
		});
		lockDb.exec("BEGIN IMMEDIATE");
		try {
			const denyUnderLock = await runPreToolUse({
				dataDir,
				processEnv: {},
				busyTimeoutMs: 50,
				hookInput: {
					conversationId: "conv-brand-new-under-lock",
					toolCall: {
						name: "run_command",
						args: { CommandLine: "git commit -m test" },
					},
				},
			});
			expect(denyUnderLock.decision).toBe("deny");
			expect(denyUnderLock.reason).toContain("放行提交代码");

			const allowUnrelatedUnderLock = await runPreToolUse({
				dataDir,
				processEnv: {},
				busyTimeoutMs: 50,
				hookInput: {
					conversationId: "conv-brand-new-under-lock",
					toolCall: {
						name: "search_web",
						args: { query: "vitest" },
					},
				},
			});
			expect(allowUnrelatedUnderLock.decision).toBe("allow");
		} finally {
			lockDb.exec("ROLLBACK");
			lockDb.close();
		}

		// L-1: MCP initialize 版本号与 package.json 一致
		const pkgJson = JSON.parse(
			readFileSync(join(process.cwd(), "package.json"), "utf8"),
		) as { version: string };
		const handler = createStudioMcpHandler({ dataDir, processEnv: {} });
		const initReply = (await handler.handleJsonRpc({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: {},
		})) as { result: { serverInfo: { version: string } } };
		expect(initReply.result.serverInfo.version).toBe(pkgJson.version);
	});

	it("[Final-Audit] covers compact/clear without lastUserInput, snake_case conversation_id subagent filter, tab batchText regex, idempotent 3->4 inhibition retry, and empty-input transcript owner", async () => {
		// 1. M-2: snake_case conversation_id 子代理过滤与顶层确认
		expect(
			isSubagentSession({
				hookInput: {
					conversation_id: "sub-001",
					rootConversationId: "root-999",
					lastUserInput: "do task",
				},
				transcriptPath: "",
				isSessionStart: false,
				processEnv: {},
			}),
		).toBe(true);
		expect(
			isSubagentSession({
				hookInput: {
					conversation_id: "top-001",
					source: "compact",
				},
				transcriptPath: "",
				conversationMeta: {
					id: "top-001",
					metadata: { rootConversationId: "top-001" },
				},
				isSessionStart: true,
				processEnv: {},
			}),
		).toBe(false);

		// 2. M-1: SessionStart(source="clear"|"compact") 无 lastUserInput 且 getConvMeta=null 时绝不误判为子代理
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-clear-reset",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		const snap = makeChainAndGuardSnapshot();
		const ver = computeRulesVersion(snap);
		applyRules(remote.rulesDbPath, snap);
		writeLocalRulesVersion(remote.versionPath, ver);
		let db = openRulesDatabase(remote.rulesDbPath);
		try {
			syncSession(db, "conv-clear-no-input", "antigravity");
			new HoronEvaluator(db, "conv-clear-no-input").evaluate({
				activatedSensors: [1],
			});
			expect(
				new HoronEvaluator(db, "conv-clear-no-input")
					.deriveActiveStates()
					.get(1),
			).toBe(1);
		} finally {
			db.close();
		}

		const clearRes = await runSessionStart({
			dataDir,
			processEnv: {},
			getConvMeta: async () => null,
			hookInput: {
				conversationId: "conv-clear-no-input",
				source: "clear",
			},
			horonFetch: async () =>
				new Response(
					JSON.stringify({
						ok: true,
						output:
							"════════ [1/2] Startup nodes (Tag boot, 1 total) ════════\nCONCEPT: 纪律 (ID: 9, PLAIN)\nTags: boot\n----\n先写再回复。",
						rules_version: ver,
						audit_rows_saved: 0,
					}),
					{ status: 200 },
				),
		});
		const clearMsg =
			clearRes.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(clearMsg).toContain("compacted");
		expect(clearMsg).toContain("CONCEPT: 纪律");
		db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
		try {
			expect(
				new HoronEvaluator(db, "conv-clear-no-input")
					.deriveActiveStates()
					.get(1),
			).toBe(0);
		} finally {
			db.close();
		}

		// 3. M-3: STARTER_HORON_WRITE_PATTERN 兼容 JSON 转义制表符 \t
		const writeRe = new RegExp(STARTER_HORON_WRITE_PATTERN, "i");
		expect(
			writeRe.test(
				JSON.stringify({
					args: ["batch"],
					batchText: 'read_concept 1\n\tupdate 1 content --append "ok"',
				}),
			),
		).toBe(true);
		expect(
			writeRe.test(
				JSON.stringify({
					args: ["batch"],
					batchText: 'create_concept\t"A" --content "B"',
				}),
			),
		).toBe(true);
		expect(
			writeRe.test(
				JSON.stringify({
					args: ["batch"],
					batchText: 'read_concept 1\n\tsearch_keyword "update"',
				}),
			),
		).toBe(false);

		// 4. M-4: 3->4 升级中断（4 节点均已存在但抑制边缺失）后重试，必须幂等补连 B2 -> C 抑制边
		const recordedCalls: string[][] = [];
		const retryRes = await installHoronStarterCircuits(remote, "sess-retry", {
			fetchImpl: async (url, init) => {
				if (String(url).endsWith("/v1/rules")) {
					return new Response(
						JSON.stringify({ version: ver, rules: snap }),
						{ status: 200 },
					);
				}
				const body = JSON.parse(String(init?.body ?? "{}")) as {
					args?: string[];
				};
				const args = body.args ?? [];
				recordedCalls.push(args);
				if (args[0] === "list_concepts") {
					return new Response(
						JSON.stringify({
							ok: true,
							output: [
								`[1] ${STARTER_PROMISED_SENSOR} (sensor, OFF)`,
								`[2] ${STARTER_WROTE_SENSOR} (sensor, OFF)`,
								`[3] ${STARTER_WROTE_DIARY_SENSOR} (sensor, OFF)`,
								`[4] ${STARTER_FORGOT_WRITE_LOGIC} (logic, OFF)`,
							].join("\n"),
							rules_version: ver,
							audit_rows_saved: 0,
						}),
						{ status: 200 },
					);
				}
				return new Response(
					JSON.stringify({
						ok: true,
						output: "Success. Added inhibition.",
						rules_version: ver,
						audit_rows_saved: 0,
					}),
					{ status: 200 },
				);
			},
		});
		expect(retryRes.created).toEqual([]);
		expect(retryRes.skipped).toHaveLength(4);
		expect(recordedCalls).toContainEqual([
			"add",
			STARTER_WROTE_DIARY_SENSOR,
			"inhibition",
			STARTER_FORGOT_WRITE_LOGIC,
		]);

		// 5. L-1: bootPolicy="circuit-only" 下，PreInvocation 空 lastUserInput 仍通过 transcriptPath 识别 VCP 会话不误发唤醒提醒
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-circuit-only-empty-input",
				bootPolicy: "circuit-only",
			},
			dataDir,
		);
		const transcriptFile = join(dataDir, "vcp-transcript.jsonl");
		writeFileSync(
			transcriptFile,
			`${JSON.stringify({
				type: "SYSTEM_MESSAGE",
				content: "[VCP_AGENT_ACTIVE: yinyue]\n身份激活",
			})}\n${JSON.stringify({
				type: "USER_INPUT",
				source: "USER_EXPLICIT",
				content: "帮我看下状态",
			})}\n`,
			"utf8",
		);
		const preInvRes = await runPreInvocation({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-vcp-no-topic-empty-input",
				transcriptPath: transcriptFile,
				lastUserInput: "",
				invocationNum: 0,
			},
		});
		const preInvMsg =
			preInvRes.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
		expect(preInvMsg).not.toContain("Horon 开局唤醒");
	});
});
