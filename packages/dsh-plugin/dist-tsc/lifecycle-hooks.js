import { randomUUID } from "node:crypto";
import { collectRecentRecallKeys, formatRecallOutput, } from "@vcpdeck/shared";
import { buildAgentContextBlock, buildHoronManualPointerNotice, buildHoronWakeupReminder, buildVcpPersonaPriorityNotice, clampText, drainNotifications, evaluateToolGuardsReadOnly, filterHoronLoginOutput, getTopicById, guardToolAsync, HoronEvaluator, isNodeSqliteAvailable, isTrivialShortInput, loadCachedAgents, loadSessionState, matchAndExpandVcpSkills, matchBinding, matchLocalHoronConceptHints, openRulesDatabase, parseSkippedHoronHintIds, popPendingNotifications, pushPendingNotifications, resolvePluginLocalClient, rulesDatabaseExists, runHoronCli, saveSessionState, senseAsync, sha256Short, summarizeForOneRing, summarizeTopicTitle, syncRulesIfNeeded, syncSession, upsertCachedAgent, upsertTopic, withTimeout, wrapHarnessMessage, writeHoronLoginCache, } from "@vcpdeck/studio-core";
import { readVolatile, } from "./types.js";
const SOURCE_KIND = "vcpdeck-studio";
function bannerMessage(text, summary) {
    return Object.freeze({
        id: randomUUID(),
        role: "user",
        content: [{ type: "text", text }],
        source: { kind: SOURCE_KIND, form: "notice", summary },
    });
}
function contentText(content) {
    if (typeof content === "string")
        return content;
    if (!Array.isArray(content)) {
        return content == null ? "" : JSON.stringify(content);
    }
    return content
        .map((block) => block &&
        typeof block === "object" &&
        block.type === "text" &&
        typeof block.text === "string"
        ? block.text
        : "")
        .filter(Boolean)
        .join("\n");
}
function sidOf(agent) {
    const id = agent?.id ?? agent?.session?.id;
    return id !== undefined && id !== null ? String(id) : null;
}
function syncLocalTopic(runtime, agent, sid, userSnippet) {
    try {
        const activeAgent = runtime.getEffectiveAgentName(sid);
        const existing = getTopicById(sid, runtime.dataDir);
        const headerTitle = typeof agent?.session?.header?.title === "string"
            ? agent.session.header.title.trim()
            : "";
        const cleanSnippet = (userSnippet ?? "").replace(/\s+/g, " ").trim();
        const isPlaceholder = !existing?.title ||
            existing.title === "新话题" ||
            existing.title === sid;
        const resolvedTitle = !isPlaceholder
            ? existing.title
            : headerTitle ||
                (cleanSnippet ? summarizeTopicTitle(cleanSnippet, 22) : "新话题");
        upsertTopic({
            id: sid,
            agentName: activeAgent || "__horon_only__",
            title: resolvedTitle,
            lastUserInput: cleanSnippet
                ? clampText(cleanSnippet, 140)
                : (existing?.lastUserInput ?? ""),
            updatedAt: new Date().toISOString(),
            leftSynced: Boolean(headerTitle),
        }, runtime.dataDir);
    }
    catch {
        /* 非阻塞台账同步 */
    }
}
function isChildAgent(agent) {
    return Boolean(agent?.session?.header?.parentSession);
}
/**
 * 注册 DSH 全生命周期钩子（1:1 覆盖 Antigravity 6 个 Hook 与原 `horon-harness`）：
 * - `agent/created` + `session/event` + `agent/disposed`
 * - `agent/pre-step`：首步/压缩后注入 VCP 人设 + OneRing + 本机节点 + Horon Boot；用户步注入 Horon 提醒 + RiverMemo 被动召回
 * - `tools/pre-execute`（`prepend: true`）：本地 `node:sqlite` Horon 门禁 + `tool_call` Jev 复筛
 * - `tools/post-execute`：推进 Horon `tool_result` 传感器并注入 `additionalContexts`
 * - `agent/turn-stopping`：评估 `model_message` + `force_continue`（`agent.steer` 续跑）+ 排空通知 + OneRing 自动同步
 */
