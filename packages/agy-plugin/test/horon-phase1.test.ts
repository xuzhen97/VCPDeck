import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DEFAULT_HORON_REMOTE_URL,
	loadHoronCredentials,
	maskSecret,
	resolveHoronJevConfig,
	resolveHoronRemote,
	saveHoronCredentials,
	summarizeHoronCredentials,
} from "../src/horon/credentials.js";
import {
	HORON_USER_AGENT,
	HoronRemoteError,
	refreshHoronRules,
	runHoronCli,
	syncRulesIfNeeded,
} from "../src/horon/remote-client.js";
import {
	appendAuditRow,
	applyRules,
	computeRulesVersion,
	type HoronRulesSnapshot,
	isNodeSqliteAvailable,
	openRulesDatabase,
	readLocalRulesVersion,
	readPendingAuditRows,
} from "../src/horon/rules-db.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "vcpdeck-agy-horon-p1-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

/** 与 Python `backend.rule_sync.rules_version` 交叉比对的标准样本。 */
const GOLDEN_PYTHON_RULES: HoronRulesSnapshot = {
	concepts: [
		[1, "传感器A", "sensor", 0, "turn", null, '{"notify":"注意检查"}'],
		[2, "守卫B", "guard", 0, null, "AND", null],
	],
	sensor_hooks: [
		[
			10,
			1,
			"tool_call",
			"run_command",
			"git\\s+push",
			"2026-12-23T00:00:00+00:00",
			"antigravity",
			"是不是要强推？",
			0.75,
		],
	],
	tool_guards: [
		[20, 2, "run_command", "git\\s+push", "2026-12-23T00:00:00+00:00", null],
	],
	compose_members: [[2, 1, 1]],
	inhibitions: [],
	aliases: [["别乱推", 2]],
};

const GOLDEN_PYTHON_RULES_VERSION =
	"5aeeb16125776c379e179126349252c56d105627d3a70bac33f87636c971e1f6";

describe("Horon Phase 1 — credentials", () => {
	it("saves, loads, masks secrets and derives Python-compatible rules.db path", () => {
		const dataDir = makeTempDir();
		expect(loadHoronCredentials(dataDir)).toEqual({
			enabled: false,
			remoteUrl: DEFAULT_HORON_REMOTE_URL,
			remoteKey: "",
			bootPolicy: "skip-persona-tagged",
		});

		const saved = saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://aisoulkeeper.com///",
				remoteKey: "hk_test_secret_1234567890",
				bootPolicy: "circuit-only",
				jevApiKey: "or-jev-secret-key-9999",
			},
			dataDir,
		);
		expect(saved.remoteUrl).toBe("https://aisoulkeeper.com");
		expect(saved.bootPolicy).toBe("circuit-only");

		const resolved = resolveHoronRemote({ dataDir, processEnv: {} });
		expect(resolved).not.toBeNull();
		expect(resolved?.source).toBe("file");
		expect(basename(resolved!.rulesDbPath)).toBe("rules-79cf4b8b09178477.db");
		expect(basename(resolved!.versionPath)).toBe(
			"rules-79cf4b8b09178477.version",
		);

		const summary = summarizeHoronCredentials({ dataDir, processEnv: {} });
		expect(summary.hasRemoteKey).toBe(true);
		expect(summary.remoteKeyMasked).toBe("hk_***7890");
		expect(summary.remoteKeyMasked).not.toContain("secret");
		expect(summary.hasJevApiKey).toBe(true);
		expect(summary.jevApiKeyMasked).toBe("or-***9999");
		expect(maskSecret("short")).toBe("***");
	});

	it("prioritizes environment variables over horon-credentials.json", () => {
		const dataDir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: false,
				remoteUrl: "https://file.example.com",
				remoteKey: "file_key_abcdefg",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);

		expect(resolveHoronRemote({ dataDir, processEnv: {} })).toBeNull();

		const resolved = resolveHoronRemote({
			dataDir,
			processEnv: {
				HORON_REMOTE_URL: "https://env.example.com/",
				HORON_REMOTE_KEY: "env_key_123456789",
			},
		});
		expect(resolved?.source).toBe("env");
		expect(resolved?.url).toBe("https://env.example.com");
		expect(resolved?.key).toBe("env_key_123456789");

		const jev = resolveHoronJevConfig({
			dataDir,
			processEnv: {
				HORON_JEV_API_KEY: "env_jev_key_12345",
				HORON_JEV_MODEL: "custom/decider",
			},
		});
		expect(jev?.source).toBe("env");
		expect(jev?.model).toBe("custom/decider");
	});
});

