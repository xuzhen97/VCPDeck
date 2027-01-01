/**
 * MCP Streamable HTTP 协议调度服务（ADR-0068）。
 *
 * 实现 `initialize`、`ping`、`tools/list`、`tools/call` 与会话管理；
 * 支持 `lazy-meta`（固定 4 元工具 + 可选置顶）与 `eager` 两种暴露模式。
 */
import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
	MCP_ERROR_CODES,
	MCP_META_TOOL_NAMES,
	MCP_PROTOCOL_VERSIONS,
	VERSION,
	type ActorContext,
	type McpCallToolResult,
	type McpJsonRpcRequest,
	type McpJsonRpcResponse,
	type McpMetaToolName,
	type McpProtocolVersion,
	type McpToolDefinition,
	type McpToolInfo,
} from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";
import {
	McpCatalogService,
	scoreAndSearchTools,
	type ResolvedProfileContext,
} from "./mcp-catalog.service.js";
import { validateToolArguments } from "./mcp-schema-compactor.js";

const SESSION_TTL_MS = 30 * 60_000;
const MAX_SESSIONS = 2048;

interface McpSessionState {
	id: string;
	profileSlug: string;
	identityId: string;
	protocolVersion: McpProtocolVersion;
	lastAccessAt: number;
}

const META_TOOLS: McpToolDefinition[] = [
	{
		name: "mcp_list_catalog",
		description:
			"列出当前网关包挂载的 MCP 服务概览；传入 upstream 时列出该服务下所有工具名与单行摘要（不含 Schema，极省 Token）。",
		inputSchema: {
			type: "object",
			properties: {
				upstream: {
					type: "string",
					description: "可选：指定上游 slug（如 vcpdeck）；不传则返回各上游统计摘要",
				},
				offset: { type: "integer", description: "分页偏移（默认 0）" },
				limit: { type: "integer", description: "返回条数（1–100，默认 40）" },
			},
		},
	},
	{
		name: "mcp_search_tools",
		description:
			"按关键词检索网关内可用工具。命中数量较少（<=3）或设置 includeSchema=true 时直接附带精简 inputSchema，一跳即可调用。",
		inputSchema: {
			type: "object",
			required: ["query"],
			properties: {
				query: { type: "string", description: "检索关键词（工具名、功能描述或服务名）" },
				upstream: { type: "string", description: "可选：限定上游 slug" },
				limit: { type: "integer", description: "最大返回条数（1–20，默认 8）" },
				includeSchema: {
					type: "boolean",
					description: "是否附带精简 inputSchema（默认命中<=3条时自动附带）",
				},
			},
		},
	},
	{
		name: "mcp_describe_tools",
		description: "批量获取指定工具的完整精简 inputSchema 与参数约束。",
		inputSchema: {
			type: "object",
			required: ["names"],
			properties: {
				names: {
					type: "array",
					items: { type: "string" },
					description: "工具名列表（最多 10 个）",
				},
			},
		},
	},
	{
		name: "mcp_call_tool",
		description:
			"调用网关内的真实工具。调用前会在本地校验必填参数与基础类型，错误时附带精简 Schema 以便立即纠正。",
		inputSchema: {
			type: "object",
			required: ["name"],
			properties: {
				name: { type: "string", description: "完整暴露工具名（如 vcpdeck__list_machines）" },
				arguments: {
					type: "object",
					description: "传递给目标工具的参数对象",
				},
			},
		},
	},
];

const META_TOOL_SET = new Set<string>(MCP_META_TOOL_NAMES);

