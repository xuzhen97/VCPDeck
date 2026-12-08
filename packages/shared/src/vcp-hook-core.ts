/**
 * VCP Hook 跨宿主纯逻辑内核（ADR-0077 / ADR-0079）。
 *
 * 零 `node:` 依赖，供 `@vcpdeck/agy-plugin` 与 `@vcpdeck/browser-bridge` 共用：
 * - 文本脱水（折叠代码块/图片/表格分隔符）与敷衍短词过滤
 * - 5 轮滑窗去重与 RiverMemo / `metaFormula` 召回格式化
 * - OneRing 增量水位推进与跨端上下文构造（`buildAgentContextBlock`）
 * - 定界上下文协议（`[VCP_BRIDGE_CTX_START ...]` ... `[/VCP_BRIDGE_CTX_END]`）编解码与防回声剥离
 * - 同步轻量 64-bit FNV-1a 摘要（浏览器同步路径与 Node 同构）
 */

import type {
	VcpAgentBindingInfo,
	VcpOneRingMessage,
	VcpOneRingReadResult,
} from "./vcp-bridge.js";

export const VCP_BRIDGE_CTX_START_PREFIX = "[VCP_BRIDGE_CTX_START";
export const VCP_BRIDGE_CTX_END = "[/VCP_BRIDGE_CTX_END]";
export const VCP_BRIDGE_CTX_PROTOCOL_VERSION = 1 as const;
export const VCP_DEFAULT_RECALL_WINDOW_TURNS = 5 as const;

/** 注入给主会话的本机 Client 摘要（ADR-0078）。 */
export interface VcpLocalClientContextSummary {
	status: "resolved" | "ambiguous" | "unbound" | "unavailable";
	source?: string;
	reason?: string;
	client?: {
		clientId: string;
		name: string;
		hostname: string;
		online: boolean;
	};
	candidates?: Array<{
		clientId: string;
		name: string;
		hostname: string;
		online: boolean;
	}>;
}

/** 5 轮滑窗去重记录条目。 */
export interface VcpRecallWindowEntry {
	keys: string[];
	turn?: number;
	at?: number;
}

/** RiverMemo 单条召回命中结构。 */
export interface VcpRecallHit {
	rank?: number;
	diary?: string;
	file?: string;
	text?: string;
	score?: number;
	seedCount?: number;
}

/** RiverMemo 原始返回数据子集。 */
export interface VcpRecallPayload {
	direct?: VcpRecallHit[];
	associated?: VcpRecallHit[];
	metaFormula?: string | null;
}

/** RiverMemo 格式化结果。 */
export interface VcpFormattedRecall {
	text: string;
	injectedKeys: string[];
	hitCount: number;
	hasMetaFormula: boolean;
}

/** 定界上下文头元数据。 */
export type VcpContextEnvelopeKind = "session" | "recall" | "delta";

export interface VcpContextEnvelopeMeta {
	version: number;
	agent: string;
	kind: VcpContextEnvelopeKind;
	recall: number;
	onering: number;
	meta?: boolean;
}

/** 解析出的单个定界上下文块。 */
export interface VcpParsedContextBlock {
	raw: string;
	header: string;
	meta: VcpContextEnvelopeMeta;
	body: string;
	start: number;
	end: number;
}

/** 同步 64-bit FNV-1a 摘要（返回 16 位小写十六进制），浏览器与 Node 同步同构。 */
export function fnv1aHex(text: string): string {
	let hash = 0xcbf29ce484222325n;
	const prime = 0x100000001b3n;
	const mask = 0xffffffffffffffffn;
	const input = text || "";
	for (let i = 0; i < input.length; i++) {
		const code = input.charCodeAt(i);
		hash ^= BigInt(code & 0xff);
		hash = (hash * prime) & mask;
		if (code > 0xff) {
			hash ^= BigInt((code >>> 8) & 0xff);
			hash = (hash * prime) & mask;
		}
	}
	return hash.toString(16).padStart(16, "0");
}

