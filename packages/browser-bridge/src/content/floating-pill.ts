import type { VcpAgentBindingInfo } from "@vcpdeck/shared";
import type {
	BrowserBridgeSettingsSummary,
	BrowserSessionState,
	PrepareSendMeta,
} from "../protocol.js";

export interface FloatingPillState {
	configured: boolean;
	enabled: boolean;
	adapterReady: boolean;
	authInvalid: boolean;
	cooldownRemainingMs: number;
	phase: "idle" | "preparing" | "syncing";
	agents: VcpAgentBindingInfo[];
	session: BrowserSessionState | null;
	settingsSummary: BrowserBridgeSettingsSummary | null;
	warning?: string;
	lastMeta?: PrepareSendMeta;
	lastSyncInfo?: string;
}

export interface FloatingPillCallbacks {
	onSelectAgent: (agentName: string) => Promise<void>;
	onTogglePaused: (paused: boolean) => Promise<void>;
	onAbortPrepare: () => void;
	onRefresh: () => Promise<void>;
	onWriteDiary?: (input: {
		agentName: string;
		title: string;
		content: string;
		tags: string[];
	}) => Promise<{ ok: boolean; message: string }>;
}

const HOST_ID = "vcpdeck-browser-bridge-pill-host";

const PILL_CSS = `
:host {
  all: initial;
  position: fixed;
  right: 18px;
  bottom: 84px;
  z-index: 2147483000;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
.wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 11px;
  border-radius: 999px;
  border: 1px solid rgba(126, 231, 196, 0.35);
  background: rgba(17, 25, 22, 0.94);
  color: #e7f3ee;
  font-size: 12px;
  line-height: 1;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
  cursor: pointer;
}
.pill:hover {
  border-color: #7ee7c4;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #6c7a75;
  flex: 0 0 auto;
}
.dot.ok { background: #7ee7c4; box-shadow: 0 0 6px rgba(126, 231, 196, 0.8); }
.dot.warn { background: #ffc46b; }
.dot.err { background: #ff8f8f; }
.dot.busy { background: #7ee7c4; animation: pulse 1s infinite ease-in-out; }
@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}
.esc-btn {
  margin-left: 4px;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid rgba(255, 196, 107, 0.45);
  background: rgba(255, 196, 107, 0.14);
  color: #ffc46b;
  font-size: 10.5px;
  cursor: pointer;
}
.drawer {
  width: 288px;
  border-radius: 12px;
  border: 1px solid rgba(126, 231, 196, 0.30);
  background: rgba(17, 25, 22, 0.97);
  color: #e7f3ee;
  padding: 11px 12px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
}
.drawer.hidden { display: none; }
.d-hdr {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 700;
  color: #7ee7c4;
  font-size: 12.5px;
}
.row {
  display: flex;
  align-items: center;
  gap: 6px;
}
select, input, textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid rgba(126, 231, 196, 0.28);
  background: #0d1412;
  color: #e7f3ee;
  padding: 5px 7px;
  font-size: 11.5px;
  font-family: inherit;
}
textarea { min-height: 62px; resize: vertical; }
.btn {
  border-radius: 6px;
  border: 1px solid rgba(126, 231, 196, 0.32);
  background: rgba(126, 231, 196, 0.14);
  color: #7ee7c4;
  padding: 5px 8px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.btn.primary { background: #7ee7c4; color: #0a1411; }
.btn.ghost { background: transparent; color: #9db7ad; border-color: rgba(157, 183, 173, 0.25); }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.meta {
  font-size: 11px;
  color: #93b0a6;
  line-height: 1.45;
  padding: 6px 8px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.04);
}
.warn-box {
  font-size: 11px;
  color: #ffc46b;
  padding: 5px 7px;
  border-radius: 6px;
  background: rgba(255, 196, 107, 0.12);
}
.diary-box {
  display: flex;
  flex-direction: column;
  gap: 5px;
  border-top: 1px dashed rgba(126, 231, 196, 0.22);
  padding-top: 7px;
}
.diary-box.hidden { display: none; }
`;

/**
 * Gemini 页面右下角 Shadow DOM 迷你状态胶囊（隔离站点 CSS）：
 * - 一眼看清当前会话绑定的 VCP 角色、水位、运行灯与熔断/异常提示；
 * - 展开抽屉可切换本会话角色、临时暂停 Hook、刷新角色列表及手动沉淀日记。
 */
