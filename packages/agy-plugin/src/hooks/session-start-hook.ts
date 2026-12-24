import type { VcpDeckClient } from "@vcpdeck/sdk";
import type {
	VcpAgentBindingInfo,
	VcpOneRingReadResult,
} from "@vcpdeck/shared";
import {
	buildAgentContextBlock,
	readHookStdin,
} from "../core/context-builder.js";
import {
	agentTopicTag,
	getConversationMeta,
	updateConversationAnnotations,
} from "../core/conversation-service.js";
import {
	type DeckEnvSummary,
	resolveDeckClient,
	withTimeout,
} from "../core/env-client.js";
import {
	resolvePluginLocalClient,
	type StudioLocalClientSnapshot,
} from "../core/local-client.js";
import {
	findCachedAgent,
	formatAgentTitle,
	isOpeningTemplateText,
	loadSessionState,
	loadSettings,
	saveSessionState,
	upsertCachedAgent,
	upsertTopic,
} from "../core/studio-store.js";
import {
	type AgyHookInput,
	isSubagentSession,
	resolveConversationAgentName,
} from "../core/transcript-parser.js";
import {
	buildHoronManualPointerNotice,
	buildHoronWakeupReminder,
	buildVcpPersonaPriorityNotice,
	filterHoronLoginOutput,
} from "../horon/boot-filter.js";
import { resolveHoronRemote } from "../horon/credentials.js";
import { syncSession, wrapHarnessMessage } from "../horon/evaluator.js";
import {
	readHoronLoginCache,
	writeHoronLoginCache,
} from "../horon/login-cache.js";
import { runHoronCli, syncRulesIfNeeded } from "../horon/remote-client.js";
import {
	isNodeSqliteAvailable,
	openRulesDatabase,
	rulesDatabaseExists,
} from "../horon/rules-db.js";

/** `SessionStart` 可注入依赖（便于单元测试，不依赖真实网络或文件系统默认路径）。 */
export interface SessionStartDeps {
	hookInput?: AgyHookInput;
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
	getClient?: () => Promise<{ client: VcpDeckClient; server: string }>;
	getConvMeta?: (id: string) => Promise<Record<string, unknown> | null>;
	updateConvTags?: (id: string, tags: string[]) => Promise<void>;
	horonFetch?: typeof fetch;
}

/**
 * Antigravity `SessionStart` 钩子主逻辑：
 * - 当设置中 `activeAgent` 为空或处于子代理会话时返回空对象 `{}`；
 * - 从 VCPDeck 拉取激活角色人设与初始 OneRing 流水（网络超时/失败自动降级读取本地热缓存）；
 * - 记录初始 OneRing 水位、本地话题台账与左栏 tag。
 */
