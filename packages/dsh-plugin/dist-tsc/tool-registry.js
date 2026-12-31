import { callLocalProjectForgeMcpTool, listLocalProjectForgeMcpTools, } from "@vcpdeck/shared/projectforge-local";
import { buildVcpDiaryHoronSyncHint, clampText, withTimeout, } from "@vcpdeck/studio-core";
import { getOptionalService, readVolatile, } from "./types.js";
const TEXT_OUTPUT = {
    schema: { type: "string" },
    render: (_args, value) => [
        {
            type: "text",
            text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
        },
    ],
};
function isSubagent(agent) {
    const header = agent?.session?.header;
    return Boolean(header?.parentSession) && header?.origin === "subagent";
}
function sessionIdOf(exec) {
    const id = exec?.agent?.id ?? exec?.agent?.session?.id;
    return id !== undefined && id !== null ? String(id) : undefined;
}
/**
 * DSH 宿主侧 VCPDeck MCP 网关 4 元工具固定名称映射（统一加 `vd_` 前缀）。
 *
 * DSH 的 `ctx.tools` 为所有插件共享的扁平全局命名空间，固定前缀可彻底避免与
 * `dsh-mcp-manager` 的 `mcp_search_tools` / `mcp_describe_tool` / `mcp_execute_tool`
 * 发生同名冲突或启动顺序竞态，并避免模型误将网关工具交给外部 MCP 执行器调用。
 */
export const DSH_GATEWAY_META_TOOL_NAME_MAP = {
    mcp_list_catalog: "vd_mcp_list_catalog",
    mcp_search_tools: "vd_mcp_search_tools",
    mcp_describe_tools: "vd_mcp_describe_tools",
    mcp_call_tool: "vd_mcp_call_tool",
};
const GATEWAY_META_TOOL_REF_RE = /\b(mcp_list_catalog|mcp_search_tools|mcp_describe_tools|mcp_call_tool)\b/g;
/** 将网关描述或引导提示中的裸元工具名替换为 DSH 侧的 `vd_mcp_*` 名称。 */
export function rewriteDshGatewayMetaText(text) {
    return text.replace(GATEWAY_META_TOOL_REF_RE, (match) => DSH_GATEWAY_META_TOOL_NAME_MAP[match] ?? match);
}
/**
 * 统一管理 DSH 侧的工具注册与毫秒级热插拔：
 * - 核心工具（`vcp_*`、`horon_cli`、`horon`、`horon_circuit_status`）随插件常驻；
 * - VCPDeck MCP 网关工具（`vd_mcp_*` 及可选置顶工具）与本机 ProjectForge 工具（`pf_*`）由设置开关实时热注册/热卸载。
 */
