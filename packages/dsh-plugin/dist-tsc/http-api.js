import { MCP_VCP_UPSTREAM_ID } from "@vcpdeck/shared";
import { fetchVcpSkillsIndexCached, saveSettings, withTimeout, } from "@vcpdeck/studio-core";
import { getOptionalService, } from "./types.js";
/** DSH 侧栏前端访问的 HTTP API 前缀。 */
export const DSH_STUDIO_API_PREFIX = "/plugins/vcpdeck-studio/api";
function sendJson(res, status, payload) {
    res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
    });
    res.end(JSON.stringify(payload));
}
async function readJsonBody(req) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > 256 * 1024) {
            throw new Error("请求体超过 256 KiB 限制");
        }
        chunks.push(buf);
    }
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    if (!raw)
        return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("请求体必须为 JSON 对象");
    }
    return parsed;
}
/** 创建可单独测试的 DSH Studio HTTP 路由处理器。 */
export function createDshStudioApiHandler(runtime, registry) {
    return async (req, res) => {
        try {
            const method = (req.method || "GET").toUpperCase();
            const url = new URL(req.url || "/", "http://127.0.0.1");
            const route = url.pathname
                .replace(/^\/plugins\/vcpdeck-studio\/api\/?/, "")
                .replace(/\/+$/, "");
            if (method === "GET" && route === "state") {
                const includeHealth = url.searchParams.get("skipHealth") !== "1";
                const state = await runtime.buildFullState(includeHealth);
                sendJson(res, 200, {
                    ok: true,
                    data: {
                        ...state,
                        registeredTools: registry.getRegisteredCounts(),
                    },
                });
                return;
            }
            if (method === "POST" && route === "activate-agent") {
                const body = await readJsonBody(req);
                const out = await runtime.activateAgent({
                    agentName: typeof body.agentName === "string" ? body.agentName : "",
                    sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
                    scope: body.scope === "session" ? "session" : "global",
                    defaultUserName: typeof body.defaultUserName === "string"
                        ? body.defaultUserName
                        : undefined,
                    accentColor: typeof body.accentColor === "string"
                        ? body.accentColor
                        : undefined,
                });
                sendJson(res, 200, { ok: true, data: out });
                return;
            }
            if (method === "POST" && route === "settings") {
                const body = await readJsonBody(req);
                const cur = runtime.getSettings();
                if (typeof body.defaultUserName === "string") {
                    cur.defaultUserName = body.defaultUserName.trim() || "User";
                }
                if (typeof body.autoSyncConfig === "boolean") {
                    cur.autoSyncConfig = body.autoSyncConfig;
                }
                if (typeof body.vcpSkillsAutoExpand === "boolean") {
                    cur.vcpSkillsAutoExpand = body.vcpSkillsAutoExpand;
                }
                saveSettings(cur, runtime.dataDir);
                const state = await runtime.buildFullState(false);
                sendJson(res, 200, { ok: true, data: state });
                return;
            }
            if (method === "POST" && route === "vcp-plugins/sync") {
                const { client } = await runtime.getClient();
                const syncRes = await withTimeout(15_000, (signal) => client.mcp.upstreams.sync(MCP_VCP_UPSTREAM_ID, signal));
                runtime.gatewayBridge.invalidate();
                await registry.syncDynamicTools().catch(() => { });
                const snap = await runtime.buildMcpBridgeSnapshot(false);
                sendJson(res, 200, {
                    ok: true,
                    data: {
                        ...syncRes,
                        mcpBridge: {
                            ...snap,
                            registeredTools: registry.getRegisteredCounts(),
                        },
                    },
                });
                return;
            }
            if (method === "POST" && route === "vcp-skills/refresh") {
                const { client, summary } = await runtime.getClient();
                const indexRes = await fetchVcpSkillsIndexCached({
                    client,
                    server: summary.server,
                    dataDir: runtime.dataDir,
                    forceRefresh: true,
                    timeoutMs: 8000,
                });
                const snap = await runtime.buildMcpBridgeSnapshot(false);
                sendJson(res, 200, {
                    ok: true,
                    data: {
                        count: indexRes.skills.length,
                        etag: indexRes.etag,
                        skills: indexRes.skills.map((s) => ({
                            name: s.name,
                            category: s.category,
                            description: s.description,
                            hasScripts: s.hasScripts,
                        })),
                        mcpBridge: {
                            ...snap,
                            registeredTools: registry.getRegisteredCounts(),
                        },
                    },
                });
                return;
            }
            if (method === "POST" && route === "connect") {
                const body = await readJsonBody(req);
                const server = typeof body.server === "string" ? body.server.trim() : "";
                const token = typeof body.token === "string" ? body.token.trim() : "";
                const out = await runtime.connectServer({ server, token });
                sendJson(res, 200, {
                    ok: true,
                    data: {
                        ...out,
                        state: {
                            ...out.state,
                            registeredTools: registry.getRegisteredCounts(),
                        },
                    },
                });
                return;
            }
            if (method === "POST" && route === "config-sync/pull") {
                const body = await readJsonBody(req);
                const sync = await runtime.syncConfigFromServer(body.force !== false);
                const state = await runtime.buildFullState(false);
                sendJson(res, 200, {
                    ok: true,
                    data: {
                        sync,
                        state: {
                            ...state,
                            registeredTools: registry.getRegisteredCounts(),
                        },
                    },
                });
                return;
            }
            if (method === "POST" && route === "config-sync/push") {
                const updated = await runtime.pushConfigToServer();
                const state = await runtime.buildFullState(false);
                sendJson(res, 200, {
                    ok: true,
                    data: {
                        updated,
                        state: {
                            ...state,
                            registeredTools: registry.getRegisteredCounts(),
                        },
                    },
                });
                return;
            }
            if (method === "POST" && route === "self-client") {
                const body = await readJsonBody(req);
                const clientId = typeof body.clientId === "string" && body.clientId.trim()
                    ? body.clientId.trim()
                    : null;
                const state = await runtime.setSelfClient(clientId);
                sendJson(res, 200, { ok: true, data: state });
                return;
            }
            if (method === "GET" && route === "onering") {
                const agentName = url.searchParams.get("agentName")?.trim() ||
                    runtime.getSettings().activeAgent;
                const limit = Number(url.searchParams.get("limit") || 20) || 20;
                if (!agentName) {
                    sendJson(res, 200, { ok: true, data: { records: [] } });
                    return;
                }
                const { client } = await runtime.getClient();
                const data = await withTimeout(6000, (signal) => client.vcpBridge.readOneRing(agentName, { limit }, signal));
                sendJson(res, 200, { ok: true, data });
                return;
            }
            if (method === "GET" && route === "topics") {
                const agentName = url.searchParams.get("agentName") ?? undefined;
                const includeArchived = url.searchParams.get("includeArchived") === "1";
                sendJson(res, 200, {
                    ok: true,
                    data: runtime.listTopics(agentName, includeArchived),
                });
                return;
            }
            if (method === "POST" && route === "topics") {
                const body = await readJsonBody(req);
                const id = typeof body.id === "string" ? body.id.trim() : "";
                const agentName = (typeof body.agentName === "string" ? body.agentName.trim() : "") ||
                    runtime.getSettings().activeAgent;
                if (!id || !agentName) {
                    sendJson(res, 400, { ok: false, error: "缺少 id 或 agentName" });
                    return;
                }
                const topic = runtime.upsertLocalTopic({
                    id,
                    agentName,
                    title: typeof body.title === "string" ? body.title : undefined,
                    categoryId: typeof body.categoryId === "string" ? body.categoryId || null : null,
                    note: typeof body.note === "string" ? body.note : "",
                    pinned: Boolean(body.pinned),
                    archived: Boolean(body.archived),
                });
                sendJson(res, 200, { ok: true, data: topic });
                return;
            }
            if (method === "POST" && route === "topics/batch") {
                const body = await readJsonBody(req);
                const ids = Array.isArray(body.ids)
                    ? body.ids.map((x) => String(x || "").trim()).filter(Boolean)
                    : [];
                const action = typeof body.action === "string" ? body.action.trim() : "";
                if (action === "delete") {
                    const out = runtime.batchDeleteTopics(ids, Boolean(body.force));
                    sendJson(res, 200, { ok: true, data: out });
                    return;
                }
                if (action === "archive" || action === "unarchive") {
                    const out = runtime.batchUpdateTopics(ids, {
                        archived: action === "archive",
                    });
                    sendJson(res, 200, { ok: true, data: out });
                    return;
                }
                if (action === "category") {
                    const categoryId = typeof body.categoryId === "string"
                        ? body.categoryId.trim() || null
                        : null;
                    const out = runtime.batchUpdateTopics(ids, { categoryId });
                    sendJson(res, 200, { ok: true, data: out });
                    return;
                }
                sendJson(res, 400, { ok: false, error: `未知批量动作：${action}` });
                return;
            }
            if (method === "PATCH" && route.startsWith("topics/")) {
                const id = decodeURIComponent(route.slice("topics/".length));
                const body = await readJsonBody(req);
                const updated = runtime.updateLocalTopic(id, body);
                sendJson(res, 200, { ok: true, data: updated });
                return;
            }
            if (method === "DELETE" && route.startsWith("topics/")) {
                const id = decodeURIComponent(route.slice("topics/".length));
                const force = url.searchParams.get("force") === "1";
                const result = runtime.deleteLocalTopic(id, force);
                sendJson(res, 200, { ok: true, data: result });
                return;
            }
            if (method === "GET" && route === "horon") {
                const sessionId = url.searchParams.get("sessionId") ?? undefined;
                sendJson(res, 200, {
                    ok: true,
                    data: await runtime.buildHoronSnapshot(sessionId),
                });
                return;
            }
            if (method === "POST" && route === "horon/config") {
                const body = await readJsonBody(req);
                const sessionId = typeof body.sessionId === "string" ? body.sessionId : undefined;
                const snap = await runtime.saveHoronConfig(body, sessionId);
                sendJson(res, 200, { ok: true, data: snap });
                return;
            }
            if (method === "POST" && route === "horon/sync") {
                const body = await readJsonBody(req);
                const sessionId = typeof body.sessionId === "string" ? body.sessionId : undefined;
                const out = await runtime.syncHoronRules(sessionId);
                sendJson(res, 200, { ok: true, data: out });
                return;
            }
            if (method === "POST" && route === "horon/install-starter") {
                const body = await readJsonBody(req);
                const sessionId = typeof body.sessionId === "string" ? body.sessionId : undefined;
                const out = await runtime.installStarterCircuits(sessionId);
                sendJson(res, 200, { ok: true, data: out });
                return;
            }
            if (method === "GET" && route === "mcp-bridge") {
                const snap = await runtime.buildMcpBridgeSnapshot(false);
                sendJson(res, 200, {
                    ok: true,
                    data: { ...snap, registeredTools: registry.getRegisteredCounts() },
                });
                return;
            }
            if (method === "POST" && route === "mcp-bridge/probe") {
                const snap = await runtime.buildMcpBridgeSnapshot(true);
                sendJson(res, 200, {
                    ok: true,
                    data: { ...snap, registeredTools: registry.getRegisteredCounts() },
                });
                return;
            }
            if (method === "POST" && route === "mcp-bridge/config") {
                const body = await readJsonBody(req);
                const snap = await runtime.saveMcpBridgeConfig({
                    ...(typeof body.mcpGatewayEnabled === "boolean"
                        ? { mcpGatewayEnabled: body.mcpGatewayEnabled }
                        : {}),
                    ...(typeof body.mcpGatewayProfile === "string"
                        ? { mcpGatewayProfile: body.mcpGatewayProfile }
                        : {}),
                    ...(typeof body.pfLocalEnabled === "boolean"
                        ? { pfLocalEnabled: body.pfLocalEnabled }
                        : {}),
                    ...(typeof body.vcpSkillsAutoExpand === "boolean"
                        ? { vcpSkillsAutoExpand: body.vcpSkillsAutoExpand }
                        : {}),
                });
                sendJson(res, 200, {
                    ok: true,
                    data: { ...snap, registeredTools: registry.getRegisteredCounts() },
                });
                return;
            }
            if (method === "GET" && route === "tool-calls") {
                const limit = Number(url.searchParams.get("limit") || 60) || 60;
                const agentName = url.searchParams.get("agentName") ?? undefined;
                const status = (url.searchParams.get("status") ?? "all");
                const search = url.searchParams.get("search") ?? undefined;
                const records = runtime.listAuditCalls({
                    limit,
                    agentName,
                    status,
                    search,
                });
                sendJson(res, 200, { ok: true, data: { records } });
                return;
            }
            if (method === "GET" && route.startsWith("tool-calls/")) {
                const id = decodeURIComponent(route.slice("tool-calls/".length));
                const record = runtime.getAuditCallDetail(id);
                if (!record) {
                    sendJson(res, 404, { ok: false, error: `未找到调用记录：${id}` });
                    return;
                }
                sendJson(res, 200, { ok: true, data: { record } });
                return;
            }
            sendJson(res, 404, { ok: false, error: `未知路由：${method} ${route}` });
        }
        catch (err) {
            sendJson(res, 500, {
                ok: false,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    };
}
/** 将 HTTP API 挂载到 DSH GUI webServer（通过 scoped inject，不阻塞插件主启动）。 */
export function registerDshStudioHttpApi(ctx, runtime, registry) {
    const handler = createDshStudioApiHandler(runtime, registry);
    let routeDispose;
    const mountOn = (webServer) => {
        if (!webServer || typeof webServer.register !== "function")
            return;
        const off = webServer.register({
            kind: "prefix",
            path: DSH_STUDIO_API_PREFIX,
            handler,
        });
        if (typeof off === "function")
            routeDispose = off;
    };
    if (typeof ctx.inject === "function") {
        ctx.inject(["webServer"], (scoped) => mountOn(scoped.webServer));
    }
    else {
        mountOn(getOptionalService(ctx, "webServer"));
    }
    return () => {
        try {
            routeDispose?.();
        }
        catch {
            /* ignore */
        }
    };
}
