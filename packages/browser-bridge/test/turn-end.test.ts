import { wrapVcpContextBlock } from "@vcpdeck/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GeminiSiteAdapter } from "../src/content/adapters/gemini.js";
import { TurnEndObserver } from "../src/content/turn-end.js";

function renderHistoryDom(): void {
	document.body.innerHTML = `
		<user-query data-turn-id="u1"><div class="query-text">历史旧提问</div></user-query>
		<model-response data-turn-id="m1">
			<message-content><div class="markdown">历史旧回答</div></message-content>
		</model-response>
	`;
}

describe("TurnEndObserver", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("never replays existing history turns when baseline is locked", async () => {
		renderHistoryDom();
		const adapter = new GeminiSiteAdapter(document);
		const sendRpc = vi.fn(async () => ({ ok: true, data: { synced: true } }));

		const obs = new TurnEndObserver({
			adapter,
			sendRpc: sendRpc as never,
			win: window,
			getConversationId: () => "conv-history",
			getSessionAgentName: () => "Kerr",
			isAutoSyncEnabled: () => true,
			settleMs: 1200,
			pollIntervalMs: 200,
		});

		obs.lockBaseline();
		obs.tick();
		await vi.advanceTimersByTimeAsync(3000);
		expect(sendRpc).not.toHaveBeenCalled();
		obs.dispose();
	});

	it("waits across MCP tool-call pause (1200ms debounce), strips context envelope, and syncs once", async () => {
		renderHistoryDom();
		const adapter = new GeminiSiteAdapter(document);
		const sendRpc = vi.fn(async () => ({
			ok: true,
			data: { synced: true, latestMessageId: 42 },
		}));

		const obs = new TurnEndObserver({
			adapter,
			sendRpc: sendRpc as never,
			win: window,
			getConversationId: () => "conv-2",
			getSessionAgentName: () => "Kerr",
			isAutoSyncEnabled: () => true,
			settleMs: 1200,
			pollIntervalMs: 200,
		});
		obs.lockBaseline();

		// 模拟用户带着定界块发出新一轮提问
		const wrapped = wrapVcpContextBlock(
			{ kind: "recall", agent: "Kerr", recall: 1, onering: 0 },
			"被动召回上下文不应回流",
			"请总结本次改造结论",
		);
		const userNode = document.createElement("user-query");
		userNode.innerHTML = `<div class="query-text"></div>`;
		userNode.querySelector(".query-text")!.textContent = wrapped;
		document.body.appendChild(userNode);

		obs.notifyUserSent(wrapped);
		expect(obs.getPhase()).toBe("generating");

		// 模型开始流式输出第一段，然后模拟 MCP 工具停顿 600ms 后继续追加正文
		const stopBtn = document.createElement("button");
		stopBtn.setAttribute("aria-label", "Stop");
		document.body.appendChild(stopBtn);

		const modelNode = document.createElement("model-response");
		modelNode.innerHTML = `<message-content><div class="markdown">正在查询工具...</div></message-content>`;
		document.body.appendChild(modelNode);

		await vi.advanceTimersByTimeAsync(400);
		// Stop 短暂消失（工具间隙），进入 settling，但 600ms 后正文又增长 -> 必须退回 generating
		stopBtn.remove();
		await vi.advanceTimersByTimeAsync(600);
		expect(sendRpc).not.toHaveBeenCalled();

		modelNode.querySelector(".markdown")!.textContent =
			"改造完成：三段 Hook 与气泡折叠全部通过单测。";
		await vi.advanceTimersByTimeAsync(600);
		expect(sendRpc).not.toHaveBeenCalled();

		// 再稳定满 1200ms 后才真正回写 OneRing
		await vi.advanceTimersByTimeAsync(1400);
		expect(sendRpc).toHaveBeenCalledTimes(1);
		expect(sendRpc).toHaveBeenCalledWith({
			type: "vcp:turn-ended",
			conversationId: "conv-2",
			userText: "请总结本次改造结论",
			assistantText: "改造完成：三段 Hook 与气泡折叠全部通过单测。",
			turnIndex: 2,
		});
		obs.dispose();
	});
});
