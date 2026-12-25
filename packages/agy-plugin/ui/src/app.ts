import {
	App,
	applyDocumentTheme,
	applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

interface AgentItem {
	id: string;
	name: string;
	maid: string;
	diaries: string[];
	defaultK: number;
	defaultAssociate: boolean;
	coreTags: string[];
	metaThinkingEnabled: boolean;
	metaThinkingPool: string | null;
	metaThinkingGroup: boolean;
	personaText: string | null;
	autoDiaryEnabled: boolean;
	oneRingEnabled: boolean;
	oneRingReadLimit: number;
	autoSyncProjectForgeReport: boolean;
	autoSyncA2aTask: boolean;
}

interface TopicItem {
	id: string;
	agentName: string;
	title: string;
	categoryId: string | null;
	note: string;
	pinned: boolean;
	archived: boolean;
	deleteProtected: boolean;
	lastUserInput: string;
	updatedAt: string;
	leftSynced: boolean;
}

interface ToolCallItem {
	id: string;
	timestamp: string;
	toolName: string;
	agentName: string;
	command: string;
	summary: string;
	status: "success" | "failure";
	durationMs: number;
	argsPreview: Record<string, unknown>;
	resultPreview: string;
	errorMessage?: string;
}

interface LocalClientSummaryItem {
	clientId: string;
	name: string;
	hostname: string;
	os: string;
	online: boolean;
}

interface LocalClientUiState {
	status: "resolved" | "ambiguous" | "unbound" | "unavailable";
	source?: string;
	reason: string;
	client?: LocalClientSummaryItem;
	candidates: LocalClientSummaryItem[];
	availableClients: LocalClientSummaryItem[];
}

interface StudioUiState {
	activeAgent: string;
	defaultUserName: string;
	accentByAgent: Record<string, string>;
	envSummary: { name: string | null; server: string; authType: string } | null;
	envError: string | null;
	health: {
		memoryApi: boolean;
		humanTool: boolean;
		oneRingBridge: boolean;
	} | null;
	localClient: LocalClientUiState | null;
	agents: AgentItem[];
	mcpBridge?: McpBridgeUiSnapshot;
	configSync?: {
		autoSyncConfig: boolean;
		syncedConfigVersion: number;
		lastConfigSyncAt: string | null;
		lastConfigSyncServer: string | null;
		serverConfigVersion: number | null;
	};
	topicCategories: Array<{ id: string; name: string; color: string }>;
	topicCounts: Record<string, { active: number; total: number }>;
	topics: TopicItem[];
}

declare const __VCPDECK_STUDIO_VERSION__: string | undefined;
const STUDIO_VERSION =
	typeof __VCPDECK_STUDIO_VERSION__ === "string"
		? __VCPDECK_STUDIO_VERSION__
		: "0.45.1";

const app = new App({ name: "VCP Agents (Deck)", version: STUDIO_VERSION }, {});
const $ = (id: string) => document.getElementById(id);

let state: StudioUiState = {
	activeAgent: "",
	defaultUserName: "User",
	accentByAgent: {},
	envSummary: null,
	envError: null,
	health: null,
	localClient: null,
	agents: [],
	topicCategories: [],
	topicCounts: {},
	topics: [],
};

let activeTab: "topics" | "profile" | "horon" | "mcp" | "tcr" = "topics";
let demoMaskMode = false;
let caps: Record<string, unknown> = {};
let showConnectCard = false;

interface McpBridgeUiSnapshot {
	mcpGatewayEnabled: boolean;
	mcpGatewayProfile: string;
	pfLocalEnabled: boolean;
	pfToolCount: number;
	pfEndpoint: {
		baseUrl: string;
		source: string;
		hasToken: boolean;
	};
	conflicts: {
		configPath: string;
		exists: boolean;
		duplicateGatewayServers: string[];
		duplicatePfServers: string[];
	};
	gatewayProbe: {
		ok: boolean;
		profile: string;
		server?: string;
		toolCount: number;
		fallback: boolean;
		error?: string;
	} | null;
	pfProbe: {
		ok: boolean;
		baseUrl: string;
		source: string;
		hasToken: boolean;
		detail?: Record<string, unknown>;
		error?: string;
	} | null;
}

const mcpBridgeState: {
	loading: boolean;
	loadedOnce: boolean;
	saving: boolean;
	probing: boolean;
	error: string;
	data: McpBridgeUiSnapshot | null;
} = {
	loading: false,
	loadedOnce: false,
	saving: false,
	probing: false,
	error: "",
	data: null,
};

function parseMcpBridgeResponse(res: unknown): McpBridgeUiSnapshot | null {
	if (!res || typeof res !== "object") return null;
	const rec = res as {
		structuredContent?: unknown;
		content?: Array<{ type?: string; text?: string }>;
	};
	const sc = rec.structuredContent as Partial<McpBridgeUiSnapshot> | undefined;
	if (sc && typeof sc.mcpGatewayEnabled === "boolean") {
		return sc as McpBridgeUiSnapshot;
	}
	const text = rec.content?.find((c) => typeof c?.text === "string")?.text;
	if (text && text.trim().startsWith("{")) {
		try {
			const parsed = JSON.parse(text) as Partial<McpBridgeUiSnapshot>;
			if (parsed && typeof parsed.mcpGatewayEnabled === "boolean") {
				return parsed as McpBridgeUiSnapshot;
			}
		} catch {
			/* ignore */
		}
	}
	return null;
}

interface HoronUiState {
	loading: boolean;
	loadedOnce: boolean;
	saving: boolean;
	syncing: boolean;
	installingStarter: boolean;
	error: string;
	sessionId?: string;
	config: {
		enabled: boolean;
		remoteUrl: string;
		hasRemoteKey: boolean;
		remoteKeyMasked: string;
		bootPolicy: "skip-persona-tagged" | "circuit-only" | "full";
		source: "env" | "file" | "none";
		hasJevApiKey?: boolean;
		jevApiKeyMasked?: string;
		jevBaseUrl?: string;
		jevModel?: string;
	};
	dbExists: boolean;
	localVersion: string | null;
	loginCached?: boolean;
	loginCacheSavedAt?: string | null;
	loginCacheStale?: boolean;
	counts: {
		concepts: number;
		sensors: number;
		logics: number;
		guards: number;
		sensorHooks: number;
		toolGuards: number;
	};
	guards: Array<{
		id: number;
		name: string;
		tool: string;
		argsPattern: string | null;
		active: boolean;
	}>;
	activeSensors: Array<{
		id: number;
		name: string;
		lifespan: string | null;
	}>;
	recentAudit: Array<{
		id: number;
		timestamp: string;
		command: string;
		conceptName: string | null;
		subAction: string | null;
	}>;
}

let horonState: HoronUiState = {
	loading: false,
	loadedOnce: false,
	saving: false,
	syncing: false,
	installingStarter: false,
	error: "",
	config: {
		enabled: false,
		remoteUrl: "https://aisoulkeeper.com",
		hasRemoteKey: false,
		remoteKeyMasked: "",
		bootPolicy: "skip-persona-tagged",
		source: "none",
	},
	dbExists: false,
	localVersion: null,
	counts: {
		concepts: 0,
		sensors: 0,
		logics: 0,
		guards: 0,
		sensorHooks: 0,
		toolGuards: 0,
	},
	guards: [],
	activeSensors: [],
	recentAudit: [],
};
let oneRingState = {
	collapsed: false,
	loading: false,
	loadedFor: "",
	available: false,
	memo: "",
	messages: [] as Array<{
		id: string;
		sender: string;
		source: string;
		timestamp: string;
		content: string;
	}>,
	error: "",
};
const tcrState = {
	loading: false,
	loadedOnce: false,
	records: [] as ToolCallItem[],
};
const expandedTcr = new Set<string>();
let topicSearch = "";
let topicCat = "all";
let localPickerOpen = false;
let appConnected = false;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function escapeHtml(str: unknown): string {
	return String(str ?? "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function maskText(str: string): string {
	if (!demoMaskMode || !str) return str;
	return str
		.replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`]+/gi, "<HOME>")
		.replace(/https?:\/\/[^\s/]+/gi, "https://<vcpdeck-host>")
		.replace(/\b[0-9a-f]{24,64}\b/gi, (m) => `${m.slice(0, 6)}…`);
}

function showToast(msg: string, kind: "" | "ok" | "err" = "", ms = 2800) {
	const el = $("toast");
	if (!el) return;
	if (toastTimer) clearTimeout(toastTimer);
	if (!msg) {
		el.className = "toast";
		return;
	}
	el.textContent =
		(kind === "ok" ? "✓ " : kind === "err" ? "✕ " : "") + msg;
	el.className = `toast show ${kind}`;
	if (ms > 0) {
		toastTimer = setTimeout(() => {
			el.className = "toast";
		}, ms);
	}
}

function applyAccent() {
	const accent =
		(state.activeAgent && state.accentByAgent[state.activeAgent]) || "#3b82f6";
	document.documentElement.style.setProperty("--active-accent", accent);
}

function renderStatus() {
	const el = $("statusStrip");
	if (!el) return;
	const neutralBtnEl = $("neutralBtn");
	if (neutralBtnEl) {
		neutralBtnEl.classList.toggle("btn-active", !state.activeAgent);
	}
	if (state.envError && state.agents.length === 0) {
		if (!state.activeAgent && horonState.config.source !== "none") {
			const ver = horonState.localVersion
				? horonState.localVersion.slice(0, 10)
				: "待同步";
			el.innerHTML = `<span class="dot ok"></span><span>⚡ 仅 Horon 模式就绪（rules.db: ${escapeHtml(ver)} · 未连接 VCPDeck）</span>`;
			return;
		}
		el.innerHTML = `<span class="dot err"></span><span>未连上 VCPDeck：${escapeHtml(state.envError)}</span>`;
		return;
	}
	const srv = state.envSummary
		? maskText(state.envSummary.server)
		: "本地缓存";
	const h = state.health;
	const okAll = Boolean(h?.memoryApi && h?.humanTool && h?.oneRingBridge);
	const dotCls = h ? (okAll ? "dot ok" : "dot err") : "dot";
	const healthTxt = h
		? `Memory:${h.memoryApi ? "✓" : "✕"} · HumanTool:${h.humanTool ? "✓" : "✕"} · OneRing:${h.oneRingBridge ? "✓" : "✕"}`
		: "已缓存角色";
	const lc = state.localClient;
	let localBadgeHtml = "";
	if (lc) {
		if (lc.status === "resolved" && lc.client) {
			localBadgeHtml = `<button id="localClientPill" type="button" class="local-pill" title="点击切换或解绑本机 Client (${escapeHtml(lc.source || "")})">💻 ${escapeHtml(maskText(lc.client.name))} (${lc.client.online ? "在线" : "离线"})</button>`;
		} else if (lc.status === "ambiguous") {
			localBadgeHtml = `<button id="localClientPill" type="button" class="local-pill warn" title="${escapeHtml(lc.reason)}">💻 本机待消歧</button>`;
		} else if (lc.status === "unbound") {
			localBadgeHtml = `<button id="localClientPill" type="button" class="local-pill warn" title="${escapeHtml(lc.reason)}">💻 本机未绑定</button>`;
		}
	}
	el.innerHTML = `<span class="${dotCls}"></span><span>${escapeHtml(state.envSummary?.name || "env")} (${escapeHtml(srv)})</span><span>· ${escapeHtml(healthTxt)}</span>${localBadgeHtml}<button id="openConnectBtn" type="button" class="local-pill" style="margin-left:auto;" title="配置 VCPDeck Server 地址与 CLI Token">⚙ 连接</button>`;
	const openConnectBtn = $("openConnectBtn");
	if (openConnectBtn) {
		openConnectBtn.onclick = () => {
			showConnectCard = !showConnectCard;
			activeTab = "mcp";
			renderMain();
		};
	}
	const pill = $("localClientPill");
	if (pill) {
		pill.onclick = () => {
			localPickerOpen = !localPickerOpen;
			renderLocalPicker();
		};
	}
	renderLocalPicker();
}

function renderLocalPicker() {
	const box = $("localPicker");
	if (!box) return;
	const lc = state.localClient;
	if (!localPickerOpen || !lc || lc.availableClients.length === 0) {
		box.classList.remove("show");
		box.innerHTML = "";
		return;
	}
	box.classList.add("show");
	const options = lc.availableClients
		.map((c) => {
			const selected = lc.client?.clientId === c.clientId ? "selected" : "";
			return `<option value="${escapeHtml(c.clientId)}" ${selected}>${escapeHtml(maskText(c.name))} · ${escapeHtml(maskText(c.hostname))} (${c.online ? "在线" : "离线"})</option>`;
		})
		.join("");
	box.innerHTML = `<select id="localClientSelect">${options}</select>
		<button id="bindLocalBtn" type="button" class="btn-primary">绑定本机</button>
		<button id="unbindLocalBtn" type="button">自动探测</button>`;
	const bindBtn = $("bindLocalBtn");
	if (bindBtn) {
		bindBtn.onclick = async () => {
			const sel = $("localClientSelect") as HTMLSelectElement | null;
			const cid = sel?.value || "";
			if (!cid) return;
			await applySelfClientBinding(cid);
		};
	}
	const unbindBtn = $("unbindLocalBtn");
	if (unbindBtn) {
		unbindBtn.onclick = async () => {
			await applySelfClientBinding(null);
		};
	}
}

async function applySelfClientBinding(clientId: string | null) {
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_set_self_client",
			arguments: clientId ? { clientId } : {},
		});
		const sc = (res?.structuredContent ?? {}) as Partial<StudioUiState>;
		if (Array.isArray(sc.agents)) {
			state = { ...state, ...sc };
		}
		localPickerOpen = false;
		renderHeader();
		showToast(
			clientId ? "已更新当前环境的本机 Client 绑定" : "已恢复自动本机探测",
			"ok",
			1800,
		);
	} catch (err) {
		showToast(`绑定失败：${String(err)}`, "err");
	}
}

function renderAgentStrip() {
	const el = $("agentStrip");
	if (!el) return;
	const isHoronOnly = !state.activeAgent;
	const horonReady = horonState.config.source !== "none";
	const horonDot = horonState.loadedOnce
		? `<span class="dot ${horonReady ? "ok" : ""}" title="${horonReady ? "Horon 已启用" : "Horon 未配置 Key"}"></span>`
		: "";
	const horonChip = `<button type="button" class="agent-chip horon-chip ${isHoronOnly ? "active" : ""}" data-agent="" title="不使用任何 VCP 人设，仅启用 Horon 记忆与门禁电路">
        <span class="avatar-circle horon-avatar">⚡</span>
        <span>仅 Horon（无人设）</span>
        ${horonDot}
      </button>`;

	const agentChips =
		state.agents.length === 0
			? '<span style="color:var(--fg-2);font-size:11.5px;white-space:nowrap;">未配置 VCP 角色（可纯用 Horon）</span>'
			: state.agents
					.map((ag) => {
						const isActive = ag.name === state.activeAgent;
						const count = state.topicCounts[ag.name]?.active ?? 0;
						const initial = ag.name.slice(0, 1).toUpperCase();
						return `<button type="button" class="agent-chip ${isActive ? "active" : ""}" data-agent="${escapeHtml(ag.name)}">
        <span class="avatar-circle">${escapeHtml(initial)}</span>
        <span>${escapeHtml(ag.name)}</span>
        ${count > 0 ? `<span style="color:var(--fg-2);font-size:11px;">(${count})</span>` : ""}
      </button>`;
					})
					.join("");

	el.innerHTML = horonChip + agentChips;

	for (const btn of Array.from(el.querySelectorAll<HTMLElement>("[data-agent]"))) {
		btn.onclick = () => {
			const target = btn.dataset.agent ?? "";
			void activateAgent(target);
		};
	}
}

function renderMain() {
	const root = $("mainContent");
	if (!root) return;
	if (activeTab === "profile") {
		renderProfileTab(root);
		return;
	}
	if (activeTab === "horon") {
		renderHoronTab(root);
		return;
	}
	if (activeTab === "mcp") {
		renderMcpBridgeTab(root);
		return;
	}
	if (activeTab === "tcr") {
		renderTcrTab(root);
		return;
	}
	renderTopicsTab(root);
}

async function loadMcpBridgeState(probe = false) {
	if (probe) mcpBridgeState.probing = true;
	else mcpBridgeState.loading = true;
	mcpBridgeState.error = "";
	if (activeTab === "mcp") renderMain();
	try {
		const res = await Promise.race([
			app.callServerTool({
				name: "vcpdeck_studio_get_state",
				arguments: { skipHealth: true, mcpBridgeAction: probe ? "probe" : "get" },
			}),
			new Promise<never>((_, reject) =>
				setTimeout(() => reject(new Error("请求超时（8s），请重试或重启窗口")), 8000),
			),
		]);
		const parsed = parseMcpBridgeResponse(res);
		if (parsed) {
			mcpBridgeState.data = parsed;
			mcpBridgeState.loadedOnce = true;
			mcpBridgeState.error = "";
			if (probe) showToast("已完成 MCP 集成端点探测", "ok", 1800);
		} else {
			const rawText = (
				res as { content?: Array<{ text?: string }>; isError?: boolean }
			)?.content?.[0]?.text;
			mcpBridgeState.error = rawText
				? `返回格式异常：${rawText.slice(0, 160)}`
				: "服务端未返回 MCP 集成状态（请重启 Antigravity 使新版插件进程生效）";
		}
	} catch (err) {
		mcpBridgeState.error = String(err);
		showToast(`读取 MCP 集成状态失败：${String(err)}`, "err");
	} finally {
		mcpBridgeState.loading = false;
		mcpBridgeState.probing = false;
		if (activeTab === "mcp") renderMain();
	}
}

async function saveMcpBridgeConfig(patch: {
	mcpGatewayEnabled?: boolean;
	mcpGatewayProfile?: string;
	pfLocalEnabled?: boolean;
}) {
	mcpBridgeState.saving = true;
	if (activeTab === "mcp") renderMain();
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_get_state",
			arguments: { skipHealth: true, mcpBridgeAction: "save", mcpBridgeConfig: patch },
		});
		const parsed = parseMcpBridgeResponse(res);
		if (parsed) {
			mcpBridgeState.data = parsed;
			mcpBridgeState.loadedOnce = true;
			mcpBridgeState.error = "";
		}
		showToast(
			"已保存并通知宿主刷新工具列表（若宿主缓存旧列表，重连 MCP 或重启窗口即可生效）",
			"ok",
			3800,
		);
	} catch (err) {
		showToast(`保存 MCP 集成配置失败：${String(err)}`, "err");
	} finally {
		mcpBridgeState.saving = false;
		if (activeTab === "mcp") renderMain();
	}
}

function renderMcpBridgeTab(root: HTMLElement) {
	const d = mcpBridgeState.data ?? state.mcpBridge ?? null;
	if (!d) {
		root.innerHTML = `<div class="card">
      <div class="card-head">
        <span class="card-title">MCP 集成</span>
        <button id="mcpRetryBtn" type="button" ${mcpBridgeState.loading ? "disabled" : ""}>${
					mcpBridgeState.loading ? "加载中…" : "↻ 重新加载"
				}</button>
      </div>
      <div style="color:${mcpBridgeState.error ? "var(--err)" : "var(--fg-2)"};font-size:12px;">${escapeHtml(
				mcpBridgeState.error ||
					(mcpBridgeState.loading
						? "正在加载 MCP 集成状态…"
						: "尚未获取到 MCP 集成状态，请点击右上角重新加载。"),
			)}</div>
    </div>`;
		const retryBtn = $("mcpRetryBtn");
		if (retryBtn) retryBtn.onclick = () => void loadMcpBridgeState(false);
		return;
	}

	const dupList = [
		...(d.mcpGatewayEnabled ? d.conflicts.duplicateGatewayServers : []),
		...(d.pfLocalEnabled ? d.conflicts.duplicatePfServers : []),
	];
	const conflictHtml =
		dupList.length > 0
			? `<div class="warn-banner">
        <strong>⚠ 检测到全局 mcp_config.json 存在重复配置</strong>
        <div>重复条目：<code>${escapeHtml(dupList.join(", "))}</code></div>
        <div style="color:var(--fg-2);">建议从 <code>${escapeHtml(d.conflicts.configPath)}</code> 中移除上述条目，避免同名工具重复加载。</div>
      </div>`
			: "";

	const gwBadge = !d.mcpGatewayEnabled
		? `<span class="tag">已关闭</span>`
		: d.gatewayProbe
			? d.gatewayProbe.ok
				? `<span class="tag ok">在线 · ${d.gatewayProbe.toolCount} 工具</span>`
				: `<span class="tag err">离线/异常</span>`
			: `<span class="tag ok">已开启</span>`;

	const pfBadge = !d.pfLocalEnabled
		? `<span class="tag">已关闭</span>`
		: d.pfProbe
			? d.pfProbe.ok
				? `<span class="tag ok">在线 · ${d.pfToolCount} 工具</span>`
				: `<span class="tag err">未连接</span>`
			: d.pfEndpoint.hasToken
				? `<span class="tag ok">已开启 · ${d.pfToolCount} 工具</span>`
				: `<span class="tag warn">缺少本机 Token</span>`;

	const syncVer = state.configSync?.syncedConfigVersion ?? 0;
	const autoSync = state.configSync?.autoSyncConfig !== false;
	const syncCardHtml = `
    <div class="card">
      <div class="card-head">
        <span class="card-title">☁ 云端插件配置中心</span>
        <span class="tag ok">已同步 v${syncVer}</span>
      </div>
      <div class="switch-row">
        <label for="autoSyncConfigToggle">
          <input id="autoSyncConfigToggle" type="checkbox" ${autoSync ? "checked" : ""} />
          启动与刷新时自动从 VCPDeck Server 拉取配置
        </label>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button id="configPullBtn" type="button" class="btn-primary">↻ 从云端拉取</button>
        <button id="configPushBtn" type="button">↑ 推送本机到云端</button>
        <button id="toggleConnectCardBtn" type="button">${showConnectCard ? "收起连接设置" : "修改 Server / Token"}</button>
      </div>
      ${
				showConnectCard || !state.envSummary
					? `<div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;padding-top:6px;border-top:1px solid var(--border);">
            <input id="connectServerUrlInput" type="text" value="${escapeHtml(state.envSummary?.server || "")}" placeholder="Server URL（如 https://vcpdeck.example.com）" />
            <input id="connectTokenInput" type="password" placeholder="CLI Bearer Token（vcp_...）" />
            <button id="connectSavePullBtn" type="button" class="btn-primary">保存连接并自动拉取全套配置</button>
          </div>`
					: ""
			}
    </div>
  `;

	root.innerHTML = `
    ${conflictHtml}
    ${syncCardHtml}
    <div class="card">
      <div class="card-head">
        <span class="card-title">内嵌 MCP 能力统一开关</span>
        <button id="mcpProbeBtn" type="button" ${mcpBridgeState.probing ? "disabled" : ""}>${
					mcpBridgeState.probing ? "探测中…" : "↻ 探测连通"
				}</button>
      </div>
      <div style="color:var(--fg-2);font-size:11.5px;">
        由 <code>vcpdeck-studio</code> 自动复用本机 VCPDeck 环境凭据统一桥接，无需单独维护全局 <code>mcp_config.json</code>。
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <span class="card-title">🌐 VCPDeck MCP 网关</span>
        ${gwBadge}
      </div>
      <div class="switch-row">
        <label for="mcpGatewayToggle">
          <input id="mcpGatewayToggle" type="checkbox" ${d.mcpGatewayEnabled ? "checked" : ""} ${
						mcpBridgeState.saving ? "disabled" : ""
					} />
          启用网关工具（mcp_list_catalog / mcp_search_tools / mcp_describe_tools / mcp_call_tool）
        </label>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <span style="font-size:11.5px;color:var(--fg-2);white-space:nowrap;">Profile：</span>
        <input id="mcpGatewayProfileInput" type="text" value="${escapeHtml(d.mcpGatewayProfile)}" placeholder="default" />
        <button id="mcpGatewayProfileSaveBtn" type="button" class="btn-primary" style="white-space:nowrap;" ${
					mcpBridgeState.saving ? "disabled" : ""
				}>保存</button>
      </div>
      ${
				d.gatewayProbe && !d.gatewayProbe.ok && d.mcpGatewayEnabled
					? `<div style="color:var(--err);font-size:11.5px;">探测失败：${escapeHtml(d.gatewayProbe.error || "未知错误")}</div>`
					: ""
			}
    </div>

    <div class="card">
      <div class="card-head">
        <span class="card-title">🛠 ProjectForge 本机工具 (pf_*)</span>
        ${pfBadge}
      </div>
      <div class="switch-row">
        <label for="pfLocalToggle">
          <input id="pfLocalToggle" type="checkbox" ${d.pfLocalEnabled ? "checked" : ""} ${
						mcpBridgeState.saving ? "disabled" : ""
					} />
          启用本机直连 ProjectForge（${d.pfToolCount} 个 pf_* 工具 + 开发指南）
        </label>
      </div>
      <div class="tag-row">
        <span class="tag">端点：${escapeHtml(d.pfEndpoint.baseUrl)}</span>
        <span class="tag">来源：${escapeHtml(d.pfEndpoint.source)}</span>
        <span class="tag ${d.pfEndpoint.hasToken ? "ok" : "warn"}">${
					d.pfEndpoint.hasToken ? "Token 已就绪" : "未检测到 Token"
				}</span>
      </div>
      ${
				d.pfProbe && !d.pfProbe.ok && d.pfLocalEnabled
					? `<div style="color:var(--err);font-size:11.5px;">探测失败：${escapeHtml(d.pfProbe.error || "本机 Client 未启动或未开启 ProjectForge")}</div>`
					: ""
			}
    </div>
  `;

	const probeBtn = $("mcpProbeBtn");
	if (probeBtn) probeBtn.onclick = () => void loadMcpBridgeState(true);

	const gwToggle = $("mcpGatewayToggle") as HTMLInputElement | null;
	if (gwToggle) {
		gwToggle.onchange = () =>
			void saveMcpBridgeConfig({ mcpGatewayEnabled: gwToggle.checked });
	}

	const pfToggle = $("pfLocalToggle") as HTMLInputElement | null;
	if (pfToggle) {
		pfToggle.onchange = () =>
			void saveMcpBridgeConfig({ pfLocalEnabled: pfToggle.checked });
	}

	const profileSaveBtn = $("mcpGatewayProfileSaveBtn");
	if (profileSaveBtn) {
		profileSaveBtn.onclick = () => {
			const input = $("mcpGatewayProfileInput") as HTMLInputElement | null;
			const nextProfile = input?.value.trim() || "default";
			void saveMcpBridgeConfig({ mcpGatewayProfile: nextProfile });
		};
	}

	const autoSyncToggle = $("autoSyncConfigToggle") as HTMLInputElement | null;
	if (autoSyncToggle) {
		autoSyncToggle.onchange = async () => {
			try {
				const res = await app.callServerTool({
					name: "vcpdeck_studio_get_state",
					arguments: {
						skipHealth: true,
						configAction: "setAutoSync",
						autoSyncConfig: autoSyncToggle.checked,
					},
				});
				if (res?.structuredContent) {
					state = { ...state, ...(res.structuredContent as Partial<StudioUiState>) };
				}
				showToast(
					autoSyncToggle.checked ? "已开启自动拉取云端配置" : "已关闭自动拉取",
					"ok",
				);
			} catch (err) {
				showToast(`保存失败：${String(err)}`, "err");
			}
		};
	}

	const configPullBtn = $("configPullBtn");
	if (configPullBtn) {
		configPullBtn.onclick = async () => {
			showToast("正在从云端拉取配置…", "", 1500);
			try {
				const res = await app.callServerTool({
					name: "vcpdeck_studio_get_state",
					arguments: { skipHealth: true, configAction: "pull" },
				});
				const sc = (res?.structuredContent ?? {}) as Partial<StudioUiState> & {
					lastSyncResult?: { configVersion?: number };
				};
				state = { ...state, ...sc };
				mcpBridgeState.data = (sc.mcpBridge as McpBridgeUiSnapshot) ?? null;
				renderAll();
				showToast(
					`已拉取云端配置（v${sc.lastSyncResult?.configVersion ?? 0}）`,
					"ok",
				);
			} catch (err) {
				showToast(`拉取失败：${String(err)}`, "err");
			}
		};
	}

	const configPushBtn = $("configPushBtn");
	if (configPushBtn) {
		configPushBtn.onclick = async () => {
			showToast("正在推送本机配置至云端…", "", 1500);
			try {
				const res = await app.callServerTool({
					name: "vcpdeck_studio_get_state",
					arguments: { skipHealth: true, configAction: "push" },
				});
				const sc = (res?.structuredContent ?? {}) as Partial<StudioUiState> & {
					pushedConfig?: { configVersion?: number };
				};
				state = { ...state, ...sc };
				renderAll();
				showToast(
					`已推送本机配置到云端（v${sc.pushedConfig?.configVersion ?? "?"}）`,
					"ok",
				);
			} catch (err) {
				showToast(`推送失败：${String(err)}`, "err");
			}
		};
	}

	const toggleConnectBtn = $("toggleConnectCardBtn");
	if (toggleConnectBtn) {
		toggleConnectBtn.onclick = () => {
			showConnectCard = !showConnectCard;
			renderMain();
		};
	}

	const connectSaveBtn = $("connectSavePullBtn");
	if (connectSaveBtn) {
		connectSaveBtn.onclick = async () => {
			const urlEl = $("connectServerUrlInput") as HTMLInputElement | null;
			const tokEl = $("connectTokenInput") as HTMLInputElement | null;
			const connectServerUrl = urlEl?.value.trim() || "";
			const connectToken = tokEl?.value.trim() || "";
			if (!connectServerUrl || !connectToken) {
				showToast("请填写 Server URL 和 CLI Token", "err");
				return;
			}
			showToast("正在保存连接并自动拉取配置…", "", 2000);
			try {
				const res = await app.callServerTool({
					name: "vcpdeck_studio_get_state",
					arguments: {
						skipHealth: true,
						configAction: "connect",
						connectServerUrl,
						connectToken,
					},
				});
				const sc = (res?.structuredContent ?? {}) as Partial<StudioUiState> & {
					lastSyncResult?: { configVersion?: number };
				};
				state = { ...state, ...sc };
				mcpBridgeState.data = (sc.mcpBridge as McpBridgeUiSnapshot) ?? null;
				showConnectCard = false;
				renderAll();
				showToast(
					`已连接并同步配置（v${sc.lastSyncResult?.configVersion ?? 0}）`,
					"ok",
				);
			} catch (err) {
				showToast(`连接失败：${String(err)}`, "err");
			}
		};
	}
}

function renderTopicsTab(root: HTMLElement) {
	const cats = state.topicCategories;
	const catMap = new Map(cats.map((c) => [c.id, c]));

	const horonEnabled = horonState.config.source !== "none";
	const horonVer = horonState.localVersion
		? horonState.localVersion.slice(0, 12)
		: "未同步";
	const oneRingHtml = !state.activeAgent
		? `<div class="card">
        <div class="card-head">
          <span class="card-title">⚡ 仅 Horon 模式（不使用 VCP 人设）</span>
          <button id="gotoHoronTabBtn" type="button" class="btn-primary">管理 Horon 电路</button>
        </div>
        <div class="tag-row">
          <span class="tag ${horonEnabled ? "ok" : "warn"}">${horonEnabled ? "Horon 已启用" : "Horon 未配置 Key"}</span>
          <span class="tag ${horonState.dbExists ? "ok" : ""}">rules.db: ${escapeHtml(horonVer)}</span>
          <span class="tag">概念 ${horonState.counts.concepts}</span>
          <span class="tag">Guard ${horonState.counts.guards}</span>
        </div>
        <div style="color:var(--fg-2);font-size:11.5px;">新对话不注入任何 VCP 角色人设与 OneRing，Horon 记忆（含自身 boot）与门禁电路全量生效；点击上方头像可随时切回 VCP 角色。</div>
      </div>`
		: `<div class="card">
        <div class="card-head">
          <span class="card-title">OneRing 跨端流水 · ${escapeHtml(state.activeAgent)}</span>
          <div class="actions">
            <button id="reloadRingBtn" type="button">刷新</button>
            <button id="toggleRingBtn" type="button">${oneRingState.collapsed ? "展开" : "收起"}</button>
          </div>
        </div>
        ${
					oneRingState.collapsed
						? ""
						: oneRingState.loading
							? '<div style="color:var(--fg-2);">读取中…</div>'
							: !oneRingState.available
								? `<div style="color:var(--warn);">${escapeHtml(oneRingState.error || "暂不可用")}</div>`
								: `${oneRingState.memo ? `<div class="msg-item"><strong>Memo：</strong>${escapeHtml(maskText(oneRingState.memo))}</div>` : ""}
                   ${
											oneRingState.messages.length === 0
												? '<div style="color:var(--fg-2);">暂无近期跨端流水</div>'
												: oneRingState.messages
														.slice(0, 6)
														.map(
															(m) => `<div class="msg-item">
                          <div style="color:var(--fg-2);font-size:11px;">${escapeHtml(m.sender)} @${escapeHtml(m.source)} · ${escapeHtml(m.timestamp)}</div>
                          <div>${escapeHtml(maskText(m.content))}</div>
                        </div>`,
														)
														.join("")
										}`
				}
      </div>`;

	const filtered = state.topics.filter((t) => {
		if (topicCat !== "all" && t.categoryId !== topicCat) return false;
		if (topicSearch) {
			const q = topicSearch.toLowerCase();
			return (
				t.title.toLowerCase().includes(q) || t.note.toLowerCase().includes(q)
			);
		}
		return true;
	});

	const topicsHtml = `<div class="card">
    <div class="card-head">
      <span class="card-title">本地话题台账 (${filtered.length})</span>
      ${state.activeAgent ? '<button id="newTopicBtn" class="btn-primary" type="button">+ 新话题</button>' : ""}
    </div>
    <div style="display:flex;gap:6px;">
      <input id="topicSearchInput" type="search" placeholder="搜索标题或备注…" value="${escapeHtml(topicSearch)}" />
      <select id="topicCatSelect" style="width:120px;flex-shrink:0;">
        <option value="all" ${topicCat === "all" ? "selected" : ""}>全部分类</option>
        ${cats.map((c) => `<option value="${escapeHtml(c.id)}" ${topicCat === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
      </select>
    </div>
    ${
			filtered.length === 0
				? '<div style="color:var(--fg-2);">暂无记录；新建或激活角色对话后 Hook 会自动登记。</div>'
				: filtered
						.map((t) => {
							const cat = t.categoryId ? catMap.get(t.categoryId) : null;
							return `<div class="topic-item">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span class="topic-title">${cat ? `<span class="cat-dot" style="background:${escapeHtml(cat.color)};margin-right:4px;"></span>` : ""}${escapeHtml(t.title)}</span>
            <span class="tag">${t.leftSynced ? "左栏✓" : "待同步"}</span>
          </div>
          ${t.note ? `<div style="color:var(--fg-2);font-size:11.5px;">${escapeHtml(t.note)}</div>` : ""}
          <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
            <button type="button" data-pin="${escapeHtml(t.id)}">${t.pinned ? "取消置顶" : "置顶"}</button>
            <button type="button" data-del="${escapeHtml(t.id)}">删除</button>
          </div>
        </div>`;
						})
						.join("")
		}
  </div>`;

	root.innerHTML = oneRingHtml + topicsHtml;

	const gotoHoronBtn = $("gotoHoronTabBtn");
	if (gotoHoronBtn) {
		gotoHoronBtn.onclick = () => switchTab("horon");
	}
	const reloadRing = $("reloadRingBtn");
	if (reloadRing) reloadRing.onclick = () => void loadOneRing(true);
	const toggleRing = $("toggleRingBtn");
	if (toggleRing) {
		toggleRing.onclick = () => {
			oneRingState.collapsed = !oneRingState.collapsed;
			renderMain();
		};
	}
	const searchInp = $("topicSearchInput") as HTMLInputElement | null;
	if (searchInp) {
		searchInp.oninput = () => {
			topicSearch = searchInp.value;
			renderMain();
		};
	}
	const catSel = $("topicCatSelect") as HTMLSelectElement | null;
	if (catSel) {
		catSel.onchange = () => {
			topicCat = catSel.value;
			renderMain();
		};
	}
	const newTopicBtn = $("newTopicBtn");
	if (newTopicBtn) {
		newTopicBtn.onclick = async () => {
			try {
				const res = await app.callServerTool({
					name: "vcpdeck_studio_create_topic",
					arguments: { agentName: state.activeAgent },
				});
				if (res?.isError) {
					showToast(res.content?.[0]?.text || "创建失败", "err");
					return;
				}
				await refreshState();
				showToast("已新建话题", "ok");
			} catch (err) {
				showToast(String(err), "err");
			}
		};
	}
	for (const b of Array.from(root.querySelectorAll<HTMLElement>("[data-pin]"))) {
		b.onclick = async () => {
			const id = b.dataset.pin || "";
			const cur = state.topics.find((x) => x.id === id);
			await app.callServerTool({
				name: "vcpdeck_studio_update_topic",
				arguments: { conversationId: id, pinned: !cur?.pinned },
			});
			await refreshState();
		};
	}
	for (const b of Array.from(root.querySelectorAll<HTMLElement>("[data-del]"))) {
		b.onclick = async () => {
			const id = b.dataset.del || "";
			try {
				await app.callServerTool({
					name: "vcpdeck_studio_delete_topic",
					arguments: { conversationId: id },
				});
				await refreshState();
			} catch (err) {
				showToast(String(err), "err");
			}
		};
	}
}

function renderProfileTab(root: HTMLElement) {
	const userNameCard = `<div class="card">
    <div class="card-head">
      <span class="card-title">我的称呼（用于人设称谓与 OneRing）</span>
    </div>
    <div style="display:flex;gap:6px;align-items:center;">
      <input id="defaultUserNameInput" type="text" value="${escapeHtml(state.defaultUserName || "User")}" placeholder="例如：主人 / 你的名字" />
      <button id="saveUserNameBtn" class="btn-primary" type="button" style="white-space:nowrap;">保存</button>
    </div>
    <div style="font-size:11px;color:var(--fg-2);">保存在本机 settings.json，新开对话和 OneRing 同步自动生效。</div>
  </div>`;

	const ag = state.agents.find((a) => a.name === state.activeAgent);
	if (!ag) {
		root.innerHTML =
			userNameCard +
			'<div class="card"><div style="color:var(--fg-2);">当前为「仅 Horon（无人设）」模式，未使用任何 VCP 角色人设；点击上方角色头像即可查看或启用对应 VCP 角色。</div></div>';
		bindUserNameSave();
		return;
	}
	root.innerHTML =
		userNameCard +
		`<div class="card">
    <div class="card-head">
      <span class="card-title">${escapeHtml(ag.name)} (maid: ${escapeHtml(ag.maid)})</span>
      <button id="editInWebBtn" type="button">去 VCPDeck 修改</button>
    </div>
    <div class="tag-row">
      <span class="tag">k=${ag.defaultK}</span>
      <span class="tag">${ag.defaultAssociate ? "图谱联想开" : "仅直击"}</span>
      <span class="tag ${ag.metaThinkingEnabled ? "ok" : ""}">MetaThinking:${ag.metaThinkingEnabled ? (ag.metaThinkingPool || "默认星池") : "关"}</span>
      <span class="tag ${ag.autoDiaryEnabled ? "ok" : "warn"}">允许写日记:${ag.autoDiaryEnabled ? "开" : "关"}</span>
      <span class="tag">OneRing:${ag.oneRingEnabled ? `开(${ag.oneRingReadLimit})` : "关"}</span>
      <span class="tag">A2A同步:${ag.autoSyncA2aTask ? "开" : "关"}</span>
    </div>
    <div style="font-size:11.5px;color:var(--fg-2);"><strong>绑定日记本：</strong>${escapeHtml(ag.diaries.join("、") || "无")}</div>
    <div style="font-size:11.5px;color:var(--fg-2);"><strong>CoreTags：</strong>${escapeHtml(ag.coreTags.join("、") || "未设置")}</div>
    <div style="font-weight:600;margin-top:4px;">人设提示词（${ag.personaText ? `${ag.personaText.length} 字` : "未设置"}）</div>
    <pre class="persona-box">${escapeHtml(ag.personaText || "尚未导入人设提示词，可前往 VCPDeck /settings/vcp-bridge 导入或编辑。")}</pre>
  </div>`;

	bindUserNameSave();
	const editBtn = $("editInWebBtn");
	if (editBtn) {
		editBtn.onclick = () => openVcpDeckSettings();
	}
}

function bindUserNameSave() {
	const saveBtn = $("saveUserNameBtn");
	const inputEl = $("defaultUserNameInput") as HTMLInputElement | null;
	if (!saveBtn || !inputEl) return;
	saveBtn.onclick = async () => {
		const nextName = inputEl.value.trim();
		if (!nextName) {
			showToast("称呼不能为空", "err");
			return;
		}
		try {
			const res = await app.callServerTool({
				name: "vcpdeck_studio_get_state",
				arguments: { skipHealth: true, setDefaultUserName: nextName },
			});
			const sc = res?.structuredContent as StudioUiState | undefined;
			if (sc && Array.isArray(sc.agents)) {
				state = sc;
				renderAll();
			}
			showToast(`已将称呼保存为「${nextName}」`, "ok", 2000);
		} catch (err) {
			showToast(`保存失败：${String(err)}`, "err");
		}
	};
}

function renderHoronTab(root: HTMLElement) {
	const cfg = horonState.config;
	const verShort = horonState.localVersion
		? horonState.localVersion.slice(0, 12)
		: "未同步";
	const sourceLabel =
		cfg.source === "env"
			? "环境变量覆盖"
			: cfg.source === "file"
				? "本地凭据文件"
				: "未启用";

	root.innerHTML = `<div class="card">
    <div class="card-head">
      <span class="card-title">Horon 云端记忆与门禁电路</span>
      <div class="actions">
        <button id="horonStarterBtn" type="button" ${cfg.source === "none" || !cfg.hasRemoteKey || horonState.installingStarter ? "disabled" : ""} title="幂等装配「说了记住但没调用写入工具」自检反射电路">${horonState.installingStarter ? "装配中…" : "⚡ 种子电路"}</button>
        <button id="horonSyncBtn" type="button" ${cfg.source === "none" || horonState.syncing ? "disabled" : ""}>${horonState.syncing ? "同步中…" : "↻ 同步规则库"}</button>
        <button id="horonReloadBtn" type="button">刷新</button>
      </div>
    </div>
    <div class="tag-row">
      <span class="tag ${cfg.source !== "none" ? "ok" : "warn"}">${escapeHtml(sourceLabel)}</span>
      <span class="tag ${horonState.dbExists ? "ok" : "warn"}">rules.db: ${escapeHtml(verShort)}</span>
      <span class="tag ${horonState.loginCached ? (horonState.loginCacheStale ? "warn" : "ok") : ""}">开局缓存: ${horonState.loginCached ? (horonState.loginCacheStale ? "待刷新" : "就绪") : "暂无"}</span>
      <span class="tag">概念 ${horonState.counts.concepts}</span>
      <span class="tag">Sensor ${horonState.counts.sensors}</span>
      <span class="tag">Guard ${horonState.counts.guards}</span>
    </div>
    ${horonState.error ? `<div style="color:var(--err);font-size:11.5px;">${escapeHtml(horonState.error)}</div>` : ""}
    <label style="display:flex;align-items:center;gap:6px;font-size:12px;">
      <input id="horonEnabledInput" type="checkbox" style="width:auto;" ${cfg.enabled ? "checked" : ""} />
      <span>启用内嵌 Horon 云端同步与本地门禁</span>
    </label>
    <div style="display:flex;flex-direction:column;gap:5px;">
      <label style="font-size:11.5px;color:var(--fg-2);">云端地址 (Remote URL)${demoMaskMode ? " (脱敏模式下锁定)" : ""}
        <input id="horonUrlInput" type="text" value="${escapeHtml(maskText(cfg.remoteUrl))}" placeholder="https://aisoulkeeper.com" ${demoMaskMode ? "disabled" : ""} />
      </label>
      <label style="font-size:11.5px;color:var(--fg-2);">Remote Key ${cfg.hasRemoteKey ? `(已配置: ${escapeHtml(cfg.remoteKeyMasked)}，留空保持不变)` : "(未配置)"}
        <input id="horonKeyInput" type="password" value="" placeholder="${cfg.hasRemoteKey ? "留空保持现有 Key" : "输入 HORON_REMOTE_KEY"}" />
      </label>
      <label style="font-size:11.5px;color:var(--fg-2);">VCP 人设冲突策略 (bootPolicy)
        <select id="horonPolicySelect">
          <option value="skip-persona-tagged" ${cfg.bootPolicy === "skip-persona-tagged" ? "selected" : ""}>双脑互补（推荐）：保留 Horon boot 与近期把手，仅跳过 persona 标签</option>
          <option value="circuit-only" ${cfg.bootPolicy === "circuit-only" ? "selected" : ""}>仅电路门禁：关闭开局 boot / recent 工作记忆注入，仅保留门禁</option>
          <option value="full" ${cfg.bootPolicy === "full" ? "selected" : ""}>全量加载 Horon boot</option>
        </select>
      </label>
      <details style="margin-top:4px;font-size:11.5px;color:var(--fg-2);">
        <summary style="cursor:pointer;">可选：Jev 语义复筛配置 ${cfg.hasJevApiKey ? `(已配置: ${escapeHtml(cfg.jevApiKeyMasked || "***")})` : "(未配置，按正则降级)"}</summary>
        <div style="display:flex;flex-direction:column;gap:5px;margin-top:6px;">
          <label>Jev Base URL${demoMaskMode ? " (脱敏模式下锁定)" : ""}
            <input id="horonJevUrlInput" type="text" value="${escapeHtml(maskText(cfg.jevBaseUrl || "https://openrouter.ai/api/alpha"))}" placeholder="https://openrouter.ai/api/alpha" ${demoMaskMode ? "disabled" : ""} />
          </label>
          <label>Jev Model
            <input id="horonJevModelInput" type="text" value="${escapeHtml(cfg.jevModel || "perplexity/pplx-decider-v1.2")}" placeholder="perplexity/pplx-decider-v1.2" />
          </label>
          <label>Jev API Key ${cfg.hasJevApiKey ? `(已配置: ${escapeHtml(cfg.jevApiKeyMasked || "***")})` : "(未配置)"}
            <input id="horonJevKeyInput" type="password" value="" placeholder="${cfg.hasJevApiKey ? "留空保持现有 Key" : "输入 OpenRouter / Jev API Key"}" />
          </label>
          ${cfg.hasJevApiKey ? '<div style="display:flex;justify-content:flex-end;"><button id="horonClearJevKeyBtn" type="button">清空 Jev Key</button></div>' : ""}
        </div>
      </details>
    </div>
    <div class="actions" style="justify-content:flex-end;">
      ${cfg.hasRemoteKey ? '<button id="horonClearKeyBtn" type="button">清空 Key</button>' : ""}
      <button id="horonSaveBtn" class="btn-primary" type="button" ${horonState.saving ? "disabled" : ""}>${horonState.saving ? "保存中…" : "保存配置"}</button>
    </div>
  </div>
  <div class="card">
    <div class="card-head">
      <span class="card-title">门禁守卫实况 (${horonState.guards.length})</span>
      <span style="font-size:11px;color:var(--fg-2);">会话: ${escapeHtml(horonState.sessionId || "devonly")} · 活跃传感器: ${horonState.activeSensors.length}</span>
    </div>
    ${
			horonState.guards.length === 0
				? '<div style="color:var(--fg-2);">本地 rules.db 暂无 tool_guards 规则。</div>'
				: horonState.guards
						.map(
							(g) => `<div class="msg-item" style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <div>
            <div><strong>${escapeHtml(g.name)}</strong> (#${g.id})</div>
            <div style="color:var(--fg-2);font-size:11px;">tool: ${escapeHtml(g.tool)}${g.argsPattern ? ` · args: ${escapeHtml(g.argsPattern)}` : ""}</div>
          </div>
          <span class="tag ${g.active ? "ok" : "warn"}">${g.active ? "PASS" : "BLOCKED"}</span>
        </div>`,
						)
						.join("")
		}
  </div>
  <div class="card">
    <div class="card-head">
      <span class="card-title">本地审计队列 (${horonState.recentAudit.length})</span>
    </div>
    ${
			horonState.recentAudit.length === 0
				? '<div style="color:var(--fg-2);">暂无本地待上报审计记录。</div>'
				: horonState.recentAudit
						.slice(0, 10)
						.map(
							(a) => `<div class="msg-item">
          <div style="display:flex;justify-content:space-between;gap:6px;">
            <strong>${escapeHtml(a.command)}</strong>
            <span style="color:var(--fg-2);font-size:11px;">${escapeHtml(a.timestamp)}</span>
          </div>
          <div style="color:var(--fg-2);font-size:11px;">${escapeHtml(a.conceptName || "-")}${a.subAction ? ` · ${escapeHtml(a.subAction)}` : ""}</div>
        </div>`,
						)
						.join("")
		}
  </div>`;

	const reloadBtn = $("horonReloadBtn");
	if (reloadBtn) reloadBtn.onclick = () => void loadHoronState();
	const starterBtn = $("horonStarterBtn");
	if (starterBtn) starterBtn.onclick = () => void installHoronStarterFromUi();
	const syncBtn = $("horonSyncBtn");
	if (syncBtn) syncBtn.onclick = () => void syncHoronRulesFromUi();
	const saveBtn = $("horonSaveBtn");
	if (saveBtn) saveBtn.onclick = () => void saveHoronConfigFromUi({});
	const clearKeyBtn = $("horonClearKeyBtn");
	if (clearKeyBtn)
		clearKeyBtn.onclick = () => void saveHoronConfigFromUi({ clearRemoteKey: true });
	const clearJevKeyBtn = $("horonClearJevKeyBtn");
	if (clearJevKeyBtn)
		clearJevKeyBtn.onclick = () => void saveHoronConfigFromUi({ clearJevKey: true });
}

async function loadHoronState() {
	horonState.loading = true;
	horonState.error = "";
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_get_state",
			arguments: { skipHealth: true, horonAction: "get" },
		});
		const sc = (res?.structuredContent ?? {}) as Partial<HoronUiState>;
		if (sc.config) {
			horonState = {
				...horonState,
				...sc,
				loading: false,
				loadedOnce: true,
				error: "",
			};
		}
	} catch (err) {
		horonState.error = String(err);
	} finally {
		horonState.loading = false;
	}
	if (activeTab === "horon") renderMain();
	else {
		renderStatus();
		renderAgentStrip();
		if (!state.activeAgent && activeTab === "topics") renderMain();
	}
}

async function saveHoronConfigFromUi(opts: {
	clearRemoteKey?: boolean;
	clearJevKey?: boolean;
}) {
	const enabledEl = $("horonEnabledInput") as HTMLInputElement | null;
	const urlEl = $("horonUrlInput") as HTMLInputElement | null;
	const keyEl = $("horonKeyInput") as HTMLInputElement | null;
	const policyEl = $("horonPolicySelect") as HTMLSelectElement | null;
	const jevUrlEl = $("horonJevUrlInput") as HTMLInputElement | null;
	const jevModelEl = $("horonJevModelInput") as HTMLInputElement | null;
	const jevKeyEl = $("horonJevKeyInput") as HTMLInputElement | null;

	horonState.saving = true;
	renderMain();
	try {
		const args: Record<string, unknown> = {
			enabled: Boolean(enabledEl?.checked),
			bootPolicy: policyEl?.value || "skip-persona-tagged",
		};
		// 脱敏模式下绝不把占位符写入真实配置
		const rawUrl = (urlEl?.value || "").trim();
		if (!demoMaskMode && rawUrl && !rawUrl.includes("<vcpdeck-host>")) {
			args.remoteUrl = rawUrl;
		}
		if (opts.clearRemoteKey) {
			args.clearRemoteKey = true;
		} else if (keyEl?.value?.trim()) {
			args.remoteKey = keyEl.value.trim();
		}

		const rawJevUrl = (jevUrlEl?.value || "").trim();
		if (!demoMaskMode && !rawJevUrl.includes("<vcpdeck-host>")) {
			args.jevBaseUrl = rawJevUrl;
		}
		const rawJevModel = (jevModelEl?.value || "").trim();
		args.jevModel = rawJevModel;
		if (opts.clearJevKey) {
			args.clearJevApiKey = true;
		} else if (jevKeyEl?.value?.trim()) {
			args.jevApiKey = jevKeyEl.value.trim();
		}

		const res = await app.callServerTool({
			name: "vcpdeck_studio_get_state",
			arguments: {
				skipHealth: true,
				horonAction: "save",
				horonConfig: args,
			},
		});
		const sc = (res?.structuredContent ?? {}) as Partial<HoronUiState>;
		if (sc.config) {
			horonState = { ...horonState, ...sc, saving: false, loadedOnce: true };
		}
		showToast("Horon 配置已保存", "ok", 2000);
	} catch (err) {
		horonState.error = String(err);
		showToast(`保存失败：${String(err)}`, "err");
	} finally {
		horonState.saving = false;
		if (activeTab === "horon") renderMain();
	}
}

async function syncHoronRulesFromUi() {
	horonState.syncing = true;
	horonState.error = "";
	renderMain();
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_get_state",
			arguments: { skipHealth: true, horonAction: "sync" },
		});
		if (res?.isError) {
			const msg =
				Array.isArray(res.content) && res.content[0]?.type === "text"
					? res.content[0].text
					: "同步失败";
			horonState.error = msg;
			showToast(msg, "err");
		} else {
			const sc = (res?.structuredContent ?? {}) as Partial<HoronUiState>;
			if (sc.config) {
				horonState = { ...horonState, ...sc, syncing: false, loadedOnce: true };
			}
			showToast("Horon 规则库同步完成", "ok", 2000);
		}
	} catch (err) {
		horonState.error = String(err);
		showToast(`同步失败：${String(err)}`, "err");
	} finally {
		horonState.syncing = false;
		if (activeTab === "horon") renderMain();
	}
}

