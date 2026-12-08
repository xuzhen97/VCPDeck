import { fnv1aHex, stripVcpContextBlocks } from "@vcpdeck/shared";
import type { SiteAdapter } from "./adapters/types.js";
import type { RpcSender } from "./pre-send.js";

export type TurnEndPhase =
	| "baseline-locked"
	| "generating"
	| "settling"
	| "syncing";

export interface TurnEndObserverOptions {
	adapter: SiteAdapter;
	sendRpc: RpcSender;
	win?: Window;
	getConversationId: () => string | null;
	getSessionAgentName: () => string;
	isAutoSyncEnabled: () => boolean;
	/** 稳定防抖窗口（ms），默认 1200ms 覆盖原生 MCP 多步工具停顿。 */
	settleMs?: number;
	/** 观测轮询间隔（ms），默认 250ms。 */
	pollIntervalMs?: number;
	/** 单次生成最长守望时间（ms），默认 5 分钟。 */
	maxWaitMs?: number;
	onSyncStateChange?: (syncing: boolean, info?: string) => void;
}

const DEFAULT_SETTLE_MS = 1200;
const DEFAULT_POLL_INTERVAL_MS = 250;
const DEFAULT_MAX_WAIT_MS = 5 * 60 * 1000;

/**
 * TurnEnd 观测状态机（Stage 4 轮末 OneRing 自动同步）：
 * - BaselineLocked：进入页面或切换会话即锁定基线气泡数与末条哈希，严禁重放历史气泡；
 * - Generating：仅当本页观测到真实发送事件（`notifyUserSent`）后才武装；
 * - Settling：Stop 按钮消失且不再流式生成后，要求连续 `settleMs`（默认 1200ms）内
 *   模型末条正文零变化，防止原生 MCP 工具多步调用停顿被误判为结束；
 * - Syncing：剥离定界块、跳过已手动调过 `vcp_onering_sync` 的回合，发给 SW 脱水回写并推水位。
 */
export class TurnEndObserver {
	private readonly win: Window;
	private readonly settleMs: number;
	private readonly pollIntervalMs: number;
	private readonly maxWaitMs: number;

	private phase: TurnEndPhase = "baseline-locked";
	private baselineModelCount = 0;
	private baselineLastModelHash = "";
	private pendingUserText = "";
	private armedAt = 0;
	private settleStartedAt = 0;
	private lastObservedModelText = "";
	private pollTimer: number | null = null;
	private lastAttemptedHash = "";

	constructor(private readonly opts: TurnEndObserverOptions) {
		this.win = opts.win ?? window;
		this.settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS;
		this.pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
		this.maxWaitMs = opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
	}

	getPhase(): TurnEndPhase {
		return this.phase;
	}

	/** 锁定当前页面的历史气泡基线（页面初始化或切换 URL 时必须调用）。 */
	lockBaseline(): void {
		this.stopPolling();
		this.phase = "baseline-locked";
		this.pendingUserText = "";
		this.armedAt = 0;
		this.settleStartedAt = 0;
		this.lastObservedModelText = "";

		const models = this.opts.adapter.listModelTurns();
		this.baselineModelCount = models.length;
		const last = models[models.length - 1];
		this.baselineLastModelHash = last ? fnv1aHex(last.cleanText) : "";
	}

	/** 由 PreSendController 在真实放行发送后调用，武装本轮观测。 */
	notifyUserSent(cleanUserText: string): void {
		if (!this.opts.isAutoSyncEnabled()) return;
		if (!this.opts.getSessionAgentName()) return;

		// 捕获放行瞬间的模型气泡基线，防止把上一轮回答当成新回答
		const models = this.opts.adapter.listModelTurns();
		this.baselineModelCount = models.length;
		const last = models[models.length - 1];
		this.baselineLastModelHash = last ? fnv1aHex(last.cleanText) : "";

		this.pendingUserText = stripVcpContextBlocks(cleanUserText).trim();
		this.armedAt = Date.now();
		this.settleStartedAt = 0;
		this.lastObservedModelText = "";
		this.phase = "generating";
		this.startPolling();
	}

