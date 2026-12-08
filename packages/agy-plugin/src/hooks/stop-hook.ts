import type { VcpDeckClient } from "@vcpdeck/sdk";
import type { VcpAgentBindingInfo } from "@vcpdeck/shared";
import { readHookStdin } from "../core/context-builder.js";
import {
	agentTopicTag,
	callConversationService,
} from "../core/conversation-service.js";
import { resolveDeckClient, withTimeout } from "../core/env-client.js";
import {
	clearFailure,
	findCachedAgent,
	formatAgentTitle,
	getTopicById,
	inCooldown,
	isOpeningTemplateText,
	isPlaceholderTitle,
	loadSessionState,
	loadSettings,
	markFailure,
	saveSessionState,
	upsertCachedAgent,
	upsertTopic,
} from "../core/studio-store.js";
import {
	type AgyHookInput,
	extractLatestTurn,
	extractUserRequestText,
	isSubagentSession,
	isTrivialShortInput,
	resolveConversationAgentName,
	sha256Short,
	summarizeForOneRing,
} from "../core/transcript-parser.js";

function normalizeCompareText(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function buildTurnHash(
	agentName: string,
	stepIndex: number,
	userText: string,
	assistantText: string,
): string {
	return sha256Short(
		`${agentName}::${stepIndex}::${userText}::${assistantText.slice(0, 120)}`,
	);
}

async function extractLatestTurnWithRetry(params: {
	transcriptPath: string;
	expectedUserText: string;
	agentName: string;
	lastSyncedTurnHash: string;
	retryDelayMs?: number;
}) {
	const delay = params.retryDelayMs ?? 180;
	const expectedNorm = normalizeCompareText(params.expectedUserText);
	let latest = extractLatestTurn(params.transcriptPath);
	for (let attempt = 1; attempt < 3; attempt++) {
		const latestUserNorm = normalizeCompareText(latest.userText);
		const hasAssistant = Boolean(latest.assistantText.trim());
		const userMismatch =
			Boolean(expectedNorm) && latestUserNorm !== expectedNorm;

		let staleSameHash = false;
		if (hasAssistant && params.lastSyncedTurnHash) {
			const cUser = summarizeForOneRing(
				latest.userText || params.expectedUserText,
				400,
			);
			const cAssistant = summarizeForOneRing(latest.assistantText, 600);
			if (cUser && cAssistant) {
				staleSameHash =
					buildTurnHash(params.agentName, latest.stepIndex, cUser, cAssistant) ===
						params.lastSyncedTurnHash && Boolean(expectedNorm);
			}
		}
		if (hasAssistant && !userMismatch && !staleSameHash) break;
		await new Promise((r) => setTimeout(r, delay));
		latest = extractLatestTurn(params.transcriptPath);
	}
	return latest;
}

/** `Stop` 钩子可注入依赖（供测试模拟 Transcript 与 VCPDeck 写入）。 */
export interface StopHookDeps {
	hookInput?: AgyHookInput;
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
	retryDelayMs?: number;
	getClient?: () => Promise<{ client: VcpDeckClient; server: string }>;
}

/**
 * Antigravity `Stop` 钩子主逻辑：
 * 1. 严禁触碰子代理及中立窗口；
 * 2. 更新本地话题台账并尽力同步左栏 `[AgentName] 标题`；
 * 3. 在干净收敛且模型未手动调用 `vcp_onering_sync` 时，折叠代码块脱水回写 VCPDeck `OneRing`，并用返回值 `inserted[].id` 推进水位。
 */
export async function runStopHook(deps: StopHookDeps = {}): Promise<void> {
	const env = deps.processEnv ?? process.env;
	const dataDir = deps.dataDir;
	const hookInput = deps.hookInput ?? (await readHookStdin(350));
	const convId = (
		hookInput.conversationId ||
		env.ANTIGRAVITY_CONVERSATION_ID ||
		""
	).trim();
	if (!convId) return;

	const transcriptPath = (hookInput.transcriptPath || "").trim();
	const rawLastInput = (hookInput.lastUserInput || "").trim();
	if (
		isSubagentSession({
			hookInput,
			transcriptPath,
			isSessionStart: false,
			processEnv: env,
		})
	) {
		return;
	}

	const agentName = resolveConversationAgentName({
		conversationId: convId,
		lastUserInput: rawLastInput,
		transcriptPath,
		dataDir,
	});
	if (!agentName) return;

	const existing = getTopicById(convId, dataDir);
	const cleanedInput = extractUserRequestText(rawLastInput);
	const snippet =
		!cleanedInput || isOpeningTemplateText(cleanedInput)
			? ""
			: cleanedInput.replace(/\s+/g, " ").slice(0, 120);
	const now = new Date().toISOString();

	let resolvedTitle = existing?.title ?? "";
	let leftSynced = Boolean(existing?.leftSynced);
	let pinned = existing?.pinned;
	let archived = existing?.archived;

	const conv = await callConversationService<{
		id?: string;
		annotations?: {
			title?: string;
			tags?: unknown[];
			pinned?: boolean;
			archived?: boolean;
		};
		state?: { summary?: string };
		metadata?: Record<string, unknown>;
	}>(
		"GetConversation",
		{ conversationId: convId },
		{ timeoutMs: 1500, processEnv: env },
	);
	if (conv?.id) {
		if (
			isSubagentSession({
				hookInput,
				transcriptPath,
				conversationMeta: conv as unknown as Record<string, unknown>,
				isSessionStart: false,
				processEnv: env,
			})
		) {
			return;
		}
		const curAnnTitle = String(conv.annotations?.title || "").trim();
		const curSummary = String(conv.state?.summary || "").trim();
		if (typeof conv.annotations?.pinned === "boolean")
			pinned = conv.annotations.pinned;
		if (typeof conv.annotations?.archived === "boolean")
			archived = conv.annotations.archived;
		const candidate =
			curAnnTitle ||
			(!isPlaceholderTitle(agentName, curSummary) ? curSummary : "");
		if (candidate && !isPlaceholderTitle(agentName, candidate)) {
			const desiredTitle = formatAgentTitle(agentName, candidate);
			resolvedTitle = desiredTitle;
			const curTags = Array.isArray(conv.annotations?.tags)
				? (conv.annotations.tags as string[])
				: [];
			const tag = agentTopicTag(agentName);
			if (curAnnTitle !== desiredTitle || !curTags.includes(tag)) {
				const updated = await callConversationService<{ id?: string }>(
					"UpdateConversation",
					{
						conversationId: convId,
						annotations: {
							title: desiredTitle,
							tags: [...new Set([...curTags, tag])],
						},
					},
					{ timeoutMs: 1500, processEnv: env },
				);
				if (updated?.id) leftSynced = true;
			} else {
				leftSynced = true;
			}
		}
	}

	const fallbackTitle =
		(!resolvedTitle || isPlaceholderTitle(agentName, resolvedTitle)) && snippet
			? formatAgentTitle(agentName, snippet.slice(0, 28))
			: resolvedTitle || formatAgentTitle(agentName, "新话题");

	try {
		upsertTopic(
			{
				id: convId,
				agentName,
				title: fallbackTitle,
				lastUserInput: snippet || existing?.lastUserInput || "",
				pinned: typeof pinned === "boolean" ? pinned : Boolean(existing?.pinned),
				archived:
					typeof archived === "boolean"
						? archived
						: Boolean(existing?.archived),
				updatedAt: now,
				leftSynced,
			},
			dataDir,
		);
	} catch {
		/* 非阻塞台账更新 */
	}

	const reason = (hookInput.terminationReason || "").trim();
	if (reason && reason !== "NO_TOOL_CALL") return;
	if (!transcriptPath) return;

	const expectedUser = extractUserRequestText(rawLastInput);
	if (
		expectedUser &&
		(isOpeningTemplateText(expectedUser) || isTrivialShortInput(expectedUser))
	) {
		return;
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
		return;
	}

	const { client, server } = resolvedClient;
	let agent: VcpAgentBindingInfo | null = findCachedAgent(
		agentName,
		server,
		dataDir,
	);
	if (!agent) {
		try {
			agent = await withTimeout(1800, (signal) =>
				client.vcpBridge.getAgent(agentName, signal),
			);
			if (agent && agent.enabled) upsertCachedAgent(agent, server, dataDir);
		} catch {
			agent = null;
		}
	}
	if (agent && (!agent.enabled || !agent.oneRingEnabled)) return;

	const cooldownScope = `onering:${server}`;
	if (inCooldown(cooldownScope, 30_000, dataDir)) return;

	const sessionState = loadSessionState(convId, dataDir);
	const latest = await extractLatestTurnWithRetry({
		transcriptPath,
		expectedUserText: expectedUser,
		agentName,
		lastSyncedTurnHash: sessionState.lastSyncedTurnHash,
		retryDelayMs: deps.retryDelayMs,
	});
	if (latest.hasManualOneRingSync) return;

	const rawUser = latest.userText || expectedUser;
	if (!rawUser || isOpeningTemplateText(rawUser) || isTrivialShortInput(rawUser)) {
		return;
	}

	const userText = summarizeForOneRing(rawUser, 400);
	const assistantText = summarizeForOneRing(latest.assistantText, 600);
	if (!userText || !assistantText) return;

	const turnHash = buildTurnHash(
		agentName,
		latest.stepIndex,
		userText,
		assistantText,
	);
	if (sessionState.lastSyncedTurnHash === turnHash) return;

	const settings = loadSettings(dataDir);
	try {
		const res = await withTimeout(2800, (signal) =>
			client.vcpBridge.recordOneRing(
				{
					agentName: agent?.name ?? agentName,
					userText,
					assistantText,
					senderName: settings.defaultUserName,
					frontendSource: "Antigravity",
					maxRecords: 300,
				},
				signal,
			),
		);
		clearFailure(cooldownScope, dataDir);
		let nextSeenId = sessionState.lastSeenOneRingId;
		if (Array.isArray(res.inserted)) {
			for (const row of res.inserted) {
				const id = Number(row?.id);
				if (Number.isSafeInteger(id) && id > nextSeenId) nextSeenId = id;
			}
		}
		saveSessionState(
			convId,
			{
				...sessionState,
				lastSyncedTurnHash: turnHash,
				lastSeenOneRingId: nextSeenId,
			},
			dataDir,
		);
	} catch {
		markFailure(cooldownScope, dataDir);
	}
}

if (!process.env.VITEST) {
	const watchdog = setTimeout(() => {
		process.stdout.write("{}\n");
		process.exit(0);
	}, 6500);
	watchdog.unref?.();

	runStopHook()
		.then(() => {
			process.stdout.write("{}\n");
		})
		.catch(() => {
			process.stdout.write("{}\n");
		});
}
