import { createHash } from "node:crypto";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import type { VcpAgentBindingInfo, VcpMemoryConversationMessage } from "@vcpdeck/shared";
import type { AntigravityConversationRecord } from "./conversation-service.js";
import { getTopicById, isOpeningTemplateText } from "./studio-store.js";

/** Hook 入参载荷（Antigravity Stdio JSON）。 */
export interface AgyHookInput {
	conversationId?: string;
	transcriptPath?: string;
	lastUserInput?: string;
	terminationReason?: string;
	isSubagent?: boolean;
	subagentType?: string;
	parentConversationId?: string;
	rootConversationId?: string;
}

interface TranscriptLine {
	type?: string;
	content?: unknown;
	step_index?: number;
	tool_calls?: Array<{
		name?: unknown;
		args?: unknown;
	}>;
}

/** 计算短 SHA-256 摘要，用于会话状态命名与输入去重。 */
export function sha256Short(text: string): string {
	return createHash("sha256")
		.update(text || "")
		.digest("hex")
		.slice(0, 24);
}

/** 规范化空白并按最大字符数截断文本。 */
export function clampText(text: string, limit: number): string {
	const clean = text.replace(/\s+/g, " ").trim();
	if (!clean) return "";
	if (clean.length <= limit) return clean;
	return `${clean.slice(0, Math.max(0, limit - 1))}…`;
}

/** 提取 `[VCP_AGENT_ACTIVE: <AgentName>]` 标记中的角色名。 */
export function extractAgentTag(text: string): string {
	const m = text.match(/\[VCP_AGENT_ACTIVE:\s*([^\]]+)\]/);
	return m ? m[1].trim() : "";
}

/** 从 Antigravity 的包裹文本中提取真实用户请求正文。 */
export function extractUserRequestText(rawContent: string): string {
	let text = rawContent || "";
	if (!text.trim()) return "";

	const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
	if (reqMatch) {
		text = reqMatch[1];
	} else {
		text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, "");
	}

	text = text.replace(/^\s*Attached context:[^\r\n]*\r?\n?/i, "").trim();
	if (/\[VCP_AGENT_ACTIVE:/.test(text)) {
		const sepIdx = text.lastIndexOf("\n---\n");
		if (sepIdx >= 0) {
			text = text.slice(sepIdx + 5).trim();
		} else {
			return "";
		}
	}
	return text.replace(/\r\n?/g, "\n").trim();
}

/** 判断输入是否属于敷衍短语或无意义检索词。 */
export function isTrivialShortInput(text: string): boolean {
	const clean = text.replace(/[\s~～!！?？。.,，、…]+/g, "").trim();
	if (!clean || clean.length < 4) return true;
	return /^(ok|okay|yes|no|好的|收到|明白|谢谢|嗯嗯|行吧|可以|没问题|晚安)$/i.test(
		clean,
	);
}

/** 将本轮文本强脱水压缩，折叠代码块/图片/表格分隔符后限长。 */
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

function readFileSliceLines(
	filePath: string,
	maxTailBytes = 256 * 1024,
): string[] {
	if (!filePath) return [];
	try {
		const stat = statSync(filePath);
		if (!stat.isFile() || stat.size === 0) return [];
		const slice = Math.min(stat.size, maxTailBytes);
		const startOffset = stat.size - slice;
		const fd = openSync(filePath, "r");
		let raw = "";
		try {
			const buf = Buffer.alloc(slice);
			readSync(fd, buf, 0, slice, startOffset);
			raw = buf.toString("utf8");
		} finally {
			closeSync(fd);
		}
		let lines = raw.split("\n");
		if (startOffset > 0 && lines.length > 1) lines = lines.slice(1);
		return lines.filter((l) => l.trim());
	} catch {
		return [];
	}
}