	/** 外部在 MutationObserver 变化时也可主动触发一次采样推进。 */
	tick(): void {
		if (this.phase !== "generating" && this.phase !== "settling") return;

		const now = Date.now();
		if (this.armedAt > 0 && now - this.armedAt > this.maxWaitMs) {
			this.lockBaseline();
			return;
		}

		const generating = this.opts.adapter.isGenerating();
		const models = this.opts.adapter.listModelTurns();
		const latestModel = models[models.length - 1];
		const latestText = latestModel?.cleanText || "";
		const latestHash = latestText ? fnv1aHex(latestText) : "";
		const hasNewModelOutput =
			Boolean(latestText) &&
			(models.length > this.baselineModelCount ||
				(latestHash !== "" && latestHash !== this.baselineLastModelHash));

		if (generating) {
			// 生成仍在继续（或原生 MCP 工具返回后恢复流式输出），退回 generating 重置防抖计时
			this.phase = "generating";
			this.settleStartedAt = 0;
			if (hasNewModelOutput) {
				this.lastObservedModelText = latestText;
			}
			return;
		}

		// 不处于 generating 状态，但还没有任何新模型输出：继续等待模型首字出现
		if (!hasNewModelOutput) {
			return;
		}

		if (this.phase === "generating") {
			this.phase = "settling";
			this.lastObservedModelText = latestText;
			this.settleStartedAt = now;
			return;
		}

		// Settling 阶段：若文本仍在增长，回退到 generating 重置稳定窗口
		if (latestText !== this.lastObservedModelText) {
			this.phase = "generating";
			this.lastObservedModelText = latestText;
			this.settleStartedAt = 0;
			return;
		}

		if (now - this.settleStartedAt >= this.settleMs) {
			void this.flushSync(latestModel, models.length);
		}
	}

	dispose(): void {
		this.stopPolling();
		this.phase = "baseline-locked";
	}

	private startPolling(): void {
		if (this.pollTimer !== null) return;
		this.pollTimer = this.win.setInterval(() => {
			this.tick();
		}, this.pollIntervalMs);
	}

	private stopPolling(): void {
		if (this.pollTimer !== null) {
			this.win.clearInterval(this.pollTimer);
			this.pollTimer = null;
		}
	}

	private async flushSync(
		latestModel: { cleanText: string; hasManualOneRingSync?: boolean },
		turnIndex: number,
	): Promise<void> {
		this.stopPolling();
		this.phase = "syncing";

		const convId = this.opts.getConversationId();
		const assistantText = latestModel.cleanText.trim();
		const users = this.opts.adapter.listUserTurns();
		const latestUserRaw = users[users.length - 1]?.rawText || "";
		const userText =
			this.pendingUserText || stripVcpContextBlocks(latestUserRaw).trim();

		if (!convId || !assistantText || !userText) {
			this.lockBaseline();
			return;
		}

		if (latestModel.hasManualOneRingSync) {
			this.opts.onSyncStateChange?.(false, "本轮已手动同步 OneRing，跳过自动写入");
			this.lockBaseline();
			return;
		}

		const attemptHash = fnv1aHex(
			`${convId}::${turnIndex}::${userText.slice(0, 120)}::${assistantText.slice(0, 120)}`,
		);
		if (attemptHash === this.lastAttemptedHash) {
			this.lockBaseline();
			return;
		}
		this.lastAttemptedHash = attemptHash;

		this.opts.onSyncStateChange?.(true);
		try {
			const res = await this.opts.sendRpc({
				type: "vcp:turn-ended",
				conversationId: convId,
				userText,
				assistantText,
				turnIndex,
			});
			if (res.ok && res.data.synced) {
				this.opts.onSyncStateChange?.(
					false,
					`已同步 OneRing${res.data.latestMessageId ? ` (#${res.data.latestMessageId})` : ""}`,
				);
			} else if (res.ok && res.data.skippedReason) {
				this.opts.onSyncStateChange?.(false, `跳过(${res.data.skippedReason})`);
			} else if (!res.ok) {
				this.opts.onSyncStateChange?.(false, `同步失败(${res.code})`);
			}
		} catch {
			this.opts.onSyncStateChange?.(false, "同步异常（已静默降级）");
		} finally {
			this.lockBaseline();
		}
	}
}
