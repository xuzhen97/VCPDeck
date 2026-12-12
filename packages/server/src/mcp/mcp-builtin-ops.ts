/**
 * VCPDeck 内建 MCP Provider 扩展工具集（Launcher 盘点、Job、文件分段与分享、
 * FRP/Storage、Features、A2A Tasks/Agents、Tailnet、Terminal、Release、MCP 观测）。
 */
import { randomUUID } from "node:crypto";
import {
	ACP_PERMISSION_EXTENSION_URI,
	FILE_RANGE_MAX_BYTES,
	JobType,
	MCP_AUDIT_STATUSES,
	MCP_ERROR_CODES,
	MCP_EXTERNAL_TRANSPORTS,
	JobStatus,
	parseA2aJsonRpcRequest,
	parseAgentPlacementInput,
	parseFeatureCreateInput,
	parseFeatureUpdateInput,
	parseFeatureVerificationReport,
	parseFileJobPayload,
	parseFrpMappingCreateRequest,
	parseFrpOperationTimeout,
	parseTailnetJobPayload,
	parseTerminalSessionCreateRequest,
	type ActorContext,
	type ClientLauncherInventoryEntry,
	type McpAuditStatus,
	type StorageShareStatus,
} from "@vcpdeck/shared";
import type { A2aService } from "../a2a/a2a.service.js";
import { mcpServiceError } from "./mcp-crypto.js";
import {
	asOptionalInt,
	asOptionalString,
	asRequiredString,
	requireService,
	type BuiltinOpsContext,
	type BuiltinToolSpec,
} from "./mcp-builtin-types.js";
import { buildProjectForgeBuiltinSpecs } from "./mcp-projectforge-ops.js";
import { buildVcpBridgeBuiltinSpecs } from "./mcp-vcp-bridge-ops.js";
import { buildEventBusBuiltinSpecs } from "./mcp-event-bus-ops.js";
import { buildNotificationBuiltinSpecs } from "./mcp-notification-ops.js";

function toPublicShareUrl(
	baseUrl: string | undefined,
	sharePath: string,
): string | null {
	const resolvedBase = baseUrl ?? asOptionalString(process.env.VCPDECK_PUBLIC_URL);
	if (!resolvedBase) return null;
	const parsed = new URL(resolvedBase);
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			"baseUrl 必须是 http 或 https 地址",
			400,
		);
	}
	return new URL(sharePath, parsed).toString();
}

function projectFrpsInstance(instance: {
	id: string;
	name: string;
	serverAddr: string;
	serverPort: number;
	dashboardScheme?: string | null;
	dashboardHost?: string | null;
	dashboardPort?: number | null;
	portRangeStart?: number | null;
	portRangeEnd?: number | null;
	isDefault: boolean;
	createdAt: string;
	updatedAt: string;
}) {
	return {
		id: instance.id,
		name: instance.name,
		serverAddr: instance.serverAddr,
		serverPort: instance.serverPort,
		dashboardScheme: instance.dashboardScheme ?? null,
		dashboardHost: instance.dashboardHost ?? null,
		dashboardPort: instance.dashboardPort ?? null,
		portRangeStart: instance.portRangeStart ?? null,
		portRangeEnd: instance.portRangeEnd ?? null,
		isDefault: instance.isDefault,
		createdAt: instance.createdAt,
		updatedAt: instance.updatedAt,
	};
}

const ALLOWED_JOB_STATUSES = new Set<string>([...Object.values(JobStatus), "active"]);

function parseJobStatusFilter(
	value: unknown,
): JobStatus | "active" | undefined {
	const raw = asOptionalString(value);
	if (!raw) return undefined;
	if (!ALLOWED_JOB_STATUSES.has(raw)) {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`无效的 Job status: ${raw}`,
			400,
		);
	}
	return raw as JobStatus | "active";
}

async function callA2aRpc(
	a2a: A2aService | undefined,
	reqInput: unknown,
	actor: ActorContext,
): Promise<unknown> {
	const service = requireService(a2a, "A2aService");
	const req = parseA2aJsonRpcRequest(reqInput);
	const res = await service.rpc(req, actor);
	if ("error" in res && res.error) {
		throw new Error(`${res.error.message} (${res.error.code})`);
	}
	return (res as { result?: unknown }).result;
}

function requireAdminActor(actor: ActorContext, actionLabel: string): void {
	if (!actor.isAdmin) {
		throw mcpServiceError(
			"FORBIDDEN",
			`仅管理员可执行${actionLabel}`,
			403,
		);
	}
}

function asOptionalStringArray(
	value: unknown,
	field: string,
): string[] | undefined {
	if (value === undefined) return undefined;
	if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`${field} 必须是字符串数组`,
			400,
		);
	}
	return value as string[];
}

function asOptionalStringMap(
	value: unknown,
	field: string,
): Record<string, string> | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`${field} 必须是键值对对象`,
			400,
		);
	}
	for (const [k, v] of Object.entries(value)) {
		if (typeof v !== "string") {
			throw mcpServiceError(
				MCP_ERROR_CODES.INVALID_TOOL_ARGS,
				`${field}["${k}"] 必须是字符串`,
				400,
			);
		}
	}
	return value as Record<string, string>;
}

