import type { VcpDeckClient } from "@vcpdeck/sdk";
import {
	collectRecentRecallKeys,
	formatRecallOutput as formatSharedRecallOutput,
	type VcpAgentBindingInfo,
	type VcpMemorySearchResult,
	type VcpOneRingReadResult,
} from "@vcpdeck/shared";
import { readHookStdin } from "../core/context-builder.js";
import { resolveDeckClient, withTimeout } from "../core/env-client.js";
import {
	clearFailure,
	findCachedAgent,
	inCooldown,
	isOpeningTemplateText,
	loadSessionState,
	loadSettings,
	markFailure,
	matchAndExpandVcpSkills,
	saveSessionState,
	upsertCachedAgent,
} from "../core/studio-store.js";
import {
	type AgyHookInput,
	clampText,
	extractUserRequestText,
	isSubagentSession,
	isTrivialShortInput,
	readConversationTail,
	resolveConversationAgentName,
	sha256Short,
} from "../core/transcript-parser.js";
import { buildHoronWakeupReminder } from "../horon/boot-filter.js";
import {
	matchLocalHoronConceptHints,
	parseSkippedHoronHintIds,
} from "../horon/concept-hints.js";
import {
	resolveHoronJevConfig,
	resolveHoronRemote,
} from "../horon/credentials.js";
import {
	drainNotifications,
	HoronEvaluator,
	senseAsync,
	syncSession,
	wrapHarnessMessage,
} from "../horon/evaluator.js";
import {
	isNodeSqliteAvailable,
	openRulesDatabase,
	rulesDatabaseExists,
} from "../horon/rules-db.js";
import {
	extractTextContent,
	readLatestTranscriptEntries,
} from "./post-invocation-hook.js";

const DEFAULT_MAX_CHARS = 6000;
const DEFAULT_HISTORY_MESSAGES = 6;
const DEFAULT_MESSAGE_CHARS = 2000;
const DEFAULT_COOLDOWN_MS = 30_000;
const RECENT_INJECT_WINDOW_TURNS = 5;

/** 格式化 RiverMemo 召回结果与元思考 `metaFormula`，执行 5 轮滑窗去重与字符预算裁剪。 */
export function formatRecallOutput(
	agentName: string,
	rawResult: unknown,
	maxChars: number,
	skipKeys: Set<string>,
): { text: string; injectedKeys: string[] } {
	const res = formatSharedRecallOutput(agentName, rawResult, maxChars, skipKeys);
	return { text: res.text, injectedKeys: res.injectedKeys };
}

/** `PreInvocation` 可注入依赖（供单元测试调用）。 */
export interface PreInvocationDeps {
	hookInput?: AgyHookInput;
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
	getClient?: () => Promise<{ client: VcpDeckClient; server: string }>;
	jevFetch?: typeof fetch;
}

/**
 * Antigravity `PreInvocation` 钩子主逻辑：
 * 1. 子代理或无归属中立会话直接返回 `{}`，绝不回退全局 `activeAgent`；
 * 2. 并发执行：
 *    - VCPDeck `searchMemory`（透传近期 `conversation[]`、沿用服务端 `coreTags` & `metaThinking`、5 轮去重）；
 *    - VCPDeck `readOneRing`（传 `sinceId` 与 `excludeSource="Antigravity"` 拉取他端增量）。
 */
