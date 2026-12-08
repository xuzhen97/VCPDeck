import {
	fnv1aHex,
	parseVcpContextBlocks,
	type VcpParsedContextBlock,
} from "@vcpdeck/shared";
import type { SiteAdapter } from "./adapters/types.js";

const FOLD_STYLE_ID = "vcpdeck-bridge-fold-styles";
const FOLD_WRAPPER_CLASS = "vcpdeck-folded-turn";

const FOLD_CSS = `
.vcpdeck-folded-turn {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.vcpdeck-ctx-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid rgba(126, 231, 196, 0.36);
  background: rgba(18, 34, 29, 0.88);
  color: #7ee7c4;
  font-family: ui-monospace, "Cascadia Code", monospace;
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
  user-select: none;
}
.vcpdeck-ctx-pill:hover {
  background: rgba(24, 48, 41, 0.95);
  border-color: #7ee7c4;
}
.vcpdeck-ctx-body {
  display: none;
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px dashed rgba(126, 231, 196, 0.32);
  background: rgba(14, 22, 19, 0.92);
  color: #cfe9df;
  font-family: ui-monospace, "Cascadia Code", monospace;
  font-size: 11.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 320px;
  overflow: auto;
}
.vcpdeck-ctx-body[data-open="true"] {
  display: block;
}
.vcpdeck-clean-user-text {
  white-space: pre-wrap;
  word-break: break-word;
}
.vcpdeck-orig-hidden {
  display: none !important;
}
`;

function formatBadgeSummary(blocks: VcpParsedContextBlock[]): string {
	const first = blocks[0]?.meta;
	const agent = first?.agent || "VCP";
	const kindLabel = first?.kind === "session" ? "冷启动" : "召回";
	const parts: string[] = [`VCP ${kindLabel}`, agent];
	const totalRecall = blocks.reduce((acc, b) => acc + (b.meta.recall || 0), 0);
	const totalOneRing = blocks.reduce((acc, b) => acc + (b.meta.onering || 0), 0);
	if (totalRecall > 0) parts.push(`${totalRecall} 条记忆`);
	if (totalOneRing > 0) parts.push(`${totalOneRing} 条流水`);
	if (blocks.some((b) => b.meta.meta)) parts.push("Meta");
	return parts.join(" · ");
}

/**
 * 用户气泡定界上下文折叠渲染器：
 * - 非破坏性隐藏原始节点（保留原文于 `root.dataset.vcpRawText` 供适配器读取）；
 * - 注入薄荷绿单行徽章（可点击展开/收起注入正文）+ 纯净用户提问节点；
 * - 使用 `data-vcp-folded="<hash>"` 幂等标记避免 MutationObserver 反复重绘。
 */
export class ContextFoldRenderer {
	private readonly doc: Document;
	private enabled = true;

	constructor(
		private readonly adapter: SiteAdapter,
		doc: Document = document,
	) {
		this.doc = doc;
	}

	setEnabled(enabled: boolean): void {
		this.enabled = enabled;
		if (!enabled) {
			this.unfoldAll();
		} else {
			this.scanAndFold();
		}
	}

	ensureStyles(): void {
		if (this.doc.getElementById(FOLD_STYLE_ID)) return;
		const style = this.doc.createElement("style");
		style.id = FOLD_STYLE_ID;
		style.textContent = FOLD_CSS;
		(this.doc.head || this.doc.documentElement).appendChild(style);
	}

	/** 扫描全部用户气泡并幂等折叠包含定界块的条目，返回本次新折叠数。 */
	scanAndFold(): number {
		if (!this.enabled) return 0;
		this.ensureStyles();

		const turns = this.adapter.listUserTurns();
		let foldedNow = 0;

		for (const turn of turns) {
			const parsed = parseVcpContextBlocks(turn.rawText);
			if (parsed.blocks.length === 0) continue;

			const hash = fnv1aHex(turn.rawText);
			if (turn.root.dataset.vcpFolded === hash) {
				continue;
			}

			// 持久化原文（非破坏性，保证后续剥离与二次扫描稳定）
			turn.root.dataset.vcpRawText = turn.rawText;
			turn.root.dataset.vcpFolded = hash;

			// 清理旧包装（同一气泡内容变化时重建）
			const oldWrapper = turn.root.querySelector(`.${FOLD_WRAPPER_CLASS}`);
			if (oldWrapper) oldWrapper.remove();

			turn.textEl.classList.add("vcpdeck-orig-hidden");

			const wrapper = this.doc.createElement("div");
			wrapper.className = FOLD_WRAPPER_CLASS;

			const pill = this.doc.createElement("button");
			pill.type = "button";
			pill.className = "vcpdeck-ctx-pill";
			pill.setAttribute("aria-expanded", "false");
			pill.textContent = `▸ ${formatBadgeSummary(parsed.blocks)}`;

			const pre = this.doc.createElement("pre");
			pre.className = "vcpdeck-ctx-body";
			pre.dataset.open = "false";
			pre.textContent = parsed.blocks.map((b) => b.body).join("\n\n---\n\n");

			pill.addEventListener("click", (ev) => {
				ev.stopPropagation();
				const nextOpen = pre.dataset.open !== "true";
				pre.dataset.open = nextOpen ? "true" : "false";
				pill.setAttribute("aria-expanded", nextOpen ? "true" : "false");
				pill.textContent = `${nextOpen ? "▾" : "▸"} ${formatBadgeSummary(parsed.blocks)}`;
			});

			wrapper.appendChild(pill);
			wrapper.appendChild(pre);

			if (parsed.cleanText) {
				const cleanEl = this.doc.createElement("div");
				cleanEl.className = "vcpdeck-clean-user-text";
				cleanEl.textContent = parsed.cleanText;
				wrapper.appendChild(cleanEl);
			}

			turn.textEl.insertAdjacentElement("afterend", wrapper);
			foldedNow += 1;
		}

		return foldedNow;
	}

	/** 关闭折叠或卸载时恢复原始用户气泡显示。 */
	unfoldAll(): void {
		for (const wrapper of this.doc.querySelectorAll(`.${FOLD_WRAPPER_CLASS}`)) {
			wrapper.remove();
		}
		for (const hidden of this.doc.querySelectorAll(".vcpdeck-orig-hidden")) {
			hidden.classList.remove("vcpdeck-orig-hidden");
		}
		for (const node of this.doc.querySelectorAll<HTMLElement>("[data-vcp-folded]")) {
			delete node.dataset.vcpFolded;
		}
	}
}