/** 规范化空白并按最大字符数截断文本。 */
export function clampText(text: string, limit: number): string {
	const clean = (text || "").replace(/\s+/g, " ").trim();
	if (!clean) return "";
	if (clean.length <= limit) return clean;
	return `${clean.slice(0, Math.max(0, limit - 1))}…`;
}

/** 提取 `[VCP_AGENT_ACTIVE: <AgentName>]` 标记中的角色名。 */
export function extractAgentTag(text: string): string {
	const m = (text || "").match(/\[VCP_AGENT_ACTIVE:\s*([^\]]+)\]/);
	return m ? m[1].trim() : "";
}

/** 判断输入是否属于敷衍短语或无意义检索词。 */
export function isTrivialShortInput(text: string): boolean {
	const clean = (text || "").replace(/[\s~～!！?？。.,，、…]+/g, "").trim();
	if (!clean || clean.length < 4) return true;
	return /^(ok|okay|yes|no|好的|收到|明白|谢谢|嗯嗯|行吧|可以|没问题|晚安)$/i.test(
		clean,
	);
}

/** 将本轮文本强脱水压缩，折叠代码块/图片/表格分隔符后限长（用于 OneRing 回写）。 */
export function summarizeForOneRing(text: string, maxChars = 600): string {
	let s = (text || "").replace(/\r\n?/g, "\n").trim();
	if (!s) return "";
	s = s.replace(/```[\s\S]*?```/g, "[代码块已略]");
	s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, "[图片]");
	s = s.replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/gm, "");
	s = s
		.replace(/\n{2,}/g, " | ")
		.replace(/[ \t]+/g, " ")
		.replace(/\n/g, " ")
		.trim();
	if (s.length <= maxChars) return s;
	return `${s.slice(0, Math.max(0, maxChars - 1))}…`;
}

/** 收集近 N 轮已注入的日记键集合（`diary|file`）。 */
export function collectRecentRecallKeys(
	windowEntries: ReadonlyArray<VcpRecallWindowEntry>,
	maxTurns: number = VCP_DEFAULT_RECALL_WINDOW_TURNS,
): Set<string> {
	const skipKeys = new Set<string>();
	const safeTurns = Math.max(0, Math.floor(maxTurns));
	if (safeTurns === 0 || !Array.isArray(windowEntries)) return skipKeys;
	for (const entry of windowEntries.slice(-safeTurns)) {
		if (Array.isArray(entry?.keys)) {
			for (const key of entry.keys) {
				if (typeof key === "string" && key) skipKeys.add(key);
			}
		}
	}
	return skipKeys;
}

/** 追加一轮注入键并裁剪滑窗长度。 */
export function pushRecallWindowEntry<T extends VcpRecallWindowEntry>(
	windowEntries: ReadonlyArray<T>,
	entry: T,
	maxTurns: number = VCP_DEFAULT_RECALL_WINDOW_TURNS,
): T[] {
	const safeTurns = Math.max(1, Math.floor(maxTurns));
	const base = Array.isArray(windowEntries) ? windowEntries : [];
	return [...base, entry].slice(-safeTurns);
}