export class FloatingPill {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private drawerOpen = false;
	private diaryOpen = false;
	private diaryFeedback = "";
	private state: FloatingPillState = {
		configured: false,
		enabled: true,
		adapterReady: true,
		authInvalid: false,
		cooldownRemainingMs: 0,
		phase: "idle",
		agents: [],
		session: null,
		settingsSummary: null,
	};

	constructor(
		private readonly callbacks: FloatingPillCallbacks,
		private readonly doc: Document = document,
	) {}

	mount(anchor: HTMLElement | null = this.doc.body): void {
		if (this.host || !anchor) return;
		const existing = this.doc.getElementById(HOST_ID);
		if (existing) existing.remove();

		const host = this.doc.createElement("div");
		host.id = HOST_ID;
		this.shadow = host.attachShadow({ mode: "open" });
		const style = this.doc.createElement("style");
		style.textContent = PILL_CSS;
		const container = this.doc.createElement("div");
		container.className = "wrap";
		this.shadow.appendChild(style);
		this.shadow.appendChild(container);
		anchor.appendChild(host);
		this.host = host;
		this.render();
	}

	unmount(): void {
		this.host?.remove();
		this.host = null;
		this.shadow = null;
	}

	update(patch: Partial<FloatingPillState>): void {
		this.state = { ...this.state, ...patch };
		this.render();
	}

	private resolveLamp(): { cls: string; text: string } {
		const s = this.state;
		if (!s.configured) return { cls: "", text: "VCP 未配置" };
		if (!s.enabled) return { cls: "", text: "VCP 已关" };
		if (!s.adapterReady) return { cls: "warn", text: "页面变更·旁路" };
		if (s.authInvalid) return { cls: "err", text: "Token 失效" };
		if (s.cooldownRemainingMs > 0) return { cls: "warn", text: "VCP 离线(直发)" };
		if (s.phase === "preparing") {
			return { cls: "busy", text: `召回中 · ${s.session?.agentName || "VCP"}` };
		}
		if (s.phase === "syncing") {
			return { cls: "busy", text: "同步 OneRing…" };
		}
		if (!s.session?.agentName) return { cls: "", text: "VCP · 中性" };
		if (s.session.paused) {
			return { cls: "warn", text: `${s.session.agentName} (已暂停)` };
		}
		return { cls: "ok", text: `VCP · ${s.session.agentName}` };
	}