async function installHoronStarterFromUi() {
	horonState.installingStarter = true;
	horonState.error = "";
	renderMain();
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_get_state",
			arguments: { skipHealth: true, horonAction: "install-starter" },
		});
		const msg =
			Array.isArray(res?.content) && res.content[0]?.type === "text"
				? res.content[0].text
				: "装配完成";
		if (res?.isError) {
			horonState.error = msg;
			showToast(msg, "err");
		} else {
			const sc = (res?.structuredContent ?? {}) as Partial<HoronUiState>;
			if (sc.config) {
				horonState = {
					...horonState,
					...sc,
					installingStarter: false,
					loadedOnce: true,
				};
			}
			showToast(msg, "ok", 3000);
		}
	} catch (err) {
		horonState.error = String(err);
		showToast(`装配失败：${String(err)}`, "err");
	} finally {
		horonState.installingStarter = false;
		if (activeTab === "horon") renderMain();
	}
}

function renderTcrTab(root: HTMLElement) {
	const header = `<div class="card">
    <div class="card-head">
      <span class="card-title">本地 VCP 工具调用实况 (${tcrState.records.length})</span>
      <button id="reloadTcrBtn" type="button">刷新</button>
    </div>
    ${
			tcrState.records.length === 0
				? '<div style="color:var(--fg-2);">本机尚未记录到 `vcp_*` 主动调用。</div>'
				: tcrState.records
						.map((r) => {
							const open = expandedTcr.has(r.id);
							return `<div class="msg-item" style="display:flex;flex-direction:column;gap:4px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <span><strong>${escapeHtml(r.toolName)}</strong> · ${escapeHtml(r.command)} (${escapeHtml(r.agentName)})</span>
            <span class="tag ${r.status === "success" ? "ok" : "warn"}">${r.status} · ${r.durationMs}ms</span>
          </div>
          <div style="color:var(--fg-2);">${escapeHtml(maskText(r.summary))}</div>
          <div><button type="button" data-tcr="${escapeHtml(r.id)}">${open ? "收起详情" : "查看入参/出参"}</button></div>
          ${
						open
							? `<pre class="persona-box">${escapeHtml(maskText(JSON.stringify({ args: r.argsPreview, result: r.resultPreview, error: r.errorMessage }, null, 2)))}</pre>`
							: ""
					}
        </div>`;
						})
						.join("")
		}
  </div>`;
	root.innerHTML = header;

	const reloadBtn = $("reloadTcrBtn");
	if (reloadBtn) reloadBtn.onclick = () => void loadToolCalls();
	for (const b of Array.from(root.querySelectorAll<HTMLElement>("[data-tcr]"))) {
		b.onclick = () => {
			const id = b.dataset.tcr || "";
			if (expandedTcr.has(id)) expandedTcr.delete(id);
			else expandedTcr.add(id);
			renderMain();
		};
	}
}

