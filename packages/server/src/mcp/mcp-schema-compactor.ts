/**
 * MCP 工具名规范化、Schema 瘦身压缩、风险推断与轻量参数预校验（ADR-0068）。
 *
 * 目标：显著降低工具元数据在 LLM 上下文中的 Token 消耗，并确保暴露名符合主流
 * Function Calling 接口的 `^[a-zA-Z0-9_-]{1,64}$` 限制。
 */
import { createHash } from "node:crypto";
import { MCP_LIMITS, type McpToolRiskLevel } from "@vcpdeck/shared";

const MAX_SUMMARY_CHARS = 100;
const MAX_TOOL_DESC_CHARS = 320;
const MAX_PROP_DESC_CHARS = 160;

/** 截断字符串并保留可读省略号。 */
export function truncateText(text: string, maxChars: number): string {
	const compact = text.replace(/\s+/g, " ").trim();
	if (compact.length <= maxChars) return compact;
	return `${compact.slice(0, Math.max(0, maxChars - 1))}…`;
}

/** 提取单行极简摘要。 */
export function buildToolSummary(description: string, rawName: string): string {
	const firstLine = description
		.split(/\r?\n/)
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	return truncateText(firstLine ?? rawName, MAX_SUMMARY_CHARS);
}

/**
 * 规范化对外暴露的工具名：`<upstreamSlug>__<sanitizedRawName>`，长度不超过 64 字符。
 * 超长时截取前缀并附加 8 位确定性短哈希以防冲突。
 */
export function normalizeExposedToolName(
	upstreamSlug: string,
	rawName: string,
): string {
	const cleanRaw = rawName.replace(/[^a-zA-Z0-9_-]/g, "_");
	const full = `${upstreamSlug}__${cleanRaw}`;
	if (full.length <= MCP_LIMITS.maxToolNameLength) return full;

	const hash = createHash("sha256")
		.update(`${upstreamSlug}::${rawName}`)
		.digest("hex")
		.slice(0, 8);
	const prefixBudget = MCP_LIMITS.maxToolNameLength - 9; // `_${hash}`
	const prefix = full.slice(0, Math.max(1, prefixBudget));
	return `${prefix}_${hash}`;
}

/** 根据工具名和 MCP annotations 推断风险级别。 */
export function inferToolRiskLevel(
	rawName: string,
	annotations?: unknown,
): McpToolRiskLevel {
	if (typeof annotations === "object" && annotations !== null) {
		const ann = annotations as Record<string, unknown>;
		if (ann.destructiveHint === true) return "write";
		if (ann.readOnlyHint === true) return "read";
	}
	const lower = rawName.toLowerCase();
	if (
		/^(get|list|read|search|find|query|stat|inspect|describe|fetch|show)_/.test(
			lower,
		) ||
		/(read|list|get|search|query)/.test(lower)
	) {
		if (!/(write|create|update|delete|remove|run|exec|cancel|set|put)/.test(lower)) {
			return "read";
		}
	}
	if (
		/(write|create|update|delete|remove|drop|run|exec|cancel|kill|mkdir|move|import|share|revoke|apply|send|dispatch)/.test(
			lower,
		)
	) {
		return "write";
	}
	return "unknown";
}

const STRIPPED_SCHEMA_KEYS = new Set([
	"$schema",
	"$id",
	"$comment",
	"examples",
	"title",
]);

function compactSchemaNode(node: unknown, depth: number): unknown {
	if (depth > 8) return node;
	if (Array.isArray(node)) {
		return node.map((item) => compactSchemaNode(item, depth + 1));
	}
	if (typeof node !== "object" || node === null) return node;

	const src = node as Record<string, unknown>;
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(src)) {
		if (STRIPPED_SCHEMA_KEYS.has(key)) continue;
		if (key === "description" && typeof value === "string") {
			out[key] = truncateText(value, MAX_PROP_DESC_CHARS);
			continue;
		}
		if (key === "additionalProperties" && value === false && depth > 0) {
			continue;
		}
		out[key] = compactSchemaNode(value, depth + 1);
	}
	return out;
}

