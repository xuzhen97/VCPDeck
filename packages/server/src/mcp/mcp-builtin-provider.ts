/**
 * VCPDeck 内建 MCP Provider（`builtin://vcpdeck`，ADR-0068）。
 *
 * 直接注入 Server 领域 Services，将机器、功能目录、Job 执行、远程文件、FRP 与 A2A Task
 * 收敛为高内聚的 MCP Tools（不走 HTTP 环回，不越过既有能力与校验边界）。
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { Inject, Injectable, Optional, forwardRef } from "@nestjs/common";
import {
	JobStatus,
	JobType,
	MCP_ERROR_CODES,
	isLocalClientAlias,
	parseClientPruneInput,
	parseClientRetireInput,
	parseFileJobPayload,
	type ActorContext,
	type McpCallToolResult,
} from "@vcpdeck/shared";
import { A2aService } from "../a2a/a2a.service.js";
import { AgentRegistryService } from "../agent-registry/agent-registry.service.js";
import { ClientInstallerService } from "../client-installer/client-installer.service.js";
import { ClientService } from "../client/client.service.js";
import { ClientGateway } from "../events/client.gateway.js";
import { FeatureService } from "../feature/feature.service.js";
import { FrpsInstancesService } from "../frp/frp-instances.service.js";
import { FrpService } from "../frp/frp.service.js";
import { JobLogService } from "../job/job-log.service.js";
import { JobService } from "../job/job.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { ReleaseOrchestrator } from "../release/release.orchestrator.js";
import { ReleaseService } from "../release/release.service.js";
import { StorageShareService } from "../storage/storage-share.service.js";
import { StorageResourceService } from "../storage/storage-resource.service.js";
import { StorageService } from "../storage/storage.service.js";
import { TailnetKeyService } from "../tailnet/tailnet-key.service.js";
import { TailnetService } from "../tailnet/tailnet.service.js";
import { TaskAuditService } from "../task/task-audit.service.js";
import { TaskService } from "../task/task.service.js";
import { TerminalService } from "../terminal/terminal.service.js";
import { ProjectForgeService } from "../projectforge/projectforge.service.js";
import { VcpBridgeService } from "../vcp-bridge/vcp-bridge.service.js";
import { EventBusService } from "../event-bus/event-bus.service.js";
import { NotificationService } from "../notification/notification.service.js";
import { LlmProviderService } from "../llm-provider/llm-provider.service.js";
import { BuiltinAgentService } from "../builtin-agent/builtin-agent.service.js";
import { BuiltinAgentRuntimeService } from "../builtin-agent/builtin-agent-runtime.service.js";
import { SolidifiedScriptService } from "../solidified-script/solidified-script.service.js";
import { buildExtendedBuiltinSpecs } from "./mcp-builtin-ops.js";
import {
	asOptionalInt,
	asOptionalString,
	asRequiredString,
	type BuiltinMcpAdminOps,
	type BuiltinToolSpec,
} from "./mcp-builtin-types.js";
import { mcpServiceError } from "./mcp-crypto.js";

const DEFAULT_WAIT_MS = 15_000;
const MAX_WAIT_MS = 60_000;
const TERMINAL_JOB_STATUSES = new Set<string>([
	JobStatus.DONE,
	JobStatus.ERROR,
	JobStatus.CANCELLED,
	JobStatus.DISCONNECTED,
]);

export type { BuiltinToolSpec };

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) {
			resolve();
			return;
		}
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				resolve();
			},
			{ once: true },
		);
	});
}

@Injectable()
export class McpBuiltinProvider {
	private readonly specs: BuiltinToolSpec[];
	private readonly byName = new Map<string, BuiltinToolSpec>();
	private readonly requestContext = new AsyncLocalStorage<{
		localClientId?: string;
	}>();
	private mcpAdmin?: BuiltinMcpAdminOps;

	constructor(
		@Inject(ClientService) private readonly clients: ClientService,
		@Inject(FeatureService) private readonly features: FeatureService,
		@Inject(JobService) private readonly jobs: JobService,
		@Inject(JobLogService) private readonly jobLogs: JobLogService,
		@Inject(ClientGateway) private readonly gateway: ClientGateway,
		@Inject(FrpService) private readonly frp: FrpService,
		@Inject(TaskService) private readonly tasks: TaskService,
		@Optional()
		@Inject(ClientInstallerService)
		private readonly clientInstaller?: ClientInstallerService,
		@Optional()
		@Inject(FrpsInstancesService)
		private readonly frpInstances?: FrpsInstancesService,
		@Optional()
		@Inject(StorageService)
		private readonly storage?: StorageService,
		@Optional()
		@Inject(StorageShareService)
		private readonly storageShares?: StorageShareService,
		@Optional()
		@Inject(ReleaseService)
		private readonly releases?: ReleaseService,
		@Optional()
		@Inject(ReleaseOrchestrator)
		private readonly releaseOrchestrator?: ReleaseOrchestrator,
		@Optional()
		@Inject(TailnetKeyService)
		private readonly tailnetKeys?: TailnetKeyService,
		@Optional()
		@Inject(TailnetService)
		private readonly tailnet?: TailnetService,
		@Optional()
		@Inject(TerminalService)
		private readonly terminals?: TerminalService,
		@Optional()
		@Inject(AgentRegistryService)
		private readonly agents?: AgentRegistryService,
		@Optional()
		@Inject(TaskAuditService)
		private readonly taskAudit?: TaskAuditService,
		@Optional()
		@Inject(A2aService)
		private readonly a2a?: A2aService,
		@Optional()
		@Inject(PrismaService)
		private readonly prisma?: PrismaService,
		@Optional()
		@Inject(ProjectForgeService)
		private readonly projectForge?: ProjectForgeService,
		@Optional()
		@Inject(VcpBridgeService)
		private readonly vcpBridge?: VcpBridgeService,
		@Optional()
		@Inject(EventBusService)
		private readonly eventBus?: EventBusService,
		@Optional()
		@Inject(NotificationService)
		private readonly notifications?: NotificationService,
		@Optional()
		@Inject(LlmProviderService)
		private readonly llmProviders?: LlmProviderService,
		@Optional()
		@Inject(BuiltinAgentService)
		private readonly builtinAgents?: BuiltinAgentService,
		@Optional()
		@Inject(forwardRef(() => BuiltinAgentRuntimeService))
		private readonly builtinRuntime?: BuiltinAgentRuntimeService,
		@Optional()
		@Inject(SolidifiedScriptService)
		private readonly solidifiedScripts?: SolidifiedScriptService,
		@Optional()
		@Inject(StorageResourceService)
		private readonly storageResources?: StorageResourceService,
	) {
		this.specs = this.buildSpecs();
		for (const spec of this.specs) {
			this.byName.set(spec.rawName, spec);
		}
	}

	/** 绑定 MCP 网关管理服务（由 McpModule.onModuleInit 注入，避免循环依赖）。 */
	bindAdminOps(ops: BuiltinMcpAdminOps): void {
		this.mcpAdmin = ops;
	}

	/** 返回内建工具目录供同步写入缓存。 */
	listTools(): BuiltinToolSpec[] {
		return this.specs;
	}

	/** 执行内建工具并封装为标准 MCP CallToolResult。 */
	async callTool(
		rawName: string,
		args: Record<string, unknown>,
		actor: ActorContext,
		signal?: AbortSignal,
		localClientId?: string,
	): Promise<McpCallToolResult> {
		const spec = this.byName.get(rawName);
		if (!spec) {
			throw mcpServiceError(
				MCP_ERROR_CODES.TOOL_NOT_FOUND,
				`未找到内建工具: ${rawName}`,
				404,
			);
		}
		try {
			const payload = await this.requestContext.run({ localClientId }, () =>
				spec.handler(args, actor, signal),
			);
			const text =
				typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
			return { content: [{ type: "text", text }] };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return {
				isError: true,
				content: [{ type: "text", text: message }],
			};
		}
	}

	/** 支持通过 clientId、机器别名 name 或 `self`/`@local` 解析目标 Client。 */
	private async resolveClientId(clientRef: string): Promise<string> {
		const list = await this.clients.listAll();
		if (isLocalClientAlias(clientRef)) {
			const localId = this.requestContext.getStore()?.localClientId?.trim();
			if (!localId) {
				throw mcpServiceError(
					MCP_ERROR_CODES.INVALID_TOOL_ARGS,
					"当前 MCP 会话未声明本机 Client（请通过 vcpdeck mcp stdio 连接、传递 X-VCPDeck-Client-Id 请求头，或显式指定机器别名）",
					400,
				);
			}
			const localHit = list.find((c) => c.clientId === localId);
			if (!localHit) {
				throw mcpServiceError(
					MCP_ERROR_CODES.INVALID_TOOL_ARGS,
					`当前 MCP 会话声明的本机 Client (${localId}) 不存在或已退役`,
					404,
				);
			}
			return localHit.clientId;
		}
		const exactId = list.find((c) => c.clientId === clientRef);
		if (exactId) return exactId.clientId;
		const byName = list.find(
			(c) => c.name.toLowerCase() === clientRef.toLowerCase(),
		);
		if (byName) return byName.clientId;
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`未找到目标机器: ${clientRef}`,
			404,
		);
	}

	/** 创建、派发 Job 并短等收敛；超时仍在运行时优雅降级返回 running 状态与 jobId。 */
	private async dispatchAndWaitJob(
		params: {
			clientId: string;
			type: string;
			payload: Record<string, unknown>;
			timeout?: number;
		},
		actor: ActorContext,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<unknown> {
		const { result, dispatch } = await this.jobs.create(params, actor);
		if (dispatch) {
			this.gateway.sendDispatch(dispatch);
		}
		if (waitMs <= 0) return result;

		const deadline = Date.now() + waitMs;
		let delay = 150;
		while (Date.now() < deadline && !signal?.aborted) {
			await sleep(delay, signal);
			const info = await this.jobs.findById(result.jobId);
			if (info && TERMINAL_JOB_STATUSES.has(info.status)) {
				return info;
			}
			delay = Math.min(500, delay + 100);
		}
		return (await this.jobs.findById(result.jobId)) ?? result;
	}

	private buildSpecs(): BuiltinToolSpec[] {
		return [
			{
				rawName: "self_client",
				riskLevel: "read",
				description:
					"查询当前 MCP 会话所属的工作机 Client（由本地 vcpdeck mcp stdio 或 X-VCPDeck-Client-Id 请求头声明）；未声明或已退役时如实返回 bound=false。",
				inputSchema: {
					type: "object",
					properties: {},
				},
				handler: async () => {
					const localId = this.requestContext.getStore()?.localClientId?.trim();
					if (!localId) {
						return {
							bound: false,
							status: "unbound",
							reason: "当前 MCP 会话未携带本机 Client 声明（请使用 vcpdeck mcp stdio 或传 X-VCPDeck-Client-Id 请求头）",
						};
					}
					const list = await this.clients.listAll();
					const hit = list.find((c) => c.clientId === localId);
					if (!hit) {
						return {
							bound: false,
							status: "unbound",
							declaredClientId: localId,
							reason: `声明的本机 Client (${localId}) 在控制面不存在或已退役`,
						};
					}
					return {
						bound: true,
						status: "resolved",
						client: {
							clientId: hit.clientId,
							name: hit.name,
							hostname: hit.hostname,
							os: hit.os,
							online: hit.online,
							machineFingerprint: hit.machineFingerprint ?? null,
						},
					};
				},
			},
			{
				rawName: "list_machines",
				riskLevel: "read",
				description:
					"列出 VCPDeck 管理的机器（含在线状态、OS、别名、能力摘要、公网注解与 Tailnet 地址）；默认只含活跃（未退役）机器。",
				inputSchema: {
					type: "object",
					properties: {
						onlineOnly: {
							type: "boolean",
							description: "仅返回当前在线机器",
						},
						includeRetired: {
							type: "boolean",
							description: "含已退役机器（ADR-0070）",
						},
						query: {
							type: "string",
							description: "按别名、hostname 或 OS 关键字过滤",
						},
					},
				},
				handler: async (args) => {
					const onlineOnly = args.onlineOnly === true;
					const includeRetired = args.includeRetired === true;
					const q = asOptionalString(args.query)?.toLowerCase();
					const list = onlineOnly
						? await this.clients.listOnline()
						: includeRetired
							? await this.clients.listAllIncludingRetired()
							: await this.clients.listAll();
					const filtered = q
						? list.filter(
								(c) =>
									c.name.toLowerCase().includes(q) ||
									c.hostname.toLowerCase().includes(q) ||
									c.os.toLowerCase().includes(q) ||
									c.clientId.toLowerCase().includes(q),
							)
						: list;
					return filtered.map((c) => ({
						clientId: c.clientId,
						name: c.name,
						hostname: c.hostname,
						os: c.os,
						online: c.online,
						clientVersion: c.clientVersion,
						launcherVersion: c.launcherVersion ?? null,
						launcherFeatures: c.launcherFeatures ?? [],
						capabilities: c.capabilities,
						tailnetIp: c.tailnet?.ipv4?.[0] ?? null,
						annotations: c.annotations,
						lastHeartbeatAt: c.lastHeartbeatAt,
						...(c.retiredAt
							? {
									retiredAt: c.retiredAt,
									retiredName: c.retiredName ?? null,
									retiredByName: c.retiredByName ?? null,
									retireReason: c.retireReason ?? null,
								}
							: {}),
					}));
				},
			},
			{
				rawName: "get_machine",
				riskLevel: "read",
				description: "按 clientId 或机器别名获取单台机器的完整状态、磁盘与能力详情。",
				inputSchema: {
					type: "object",
					required: ["client"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
					},
				},
				handler: async (args) => {
					const ref = asRequiredString(args.client, "client");
					const clientId = await this.resolveClientId(ref);
					const list = await this.clients.listAll();
					return list.find((c) => c.clientId === clientId) ?? null;
				},
			},
			{
				rawName: "preview_retire_machine",
				riskLevel: "read",
				description:
					"退役预检：列出机器的活跃资源占用（FRP 映射/Agent 配置/功能条目/Git SSH 目标/悬挂 Job 与终端会话/Tailnet 占位）与是否可退役（ADR-0070）。",
				inputSchema: {
					type: "object",
					required: ["client"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
					},
				},
				handler: async (args) => {
					const ref = asRequiredString(args.client, "client");
					const clientId = await this.resolveClientId(ref);
					return this.clients.previewRetire(clientId);
				},
			},
			{
				rawName: "retire_machine",
				riskLevel: "write",
				description:
					"退役指定机器（须离线；CAS 原子释放别名并收敛资源，历史审计保留）。有活跃资源占用且未显式传 cleanupResources=true 时以 409 拒绝（ADR-0070）。",
				inputSchema: {
					type: "object",
					required: ["client"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
						cleanupResources: {
							type: "boolean",
							description: "显式清理 FRP/GitSsh/Agent/Feature/悬挂运行态",
						},
						reason: { type: "string", description: "退役备注（≤200 字符）" },
					},
				},
				handler: async (args, actor) => {
					const ref = asRequiredString(args.client, "client");
					const clientId = await this.resolveClientId(ref);
					const input = parseClientRetireInput({
						cleanupResources: args.cleanupResources,
						reason: asOptionalString(args.reason),
					});
					return this.clients.retire(clientId, input, {
						displayName: actor.displayName,
					});
				},
			},
			{
				rawName: "restore_machine",
				riskLevel: "write",
				description:
					"恢复已退役机器回离线池，尽量复用退役前别名；不重开 FRP/Agent/Feature/Git SSH 配置（ADR-0070）。",
				inputSchema: {
					type: "object",
					required: ["client"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
					},
				},
				handler: async (args) => {
					const ref = asRequiredString(args.client, "client");
					const clientId = await this.resolveClientId(ref);
					return this.clients.restore(clientId);
				},
			},
			{
				rawName: "prune_offline_machines",
				riskLevel: "write",
				description:
					"按离线天数批量退役离线机器（ADR-0070）。默认 dryRun（仅预览候选与资源占用）；必须显式传 dryRun=false 才执行，逐机返回 retired/skipped/failed 明细。",
				inputSchema: {
					type: "object",
					required: ["offlineDays"],
					properties: {
						offlineDays: {
							type: "integer",
							description: "离线阈值（天，1–3650）",
						},
						clientIds: {
							type: "array",
							items: { type: "string" },
							description: "可选：锁定预览集（只能裁剪）",
						},
						cleanupResources: { type: "boolean" },
						reason: { type: "string", description: "退役备注（≤200 字符）" },
						dryRun: { type: "boolean", description: "默认 true 仅预览" },
					},
				},
				handler: async (args, actor) => {
					const rawDays = args.offlineDays;
					if (typeof rawDays !== "number" || !Number.isInteger(rawDays)) {
						throw mcpServiceError(
							MCP_ERROR_CODES.INVALID_TOOL_ARGS,
							"offlineDays 必须是整数",
							400,
						);
					}
					const input = parseClientPruneInput({
						offlineDays: rawDays,
						clientIds: args.clientIds,
						cleanupResources: args.cleanupResources,
						reason: asOptionalString(args.reason),
					});
					if (args.dryRun !== false) {
						return this.clients.previewPrune(input.offlineDays);
					}
					return this.clients.runPrune(input, {
						displayName: actor.displayName,
					});
				},
			},
			{
				rawName: "purge_retired_machine",
				riskLevel: "write",
				description:
					"物理清除已退役且无任何历史关联的机器；任一历史引用表非零即以 409 CLIENT_PURGE_BLOCKED 拒绝，绝不破坏历史审计（ADR-0070）。",
				inputSchema: {
					type: "object",
					required: ["client"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
					},
				},
				handler: async (args) => {
					const ref = asRequiredString(args.client, "client");
					const clientId = await this.resolveClientId(ref);
					return this.clients.purge(clientId);
				},
			},
			{
				rawName: "list_features",
				riskLevel: "read",
				description:
					"查询机器上已沉淀的可复用功能条目（Feature Registry）及其调用契约与验证状态。",
				inputSchema: {
					type: "object",
					properties: {
						client: { type: "string", description: "可选：clientId 或机器别名" },
						scope: {
							type: "string",
							enum: ["generic", "machine"],
							description: "可选：作用域过滤",
						},
						status: {
							type: "string",
							enum: ["draft", "active", "retired"],
							description: "可选：按状态过滤",
						},
						page: { type: "integer", description: "页码（默认 1）" },
						pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
					},
				},
				handler: async (args) => {
					const clientRef = asOptionalString(args.client);
					const clientId = clientRef
						? await this.resolveClientId(clientRef)
						: undefined;
					const scope = asOptionalString(args.scope) as
						| "generic"
						| "machine"
						| undefined;
					const status = asOptionalString(args.status) as
						| "draft"
						| "active"
						| "retired"
						| undefined;
					const page = asOptionalInt(args.page, 1, 1, 1000);
					const pageSize = asOptionalInt(args.pageSize, 20, 1, 100);
					return this.features.list({ clientId, scope, status, page, pageSize });
				},
			},
			{
				rawName: "run_command",
				riskLevel: "write",
				description:
					"在目标机器执行 shell 命令；默认最多同步等待 waitMs（默认 15s），超时仍在运行则返回 running 与 jobId。",
				inputSchema: {
					type: "object",
					required: ["client", "command"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
						command: { type: "string", description: "要执行的命令字符串" },
						cwd: { type: "string", description: "可选：工作目录" },
						timeoutMs: { type: "integer", description: "可选：命令超时毫秒数" },
						waitMs: {
							type: "integer",
							description: "同步等待收敛毫秒数（0–60000，默认 15000）",
						},
					},
				},
				handler: async (args, actor, signal) => {
					const clientId = await this.resolveClientId(
						asRequiredString(args.client, "client"),
					);
					const command = asRequiredString(args.command, "command");
					const cwd = asOptionalString(args.cwd);
					const timeout =
						args.timeoutMs !== undefined
							? asOptionalInt(args.timeoutMs, 60_000, 1000, 3_600_000)
							: undefined;
					const waitMs = asOptionalInt(args.waitMs, DEFAULT_WAIT_MS, 0, MAX_WAIT_MS);
					return this.dispatchAndWaitJob(
						{
							clientId,
							type: JobType.EXEC,
							payload: {
								mode: "command",
								command,
								...(cwd ? { cwd } : {}),
							},
							...(timeout !== undefined ? { timeout } : {}),
						},
						actor,
						waitMs,
						signal,
					);
				},
			},
			{
				rawName: "get_job",
				riskLevel: "read",
				description: "查询指定 Job 的最新状态、执行结果（stdout/stderr/file content）与安全错误。",
				inputSchema: {
					type: "object",
					required: ["jobId"],
					properties: {
						jobId: { type: "string", description: "Job ID" },
					},
				},
				handler: async (args) => {
					const jobId = asRequiredString(args.jobId, "jobId");
					const info = await this.jobs.findById(jobId);
					if (!info) throw new Error(`未找到 Job: ${jobId}`);
					return info;
				},
			},
			{
				rawName: "get_job_logs",
				riskLevel: "read",
				description: "读取指定 Job 的生命周期诊断事件链（不含命令与输出正文）。",
				inputSchema: {
					type: "object",
					required: ["jobId"],
					properties: {
						jobId: { type: "string", description: "Job ID" },
						since: { type: "integer", description: "增量游标 seq" },
						limit: { type: "integer", description: "条数上限（1–200）" },
					},
				},
				handler: async (args) => {
					const jobId = asRequiredString(args.jobId, "jobId");
					const since = asOptionalInt(args.since, 0, 0, 1_000_000);
					const limit = asOptionalInt(args.limit, 100, 1, 200);
					return this.jobLogs.list(jobId, { since, limit });
				},
			},
			{
				rawName: "cancel_job",
				riskLevel: "write",
				description: "请求取消尚未进入终态的 Job。",
				inputSchema: {
					type: "object",
					required: ["jobId"],
					properties: {
						jobId: { type: "string", description: "Job ID" },
					},
				},
				handler: async (args, actor) => {
					const jobId = asRequiredString(args.jobId, "jobId");
					const res = await this.jobs.cancel(jobId, actor);
					if (res.needsDispatch && res.clientId) {
						this.gateway.sendCancel(res.clientId, jobId);
					}
					return res;
				},
			},
			{
				rawName: "list_file_roots",
				riskLevel: "read",
				description: "获取目标机器允许浏览的根目录与快捷入口。",
				inputSchema: {
					type: "object",
					required: ["client"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
					},
				},
				handler: async (args, actor, signal) => {
					const clientId = await this.resolveClientId(
						asRequiredString(args.client, "client"),
					);
					const payload = parseFileJobPayload(JobType.FILE_ROOTS, {}, "request");
					return this.dispatchAndWaitJob(
						{ clientId, type: JobType.FILE_ROOTS, payload },
						actor,
						DEFAULT_WAIT_MS,
						signal,
					);
				},
			},
			{
				rawName: "list_files",
				riskLevel: "read",
				description: "列出目标机器指定目录下的文件与子目录。",
				inputSchema: {
					type: "object",
					required: ["client", "rootDir", "path"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
						rootDir: { type: "string", description: "根目录（可通过 list_file_roots 获取）" },
						path: { type: "string", description: "相对或绝对目录路径" },
					},
				},
				handler: async (args, actor, signal) => {
					const clientId = await this.resolveClientId(
						asRequiredString(args.client, "client"),
					);
					const payload = parseFileJobPayload(
						JobType.FILE_LIST,
						{
							rootDir: asRequiredString(args.rootDir, "rootDir"),
							path: asRequiredString(args.path, "path"),
						},
						"request",
					);
					return this.dispatchAndWaitJob(
						{ clientId, type: JobType.FILE_LIST, payload },
						actor,
						DEFAULT_WAIT_MS,
						signal,
					);
				},
			},
			{
				rawName: "read_file",
				riskLevel: "read",
				description: "读取目标机器上的文本文件内容（受 VCPDeck 文本大小上限约束）。",
				inputSchema: {
					type: "object",
					required: ["client", "rootDir", "path"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
						rootDir: { type: "string", description: "根目录" },
						path: { type: "string", description: "文件路径" },
						maxBytes: { type: "integer", description: "可选：最大读取字节数" },
					},
				},
				handler: async (args, actor, signal) => {
					const clientId = await this.resolveClientId(
						asRequiredString(args.client, "client"),
					);
					const payload = parseFileJobPayload(
						JobType.FILE_READ_TEXT,
						{
							rootDir: asRequiredString(args.rootDir, "rootDir"),
							path: asRequiredString(args.path, "path"),
							...(args.maxBytes !== undefined ? { maxBytes: args.maxBytes } : {}),
						},
						"request",
					);
					return this.dispatchAndWaitJob(
						{ clientId, type: JobType.FILE_READ_TEXT, payload },
						actor,
						DEFAULT_WAIT_MS,
						signal,
					);
				},
			},
			{
				rawName: "write_file",
				riskLevel: "write",
				description: "写入目标机器上的文本文件（支持乐观并发 mtime 检查或强制覆盖）。",
				inputSchema: {
					type: "object",
					required: ["client", "rootDir", "path", "content"],
					properties: {
						client: { type: "string", description: "clientId 或机器别名" },
						rootDir: { type: "string", description: "根目录" },
						path: { type: "string", description: "文件路径" },
						content: { type: "string", description: "文本正文" },
						force: { type: "boolean", description: "是否强制覆盖" },
						createOnly: { type: "boolean", description: "仅新建，存在则报错" },
						expectedMtimeMs: { type: "number", description: "预期文件 mtimeMs" },
					},
				},
				handler: async (args, actor, signal) => {
					const clientId = await this.resolveClientId(
						asRequiredString(args.client, "client"),
					);
					if (typeof args.content !== "string") {
						throw mcpServiceError(
							MCP_ERROR_CODES.INVALID_TOOL_ARGS,
							"content 必须是字符串",
							400,
						);
					}
					const payload = parseFileJobPayload(
						JobType.FILE_WRITE_TEXT,
						{
							rootDir: asRequiredString(args.rootDir, "rootDir"),
							path: asRequiredString(args.path, "path"),
							content: args.content,
							...(args.force !== undefined ? { force: args.force } : {}),
							...(args.createOnly !== undefined
								? { createOnly: args.createOnly }
								: {}),
							...(args.expectedMtimeMs !== undefined
								? { expectedMtimeMs: args.expectedMtimeMs }
								: {}),
						},
						"request",
					);
					return this.dispatchAndWaitJob(
						{ clientId, type: JobType.FILE_WRITE_TEXT, payload },
						actor,
						DEFAULT_WAIT_MS,
						signal,
					);
				},
			},
			{
				rawName: "list_frp_mappings",
				riskLevel: "read",
				description: "分页列出已配置的 FRP 端口映射及公网访问地址。",
				inputSchema: {
					type: "object",
					properties: {
						client: { type: "string", description: "可选：clientId 或机器别名" },
						page: { type: "integer", description: "页码（默认 1）" },
						pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
					},
				},
				handler: async (args) => {
					const clientRef = asOptionalString(args.client);
					const clientId = clientRef
						? await this.resolveClientId(clientRef)
						: undefined;
					const page = asOptionalInt(args.page, 1, 1, 1000);
					const pageSize = asOptionalInt(args.pageSize, 20, 1, 100);
					return this.frp.listMappings(clientId, page, pageSize);
				},
			},
			{
				rawName: "list_tasks",
				riskLevel: "read",
				description: "分页列出 A2A Task 状态与摘要。",
				inputSchema: {
					type: "object",
					properties: {
						contextId: { type: "string", description: "可选：上下文 ID" },
						agentId: { type: "string", description: "可选：Agent ID" },
						page: { type: "integer", description: "页码（默认 1）" },
						pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
					},
				},
				handler: async (args) => {
					const page = asOptionalInt(args.page, 1, 1, 1000);
					const pageSize = asOptionalInt(args.pageSize, 20, 1, 100);
					return this.tasks.listTasks(
						{
							contextId: asOptionalString(args.contextId),
							agentId: asOptionalString(args.agentId),
						},
						page,
						pageSize,
					);
				},
			},
			...buildExtendedBuiltinSpecs({
				resolveClientId: (ref) => this.resolveClientId(ref),
				dispatchAndWaitJob: (params, actor, waitMs, signal) =>
					this.dispatchAndWaitJob(params, actor, waitMs, signal),
				defaultWaitMs: DEFAULT_WAIT_MS,
				features: this.features,
				jobs: this.jobs,
				jobLogs: this.jobLogs,
				gateway: this.gateway,
				frp: this.frp,
				tasks: this.tasks,
				clientInstaller: this.clientInstaller,
				frpInstances: this.frpInstances,
				storage: this.storage,
				storageShares: this.storageShares,
				storageResources: this.storageResources,
				releases: this.releases,
				releaseOrchestrator: this.releaseOrchestrator,
				tailnetKeys: this.tailnetKeys,
				tailnet: this.tailnet,
				terminals: this.terminals,
				agents: this.agents,
				taskAudit: this.taskAudit,
				a2a: this.a2a,
				prisma: this.prisma,
				projectForge: this.projectForge,
				vcpBridge: this.vcpBridge,
				eventBus: this.eventBus,
				notifications: this.notifications,
				llmProviders: this.llmProviders,
				builtinAgents: this.builtinAgents,
				builtinRuntime: this.builtinRuntime,
				solidifiedScripts: this.solidifiedScripts,
				getMcpAdmin: () => this.mcpAdmin,
			}),
		];
	}
}