function renderAll() {
	applyAccent();
	renderStatus();
	renderAgentStrip();
	renderMain();
}

async function loadOneRing(force = false) {
	if (!state.activeAgent) return;
	if (!force && oneRingState.loadedFor === state.activeAgent) return;
	oneRingState.loading = true;
	renderMain();
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_get_onering",
			arguments: { agentName: state.activeAgent, limit: 8 },
		});
		const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
		oneRingState = {
			...oneRingState,
			loading: false,
			loadedFor: state.activeAgent,
			available: Boolean(sc.available),
			memo: String(sc.memo || ""),
			messages: Array.isArray(sc.messages) ? sc.messages : [],
			error: String(sc.error || ""),
		};
	} catch (err) {
		oneRingState.loading = false;
		oneRingState.available = false;
		oneRingState.error = String(err);
	}
	renderMain();
}

async function loadToolCalls() {
	tcrState.loading = true;
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_list_tool_calls",
			arguments: {
				limit: 60,
			},
		});
		const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
		const allRecords = Array.isArray(sc.records)
			? (sc.records as ToolCallItem[])
			: [];
		tcrState.records = state.activeAgent
			? allRecords.filter(
					(r) =>
						r.agentName === state.activeAgent || r.agentName === "Horon",
				)
			: allRecords;
		tcrState.loadedOnce = true;
	} finally {
		tcrState.loading = false;
	}
	if (activeTab === "tcr") renderMain();
}

