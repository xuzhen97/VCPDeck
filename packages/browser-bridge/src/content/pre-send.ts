import {
	clampText,
	stripVcpContextBlocks,
	type VcpMemoryConversationMessage,
} from "@vcpdeck/shared";
import type {
	BridgeRequest,
	BridgeRpcResult,
	BrowserBridgeSettingsSummary,
	BrowserSessionState,
	PrepareSendMeta,
} from "../protocol.js";
import type { SiteAdapter } from "./adapters/types.js";

export type RpcSender = <K extends BridgeRequest["type"]>(
	req: Extract<BridgeRequest, { type: K }>,
) => Promise<BridgeRpcResult<K>>;

export interface PreSendControllerOptions {
	adapter: SiteAdapter;
	sendRpc: RpcSender;
	doc?: Document;
	win?: Window;
	getConversationId: () => string | null;
	getDraftId: () => string;
	getSession: () => BrowserSessionState | null;
	getSettings: () => BrowserBridgeSettingsSummary | null;
	onSessionUpdated: (session: BrowserSessionState | null) => void;
	onStateChange?: (state: {
		phase: "idle" | "preparing";
		agentName?: string;
		warning?: string;
		meta?: PrepareSendMeta;
	}) => void;
	onDispatched?: (info: {
		conversationId: string | null;
		draftId: string;
		cleanUserText: string;
		injected: boolean;
		meta?: PrepareSendMeta;
	}) => void;
}

const DEFAULT_PRE_SEND_TIMEOUT_MS = 3500;
const DEFAULT_SESSION_START_TIMEOUT_MS = 4500;
const BYPASS_TTL_MS = 600;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_CHARS = 2000;

/**
 * Pre-Send 拦截控制器（Stage 1 SessionStart + Stage 2 PreInvocation）：
 * - Capture 阶段截住 Send 点击与 Enter（忽略 Shift+Enter 与 IME 组合键）；
 * - Preparing 期间吞掉连按防止双发，支持 Esc 立即取消并保留原草稿直发；
 * - 硬看门狗（首轮 4.5s / 常规 3.5s）到期或 SW 失败时严格 Fail-Open；
 * - 写入前保存 originalDraft，写入校验失败立即恢复原稿绝不吞字；
 * - 放行采用一次性短期 bypass 令牌杜绝自激死循环。
 */
export class PreSendController {
	private readonly doc: Document;
	private readonly win: Window;
	private phase: "idle" | "preparing" = "idle";
	private bypassUntil = 0;
	private bypassConsumed = false;
	private activeAbort: (() => void) | null = null;
	private mounted = false;

	private readonly onKeyDownCapture = (event: KeyboardEvent): void => {
		this.handleKeyDown(event);
	};

	private readonly onClickCapture = (event: MouseEvent): void => {
		this.handleClick(event);
	};

	constructor(private readonly opts: PreSendControllerOptions) {
		this.doc = opts.doc ?? document;
		this.win = opts.win ?? window;
	}

	mount(): void {
		if (this.mounted) return;
		this.mounted = true;
		this.doc.addEventListener("keydown", this.onKeyDownCapture, true);
		this.doc.addEventListener("click", this.onClickCapture, true);
	}

	unmount(): void {
		if (!this.mounted) return;
		this.mounted = false;
		this.activeAbort?.();
		this.activeAbort = null;
		this.phase = "idle";
		this.doc.removeEventListener("keydown", this.onKeyDownCapture, true);
		this.doc.removeEventListener("click", this.onClickCapture, true);
	}

	getPhase(): "idle" | "preparing" {
		return this.phase;
	}

	/** 供外部（例如 Esc 按钮）主动放弃等待并直发原稿。 */
	abortAndPassthrough(): void {
		this.activeAbort?.();
	}

	private shouldIntercept(): boolean {
		const settings = this.opts.getSettings();
		if (!settings || !settings.configured || !settings.enabled) return false;
		if (!this.opts.adapter.isReady()) return false;
		const session = this.opts.getSession();
		if (!session || !session.agentName || session.paused) return false;
		return true;
	}

	private consumeBypass(): boolean {
		if (this.bypassUntil > Date.now() && !this.bypassConsumed) {
			this.bypassConsumed = true;
			this.bypassUntil = 0;
			return true;
		}
		return false;
	}

	private armBypass(): void {
		this.bypassConsumed = false;
		this.bypassUntil = Date.now() + BYPASS_TTL_MS;
	}

	private handleKeyDown(event: KeyboardEvent): void {
		// Preparing 期间按 Esc 立即跳过召回并直发原草稿
		if (this.phase === "preparing" && event.key === "Escape") {
			event.preventDefault();
			event.stopImmediatePropagation();
			this.activeAbort?.();
			return;
		}

		// IME 组合输入保护与 Shift+Enter 换行保护
		if (
			event.isComposing ||
			event.keyCode === 229 ||
			event.key !== "Enter" ||
			event.shiftKey ||
			event.altKey
		) {
			return;
		}

		// 仅当焦点位于 Gemini 编辑器内时才拦截
		const editor = this.opts.adapter.getEditor();
		if (!editor) return;
		const target = event.target;
		if (!(target instanceof Node) || !editor.contains(target)) return;

		if (this.consumeBypass()) return;

		if (this.phase === "preparing") {
			event.preventDefault();
			event.stopImmediatePropagation();
			return;
		}

		const rawText = this.opts.adapter.getEditorText().trim();
		if (!rawText) return;

		if (!this.shouldIntercept()) {
			this.notifyPlainDispatch(rawText);
			return;
		}

		event.preventDefault();
		event.stopImmediatePropagation();
		void this.runPrepareAndDispatch(rawText);
	}

