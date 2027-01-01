import { describe, expect, it } from "vitest";
import {
	LlmProviderProtocolError,
	parseLlmModelProfileCreateInput,
	parseLlmModelProfileUpdateInput,
} from "./llm-provider.js";

describe("llm-provider contracts", () => {
	it("接受合法的模型创建入参", () => {
		const parsed = parseLlmModelProfileCreateInput({
			slug: "flash-small",
			name: "Gemini Flash 小模型",
			tier: "small",
			protocol: "openai-compatible",
			baseUrl: "https://api.example.com/v1/",
			model: "gemini-flash",
			apiKey: "sk-test-123",
			timeoutMs: 30_000,
			maxOutputTokens: 2048,
			temperature: 0.2,
		});
		expect(parsed.baseUrl).toBe("https://api.example.com/v1");
		expect(parsed.tier).toBe("small");
	});

	it("拒绝未知字段、非法 URL 与越界温度", () => {
		expect(() =>
			parseLlmModelProfileCreateInput({
				slug: "x",
				name: "X",
				baseUrl: "https://api.example.com/v1",
				model: "m",
				extra: 1,
			}),
		).toThrow(LlmProviderProtocolError);

		expect(() =>
			parseLlmModelProfileCreateInput({
				slug: "x",
				name: "X",
				baseUrl: "ftp://api.example.com/v1",
				model: "m",
			}),
		).toThrow(LlmProviderProtocolError);

		expect(() =>
			parseLlmModelProfileUpdateInput({ temperature: 3 }),
		).toThrow(LlmProviderProtocolError);
	});

	it("拒绝空更新体", () => {
		expect(() => parseLlmModelProfileUpdateInput({})).toThrow(
			LlmProviderProtocolError,
		);
	});

	it("支持合法 reasoningEffort 并拒绝非法值", () => {
		const created = parseLlmModelProfileCreateInput({
			slug: "qwen4",
			name: "Qwen4",
			baseUrl: "http://127.0.0.1:8080/v1",
			model: "qwen4-35b-a3b",
			reasoningEffort: "low",
		});
		expect(created.reasoningEffort).toBe("low");
		const cleared = parseLlmModelProfileUpdateInput({ reasoningEffort: null });
		expect(cleared.reasoningEffort).toBeNull();
		expect(() =>
			parseLlmModelProfileUpdateInput({ reasoningEffort: "ultra" }),
		).toThrow(LlmProviderProtocolError);
	});
});
