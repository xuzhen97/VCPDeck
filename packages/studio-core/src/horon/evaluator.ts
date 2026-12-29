import type { DatabaseSync } from "node:sqlite";
import type { ResolvedHoronJevConfig } from "./credentials.js";
import { askJev, type JevChoiceQuestion } from "./jev-client.js";
import { formatHoronUtcNow } from "./rules-db.js";

/** Horon Harness 广播信头（与上游 `backend/harness/core.py` 对齐）。 */
export const HARNESS_PREFIX = "【Horon Harness】";

/** 审计日志事件名（对齐上游 `backend/hook_hits.py`）。 */
export const AUDIT_CMD_JEV_CHECK = "jev_check";
export const AUDIT_CMD_SENSOR_MATCH = "sensor_match";
export const AUDIT_CMD_SENSOR_HIT = "sensor_hit";
export const AUDIT_CMD_GUARD_HIT = "guard_hit";

const PREV_MESSAGE_MAX_CHARS = 1500;
const JEV_CHOICES = { yes: "是", no: "不是" } as const;

/** `concepts` 表参与求值的核心元数据行。 */
export interface ConceptRow {
	id: number;
	name: string;
	role: "plain" | "sensor" | "logic" | "guard";
	is_active: number;
	lifespan: "turn" | "session" | "permanent" | null;
	activation_type: "CHAIN" | "AND" | "OR" | null;
	on_fire: string | null;
}

/** 单次拓扑求值产生的发火动作。 */
export interface FiredAction {
	concept: string;
	conceptId: number;
	action: unknown;
}

/** 单次拓扑求值返回结果。 */
export interface EvaluationResult {
	activeChanged: Record<string, number>;
	firedActions: FiredAction[];
}

/** 守卫门禁求值结果。 */
export interface GuardEvaluationResult {
	allowed: boolean;
	denyReason: string | null;
	firedMessages: string[];
}

/** 感知事件输入。 */
export interface SenseEventInput {
	eventType: "user_message" | "model_message" | "tool_call" | "tool_result";
	text: string;
	toolName?: string | null;
	/** 可选：原始工具参数，用于对 Antigravity `call_mcp_tool` 派生跨宿主标准 MCP 工具名。 */
	toolArgs?: unknown;
}

/** 节点逆向诊断信息（供侧栏 UI 或 MCP 排查电路状态）。 */
export interface CompiledNodeState {
	id: number;
	name: string;
	role: ConceptRow["role"];
	activationType: ConceptRow["activation_type"];
	lifespan: ConceptRow["lifespan"];
	active: boolean;
	members: Array<{
		id: number;
		name: string;
		role: ConceptRow["role"];
		orderIndex: number;
		active: boolean;
	}>;
	inhibitors: Array<{
		id: number;
		name: string;
		role: ConceptRow["role"];
		lifespan: ConceptRow["lifespan"];
		active: boolean;
	}>;
	chainSteps: number[];
}

interface GraphSnapshot {
	conceptMap: Map<number, ConceptRow>;
	allIds: number[];
	parentMembers: Map<number, Array<[number, number]>>;
	memberParents: Map<number, Array<[number, number]>>;
	targetInhibitors: Map<number, number[]>;
	adj: Map<number, number[]>;
	inDegree: Map<number, number>;
}

const INHIBITOR_LIFESPAN_TEXT: Record<string, string> = {
	turn: "turn sensor, stays on until this turn ends",
	session: "session sensor, stays on until the session resets",
	permanent: "permanent sensor, does not clear on its own",
};

/** 解析节点的 `on_fire` 字段（优先 JSON，失败回退原始字符串）。 */
export function parseOnFireAction(actionStr: string | null): unknown {
	if (!actionStr) return null;
	try {
		return JSON.parse(actionStr);
	} catch {
		return actionStr;
	}
}

/** 解析 `sensor_hooks.jev_question`（兼容单题纯文本或 JSON 字符串数组）。 */
export function parseJevQuestions(raw: string | null): string[] {
	if (!raw || !raw.trim()) return [];
	const trimmed = raw.trim();
	if (trimmed.startsWith("[")) {
		try {
			const parsed = JSON.parse(trimmed);
			if (Array.isArray(parsed)) {
				return parsed
					.filter((item): item is string => typeof item === "string")
					.map((s) => s.trim())
					.filter(Boolean);
			}
		} catch {
			/* 回退为单题 */
		}
	}
	return [trimmed];
}

/** 将一条或多条提醒统一包装为带 `【Horon Harness】` 信头的广播文本。 */
export function wrapHarnessMessage(items: string[]): string {
	if (!items || items.length === 0) return "";
	const lines: string[] = [];
	for (const item of items) {
		for (const rawLine of String(item).split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line) continue;
			lines.push(line.startsWith("- ") ? line : `- ${line}`);
		}
	}
	if (lines.length === 0) return "";
	return `${HARNESS_PREFIX}\n${lines.join("\n")}`;
}

/**
 * 扫描正则文本（跳过转义对与 `[...]` 字符类）：
 * - 仅在字符类外部将 Python 整串锚点 `\A` / `\Z` 替换为 `^` / `$`；
 * - 若字符类内部出现 `\A` / `\Z`（Python `re.error: bad escape`），立即抛 `SyntaxError` 以触发 Fail-Closed；
 * - 若同时启用多行标志 `m` 且外部出现 `\A` / `\Z`，抛 `SyntaxError` 防止静默退化为行首/行尾匹配。
 */
function rewritePythonAnchors(
	body: string,
	hasMultilineFlag: boolean,
	isFullMatch: boolean,
): { pattern: string; hasLineAnchor: boolean } {
	let out = "";
	let inCharClass = false;
	let hasLineAnchor = false;

	for (let i = 0; i < body.length; i++) {
		const ch = body[i];
		if (ch === "\\") {
			if (i + 1 >= body.length) {
				out += ch;
				break;
			}
			const next = body[i + 1];
			if (next === "A" || next === "Z") {
				if (inCharClass) {
					throw new SyntaxError(`bad escape \\${next} inside character class`);
				}
				if (hasMultilineFlag) {
					throw new SyntaxError(
						`\\${next} anchor combined with (?m) is not representable without line-anchor ambiguity`,
					);
				}
				out += next === "A" ? "^" : "$";
				i++;
				continue;
			}
			out += ch + next;
			i++;
			continue;
		}
		if (ch === "[" && !inCharClass) {
			inCharClass = true;
			out += ch;
			// 处理字符类开头的 `[^...]` 或 `[]...]`：Python 视紧跟 `[` / `[^` 的 `]` 为字面字符，
			// 必须转义为 `\]`，否则 JS RegExp 会把它当作立即闭合的空字符类 `[]` / `[^]`。
			if (i + 1 < body.length && body[i + 1] === "^") {
				out += "^";
				i++;
			}
			if (i + 1 < body.length && body[i + 1] === "]") {
				out += "\\]";
				i++;
			}
			continue;
		}
		if (ch === "]" && inCharClass) {
			inCharClass = false;
			out += ch;
			continue;
		}
		if (!inCharClass && (ch === "^" || ch === "$")) {
			hasLineAnchor = true;
			// Python re.search（非 (?m) 模式）的 `$` 既匹配串尾也匹配串尾单个 `\n` 之前，
			// 而 JS RegExp 非 `m` 模式的 `$` 等同 Python `\Z`；非 fullMatch 时转译为 `(?=\n?$)` 对齐。
			if (ch === "$" && !hasMultilineFlag && !isFullMatch) {
				out += "(?=\\n?$)";
				continue;
			}
		}
		out += ch;
	}

	if (inCharClass) {
		throw new SyntaxError("unterminated character set");
	}

	return { pattern: out, hasLineAnchor };
}

/**
 * 将 Python `re` 风格的正则（支持前置内联标志 `(?i)` / `(?m)` / `(?s)` 及 `\A` / `\Z` 锚点）
 * 编译为等价的 JavaScript `RegExp`。
 */
