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
	topicCategories: Array<{ id: string; name: string; color: string }>;
	topicCounts: Record<string, { active: number; total: number }>;
	topics: TopicItem[];
}

const app = new App({ name: "VCP Agents (Deck)", version: "0.36.4" }, {});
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

let activeTab: "topics" | "profile" | "tcr" = "topics";
let demoMaskMode = false;
let caps: Record<string, unknown> = {};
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
	if (state.envError && state.agents.length === 0) {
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
	el.innerHTML = `<span class="${dotCls}"></span><span>${escapeHtml(state.envSummary?.name || "env")} (${escapeHtml(srv)})</span><span>· ${escapeHtml(healthTxt)}</span>${localBadgeHtml}`;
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
	if (state.agents.length === 0) {
		el.innerHTML =
			'<span style="color:var(--fg-2);font-size:12px;">暂无已启用 VCP Agent 绑定（点击右上角 Web 前往配置）</span>';
		return;
	}
	el.innerHTML = state.agents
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

	for (const btn of Array.from(el.querySelectorAll<HTMLElement>("[data-agent]"))) {
		btn.onclick = () => {
			const target = btn.dataset.agent || "";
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
	if (activeTab === "tcr") {
		renderTcrTab(root);
		return;
	}
	renderTopicsTab(root);
}

function renderTopicsTab(root: HTMLElement) {
	const cats = state.topicCategories;
	const catMap = new Map(cats.map((c) => [c.id, c]));

	const oneRingHtml = !state.activeAgent
		? '<div class="card"><div style="color:var(--fg-2);">当前为中性 Antigravity 模式，点击上方角色头像即可切换 VCP 人设与流水。</div></div>'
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
	const ag = state.agents.find((a) => a.name === state.activeAgent);
	if (!ag) {
		root.innerHTML =
			'<div class="card"><div style="color:var(--fg-2);">请先点击上方角色头像查看其在 VCPDeck 托管的配置与人设。</div></div>';
		return;
	}
	root.innerHTML = `<div class="card">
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

	const editBtn = $("editInWebBtn");
	if (editBtn) {
		editBtn.onclick = () => openVcpDeckSettings();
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
				limit: 30,
				...(state.activeAgent ? { agentName: state.activeAgent } : {}),
			},
		});
		const sc = (res?.structuredContent ?? {}) as Record<string, unknown>;
		tcrState.records = Array.isArray(sc.records)
			? (sc.records as ToolCallItem[])
			: [];
		tcrState.loadedOnce = true;
	} finally {
		tcrState.loading = false;
	}
	if (activeTab === "tcr") renderMain();
}

async function activateAgent(agentName: string) {
	showToast(
		agentName ? `正在从 VCPDeck 激活 ${agentName}…` : "正在切回中性模式…",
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
		}
		if (caps.updateModelContext) {
			const ctxBlock = typeof sc.contextBlock === "string" ? sc.contextBlock : "";
			await app.updateModelContext({
				content: ctxBlock ? [{ type: "text", text: ctxBlock }] : [],
			});
		}
		oneRingState.loadedFor = "";
		renderAll();
		if (state.activeAgent) void loadOneRing(true);
		showToast(
			agentName ? `已激活「${agentName}」` : "已切回中性 Antigravity 模式",
			"ok",
		);
	} catch (err) {
		showToast(`切换失败：${String(err)}`, "err");
	}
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
		activeTab = btn.dataset.tab as "topics" | "profile" | "tcr";
		for (const b of Array.from(tabBar.querySelectorAll("button[data-tab]"))) {
			b.classList.toggle("active", b === btn);
		}
		if (activeTab === "tcr") void loadToolCalls();
		renderMain();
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
})().catch((err) => {
	showToast(`初始化失败：${String(err)}`, "err");
});
