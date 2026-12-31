import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { VcpAgentBindingInfo } from "@vcpdeck/shared";
import { sha256Short } from "./transcript-parser.js";

/** 五色 VCP 话题路标分类定义。 */
export interface TopicCategory {
	id: string;
	name: string;
	color: string;
}

export const DEFAULT_TOPIC_CATEGORIES: TopicCategory[] = [
	{ id: "project", name: "工程项目", color: "#3b82f6" },
	{ id: "knowledge", name: "知识路标", color: "#8b5cf6" },
	{ id: "pending", name: "待续未完", color: "#f59e0b" },
	{ id: "pinned", name: "重点置顶", color: "#ef4444" },
	{ id: "archived", name: "定案归档", color: "#10b981" },
];

const VALID_CATEGORY_IDS = new Set(DEFAULT_TOPIC_CATEGORIES.map((c) => c.id));
const SENSITIVE_KEY_RE =
	/(?:token|secret|password|passwd|apikey|api_key|authorization|cookie|credential)/i;
const MAX_TOOL_CALL_LOG_LINES = 500;

/** 合法 MCP 网关 Profile slug 正则。 */
const MCP_GATEWAY_PROFILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

/** 规范化 MCP 网关 Profile slug，非法时回落为 `"default"`。 */
export function normalizeMcpGatewayProfile(raw: unknown): string {
	if (typeof raw !== "string") return "default";
	const trimmed = raw.trim();
	return MCP_GATEWAY_PROFILE_RE.test(trimmed) ? trimmed : "default";
}

/** 插件本地设置（全局默认激活角色、用户名、界面偏好与内嵌 MCP 开关）。 */
export interface StudioSettings {
	activeAgent: string;
	defaultUserName: string;
	accentByAgent: Record<string, string>;
	/** 是否内嵌暴露 VCPDeck MCP 网关工具（默认 true）。 */
	mcpGatewayEnabled: boolean;
	/** VCPDeck MCP 网关挂载的 Profile slug（默认 "default"）。 */
	mcpGatewayProfile: string;
	/** 是否内嵌暴露本机 ProjectForge (`pf_*`) 工具（默认 true）。 */
	pfLocalEnabled: boolean;
	/** 已从 VCPDeck Server 自动同步的配置版本号（ADR-0087）。 */
	syncedConfigVersion?: number;
	/** 最近一次从 Server 拉取配置时间 ISO。 */
	lastConfigSyncAt?: string;
	/** 最近一次同步配置的 Server Origin。 */
	lastConfigSyncServer?: string;
	/** 是否在连接或刷新时自动从 Server 拉取新版配置（默认 true）。 */
	autoSyncConfig?: boolean;
	/** 是否在每轮用户发话时按语义自动展开匹配的 VCP SkillBridge 技能（默认 true，ADR-0088）。 */
	vcpSkillsAutoExpand?: boolean;
	/** 可选：自定义 AGY 本地 VCP Skills 同步目录。 */
	vcpSkillsLocalSyncDir?: string;
}

/** 单条本地 VCP 话题台账。 */
export interface StudioTopic {
	id: string;
	agentName: string;
	title: string;
	categoryId: string | null;
	note: string;
	pinned: boolean;
	archived: boolean;
	deleteProtected: boolean;
	lastUserInput: string;
	createdAt: string;
	updatedAt: string;
	leftSynced: boolean;
}

/** 话题存储结构。 */
export interface TopicStoreFile {
	version: 1;
	categories: TopicCategory[];
	topics: StudioTopic[];
}

/** 按会话隔离的 Hook 状态（防重、滑窗去重、OneRing 水位与 Horon 开局唤醒标记）。 */
export interface HookSessionState {
	lastRecalledInputHash: string;
	recentInjected: Array<{ at: number; keys: string[] }>;
	recentHoronHints?: Array<{ at: number; keys: string[] }>;
	recentVcpSkills?: Array<{ at: number; keys: string[] }>;
	lastSyncedTurnHash: string;
	lastSeenOneRingId: number;
	horonLoginInjectedAt?: number;
}

/** 本地记录的 VCP 工具调用实况条目（脱敏）。 */
export interface LocalToolCallRecord {
	id: string;
	timestamp: string;
	toolName: string;
	agentName: string;
	command: string;
	summary: string;
	status: "success" | "failure";
	durationMs: number;
	argsPreview: Record<string, unknown>;
	resultPreview: string;
	errorMessage?: string;
}