export function compilePythonRegex(
	pattern: string,
	options: { fullMatch?: boolean; ignoreCase?: boolean } = {},
): RegExp {
	let body = pattern;
	const flagSet = new Set<string>();
	if (options.ignoreCase) flagSet.add("i");

	// 剥离前置 Python 全局内联标志，如 (?i)、(?s)、(?im)、(?i)(?s)
	let inlineMatch = /^\(\?([aiLmsux]+)\)/.exec(body);
	while (inlineMatch) {
		const rawFlags = inlineMatch[1];
		if (rawFlags.includes("i")) flagSet.add("i");
		if (rawFlags.includes("m")) flagSet.add("m");
		if (rawFlags.includes("s")) flagSet.add("s");
		// Python 'a' / 'u' 在 JS 默认 Unicode 匹配下无独立标志；'x' 暂不支持（若含 x 仍交由 RegExp 报语法错或保持原样）
		if (rawFlags.includes("x")) {
			break;
		}
		body = body.slice(inlineMatch[0].length);
		inlineMatch = /^\(\?([aiLmsux]+)\)/.exec(body);
	}

	const rewritten = rewritePythonAnchors(
		body,
		flagSet.has("m"),
		Boolean(options.fullMatch),
	);
	body = rewritten.pattern;

	if (options.fullMatch && flagSet.has("m")) {
		// Python re.fullmatch 始终锚定整个字符串起止，不受 (?m) 影响：
		// 若正则体本身不含行锚点 ^/$，直接去掉 m 标志即可用 ^...$ 精确整串匹配；
		// 若含行锚点 ^/$，用 sticky (y) 锁死起点为 0，并用 (?![\s\S]) 作为不受 m 影响的整串尾锚，
		// 强制引擎对多分支（如 (?m)(?:^a|^ab)）与惰性量词（如 (?m)^a+?）完整回溯到串尾。
		if (!rewritten.hasLineAnchor) {
			flagSet.delete("m");
			return new RegExp(`^(?:${body})$`, [...flagSet].join(""));
		}
		flagSet.add("y");
		return new RegExp(`(?:${body})(?![\\s\\S])`, [...flagSet].join(""));
	}

	const finalPattern = options.fullMatch ? `^(?:${body})$` : body;
	return new RegExp(finalPattern, [...flagSet].join(""));
}

const STUDIO_BARE_TOOL_NAMES = new Set([
	"horon_cli",
	"horon_circuit_status",
	"vcp_open_agents_panel",
	"vcp_agents",
	"vcp_memory_search",
	"vcp_diary_write",
	"vcp_onering_read",
	"vcp_onering_sync",
	"vcp_topics",
	"mcp_list_catalog",
	"mcp_search_tools",
	"mcp_describe_tools",
	"mcp_call_tool",
]);

const DSH_VD_GATEWAY_TOOL_ALIASES: Readonly<Record<string, string>> = {
	vd_mcp_list_catalog: "mcp_list_catalog",
	vd_mcp_search_tools: "mcp_search_tools",
	vd_mcp_describe_tools: "mcp_describe_tools",
	vd_mcp_call_tool: "mcp_call_tool",
};

function addStudioMcpCandidates(
	candidates: Set<string>,
	innerTool: string,
): void {
	candidates.add(`mcp__vcpdeck-studio__${innerTool}`);
	candidates.add(`mcp__vcpdeck-studio_vcpdeck-studio__${innerTool}`);
}

/**
 * 为宿主工具名派生匹配候选集：
 * - 始终保留原始 `toolName`；
 * - 若为 Antigravity Lazy MCP 包装调用 `call_mcp_tool`（入参含 `ServerName` / `ToolName`），
 *   额外派生跨宿主标准名 `mcp__<ServerName>__<ToolName>`（及去重双段插件前缀短名，如 `mcp__vcpdeck-studio__horon_cli`）；
 * - 若为 Eager MCP 单下划线形式 `mcp_<server>_<tool>`，额外派生 `mcp__<server>__<tool>`；
 * - 若为 DSH 原生注册的 Studio 裸工具名（如 `horon_cli`、`horon`、`vcp_diary_write`、`mcp_*`、`pf_*`），
 *   额外派生 `mcp__vcpdeck-studio__<tool>` 与 `mcp__vcpdeck-studio_vcpdeck-studio__<tool>`（`horon` 同时派生 `horon_cli`），
 *   确保同一套云端规则在 AGY 与 DSH 双端一致匹配。
 */
export function resolveToolNameCandidates(
	toolName: string | null | undefined,
	toolArgs?: unknown,
): string[] {
	const primary = (toolName ?? "").trim();
	if (!primary) return [];
	const candidates = new Set<string>([primary]);

	if (primary === "call_mcp_tool") {
		let obj: Record<string, unknown> | null = null;
		if (typeof toolArgs === "string") {
			try {
				const parsed = JSON.parse(toolArgs);
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
					obj = parsed as Record<string, unknown>;
				}
			} catch {
				obj = null;
			}
		} else if (
			toolArgs &&
			typeof toolArgs === "object" &&
			!Array.isArray(toolArgs)
		) {
			obj = toolArgs as Record<string, unknown>;
		}
		if (obj) {
			const server = String(
				obj.ServerName ?? obj.serverName ?? obj.server ?? "",
			).trim();
			const innerTool = String(
				obj.ToolName ?? obj.toolName ?? obj.tool ?? "",
			).trim();
			if (server && innerTool) {
				candidates.add(`mcp__${server}__${innerTool}`);
				const parts = server.split("_").filter(Boolean);
				if (parts.length === 2 && parts[0] === parts[1]) {
					candidates.add(`mcp__${parts[0]}__${innerTool}`);
				}
			}
		}
	} else if (primary === "horon") {
		candidates.add("horon_cli");
		addStudioMcpCandidates(candidates, "horon_cli");
		addStudioMcpCandidates(candidates, "horon");
	} else if (primary in DSH_VD_GATEWAY_TOOL_ALIASES) {
		const canonical = DSH_VD_GATEWAY_TOOL_ALIASES[primary];
		candidates.add(canonical);
		addStudioMcpCandidates(candidates, canonical);
		addStudioMcpCandidates(candidates, primary);
	} else if (STUDIO_BARE_TOOL_NAMES.has(primary) || primary.startsWith("pf_")) {
		addStudioMcpCandidates(candidates, primary);
	} else if (primary.startsWith("mcp_") && !primary.startsWith("mcp__")) {
		const rest = primary.slice(4);
		// Antigravity 插件 Eager 工具名形如 mcp_<plugin>_<plugin>_<tool>（如 mcp_vcpdeck-studio_vcpdeck-studio_horon_cli）
		const dupPluginMatch = /^([^_]+)_\1_(.+)$/.exec(rest);
		if (dupPluginMatch) {
			const [, pluginName, innerTool] = dupPluginMatch;
			candidates.add(`mcp__${pluginName}_${pluginName}__${innerTool}`);
			candidates.add(`mcp__${pluginName}__${innerTool}`);
		}
		// 无论是否匹配双段插件前缀，均保留按首个 `_` 切分的单段标准名（如 mcp_git_git_push -> mcp__git__git_push）
		const sepIdx = rest.indexOf("_");
		if (sepIdx > 0 && sepIdx < rest.length - 1) {
			const server = rest.slice(0, sepIdx);
			const innerTool = rest.slice(sepIdx + 1);
			candidates.add(`mcp__${server}__${innerTool}`);
		}
	}

	return [...candidates];
}

function matchesAnyToolCandidate(
	toolPattern: string,
	candidates: string[],
): boolean {
	if (candidates.length === 0) {
		return fullMatchRegex(toolPattern, "");
	}
	return candidates.some((cand) => fullMatchRegex(toolPattern, cand));
}

function fullMatchRegex(pattern: string, text: string): boolean {
	const re = compilePythonRegex(pattern, { fullMatch: true });
	if (re.sticky) {
		re.lastIndex = 0;
		const m = re.exec(text);
		return m !== null && m[0].length === text.length;
	}
	return re.test(text);
}

