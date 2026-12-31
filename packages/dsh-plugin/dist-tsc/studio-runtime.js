import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { listLocalProjectForgeMcpTools, probeLocalProjectForge, resolveLocalAuthToken, resolveLocalEndpointUrl, } from "@vcpdeck/shared/projectforge-local";
import { appendAuditRow, appendToolCallRecord, buildAgentContextBlock, buildHoronManualPointerNotice, buildVcpPersonaPriorityNotice, clampText, compileConcept, DEFAULT_TOPIC_CATEGORIES, deleteTopic, deleteTopicsBatch, detectDshConflicts, filterHoronLoginOutput, formatCompileResult, formatLocalCircuitOverlay, getToolCallRecordById, getTopicById, HoronEvaluator, installHoronStarterCircuits, isNodeSqliteAvailable, listToolCallRecords, listTopicsByAgent, loadCachedAgents, loadCachedVcpSkillsIndex, loadSettings, markHoronLoginCacheStale, matchBinding, normalizeMcpGatewayProfile, openRulesDatabase, parseCompileCliArgs, pullStudioConfigFromServer, pushStudioConfigToServer, readHoronLoginCache, readLocalRulesVersion, refreshHoronRules, resolveDeckAuthContext, resolveDeckClient, resolveHoronJevConfig, resolveHoronRemote, resolvePluginLocalClient, rulesDatabaseExists, runHoronCli, saveCachedAgents, saveDeckCliConnection, saveHoronCredentials, savePluginSelfClientBinding, saveSettings, summarizeHoronCredentials, syncRulesIfNeeded, syncSession, updateTopic, updateTopicsBatch, upsertCachedAgent, upsertTopic, VcpDeckGatewayBridge, withTimeout, writeHoronLoginCache, } from "@vcpdeck/studio-core";
import { getOptionalService, readVolatile, } from "./types.js";
/** 解析 DSH Studio 独立数据目录（默认 `~/.vcpdeck/dsh-studio`）。 */
export function resolveDshStudioDataDir(config, deps) {
    if (deps?.dataDir)
        return deps.dataDir;
    const env = deps?.processEnv ?? process.env;
    const fromConfig = String(readVolatile(config, "dataDir", "") || "").trim();
    if (fromConfig) {
        if (fromConfig === "~" || /^~[\\/]/.test(fromConfig)) {
            return resolve(homedir(), fromConfig.slice(2));
        }
        return resolve(fromConfig);
    }
    if (env.VCPDECK_DSH_STUDIO_DATA_DIR?.trim()) {
        return resolve(env.VCPDECK_DSH_STUDIO_DATA_DIR.trim());
    }
    return join(homedir(), ".vcpdeck", "dsh-studio");
}
/** DSH Studio 核心运行时（统筹 VCP、Horon、MCP 网关、PF、会话角色与审计）。 */
export class DshStudioRuntime {
    ctx;
    config;
    deps;
    dataDir;
    fallbackDataDirs;
    processEnv;
    pfOptions;
    gatewayBridge;
    sessionAgents = new Map();
    cachedLocalClientId;
    reportedPfLocalPort;
    syncedPfLocalToken;
    onMcpBridgeChangedListeners = new Set();
    constructor(ctx, config = {}, deps = {}) {
        this.ctx = ctx;
        this.config = config;
        this.deps = deps;
        this.processEnv = deps.processEnv ?? process.env;
        this.dataDir = resolveDshStudioDataDir(config, deps);
        this.fallbackDataDirs = deps.fallbackDataDirs ?? [
            join(homedir(), ".vcpdeck", "agy-studio"),
        ];
        this.pfOptions = {
            processEnv: this.processEnv,
            ...(deps.pfClientOptions ?? {}),
        };
        this.gatewayBridge = new VcpDeckGatewayBridge({
            resolveAuth: () => this.getAuthContext(),
            resolveLocalClientId: async () => this.cachedLocalClientId,
            fetchImpl: deps.gatewayFetch,
        });
    }
    /** 订阅 MCP 集成开关/Profile 变更（供 tool-registry 实时热插拔工具）。 */
    onMcpBridgeChanged(listener) {
        this.onMcpBridgeChangedListeners.add(listener);
        return () => {
            this.onMcpBridgeChangedListeners.delete(listener);
        };
    }
    async notifyMcpBridgeChanged() {
        for (const listener of this.onMcpBridgeChangedListeners) {
            await listener();
        }
    }
    /** 组合进程环境变量与 DSH `credentials` 服务中的 Horon 密钥。 */
    async getEffectiveHoronEnv() {
        const env = { ...this.processEnv };
        const creds = getOptionalService(this.ctx, "credentials");
        if (creds && typeof creds.resolve === "function") {
            const remoteRef = String(readVolatile(this.config, "remoteKeyEnv", "HORON_REMOTE_KEY")) ||
                "HORON_REMOTE_KEY";
            const jevRef = String(readVolatile(this.config, "jevKeyEnv", "HORON_OPENROUTER_API_KEY")) || "HORON_OPENROUTER_API_KEY";
            try {
                if (!env.HORON_REMOTE_KEY) {
                    const val = (await creds.resolve(remoteRef))?.value?.trim();
                    if (val)
                        env.HORON_REMOTE_KEY = val;
                }
            }
            catch {
                /* ignore */
            }
            try {
                if (!env.HORON_JEV_API_KEY) {
                    const val = (await creds.resolve(jevRef))?.value?.trim();
                    if (val)
                        env.HORON_JEV_API_KEY = val;
                }
            }
            catch {
                /* ignore */
            }
        }
        return env;
    }
    async resolveHoronRemoteEffective() {
        const env = await this.getEffectiveHoronEnv();
        return resolveHoronRemote({
            dataDir: this.dataDir,
            processEnv: env,
            fallbackDataDirs: this.fallbackDataDirs,
        });
    }
    async resolveHoronJevEffective() {
        const env = await this.getEffectiveHoronEnv();
        return resolveHoronJevConfig({
            dataDir: this.dataDir,
            processEnv: env,
            fallbackDataDirs: this.fallbackDataDirs,
        });
    }
    getSettings() {
        return loadSettings(this.dataDir);
    }
    /** 获取某会话当前生效的 VCP 角色名（会话独立绑定 > 本地话题台账既有绑定 > 全局默认激活角色）。 */
    getEffectiveAgentName(sessionId) {
        if (sessionId) {
            if (this.sessionAgents.has(sessionId)) {
                return this.sessionAgents.get(sessionId) ?? "";
            }
            const existing = getTopicById(sessionId, this.dataDir);
            if (existing) {
                const bound = existing.agentName === "__horon_only__" ? "" : existing.agentName;
                this.sessionAgents.set(sessionId, bound);
                return bound;
            }
        }
        return this.getSettings().activeAgent;
    }
    /** 为指定会话锁定当前激活的角色（避免后续全局切换导致既有会话串台）。 */
    bindSessionAgent(sessionId, agentName) {
        if (!sessionId)
            return;
        this.sessionAgents.set(sessionId, agentName.trim());
    }
    getEffectivePfOptions() {
        const env = this.pfOptions.processEnv ?? this.processEnv;
        const home = this.pfOptions.homeDir;
        const resolvedEndpoint = resolveLocalEndpointUrl(env, home, {
            fallbackPort: this.reportedPfLocalPort,
        });
        const fileOrEnvToken = resolveLocalAuthToken(this.pfOptions.token, env, home);
        return {
            ...this.pfOptions,
            ...(this.pfOptions.baseUrl ? {} : { baseUrl: resolvedEndpoint.baseUrl }),
            ...(fileOrEnvToken
                ? {}
                : this.syncedPfLocalToken
                    ? { token: this.syncedPfLocalToken }
                    : {}),
        };
    }
    async getClient() {
        if (this.deps.resolveClient)
            return this.deps.resolveClient();
        return resolveDeckClient({ processEnv: this.processEnv });
    }
    async getAuthContext() {
        if (this.deps.resolveAuth)
            return this.deps.resolveAuth();
        const { auth } = await resolveDeckAuthContext({
            processEnv: this.processEnv,
        });
        return auth;
    }
    recordAudit(params) {
        appendToolCallRecord({
            id: `dsh-${Date.now()}-${randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            toolName: params.toolName,
            agentName: params.agentName,
            command: params.command,
            summary: params.summary,
            status: params.status,
            durationMs: Math.max(0, Date.now() - params.startedAt),
            argsPreview: params.args,
            resultPreview: params.resultPreview,
            ...(params.errorMessage ? { errorMessage: params.errorMessage } : {}),
        }, this.dataDir);
    }
    /** 构建 DSH 侧栏首屏完整状态。 */
    async buildFullState(includeHealth) {
        let settings = this.getSettings();
        let envSummary = null;
        let envError = null;
        let agents = [];
        let health = null;
        let localClient = null;
        let serverConfigVersion = null;
        try {
            const { client, summary } = await this.getClient();
            envSummary = summary;
            const [page, detectedLocal] = await Promise.all([
                withTimeout(4500, (signal) => client.vcpBridge.listAgents({ enabledOnly: true, page: 1, pageSize: 100 }, signal)),
                resolvePluginLocalClient({
                    client,
                    summary,
                    deps: { processEnv: this.processEnv },
                    timeoutMs: 2500,
                }),
            ]);
            agents = page.data;
            localClient = detectedLocal;
            if (detectedLocal?.client?.clientId) {
                this.cachedLocalClientId = detectedLocal.client.clientId;
            }
            if (typeof detectedLocal?.client?.pfLocalPort === "number") {
                this.reportedPfLocalPort = detectedLocal.client.pfLocalPort;
            }
            saveCachedAgents(agents, summary.server, this.dataDir);
            // 若开启自动同步，且 Server 提供 studioConfig 接口，执行轻量增量拉取
            if (settings.autoSyncConfig !== false &&
                typeof client.studioConfig
                    ?.pull === "function") {
                try {
                    const syncRes = await withTimeout(3000, () => pullStudioConfigFromServer({
                        client,
                        serverUrl: summary.server,
                        dataDir: this.dataDir,
                        processEnv: this.processEnv,
                    }));
                    if (syncRes.pfLocalToken) {
                        this.syncedPfLocalToken = syncRes.pfLocalToken;
                    }
                    serverConfigVersion = syncRes.configVersion;
                    if (syncRes.synced) {
                        settings = this.getSettings();
                        this.gatewayBridge.invalidate();
                        await this.notifyMcpBridgeChanged();
                        void this.syncHoronRules().catch(() => { });
                    }
                }
                catch {
                    /* 旧版 Server 或网络抖动不影响主界面加载 */
                }
            }
            if (includeHealth) {
                try {
                    health = await withTimeout(4500, (signal) => client.vcpBridge.probeHealth(signal));
                }
                catch {
                    health = null;
                }
            }
        }
        catch (err) {
            envError = err instanceof Error ? err.message : String(err);
            agents = loadCachedAgents(undefined, this.dataDir);
        }
        const localTopics = listTopicsByAgent(settings.activeAgent, { includeArchived: false }, this.dataDir);
        const [horon, mcpBridge] = await Promise.all([
            this.buildHoronSnapshot(),
            this.buildMcpBridgeSnapshot(false),
        ]);
        return {
            activeAgent: settings.activeAgent,
            defaultUserName: settings.defaultUserName,
            accentByAgent: settings.accentByAgent,
            envSummary,
            envError,
            health,
            localClient,
            agents,
            topicCategories: localTopics.categories,
            topicCounts: localTopics.countsByAgent,
            topics: localTopics.topics,
            horon,
            mcpBridge,
            configSync: {
                autoSyncConfig: settings.autoSyncConfig !== false,
                syncedConfigVersion: settings.syncedConfigVersion ?? 0,
                lastConfigSyncAt: settings.lastConfigSyncAt ?? null,
                lastConfigSyncServer: settings.lastConfigSyncServer ?? null,
                serverConfigVersion,
            },
        };
    }
    /** 保存 `Server URL + CLI Token` 到标准 CLI 配置并立即从插件配置中心自动拉取同步。 */
    async connectServer(params) {
        const saved = await saveDeckCliConnection({
            server: params.server,
            token: params.token,
        });
        const syncRes = await this.syncConfigFromServer(true);
        const state = await this.buildFullState(true);
        return {
            connection: saved,
            sync: syncRes,
            state,
        };
    }
    /** 主动或增量从 VCPDeck Server 拉取配置中心参数。 */
    async syncConfigFromServer(force = true) {
        const { client, summary } = await this.getClient();
        const res = await withTimeout(6000, () => pullStudioConfigFromServer({
            client,
            serverUrl: summary.server,
            dataDir: this.dataDir,
            force,
            processEnv: this.processEnv,
        }));
        if (res.pfLocalToken) {
            this.syncedPfLocalToken = res.pfLocalToken;
        }
        if (res.synced) {
            this.gatewayBridge.invalidate();
            await this.notifyMcpBridgeChanged();
            await this.syncHoronRules().catch(() => { });
        }
        return res;
    }
    /** 将当前宿主的设置与 Horon/Jev 凭据推送到 VCPDeck Server（需管理员）。 */
    async pushConfigToServer() {
        const { client, summary } = await this.getClient();
        return withTimeout(6000, () => pushStudioConfigToServer({
            client,
            serverUrl: summary.server,
            dataDir: this.dataDir,
            processEnv: this.processEnv,
            fallbackDataDirs: this.fallbackDataDirs,
        }));
    }
    /** 切换全局默认角色（或仅绑定指定会话），传空字符串即切换为「⚡ 仅 Horon（无人设）」。 */
    async activateAgent(params) {
        const settings = this.getSettings();
        const requested = (params.agentName ?? "").trim();
        const scope = params.scope ?? "global";
        if (params.defaultUserName?.trim()) {
            settings.defaultUserName = params.defaultUserName.trim();
        }
        if (params.accentColor?.trim() && requested) {
            settings.accentByAgent[requested] = params.accentColor.trim();
        }
        if (!requested) {
            if (scope === "session" && params.sessionId) {
                this.sessionAgents.set(params.sessionId, "");
            }
            else {
                settings.activeAgent = "";
                if (params.sessionId)
                    this.sessionAgents.set(params.sessionId, "");
            }
            saveSettings(settings, this.dataDir);
            const state = await this.buildFullState(false);
            return {
                ok: true,
                message: "已切换为仅 Horon 模式（不使用 VCP 人设，Horon 保持全量加载）",
                contextBlock: "",
                state,
            };
        }
        let agent = null;
        let oneRingData = null;
        let localClient = null;
        try {
            const { client, summary } = await this.getClient();
            agent = await withTimeout(4000, (signal) => client.vcpBridge.getAgent(requested, signal));
            if (agent) {
                upsertCachedAgent(agent, summary.server, this.dataDir);
                const [ringRes, localRes] = await Promise.all([
                    agent.oneRingEnabled
                        ? withTimeout(3500, (signal) => client.vcpBridge.readOneRing(agent.name, { limit: agent.oneRingReadLimit }, signal)).catch(() => null)
                        : Promise.resolve(null),
                    resolvePluginLocalClient({
                        client,
                        summary,
                        deps: { processEnv: this.processEnv },
                        timeoutMs: 2000,
                    }),
                ]);
                oneRingData = ringRes;
                localClient = localRes;
            }
        }
        catch {
            agent = matchBinding(loadCachedAgents(undefined, this.dataDir), requested);
        }
        if (!agent) {
            throw new Error(`未在 VCPDeck 找到角色绑定：${requested}`);
        }
        if (scope === "session" && params.sessionId) {
            this.sessionAgents.set(params.sessionId, agent.name);
        }
        else {
            settings.activeAgent = agent.name;
            if (params.sessionId)
                this.sessionAgents.set(params.sessionId, agent.name);
        }
        saveSettings(settings, this.dataDir);
        const state = await this.buildFullState(false);
        const contextBlock = buildAgentContextBlock({
            agent,
            oneRingData,
            localClient: localClient ?? state.localClient,
            userName: settings.defaultUserName,
            mode: "switch",
            includeEmptyOneRingNote: true,
        });
        return {
            ok: true,
            message: `已激活「${agent.name}」`,
            contextBlock,
            state,
        };
    }
    async setSelfClient(clientId) {
        const { summary } = await this.getClient();
        if (!summary.name || summary.name === "direct-env") {
            throw new Error("当前为环境变量直连模式，无法保存本机绑定（请先通过 vcpdeck env add 注册命名环境）");
        }
        savePluginSelfClientBinding({
            envName: summary.name,
            clientId,
        });
        if (clientId)
            this.cachedLocalClientId = clientId;
        return this.buildFullState(false);
    }
    /** 读取 Horon 电路实况快照（含 rules.db 守卫状态与脱敏凭据摘要）。 */
    async buildHoronSnapshot(sessionId) {
        const env = await this.getEffectiveHoronEnv();
        const opts = {
            dataDir: this.dataDir,
            processEnv: env,
            fallbackDataDirs: this.fallbackDataDirs,
        };
        const config = summarizeHoronCredentials(opts);
        const resolved = resolveHoronRemote(opts);
        const sqliteAvailable = isNodeSqliteAvailable();
        const localVersion = resolved
            ? readLocalRulesVersion(resolved.versionPath)
            : null;
        const dbExists = resolved ? rulesDatabaseExists(resolved.rulesDbPath) : false;
        let sensorsCount = 0;
        let logicCount = 0;
        let guardsCount = 0;
        let activeSensors = [];
        let guards = [];
        if (resolved && sqliteAvailable && dbExists) {
            let db = null;
            try {
                db = openRulesDatabase(resolved.rulesDbPath, { readOnly: true });
                const sid = sessionId?.trim() || "default";
                const roleCounts = db
                    .prepare("SELECT role, COUNT(*) AS c FROM concepts GROUP BY role")
                    .all();
                for (const r of roleCounts) {
                    const c = Number(r.c);
                    if (r.role === "sensor")
                        sensorsCount = c;
                    else if (r.role === "logic")
                        logicCount = c;
                    else if (r.role === "guard")
                        guardsCount = c;
                }
                const states = new HoronEvaluator(db, sid).deriveActiveStates();
                const guardRows = db
                    .prepare("SELECT c.id, c.name, tg.tool, tg.args_pattern FROM tool_guards tg " +
                    "JOIN concepts c ON tg.guard_concept_id = c.id ORDER BY c.id ASC")
                    .all();
                guards = guardRows.map((g) => ({
                    id: Number(g.id),
                    name: String(g.name),
                    tool: String(g.tool),
                    argsPattern: g.args_pattern ?? null,
                    active: states.get(Number(g.id)) === 1,
                }));
                const sensorRows = db
                    .prepare("SELECT id, name, lifespan FROM concepts WHERE role = 'sensor'")
                    .all();
                activeSensors = sensorRows
                    .filter((s) => states.get(Number(s.id)) === 1)
                    .map((s) => ({
                    id: Number(s.id),
                    name: String(s.name),
                    lifespan: s.lifespan ?? null,
                }));
            }
            catch {
                /* 降级返回基础配置 */
            }
            finally {
                db?.close();
            }
        }
        return {
            sqliteAvailable,
            config,
            dbExists,
            localVersion,
            sensorsCount,
            logicCount,
            guardsCount,
            activeSensors,
            guards,
        };
    }
    async saveHoronConfig(cfg, sessionId) {
        const patch = {};
        if (typeof cfg.enabled === "boolean")
            patch.enabled = cfg.enabled;
        if (typeof cfg.remoteUrl === "string")
            patch.remoteUrl = cfg.remoteUrl;
        if (cfg.clearRemoteKey === true)
            patch.remoteKey = "";
        else if (typeof cfg.remoteKey === "string" && cfg.remoteKey.trim()) {
            patch.remoteKey = cfg.remoteKey.trim();
        }
        if (cfg.bootPolicy === "skip-persona-tagged" ||
            cfg.bootPolicy === "circuit-only" ||
            cfg.bootPolicy === "full") {
            patch.bootPolicy = cfg.bootPolicy;
        }
        if (typeof cfg.jevBaseUrl === "string")
            patch.jevBaseUrl = cfg.jevBaseUrl;
        if (cfg.clearJevApiKey === true)
            patch.jevApiKey = "";
        else if (typeof cfg.jevApiKey === "string" && cfg.jevApiKey.trim()) {
            patch.jevApiKey = cfg.jevApiKey.trim();
        }
        if (typeof cfg.jevModel === "string")
            patch.jevModel = cfg.jevModel;
        saveHoronCredentials(patch, this.dataDir);
        return this.buildHoronSnapshot(sessionId);
    }
    async syncHoronRules(sessionId) {
        const resolved = await this.resolveHoronRemoteEffective();
        if (!resolved) {
            throw new Error("未配置 Horon Remote Key，无法同步规则库");
        }
        const res = await refreshHoronRules(resolved, {
            fetchImpl: this.deps.horonFetch,
            timeoutMs: 12_000,
        });
        const snapshot = await this.buildHoronSnapshot(sessionId);
        return { sync: res, snapshot };
    }
    async installStarterCircuits(sessionId) {
        const resolved = await this.resolveHoronRemoteEffective();
        if (!resolved) {
            throw new Error("未配置 Horon Remote Key，无法装配种子电路");
        }
        const sid = sessionId?.trim() || "default";
        const res = await installHoronStarterCircuits(resolved, sid, {
            fetchImpl: this.deps.horonFetch,
        });
        const snapshot = await this.buildHoronSnapshot(sid);
        return { install: res, snapshot };
    }
    /** 构建 MCP 网关与本机 PF 集成状态快照（含 DSH 冲突检测）。 */
    async buildMcpBridgeSnapshot(includeProbe) {
        const settings = this.getSettings();
        const dshHome = this.deps.dshHome ??
            (String(readVolatile(this.config, "dshHome", "") || "").trim() ||
                this.processEnv.DSH_HOME);
        const conflicts = detectDshConflicts({
            mcpManagerPath: this.deps.mcpManagerPath,
            dshHome,
            activePluginNames: this.deps.activePluginNames,
        });
        const effPf = this.getEffectivePfOptions();
        const pfEndpoint = resolveLocalEndpointUrl(effPf.processEnv ?? this.processEnv, effPf.homeDir, { fallbackPort: this.reportedPfLocalPort });
        const pfHasToken = Boolean(resolveLocalAuthToken(effPf.token, effPf.processEnv ?? this.processEnv, effPf.homeDir));
        let gatewayProbe = null;
        let pfProbe = null;
        if (includeProbe) {
            const [gwRes, pfRes] = await Promise.all([
                settings.mcpGatewayEnabled
                    ? this.gatewayBridge.probe(settings.mcpGatewayProfile)
                    : Promise.resolve({
                        ok: false,
                        profile: settings.mcpGatewayProfile,
                        toolCount: 0,
                        fallback: false,
                        error: "已关闭",
                    }),
                settings.pfLocalEnabled
                    ? probeLocalProjectForge({ ...effPf, timeoutMs: 3000 })
                        .then((detail) => ({
                        ok: true,
                        baseUrl: effPf.baseUrl ?? pfEndpoint.baseUrl,
                        source: pfEndpoint.source,
                        hasToken: pfHasToken,
                        detail,
                    }))
                        .catch((err) => ({
                        ok: false,
                        baseUrl: effPf.baseUrl ?? pfEndpoint.baseUrl,
                        source: pfEndpoint.source,
                        hasToken: pfHasToken,
                        error: err instanceof Error ? err.message : String(err),
                    }))
                    : Promise.resolve({
                        ok: false,
                        baseUrl: effPf.baseUrl ?? pfEndpoint.baseUrl,
                        source: pfEndpoint.source,
                        hasToken: pfHasToken,
                        error: "已关闭",
                    }),
            ]);
            gatewayProbe = gwRes;
            pfProbe = pfRes;
        }
        const cachedSkills = loadCachedVcpSkillsIndex(undefined, this.dataDir);
        return {
            mcpGatewayEnabled: settings.mcpGatewayEnabled,
            mcpGatewayProfile: settings.mcpGatewayProfile,
            pfLocalEnabled: settings.pfLocalEnabled,
            vcpSkillsAutoExpand: settings.vcpSkillsAutoExpand !== false,
            cachedVcpSkillsCount: cachedSkills?.skills.length ?? 0,
            pfToolCount: listLocalProjectForgeMcpTools().length,
            pfEndpoint: {
                baseUrl: effPf.baseUrl ?? pfEndpoint.baseUrl,
                source: pfEndpoint.source,
                hasToken: pfHasToken,
            },
            conflicts,
            gatewayProbe,
            pfProbe,
        };
    }
    /** 保存 MCP 集成配置并触发热插拔工具更新。 */
    async saveMcpBridgeConfig(cfg) {
        const cur = this.getSettings();
        const next = {
            ...cur,
            mcpGatewayEnabled: typeof cfg.mcpGatewayEnabled === "boolean"
                ? cfg.mcpGatewayEnabled
                : cur.mcpGatewayEnabled,
            mcpGatewayProfile: typeof cfg.mcpGatewayProfile === "string"
                ? normalizeMcpGatewayProfile(cfg.mcpGatewayProfile)
                : cur.mcpGatewayProfile,
            pfLocalEnabled: typeof cfg.pfLocalEnabled === "boolean"
                ? cfg.pfLocalEnabled
                : cur.pfLocalEnabled,
            vcpSkillsAutoExpand: typeof cfg.vcpSkillsAutoExpand === "boolean"
                ? cfg.vcpSkillsAutoExpand
                : cur.vcpSkillsAutoExpand !== false,
        };
        saveSettings(next, this.dataDir);
        this.gatewayBridge.invalidate();
        await this.notifyMcpBridgeChanged();
        return this.buildMcpBridgeSnapshot(false);
    }
    /** 执行 `horon_cli`（含本地 compile/reset 零副作用诊断、read_concept 本地电位叠加、batchText 透传、login 缓存与规则同步）。 */
    async runHoronCliTool(rawArgs, sessionId, batchText) {
        const cliArgs = rawArgs.map((item) => String(item));
        if (cliArgs.length === 0) {
            return {
                ok: false,
                text: '请传入 Horon CLI 参数数组，例如 ["login"] 或 ["read_concept", "42"]',
            };
        }
        const resolved = await this.resolveHoronRemoteEffective();
        if (!resolved) {
            return {
                ok: false,
                text: "Horon 云端未配置：请在右侧「VCP Studio → Horon 电路」页签填写 Remote Key（或设置 HORON_REMOTE_KEY 环境变量）。",
            };
        }
        const startedAt = Date.now();
        const subCmd = cliArgs[0] || "";
        const sid = sessionId?.trim() || "default";
        const activeAgent = this.getEffectiveAgentName(sid);
        // 本地优先路由 compile / reset
        if ((subCmd === "compile" || subCmd === "reset") &&
            isNodeSqliteAvailable() &&
            rulesDatabaseExists(resolved.rulesDbPath)) {
            let db = null;
            try {
                db = openRulesDatabase(resolved.rulesDbPath, {
                    fastOpen: true,
                    skipCleanup: true,
                });
                syncSession(db, sid, "dsh");
                if (subCmd === "reset") {
                    new HoronEvaluator(db, sid).resetSession();
                    db.close();
                    db = null;
                    appendAuditRow(resolved.rulesDbPath, {
                        sessionId: sid,
                        command: "reset",
                        subAction: "session",
                        success: 1,
                    });
                    const out = `已重置会话 ${sid} 的本地 Horon 传感器状态。`;
                    this.recordAudit({
                        toolName: "horon_cli",
                        agentName: activeAgent || "Horon",
                        command: "reset",
                        summary: "local-reset",
                        args: { args: cliArgs },
                        startedAt,
                        status: "success",
                        resultPreview: out,
                    });
                    return { ok: true, text: out };
                }
                const parsed = parseCompileCliArgs(cliArgs);
                const compiled = compileConcept(db, sid, parsed);
                const out = formatCompileResult(compiled);
                db.close();
                db = null;
                appendAuditRow(resolved.rulesDbPath, {
                    sessionId: sid,
                    command: "compile",
                    conceptName: compiled.target,
                    subAction: compiled.status,
                    success: 1,
                });
                this.recordAudit({
                    toolName: "horon_cli",
                    agentName: activeAgent || "Horon",
                    command: "compile",
                    summary: compiled.target,
                    args: { args: cliArgs },
                    startedAt,
                    status: "success",
                    resultPreview: clampText(out, 600),
                });
                return { ok: true, text: out };
            }
            catch {
                /* 失败回退远程 */
            }
            finally {
                db?.close();
            }
        }
        // login 自动附加 --without-manual 避免灌入冗余说明书
        const forwardArgs = subCmd === "login" && !cliArgs.includes("--without-manual")
            ? [...cliArgs, "--without-manual"]
            : cliArgs;
        const res = await runHoronCli(resolved, {
            args: forwardArgs,
            sessionId: sid,
            ...(batchText !== undefined ? { batchText } : {}),
        }, {
            fetchImpl: this.deps.horonFetch,
            timeoutMs: 25_000,
        });
        if (!res.ok) {
            const msg = res.error || "Horon 远程请求失败";
            this.recordAudit({
                toolName: "horon_cli",
                agentName: activeAgent || "Horon",
                command: subCmd,
                summary: "error",
                args: { args: cliArgs },
                startedAt,
                status: "failure",
                resultPreview: "",
                errorMessage: clampText(msg, 240),
            });
            return { ok: false, text: msg };
        }
        let outputText = res.output;
        if (subCmd === "login") {
            writeHoronLoginCache(resolved.loginCachePath, {
                output: outputText,
                rulesVersion: res.rulesVersion ?? null,
            });
            if (activeAgent) {
                const filtered = filterHoronLoginOutput(outputText, {
                    vcpAgentName: activeAgent,
                    bootPolicy: resolved.bootPolicy,
                });
                outputText = [
                    buildVcpPersonaPriorityNotice(activeAgent),
                    filtered.text,
                    buildHoronManualPointerNotice(),
                ]
                    .filter(Boolean)
                    .join("\n\n");
            }
            else {
                outputText = `${outputText}\n\n${buildHoronManualPointerNotice()}`;
            }
        }
        else if (subCmd === "read_concept" &&
            cliArgs[1] &&
            isNodeSqliteAvailable() &&
            rulesDatabaseExists(resolved.rulesDbPath)) {
            let db = null;
            try {
                db = openRulesDatabase(resolved.rulesDbPath, { readOnly: true });
                const overlay = formatLocalCircuitOverlay(db, sid, cliArgs.slice(1));
                if (overlay)
                    outputText = `${outputText}\n\n${overlay}`;
            }
            catch {
                /* ignore */
            }
            finally {
                db?.close();
            }
        }
        // 若远端规则版本变化，异步同步 rules.db；写命令（含 place/cut/batch）使 login 缓存失效
        if (/^(?:create|update|delete|patch|write|append|add|remove|set|tag|rename|place|cut|batch)/i.test(subCmd)) {
            markHoronLoginCacheStale(resolved.loginCachePath);
        }
        if (res.rulesVersion) {
            await withTimeout(3000, () => syncRulesIfNeeded(resolved, res.rulesVersion, {
                fetchImpl: this.deps.horonFetch,
            })).catch(() => { });
        }
        if (isNodeSqliteAvailable() && rulesDatabaseExists(resolved.rulesDbPath)) {
            try {
                appendAuditRow(resolved.rulesDbPath, {
                    sessionId: sid,
                    command: subCmd || "cli",
                    conceptName: cliArgs[1] ?? null,
                    success: 1,
                });
            }
            catch {
                /* ignore */
            }
        }
        this.recordAudit({
            toolName: "horon_cli",
            agentName: activeAgent || "Horon",
            command: subCmd,
            summary: "ok",
            args: { args: cliArgs },
            startedAt,
            status: "success",
            resultPreview: clampText(outputText, 600),
        });
        return { ok: true, text: outputText };
    }
    /** 本地只读诊断 Horon 电路守卫状态。 */
    async runHoronCircuitStatusTool(params) {
        const sid = params.sessionId?.trim() || "default";
        const snap = await this.buildHoronSnapshot(sid);
        if (params.target?.trim()) {
            const resolved = await this.resolveHoronRemoteEffective();
            if (resolved &&
                isNodeSqliteAvailable() &&
                rulesDatabaseExists(resolved.rulesDbPath)) {
                const db = openRulesDatabase(resolved.rulesDbPath, { readOnly: true });
                try {
                    const diag = compileConcept(db, sid, { target: params.target.trim() });
                    return {
                        ...snap,
                        targetDiagnosis: formatCompileResult(diag),
                    };
                }
                finally {
                    db.close();
                }
            }
        }
        return snap;
    }
    // ── 本地话题与调用实况便捷方法 ──
    listTopics(agentName, includeArchived = false) {
        const target = (agentName ?? "").trim() || this.getSettings().activeAgent;
        return listTopicsByAgent(target, { includeArchived }, this.dataDir);
    }
    getTopic(id) {
        return getTopicById(id, this.dataDir);
    }
    upsertLocalTopic(input) {
        return upsertTopic(input, this.dataDir);
    }
    updateLocalTopic(id, patch) {
        return updateTopic(id, patch, this.dataDir);
    }
    deleteLocalTopic(id, force = false) {
        return deleteTopic(id, { force }, this.dataDir);
    }
    batchDeleteTopics(ids, force = false) {
        return deleteTopicsBatch(ids, { force }, this.dataDir);
    }
    batchUpdateTopics(ids, patch) {
        return updateTopicsBatch(ids, patch, this.dataDir);
    }
    listAuditCalls(opts) {
        return listToolCallRecords(opts, this.dataDir);
    }
    getAuditCallDetail(id) {
        return getToolCallRecordById(id, this.dataDir);
    }
    getDefaultCategories() {
        return DEFAULT_TOPIC_CATEGORIES;
    }
    readCachedHoronLogin(cachePath) {
        return readHoronLoginCache(cachePath);
    }
}
