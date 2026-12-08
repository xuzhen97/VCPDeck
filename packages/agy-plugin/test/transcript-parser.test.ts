import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { upsertTopic } from "../src/core/studio-store.js";
import {
	extractLatestTurn,
	isManualOneRingSyncCall,
	isSubagentSession,
	readConversationTail,
	resolveConversationAgentName,
	summarizeForOneRing,
} from "../src/core/transcript-parser.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("transcript-parser & session isolation", () => {
	it("detects subagent sessions from hook flags, parent env, or transcript origin", () => {
		expect(isSubagentSession({ hookInput: { isSubagent: true } })).toBe(true);
		expect(
			isSubagentSession({
				hookInput: { conversationId: "c2", rootConversationId: "c1" },
			}),
		).toBe(true);

		const dir = makeTempDir("vcp-agy-sub-");
		const subTranscript = join(dir, "sub.jsonl");
		writeFileSync(
			subTranscript,
			`${JSON.stringify({
				type: "SYSTEM_MESSAGE",
				content: "[Message] timestamp=2026-12-08T00:00:00Z sender=00000000-1111-2222-3333-444444444444 check this",
			})}\n`,
			"utf8",
		);
		expect(
			isSubagentSession({ transcriptPath: subTranscript, isSessionStart: true }),
		).toBe(true);
	});

	it("resolves conversation agent strictly without leaking global activeAgent", () => {
		const dir = makeTempDir("vcp-agy-owner-");
		const transcript = join(dir, "chat.jsonl");
		writeFileSync(
			transcript,
			`${JSON.stringify({
				type: "SYSTEM_MESSAGE",
				content: "[VCP_AGENT_ACTIVE: Nova]\nhello",
			})}\n`,
			"utf8",
		);
		upsertTopic({ id: "conv-1", agentName: "Kerr", title: "测试" }, dir);

		expect(
			resolveConversationAgentName({
				conversationId: "conv-1",
				lastUserInput: "",
				transcriptPath: transcript,
				dataDir: dir,
			}),
		).toBe("Kerr");

		expect(
			resolveConversationAgentName({
				conversationId: "conv-neutral",
				lastUserInput: "普通技术问题",
				transcriptPath: "",
				dataDir: dir,
			}),
		).toBe("");

		expect(
			resolveConversationAgentName({
				conversationId: "conv-1",
				lastUserInput: "[VCP_AGENT_ACTIVE: Kerr]\n切换",
				transcriptPath: transcript,
				dataDir: dir,
			}),
		).toBe("Kerr");
	});

	it("collapses code blocks for OneRing and detects manual sync calls", () => {
		const condensed = summarizeForOneRing(
			"已修复：\n```ts\nconst a = 1;\nconst b = 2;\n```\n\n| A | B |\n|---|---|\n完成\n![shot](/a.png)",
			200,
		);
		expect(condensed).toContain("[代码块已略]");
		expect(condensed).toContain("[图片]");
		expect(condensed).not.toContain("const a = 1");

		expect(isManualOneRingSyncCall({ name: "vcp_onering_sync" })).toBe(true);
		expect(
			isManualOneRingSyncCall({
				name: "call_mcp_tool",
				args: JSON.stringify({ ToolName: "vcp_onering_sync" }),
			}),
		).toBe(true);

		const dir = makeTempDir("vcp-agy-turn-");
		const tPath = join(dir, "turn.jsonl");
		writeFileSync(
			tPath,
			[
				JSON.stringify({
					type: "USER_INPUT",
					step_index: 1,
					content: "<USER_REQUEST>\n帮我看下 VCPBridge 构建报错\n</USER_REQUEST>",
				}),
				JSON.stringify({
					type: "PLANNER_RESPONSE",
					tool_calls: [{ name: "mcp__vcpdeck__vcp_onering_sync" }],
					content: "已处理完成。",
				}),
			].join("\n"),
			"utf8",
		);
		const latest = extractLatestTurn(tPath);
		expect(latest.userText).toBe("帮我看下 VCPBridge 构建报错");
		expect(latest.assistantText).toBe("已处理完成。");
		expect(latest.hasManualOneRingSync).toBe(true);

		const tail = readConversationTail(tPath, 6, 500);
		expect(tail).toHaveLength(2);
	});
});
