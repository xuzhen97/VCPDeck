/**
 * Client 退役/收尾生命周期协议（ADR-0070）。
 *
 * 覆盖：列表状态过滤、单机退休预检/执行/恢复、按离线天数批量 Prune、
 * 以及仅在零关联时允许的物理 Purge。Server 端实现在
 * packages/server/src/client/client.service.ts；本文件只承载协议字段、
 * 枚举、错误码与严格 parser（跨信任边界输入不宽松猜测）。
 */

/** 列表状态过滤（ADR-0070）。缺省 `online` 保持 GET /api/clients 的历史行为（零破坏）。 */
export const CLIENT_LIST_STATUSES = ["online", "offline", "all", "retired"] as const;
/**
 * - `online` / `offline`：活跃未退役机器；
 * - `all`：活跃全集（在线 + 离线，不含已退役）；
 * - `retired`：仅已退役机器。
 */
export type ClientListStatus = (typeof CLIENT_LIST_STATUSES)[number];

/** 生命周期业务稳定错误码（REST 响应体 code 契约；Server 映射对应 HTTP 状态）。 */
export const CLIENT_LIFECYCLE_ERROR_CODES = [
	"CLIENT_NOT_FOUND",
	/** 机器在线：必须先停机/卸载再退役（CAS 前置条件）。 */
	"CLIENT_ONLINE",
	"CLIENT_ALREADY_RETIRED",
	/** restore / purge 要求机器处于已退役状态。 */
	"CLIENT_NOT_RETIRED",
	/** 存在活跃资源占用：需显式 cleanupResources=true 才允许退役。 */
	"CLIENT_HAS_ACTIVE_RESOURCES",
	/** 存在历史审计引用（11 表）：物理 Purge 被拒绝。 */
	"CLIENT_PURGE_BLOCKED",
	/** 批量 Prune 已在进行中（单进程互斥）。 */
	"CLIENT_PRUNE_BUSY",
] as const;
export type ClientLifecycleErrorCode = (typeof CLIENT_LIFECYCLE_ERROR_CODES)[number];

/** 生命周期协议解析错误（400）。 */
export class ClientLifecycleProtocolError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ClientLifecycleProtocolError";
	}
}

/** 严格解析列表状态：允许缺省（Server 解析为 online），未知值直接拒绝。 */
export function parseClientListStatus(
	value: unknown,
): ClientListStatus | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	if (
		typeof value === "string" &&
		(CLIENT_LIST_STATUSES as readonly string[]).includes(value)
	) {
		return value as ClientListStatus;
	}
	throw new ClientLifecycleProtocolError(
		`status 必须是 ${CLIENT_LIST_STATUSES.join("|")}`,
	);
}

/** 退役预检/批量清理的资源占用摘要（逐机）。 */
export interface ClientRetireResourceSummary {
	/** FRP 映射行数（frpsInstanceId+name 唯一名在行存在期间被占用；离线时只能靠退役清理释放）。 */
	frpMappings: number;
	frpMappingNames?: string[];
	/** 启用中的 AgentPlacement 数（退役时禁用，不物理删除）。 */
	activeAgentPlacements: number;
	agentPlacementNames?: string[];
	/** 非 retired 状态的功能条目数（退役时归档为 retired）。 */
	activeFeatures: number;
	/** Git SSH 分发目标行数（退役时删除；机器若仍存在需在 Git 服务侧撤钥轮换）。 */
	gitSshTargets: number;
	/** 非终态 Job 数（悬挂；退役时以 error/CLIENT_RETIRED 收敛并记录事件链）。 */
	activeJobs: number;
	/** 非终态终端会话数（退役时收敛为 interrupted）。 */
	activeTerminalSessions: number;
	/** 在途 Tailnet 管理操作数（退役时删除占位并结算保留凭据）。 */
	tailnetOperations: number;
}

/** 单机退役预检结果。 */
export interface ClientRetirePreview {
	clientId: string;
	online: boolean;
	retired: boolean;
	canRetire: boolean;
	/** canRetire=false 时给出稳定错误码与安全文案。 */
	blocked?: { code: ClientLifecycleErrorCode; message: string };
	/** true 时：未显式传 cleanupResources=true，退役会被 409 CLIENT_HAS_ACTIVE_RESOURCES 拒绝。 */
	cleanupRequired: boolean;
	resources: ClientRetireResourceSummary;
}

