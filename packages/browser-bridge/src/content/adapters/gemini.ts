import { fnv1aHex, stripVcpContextBlocks } from "@vcpdeck/shared";
import type {
	ModelTurnHandle,
	SiteAdapter,
	UserTurnHandle,
} from "./types.js";

const EDITOR_SELECTORS = [
	'rich-textarea div.ql-editor[contenteditable="true"]',
	'rich-textarea [contenteditable="true"]',
	'div.ql-editor[contenteditable="true"][role="textbox"]',
	'[role="textbox"][contenteditable="true"]',
	"textarea.text-input-field",
];

const SEND_BUTTON_SELECTORS = [
	'button.send-button:not([aria-disabled="true"]):not([disabled])',
	'button[aria-label*="Send" i]:not([aria-disabled="true"]):not([disabled])',
	'button[aria-label*="发送"]:not([aria-disabled="true"]):not([disabled])',
	'button[aria-label*="Submit" i]:not([aria-disabled="true"]):not([disabled])',
	'button[data-test-id="send-button"]:not([disabled])',
];

const ALL_SEND_BUTTON_SELECTORS = [
	"button.send-button",
	'button[aria-label*="Send" i]',
	'button[aria-label*="发送"]',
	'button[aria-label*="Submit" i]',
	'button[data-test-id="send-button"]',
];

/** 发送按钮绝不可能出现的导航/侧边栏/菜单容器，防止会话标题包含关键字时误点“更多选项”菜单。 */
const NON_SEND_CONTAINER_SELECTOR = [
	"nav",
	"aside",
	'[role="navigation"]',
	"bard-sidenav",
	"side-navigation-content",
	"gem-nav-list-item",
	'[data-test-id="conversation"]',
	'[data-test-id="actions-menu-button"]',
	".gem-conversation-actions-menu-button",
].join(", ");

/** Gemini 输入区容器候选，优先把发送按钮查找限定在编辑器所在输入区内。 */
const COMPOSER_CONTAINER_SELECTORS = [
	"input-area-v2",
	"input-container",
	".input-area-container",
	".input-area",
	".composer",
	"fieldset",
	"form",
];

const STOP_BUTTON_SELECTORS = [
	'button[aria-label*="Stop" i]',
	'button[aria-label*="停止"]',
	'button[data-test-id="stop-button"]',
	"button.stop-button",
];

const USER_TURN_SELECTORS = [
	"user-query",
	'[data-test-id="user-query"]',
	"div.user-query-container",
];

const USER_TEXT_SELECTORS = [
	".query-text",
	"div.query-text-line",
	"[data-test-id='user-query-text']",
	"p",
];

const MODEL_TURN_SELECTORS = [
	"model-response",
	'[data-test-id="model-response"]',
	"response-container",
];

const MODEL_TEXT_SELECTORS = [
	"message-content .markdown",
	"message-content",
	".model-response-text .markdown",
	".model-response-text",
	".response-content .markdown",
];

/** 提取模型正文时排除的思维链/工具调用 UI 噪声节点选择器。 */
const MODEL_NOISE_SELECTORS = [
	"model-thoughts",
	"thought-process",
	'[data-test-id="thoughts"]',
	'[data-test-id="tool-call"]',
	"tool-call-card",
	".thoughts-container",
	".tool-use-container",
	"button",
];

function isVisible(el: HTMLElement | null): boolean {
	if (!el || !el.isConnected) return false;
	if (el.hidden) return false;
	const style = el.style;
	if (style.display === "none" || style.visibility === "hidden") return false;
	return true;
}

function queryFirstVisible(
	root: ParentNode,
	selectors: string[],
): HTMLElement | null {
	for (const sel of selectors) {
		const nodes = root.querySelectorAll<HTMLElement>(sel);
		for (const node of nodes) {
			if (isVisible(node)) return node;
		}
	}
	return null;
}