function negotiateProtocolVersion(requested: unknown): McpProtocolVersion {
	if (
		typeof requested === "string" &&
		(MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
	) {
		return requested as McpProtocolVersion;
	}
	return MCP_PROTOCOL_VERSIONS[0];
}

function textResult(payload: unknown, isError = false): McpCallToolResult {
	const text =
		typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
	return isError
		? { isError: true, content: [{ type: "text", text }] }
		: { content: [{ type: "text", text }] };
}

export interface HandleMcpRpcOutcome {
	statusCode: number;
	sessionId?: string;
	protocolVersion?: McpProtocolVersion;
	body?: McpJsonRpcResponse;
}

@Injectable()
export class McpGatewayService {
	private readonly sessions = new Map<string, McpSessionState>();

	constructor(
		@Inject(McpCatalogService) private readonly catalog: McpCatalogService,
		@Inject(PrismaService) private readonly prisma: PrismaService,
	) {}

	private pruneSessions(now = Date.now()): void {
		for (const [id, sess] of this.sessions) {
			if (now - sess.lastAccessAt > SESSION_TTL_MS) {
				this.sessions.delete(id);
			}
		}
		while (this.sessions.size >= MAX_SESSIONS) {
			const oldest = this.sessions.keys().next().value;
			if (!oldest) break;
			this.sessions.delete(oldest);
		}
	}

	deleteSession(sessionId: string): boolean {
		return this.sessions.delete(sessionId);
	}

	async handleRpc(
		profileSlug: string,
		request: McpJsonRpcRequest,
		actor: ActorContext,
		incomingSessionId?: string,
		signal?: AbortSignal,
		localClientId?: string,
	): Promise<HandleMcpRpcOutcome> {
		// 1. 通知类消息（无 id）直接按规范返回 202 Accepted
		if (request.id === undefined) {
			return { statusCode: 202 };
		}

		const id = request.id;

		// 2. initialize：建立新会话并返回 capabilities（V1 仅声明 tools）
		if (request.method === "initialize") {
			// 先验证 Profile 存在且启用
			await this.catalog.resolveProfile(profileSlug);
			this.pruneSessions();
			const protocolVersion = negotiateProtocolVersion(
				request.params?.protocolVersion,
			);
			const sessionId = randomUUID();
			this.sessions.set(sessionId, {
				id: sessionId,
				profileSlug,
				identityId: actor.identityId,
				protocolVersion,
				lastAccessAt: Date.now(),
			});
			return {
				statusCode: 200,
				sessionId,
				protocolVersion,
				body: {
					jsonrpc: "2.0",
					id,
					result: {
						protocolVersion,
						capabilities: { tools: {} },
						serverInfo: {
							name: "vcpdeck-mcp-gateway",
							version: VERSION,
						},
					},
				},
			};
		}

		// 若客户端携带会话 ID 则刷新活跃时间；无会话 ID 也允许无状态单发（兼容轻量客户端）
		let sessionVersion: McpProtocolVersion = MCP_PROTOCOL_VERSIONS[0];
		if (incomingSessionId) {
			const sess = this.sessions.get(incomingSessionId);
			if (
				sess &&
				sess.profileSlug === profileSlug &&
				sess.identityId === actor.identityId
			) {
				sess.lastAccessAt = Date.now();
				sessionVersion = sess.protocolVersion;
			}
		}

		if (request.method === "ping") {
			return {
				statusCode: 200,
				protocolVersion: sessionVersion,
				body: { jsonrpc: "2.0", id, result: {} },
			};
		}

		if (request.method === "tools/list") {
			const resolved = await this.catalog.resolveProfile(profileSlug);
			const tools = this.buildExposedToolsList(resolved);
			return {
				statusCode: 200,
				protocolVersion: sessionVersion,
				body: { jsonrpc: "2.0", id, result: { tools } },
			};
		}

		if (request.method === "tools/call") {
			const params = request.params ?? {};
			const toolName =
				typeof params.name === "string" ? params.name.trim() : "";
			const args =
				typeof params.arguments === "object" &&
				params.arguments !== null &&
				!Array.isArray(params.arguments)
					? (params.arguments as Record<string, unknown>)
					: {};

			if (!toolName) {
				return {
					statusCode: 200,
					protocolVersion: sessionVersion,
					body: {
						jsonrpc: "2.0",
						id,
						error: { code: -32602, message: "缺少工具名称 name" },
					},
				};
			}

			const resolved = await this.catalog.resolveProfile(profileSlug);
			const result = await this.executeToolCall(
				resolved,
				toolName,
				args,
				actor,
				signal,
				localClientId,
			);
			return {
				statusCode: 200,
				protocolVersion: sessionVersion,
				body: { jsonrpc: "2.0", id, result },
			};
		}

		return {
			statusCode: 200,
			protocolVersion: sessionVersion,
			body: {
				jsonrpc: "2.0",
				id,
				error: {
					code: -32601,
					message: `不支持的 MCP 方法: ${request.method}`,
				},
			},
		};
	}

	/** 根据 Profile 暴露模式生成 `tools/list` 输出。 */
	buildExposedToolsList(resolved: ResolvedProfileContext): McpToolDefinition[] {
		if (resolved.exposureMode === "eager") {
			return resolved.tools.map((t) => ({
				name: t.exposedName,
				description: t.description || t.summary,
				inputSchema: t.compactedSchema,
			}));
		}

		const list: McpToolDefinition[] = [...META_TOOLS];
		if (resolved.pinnedTools.length > 0) {
			const byName = new Map(resolved.tools.map((t) => [t.exposedName, t]));
			for (const name of resolved.pinnedTools) {
				if (META_TOOL_SET.has(name)) continue;
				const tool = byName.get(name);
				if (tool) {
					list.push({
						name: tool.exposedName,
						description: tool.description || tool.summary,
						inputSchema: tool.compactedSchema,
					});
				}
			}
		}
		return list;
	}

	private async executeToolCall(
		resolved: ResolvedProfileContext,
		toolName: string,
		args: Record<string, unknown>,
		actor: ActorContext,
		signal?: AbortSignal,
		localClientId?: string,
	): Promise<McpCallToolResult> {
		if (META_TOOL_SET.has(toolName)) {
			return this.executeMetaTool(
				resolved,
				toolName as McpMetaToolName,
				args,
				actor,
				signal,
				localClientId,
			);
		}
		return this.executeConcreteTool(
			resolved,
			toolName,
			args,
			actor,
			signal,
			localClientId,
		);
	}

	private async executeMetaTool(
		resolved: ResolvedProfileContext,
		metaName: McpMetaToolName,
		args: Record<string, unknown>,
		actor: ActorContext,
		signal?: AbortSignal,
		localClientId?: string,
	): Promise<McpCallToolResult> {
		switch (metaName) {
			case "mcp_list_catalog": {
				const upstreamFilter =
					typeof args.upstream === "string" && args.upstream.trim().length > 0
						? args.upstream.trim()
						: undefined;
				const offset =
					typeof args.offset === "number" && Number.isInteger(args.offset) && args.offset >= 0
						? args.offset
						: 0;
				const limit =
					typeof args.limit === "number" && Number.isInteger(args.limit)
						? Math.min(100, Math.max(1, args.limit))
						: 40;

				if (!upstreamFilter) {
					const counts = new Map<string, { slug: string; name: string; count: number }>();
					for (const b of resolved.bindings) {
						counts.set(b.upstreamSlug, {
							slug: b.upstreamSlug,
							name: b.upstreamName,
							count: 0,
						});
					}
					for (const t of resolved.tools) {
						const bucket = counts.get(t.upstreamSlug);
						if (bucket) bucket.count++;
					}
					return textResult({
						profile: resolved.profileSlug,
						totalTools: resolved.tools.length,
						upstreams: Array.from(counts.values()),
						hint: "可传 upstream 查看某服务工具清单，或直接调用 mcp_search_tools 检索目标能力。",
					});
				}

				const matching = resolved.tools.filter(
					(t) => t.upstreamSlug === upstreamFilter,
				);
				const page = matching.slice(offset, offset + limit).map((t) => ({
					name: t.exposedName,
					summary: t.summary,
					risk: t.riskLevel,
				}));
				return textResult({
					upstream: upstreamFilter,
					total: matching.length,
					offset,
					limit,
					tools: page,
				});
			}

			case "mcp_search_tools": {
				const query = typeof args.query === "string" ? args.query : "";
				if (!query.trim()) {
					return textResult({ error: "query 不能为空" }, true);
				}
				const upstream =
					typeof args.upstream === "string" && args.upstream.trim().length > 0
						? args.upstream.trim()
						: undefined;
				const limit =
					typeof args.limit === "number" && Number.isInteger(args.limit)
						? Math.min(20, Math.max(1, args.limit))
						: 8;

				const pool = upstream
					? resolved.tools.filter((t) => t.upstreamSlug === upstream)
					: resolved.tools;
				const hits = scoreAndSearchTools(pool, query, limit);
				const includeSchema =
					args.includeSchema === true ||
					(args.includeSchema !== false && hits.length <= 3);

				return textResult({
					query,
					matched: hits.length,
					tools: hits.map((t) => ({
						name: t.exposedName,
						upstream: t.upstreamSlug,
						summary: t.summary,
						risk: t.riskLevel,
						...(includeSchema
							? {
									description: t.description,
									inputSchema: t.compactedSchema,
								}
							: {}),
					})),
				});
			}

			case "mcp_describe_tools": {
				const rawNames = Array.isArray(args.names) ? args.names : [];
				const names = rawNames
					.filter((n): n is string => typeof n === "string" && n.trim().length > 0)
					.slice(0, 10);
				if (names.length === 0) {
					return textResult({ error: "names 必须是非空字符串数组" }, true);
				}
				const byName = new Map(resolved.tools.map((t) => [t.exposedName, t]));
				const found: Array<Record<string, unknown>> = [];
				const notFound: string[] = [];
				for (const name of names) {
					const tool = byName.get(name);
					if (!tool) {
						notFound.push(name);
						continue;
					}
					found.push({
						name: tool.exposedName,
						upstream: tool.upstreamSlug,
						risk: tool.riskLevel,
						description: tool.description || tool.summary,
						inputSchema: tool.compactedSchema,
					});
				}
				return textResult({ tools: found, ...(notFound.length ? { notFound } : {}) });
			}

			case "mcp_call_tool": {
				const targetName =
					typeof args.name === "string" ? args.name.trim() : "";
				if (!targetName) {
					return textResult({ error: "name 不能为空" }, true);
				}
				if (META_TOOL_SET.has(targetName)) {
					return textResult({ error: "禁止递归调用元工具" }, true);
				}
				const targetArgs =
					typeof args.arguments === "object" &&
					args.arguments !== null &&
					!Array.isArray(args.arguments)
						? (args.arguments as Record<string, unknown>)
						: {};
				return this.executeConcreteTool(
					resolved,
					targetName,
					targetArgs,
					actor,
					signal,
					localClientId,
				);
			}
		}
	}

	private async executeConcreteTool(
		resolved: ResolvedProfileContext,
		toolName: string,
		args: Record<string, unknown>,
		actor: ActorContext,
		signal?: AbortSignal,
		localClientId?: string,
	): Promise<McpCallToolResult> {
		const tool = this.findAllowedTool(resolved, toolName);
		if (!tool) {
			await this.prisma.mcpAuditLog
				.create({
					data: {
						profileSlug: resolved.profileSlug,
						upstreamSlug: toolName.includes("__")
							? toolName.split("__")[0]!
							: "unknown",
						toolName,
						identityId: actor.identityId,
						actorName: actor.displayName,
						status: "denied",
						errorCode: MCP_ERROR_CODES.TOOL_DENIED,
						durationMs: 0,
						outputBytes: 0,
						truncated: false,
					},
				})
				.catch(() => {});
			return textResult(
				{
					code: MCP_ERROR_CODES.TOOL_DENIED,
					error: `工具 ${toolName} 不存在或未被当前 Profile (${resolved.profileSlug}) 授权`,
				},
				true,
			);
		}

		// 本地参数预校验：缺参时一并返回精简 Schema，省去往返
		const argErrors = validateToolArguments(tool.compactedSchema, args);
		if (argErrors.length > 0) {
			return textResult(
				{
					code: MCP_ERROR_CODES.INVALID_TOOL_ARGS,
					errors: argErrors,
					inputSchema: tool.compactedSchema,
				},
				true,
			);
		}

		const outcome = await this.catalog.invokeResolvedTool(
			resolved,
			tool,
			args,
			actor,
			signal,
			localClientId,
		);
		return outcome.result;
	}

	private findAllowedTool(
		resolved: ResolvedProfileContext,
		name: string,
	): McpToolInfo | undefined {
		return resolved.tools.find((t) => t.exposedName === name);
	}

	/** 内部读取指定 Profile 的授权工具目录（供内置特化子 Agent 白名单筛选）。 */
	async resolveCatalogTools(profileSlug = "default"): Promise<McpToolInfo[]> {
		const resolved = await this.catalog.resolveProfile(profileSlug);
		return resolved.tools;
	}

	/** 内部直接调用 MCP 网关工具（零 HTTP 环回，保留审计与参数校验）。 */
	async invokeToolInternal(
		profileSlug: string,
		toolName: string,
		args: Record<string, unknown>,
		actor: ActorContext,
		signal?: AbortSignal,
		localClientId?: string,
	): Promise<McpCallToolResult> {
		const resolved = await this.catalog.resolveProfile(profileSlug);
		return this.executeConcreteTool(
			resolved,
			toolName,
			args,
			actor,
			signal,
			localClientId,
		);
	}
}
