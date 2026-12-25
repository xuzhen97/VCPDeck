import type { DatabaseSync } from "node:sqlite";
import type { ResolvedHoronRemote } from "./credentials.js";
import {
	isNodeSqliteAvailable,
	openRulesDatabase,
	rulesDatabaseExists,
} from "./rules-db.js";
import { STARTER_WROTE_SENSOR } from "./starter-circuits.js";

/** 本地 Horon 概念提示在滑窗去重集合中的键前缀。 */
export const HORON_HINT_KEY_PREFIX = "horon-hint:";

/** 单条命中的本地 Horon 概念索引提示。 */
export interface HoronConceptHintHit {
	id: number;
	name: string;
	score: number;
	matchedTerms: string[];
}

/** 本地 Horon 概念索引召回结果。 */
export interface HoronConceptHintResult {
	hits: HoronConceptHintHit[];
	text: string;
	keys: string[];
}

/** 本地概念匹配可选参数。 */
export interface MatchHoronConceptHintsOptions {
	/** 最多返回的索引条数（默认 3）。 */
	limit?: number;
	/** 命中所需的最低综合得分（默认 6，过滤低质量噪音）。 */
	minScore?: number;
	/** 近期已提示过、本轮需要跳过的概念 ID 集合。 */
	skipIds?: ReadonlySet<number>;
	/** 显式跳过的概念主名集合（小写）。 */
	skipNames?: ReadonlySet<string>;
}

const SYSTEM_META_CONCEPT_NAMES = new Set(["boot", "exit", "persona"]);

const ASCII_STOPWORDS = new Set([
	"the",
	"and",
	"for",
	"with",
	"this",
	"that",
	"from",
	"have",
	"will",
	"not",
	"are",
	"can",
	"how",
	"what",
	"when",
	"where",
	"why",
	"who",
	"use",
	"using",
	"file",
	"files",
	"code",
	"test",
	"tests",
	"true",
	"false",
	"null",
	"undefined",
	"json",
	"http",
	"https",
	"www",
	"com",
	"org",
	"net",
	"src",
	"dist",
	"log",
	"logs",
	"api",
	"app",
	"dev",
	"run",
	"add",
	"set",
	"get",
	"put",
	"new",
	"old",
	"all",
	"one",
	"two",
	"fix",
	"bug",
	"todo",
	"info",
	"warn",
	"error",
	"node",
	"type",
	"name",
	"data",
	"list",
	"item",
	"read",
	"write",
]);

const CJK_STOPWORDS = new Set([
	"我们",
	"你们",
	"他们",
	"自己",
	"主人",
	"用户",
	"这个",
	"那个",
	"这些",
	"那些",
	"什么",
	"怎么",
	"如何",
	"为什么",
	"是否",
	"可以",
	"需要",
	"应该",
	"必须",
	"不要",
	"不能",
	"严禁",
	"进行",
	"一下",
	"时候",
	"如果",
	"但是",
	"不过",
	"而且",
	"并且",
	"因为",
	"所以",
	"虽然",
	"只要",
	"只有",
	"已经",
	"没有",
	"不是",
	"就是",
	"还是",
	"或者",
	"以及",
	"关于",
	"针对",
	"通过",
	"根据",
	"按照",
	"基于",
	"用于",
	"作为",
	"为了",
	"避免",
	"防止",
	"确保",
	"保证",
	"支持",
	"兼容",
	"直接",
	"优先",
	"开始",
	"继续",
	"完成",
	"代码",
	"文件",
	"项目",
	"系统",
	"功能",
	"配置",
	"问题",
	"方法",
	"方案",
	"设计",
	"模块",
	"状态",
	"现状",
	"要点",
	"结论",
	"本地",
	"远程",
	"最新",
	"当前",
	"处理",
	"实现",
	"排查",
	"分析",
	"优化",
	"检查",
	"验证",
	"记录",
	"概念",
	"记忆",
	"工具",
	"规则",
	"电路",
	"修改",
	"更新",
	"开发",
	"测试",
	"构建",
	"发布",
	"安装",
	"重启",
	"查看",
	"读取",
	"写入",
	"创建",
	"删除",
	"管理",
	"同步",
	"切换",
	"默认",
	"核心",
	"相关",
	"对应",
	"所有",
	"其他",
	"主要",
	"具体",
	"实际",
	"正常",
	"自动",
	"手动",
	"使用",
	"操作",
	"执行",
	"调用",
	"运行",
	"打开",
	"关闭",
	"开启",
	"启用",
	"禁用",
	"添加",
	"移除",
	"保留",
	"跳过",
	"过滤",
	"匹配",
	"命中",
	"触发",
	"提醒",
	"拦截",
	"门禁",
	"节点",
	"标签",
	"目录",
	"列表",
	"最近",
	"近期",
	"消息",
	"回复",
	"提示",
	"报错",
	"异常",
	"失败",
	"成功",
	"内容",
	"信息",
	"数据",
	"字段",
	"参数",
	"选项",
	"设置",
	"类型",
	"名称",
	"标题",
	"路径",
	"地址",
	"端口",
	"服务",
	"接口",
	"页面",
	"界面",
	"面板",
	"插件",
	"脚本",
	"命令",
	"窗口",
	"会话",
	"对话",
	"一下",
	"看看",
	"帮我",
	"请问",
	"谢谢",
	"今天",
	"刚才",
	"现在",
	"目前",
	"这里",
	"那里",
]);

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isPureAscii(text: string): boolean {
	return /^[a-z0-9._-]+$/i.test(text);
}

