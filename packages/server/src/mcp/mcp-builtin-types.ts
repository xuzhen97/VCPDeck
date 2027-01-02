/**
 * 内建 MCP Provider 公共类型、参数解析助手与服务上下文契约。
 */
import {
	MCP_ERROR_CODES,
	type ActorContext,
	type McpSyncResult,
	type McpToolRiskLevel,
	type McpUpstreamInfo,
	type PaginatedResult,
} from "@vcpdeck/shared";
import type { A2aService } from "../a2a/a2a.service.js";
import type { AgentRegistryService } from "../agent-registry/agent-registry.service.js";
import type { ClientInstallerService } from "../client-installer/client-installer.service.js";
import type { ClientGateway } from "../events/client.gateway.js";
import type { FeatureService } from "../feature/feature.service.js";
import type { FrpsInstancesService } from "../frp/frp-instances.service.js";
import type { FrpService } from "../frp/frp.service.js";
import type { JobLogService } from "../job/job-log.service.js";
import type { JobService } from "../job/job.service.js";
import type { PrismaService } from "../prisma/prisma.service.js";
import type { ReleaseOrchestrator } from "../release/release.orchestrator.js";
import type { ReleaseService } from "../release/release.service.js";
import type { StorageShareService } from "../storage/storage-share.service.js";
import type { StorageResourceService } from "../storage/storage-resource.service.js";
import type { StorageService } from "../storage/storage.service.js";
import type { TailnetKeyService } from "../tailnet/tailnet-key.service.js";
import type { TailnetService } from "../tailnet/tailnet.service.js";
import type { TaskAuditService } from "../task/task-audit.service.js";
import type { TaskService } from "../task/task.service.js";
import type { TerminalService } from "../terminal/terminal.service.js";
import type { ProjectForgeService } from "../projectforge/projectforge.service.js";
import type { VcpBridgeService } from "../vcp-bridge/vcp-bridge.service.js";
import type { EventBusService } from "../event-bus/event-bus.service.js";
import type { NotificationService } from "../notification/notification.service.js";
import type { LlmProviderService } from "../llm-provider/llm-provider.service.js";
import type { BuiltinAgentService } from "../builtin-agent/builtin-agent.service.js";
import type { BuiltinAgentRuntimeService } from "../builtin-agent/builtin-agent-runtime.service.js";
import type { SolidifiedScriptService } from "../solidified-script/solidified-script.service.js";
import { mcpServiceError } from "./mcp-crypto.js";
import type { UpstreamToolItem } from "./mcp-upstream-client.js";

export interface BuiltinToolSpec extends UpstreamToolItem {
	riskLevel: McpToolRiskLevel;
	handler: (
		args: Record<string, unknown>,
		actor: ActorContext,
		signal?: AbortSignal,
	) => Promise<unknown>;
}

/** 内建 MCP 网关自助管理操作契约（经 McpModule.onModuleInit 注入，避免与 Catalog 循环依赖）。 */
export interface BuiltinMcpAdminOps {
	listUpstreams(
		page?: number,
		pageSize?: number,
	): Promise<PaginatedResult<McpUpstreamInfo>>;
	findUpstreamByIdOrSlug(idOrSlug: string): Promise<McpUpstreamInfo>;
	syncUpstream(idOrSlug: string): Promise<McpSyncResult>;
	deleteUpstream(
		id: string,
		actor?: ActorContext,
	): Promise<{ id: string; deleted: true }>;
	bindUpstreamToProfile(
		profileIdOrSlug: string,
		upstreamIdOrSlug: string,
		options?: {
			allowTools?: string[];
			denyTools?: string[];
			remove?: boolean;
			preserveExistingRules?: boolean;
		},
	): Promise<{
		profileId: string;
		profileSlug: string;
		upstreamId: string;
		upstreamSlug: string;
		status: "added" | "updated" | "already_bound" | "removed" | "not_bound";
		allowTools: string[];
		denyTools: string[];
	}>;
	importStdioServers(
		input: {
			configJson: string | Record<string, unknown>;
			slug?: string;
			profileSlug?: string;
			bindToProfile?: boolean;
			sync?: boolean;
			overwrite?: boolean;
		},
		actor?: ActorContext,
	): Promise<{
		total: number;
		profileSlug: string | null;
		items: Array<{
			slug: string;
			action: "created" | "updated";
			upstream: McpUpstreamInfo;
			sync: McpSyncResult | null;
			syncError: string | null;
			binding: unknown;
		}>;
	}>;
	upsertUpstream(
		input: {
			raw: Record<string, unknown>;
			sync?: boolean;
			profileSlug?: string;
			bindToProfile?: boolean;
		},
		actor?: ActorContext,
	): Promise<{
		action: "created" | "updated";
		upstream: McpUpstreamInfo;
		sync: McpSyncResult | null;
		syncError: string | null;
		binding: unknown;
	}>;
}

/** 扩展工具组构建所需的服务与公共助手上下文。 */
export interface BuiltinOpsContext {
	resolveClientId: (clientRef: string) => Promise<string>;
	dispatchAndWaitJob: (
		params: {
			clientId: string;
			type: string;
			payload: Record<string, unknown>;
			timeout?: number;
		},
		actor: ActorContext,
		waitMs: number,
		signal?: AbortSignal,
	) => Promise<unknown>;
	defaultWaitMs: number;
	features: FeatureService;
	jobs: JobService;
	jobLogs: JobLogService;
	gateway: ClientGateway;
	frp: FrpService;
	tasks: TaskService;
	clientInstaller?: ClientInstallerService;
	frpInstances?: FrpsInstancesService;
	storage?: StorageService;
	storageShares?: StorageShareService;
	storageResources?: StorageResourceService;
	releases?: ReleaseService;
	releaseOrchestrator?: ReleaseOrchestrator;
	tailnetKeys?: TailnetKeyService;
	tailnet?: TailnetService;
	terminals?: TerminalService;
	agents?: AgentRegistryService;
	taskAudit?: TaskAuditService;
	a2a?: A2aService;
	prisma?: PrismaService;
	projectForge?: ProjectForgeService;
	vcpBridge?: VcpBridgeService;
	eventBus?: EventBusService;
	notifications?: NotificationService;
	llmProviders?: LlmProviderService;
	builtinAgents?: BuiltinAgentService;
	builtinRuntime?: BuiltinAgentRuntimeService;
	solidifiedScripts?: SolidifiedScriptService;
	getMcpAdmin?: () => BuiltinMcpAdminOps | undefined;
}
export function asOptionalString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0
		? value.trim()
		: undefined;
}

export function asRequiredString(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`缺少或无效的字符串参数: ${field}`,
			400,
		);
	}
	return value.trim();
}

export function asOptionalInt(
	value: unknown,
	fallback: number,
	min: number,
	max: number,
): number {
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value)) {
		return fallback;
	}
	return Math.min(max, Math.max(min, value));
}

export function requireService<T>(service: T | undefined, name: string): T {
	if (!service) {
		throw mcpServiceError(
			"MCP_BUILTIN_UNAVAILABLE",
			`内建 MCP 服务缺少依赖: ${name}`,
			503,
		);
	}
	return service;
}