function searchRegexIgnoreCase(pattern: string, text: string): boolean {
	const re = compilePythonRegex(pattern, { ignoreCase: true });
	return re.test(text);
}

function logLocalAudit(
	db: DatabaseSync,
	sessionId: string,
	command: string,
	conceptId: number | null,
	conceptName: string | null,
	subAction: string | null,
	success = 1,
): void {
	db.prepare(
		"INSERT INTO cli_audit_log (session_id, timestamp, command, concept_id, concept_name, sub_action, success) " +
			"VALUES (?, ?, ?, ?, ?, ?, ?)",
	).run(
		sessionId,
		formatHoronUtcNow(),
		command,
		conceptId,
		conceptName,
		subAction,
		success,
	);
}

/**
 * 纯 TypeScript Horon 电路 Kahn 拓扑求值引擎（与上游 `backend/evaluator.py` 语义对齐）。
 * 只持久化传感器电位与 CHAIN 进度，逻辑节点与守卫电位每次读取时现算。
 */
export class HoronEvaluator {
	readonly sessionId: string;

	constructor(
		private readonly db: DatabaseSync,
		sessionId: string,
	) {
		const clean = sessionId.trim();
		if (!clean) {
			throw new Error("HoronEvaluator requires a non-empty sessionId.");
		}
		this.sessionId = clean;
	}

	private loadGraph(): GraphSnapshot {
		const conceptRows = this.db
			.prepare(
				"SELECT id, name, role, is_active, lifespan, activation_type, on_fire FROM concepts",
			)
			.all() as unknown as ConceptRow[];

		const conceptMap = new Map<number, ConceptRow>();
		const allIds: number[] = [];
		const adj = new Map<number, number[]>();
		const inDegree = new Map<number, number>();

		for (const row of conceptRows) {
			const id = Number(row.id);
			const normalized: ConceptRow = {
				id,
				name: String(row.name),
				role: row.role,
				is_active: Number(row.is_active) === 1 ? 1 : 0,
				lifespan: row.lifespan ?? null,
				activation_type: row.activation_type ?? null,
				on_fire: row.on_fire ?? null,
			};
			conceptMap.set(id, normalized);
			allIds.push(id);
			adj.set(id, []);
			inDegree.set(id, 0);
		}

		const parentMembers = new Map<number, Array<[number, number]>>();
		const memberParents = new Map<number, Array<[number, number]>>();
		const cmRows = this.db
			.prepare(
				"SELECT parent_concept_id, member_concept_id, order_index " +
					"FROM compose_members ORDER BY parent_concept_id, order_index",
			)
			.all() as Array<Record<string, unknown>>;

		for (const row of cmRows) {
			const pId = Number(row.parent_concept_id);
			const mId = Number(row.member_concept_id);
			const idx = Number(row.order_index);
			const pm = parentMembers.get(pId) ?? [];
			pm.push([idx, mId]);
			parentMembers.set(pId, pm);

			const mp = memberParents.get(mId) ?? [];
			mp.push([pId, idx]);
			memberParents.set(mId, mp);

			if (adj.has(mId) && inDegree.has(pId)) {
				adj.get(mId)!.push(pId);
				inDegree.set(pId, (inDegree.get(pId) ?? 0) + 1);
			}
		}

		const targetInhibitors = new Map<number, number[]>();
		const inhRows = this.db
			.prepare(
				"SELECT target_concept_id, inhibitor_concept_id FROM inhibitions",
			)
			.all() as Array<Record<string, unknown>>;

		for (const row of inhRows) {
			const tId = Number(row.target_concept_id);
			const iId = Number(row.inhibitor_concept_id);
			const list = targetInhibitors.get(tId) ?? [];
			list.push(iId);
			targetInhibitors.set(tId, list);

			if (adj.has(iId) && inDegree.has(tId)) {
				adj.get(iId)!.push(tId);
				inDegree.set(tId, (inDegree.get(tId) ?? 0) + 1);
			}
		}

		return {
			conceptMap,
			allIds,
			parentMembers,
			memberParents,
			targetInhibitors,
			adj,
			inDegree,
		};
	}

	private loadInputs(conceptMap: Map<number, ConceptRow>): Map<number, number> {
		const litRows = this.db
			.prepare(
				"SELECT concept_id FROM session_active_sensors WHERE session_id = ?",
			)
			.all(this.sessionId) as Array<Record<string, unknown>>;
		const lit = new Set<number>(litRows.map((r) => Number(r.concept_id)));

		const states = new Map<number, number>();
		for (const [cid, row] of conceptMap.entries()) {
			if (row.role !== "sensor") {
				states.set(cid, 0);
			} else if (row.lifespan === "permanent") {
				states.set(cid, row.is_active);
			} else {
				states.set(cid, lit.has(cid) ? 1 : 0);
			}
		}
		return states;
	}

	private loadChainSteps(): Map<number, Set<number>> {
		const rows = this.db
			.prepare(
				"SELECT chain_concept_id, current_order FROM active_chain_instances WHERE session_id = ?",
			)
			.all(this.sessionId) as Array<Record<string, unknown>>;
		const steps = new Map<number, Set<number>>();
		for (const r of rows) {
			const cid = Number(r.chain_concept_id);
			const set = steps.get(cid) ?? new Set<number>();
			set.add(Number(r.current_order));
			steps.set(cid, set);
		}
		return steps;
	}

	private evalNodePotential(
		nodeId: number,
		vRow: ConceptRow,
		currActive: Map<number, number>,
		parentMembers: Map<number, Array<[number, number]>>,
		targetInhibitors: Map<number, number[]>,
		activeChainSteps: Map<number, Set<number>>,
	): number {
		const inhibitors = targetInhibitors.get(nodeId) ?? [];
		if (inhibitors.some((inhId) => currActive.get(inhId) === 1)) {
			return 0;
		}

		const members = parentMembers.get(nodeId) ?? [];
		if (vRow.activation_type === "AND") {
			return members.length > 0 &&
				members.every(([, mId]) => currActive.get(mId) === 1)
				? 1
				: 0;
		}
		if (vRow.activation_type === "OR") {
			return members.length > 0 &&
				members.some(([, mId]) => currActive.get(mId) === 1)
				? 1
				: 0;
		}
		if (vRow.activation_type === "CHAIN") {
			const maxStep =
				members.length > 0 ? Math.max(...members.map(([idx]) => idx)) : 1;
			return activeChainSteps.get(nodeId)?.has(maxStep) ? 1 : 0;
		}
		return 0;
	}

	private derive(
		graph: GraphSnapshot,
		inputs: Map<number, number>,
		chainSteps: Map<number, Set<number>>,
	): Map<number, number> {
		const states = new Map<number, number>(inputs);
		const inDegree = new Map<number, number>(graph.inDegree);
		const queue: number[] = [];
		for (const cid of graph.allIds) {
			if ((inDegree.get(cid) ?? 0) === 0) queue.push(cid);
		}

		let head = 0;
		while (head < queue.length) {
			const u = queue[head++];
			for (const v of graph.adj.get(u) ?? []) {
				const nextDeg = (inDegree.get(v) ?? 0) - 1;
				inDegree.set(v, nextDeg);
				if (nextDeg === 0) {
					const vRow = graph.conceptMap.get(v)!;
					if (vRow.role === "logic" || vRow.role === "guard") {
						states.set(
							v,
							this.evalNodePotential(
								v,
								vRow,
								states,
								graph.parentMembers,
								graph.targetInhibitors,
								chainSteps,
							),
						);
					}
					queue.push(v);
				}
			}
		}
		return states;
	}

	/** 读取本会话下库内全部节点当前的派生电位（不写库）。 */
	deriveActiveStates(): Map<number, number> {
		const graph = this.loadGraph();
		return this.derive(
			graph,
			this.loadInputs(graph.conceptMap),
			this.loadChainSteps(),
		);
	}