function containsBoundedAscii(haystackLower: string, needleLower: string): boolean {
	if (!needleLower) return false;
	const re = new RegExp(
		`(?<![a-z0-9_])${escapeRegExp(needleLower)}(?![a-z0-9_])`,
		"i",
	);
	return re.test(haystackLower);
}

function extractAsciiTokens(text: string): string[] {
	const matches = text.toLowerCase().match(/[a-z0-9][a-z0-9._-]{2,}/g) ?? [];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of matches) {
		const token = raw.replace(/^[._-]+|[._-]+$/g, "");
		if (token.length < 3) continue;
		if (/^\d+$/.test(token)) continue;
		if (ASCII_STOPWORDS.has(token)) continue;
		if (!seen.has(token)) {
			seen.add(token);
			out.push(token);
		}
	}
	return out;
}

function scoreCjkOverlap(
	conceptName: string,
	queryLower: string,
	matchedTerms: string[],
): number {
	const runs = conceptName.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
	let score = 0;
	const seen = new Set<string>();

	for (const run of runs) {
		let idx = 0;
		while (idx <= run.length - 2) {
			const maxLen = Math.min(8, run.length - idx);
			let matchedLen = 0;
			let matchedPhrase = "";
			for (let len = maxLen; len >= 2; len--) {
				const sub = run.slice(idx, idx + len);
				if (queryLower.includes(sub)) {
					matchedLen = len;
					matchedPhrase = sub;
					break;
				}
			}
			if (matchedLen >= 2) {
				idx += matchedLen;
				if (CJK_STOPWORDS.has(matchedPhrase) || seen.has(matchedPhrase)) {
					continue;
				}
				seen.add(matchedPhrase);
				matchedTerms.push(matchedPhrase);
				if (matchedLen >= 4) {
					score += 6;
				} else if (matchedLen === 3) {
					score += 4;
				} else {
					score += 2;
				}
			} else {
				idx += 1;
			}
		}
	}
	return score;
}

/** 从近期滑窗去重键集合中解析已提示过的 Horon 概念 ID。 */
export function parseSkippedHoronHintIds(
	skipKeys: ReadonlySet<string>,
): Set<number> {
	const ids = new Set<number>();
	for (const key of skipKeys) {
		if (!key.startsWith(HORON_HINT_KEY_PREFIX)) continue;
		const parsed = Number(key.slice(HORON_HINT_KEY_PREFIX.length));
		if (Number.isSafeInteger(parsed) && parsed > 0) {
			ids.add(parsed);
		}
	}
	return ids;
}

/**
 * 纯本地零网络查询 `rules.db` 中的 `plain` 概念名与 `aliases`，返回高置信度 Top-K 轻量概念索引提示。
 *
 * 注意：上游 `GET /v1/rules` 仅同步 `concepts.id/name` 与 `aliases`（不含 `when_to_read` 与 `content`），
 * 因此本函数采用高阈值实体/词组评分并配合调用方 5 轮滑窗去重，避免低质量关键词噪音。
 */