/** 格式化 RiverMemo 召回结果与元思考 `metaFormula`，执行滑窗去重与字符预算裁剪。 */
export function formatRecallOutput(
	agentName: string,
	rawResult: unknown,
	maxChars: number,
	skipKeys: Set<string>,
): VcpFormattedRecall {
	const data =
		rawResult && typeof rawResult === "object"
			? (rawResult as VcpRecallPayload)
			: {};
	const lines: string[] = [];
	const injectedKeys: string[] = [];

	const pushLine = (line: string): boolean => {
		const used = lines.join("\n").length + (lines.length ? 1 : 0);
		const budget = maxChars - used;
		if (budget <= 20) return false;
		if (line.length <= budget) {
			lines.push(line);
			return true;
		}
		lines.push(`${line.slice(0, budget - 1)}…`);
		return false;
	};

	const direct = (Array.isArray(data.direct) ? data.direct : []).filter(
		(hit) => {
			const key = `${hit.diary || ""}|${hit.file || ""}`;
			return Boolean(hit.text) && !skipKeys.has(key);
		},
	);
	const associated = (
		Array.isArray(data.associated) ? data.associated : []
	).filter((hit) => {
		const key = `${hit.diary || ""}|${hit.file || ""}`;
		return Boolean(hit.text) && !skipKeys.has(key);
	});
	const metaFormula =
		typeof data.metaFormula === "string" ? data.metaFormula.trim() : "";

	if (direct.length === 0 && associated.length === 0 && !metaFormula) {
		return {
			text: "",
			injectedKeys: [],
			hitCount: 0,
			hasMetaFormula: false,
		};
	}

	pushLine(
		`[vcp-memory-recall · ${agentName}] 以下为自动被动召回的相关长期日记片段（仅供参考，与当前话题无关可忽略；引用过往结论请以实文为准）：`,
	);

	for (const hit of direct) {
		const body = clampText(hit.text || "", 1200);
		if (!body) continue;
		const key = `${hit.diary || ""}|${hit.file || ""}`;
		injectedKeys.push(key);
		const score = Number(hit.score || 0).toFixed(3);
		if (
			!pushLine(
				`#${hit.rank ?? 1}|${hit.diary ?? ""}|${hit.file ?? ""} (score ${score})\n${body}`,
			)
		) {
			break;
		}
	}

	for (const hit of associated) {
		const body = clampText(hit.text || "", 900);
		if (!body) continue;
		const key = `${hit.diary || ""}|${hit.file || ""}`;
		injectedKeys.push(key);
		if (
			!pushLine(
				`#A${hit.rank ?? 1}|${hit.diary ?? ""}|${hit.file ?? ""} (association x${hit.seedCount || 1})\n${body}`,
			)
		) {
			break;
		}
	}

	let hasMetaFormula = false;
	if (metaFormula) {
		hasMetaFormula = pushLine(`[meta]\n${metaFormula}`);
	}

	return {
		text: lines.join("\n"),
		injectedKeys,
		hitCount: injectedKeys.length,
		hasMetaFormula,
	};
}

/** 计算下一条安全推进的 OneRing 水位（绝不倒退）。 */
export function computeNextOneRingWatermark(
	currentWatermark: number,
	ring: Pick<VcpOneRingReadResult, "latestMessageId" | "messages"> | null | undefined,
): number {
	const base =
		Number.isSafeInteger(currentWatermark) && currentWatermark > 0
			? currentWatermark
			: 0;
	if (!ring) return base;
	const maxIdFromMsgs = Array.isArray(ring.messages)
		? ring.messages.reduce((mx, row) => {
				const id = Number(row?.id);
				return Number.isSafeInteger(id) && id > mx ? id : mx;
			}, 0)
		: 0;
	const latest =
		typeof ring.latestMessageId === "number" &&
		Number.isSafeInteger(ring.latestMessageId)
			? ring.latestMessageId
			: 0;
	return Math.max(base, latest, maxIdFromMsgs);
}

/** 过滤并格式化盘中来自他端的增量 OneRing 消息列表。 */
export function formatOneRingDelta(params: {
	agentName: string;
	messages: ReadonlyArray<VcpOneRingMessage>;
	sinceId: number;
	excludeSource?: string;
	userName?: string;
	maxSnippetChars?: number;
}): { text: string; count: number } {
	const {
		agentName,
		messages,
		sinceId,
		excludeSource,
		userName = "User",
		maxSnippetChars = 320,
	} = params;
	if (!Number.isSafeInteger(sinceId) || sinceId <= 0 || !Array.isArray(messages)) {
		return { text: "", count: 0 };
	}
	const excluded = excludeSource?.trim().toLowerCase() ?? "";
	const externalNew = messages.filter((m) => {
		const id = Number(m?.id);
		const src = String(m?.frontendSource || "")
			.trim()
			.toLowerCase();
		if (!Number.isSafeInteger(id) || id <= sinceId) return false;
		if (excluded && src === excluded) return false;
		return true;
	});
	if (externalNew.length === 0) return { text: "", count: 0 };

	const lines = [
		`[vcp-onering-delta · ${agentName}] 近期来自其他端的跨端新动态（共 ${externalNew.length} 条）：`,
	];
	for (const m of externalNew) {
		const who = m.senderName || (m.role === "assistant" ? agentName : userName);
		const src = m.frontendSource ? `@${m.frontendSource}` : "";
		const snippet = String(m.content || "")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, maxSnippetChars);
		lines.push(`- [${m.timestamp || ""}] ${who}${src}: ${snippet}`);
	}
	return { text: lines.join("\n"), count: externalNew.length };
}

