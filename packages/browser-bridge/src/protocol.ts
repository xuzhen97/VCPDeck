import type {
	VcpAgentBindingInfo,
	VcpContextEnvelopeKind,
	VcpDiaryWriteResult,
	VcpMemoryConversationMessage,
} from "@vcpdeck/shared";

/** 扩展全局持久化配置（仅存本机 chrome.storage.local，不进 sync）。 */
export interface BrowserBridgeSettings {
	/** 规范化后的 VCPDeck Server Origin（如 https://vcpdeck.example.com）。 */
	serverOrigin: string;
	/** VCPDeck 静态 Bearer Token（仅 Service Worker 读取，永不下发给 Content Script）。 */
	bearerToken: string;
	/** 总开关。 */
	enabled: boolean;
	/** 可选：默认预选角色名（空字符串表示不预选）。 */
	defaultAgentName: string;
	/** 新建会话 `/app` 是否自动绑定 defaultAgentName（默认 false，保守防串台）。 */
	autoBindNewChat: boolean;
	/** 首轮人设策略：inject-once 注入人设文本；gem-managed 假定已由 Gemini Gem 固定人设。 */
	personaMode: "inject-once" | "gem-managed";
	/** 写入 OneRing 时的来源标识，默认 GeminiWeb。 */
	frontendSource: string;
	/** 可选覆盖发送者署名，留空由服务端使用默认值。 */
	senderName: string;
	/** PreInvocation 放行硬看门狗（ms），默认 3500。 */
	preSendTimeoutMs: number;
	/** SessionStart 首轮放行看门狗（ms），默认 4500。 */
	sessionStartTimeoutMs: number;
	/** 单轮召回注入字符预算，默认 3500。 */
	maxRecallChars: number;
	/** 是否自动折叠用户气泡中的定界上下文块（默认 true）。 */
	foldContextInBubbles: boolean;
	/** TurnEnd 是否自动同步 OneRing（默认 true）。 */
	autoSyncOneRing: boolean;
}

/** 面向 Content Script 的脱敏配置摘要（绝不包含 bearerToken）。 */
export interface BrowserBridgeSettingsSummary {
	configured: boolean;
	serverOrigin: string;
	enabled: boolean;
	defaultAgentName: string;
	autoBindNewChat: boolean;
	personaMode: "inject-once" | "gem-managed";
	frontendSource: string;
	preSendTimeoutMs: number;
	sessionStartTimeoutMs: number;
	maxRecallChars: number;
	foldContextInBubbles: boolean;
	autoSyncOneRing: boolean;
}

/** 单会话隔离状态（按 `/app/<convId>` 或草稿 `draftId` 键存储）。 */
export interface BrowserSessionState {
	conversationId: string;
	agentName: string;
	sessionInitialized: boolean;
	lastSeenOneRingId: number;
	recentInjected: Array<{
		turn: number;
		keys: string[];
	}>;
	turnSeq: number;
	lastRecalledInputHash: string;
	lastSyncedTurnHash: string;
	paused: boolean;
	updatedAt: number;
}

/** 运行时缓存与熔断状态。 */
export interface BrowserBridgeRuntimeCache {
	agents: VcpAgentBindingInfo[];
	agentsFetchedAt: number;
	cooldownUntil: number;
	consecutiveFailures: number;
	lastError?: {
		at: number;
		code: string;
		message: string;
	};
}

/** Pre-Send 准备回执元数据（供气泡与迷你胶囊展示）。 */
export interface PrepareSendMeta {
	kind: VcpContextEnvelopeKind;
	agentName: string;
	recallCount: number;
	oneRingDelta: number;
	hasMetaFormula: boolean;
	durationMs: number;
}

/** Content / Popup → Service Worker 类型化请求联合。 */
export type BridgeRequest =
	| {
			type: "vcp:get-status";
			conversationId?: string;
			draftId?: string;
			refreshAgents?: boolean;
	  }
	| {
			type: "vcp:bind-session";
			conversationId?: string;
			draftId?: string;
			agentName: string;
			resetWatermark?: boolean;
	  }
	| {
			type: "vcp:set-session-paused";
			conversationId?: string;
			draftId?: string;
			paused: boolean;
	  }
	| {
			type: "vcp:migrate-draft-session";
			fromDraftId: string;
			toConversationId: string;
	  }
	| {
			type: "vcp:prepare-send";
			conversationId?: string;
			draftId?: string;
			rawUserText: string;
			recentConversation: VcpMemoryConversationMessage[];
	  }
	| {
			type: "vcp:turn-ended";
			conversationId: string;
			userText: string;
			assistantText: string;
			turnIndex: number;
	  }
	| {
			type: "vcp:write-diary";
			agentName: string;
			mode?: "create" | "update";
			folder?: string;
			title?: string;
			content?: string;
			tags?: string[];
			target?: string;
			replace?: string;
	  }
	| {
			type: "vcp:test-connection";
			serverOrigin: string;
			bearerToken: string;
	  }
	| {
			type: "vcp:get-popup-config";
	  }
	| {
			type: "vcp:save-settings";
			patch: Partial<BrowserBridgeSettings>;
	  };

