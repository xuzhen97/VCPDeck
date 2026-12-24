import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DEFAULT_HORON_JEV_BASE_URL,
	DEFAULT_HORON_JEV_MODEL,
	DEFAULT_HORON_REMOTE_URL,
	resolveHoronJevConfig,
	resolveHoronRemote,
	saveHoronCredentials,
} from "../src/horon/credentials.js";
import {
	compilePythonRegex,
	guardTool,
	HoronEvaluator,
	popPendingNotifications,
	pushPendingNotifications,
	sense,
	syncSession,
} from "../src/horon/evaluator.js";
import {
	applyRules,
	computeRulesVersion,
	type HoronRulesSnapshot,
	openRulesDatabase,
} from "../src/horon/rules-db.js";
import {
	extractLatestModelResponseStrict,
	runPostInvocation,
} from "../src/hooks/post-invocation-hook.js";
import { runPostToolUse } from "../src/hooks/post-tool-use-hook.js";
import { runPreInvocation } from "../src/hooks/pre-invocation-hook.js";
import { runPreToolUse } from "../src/hooks/pre-tool-use-hook.js";
import { runSessionStart } from "../src/hooks/session-start-hook.js";
import { runStopHook } from "../src/hooks/stop-hook.js";
import { createStudioMcpHandler } from "../src/mcp/server.js";
import { saveSettings } from "../src/core/studio-store.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "vcpdeck-agy-horon-reg-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("Horon Audit Regressions (P0 & P1)", () => {
	it("P0-1: computeRulesVersion matches Python rules_version for integer-valued REAL floats (0.0 / 1.0)", () => {
		const rules: HoronRulesSnapshot = {
			aliases: [],
			compose_members: [],
			concepts: [[1, "s1", "sensor", 0, "turn", null, null]],
			inhibitions: [],
			sensor_hooks: [
				[
					1,
					1,
					"user_message",
					null,
					"test",
					"2026-12-24T00:00:00+00:00",
					null,
					"q?",
					1,
				],
				[
					2,
					1,
					"user_message",
					null,
					"zero",
					"2026-12-24T00:00:00+00:00",
					null,
					"q2?",
					0,
				],
			],
			tool_guards: [],
		};
		expect(computeRulesVersion(rules)).toBe(
			"ed4827e9c5da0bdc0b260ebe2b277cf53fdd0a49e97a222526e9e157c6911ef4",
		);
	});

	it("P0-2: compilePythonRegex supports (?i)/(?s)/(?m) inline flags and \\A/\\Z anchors in sense & guardTool", () => {
		expect(compilePythonRegex("(?s)hello.*world", { ignoreCase: true }).test("HELLO\nWORLD")).toBe(true);
		expect(compilePythonRegex("(?m)^target$").test("a\ntarget\nb")).toBe(true);
		expect(compilePythonRegex("\\Astart.*end\\Z").test("start_mid_end")).toBe(true);
		expect(compilePythonRegex("\\Astart").test("xstart")).toBe(false);

		const dir = makeTempDir();
		const dbPath = join(dir, "rules.db");
		applyRules(dbPath, {
			concepts: [
				[1, "跨行感知", "sensor", 0, "turn", null, '{"notify":"命中跨行正则"}'],
				[2, "推送守卫", "guard", 0, null, "AND", null],
			],
			sensor_hooks: [
				[
					10,
					1,
					"user_message",
					null,
					"(?s)部署.*生产",
					"2026-12-24T00:00:00+00:00",
					null,
					null,
					null,
				],
			],
			tool_guards: [
				[
					20,
					2,
					"(?i)run_command",
					"(?i)git\\s+push",
					"2026-12-24T00:00:00+00:00",
					null,
				],
			],
			compose_members: [[2, 1, 1]],
			inhibitions: [],
			aliases: [],
		});

		const db = openRulesDatabase(dbPath);
		try {
			syncSession(db, "sess-re", "antigravity");
			const blocked = guardTool(db, "sess-re", {
				toolName: "RUN_COMMAND",
				toolArgs: { command: "git push origin main" },
			});
			expect(blocked.allowed).toBe(false);
			expect(blocked.denyReason).not.toContain("broken regex");
			expect(blocked.denyReason).toContain("sensors not on: 跨行感知");

			const fired = sense(db, "sess-re", {
				eventType: "user_message",
				text: "请帮我部署\n到生产环境",
			});
			expect(fired.length).toBe(1);
			expect(fired[0]).toContain("命中跨行正则");

			const allowed = guardTool(db, "sess-re", {
				toolName: "RUN_COMMAND",
				toolArgs: { command: "git push origin main" },
			});
			expect(allowed.allowed).toBe(true);
		} finally {
			db.close();
		}
	});

	it("P0-3: PreInvocation reads transcriptPath user message, skips USER_SETTINGS_CHANGE, even when lastUserInput is empty", async () => {
		const dir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: DEFAULT_HORON_REMOTE_URL,
				remoteKey: "hk_pre_inv_test_1234567890",
			},
			dir,
		);
		const remote = resolveHoronRemote({ dataDir: dir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, {
			concepts: [
				[1, "发帖提醒", "sensor", 0, "turn", null, '{"notify":"发帖前先检查脱敏"}'],
			],
			sensor_hooks: [
				[
					10,
					1,
					"user_message",
					null,
					"发帖",
					"2026-12-24T00:00:00+00:00",
					null,
					null,
					null,
				],
			],
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		});

		const transcriptPath = join(dir, "transcript.jsonl");
		writeFileSync(
			transcriptPath,
			[
				JSON.stringify({
					type: "USER_INPUT",
					source: "USER_EXPLICIT",
					content: "<USER_REQUEST>帮我写一篇发帖文案</USER_REQUEST>",
				}),
				JSON.stringify({
					type: "USER_SETTINGS_CHANGE",
					source: "USER",
					content: "User changed Model Selection to Gemini Neon",
				}),
			].join("\n") + "\n",
			"utf8",
		);

		const res = await runPreInvocation({
			dataDir: dir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-settings-change",
				invocationNum: 0,
				transcriptPath,
				// 故意不传 lastUserInput，模拟只传 transcriptPath 的上游契约
			},
		});

		const injected = res.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
		expect(injected).toContain("【Horon Harness】");
		expect(injected).toContain("发帖前先检查脱敏");
	});

	it("P1-2: Stop hook prioritizes Horon pending notifications and clears turn sensors before VCP sync", async () => {
		const dir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: DEFAULT_HORON_REMOTE_URL,
				remoteKey: "hk_stop_order_test_1234567890",
			},
			dir,
		);
		const remote = resolveHoronRemote({ dataDir: dir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, {
			concepts: [[1, "临时传感器", "sensor", 0, "turn", null, null]],
			sensor_hooks: [],
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		});

		const db = openRulesDatabase(remote.rulesDbPath);
		try {
			syncSession(db, "conv-stop", "antigravity");
			new HoronEvaluator(db, "conv-stop").evaluate({ activatedSensors: [1] });
			pushPendingNotifications(db, "conv-stop", ["还有未完成提醒"]);
		} finally {
			db.close();
		}

		const getClient = vi.fn();
		const res1 = await runStopHook({
			dataDir: dir,
			processEnv: {},
			getClient,
			hookInput: {
				conversationId: "conv-stop",
			},
		});
		expect(res1.decision).toBe("continue");
		expect(res1.reason).toContain("还有未完成提醒");
		expect(getClient).not.toHaveBeenCalled();

		// 第二次无待发通知，应立即熄灭 turn 传感器并返回 allow
		const res2 = await runStopHook({
			dataDir: dir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-stop",
			},
		});
		expect(res2.decision).toBe("allow");

		const db2 = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
		try {
			const states = new HoronEvaluator(db2, "conv-stop").deriveActiveStates();
			expect(states.get(1)).toBe(0);
		} finally {
			db2.close();
		}
	});

	it("P1-3: extractLatestModelResponseStrict handles single-line PLANNER_RESPONSE > 150KB without truncation", () => {
		const dir = makeTempDir();
		const transcriptPath = join(dir, "huge-transcript.jsonl");
		const hugeBody = "A".repeat(160_000) + " 尾部关键标记";
		writeFileSync(
			transcriptPath,
			[
				JSON.stringify({
					type: "PLANNER_RESPONSE",
					source: "MODEL",
					content: "旧回复",
				}),
				JSON.stringify({
					type: "PLANNER_RESPONSE",
					source: "MODEL",
					content: hugeBody,
				}),
			].join("\n") + "\n",
			"utf8",
		);

		const text = extractLatestModelResponseStrict(transcriptPath);
		expect(text.length).toBe(hugeBody.length);
		expect(text.endsWith("尾部关键标记")).toBe(true);
	});

	it("P1-4: popPendingNotifications deletes only fetched IDs", () => {
		const dir = makeTempDir();
		const dbPath = join(dir, "rules.db");
		const db = openRulesDatabase(dbPath);
		try {
			syncSession(db, "sess-pop", "antigravity");
			pushPendingNotifications(db, "sess-pop", ["msg-1", "msg-2"]);
			const popped = popPendingNotifications(db, "sess-pop");
			expect(popped).toEqual(["msg-1", "msg-2"]);
			expect(popPendingNotifications(db, "sess-pop")).toEqual([]);
		} finally {
			db.close();
		}
	});

	it("P1-5: resolveHoronRemote falls back to DEFAULT_HORON_REMOTE_URL when only HORON_REMOTE_KEY is set", () => {
		const dir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: false,
				remoteUrl: "http://127.0.0.1:8765",
				remoteKey: "hk_old_local_key",
			},
			dir,
		);
		const resolved = resolveHoronRemote({
			dataDir: dir,
			processEnv: { HORON_REMOTE_KEY: "hk_env_prod_key_123456" },
		});
		expect(resolved).not.toBeNull();
		expect(resolved?.source).toBe("env");
		expect(resolved?.url).toBe(DEFAULT_HORON_REMOTE_URL);
	});

	it("R2-P1-1: compilePythonRegex handles (?m)+fullMatch, rejects (?m)+\\A and character-class [\\A]", () => {
		// (?m) + fullMatch 不得退化为行匹配
		expect(
			compilePythonRegex("(?m)foo", { fullMatch: true }).test("foo\nbar"),
		).toBe(false);
		expect(
			compilePythonRegex("(?m)foo", { fullMatch: true }).test("foo"),
		).toBe(true);

		// (?m) + \A / 字符类内 [\A] 必须抛 SyntaxError（避免误改或退化）
		expect(() => compilePythonRegex("(?m)\\Afoo")).toThrow(SyntaxError);
		expect(() => compilePythonRegex("[\\A]")).toThrow(SyntaxError);

		// tool_guards 遇到字符类内 [\A] 应触发 Fail-Closed 拦截而非变通配符
		const dir = makeTempDir();
		const dbPath = join(dir, "rules.db");
		applyRules(dbPath, {
			concepts: [[1, "坏正则守卫", "guard", 0, null, "AND", null]],
			sensor_hooks: [],
			tool_guards: [
				[
					10,
					1,
					"run_command",
					"[\\A]",
					"2026-12-24T00:00:00+00:00",
					null,
				],
			],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		});
		const db = openRulesDatabase(dbPath);
		try {
			syncSession(db, "sess-bad-charclass", "antigravity");
			const res = guardTool(db, "sess-bad-charclass", {
				toolName: "run_command",
				toolArgs: { command: "echo hi" },
			});
			expect(res.allowed).toBe(false);
			expect(res.denyReason).toContain("broken regex");
		} finally {
			db.close();
		}
	});

	it("R2-P1-2: PreInvocation survives corrupted rules.db without throwing", async () => {
		const dir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: DEFAULT_HORON_REMOTE_URL,
				remoteKey: "hk_corrupt_db_test_123456",
			},
			dir,
		);
		const remote = resolveHoronRemote({ dataDir: dir, processEnv: {} })!;
		// 写入损坏的非 SQLite 文件（确保目录先建好）
		const db = openRulesDatabase(remote.rulesDbPath);
		db.close();
		writeFileSync(remote.rulesDbPath, "NOT_A_VALID_SQLITE_FILE_HEADER", "utf8");

		const res = await runPreInvocation({
			dataDir: dir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-corrupt-db",
				invocationNum: 0,
			},
		});
		expect(res).toEqual({});
	});

	it("R2-P1-4: resolveHoronJevConfig isolates env API key from local file jevBaseUrl/jevModel", () => {
		const dir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: DEFAULT_HORON_REMOTE_URL,
				remoteKey: "hk_jev_iso_test_123456",
				jevBaseUrl: "https://custom-proxy.example/v1",
				jevApiKey: "sk-local-proxy-key",
				jevModel: "custom/local-model",
			},
			dir,
		);
		const resolved = resolveHoronJevConfig({
			dataDir: dir,
			processEnv: { HORON_JEV_API_KEY: "sk-env-official-key" },
		});
		expect(resolved).not.toBeNull();
		expect(resolved?.source).toBe("env");
		expect(resolved?.baseUrl).toBe(DEFAULT_HORON_JEV_BASE_URL);
		expect(resolved?.model).toBe(DEFAULT_HORON_JEV_MODEL);
		expect(resolved?.apiKey).toBe("sk-env-official-key");
	});

	it("R3-P0-1: (?m) fullMatch preserves backtracking for overlapping alternatives and lazy quantifiers", () => {
		const altRe = compilePythonRegex("(?m)(?:^a|^ab)", { fullMatch: true });
		altRe.lastIndex = 0;
		expect(altRe.exec("ab")?.[0]).toBe("ab");

		const lazyRe = compilePythonRegex("(?m)^a+?", { fullMatch: true });
		lazyRe.lastIndex = 0;
		expect(lazyRe.exec("aaa")?.[0]).toBe("aaa");

		// tool_guards 使用 (?m)(?:^run|^run_command) 不得漏拦 run_command
		const dir = makeTempDir();
		const dbPath = join(dir, "rules.db");
		applyRules(dbPath, {
			concepts: [
				[1, "前置确认", "sensor", 0, "turn", null, null],
				[2, "命令守卫", "guard", 0, null, "AND", null],
			],
			sensor_hooks: [],
			tool_guards: [
				[
					10,
					2,
					"(?m)(?:^run|^run_command)",
					null,
					"2026-12-24T00:00:00+00:00",
					null,
				],
			],
			compose_members: [[2, 1, 1]],
			inhibitions: [],
			aliases: [],
		});
		const db = openRulesDatabase(dbPath);
		try {
			syncSession(db, "sess-r3-backtrack", "antigravity");
			const blocked = guardTool(db, "sess-r3-backtrack", {
				toolName: "run_command",
				toolArgs: { command: "echo hi" },
			});
			expect(blocked.allowed).toBe(false);
			expect(blocked.denyReason).toContain("sensors not on: 前置确认");
		} finally {
			db.close();
		}
	});

	it("R3-P1-1: character class leading ] and unterminated [] / [^] match Python re semantics", () => {
		expect(compilePythonRegex("[]a]", { fullMatch: true }).test("]")).toBe(true);
		expect(compilePythonRegex("[^]a]", { fullMatch: true }).test("b")).toBe(true);
		expect(compilePythonRegex("[^]a]", { fullMatch: true }).test("]")).toBe(false);
		expect(() => compilePythonRegex("[]")).toThrow(SyntaxError);
		expect(() => compilePythonRegex("[^]")).toThrow(SyntaxError);

		// tool_guards 遇到未闭合 [] / [^] 必须触发 Fail-Closed 拦截
		const dir = makeTempDir();
		const dbPath = join(dir, "rules.db");
		applyRules(dbPath, {
			concepts: [[1, "坏字符类守卫", "guard", 0, null, "AND", null]],
			sensor_hooks: [],
			tool_guards: [
				[
					10,
					1,
					"run_command",
					"[^]",
					"2026-12-24T00:00:00+00:00",
					null,
				],
			],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		});
		const db = openRulesDatabase(dbPath);
		try {
			syncSession(db, "sess-r3-unterminated", "antigravity");
			const res = guardTool(db, "sess-r3-unterminated", {
				toolName: "run_command",
				toolArgs: { command: "echo hi" },
			});
			expect(res.allowed).toBe(false);
			expect(res.denyReason).toContain("broken regex");
		} finally {
			db.close();
		}
	});

	it("R3-P1-2 & P2-2: corrupted rules.db never breaks SessionStart VCP injection, hooks, or MCP snapshot", async () => {
		const dir = makeTempDir();
		saveSettings(
			{
				activeAgent: "yinyue",
				defaultUserName: "主人",
				accentByAgent: {},
			},
			dir,
		);
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: DEFAULT_HORON_REMOTE_URL,
				remoteKey: "hk_r3_corrupt_test_123456",
			},
			dir,
		);
		const remote = resolveHoronRemote({ dataDir: dir, processEnv: {} })!;
		const initDb = openRulesDatabase(remote.rulesDbPath);
		initDb.close();
		writeFileSync(remote.rulesDbPath, "NOT_A_VALID_SQLITE_FILE", "utf8");

		const transcriptPath = join(dir, "transcript.jsonl");
		writeFileSync(
			transcriptPath,
			`${JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", content: "hi" })}\n`,
			"utf8",
		);

		// SessionStart 必须仍正常注入 VCP 人设，不被损坏的 rules.db 拖死
		const ssRes = await runSessionStart({
			dataDir: dir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-r3-corrupt",
				transcriptPath,
				lastUserInput: "你好",
			},
			getConvMeta: async () => ({ id: "conv-r3-corrupt", metadata: {} }),
			updateConvTags: async () => {},
			getClient: async () => ({
				server: "http://mock-vcpdeck",
				client: {
					vcpBridge: {
						getAgent: async () => ({
							name: "yinyue",
							enabled: true,
							systemPrompt: "银月人设正文",
							diaries: [],
							oneRingEnabled: false,
							oneRingReadLimit: 5,
						}),
						readOneRing: async () => null,
					},
				} as unknown as Parameters<NonNullable<Parameters<typeof runSessionStart>[0]>["getClient"] extends () => Promise<infer R> ? never : never>,
			}) as unknown as Promise<{ client: never; server: string }>,
			horonFetch: async () => {
				throw new Error("offline");
			},
		});
		const injected = ssRes.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
		expect(injected).toContain("[VCP_AGENT_ACTIVE: yinyue]");

		// PreToolUse / PostToolUse / PostInvocation 均不得 reject
		await expect(
			runPreToolUse({
				dataDir: dir,
				processEnv: {},
				hookInput: {
					conversationId: "conv-r3-corrupt",
					toolCall: { name: "run_command", args: {} },
				},
			}),
		).resolves.toEqual({ decision: "allow" });

		await expect(
			runPostToolUse({
				dataDir: dir,
				processEnv: {},
				hookInput: {
					conversationId: "conv-r3-corrupt",
					toolCall: { name: "run_command" },
					result: "ok",
				},
			}),
		).resolves.toEqual({});

		await expect(
			runPostInvocation({
				dataDir: dir,
				processEnv: {},
				hookInput: {
					conversationId: "conv-r3-corrupt",
					transcriptPath,
				},
			}),
		).resolves.toEqual({});

		// MCP horon_circuit_status 优雅降级不抛错
		const handler = createStudioMcpHandler({ dataDir: dir, processEnv: {} });
		const mcpRes = (await handler.handleJsonRpc({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name: "horon_circuit_status", arguments: {} },
		})) as { result?: { structuredContent?: { dbExists?: boolean; dbError?: string } } };
		expect(mcpRes.result?.structuredContent?.dbExists).toBe(false);
		expect(mcpRes.result?.structuredContent?.dbError).toBeTruthy();
	});

	it("R4-P2-1 & P2-2: non-multiline $ matches before trailing newline like Python re.search, and applyRules preserves updated_at on conflict", () => {
		// P2-1: 非 (?m) search 模式 `$` 匹配串尾及串尾单个 `\n` 之前，`\Z` 仅匹配真串尾，fullMatch 不受影响
		expect(compilePythonRegex("foo$", { ignoreCase: true }).test("foo\n")).toBe(true);
		expect(compilePythonRegex("foo$", { ignoreCase: true }).test("foo")).toBe(true);
		expect(compilePythonRegex("foo$", { ignoreCase: true }).test("foo\n\n")).toBe(false);
		expect(compilePythonRegex("foo$", { ignoreCase: true }).test("foo\nbar")).toBe(false);
		expect(compilePythonRegex("foo\\Z", { ignoreCase: true }).test("foo\n")).toBe(false);
		expect(compilePythonRegex("foo$", { fullMatch: true }).test("foo\n")).toBe(false);

		// P2-2: applyRules 覆盖已有节点时不刷新 updated_at（与上游 rule_sync.py 对齐）
		const dir = makeTempDir();
		const dbPath = join(dir, "rules-updated-at.db");
		applyRules(dbPath, {
			concepts: [[1, "旧名", "sensor", 0, "turn", null, null]],
			sensor_hooks: [],
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		});
		const sentinelTs = "2020-01-01T00:00:00+00:00";
		const db1 = openRulesDatabase(dbPath);
		try {
			db1.prepare("UPDATE concepts SET updated_at = ? WHERE id = 1").run(sentinelTs);
		} finally {
			db1.close();
		}

		applyRules(dbPath, {
			concepts: [[1, "新名", "sensor", 0, "session", null, null]],
			sensor_hooks: [],
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		});
		const db2 = openRulesDatabase(dbPath, { readOnly: true });
		try {
			const row = db2
				.prepare("SELECT name, lifespan, updated_at FROM concepts WHERE id = 1")
				.get() as { name: string; lifespan: string; updated_at: string };
			expect(row.name).toBe("新名");
			expect(row.lifespan).toBe("session");
			expect(row.updated_at).toBe(sentinelTs);
		} finally {
			db2.close();
		}
	});
});
