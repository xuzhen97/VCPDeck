/**
 * 分布式 ProjectForge 内建 MCP 工具（ADR-0076）。
 *
 * 将跨机 V 工程治理能力以高内聚工具暴露到 `builtin://vcpdeck`，
 * 自动享受 `lazy-meta` 懒加载省 Token 与 `McpAuditLog` 最小审计。
 */
import { MCP_ERROR_CODES } from "@vcpdeck/shared";
import { mcpServiceError } from "./mcp-crypto.js";
import {
	asOptionalInt,
	asOptionalString,
	asRequiredString,
	requireService,
	type BuiltinOpsContext,
	type BuiltinToolSpec,
} from "./mcp-builtin-types.js";

function asParamsObject(
	value: unknown,
	field = "params",
): Record<string, unknown> {
	if (value === undefined) return {};
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`${field} 必须是普通对象`,
			400,
		);
	}
	return value as Record<string, unknown>;
}

function optionalTimeout(value: unknown, fallback?: number): number | undefined {
	if (value === undefined) return fallback;
	return asOptionalInt(value, fallback ?? 30_000, 1000, 180_000);
}

function assertOneOf(
	command: string,
	allowed: readonly string[],
	toolName: string,
): void {
	if (!allowed.includes(command)) {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`${toolName} 不支持 command="${command}"，允许值：${allowed.join(", ")}`,
			400,
		);
	}
}