async function activateAgent(agentName: string) {
	showToast(
		agentName
			? `正在从 VCPDeck 激活 ${agentName}…`
			: "正在切换为仅 Horon 模式（无 VCP 人设）…",
		"",
		0,
	);
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_activate_agent",
			arguments: { agentName },
		});
		const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
		if (Array.isArray(sc.agents)) {
			state = { ...state, ...(sc as unknown as StudioUiState) };
		} else {
			state = { ...state, activeAgent: agentName };
		}
		const embeddedHoron = sc.horon as Partial<HoronUiState> | undefined;
		if (embeddedHoron?.config) {
			horonState = {
				...horonState,
				...embeddedHoron,
				loading: false,
				loadedOnce: true,
				error: "",
			};
		} else if (!agentName && !horonState.loadedOnce) {
			void loadHoronState();
	void loadMcpBridgeState(false);
		}
		if (caps.updateModelContext) {
			const ctxBlock = typeof sc.contextBlock === "string" ? sc.contextBlock : "";
			await app.updateModelContext({
				content: ctxBlock ? [{ type: "text", text: ctxBlock }] : [],
			});
		}
		oneRingState.loadedFor = "";
		if (!agentName) {
			switchTab("horon", { skipReload: Boolean(embeddedHoron?.config) });
		}
		renderAll();
		if (state.activeAgent) void loadOneRing(true);
		showToast(
			agentName
				? `已激活「${agentName}」`
				: "已切换为仅 Horon 模式（不使用 VCP 人设）",
			"ok",
		);
	} catch (err) {
		showToast(`切换失败：${String(err)}`, "err");
	}
}