export class DshStudioToolRegistry {
    ctx;
    runtime;
    coreDisposers = [];
    gatewayDisposers = [];
    pfDisposers = [];
    registeredCoreNames = new Set();
    registeredGatewayNames = new Set();
    registeredPfNames = new Set();
    subagentRestrictions = new Map();
    mutedSubagents = new Set();
    syncingGateway = null;
    disposed = false;
    constructor(ctx, runtime) {
        this.ctx = ctx;
        this.runtime = runtime;
    }
    isMutedSubagent(sessionId) {
        return this.mutedSubagents.has(sessionId);
    }
    safeRegister(def, bucket, nameSet) {
        try {
            const disposer = this.ctx.tools.register(def);
            nameSet.add(def.name);
            if (typeof disposer === "function") {
                bucket.push(disposer);
            }
            return true;
        }
        catch (err) {
            this.ctx.logger?.warn?.(`vcpdeck-studio: 注册工具 "${def.name}" 失败（已跳过，不影响其余工具）：${err instanceof Error ? err.message : String(err)}`);
            return false;
        }
    }
    disposeBucket(bucket, nameSet) {
        while (bucket.length > 0) {
            const off = bucket.pop();
            try {
                off?.();
            }
            catch {
                /* ignore */
            }
        }
        nameSet.clear();
    }
    /** 注册常驻核心工具、子代理隔离，并按当前配置初始化热插拔工具集。 */
    async mount() {
        this.registerCoreTools();
        this.registerSubagentGate();
        await this.syncDynamicTools();
    }
    /** 同步热插拔工具（供开关切换与初始化调用，无需重启 DSH）。 */
    async syncDynamicTools() {
        if (this.disposed)
            return;
        this.syncPfTools();
        await this.syncGatewayTools();
    }
    registerSubagentGate() {
        const muted = this.mutedSubagents;
        const restrictions = this.subagentRestrictions;
        const offCreate = this.ctx.on("agent/created", ({ agent }) => {
            if (!isSubagent(agent) ||
                Boolean(readVolatile(this.runtime.config, "subagents", false))) {
                return;
            }
            const sid = agent?.id !== undefined && agent?.id !== null
                ? String(agent.id)
                : null;
            if (!sid)
                return;
            muted.add(sid);
            try {
                const restrict = agent?.ctx?.tools?.restrict;
                if (typeof restrict === "function") {
                    const off = restrict({
                        deny: ["horon", "horon_cli", "horon_circuit_status"],
                    });
                    if (typeof off === "function")
                        restrictions.set(sid, off);
                }
            }
            catch {
                /* ignore */
            }
        });
        const offDispose = this.ctx.on("agent/disposed", ({ agent }) => {
            const sid = agent?.id !== undefined && agent?.id !== null
                ? String(agent.id)
                : null;
            if (!sid)
                return;
            muted.delete(sid);
            const off = restrictions.get(sid);
            restrictions.delete(sid);
            try {
                off?.();
            }
            catch {
                /* ignore */
            }
        });
        if (typeof offCreate === "function")
            this.coreDisposers.push(offCreate);
        if (typeof offDispose === "function")
            this.coreDisposers.push(offDispose);
    }
    registerCoreTools() {
        const rt = this.runtime;
        const registerCore = (def) => this.safeRegister(def, this.coreDisposers, this.registeredCoreNames);
        registerCore({
            name: "vcp_agents",
            description: "列出 VCPDeck 中已启用的 VCP Agent 绑定清单，或查看/切换当前激活角色。",
            parameters: {
                type: "object",
                properties: {
                    action: {
                        type: "string",
                        enum: ["list", "get", "activate"],
                        description: "list(默认) / get / activate",
                    },
                    agentName: { type: "string", description: "角色名或 maid" },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const startedAt = Date.now();
                const action = typeof args.action === "string" ? args.action.trim() : "list";
                const sid = sessionIdOf(exec);
                const requested = typeof args.agentName === "string" ? args.agentName.trim() : "";
                if (action === "activate") {
                    const res = await rt.activateAgent({
                        agentName: requested,
                        sessionId: sid,
                        scope: "global",
                    });
                    rt.recordAudit({
                        toolName: "vcp_agents",
                        agentName: requested || "(horon-only)",
                        command: "activate",
                        summary: res.message,
                        args,
                        startedAt,
                        status: "success",
                        resultPreview: clampText(res.contextBlock || res.message, 600),
                    });
                    return res.contextBlock || res.message;
                }
                const { client } = await rt.getClient();
                if (action === "get") {
                    const target = requested || rt.getEffectiveAgentName(sid);
                    if (!target)
                        return "当前处于仅 Horon 模式（未激活 VCP 角色）。";
                    const info = await withTimeout(4000, (signal) => client.vcpBridge.getAgent(target, signal));
                    const text = JSON.stringify(info, null, 2);
                    rt.recordAudit({
                        toolName: "vcp_agents",
                        agentName: target,
                        command: "get",
                        summary: info ? "ok" : "not-found",
                        args,
                        startedAt,
                        status: "success",
                        resultPreview: clampText(text, 600),
                    });
                    return text;
                }
                const page = await withTimeout(4500, (signal) => client.vcpBridge.listAgents({ enabledOnly: true, page: 1, pageSize: 100 }, signal));
                const summary = {
                    activeAgent: rt.getEffectiveAgentName(sid),
                    total: page.total,
                    agents: page.data.map((a) => ({
                        name: a.name,
                        maid: a.maid,
                        diaries: a.diaries,
                        oneRingEnabled: a.oneRingEnabled,
                        autoDiaryEnabled: a.autoDiaryEnabled,
                    })),
                };
                const text = JSON.stringify(summary, null, 2);
                rt.recordAudit({
                    toolName: "vcp_agents",
                    agentName: rt.getEffectiveAgentName(sid),
                    command: "list",
                    summary: `total=${page.total}`,
                    args,
                    startedAt,
                    status: "success",
                    resultPreview: clampText(text, 600),
                });
                return text;
            },
        });
        registerCore({
            name: "vcp_memory_search",
            description: "主动检索当前 VCP 角色绑定的 RiverMemo 长期日记记忆（支持语义、关联与 MetaThinking 推理链）。多窗口防串台：务必显式传入 agentName。",
            parameters: {
                type: "object",
                required: ["query"],
                properties: {
                    agentName: { type: "string", description: "目标 VCP 角色名" },
                    query: { type: "string", description: "检索问题或关键词" },
                    diaries: {
                        type: "array",
                        items: { type: "string" },
                        description: "可选：限定检索的日记本列表",
                    },
                    k: { type: "integer", description: "返回条数（1–100）" },
                    associate: { type: "boolean", description: "是否开启二跳关联联想" },
                    coreTags: {
                        type: "array",
                        items: { type: "string" },
                        description: "可选：覆盖核心标签列表",
                    },
                    metaThinking: {
                        description: "可选：布尔值或 { pool?: string, group?: boolean }",
                    },
                    conversation: {
                        type: "array",
                        items: {
                            type: "object",
                            required: ["role", "content"],
                            properties: {
                                role: { type: "string", enum: ["user", "assistant", "system"] },
                                content: { type: "string" },
                            },
                        },
                        description: "可选：上下文消息数组",
                    },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const startedAt = Date.now();
                const sid = sessionIdOf(exec);
                const agentName = (typeof args.agentName === "string" ? args.agentName.trim() : "") ||
                    rt.getEffectiveAgentName(sid);
                const query = typeof args.query === "string" ? args.query.trim() : "";
                if (!agentName)
                    throw new Error("请指定 agentName 或先激活 VCP 角色。");
                if (!query)
                    throw new Error("query 不能为空。");
                const rawMeta = args.metaThinking;
                const metaThinking = typeof rawMeta === "boolean"
                    ? rawMeta
                    : rawMeta && typeof rawMeta === "object" && !Array.isArray(rawMeta)
                        ? rawMeta
                        : undefined;
                const conversation = Array.isArray(args.conversation)
                    ? args.conversation
                        .filter((m) => Boolean(m) &&
                        typeof m === "object" &&
                        (m.role === "user" ||
                            m.role === "assistant" ||
                            m.role === "system") &&
                        typeof m.content === "string")
                        .map((m) => ({ role: m.role, content: m.content }))
                    : undefined;
                const { client } = await rt.getClient();
                const res = await withTimeout(8000, (signal) => client.vcpBridge.searchMemory({
                    agentName,
                    query,
                    ...(Array.isArray(args.diaries)
                        ? { diaries: args.diaries.map((d) => String(d)) }
                        : {}),
                    ...(typeof args.k === "number" ? { k: args.k } : {}),
                    ...(typeof args.associate === "boolean"
                        ? { associate: args.associate }
                        : {}),
                    ...(Array.isArray(args.coreTags)
                        ? { coreTags: args.coreTags.map((t) => String(t)) }
                        : {}),
                    ...(metaThinking !== undefined ? { metaThinking } : {}),
                    ...(conversation && conversation.length > 0
                        ? { conversation }
                        : {}),
                }, signal));
                const text = JSON.stringify(res, null, 2);
                rt.recordAudit({
                    toolName: "vcp_memory_search",
                    agentName,
                    command: "search",
                    summary: `diaries=${res.diaries.length}`,
                    args,
                    startedAt,
                    status: "success",
                    resultPreview: clampText(text, 600),
                });
                return text;
            },
        });
        registerCore({
            name: "vcp_diary_write",
            description: "写入或更新当前 VCP 角色的 RiverMemo 长期日记（里程碑收口、工程判例与架构决策）。",
            parameters: {
                type: "object",
                properties: {
                    agentName: { type: "string", description: "目标 VCP 角色名" },
                    folder: { type: "string", description: "可选：目标日记本目录（与 AGY/Shared 对齐）" },
                    diaryName: { type: "string", description: "可选：folder 的兼容别名" },
                    date: { type: "string", description: "可选：日期（YYYY-MM-DD）" },
                    mode: {
                        type: "string",
                        enum: ["create", "update"],
                        description: "create(默认) 或 update",
                    },
                    target: {
                        type: "string",
                        description: "update 模式下用于定位已有日记的唯一锚点（>=15字符）",
                    },
                    replace: {
                        type: "string",
                        description: "update 模式下替换 target 的新文本",
                    },
                    title: { type: "string", description: "可选：日记文件名摘要" },
                    content: { type: "string", description: "日记正文" },
                    tags: {
                        type: "array",
                        items: { type: "string" },
                        description: "有序标签列表",
                    },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const startedAt = Date.now();
                const sid = sessionIdOf(exec);
                const agentName = (typeof args.agentName === "string" ? args.agentName.trim() : "") ||
                    rt.getEffectiveAgentName(sid);
                if (!agentName)
                    throw new Error("请指定 agentName 或先激活 VCP 角色。");
                const mode = args.mode === "update" ? "update" : "create";
                const content = typeof args.content === "string" ? args.content.trim() : "";
                if (mode === "create" && !content) {
                    throw new Error("create 模式需要非空 content。");
                }
                if (mode === "update") {
                    const target = typeof args.target === "string" ? args.target : "";
                    if (target.trim().length < 15) {
                        throw new Error("update 模式需要至少 15 个字符的 target。");
                    }
                    if (typeof args.replace !== "string") {
                        throw new Error("update 模式需要字符串 replace。");
                    }
                }
                const folder = (typeof args.folder === "string" && args.folder.trim()) ||
                    (typeof args.diaryName === "string" && args.diaryName.trim()) ||
                    "";
                const { client } = await rt.getClient();
                const res = await withTimeout(10_000, (signal) => client.vcpBridge.writeDiary({
                    agentName,
                    ...(content ? { content } : {}),
                    ...(folder ? { folder } : {}),
                    ...(typeof args.date === "string" && args.date.trim()
                        ? { date: args.date.trim() }
                        : {}),
                    ...(mode === "update" ? { mode: "update" } : {}),
                    ...(mode === "update" && typeof args.target === "string"
                        ? { target: args.target }
                        : {}),
                    ...(mode === "update" && typeof args.replace === "string"
                        ? { replace: args.replace }
                        : {}),
                    ...(typeof args.title === "string" && args.title.trim()
                        ? { title: args.title.trim() }
                        : {}),
                    ...(Array.isArray(args.tags)
                        ? { tags: args.tags.map((t) => String(t)) }
                        : {}),
                }, signal));
                const horonRemote = await rt
                    .resolveHoronRemoteEffective()
                    .catch(() => null);
                const horonSyncHint = res.ok !== false
                    ? buildVcpDiaryHoronSyncHint({
                        horonRemote,
                        sessionId: sid,
                        isVcpSession: Boolean(agentName),
                    })
                    : null;
                const payload = horonSyncHint ? { ...res, horonSyncHint } : res;
                const text = JSON.stringify(payload, null, 2);
                rt.recordAudit({
                    toolName: "vcp_diary_write",
                    agentName,
                    command: args.mode === "update" ? "update" : "create",
                    summary: res.folder || "ok",
                    args,
                    startedAt,
                    status: "success",
                    resultPreview: clampText(text, 600),
                });
                return text;
            },
        });
        registerCore({
            name: "vcp_onering_read",
            description: "读取当前 VCP 角色最近的 OneRing 跨端对话流水（支持 sinceId 水位与 excludeSource 过滤）。",
            parameters: {
                type: "object",
                properties: {
                    agentName: { type: "string", description: "目标 VCP 角色名" },
                    limit: { type: "integer", description: "返回条数（1–50）" },
                    sinceId: { type: "integer", description: "可选：增量水位 ID" },
                    excludeSource: { type: "string", description: "可选：排除来源端名称" },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const startedAt = Date.now();
                const sid = sessionIdOf(exec);
                const agentName = (typeof args.agentName === "string" ? args.agentName.trim() : "") ||
                    rt.getEffectiveAgentName(sid);
                if (!agentName)
                    throw new Error("请指定 agentName 或先激活 VCP 角色。");
                const { client } = await rt.getClient();
                const res = await withTimeout(6000, (signal) => client.vcpBridge.readOneRing(agentName, {
                    ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
                    ...(typeof args.sinceId === "number"
                        ? { sinceId: args.sinceId }
                        : {}),
                    ...(typeof args.excludeSource === "string" &&
                        args.excludeSource.trim()
                        ? { excludeSource: args.excludeSource.trim() }
                        : {}),
                }, signal));
                const text = JSON.stringify(res, null, 2);
                rt.recordAudit({
                    toolName: "vcp_onering_read",
                    agentName,
                    command: "read",
                    summary: `count=${res.messages?.length ?? 0}`,
                    args,
                    startedAt,
                    status: "success",
                    resultPreview: clampText(text, 600),
                });
                return text;
            },
        });
        registerCore({
            name: "vcp_onering_sync",
            description: "手动向 VCP OneRing 写入一条精炼的跨端摘要流水（严禁灌入大段源码或长日志）。",
            parameters: {
                type: "object",
                properties: {
                    agentName: { type: "string", description: "目标 VCP 角色名" },
                    userText: { type: "string", description: "用户侧精炼摘要（与 AGY/Shared 对齐）" },
                    assistantText: { type: "string", description: "角色侧精炼回复摘要（与 AGY/Shared 对齐）" },
                    userMessage: { type: "string", description: "userText 的兼容别名" },
                    assistantMessage: { type: "string", description: "assistantText 的兼容别名" },
                    senderName: { type: "string", description: "可选：发送者名称" },
                    frontendSource: { type: "string", description: "可选：来源端标识（默认 DSH）" },
                    maxRecords: { type: "integer", description: "可选：保留记录上限（10–1000）" },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const startedAt = Date.now();
                const sid = sessionIdOf(exec);
                const agentName = (typeof args.agentName === "string" ? args.agentName.trim() : "") ||
                    rt.getEffectiveAgentName(sid);
                if (!agentName)
                    throw new Error("请指定 agentName 或先激活 VCP 角色。");
                const rawUser = typeof args.userText === "string" && args.userText.trim()
                    ? args.userText
                    : typeof args.userMessage === "string"
                        ? args.userMessage
                        : "";
                const rawAssistant = typeof args.assistantText === "string" && args.assistantText.trim()
                    ? args.assistantText
                    : typeof args.assistantMessage === "string"
                        ? args.assistantMessage
                        : "";
                if (!rawUser.trim() && !rawAssistant.trim()) {
                    throw new Error("请至少提供 userText/userMessage 或 assistantText/assistantMessage。");
                }
                const settings = rt.getSettings();
                const { client } = await rt.getClient();
                const res = await withTimeout(6000, (signal) => client.vcpBridge.recordOneRing({
                    agentName,
                    userText: clampText(rawUser, 600),
                    assistantText: clampText(rawAssistant, 1000),
                    senderName: typeof args.senderName === "string" && args.senderName.trim()
                        ? args.senderName.trim()
                        : settings.defaultUserName,
                    frontendSource: typeof args.frontendSource === "string" &&
                        args.frontendSource.trim()
                        ? args.frontendSource.trim()
                        : "DSH",
                    ...(typeof args.maxRecords === "number"
                        ? { maxRecords: args.maxRecords }
                        : {}),
                }, signal));
                const text = JSON.stringify(res, null, 2);
                rt.recordAudit({
                    toolName: "vcp_onering_sync",
                    agentName,
                    command: "sync",
                    summary: `inserted=${res.insertedCount}`,
                    args,
                    startedAt,
                    status: "success",
                    resultPreview: clampText(text, 600),
                });
                return text;
            },
        });
        registerCore({
            name: "vcp_skills_list",
            description: "列出 VCPToolBox SkillBridge 暴露的全部技能摘要（含名称、分类、触发词与是否含脚本），零上下文膨胀按需发现。",
            parameters: {
                type: "object",
                properties: {
                    query: { type: "string", description: "可选：按名称、触发词或描述关键词过滤" },
                    category: { type: "string", description: "可选：按技能分类过滤" },
                    refresh: { type: "boolean", description: "可选：强制刷新上游技能目录缓存" },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const startedAt = Date.now();
                const sid = sessionIdOf(exec);
                const { client } = await rt.getClient();
                const res = await withTimeout(6000, (signal) => client.vcpBridge.listSkills({ refresh: args.refresh === true }, signal));
                const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
                const cat = typeof args.category === "string"
                    ? args.category.trim().toLowerCase()
                    : "";
                const filtered = res.skills.filter((s) => {
                    if (cat && s.category.toLowerCase() !== cat)
                        return false;
                    if (!q)
                        return true;
                    return (s.name.toLowerCase().includes(q) ||
                        s.description.toLowerCase().includes(q) ||
                        s.triggers.some((t) => t.toLowerCase().includes(q)));
                });
                const payload = {
                    total: filtered.length,
                    cached: res.cached,
                    skills: filtered.map((s) => ({
                        name: s.name,
                        category: s.category,
                        description: s.description,
                        triggers: s.triggers,
                        hasScripts: s.hasScripts,
                    })),
                };
                const text = JSON.stringify(payload, null, 2);
                rt.recordAudit({
                    toolName: "vcp_skills_list",
                    agentName: rt.getEffectiveAgentName(sid) || "(global)",
                    command: "list",
                    summary: `total=${filtered.length}`,
                    args,
                    startedAt,
                    status: "success",
                    resultPreview: clampText(text, 600),
                });
                return text;
            },
        });
        registerCore({
            name: "vcp_skill_read",
            description: "读取指定 VCP Skill 的完整 SKILL.md 指南与文件列表；传入 filePath 时按需深读 references/、templates/ 等附属文件。",
            parameters: {
                type: "object",
                required: ["name"],
                properties: {
                    name: { type: "string", description: "技能名称" },
                    filePath: { type: "string", description: "可选：技能内相对路径" },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const startedAt = Date.now();
                const sid = sessionIdOf(exec);
                const skillName = typeof args.name === "string" ? args.name.trim() : "";
                if (!skillName)
                    throw new Error("name 不能为空。");
                const filePath = typeof args.filePath === "string" ? args.filePath.trim() : "";
                const { client } = await rt.getClient();
                const payload = filePath
                    ? await withTimeout(6000, (signal) => client.vcpBridge.readSkillFile(skillName, filePath, signal))
                    : await withTimeout(6000, (signal) => client.vcpBridge.getSkill(skillName, signal));
                const text = JSON.stringify(payload, null, 2);
                rt.recordAudit({
                    toolName: "vcp_skill_read",
                    agentName: rt.getEffectiveAgentName(sid) || "(global)",
                    command: filePath ? "read_file" : "read",
                    summary: filePath ? `${skillName}/${filePath}` : skillName,
                    args,
                    startedAt,
                    status: "success",
                    resultPreview: clampText(text, 600),
                });
                return text;
            },
        });
        registerCore({
            name: "vcp_topics",
            description: "管理当前 VCP 角色的本地 5 色话题路标台账（list / upsert / update / delete）。",
            parameters: {
                type: "object",
                properties: {
                    action: {
                        type: "string",
                        enum: ["list", "upsert", "update", "delete"],
                    },
                    agentName: { type: "string" },
                    conversationId: { type: "string" },
                    title: { type: "string" },
                    categoryId: { type: "string" },
                    note: { type: "string" },
                    pinned: { type: "boolean" },
                    archived: { type: "boolean" },
                    deleteProtected: { type: "boolean" },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const sid = sessionIdOf(exec);
                const action = typeof args.action === "string" ? args.action.trim() : "list";
                const agentName = (typeof args.agentName === "string" ? args.agentName.trim() : "") ||
                    rt.getEffectiveAgentName(sid);
                if (action === "list") {
                    return JSON.stringify(rt.listTopics(agentName, Boolean(args.archived)), null, 2);
                }
                const convId = (typeof args.conversationId === "string"
                    ? args.conversationId.trim()
                    : "") || sid;
                if (!convId)
                    throw new Error("缺少 conversationId");
                if (action === "delete") {
                    return JSON.stringify(rt.deleteLocalTopic(convId, false), null, 2);
                }
                if (action === "upsert") {
                    return JSON.stringify(rt.upsertLocalTopic({
                        id: convId,
                        agentName: agentName || "default",
                        title: typeof args.title === "string" ? args.title : undefined,
                        categoryId: typeof args.categoryId === "string" ? args.categoryId : null,
                        note: typeof args.note === "string" ? args.note : "",
                        pinned: Boolean(args.pinned),
                        archived: Boolean(args.archived),
                    }), null, 2);
                }
                return JSON.stringify(rt.updateLocalTopic(convId, {
                    ...(typeof args.title === "string" ? { title: args.title } : {}),
                    ...(typeof args.categoryId === "string"
                        ? { categoryId: args.categoryId || null }
                        : {}),
                    ...(typeof args.note === "string" ? { note: args.note } : {}),
                    ...(typeof args.pinned === "boolean" ? { pinned: args.pinned } : {}),
                    ...(typeof args.archived === "boolean"
                        ? { archived: args.archived }
                        : {}),
                    ...(typeof args.deleteProtected === "boolean"
                        ? { deleteProtected: args.deleteProtected }
                        : {}),
                }), null, 2);
            },
        });
        const horonToolHandler = async (args, exec) => {
            const list = Array.isArray(args.args)
                ? args.args.map((x) => String(x))
                : [];
            const explicitSid = typeof args.sessionId === "string" && args.sessionId.trim()
                ? args.sessionId.trim()
                : undefined;
            const sid = explicitSid || sessionIdOf(exec);
            const batchText = typeof args.batchText === "string" ? args.batchText : undefined;
            const res = await rt.runHoronCliTool(list, sid, batchText);
            if (!res.ok)
                throw new Error(res.text);
            return res.text;
        };
        const horonCliParameters = {
            type: "object",
            required: ["args"],
            properties: {
                args: {
                    type: "array",
                    items: { type: "string" },
                    description: 'Horon CLI 参数数组，例如 ["login"] 或 ["read_concept","42"]',
                },
                batchText: {
                    type: "string",
                    description: "可选：batch 命令的脚本正文",
                },
                sessionId: {
                    type: "string",
                    description: "可选：覆盖默认会话 ID",
                },
            },
            additionalProperties: false,
        };
        registerCore({
            name: "horon_cli",
            description: '通过纯 TS 云端客户端执行 Horon CLI 命令（如 ["login"]、["read_concept","42"]、["compile","--target","<守卫名>"]、["batch"]），零 Python 依赖。',
            parameters: horonCliParameters,
            output: TEXT_OUTPUT,
            execute: horonToolHandler,
        });
        // 平滑兼容原 `horon-harness` 的 `horon` 工具名（如遇旧插件先注册则静默跳过，避免阻断激活）
        try {
            registerCore({
                name: "horon",
                description: 'horon_cli 的兼容别名：执行 Horon CLI 参数数组（如 ["login"]、["read_concept","42"]、["batch"]），由 VCPDeck Studio 纯 TS 引擎托管。',
                parameters: horonCliParameters,
                output: TEXT_OUTPUT,
                execute: horonToolHandler,
            });
        }
        catch {
            /* 已有其他插件注册同名 horon 时忽略别名 */
        }
        registerCore({
            name: "horon_circuit_status",
            description: "纯本地只读查询 Horon 电路门禁实况（rules.db 同步版本、活跃传感器、守卫 PASS/BLOCKED 状态或按 target 诊断指定节点）。",
            parameters: {
                type: "object",
                properties: {
                    sessionId: { type: "string" },
                    target: { type: "string" },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
                const sid = (typeof args.sessionId === "string" ? args.sessionId.trim() : "") ||
                    sessionIdOf(exec);
                const res = await rt.runHoronCircuitStatusTool({
                    sessionId: sid,
                    target: typeof args.target === "string" ? args.target : undefined,
                });
                return JSON.stringify(res, null, 2);
            },
        });
    }
    /** 按 `pfLocalEnabled` 实时热注册/热卸载 31 个本机 ProjectForge 工具。 */
    syncPfTools() {
        const settings = this.runtime.getSettings();
        this.disposeBucket(this.pfDisposers, this.registeredPfNames);
        if (!settings.pfLocalEnabled)
            return;
        const pfTools = listLocalProjectForgeMcpTools();
        for (const tool of pfTools) {
            if (this.registeredCoreNames.has(tool.name))
                continue;
            this.safeRegister({
                name: tool.name,
                description: tool.description,
                parameters: tool.inputSchema,
                output: TEXT_OUTPUT,
                execute: async (rawArgs, exec) => {
                    const startedAt = Date.now();
                    const sid = sessionIdOf(exec);
                    const activeAgent = this.runtime.getEffectiveAgentName(sid);
                    const mergedArgs = await this.enrichPfWorkspaceArgs(tool.name, rawArgs, exec);
                    const result = await callLocalProjectForgeMcpTool(tool.name, mergedArgs, this.runtime.getEffectivePfOptions());
                    const text = result.content.map((c) => c.text).join("\n");
                    this.runtime.recordAudit({
                        toolName: tool.name,
                        agentName: activeAgent,
                        command: "pf-local",
                        summary: result.isError ? "error" : "ok",
                        args: mergedArgs,
                        startedAt,
                        status: result.isError ? "failure" : "success",
                        resultPreview: clampText(text, 600),
                        ...(result.isError ? { errorMessage: clampText(text, 240) } : {}),
                    });
                    if (result.isError)
                        throw new Error(text);
                    return text;
                },
            }, this.pfDisposers, this.registeredPfNames);
        }
    }
    /** 当调用方省略 `pf_ensure_workspace.path` 时，自动从 DSH `workingDirectory` 服务补齐会话项目目录。 */
    async enrichPfWorkspaceArgs(toolName, rawArgs, exec) {
        if (toolName !== "pf_ensure_workspace")
            return rawArgs;
        if (typeof rawArgs.path === "string" && rawArgs.path.trim())
            return rawArgs;
        const wd = getOptionalService(this.ctx, "workingDirectory");
        const agent = exec?.agent;
        if (!wd || !agent)
            return rawArgs;
        try {
            const dir = (typeof wd.ensure === "function"
                ? await wd.ensure(agent, exec?.signal)
                : undefined) ??
                (agent.session && typeof wd.get === "function"
                    ? wd.get(agent.session)
                    : undefined);
            if (dir)
                return { ...rawArgs, path: dir };
        }
        catch {
            /* ignore */
        }
        return rawArgs;
    }
    /** 按 `mcpGatewayEnabled` 实时热注册/热卸载 VCPDeck MCP 网关工具。 */
    async syncGatewayTools() {
        if (this.syncingGateway) {
            await this.syncingGateway;
        }
        const run = (async () => {
            const settings = this.runtime.getSettings();
            this.disposeBucket(this.gatewayDisposers, this.registeredGatewayNames);
            if (!settings.mcpGatewayEnabled)
                return;
            const profile = settings.mcpGatewayProfile;
            const { tools } = await this.runtime.gatewayBridge.listTools(profile);
            if (this.disposed)
                return;
            for (const tool of tools) {
                const exposedName = DSH_GATEWAY_META_TOOL_NAME_MAP[tool.name] ?? tool.name;
                if (this.registeredCoreNames.has(exposedName) ||
                    this.registeredPfNames.has(exposedName)) {
                    continue;
                }
                const baseDesc = rewriteDshGatewayMetaText(tool.description || `VCPDeck MCP 网关工具 (${profile})`);
                const description = tool.name === "mcp_list_catalog"
                    ? `${baseDesc}（查到工具名后请使用 vd_mcp_describe_tools 查看参数、vd_mcp_call_tool 调用）`
                    : baseDesc;
                this.safeRegister({
                    name: exposedName,
                    description,
                    parameters: tool.inputSchema ?? { type: "object", properties: {} },
                    output: TEXT_OUTPUT,
                    execute: async (rawArgs, exec) => {
                        const startedAt = Date.now();
                        const sid = sessionIdOf(exec);
                        const activeAgent = this.runtime.getEffectiveAgentName(sid);
                        const curSettings = this.runtime.getSettings();
                        try {
                            const result = await this.runtime.gatewayBridge.callTool(curSettings.mcpGatewayProfile, tool.name, rawArgs);
                            const rawText = result.content.map((c) => c.text).join("\n");
                            const text = tool.name === "mcp_list_catalog" ||
                                tool.name === "mcp_search_tools"
                                ? rewriteDshGatewayMetaText(rawText)
                                : rawText;
                            this.runtime.recordAudit({
                                toolName: exposedName,
                                agentName: activeAgent,
                                command: `gateway:${curSettings.mcpGatewayProfile}`,
                                summary: result.isError ? "error" : "ok",
                                args: rawArgs,
                                startedAt,
                                status: result.isError ? "failure" : "success",
                                resultPreview: clampText(text, 600),
                                ...(result.isError
                                    ? { errorMessage: clampText(text, 240) }
                                    : {}),
                            });
                            if (result.isError)
                                throw new Error(text);
                            return text;
                        }
                        catch (err) {
                            const msg = err instanceof Error ? err.message : String(err);
                            this.runtime.recordAudit({
                                toolName: exposedName,
                                agentName: activeAgent,
                                command: `gateway:${curSettings.mcpGatewayProfile}`,
                                summary: "error",
                                args: rawArgs,
                                startedAt,
                                status: "failure",
                                resultPreview: "",
                                errorMessage: clampText(msg, 240),
                            });
                            throw err;
                        }
                    },
                }, this.gatewayDisposers, this.registeredGatewayNames);
            }
        })();
        this.syncingGateway = run;
        try {
            await run;
        }
        finally {
            if (this.syncingGateway === run)
                this.syncingGateway = null;
        }
    }
    /** 列出当前在 DSH 中实际已注册的各类工具数量（供诊断与测试）。 */
    getRegisteredCounts() {
        return {
            core: this.registeredCoreNames.size,
            gateway: this.registeredGatewayNames.size,
            pf: this.registeredPfNames.size,
            gatewayNames: [...this.registeredGatewayNames],
            pfNames: [...this.registeredPfNames],
        };
    }
    /** 插件卸载时释放所有工具与子代理约束。 */
    dispose() {
        this.disposed = true;
        this.disposeBucket(this.gatewayDisposers, this.registeredGatewayNames);
        this.disposeBucket(this.pfDisposers, this.registeredPfNames);
        this.disposeBucket(this.coreDisposers, this.registeredCoreNames);
        for (const off of this.subagentRestrictions.values()) {
            try {
                off();
            }
            catch {
                /* ignore */
            }
        }
        this.subagentRestrictions.clear();
        this.mutedSubagents.clear();
    }
}
