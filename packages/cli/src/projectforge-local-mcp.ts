import * as path from "node:path";
import * as readline from "node:readline";
import type { ProjectForgeCommand } from "@vcpdeck/shared";
import {
	invokeLocalProjectForge,
	probeLocalProjectForge,
	type LocalProjectForgeClientOptions,
} from "./projectforge-local-client.js";

const SERVER_INFO = { name: "vcpdeck-projectforge-local", version: "0.44.0" };
const PROTOCOL_VERSION = "2024-11-05";

const LOCAL_MCP_INSTRUCTIONS = [
	"本机 ProjectForge（V 工程）直连服务，无需 VCPDeck Server 中转。",
	"标准施工流程：",
	"1. 对齐工作区：先调用 pf_local_ensure_workspace（IDE/agy 传入当前 Active Workspace 路径；CLI/dsh 可省略 path 默认取 cwd），获取 workspaceId 与 projects。",
	"2. 立项：若无对应工程，调用 pf_local_projects(CreateProject, { name, workspaceId }) 创建并取得 projectId。",
	"3. 先骨架后切片：用 pf_local_inspect(Outline / FindSymbol / References / Trace) 锁定符号与行号，再用 ReadCode 按行/符号切片读取，禁止无差别整文件全量读取。",
	"4. 原子编辑：用 pf_local_edit(EditCode)（支持 symbol、expect+drift 防漂移）；多候选歧义时用 ResolveEdit；回退用 pf_local_history(GetNodeDiff / Rollback)。",
	"5. 试跑与验收：单函数/单测用 pf_local_run(EvalSymbol)，构建测试用 Bash；进度与验收用 pf_local_projects(UpdateTodos / SubmitReport)。",
].join("\n");

interface McpToolDef {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
}

