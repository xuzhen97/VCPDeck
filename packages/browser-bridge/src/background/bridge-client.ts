import { VcpDeckApiError, VcpDeckClient } from "@vcpdeck/sdk";
import {
	buildAgentContextBlock,
	collectRecentRecallKeys,
	fnv1aHex,
	formatRecallOutput,
	isTrivialShortInput,
	stripVcpContextBlocks,
	summarizeForOneRing,
	type VcpAgentBindingInfo,
	type VcpMemoryConversationMessage,
	type VcpMemorySearchResult,
	type VcpOneRingReadResult,
	wrapVcpContextBlock,
} from "@vcpdeck/shared";
import {
	type BridgeRequest,
	type BridgeResponseMap,
	type BridgeRpcResult,
	type BrowserBridgeSettings,
	type BrowserSessionState,
	normalizeServerOrigin,
	toSettingsSummary,
} from "../protocol.js";
import { BridgeStorage, createEmptySessionState } from "../storage.js";

const AGENTS_CACHE_TTL_MS = 60_000;
const COOLDOWN_FAILURE_THRESHOLD = 3;
const COOLDOWN_DURATION_MS = 30_000;
const RECENT_INJECT_WINDOW_TURNS = 5;

export interface BridgeServiceDeps {
	storage: BridgeStorage;
	now?: () => number;
	createClient?: (serverOrigin: string, bearerToken: string) => VcpDeckClient;
}

/** 带 AbortController 的超时封装，永不泄漏定时器。 */
async function withAbortTimeout<T>(
	timeoutMs: number,
	task: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await task(controller.signal);
	} finally {
		clearTimeout(timer);
	}
}

function classifyError(error: unknown): {
	code: string;
	message: string;
	isAuthError: boolean;
} {
	if (error instanceof VcpDeckApiError) {
		const isAuthError = error.status === 401 || error.code === "AUTH_REQUIRED";
		return {
			code: error.code || `HTTP_${error.status}`,
			message: error.message,
			isAuthError,
		};
	}
	if (error instanceof Error) {
		if (error.name === "AbortError") {
			return { code: "TIMEOUT", message: "VCPDeck 请求超时", isAuthError: false };
		}
		return {
			code: "NETWORK_ERROR",
			message: error.message || "网络异常",
			isAuthError: false,
		};
	}
	return { code: "UNKNOWN_ERROR", message: String(error), isAuthError: false };
}

/** 格式化盘中 OneRing 他端增量消息块。 */
function formatOneRingDeltaBlock(
	agentName: string,
	ring: VcpOneRingReadResult,
	lastSeenId: number,
	excludeSource: string,
	userName: string,
): { text: string; deltaCount: number; nextSeenId: number } {
	const maxIdFromMsgs = ring.messages.reduce((mx, row) => {
		const id = Number(row?.id);
		return Number.isSafeInteger(id) && id > mx ? id : mx;
	}, 0);
	const nextSeenId = Math.max(
		lastSeenId,
		ring.latestMessageId ?? 0,
		maxIdFromMsgs,
	);
	// 无水位老会话首次仅建水位，禁止倒灌历史
	if (lastSeenId <= 0) {
		return { text: "", deltaCount: 0, nextSeenId };
	}
	const excludeLower = excludeSource.trim().toLowerCase();
	const externalNew = ring.messages.filter((m) => {
		const id = Number(m?.id);
		const src = String(m?.frontendSource || "")
			.trim()
			.toLowerCase();
		return (
			Number.isSafeInteger(id) &&
			id > lastSeenId &&
			(!excludeLower || src !== excludeLower)
		);
	});
	if (externalNew.length === 0) {
		return { text: "", deltaCount: 0, nextSeenId };
	}
	const lines = [
		`[vcp-onering-delta · ${agentName}] 以下是自上轮以来他端新增的 ${externalNew.length} 条跨端流水：`,
	];
	for (const m of externalNew) {
		const who = m.senderName || (m.role === "assistant" ? agentName : userName);
		const src = m.frontendSource ? `@${m.frontendSource}` : "";
		const snippet = String(m.content || "")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 320);
		lines.push(`- [${m.timestamp || ""}] ${who}${src}: ${snippet}`);
	}
	return {
		text: lines.join("\n"),
		deltaCount: externalNew.length,
		nextSeenId,
	};
}