function switchTab(
	tab: "topics" | "profile" | "horon" | "mcp" | "tcr",
	options: { skipReload?: boolean } = {},
) {
	activeTab = tab;
	const bar = $("tabBar");
	if (bar) {
		for (const b of Array.from(bar.querySelectorAll<HTMLElement>("button[data-tab]"))) {
			b.classList.toggle("active", b.dataset.tab === tab);
		}
	}
	if (!options.skipReload) {
		if (activeTab === "tcr") void loadToolCalls();
		if (activeTab === "horon") void loadHoronState();
		if (activeTab === "mcp") void loadMcpBridgeState(false);
	}
	renderMain();
}

async function refreshState() {
	const btn = $("refreshBtn");
	if (btn) btn.textContent = "…";
	try {
		const res = await app.callServerTool({
			name: "vcpdeck_studio_get_state",
			arguments: {},
		});
		const sc = res?.structuredContent as StudioUiState | undefined;
		if (sc && Array.isArray(sc.agents)) {
			state = sc;
			if (sc.mcpBridge) {
				mcpBridgeState.data = sc.mcpBridge;
				mcpBridgeState.loadedOnce = true;
				mcpBridgeState.error = "";
			}
			renderAll();
			if (state.activeAgent) void loadOneRing(true);
			void loadToolCalls();
			showToast("已刷新 VCPDeck 状态", "ok", 1800);
		}
	} catch (err) {
		showToast(`刷新失败：${String(err)}`, "err");
	} finally {
		if (btn) btn.textContent = "↻";
	}
}