function readHeadLines(filePath: string, maxHeadBytes = 64 * 1024): string[] {
	if (!filePath) return [];
	try {
		const stat = statSync(filePath);
		if (!stat.isFile() || stat.size === 0) return [];
		const slice = Math.min(stat.size, maxHeadBytes);
		const fd = openSync(filePath, "r");
		let raw = "";
		try {
			const buf = Buffer.alloc(slice);
			readSync(fd, buf, 0, slice, 0);
			raw = buf.toString("utf8");
		} finally {
			closeSync(fd);
		}
		return raw.split("\n").filter((l) => l.trim());
	} catch {
		return [];
	}
}

function parseJsonLine(line: string): TranscriptLine | null {
	try {
		const obj = JSON.parse(line) as TranscriptLine;
		return obj && typeof obj === "object" ? obj : null;
	} catch {
		return null;
	}
}

/** 读取对话末尾近期消息，用于 VCPDeck `memory/search` 的 `conversation[]`。 */
export function readConversationTail(
	transcriptPath: string,
	maxMessages = 6,
	perMessageChars = 2000,
): VcpMemoryConversationMessage[] {
	if (!transcriptPath || maxMessages <= 0) return [];
	const lines = readFileSliceLines(transcriptPath, 256 * 1024);
	const collected: VcpMemoryConversationMessage[] = [];
	for (let i = lines.length - 1; i >= 0 && collected.length < maxMessages; i--) {
		const obj = parseJsonLine(lines[i]);
		if (!obj) continue;
		if (obj.type === "USER_INPUT" && typeof obj.content === "string") {
			const text = extractUserRequestText(obj.content);
			if (!text || isOpeningTemplateText(text)) continue;
			collected.unshift({
				role: "user",
				content: clampText(text, perMessageChars),
			});
		} else if (
			obj.type === "PLANNER_RESPONSE" &&
			typeof obj.content === "string" &&
			obj.content.trim()
		) {
			collected.unshift({
				role: "assistant",
				content: clampText(obj.content, perMessageChars),
			});
		}
	}
	return collected.filter(
		(m, idx) =>
			idx === 0 ||
			m.role !== collected[idx - 1].role ||
			m.content !== collected[idx - 1].content,
	);
}

function stripWrappingQuotes(value: string): string {
	const s = value.trim();
	if (
		s.length >= 2 &&
		((s.startsWith('"') && s.endsWith('"')) ||
			(s.startsWith("'") && s.endsWith("'")))
	) {
		try {
			const parsed = JSON.parse(s) as unknown;
			if (typeof parsed === "string") return parsed.trim();
		} catch {
			return s.slice(1, -1).trim();
		}
	}
	return s;
}

/** 判断工具调用是否属于本轮手动触发的 `vcp_onering_sync`。 */
export function isManualOneRingSyncCall(tc: {
	name?: unknown;
	args?: unknown;
}): boolean {
	const name = typeof tc.name === "string" ? tc.name.trim() : "";
	if (!name) return false;
	if (
		name === "vcp_onering_sync" ||
		name.endsWith("__vcp_onering_sync") ||
		name.endsWith(":vcp_onering_sync")
	) {
		return true;
	}
	if (name === "call_mcp_tool") {
		let argsObj: Record<string, unknown> | null = null;
		if (typeof tc.args === "string") {
			try {
				argsObj = JSON.parse(tc.args) as Record<string, unknown>;
			} catch {
				return false;
			}
		} else if (tc.args && typeof tc.args === "object") {
			argsObj = tc.args as Record<string, unknown>;
		}
		if (argsObj) {
			const rawTool = String(
				argsObj.ToolName ?? argsObj.toolName ?? argsObj.tool_name ?? "",
			);
			if (stripWrappingQuotes(rawTool) === "vcp_onering_sync") return true;
		}
	}
	return false;
}

