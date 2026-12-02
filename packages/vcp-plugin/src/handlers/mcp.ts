import {
	MCP_DEFAULT_PROFILE_SLUG,
	type McpCallToolResult,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import type { VcpResponse } from "../types.js";

function asOptionalString(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function asRequiredString(value: unknown, field: string): string {
	const parsed = asOptionalString(value);
	if (!parsed) {
		throw new Error(`Missing required parameter: ${field}`);
	}
	return parsed;
}

function parseOptionalInt(value: unknown, field: string): number | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	const num = typeof value === "number" ? value : Number(String(value).trim());
	if (!Number.isInteger(num)) {
		throw new Error(`Parameter "${field}" must be an integer`);
	}
	return num;
}

function parseOptionalBoolean(
	value: unknown,
	field: string,
): boolean | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	if (typeof value === "boolean") return value;
	if (typeof value === "string") {
		const lower = value.trim().toLowerCase();
		if (lower === "true" || lower === "1") return true;
		if (lower === "false" || lower === "0") return false;
	}
	throw new Error(`Parameter "${field}" must be a boolean (true/false)`);
}

function parseNamesParam(value: unknown): string[] {
	if (Array.isArray(value)) {
		const list = value
			.filter((item): item is string => typeof item === "string")
			.map((item) => item.trim())
			.filter(Boolean);
		if (list.length === 0) throw new Error("Parameter \"names\" must not be empty");
		return list;
	}
	const raw = asRequiredString(value, "names");
	if (raw.startsWith("[")) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			throw new Error("Parameter \"names\" contains invalid JSON array");
		}
		if (!Array.isArray(parsed)) {
			throw new Error("Parameter \"names\" must be a JSON array or comma-separated list");
		}
		return parseNamesParam(parsed);
	}
	const list = raw
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);
	if (list.length === 0) throw new Error("Parameter \"names\" must not be empty");
	return list;
}

function parseArgumentsParam(value: unknown): Record<string, unknown> {
	if (value === undefined || value === null || value === "") return {};
	if (typeof value === "object" && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!trimmed) return {};
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			throw new Error(
				"Parameter \"arguments\" must be a valid JSON object string",
			);
		}
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			throw new Error("Parameter \"arguments\" must decode to a JSON object");
		}
		return parsed as Record<string, unknown>;
	}
	throw new Error("Parameter \"arguments\" must be a JSON object or JSON string");
}

function extractMcpText(result: McpCallToolResult): string {
	const parts = Array.isArray(result.content)
		? result.content.map((item) =>
				item.type === "text" ? item.text : JSON.stringify(item),
			)
		: [];
	return parts.join("\n") || JSON.stringify(result);
}

async function invokeGatewayMeta(
	client: VcpDeckClient,
	profile: string,
	metaToolName: string,
	args: Record<string, unknown>,
	successMessage: string,
): Promise<VcpResponse> {
	const result = await client.mcp.callRpc<McpCallToolResult>(
		profile,
		"tools/call",
		{
			name: metaToolName,
			arguments: args,
		},
	);
	const text = extractMcpText(result);
	if (result.isError) {
		throw new Error(text);
	}
	return {
		status: "success",
		content: [{ type: "text", text }],
		messageForAI: successMessage,
	};
}

function resolveProfile(
	params: Record<string, unknown>,
	defaultProfile?: string,
): string {
	return (
		asOptionalString(params.profile) ??
		defaultProfile ??
		MCP_DEFAULT_PROFILE_SLUG
	);
}

export async function handleMcpListCatalog(
	client: VcpDeckClient,
	params: Record<string, unknown>,
	defaultProfile?: string,
): Promise<VcpResponse> {
	const profile = resolveProfile(params, defaultProfile);
	const upstream = asOptionalString(params.upstream);
	const offset = parseOptionalInt(params.offset, "offset");
	const limit = parseOptionalInt(params.limit, "limit");
	return invokeGatewayMeta(
		client,
		profile,
		"mcp_list_catalog",
		{
			...(upstream !== undefined ? { upstream } : {}),
			...(offset !== undefined ? { offset } : {}),
			...(limit !== undefined ? { limit } : {}),
		},
		upstream
			? `已列出 MCP 上游 "${upstream}" 的工具目录摘要。`
			: `已获取网关 "${profile}" 的 MCP 服务目录概览。`,
	);
}

export async function handleMcpSearchTools(
	client: VcpDeckClient,
	params: Record<string, unknown>,
	defaultProfile?: string,
): Promise<VcpResponse> {
	const profile = resolveProfile(params, defaultProfile);
	const query = asRequiredString(params.query, "query");
	const upstream = asOptionalString(params.upstream);
	const limit = parseOptionalInt(params.limit, "limit");
	const includeSchema = parseOptionalBoolean(
		params.includeSchema,
		"includeSchema",
	);
	return invokeGatewayMeta(
		client,
		profile,
		"mcp_search_tools",
		{
			query,
			...(upstream !== undefined ? { upstream } : {}),
			...(limit !== undefined ? { limit } : {}),
			...(includeSchema !== undefined ? { includeSchema } : {}),
		},
		`已在网关 "${profile}" 完成关键词 "${query}" 的工具检索。`,
	);
}

export async function handleMcpDescribeTools(
	client: VcpDeckClient,
	params: Record<string, unknown>,
	defaultProfile?: string,
): Promise<VcpResponse> {
	const profile = resolveProfile(params, defaultProfile);
	const names = parseNamesParam(params.names);
	return invokeGatewayMeta(
		client,
		profile,
		"mcp_describe_tools",
		{ names },
		`已获取 ${names.length} 个 MCP 工具的精简参数 Schema。`,
	);
}

export async function handleMcpCallTool(
	client: VcpDeckClient,
	params: Record<string, unknown>,
	defaultProfile?: string,
): Promise<VcpResponse> {
	const profile = resolveProfile(params, defaultProfile);
	const name = asRequiredString(params.name, "name");
	const args = parseArgumentsParam(params.arguments);
	return invokeGatewayMeta(
		client,
		profile,
		"mcp_call_tool",
		{ name, arguments: args },
		`已通过 MCP 网关 "${profile}" 执行工具 "${name}"。`,
	);
}
