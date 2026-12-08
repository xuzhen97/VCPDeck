import { wrapVcpContextBlock } from "@vcpdeck/shared";
import { describe, expect, it } from "vitest";
import { GeminiSiteAdapter } from "../src/content/adapters/gemini.js";
import { ContextFoldRenderer } from "../src/content/context-folder.js";

describe("ContextFoldRenderer", () => {
	it("folds delimited context blocks into a single toggleable mint badge idempotently", () => {
		const wrapped = wrapVcpContextBlock(
			{
				kind: "recall",
				agent: "Kerr",
				recall: 2,
				onering: 1,
				meta: true,
			},
			"[vcp-memory-recall · Kerr]\n#1|Kerr的知识|note.txt\n关键结论",
			"今天继续推进扩展单测",
		);

		document.body.innerHTML = `
			<user-query data-turn-id="u-fold">
				<div class="query-text"></div>
			</user-query>
		`;
		const queryText = document.querySelector<HTMLElement>(".query-text")!;
		queryText.textContent = wrapped;

		const adapter = new GeminiSiteAdapter(document);
		const folder = new ContextFoldRenderer(adapter, document);

		expect(folder.scanAndFold()).toBe(1);
		// 幂等重复扫描不重复挂载
		expect(folder.scanAndFold()).toBe(0);

		const pill = document.querySelector<HTMLButtonElement>(".vcpdeck-ctx-pill")!;
		const pre = document.querySelector<HTMLPreElement>(".vcpdeck-ctx-body")!;
		const clean = document.querySelector<HTMLElement>(".vcpdeck-clean-user-text")!;

		expect(pill.textContent).toContain("VCP 召回 · Kerr · 2 条记忆 · 1 条流水 · Meta");
		expect(clean.textContent).toBe("今天继续推进扩展单测");
		expect(queryText.classList.contains("vcpdeck-orig-hidden")).toBe(true);
		expect(pre.dataset.open).toBe("false");

		// 点击展开/收起
		pill.click();
		expect(pre.dataset.open).toBe("true");
		expect(pre.textContent).toContain("关键结论");
		pill.click();
		expect(pre.dataset.open).toBe("false");

		// 卸载恢复原文展示
		folder.unfoldAll();
		expect(document.querySelector(".vcpdeck-ctx-pill")).toBeNull();
		expect(queryText.classList.contains("vcpdeck-orig-hidden")).toBe(false);
	});
});