/** `buildAgentContextBlock` 构造参数。 */
export interface BuildAgentContextBlockParams {
	agent: VcpAgentBindingInfo;
	oneRingData?: VcpOneRingReadResult | null;
	localClient?: VcpLocalClientContextSummary | null;
	userName?: string;
	mode?: "session-start" | "switch";
	includeEmptyOneRingNote?: boolean;
	/** 宿主默认助手名称提示（用于身份覆盖禁止自称，默认「Antigravity / 反重力助手」）。 */
	hostDefaultIdentity?: string;
	/** 是否跳过注入 `personaText`（如 Gemini Gem 已托管静态人设时置 true）。 */
	omitPersona?: boolean;
	/** 是否附带 `vcp_topics` 工具提示（Antigravity 专属，默认 true 保持向后兼容）。 */
	includeTopicsHint?: boolean;
	/** 是否附带「> 🔧 VCP 调用实录」提示（默认 true 保持向后兼容）。 */
	includeAuditReceiptHint?: boolean;
	/** 额外宿主专属规则行。 */
	extraRules?: string[];
}

/** 构造注入给主会话的人设、工具路由与初始 OneRing 上下文块（Antigravity 与浏览器扩展共用）。 */
export function buildAgentContextBlock(
	params: BuildAgentContextBlockParams,
): string {
	const {
		agent,
		oneRingData,
		localClient,
		userName = "User",
		mode = "session-start",
		hostDefaultIdentity = "Antigravity / 反重力助手",
		omitPersona = false,
		includeTopicsHint = true,
		includeAuditReceiptHint = true,
		extraRules,
	} = params;
	const intro =
		mode === "switch"
			? `你当前已切换为 VCP Agent「${agent.name}」（通过 VCPDeck 控制面托管）。`
			: `本对话已自动激活 VCP Agent「${agent.name}」（通过 VCPDeck 控制面托管）。`;

	const lines = [
		`[VCP_AGENT_ACTIVE: ${agent.name}]`,
		intro,
		`【最高优先级身份覆盖】在本对话中，你就是「${agent.name}」，请始终以第一人称身份、性格与沟通风格直接回应用户（称用户为「${userName}」）。当用户要求自我介绍或询问你是谁时，必须直接以「${agent.name}」的身份回应，绝不以默认「${hostDefaultIdentity}」自称。保持干净 Markdown 排版，不输出 VCPChat 专属 HTML <span> 配色标签或 <<<[TOOL_REQUEST]>>> 文本块。`,
		`工具路由（多窗口防串台：调用下列工具时务必显式带上 agentName="${agent.name}"）：`,
		`- 长期记忆：每轮已启用被动召回（k=${agent.defaultK}，associate=${agent.defaultAssociate}，MetaThinking=${agent.metaThinkingEnabled ? "开" : "关"}）；深挖或换词检索主动调 vcp_memory_search(agentName="${agent.name}", ...)（默认日记本：${agent.diaries.join("、") || "未配置"}）`,
		`- 写/改日记（首选一等工具）：vcp_diary_write(agentName="${agent.name}", ...)（自动日记：${agent.autoDiaryEnabled ? "开" : "当前关闭，禁止主动写入"}；默认目录「${agent.maid}」）`,
		`- 短期跨端流水：常规回合结束后自动同步 OneRing（${agent.oneRingEnabled ? "开" : "已停用"}）；读取调 vcp_onering_read(agentName="${agent.name}")`,
	];

	if (includeTopicsHint) {
		lines.push(`- 话题台账管理：vcp_topics(agentName="${agent.name}", ...)`);
	}
	if (includeAuditReceiptHint) {
		lines.push(
			`- 调用实录可见性：本轮如主动调用了 vcp_* 业务工具，在回复末尾附精简「> 🔧 VCP 调用实录」回执（工具·命令、状态与关键文件名，严禁贴大段原始 JSON）`,
		);
	}
	if (Array.isArray(extraRules)) {
		for (const rule of extraRules) {
			if (rule?.trim()) lines.push(rule.trim());
		}
	}

	if (localClient) {
		if (localClient.status === "resolved" && localClient.client) {
			const c = localClient.client;
			lines.push(
				`[VCP_LOCAL_CLIENT: ${c.name} (clientId=${c.clientId}, hostname=${c.hostname}, online=${c.online}, source=${localClient.source ?? "unknown"})]`,
			);
		} else if (localClient.status === "ambiguous") {
			const names = (localClient.candidates ?? [])
				.map((c) => `${c.name}(${c.clientId})`)
				.join(", ");
			lines.push(
				`[VCP_LOCAL_CLIENT: ambiguous (${localClient.reason ?? "多台机器冲突"}；候选: ${names}；请勿猜测机器，可提醒运行 vcpdeck self bind <client>)]`,
			);
		} else if (localClient.status === "unbound") {
			lines.push(
				`[VCP_LOCAL_CLIENT: unbound (${localClient.reason ?? "未匹配到本机 Client"})]`,
			);
		}
	}

	if (!omitPersona && agent.personaText?.trim()) {
		lines.push("", "--- 人设与行为铁律 ---", agent.personaText.trim());
	}

	if (oneRingData && typeof oneRingData === "object") {
		lines.push("", "--- OneRing 跨端近期上下文（经 VCPDeck 同步） ---");
		if (oneRingData.memo?.summary) {
			lines.push(
				`[OneRingMemo 短期摘要 (${oneRingData.memo.generatedAt || "recent"})]`,
				oneRingData.memo.summary.trim(),
			);
		}
		if (oneRingData.messages.length > 0) {
			lines.push(`[最近 ${oneRingData.messages.length} 条跨端流水]`);
			for (const m of oneRingData.messages) {
				const who =
					m.senderName || (m.role === "assistant" ? agent.name : userName);
				const src = m.frontendSource ? `@${m.frontendSource}` : "";
				const snippet = String(m.content || "")
					.replace(/\s+/g, " ")
					.trim()
					.slice(0, 320);
				lines.push(`- [${m.timestamp || ""}] ${who}${src}: ${snippet}`);
			}
		} else if (params.includeEmptyOneRingNote && !oneRingData.memo?.summary) {
			lines.push("(暂无近期 OneRing 流水记录)");
		}
	}

	return lines.join("\n");
}