function openVcpDeckSettings() {
	if (!state.envSummary?.server) {
		showToast("尚未解析 VCPDeck Server 地址", "err");
		return;
	}
	const url = `${state.envSummary.server.replace(/\/+$/, "")}/settings/vcp-bridge`;
	if (typeof (app as unknown as { openLink?: (u: string) => Promise<void> }).openLink === "function") {
		void (app as unknown as { openLink: (u: string) => Promise<void> }).openLink(url);
	} else {
		showToast(url, "ok", 5000);
	}
}

app.ontoolresult = (result) => {
	caps = (app.getHostCapabilities() as Record<string, unknown>) || caps;
	const sc = result?.structuredContent as StudioUiState | undefined;
	if (sc && Array.isArray(sc.agents)) {
		state = sc;
		if (sc.mcpBridge) {
			mcpBridgeState.data = sc.mcpBridge;
			mcpBridgeState.loadedOnce = true;
			mcpBridgeState.error = "";
		}
		renderAll();
		if (appConnected) {
			if (state.activeAgent && oneRingState.loadedFor !== state.activeAgent) {
				void loadOneRing(true);
			}
			if (!tcrState.loadedOnce) void loadToolCalls();
		}
	}
};

app.onhostcontextchanged = (ctx) => {
	if (ctx?.theme) applyDocumentTheme(ctx.theme);
	if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

const toastEl = $("toast");
if (toastEl) toastEl.onclick = () => showToast("");
const tabBar = $("tabBar");
if (tabBar) {
	tabBar.onclick = (e) => {
		const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>(
			"button[data-tab]",
		);
		if (!btn?.dataset.tab) return;
		switchTab(btn.dataset.tab as "topics" | "profile" | "horon" | "mcp" | "tcr");
	};
}

const demoBtn = $("demoMaskBtn");
if (demoBtn) {
	demoBtn.onclick = () => {
		demoMaskMode = !demoMaskMode;
		demoBtn.textContent = demoMaskMode ? "👁 脱敏中" : "👁 脱敏";
		renderAll();
	};
}
const openWebBtn = $("openWebBtn");
if (openWebBtn) openWebBtn.onclick = () => openVcpDeckSettings();
const neutralBtn = $("neutralBtn");
if (neutralBtn) neutralBtn.onclick = () => void activateAgent("");
const refreshBtn = $("refreshBtn");
if (refreshBtn) refreshBtn.onclick = () => void refreshState();

(async () => {
	await app.connect();
	appConnected = true;
	const hostCtx = app.getHostContext();
	if (hostCtx?.theme) applyDocumentTheme(hostCtx.theme);
	if (hostCtx?.styles?.variables) {
		applyHostStyleVariables(hostCtx.styles.variables);
	}
	caps = (app.getHostCapabilities() as Record<string, unknown>) || {};
	if (state.agents.length === 0) {
		await refreshState();
	} else {
		renderAll();
		if (state.activeAgent) void loadOneRing(true);
		void loadToolCalls();
	}
	void loadHoronState();
	void loadMcpBridgeState(false);
})().catch((err) => {
	showToast(`初始化失败：${String(err)}`, "err");
});