/** 对上游工具 inputSchema 进行瘦身压缩，并计算确定性哈希。 */
export function compactToolSchema(
	rawDescription: string | undefined,
	rawSchema: unknown,
): {
	description: string;
	summary: string;
	compactedSchema: Record<string, unknown>;
	schemaHash: string;
} {
	const descText = typeof rawDescription === "string" ? rawDescription : "";
	const description = truncateText(descText, MAX_TOOL_DESC_CHARS);
	const summary = buildToolSummary(descText, "");
	const baseSchema =
		typeof rawSchema === "object" && rawSchema !== null && !Array.isArray(rawSchema)
			? (rawSchema as Record<string, unknown>)
			: { type: "object", properties: {} };
	const compacted = compactSchemaNode(baseSchema, 0) as Record<string, unknown>;
	if (!compacted.type) compacted.type = "object";
	const canonical = JSON.stringify({ description, compacted });
	const schemaHash = createHash("sha256")
		.update(canonical)
		.digest("hex")
		.slice(0, 16);
	return { description, summary, compactedSchema: compacted, schemaHash };
}

/**
 * 轻量 JSON Schema 顶层参数预校验。
 *
 * 在 `mcp_call_tool` 打向上游前拦截明显的必填项缺失与基础类型错误，
 * 返回可读报错列表（供调用方一跳修正参数）。
 */
export function validateToolArguments(
	schema: Record<string, unknown>,
	args: unknown,
): string[] {
	if (args === undefined) args = {};
	if (typeof args !== "object" || args === null || Array.isArray(args)) {
		return ["arguments 必须是 JSON 对象"];
	}
	const record = args as Record<string, unknown>;
	const errors: string[] = [];

	const required = Array.isArray(schema.required)
		? schema.required.filter((x): x is string => typeof x === "string")
		: [];
	for (const field of required) {
		if (!(field in record) || record[field] === undefined) {
			errors.push(`缺少必填参数: ${field}`);
		}
	}

	const props =
		typeof schema.properties === "object" && schema.properties !== null
			? (schema.properties as Record<string, unknown>)
			: {};
	for (const [key, val] of Object.entries(record)) {
		if (val === undefined) continue;
		const propSchema = props[key];
		if (typeof propSchema !== "object" || propSchema === null) continue;
		const expectedType = (propSchema as { type?: unknown }).type;
		if (expectedType === "string" && typeof val !== "string") {
			errors.push(`参数 ${key} 期望 string`);
		} else if (
			expectedType === "number" &&
			(typeof val !== "number" || !Number.isFinite(val))
		) {
			errors.push(`参数 ${key} 期望 number`);
		} else if (
			expectedType === "integer" &&
			(typeof val !== "number" || !Number.isInteger(val))
		) {
			errors.push(`参数 ${key} 期望 integer`);
		} else if (expectedType === "boolean" && typeof val !== "boolean") {
			errors.push(`参数 ${key} 期望 boolean`);
		} else if (expectedType === "array" && !Array.isArray(val)) {
			errors.push(`参数 ${key} 期望 array`);
		} else if (
			expectedType === "object" &&
			(typeof val !== "object" || val === null || Array.isArray(val))
		) {
			errors.push(`参数 ${key} 期望 object`);
		}
	}

	return errors;
}

/** 按字节上限执行 UTF-8 安全截断，避免切碎多字节字符。 */
export function truncateUtf8Output(
	text: string,
	maxBytes: number,
): { text: string; bytes: number; truncated: boolean } {
	const raw = Buffer.from(text, "utf8");
	if (raw.length <= maxBytes) {
		return { text, bytes: raw.length, truncated: false };
	}
	const notice = `\n\n[VCPDeck MCP Output Guard] 输出已截断：原始 ${raw.length} 字节，已保留前 ${maxBytes} 字节。请缩小查询范围或使用分页/路径过滤参数。`;
	const sliceBudget = Math.max(256, maxBytes);
	let end = sliceBudget;
	// 回退到 UTF-8 字符边界（跳过续字节 10xxxxxx）
	while (end > 0 && (raw[end]! & 0xc0) === 0x80) {
		end--;
	}
	const kept = raw.subarray(0, end).toString("utf8");
	return {
		text: `${kept}${notice}`,
		bytes: raw.length,
		truncated: true,
	};
}