export function registerDshLifecycleHooks(ctx, runtime, registry) {
    const disposers = [];
    const started = new Set();
    const compacted = new Set();
    const continuing = new Set();
    const lastUserBySession = new Map();
    const lastAssistantBySession = new Map();
    const queues = new Map();
    const inOrder = (sid, fn) => {
        const run = (queues.get(sid) ?? Promise.resolve()).then(fn);
        queues.set(sid, run.catch(() => { }));
        return run;
    };
    const track = (off) => {
        if (typeof off === "function")
            disposers.push(off);
    };
    track(ctx.on("agent/created", ({ agent, source }) => {
        const sid = sidOf(agent);
        if (!sid)
            return;
        if (source === "compact" || source === "clear") {
            compacted.add(sid);
        }
    }));
    track(ctx.on("session/event", (session, event) => {
        const sid = session?.id !== undefined && session?.id !== null
            ? String(session.id)
            : null;
        if (!sid || !event)
            return;
        if (event.type === "assistant/message") {
            const msg = event.data?.message;
            const text = contentText(msg?.content);
            if (text.trim())
                lastAssistantBySession.set(sid, text);
        }
        else if ((event.type === "compaction/end" && !event.data?.error) ||
            event.type === "compaction/prune") {
            compacted.add(sid);
            lastAssistantBySession.delete(sid);
        }
    }));
    track(ctx.on("agent/disposed", ({ agent }) => {
        const sid = sidOf(agent);
        if (!sid)
            return;
        started.delete(sid);
        compacted.delete(sid);
        continuing.delete(sid);
        lastUserBySession.delete(sid);
        lastAssistantBySession.delete(sid);
        queues.delete(sid);
    }));
    /** 构建首步/压缩后注入块（VCP 人设 + OneRing + 本机 Client + Horon Boot）。 */
    const buildSessionOpeningContext = async (sid, isCompact) => {
        const settings = runtime.getSettings();
        const activeAgentName = runtime.getEffectiveAgentName(sid);
        const parts = [];
        // 1. VCP 人设与 OneRing 注入（仅当激活了 VCP 角色时）
        if (activeAgentName) {
            let agent = null;
            let oneRingData = null;
            let localClient = null;
            try {
                const { client, summary } = await runtime.getClient();
                agent = await withTimeout(3500, (signal) => client.vcpBridge.getAgent(activeAgentName, signal));
                if (agent) {
                    upsertCachedAgent(agent, summary.server, runtime.dataDir);
                    const [ringRes, localRes] = await Promise.all([
                        agent.oneRingEnabled
                            ? withTimeout(3000, (signal) => client.vcpBridge.readOneRing(agent.name, { limit: agent.oneRingReadLimit }, signal)).catch(() => null)
                            : Promise.resolve(null),
                        resolvePluginLocalClient({
                            client,
                            summary,
                            deps: { processEnv: runtime.processEnv },
                            timeoutMs: 2000,
                        }).catch(() => null),
                    ]);
                    oneRingData = ringRes;
                    localClient = localRes;
                }
            }
            catch {
                agent = matchBinding(loadCachedAgents(undefined, runtime.dataDir), activeAgentName);
            }
            if (agent) {
                parts.push(buildAgentContextBlock({
                    agent,
                    oneRingData,
                    localClient,
                    userName: settings.defaultUserName,
                    mode: "session-start",
                }));
            }
        }
        // 2. Horon 开局唤醒 + 规则库同步/重置
        const horon = await runtime.resolveHoronRemoteEffective();
        const startupReminder = Boolean(readVolatile(runtime.config, "startupReminder", true));
        if (horon && startupReminder) {
            if (isNodeSqliteAvailable() && rulesDatabaseExists(horon.rulesDbPath)) {
                let db = null;
                try {
                    db = openRulesDatabase(horon.rulesDbPath, {
                        fastOpen: true,
                        skipCleanup: true,
                    });
                    syncSession(db, sid, "dsh");
                    if (isCompact) {
                        new HoronEvaluator(db, sid).resetSession();
                    }
                }
                catch {
                    /* ignore */
                }
                finally {
                    db?.close();
                }
            }
            const needBootLogin = !activeAgentName || horon.bootPolicy !== "circuit-only";
            let loginOutput = null;
            if (needBootLogin) {
                const cliRes = await runHoronCli(horon, { args: ["login", "--without-manual"], sessionId: sid }, { fetchImpl: runtime.deps.horonFetch, timeoutMs: 3500 });
                if (cliRes.ok && cliRes.output.trim()) {
                    loginOutput = cliRes.output;
                    writeHoronLoginCache(horon.loginCachePath, {
                        output: loginOutput,
                        rulesVersion: cliRes.rulesVersion ?? null,
                    });
                    if (cliRes.rulesVersion) {
                        await withTimeout(3000, () => syncRulesIfNeeded(horon, cliRes.rulesVersion, {
                            fetchImpl: runtime.deps.horonFetch,
                        })).catch(() => { });
                    }
                }
                else {
                    const cached = runtime.readCachedHoronLogin(horon.loginCachePath);
                    if (cached?.output)
                        loginOutput = cached.output;
                }
            }
            else {
                await withTimeout(3000, () => syncRulesIfNeeded(horon, null, {
                    fetchImpl: runtime.deps.horonFetch,
                })).catch(() => { });
            }
            if (loginOutput) {
                if (activeAgentName) {
                    const filtered = filterHoronLoginOutput(loginOutput, {
                        vcpAgentName: activeAgentName,
                        bootPolicy: horon.bootPolicy,
                    });
                    parts.push([
                        buildVcpPersonaPriorityNotice(activeAgentName),
                        filtered.text,
                        buildHoronManualPointerNotice(),
                    ]
                        .filter(Boolean)
                        .join("\n\n"));
                }
                else {
                    parts.push([loginOutput, buildHoronManualPointerNotice()].join("\n\n"));
                }
            }
            else if (needBootLogin) {
                parts.push(buildHoronWakeupReminder());
            }
        }
        return parts.length > 0 ? parts.join("\n\n") : null;
    };
    /** 评估常规用户消息：Horon user_message 传感器 + 本地轻量概念索引提示 + VCP RiverMemo/MetaThinking 语义召回。 */
    const buildUserTurnContext = async (sid, userPrompt) => {
        const chunks = [];
        const activeAgentName = runtime.getEffectiveAgentName(sid);
        // 1. Horon user_message 传感器与待发通知（优先级在前）
        const horon = await runtime.resolveHoronRemoteEffective();
        if (horon && isNodeSqliteAvailable() && rulesDatabaseExists(horon.rulesDbPath)) {
            const allowHoronMemory = !activeAgentName || horon.bootPolicy !== "circuit-only";
            let db = null;
            try {
                db = openRulesDatabase(horon.rulesDbPath, {
                    fastOpen: true,
                    skipCleanup: true,
                });
                syncSession(db, sid, "dsh");
                // 新用户回合入口先清零上一回合可能因异常中止残留的 turn 传感器（与 AGY PreInvocation 对齐）
                new HoronEvaluator(db, sid).endTurn();
                const jevConfig = await runtime.resolveHoronJevEffective();
                const fired = await senseAsync(db, sid, { eventType: "user_message", text: userPrompt }, {
                    jevConfig,
                    timeoutMs: 2500,
                    fetchImpl: runtime.deps.horonFetch,
                });
                const wrapped = drainNotifications(db, sid, fired);
                if (wrapped)
                    chunks.push(wrapped);
                if (allowHoronMemory &&
                    userPrompt &&
                    !userPrompt.startsWith("/") &&
                    !isTrivialShortInput(userPrompt)) {
                    const hintState = loadSessionState(sid, runtime.dataDir);
                    const skipIds = parseSkippedHoronHintIds(collectRecentRecallKeys(hintState.recentHoronHints ?? [], 5));
                    const hintRes = matchLocalHoronConceptHints(db, userPrompt, {
                        limit: 3,
                        skipIds,
                    });
                    if (hintRes.text) {
                        chunks.push(hintRes.text);
                        saveSessionState(sid, {
                            ...hintState,
                            recentHoronHints: [
                                ...(hintState.recentHoronHints ?? []).slice(-4),
                                { at: Date.now(), keys: hintRes.keys },
                            ],
                        }, runtime.dataDir);
                    }
                }
            }
            catch {
                /* fail open */
            }
            finally {
                db?.close();
            }
        }
        // 2. VCP RiverMemo / MetaThinking 被动召回 + VCP SkillBridge 按轮自动展开（并发执行，ADR-0088）
        const settings = runtime.getSettings();
        const state = loadSessionState(sid, runtime.dataDir);
        const allowSkillsExpand = settings.vcpSkillsAutoExpand !== false &&
            Boolean(userPrompt) &&
            !userPrompt.startsWith("/") &&
            !isTrivialShortInput(userPrompt);
        const allowMemoryRecall = Boolean(activeAgentName) && !isTrivialShortInput(userPrompt);
        if (allowMemoryRecall || allowSkillsExpand) {
            try {
                const { client, summary } = await runtime.getClient();
                const jevConfig = allowSkillsExpand
                    ? await runtime.resolveHoronJevEffective().catch(() => null)
                    : null;
                const inputHash = activeAgentName
                    ? sha256Short(`${activeAgentName}::${userPrompt}`)
                    : "";
                const memoryPromise = (async () => {
                    if (!allowMemoryRecall || state.lastRecalledInputHash === inputHash) {
                        return null;
                    }
                    try {
                        const recall = await withTimeout(4000, (signal) => client.vcpBridge.searchMemory({
                            agentName: activeAgentName,
                            query: clampText(userPrompt, 800),
                        }, signal));
                        const skipKeys = collectRecentRecallKeys(state.recentInjected, 5);
                        return formatRecallOutput(activeAgentName, recall?.data, 6000, skipKeys);
                    }
                    catch {
                        return null;
                    }
                })();
                const skillsPromise = (async () => {
                    if (!allowSkillsExpand)
                        return null;
                    try {
                        const skipSkillNames = collectRecentRecallKeys(state.recentVcpSkills ?? [], 5);
                        return await matchAndExpandVcpSkills({
                            prompt: userPrompt,
                            client,
                            server: summary.server,
                            dataDir: runtime.dataDir,
                            skipNames: skipSkillNames,
                            jevConfig,
                            jevFetch: runtime.deps.horonFetch,
                        });
                    }
                    catch {
                        return null;
                    }
                })();
                const [formatted, skillsRes] = await Promise.all([
                    memoryPromise,
                    skillsPromise,
                ]);
                const nextRecent = formatted && formatted.injectedKeys.length > 0
                    ? [
                        ...state.recentInjected.slice(-4),
                        { at: Date.now(), keys: formatted.injectedKeys },
                    ]
                    : state.recentInjected.slice(-5);
                const nextRecentSkills = skillsRes && skillsRes.expandedNames.length > 0
                    ? [
                        ...(state.recentVcpSkills ?? []).slice(-4),
                        { at: Date.now(), keys: skillsRes.expandedNames },
                    ]
                    : (state.recentVcpSkills ?? []).slice(-5);
                if (formatted || (skillsRes && skillsRes.expandedNames.length > 0)) {
                    saveSessionState(sid, {
                        ...state,
                        ...(formatted ? { lastRecalledInputHash: inputHash } : {}),
                        recentInjected: nextRecent,
                        recentVcpSkills: nextRecentSkills,
                    }, runtime.dataDir);
                }
                if (skillsRes?.text)
                    chunks.push(skillsRes.text);
                if (formatted?.text)
                    chunks.push(formatted.text);
            }
            catch {
                /* 被动召回或技能展开超时/离线时静默降级 */
            }
        }
        return chunks.length > 0 ? chunks.join("\n\n") : null;
    };
    // ── 1. agent/pre-step：开局人设/Horon Boot + 每轮 Horon 提醒 & RiverMemo 召回 ──
    track(ctx.on("agent/pre-step", async (payload, next) => {
        const decision = await next();
        const sid = sidOf(payload.agent);
        if (!sid || registry.isMutedSubagent(sid) || decision?.kind !== "enter") {
            return decision;
        }
        if (payload.signal?.aborted)
            return decision;
        const extraMessages = [];
        const isCompact = compacted.delete(sid);
        const isFirst = !started.has(sid);
        if (isFirst || isCompact) {
            started.add(sid);
            runtime.bindSessionAgent(sid, runtime.getEffectiveAgentName(sid));
            const opening = await inOrder(sid, () => buildSessionOpeningContext(sid, isCompact));
            if (opening) {
                extraMessages.push(bannerMessage(opening, isCompact
                    ? "VCPDeck Studio · 压缩恢复"
                    : "VCPDeck Studio · 开局上下文"));
            }
        }
        const typed = (decision.messages ?? payload.messages ?? []).filter((m) => m?.source?.kind === "user");
        if (typed.length > 0) {
            continuing.delete(sid);
            const prompt = typed
                .map((m) => contentText(m.content))
                .filter(Boolean)
                .join("\n")
                .trim();
            if (prompt) {
                lastUserBySession.set(sid, prompt);
                syncLocalTopic(runtime, payload.agent, sid, prompt);
                const turnNotice = await inOrder(sid, () => buildUserTurnContext(sid, prompt));
                if (turnNotice) {
                    extraMessages.push(bannerMessage(turnNotice, "VCPDeck Studio · 记忆与电路"));
                }
            }
        }
        if (extraMessages.length === 0)
            return decision;
        return {
            ...decision,
            messages: [...(decision.messages ?? []), ...extraMessages],
        };
    }));
    // ── 2. tools/pre-execute：本地 Horon 门禁与 tool_call 传感器（prepend: true） ──
    track(ctx.on("tools/pre-execute", async (exec, next) => {
        const sid = sidOf(exec?.agent);
        if (sid && !registry.isMutedSubagent(sid) && !exec?.signal?.aborted) {
            const horon = await runtime.resolveHoronRemoteEffective();
            if (horon &&
                isNodeSqliteAvailable() &&
                rulesDatabaseExists(horon.rulesDbPath)) {
                const check = await inOrder(sid, async () => {
                    const toolName = exec.name || "";
                    const toolArgs = exec.arguments ?? {};
                    let db = null;
                    try {
                        db = openRulesDatabase(horon.rulesDbPath, {
                            fastOpen: true,
                            skipCleanup: true,
                            busyTimeoutMs: 1000,
                        });
                        syncSession(db, sid, "dsh");
                        const jevConfig = await runtime.resolveHoronJevEffective();
                        const res = await guardToolAsync(db, sid, { toolName, toolArgs }, {
                            jevConfig,
                            timeoutMs: 1200,
                            fetchImpl: runtime.deps.horonFetch,
                        });
                        if (!res.allowed) {
                            const denyItems = res.denyReason
                                ? [...res.firedMessages, res.denyReason]
                                : res.firedMessages;
                            return {
                                blocked: true,
                                reason: wrapHarnessMessage(denyItems),
                            };
                        }
                        if (res.firedMessages.length > 0) {
                            pushPendingNotifications(db, sid, res.firedMessages);
                        }
                        return { blocked: false };
                    }
                    catch (err) {
                        let roDb = null;
                        try {
                            roDb = openRulesDatabase(horon.rulesDbPath, {
                                readOnly: true,
                                busyTimeoutMs: 500,
                            });
                            const roRes = evaluateToolGuardsReadOnly(roDb, sid, {
                                toolName,
                                toolArgs,
                                fallbackAdapter: "dsh",
                            });
                            if (!roRes.allowed) {
                                const denyItems = roRes.denyReason
                                    ? [...roRes.firedMessages, roRes.denyReason]
                                    : roRes.firedMessages;
                                return {
                                    blocked: true,
                                    reason: wrapHarnessMessage(denyItems),
                                };
                            }
                            return { blocked: false };
                        }
                        catch (roErr) {
                            const msg = err instanceof Error ? err.message : String(err);
                            const roMsg = roErr instanceof Error ? roErr.message : String(roErr);
                            if (/\b(?:busy|locked)\b/i.test(`${msg} ${roMsg}`)) {
                                return {
                                    blocked: true,
                                    reason: wrapHarnessMessage([
                                        `Local Horon rules.db is temporarily locked (${msg}); tool call blocked fail-closed to protect guards.`,
                                    ]),
                                };
                            }
                            return { blocked: false };
                        }
                        finally {
                            roDb?.close();
                        }
                    }
                    finally {
                        db?.close();
                    }
                });
                if (check.blocked) {
                    return {
                        kind: "deny",
                        reason: check.reason ||
                            "【Horon Harness】当前工具调用已被 Horon 守卫门禁拦截。",
                    };
                }
            }
        }
        return next();
    }, { prepend: true }));
    // ── 3. tools/post-execute：推进 tool_result 传感器并注入 additionalContexts ──
    track(ctx.on("tools/post-execute", async (exec, result, next) => {
        const downstream = await next();
        const sid = sidOf(exec?.agent);
        if (!sid || registry.isMutedSubagent(sid) || exec?.signal?.aborted) {
            return downstream;
        }
        const horon = await runtime.resolveHoronRemoteEffective();
        if (!horon ||
            !isNodeSqliteAvailable() ||
            !rulesDatabaseExists(horon.rulesDbPath)) {
            return downstream;
        }
        const shown = downstream?.kind === "block"
            ? downstream.feedback
            : (downstream?.content ?? result?.content);
        const notices = await inOrder(sid, async () => {
            let db = null;
            try {
                db = openRulesDatabase(horon.rulesDbPath, {
                    fastOpen: true,
                    skipCleanup: true,
                });
                syncSession(db, sid, "dsh");
                const jevConfig = await runtime.resolveHoronJevEffective();
                return await senseAsync(db, sid, {
                    eventType: "tool_result",
                    text: contentText(shown),
                    toolName: exec.name || "",
                    toolArgs: exec.arguments ?? {},
                }, {
                    jevConfig,
                    timeoutMs: 2500,
                    fetchImpl: runtime.deps.horonFetch,
                });
            }
            catch {
                return [];
            }
            finally {
                db?.close();
            }
        });
        if (notices.length === 0)
            return downstream;
        const wrapped = wrapHarnessMessage(notices);
        if (!wrapped)
            return downstream;
        return {
            ...downstream,
            additionalContexts: [
                bannerMessage(wrapped, `Horon Harness · ${exec.name || "tool"}`),
                ...(downstream?.additionalContexts ?? []),
            ],
        };
    }));
    // ── 4. agent/turn-stopping：model_message + force_continue 续跑 + OneRing 自动脱水同步 ──
    track(ctx.on("agent/turn-stopping", async ({ agent, signal, }) => {
        const sid = sidOf(agent);
        if (!sid || registry.isMutedSubagent(sid) || signal?.aborted)
            return;
        const wasContinuing = continuing.delete(sid);
        const lastAssistant = lastAssistantBySession.get(sid) ?? "";
        const lastUser = lastUserBySession.get(sid) ?? "";
        lastAssistantBySession.delete(sid);
        // 4a. Horon model_message 传感器与 pending 排空
        const horon = await runtime.resolveHoronRemoteEffective();
        if (horon &&
            isNodeSqliteAvailable() &&
            rulesDatabaseExists(horon.rulesDbPath)) {
            const stopDecision = await inOrder(sid, async () => {
                let db = null;
                try {
                    db = openRulesDatabase(horon.rulesDbPath, {
                        fastOpen: true,
                        skipCleanup: true,
                    });
                    syncSession(db, sid, "dsh");
                    const jevConfig = await runtime.resolveHoronJevEffective();
                    const fired = lastAssistant
                        ? await senseAsync(db, sid, { eventType: "model_message", text: lastAssistant }, {
                            jevConfig,
                            timeoutMs: 5500,
                            fetchImpl: runtime.deps.horonFetch,
                        })
                        : [];
                    const pending = popPendingNotifications(db, sid);
                    const combined = [...fired, ...pending].filter(Boolean);
                    const shouldSteer = !wasContinuing && !isChildAgent(agent) && combined.length > 0;
                    if (!shouldSteer) {
                        new HoronEvaluator(db, sid).endTurn();
                    }
                    return {
                        shouldSteer,
                        reason: wrapHarnessMessage(combined),
                    };
                }
                catch {
                    return { shouldSteer: false, reason: "" };
                }
                finally {
                    db?.close();
                }
            });
            if (stopDecision.shouldSteer &&
                stopDecision.reason &&
                typeof agent?.steer === "function" &&
                !signal?.aborted) {
                continuing.add(sid);
                try {
                    agent.steer(bannerMessage(stopDecision.reason, "Horon Harness · Stop"));
                    return;
                }
                catch {
                    continuing.delete(sid);
                }
            }
        }
        // 4b. 本地话题台账自动更新（记录标题、最近用户输入与更新时间）
        syncLocalTopic(runtime, agent, sid, lastUser);
        // 4c. VCP OneRing 自动脱水同步（仅当激活了 VCP 角色且有有效回合文本）
        const activeAgentName = runtime.getEffectiveAgentName(sid);
        if (activeAgentName && lastUser && lastAssistant) {
            const turnHash = sha256Short(`${lastUser}\n---\n${lastAssistant}`);
            const sessState = loadSessionState(sid, runtime.dataDir);
            if (sessState.lastSyncedTurnHash !== turnHash) {
                try {
                    const { client } = await runtime.getClient();
                    const cached = matchBinding(loadCachedAgents(undefined, runtime.dataDir), activeAgentName);
                    if (!cached || cached.oneRingEnabled) {
                        const settings = runtime.getSettings();
                        const userSum = summarizeForOneRing(lastUser, 400);
                        const asstSum = summarizeForOneRing(lastAssistant, 800);
                        if (userSum && asstSum) {
                            await withTimeout(4500, (s) => client.vcpBridge.recordOneRing({
                                agentName: activeAgentName,
                                userText: userSum,
                                assistantText: asstSum,
                                senderName: settings.defaultUserName,
                                frontendSource: "DSH",
                            }, s));
                            sessState.lastSyncedTurnHash = turnHash;
                            saveSessionState(sid, sessState, runtime.dataDir);
                        }
                    }
                }
                catch {
                    /* OneRing 后台同步失败不阻塞会话结束 */
                }
            }
        }
    }));
    return () => {
        while (disposers.length > 0) {
            const off = disposers.pop();
            try {
                off?.();
            }
            catch {
                /* ignore */
            }
        }
    };
}
