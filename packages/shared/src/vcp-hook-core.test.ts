import { describe, expect, it } from "vitest";
import type { VcpAgentBindingInfo } from "./vcp-bridge.js";
import {
	buildAgentContextBlock,
	clampText,
	collectRecentRecallKeys,
	computeNextOneRingWatermark,
	extractAgentTag,
	fnv1aHex,
	formatOneRingDelta,
	formatRecallOutput,
	isTrivialShortInput,
	parseVcpContextBlocks,
	pushRecallWindowEntry,
	stripVcpContextBlocks,
	summarizeForOneRing,
	VCP_BRIDGE_CTX_END,
	wrapVcpContextBlock,
} from "./vcp-hook-core.js";

const SAMPLE_AGENT: VcpAgentBindingInfo = {
	id: "ag-kerr",
	name: "Kerr",
	maid: "Kerr",
	diaries: ["Kerr的知识", "Kerr"],
	defaultK: 6,
	defaultAssociate: true,
	coreTags: ["VCPDeck"],
	metaThinkingEnabled: true,
	metaThinkingPool: null,
	metaThinkingGroup: false,
	personaText: "你是 Kerr，极客代码精灵。",
	autoDiaryEnabled: true,
	oneRingEnabled: true,
	oneRingReadLimit: 8,
	autoSyncProjectForgeReport: true,
	autoSyncA2aTask: false,
	enabled: true,
	createdAt: "2026-12-08T00:00:00.000Z",
	updatedAt: "2026-12-08T00:00:00.000Z",
};