export interface ClientRetireInput {
	/** 显式声明资源收敛：删 FRP/GitSsh/在途 Tailnet 行、禁用 AgentPlacement、归档 Feature、终结悬挂 Job 与终端会话。 */
	cleanupResources?: boolean;
	/** 退役备注（裁剪后 ≤200 字符；持久化到 Client.retireReason）。 */
	reason?: string | null;
}

/** 单机退役结果（资源收敛计数；历史审计记录一律原样保留）。 */
export interface ClientRetireResult {
	clientId: string;
	/** 退役时的别名快照（供历史记录显示名回退）。 */
	retiredName: string;
	retiredAt: string;
	cleaned: {
		/** 删除的 FRP 映射行 */
		frpMappings: number;
		/** 删除的 Git SSH 目标行 */
		gitSshTargets: number;
		/** 删除的在途 Tailnet 操作行 */
		tailnetOperations: number;
	};
	disabledAgentPlacements: number;
	retiredFeatures: number;
	/** 收敛为终态的悬挂 Job 数 */
	settledHangingJobs: number;
	endedTerminalSessions: number;
	/** 结算为 uncertain 的 Tailnet 保留凭据数 */
	settledTailnetCredentials: number;
}

export interface ClientRestoreResult {
	clientId: string;
	/** 恢复后的别名；retiredName 被占用时按 nextAvailableName 追加后缀。 */
	name: string;
	/** 是否无冲突复用了 retiredName。 */
	nameRestored: boolean;
}

/**
 * 零关联物理 Purge 的阻塞表清单（11 张历史审计/记录表）：
 * 任一 >0 即 409 CLIENT_PURGE_BLOCKED，绝不破坏历史审计（ADR-0022/0041/0054）。
 */
export const CLIENT_PURGE_BLOCKER_TABLES = [
	"job",
	"agentSession",
	"agentRun",
	"agentAuditEvent",
	"terminalSession",
	"terminalAuditEvent",
	"sessionHostInstance",
	"sessionHostAuditEvent",
	"agentPlacementTask",
	"feature",
	"file",
] as const;
export type ClientPurgeBlockerTable = (typeof CLIENT_PURGE_BLOCKER_TABLES)[number];

/** 零关联物理 Purge 预检。 */
export interface ClientPurgePreview {
	clientId: string;
	retired: boolean;
	online: boolean;
	canPurge: boolean;
	/** 11 张阻塞表全部为 0 ⇒ 通过；否则 409 CLIENT_PURGE_BLOCKED 附明细。 */
	blockers: Partial<Record<ClientPurgeBlockerTable, number>>;
}

export interface ClientPurgeResult {
	clientId: string;
	removed: true;
	/** 零通过前提下 purge 顺带清理的期望态/配置行（非历史审计）计数。 */
	configCleaned: {
		/** 未被 Task 引用的 AgentPlacement（已由阻塞表保证 task=0） */
		agentPlacements: number;
		frpMappings: number;
		gitSshTargets: number;
		/** 退役模块（ADR-0049）残留绑定行 */
		piBindings: number;
		tailnetOperations: number;
	};
}

/** 批量 Prune 的离线天数阈值边界。 */
export const CLIENT_PRUNE_OFFLINE_DAYS_MIN = 1;
export const CLIENT_PRUNE_OFFLINE_DAYS_MAX = 3650;

export interface ClientPruneInput {
	/** 离线阈值（天），整数 ∈ [1, 3650]。 */
	offlineDays: number;
	/** 可选：由 preview 锁定的候选集（只能裁剪，不能放大）。 */
	clientIds?: string[];
	cleanupResources?: boolean;
	reason?: string | null;
}

