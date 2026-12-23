import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	resolveHoronRemote,
	saveHoronCredentials,
} from "../src/horon/credentials.js";
import {
	compileTarget,
	drainNotifications,
	HoronEvaluator,
	popPendingNotifications,
	sense,
	syncSession,
} from "../src/horon/evaluator.js";
import {
	applyRules,
	type HoronRulesSnapshot,
	openRulesDatabase,
} from "../src/horon/rules-db.js";
import { runPostToolUse } from "../src/hooks/post-tool-use-hook.js";
import { runPreToolUse } from "../src/hooks/pre-tool-use-hook.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "vcpdeck-agy-horon-p2-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("Horon Phase 2 — pure TS circuit evaluator", () => {
	it("evaluates AND, OR, UNLESS inhibition recovery, rising-edge on_fire, and endTurn/resetSession", () => {
		const dataDir = makeTempDir();
		const dbPath = join(dataDir, "horon", "eval.db");

		const rules: HoronRulesSnapshot = {
			concepts: [
				[1, "传感器A", "sensor", 0, "turn", null, '{"notify":"A点亮"}'],
				[2, "传感器B", "sensor", 0, "session", null, null],
				[3, "抑制源I", "sensor", 0, "turn", null, null],
				[4, "逻辑AND", "logic", 0, null, "AND", '{"notify":"AND通电"}'],
				[5, "逻辑OR", "logic", 0, null, "OR", null],
			],
			sensor_hooks: [],
			tool_guards: [],
			compose_members: [
				[4, 1, 1],
				[4, 2, 2],
				[5, 1, 1],
				[5, 2, 2],
			],
			inhibitions: [[4, 3, "2026-12-23T00:00:00+00:00"]],
			aliases: [["合并门", 4]],
		};
		applyRules(dbPath, rules);

		const db = openRulesDatabase(dbPath);
		try {
			expect(syncSession(db, "sess-eval", "antigravity")).toContain(
				"Horon is ready",
			);
			const ev = new HoronEvaluator(db, "sess-eval");

			// 1. 仅点亮 A：OR=1，AND=0，触发 A 的 on_fire
			const r1 = ev.evaluate({ activatedSensors: [1] });
			expect(r1.firedActions.map((f) => f.concept)).toEqual(["传感器A"]);
			expect(ev.deriveActiveStates().get(5)).toBe(1);
			expect(ev.deriveActiveStates().get(4)).toBe(0);

			// 2. 再点亮 A（无上升沿）：不再触发 on_fire
			const r1Again = ev.evaluate({ activatedSensors: [1] });
			expect(r1Again.firedActions).toHaveLength(0);

			// 3. 点亮 B：AND=1 并触发 AND 的 on_fire
			const r2 = ev.evaluate({ activatedSensors: [2] });
			expect(r2.firedActions.map((f) => f.concept)).toEqual(["逻辑AND"]);
			expect(ev.deriveActiveStates().get(4)).toBe(1);

			// 4. 点亮抑制源 I：AND 被一票否决回 0
			ev.evaluate({ activatedSensors: [3] });
			expect(ev.deriveActiveStates().get(4)).toBe(0);

			// 5. 熄灭抑制源 I：零成本恢复 AND=1
			ev.evaluate({ deactivatedSensors: [3] });
			expect(ev.deriveActiveStates().get(4)).toBe(1);

			// 6. endTurn 只熄灭 turn 传感器 (1)，session 传感器 (2) 保持
			ev.endTurn();
			const afterTurn = ev.deriveActiveStates();
			expect(afterTurn.get(1)).toBe(0);
			expect(afterTurn.get(2)).toBe(1);
			expect(afterTurn.get(4)).toBe(0);
			expect(afterTurn.get(5)).toBe(1);

			// 7. compileTarget 支持别名查询
			const compiled = compileTarget(db, "sess-eval", "合并门");
			expect(compiled?.id).toBe(4);
			expect(compiled?.active).toBe(false);
			expect(compiled?.members.map((m) => [m.name, m.active])).toEqual([
				["传感器A", false],
				["传感器B", true],
			]);

			// 8. resetSession 清空全部临时传感器
			ev.resetSession();
			expect(ev.deriveActiveStates().get(2)).toBe(0);
		} finally {
			db.close();
		}
	});

	it("advances CHAIN NFA strictly in order and fires on terminal transition", () => {
		const dataDir = makeTempDir();
		const dbPath = join(dataDir, "horon", "chain.db");

		const rules: HoronRulesSnapshot = {
			concepts: [
				[1, "步骤1", "sensor", 0, "turn", null, null],
				[2, "步骤2", "sensor", 0, "turn", null, null],
				[3, "顺序链", "logic", 0, null, "CHAIN", '{"notify":"链路完成"}'],
			],
			sensor_hooks: [],
			tool_guards: [],
			compose_members: [
				[3, 1, 1],
				[3, 2, 2],
			],
			inhibitions: [],
			aliases: [],
		};
		applyRules(dbPath, rules);

		const db = openRulesDatabase(dbPath);
		try {
			syncSession(db, "sess-chain", "antigravity");
			const ev = new HoronEvaluator(db, "sess-chain");

			// 先触发步骤 2 不会推进链路
			const outOfOrder = ev.evaluate({ activatedSensors: [2] });
			expect(outOfOrder.firedActions).toHaveLength(0);
			expect(ev.deriveActiveStates().get(3)).toBe(0);

			// 熄灭步骤 2 后按顺序 1 -> 2 推进
			ev.evaluate({ deactivatedSensors: [2] });
			ev.evaluate({ activatedSensors: [1] });
			expect(ev.deriveActiveStates().get(3)).toBe(0);
			expect(compileTarget(db, "sess-chain", 3)?.chainSteps).toEqual([1]);

			const done = ev.evaluate({ activatedSensors: [2] });
			expect(done.firedActions.map((f) => f.concept)).toEqual(["顺序链"]);
			expect(ev.deriveActiveStates().get(3)).toBe(1);
			expect(compileTarget(db, "sess-chain", 3)?.chainSteps).toEqual([2]);
		} finally {
			db.close();
		}
	});
});

