import { describe, expect, it } from "vitest";
import { GeminiSiteAdapter } from "../src/content/adapters/gemini.js";

function setupGeminiDom(): void {
	document.body.innerHTML = `
		<main>
			<user-query data-turn-id="u1">
				<div class="query-text">第一条用户提问</div>
			</user-query>
			<model-response data-turn-id="m1">
				<model-thoughts>内部思维链不应进入正文</model-thoughts>
				<message-content>
					<div class="markdown">
						<p>真实回答正文内容</p>
						<button>复制</button>
					</div>
				</message-content>
			</model-response>
			<div class="composer">
				<rich-textarea>
					<div class="ql-editor ql-blank" contenteditable="true" role="textbox"><p><br></p></div>
				</rich-textarea>
				<button class="send-button" aria-label="Send message"><span>Send</span></button>
			</div>
		</main>
	`;
}

describe("GeminiSiteAdapter", () => {
	it("parses conversationId for /app/<id> and /u/0/app/<id>, returns null on /app", () => {
		const adapter = new GeminiSiteAdapter(document);
		expect(adapter.matchUrl(new URL("https://gemini.google.com/app"))).toBe(true);
		expect(adapter.matchUrl(new URL("https://example.com/app/abc1234"))).toBe(false);
		expect(adapter.getConversationId(new URL("https://gemini.google.com/app"))).toBeNull();
		expect(
			adapter.getConversationId(new URL("https://gemini.google.com/app/9ab12cd34ef")),
		).toBe("9ab12cd34ef");
		expect(
			adapter.getConversationId(new URL("https://gemini.google.com/u/1/app/conv_42xyz")),
		).toBe("conv_42xyz");
	});

	it("reads/writes Quill editor text, strips thought noise in model turns, and detects generating state", () => {
		setupGeminiDom();
		const adapter = new GeminiSiteAdapter(document);
		expect(adapter.isReady()).toBe(true);

		const ok = adapter.setEditorText("第一行\n\n第二行");
		expect(ok).toBe(true);
		expect(adapter.getEditorText()).toBe("第一行\n\n第二行");

		const sendSpan = document.querySelector("button.send-button span");
		expect(adapter.matchesSendButton(sendSpan)).toBe(true);

		const models = adapter.listModelTurns();
		expect(models).toHaveLength(1);
		expect(models[0].cleanText).toBe("真实回答正文内容");
		expect(models[0].cleanText).not.toContain("内部思维链");
		expect(models[0].cleanText).not.toContain("复制");

		expect(adapter.isGenerating()).toBe(false);
		const stopBtn = document.createElement("button");
		stopBtn.setAttribute("aria-label", "Stop response");
		document.body.appendChild(stopBtn);
		expect(adapter.isGenerating()).toBe(true);
	});

	it("ignores sidebar conversation actions menu buttons whose aria-label contains send keywords", () => {
		document.body.innerHTML = `
			<gem-nav-list-item data-test-id="conversation" data-conversation-id="c_2e78a65dad4c213c">
				<a href="/app/2e78a65dad4c213c" aria-label="关于发送消息的调试">关于发送消息的调试</a>
				<div class="hovered-trailing-content">
					<gem-icon-button data-test-id="actions-menu-button" class="gem-conversation-actions-menu-button">
						<button id="sidebar-menu-btn" class="mat-mdc-menu-trigger" aria-label="“关于发送消息的调试”的更多选项" aria-haspopup="menu" aria-expanded="false">
							<mat-icon data-mat-icon-name="more_vert"></mat-icon>
						</button>
					</gem-icon-button>
				</div>
			</gem-nav-list-item>
			<main>
				<div class="composer">
					<rich-textarea>
						<div class="ql-editor" contenteditable="true" role="textbox"><p>你好</p></div>
					</rich-textarea>
					<button id="real-send-btn" class="send-button" aria-label="发送">发送</button>
				</div>
			</main>
		`;
		const adapter = new GeminiSiteAdapter(document);
		const sidebarMenuBtn = document.getElementById("sidebar-menu-btn") as HTMLButtonElement;
		const realSendBtn = document.getElementById("real-send-btn") as HTMLButtonElement;

		let sidebarClicks = 0;
		let sendClicks = 0;
		sidebarMenuBtn.addEventListener("click", () => {
			sidebarClicks += 1;
		});
		realSendBtn.addEventListener("click", () => {
			sendClicks += 1;
		});

		expect(adapter.matchesSendButton(sidebarMenuBtn)).toBe(false);
		expect(adapter.matchesSendButton(realSendBtn)).toBe(true);

		// 即使真实发送按钮暂时被禁用，也不得误点侧边栏菜单按钮
		realSendBtn.setAttribute("aria-disabled", "true");
		expect(adapter.triggerNativeSend()).toBe(true);
		expect(sidebarClicks).toBe(0);
		expect(sendClicks).toBe(0);

		realSendBtn.removeAttribute("aria-disabled");
		expect(adapter.triggerNativeSend()).toBe(true);
		expect(sidebarClicks).toBe(0);
		expect(sendClicks).toBe(1);
	});
});