	private render(): void {
		const wrap = this.shadow?.querySelector(".wrap");
		if (!wrap) return;
		wrap.innerHTML = "";

		const s = this.state;
		const lamp = this.resolveLamp();

		// 抽屉
		const drawer = this.doc.createElement("div");
		drawer.className = `drawer${this.drawerOpen ? "" : " hidden"}`;

		const hdr = this.doc.createElement("div");
		hdr.className = "d-hdr";
		hdr.textContent = "VCPDeck Hook 面板";
		const refreshBtn = this.doc.createElement("button");
		refreshBtn.type = "button";
		refreshBtn.className = "btn ghost";
		refreshBtn.textContent = "刷新";
		refreshBtn.addEventListener("click", () => {
			void this.callbacks.onRefresh();
		});
		hdr.appendChild(refreshBtn);
		drawer.appendChild(hdr);

		const select = this.doc.createElement("select");
		const neutralOpt = this.doc.createElement("option");
		neutralOpt.value = "";
		neutralOpt.textContent = "（本会话保持中性 · 不注入）";
		select.appendChild(neutralOpt);
		for (const a of s.agents) {
			const opt = this.doc.createElement("option");
			opt.value = a.name;
			opt.textContent = `${a.name} (${a.diaries.length}本)`;
			select.appendChild(opt);
		}
		const currentAgent = s.session?.agentName || "";
		if (currentAgent && !s.agents.some((a) => a.name === currentAgent)) {
			const opt = this.doc.createElement("option");
			opt.value = currentAgent;
			opt.textContent = currentAgent;
			select.appendChild(opt);
		}
		select.value = currentAgent;
		select.disabled = !s.configured;
		select.addEventListener("change", () => {
			void this.callbacks.onSelectAgent(select.value);
		});
		drawer.appendChild(select);

		const row = this.doc.createElement("div");
		row.className = "row";

		const pauseBtn = this.doc.createElement("button");
		pauseBtn.type = "button";
		pauseBtn.className = "btn ghost";
		pauseBtn.disabled = !currentAgent;
		pauseBtn.textContent = s.session?.paused ? "恢复本会话 Hook" : "暂停本会话 Hook";
		pauseBtn.addEventListener("click", () => {
			void this.callbacks.onTogglePaused(!s.session?.paused);
		});
		row.appendChild(pauseBtn);

		const activeBinding = s.agents.find((a) => a.name === currentAgent);
		if (this.callbacks.onWriteDiary) {
			const diaryToggle = this.doc.createElement("button");
			diaryToggle.type = "button";
			diaryToggle.className = "btn";
			const diaryBlocked =
				!currentAgent || (activeBinding ? !activeBinding.autoDiaryEnabled : false);
			diaryToggle.disabled = diaryBlocked;
			diaryToggle.textContent =
				activeBinding && !activeBinding.autoDiaryEnabled
					? "日记已禁"
					: "沉淀日记";
			diaryToggle.addEventListener("click", () => {
				this.diaryOpen = !this.diaryOpen;
				this.diaryFeedback = "";
				this.render();
			});
			row.appendChild(diaryToggle);
		}
		drawer.appendChild(row);

		const metaLines: string[] = [];
		metaLines.push(
			`会话: ${s.session?.conversationId || "(新建 /app)"} · 水位 #${s.session?.lastSeenOneRingId ?? 0}`,
		);
		if (s.lastMeta) {
			metaLines.push(
				`上轮: ${s.lastMeta.kind} · 记忆 ${s.lastMeta.recallCount} · 流水 ${s.lastMeta.oneRingDelta} · ${s.lastMeta.durationMs}ms`,
			);
		}
		if (s.lastSyncInfo) {
			metaLines.push(`同步: ${s.lastSyncInfo}`);
		}
		const metaBox = this.doc.createElement("div");
		metaBox.className = "meta";
		metaBox.textContent = metaLines.join("\n");
		drawer.appendChild(metaBox);

		if (s.warning) {
			const warnBox = this.doc.createElement("div");
			warnBox.className = "warn-box";
			warnBox.textContent = s.warning;
			drawer.appendChild(warnBox);
		}

		// 手动写日记区域
		if (this.callbacks.onWriteDiary && currentAgent) {
			const dBox = this.doc.createElement("div");
			dBox.className = `diary-box${this.diaryOpen ? "" : " hidden"}`;

			const titleInput = this.doc.createElement("input");
			titleInput.placeholder = "标题（可选）";
			const tagsInput = this.doc.createElement("input");
			tagsInput.placeholder = "标签（逗号分隔，必填）";
			const contentInput = this.doc.createElement("textarea");
			contentInput.placeholder = "日记正文（精炼结论与关键上下文）";
			const submitDiary = this.doc.createElement("button");
			submitDiary.type = "button";
			submitDiary.className = "btn primary";
			submitDiary.textContent = `写入「${currentAgent}」日记`;
			submitDiary.addEventListener("click", async () => {
				const tags = tagsInput.value
					.split(/[,，]/)
					.map((t) => t.trim())
					.filter(Boolean);
				const content = contentInput.value.trim();
				if (!content || tags.length === 0) {
					this.diaryFeedback = "请填写正文与至少 1 个标签";
					this.render();
					return;
				}
				submitDiary.disabled = true;
				const res = await this.callbacks.onWriteDiary?.({
					agentName: currentAgent,
					title: titleInput.value.trim(),
					content,
					tags,
				});
				this.diaryFeedback = res?.message || (res?.ok ? "已写入日记" : "写入失败");
				if (res?.ok) {
					this.diaryOpen = false;
				}
				this.render();
			});

			dBox.appendChild(titleInput);
			dBox.appendChild(tagsInput);
			dBox.appendChild(contentInput);
			dBox.appendChild(submitDiary);
			if (this.diaryFeedback) {
				const fb = this.doc.createElement("div");
				fb.className = "meta";
				fb.textContent = this.diaryFeedback;
				dBox.appendChild(fb);
			}
			drawer.appendChild(dBox);
		}

		wrap.appendChild(drawer);

		// 胶囊按钮
		const pill = this.doc.createElement("button");
		pill.type = "button";
		pill.className = "pill";

		const dot = this.doc.createElement("span");
		dot.className = `dot ${lamp.cls}`;
		const txt = this.doc.createElement("span");
		txt.textContent = lamp.text;
		pill.appendChild(dot);
		pill.appendChild(txt);

		if (s.phase === "preparing") {
			const escBtn = this.doc.createElement("span");
			escBtn.className = "esc-btn";
			escBtn.textContent = "Esc 跳过";
			escBtn.addEventListener("click", (ev) => {
				ev.stopPropagation();
				this.callbacks.onAbortPrepare();
			});
			pill.appendChild(escBtn);
		}

		pill.addEventListener("click", () => {
			this.drawerOpen = !this.drawerOpen;
			this.render();
		});

		wrap.appendChild(pill);
	}
}