function extractCleanModelText(textEl: HTMLElement): string {
	const clone = textEl.cloneNode(true) as HTMLElement;
	for (const sel of MODEL_NOISE_SELECTORS) {
		for (const bad of clone.querySelectorAll(sel)) {
			bad.remove();
		}
	}
	return (clone.textContent || "").replace(/\r\n?/g, "\n").trim();
}

/**
 * Gemini Web (`https://gemini.google.com/*`) DOM 适配器。
 * 采用多候选语义选择器回退链，绝不依赖混淆哈希类名。
 */
export class GeminiSiteAdapter implements SiteAdapter {
	readonly id = "gemini" as const;

	constructor(private readonly doc: Document = document) {}

	matchUrl(url: URL): boolean {
		return url.hostname === "gemini.google.com";
	}

	/** 从 `/app/<convId>` 或 `/u/<n>/app/<convId>` 提取稳定会话 ID；`/app` 新会话返回 null。 */
	getConversationId(url: URL): string | null {
		const match = url.pathname.match(/\/app\/([A-Za-z0-9_-]{4,})/);
		return match ? match[1] : null;
	}

	isReady(): boolean {
		return this.getEditor() !== null;
	}

	getEditor(): HTMLElement | null {
		return queryFirstVisible(this.doc, EDITOR_SELECTORS);
	}

