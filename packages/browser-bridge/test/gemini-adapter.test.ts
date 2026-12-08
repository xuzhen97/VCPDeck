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
});