describe("Horon Phase 1 — rules-db & cross-language hash", () => {
	it("computes rules_version byte-identical to Python backend.rule_sync.rules_version", () => {
		expect(isNodeSqliteAvailable()).toBe(true);
		expect(computeRulesVersion(GOLDEN_PYTHON_RULES)).toBe(
			GOLDEN_PYTHON_RULES_VERSION,
		);

		// 打乱顶层 key 顺序后哈希必须保持一致
		const shuffled = {
			aliases: GOLDEN_PYTHON_RULES.aliases,
			tool_guards: GOLDEN_PYTHON_RULES.tool_guards,
			inhibitions: GOLDEN_PYTHON_RULES.inhibitions,
			concepts: GOLDEN_PYTHON_RULES.concepts,
			compose_members: GOLDEN_PYTHON_RULES.compose_members,
			sensor_hooks: GOLDEN_PYTHON_RULES.sensor_hooks,
		};
		expect(computeRulesVersion(shuffled)).toBe(GOLDEN_PYTHON_RULES_VERSION);
	});

	it("applies rules atomically, preserves local session/audit tables, handles name swap and cascade delete", () => {
		const dataDir = makeTempDir();
		const dbPath = join(dataDir, "horon", "rules-test.db");

		// 1. 首次同步
		applyRules(dbPath, GOLDEN_PYTHON_RULES);

		const db = openRulesDatabase(dbPath);
		const journalMode = db.prepare("PRAGMA journal_mode").get() as {
			journal_mode: string;
		};
		expect(journalMode.journal_mode.toLowerCase()).toBe("wal");

		// 写入本地会话、活跃传感器、CHAIN 进度、待发通知与待上报审计行
		db.prepare(
			"INSERT INTO sessions (session_id, created_at, last_active_at, adapter) VALUES (?, ?, ?, ?)",
		).run("sess-1", "2026-12-23T00:00:00+00:00", "2026-12-23T00:00:00+00:00", "antigravity");
		db.prepare(
			"INSERT INTO session_active_sensors (session_id, concept_id, activated_at) VALUES (?, ?, ?)",
		).run("sess-1", 1, "2026-12-23T00:00:00+00:00");
		db.prepare(
			"INSERT INTO active_chain_instances (chain_concept_id, current_order, session_id) VALUES (?, ?, ?)",
		).run(2, 1, "sess-1");
		db.prepare(
			"INSERT INTO pending_notifications (session_id, message, created_at) VALUES (?, ?, ?)",
		).run("sess-1", "hello", "2026-12-23T00:00:00+00:00");
		db.close();

		appendAuditRow(dbPath, {
			sessionId: "sess-1",
			command: "sensor_hit",
			conceptId: 1,
			conceptName: "传感器A",
			subAction: "tool_call",
		});

		// 2. 再次同步：两节点互换名称（测试不触发 UNIQUE(name) 冲突）
		const swapped: HoronRulesSnapshot = {
			...GOLDEN_PYTHON_RULES,
			concepts: [
				[1, "守卫B", "sensor", 0, "turn", null, '{"notify":"注意检查"}'],
				[2, "传感器A", "guard", 0, null, "AND", null],
			],
		};
		applyRules(dbPath, swapped);

		const db2 = openRulesDatabase(dbPath, { readOnly: true });
		const names = db2
			.prepare("SELECT id, name FROM concepts ORDER BY id ASC")
			.all() as Array<{ id: number; name: string }>;
		expect(names).toEqual([
			{ id: 1, name: "守卫B" },
			{ id: 2, name: "传感器A" },
		]);
		// 本地会话与审计表完整保留
		expect(
			(
				db2
					.prepare("SELECT COUNT(*) AS c FROM session_active_sensors WHERE session_id = 'sess-1'")
					.get() as { c: number }
			).c,
		).toBe(1);
		expect(
			(
				db2
					.prepare("SELECT COUNT(*) AS c FROM pending_notifications WHERE session_id = 'sess-1'")
					.get() as { c: number }
			).c,
		).toBe(1);
		expect(
			(db2.prepare("SELECT COUNT(*) AS c FROM cli_audit_log").get() as { c: number }).c,
		).toBe(1);
		db2.close();

		// 3. 云端删除 concept 2，验证外键级联清理 active_chain_instances，但保留 concept 1 的 session_active_sensors
		const deletedNode2: HoronRulesSnapshot = {
			concepts: [[1, "传感器A", "sensor", 0, "turn", null, null]],
			sensor_hooks: GOLDEN_PYTHON_RULES.sensor_hooks,
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		};
		applyRules(dbPath, deletedNode2);

		const db3 = openRulesDatabase(dbPath, { readOnly: true });
		expect(
			(
				db3
					.prepare("SELECT COUNT(*) AS c FROM active_chain_instances WHERE session_id = 'sess-1'")
					.get() as { c: number }
			).c,
		).toBe(0);
		expect(
			(
				db3
					.prepare("SELECT COUNT(*) AS c FROM session_active_sensors WHERE session_id = 'sess-1'")
					.get() as { c: number }
			).c,
		).toBe(1);
		db3.close();

		// 4. 非法规则触发 CHECK 约束回滚，原数据不受影响
		const invalidSnapshot: HoronRulesSnapshot = {
			concepts: [[1, "坏节点", "plain", 1, null, null, null]], // plain 节点不允许 is_active = 1
			sensor_hooks: [],
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		};
		expect(() => applyRules(dbPath, invalidSnapshot)).toThrow();

		const db4 = openRulesDatabase(dbPath, { readOnly: true });
		const stillIntact = db4
			.prepare("SELECT id, name, role FROM concepts")
			.all() as Array<{ id: number; name: string; role: string }>;
		expect(stillIntact).toEqual([{ id: 1, name: "传感器A", role: "sensor" }]);
		db4.close();
	});
});