function parseLatestTurnFromLines(lines: string[]): {
	userText: string;
	assistantText: string;
	hasManualOneRingSync: boolean;
	stepIndex: number;
} {
	const parsed = lines
		.map(parseJsonLine)
		.filter((x): x is TranscriptLine => x !== null);
	let lastUserIdx = -1;
	let lastUserText = "";
	let lastUserStep = -1;

	for (let i = parsed.length - 1; i >= 0; i--) {
		const obj = parsed[i];
		if (obj.type === "USER_INPUT" && typeof obj.content === "string") {
			const extracted = extractUserRequestText(obj.content);
			if (extracted) {
				lastUserIdx = i;
				lastUserText = extracted;
				lastUserStep =
					typeof obj.step_index === "number" && Number.isFinite(obj.step_index)
						? obj.step_index
						: i;
				break;
			}
		}
	}

	if (lastUserIdx < 0) {
		return {
			userText: "",
			assistantText: "",
			hasManualOneRingSync: false,
			stepIndex: -1,
		};
	}

	let assistantText = "";
	let hasManualOneRingSync = false;
	for (let i = lastUserIdx + 1; i < parsed.length; i++) {
		const obj = parsed[i];
		if (obj.type !== "PLANNER_RESPONSE") continue;
		if (Array.isArray(obj.tool_calls)) {
			for (const tc of obj.tool_calls) {
				if (tc && isManualOneRingSyncCall(tc)) {
					hasManualOneRingSync = true;
				}
			}
		}
		if (typeof obj.content === "string" && obj.content.trim()) {
			assistantText = obj.content.trim();
		}
	}
	return {
		userText: lastUserText,
		assistantText,
		hasManualOneRingSync,
		stepIndex: lastUserStep,
	};
}

/** 提取 Transcript 中最新一轮完整问答与手动同步标志。 */
export function extractLatestTurn(transcriptPath: string): {
	userText: string;
	assistantText: string;
	hasManualOneRingSync: boolean;
	stepIndex: number;
} {
	const tailLines = readFileSliceLines(transcriptPath, 256 * 1024);
	if (!tailLines.length) {
		return {
			userText: "",
			assistantText: "",
			hasManualOneRingSync: false,
			stepIndex: -1,
		};
	}
	const result = parseLatestTurnFromLines(tailLines);
	if (result.userText) return result;
	const widerLines = readFileSliceLines(transcriptPath, 1024 * 1024);
	return widerLines.length > tailLines.length
		? parseLatestTurnFromLines(widerLines)
		: result;
}

/** 检验 Transcript 头部特征，辅助识别子代理会话。 */
export function inspectTranscriptOrigin(transcriptPath: string): {
	hasUserInput: boolean;
	hasSubagentMessage: boolean;
} {
	if (!transcriptPath) return { hasUserInput: false, hasSubagentMessage: false };
	const headLines = readHeadLines(transcriptPath, 64 * 1024);
	let hasUserInput = false;
	let hasSubagentMessage = false;
	for (let i = 0; i < Math.min(headLines.length, 10); i++) {
		const obj = parseJsonLine(headLines[i]);
		if (!obj) continue;
		if (
			obj.type === "USER_INPUT" &&
			typeof obj.content === "string" &&
			obj.content.trim()
		) {
			hasUserInput = true;
		}
		if (
			obj.type === "SYSTEM_MESSAGE" &&
			typeof obj.content === "string" &&
			/\[Message\]\s+timestamp=[^\r\n]*\bsender=[0-9a-f-]{8,}\b/i.test(
				obj.content,
			)
		) {
			hasSubagentMessage = true;
		}
	}
	return { hasUserInput, hasSubagentMessage };
}

