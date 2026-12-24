import type { ResolvedHoronRemote } from "./credentials.js";
import { markHoronLoginCacheStale } from "./login-cache.js";
import {
	type HoronRemoteClientOptions,
	refreshHoronRules,
	runHoronCli,
} from "./remote-client.js";
import { isNodeSqliteAvailable } from "./rules-db.js";

/** 种子电路节点名常量（幂等判重依据）。 */
export const STARTER_PROMISED_SENSOR = "模型口头承诺记住或下次注意";
export const STARTER_WROTE_SENSOR = "本回合已调用记忆写入工具";
export const STARTER_WROTE_DIARY_SENSOR = "本回合已调用VCP日记写入工具";
export const STARTER_FORGOT_WRITE_LOGIC = "说了记住但没调用写入工具";

/** `horon_cli` 写入命令匹配正则（精确锚定 `args[0]` 与 `batchText` 行首，JSON 转义感知防截断并兼容 `\\t`）。 */
export const STARTER_HORON_WRITE_PATTERN =
	"\"args\"\\s*:\\s*\\[\\s*\"(?:create_concept|update|set|add|delete|place|cut|create_tag|delete_tag)\"|\"batchText\"\\s*:\\s*\"(?:(?:[^\"\\\\]|\\\\.)*?\\\\n)?(?:\\s|\\\\t)*(?:create_concept|update|set|add|delete|place|cut|create_tag|delete_tag)(?:\\s|\\\\t|\\\\n|\\\\r|\")";

/** 种子电路一键装配结果。 */
export interface StarterCircuitInstallResult {
	created: string[];
	skipped: string[];
	rulesVersion: string | null;
	conceptCount?: number;
}

/** 从 `list_concepts` 文本输出中提取已存在的概念主名与角色映射。 */
export function parseListedConcepts(output: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const rawLine of (output || "").split(/\r?\n/)) {
		const line = rawLine.trim();
		const m =
			/^\[\d+\]\s+(.+?)\s+\((plain|sensor|logic|guard)(?:,\s*(?:ON|OFF|PASS|BLOCKED))?\)/.exec(
				line,
			);
		if (m && m[1]?.trim() && m[2]) {
			map.set(m[1].trim(), m[2]);
		}
	}
	return map;
}

/** 从 `list_concepts` 文本输出中提取已存在的概念主名集合。 */
export function parseListedConceptNames(output: string): Set<string> {
	return new Set(parseListedConcepts(output).keys());
}

async function execRequiredCli(
	remote: ResolvedHoronRemote,
	args: string[],
	sessionId: string,
	options: HoronRemoteClientOptions,
): Promise<string> {
	const res = await runHoronCli(remote, { args, sessionId }, options);
	if (!res.ok) {
		throw new Error(
			`Horon CLI '${args.slice(0, 3).join(" ")}' failed: ${res.error || res.output || "unknown error"}`,
		);
	}
	return res.output;
}

/**
 * 幂等装配 Horon 经典自检种子电路（「说了记住但没调用写入工具」`A UNLESS B`）：
 * - 已存在的同名节点直接跳过，绝不覆盖用户手动调优过的规则；
 * - 装配后立即刷新本地 `rules.db` 并标记 `login` 缓存过期。
 */