/** 解析插件本地运行数据目录。 */
export function resolveStudioDataDir(customDir?: string): string {
	if (customDir) return customDir;
	if (process.env.VCPDECK_STUDIO_DATA_DIR?.trim()) {
		return process.env.VCPDECK_STUDIO_DATA_DIR.trim();
	}
	return join(homedir(), ".vcpdeck", "agy-studio");
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
	try {
		if (!existsSync(filePath)) return fallback;
		return JSON.parse(readFileSync(filePath, "utf8")) as T;
	} catch {
		return fallback;
	}
}

function writeJsonAtomic(filePath: string, data: unknown): void {
	try {
		mkdirSync(dirname(filePath), { recursive: true });
		const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random()
			.toString(16)
			.slice(2, 6)}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
		renameSync(tmp, filePath);
	} catch {
		/* 非阻塞本地存储容错 */
	}
}

/** 加载全局激活与 UI 偏好设置。 */
export function loadSettings(dataDir?: string): StudioSettings {
	const p = join(resolveStudioDataDir(dataDir), "settings.json");
	const raw = readJsonSafe<Partial<StudioSettings>>(p, {});
	return {
		activeAgent: typeof raw.activeAgent === "string" ? raw.activeAgent.trim() : "",
		defaultUserName:
			typeof raw.defaultUserName === "string" && raw.defaultUserName.trim()
				? raw.defaultUserName.trim()
				: "User",
		accentByAgent:
			raw.accentByAgent && typeof raw.accentByAgent === "object"
				? raw.accentByAgent
				: {},
		mcpGatewayEnabled: raw.mcpGatewayEnabled !== false,
		mcpGatewayProfile: normalizeMcpGatewayProfile(raw.mcpGatewayProfile),
		pfLocalEnabled: raw.pfLocalEnabled !== false,
		...(typeof raw.syncedConfigVersion === "number" &&
		Number.isInteger(raw.syncedConfigVersion) &&
		raw.syncedConfigVersion >= 0
			? { syncedConfigVersion: raw.syncedConfigVersion }
			: {}),
		...(typeof raw.lastConfigSyncAt === "string" && raw.lastConfigSyncAt
			? { lastConfigSyncAt: raw.lastConfigSyncAt }
			: {}),
		...(typeof raw.lastConfigSyncServer === "string" && raw.lastConfigSyncServer
			? { lastConfigSyncServer: raw.lastConfigSyncServer }
			: {}),
		autoSyncConfig: raw.autoSyncConfig !== false,
		vcpSkillsAutoExpand: raw.vcpSkillsAutoExpand !== false,
		...(typeof raw.vcpSkillsLocalSyncDir === "string" &&
		raw.vcpSkillsLocalSyncDir.trim()
			? { vcpSkillsLocalSyncDir: raw.vcpSkillsLocalSyncDir.trim() }
			: {}),
	};
}

/** 原子保存全局激活与 UI 偏好设置。 */
export function saveSettings(settings: StudioSettings, dataDir?: string): void {
	const p = join(resolveStudioDataDir(dataDir), "settings.json");
	writeJsonAtomic(p, settings);
}

interface AgentsCacheFile {
	updatedAt: string;
	server?: string;
	agents: VcpAgentBindingInfo[];
}

/** 保存已启用角色绑定本地热缓存（供 SessionStart 超时或断网降级）。 */
export function saveCachedAgents(
	agents: VcpAgentBindingInfo[],
	server?: string,
	dataDir?: string,
): void {
	const p = join(resolveStudioDataDir(dataDir), "agents-cache.json");
	writeJsonAtomic(p, {
		updatedAt: new Date().toISOString(),
		...(server ? { server } : {}),
		agents,
	} satisfies AgentsCacheFile);
}

/** 写入或更新单个角色热缓存条目。 */
export function upsertCachedAgent(
	agent: VcpAgentBindingInfo,
	server?: string,
	dataDir?: string,
): void {
	const current = loadCachedAgentsFile(dataDir);
	const next = current.agents.filter(
		(a) => a.id !== agent.id && a.name !== agent.name,
	);
	next.push(agent);
	next.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
	saveCachedAgents(next, server ?? current.server, dataDir);
}

