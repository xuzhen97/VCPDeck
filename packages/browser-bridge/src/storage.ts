import type {
	BrowserBridgeRuntimeCache,
	BrowserBridgeSettings,
	BrowserSessionState,
} from "./protocol.js";
import { normalizeServerOrigin } from "./protocol.js";

export const SETTINGS_STORAGE_KEY = "vcpdeck.bridge.settings.v1";
export const SESSIONS_STORAGE_KEY = "vcpdeck.bridge.sessions.v1";
export const RUNTIME_STORAGE_KEY = "vcpdeck.bridge.runtime.v1";

/** 会话隔离表最大保留条数（LRU 淘汰）。 */
export const MAX_STORED_SESSIONS = 200;

/** 抽象本地存储接口，兼容 chrome.storage.local 与单测内存实现。 */
export interface StorageAreaLike {
	get(
		keys?: string | string[] | Record<string, unknown> | null,
	): Promise<Record<string, unknown>>;
	set(items: Record<string, unknown>): Promise<void>;
}

/** 创建测试用内存 StorageAreaLike。 */
export function createMemoryStorage(
	initial: Record<string, unknown> = {},
): StorageAreaLike {
	const map = new Map<string, unknown>(Object.entries(initial));
	return {
		async get(keys) {
			const out: Record<string, unknown> = {};
			if (keys == null) {
				for (const [k, v] of map.entries()) out[k] = structuredClone(v);
				return out;
			}
			const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
			for (const k of list) {
				if (map.has(k)) out[k] = structuredClone(map.get(k));
			}
			return out;
		},
		async set(items) {
			for (const [k, v] of Object.entries(items)) {
				map.set(k, structuredClone(v));
			}
		},
	};
}

export const DEFAULT_BROWSER_BRIDGE_SETTINGS: BrowserBridgeSettings = {
	serverOrigin: "",
	bearerToken: "",
	enabled: true,
	defaultAgentName: "",
	autoBindNewChat: false,
	personaMode: "inject-once",
	frontendSource: "GeminiWeb",
	senderName: "",
	preSendTimeoutMs: 3500,
	sessionStartTimeoutMs: 4500,
	maxRecallChars: 3500,
	foldContextInBubbles: true,
	autoSyncOneRing: true,
};

function clampInt(
	raw: unknown,
	fallback: number,
	min: number,
	max: number,
): number {
	const n = typeof raw === "number" ? raw : Number(raw);
	if (!Number.isFinite(n)) return fallback;
	return Math.min(max, Math.max(min, Math.round(n)));
}

/** 规范化并合并全局设置。 */
export function sanitizeSettings(
	raw: unknown,
	base: BrowserBridgeSettings = DEFAULT_BROWSER_BRIDGE_SETTINGS,
): BrowserBridgeSettings {
	const obj =
		raw && typeof raw === "object" && !Array.isArray(raw)
			? (raw as Record<string, unknown>)
			: {};
	let serverOrigin = base.serverOrigin;
	if (typeof obj.serverOrigin === "string") {
		const trimmed = obj.serverOrigin.trim();
		serverOrigin = trimmed ? normalizeServerOrigin(trimmed) : "";
	}
	const personaMode =
		obj.personaMode === "gem-managed" || obj.personaMode === "inject-once"
			? obj.personaMode
			: base.personaMode;
	return {
		serverOrigin,
		bearerToken:
			typeof obj.bearerToken === "string"
				? obj.bearerToken.trim()
				: base.bearerToken,
		enabled: typeof obj.enabled === "boolean" ? obj.enabled : base.enabled,
		defaultAgentName:
			typeof obj.defaultAgentName === "string"
				? obj.defaultAgentName.trim().slice(0, 64)
				: base.defaultAgentName,
		autoBindNewChat:
			typeof obj.autoBindNewChat === "boolean"
				? obj.autoBindNewChat
				: base.autoBindNewChat,
		personaMode,
		frontendSource:
			typeof obj.frontendSource === "string" && obj.frontendSource.trim()
				? obj.frontendSource.trim().slice(0, 48)
				: base.frontendSource,
		senderName:
			typeof obj.senderName === "string"
				? obj.senderName.trim().slice(0, 64)
				: base.senderName,
		preSendTimeoutMs: clampInt(
			obj.preSendTimeoutMs,
			base.preSendTimeoutMs,
			1500,
			8000,
		),
		sessionStartTimeoutMs: clampInt(
			obj.sessionStartTimeoutMs,
			base.sessionStartTimeoutMs,
			2000,
			10000,
		),
		maxRecallChars: clampInt(
			obj.maxRecallChars,
			base.maxRecallChars,
			1000,
			8000,
		),
		foldContextInBubbles:
			typeof obj.foldContextInBubbles === "boolean"
				? obj.foldContextInBubbles
				: base.foldContextInBubbles,
		autoSyncOneRing:
			typeof obj.autoSyncOneRing === "boolean"
				? obj.autoSyncOneRing
				: base.autoSyncOneRing,
	};
}