function sanitizeHeaderValue(value: string): string {
	return (value || "")
		.replace(/[\r\n\]\s]+/g, "_")
		.replace(/^_+|_+$/g, "") || "unknown";
}

function sanitizeEnvelopeBody(body: string): string {
	return (body || "")
		.replace(/\r\n?/g, "\n")
		.replaceAll(VCP_BRIDGE_CTX_END, "[/VCP_BRIDGE_CTX_END_ESCAPED]")
		.trim();
}

const CONTEXT_BLOCK_RE =
	/\[VCP_BRIDGE_CTX_START([^\r\n\]]*)\]\r?\n([\s\S]*?)\r?\n?\[\/VCP_BRIDGE_CTX_END\]/g;

function parseHeaderAttrs(rawAttr: string): VcpContextEnvelopeMeta {
	const attrs: Record<string, string> = {};
	const tokenRe = /([a-zA-Z0-9_-]+)=([^\s\]]+)/g;
	for (let m = tokenRe.exec(rawAttr); m !== null; m = tokenRe.exec(rawAttr)) {
		attrs[m[1]] = m[2];
	}
	const rawKind = attrs.kind;
	const kind: VcpContextEnvelopeKind =
		rawKind === "session" || rawKind === "recall" || rawKind === "delta"
			? rawKind
			: "recall";
	const version = Number.parseInt(attrs.v ?? "", 10);
	const recall = Number.parseInt(attrs.recall ?? "", 10);
	const onering = Number.parseInt(attrs.onering ?? "", 10);
	return {
		version: Number.isInteger(version) && version > 0 ? version : 1,
		agent: attrs.agent || "unknown",
		kind,
		recall: Number.isInteger(recall) && recall >= 0 ? recall : 0,
		onering: Number.isInteger(onering) && onering >= 0 ? onering : 0,
		...(attrs.meta === "1" || attrs.meta === "true" ? { meta: true } : {}),
	};
}

