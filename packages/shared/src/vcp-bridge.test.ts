import { describe, expect, it } from "vitest";
import {
	VcpBridgeProtocolError,
	cleanVcpPersonaText,
	parseVcpAgentBindingCreateInput,
	parseVcpAgentBindingUpdateInput,
	parseVcpBridgeConfigInput,
	parseVcpDiaryWriteInput,
	parseVcpMemorySearchInput,
	parseVcpOneRingReadInput,
	parseVcpOneRingSyncInput,
	validateVcpBridgeUrl,
} from "./vcp-bridge.js";

describe("vcp-bridge shared contracts", () => {
	it("validates URLs with loopback / HTTPS default and allowPrivateHttp opt-in", () => {
		expect(validateVcpBridgeUrl("http://127.0.0.1:6005/")).toBe(
			"http://127.0.0.1:6005",
		);
		expect(validateVcpBridgeUrl("https://vcp.example.com/api/")).toBe(
			"https://vcp.example.com/api",
		);
		expect(() => validateVcpBridgeUrl("http://192.168.1.50:6005")).toThrow(
			VcpBridgeProtocolError,
		);
		expect(
			validateVcpBridgeUrl("http://192.168.1.50:6005", {
				allowPrivateHttp: true,
			}),
		).toBe("http://192.168.1.50:6005");
		expect(() =>
			validateVcpBridgeUrl("http://169.254.169.254/latest", {
				allowPrivateHttp: true,
			}),
		).toThrow(VcpBridgeProtocolError);
		expect(() =>
			validateVcpBridgeUrl("https://user:pass@vcp.example.com"),
		).toThrow(VcpBridgeProtocolError);
	});

	it("parses bridge config update and rejects invalid URL", () => {
		const cfg = parseVcpBridgeConfigInput({
			enabled: true,
			vcpUrl: "http://localhost:6005/",
			humanToolUrl: "http://127.0.0.1:6007/",
			memoryToken: "secret-mem",
			humanToolToken: "",
			allowPrivateHttp: false,
			defaultFrontendSource: "VCPDeck",
		});
		expect(cfg.enabled).toBe(true);
		expect(cfg.vcpUrl).toBe("http://localhost:6005");
		expect(cfg.memoryToken).toBe("secret-mem");
		expect(cfg.humanToolToken).toBeNull();

		expect(() =>
			parseVcpBridgeConfigInput({
				allowPrivateHttp: false,
				vcpUrl: "http://10.0.0.8:6005",
			}),
		).toThrow(VcpBridgeProtocolError);
	});

	it("parses agent binding create & update inputs cleanly", () => {
		const created = parseVcpAgentBindingCreateInput({
			name: "Kerr",
			diaries: "Kerr, 公共的知识, Kerr",
			coreTags: ["VCPDeck", "ProjectForge"],
			defaultK: 8,
			personaText: "你是严谨的工程协作助手。\r\n\r\n只陈述已验证事实。",
			autoSyncProjectForgeReport: true,
		});
		expect(created.name).toBe("Kerr");
		expect(created.diaries).toEqual(["Kerr", "公共的知识"]);
		expect(created.defaultK).toBe(8);
		expect(created.personaText).toBe("你是严谨的工程协作助手。\n\n只陈述已验证事实。");

		const patch = parseVcpAgentBindingUpdateInput({
			oneRingReadLimit: 20,
			autoDiaryEnabled: false,
			personaText: "   ",
		});
		expect(patch.oneRingReadLimit).toBe(20);
		expect(patch.autoDiaryEnabled).toBe(false);
		expect(patch.personaText).toBeNull();

		expect(() =>
			parseVcpAgentBindingCreateInput({ name: "../escape" }),
		).toThrow(VcpBridgeProtocolError);

		const cleaned = cleanVcpPersonaText(
			"<---VCP记忆思维区Start--->secret<---VCP记忆思维区End--->\n我是 Kerr {{placeholder}} [[Tag]] 《《Tool》》\n\n\n保持简洁。",
		);
		expect(cleaned).not.toContain("secret");
		expect(cleaned).not.toContain("{{");
		expect(cleaned).not.toContain("[[");
		expect(cleaned).not.toContain("《《");
		expect(cleaned).toContain("我是 Kerr");
		expect(cleaned).toContain("保持简洁。");
	});

	it("validates memory search, diary write and OneRing inputs", () => {
		const search = parseVcpMemorySearchInput({
			query: "分布式 ProjectForge 架构决策",
			agentName: "Kerr",
			k: 5,
			associate: true,
			metaThinking: { pool: "default", group: true },
			conversation: [
				{ role: "user", content: "  继续讨论  " },
				{ role: "assistant", content: "收到，看下状态" },
			],
		});
		expect(search.metaThinking).toEqual({ pool: "default", group: true });
		expect(search.conversation).toEqual([
			{ role: "user", content: "继续讨论" },
			{ role: "assistant", content: "收到，看下状态" },
		]);

		expect(() =>
			parseVcpMemorySearchInput({
				query: "bad role",
				conversation: [{ role: "tool", content: "nope" }],
			}),
		).toThrow(VcpBridgeProtocolError);

		const diaryCreate = parseVcpDiaryWriteInput({
			agentName: "Kerr",
			title: "ADR-0077 总结",
			content: "完成 VCPBridge 服务端桥接。",
			tags: ["VCPDeck", "ADR-0077"],
		});
		expect(diaryCreate.mode).toBe("create");
		expect(diaryCreate.tags).toEqual(["VCPDeck", "ADR-0077"]);

		expect(() =>
			parseVcpDiaryWriteInput({
				agentName: "Kerr",
				content: "no tags here",
			}),
		).toThrow(VcpBridgeProtocolError);

		expect(() =>
			parseVcpDiaryWriteInput({
				agentName: "Kerr",
				mode: "update",
				target: "too short",
				replace: "new",
			}),
		).toThrow(VcpBridgeProtocolError);

		const readInput = parseVcpOneRingReadInput({
			agentName: "Kerr",
			limit: 12,
			sinceId: 40,
			excludeSource: "ClaudeCode",
		});
		expect(readInput).toEqual({
			agentName: "Kerr",
			limit: 12,
			sinceId: 40,
			excludeSource: "ClaudeCode",
		});

		const syncInput = parseVcpOneRingSyncInput({
			agentName: "Kerr",
			assistantText: "已提交验收报告",
		});
		expect(syncInput.agentName).toBe("Kerr");
		expect(() =>
			parseVcpOneRingSyncInput({ agentName: "Kerr" }),
		).toThrow(VcpBridgeProtocolError);
	});
});