/** 构造一条新的会话隔离状态。 */
export function createEmptySessionState(
	conversationId: string,
	agentName = "",
	nowMs = Date.now(),
): BrowserSessionState {
	return {
		conversationId,
		agentName,
		sessionInitialized: false,
		lastSeenOneRingId: 0,
		recentInjected: [],
		turnSeq: 0,
		lastRecalledInputHash: "",
		lastSyncedTurnHash: "",
		paused: false,
		updatedAt: nowMs,
	};
}

/** 浏览器扩展本机状态仓库（封装 settings / sessions LRU / runtime cache）。 */
export class BridgeStorage {
	constructor(private readonly area: StorageAreaLike) {}

	async loadSettings(): Promise<BrowserBridgeSettings> {
		const res = await this.area.get(SETTINGS_STORAGE_KEY);
		try {
			return sanitizeSettings(res[SETTINGS_STORAGE_KEY]);
		} catch {
			return { ...DEFAULT_BROWSER_BRIDGE_SETTINGS };
		}
	}

	async saveSettingsPatch(
		patch: Partial<BrowserBridgeSettings>,
	): Promise<BrowserBridgeSettings> {
		const current = await this.loadSettings();
		const next = sanitizeSettings(patch, current);
		await this.area.set({ [SETTINGS_STORAGE_KEY]: next });
		return next;
	}

	async loadSessionsMap(): Promise<Record<string, BrowserSessionState>> {
		const res = await this.area.get(SESSIONS_STORAGE_KEY);
		const raw = res[SESSIONS_STORAGE_KEY];
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
			return {};
		}
		return { ...(raw as Record<string, BrowserSessionState>) };
	}

	async getSession(
		sessionKey: string,
	): Promise<BrowserSessionState | null> {
		if (!sessionKey) return null;
		const map = await this.loadSessionsMap();
		return map[sessionKey] ?? null;
	}

	async upsertSession(
		sessionKey: string,
		state: BrowserSessionState,
		maxSessions = MAX_STORED_SESSIONS,
	): Promise<BrowserSessionState> {
		const map = await this.loadSessionsMap();
		const nextState: BrowserSessionState = {
			...state,
			conversationId: sessionKey,
			updatedAt: Date.now(),
		};
		map[sessionKey] = nextState;

		// LRU 淘汰超限旧会话
		const entries = Object.entries(map);
		if (entries.length > maxSessions) {
			entries.sort((a, b) => (a[1]?.updatedAt ?? 0) - (b[1]?.updatedAt ?? 0));
			const removeCount = entries.length - maxSessions;
			for (let i = 0; i < removeCount; i++) {
				delete map[entries[i][0]];
			}
		}

		await this.area.set({ [SESSIONS_STORAGE_KEY]: map });
		return nextState;
	}

	/** 将 `/app` 草稿会话状态原子迁移到正式 `/app/<convId>`。 */
	async migrateSession(
		fromKey: string,
		toKey: string,
	): Promise<BrowserSessionState | null> {
		if (!fromKey || !toKey || fromKey === toKey) {
			return this.getSession(toKey || fromKey);
		}
		const map = await this.loadSessionsMap();
		const existingTarget = map[toKey];
		const draft = map[fromKey];
		if (!draft) {
			return existingTarget ?? null;
		}
		const merged: BrowserSessionState = existingTarget
			? {
					...draft,
					...existingTarget,
					agentName: existingTarget.agentName || draft.agentName,
					sessionInitialized:
						existingTarget.sessionInitialized || draft.sessionInitialized,
					lastSeenOneRingId: Math.max(
						existingTarget.lastSeenOneRingId,
						draft.lastSeenOneRingId,
					),
					conversationId: toKey,
					updatedAt: Date.now(),
				}
			: {
					...draft,
					conversationId: toKey,
					updatedAt: Date.now(),
				};
		delete map[fromKey];
		map[toKey] = merged;
		await this.area.set({ [SESSIONS_STORAGE_KEY]: map });
		return merged;
	}

	async loadRuntime(): Promise<BrowserBridgeRuntimeCache> {
		const res = await this.area.get(RUNTIME_STORAGE_KEY);
		const raw = res[RUNTIME_STORAGE_KEY];
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
			return {
				agents: [],
				agentsFetchedAt: 0,
				cooldownUntil: 0,
				consecutiveFailures: 0,
			};
		}
		const obj = raw as Partial<BrowserBridgeRuntimeCache>;
		return {
			agents: Array.isArray(obj.agents) ? obj.agents : [],
			agentsFetchedAt:
				typeof obj.agentsFetchedAt === "number" ? obj.agentsFetchedAt : 0,
			cooldownUntil:
				typeof obj.cooldownUntil === "number" ? obj.cooldownUntil : 0,
			consecutiveFailures:
				typeof obj.consecutiveFailures === "number"
					? obj.consecutiveFailures
					: 0,
			...(obj.lastError ? { lastError: obj.lastError } : {}),
		};
	}

	async saveRuntime(runtime: BrowserBridgeRuntimeCache): Promise<void> {
		await this.area.set({ [RUNTIME_STORAGE_KEY]: runtime });
	}
}