/** Service Worker 侧核心控制器：独占凭据、复用 @vcpdeck/sdk 并驱动三段 Hook 与 30s 熔断。 */
export class BridgeServiceController {
	private readonly storage: BridgeStorage;
	private readonly now: () => number;
	private readonly createClient: (
		serverOrigin: string,
		bearerToken: string,
	) => VcpDeckClient;

	constructor(deps: BridgeServiceDeps) {
		this.storage = deps.storage;
		this.now = deps.now ?? (() => Date.now());
		this.createClient =
			deps.createClient ??
			((serverOrigin, bearerToken) =>
				new VcpDeckClient({
					baseUrl: serverOrigin,
					auth: { type: "bearer", token: bearerToken },
				}));
	}

	private resolveSessionKey(conversationId?: string, draftId?: string): string {
		if (conversationId?.trim()) return conversationId.trim();
		if (draftId?.trim()) return `draft:${draftId.trim()}`;
		return "";
	}

	private async recordFailure(error: unknown): Promise<{
		code: string;
		message: string;
		isAuthError: boolean;
	}> {
		const info = classifyError(error);
		const rt = await this.storage.loadRuntime();
		const nowMs = this.now();
		const nextFailures = rt.consecutiveFailures + 1;
		const cooldownUntil = info.isAuthError
			? nowMs + COOLDOWN_DURATION_MS
			: nextFailures >= COOLDOWN_FAILURE_THRESHOLD
				? nowMs + COOLDOWN_DURATION_MS
				: rt.cooldownUntil;
		await this.storage.saveRuntime({
			...rt,
			consecutiveFailures: nextFailures,
			cooldownUntil,
			lastError: { at: nowMs, code: info.code, message: info.message },
		});
		return info;
	}

	private async clearFailures(): Promise<void> {
		const rt = await this.storage.loadRuntime();
		if (rt.consecutiveFailures === 0 && rt.cooldownUntil === 0 && !rt.lastError) {
			return;
		}
		await this.storage.saveRuntime({
			...rt,
			consecutiveFailures: 0,
			cooldownUntil: 0,
			lastError: undefined,
		});
	}

	private async ensureAgents(
		settings: BrowserBridgeSettings,
		forceRefresh = false,
	): Promise<VcpAgentBindingInfo[]> {
		const rt = await this.storage.loadRuntime();
		const nowMs = this.now();
		if (
			!forceRefresh &&
			rt.agents.length > 0 &&
			nowMs - rt.agentsFetchedAt < AGENTS_CACHE_TTL_MS
		) {
			return rt.agents;
		}
		if (!settings.serverOrigin || !settings.bearerToken) {
			return rt.agents;
		}
		if (!forceRefresh && nowMs < rt.cooldownUntil) {
			return rt.agents;
		}
		try {
			const client = this.createClient(
				settings.serverOrigin,
				settings.bearerToken,
			);
			const page = await withAbortTimeout(3000, (signal) =>
				client.vcpBridge.listAgents(
					{ enabledOnly: true, page: 1, pageSize: 100 },
					signal,
				),
			);
			const agents = Array.isArray(page.data) ? page.data : [];
			await this.storage.saveRuntime({
				...rt,
				agents,
				agentsFetchedAt: this.now(),
				consecutiveFailures: 0,
				cooldownUntil: 0,
				lastError: undefined,
			});
			return agents;
		} catch (error) {
			await this.recordFailure(error);
			return rt.agents;
		}
	}

	/** 统一消息分发入口（供 chrome.runtime.onMessage 与单测直调）。 */
	async handle<T extends BridgeRequest>(
		req: T,
	): Promise<BridgeRpcResult<T["type"]>> {
		try {
			const data = await this.dispatch(req);
			return { ok: true, data } as BridgeRpcResult<T["type"]>;
		} catch (error) {
			const info = classifyError(error);
			return { ok: false, code: info.code, error: info.message };
		}
	}

