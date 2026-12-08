import type {
	BridgeRequest,
	BridgeRpcResult,
	BrowserBridgeSettingsSummary,
	BrowserSessionState,
} from "../protocol.js";
import { GeminiSiteAdapter } from "./adapters/gemini.js";
import { ContextFoldRenderer } from "./context-folder.js";
import { FloatingPill } from "./floating-pill.js";
import { PreSendController } from "./pre-send.js";
import { TurnEndObserver } from "./turn-end.js";

function sendRpc<K extends BridgeRequest["type"]>(
	req: Extract<BridgeRequest, { type: K }>,
): Promise<BridgeRpcResult<K>> {
	return chrome.runtime.sendMessage<BridgeRpcResult<K>>(req);
}

function makeDraftId(): string {
	return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Gemini Web Content Script 总装配入口：
 * - 管理当前会话 ID、新建草稿 `/app` → `/app/<convId>` 迁移、DOM MutationObserver 与三段 Hook 协调。
 */
export class GeminiBridgeRuntime {
	private readonly adapter: GeminiSiteAdapter;
	private readonly folder: ContextFoldRenderer;
	private readonly pill: FloatingPill;
	private readonly preSend: PreSendController;
	private readonly turnEnd: TurnEndObserver;

	private currentHref = "";
	private currentConvId: string | null = null;
	private draftId = makeDraftId();
	private session: BrowserSessionState | null = null;
	private settingsSummary: BrowserBridgeSettingsSummary | null = null;
	private observer: MutationObserver | null = null;
	private urlTimer: number | null = null;
	private migrateWatchTimer: number | null = null;
	private foldScheduled = false;

	constructor(
		private readonly win: Window = window,
		private readonly doc: Document = document,
	) {
		this.adapter = new GeminiSiteAdapter(doc);
		this.folder = new ContextFoldRenderer(this.adapter, doc);
		this.turnEnd = new TurnEndObserver({
			adapter: this.adapter,
			sendRpc,
			win,
			getConversationId: () => this.currentConvId,
			getSessionAgentName: () => this.session?.agentName || "",
			isAutoSyncEnabled: () =>
				Boolean(
					this.settingsSummary?.configured &&
						this.settingsSummary?.enabled &&
						this.settingsSummary?.autoSyncOneRing &&
						!this.session?.paused,
				),
			onSyncStateChange: (syncing, info) => {
				this.pill.update({
					phase: syncing ? "syncing" : "idle",
					...(info ? { lastSyncInfo: info } : {}),
				});
				if (!syncing) {
					void this.refreshStatus(false);
				}
			},
		});

		this.preSend = new PreSendController({
			adapter: this.adapter,
			sendRpc,
			doc,
			win,
			getConversationId: () => this.currentConvId,
			getDraftId: () => this.draftId,
			getSession: () => this.session,
			getSettings: () => this.settingsSummary,
			onSessionUpdated: (next) => {
				this.session = next;
				this.pill.update({ session: next });
			},
			onStateChange: ({ phase, warning, meta }) => {
				this.pill.update({
					phase,
					warning,
					...(meta ? { lastMeta: meta } : {}),
				});
			},
			onDispatched: ({ conversationId, draftId, cleanUserText }) => {
				this.turnEnd.notifyUserSent(cleanUserText);
				if (!conversationId) {
					this.watchDraftMigration(draftId);
				}
			},
		});

		this.pill = new FloatingPill(
			{
				onSelectAgent: async (agentName) => {
					const res = await sendRpc({
						type: "vcp:bind-session",
						...(this.currentConvId
							? { conversationId: this.currentConvId }
							: { draftId: this.draftId }),
						agentName,
					});
					if (res.ok) {
						this.session = res.data.session;
						this.pill.update({ session: this.session, warning: undefined });
					}
				},
				onTogglePaused: async (paused) => {
					const res = await sendRpc({
						type: "vcp:set-session-paused",
						...(this.currentConvId
							? { conversationId: this.currentConvId }
							: { draftId: this.draftId }),
						paused,
					});
					if (res.ok) {
						this.session = res.data.session;
						this.pill.update({ session: this.session });
					}
				},
				onAbortPrepare: () => {
					this.preSend.abortAndPassthrough();
				},
				onRefresh: async () => {
					await this.refreshStatus(true);
				},
				onWriteDiary: async (input) => {
					const res = await sendRpc({
						type: "vcp:write-diary",
						agentName: input.agentName,
						mode: "create",
						title: input.title || undefined,
						content: input.content,
						tags: input.tags,
					});
					if (!res.ok) {
						return { ok: false, message: `写入失败: ${res.error}` };
					}
					return {
						ok: res.data.ok,
						message: res.data.ok ? "日记已写入 VCPToolBox" : "日记写入未成功",
					};
				},
			},
			doc,
		);
	}

	start(): void {
		const url = new URL(this.win.location.href);
		if (!this.adapter.matchUrl(url)) return;

		this.currentHref = this.win.location.href;
		this.currentConvId = this.adapter.getConversationId(url);

		this.pill.mount(this.adapter.getFloatingAnchor());
		this.preSend.mount();
		this.turnEnd.lockBaseline();
		void this.refreshStatus(true);

		this.observer = new MutationObserver(() => {
			this.scheduleFold();
			this.turnEnd.tick();
		});
		this.observer.observe(this.doc.documentElement, {
			childList: true,
			subtree: true,
			characterData: true,
		});

		// 监听 SPA 路由切换（/app <-> /app/<convId>）
		this.urlTimer = this.win.setInterval(() => {
			if (this.win.location.href !== this.currentHref) {
				void this.handleUrlChanged(this.win.location.href);
			}
		}, 400);

		this.win.addEventListener("popstate", () => {
			void this.handleUrlChanged(this.win.location.href);
		});
	}

	stop(): void {
		this.observer?.disconnect();
		this.observer = null;
		if (this.urlTimer !== null) {
			this.win.clearInterval(this.urlTimer);
			this.urlTimer = null;
		}
		if (this.migrateWatchTimer !== null) {
			this.win.clearInterval(this.migrateWatchTimer);
			this.migrateWatchTimer = null;
		}
		this.preSend.unmount();
		this.turnEnd.dispose();
		this.folder.unfoldAll();
		this.pill.unmount();
	}

	private scheduleFold(): void {
		if (this.foldScheduled) return;
		this.foldScheduled = true;
		queueMicrotask(() => {
			this.foldScheduled = false;
			this.folder.scanAndFold();
		});
	}

	private async refreshStatus(refreshAgents: boolean): Promise<void> {
		try {
			const res = await sendRpc({
				type: "vcp:get-status",
				...(this.currentConvId
					? { conversationId: this.currentConvId }
					: { draftId: this.draftId }),
				refreshAgents,
			});
			if (!res.ok) return;
			this.session = res.data.session;
			this.settingsSummary = res.data.settingsSummary;
			this.folder.setEnabled(res.data.settingsSummary.foldContextInBubbles);
			this.pill.update({
				configured: res.data.configured,
				enabled: res.data.enabled,
				adapterReady: this.adapter.isReady(),
				authInvalid: res.data.authInvalid,
				cooldownRemainingMs: res.data.cooldownRemainingMs,
				agents: res.data.agents,
				session: res.data.session,
				settingsSummary: res.data.settingsSummary,
			});
			this.scheduleFold();
		} catch {
			// SW 冷休眠或扩展重载期间静默旁路
		}
	}

	/** 监听新会话从 `/app` 跳转至 `/app/<convId>` 并原子迁移草稿状态。 */
	private watchDraftMigration(fromDraftId: string): void {
		if (this.migrateWatchTimer !== null) {
			this.win.clearInterval(this.migrateWatchTimer);
		}
		const startedAt = Date.now();
		this.migrateWatchTimer = this.win.setInterval(() => {
			const url = new URL(this.win.location.href);
			const nextConvId = this.adapter.getConversationId(url);
			if (nextConvId) {
				if (this.migrateWatchTimer !== null) {
					this.win.clearInterval(this.migrateWatchTimer);
					this.migrateWatchTimer = null;
				}
				this.currentHref = this.win.location.href;
				this.currentConvId = nextConvId;
				void sendRpc({
					type: "vcp:migrate-draft-session",
					fromDraftId,
					toConversationId: nextConvId,
				}).then((res) => {
					if (res.ok && res.data.session) {
						this.session = res.data.session;
						this.pill.update({ session: res.data.session });
					}
				});
				return;
			}
			if (Date.now() - startedAt > 15_000 && this.migrateWatchTimer !== null) {
				this.win.clearInterval(this.migrateWatchTimer);
				this.migrateWatchTimer = null;
			}
		}, 250);
	}

	private async handleUrlChanged(nextHref: string): Promise<void> {
		const prevConvId = this.currentConvId;
		this.currentHref = nextHref;
		const nextConvId = this.adapter.getConversationId(new URL(nextHref));

		// 若当前正在等待从 /app 草稿迁入正式 convId，保留 TurnEnd 武装状态并迁移会话
		if (!prevConvId && nextConvId && this.migrateWatchTimer !== null) {
			this.win.clearInterval(this.migrateWatchTimer);
			this.migrateWatchTimer = null;
			this.currentConvId = nextConvId;
			const res = await sendRpc({
				type: "vcp:migrate-draft-session",
				fromDraftId: this.draftId,
				toConversationId: nextConvId,
			});
			if (res.ok && res.data.session) {
				this.session = res.data.session;
				this.pill.update({ session: res.data.session });
			}
			return;
		}

		this.currentConvId = nextConvId;
		if (!nextConvId) {
			this.draftId = makeDraftId();
		}
		// 切换到任意其他会话时立刻锁定新页面历史基线，绝不重放旧气泡
		this.turnEnd.lockBaseline();
		await this.refreshStatus(false);
	}
}

// 浏览器真实环境自动启动（测试导入不副作用执行）
if (typeof chrome !== "undefined" && chrome.runtime?.id) {
	const runtime = new GeminiBridgeRuntime();
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", () => runtime.start(), {
			once: true,
		});
	} else {
		runtime.start();
	}
}