export interface BridgeStatusResponse {
	configured: boolean;
	enabled: boolean;
	cooldownRemainingMs: number;
	authInvalid: boolean;
	agents: VcpAgentBindingInfo[];
	session: BrowserSessionState | null;
	settingsSummary: BrowserBridgeSettingsSummary;
	lastError?: BrowserBridgeRuntimeCache["lastError"];
}

export interface PrepareSendResponse {
	action: "inject" | "passthrough";
	wrappedText?: string;
	meta?: PrepareSendMeta;
	warning?: string;
	session?: BrowserSessionState | null;
}

export interface TurnEndedResponse {
	synced: boolean;
	skippedReason?: string;
	latestMessageId?: number;
}

export interface TestConnectionResponse {
	ok: boolean;
	agentCount?: number;
	agents?: VcpAgentBindingInfo[];
	error?: string;
}

export interface PopupConfigResponse {
	settings: BrowserBridgeSettings;
	agents: VcpAgentBindingInfo[];
	cooldownRemainingMs: number;
	lastError?: BrowserBridgeRuntimeCache["lastError"];
}

export type BridgeResponseMap = {
	"vcp:get-status": BridgeStatusResponse;
	"vcp:bind-session": { session: BrowserSessionState | null };
	"vcp:set-session-paused": { session: BrowserSessionState | null };
	"vcp:migrate-draft-session": { session: BrowserSessionState | null };
	"vcp:prepare-send": PrepareSendResponse;
	"vcp:turn-ended": TurnEndedResponse;
	"vcp:write-diary": VcpDiaryWriteResult;
	"vcp:test-connection": TestConnectionResponse;
	"vcp:get-popup-config": PopupConfigResponse;
	"vcp:save-settings": {
		settingsSummary: BrowserBridgeSettingsSummary;
		agents: VcpAgentBindingInfo[];
	};
};

export type BridgeRpcResult<K extends BridgeRequest["type"]> =
	| { ok: true; data: BridgeResponseMap[K] }
	| { ok: false; code: string; error: string };

/** 校验并规范化 Server Origin：仅允许 https 或本机回环 http，禁止内嵌凭据。 */
export function normalizeServerOrigin(raw: string): string {
	const trimmed = (raw || "").trim();
	if (!trimmed) return "";
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error("Server 地址不是合法 URL（需包含 https:// 或 http://）");
	}
	if (parsed.username || parsed.password) {
		throw new Error("Server 地址不允许内嵌用户名或密码");
	}
	const isHttps = parsed.protocol === "https:";
	const isLoopbackHttp =
		parsed.protocol === "http:" &&
		(parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
	if (!isHttps && !isLoopbackHttp) {
		throw new Error(
			"出于安全约束，仅支持 https:// 或本机回环 http://localhost / http://127.0.0.1",
		);
	}
	return parsed.origin;
}

/** 构造面向 Content Script 的脱敏配置摘要。 */
export function toSettingsSummary(
	settings: BrowserBridgeSettings,
): BrowserBridgeSettingsSummary {
	return {
		configured: Boolean(settings.serverOrigin && settings.bearerToken),
		serverOrigin: settings.serverOrigin,
		enabled: settings.enabled,
		defaultAgentName: settings.defaultAgentName,
		autoBindNewChat: settings.autoBindNewChat,
		personaMode: settings.personaMode,
		frontendSource: settings.frontendSource,
		preSendTimeoutMs: settings.preSendTimeoutMs,
		sessionStartTimeoutMs: settings.sessionStartTimeoutMs,
		maxRecallChars: settings.maxRecallChars,
		foldContextInBubbles: settings.foldContextInBubbles,
		autoSyncOneRing: settings.autoSyncOneRing,
	};
}

/** 判断入参对象是否为受支持的 BridgeRequest。 */
export function isBridgeRequest(value: unknown): value is BridgeRequest {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const t = (value as { type?: unknown }).type;
	return typeof t === "string" && t.startsWith("vcp:");
}