export async function runPreInvocation(
	deps: PreInvocationDeps = {},
): Promise<{ injectSteps?: Array<{ systemMessage: { systemMessage: string } }> }> {
	const env = deps.processEnv ?? process.env;
	const dataDir = deps.dataDir;
	const hookInput = deps.hookInput ?? (await readHookStdin(400));

	const convId = (
		hookInput.conversationId ||
		hookInput.conversation_id ||
		env.ANTIGRAVITY_CONVERSATION_ID ||
		""
	).trim();
	const transcriptPath = (hookInput.transcriptPath || "").trim();
	const rawLastInput = (hookInput.lastUserInput || "").trim();
	if (!convId) return {};
	if (
		isSubagentSession({
			hookInput,
			transcriptPath,
			isSessionStart: false,
			processEnv: env,
		})
	) {
		return {};
	}

	const prompt = rawLastInput
		? rawLastInput.startsWith("/")
			? rawLastInput
			: extractUserRequestText(rawLastInput)
		: "";

	// 对齐上游 antigravity.py：优先从 transcriptPath 倒序读取最新真实用户发言并跳过 USER_SETTINGS_CHANGE
	const resolveHoronUserMessage = (): string => {
		if (transcriptPath) {
			const entries = readLatestTranscriptEntries(transcriptPath, 5);
			for (const entry of entries) {
				if (entry.type === "USER_SETTINGS_CHANGE") continue;
				const isUserSource =
					entry.source === "USER_EXPLICIT" || entry.source === "USER";
				const isUserInput = entry.type === "USER_INPUT";
				if (isUserSource || isUserInput) {
					const rawText = extractTextContent(entry.content).trim();
					if (!rawText) continue;
					const cleaned = rawText.startsWith("/")
						? rawText
						: extractUserRequestText(rawText);
					if (cleaned) return cleaned;
					return rawText;
				}
			}
		}
		return prompt && !isOpeningTemplateText(prompt) ? prompt : "";
	};

	// 先判定当前会话的 VCP 归属（纯本地快速查表，topics 缺失时自动兜底扫描 transcriptPath），
	// 确保 Horon 中立会话与 VCP 会话在空 lastUserInput 下也能准确应用 bootPolicy
	const ownerAgentName = resolveConversationAgentName({
		conversationId: convId,
		lastUserInput: rawLastInput,
		transcriptPath,
		dataDir,
	});
	const isVcpSession = Boolean(ownerAgentName);

	// 1. 启动本地 Horon 感知（与后续 VCP RiverMemo / OneRing 并发执行，避免串行超时）
	const horonPromise = (async (): Promise<{
		broadcast: string;
		didWakeupReminder: boolean;
		conceptHintsText: string;
		conceptHintKeys: string[];
	}> => {
		const horonRemote = resolveHoronRemote({ dataDir, processEnv: env });
		if (!horonRemote || !isNodeSqliteAvailable()) {
			return {
				broadcast: "",
				didWakeupReminder: false,
				conceptHintsText: "",
				conceptHintKeys: [],
			};
		}
		const allowHoronMemory =
			!isVcpSession || horonRemote.bootPolicy !== "circuit-only";

		// 若本机尚未同步 rules.db（如首次配置后跳过 SessionStart 或开局断网），仍补发一次性唤醒提醒引导调 login 自动同步
		if (!rulesDatabaseExists(horonRemote.rulesDbPath)) {
			if (allowHoronMemory) {
				const st = loadSessionState(convId, dataDir);
				if (!st.horonLoginInjectedAt) {
					return {
						broadcast: wrapHarnessMessage([buildHoronWakeupReminder()]),
						didWakeupReminder: true,
						conceptHintsText: "",
						conceptHintKeys: [],
					};
				}
			}
			return {
				broadcast: "",
				didWakeupReminder: false,
				conceptHintsText: "",
				conceptHintKeys: [],
			};
		}

		const jevConfig = resolveHoronJevConfig({ dataDir, processEnv: env });
		let db: ReturnType<typeof openRulesDatabase> | null = null;
		let didWakeupReminder = false;
		let conceptHintsText = "";
		let conceptHintKeys: string[] = [];
		try {
			db = openRulesDatabase(horonRemote.rulesDbPath, {
				fastOpen: true,
				skipCleanup: true,
			});
			const notifications: string[] = [];
			const initMsg = syncSession(db, convId, "antigravity");
			if (initMsg) {
				notifications.push(initMsg);
				// 首次见到该会话（跳过 SessionStart）时，若允许唤醒且尚未加载过 login，补发一次性唤醒提示
				if (allowHoronMemory) {
					const st = loadSessionState(convId, dataDir);
					if (!st.horonLoginInjectedAt) {
						notifications.push(buildHoronWakeupReminder());
						didWakeupReminder = true;
					}
				}
			}

			const isTurnStart = hookInput.invocationNum === 0;
			if (isTurnStart) {
				new HoronEvaluator(db, convId).endTurn();
				const horonUserText = resolveHoronUserMessage();
				if (horonUserText) {
					const fired = await senseAsync(
						db,
						convId,
						{ eventType: "user_message", text: horonUserText },
						{ jevConfig, timeoutMs: 4500, fetchImpl: deps.jevFetch },
					);
					notifications.push(...fired);

					if (
						allowHoronMemory &&
						!horonUserText.startsWith("/") &&
						!isTrivialShortInput(horonUserText)
					) {
						const st = loadSessionState(convId, dataDir);
						const skipIds = parseSkippedHoronHintIds(
							collectRecentRecallKeys(
								st.recentHoronHints ?? [],
								RECENT_INJECT_WINDOW_TURNS,
							),
						);
						const hintRes = matchLocalHoronConceptHints(db, horonUserText, {
							limit: 3,
							skipIds,
						});
						if (hintRes.text) {
							conceptHintsText = hintRes.text;
							conceptHintKeys = hintRes.keys;
						}
					}
				}
			}
			return {
				broadcast: drainNotifications(db, convId, notifications),
				didWakeupReminder,
				conceptHintsText,
				conceptHintKeys,
			};
		} catch {
			return {
				broadcast: "",
				didWakeupReminder: false,
				conceptHintsText: "",
				conceptHintKeys: [],
			};
		} finally {
			db?.close();
		}
	})();

	const wrapResult = async (vcpParts: string[]) => {
		const horonRes = await horonPromise.catch(() => ({
			broadcast: "",
			didWakeupReminder: false,
			conceptHintsText: "",
			conceptHintKeys: [] as string[],
		}));
		if (horonRes.didWakeupReminder || horonRes.conceptHintKeys.length > 0) {
			const st = loadSessionState(convId, dataDir);
			const nextRecentHoronHints =
				horonRes.conceptHintKeys.length > 0
					? [
							...(st.recentHoronHints ?? []).slice(
								-(RECENT_INJECT_WINDOW_TURNS - 1),
							),
							{ at: Date.now(), keys: horonRes.conceptHintKeys },
						]
					: st.recentHoronHints;
			saveSessionState(
				convId,
				{
					...st,
					...(horonRes.didWakeupReminder && !st.horonLoginInjectedAt
						? { horonLoginInjectedAt: Date.now() }
						: {}),
					...(nextRecentHoronHints
						? { recentHoronHints: nextRecentHoronHints }
						: {}),
				},
				dataDir,
			);
		}
		// Horon 提醒与本地概念索引提示优先排在最前，永不被 RiverMemo 字符预算裁剪
		const all = [
			horonRes.broadcast,
			horonRes.conceptHintsText,
			...vcpParts,
		].filter(Boolean);
		if (all.length === 0) return {};
		return {
			injectSteps: [{ systemMessage: { systemMessage: all.join("\n\n") } }],
		};
	};

	if (!rawLastInput) return await wrapResult([]);

	if (!prompt || prompt.startsWith("/") || isOpeningTemplateText(prompt)) {
		return await wrapResult([]);
	}

	const settings = loadSettings(dataDir);
	const allowSkillsExpand = settings.vcpSkillsAutoExpand !== false;
	if (!ownerAgentName && !allowSkillsExpand) {
		return await wrapResult([]);
	}

	const sessionState = loadSessionState(convId, dataDir);
	const inputHash = sha256Short(`${ownerAgentName || "(neutral)"}::${prompt}`);
	if (sessionState.lastRecalledInputHash === inputHash) {
		return await wrapResult([]);
	}

	let resolvedClient: { client: VcpDeckClient; server: string };
	try {
		if (deps.getClient) {
			resolvedClient = await deps.getClient();
		} else {
			const res = await resolveDeckClient({ processEnv: env });
			resolvedClient = { client: res.client, server: res.summary.server };
		}
	} catch {
		return await wrapResult([]);
	}

	const { client, server } = resolvedClient;
	let agent: VcpAgentBindingInfo | null = null;
	if (ownerAgentName) {
		agent = findCachedAgent(ownerAgentName, server, dataDir);
		if (!agent) {
			try {
				agent = await withTimeout(2000, (signal) =>
					client.vcpBridge.getAgent(ownerAgentName, signal),
				);
				if (agent && agent.enabled) {
					upsertCachedAgent(agent, server, dataDir);
				}
			} catch {
				agent = null;
			}
		}
		if (agent && !agent.enabled) {
			if (!allowSkillsExpand) return await wrapResult([]);
		}
	}

	const vcpActive = Boolean(ownerAgentName && (!agent || agent.enabled));
	const resolvedName = agent?.name ?? ownerAgentName ?? "";
	const history = vcpActive
		? readConversationTail(
				transcriptPath,
				DEFAULT_HISTORY_MESSAGES,
				DEFAULT_MESSAGE_CHARS,
			)
		: [];
	while (
		history.length > 0 &&
		history[history.length - 1].role === "user" &&
		history[history.length - 1].content.trim() ===
			clampText(prompt, DEFAULT_MESSAGE_CHARS)
	) {
		history.pop();
	}

	const memCooldownScope = `memory:${server}`;
	const ringCooldownScope = `onering-read:${server}`;

	const skipKeys = collectRecentRecallKeys(
		sessionState.recentInjected,
		RECENT_INJECT_WINDOW_TURNS,
	);

	const memoryTask = async (): Promise<{
		text: string;
		injectedKeys: string[];
	}> => {
		if (!vcpActive) return { text: "", injectedKeys: [] };
		if (isTrivialShortInput(prompt)) return { text: "", injectedKeys: [] };
		if (agent && agent.diaries.length === 0) {
			return { text: "", injectedKeys: [] };
		}
		if (inCooldown(memCooldownScope, DEFAULT_COOLDOWN_MS, dataDir)) {
			return { text: "", injectedKeys: [] };
		}
		try {
			const conversation =
				history.length > 0
					? [...history, { role: "user" as const, content: prompt }]
					: undefined;
			const searchRes: VcpMemorySearchResult = await withTimeout(
				5000,
				(signal) =>
					client.vcpBridge.searchMemory(
						{
							agentName: resolvedName,
							query: prompt.slice(0, 2000),
							...(conversation ? { conversation } : {}),
						},
						signal,
					),
			);
			clearFailure(memCooldownScope, dataDir);
			return formatRecallOutput(
				resolvedName,
				searchRes.data,
				DEFAULT_MAX_CHARS,
				skipKeys,
			);
		} catch {
			markFailure(memCooldownScope, dataDir);
			return { text: "", injectedKeys: [] };
		}
	};

	const oneRingTask = async (): Promise<{
		text: string;
		nextSeenId: number;
	}> => {
		if (!vcpActive) {
			return { text: "", nextSeenId: sessionState.lastSeenOneRingId };
		}
		if (agent && !agent.oneRingEnabled) {
			return { text: "", nextSeenId: sessionState.lastSeenOneRingId };
		}
		if (inCooldown(ringCooldownScope, DEFAULT_COOLDOWN_MS, dataDir)) {
			return { text: "", nextSeenId: sessionState.lastSeenOneRingId };
		}
		try {
			const ring: VcpOneRingReadResult = await withTimeout(2200, (signal) =>
				client.vcpBridge.readOneRing(
					resolvedName,
					{
						limit: 8,
						...(sessionState.lastSeenOneRingId > 0
							? {
									sinceId: sessionState.lastSeenOneRingId,
									excludeSource: "Antigravity",
								}
							: {}),
					},
					signal,
				),
			);
			clearFailure(ringCooldownScope, dataDir);
			const maxIdFromMsgs = ring.messages.reduce((mx, row) => {
				const id = Number(row?.id);
				return Number.isSafeInteger(id) && id > mx ? id : mx;
			}, 0);
			const nextSeenId = Math.max(
				sessionState.lastSeenOneRingId,
				ring.latestMessageId ?? 0,
				maxIdFromMsgs,
			);

			// 老会话初次建立水位时只落水位，不倒灌历史记录
			if (sessionState.lastSeenOneRingId <= 0) {
				return { text: "", nextSeenId };
			}
			const externalNew = ring.messages.filter((m) => {
				const id = Number(m?.id);
				const src = String(m?.frontendSource || "")
					.trim()
					.toLowerCase();
				return (
					Number.isSafeInteger(id) &&
					id > sessionState.lastSeenOneRingId &&
					src !== "antigravity"
				);
			});
			if (externalNew.length === 0) {
				return { text: "", nextSeenId };
			}
			const lines = [
				`[OneRing 跨端增量 · ${resolvedName}] 期间你在其他端（VCPChat/企微等）的新动态：`,
			];
			for (const m of externalNew) {
				const who =
					m.senderName ||
					(m.role === "assistant" ? resolvedName : settings.defaultUserName);
				const src = m.frontendSource ? `@${m.frontendSource}` : "";
				const snippet = clampText(m.content || "", 260);
				if (snippet) {
					lines.push(`- [${m.timestamp || ""}] ${who}${src}: ${snippet}`);
				}
			}
			return {
				text: lines.length > 1 ? lines.join("\n") : "",
				nextSeenId,
			};
		} catch {
			markFailure(ringCooldownScope, dataDir);
			return { text: "", nextSeenId: sessionState.lastSeenOneRingId };
		}
	};

	const vcpSkillsTask = async (): Promise<{
		text: string;
		expandedNames: string[];
	}> => {
		if (settings.vcpSkillsAutoExpand === false) {
			return { text: "", expandedNames: [] };
		}
		if (isTrivialShortInput(prompt)) {
			return { text: "", expandedNames: [] };
		}
		try {
			const skipSkillNames = collectRecentRecallKeys(
				sessionState.recentVcpSkills ?? [],
				RECENT_INJECT_WINDOW_TURNS,
			);
			const jevConfig = resolveHoronJevConfig({ processEnv: env, dataDir });
			const res = await matchAndExpandVcpSkills({
				prompt,
				client,
				server,
				dataDir,
				skipNames: skipSkillNames,
				jevConfig,
				jevFetch: deps.jevFetch,
			});
			return { text: res.text, expandedNames: res.expandedNames };
		} catch {
			return { text: "", expandedNames: [] };
		}
	};

	const [memRes, ringRes, skillsRes] = await Promise.all([
		memoryTask(),
		oneRingTask(),
		vcpSkillsTask(),
	]);

	const nextRecent =
		memRes.injectedKeys.length > 0
			? [
					...sessionState.recentInjected.slice(
						-(RECENT_INJECT_WINDOW_TURNS - 1),
					),
					{ at: Date.now(), keys: memRes.injectedKeys },
				]
			: sessionState.recentInjected.slice(-RECENT_INJECT_WINDOW_TURNS);

	const nextRecentSkills =
		skillsRes.expandedNames.length > 0
			? [
					...(sessionState.recentVcpSkills ?? []).slice(
						-(RECENT_INJECT_WINDOW_TURNS - 1),
					),
					{ at: Date.now(), keys: skillsRes.expandedNames },
				]
			: (sessionState.recentVcpSkills ?? []).slice(-RECENT_INJECT_WINDOW_TURNS);

	saveSessionState(
		convId,
		{
			...sessionState,
			lastRecalledInputHash: inputHash,
			recentInjected: nextRecent,
			recentVcpSkills: nextRecentSkills,
			lastSeenOneRingId: Math.max(
				sessionState.lastSeenOneRingId,
				ringRes.nextSeenId,
			),
		},
		dataDir,
	);

	return await wrapResult([ringRes.text, skillsRes.text, memRes.text]);
}

if (!process.env.VITEST) {
	const watchdog = setTimeout(() => {
		process.stdout.write("{}\n");
		process.exit(0);
	}, 7000);
	watchdog.unref?.();

	runPreInvocation()
		.then((out) => {
			process.stdout.write(`${JSON.stringify(out)}\n`);
		})
		.catch(() => {
			process.stdout.write("{}\n");
		});
}