	private async dispatch(
		req: BridgeRequest,
	): Promise<BridgeResponseMap[BridgeRequest["type"]]> {
		switch (req.type) {
			case "vcp:get-status":
				return this.handleGetStatus(req);
			case "vcp:bind-session":
				return this.handleBindSession(req);
			case "vcp:set-session-paused":
				return this.handleSetPaused(req);
			case "vcp:migrate-draft-session":
				return this.handleMigrateDraft(req);
			case "vcp:prepare-send":
				return this.handlePrepareSend(req);
			case "vcp:turn-ended":
				return this.handleTurnEnded(req);
			case "vcp:write-diary":
				return this.handleWriteDiary(req);
			case "vcp:test-connection":
				return this.handleTestConnection(req);
			case "vcp:get-popup-config":
				return this.handleGetPopupConfig();
			case "vcp:save-settings":
				return this.handleSaveSettings(req);
		}
	}

	private async handleGetStatus(
		req: Extract<BridgeRequest, { type: "vcp:get-status" }>,
	): Promise<BridgeResponseMap["vcp:get-status"]> {
		const settings = await this.storage.loadSettings();
		const agents = await this.ensureAgents(settings, Boolean(req.refreshAgents));
		const rt = await this.storage.loadRuntime();
		const sessionKey = this.resolveSessionKey(req.conversationId, req.draftId);
		const session = sessionKey
			? await this.storage.getSession(sessionKey)
			: null;
		const cooldownRemainingMs = Math.max(0, rt.cooldownUntil - this.now());
		const authInvalid =
			rt.lastError?.code === "AUTH_REQUIRED" ||
			rt.lastError?.code === "HTTP_401";
		return {
			configured: Boolean(settings.serverOrigin && settings.bearerToken),
			enabled: settings.enabled,
			cooldownRemainingMs,
			authInvalid,
			agents,
			session,
			settingsSummary: toSettingsSummary(settings),
			lastError: rt.lastError,
		};
	}

	private async handleBindSession(
		req: Extract<BridgeRequest, { type: "vcp:bind-session" }>,
	): Promise<BridgeResponseMap["vcp:bind-session"]> {
		const sessionKey = this.resolveSessionKey(req.conversationId, req.draftId);
		if (!sessionKey) {
			return { session: null };
		}
		const prev = await this.storage.getSession(sessionKey);
		const nextAgent = req.agentName.trim();
		const switchedAgent = Boolean(prev && prev.agentName !== nextAgent);
		const base = prev ?? createEmptySessionState(sessionKey, nextAgent, this.now());
		const next: BrowserSessionState = {
			...base,
			conversationId: sessionKey,
			agentName: nextAgent,
			paused: false,
			sessionInitialized:
				!nextAgent || switchedAgent ? false : base.sessionInitialized,
			lastSeenOneRingId:
				req.resetWatermark || switchedAgent ? 0 : base.lastSeenOneRingId,
			recentInjected: switchedAgent ? [] : base.recentInjected,
			lastRecalledInputHash: switchedAgent ? "" : base.lastRecalledInputHash,
			updatedAt: this.now(),
		};
		const saved = await this.storage.upsertSession(sessionKey, next);
		return { session: saved };
	}

	private async handleSetPaused(
		req: Extract<BridgeRequest, { type: "vcp:set-session-paused" }>,
	): Promise<BridgeResponseMap["vcp:set-session-paused"]> {
		const sessionKey = this.resolveSessionKey(req.conversationId, req.draftId);
		if (!sessionKey) return { session: null };
		const prev =
			(await this.storage.getSession(sessionKey)) ??
			createEmptySessionState(sessionKey, "", this.now());
		const saved = await this.storage.upsertSession(sessionKey, {
			...prev,
			paused: Boolean(req.paused),
			updatedAt: this.now(),
		});
		return { session: saved };
	}