/** 严格解析批量 Prune 输入（跨信任边界全字段校验）。 */
export function parseClientPruneInput(value: unknown): ClientPruneInput {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new ClientLifecycleProtocolError("input must be an object");
	}
	const record = value as Record<string, unknown>;
	const offlineDays = record.offlineDays;
	if (
		typeof offlineDays !== "number" ||
		!Number.isInteger(offlineDays) ||
		offlineDays < CLIENT_PRUNE_OFFLINE_DAYS_MIN ||
		offlineDays > CLIENT_PRUNE_OFFLINE_DAYS_MAX
	) {
		throw new ClientLifecycleProtocolError(
			`offlineDays 必须是 [${CLIENT_PRUNE_OFFLINE_DAYS_MIN}, ${CLIENT_PRUNE_OFFLINE_DAYS_MAX}] 内的整数`,
		);
	}
	let clientIds: string[] | undefined;
	if (record.clientIds !== undefined) {
		if (
			!Array.isArray(record.clientIds) ||
			record.clientIds.some(
				(id) => typeof id !== "string" || id.trim() === "",
			)
		) {
			throw new ClientLifecycleProtocolError("clientIds 必须是非空字符串数组");
		}
		if (new Set(record.clientIds).size !== record.clientIds.length) {
			throw new ClientLifecycleProtocolError("clientIds 不得包含重复值");
		}
		clientIds = (record.clientIds as string[]).map((id) => id.trim());
	}
	const retire = parseClientRetireInput({
		cleanupResources: record.cleanupResources,
		reason: record.reason,
	});
	return {
		offlineDays,
		...(clientIds !== undefined ? { clientIds } : {}),
		...(retire.cleanupResources !== undefined
			? { cleanupResources: retire.cleanupResources }
			: {}),
		...(retire.reason !== undefined ? { reason: retire.reason } : {}),
	};
}

/** 严格解析单机退役输入；缺省 = 有活跃资源时拒收（fail closed）。 */
export function parseClientRetireInput(value: unknown): ClientRetireInput {
	if (value === undefined || value === null) return {};
	if (typeof value !== "object" || Array.isArray(value)) {
		throw new ClientLifecycleProtocolError("input must be an object");
	}
	const record = value as Record<string, unknown>;
	if (
		record.cleanupResources !== undefined &&
		typeof record.cleanupResources !== "boolean"
	) {
		throw new ClientLifecycleProtocolError("cleanupResources 必须是布尔值");
	}
	if (
		record.reason !== undefined &&
		record.reason !== null &&
		typeof record.reason !== "string"
	) {
		throw new ClientLifecycleProtocolError("reason 必须是字符串或 null");
	}
	const reasonRaw =
		typeof record.reason === "string" ? record.reason.trim() : undefined;
	if (reasonRaw !== undefined && reasonRaw.length > 200) {
		throw new ClientLifecycleProtocolError("reason 最长 200 字符");
	}
	return {
		...(typeof record.cleanupResources === "boolean"
			? { cleanupResources: record.cleanupResources }
			: {}),
		...(reasonRaw ? { reason: reasonRaw } : {}),
	};
}

/** 批量 Prune 预览候选（按 lastSeenAt 由旧到新排序）。 */
export interface ClientPruneCandidate {
	clientId: string;
	/** 显示名（name ?? retiredName ?? hostname；活跃机 name 恒非空）。 */
	name: string;
	hostname: string;
	os: string;
	clientVersion: string;
	/** 离线基准天数（向下取整）。 */
	offlineDays: number;
	/** 离线基准时间 ISO（lastHeartbeatAt ?? connectedAt ?? createdAt）。 */
	lastSeenAt: string;
	online: false;
	/** true 时：未声明 cleanupResources=true 的机器会在 run 中被跳过。 */
	cleanupRequired: boolean;
	resources: ClientRetireResourceSummary;
}

/** 批量 Prune 预览。 */
export interface ClientPrunePreview {
	offlineDays: number;
	/** 活跃（未退役）且离线的机器总数。 */
	totalOfflineActive: number;
	/** 满足阈值的候选，按 lastSeenAt 由旧到新排序。 */
	candidates: ClientPruneCandidate[];
}

/** 批量 Prune 执行结果（逐机明细，绝不静默）。 */
export interface ClientPruneRunResult {
	offlineDays: number;
	retired: Array<{ clientId: string; retiredName: string }>;
	/** 单机跳过：在线 / 已退役 / 有活跃资源但未见 cleanupResources 等。 */
	skipped: Array<{ clientId: string; code: string; message: string }>;
	/** 事务等非预期异常（附安全 message）。 */
	failed: Array<{ clientId: string; message: string }>;
}