function loadCachedAgentsFile(dataDir?: string): AgentsCacheFile {
	const p = join(resolveStudioDataDir(dataDir), "agents-cache.json");
	const raw = readJsonSafe<Partial<AgentsCacheFile>>(p, {});
	return {
		updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
		server: typeof raw.server === "string" ? raw.server : undefined,
		agents: Array.isArray(raw.agents) ? raw.agents : [],
	};
}

/** 读取本地缓存的角色清单（可按 server 过滤，避免环境切换串缓存）。 */
export function loadCachedAgents(
	server?: string,
	dataDir?: string,
): VcpAgentBindingInfo[] {
	const file = loadCachedAgentsFile(dataDir);
	if (server && file.server && file.server !== server) {
		return [];
	}
	return file.agents;
}

/** 从本地热缓存查找指定角色绑定。 */
export function findCachedAgent(
	nameOrId: string,
	server?: string,
	dataDir?: string,
): VcpAgentBindingInfo | null {
	const key = nameOrId.trim();
	if (!key) return null;
	const list = loadCachedAgents(server, dataDir);
	return (
		list.find((a) => a.name === key) ??
		list.find((a) => a.maid === key) ??
		list.find((a) => a.id === key) ??
		null
	);
}

function escapeRegExp(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 去除标题中已有的 `[AgentName]` 前缀。 */
export function stripAgentPrefix(agentName: string, rawTitle: string): string {
	const clean = rawTitle.trim();
	if (!clean || !agentName) return clean;
	const re = new RegExp(`^(?:\\[${escapeRegExp(agentName)}\\]\\s*)+`);
	return clean.replace(re, "").trim();
}

/** 规范化左侧栏标题为 `[AgentName] 主题`。 */
export function formatAgentTitle(agentName: string, rawTitle: string): string {
	const agent = agentName.trim();
	const base = stripAgentPrefix(agent, rawTitle);
	if (!agent) return base || "新话题";
	return `[${agent}] ${base || "新话题"}`;
}

/** 判断文本是否为面板跳转或开场模板提示词，避免污染话题摘要与被动召回。 */
export function isOpeningTemplateText(text: string): boolean {
	const clean = text.trim();
	if (!clean) return true;
	if (/^\[VCP_AGENT_ACTIVE:/i.test(clean)) return true;
	if (/^(?:\[[^\]]+\]\s*)?请以[「『"]?[^」』"\s]+[」』"]?的身份简短回应/.test(clean))
		return true;
	if (/^请在本话题开场后把本对话标题规范为/.test(clean)) return true;
	if (/^请用内置\s*conversations\s*技能/.test(clean)) return true;
	if (/^请直接输出这条可点击跳转链接/.test(clean)) return true;
	return false;
}

/** 判断标题是否仍处于默认占位状态。 */
export function isPlaceholderTitle(agentName: string, title: string): boolean {
	const base = stripAgentPrefix(agentName, title);
	if (!base) return true;
	if (/^(新话题|新对话|\(未命名话题\))(\s+\d{2}:\d{2})?$/.test(base)) return true;
	return isOpeningTemplateText(base);
}

/** 从用户输入中提炼简洁易读的短标题（清洗反引号/路径/礼貌前缀与多余标点）。 */
export function summarizeTopicTitle(rawInput: string, maxLen = 22): string {
	let clean = (rawInput || "")
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`+/g, "")
		.replace(/[#*_~>\[\]]+/g, " ")
		.replace(/[A-Za-z]:\\[^\s]+/g, (p) => {
			const segs = p.split(/[\\/]/).filter(Boolean);
			return segs[segs.length - 1] || "";
		})
		.replace(/^(?:请(?:你)?(?:帮我)?|麻烦|帮我|请问|你看看)\s*/i, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!clean) return "新话题";
	const firstLine = clean.split(/[。\n！？!?]/)[0]?.trim() || clean;
	if (firstLine.length <= maxLen) return firstLine;
	return `${firstLine.slice(0, maxLen).trim()}…`;
}

function normalizeTopic(raw: Partial<StudioTopic>): StudioTopic | null {
	const id = String(raw.id || "").trim();
	const agentName = String(raw.agentName || "").trim();
	if (!id || !agentName) return null;
	const categoryId =
		typeof raw.categoryId === "string" && VALID_CATEGORY_IDS.has(raw.categoryId)
			? raw.categoryId
			: null;
	const now = new Date().toISOString();
	return {
		id,
		agentName,
		title: formatAgentTitle(agentName, raw.title || "新话题"),
		categoryId,
		note:
			typeof raw.note === "string"
				? raw.note.replace(/\r\n?/g, "\n").trim().slice(0, 300)
				: "",
		pinned: Boolean(raw.pinned),
		archived: Boolean(raw.archived),
		deleteProtected: Boolean(raw.deleteProtected),
		lastUserInput:
			typeof raw.lastUserInput === "string"
				? raw.lastUserInput.replace(/\s+/g, " ").trim().slice(0, 140)
				: "",
		createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : now,
		updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : now,
		leftSynced: Boolean(raw.leftSynced),
	};
}

/** 加载话题台账文件。 */
export function loadTopicStore(dataDir?: string): TopicStoreFile {
	const p = join(resolveStudioDataDir(dataDir), "topics.json");
	const parsed = readJsonSafe<Partial<TopicStoreFile>>(p, {});
	const topics = Array.isArray(parsed.topics)
		? parsed.topics.map(normalizeTopic).filter((x): x is StudioTopic => x !== null)
		: [];
	return {
		version: 1,
		categories: DEFAULT_TOPIC_CATEGORIES.map((c) => ({ ...c })),
		topics,
	};
}

function saveTopicStore(store: TopicStoreFile, dataDir?: string): void {
	const p = join(resolveStudioDataDir(dataDir), "topics.json");
	writeJsonAtomic(p, {
		version: 1,
		categories: DEFAULT_TOPIC_CATEGORIES.map((c) => ({ ...c })),
		topics: store.topics
			.map(normalizeTopic)
			.filter((x): x is StudioTopic => x !== null),
	} satisfies TopicStoreFile);
}

/** 新增或更新一条本地 VCP 话题记录。 */
export function upsertTopic(
	entry: Partial<StudioTopic> & { id: string; forceTitle?: boolean },
	dataDir?: string,
): StudioTopic {
	const store = loadTopicStore(dataDir);
	const id = entry.id.trim();
	if (!id) throw new Error("Missing topic conversationId.");

	const idx = store.topics.findIndex((t) => t.id === id);
	const now = new Date().toISOString();
	if (idx >= 0) {
		const prev = store.topics[idx];
		const nextAgent = (entry.agentName || prev.agentName).trim();
		const incomingTitle = typeof entry.title === "string" ? entry.title.trim() : "";
		let nextTitle = prev.title;
		if (incomingTitle) {
			const incomingIsPlaceholder = isPlaceholderTitle(nextAgent, incomingTitle);
			const prevIsPlaceholder = isPlaceholderTitle(nextAgent, prev.title);
			if (!incomingIsPlaceholder || prevIsPlaceholder || entry.forceTitle) {
				nextTitle = formatAgentTitle(nextAgent, incomingTitle);
			}
		}
		const updated = normalizeTopic({
			...prev,
			agentName: nextAgent,
			title: nextTitle,
			categoryId:
				entry.categoryId !== undefined ? entry.categoryId : prev.categoryId,
			note: typeof entry.note === "string" ? entry.note : prev.note,
			pinned: typeof entry.pinned === "boolean" ? entry.pinned : prev.pinned,
			archived:
				typeof entry.archived === "boolean" ? entry.archived : prev.archived,
			deleteProtected:
				typeof entry.deleteProtected === "boolean"
					? entry.deleteProtected
					: prev.deleteProtected,
			lastUserInput:
				typeof entry.lastUserInput === "string" && entry.lastUserInput.trim()
					? entry.lastUserInput
					: prev.lastUserInput,
			updatedAt: entry.updatedAt || now,
			leftSynced:
				typeof entry.leftSynced === "boolean"
					? entry.leftSynced
					: prev.leftSynced,
		});
		if (!updated) throw new Error("Failed to normalize updated topic.");
		store.topics[idx] = updated;
		saveTopicStore(store, dataDir);
		return updated;
	}

	const agentName = (entry.agentName || "").trim();
	if (!agentName) throw new Error("Missing agentName for new topic.");
	const created = normalizeTopic({
		...entry,
		id,
		agentName,
		createdAt: entry.createdAt || now,
		updatedAt: entry.updatedAt || now,
	});
	if (!created) throw new Error("Failed to normalize new topic.");
	store.topics.unshift(created);
	saveTopicStore(store, dataDir);
	return created;
}

/** 按 conversationId 更新已有话题属性。 */
export function updateTopic(
	id: string,
	patch: Partial<StudioTopic>,
	dataDir?: string,
): StudioTopic {
	const store = loadTopicStore(dataDir);
	const idx = store.topics.findIndex((t) => t.id === id.trim());
	if (idx < 0) throw new Error(`未找到话题: ${id}`);
	const prev = store.topics[idx];
	const nextAgent =
		typeof patch.agentName === "string" && patch.agentName.trim()
			? patch.agentName.trim()
			: prev.agentName;
	const titleChanged =
		typeof patch.title === "string" && patch.title.trim().length > 0;
	const updated = normalizeTopic({
		...prev,
		...patch,
		agentName: nextAgent,
		title: titleChanged
			? formatAgentTitle(nextAgent, patch.title ?? "")
			: formatAgentTitle(nextAgent, prev.title),
		updatedAt: patch.updatedAt || new Date().toISOString(),
		leftSynced:
			typeof patch.leftSynced === "boolean"
				? patch.leftSynced
				: titleChanged ||
					  typeof patch.pinned === "boolean" ||
					  typeof patch.archived === "boolean"
					? false
					: prev.leftSynced,
	});
	if (!updated) throw new Error("Invalid topic update.");
	store.topics[idx] = updated;
	saveTopicStore(store, dataDir);
	return updated;
}

/** 删除本地话题记录（受 deleteProtected 保护）。 */
export function deleteTopic(
	id: string,
	options: { force?: boolean } = {},
	dataDir?: string,
): { deleted: boolean; reason?: string; topic?: StudioTopic } {
	const store = loadTopicStore(dataDir);
	const idx = store.topics.findIndex((t) => t.id === id.trim());
	if (idx < 0) return { deleted: false, reason: "not_found" };
	const target = store.topics[idx];
	if (target.deleteProtected && !options.force) {
		throw new Error(`话题「${target.title}」已开启防误删保护，请先解锁再删除。`);
	}
	store.topics.splice(idx, 1);
	saveTopicStore(store, dataDir);
	return { deleted: true, topic: target };
}

/** 批量删除本地话题记录（默认跳过开启防误删锁的条目，除非 `force: true`）。 */
export function deleteTopicsBatch(
	ids: string[],
	options: { force?: boolean } = {},
	dataDir?: string,
): {
	deletedIds: string[];
	skippedProtectedIds: string[];
	notFoundIds: string[];
} {
	const want = new Set(ids.map((x) => String(x || "").trim()).filter(Boolean));
	if (want.size === 0) {
		return { deletedIds: [], skippedProtectedIds: [], notFoundIds: [] };
	}
	const store = loadTopicStore(dataDir);
	const foundIds = new Set<string>();
	const deletedIds: string[] = [];
	const skippedProtectedIds: string[] = [];
	const remaining: StudioTopic[] = [];

	for (const topic of store.topics) {
		if (!want.has(topic.id)) {
			remaining.push(topic);
			continue;
		}
		foundIds.add(topic.id);
		if (topic.deleteProtected && !options.force) {
			skippedProtectedIds.push(topic.id);
			remaining.push(topic);
		} else {
			deletedIds.push(topic.id);
		}
	}

	const notFoundIds = [...want].filter((id) => !foundIds.has(id));
	if (deletedIds.length > 0) {
		store.topics = remaining;
		saveTopicStore(store, dataDir);
	}
	return { deletedIds, skippedProtectedIds, notFoundIds };
}

/** 批量更新本地话题字段（分类 / 归档 / 置顶）。 */
export function updateTopicsBatch(
	ids: string[],
	patch: {
		categoryId?: string | null;
		archived?: boolean;
		pinned?: boolean;
	},
	dataDir?: string,
): { updatedCount: number } {
	const want = new Set(ids.map((x) => String(x || "").trim()).filter(Boolean));
	if (want.size === 0) return { updatedCount: 0 };
	const store = loadTopicStore(dataDir);
	const now = new Date().toISOString();
	let updatedCount = 0;

	store.topics = store.topics.map((t) => {
		if (!want.has(t.id)) return t;
		const normalized = normalizeTopic({
			...t,
			...(patch.categoryId !== undefined ? { categoryId: patch.categoryId } : {}),
			...(patch.archived !== undefined ? { archived: patch.archived } : {}),
			...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
			updatedAt: now,
		});
		if (!normalized) return t;
		updatedCount += 1;
		return normalized;
	});

	if (updatedCount > 0) {
		saveTopicStore(store, dataDir);
	}
	return { updatedCount };
}

/** 按会话 ID 读取单个话题绑定。 */
export function getTopicById(id: string, dataDir?: string): StudioTopic | null {
	const store = loadTopicStore(dataDir);
	return store.topics.find((t) => t.id === id.trim()) ?? null;
}

/** 汇总按 Agent 统计的话题数量。 */
export function getTopicCounts(
	dataDir?: string,
): Record<string, { active: number; archived: number; total: number }> {
	const store = loadTopicStore(dataDir);
	const counts: Record<
		string,
		{ active: number; archived: number; total: number }
	> = {};
	for (const t of store.topics) {
		if (!counts[t.agentName]) {
			counts[t.agentName] = { active: 0, archived: 0, total: 0 };
		}
		counts[t.agentName].total += 1;
		if (t.archived) counts[t.agentName].archived += 1;
		else counts[t.agentName].active += 1;
	}
	return counts;
}

/** 按 Agent、分类与关键字筛选并排序话题列表。 */
export function listTopicsByAgent(
	agentName: string,
	options: {
		includeArchived?: boolean;
		categoryId?: string | null;
		pinnedOnly?: boolean;
		query?: string;
	} = {},
	dataDir?: string,
): {
	categories: TopicCategory[];
	countsByAgent: Record<
		string,
		{ active: number; archived: number; total: number }
	>;
	topics: StudioTopic[];
} {
	const store = loadTopicStore(dataDir);
	const name = agentName.trim();
	const q = (options.query ?? "").trim().toLowerCase();
	const topics = store.topics
		.filter((t) => !name || t.agentName === name)
		.filter((t) => Boolean(options.includeArchived) || !t.archived)
		.filter((t) => !options.pinnedOnly || t.pinned)
		.filter((t) => !options.categoryId || t.categoryId === options.categoryId)
		.filter((t) => {
			if (!q) return true;
			return (
				t.title.toLowerCase().includes(q) ||
				t.note.toLowerCase().includes(q) ||
				t.lastUserInput.toLowerCase().includes(q)
			);
		})
		.sort((a, b) => {
			if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
			return b.updatedAt.localeCompare(a.updatedAt);
		});
	return {
		categories: store.categories,
		countsByAgent: getTopicCounts(dataDir),
		topics,
	};
}

function sessionStatePath(conversationId: string, dataDir?: string): string {
	return join(
		resolveStudioDataDir(dataDir),
		"sessions",
		`session-${sha256Short(conversationId)}.json`,
	);
}

/** 读取指定会话的 Hook 去重与水位状态。 */
export function loadSessionState(
	conversationId: string,
	dataDir?: string,
): HookSessionState {
	const raw = readJsonSafe<Partial<HookSessionState>>(
		sessionStatePath(conversationId, dataDir),
		{},
	);
	return {
		lastRecalledInputHash: String(raw.lastRecalledInputHash || ""),
		recentInjected: Array.isArray(raw.recentInjected) ? raw.recentInjected : [],
		...(Array.isArray(raw.recentHoronHints)
			? { recentHoronHints: raw.recentHoronHints }
			: {}),
		lastSyncedTurnHash: String(raw.lastSyncedTurnHash || ""),
		lastSeenOneRingId:
			typeof raw.lastSeenOneRingId === "number" &&
			Number.isSafeInteger(raw.lastSeenOneRingId)
				? raw.lastSeenOneRingId
				: 0,
		...(typeof raw.horonLoginInjectedAt === "number" &&
		Number.isFinite(raw.horonLoginInjectedAt)
			? { horonLoginInjectedAt: raw.horonLoginInjectedAt }
			: {}),
	};
}

/** 保存指定会话的 Hook 状态。 */
export function saveSessionState(
	conversationId: string,
	state: HookSessionState,
	dataDir?: string,
): void {
	writeJsonAtomic(sessionStatePath(conversationId, dataDir), state);
}

function cooldownPath(scopeKey: string, dataDir?: string): string {
	return join(
		resolveStudioDataDir(dataDir),
		"cooldowns",
		`cooldown-${sha256Short(scopeKey)}.json`,
	);
}

/** 检查指定作用域是否处于冷却期。 */
export function inCooldown(
	scopeKey: string,
	cooldownMs: number,
	dataDir?: string,
): boolean {
	if (cooldownMs <= 0) return false;
	const state = readJsonSafe<{ failedAt?: number } | null>(
		cooldownPath(scopeKey, dataDir),
		null,
	);
	return Boolean(
		state &&
			typeof state.failedAt === "number" &&
			Date.now() - state.failedAt < cooldownMs,
	);
}

/** 标记指定作用域失败时间以启用冷却保护。 */
export function markFailure(scopeKey: string, dataDir?: string): void {
	writeJsonAtomic(cooldownPath(scopeKey, dataDir), { failedAt: Date.now() });
}

/** 清除失败冷却记录。 */
export function clearFailure(scopeKey: string, dataDir?: string): void {
	try {
		rmSync(cooldownPath(scopeKey, dataDir), { force: true });
	} catch {
		/* ignore */
	}
}

/** 递归脱敏记录中的敏感键名。 */
export function redactValue(value: unknown, depth = 0): unknown {
	if (value === null || value === undefined || typeof value !== "object") {
		return value;
	}
	if (depth > 5) return "[Nested]";
	if (Array.isArray(value)) {
		return value.map((item) => redactValue(item, depth + 1));
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		out[k] = SENSITIVE_KEY_RE.test(k) ? "***" : redactValue(v, depth + 1);
	}
	return out;
}

/** 向本地环回 JSONL 日志追加一条脱敏调用实况。 */
export function appendToolCallRecord(
	record: LocalToolCallRecord,
	dataDir?: string,
): void {
	try {
		const p = join(resolveStudioDataDir(dataDir), "tool-calls.jsonl");
		mkdirSync(dirname(p), { recursive: true });
		const sanitized: LocalToolCallRecord = {
			...record,
			argsPreview: redactValue(record.argsPreview) as Record<string, unknown>,
		};
		appendFileSync(p, `${JSON.stringify(sanitized)}\n`, "utf8");
		// 控制文件体积不超过上限
		const lines = readFileSync(p, "utf8").split("\n").filter(Boolean);
		if (lines.length > MAX_TOOL_CALL_LOG_LINES) {
			const trimmed = lines.slice(-MAX_TOOL_CALL_LOG_LINES).join("\n");
			writeFileSync(p, `${trimmed}\n`, "utf8");
		}
	} catch {
		/* 非阻塞审计记录 */
	}
}

/** 分页筛选读取本地工具调用实况记录（最新在前）。 */
export function listToolCallRecords(
	options: {
		limit?: number;
		agentName?: string;
		status?: "all" | "success" | "failure";
		includeOneRing?: boolean;
		search?: string;
	} = {},
	dataDir?: string,
): LocalToolCallRecord[] {
	const p = join(resolveStudioDataDir(dataDir), "tool-calls.jsonl");
	if (!existsSync(p)) return [];
	try {
		const rawLines = readFileSync(p, "utf8").split("\n").filter(Boolean);
		const parsed: LocalToolCallRecord[] = [];
		for (let i = rawLines.length - 1; i >= 0; i--) {
			try {
				const rec = JSON.parse(rawLines[i]) as LocalToolCallRecord;
				if (!rec || typeof rec !== "object") continue;
				if (
					!options.includeOneRing &&
					(rec.toolName === "vcp_onering_read" ||
						rec.toolName === "vcp_onering_sync")
				) {
					continue;
				}
				if (options.agentName && rec.agentName !== options.agentName) continue;
				if (options.status && options.status !== "all" && rec.status !== options.status) {
					continue;
				}
				if (options.search) {
					const q = options.search.toLowerCase();
					const blob =
						`${rec.toolName} ${rec.command} ${rec.summary} ${rec.resultPreview}`.toLowerCase();
					if (!blob.includes(q)) continue;
				}
				parsed.push(rec);
				if (parsed.length >= (options.limit ?? 30)) break;
			} catch {
				/* 跳过坏行 */
			}
		}
		return parsed;
	} catch {
		return [];
	}
}

/** 按 ID 查找本地单条调用详情。 */
export function getToolCallRecordById(
	id: string,
	dataDir?: string,
): LocalToolCallRecord | null {
	const p = join(resolveStudioDataDir(dataDir), "tool-calls.jsonl");
	if (!existsSync(p)) return null;
	try {
		const rawLines = readFileSync(p, "utf8").split("\n").filter(Boolean);
		for (let i = rawLines.length - 1; i >= 0; i--) {
			try {
				const rec = JSON.parse(rawLines[i]) as LocalToolCallRecord;
				if (rec?.id === id) return rec;
			} catch {
				/* ignore */
			}
		}
		return null;
	} catch {
		return null;
	}
}