	private async handleMigrateDraft(
		req: Extract<BridgeRequest, { type: "vcp:migrate-draft-session" }>,
	): Promise<BridgeResponseMap["vcp:migrate-draft-session"]> {
		const fromKey = req.fromDraftId.startsWith("draft:")
			? req.fromDraftId
			: `draft:${req.fromDraftId}`;
		const toKey = req.toConversationId.trim();
		if (!toKey) return { session: null };
		const migrated = await this.storage.migrateSession(fromKey, toKey);
		return { session: migrated };
	}

	private async handlePrepareSend(
		req: Extract<BridgeRequest, { type: "vcp:prepare-send" }>,
	): Promise<BridgeResponseMap["vcp:prepare-send"]> {
		const startedAt = this.now();
		const settings = await this.storage.loadSettings();
		if (!settings.enabled || !settings.serverOrigin || !settings.bearerToken) {
			return { action: "passthrough" };
		}

		// 先无条件剥离旧定界块，避免嵌套污染
		const cleanUserText = stripVcpContextBlocks(req.rawUserText || "").trim();
		if (!cleanUserText) {
			return { action: "passthrough" };
		}

		const sessionKey = this.resolveSessionKey(req.conversationId, req.draftId);
		if (!sessionKey) {
			return { action: "passthrough" };
		}

		let session = await this.storage.getSession(sessionKey);
		// 新建草稿会话（尚无正式 convId）且显式启用 autoBindNewChat 时才自动绑定默认角色
		if (
			!session &&
			!req.conversationId &&
			settings.autoBindNewChat &&
			settings.defaultAgentName
		) {
			session = await this.storage.upsertSession(
				sessionKey,
				createEmptySessionState(
					sessionKey,
					settings.defaultAgentName,
					this.now(),
				),
			);
		}

		if (!session || !session.agentName || session.paused) {
			return { action: "passthrough", session };
		}

		const rt = await this.storage.loadRuntime();
		if (this.now() < rt.cooldownUntil) {
			return {
				action: "passthrough",
				warning: "VCPDeck 冷却中，已直发原消息",
				session,
			};
		}

		const client = this.createClient(settings.serverOrigin, settings.bearerToken);
		const agentName = session.agentName;
		const userName = settings.senderName || "User";

		// ── Stage 1: SessionStart（本会话首轮冷启动） ──
		if (!session.sessionInitialized) {
			const timeoutMs = settings.sessionStartTimeoutMs;
			let agent: VcpAgentBindingInfo | null = null;
			let oneRingData: VcpOneRingReadResult | null = null;

			try {
				agent = await withAbortTimeout(Math.min(2500, timeoutMs), (signal) =>
					client.vcpBridge.getAgent(agentName, signal),
				);
				await this.clearFailures();
			} catch (error) {
				const errInfo = await this.recordFailure(error);
				// 尝试退回热缓存角色，避免纯网络抖动卡死首轮
				agent = rt.agents.find((a) => a.name === agentName) ?? null;
				if (!agent) {
					return {
						action: "passthrough",
						warning: `VCP 拉取角色失败（${errInfo.code}），已直发`,
						session,
					};
				}
			}

			if (!agent.enabled) {
				return {
					action: "passthrough",
					warning: `角色「${agent.name}」在服务端已停用`,
					session,
				};
			}

			if (agent.oneRingEnabled) {
				try {
					const ringLimit = Math.min(8, Math.max(1, agent.oneRingReadLimit || 8));
					oneRingData = await withAbortTimeout(
						Math.max(1200, timeoutMs - 1500),
						(signal) =>
							client.vcpBridge.readOneRing(
								agent.name,
								{ limit: ringLimit },
								signal,
							),
					);
				} catch {
					oneRingData = null;
				}
			}

			const maxMsgId =
				oneRingData?.messages.reduce((mx, m) => {
					const id = Number(m?.id);
					return Number.isSafeInteger(id) && id > mx ? id : mx;
				}, 0) ?? 0;
			const nextWatermark = Math.max(
				session.lastSeenOneRingId,
				oneRingData?.latestMessageId ?? 0,
				maxMsgId,
			);

			const contextBody = buildAgentContextBlock({
				agent,
				oneRingData,
				userName,
				mode: "session-start",
				hostDefaultIdentity: "Gemini",
				omitPersona: settings.personaMode === "gem-managed",
				includeTopicsHint: false,
				includeAuditReceiptHint: false,
			});

			const oneRingCount = oneRingData?.messages.length ?? 0;
			const wrappedText = wrapVcpContextBlock(
				{
					version: 1,
					agent: agent.name,
					kind: "session",
					recall: 0,
					onering: oneRingCount,
					meta: false,
				},
				contextBody,
				cleanUserText,
			);

			const nextSession = await this.storage.upsertSession(sessionKey, {
				...session,
				agentName: agent.name,
				sessionInitialized: true,
				lastSeenOneRingId: nextWatermark,
				turnSeq: session.turnSeq + 1,
				lastRecalledInputHash: fnv1aHex(`${agent.name}::${cleanUserText}`),
			});

			return {
				action: "inject",
				wrappedText,
				session: nextSession,
				meta: {
					kind: "session",
					agentName: agent.name,
					recallCount: 0,
					oneRingDelta: oneRingCount,
					hasMetaFormula: false,
					durationMs: this.now() - startedAt,
				},
			};
		}

		// ── Stage 2: PreInvocation（每轮被动召回 + OneRing 盘中增量） ──
		const timeoutMs = settings.preSendTimeoutMs;
		const cachedAgent =
			rt.agents.find((a) => a.name === agentName) ?? null;
		const inputHash = fnv1aHex(`${agentName}::${cleanUserText}`);
		const skipMemory =
			isTrivialShortInput(cleanUserText) ||
			inputHash === session.lastRecalledInputHash ||
			(cachedAgent !== null && cachedAgent.diaries.length === 0);

		const skipKeys = collectRecentRecallKeys(
			session.recentInjected,
			RECENT_INJECT_WINDOW_TURNS,
		);

		const cleanHistory: VcpMemoryConversationMessage[] = (
			req.recentConversation || []
		)
			.slice(-6)
			.map((m) => ({
				role: m.role,
				content: stripVcpContextBlocks(m.content || "").trim().slice(0, 2000),
			}))
			.filter((m) => Boolean(m.content));

		const memoryPromise = (async (): Promise<{
			text: string;
			injectedKeys: string[];
			hasMetaFormula: boolean;
		}> => {
			if (skipMemory) {
				return { text: "", injectedKeys: [], hasMetaFormula: false };
			}
			try {
				const conversation =
					cleanHistory.length > 0
						? [...cleanHistory, { role: "user" as const, content: cleanUserText }]
						: undefined;
				const searchRes: VcpMemorySearchResult = await withAbortTimeout(
					timeoutMs,
					(signal) =>
						client.vcpBridge.searchMemory(
							{
								agentName,
								query: cleanUserText.slice(0, 2000),
								...(conversation ? { conversation } : {}),
							},
							signal,
						),
				);
				await this.clearFailures();
				return formatRecallOutput(
					agentName,
					searchRes.data,
					settings.maxRecallChars,
					skipKeys,
				);
			} catch (error) {
				await this.recordFailure(error);
				return { text: "", injectedKeys: [], hasMetaFormula: false };
			}
		})();

		const oneRingPromise = (async (): Promise<{
			text: string;
			deltaCount: number;
			nextSeenId: number;
		}> => {
			if (cachedAgent && !cachedAgent.oneRingEnabled) {
				return {
					text: "",
					deltaCount: 0,
					nextSeenId: session.lastSeenOneRingId,
				};
			}
			try {
				const ring = await withAbortTimeout(
					Math.min(2200, timeoutMs),
					(signal) =>
						client.vcpBridge.readOneRing(
							agentName,
							{
								limit: 8,
								...(session.lastSeenOneRingId > 0
									? {
											sinceId: session.lastSeenOneRingId,
											excludeSource: settings.frontendSource,
										}
									: {}),
							},
							signal,
						),
				);
				return formatOneRingDeltaBlock(
					agentName,
					ring,
					session.lastSeenOneRingId,
					settings.frontendSource,
					userName,
				);
			} catch {
				return {
					text: "",
					deltaCount: 0,
					nextSeenId: session.lastSeenOneRingId,
				};
			}
		})();

		const [memRes, ringRes] = await Promise.all([memoryPromise, oneRingPromise]);
		const nextTurn = session.turnSeq + 1;
		const nextRecent =
			memRes.injectedKeys.length > 0
				? [
						...session.recentInjected.slice(-(RECENT_INJECT_WINDOW_TURNS - 1)),
						{ turn: nextTurn, keys: memRes.injectedKeys },
					]
				: session.recentInjected;

		const nextSession = await this.storage.upsertSession(sessionKey, {
			...session,
			turnSeq: nextTurn,
			lastSeenOneRingId: Math.max(
				session.lastSeenOneRingId,
				ringRes.nextSeenId,
			),
			recentInjected: nextRecent,
			lastRecalledInputHash: skipMemory
				? session.lastRecalledInputHash
				: inputHash,
		});

		const sections = [memRes.text, ringRes.text].filter(Boolean);
		if (sections.length === 0) {
			return { action: "passthrough", session: nextSession };
		}

		const wrappedText = wrapVcpContextBlock(
			{
				version: 1,
				agent: agentName,
				kind: "recall",
				recall: memRes.injectedKeys.length,
				onering: ringRes.deltaCount,
				meta: memRes.hasMetaFormula,
			},
			sections.join("\n\n"),
			cleanUserText,
		);

		return {
			action: "inject",
			wrappedText,
			session: nextSession,
			meta: {
				kind: "recall",
				agentName,
				recallCount: memRes.injectedKeys.length,
				oneRingDelta: ringRes.deltaCount,
				hasMetaFormula: memRes.hasMetaFormula,
				durationMs: this.now() - startedAt,
			},
		};
	}