describe("Horon Phase 1 — remote-client", () => {
	it("uploads pending audit_rows on /v1/cli and only drops confirmed rows", async () => {
		const dataDir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk_live_secret_987654321",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;
		applyRules(remote.rulesDbPath, GOLDEN_PYTHON_RULES);

		appendAuditRow(remote.rulesDbPath, {
			sessionId: "s-1",
			command: "sensor_hit",
			conceptId: 1,
			conceptName: "传感器A",
			subAction: "tool_call",
		});

		const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
			expect(String(input)).toBe("https://horon.test/v1/cli");
			const headers = init?.headers as Record<string, string>;
			expect(headers.Authorization).toBe("Bearer hk_live_secret_987654321");
			expect(headers["User-Agent"]).toBe(HORON_USER_AGENT);

			const body = JSON.parse(String(init?.body));
			expect(body.args).toEqual(["recent", "5"]);
			expect(body.include_rules_version).toBe(true);
			expect(body.audit_rows).toHaveLength(1);

			// 模拟请求飞行期间本地钩子追加了新审计行
			appendAuditRow(remote.rulesDbPath, {
				sessionId: "s-1",
				command: "guard_hit",
				conceptId: 2,
				conceptName: "守卫B",
				subAction: "pass",
			});

			return new Response(
				JSON.stringify({
					ok: true,
					output: "ok output",
					error: "",
					rules_version: GOLDEN_PYTHON_RULES_VERSION,
					audit_rows_saved: 1,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const res = await runHoronCli(
			remote,
			{ args: ["recent", "5"], sessionId: "s-1" },
			{ fetchImpl: mockFetch },
		);
		expect(res.ok).toBe(true);
		expect(res.output).toBe("ok output");
		expect(res.rulesVersion).toBe(GOLDEN_PYTHON_RULES_VERSION);
		expect(res.auditRowsSaved).toBe(1);

		// 第 1 行已删，飞行期间追加的第 2 行必须保留
		const remaining = readPendingAuditRows(remote.rulesDbPath);
		expect(remaining.rows).toHaveLength(1);
		expect(remaining.rows[0][2]).toBe("guard_hit");
	});

	it("validates rules hash on /v1/rules, skips sync when version matches, and redacts secret on error", async () => {
		const dataDir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk_super_secret_token_xyz",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;

		// 1. 哈希不匹配：拒绝覆盖且不写 .version
		const badFetch = vi.fn(async () =>
			new Response(
				JSON.stringify({
					version: "0000000000000000000000000000000000000000000000000000000000000000",
					rules: GOLDEN_PYTHON_RULES,
				}),
				{ status: 200 },
			),
		) as unknown as typeof fetch;

		await expect(
			refreshHoronRules(remote, { fetchImpl: badFetch }),
		).rejects.toThrow(HoronRemoteError);
		expect(existsSync(remote.versionPath)).toBe(false);

		// 2. 哈希匹配：落盘并写 .version
		const goodFetch = vi.fn(async () =>
			new Response(
				JSON.stringify({
					version: GOLDEN_PYTHON_RULES_VERSION,
					rules: GOLDEN_PYTHON_RULES,
				}),
				{ status: 200 },
			),
		) as unknown as typeof fetch;

		const sync1 = await syncRulesIfNeeded(
			remote,
			GOLDEN_PYTHON_RULES_VERSION,
			{ fetchImpl: goodFetch },
		);
		expect(sync1.synced).toBe(true);
		expect(sync1.conceptCount).toBe(2);
		expect(readLocalRulesVersion(remote.versionPath)).toBe(
			GOLDEN_PYTHON_RULES_VERSION,
		);

		// 3. 版本一致时跳过网络请求
		const sync2 = await syncRulesIfNeeded(
			remote,
			GOLDEN_PYTHON_RULES_VERSION,
			{ fetchImpl: goodFetch },
		);
		expect(sync2.synced).toBe(false);
		expect(goodFetch).toHaveBeenCalledTimes(1);

		// 4. 网络异常报错不泄露明文 key
		const leakFetch = vi.fn(async () => {
			throw new Error("connection failed with hk_super_secret_token_xyz");
		}) as unknown as typeof fetch;

		await expect(
			refreshHoronRules(remote, { fetchImpl: leakFetch }),
		).rejects.toThrow(/\*\*\*/);
		await expect(
			refreshHoronRules(remote, { fetchImpl: leakFetch }),
		).rejects.not.toThrow(/hk_super_secret_token_xyz/);
	});
});
