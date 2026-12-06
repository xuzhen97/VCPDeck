import { describe, expect, it } from "vitest";
import {
	compactToolSchema,
	inferToolRiskLevel,
	normalizeExposedToolName,
	truncateUtf8Output,
	validateToolArguments,
} from "./mcp-schema-compactor.js";

describe("mcp schema compactor & output guard", () => {
	it("normalizes tool names within 64 chars deterministically", () => {
		expect(normalizeExposedToolName("siyuan", "read.note/v1")).toBe(
			"siyuan__read_note_v1",
		);
		const underscoreTool = normalizeExposedToolName(
			"nocturne_memory",
			"read_memory",
		);
		expect(underscoreTool).toBe("nocturne_memory__read_memory");
		expect(underscoreTool.split("__")[0]).toBe("nocturne_memory");
		const longName = "a".repeat(80);
		const normalized = normalizeExposedToolName("upstream", longName);
		expect(normalized.length).toBe(64);
		expect(normalized).toMatch(/^upstream__[a-zA-Z0-9_-]+_[0-9a-f]{8}$/);
		expect(normalizeExposedToolName("upstream", longName)).toBe(normalized);
	});

	it("compacts schemas by stripping noise fields and truncating long descriptions", () => {
		const { description, summary, compactedSchema } = compactToolSchema(
			`${"很长的描述 ".repeat(60)}\n第二行细节`,
			{
				$schema: "http://json-schema.org/draft-07/schema#",
				title: "Input",
				type: "object",
				required: ["query"],
				properties: {
					query: {
						type: "string",
						description: "搜索词 ".repeat(60),
						examples: ["foo"],
					},
				},
			},
		);
		expect(description.length).toBeLessThanOrEqual(320);
		expect(summary.length).toBeLessThanOrEqual(100);
		expect(compactedSchema.$schema).toBeUndefined();
		expect(compactedSchema.title).toBeUndefined();
		const prop = (compactedSchema.properties as Record<string, Record<string, unknown>>)
			.query!;
		expect(prop.examples).toBeUndefined();
		expect((prop.description as string).length).toBeLessThanOrEqual(160);
	});

	it("validates top-level required fields and primitive types", () => {
		const schema = {
			type: "object",
			required: ["clientId", "command"],
			properties: {
				clientId: { type: "string" },
				command: { type: "string" },
				timeout: { type: "integer" },
			},
		};
		expect(
			validateToolArguments(schema, { clientId: "c1", command: "ls", timeout: 5 }),
		).toEqual([]);
		expect(validateToolArguments(schema, { clientId: 123 })).toEqual([
			"缺少必填参数: command",
			"参数 clientId 期望 string",
		]);
	});

	it("infers read/write risk levels", () => {
		expect(inferToolRiskLevel("list_machines")).toBe("read");
		expect(inferToolRiskLevel("run_command")).toBe("write");
		expect(inferToolRiskLevel("custom_op", { readOnlyHint: true })).toBe("read");
		expect(inferToolRiskLevel("custom_op", { destructiveHint: true })).toBe(
			"write",
		);
	});

	it("truncates multi-byte UTF-8 safely without broken replacement characters", () => {
		const text = "银月护道测试".repeat(500);
		const res = truncateUtf8Output(text, 1024);
		expect(res.truncated).toBe(true);
		expect(res.text).not.toContain("\uFFFD");
		expect(res.text).toContain("Output Guard");
	});
});