	private async handleTurnEnded(
		req: Extract<BridgeRequest, { type: "vcp:turn-ended" }>,
	): Promise<BridgeResponseMap["vcp:turn-ended"]> {
		const settings = await this.storage.loadSettings();
		if (
			!settings.enabled ||
			!settings.autoSyncOneRing ||
			!settings.serverOrigin ||
			!settings.bearerToken
		) {
			return { synced: false, skippedReason: "disabled" };
		}
		const sessionKey = req.conversationId.trim();
		if (!sessionKey) {
			return { synced: false, skippedReason: "no-conversation-id" };
		}
		const session = await this.storage.getSession(sessionKey);
		if (!session || !session.agentName || session.paused) {
			return { synced: false, skippedReason: "unbound-or-paused" };
		}

		const rt = await this.storage.loadRuntime();
		if (this.now() < rt.cooldownUntil) {
			return { synced: false, skippedReason: "cooldown" };
		}
		const cachedAgent = rt.agents.find((a) => a.name === session.agentName);
		if (cachedAgent && !cachedAgent.oneRingEnabled) {
			return { synced: false, skippedReason: "onering-disabled" };
		}

		// 强制剥离定界上下文块 + 强脱水，杜绝记忆回声炸弹
		const cleanUser = stripVcpContextBlocks(req.userText || "").trim();
		const cleanAssistant = stripVcpContextBlocks(req.assistantText || "").trim();
		const userSummary = summarizeForOneRing(cleanUser, 400);
		const assistantSummary = summarizeForOneRing(cleanAssistant, 600);
		if (!userSummary && !assistantSummary) {
			return { synced: false, skippedReason: "empty-turn" };
		}

		const turnHash = fnv1aHex(
			`${session.agentName}::${req.turnIndex}::${userSummary}::${assistantSummary.slice(0, 120)}`,
		);
		if (turnHash === session.lastSyncedTurnHash) {
			return { synced: false, skippedReason: "duplicate-turn" };
		}

		const client = this.createClient(settings.serverOrigin, settings.bearerToken);
		try {
			const res = await withAbortTimeout(5500, (signal) =>
				client.vcpBridge.recordOneRing(
					{
						agentName: session.agentName,
						userText: userSummary,
						assistantText: assistantSummary,
						frontendSource: settings.frontendSource || "GeminiWeb",
						...(settings.senderName ? { senderName: settings.senderName } : {}),
						maxRecords: 300,
					},
					signal,
				),
			);
			await this.clearFailures();

			const maxInsertedId = (res.inserted ?? []).reduce((mx, row) => {
				const id = Number(row?.id);
				return Number.isSafeInteger(id) && id > mx ? id : mx;
			}, 0);
			const nextWatermark = Math.max(session.lastSeenOneRingId, maxInsertedId);

			await this.storage.upsertSession(sessionKey, {
				...session,
				lastSyncedTurnHash: turnHash,
				lastSeenOneRingId: nextWatermark,
			});

			return {
				synced: true,
				...(nextWatermark > 0 ? { latestMessageId: nextWatermark } : {}),
			};
		} catch (error) {
			await this.recordFailure(error);
			return { synced: false, skippedReason: "upstream-error" };
		}
	}