export async function installHoronStarterCircuits(
	remote: ResolvedHoronRemote,
	sessionId: string,
	options: HoronRemoteClientOptions = {},
): Promise<StarterCircuitInstallResult> {
	const listOutput = await execRequiredCli(
		remote,
		["list_concepts"],
		sessionId,
		options,
	);
	const existing = parseListedConcepts(listOutput);

	// 预先校验同名节点角色，避免走到第 3 步连线时才报错留下半成品
	const expectedRoles: Array<[string, string]> = [
		[STARTER_PROMISED_SENSOR, "sensor"],
		[STARTER_WROTE_SENSOR, "sensor"],
		[STARTER_WROTE_DIARY_SENSOR, "sensor"],
		[STARTER_FORGOT_WRITE_LOGIC, "logic"],
	];
	for (const [nodeName, expectedRole] of expectedRoles) {
		const actualRole = existing.get(nodeName);
		if (actualRole && actualRole !== expectedRole) {
			throw new Error(
				`种子电路节点「${nodeName}」已被同名但角色为 ${actualRole} 的节点占用（需要 ${expectedRole}），请先改名或删除该旧节点后再装配。`,
			);
		}
	}

	const created: string[] = [];
	const skipped: string[] = [];

	// 1. 传感器 A：模型回复中口头承诺记住或下次注意
	if (existing.has(STARTER_PROMISED_SENSOR)) {
		skipped.push(STARTER_PROMISED_SENSOR);
	} else {
		await execRequiredCli(
			remote,
			[
				"create_concept",
				STARTER_PROMISED_SENSOR,
				"--role",
				"sensor",
				"--lifespan",
				"turn",
				"--when-to-read",
				"排查为什么模型在回复里口头承诺记住却被抓包提醒时",
				"--content",
				"当模型本回合回复中出现“记下了 / 我记住了 / 下次一定注意 / 已记入记忆”等口头承诺句式时点亮（turn 生命周期，回合结束自动归零）。",
			],
			sessionId,
			options,
		);
		await execRequiredCli(
			remote,
			[
				"set",
				STARTER_PROMISED_SENSOR,
				"sensor_hook",
				"model_message",
				"--match-pattern",
				"我?(?:已经?)?记下(?:了|来)|我记住了|下次(?:一定)?注意|以后(?:一定)?注意|已记入记忆",
				"--jev",
				"AI 是不是在向用户做出「我已经记下了 / 下次一定注意」这类自身承诺，而不是在转述规则、讨论代码、提问或建议用户自己记下来？",
				"--jev-threshold",
				"0.6",
			],
			sessionId,
			options,
		);
		created.push(STARTER_PROMISED_SENSOR);
	}

	// 2a. 传感器 B1：本回合已调用 Horon 写入命令
	if (existing.has(STARTER_WROTE_SENSOR)) {
		skipped.push(STARTER_WROTE_SENSOR);
	} else {
		await execRequiredCli(
			remote,
			[
				"create_concept",
				STARTER_WROTE_SENSOR,
				"--role",
				"sensor",
				"--lifespan",
				"turn",
				"--when-to-read",
				"核对本回合是否实际调用过 Horon 写入命令时",
				"--content",
				"本回合调用 horon_cli 执行写入子命令（create_concept/update/set/add/delete/place/cut/create_tag/delete_tag 或行首含写命令的 batch）时点亮，用于抑制“说了记住但没写入”告警。",
			],
			sessionId,
			options,
		);
		await execRequiredCli(
			remote,
			[
				"set",
				STARTER_WROTE_SENSOR,
				"sensor_hook",
				"tool_call",
				"--tool",
				"mcp__vcpdeck-studio(?:_vcpdeck-studio)?__horon_cli",
				"--match-pattern",
				STARTER_HORON_WRITE_PATTERN,
			],
			sessionId,
			options,
		);
		created.push(STARTER_WROTE_SENSOR);
	}

	// 2b. 传感器 B2：本回合已调用 VCP 日记写入工具（独立传感器，免除参数猜测，兼容省略可选字段）
	if (existing.has(STARTER_WROTE_DIARY_SENSOR)) {
		skipped.push(STARTER_WROTE_DIARY_SENSOR);
	} else {
		await execRequiredCli(
			remote,
			[
				"create_concept",
				STARTER_WROTE_DIARY_SENSOR,
				"--role",
				"sensor",
				"--lifespan",
				"turn",
				"--when-to-read",
				"核对本回合是否实际调用过 VCP 日记写入工具时",
				"--content",
				"本回合调用 vcp_diary_write（无论 Lazy call_mcp_tool 或 Eager 直调、无论是否省略可选字段）时点亮，用于抑制“说了记住但没写入”告警。",
			],
			sessionId,
			options,
		);
		await execRequiredCli(
			remote,
			[
				"set",
				STARTER_WROTE_DIARY_SENSOR,
				"sensor_hook",
				"tool_call",
				"--tool",
				"mcp__vcpdeck-studio(?:_vcpdeck-studio)?__vcp_diary_write",
				"--match-pattern",
				".",
			],
			sessionId,
			options,
		);
		created.push(STARTER_WROTE_DIARY_SENSOR);
	}

	// 3. 逻辑节点 C：A UNLESS (B1, B2)（PostInvocation 抓包提醒）
	if (existing.has(STARTER_FORGOT_WRITE_LOGIC)) {
		skipped.push(STARTER_FORGOT_WRITE_LOGIC);
		// 上游 `add ... inhibition ...` 天生幂等（已存在直接返回 Success），
		// 无论 B2 是本次新建还是上次升级中途失败遗留，均确保 VCP 日记抑制边已连通
		await execRequiredCli(
			remote,
			[
				"add",
				STARTER_WROTE_DIARY_SENSOR,
				"inhibition",
				STARTER_FORGOT_WRITE_LOGIC,
			],
			sessionId,
			options,
		);
	} else {
		await execRequiredCli(
			remote,
			[
				"create_concept",
				STARTER_FORGOT_WRITE_LOGIC,
				"--role",
				"logic",
				"--activation-rule",
				STARTER_PROMISED_SENSOR,
				"--when-to-read",
				"模型口头承诺记住或下次注意但本回合未调用任何记忆写入工具时",
				"--content",
				"核心自检反射电路（A UNLESS B1/B2）：模型口头承诺记下了但本回合既未写 Horon 概念也未写 VCP 日记时通电发火，促使当场补写或升级为膝跳反射电路。",
			],
			sessionId,
			options,
		);
		await execRequiredCli(
			remote,
			[
				"add",
				STARTER_WROTE_SENSOR,
				"inhibition",
				STARTER_FORGOT_WRITE_LOGIC,
			],
			sessionId,
			options,
		);
		await execRequiredCli(
			remote,
			[
				"add",
				STARTER_WROTE_DIARY_SENSOR,
				"inhibition",
				STARTER_FORGOT_WRITE_LOGIC,
			],
			sessionId,
			options,
		);
		await execRequiredCli(
			remote,
			[
				"set",
				STARTER_FORGOT_WRITE_LOGIC,
				"on_fire",
				JSON.stringify({
					notify:
						"你本回合口头承诺“记下了/下次注意”，但尚未调用 horon_cli 或 vcp_diary_write 落盘。请立即补写：活事实与情境做法写进 Horon，靠自觉记不住的规矩直接搭成 sensor/guard 电路，阶段排障战报写进 VCP 日记。",
				}),
			],
			sessionId,
			options,
		);
		created.push(STARTER_FORGOT_WRITE_LOGIC);
	}

	if (created.length > 0) {
		markHoronLoginCacheStale(remote.loginCachePath);
	}

	let rulesVersion: string | null = null;
	let conceptCount: number | undefined;
	if (isNodeSqliteAvailable()) {
		const syncRes = await refreshHoronRules(remote, options);
		rulesVersion = syncRes.version;
		conceptCount = syncRes.conceptCount;
	}

	return {
		created,
		skipped,
		rulesVersion,
		conceptCount,
	};
}