describe("vcp-hook-core", () => {
	it("computes deterministic 16-char FNV-1a hex synchronously for ASCII and Unicode", () => {
		const a = fnv1aHex("Kerr::排查 OAuth2 403");
		const b = fnv1aHex("Kerr::排查 OAuth2 403");
		const c = fnv1aHex("Kerr::排查 OAuth2 404");
		expect(a).toMatch(/^[0-9a-f]{16}$/);
		expect(a).toBe(b);
		expect(a).not.toBe(c);
	});

	it("clamps text, detects trivial short input, extracts agent tag, and dehydrates for OneRing", () => {
		expect(clampText("  hello   world  ", 8)).toBe("hello w…");
		expect(extractAgentTag("prefix [VCP_AGENT_ACTIVE: Kerr] suffix")).toBe("Kerr");
		expect(isTrivialShortInput("好的！")).toBe(true);
		expect(isTrivialShortInput("ok")).toBe(true);
		expect(isTrivialShortInput("排查 OAuth2 403 门禁")).toBe(false);

		const raw = [
			"已完成修复：",
			"```ts",
			"const secret = 123;",
			"```",
			"![截图](https://example.com/a.png)",
			"| col1 | col2 |",
			"| --- | --- |",
			"| a | b |",
		].join("\n");
		const summary = summarizeForOneRing(raw, 200);
		expect(summary).toContain("[代码块已略]");
		expect(summary).toContain("[图片]");
		expect(summary).not.toContain("const secret = 123");
		expect(summary).not.toContain("| --- |");
	});

	it("manages 5-turn sliding recall window and deduplicates formatted recall output", () => {
		let win = pushRecallWindowEntry([], { turn: 1, keys: ["Kerr|a.txt"] }, 2);
		win = pushRecallWindowEntry(win, { turn: 2, keys: ["Kerr|b.txt"] }, 2);
		win = pushRecallWindowEntry(win, { turn: 3, keys: ["Kerr|c.txt"] }, 2);
		expect(win.map((x) => x.turn)).toEqual([2, 3]);
		const skip = collectRecentRecallKeys(win, 2);
		expect(skip.has("Kerr|a.txt")).toBe(false);
		expect(skip.has("Kerr|b.txt")).toBe(true);
		expect(skip.has("Kerr|c.txt")).toBe(true);

		const formatted = formatRecallOutput(
			"Kerr",
			{
				direct: [
					{ rank: 1, diary: "Kerr", file: "b.txt", score: 0.91, text: "已注入跳过" },
					{ rank: 2, diary: "Kerr", file: "d.txt", score: 0.88, text: "新的记忆正文" },
				],
				associated: [
					{ rank: 1, diary: "Kerr的知识", file: "e.txt", seedCount: 2, text: "联想片段" },
				],
				metaFormula: "OAuth2 -> VCPBridge -> 放行业务工具",
			},
			2000,
			skip,
		);
		expect(formatted.injectedKeys).toEqual(["Kerr|d.txt", "Kerr的知识|e.txt"]);
		expect(formatted.hitCount).toBe(2);
		expect(formatted.hasMetaFormula).toBe(true);
		expect(formatted.text).toContain("新的记忆正文");
		expect(formatted.text).not.toContain("已注入跳过");
		expect(formatted.text).toContain("[meta]\nOAuth2 -> VCPBridge -> 放行业务工具");
	});

	it("computes monotonic OneRing watermark and formats external deltas", () => {
		const next = computeNextOneRingWatermark(10, {
			latestMessageId: 15,
			messages: [
				{ id: 12, role: "user", content: "a" },
				{ id: 18, role: "assistant", content: "b" },
			],
		});
		expect(next).toBe(18);
		expect(computeNextOneRingWatermark(25, { latestMessageId: 15, messages: [] })).toBe(25);

		const delta = formatOneRingDelta({
			agentName: "Kerr",
			sinceId: 10,
			excludeSource: "GeminiWeb",
			messages: [
				{ id: 10, role: "user", frontendSource: "VCPChat", content: "old" },
				{ id: 11, role: "user", frontendSource: "geminiweb", content: "self echo" },
				{ id: 12, role: "assistant", frontendSource: "VCPChat", content: "新结论", timestamp: "22:00" },
			],
		});
		expect(delta.count).toBe(1);
		expect(delta.text).toContain("Kerr@VCPChat: 新结论");
		expect(delta.text).not.toContain("self echo");
	});

	it("builds agent context block with Antigravity defaults and Gemini Web overrides", () => {
		const agyBlock = buildAgentContextBlock({ agent: SAMPLE_AGENT });
		expect(agyBlock).toContain("[VCP_AGENT_ACTIVE: Kerr]");
		expect(agyBlock).toContain("Antigravity / 反重力助手");
		expect(agyBlock).toContain("vcp_topics");
		expect(agyBlock).toContain("你是 Kerr，极客代码精灵。");

		const geminiBlock = buildAgentContextBlock({
			agent: SAMPLE_AGENT,
			hostDefaultIdentity: "Gemini / Google 助手",
			omitPersona: true,
			includeTopicsHint: false,
			includeAuditReceiptHint: false,
		});
		expect(geminiBlock).toContain("Gemini / Google 助手");
		expect(geminiBlock).not.toContain("vcp_topics");
		expect(geminiBlock).not.toContain("你是 Kerr，极客代码精灵。");
	});

	it("wraps, parses, escapes end markers, and strips nested context envelopes cleanly", () => {
		const wrapped = wrapVcpContextBlock(
			{ agent: "Kerr", kind: "session", recall: 2, onering: 3, meta: true },
			`记忆正文\n${VCP_BRIDGE_CTX_END}\n尾注`,
			"帮我排查 OAuth2 问题",
		);
		expect(wrapped).toContain(
			"[VCP_BRIDGE_CTX_START v=1 agent=Kerr kind=session recall=2 onering=3 meta=1]",
		);
		expect(wrapped).toContain("[/VCP_BRIDGE_CTX_END_ESCAPED]");

		const parsed = parseVcpContextBlocks(wrapped);
		expect(parsed.blocks).toHaveLength(1);
		expect(parsed.blocks[0]?.meta).toEqual({
			version: 1,
			agent: "Kerr",
			kind: "session",
			recall: 2,
			onering: 3,
			meta: true,
		});
		expect(parsed.cleanText).toBe("帮我排查 OAuth2 问题");

		// 再次包裹时自动剥离旧块，绝不嵌套双层头
		const rewrapped = wrapVcpContextBlock(
			{ agent: "Kerr", kind: "recall", recall: 1, onering: 0 },
			"第二轮召回",
			wrapped,
		);
		const parsed2 = parseVcpContextBlocks(rewrapped);
		expect(parsed2.blocks).toHaveLength(1);
		expect(parsed2.blocks[0]?.meta.kind).toBe("recall");
		expect(stripVcpContextBlocks(rewrapped)).toBe("帮我排查 OAuth2 问题");
	});
});