export function buildProjectForgeBuiltinSpecs(
	ctx: BuiltinOpsContext,
): BuiltinToolSpec[] {
	return [
		{
			rawName: "pf_clients",
			riskLevel: "read",
			description:
				"列出集群内所有机器的分布式 ProjectForge 可用状态、二进制就绪情况、工作区数量与已投影工程数。",
			inputSchema: {
				type: "object",
				properties: {},
			},
			handler: async () => {
				const pf = requireService(ctx.projectForge, "ProjectForgeService");
				return { clients: await pf.listClients() };
			},
		},
		{
			rawName: "pf_workspaces",
			riskLevel: "write",
			description:
				"查看或管理指定机器上的 ProjectForge 工作区白名单（list / upsert / remove / set_active）。",
			inputSchema: {
				type: "object",
				required: ["client"],
				properties: {
					client: { type: "string", description: "目标机器 clientId 或别名" },
					action: {
						type: "string",
						enum: ["list", "upsert", "remove", "set_active"],
						description: "操作类型，默认 list",
					},
					id: { type: "string", description: "可选：工作区 ID" },
					alias: { type: "string", description: "工作区别名（upsert 时必填）" },
					path: { type: "string", description: "工作区绝对路径（upsert 时必填）" },
					enabled: { type: "boolean", description: "是否启用（默认 true）" },
					setActive: { type: "boolean", description: "是否设为当前默认工作区" },
				},
			},
			handler: async (args, actor) => {
				const pf = requireService(ctx.projectForge, "ProjectForgeService");
				const clientId = await ctx.resolveClientId(
					asRequiredString(args.client, "client"),
				);
				const action = asOptionalString(args.action) ?? "list";
				if (action === "list") {
					return { workspaces: await pf.listWorkspaces(clientId, actor) };
				}
				if (action === "upsert") {
					return pf.upsertWorkspace(
						clientId,
						{
							...(args.id !== undefined ? { id: args.id } : {}),
							alias: asRequiredString(args.alias, "alias"),
							path: asRequiredString(args.path, "path"),
							...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
							...(args.setActive !== undefined
								? { setActive: args.setActive }
								: {}),
						},
						actor,
					);
				}
				if (action === "remove") {
					const ref =
						asOptionalString(args.id) ?? asRequiredString(args.alias, "id/alias");
					return pf.removeWorkspace(clientId, ref, actor);
				}
				if (action === "set_active") {
					const ref =
						asOptionalString(args.id) ?? asRequiredString(args.alias, "id/alias");
					return pf.invoke(
						clientId,
						{ command: "SetActiveWorkspace", params: { id: ref } },
						actor,
					);
				}
				throw mcpServiceError(
					MCP_ERROR_CODES.INVALID_TOOL_ARGS,
					`pf_workspaces 不支持 action="${action}"`,
					400,
				);
			},
		},
		{
			rawName: "pf_projects",
			riskLevel: "write",
			description:
				"跨机查询 ProjectForge 工程列表（不传 client 时从 Server 投影表快速聚合，含离线机器历史状态），或在指定机器创建/查看/更新 Todo/提交验收报告/删改恢复工程。",
			inputSchema: {
				type: "object",
				properties: {
					client: {
						type: "string",
						description: "可选：目标机器 clientId 或别名；command 为非 list_index 时必填",
					},
					command: {
						type: "string",
						enum: [
							"ListIndex",
							"CreateProject",
							"ListProjects",
							"SearchProjects",
							"GetProject",
							"UpdateTodos",
							"SubmitReport",
							"DeleteProjects",
							"RestoreProjects",
							"PurgeProjects",
						],
						description: "命令名；默认 ListIndex（查 Server 跨机投影）",
					},
					params: {
						type: "object",
						description: "透传给目标 ProjectForge 命令的参数对象",
					},
					status: { type: "string", description: "ListIndex 状态过滤（active/review/accepted）" },
					q: { type: "string", description: "ListIndex 关键字过滤" },
					includeDeleted: { type: "boolean", description: "ListIndex 是否包含已软删工程" },
					page: { type: "integer", description: "ListIndex 页码" },
					pageSize: { type: "integer", description: "ListIndex 每页条数（1–100）" },
					timeoutMs: { type: "integer", description: "可选超时（毫秒）" },
				},
			},
			handler: async (args, actor) => {
				const pf = requireService(ctx.projectForge, "ProjectForgeService");
				const command = asOptionalString(args.command) ?? "ListIndex";
				const clientRef = asOptionalString(args.client);
				if (command === "ListIndex") {
					const clientId = clientRef
						? await ctx.resolveClientId(clientRef)
						: undefined;
					return pf.listProjects({
						clientId,
						status: asOptionalString(args.status),
						q: asOptionalString(args.q),
						includeDeleted: args.includeDeleted === true,
						page: asOptionalInt(args.page, 1, 1, 1000),
						pageSize: asOptionalInt(args.pageSize, 20, 1, 100),
					});
				}
				assertOneOf(
					command,
					[
						"CreateProject",
						"ListProjects",
						"SearchProjects",
						"GetProject",
						"UpdateTodos",
						"SubmitReport",
						"DeleteProjects",
						"RestoreProjects",
						"PurgeProjects",
					],
					"pf_projects",
				);
				const clientId = await ctx.resolveClientId(
					asRequiredString(clientRef, "client"),
				);
				const timeoutMs = optionalTimeout(args.timeoutMs);
				return pf.invoke(
					clientId,
					{
						command,
						params: asParamsObject(args.params),
						...(timeoutMs !== undefined ? { timeoutMs } : {}),
					},
					actor,
				);
			},
		},
		{
			rawName: "pf_inspect",
			riskLevel: "read",
			description:
				"在指定机器执行 ProjectForge 只读代码定位与链路分析（ReadCode / Outline / FindSymbol / References / Trace / Query）。",
			inputSchema: {
				type: "object",
				required: ["client", "command", "params"],
				properties: {
					client: { type: "string", description: "目标机器 clientId 或别名" },
					command: {
						type: "string",
						enum: ["ReadCode", "Outline", "FindSymbol", "References", "Trace", "Query"],
					},
					params: { type: "object", description: "命令参数对象（含 projectId 等）" },
					timeoutMs: { type: "integer", description: "可选超时（毫秒）" },
				},
			},
			handler: async (args, actor) => {
				const pf = requireService(ctx.projectForge, "ProjectForgeService");
				const clientId = await ctx.resolveClientId(
					asRequiredString(args.client, "client"),
				);
				const command = asRequiredString(args.command, "command");
				assertOneOf(
					command,
					["ReadCode", "Outline", "FindSymbol", "References", "Trace", "Query"],
					"pf_inspect",
				);
				const timeoutMs = optionalTimeout(args.timeoutMs);
				return pf.invoke(
					clientId,
					{
						command,
						params: asParamsObject(args.params),
						...(timeoutMs !== undefined ? { timeoutMs } : {}),
					},
					actor,
				);
			},
		},
		{
			rawName: "pf_edit",
			riskLevel: "write",
			description:
				"在指定机器执行 ProjectForge 原子代码编辑与文件操作（EditCode / ResolveEdit / CreateFile / RemoveFile / MoveFile / MoveCode / CopyCode），自动留存快照并强注操作者署名。",
			inputSchema: {
				type: "object",
				required: ["client", "command", "params"],
				properties: {
					client: { type: "string", description: "目标机器 clientId 或别名" },
					command: {
						type: "string",
						enum: [
							"EditCode",
							"ResolveEdit",
							"CreateFile",
							"RemoveFile",
							"MoveFile",
							"MoveCode",
							"CopyCode",
						],
					},
					params: { type: "object", description: "命令参数对象（含 projectId、reason 等）" },
					timeoutMs: { type: "integer", description: "可选超时（毫秒）" },
				},
			},
			handler: async (args, actor) => {
				const pf = requireService(ctx.projectForge, "ProjectForgeService");
				const clientId = await ctx.resolveClientId(
					asRequiredString(args.client, "client"),
				);
				const command = asRequiredString(args.command, "command");
				assertOneOf(
					command,
					[
						"EditCode",
						"ResolveEdit",
						"CreateFile",
						"RemoveFile",
						"MoveFile",
						"MoveCode",
						"CopyCode",
					],
					"pf_edit",
				);
				const timeoutMs = optionalTimeout(args.timeoutMs);
				return pf.invoke(
					clientId,
					{
						command,
						params: asParamsObject(args.params),
						...(timeoutMs !== undefined ? { timeoutMs } : {}),
					},
					actor,
				);
			},
		},
		{
			rawName: "pf_history",
			riskLevel: "write",
			description:
				"查询指定机器的工程施工历史、查看节点/批次 Diff 或执行回退（SearchHistory / GetNodeDiff / Rollback）。",
			inputSchema: {
				type: "object",
				required: ["client", "command", "params"],
				properties: {
					client: { type: "string", description: "目标机器 clientId 或别名" },
					command: {
						type: "string",
						enum: ["SearchHistory", "GetNodeDiff", "Rollback"],
					},
					params: { type: "object", description: "命令参数对象" },
					timeoutMs: { type: "integer", description: "可选超时（毫秒）" },
				},
			},
			handler: async (args, actor) => {
				const pf = requireService(ctx.projectForge, "ProjectForgeService");
				const clientId = await ctx.resolveClientId(
					asRequiredString(args.client, "client"),
				);
				const command = asRequiredString(args.command, "command");
				assertOneOf(
					command,
					["SearchHistory", "GetNodeDiff", "Rollback"],
					"pf_history",
				);
				const timeoutMs = optionalTimeout(args.timeoutMs);
				return pf.invoke(
					clientId,
					{
						command,
						params: asParamsObject(args.params),
						...(timeoutMs !== undefined ? { timeoutMs } : {}),
					},
					actor,
				);
			},
		},
		{
			rawName: "pf_run",
			riskLevel: "write",
			description:
				"在指定机器的工程根下试跑导出函数/测试（EvalSymbol）或执行非交互脚本（Bash）。",
			inputSchema: {
				type: "object",
				required: ["client", "command", "params"],
				properties: {
					client: { type: "string", description: "目标机器 clientId 或别名" },
					command: {
						type: "string",
						enum: ["EvalSymbol", "Bash"],
					},
					params: { type: "object", description: "命令参数对象（含 projectId 等）" },
					timeoutMs: { type: "integer", description: "可选超时（毫秒，最高 180000）" },
				},
			},
			handler: async (args, actor) => {
				const pf = requireService(ctx.projectForge, "ProjectForgeService");
				const clientId = await ctx.resolveClientId(
					asRequiredString(args.client, "client"),
				);
				const command = asRequiredString(args.command, "command");
				assertOneOf(command, ["EvalSymbol", "Bash"], "pf_run");
				const timeoutMs = asOptionalInt(args.timeoutMs, 60000, 1000, 180000);
				return pf.invoke(
					clientId,
					{
						command,
						params: asParamsObject(args.params),
						timeoutMs,
					},
					actor,
				);
			},
		},
	];
}
