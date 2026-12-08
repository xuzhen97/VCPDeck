import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GeminiSiteAdapter } from "../src/content/adapters/gemini.js";
import { PreSendController } from "../src/content/pre-send.js";
import type {
	BrowserBridgeSettingsSummary,
	BrowserSessionState,
} from "../src/protocol.js";

function setupComposer(initialText: string): {
	editor: HTMLElement;
	sendBtn: HTMLButtonElement;
	nativeClicks: { count: number; lastText: string };
} {
	document.body.innerHTML = `
		<rich-textarea>
			<div class="ql-editor" contenteditable="true" role="textbox"><p></p></div>
		</rich-textarea>
		<button class="send-button" aria-label="Send">Send</button>
	`;
	const editor = document.querySelector<HTMLElement>(".ql-editor")!;
	editor.querySelector("p")!.textContent = initialText;
	const sendBtn = document.querySelector<HTMLButtonElement>("button.send-button")!;
	const nativeClicks = { count: 0, lastText: "" };
	sendBtn.addEventListener("click", () => {
		nativeClicks.count += 1;
		nativeClicks.lastText = new GeminiSiteAdapter(document).getEditorText();
	});
	return { editor, sendBtn, nativeClicks };
}

const SETTINGS: BrowserBridgeSettingsSummary = {
	configured: true,
	serverOrigin: "https://vcpdeck.example.com",
	enabled: true,
	defaultAgentName: "Kerr",
	autoBindNewChat: false,
	personaMode: "inject-once",
	frontendSource: "GeminiWeb",
	preSendTimeoutMs: 1500,
	sessionStartTimeoutMs: 2000,
	maxRecallChars: 3500,
	foldContextInBubbles: true,
	autoSyncOneRing: true,
};

const SESSION: BrowserSessionState = {
	conversationId: "conv-1",
	agentName: "Kerr",
	sessionInitialized: true,
	lastSeenOneRingId: 10,
	recentInjected: [],
	turnSeq: 1,
	lastRecalledInputHash: "",
	lastSyncedTurnHash: "",
	paused: false,
	updatedAt: Date.now(),
};

describe("PreSendController", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("intercepts Send click, injects wrapped context, prevents double-send, and dispatches once via bypass", async () => {
		const { sendBtn, nativeClicks } = setupComposer("排查构建报错");
		const adapter = new GeminiSiteAdapter(document);
		let resolveRpc!: (val: unknown) => void;
		const sendRpc = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveRpc = resolve;
				}),
		);
		const onDispatched = vi.fn();

		const ctrl = new PreSendController({
			adapter,
			sendRpc: sendRpc as never,
			doc: document,
			win: window,
			getConversationId: () => "conv-1",
			getDraftId: () => "draft-1",
			getSession: () => SESSION,
			getSettings: () => SETTINGS,
			onSessionUpdated: vi.fn(),
			onDispatched,
		});
		ctrl.mount();

		// 第一次点击进入 preparing；Preparing 期间第二次点击被吞掉防止双发
		sendBtn.click();
		sendBtn.click();
		expect(ctrl.getPhase()).toBe("preparing");
		expect(sendRpc).toHaveBeenCalledTimes(1);
		expect(nativeClicks.count).toBe(0);

		resolveRpc({
			ok: true,
			data: {
				action: "inject",
				wrappedText:
					"[VCP_BRIDGE_CTX_START v=1 agent=Kerr kind=recall]\n记忆\n[/VCP_BRIDGE_CTX_END]\n\n排查构建报错",
			},
		});

		await vi.advanceTimersByTimeAsync(10);
		expect(ctrl.getPhase()).toBe("idle");
		expect(nativeClicks.count).toBe(1);
		expect(nativeClicks.lastText).toContain("[VCP_BRIDGE_CTX_START");
		expect(onDispatched).toHaveBeenCalledWith(
			expect.objectContaining({ cleanUserText: "排查构建报错", injected: true }),
		);
		ctrl.unmount();
	});

	it("fails open on watchdog timeout and supports Esc abort without losing original draft", async () => {
		const { editor, sendBtn, nativeClicks } = setupComposer("不要吞我的提问");
		const adapter = new GeminiSiteAdapter(document);
		const neverRpc = vi.fn(() => new Promise(() => {}));

		const ctrl = new PreSendController({
			adapter,
			sendRpc: neverRpc as never,
			doc: document,
			win: window,
			getConversationId: () => "conv-1",
			getDraftId: () => "draft-1",
			getSession: () => SESSION,
			getSettings: () => SETTINGS,
			onSessionUpdated: vi.fn(),
		});
		ctrl.mount();

		// 1. Esc 立即跳过直发
		sendBtn.click();
		expect(ctrl.getPhase()).toBe("preparing");
		document.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
		);
		await vi.advanceTimersByTimeAsync(10);
		expect(nativeClicks.count).toBe(1);
		expect(nativeClicks.lastText).toBe("不要吞我的提问");

		// 2. IME 组合键 Enter 绝不拦截
		editor.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "Enter",
				isComposing: true,
				bubbles: true,
				cancelable: true,
			}),
		);
		expect(neverRpc).toHaveBeenCalledTimes(1);

		// 3. 看门狗超时自动 Fail-Open 放行原草稿
		sendBtn.click();
		await vi.advanceTimersByTimeAsync(1600);
		expect(nativeClicks.count).toBe(2);
		expect(nativeClicks.lastText).toBe("不要吞我的提问");
		ctrl.unmount();
	});
});