export async function runSessionStart(
	deps: SessionStartDeps = {},
): Promise<{ injectSteps?: Array<{ systemMessage: { systemMessage: string } }> }> {
	const env = deps.processEnv ?? process.env;
	const dataDir = deps.dataDir;
	const hookInput = deps.hookInput ?? (await readHookStdin(300));
	const settings = loadSettings(dataDir);
	const horonRemote = resolveHoronRemote({ dataDir, processEnv: env });

	const convId = (
		hookInput.conversationId ||
		hookInput.conversation_id ||
		env.ANTIGRAVITY_CONVERSATION_ID ||
		""
	).trim();
	const transcriptPath = (hookInput.transcriptPath || "").trim();
	const isCompactReset =
		hookInput.source === "compact" ||
		hookInput.source === "clear" ||
		Boolean(hookInput.reset);

	// 多窗口防串台：
	// - 上下文压缩/清空（compact/clear/reset）属于已有会话延续，严格按本会话既有归属恢复（中立会话保持中立，绝不回退全局 activeAgent）；
	// - 非压缩时若本会话在 topics.json、输入标签或 transcript 中已有绑定，同样优先沿用既有归属；
	// - 仅全新会话才读取全局 settings.activeAgent。
	const boundAgentName = convId
		? resolveConversationAgentName({
				conversationId: convId,
				lastUserInput: hookInput.lastUserInput ?? "",
				transcriptPath,
				dataDir,
			}).trim()
		: "";
	const activeName = isCompactReset
		? boundAgentName
		: boundAgentName || settings.activeAgent.trim();

	if (!activeName && !horonRemote) return {};

	const convMeta = convId
		? await (deps.getConvMeta
				? deps.getConvMeta(convId)
				: getConversationMeta(convId, 800))
		: null;

	if (
		isSubagentSession({
			hookInput,
			transcriptPath,
			conversationMeta: convMeta,
			isSessionStart: true,
			processEnv: env,
		})
	) {
		return {};
	}

	const vcpTask = async (): Promise<{
		agent: VcpAgentBindingInfo | null;
		systemMessage: string;
	}> => {
		if (!activeName) return { agent: null, systemMessage: "" };

		let client: VcpDeckClient | null = null;
		let server = "";
		let envSummary: DeckEnvSummary | null = null;
		try {
			if (deps.getClient) {
				const resolved = await deps.getClient();
				client = resolved.client;
				server = resolved.server;
			} else {
				const resolved = await resolveDeckClient({ processEnv: env });
				client = resolved.client;
				server = resolved.summary.server;
				envSummary = resolved.summary;
			}
		} catch {
			client = null;
		}

		let agent: VcpAgentBindingInfo | null = null;
		if (client) {
			try {
				agent = await withTimeout(2500, (signal) =>
					client.vcpBridge.getAgent(activeName, signal),
				);
				if (agent && agent.enabled) {
					upsertCachedAgent(agent, server, dataDir);
				}
			} catch {
				agent = null;
			}
		}
		if (!agent) {
			agent = findCachedAgent(activeName, server || undefined, dataDir);
		}
		if (!agent || !agent.enabled) return { agent: null, systemMessage: "" };

		if (convId) {
			try {
				const rawInput = (hookInput.lastUserInput || "").trim();
				const sepIdx = rawInput.lastIndexOf("\n---\n");
				const tail = sepIdx >= 0 ? rawInput.slice(sepIdx + 5).trim() : rawInput;
				const cleaned = tail.replace(/\s+/g, " ").trim();
				const snippet = isOpeningTemplateText(cleaned)
					? ""
					: cleaned.slice(0, 120);
				const initTitle = snippet
					? formatAgentTitle(agent.name, snippet.slice(0, 28))
					: formatAgentTitle(agent.name, "新话题");
				upsertTopic(
					{
						id: convId,
						agentName: agent.name,
						title: initTitle,
						lastUserInput: snippet,
						leftSynced: false,
					},
					dataDir,
				);
			} catch {
				/* 非阻塞话题登记 */
			}

			try {
				const tag = agentTopicTag(agent.name);
				if (deps.updateConvTags) {
					await deps.updateConvTags(convId, [tag]);
				} else {
					await updateConversationAnnotations(convId, { tags: [tag] }, 1500);
				}
			} catch {
				/* 非阻塞左栏标签 */
			}
		}

		const [oneRingData, localClient] = await Promise.all([
			client && agent.oneRingEnabled
				? withTimeout(3500, (signal) =>
						client!.vcpBridge.readOneRing(
							agent!.name,
							{ limit: agent!.oneRingReadLimit },
							signal,
						),
					).catch(() => null)
				: Promise.resolve(null as VcpOneRingReadResult | null),
			client
				? resolvePluginLocalClient({
						client,
						summary: envSummary,
						serverOrigin: server,
						deps: { processEnv: env },
						timeoutMs: 2000,
					})
				: Promise.resolve(null as StudioLocalClientSnapshot | null),
		]);

		if (convId && oneRingData) {
			const maxFromMsgs = oneRingData.messages.reduce((m, row) => {
				const id = Number(row?.id);
				return Number.isSafeInteger(id) && id > m ? id : m;
			}, 0);
			const watermark = Math.max(oneRingData.latestMessageId ?? 0, maxFromMsgs);
			if (watermark > 0) {
				const st = loadSessionState(convId, dataDir);
				if (watermark > st.lastSeenOneRingId) {
					saveSessionState(
						convId,
						{ ...st, lastSeenOneRingId: watermark },
						dataDir,
					);
				}
			}
		}

		const systemMessage = buildAgentContextBlock({
			agent,
			oneRingData,
			localClient,
			userName: settings.defaultUserName,
			mode: "session-start",
		});
		return { agent, systemMessage };
	};

	const horonTask = async (): Promise<{
		readyNotice: string;
		rawLoginOutput: string;
		loginFromCache: boolean;
		needsManualLogin: boolean;
	}> => {
		if (!horonRemote || !isNodeSqliteAvailable()) {
			return {
				readyNotice: "",
				rawLoginOutput: "",
				loginFromCache: false,
				needsManualLogin: false,
			};
		}

		let rawLoginOutput = "";
		let loginFromCache = false;
		let needsManualLogin = false;
		let expectedVersion: string | null = null;
		const needBootLogin =
			!activeName || horonRemote.bootPolicy !== "circuit-only";

		// 4500ms 窗口（与 vcpTask 并行，仍在 8.5s watchdog 内）：
		// 1) 云端 login 成功 -> 写入本地热缓存并注入；
		// 2) 云端超时/失败 -> 优先降级注入本地缓存；
		// 3) 本地无缓存 -> 注入一次性唤醒提醒，引导模型首轮先调 horon_cli(["login"])。
		try {
			if (needBootLogin) {
				const cliRes = await runHoronCli(
					horonRemote,
					{
						args: ["login", "--without-manual"],
						sessionId: convId || "session-start",
					},
					{ timeoutMs: 4500, fetchImpl: deps.horonFetch },
				);
				if (cliRes.ok && cliRes.output.trim()) {
					rawLoginOutput = cliRes.output;
					writeHoronLoginCache(horonRemote.loginCachePath, {
						output: cliRes.output,
						rulesVersion: cliRes.rulesVersion,
						stale: false,
					});
				}
				expectedVersion = cliRes.rulesVersion;
			}
			await syncRulesIfNeeded(horonRemote, expectedVersion, {
				timeoutMs: 3000,
				fetchImpl: deps.horonFetch,
			});
		} catch {
			/* fail-open：降级使用本地缓存与 rules.db */
		}

		if (needBootLogin && !rawLoginOutput) {
			const cached = readHoronLoginCache(horonRemote.loginCachePath);
			if (cached?.output) {
				rawLoginOutput = cached.output;
				loginFromCache = true;
			} else {
				needsManualLogin = true;
			}
		}

		if (isCompactReset && convId) {
			const st = loadSessionState(convId, dataDir);
			if (st.horonLoginInjectedAt) {
				const { horonLoginInjectedAt: _dropped, ...rest } = st;
				saveSessionState(convId, rest, dataDir);
			}
		}

		let readyNotice = "";
		if (convId && rulesDatabaseExists(horonRemote.rulesDbPath)) {
			let db: ReturnType<typeof openRulesDatabase> | null = null;
			try {
				db = openRulesDatabase(horonRemote.rulesDbPath);
				const msg = syncSession(db, convId, "antigravity", {
					reset: isCompactReset,
				});
				if (msg) readyNotice = wrapHarnessMessage([msg]);
			} catch {
				/* rules.db 损坏或锁死时降级，绝不拖垮 VCP 人设注入 */
			} finally {
				db?.close();
			}
		}

		return {
			readyNotice,
			rawLoginOutput,
			loginFromCache,
			needsManualLogin,
		};
	};

	const [vcpRes, horonRes] = await Promise.all([vcpTask(), horonTask()]);
	const parts: string[] = [];
	if (vcpRes.systemMessage) {
		parts.push(vcpRes.systemMessage);
	}

	if (horonRemote) {
		const filtered = filterHoronLoginOutput(horonRes.rawLoginOutput, {
			vcpAgentName: vcpRes.agent?.name ?? null,
			bootPolicy: horonRemote.bootPolicy,
		});
		const loginBody = filtered.text
			? [
					horonRes.loginFromCache
						? `[Horon 启动记忆 · 本地缓存降级]\n${filtered.text}`
						: filtered.text,
					buildHoronManualPointerNotice(),
				].join("\n\n")
			: "";
		const wakeupNotice =
			!loginBody && horonRes.needsManualLogin
				? buildHoronWakeupReminder()
				: "";
		const horonSections = [
			horonRes.readyNotice,
			loginBody,
			wakeupNotice,
		].filter(Boolean);
		if (horonSections.length > 0) {
			if (vcpRes.agent?.name) {
				parts.push(buildVcpPersonaPriorityNotice(vcpRes.agent.name));
			}
			parts.push(horonSections.join("\n\n"));
		}

		if (convId && (loginBody || horonRes.rawLoginOutput.trim())) {
			const st = loadSessionState(convId, dataDir);
			saveSessionState(
				convId,
				{ ...st, horonLoginInjectedAt: Date.now() },
				dataDir,
			);
		}
	}

	if (parts.length === 0) return {};

	return {
		injectSteps: [{ systemMessage: { systemMessage: parts.join("\n\n") } }],
	};
}

if (!process.env.VITEST) {
	const watchdog = setTimeout(() => {
		process.stdout.write("{}\n");
		process.exit(0);
	}, 8500);
	watchdog.unref?.();

	runSessionStart()
		.then((out) => {
			process.stdout.write(`${JSON.stringify(out)}\n`);
		})
		.catch(() => {
			process.stdout.write("{}\n");
		});
}