	/** 执行一次全图 Kahn 拓扑求值，推进 CHAIN NFA、收集 `on_fire` 并持久化传感器与 CHAIN 变更。 */
	evaluate(
		params: {
			activatedSensors?: number[];
			deactivatedSensors?: number[];
			/** 调用方已在外层开启事务或 `SAVEPOINT` 时传 `true`，跳过内部 `BEGIN IMMEDIATE`。 */
			inTransaction?: boolean;
		} = {},
	): EvaluationResult {
		const now = formatHoronUtcNow();
		const activatedSensors = params.activatedSensors ?? [];
		const deactivatedSensors = params.deactivatedSensors ?? [];
		const manageTx = !params.inTransaction;

		// 在单一 BEGIN IMMEDIATE 事务内完成读图、求值与持久化，避免并发工具调用下的 TOCTOU 快照覆盖
		if (manageTx) {
			this.db.exec("BEGIN IMMEDIATE");
		}
		try {
			const graph = this.loadGraph();
			const initialChainSteps = this.loadChainSteps();
			const oldActive = this.derive(
				graph,
				this.loadInputs(graph.conceptMap),
				initialChainSteps,
			);
			const currActive = new Map<number, number>(oldActive);

			for (const sid of activatedSensors) {
				const row = graph.conceptMap.get(sid);
				if (row && row.role === "sensor") currActive.set(sid, 1);
			}
			for (const sid of deactivatedSensors) {
				const row = graph.conceptMap.get(sid);
				if (row && row.role === "sensor") currActive.set(sid, 0);
			}

			const activeChainSteps = new Map<number, Set<number>>();
			for (const [cid, steps] of initialChainSteps.entries()) {
				activeChainSteps.set(cid, new Set(steps));
			}

			const firedActions: FiredAction[] = [];
			const terminalTransitionChains = new Set<number>();

			const advanceChainNfa = (nodeId: number): void => {
				const chainsToProcess = new Map<number, number[]>();
				for (const [pId, stepIdx] of graph.memberParents.get(nodeId) ?? []) {
					const pRow = graph.conceptMap.get(pId);
					if (pRow && pRow.activation_type === "CHAIN") {
						const list = chainsToProcess.get(pId) ?? [];
						list.push(stepIdx);
						chainsToProcess.set(pId, list);
					}
				}

				for (const [pId, stepIndices] of chainsToProcess.entries()) {
					const steps = graph.parentMembers.get(pId) ?? [];
					if (steps.length === 0) continue;
					const maxStep = Math.max(...steps.map(([idx]) => idx));
					const snapshot = new Set<number>(activeChainSteps.get(pId) ?? []);
					const newSteps = new Set<number>(snapshot);

					for (const stepIdx of stepIndices) {
						if (stepIdx > 1) {
							const prevStep = stepIdx - 1;
							if (snapshot.has(prevStep)) {
								newSteps.delete(prevStep);
								newSteps.add(stepIdx);
								if (stepIdx === maxStep) {
									terminalTransitionChains.add(pId);
								}
							}
						}
					}

					if (stepIndices.includes(1)) {
						newSteps.add(1);
						if (maxStep === 1) {
							terminalTransitionChains.add(pId);
						}
					}

					activeChainSteps.set(pId, newSteps);
				}
			};

			const inDegree = new Map<number, number>(graph.inDegree);
			const queue: number[] = [];
			for (const cid of graph.allIds) {
				if ((inDegree.get(cid) ?? 0) === 0) queue.push(cid);
			}

			let visitedCount = 0;
			let head = 0;
			while (head < queue.length) {
				const u = queue[head++];
				visitedCount++;
				const uRow = graph.conceptMap.get(u)!;

				if (oldActive.get(u) === 0 && currActive.get(u) === 1) {
					advanceChainNfa(u);
					if (uRow.role === "sensor" && uRow.on_fire) {
						firedActions.push({
							concept: uRow.name,
							conceptId: u,
							action: parseOnFireAction(uRow.on_fire),
						});
					}
				}

				for (const v of graph.adj.get(u) ?? []) {
					const nextDeg = (inDegree.get(v) ?? 0) - 1;
					inDegree.set(v, nextDeg);
					if (nextDeg === 0) {
						const vRow = graph.conceptMap.get(v)!;
						if (vRow.role === "logic" || vRow.role === "guard") {
							const newVal = this.evalNodePotential(
								v,
								vRow,
								currActive,
								graph.parentMembers,
								graph.targetInhibitors,
								activeChainSteps,
							);
							currActive.set(v, newVal);

							if (
								(vRow.activation_type === "AND" ||
									vRow.activation_type === "OR") &&
								oldActive.get(v) === 0 &&
								newVal === 1 &&
								vRow.on_fire
							) {
								firedActions.push({
									concept: vRow.name,
									conceptId: v,
									action: parseOnFireAction(vRow.on_fire),
								});
							} else if (
								vRow.activation_type === "CHAIN" &&
								terminalTransitionChains.has(v) &&
								newVal === 1 &&
								vRow.on_fire
							) {
								firedActions.push({
									concept: vRow.name,
									conceptId: v,
									action: parseOnFireAction(vRow.on_fire),
								});
							}
						} else if (vRow.role === "plain") {
							currActive.set(v, 0);
						}
						queue.push(v);
					}
				}
			}

			if (visitedCount < graph.allIds.length) {
				const unresolved: string[] = [];
				for (const [cid, deg] of inDegree.entries()) {
					if (deg > 0)
						unresolved.push(graph.conceptMap.get(cid)?.name ?? String(cid));
				}
				throw new Error(
					`Cycle detected in Horon graph topology involving concepts: ${unresolved.join(", ")}`,
				);
			}

			const allChainIds = new Set<number>([
				...initialChainSteps.keys(),
				...activeChainSteps.keys(),
			]);
			const delChainStmt = this.db.prepare(
				"DELETE FROM active_chain_instances WHERE chain_concept_id = ? AND current_order = ? AND session_id = ?",
			);
			const insChainStmt = this.db.prepare(
				"INSERT OR IGNORE INTO active_chain_instances (chain_concept_id, current_order, session_id) VALUES (?, ?, ?)",
			);

			const activeChanged: Record<string, number> = {};
			const updatePermStmt = this.db.prepare(
				"UPDATE concepts SET is_active = ?, updated_at = ? WHERE id = ?",
			);
			const insSessionSensorStmt = this.db.prepare(
				"INSERT OR IGNORE INTO session_active_sensors (session_id, concept_id, activated_at) VALUES (?, ?, ?)",
			);
			const delSessionSensorStmt = this.db.prepare(
				"DELETE FROM session_active_sensors WHERE session_id = ? AND concept_id = ?",
			);

			for (const chainId of allChainIds) {
				const oldSteps = initialChainSteps.get(chainId) ?? new Set<number>();
				const newSteps = activeChainSteps.get(chainId) ?? new Set<number>();
				for (const s of oldSteps) {
					if (!newSteps.has(s)) delChainStmt.run(chainId, s, this.sessionId);
				}
				for (const s of newSteps) {
					if (!oldSteps.has(s)) insChainStmt.run(chainId, s, this.sessionId);
				}
			}

			for (const [cid, newVal] of currActive.entries()) {
				if (newVal === oldActive.get(cid)) continue;
				const row = graph.conceptMap.get(cid)!;
				activeChanged[row.name] = newVal;
				if (row.role !== "sensor") continue;

				if (row.lifespan === "permanent") {
					updatePermStmt.run(newVal, now, cid);
				} else if (newVal === 1) {
					insSessionSensorStmt.run(this.sessionId, cid, now);
				} else {
					delSessionSensorStmt.run(this.sessionId, cid);
				}
			}
			if (manageTx) {
				this.db.exec("COMMIT");
			}
			return { activeChanged, firedActions };
		} catch (err) {
			if (manageTx) {
				try {
					this.db.exec("ROLLBACK");
				} catch {
					/* ignore rollback failure */
				}
			}
			throw err;
		}
	}