/** 构建扩展控制面 MCP 工具目录（46 项）。 */
export function buildExtendedBuiltinSpecs(
	ctx: BuiltinOpsContext,
): BuiltinToolSpec[] {
	return [
		// ── 节点 Launcher 盘点（0.28.0） ──
		{
			rawName: "list_client_launchers",
			riskLevel: "read",
			description:
				"盘点 Server 与全部已注册 Client（含离线机器持久化版本）的 Launcher 版本与特性摘要。",
			inputSchema: {
				type: "object",
				properties: {
					offlineOnly: { type: "boolean", description: "仅返回当前离线机器" },
					attentionOnly: {
						type: "boolean",
						description: "仅返回未上报或与 Server Launcher 版本不一致的节点",
					},
				},
			},
			handler: async (args) => {
				const installer = requireService(ctx.clientInstaller, "ClientInstallerService");
				const config = await installer.getConfig();
				const target = config.serverLauncherVersion ?? config.serverVersion;
				const needsAttention = (entry: ClientLauncherInventoryEntry) =>
					entry.launcherVersion === null ||
					(Boolean(target) && entry.launcherVersion !== target);
				const all = config.launchers ?? [];
				const launchers = all.filter((entry) => {
					if (args.offlineOnly === true && entry.online) return false;
					if (args.attentionOnly === true && !needsAttention(entry)) return false;
					return true;
				});
				return {
					serverVersion: config.serverVersion,
					serverLauncherVersion: config.serverLauncherVersion ?? null,
					totalCount: all.length,
					offlineCount: all.filter((entry) => !entry.online).length,
					reportedCount: all.filter((entry) => entry.launcherVersion !== null).length,
					attentionCount: all.filter(needsAttention).length,
					launchers,
				};
			},
		},

		// ── Job 扩展查询 ──
		{
			rawName: "list_jobs",
			riskLevel: "read",
			description: "分页查询 Job 历史记录，可按机器与状态（pending/running/done/error/cancelled/active）过滤。",
			inputSchema: {
				type: "object",
				properties: {
					client: { type: "string", description: "可选：clientId 或机器别名" },
					status: { type: "string", description: "可选：状态过滤" },
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const clientRef = asOptionalString(args.client);
				const clientId = clientRef ? await ctx.resolveClientId(clientRef) : undefined;
				return ctx.jobs.list({
					clientId,
					status: parseJobStatusFilter(args.status),
					page: asOptionalInt(args.page, 1, 1, 1000),
					pageSize: asOptionalInt(args.pageSize, 20, 1, 100),
				});
			},
		},
		{
			rawName: "get_job_output",
			riskLevel: "read",
			description: "读取指定 Job 落盘的完整 stdout/stderr spool 输出。",
			inputSchema: {
				type: "object",
				required: ["jobId"],
				properties: {
					jobId: { type: "string", description: "Job ID" },
				},
			},
			handler: async (args) => {
				const jobId = asRequiredString(args.jobId, "jobId");
				const output = await ctx.jobs.readJobOutput(jobId);
				return { jobId, output };
			},
		},

		// ── 远程文件扩展与公开分享 ──
		{
			rawName: "stat_file",
			riskLevel: "read",
			description: "获取目标机器文件或目录的大小、权限、属主、修改时间及符号链接元数据。",
			inputSchema: {
				type: "object",
				required: ["client", "rootDir", "path"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					rootDir: { type: "string", description: "根目录" },
					path: { type: "string", description: "文件或目录路径" },
				},
			},
			handler: async (args, actor, signal) => {
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const payload = parseFileJobPayload(
					JobType.FILE_STAT,
					{
						rootDir: asRequiredString(args.rootDir, "rootDir"),
						path: asRequiredString(args.path, "path"),
					},
					"request",
				);
				return ctx.dispatchAndWaitJob(
					{ clientId, type: JobType.FILE_STAT, payload },
					actor,
					ctx.defaultWaitMs,
					signal,
				);
			},
		},
		{
			rawName: "read_file_range",
			riskLevel: "read",
			description: `分段或从末尾读取目标机器大文件/日志（单次上限 ${FILE_RANGE_MAX_BYTES} 字节，支持 fromEnd 尾查）。`,
			inputSchema: {
				type: "object",
				required: ["client", "rootDir", "path"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					rootDir: { type: "string", description: "根目录" },
					path: { type: "string", description: "文件路径" },
					offset: { type: "integer", description: "起始字节偏移（与 fromEnd 互斥）" },
					length: { type: "integer", description: `读取字节数（1–${FILE_RANGE_MAX_BYTES}）` },
					fromEnd: { type: "boolean", description: "是否从文件末尾反向读取尾部" },
				},
			},
			handler: async (args, actor, signal) => {
				if (args.offset !== undefined && args.fromEnd === true) {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_TOOL_ARGS,
						"offset 与 fromEnd 不能同时使用",
						400,
					);
				}
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const payload = parseFileJobPayload(
					JobType.FILE_READ_RANGE,
					{
						rootDir: asRequiredString(args.rootDir, "rootDir"),
						path: asRequiredString(args.path, "path"),
						...(args.offset !== undefined ? { offset: args.offset } : {}),
						...(args.length !== undefined ? { length: args.length } : {}),
						...(args.fromEnd !== undefined ? { fromEnd: args.fromEnd } : {}),
					},
					"request",
				);
				return ctx.dispatchAndWaitJob(
					{ clientId, type: JobType.FILE_READ_RANGE, payload },
					actor,
					ctx.defaultWaitMs,
					signal,
				);
			},
		},
		{
			rawName: "make_directory",
			riskLevel: "write",
			description: "在目标机器递归创建目录。",
			inputSchema: {
				type: "object",
				required: ["client", "rootDir", "path"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					rootDir: { type: "string", description: "根目录" },
					path: { type: "string", description: "目标目录路径" },
				},
			},
			handler: async (args, actor, signal) => {
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const payload = parseFileJobPayload(
					JobType.FILE_MKDIR,
					{
						rootDir: asRequiredString(args.rootDir, "rootDir"),
						path: asRequiredString(args.path, "path"),
					},
					"request",
				);
				return ctx.dispatchAndWaitJob(
					{ clientId, type: JobType.FILE_MKDIR, payload },
					actor,
					ctx.defaultWaitMs,
					signal,
				);
			},
		},
		{
			rawName: "delete_file",
			riskLevel: "write",
			description: "删除目标机器上的文件或目录（不可恢复；受 PROTECTED_PATH 保护）。",
			inputSchema: {
				type: "object",
				required: ["client", "rootDir", "path"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					rootDir: { type: "string", description: "根目录" },
					path: { type: "string", description: "目标路径" },
					recursive: { type: "boolean", description: "是否递归删除非空目录" },
				},
			},
			handler: async (args, actor, signal) => {
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const payload = parseFileJobPayload(
					JobType.FILE_DELETE,
					{
						rootDir: asRequiredString(args.rootDir, "rootDir"),
						path: asRequiredString(args.path, "path"),
						...(args.recursive !== undefined ? { recursive: args.recursive } : {}),
					},
					"request",
				);
				return ctx.dispatchAndWaitJob(
					{ clientId, type: JobType.FILE_DELETE, payload },
					actor,
					ctx.defaultWaitMs,
					signal,
				);
			},
		},
		{
			rawName: "move_file",
			riskLevel: "write",
			description: "移动或重命名目标机器上的文件或目录（默认不覆盖目标，overwrite=true 解锁）。",
			inputSchema: {
				type: "object",
				required: ["client", "rootDir", "source", "destination"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					rootDir: { type: "string", description: "根目录" },
					source: { type: "string", description: "源路径" },
					destination: { type: "string", description: "目标路径" },
					overwrite: { type: "boolean", description: "目标存在时是否覆盖" },
				},
			},
			handler: async (args, actor, signal) => {
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const payload = parseFileJobPayload(
					JobType.FILE_MOVE,
					{
						rootDir: asRequiredString(args.rootDir, "rootDir"),
						source: asRequiredString(args.source, "source"),
						destination: asRequiredString(args.destination, "destination"),
						...(args.overwrite !== undefined ? { overwrite: args.overwrite } : {}),
					},
					"request",
				);
				return ctx.dispatchAndWaitJob(
					{ clientId, type: JobType.FILE_MOVE, payload },
					actor,
					ctx.defaultWaitMs,
					signal,
				);
			},
		},
		{
			rawName: "share_file",
			riskLevel: "write",
			description:
				"将目标机文件导出到 Storage 并创建长期有效的公开下载链接；若导出超时或已有 fileId，可只传 fileId 补建链接。",
			inputSchema: {
				type: "object",
				properties: {
					client: { type: "string", description: "clientId 或机器别名（与 fileId 二选一）" },
					rootDir: { type: "string", description: "根目录" },
					path: { type: "string", description: "远端文件路径" },
					fileId: { type: "string", description: "已导出完成的文件 fileId（补建链接用）" },
					baseUrl: { type: "string", description: "可选：公开链接基地址（http/https）" },
				},
			},
			handler: async (args, actor, signal) => {
				const shares = requireService(ctx.storageShares, "StorageShareService");
				const baseUrl = asOptionalString(args.baseUrl);
				let fileId = asOptionalString(args.fileId);
				if (fileId && (args.client !== undefined || args.path !== undefined)) {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_TOOL_ARGS,
						"fileId 不能与 client/path 同时提供",
						400,
					);
				}
				if (!fileId) {
					const clientId = await ctx.resolveClientId(
						asRequiredString(args.client, "client"),
					);
					const payload = parseFileJobPayload(
						JobType.FILE_EXPORT,
						{
							rootDir: asRequiredString(args.rootDir, "rootDir"),
							path: asRequiredString(args.path, "path"),
						},
						"request",
					);
					const job = (await ctx.dispatchAndWaitJob(
						{ clientId, type: JobType.FILE_EXPORT, payload },
						actor,
						60_000,
						signal,
					)) as { status?: string; jobId?: string; result?: Record<string, unknown> };
					if (job.status !== JobStatus.DONE) {
						return {
							pendingExport: true,
							job,
							hint: "导出尚未结束，可用 get_job 轮询完成后拿 result.fileId 再调用 share_file(fileId)。",
						};
					}
					const exportedId = job.result?.fileId;
					if (typeof exportedId !== "string" || !exportedId) {
						throw new Error("导出 Job 未返回有效的 fileId");
					}
					fileId = exportedId;
				}
				const created = await shares.create({ fileId }, actor);
				return {
					...created,
					shareUrl: toPublicShareUrl(baseUrl, created.sharePath),
				};
			},
		},
		{
			rawName: "list_shares",
			riskLevel: "read",
			description: "分页查询公开 Storage 分享记录（支持按 fileId 与 active/revoked/invalid 状态筛选）。",
			inputSchema: {
				type: "object",
				properties: {
					fileId: { type: "string", description: "可选：按文件 ID 过滤" },
					status: {
						type: "string",
						enum: ["active", "revoked", "invalid"],
						description: "可选：状态过滤",
					},
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const shares = requireService(ctx.storageShares, "StorageShareService");
				return shares.list({
					fileId: asOptionalString(args.fileId),
					status: asOptionalString(args.status) as StorageShareStatus | undefined,
					page: asOptionalInt(args.page, 1, 1, 1000),
					pageSize: asOptionalInt(args.pageSize, 20, 1, 100),
				});
			},
		},
		{
			rawName: "revoke_share",
			riskLevel: "write",
			description: "撤销指定的公开下载分享（撤销后链接立即失效）。",
			inputSchema: {
				type: "object",
				required: ["shareId"],
				properties: {
					shareId: { type: "string", description: "分享 ID" },
				},
			},
			handler: async (args, actor) => {
				const shares = requireService(ctx.storageShares, "StorageShareService");
				return shares.revoke(asRequiredString(args.shareId, "shareId"), actor);
			},
		},

		// ── FRP & Storage ──
		{
			rawName: "list_frp_instances",
			riskLevel: "read",
			description: "分页列出已配置的 FRPS 服务实例（已自动脱敏，不含 authToken 与 Dashboard 密码）。",
			inputSchema: {
				type: "object",
				properties: {
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const instances = requireService(ctx.frpInstances, "FrpsInstancesService");
				const result = await instances.list(
					asOptionalInt(args.page, 1, 1, 1000),
					asOptionalInt(args.pageSize, 20, 1, 100),
				);
				return {
					...result,
					data: result.data.map(projectFrpsInstance),
				};
			},
		},
		{
			rawName: "get_frp_mapping",
			riskLevel: "read",
			description: "按 mappingId 查询单条 FRP 端口映射详情。",
			inputSchema: {
				type: "object",
				required: ["mappingId"],
				properties: {
					mappingId: { type: "string", description: "映射 ID" },
				},
			},
			handler: async (args) => {
				const id = asRequiredString(args.mappingId, "mappingId");
				const mapping = await ctx.frp.getMapping(id);
				if (!mapping) {
					throw mcpServiceError("FRP_MAPPING_NOT_FOUND", `映射 "${id}" 不存在`, 404);
				}
				return mapping;
			},
		},
		{
			rawName: "create_frp_mapping",
			riskLevel: "write",
			description: "在指定机器创建 FRP 端口映射（tcp/http/https）并下发 frpc；reconciling 期间拒绝写操作。",
			inputSchema: {
				type: "object",
				required: ["client", "proxyType", "localPort"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					proxyType: { type: "string", enum: ["tcp", "http", "https"] },
					localPort: { type: "integer", description: "本地端口（1–65535）" },
					localIp: { type: "string", description: "可选：本地 IP，默认 127.0.0.1" },
					remotePort: { type: "integer", description: "可选：公网 TCP 端口" },
					customDomain: { type: "string", description: "HTTP/HTTPS 必填域名" },
					name: { type: "string", description: "可选：映射名" },
					frpsInstanceId: { type: "string", description: "可选：FRPS 实例 ID" },
					timeoutSeconds: { type: "integer", description: "Dashboard 确认窗口秒数（1–300）" },
				},
			},
			handler: async (args) => {
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const input = parseFrpMappingCreateRequest({
					clientId,
					proxyType: args.proxyType,
					localPort: args.localPort,
					...(args.localIp !== undefined ? { localIp: args.localIp } : {}),
					...(args.remotePort !== undefined ? { remotePort: args.remotePort } : {}),
					...(args.customDomain !== undefined ? { customDomain: args.customDomain } : {}),
					...(args.name !== undefined ? { name: args.name } : {}),
					...(args.frpsInstanceId !== undefined ? { frpsInstanceId: args.frpsInstanceId } : {}),
					...(args.timeoutSeconds !== undefined ? { timeoutSeconds: args.timeoutSeconds } : {}),
				});
				const { mapping, dispatch } = await ctx.frp.createMapping(input);
				ctx.gateway.sendDispatch(dispatch);
				return mapping;
			},
		},
		{
			rawName: "delete_frp_mapping",
			riskLevel: "write",
			description: "删除指定的 FRP 端口映射并通知 Client 移除 frpc 代理。",
			inputSchema: {
				type: "object",
				required: ["mappingId"],
				properties: {
					mappingId: { type: "string", description: "映射 ID" },
					timeoutSeconds: { type: "integer", description: "Dashboard 确认窗口秒数（1–300）" },
				},
			},
			handler: async (args) => {
				const id = asRequiredString(args.mappingId, "mappingId");
				const timeout = parseFrpOperationTimeout(args.timeoutSeconds);
				const result = await ctx.frp.deleteMapping(id, timeout);
				if (!result) {
					throw mcpServiceError("FRP_MAPPING_NOT_FOUND", `映射 "${id}" 不存在`, 404);
				}
				ctx.gateway.sendDispatch(result.dispatch);
				return result.mapping;
			},
		},
		{
			rawName: "get_storage_status",
			riskLevel: "read",
			description: "查看当前激活的 Storage 存储后端类型（local 或 alibaba）与配置更新时间。",
			inputSchema: { type: "object", properties: {} },
			handler: async () => {
				const storage = requireService(ctx.storage, "StorageService");
				return storage.getBackendConfig();
			},
		},

		// ── Features 目录 ──
		{
			rawName: "get_feature",
			riskLevel: "read",
			description: "按 ID 读取单条 Feature Registry 条目的完整契约、调用方式与最近验证证据。",
			inputSchema: {
				type: "object",
				required: ["id"],
				properties: {
					id: { type: "string", description: "Feature ID" },
				},
			},
			handler: async (args) => {
				return ctx.features.get(asRequiredString(args.id, "id"));
			},
		},
		{
			rawName: "create_feature",
			riskLevel: "write",
			description: "在指定机器登记新的 Feature 能力条目（无成功 verification 时初始为 draft）。",
			inputSchema: {
				type: "object",
				required: ["client", "slug", "name", "summary", "scope", "invoke", "verify"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					slug: { type: "string", description: "小写标识" },
					name: { type: "string", description: "显示名" },
					summary: { type: "string", description: "简要描述" },
					scope: { type: "string", enum: ["generic", "machine"] },
					invoke: { type: "object", description: "调用方式契约" },
					verify: { type: "object", description: "验证方式契约" },
					inputs: { type: "array", items: { type: "object" }, description: "可选：参数定义" },
					output: { type: "string", description: "可选：输出说明" },
					notes: { type: "string", description: "可选：备注" },
					sourceJobId: { type: "string", description: "可选：来源 Job ID" },
					verification: { type: "object", description: "可选：首测结果" },
				},
			},
			handler: async (args, actor) => {
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const input = parseFeatureCreateInput({
					slug: args.slug,
					name: args.name,
					summary: args.summary,
					clientId,
					scope: args.scope,
					invoke: args.invoke,
					verify: args.verify,
					...(args.inputs !== undefined ? { inputs: args.inputs } : {}),
					...(args.output !== undefined ? { output: args.output } : {}),
					...(args.notes !== undefined ? { notes: args.notes } : {}),
					...(args.sourceJobId !== undefined ? { sourceJobId: args.sourceJobId } : {}),
					...(args.verification !== undefined ? { verification: args.verification } : {}),
				});
				return ctx.features.create(input, actor);
			},
		},
		{
			rawName: "update_feature",
			riskLevel: "write",
			description: "更新 Feature 条目契约字段或人工设为 draft/retired（active 不可手写）。",
			inputSchema: {
				type: "object",
				required: ["id"],
				properties: {
					id: { type: "string", description: "Feature ID" },
					name: { type: "string" },
					summary: { type: "string" },
					scope: { type: "string", enum: ["generic", "machine"] },
					invoke: { type: "object" },
					verify: { type: "object" },
					inputs: { type: "array", items: { type: "object" } },
					output: { type: "string" },
					notes: { type: "string" },
					status: { type: "string", enum: ["draft", "retired"] },
				},
			},
			handler: async (args) => {
				const id = asRequiredString(args.id, "id");
				const { id: _id, ...rest } = args;
				const patch = parseFeatureUpdateInput(rest);
				return ctx.features.update(id, patch);
			},
		},
		{
			rawName: "report_feature_verification",
			riskLevel: "write",
			description: "上报 Feature 验证结果（ok=true 是将条目标记为 active 的唯一合法途径）。",
			inputSchema: {
				type: "object",
				required: ["id", "ok", "via"],
				properties: {
					id: { type: "string", description: "Feature ID" },
					ok: { type: "boolean", description: "本次验证是否成功" },
					via: { type: "string", description: "验证来源标识" },
					evidence: { type: "string", description: "可选：验证输出摘要" },
				},
			},
			handler: async (args) => {
				const id = asRequiredString(args.id, "id");
				const report = parseFeatureVerificationReport({
					ok: args.ok,
					via: args.via,
					...(args.evidence !== undefined ? { evidence: args.evidence } : {}),
				});
				return ctx.features.reportVerification(id, report);
			},
		},

		// ── A2A v1.0 Tasks & Agents ──
		{
			rawName: "list_agents",
			riskLevel: "read",
			description: "分页列出已注册的受控 A2A Agent Placement。",
			inputSchema: {
				type: "object",
				properties: {
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const agents = requireService(ctx.agents, "AgentRegistryService");
				return agents.list(
					asOptionalInt(args.page, 1, 1, 1000),
					asOptionalInt(args.pageSize, 20, 1, 100),
				);
			},
		},
		{
			rawName: "create_agent",
			riskLevel: "write",
			description: "在指定机器登记新的受控 A2A Agent Placement（cli 或 acp 适配器）。",
			inputSchema: {
				type: "object",
				required: ["client", "agentId", "name", "adapter", "command"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					agentId: { type: "string", description: "Agent 标识" },
					name: { type: "string", description: "显示名" },
					adapter: { type: "string", enum: ["acp", "cli"] },
					command: { type: "string", description: "启动命令" },
					args: { type: "array", items: { type: "string" } },
					cwd: { type: "string" },
					workspaceRoots: { type: "array", items: { type: "string" } },
					skills: { type: "array", items: { type: "string" } },
					enabled: { type: "boolean" },
				},
			},
			handler: async (args, actor) => {
				const agents = requireService(ctx.agents, "AgentRegistryService");
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const input = parseAgentPlacementInput({
					agentId: args.agentId,
					name: args.name,
					adapter: args.adapter,
					clientId,
					command: args.command,
					args: args.args ?? [],
					...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
					workspaceRoots: args.workspaceRoots ?? [],
					...(args.skills !== undefined ? { skills: args.skills } : {}),
					...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
				});
				return agents.create(input, actor);
			},
		},
		{
			rawName: "get_task",
			riskLevel: "read",
			description: "通过 A2A GetTask 读取单个 Task 的完整状态与历史轮次。",
			inputSchema: {
				type: "object",
				required: ["taskId"],
				properties: {
					taskId: { type: "string", description: "Task ID" },
					historyLength: { type: "integer", description: "可选：保留最近轮次数" },
				},
			},
			handler: async (args, actor) =>
				callA2aRpc(
					ctx.a2a,
					{
						jsonrpc: "2.0",
						id: randomUUID(),
						method: "GetTask",
						params: {
							id: asRequiredString(args.taskId, "taskId"),
							...(args.historyLength !== undefined
								? { historyLength: args.historyLength }
								: {}),
						},
					},
					actor,
				),
		},
		{
			rawName: "send_task",
			riskLevel: "write",
			description: "向指定 A2A Agent 派发新 Task 或继续追加用户消息。",
			inputSchema: {
				type: "object",
				required: ["message"],
				properties: {
					agentId: { type: "string", description: "新建任务时必填 Agent ID" },
					intent: { type: "string", description: "新建任务时必填意图摘要" },
					message: { type: "string", description: "发送给 Agent 的消息正文" },
					taskId: { type: "string", description: "追加轮次时提供既有 Task ID" },
					contextId: { type: "string", description: "可选：上下文 ID" },
					acceptanceCriteria: { type: "array", items: { type: "string" } },
				},
			},
			handler: async (args, actor) => {
				const taskId = asOptionalString(args.taskId);
				return callA2aRpc(
					ctx.a2a,
					{
						jsonrpc: "2.0",
						id: randomUUID(),
						method: "SendMessage",
						params: {
							message: {
								messageId: randomUUID(),
								role: "user",
								parts: [{ text: asRequiredString(args.message, "message") }],
								...(taskId ? { taskId } : {}),
								...(asOptionalString(args.contextId)
									? { contextId: asOptionalString(args.contextId) }
									: {}),
							},
							...(!taskId
								? {
										metadata: {
											agentId: asRequiredString(args.agentId, "agentId"),
											intent: asRequiredString(args.intent, "intent"),
											...(args.acceptanceCriteria !== undefined
												? { acceptanceCriteria: args.acceptanceCriteria }
												: {}),
										},
									}
								: {}),
						},
					},
					actor,
				);
			},
		},
		{
			rawName: "cancel_task",
			riskLevel: "write",
			description: "请求取消指定 A2A Task。",
			inputSchema: {
				type: "object",
				required: ["taskId"],
				properties: {
					taskId: { type: "string", description: "Task ID" },
				},
			},
			handler: async (args, actor) =>
				callA2aRpc(
					ctx.a2a,
					{
						jsonrpc: "2.0",
						id: randomUUID(),
						method: "CancelTask",
						params: { id: asRequiredString(args.taskId, "taskId") },
					},
					actor,
				),
		},
		{
			rawName: "answer_task",
			riskLevel: "write",
			description: "答复处于 input-required 状态的 Task 权限/交互确认请求。",
			inputSchema: {
				type: "object",
				required: ["taskId", "requestId", "optionId"],
				properties: {
					taskId: { type: "string", description: "Task ID" },
					requestId: { type: "string", description: "待答复请求 ID" },
					optionId: { type: "string", description: "所选选项 ID" },
					message: { type: "string", description: "可选附加说明" },
				},
			},
			handler: async (args, actor) =>
				callA2aRpc(
					ctx.a2a,
					{
						jsonrpc: "2.0",
						id: randomUUID(),
						method: "SendMessage",
						params: {
							message: {
								messageId: randomUUID(),
								role: "user",
								taskId: asRequiredString(args.taskId, "taskId"),
								parts: [{ text: asOptionalString(args.message) ?? "" }],
							},
							metadata: {
								extensions: {
									[ACP_PERMISSION_EXTENSION_URI]: {
										requestId: asRequiredString(args.requestId, "requestId"),
										outcome: "selected",
										optionId: asRequiredString(args.optionId, "optionId"),
									},
								},
							},
						},
					},
					actor,
				),
		},
		{
			rawName: "get_task_events",
			riskLevel: "read",
			description: "按增量游标读取指定 A2A Task 的审计事件链。",
			inputSchema: {
				type: "object",
				required: ["taskId"],
				properties: {
					taskId: { type: "string", description: "Task ID" },
					since: { type: "integer", description: "起始事件 seq（默认 0）" },
					limit: { type: "integer", description: "条数上限（1–200，默认 100）" },
				},
			},
			handler: async (args) => {
				const audit = requireService(ctx.taskAudit, "TaskAuditService");
				return audit.list(
					asRequiredString(args.taskId, "taskId"),
					asOptionalInt(args.since, 0, 0, 1_000_000),
					asOptionalInt(args.limit, 100, 1, 200),
				);
			},
		},

		// ── Tailnet（不含明文私钥导入） ──
		{
			rawName: "list_tailnet_keys",
			riskLevel: "read",
			description: "分页列出已登记 Tailnet Auth Key 的元信息与复用状态（绝不返回密钥正文）。",
			inputSchema: {
				type: "object",
				properties: {
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const keys = requireService(ctx.tailnetKeys, "TailnetKeyService");
				return keys.listKeys(
					asOptionalInt(args.page, 1, 1, 1000),
					asOptionalInt(args.pageSize, 20, 1, 100),
				);
			},
		},
		{
			rawName: "get_tailnet_status",
			riskLevel: "read",
			description: "查询目标机器的 Tailnet 入网缓存状态、Tailscale IP 与最近操作摘要。",
			inputSchema: {
				type: "object",
				required: ["client"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
				},
			},
			handler: async (args) => {
				const tailnet = requireService(ctx.tailnet, "TailnetService");
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				return tailnet.getStatus(clientId);
			},
		},
		{
			rawName: "tailnet_inspect",
			riskLevel: "read",
			description: "向目标机器下发只读 tailnet.manage inspect 探测任务并等待实时结果。",
			inputSchema: {
				type: "object",
				required: ["client"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
				},
			},
			handler: async (args, actor, signal) => {
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const payload = parseTailnetJobPayload({ action: "inspect" });
				return ctx.dispatchAndWaitJob(
					{ clientId, type: JobType.TAILNET_MANAGE, payload },
					actor,
					ctx.defaultWaitMs,
					signal,
				);
			},
		},
		{
			rawName: "tailnet_ensure",
			riskLevel: "write",
			description: "向目标机器下发 tailnet.manage ensure 入网任务（需指定 credentialId）。",
			inputSchema: {
				type: "object",
				required: ["client", "credentialId"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					credentialId: { type: "string", description: "已登记的 Tailnet 凭据 ID" },
					installIfMissing: { type: "boolean", description: "未安装时是否自动安装官方包" },
					allowUncertainReuse: { type: "boolean", description: "是否允许复用 uncertain 状态的 reusable 凭据" },
				},
			},
			handler: async (args, actor, signal) => {
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				const payload = parseTailnetJobPayload({
					action: "ensure",
					credentialId: asRequiredString(args.credentialId, "credentialId"),
					...(args.installIfMissing !== undefined
						? { installIfMissing: args.installIfMissing }
						: {}),
					...(args.allowUncertainReuse !== undefined
						? { allowUncertainReuse: args.allowUncertainReuse }
						: {}),
				});
				return ctx.dispatchAndWaitJob(
					{ clientId, type: JobType.TAILNET_MANAGE, payload },
					actor,
					30_000,
					signal,
				);
			},
		},

		// ── Terminal 会话生命周期 ──
		{
			rawName: "list_terminal_shells",
			riskLevel: "read",
			description: "探测目标机器可用的 PTY Shell 列表。",
			inputSchema: {
				type: "object",
				required: ["client"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
				},
			},
			handler: async (args) => {
				const terminals = requireService(ctx.terminals, "TerminalService");
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				return terminals.listShells(clientId);
			},
		},
		{
			rawName: "list_terminals",
			riskLevel: "read",
			description: "分页列出目标机器的 Terminal 会话（含活跃与 24h 内中断会话）。",
			inputSchema: {
				type: "object",
				required: ["client"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const terminals = requireService(ctx.terminals, "TerminalService");
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				return terminals.listSessions(
					clientId,
					asOptionalInt(args.page, 1, 1, 1000),
					asOptionalInt(args.pageSize, 20, 1, 100),
				);
			},
		},
		{
			rawName: "create_terminal",
			riskLevel: "write",
			description: "在目标机器创建新的 PTY 终端会话（缺省 shellId 自动选用默认 Shell）。",
			inputSchema: {
				type: "object",
				required: ["client"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					shellId: { type: "string", description: "可选：Shell ID" },
					cols: { type: "integer", description: "可选：列数（默认 120）" },
					rows: { type: "integer", description: "可选：行数（默认 36）" },
				},
			},
			handler: async (args, actor) => {
				const terminals = requireService(ctx.terminals, "TerminalService");
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				let shellId = asOptionalString(args.shellId);
				if (!shellId) {
					const shells = await terminals.listShells(clientId);
					shellId = (shells.find((s) => s.isDefault) ?? shells[0])?.id;
					if (!shellId) {
						throw mcpServiceError(
							"TERMINAL_NO_SHELL",
							"目标机器未报告可用 Shell",
							400,
						);
					}
				}
				const req = parseTerminalSessionCreateRequest({
					shellId,
					cols: asOptionalInt(args.cols, 120, 20, 500),
					rows: asOptionalInt(args.rows, 36, 5, 300),
				});
				return terminals.createSession(clientId, req, actor);
			},
		},
		{
			rawName: "close_terminal",
			riskLevel: "write",
			description: "关闭目标机器上的指定 Terminal 会话。",
			inputSchema: {
				type: "object",
				required: ["client", "sessionId"],
				properties: {
					client: { type: "string", description: "clientId 或机器别名" },
					sessionId: { type: "string", description: "终端会话 ID" },
				},
			},
			handler: async (args, actor) => {
				const terminals = requireService(ctx.terminals, "TerminalService");
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				return terminals.closeSession(
					clientId,
					asRequiredString(args.sessionId, "sessionId"),
					actor,
				);
			},
		},

		// ── Release 运维 ──
		{
			rawName: "list_releases",
			riskLevel: "read",
			description: "分页列出历史 Release 发版记录（含 scope 作用域、status、创建时间与发版说明）。",
			inputSchema: {
				type: "object",
				properties: {
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const releases = requireService(ctx.releases, "ReleaseService");
				return releases.list(
					asOptionalInt(args.page, 1, 1, 1000),
					asOptionalInt(args.pageSize, 20, 1, 100),
				);
			},
		},
		{
			rawName: "get_release_status",
			riskLevel: "read",
			description: "按版本号查询单次 Release 详情与逐台 Client 更新状态。",
			inputSchema: {
				type: "object",
				required: ["version"],
				properties: {
					version: { type: "string", description: "版本号 x.y.z" },
				},
			},
			handler: async (args) => {
				const releases = requireService(ctx.releases, "ReleaseService");
				const version = asRequiredString(args.version, "version");
				const release = await releases.findByVersion(version);
				if (!release) {
					throw mcpServiceError("RELEASE_NOT_FOUND", `Release ${version} 不存在`, 404);
				}
				return release;
			},
		},
		{
			rawName: "retry_release_client",
			riskLevel: "write",
			description: "人工强制触发指定机器在某个 all 作用域 Release 上的客户端补更重试。",
			inputSchema: {
				type: "object",
				required: ["version", "client"],
				properties: {
					version: { type: "string", description: "目标版本号 x.y.z" },
					client: { type: "string", description: "clientId 或机器别名" },
				},
			},
			handler: async (args) => {
				const orchestrator = requireService(
					ctx.releaseOrchestrator,
					"ReleaseOrchestrator",
				);
				const clientId = await ctx.resolveClientId(asRequiredString(args.client, "client"));
				return orchestrator.retryClient(
					asRequiredString(args.version, "version"),
					clientId,
				);
			},
		},

		// ── MCP 网关只读观测（直接查询 Prisma，避免与 Catalog/Admin 循环依赖） ──
		{
			rawName: "list_mcp_profiles",
			riskLevel: "read",
			description: "分页列出 MCP 网关已配置的 Profile 清单及暴露模式。",
			inputSchema: {
				type: "object",
				properties: {
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const prisma = requireService(ctx.prisma, "PrismaService");
				const page = asOptionalInt(args.page, 1, 1, 1000);
				const pageSize = asOptionalInt(args.pageSize, 20, 1, 100);
				const [rows, total] = await Promise.all([
					prisma.mcpProfile.findMany({
						orderBy: [{ createdAt: "asc" }, { id: "asc" }],
						skip: (page - 1) * pageSize,
						take: pageSize,
					}),
					prisma.mcpProfile.count(),
				]);
				return {
					data: rows.map((row) => ({
						id: row.id,
						slug: row.slug,
						name: row.name,
						description: row.description,
						exposureMode: row.exposureMode,
						maxOutputBytes: row.maxOutputBytes,
						enabled: row.enabled,
						updatedAt: row.updatedAt.toISOString(),
					})),
					total,
					page,
					pageSize,
					totalPages: Math.max(1, Math.ceil(total / pageSize)),
				};
			},
		},
		{
			rawName: "list_mcp_audit_logs",
			riskLevel: "read",
			description: "分页及按 Profile/上游/状态（ok/error/denied）筛选 MCP 网关调用审计元数据。",
			inputSchema: {
				type: "object",
				properties: {
					profileSlug: { type: "string", description: "可选：Profile slug" },
					upstreamSlug: { type: "string", description: "可选：上游 slug" },
					status: {
						type: "string",
						enum: [...MCP_AUDIT_STATUSES],
						description: "可选：状态过滤",
					},
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const prisma = requireService(ctx.prisma, "PrismaService");
				const page = asOptionalInt(args.page, 1, 1, 1000);
				const pageSize = asOptionalInt(args.pageSize, 20, 1, 100);
				const statusRaw = asOptionalString(args.status);
				const status =
					statusRaw && (MCP_AUDIT_STATUSES as readonly string[]).includes(statusRaw)
						? (statusRaw as McpAuditStatus)
						: undefined;
				const profileSlug = asOptionalString(args.profileSlug);
				const upstreamSlug = asOptionalString(args.upstreamSlug);
				const where = {
					...(profileSlug ? { profileSlug } : {}),
					...(upstreamSlug ? { upstreamSlug } : {}),
					...(status ? { status } : {}),
				};
				const [rows, total] = await Promise.all([
					prisma.mcpAuditLog.findMany({
						where,
						orderBy: [{ id: "desc" }],
						skip: (page - 1) * pageSize,
						take: pageSize,
					}),
					prisma.mcpAuditLog.count({ where }),
				]);
				return {
					data: rows.map((row) => ({
						id: row.id,
						profileSlug: row.profileSlug,
						upstreamSlug: row.upstreamSlug,
						toolName: row.toolName,
						identityId: row.identityId,
						actorName: row.actorName,
						status: row.status,
						errorCode: row.errorCode,
						durationMs: row.durationMs,
						outputBytes: row.outputBytes,
						truncated: row.truncated,
						createdAt: row.createdAt.toISOString(),
					})),
					total,
					page,
					pageSize,
					totalPages: Math.max(1, Math.ceil(total / pageSize)),
				};
			},
		},

		{
			rawName: "list_outbound_proxies",
			riskLevel: "read",
			description:
				"分页列出受管出站代理摘要（http/https/socks5、启用状态与最近测速状态，不含明文密码），供绑定到 MCP 上游时选用 proxyId。",
			inputSchema: {
				type: "object",
				properties: {
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const prisma = requireService(ctx.prisma, "PrismaService");
				const page = asOptionalInt(args.page, 1, 1, 1000);
				const pageSize = asOptionalInt(args.pageSize, 20, 1, 100);
				const [rows, total] = await Promise.all([
					prisma.outboundProxy.findMany({
						orderBy: [{ createdAt: "asc" }],
						skip: (page - 1) * pageSize,
						take: pageSize,
					}),
					prisma.outboundProxy.count(),
				]);
				return {
					data: rows.map((row) => ({
						id: row.id,
						slug: row.slug,
						name: row.name,
						protocol: row.protocol,
						host: row.host,
						port: row.port,
						enabled: row.enabled,
						lastTestOk: row.lastTestOk,
						lastTestLatencyMs: row.lastTestLatencyMs,
					})),
					total,
					page,
					pageSize,
					totalPages: Math.max(1, Math.ceil(total / pageSize)),
				};
			},
		},
		// ── MCP 网关自助管理与一键导入（Agent 自动配置 MCP） ──
		{
			rawName: "list_mcp_upstreams",
			riskLevel: "read",
			description:
				"分页列出网关内所有已注册 MCP 上游（builtin/http/sse/stdio）、健康状态、工具数及脱敏后的凭据键名。",
			inputSchema: {
				type: "object",
				properties: {
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const admin = requireService(ctx.getMcpAdmin?.(), "McpAdminService");
				const page = asOptionalInt(args.page, 1, 1, 1000);
				const pageSize = asOptionalInt(args.pageSize, 20, 1, 100);
				return admin.listUpstreams(page, pageSize);
			},
		},
		{
			rawName: "import_mcp_servers",
			riskLevel: "write",
			description:
				"一键导入标准 mcpServers JSON 配置（如 GitHub stdio MCP），自动加密存储 env 凭据、同步工具目录并默认绑定至 default Profile（仅管理员）。导入后立即可在当前网关搜索调用。",
			inputSchema: {
				type: "object",
				required: ["configJson"],
				properties: {
					configJson: {
						description:
							"标准 mcpServers JSON 字符串或对象（如 { mcpServers: { github: { command, args, env } } }）",
					},
					slug: {
						type: "string",
						description: "可选：仅当导入单个服务时覆盖生成的 slug",
					},
					profileSlug: {
						type: "string",
						description: "可选：绑定到的目标 Profile slug（默认 default）",
					},
					bindToProfile: {
						type: "boolean",
						description: "是否自动绑定至目标 Profile（默认 true）",
					},
					sync: {
						type: "boolean",
						description: "导入后是否立即同步工具目录（默认 true）",
					},
					overwrite: {
						type: "boolean",
						description: "同名 slug 已存在时是否覆盖更新（默认 false）",
					},
				},
			},
			handler: async (args, actor) => {
				requireAdminActor(actor, "导入 MCP 服务配置");
				const admin = requireService(ctx.getMcpAdmin?.(), "McpAdminService");
				const rawCfg = args.configJson;
				if (
					typeof rawCfg !== "string" &&
					(typeof rawCfg !== "object" || rawCfg === null || Array.isArray(rawCfg))
				) {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_TOOL_ARGS,
						"configJson 必须是 JSON 字符串或配置对象",
						400,
					);
				}
				return admin.importStdioServers(
					{
						configJson: rawCfg as string | Record<string, unknown>,
						slug: asOptionalString(args.slug),
						profileSlug: asOptionalString(args.profileSlug),
						bindToProfile:
							typeof args.bindToProfile === "boolean"
								? args.bindToProfile
								: undefined,
						sync: typeof args.sync === "boolean" ? args.sync : undefined,
						overwrite: args.overwrite === true,
					},
					actor,
				);
			},
		},
		{
			rawName: "upsert_mcp_upstream",
			riskLevel: "write",
			description:
				"按 slug 创建或更新单个外部 MCP 上游（支持 streamable-http / sse / stdio），自动加密敏感凭据、可选立即同步并绑定至 Profile（仅管理员）。",
			inputSchema: {
				type: "object",
				required: ["slug", "transport"],
				properties: {
					slug: { type: "string", description: "唯一标识前缀（小写字母/数字/短横线）" },
					name: { type: "string", description: "显示名称（新建时必填，缺省回退 slug）" },
					description: { type: "string", description: "可选说明" },
					transport: {
						type: "string",
						enum: [...MCP_EXTERNAL_TRANSPORTS],
						description: "传输协议：streamable-http / sse / stdio",
					},
					url: { type: "string", description: "HTTP/SSE 上游 URL" },
					command: { type: "string", description: "stdio 上游启动命令（如 npx）" },
					args: {
						type: "array",
						items: { type: "string" },
						description: "stdio 上游参数数组",
					},
					cwd: { type: "string", description: "可选 stdio 工作目录" },
					timeoutMs: { type: "integer", description: "超时毫秒（1000–300000）" },
					enabled: { type: "boolean", description: "是否启用（默认 true）" },
					publicHeaders: { type: "object", description: "明文 HTTP Headers" },
					secretHeaders: { type: "object", description: "加密存储的敏感 HTTP Headers" },
					publicEnv: { type: "object", description: "明文 stdio 环境变量" },
					secretEnv: { type: "object", description: "加密存储的敏感 stdio 环境变量" },
					proxyId: {
						type: ["string", "null"],
						description: "可选绑定的出站代理 id 或 slug（null 表示直连）",
					},
					sync: { type: "boolean", description: "保存后是否立即同步（默认 true）" },
					profileSlug: { type: "string", description: "自动绑定目标 Profile（默认 default）" },
					bindToProfile: { type: "boolean", description: "是否自动绑定 Profile（默认 true）" },
				},
			},
			handler: async (args, actor) => {
				requireAdminActor(actor, "配置 MCP 上游");
				const admin = requireService(ctx.getMcpAdmin?.(), "McpAdminService");
				const slug = asRequiredString(args.slug, "slug");
				const transport = asRequiredString(args.transport, "transport");
				const raw: Record<string, unknown> = {
					slug,
					name: asOptionalString(args.name) ?? slug,
					transport,
					...(args.description !== undefined
						? { description: asOptionalString(args.description) ?? "" }
						: {}),
					...(asOptionalString(args.url) ? { url: asOptionalString(args.url) } : {}),
					...(asOptionalString(args.command)
						? { command: asOptionalString(args.command) }
						: {}),
					...(args.args !== undefined
						? { args: asOptionalStringArray(args.args, "args") }
						: {}),
					...(args.cwd !== undefined
						? { cwd: args.cwd === null ? null : asOptionalString(args.cwd) ?? null }
						: {}),
					...(typeof args.timeoutMs === "number" ? { timeoutMs: args.timeoutMs } : {}),
					...(typeof args.enabled === "boolean" ? { enabled: args.enabled } : {}),
					...(args.publicHeaders !== undefined
						? { publicHeaders: asOptionalStringMap(args.publicHeaders, "publicHeaders") }
						: {}),
					...(args.secretHeaders !== undefined
						? { secretHeaders: asOptionalStringMap(args.secretHeaders, "secretHeaders") }
						: {}),
					...(args.publicEnv !== undefined
						? { publicEnv: asOptionalStringMap(args.publicEnv, "publicEnv") }
						: {}),
					...(args.secretEnv !== undefined
						? { secretEnv: asOptionalStringMap(args.secretEnv, "secretEnv") }
						: {}),
					...(args.proxyId !== undefined
						? { proxyId: args.proxyId === null ? null : asOptionalString(args.proxyId) ?? null }
						: {}),
				};
				return admin.upsertUpstream(
					{
						raw,
						sync: typeof args.sync === "boolean" ? args.sync : undefined,
						profileSlug: asOptionalString(args.profileSlug),
						bindToProfile:
							typeof args.bindToProfile === "boolean"
								? args.bindToProfile
								: undefined,
					},
					actor,
				);
			},
		},
		{
			rawName: "sync_mcp_upstream",
			riskLevel: "write",
			description: "触发指定 MCP 上游（id 或 slug）重新连接并刷新工具目录缓存（仅管理员）。",
			inputSchema: {
				type: "object",
				required: ["upstream"],
				properties: {
					upstream: { type: "string", description: "上游 id 或 slug" },
				},
			},
			handler: async (args, actor) => {
				requireAdminActor(actor, "同步 MCP 上游");
				const admin = requireService(ctx.getMcpAdmin?.(), "McpAdminService");
				const upstream = asRequiredString(args.upstream, "upstream");
				return admin.syncUpstream(upstream);
			},
		},
		{
			rawName: "delete_mcp_upstream",
			riskLevel: "write",
			description: "删除指定外部 MCP 上游（id 或 slug）并清理对应运行进程与缓存（仅管理员）。",
			inputSchema: {
				type: "object",
				required: ["upstream"],
				properties: {
					upstream: { type: "string", description: "上游 id 或 slug" },
				},
			},
			handler: async (args, actor) => {
				requireAdminActor(actor, "删除 MCP 上游");
				const admin = requireService(ctx.getMcpAdmin?.(), "McpAdminService");
				const ref = asRequiredString(args.upstream, "upstream");
				const found = await admin.findUpstreamByIdOrSlug(ref);
				return admin.deleteUpstream(found.id, actor);
			},
		},
		{
			rawName: "bind_mcp_profile",
			riskLevel: "write",
			description:
				"将指定上游绑定或裁剪进目标 Profile（支持 allowTools/denyTools glob 规则）或解绑（仅管理员）。",
			inputSchema: {
				type: "object",
				required: ["upstream"],
				properties: {
					profile: {
						type: "string",
						description: "目标 Profile id 或 slug（默认 default）",
					},
					upstream: { type: "string", description: "上游 id 或 slug" },
					allowTools: {
						type: "array",
						items: { type: "string" },
						description: "允许暴露的工具 glob 白名单（空数组表示允许全部）",
					},
					denyTools: {
						type: "array",
						items: { type: "string" },
						description: "拒绝暴露的工具 glob 黑名单（优先于白名单）",
					},
					remove: {
						type: "boolean",
						description: "设为 true 时从目标 Profile 中移除该上游绑定",
					},
				},
			},
			handler: async (args, actor) => {
				requireAdminActor(actor, "修改 MCP Profile 绑定");
				const admin = requireService(ctx.getMcpAdmin?.(), "McpAdminService");
				const profile = asOptionalString(args.profile) ?? "default";
				const upstream = asRequiredString(args.upstream, "upstream");
				return admin.bindUpstreamToProfile(profile, upstream, {
					allowTools: asOptionalStringArray(args.allowTools, "allowTools"),
					denyTools: asOptionalStringArray(args.denyTools, "denyTools"),
					remove: args.remove === true,
				});
			},
		},
		...buildProjectForgeBuiltinSpecs(ctx),
		...buildVcpBridgeBuiltinSpecs(ctx),
		...buildEventBusBuiltinSpecs(ctx),
		...buildNotificationBuiltinSpecs(ctx),
	];
}
