import type { VcpDeckClient } from "@vcpdeck/sdk";
import type {
	VcpAgentBindingInfo,
	VcpMemorySearchResult,
	VcpOneRingReadResult,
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
	saveSessionState,
	upsertCachedAgent,
} from "../core/studio-store.js";
import {
	type AgyHookInput,
	clampText,
	isSubagentSession,
	isTrivialShortInput,
	readConversationTail,
	resolveConversationAgentName,
	sha256Short,
} from "../core/transcript-parser.js";

const DEFAULT_MAX_CHARS = 6000;
const DEFAULT_HISTORY_MESSAGES = 6;
const DEFAULT_MESSAGE_CHARS = 2000;
const DEFAULT_COOLDOWN_MS = 30_000;
const RECENT_INJECT_WINDOW_TURNS = 5;

interface RecallHit {
	rank?: number;
	diary?: string;
	file?: string;
	text?: string;
	score?: number;
	seedCount?: number;
}

interface RecallPayload {
	direct?: RecallHit[];
	associated?: RecallHit[];
	metaFormula?: string | null;
}

/** 格式化 RiverMemo 召回结果与元思考 `metaFormula`，执行 5 轮滑窗去重与字符预算裁剪。 */
export function formatRecallOutput(
	agentName: string,
	rawResult: unknown,
	maxChars: number,
	skipKeys: Set<string>,
): { text: string; injectedKeys: string[] } {
	const data =
		rawResult && typeof rawResult === "object"
			? (rawResult as RecallPayload)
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
		return { text: "", injectedKeys: [] };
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
		if (!pushLine(`#${hit.rank ?? 1}|${hit.diary ?? ""}|${hit.file ?? ""} (score ${score})\n${body}`)) {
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

	if (metaFormula) {
		pushLine(`[meta]\n${metaFormula}`);
	}

	return { text: lines.join("\n"), injectedKeys };
}

/** `PreInvocation` 可注入依赖（供单元测试调用）。 */
export interface PreInvocationDeps {
	hookInput?: AgyHookInput;
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
	getClient?: () => Promise<{ client: VcpDeckClient; server: string }>;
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
		env.ANTIGRAVITY_CONVERSATION_ID ||
		""
	).trim();
	const transcriptPath = (hookInput.transcriptPath || "").trim();
	const rawLastInput = (hookInput.lastUserInput || "").trim();
	if (!convId || !rawLastInput) return {};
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

	const ownerAgentName = resolveConversationAgentName({
		conversationId: convId,
		lastUserInput: rawLastInput,
		transcriptPath,
		dataDir,
	});
	if (!ownerAgentName) return {};

	const prompt = rawLastInput.startsWith("/")
		? rawLastInput
		: clampText(rawLastInput, 2000)
			? (await import("../core/transcript-parser.js")).extractUserRequestText(
					rawLastInput,
				)
			: "";
	if (!prompt || prompt.startsWith("/") || isOpeningTemplateText(prompt)) {
		return {};
	}

	const sessionState = loadSessionState(convId, dataDir);
	const inputHash = sha256Short(`${ownerAgentName}::${prompt}`);
	if (sessionState.lastRecalledInputHash === inputHash) {
		return {};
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
		return {};
	}

	const { client, server } = resolvedClient;
	let agent: VcpAgentBindingInfo | null = findCachedAgent(
		ownerAgentName,
		server,
		dataDir,
	);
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
	if (agent && !agent.enabled) return {};

	const resolvedName = agent?.name ?? ownerAgentName;
	const settings = loadSettings(dataDir);
	const history = readConversationTail(
		transcriptPath,
		DEFAULT_HISTORY_MESSAGES,
		DEFAULT_MESSAGE_CHARS,
	);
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

	const skipKeys = new Set<string>();
	for (const turn of sessionState.recentInjected.slice(
		-RECENT_INJECT_WINDOW_TURNS,
	)) {
		if (Array.isArray(turn?.keys)) {
			for (const k of turn.keys) skipKeys.add(k);
		}
	}

	const memoryTask = async (): Promise<{
		text: string;
		injectedKeys: string[];
	}> => {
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

	const [memRes, ringRes] = await Promise.all([memoryTask(), oneRingTask()]);

	const nextRecent =
		memRes.injectedKeys.length > 0
			? [
					...sessionState.recentInjected.slice(
						-(RECENT_INJECT_WINDOW_TURNS - 1),
					),
					{ at: Date.now(), keys: memRes.injectedKeys },
				]
			: sessionState.recentInjected.slice(-RECENT_INJECT_WINDOW_TURNS);

	saveSessionState(
		convId,
		{
			...sessionState,
			lastRecalledInputHash: inputHash,
			recentInjected: nextRecent,
			lastSeenOneRingId: Math.max(
				sessionState.lastSeenOneRingId,
				ringRes.nextSeenId,
			),
		},
		dataDir,
	);

	const parts = [ringRes.text, memRes.text].filter(Boolean);
	if (parts.length === 0) return {};

	return {
		injectSteps: [{ systemMessage: { systemMessage: parts.join("\n\n") } }],
	};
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