export function matchLocalHoronConceptHints(
	db: DatabaseSync,
	query: string,
	options: MatchHoronConceptHintsOptions = {},
): HoronConceptHintResult {
	const trimmed = (query || "").trim();
	if (trimmed.length < 2 || trimmed.startsWith("/")) {
		return { hits: [], text: "", keys: [] };
	}

	const limit = Math.max(1, Math.min(5, Math.trunc(options.limit ?? 3)));
	const minScore =
		typeof options.minScore === "number" && Number.isFinite(options.minScore)
			? options.minScore
			: 6;
	const skipIds = options.skipIds ?? new Set<number>();
	const skipNames = options.skipNames ?? new Set<string>();
	const queryLower = trimmed.toLowerCase();

	let conceptRows: Array<{ id: number; name: string }>;
	let aliasRows: Array<{ alias: string; concept_id: number }>;
	try {
		conceptRows = db
			.prepare(
				"SELECT id, name FROM concepts WHERE role = 'plain' ORDER BY id DESC",
			)
			.all() as Array<{ id: number; name: string }>;
		aliasRows = db
			.prepare("SELECT alias, concept_id FROM aliases")
			.all() as Array<{ alias: string; concept_id: number }>;
	} catch {
		return { hits: [], text: "", keys: [] };
	}

	if (conceptRows.length === 0) {
		return { hits: [], text: "", keys: [] };
	}

	const aliasesByConceptId = new Map<number, string[]>();
	for (const row of aliasRows) {
		const id = Number(row.concept_id);
		const alias = typeof row.alias === "string" ? row.alias.trim() : "";
		if (!Number.isSafeInteger(id) || alias.length < 2) continue;
		const list = aliasesByConceptId.get(id) ?? [];
		list.push(alias);
		aliasesByConceptId.set(id, list);
	}

	const candidates: HoronConceptHintHit[] = [];

	for (const row of conceptRows) {
		const id = Number(row.id);
		const name = typeof row.name === "string" ? row.name.trim() : "";
		if (!Number.isSafeInteger(id) || !name) continue;
		if (skipIds.has(id)) continue;
		const nameLower = name.toLowerCase();
		if (
			SYSTEM_META_CONCEPT_NAMES.has(nameLower) ||
			skipNames.has(nameLower) ||
			name.includes("[已删除]")
		) {
			continue;
		}

		let score = 0;
		const matchedTerms: string[] = [];

		// 1. 别名精确命中（最高权重）
		const aliases = aliasesByConceptId.get(id) ?? [];
		for (const alias of aliases) {
			const aliasLower = alias.toLowerCase();
			if (ASCII_STOPWORDS.has(aliasLower) || CJK_STOPWORDS.has(aliasLower)) {
				continue;
			}
			const hit = isPureAscii(aliasLower)
				? containsBoundedAscii(queryLower, aliasLower)
				: queryLower.includes(aliasLower);
			if (hit) {
				score += 10;
				matchedTerms.push(alias);
			}
		}

		// 2. 概念主名中的英文/数字标识符命中（项目名、命令名、技术专名等）
		const nameAsciiTokens = extractAsciiTokens(name);
		for (const token of nameAsciiTokens) {
			if (containsBoundedAscii(queryLower, token)) {
				score += token.length >= 5 ? 8 : 6;
				matchedTerms.push(token);
			}
		}

		// 3. 概念主名中的中文特征词组命中（贪心无重叠，过滤高频泛词）
		score += scoreCjkOverlap(name, queryLower, matchedTerms);

		if (score >= minScore) {
			candidates.push({ id, name, score, matchedTerms });
		}
	}

	candidates.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return b.id - a.id;
	});

	const hits = candidates.slice(0, limit);
	if (hits.length === 0) {
		return { hits: [], text: "", keys: [] };
	}

	const lines = [
		'[horon-concept-hints] 本地规则库命中以下可能相关的 Horon 概念（仅索引，需详情请调用 horon_cli(args=["read_concept", "<ID>"])）：',
		...hits.map((h) => `- [${h.id}] ${h.name}`),
	];

	return {
		hits,
		text: lines.join("\n"),
		keys: hits.map((h) => `${HORON_HINT_KEY_PREFIX}${h.id}`),
	};
}

/**
 * 构造「VCP 日记写入成功后」的温和 Horon 活事实同步提示（不触发 `force_continue`）：
 * - Horon 未启用时返回 `null`；
 * - VCP 会话且 `bootPolicy === "circuit-only"` 时尊重「仅电路门禁」策略，返回 `null`；
 * - 若本地 `rules.db` 显示本回合已点亮 `本回合已调用记忆写入工具` 传感器，说明模型已同步过 Horon，返回 `null`。
 */
export function buildVcpDiaryHoronSyncHint(options: {
	horonRemote: ResolvedHoronRemote | null;
	sessionId?: string | null;
	isVcpSession?: boolean;
}): string | null {
	const { horonRemote, sessionId, isVcpSession = true } = options;
	if (!horonRemote) return null;
	if (isVcpSession && horonRemote.bootPolicy === "circuit-only") {
		return null;
	}

	const sid = (sessionId || "").trim();
	if (
		sid &&
		isNodeSqliteAvailable() &&
		rulesDatabaseExists(horonRemote.rulesDbPath)
	) {
		let db: ReturnType<typeof openRulesDatabase> | null = null;
		try {
			db = openRulesDatabase(horonRemote.rulesDbPath, {
				readOnly: true,
				busyTimeoutMs: 400,
			});
			const row = db
				.prepare(
					"SELECT 1 AS hit FROM session_active_sensors sas " +
						"JOIN concepts c ON c.id = sas.concept_id " +
						"WHERE sas.session_id = ? AND c.name = ? LIMIT 1",
				)
				.get(sid, STARTER_WROTE_SENSOR) as { hit?: number } | undefined;
			if (row?.hit === 1) {
				return null;
			}
		} catch {
			/* 只读探测异常时降级展示温和提示，不阻断日记回执 */
		} finally {
			db?.close();
		}
	}

	return "本次日记已归档至 VCP 时间轴；若包含新的客观现状、架构约束或踩坑结论，请顺手用 horon_cli 同步刷新对应 Horon 活概念。";
}