/** 解析文本中的全部定界上下文块，并同时产出剥离后的纯净用户文本。 */
export function parseVcpContextBlocks(text: string): {
	blocks: VcpParsedContextBlock[];
	cleanText: string;
} {
	const input = (text || "").replace(/\r\n?/g, "\n");
	const blocks: VcpParsedContextBlock[] = [];
	const re = new RegExp(CONTEXT_BLOCK_RE.source, "g");
	let lastIndex = 0;
	const cleanParts: string[] = [];

	for (let m = re.exec(input); m !== null; m = re.exec(input)) {
		const start = m.index;
		const end = start + m[0].length;
		if (start > lastIndex) {
			cleanParts.push(input.slice(lastIndex, start));
		}
		const headerAttrs = m[1] || "";
		const body = (m[2] || "").trim();
		const headerLineEnd = m[0].indexOf("\n");
		const header =
			headerLineEnd >= 0 ? m[0].slice(0, headerLineEnd).trim() : m[0];
		blocks.push({
			raw: m[0],
			header,
			meta: parseHeaderAttrs(headerAttrs),
			body,
			start,
			end,
		});
		lastIndex = end;
	}

	if (lastIndex < input.length) {
		cleanParts.push(input.slice(lastIndex));
	}

	const cleanText = cleanParts
		.join("")
		.replace(/^\n+/, "")
		.replace(/\n+$/, "")
		.trim();

	return { blocks, cleanText };
}

/** 剥离所有 `[VCP_BRIDGE_CTX_START ...]` ... `[/VCP_BRIDGE_CTX_END]` 定界块（防回声、防嵌套）。 */
export function stripVcpContextBlocks(text: string): string {
	return parseVcpContextBlocks(text).cleanText;
}

/** 用单行定界协议包裹上下文并拼接纯净用户原文（自动去重旧块、防嵌套）。 */
export function wrapVcpContextBlock(
	meta: Omit<VcpContextEnvelopeMeta, "version"> & { version?: number },
	body: string,
	userText: string,
): string {
	const cleanUser = stripVcpContextBlocks(userText);
	const cleanBody = sanitizeEnvelopeBody(body);
	if (!cleanBody) return cleanUser;

	const version = meta.version ?? VCP_BRIDGE_CTX_PROTOCOL_VERSION;
	const agent = sanitizeHeaderValue(meta.agent);
	const recall = Math.max(0, Math.floor(meta.recall));
	const onering = Math.max(0, Math.floor(meta.onering));
	const parts = [
		`${VCP_BRIDGE_CTX_START_PREFIX} v=${version}`,
		`agent=${agent}`,
		`kind=${meta.kind}`,
		`recall=${recall}`,
		`onering=${onering}`,
	];
	if (meta.meta) parts.push("meta=1");
	const header = `${parts.join(" ")}]`;
	const envelope = `${header}\n${cleanBody}\n${VCP_BRIDGE_CTX_END}`;
	return cleanUser ? `${envelope}\n\n${cleanUser}` : envelope;
}