	getEditorText(): string {
		const editor = this.getEditor();
		if (!editor) return "";
		if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
			return editor.value || "";
		}
		// 保留 Quill/contenteditable 段落换行语义
		const paragraphs = editor.querySelectorAll("p");
		if (paragraphs.length > 0) {
			const lines: string[] = [];
			for (const p of paragraphs) {
				lines.push((p.textContent || "").replace(/\u200B/g, ""));
			}
			return lines.join("\n").replace(/\n+$/, "");
		}
		return (editor.textContent || "").replace(/\u200B/g, "");
	}

	/** 写入编辑器并派发 input/compositionend 事件激活原生发送按钮；失败返回 false。 */
	setEditorText(text: string): boolean {
		const editor = this.getEditor();
		if (!editor) return false;
		try {
			editor.focus();
			if (
				editor instanceof HTMLTextAreaElement ||
				editor instanceof HTMLInputElement
			) {
				editor.value = text;
				editor.dispatchEvent(new Event("input", { bubbles: true }));
				editor.dispatchEvent(new Event("change", { bubbles: true }));
				return editor.value === text;
			}

			// Quill / contenteditable：逐行写 <p> 避免双换行错乱
			const lines = text.replace(/\r\n?/g, "\n").split("\n");
			editor.textContent = "";
			for (const line of lines) {
				const p = this.doc.createElement("p");
				if (line.length > 0) {
					p.textContent = line;
				} else {
					p.appendChild(this.doc.createElement("br"));
				}
				editor.appendChild(p);
			}
			editor.classList.remove("ql-blank");
			editor.dispatchEvent(
				new InputEvent("input", {
					bubbles: true,
					cancelable: true,
					inputType: "insertText",
					data: text,
				}),
			);
			return this.getEditorText().trim() === text.trim();
		} catch {
			return false;
		}
	}

	matchesSendButton(target: EventTarget | null): boolean {
		if (!(target instanceof Element)) return false;
		for (const sel of ALL_SEND_BUTTON_SELECTORS) {
			const btn = target.closest(sel);
			if (btn && !this.isExcludedSendButton(btn)) return true;
		}
		return false;
	}

	triggerNativeSend(): boolean {
		const btn = this.findVisibleSendButton();
		if (btn) {
			btn.click();
			return true;
		}
		// 回退：在编辑器派发 Enter 键盘事件
		const editor = this.getEditor();
		if (!editor) return false;
		editor.focus();
		const ev = new KeyboardEvent("keydown", {
			key: "Enter",
			code: "Enter",
			keyCode: 13,
			which: 13,
			bubbles: true,
			cancelable: true,
		});
		editor.dispatchEvent(ev);
		return true;
	}

	isGenerating(): boolean {
		if (queryFirstVisible(this.doc, STOP_BUTTON_SELECTORS)) return true;
		// 检查模型回复气泡上是否仍带流式生成属性或活跃进度指示器
		const streaming = this.doc.querySelector(
			'model-response[aria-busy="true"], [data-test-id="model-response"][aria-busy="true"], [data-is-streaming="true"], .tool-call-running',
		);
		return Boolean(streaming);
	}

	listUserTurns(): UserTurnHandle[] {
		const roots = this.collectTurnRoots(USER_TURN_SELECTORS);
		const out: UserTurnHandle[] = [];
		for (let i = 0; i < roots.length; i++) {
			const root = roots[i];
			const textEl = this.pickUserTextEl(root);
			const cachedRaw = root.dataset.vcpRawText;
			const rawText = (cachedRaw ?? textEl.textContent ?? "")
				.replace(/\r\n?/g, "\n")
				.trim();
			const id =
				root.getAttribute("data-turn-id") ||
				root.id ||
				`u-${i}-${fnv1aHex(stripVcpContextBlocks(rawText).slice(0, 80))}`;
			out.push({ id, root, textEl, rawText });
		}
		return out;
	}

	listModelTurns(): ModelTurnHandle[] {
		const roots = this.collectTurnRoots(MODEL_TURN_SELECTORS);
		const out: ModelTurnHandle[] = [];
		for (let i = 0; i < roots.length; i++) {
			const root = roots[i];
			const textEl = this.pickModelTextEl(root);
			const cleanText = extractCleanModelText(textEl);
			const fullText = root.textContent || "";
			const hasManualOneRingSync = /vcp_onering_sync/i.test(fullText);
			const id =
				root.getAttribute("data-turn-id") ||
				root.id ||
				`m-${i}-${fnv1aHex(cleanText.slice(0, 80))}`;
			out.push({ id, root, textEl, cleanText, hasManualOneRingSync });
		}
		return out;
	}

	getFloatingAnchor(): HTMLElement | null {
		return this.doc.body;
	}

	private isStopButton(el: Element): boolean {
		const label = (el.getAttribute("aria-label") || "").toLowerCase();
		return label.includes("stop") || label.includes("停止");
	}

	private isExcludedSendButton(el: Element): boolean {
		if (this.isStopButton(el)) return true;
		if (el.getAttribute("aria-haspopup") === "menu") return true;
		if (el.classList.contains("mat-mdc-menu-trigger")) return true;
		return el.closest(NON_SEND_CONTAINER_SELECTOR) !== null;
	}

	private findVisibleSendButton(): HTMLElement | null {
		const editor = this.getEditor();
		if (editor) {
			for (const containerSel of COMPOSER_CONTAINER_SELECTORS) {
				const scope = editor.closest(containerSel);
				if (!scope) continue;
				const scopedBtn = this.queryFirstVisibleSendButton(scope);
				if (scopedBtn) return scopedBtn;
			}
		}
		return this.queryFirstVisibleSendButton(this.doc);
	}

	private queryFirstVisibleSendButton(root: ParentNode): HTMLElement | null {
		for (const sel of SEND_BUTTON_SELECTORS) {
			const nodes = root.querySelectorAll<HTMLElement>(sel);
			for (const node of nodes) {
				if (isVisible(node) && !this.isExcludedSendButton(node)) {
					return node;
				}
			}
		}
		return null;
	}

	private collectTurnRoots(selectors: string[]): HTMLElement[] {
		for (const sel of selectors) {
			const found = Array.from(this.doc.querySelectorAll<HTMLElement>(sel));
			if (found.length > 0) return found;
		}
		return [];
	}

	private pickUserTextEl(root: HTMLElement): HTMLElement {
		for (const sel of USER_TEXT_SELECTORS) {
			const found = root.querySelector<HTMLElement>(sel);
			if (found) return found;
		}
		return root;
	}

	private pickModelTextEl(root: HTMLElement): HTMLElement {
		for (const sel of MODEL_TEXT_SELECTORS) {
			const found = root.querySelector<HTMLElement>(sel);
			if (found) return found;
		}
		return root;
	}
}