const LOCAL_TOOLS: McpToolDef[] = [
	{
		name: "pf_local_ensure_workspace",
		description:
			"一步对齐宿主（agy / dsh 等）当前工作目录与本机 ProjectForge 工作区：自动匹配或挂载白名单并设为激活，同时返回该工作区下的工程列表（供后续获取 projectId）。",
		inputSchema: {
			type: "object",
			properties: {
				path: {
					type: "string",
					description: "宿主当前工作区绝对路径；省略时默认取当前进程 cwd",
				},
				alias: {
					type: "string",
					description: "首次挂载时的工作区别名，默认取目录名",
				},
				projectName: {
					type: "string",
					description: "可选：若该工作区下尚无工程且传了 projectName，自动创建一个工程",
				},
			},
			additionalProperties: false,
		},
	},
	{
		name: "pf_local_health",
		description:
			"直连本机 Client 回环端点（无需 Server），探测本机 ProjectForge 可用状态、二进制与工作区数量。",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
	},
	{
		name: "pf_local_workspaces",
		description:
			"直连本机 Client，查看或管理本机 ProjectForge 工作区白名单（list / upsert / remove / set_active）。",
		inputSchema: {
			type: "object",
			properties: {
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
			additionalProperties: false,
		},
	},
	{
		name: "pf_local_projects",
		description:
			"直连本机 Client 管理本机 ProjectForge 工程（默认 ListProjects，支持 CreateProject / SearchProjects / GetProject / UpdateTodos / SubmitReport / DeleteProjects / RestoreProjects / PurgeProjects）。",
		inputSchema: {
			type: "object",
			properties: {
				command: {
					type: "string",
					enum: [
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
					description: "命令名；默认 ListProjects",
				},
				params: {
					type: "object",
					description: "透传给 ProjectForge 命令的参数对象",
				},
				timeoutMs: { type: "integer", description: "可选超时（毫秒）" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "pf_local_inspect",
		description:
			"直连本机 Client 执行 ProjectForge 只读代码定位与链路分析（ReadCode / Outline / FindSymbol / References / Trace / Query）。",
		inputSchema: {
			type: "object",
			required: ["command", "params"],
			properties: {
				command: {
					type: "string",
					enum: [
						"ReadCode",
						"Outline",
						"FindSymbol",
						"References",
						"Trace",
						"Query",
					],
				},
				params: {
					type: "object",
					description: "命令参数对象（含 projectId 等）",
				},
				timeoutMs: { type: "integer", description: "可选超时（毫秒）" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "pf_local_edit",
		description:
			"直连本机 Client 执行 ProjectForge 原子代码编辑与文件操作（EditCode / ResolveEdit / CreateFile / RemoveFile / MoveFile / MoveCode / CopyCode），自动留存快照。",
		inputSchema: {
			type: "object",
			required: ["command", "params"],
			properties: {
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
				params: {
					type: "object",
					description: "命令参数对象（含 projectId、reason 等）",
				},
				timeoutMs: { type: "integer", description: "可选超时（毫秒）" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "pf_local_history",
		description:
			"直连本机 Client 查询工程施工历史、查看节点/批次 Diff 或执行回退（SearchHistory / GetNodeDiff / Rollback）。",
		inputSchema: {
			type: "object",
			required: ["command", "params"],
			properties: {
				command: {
					type: "string",
					enum: ["SearchHistory", "GetNodeDiff", "Rollback"],
				},
				params: { type: "object", description: "命令参数对象" },
				timeoutMs: { type: "integer", description: "可选超时（毫秒）" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "pf_local_run",
		description:
			"直连本机 Client 在工程根下试跑导出函数/测试（EvalSymbol）或执行非交互脚本（Bash）。",
		inputSchema: {
			type: "object",
			required: ["command", "params"],
			properties: {
				command: {
					type: "string",
					enum: ["EvalSymbol", "Bash"],
				},
				params: {
					type: "object",
					description: "命令参数对象（含 projectId 等）",
				},
				timeoutMs: {
					type: "integer",
					description: "可选超时（毫秒，默认 60000，最高 180000）",
				},
			},
			additionalProperties: false,
		},
	},
];

function asObject(value: unknown, field = "arguments"): Record<string, unknown> {
	if (value === undefined) return {};
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error(`${field} 必须为普通对象`);
	}
	return value as Record<string, unknown>;
}

function asRequiredString(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`${field} 必须为非空字符串`);
	}
	return value.trim();
}

function assertAllowedCommand(
	command: string,
	allowed: readonly string[],
	toolName: string,
): ProjectForgeCommand {
	if (!allowed.includes(command)) {
		throw new Error(
			`${toolName} 不支持 command="${command}"，允许值：${allowed.join(", ")}`,
		);
	}
	return command as ProjectForgeCommand;
}

function normalizeTimeout(value: unknown, fallback?: number): number | undefined {
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value)) {
		throw new Error("timeoutMs 必须为整数");
	}
	return Math.min(180_000, Math.max(1_000, value));
}

function formatToolResult(result: unknown): {
	content: Array<{ type: "text"; text: string }>;
} {
	const maybeContent = (
		result as { content?: Array<{ type?: string; text?: string }> } | null
	)?.content;
	if (Array.isArray(maybeContent)) {
		const texts = maybeContent
			.filter(
				(item): item is { type: "text"; text: string } =>
					item?.type === "text" && typeof item.text === "string",
			)
			.map((item) => ({ type: "text" as const, text: item.text }));
		if (texts.length > 0) return { content: texts };
	}
	return {
		content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
	};
}

function normalizePathForCompare(rawPath: string): string {
	const resolved = path.resolve(rawPath).replace(/[\\/]+$/, "");
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function sanitizeWorkspaceAlias(raw: string): string {
	const cleaned = raw.trim().replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "");
	return (cleaned || "workspace").slice(0, 64);
}

interface WorkspaceRecord {
	id: string;
	alias: string;
	path: string;
	enabled?: boolean;
	active?: boolean;
}

function extractWorkspaces(raw: unknown): WorkspaceRecord[] {
	const obj = raw as { workspaces?: unknown } | null;
	if (!obj || !Array.isArray(obj.workspaces)) return [];
	return obj.workspaces.filter(
		(w): w is WorkspaceRecord =>
			typeof w === "object" &&
			w !== null &&
			typeof (w as { id?: unknown }).id === "string" &&
			typeof (w as { path?: unknown }).path === "string",
	);
}

function extractProjects(raw: unknown): Array<Record<string, unknown>> {
	const obj = raw as { projects?: unknown; data?: unknown } | null;
	const list = Array.isArray(obj?.projects)
		? obj.projects
		: Array.isArray(obj?.data)
			? obj.data
			: [];
	return list.filter(
		(p): p is Record<string, unknown> => typeof p === "object" && p !== null,
	);
}

async function ensureLocalWorkspace(
	args: Record<string, unknown>,
	clientOptions: LocalProjectForgeClientOptions,
): Promise<Record<string, unknown>> {
	const rawPath =
		typeof args.path === "string" && args.path.trim()
			? args.path.trim()
			: process.cwd();
	const resolvedPath = path.resolve(rawPath);
	const targetNorm = normalizePathForCompare(resolvedPath);

	const wsListRes = await invokeLocalProjectForge(
		"ListWorkspaces",
		{},
		clientOptions,
	);
	const existingList = extractWorkspaces(wsListRes);
	let matched = existingList.find(
		(w) => normalizePathForCompare(w.path) === targetNorm,
	);
	let createdWorkspace = false;

	if (!matched) {
		const alias =
			typeof args.alias === "string" && args.alias.trim()
				? sanitizeWorkspaceAlias(args.alias)
				: sanitizeWorkspaceAlias(path.basename(resolvedPath));
		const upsertRes = (await invokeLocalProjectForge(
			"UpsertWorkspace",
			{
				alias,
				path: resolvedPath,
				enabled: true,
				setActive: true,
			},
			clientOptions,
		)) as { workspace?: WorkspaceRecord };
		matched = upsertRes.workspace ?? {
			id: "",
			alias,
			path: resolvedPath,
			enabled: true,
			active: true,
		};
		createdWorkspace = true;
	} else if (!matched.active) {
		await invokeLocalProjectForge(
			"SetActiveWorkspace",
			{ id: matched.id },
			clientOptions,
		);
		matched = { ...matched, active: true };
	}

	const projRes = await invokeLocalProjectForge(
		"ListProjects",
		{},
		clientOptions,
	);
	let projects = extractProjects(projRes).filter((p) => {
		const wsId = p.workspace_id ?? p.workspaceId;
		const deleted = p.deleted_at ?? p.deletedAt;
		return wsId === matched.id && !deleted;
	});

	let createdProject: Record<string, unknown> | null = null;
	const projectName =
		typeof args.projectName === "string" ? args.projectName.trim() : "";
	if (projectName && projects.length === 0 && matched.id) {
		const createRes = (await invokeLocalProjectForge(
			"CreateProject",
			{ name: projectName, workspaceId: matched.id },
			clientOptions,
		)) as { project?: Record<string, unknown> };
		if (createRes?.project) {
			createdProject = createRes.project;
			projects = [createRes.project];
		}
	}

	const firstProject = projects[0];
	const activeProjectId =
		typeof firstProject?.id === "string"
			? firstProject.id
			: typeof firstProject?.projectId === "string"
				? firstProject.projectId
				: null;

	return {
		workspace: matched,
		createdWorkspace,
		projects,
		activeProjectId,
		...(createdProject ? { createdProject } : {}),
	};
}

/** 分发单个本机 ProjectForge MCP 工具调用。 */
export async function callLocalProjectForgeMcpTool(
	name: string,
	rawArgs: unknown,
	clientOptions: LocalProjectForgeClientOptions = {},
): Promise<{
	isError?: boolean;
	content: Array<{ type: "text"; text: string }>;
}> {
	try {
		const args = asObject(rawArgs);
		if (name === "pf_local_ensure_workspace") {
			const res = await ensureLocalWorkspace(args, clientOptions);
			return formatToolResult(res);
		}
		if (name === "pf_local_health") {
			const res = await probeLocalProjectForge(clientOptions);
			return formatToolResult(res);
		}
		if (name === "pf_local_workspaces") {
			const action =
				typeof args.action === "string" ? args.action.trim() : "list";
			if (action === "list") {
				return formatToolResult(
					await invokeLocalProjectForge("ListWorkspaces", {}, clientOptions),
				);
			}
			if (action === "upsert") {
				return formatToolResult(
					await invokeLocalProjectForge(
						"UpsertWorkspace",
						{
							...(args.id !== undefined ? { id: args.id } : {}),
							alias: asRequiredString(args.alias, "alias"),
							path: asRequiredString(args.path, "path"),
							...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
							...(args.setActive !== undefined
								? { setActive: args.setActive }
								: {}),
						},
						clientOptions,
					),
				);
			}
			if (action === "remove") {
				const ref =
					typeof args.id === "string" && args.id.trim()
						? args.id.trim()
						: asRequiredString(args.alias, "id/alias");
				return formatToolResult(
					await invokeLocalProjectForge(
						"RemoveWorkspace",
						{ id: ref },
						clientOptions,
					),
				);
			}
			if (action === "set_active") {
				const ref =
					typeof args.id === "string" && args.id.trim()
						? args.id.trim()
						: asRequiredString(args.alias, "id/alias");
				return formatToolResult(
					await invokeLocalProjectForge(
						"SetActiveWorkspace",
						{ id: ref },
						clientOptions,
					),
				);
			}
			throw new Error(`pf_local_workspaces 不支持 action="${action}"`);
		}
		if (name === "pf_local_projects") {
			const command = assertAllowedCommand(
				typeof args.command === "string"
					? args.command.trim()
					: "ListProjects",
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
				"pf_local_projects",
			);
			const timeoutMs = normalizeTimeout(args.timeoutMs);
			return formatToolResult(
				await invokeLocalProjectForge(command, asObject(args.params, "params"), {
					...clientOptions,
					...(timeoutMs !== undefined ? { timeoutMs } : {}),
				}),
			);
		}
		if (name === "pf_local_inspect") {
			const command = assertAllowedCommand(
				asRequiredString(args.command, "command"),
				["ReadCode", "Outline", "FindSymbol", "References", "Trace", "Query"],
				"pf_local_inspect",
			);
			const timeoutMs = normalizeTimeout(args.timeoutMs);
			return formatToolResult(
				await invokeLocalProjectForge(command, asObject(args.params, "params"), {
					...clientOptions,
					...(timeoutMs !== undefined ? { timeoutMs } : {}),
				}),
			);
		}
		if (name === "pf_local_edit") {
			const command = assertAllowedCommand(
				asRequiredString(args.command, "command"),
				[
					"EditCode",
					"ResolveEdit",
					"CreateFile",
					"RemoveFile",
					"MoveFile",
					"MoveCode",
					"CopyCode",
				],
				"pf_local_edit",
			);
			const timeoutMs = normalizeTimeout(args.timeoutMs);
			return formatToolResult(
				await invokeLocalProjectForge(command, asObject(args.params, "params"), {
					...clientOptions,
					...(timeoutMs !== undefined ? { timeoutMs } : {}),
				}),
			);
		}
		if (name === "pf_local_history") {
			const command = assertAllowedCommand(
				asRequiredString(args.command, "command"),
				["SearchHistory", "GetNodeDiff", "Rollback"],
				"pf_local_history",
			);
			const timeoutMs = normalizeTimeout(args.timeoutMs);
			return formatToolResult(
				await invokeLocalProjectForge(command, asObject(args.params, "params"), {
					...clientOptions,
					...(timeoutMs !== undefined ? { timeoutMs } : {}),
				}),
			);
		}
		if (name === "pf_local_run") {
			const command = assertAllowedCommand(
				asRequiredString(args.command, "command"),
				["EvalSymbol", "Bash"],
				"pf_local_run",
			);
			const timeoutMs = normalizeTimeout(args.timeoutMs, 60_000);
			return formatToolResult(
				await invokeLocalProjectForge(command, asObject(args.params, "params"), {
					...clientOptions,
					timeoutMs,
				}),
			);
		}
		throw new Error(`未知工具: ${name}`);
	} catch (error) {
		return {
			isError: true,
			content: [
				{
					type: "text",
					text: error instanceof Error ? error.message : String(error),
				},
			],
		};
	}
}

export interface JsonRpcRequest {
	jsonrpc?: string;
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
}

/** 处理单条 MCP JSON-RPC 2.0 请求；notification 返回 null。 */
export async function handleLocalProjectForgeMcpRequest(
	req: JsonRpcRequest,
	clientOptions: LocalProjectForgeClientOptions = {},
): Promise<Record<string, unknown> | null> {
	const id = req.id;
	if (req.method === "notifications/initialized" || id === undefined) {
		return null;
	}
	if (req.method === "initialize") {
		return {
			jsonrpc: "2.0",
			id,
			result: {
				protocolVersion: PROTOCOL_VERSION,
				capabilities: { tools: {} },
				serverInfo: SERVER_INFO,
				instructions: LOCAL_MCP_INSTRUCTIONS,
			},
		};
	}
	if (req.method === "ping") {
		return { jsonrpc: "2.0", id, result: {} };
	}
	if (req.method === "tools/list") {
		return {
			jsonrpc: "2.0",
			id,
			result: { tools: LOCAL_TOOLS },
		};
	}
	if (req.method === "tools/call") {
		const params = asObject(req.params, "params");
		const toolName = asRequiredString(params.name, "params.name");
		const result = await callLocalProjectForgeMcpTool(
			toolName,
			params.arguments,
			clientOptions,
		);
		return { jsonrpc: "2.0", id, result };
	}
	return {
		jsonrpc: "2.0",
		id,
		error: {
			code: -32601,
			message: `Method not found: ${req.method}`,
		},
	};
}

/** 启动本机 ProjectForge stdio MCP 服务（`vcpdeck pf mcp`）。 */
export async function runLocalProjectForgeMcpServer(
	clientOptions: LocalProjectForgeClientOptions = {},
): Promise<void> {
	const rl = readline.createInterface({
		input: process.stdin,
		crlfDelay: Number.POSITIVE_INFINITY,
	});
	for await (const line of rl) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		let req: JsonRpcRequest;
		try {
			req = JSON.parse(trimmed) as JsonRpcRequest;
		} catch {
			process.stdout.write(
				`${JSON.stringify({
					jsonrpc: "2.0",
					id: null,
					error: { code: -32700, message: "Parse error" },
				})}\n`,
			);
			continue;
		}
		const resp = await handleLocalProjectForgeMcpRequest(req, clientOptions);
		if (resp) {
			process.stdout.write(`${JSON.stringify(resp)}\n`);
		}
	}
}