	private handleClick(event: MouseEvent): void {
		if (!this.opts.adapter.matchesSendButton(event.target)) return;
		if (this.consumeBypass()) return;

		if (this.phase === "preparing") {
			event.preventDefault();
			event.stopImmediatePropagation();
			return;
		}

		const rawText = this.opts.adapter.getEditorText().trim();
		if (!rawText) return;

		if (!this.shouldIntercept()) {
			this.notifyPlainDispatch(rawText);
			return;
		}

		event.preventDefault();
		event.stopImmediatePropagation();
		void this.runPrepareAndDispatch(rawText);
	}

	private notifyPlainDispatch(rawText: string): void {
		this.opts.onDispatched?.({
			conversationId: this.opts.getConversationId(),
			draftId: this.opts.getDraftId(),
			cleanUserText: stripVcpContextBlocks(rawText),
			injected: false,
		});
	}

	/** 采集页面上最近 N 条纯净问答历史供 RiverMemo 上下文混合召回。 */
	private collectRecentConversation(): VcpMemoryConversationMessage[] {
		const users = this.opts.adapter.listUserTurns();
		const models = this.opts.adapter.listModelTurns();
		const merged: VcpMemoryConversationMessage[] = [];
		const pairCount = Math.max(users.length, models.length);
		for (let i = 0; i < pairCount; i++) {
			const u = users[i];
			if (u) {
				const clean = clampText(stripVcpContextBlocks(u.rawText), MAX_HISTORY_CHARS);
				if (clean) merged.push({ role: "user", content: clean });
			}
			const m = models[i];
			if (m) {
				const clean = clampText(m.cleanText, MAX_HISTORY_CHARS);
				if (clean) merged.push({ role: "assistant", content: clean });
			}
		}
		return merged.slice(-MAX_HISTORY_TURNS);
	}

	private async runPrepareAndDispatch(originalDraft: string): Promise<void> {
		const session = this.opts.getSession();
		const settings = this.opts.getSettings();
		const convId = this.opts.getConversationId();
		const draftId = this.opts.getDraftId();
		const cleanUserText = stripVcpContextBlocks(originalDraft);

		this.phase = "preparing";
		this.opts.onStateChange?.({
			phase: "preparing",
			agentName: session?.agentName,
		});

		const timeoutMs = session?.sessionInitialized
			? (settings?.preSendTimeoutMs ?? DEFAULT_PRE_SEND_TIMEOUT_MS)
			: (settings?.sessionStartTimeoutMs ?? DEFAULT_SESSION_START_TIMEOUT_MS);

		let settled = false;
		let warning: string | undefined;
		let injected = false;
		let meta: PrepareSendMeta | undefined;

		const finishAndSend = (finalText: string) => {
			if (settled) return;
			settled = true;
			this.activeAbort = null;
			this.phase = "idle";

			if (finalText !== originalDraft) {
				const ok = this.opts.adapter.setEditorText(finalText);
				if (!ok) {
					// 写入失败立即恢复原草稿，绝不吞字
					this.opts.adapter.setEditorText(originalDraft);
					injected = false;
					warning = "编辑器写入校验未通过，已回退原稿直发";
				}
			}

			this.opts.onStateChange?.({
				phase: "idle",
				agentName: session?.agentName,
				warning,
				meta,
			});

			// 微任务等待框架刷新按钮 disabled 状态后再放行原生发送
			queueMicrotask(() => {
				this.armBypass();
				this.opts.adapter.triggerNativeSend();
				this.opts.onDispatched?.({
					conversationId: convId,
					draftId,
					cleanUserText,
					injected,
					meta,
				});
			});
		};

		const timer = this.win.setTimeout(() => {
			warning = `VCP 召回超过 ${timeoutMs}ms，已自动直发`;
			finishAndSend(originalDraft);
		}, timeoutMs);

		this.activeAbort = () => {
			this.win.clearTimeout(timer);
			warning = "已按 Esc 跳过本轮召回并直发";
			finishAndSend(originalDraft);
		};

		try {
			const res = await this.opts.sendRpc({
				type: "vcp:prepare-send",
				...(convId ? { conversationId: convId } : { draftId }),
				rawUserText: originalDraft,
				recentConversation: this.collectRecentConversation(),
			});

			if (settled) return;
			this.win.clearTimeout(timer);

			if (!res.ok) {
				warning = `VCP 准备失败(${res.code})，已直发`;
				finishAndSend(originalDraft);
				return;
			}

			if (res.data.session !== undefined) {
				this.opts.onSessionUpdated(res.data.session);
			}
			warning = res.data.warning;
			meta = res.data.meta;

			if (res.data.action === "inject" && res.data.wrappedText) {
				injected = true;
				finishAndSend(res.data.wrappedText);
				return;
			}
			finishAndSend(originalDraft);
		} catch (err) {
			if (settled) return;
			this.win.clearTimeout(timer);
			warning =
				err instanceof Error
					? `VCP 通道异常(${err.message})，已直发`
					: "VCP 通道异常，已直发";
			finishAndSend(originalDraft);
		}
	}
}