	private async handleWriteDiary(
		req: Extract<BridgeRequest, { type: "vcp:write-diary" }>,
	): Promise<BridgeResponseMap["vcp:write-diary"]> {
		const settings = await this.storage.loadSettings();
		if (!settings.serverOrigin || !settings.bearerToken) {
			throw new Error("请先在扩展弹窗中配置 VCPDeck Server 与 Token");
		}
		const client = this.createClient(settings.serverOrigin, settings.bearerToken);
		return withAbortTimeout(8000, (signal) =>
			client.vcpBridge.writeDiary(
				{
					agentName: req.agentName,
					mode: req.mode ?? "create",
					...(req.folder ? { folder: req.folder } : {}),
					...(req.title ? { title: req.title } : {}),
					...(req.content ? { content: req.content } : {}),
					...(req.tags ? { tags: req.tags } : {}),
					...(req.target ? { target: req.target } : {}),
					...(req.replace ? { replace: req.replace } : {}),
				},
				signal,
			),
		);
	}

	private async handleTestConnection(
		req: Extract<BridgeRequest, { type: "vcp:test-connection" }>,
	): Promise<BridgeResponseMap["vcp:test-connection"]> {
		try {
			const origin = normalizeServerOrigin(req.serverOrigin);
			const token = (req.bearerToken || "").trim();
			if (!origin || !token) {
				return { ok: false, error: "Server 地址和 Bearer Token 均不能为空" };
			}
			const client = this.createClient(origin, token);
			const page = await withAbortTimeout(5000, (signal) =>
				client.vcpBridge.listAgents(
					{ enabledOnly: true, page: 1, pageSize: 100 },
					signal,
				),
			);
			const agents = Array.isArray(page.data) ? page.data : [];
			return { ok: true, agentCount: agents.length, agents };
		} catch (error) {
			return { ok: false, error: classifyError(error).message };
		}
	}

	private async handleGetPopupConfig(): Promise<
		BridgeResponseMap["vcp:get-popup-config"]
	> {
		const settings = await this.storage.loadSettings();
		const rt = await this.storage.loadRuntime();
		return {
			settings,
			agents: rt.agents,
			cooldownRemainingMs: Math.max(0, rt.cooldownUntil - this.now()),
			lastError: rt.lastError,
		};
	}

	private async handleSaveSettings(
		req: Extract<BridgeRequest, { type: "vcp:save-settings" }>,
	): Promise<BridgeResponseMap["vcp:save-settings"]> {
		const next = await this.storage.saveSettingsPatch(req.patch);
		// 保存新配置后立即清冷却并刷新一次角色清单
		await this.clearFailures();
		const agents = await this.ensureAgents(next, true);
		return {
			settingsSummary: toSettingsSummary(next),
			agents,
		};
	}
}