	/** 重置当前会话的临时传感器、CHAIN 进度、待发通知与消息上文。 */
	resetSession(options: { inTransaction?: boolean } = {}): void {
		const manageTx = !options.inTransaction;
		if (manageTx) {
			this.db.exec("BEGIN IMMEDIATE");
		}
		try {
			this.db
				.prepare("DELETE FROM active_chain_instances WHERE session_id = ?")
				.run(this.sessionId);
			this.db
				.prepare("DELETE FROM pending_notifications WHERE session_id = ?")
				.run(this.sessionId);
			this.db
				.prepare("DELETE FROM session_active_sensors WHERE session_id = ?")
				.run(this.sessionId);
			this.db
				.prepare(
					"UPDATE sessions SET last_user_message = NULL, last_model_message = NULL WHERE session_id = ?",
				)
				.run(this.sessionId);
			if (manageTx) {
				this.db.exec("COMMIT");
			}
		} catch (err) {
			if (manageTx) {
				try {
					this.db.exec("ROLLBACK");
				} catch {
					/* ignore rollback failure */
				}
			}
			throw err;
		}
	}

	/** 回合结束：熄灭当前会话内 `lifespan = 'turn'` 的传感器。 */
	endTurn(): void {
		this.db
			.prepare(
				"DELETE FROM session_active_sensors WHERE session_id = ? AND concept_id IN " +
					"(SELECT id FROM concepts WHERE role = 'sensor' AND lifespan = 'turn')",
			)
			.run(this.sessionId);
	}
}

/** 登记或刷新当前会话活跃时间；首次见到或 `reset: true` 时在单事务内原子落盘并清空临时状态。 */
export function syncSession(
	db: DatabaseSync,
	sessionId: string,
	adapter = "antigravity",
	options: { reset?: boolean } = {},
): string | null {
	const cleanId = sessionId.trim();
	if (!cleanId) return null;
	const now = formatHoronUtcNow();
	let isNew = false;

	db.exec("BEGIN IMMEDIATE");
	try {
		const existing = db
			.prepare("SELECT session_id FROM sessions WHERE session_id = ?")
			.get(cleanId) as Record<string, unknown> | undefined;
		isNew = !existing;

		db.prepare(
			"INSERT INTO sessions (session_id, created_at, last_active_at, adapter) VALUES (?, ?, ?, ?) " +
				"ON CONFLICT(session_id) DO UPDATE SET last_active_at = excluded.last_active_at, " +
				"adapter = COALESCE(excluded.adapter, adapter)",
		).run(cleanId, now, now, adapter);

		if (options.reset) {
			new HoronEvaluator(db, cleanId).resetSession({ inTransaction: true });
		}
		db.exec("COMMIT");
	} catch (err) {
		try {
			db.exec("ROLLBACK");
		} catch {
			/* ignore rollback failure */
		}
		throw err;
	}

	if (options.reset) {
		return `This session was just compacted (Session: \`${cleanId}\`), and Horon's temporary session state has been reset.`;
	}
	if (isNew) {
		return `Horon is ready (Session: \`${cleanId}\`).`;
	}
	return null;
}

/** 将提醒消息推入本会话的 `pending_notifications` 队列。 */
export function pushPendingNotifications(
	db: DatabaseSync,
	sessionId: string,
	messages: string[],
): void {
	if (messages.length === 0) return;
	const now = formatHoronUtcNow();
	const stmt = db.prepare(
		"INSERT INTO pending_notifications (session_id, message, created_at) VALUES (?, ?, ?)",
	);
	for (const msg of messages) {
		if (msg.trim()) {
			stmt.run(sessionId, msg, now);
		}
	}
}

/** 弹出并清空本会话所有待消费通知（BEGIN IMMEDIATE 事务内按查出的 ID 精确删除，避免并发重复消费与 TOCTOU）。 */
export function popPendingNotifications(
	db: DatabaseSync,
	sessionId: string,
): string[] {
	db.exec("BEGIN IMMEDIATE");
	try {
		const rows = db
			.prepare(
				"SELECT id, message FROM pending_notifications WHERE session_id = ? ORDER BY id ASC",
			)
			.all(sessionId) as Array<Record<string, unknown>>;
		if (rows.length === 0) {
			db.exec("COMMIT");
			return [];
		}
		const ids = rows.map((r) => Number(r.id));
		const placeholders = ids.map(() => "?").join(", ");
		db.prepare(
			`DELETE FROM pending_notifications WHERE id IN (${placeholders})`,
		).run(...ids);
		db.exec("COMMIT");
		return rows.map((r) => String(r.message));
	} catch (err) {
		try {
			db.exec("ROLLBACK");
		} catch {
			/* ignore rollback failure */
		}
		throw err;
	}
}

/** 排空待消费通知并与额外消息合并为 `【Horon Harness】` 广播块。 */
export function drainNotifications(
	db: DatabaseSync,
	sessionId: string,
	extraMessages: string[] = [],
): string {
	const all = [...extraMessages, ...popPendingNotifications(db, sessionId)];
	return wrapHarnessMessage(all);
}

function rememberMessage(
	db: DatabaseSync,
	sessionId: string,
	eventType: SenseEventInput["eventType"],
	text: string,
): string | null {
	if (!text) return null;
	if (eventType !== "user_message" && eventType !== "model_message") {
		return null;
	}
	const own =
		eventType === "user_message" ? "last_user_message" : "last_model_message";
	const other =
		eventType === "user_message" ? "last_model_message" : "last_user_message";
	const row = db
		.prepare(`SELECT ${other} AS prev FROM sessions WHERE session_id = ?`)
		.get(sessionId) as { prev?: string | null } | undefined;
	db.prepare(`UPDATE sessions SET ${own} = ? WHERE session_id = ?`).run(
		text,
		sessionId,
	);
	const prev = row?.prev ?? null;
	return prev ? prev.slice(-PREV_MESSAGE_MAX_CHARS) : null;
}

function buildJevState(
	eventType: SenseEventInput["eventType"],
	text: string,
	toolName: string,
	prev: string | null,
): string {
	if (prev && eventType === "user_message") {
		return (
			`AI 先对用户说：「${prev}」\n用户接着对 AI 说：「${text}」\n` +
			"（要判断的是用户接着说的这一条，AI 那条只是上文。）"
		);
	}
	if (prev && eventType === "model_message") {
		return (
			`用户先对 AI 说：「${prev}」\nAI 接着对用户说：「${text}」\n` +
			"（要判断的是 AI 接着说的这一条，用户那条只是上文。）"
		);
	}
	if (eventType === "user_message") return `用户对 AI 说：「${text}」`;
	if (eventType === "model_message") return `AI 对用户说：「${text}」`;
	if (eventType === "tool_call") {
		return `AI 调用工具 ${toolName}，传的参数是：「${text}」`;
	}
	return `AI 调用工具 ${toolName} 后，工具 ${toolName} 返回：「${text}」`;
}

function falseAlarmHint(db: DatabaseSync, conceptId: number): string {
	const row = db
		.prepare("SELECT role FROM concepts WHERE id = ?")
		.get(conceptId) as { role?: string } | undefined;
	if (row?.role === "sensor") {
		return ` (If you think this is a false alarm, run read_hook ${conceptId} to see its rule and consider fixing its hook.)`;
	}
	const members = db
		.prepare(
			"SELECT c.id, c.name FROM compose_members cm JOIN concepts c ON cm.member_concept_id = c.id " +
				"WHERE cm.parent_concept_id = ? ORDER BY cm.order_index, c.id",
		)
		.all(conceptId) as Array<{ id: number; name: string }>;
	const inputs =
		members.map((m) => `${m.name} (${m.id})`).join(", ") || "(no inputs)";
	return ` (If you think this is a false alarm, consider fixing the hooks of its inputs: ${inputs})`;
}

/**
 * 被动感觉传入（纯本地零网络）：匹配 `sensor_hooks`、点火传感器、沿拓扑求值并返回通知文本列表。
 * Phase 2 阶段对挂了 `jev_question` 的钩子记录 `sensor_match` 后按正则降级点火（Phase 2.5 再接入可选 `askJev`）。
 */