describe("Horon Phase 2 — PreToolUse & PostToolUse hooks", () => {
	it("blocks guarded tool locally (<50ms), unlocks after PostToolUse advances prerequisite, and queues notifications", async () => {
		const dataDir = makeTempDir();
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk_phase2_local_only_key",
			},
			dataDir,
		);
		const remote = resolveHoronRemote({ dataDir, processEnv: {} })!;

		const rules: HoronRulesSnapshot = {
			concepts: [
				[10, "已读发布规范", "sensor", 0, "session", null, '{"notify":"规范已读"}'],
				[11, "检测到强推命令", "sensor", 0, "turn", null, '{"notify":"注意正在执行 git push"}'],
				[12, "存在未解冲突", "sensor", 0, "turn", null, null],
				[20, "放行git_push", "guard", 0, null, "CHAIN", null],
			],
			sensor_hooks: [
				[
					100,
					10,
					"tool_result",
					"read_file",
					"RELEASE_CHECKLIST",
					"2026-12-23T00:00:00+00:00",
					"antigravity",
					null,
					null,
				],
				[
					101,
					11,
					"tool_call",
					"run_command",
					"git\\s+push",
					"2026-12-23T00:00:00+00:00",
					"antigravity",
					null,
					null,
				],
			],
			tool_guards: [
				[
					200,
					20,
					"run_command",
					"git\\s+push",
					"2026-12-23T00:00:00+00:00",
					"antigravity",
				],
			],
			compose_members: [[20, 10, 1]],
			inhibitions: [[20, 12, "2026-12-23T00:00:00+00:00"]],
			aliases: [],
		};
		applyRules(remote.rulesDbPath, rules);

		// 1. 未读规范前调用 run_command(git push) -> 必须被拦截且耗时 < 50ms
		const t0 = performance.now();
		const blockedRes = await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-p2",
				toolCall: { name: "run_command", args: { CommandLine: "git push origin main" } },
			},
		});
		const elapsedMs = performance.now() - t0;
		expect(elapsedMs).toBeLessThan(50);
		expect(blockedRes.decision).toBe("deny");
		expect(blockedRes.reason).toContain("【Horon Harness】");
		expect(blockedRes.reason).toContain("放行git_push");
		expect(blockedRes.reason).toContain("已读发布规范");
		expect(blockedRes.reason).toContain("注意正在执行 git push");

		// 2. 调用 read_file 后 PostToolUse 点亮「已读发布规范」
		await runPostToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-p2",
				toolCall: { name: "read_file" },
				result: "Content of RELEASE_CHECKLIST.md",
			},
		});

		// 确认 PostToolUse 把通知写进了 pending_notifications
		const dbCheck = openRulesDatabase(remote.rulesDbPath);
		const queued = drainNotifications(dbCheck, "conv-p2");
		dbCheck.close();
		expect(queued).toContain("规范已读");

		// 3. 再次调用 run_command(git push) -> 放行！
		const passRes = await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-p2",
				toolCall: { name: "run_command", args: { CommandLine: "git push origin main" } },
			},
		});
		expect(passRes.decision).toBe("allow");

		// 4. 点亮抑制源「存在未解冲突」后再次拦截，且提示抑制原因
		const dbInh = openRulesDatabase(remote.rulesDbPath);
		new HoronEvaluator(dbInh, "conv-p2").evaluate({ activatedSensors: [12] });
		dbInh.close();

		const inhBlocked = await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-p2",
				toolCall: { name: "run_command", args: { CommandLine: "git push origin main" } },
			},
		});
		expect(inhBlocked.decision).toBe("deny");
		expect(inhBlocked.reason).toContain("locked by active inhibitor(s): 存在未解冲突");
	});

	it("fails open when Horon is not configured or session is a subagent", async () => {
		const dataDir = makeTempDir();
		const resUnconfigured = await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-empty",
				toolCall: { name: "run_command", args: { CommandLine: "rm -rf /tmp/x" } },
			},
		});
		expect(resUnconfigured).toEqual({ decision: "allow" });

		const resSubagent = await runPreToolUse({
			dataDir,
			processEnv: {},
			hookInput: {
				conversationId: "conv-sub",
				isSubagent: true,
				toolCall: { name: "run_command", args: {} },
			},
		});
		expect(resSubagent).toEqual({ decision: "allow" });

		// sense 对带 jev_question 的规则在 Phase 2 按正则降级点火并写入 pending
		const dbPath = join(dataDir, "horon", "jev-fallback.db");
		applyRules(dbPath, {
			concepts: [[1, "含Jev传感器", "sensor", 0, "turn", null, '{"notify":"Jev降级命中"}']],
			sensor_hooks: [
				[
					1,
					1,
					"user_message",
					null,
					"帮我发帖",
					"2026-12-23T00:00:00+00:00",
					null,
					"用户是不是要求对外发帖？",
					0.6,
				],
			],
			tool_guards: [],
			compose_members: [],
			inhibitions: [],
			aliases: [],
		});
		const db = openRulesDatabase(dbPath);
		syncSession(db, "sess-jev", "antigravity");
		const msgs = sense(db, "sess-jev", {
			eventType: "user_message",
			text: "帮我发帖宣传一下",
		});
		expect(msgs).toHaveLength(1);
		expect(msgs[0]).toContain("Jev降级命中");
		expect(popPendingNotifications(db, "sess-jev")).toEqual([]);
		db.close();
	});
});