/** 判断当前调用是否处于子代理（Subagent）上下文，防止注入人设与误写流水。 */
export function isSubagentSession(params: {
	hookInput?: AgyHookInput;
	transcriptPath?: string;
	conversationMeta?: AntigravityConversationRecord | Record<string, unknown> | null;
	isSessionStart?: boolean;
	processEnv?: NodeJS.ProcessEnv;
}): boolean {
	const hookInput = params.hookInput ?? {};
	const env = params.processEnv ?? process.env;
	const convId = (
		hookInput.conversationId ||
		env.ANTIGRAVITY_CONVERSATION_ID ||
		""
	).trim();

	if (hookInput.isSubagent === true) return true;
	if (typeof hookInput.subagentType === "string" && hookInput.subagentType.trim()) {
		return true;
	}
	if (
		typeof hookInput.parentConversationId === "string" &&
		hookInput.parentConversationId.trim()
	) {
		return true;
	}
	if (
		typeof hookInput.rootConversationId === "string" &&
		hookInput.rootConversationId.trim() &&
		convId &&
		hookInput.rootConversationId.trim() !== convId
	) {
		return true;
	}
	if ((env.ANTIGRAVITY_PARENT_CONVERSATION_ID || "").trim()) return true;

	const rawConv = params.conversationMeta as Record<string, unknown> | null | undefined;
	const meta =
		(rawConv?.metadata as Record<string, unknown> | undefined) ?? rawConv;
	let confirmedTopLevel = false;
	if (meta && typeof meta === "object") {
		const parentId = String(meta.parentConversationId || "").trim();
		const rootId = String(meta.rootConversationId || "").trim();
		if (parentId) return true;
		if (rootId && convId && rootId !== convId) return true;
		if (rootId && convId && rootId === convId) confirmedTopLevel = true;
	}

	const origin = inspectTranscriptOrigin(params.transcriptPath ?? "");
	if (origin.hasSubagentMessage && !origin.hasUserInput) return true;

	if (params.isSessionStart && !confirmedTopLevel) {
		const rawInput = (hookInput.lastUserInput || "").trim();
		if (!rawInput && !origin.hasUserInput) return true;
	}
	return false;
}

/** 从 Transcript 尾部及头部扫描最近声明的 `[VCP_AGENT_ACTIVE: ...]` 角色。 */
export function detectAgentFromTranscript(transcriptPath: string): string {
	if (!transcriptPath) return "";
	const tailLines = readFileSliceLines(transcriptPath, 128 * 1024);
	for (let i = tailLines.length - 1; i >= 0; i--) {
		const obj = parseJsonLine(tailLines[i]);
		if (
			obj &&
			(obj.type === "USER_INPUT" || obj.type === "SYSTEM_MESSAGE") &&
			typeof obj.content === "string"
		) {
			const found = extractAgentTag(obj.content);
			if (found) return found;
		}
	}
	const headLines = readHeadLines(transcriptPath, 64 * 1024);
	for (let i = 0; i < Math.min(headLines.length, 6); i++) {
		const obj = parseJsonLine(headLines[i]);
		if (
			obj &&
			(obj.type === "USER_INPUT" || obj.type === "SYSTEM_MESSAGE") &&
			typeof obj.content === "string"
		) {
			const found = extractAgentTag(obj.content);
			if (found) return found;
		}
	}
	return "";
}

/**
 * 确定当前会话所属 VCP Agent（多窗口防串台）：
 * 仅按 1) 当前输入 `[VCP_AGENT_ACTIVE: ...]` → 2) 本地 topics 台账 → 3) Transcript 历史声明 解析；
 * 绝不回退全局 `activeAgent`。
 */
export function resolveConversationAgentName(params: {
	conversationId: string;
	lastUserInput: string;
	transcriptPath: string;
	dataDir?: string;
}): string {
	const fromInput = extractAgentTag(params.lastUserInput);
	if (fromInput) return fromInput;
	if (params.conversationId) {
		const topic = getTopicById(params.conversationId, params.dataDir);
		if (topic?.agentName) return topic.agentName;
	}
	return detectAgentFromTranscript(params.transcriptPath);
}

/** 在已加载的角色绑定列表里按名称/maid/id 查找启用角色。 */
export function matchBinding(
	agents: VcpAgentBindingInfo[],
	nameOrId: string,
): VcpAgentBindingInfo | null {
	const clean = nameOrId.trim();
	if (!clean) return null;
	return (
		agents.find((a) => a.name === clean) ??
		agents.find((a) => a.maid === clean) ??
		agents.find((a) => a.id === clean) ??
		null
	);
}