export function sense(
	db: DatabaseSync,
	sessionId: string,
	input: SenseEventInput,
): string[] {
	const text = input.text ?? "";
	const toolName = input.toolName ?? "";
	if (!text && !toolName) return [];

	const toolCandidates = resolveToolNameCandidates(toolName, input.toolArgs);
	rememberMessage(db, sessionId, input.eventType, text);

	const rows = db
		.prepare(
			"SELECT sh.id AS hook_id, sh.sensor_concept_id, sh.event_type, sh.tool, " +
				"sh.match_pattern, sh.jev_question, sh.jev_threshold, c.name " +
				"FROM sensor_hooks sh " +
				"JOIN concepts c ON sh.sensor_concept_id = c.id " +
				"WHERE sh.event_type = ? " +
				"AND (sh.adapter IS NULL OR sh.adapter = (SELECT adapter FROM sessions WHERE session_id = ?))",
		)
		.all(input.eventType, sessionId) as Array<Record<string, unknown>>;

	const activated: number[] = [];
	const jevFallbackRows: Array<{ sensorId: number; name: string }> = [];
	const names = new Map<number, string>();

	for (const r of rows) {
		const sensorId = Number(r.sensor_concept_id);
		const name = String(r.name);
		names.set(sensorId, name);
		const toolPattern = r.tool == null ? "" : String(r.tool);
		const matchPattern = String(r.match_pattern);

		let hit = false;
		try {
			if (toolPattern && !matchesAnyToolCandidate(toolPattern, toolCandidates)) {
				continue;
			}
			hit = searchRegexIgnoreCase(matchPattern, text);
		} catch {
			// 写坏的正则静默跳过，避免在钩子里死循环
			continue;
		}
		if (!hit) continue;

		const questions = parseJevQuestions(
			r.jev_question == null ? null : String(r.jev_question),
		);
		if (questions.length > 0) {
			logLocalAudit(
				db,
				sessionId,
				AUDIT_CMD_SENSOR_MATCH,
				sensorId,
				name,
				input.eventType,
			);
			jevFallbackRows.push({ sensorId, name });
		} else {
			activated.push(sensorId);
		}
	}

	if (jevFallbackRows.length > 0) {
		const states = new HoronEvaluator(db, sessionId).deriveActiveStates();
		for (const item of jevFallbackRows) {
			if (!states.get(item.sensorId)) {
				activated.push(item.sensorId);
			}
		}
	}

	const uniqueActivated = [...new Set(activated)];
	for (const cid of uniqueActivated) {
		logLocalAudit(
			db,
			sessionId,
			AUDIT_CMD_SENSOR_HIT,
			cid,
			names.get(cid) ?? null,
			input.eventType,
		);
	}

	if (uniqueActivated.length === 0) return [];

	const ev = new HoronEvaluator(db, sessionId);
	const evalRes = ev.evaluate({ activatedSensors: uniqueActivated });
	const messages: string[] = [];

	for (const fa of evalRes.firedActions) {
		const actions = Array.isArray(fa.action)
			? fa.action
			: fa.action && typeof fa.action === "object"
				? [fa.action]
				: [];
		for (const act of actions) {
			if (
				act &&
				typeof act === "object" &&
				"notify" in act &&
				typeof (act as { notify?: unknown }).notify === "string" &&
				(act as { notify: string }).notify.trim()
			) {
				messages.push(
					`notify from ${fa.conceptId} ${fa.concept}: ${(act as { notify: string }).notify}${falseAlarmHint(db, fa.conceptId)}`,
				);
			}
		}
	}

	return messages;
}

/** `senseAsync` 选项（支持注入 Jev 端点与单测 mock `fetch`）。 */
export interface SenseAsyncOptions {
	jevConfig?: ResolvedHoronJevConfig | null;
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
}

/**
 * 带可选 Jev 语义复筛的感知传入（与上游 `backend/harness/core.py:sense` 行为对齐）：
 * - 未配置 `jevConfig` 时与同步 `sense()` 一致（正则降级）；
 * - 已配置 `jevConfig` 时，对命中正则且本会话尚未激活的 Jev 传感器批量发一次 `askJev` 复核，
 *   逐题写入 `jev_check` 审计行，概率 ≥ 阈值才点火；Jev 失败时降级按正则点火并附原因。
 */
export async function senseAsync(
	db: DatabaseSync,
	sessionId: string,
	input: SenseEventInput,
	options: SenseAsyncOptions = {},
): Promise<string[]> {
	const text = input.text ?? "";
	const toolName = input.toolName ?? "";
	if (!text && !toolName) return [];

	const toolCandidates = resolveToolNameCandidates(toolName, input.toolArgs);
	const displayToolName =
		toolCandidates.find((c) => c.startsWith("mcp__")) ?? toolName;
	const prev = rememberMessage(db, sessionId, input.eventType, text);

	const rows = db
		.prepare(
			"SELECT sh.id AS hook_id, sh.sensor_concept_id, sh.event_type, sh.tool, " +
				"sh.match_pattern, sh.jev_question, sh.jev_threshold, c.name " +
				"FROM sensor_hooks sh " +
				"JOIN concepts c ON sh.sensor_concept_id = c.id " +
				"WHERE sh.event_type = ? " +
				"AND (sh.adapter IS NULL OR sh.adapter = (SELECT adapter FROM sessions WHERE session_id = ?))",
		)
		.all(input.eventType, sessionId) as Array<Record<string, unknown>>;

	const activated: number[] = [];
	const toAsk: Array<{
		hookId: number;
		sensorId: number;
		name: string;
		questions: Array<{ position: number; question: string; threshold: number }>;
	}> = [];
	const names = new Map<number, string>();

	for (const r of rows) {
		const hookId = Number(r.hook_id);
		const sensorId = Number(r.sensor_concept_id);
		const name = String(r.name);
		names.set(sensorId, name);
		const toolPattern = r.tool == null ? "" : String(r.tool);
		const matchPattern = String(r.match_pattern);

		let hit = false;
		try {
			if (toolPattern && !matchesAnyToolCandidate(toolPattern, toolCandidates)) {
				continue;
			}
			hit = searchRegexIgnoreCase(matchPattern, text);
		} catch {
			continue;
		}
		if (!hit) continue;

		const rawQs = parseJevQuestions(
			r.jev_question == null ? null : String(r.jev_question),
		);
		if (rawQs.length > 0) {
			logLocalAudit(
				db,
				sessionId,
				AUDIT_CMD_SENSOR_MATCH,
				sensorId,
				name,
				input.eventType,
			);
			const threshold =
				r.jev_threshold == null ? 0.5 : Number(r.jev_threshold);
			toAsk.push({
				hookId,
				sensorId,
				name,
				questions: rawQs.map((q, i) => ({
					position: i,
					question: q,
					threshold: Number.isFinite(threshold) ? threshold : 0.5,
				})),
			});
		} else {
			activated.push(sensorId);
		}
	}

	let filteredAsk = toAsk;
	if (filteredAsk.length > 0) {
		const states = new HoronEvaluator(db, sessionId).deriveActiveStates();
		filteredAsk = filteredAsk.filter((item) => !states.get(item.sensorId));
	}

	const messages: string[] = [];
	const jevHits = new Map<number, string[]>();

	if (filteredAsk.length > 0) {
		if (!options.jevConfig) {
			for (const item of filteredAsk) {
				activated.push(item.sensorId);
			}
		} else {
			const questionMap: Record<string, JevChoiceQuestion> = {};
			for (const item of filteredAsk) {
				for (const q of item.questions) {
					questionMap[`${item.hookId}.${q.position}`] = {
						type: "choice",
						instructions: q.question,
						criteria: { ...JEV_CHOICES },
					};
				}
			}
			try {
				const answers = await askJev(
					options.jevConfig,
					buildJevState(input.eventType, text, displayToolName, prev),
					questionMap,
					{
						timeoutMs: options.timeoutMs ?? 6000,
						fetchImpl: options.fetchImpl,
					},
				);
				for (const item of filteredAsk) {
					const hits: string[] = [];
					for (const q of item.questions) {
						const k = `${item.hookId}.${q.position}`;
						const pYes = Number(answers[k]?.probabilities?.yes ?? 0);
						logLocalAudit(
							db,
							sessionId,
							AUDIT_CMD_JEV_CHECK,
							item.sensorId,
							item.name,
							`q${q.position} jev=${pYes.toFixed(2)}`,
						);
						if (pYes >= q.threshold) {
							hits.push(
								`Jev yes ${pYes.toFixed(2)} ≥ threshold ${q.threshold}: ${q.question}`,
							);
						}
					}
					if (hits.length > 0) {
						activated.push(item.sensorId);
						jevHits.set(item.sensorId, hits);
					}
				}
			} catch (err) {
				for (const item of filteredAsk) {
					activated.push(item.sensorId);
				}
				const errText = err instanceof Error ? err.message : String(err);
				messages.push(
					`Jev call failed: ${errText}\n` +
						`These sensors fired on their regex alone, without Jev: ${filteredAsk.map((i) => i.name).join(", ")}`,
				);
			}
		}
	}

	const uniqueActivated = [...new Set(activated)];
	for (const cid of uniqueActivated) {
		logLocalAudit(
			db,
			sessionId,
			AUDIT_CMD_SENSOR_HIT,
			cid,
			names.get(cid) ?? null,
			input.eventType,
		);
	}

	if (uniqueActivated.length > 0) {
		const ev = new HoronEvaluator(db, sessionId);
		const evalRes = ev.evaluate({ activatedSensors: uniqueActivated });
		for (const fa of evalRes.firedActions) {
			const actions = Array.isArray(fa.action)
				? fa.action
				: fa.action && typeof fa.action === "object"
					? [fa.action]
					: [];
			for (const act of actions) {
				if (
					act &&
					typeof act === "object" &&
					"notify" in act &&
					typeof (act as { notify?: unknown }).notify === "string" &&
					(act as { notify: string }).notify.trim()
				) {
					const hits = jevHits.get(fa.conceptId);
					const detail =
						hits && hits.length > 0
							? `\n${hits.map((h) => `- ${h}`).join("\n")}\n`
							: "";
					messages.push(
						`notify from ${fa.conceptId} ${fa.concept}: ${(act as { notify: string }).notify}${detail}${falseAlarmHint(db, fa.conceptId)}`,
					);
				}
			}
		}
	}

	return messages;
}

function buildDenyReason(
	db: DatabaseSync,
	sessionId: string,
	guardId: number,
	guardName: string,
	states: Map<number, number>,
): string {
	const target = guardName.replace(/"/g, '\\"');
	const hint = ` (run \`compile --target "${target}"\` to see why)`;

	const inhRows = db
		.prepare(
			"SELECT c.id, c.name, c.role, c.lifespan FROM inhibitions i " +
				"JOIN concepts c ON i.inhibitor_concept_id = c.id " +
				"WHERE i.target_concept_id = ?",
		)
		.all(guardId) as Array<{
		id: number;
		name: string;
		role: string;
		lifespan: string | null;
	}>;

	const activeInhs = inhRows.filter((i) => states.get(Number(i.id)) === 1);
	if (activeInhs.length > 0) {
		const desc = activeInhs
			.map((i) => {
				const ls = i.lifespan ? INHIBITOR_LIFESPAN_TEXT[i.lifespan] : undefined;
				return ls ? `${i.name} (${ls})` : i.name;
			})
			.join(", ");
		const needsHint = activeInhs.some((i) => i.role !== "sensor");
		return `locked by active inhibitor(s): ${desc}${needsHint ? hint : ""}`;
	}

	const members = db
		.prepare(
			"SELECT c.id, c.name, c.role, cm.order_index FROM compose_members cm " +
				"JOIN concepts c ON cm.member_concept_id = c.id " +
				"WHERE cm.parent_concept_id = ? ORDER BY cm.order_index ASC, c.id ASC",
		)
		.all(guardId) as Array<{
		id: number;
		name: string;
		role: string;
		order_index: number;
	}>;

	if (members.length === 0) {
		return "[config error] this guard has no preconditions, so it can never pass";
	}

	const guardRow = db
		.prepare("SELECT activation_type FROM concepts WHERE id = ?")
		.get(guardId) as { activation_type?: string | null } | undefined;
	const act = guardRow?.activation_type ?? null;

	if (act === "CHAIN") {
		const stepRows = db
			.prepare(
				"SELECT current_order FROM active_chain_instances WHERE chain_concept_id = ? AND session_id = ?",
			)
			.all(guardId, sessionId) as Array<{ current_order: number }>;
		const total = Math.max(...members.map((m) => Number(m.order_index)));
		const k =
			stepRows.length > 0
				? Math.max(...stepRows.map((r) => Number(r.current_order)))
				: 0;
		const waiting = members.find((m) => Number(m.order_index) === k + 1);
		if (!waiting) {
			if (k >= total) {
				return "[internal bug] the sequence is complete but the guard state was not updated (inconsistent evaluation)";
			}
			return `[config error] sequence step numbers have a gap: step ${k + 1}/${total} not found`;
		}
		if (states.get(Number(waiting.id)) === 1) {
			return (
				`sequence at step ${k}/${total}, waiting for '${waiting.name}' to happen again` +
				" (it is already on; only a 0→1 change advances the sequence)"
			);
		}
		const reason = `sequence at step ${k}/${total}, waiting for: ${waiting.name}`;
		return waiting.role !== "sensor" ? `${reason}${hint}` : reason;
	}

	const unlitSensors = members
		.filter((m) => states.get(Number(m.id)) !== 1 && m.role === "sensor")
		.map((m) => m.name);
	const unlitLogic = members
		.filter((m) => states.get(Number(m.id)) !== 1 && m.role !== "sensor")
		.map((m) => m.name);

	if (unlitSensors.length === 0 && unlitLogic.length === 0) {
		return "[internal bug] all preconditions are met but the guard state was not updated (inconsistent evaluation)";
	}

	if (act === "OR") {
		const all = [...unlitSensors, ...unlitLogic];
		return `any one of these preconditions is enough, none is met yet: ${all.join(", ")}${unlitLogic.length > 0 ? hint : ""}`;
	}

	const parts: string[] = [];
	if (unlitSensors.length > 0) {
		parts.push(`sensors not on: ${unlitSensors.join(", ")}`);
	}
	if (unlitLogic.length > 0) {
		parts.push(`preconditions not powered: ${unlitLogic.join(", ")}${hint}`);
	}
	return parts.join("; ");
}

function evaluateGuardsOnly(
	db: DatabaseSync,
	sessionId: string,
	toolName: string,
	toolCandidates: string[],
	argsJson: string,
	firedMessages: string[],
	options: { skipAudit?: boolean; fallbackAdapter?: string | null } = {},
): GuardEvaluationResult {
	const guards = db
		.prepare(
			"SELECT tg.id AS guard_rule_id, tg.guard_concept_id, tg.tool, tg.args_pattern, tg.adapter, c.name " +
				"FROM tool_guards tg " +
				"JOIN concepts c ON tg.guard_concept_id = c.id " +
				"WHERE (tg.adapter IS NULL OR tg.adapter = COALESCE((SELECT adapter FROM sessions WHERE session_id = ?), ?))",
		)
		.all(sessionId, options.fallbackAdapter ?? null) as Array<
		Record<string, unknown>
	>;

	const states = new HoronEvaluator(db, sessionId).deriveActiveStates();

	for (const g of guards) {
		const guardId = Number(g.guard_concept_id);
		const guardName = String(g.name);
		const toolPattern = String(g.tool);
		const argsPattern = g.args_pattern == null ? "" : String(g.args_pattern);
		const adapter = g.adapter == null ? "" : String(g.adapter);

		try {
			if (!matchesAnyToolCandidate(toolPattern, toolCandidates)) continue;
			if (argsPattern && !searchRegexIgnoreCase(argsPattern, argsJson)) {
				continue;
			}
		} catch (err) {
			const argsArg = argsPattern ? " --args-pattern '<regex>'" : "";
			const adapterArg = adapter ? ` --adapter ${adapter}` : "";
			const broken =
				`Guard ${guardId} '${guardName}' has a broken regex (${err instanceof Error ? err.message : String(err)}): ` +
				`tool ${JSON.stringify(toolPattern)}, args_pattern ${JSON.stringify(argsPattern || null)}. ` +
				`Calls are blocked until you bind it again: set ${guardId} tool_guard '<tool>'${argsArg}${adapterArg}`;
			if (/tool[_-]guard/.test(argsJson)) {
				firedMessages.push(broken);
				continue;
			}
			return { allowed: false, denyReason: broken, firedMessages };
		}

		const blocked = (states.get(guardId) ?? 0) === 0;
		if (!options.skipAudit) {
			logLocalAudit(
				db,
				sessionId,
				AUDIT_CMD_GUARD_HIT,
				guardId,
				guardName,
				blocked ? "blocked" : "pass",
			);
		}
		if (blocked) {
			let reason: string;
			try {
				reason = buildDenyReason(db, sessionId, guardId, guardName, states);
			} catch (err) {
				reason = `[internal error] guard state check failed: ${err instanceof Error ? err.message : String(err)}`;
			}
			return {
				allowed: false,
				denyReason: `Tool '${toolName}' call blocked by guard '${guardName}': ${reason}.`,
				firedMessages,
			};
		}
	}

	return { allowed: true, denyReason: null, firedMessages };
}

/**
 * 纯只读守卫校验（不写库、不记审计、不触发传感器），供写锁竞争或异常降级时 Fail-Closed 复核高危守卫。
 */
export function evaluateToolGuardsReadOnly(
	db: DatabaseSync,
	sessionId: string,
	params: { toolName: string; toolArgs: unknown; fallbackAdapter?: string },
): GuardEvaluationResult {
	const toolName = (params.toolName ?? "").trim();
	if (!toolName) {
		return { allowed: true, denyReason: null, firedMessages: [] };
	}
	const argsJson = serializeToolArgs(params.toolArgs);
	const toolCandidates = resolveToolNameCandidates(toolName, params.toolArgs);
	return evaluateGuardsOnly(
		db,
		sessionId,
		toolName,
		toolCandidates,
		argsJson,
		[],
		{
			skipAudit: true,
			fallbackAdapter: params.fallbackAdapter ?? "antigravity",
		},
	);
}

function serializeToolArgs(toolArgs: unknown): string {
	if (typeof toolArgs === "string") return toolArgs;
	if (toolArgs !== null && typeof toolArgs === "object") {
		return JSON.stringify(toolArgs);
	}
	return "{}";
}

/**
 * 主动运动门禁（纯本地零网络同步版）：
 * 1. 先触发匹配本次调用的 `tool_call` 传感器；
 * 2. 检查 `tool_guards` 守卫规则，任一匹配守卫未通电即物理拦截并返回缺前置/抑制源原因。
 */
export function guardTool(
	db: DatabaseSync,
	sessionId: string,
	params: { toolName: string; toolArgs: unknown },
): GuardEvaluationResult {
	const toolName = (params.toolName ?? "").trim();
	if (!toolName) {
		return { allowed: true, denyReason: null, firedMessages: [] };
	}

	const argsJson = serializeToolArgs(params.toolArgs);
	const toolCandidates = resolveToolNameCandidates(toolName, params.toolArgs);
	const firedMessages = sense(db, sessionId, {
		eventType: "tool_call",
		text: argsJson,
		toolName,
		toolArgs: params.toolArgs,
	});

	return evaluateGuardsOnly(
		db,
		sessionId,
		toolName,
		toolCandidates,
		argsJson,
		firedMessages,
	);
}

/**
 * 支持 `tool_call` Jev 语义复筛的异步主动运动门禁（`PreToolUse` 主入口）：
 * - 未配置 Jev 或超时自动降级按正则求值，不阻断正常放行；
 * - 自动对 `call_mcp_tool` 派生跨宿主标准 MCP 工具名进行 `sensor_hooks` / `tool_guards` 匹配。
 */
export async function guardToolAsync(
	db: DatabaseSync,
	sessionId: string,
	params: { toolName: string; toolArgs: unknown },
	options: SenseAsyncOptions = {},
): Promise<GuardEvaluationResult> {
	const toolName = (params.toolName ?? "").trim();
	if (!toolName) {
		return { allowed: true, denyReason: null, firedMessages: [] };
	}

	const argsJson = serializeToolArgs(params.toolArgs);
	const toolCandidates = resolveToolNameCandidates(toolName, params.toolArgs);
	const firedMessages = await senseAsync(
		db,
		sessionId,
		{
			eventType: "tool_call",
			text: argsJson,
			toolName,
			toolArgs: params.toolArgs,
		},
		{
			...options,
			timeoutMs: options.timeoutMs ?? 1500,
		},
	);

	return evaluateGuardsOnly(
		db,
		sessionId,
		toolName,
		toolCandidates,
		argsJson,
		firedMessages,
	);
}

/** 按节点 ID、主名或别名查询该节点的当前局部电路状态。 */
export function compileTarget(
	db: DatabaseSync,
	sessionId: string,
	nameOrId: string | number,
): CompiledNodeState | null {
	let conceptRow: ConceptRow | undefined;
	if (typeof nameOrId === "number" || /^\d+$/.test(String(nameOrId).trim())) {
		conceptRow = db
			.prepare(
				"SELECT id, name, role, is_active, lifespan, activation_type, on_fire FROM concepts WHERE id = ?",
			)
			.get(Number(nameOrId)) as ConceptRow | undefined;
	}
	if (!conceptRow) {
		const key = String(nameOrId).trim();
		conceptRow = db
			.prepare(
				"SELECT id, name, role, is_active, lifespan, activation_type, on_fire FROM concepts WHERE name = ?",
			)
			.get(key) as ConceptRow | undefined;
		if (!conceptRow) {
			conceptRow = db
				.prepare(
					"SELECT c.id, c.name, c.role, c.is_active, c.lifespan, c.activation_type, c.on_fire " +
						"FROM aliases a JOIN concepts c ON a.concept_id = c.id WHERE a.alias = ?",
				)
				.get(key) as ConceptRow | undefined;
		}
	}
	if (!conceptRow) return null;

	const id = Number(conceptRow.id);
	const states = new HoronEvaluator(db, sessionId).deriveActiveStates();

	const members = (
		db
			.prepare(
				"SELECT c.id, c.name, c.role, cm.order_index FROM compose_members cm " +
					"JOIN concepts c ON cm.member_concept_id = c.id " +
					"WHERE cm.parent_concept_id = ? ORDER BY cm.order_index ASC, c.id ASC",
			)
			.all(id) as Array<{
			id: number;
			name: string;
			role: ConceptRow["role"];
			order_index: number;
		}>
	).map((m) => ({
		id: Number(m.id),
		name: String(m.name),
		role: m.role,
		orderIndex: Number(m.order_index),
		active: states.get(Number(m.id)) === 1,
	}));

	const inhibitors = (
		db
			.prepare(
				"SELECT c.id, c.name, c.role, c.lifespan FROM inhibitions i " +
					"JOIN concepts c ON i.inhibitor_concept_id = c.id " +
					"WHERE i.target_concept_id = ?",
			)
			.all(id) as Array<{
			id: number;
			name: string;
			role: ConceptRow["role"];
			lifespan: ConceptRow["lifespan"];
		}>
	).map((i) => ({
		id: Number(i.id),
		name: String(i.name),
		role: i.role,
		lifespan: i.lifespan ?? null,
		active: states.get(Number(i.id)) === 1,
	}));

	const chainSteps = (
		db
			.prepare(
				"SELECT current_order FROM active_chain_instances WHERE chain_concept_id = ? AND session_id = ? ORDER BY current_order ASC",
			)
			.all(id, sessionId) as Array<{ current_order: number }>
	).map((r) => Number(r.current_order));

	return {
		id,
		name: String(conceptRow.name),
		role: conceptRow.role,
		activationType: conceptRow.activation_type ?? null,
		lifespan: conceptRow.lifespan ?? null,
		active: states.get(id) === 1,
		members,
		inhibitors,
		chainSteps,
	};
}
