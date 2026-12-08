import { Inject, Injectable, Optional } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import { GitSshService } from "../git-ssh/git-ssh.service.js";
import type { Prisma } from "../../generated/client/index.js";
import {
	hasClientAnnotations,
	parseAcpCapabilityStatus,
	parseRemoteDevCapabilityStatus,
	parseClientAnnotations,
	parseFrpCapabilityStatus,
	parseMachineInstallation,
	parseMachineFingerprint,
	parseGitSshCapability,
	parseLauncherFeatures,
	parseLauncherVersion,
	parsePrivilegedCapabilityStatus,
	parseProjectForgeCapabilityStatus,
	parseReleasePlatform,
	parseTailnetCapability,
	type ClientAnnotations,
	type ClientAnnotationsInput,
	type LauncherFeature,
	type MachineInstallationStatus,
	type MachineRegister,
	type PrivilegedCapabilityStatus,
	type ReleasePlatform,
	type Heartbeat,
	type ClientInfo,
	type DiskInfo,
	type FrpCapabilityStatus,
	type TerminalCapabilityStatus,
	type ClientListStatus,
	type ClientPruneCandidate,
	type ClientPruneInput,
	type ClientPrunePreview,
	type ClientPruneRunResult,
	type ClientPurgeBlockerTable,
	type ClientPurgePreview,
	type ClientPurgeResult,
	type ClientRetireInput,
	type ClientRetirePreview,
	type ClientRetireResourceSummary,
	type ClientRetireResult,
	type ClientRestoreResult,
} from "@vcpdeck/shared";

/** 别名已被其他客户端占用（409） */
export const CLIENT_NAME_TAKEN = "CLIENT_NAME_TAKEN";
/** 客户端不存在（404） */
export const CLIENT_NOT_FOUND = "CLIENT_NOT_FOUND";
/** 别名为空（400） */
export const INVALID_CLIENT_NAME = "INVALID_CLIENT_NAME";
/** 注解格式非法（400） */
export const INVALID_CLIENT_ANNOTATIONS = "INVALID_CLIENT_ANNOTATIONS";
/** Client 心跳超时阈值：超过两个以上心跳周期未上报即视为离线。 */
export const CLIENT_HEARTBEAT_TIMEOUT_MS = 30_000;

// ── 生命周期业务错误（ADR-0070）：稳定 code + statusCode，Controller 映射 HttpException ──
export const CLIENT_ONLINE = "CLIENT_ONLINE";
export const CLIENT_ALREADY_RETIRED = "CLIENT_ALREADY_RETIRED";
export const CLIENT_NOT_RETIRED = "CLIENT_NOT_RETIRED";
export const CLIENT_HAS_ACTIVE_RESOURCES = "CLIENT_HAS_ACTIVE_RESOURCES";
export const CLIENT_PURGE_BLOCKED = "CLIENT_PURGE_BLOCKED";
export const CLIENT_PRUNE_BUSY = "CLIENT_PRUNE_BUSY";

/** Job 非终态集合：退役时按悬挂收敛为 error/CLIENT_RETIRED（终态为 done/error/cancelled）。 */
const JOB_NON_TERMINAL_STATUSES = ["pending", "running", "waiting_input", "disconnected"] as const;
/** 终端会话终态（语义对齐 terminal.service 的 TERMINAL_SESSION_END_STATUSES；不跨包 import 防漂移）。 */
const TERMINAL_END_STATUSES = ["exited", "interrupted", "expired", "closed", "error"] as const;

/** 退役资源读取面：事务与主连接同形（调用方显式转换；Prisma delegate 运行时即该形状）。 */
interface RetireReadDb {
  frpMapping: {
    findMany: (args: unknown) => Promise<Array<{ name: string; proxyType: string; localPort: number; remotePort: number | null }>>;
  };
  agentPlacement: {
    findMany: (args: unknown) => Promise<Array<{ agentId: string; name: string }>>;
  };
  feature: { count: (args: unknown) => Promise<number> };
  gitSshTarget: { count: (args: unknown) => Promise<number> };
  job: { count: (args: unknown) => Promise<number> };
  terminalSession: { count: (args: unknown) => Promise<number> };
  tailnetClientOperation: { count: (args: unknown) => Promise<number> };
}

/** 空资源摘要（机器不存在时的预检投影）。 */
const EMPTY_RESOURCE_SUMMARY: ClientRetireResourceSummary = {
  frpMappings: 0,
  activeAgentPlacements: 0,
  activeFeatures: 0,
  gitSshTargets: 0,
  activeJobs: 0,
  activeTerminalSessions: 0,
  tailnetOperations: 0,
};

/** 服务层错误：稳定 code + statusCode，由 Controller 映射为 HttpException */
function clientError(code: string, message: string, statusCode: number): Error {
  return Object.assign(new Error(message), { code, statusCode });
}

/** Prisma 行 → ClientInfo（name 为 null 时回退 hostname，兼容迁移前的旧记录） */
interface ClientRow {
  id: string;
  name: string | null;
  hostname: string;
  os: string;
  cpuModel: string;
  totalMemMB: number;
  clientVersion: string;
  capabilities: string;
  capabilityDetails: string;
  annotations: string;
  disks: string;
  online: boolean;
  cpuPercent: number | null;
  memPercent: number | null;
  lastHeartbeatAt: Date | null;
  connectedAt?: Date | null;
  retiredAt?: Date | null;
  retiredName?: string | null;
  retiredByName?: string | null;
  retireReason?: string | null;
}

@Injectable()
export class ClientService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    // ADR-0070：退役事务成功后回收 Git SSH 进程内租约与能力缓存；旧测试构造可省略。
    @Optional()
    @Inject(GitSshService)
    private readonly gitSsh?: GitSshService,
  ) {}

  async register(dto: MachineRegister, socketId: string) {
    // 持久化契约：capabilityDetails JSON 列同时承载 terminal/frp/privileged 探测摘要
    // 与 installation 安装模式摘要（旧 Client 无 installation 字段时不写入，不推断）。
    const storedDetails: Record<string, unknown> = { ...(dto.capabilityDetails ?? {}) };
    if (dto.releasePlatform !== undefined) {
      storedDetails.releasePlatform = dto.releasePlatform;
    }
    if (dto.launcherFeatures !== undefined) {
      storedDetails.launcherFeatures = dto.launcherFeatures;
    }
    if (dto.launcherVersion !== undefined) {
      storedDetails.launcherVersion = dto.launcherVersion;
    }
    if (dto.installation !== undefined) {
      storedDetails.installation = dto.installation;
    }
    if (dto.machineFingerprint !== undefined) {
      storedDetails.machineFingerprint = dto.machineFingerprint;
    }
    const capabilityDetails = JSON.stringify(storedDetails);
    const common = {
      hostname: dto.hostname,
      os: dto.os,
      cpuModel: dto.cpuModel,
      totalMemMB: dto.totalMemMB,
      clientVersion: dto.clientVersion,
      capabilities: JSON.stringify(dto.capabilities),
      capabilityDetails,
      online: true,
      lastHeartbeatAt: new Date(),
      socketId,
      connectedAt: new Date(),
    };

    // 别名策略（ADR-0070）：
    // - 新机器：生成唯一别名（默认 hostname，重名自动加后缀）；
    // - 活跃旧机器：保持别名不动（迁移前的旧记录 name 为 null 时在此补齐）；
    // - 已退役机器带合法 PSK 重连（存活事实）：自动复活——优先复用 retiredName，
    //   被新机占用则追加唯一后缀；同一次 upsert 内原子清空退役字段。
    const existing = await this.prisma.client.findUnique({
      where: { id: dto.clientId },
      select: { name: true, retiredAt: true, retiredName: true, hostname: true },
    });
    let name: string;
    if (!existing) {
      name = await this.nextAvailableName(dto.hostname);
    } else if (existing.retiredAt) {
      const preferred = existing.retiredName ?? existing.hostname;
      const taken = await this.prisma.client.findFirst({
        where: { name: preferred, id: { not: dto.clientId } },
        select: { id: true },
      });
      name = taken ? await this.nextAvailableName(preferred) : preferred;
    } else {
      name = existing.name ?? (await this.nextAvailableName(dto.hostname));
    }

    await this.prisma.client.upsert({
      where: { id: dto.clientId },
      create: { ...common, id: dto.clientId, name },
      update: existing?.retiredAt
        ? {
            ...common,
            name,
            retiredAt: null,
            retiredName: null,
            retiredByName: null,
            retireReason: null,
          }
        : existing?.name
          ? common
          : { ...common, name },
    });
    if (existing?.retiredAt) {
      console.log(
        `[client] auto-revived: ${dto.clientId} (retiredName=${existing.retiredName ?? existing.hostname} -> name=${name})`,
      );
    }
  }

  /**
   * 生成全局唯一别名：优先 base，被占用则依次尝试 base_1、base_2 …
   * 并发注册同名机器的极小竞态由 name 唯一索引兜底（失败方下次重连自愈）。
   */
  async nextAvailableName(base: string): Promise<string> {
    return this.nextAvailableNameWithTx(this.prisma as unknown as Prisma.TransactionClient, base);
  }

  /** 事务/主连接通用的别名分配；restore 的 retiredName 复用判定也走此路径。 */
  private async nextAvailableNameWithTx(
    db: Prisma.TransactionClient,
    base: string,
  ): Promise<string> {
    const clean = base.trim() || "client";
    for (let i = 0; i < 1000; i++) {
      const candidate = i === 0 ? clean : `${clean}_${i}`;
      const hit = await db.client.findFirst({
        where: { name: candidate },
        select: { id: true },
      });
      if (!hit) return candidate;
    }
    throw clientError("CLIENT_NAME_UNAVAILABLE", `No available name for "${base}"`, 409);
  }

  /** 修改别名：必须全局唯一；改名立即生效，机器下次重连不会覆盖 */
  async rename(clientId: string, name: string): Promise<ClientInfo> {
    const clean = name.trim();
    if (!clean) {
      throw clientError(INVALID_CLIENT_NAME, "Client name must be a non-empty string", 400);
    }
    const taken = await this.prisma.client.findFirst({
      where: { name: clean, id: { not: clientId } },
      select: { id: true },
    });
    if (taken) {
      throw clientError(CLIENT_NAME_TAKEN, `Client name "${clean}" is already taken`, 409);
    }
    let updated: ClientRow;
    try {
      updated = await this.prisma.client.update({
        where: { id: clientId },
        data: { name: clean },
      });
    } catch (error) {
      // P2025: 目标记录不存在
      if ((error as { code?: string } | null)?.code === "P2025") {
        throw clientError(CLIENT_NOT_FOUND, `Client "${clientId}" not found`, 404);
      }
      throw error;
    }
    return this.toClientInfo(updated);
  }

  /**
   * 全量替换操作者注解（ADR-0055）。
   * 空内容写回 `{}` 以清除；注册/心跳不经过此方法，不会覆盖。
   */
  async updateAnnotations(
    clientId: string,
    input: ClientAnnotationsInput,
    now = new Date(),
  ): Promise<ClientInfo> {
    const annotations = hasClientAnnotations(input)
      ? JSON.stringify({ ...input, updatedAt: now.toISOString() })
      : "{}";
    let updated: ClientRow;
    try {
      updated = await this.prisma.client.update({
        where: { id: clientId },
        data: { annotations },
      });
    } catch (error) {
      if ((error as { code?: string } | null)?.code === "P2025") {
        throw clientError(
          CLIENT_NOT_FOUND,
          `Client "${clientId}" not found`,
          404,
        );
      }
      throw error;
    }
    return this.toClientInfo(updated);
  }

  async heartbeat(dto: Heartbeat) {
    await this.prisma.client.update({
      where: { id: dto.clientId },
      data: {
        lastHeartbeatAt: new Date(),
        cpuPercent: dto.cpuPercent,
        memPercent: dto.memPercent,
        disks: JSON.stringify(dto.disks),
        runningJobs: JSON.stringify(dto.runningJobs),
      },
    });
  }

  /** 原子收敛心跳超时的 Client，返回实际成功收敛的 socket lease。 */
  async expireStaleClients(now = new Date()): Promise<Array<{ clientId: string; socketId: string | null }>> {
    const cutoff = new Date(now.getTime() - CLIENT_HEARTBEAT_TIMEOUT_MS);
    const staleWhere = {
      online: true,
      OR: [
        { lastHeartbeatAt: { lt: cutoff } },
        { lastHeartbeatAt: null, connectedAt: { lt: cutoff } },
      ],
    };
    const candidates = await this.prisma.client.findMany({
      where: staleWhere,
      select: { id: true, socketId: true },
    });
    const expired: Array<{ clientId: string; socketId: string | null }> = [];
    for (const candidate of candidates) {
      const result = await this.prisma.client.updateMany({
        where: { ...staleWhere, id: candidate.id, socketId: candidate.socketId },
        data: { online: false, socketId: null },
      });
      if (result.count > 0) {
        expired.push({ clientId: candidate.id, socketId: candidate.socketId });
      }
    }
    return expired;
  }

  /** Re-bind socketId on reconnect without overwriting machine info. */
  async bindSocket(clientId: string, socketId: string) {
    await this.prisma.client.update({
      where: { id: clientId },
      data: { online: true, lastHeartbeatAt: new Date(), socketId, connectedAt: new Date() },
    });
  }

  async getClientIdBySocketId(socketId: string): Promise<string | null> {
    const c = await this.prisma.client.findFirst({ where: { socketId } });
    return c?.id ?? null;
  }

  async markOfflineBySocketId(socketId: string) {
    await this.prisma.client.updateMany({
      where: { socketId },
      data: { online: false, socketId: null },
    });
  }

  async listOnline(): Promise<ClientInfo[]> {
    const clients = await this.prisma.client.findMany({
      where: { online: true },
      orderBy: { connectedAt: "desc" },
    });
    return clients.map((c) => this.toClientInfo(c));
  }

  /**
   * 活跃全集（在线 + 离线，不含已退役，按最近连接排序）。
   * ADR-0070：发版页迁移汇总、Launcher 盘点、MCP 默认列表与 CLI 全部依赖此语义——
   * 已退役机器默认从活跃视图消失，历史幽灵机不再污染运维面板。
   */
  async listAll(): Promise<ClientInfo[]> {
    const clients = await this.prisma.client.findMany({
      where: { retiredAt: null },
      orderBy: { connectedAt: "desc" },
    });
    return clients.map((c) => this.toClientInfo(c));
  }

  /** 全量视图（含已退役，按最近连接排序）；MCP includeRetired 等治理入口专用。 */
  async listAllIncludingRetired(): Promise<ClientInfo[]> {
    const clients = await this.prisma.client.findMany({
      orderBy: { connectedAt: "desc" },
    });
    return clients.map((c) => this.toClientInfo(c));
  }

  /** 已退役视图（按退役时间倒序）；机器页“已退役”切换、CLI --retired 与 restore 前置列表。 */
  async listRetired(): Promise<ClientInfo[]> {
    const clients = await this.prisma.client.findMany({
      where: { retiredAt: { not: null } },
      orderBy: { retiredAt: "desc" },
    });
    return clients.map((c) => this.toClientInfo(c));
  }

  /** 状态过滤统一入口；`online` 保持“只返回在线机”的 REST 历史行为（缺省值）。 */
  async listByStatus(status: ClientListStatus): Promise<ClientInfo[]> {
    switch (status) {
      case "offline": {
        const clients = await this.prisma.client.findMany({
          where: { online: false, retiredAt: null },
          orderBy: { connectedAt: "desc" },
        });
        return clients.map((c) => this.toClientInfo(c));
      }
      case "retired":
        return this.listRetired();
      case "all":
        return this.listAll();
      case "online":
      default:
        return this.listOnline();
    }
  }

  // ── 单机退役 / 恢复 / 零关联 Purge（ADR-0070） ──

  /**
   * 单机退役预检：只读，不占用锁；canRetire=false 时返回稳定错误码与安全文案。
   * cleanupRequired=true 时：未显式声明 cleanupResources=true，retire 将以 409 拒绝。
   */
  async previewRetire(clientId: string): Promise<ClientRetirePreview> {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { id: true, online: true, retiredAt: true },
    });
    const db = this.prisma as unknown as RetireReadDb;
    const resources = await this.collectRetireResources(db, clientId);
    if (!client) {
      return {
        clientId,
        online: false,
        retired: true,
        canRetire: false,
        blocked: { code: "CLIENT_NOT_FOUND", message: `Client "${clientId}" not found` },
        cleanupRequired: false,
        resources: EMPTY_RESOURCE_SUMMARY,
      };
    }
    const retired = client.retiredAt != null;
    let blocked: ClientRetirePreview["blocked"];
    if (client.online) {
      blocked = { code: "CLIENT_ONLINE", message: "机器当前在线：必须先停机/卸载再退役" };
    } else if (retired) {
      blocked = { code: "CLIENT_ALREADY_RETIRED", message: "机器已处于退役状态" };
    }
    return {
      clientId,
      online: client.online,
      retired,
      canRetire: !client.online && !retired,
      ...(blocked ? { blocked } : {}),
      cleanupRequired: this.resourceOccupied(resources),
      resources,
    };
  }

  /**
   * 单机退役（ADR-0070）：
   * - CAS 锁定 `online=false && retiredAt=null`，杜绝「点确认瞬间重连」的 TOCTOU 竞态；
   * - 同一事务内释放别名（retiredName = name ?? hostname、name = null）并按 cleanupResources 收敛资源；
   * - 历史 Job/Task/File/Release 等审计记录一律原样保留，显示名经 retiredName 快照回退。
   */
  async retire(
    clientId: string,
    input: ClientRetireInput,
    actor: { displayName: string },
    now = new Date(),
  ): Promise<ClientRetireResult> {
    const cleanupResources = input.cleanupResources === true;
    const result = await this.prisma.$transaction(async (tx) => {
      const client = await tx.client.findUnique({
        where: { id: clientId },
        select: { id: true, online: true, retiredAt: true, name: true, hostname: true },
      });
      if (!client) throw clientError(CLIENT_NOT_FOUND, `Client "${clientId}" not found`, 404);
      if (client.online) {
        throw clientError(CLIENT_ONLINE, `Client "${clientId}" is online; stop or uninstall it before retiring`, 409);
      }
      if (client.retiredAt) {
        throw clientError(CLIENT_ALREADY_RETIRED, `Client "${clientId}" is already retired`, 409);
      }
      const db = tx as unknown as RetireReadDb;
      const resources = await this.collectRetireResources(db, clientId);
      if (this.resourceOccupied(resources) && !cleanupResources) {
        throw clientError(
          CLIENT_HAS_ACTIVE_RESOURCES,
          "存在活跃资源占用（FRP 映射 / Agent 配置 / 功能条目 / Git SSH 目标 / 悬挂 Job 或终端会话）；如确认请显式传 cleanupResources=true",
          409,
        );
      }
      // CAS：仅在「确实离线且未退役」时原子认领；竞态失败统一按在线拒绝（客户端重试预检）。
      const retiredName = client.name ?? client.hostname;
      const claimed = await tx.client.updateMany({
        where: { id: clientId, online: false, retiredAt: null },
        data: {
          retiredAt: now,
          retiredName,
          name: null,
          retiredByName: actor.displayName,
          retireReason: input.reason ?? null,
        },
      });
      if (claimed.count === 0) {
        throw clientError(CLIENT_ONLINE, `Client "${clientId}" 不再处于可退役状态（可能已重连），请刷新预检后重试`, 409);
      }
      return this.convergeRetiredResources(tx, clientId, cleanupResources, now, retiredName);
    });
    // 事务提交后回收 Git SSH 进程内租约与能力缓存（期望态行已删，防幽灵下发）。
    this.gitSsh?.evictRetiredClient(clientId);
    return result;
  }

  /**
   * 恢复已退役机器：返回离线池并尽量复用 retiredName；被占用时按 nextAvailableName 追加后缀。
   * 不重开此前被收敛的 FRP / AgentPlacement / Feature / Git SSH 配置（期望态需重新声明）。
   */
  async restore(clientId: string, now = new Date()): Promise<ClientRestoreResult> {
    return this.prisma.$transaction(async (tx) => {
      const client = await tx.client.findUnique({
        where: { id: clientId },
        select: { id: true, retiredAt: true, retiredName: true, hostname: true },
      });
      if (!client) throw clientError(CLIENT_NOT_FOUND, `Client "${clientId}" not found`, 404);
      if (!client.retiredAt) {
        throw clientError(CLIENT_NOT_RETIRED, `Client "${clientId}" is not retired`, 409);
      }
      const preferred = client.retiredName ?? client.hostname;
      const taken = await tx.client.findFirst({
        where: { name: preferred, id: { not: clientId } },
        select: { id: true },
      });
      const targetName = taken
        ? await this.nextAvailableNameWithTx(tx, preferred)
        : preferred;
      const claimed = await tx.client.updateMany({
        where: { id: clientId, retiredAt: { not: null } },
        data: {
          retiredAt: null,
          retiredName: null,
          retiredByName: null,
          retireReason: null,
          name: targetName,
        },
      });
      if (claimed.count === 0) {
        throw clientError(CLIENT_NOT_RETIRED, `Client "${clientId}" is not retired`, 409);
      }
      return { clientId, name: targetName, nameRestored: !taken };
    });
  }

  /**
   * 零关联物理 Purge（ADR-0070）：双门禁——已退役（retiredAt 非 null 且 offline）
   * 且 11 张历史引用表全部为 0，否则 409 CLIENT_PURGE_BLOCKED 附明细。
   * 通过后同事务顺带清理期望态行（AgentPlacement / FRP / Git SSH / Pi 绑定 / Tailnet 占位）再删除 Client 行。
   */
  async purge(clientId: string): Promise<ClientPurgeResult> {
    return this.prisma.$transaction(async (tx) => {
      const client = await tx.client.findUnique({
        where: { id: clientId },
        select: { id: true, retiredAt: true, online: true },
      });
      if (!client) throw clientError(CLIENT_NOT_FOUND, `Client "${clientId}" not found`, 404);
      if (!client.retiredAt || client.online) {
        throw clientError(CLIENT_NOT_RETIRED, `Client "${clientId}" must be retired before purge`, 409);
      }
      const blockers = await this.collectPurgeBlockers(tx, clientId);
      const blockedEntries = Object.entries(blockers).filter(([, count]) => (count ?? 0) > 0);
      if (blockedEntries.length > 0) {
        const detail = blockedEntries.map(([key, count]) => `${key}=${count}`).join(", ");
        throw clientError(
          CLIENT_PURGE_BLOCKED,
          `存在历史关联记录（${detail}）；物理清除被拒绝，请处理历史审计或改用退役保留`,
          409,
        );
      }
      const configCleaned = {
        agentPlacements: (await tx.agentPlacement.deleteMany({ where: { clientId } })).count,
        frpMappings: (await tx.frpMapping.deleteMany({ where: { clientId } })).count,
        gitSshTargets: (await tx.gitSshTarget.deleteMany({ where: { clientId } })).count,
        piBindings: (await tx.piClientBinding.deleteMany({ where: { clientId } })).count,
        tailnetOperations: (await tx.tailnetClientOperation.deleteMany({ where: { clientId } })).count,
      };
      const deleted = await tx.client.delete({ where: { id: clientId } });
      return { clientId: deleted.id, removed: true, configCleaned };
    });
  }

  /** 零关联 Purge 的 11 张历史阻塞表计数（任一 >0 即拒绝）。 */
  private async collectPurgeBlockers(
    tx: Prisma.TransactionClient,
    clientId: string,
  ): Promise<Partial<Record<ClientPurgeBlockerTable, number>>> {
    const [job, agentSession, agentRun, agentAuditEvent, terminalSession, terminalAuditEvent, sessionHostInstance, sessionHostAuditEvent, agentPlacementTask, feature, file] =
      await Promise.all([
        tx.job.count({ where: { clientId } }),
        tx.agentSession.count({ where: { clientId } }),
        tx.agentRun.count({ where: { clientId } }),
        tx.agentAuditEvent.count({ where: { clientId } }),
        tx.terminalSession.count({ where: { clientId } }),
        tx.terminalAuditEvent.count({ where: { clientId } }),
        tx.sessionHostInstance.count({ where: { clientId } }),
        tx.sessionHostAuditEvent.count({ where: { clientId } }),
        tx.task.count({ where: { agentPlacement: { clientId } } }),
        tx.feature.count({ where: { clientId } }),
        tx.file.count({ where: { clientId } }),
      ]);
    return { job, agentSession, agentRun, agentAuditEvent, terminalSession, terminalAuditEvent, sessionHostInstance, sessionHostAuditEvent, agentPlacementTask, feature, file };
  }

  /** 逐项资源摘要（预检与 retire 门禁共用；事务传入 tx、预检传主连接，形状同 RetireReadDb）。 */
  private async collectRetireResources(
    db: RetireReadDb,
    clientId: string,
  ): Promise<ClientRetireResourceSummary> {
    const [frpRows, placements, activeFeatures, gitSshTargets, activeJobs, activeTerminalSessions, tailnetOperations] =
      await Promise.all([
        db.frpMapping.findMany({
          where: { clientId },
          select: { name: true, proxyType: true, localPort: true, remotePort: true },
        }),
        db.agentPlacement.findMany({
          where: { clientId, enabled: true },
          select: { agentId: true, name: true },
        }),
        db.feature.count({ where: { clientId, status: { not: "retired" } } }),
        db.gitSshTarget.count({ where: { clientId } }),
        db.job.count({ where: { clientId, status: { in: [...JOB_NON_TERMINAL_STATUSES] } } }),
        db.terminalSession.count({ where: { clientId, status: { notIn: [...TERMINAL_END_STATUSES] } } }),
        db.tailnetClientOperation.count({ where: { clientId } }),
      ]);
    return {
      frpMappings: frpRows.length,
      frpMappingNames: frpRows.map(
        (row) =>
          `${row.name}(${row.proxyType}:${row.localPort}${row.remotePort != null ? `->${row.remotePort}` : ""})`,
      ),
      activeAgentPlacements: placements.length,
      agentPlacementNames: placements.map((p) => `${p.name || p.agentId}(${p.agentId})`),
      activeFeatures,
      gitSshTargets,
      activeJobs,
      activeTerminalSessions,
      tailnetOperations,
    };
  }

  /** 任一资源 >0 即视为占用（未显式声明 cleanupResources=true 时拒收退役）。 */
  private resourceOccupied(summary: ClientRetireResourceSummary): boolean {
    return (
      summary.frpMappings > 0 ||
      summary.activeAgentPlacements > 0 ||
      summary.activeFeatures > 0 ||
      summary.gitSshTargets > 0 ||
      summary.activeJobs > 0 ||
      summary.activeTerminalSessions > 0 ||
      summary.tailnetOperations > 0
    );
  }

  /** CAS 认领后的资源收敛（同一事务内；历史审计记录原样保留，只动控制面期望态与悬挂运行态）。 */
  private async convergeRetiredResources(
    tx: Prisma.TransactionClient,
    clientId: string,
    cleanup: boolean,
    now: Date,
    retiredName: string,
  ): Promise<ClientRetireResult> {
    // 1) 悬挂 Job：以 error/CLIENT_RETIRED 终结并写 orphaned 事件（ADR-0054 事件链）。
    const hangingJobs = await tx.job.findMany({
      where: { clientId, status: { in: [...JOB_NON_TERMINAL_STATUSES] } },
      select: { id: true },
    });
    if (hangingJobs.length > 0) {
      const jobIds = hangingJobs.map((j) => j.id);
      await tx.job.updateMany({
        where: { id: { in: jobIds } },
        data: {
          status: "error",
          errorCode: "CLIENT_RETIRED",
          errorMessage: "Client retired; hanging job settled by server",
          finishedAt: now,
        },
      });
      await tx.jobLogEvent.createMany({
        data: jobIds.map((jobId) => ({
          jobId,
          at: now,
          source: "server",
          event: "orphaned",
          level: "error",
          code: "CLIENT_RETIRED",
          message: "Client retired; job settled",
        })),
      });
    }
    // 2) 悬挂 Tailnet Job 的保留凭据按 uncertain 结算（绝不自动复用，ADR-0064）。
    const settledTailnetCredentials = (
      await tx.tailnetCredential.updateMany({
        where: { reservedJobId: { in: hangingJobs.map((j) => j.id) } },
        data: { use: "uncertain", reservedJobId: null },
      })
    ).count;
    // 3) 在途 Tailnet 操作占位随之删除（悬挂 Job 已终结，占位无主）。
    const tailnetOperations = (
      await tx.tailnetClientOperation.deleteMany({ where: { clientId } })
    ).count;
    // 4) 非终态终端会话收敛为 interrupted（真实 PTY 随已断开的 Client 进程消亡）。
    const endedTerminalSessions = (
      await tx.terminalSession.updateMany({
        where: { clientId, status: { notIn: [...TERMINAL_END_STATUSES] } },
        data: { status: "interrupted", endReason: "CLIENT_RETIRED", detachedAt: now },
      })
    ).count;

    let cleaned = { frpMappings: 0, gitSshTargets: 0, tailnetOperations };
    let disabledAgentPlacements = 0;
    let retiredFeatures = 0;
    if (cleanup) {
      // 期望态行：退役即删除（释放 frpsInstanceId+name 唯一约束；UI 明示不触达远端 frpc）。
      cleaned = {
        frpMappings: (await tx.frpMapping.deleteMany({ where: { clientId } })).count,
        gitSshTargets: (await tx.gitSshTarget.deleteMany({ where: { clientId } })).count,
        tailnetOperations,
      };
      // AgentPlacement 仅禁用（保留 Task 外键链与配置审计）；restore 不自动重开。
      disabledAgentPlacements = (
        await tx.agentPlacement.updateMany({
          where: { clientId, enabled: true },
          data: { enabled: false },
        })
      ).count;
      // Feature 条目归档为 retired（ADR-0056 原生契合；验证证据保留）。
      retiredFeatures = (
        await tx.feature.updateMany({
          where: { clientId, status: { not: "retired" } },
          data: { status: "retired" },
        })
      ).count;
    }

    return {
      clientId,
      retiredName,
      retiredAt: now.toISOString(),
      cleaned,
      disabledAgentPlacements,
      retiredFeatures,
      settledHangingJobs: hangingJobs.length,
      endedTerminalSessions,
      settledTailnetCredentials,
    };
  }

  // ── 批量 Prune（ADR-0070：双段式预览/执行，无后台静默定时删除） ──

  /** 批量 Prune 单进程互斥句柄；执行期间重入返回 409 CLIENT_PRUNE_BUSY。 */
  private pruneRunning: Promise<ClientPruneRunResult> | null = null;

  /** 离线基准时间（ADR-0070）：lastHeartbeatAt ?? connectedAt ?? createdAt。 */
  private lastSeenAtOf(client: {
    lastHeartbeatAt: Date | null;
    connectedAt?: Date | null;
    createdAt: Date;
  }): Date {
    return client.lastHeartbeatAt ?? client.connectedAt ?? client.createdAt;
  }

  /** 批量 Prune 预览：按离线基准时间筛候选（逐机取资源摘要；离线机规模可控）。 */
  async previewPrune(offlineDays: number): Promise<ClientPrunePreview> {
    const cutoff = new Date(Date.now() - offlineDays * 86_400_000);
    const offlineRows = await this.prisma.client.findMany({
      where: { online: false, retiredAt: null },
      orderBy: { connectedAt: "asc" },
    });
    const db = this.prisma as unknown as RetireReadDb;
    const nowMs = Date.now();
    const candidates: ClientPruneCandidate[] = [];
    for (const client of offlineRows) {
      const seen = this.lastSeenAtOf(client);
      if (seen.getTime() > cutoff.getTime()) continue;
      const resources = await this.collectRetireResources(db, client.id);
      candidates.push({
        clientId: client.id,
        name: client.name ?? client.hostname,
        hostname: client.hostname,
        os: client.os,
        clientVersion: client.clientVersion,
        offlineDays: Math.max(0, Math.floor((nowMs - seen.getTime()) / 86_400_000)),
        lastSeenAt: seen.toISOString(),
        online: false,
        cleanupRequired: this.resourceOccupied(resources),
        resources,
      });
    }
    candidates.sort((a, b) => Date.parse(a.lastSeenAt) - Date.parse(b.lastSeenAt));
    return { offlineDays, totalOfflineActive: offlineRows.length, candidates };
  }

  /**
   * 执行批量 Prune：单进程互斥 + 逐机走与单机 retire 完全相同的 CAS + 收敛事务；
   * 单机失败/跳过不影响其余机器，明细逐条返回，绝不静默吞错。
   */
  async runPrune(
    input: ClientPruneInput,
    actor: { displayName: string },
  ): Promise<ClientPruneRunResult> {
    if (this.pruneRunning) {
      throw clientError(CLIENT_PRUNE_BUSY, "批量清理正在进行中，请等待当前批次完成后重试", 409);
    }
    const execution = this.doRunPrune(input, actor).finally(() => {
      this.pruneRunning = null;
    });
    this.pruneRunning = execution;
    return execution;
  }

  private async doRunPrune(
    input: ClientPruneInput,
    actor: { displayName: string },
  ): Promise<ClientPruneRunResult> {
    const result: ClientPruneRunResult = {
      offlineDays: input.offlineDays,
      retired: [],
      skipped: [],
      failed: [],
    };
    const preview = await this.previewPrune(input.offlineDays);
    const locked = input.clientIds ? new Set(input.clientIds) : null;
    for (const candidate of preview.candidates) {
      if (locked && !locked.has(candidate.clientId)) continue;
      try {
        const retired = await this.retire(
          candidate.clientId,
          {
            ...(input.cleanupResources !== undefined
              ? { cleanupResources: input.cleanupResources }
              : {}),
            ...(input.reason !== undefined ? { reason: input.reason } : {}),
          },
          actor,
        );
        result.retired.push({ clientId: candidate.clientId, retiredName: retired.retiredName });
      } catch (error) {
        const code = (error as { code?: string }).code ?? "CLIENT_PRUNE_FAILED";
        const message = (error as { message?: string }).message ?? String(error);
        if (
          code === "CLIENT_ONLINE" ||
          code === "CLIENT_ALREADY_RETIRED" ||
          code === "CLIENT_HAS_ACTIVE_RESOURCES" ||
          code === "CLIENT_NOT_FOUND"
        ) {
          result.skipped.push({ clientId: candidate.clientId, code, message });
        } else {
          result.failed.push({ clientId: candidate.clientId, message });
        }
      }
    }
    if (locked) {
      const seen = new Set(preview.candidates.map((c) => c.clientId));
      for (const clientId of locked) {
        if (!seen.has(clientId)) {
          result.skipped.push({
            clientId,
            code: "CLIENT_NOT_IN_PREVIEW",
            message: "不属于当前离线阈值预览集合（预览已过期或机器不满足条件）",
          });
        }
      }
    }
    return result;
  }

  /** 返回一键安装器所需的最小 Client 验收摘要。 */
  async getInstallerStatus(clientId: string) {
    const client = await this.prisma.client.findUnique({ where: { id: clientId } });
    if (!client) {
      return {
        registered: false,
        online: false,
        clientVersion: null,
        name: null,
        hostname: null,
        capabilitiesReported: false,
        installationMode: null,
        nonInteractiveSudo: null,
        privilegedAvailable: null,
        privilegedNonInteractive: null,
        privilegedMode: null,
        releasePlatform: null,
        connectedAt: null,
        lastHeartbeatAt: null,
      };
    }
    let capabilities: unknown = [];
    try {
      capabilities = JSON.parse(client.capabilities);
    } catch {
      // 损坏数据按未完成能力上报处理。
    }
    const stored = client.capabilityDetails
      ? this.parseStoredDetails(client.capabilityDetails)
      : { details: {} as Record<string, never>, installation: null, releasePlatform: null };
    return {
      registered: true,
      online: client.online,
      clientVersion: client.clientVersion,
      name: client.name ?? client.hostname,
      hostname: client.hostname,
      capabilitiesReported: Array.isArray(capabilities) && capabilities.length > 0,
      installationMode: stored.installation?.mode ?? null,
      // nonInteractiveSudo 只描述 sudo 语义；direct-root 等非 sudo 模式如实返回 null（ADR-0065）。
      nonInteractiveSudo:
        stored.details.privileged?.mode === "sudo-all"
          ? (stored.details.privileged.nonInteractive ?? null)
          : null,
      privilegedAvailable: stored.details.privileged?.available ?? null,
      privilegedNonInteractive:
        stored.details.privileged?.nonInteractive ?? null,
      privilegedMode: stored.details.privileged?.mode ?? null,
      releasePlatform: stored.releasePlatform,
      connectedAt: client.connectedAt?.toISOString() ?? null,
      lastHeartbeatAt: client.lastHeartbeatAt?.toISOString() ?? null,
    };
  }

  private toClientInfo(c: ClientRow): ClientInfo {
    let capabilities: string[] = [];
    try {
      capabilities = JSON.parse(c.capabilities) as string[];
    } catch {
      // ponytail: stored as JSON, fallback to empty on corruption
    }
    let disks: DiskInfo[] = [];
    try {
      disks = JSON.parse(c.disks) as DiskInfo[];
    } catch {
      // ponytail: stored as JSON, fallback to empty on corruption
    }
    const {
      details: capabilityDetails,
      installation,
      releasePlatform,
      launcherFeatures,
      launcherVersion,
      machineFingerprint,
    } = this.parseStoredDetails(c.capabilityDetails);
    const info: ClientInfo = {
      clientId: c.id,
      name: c.name ?? c.retiredName ?? c.hostname,
      hostname: c.hostname,
      os: c.os,
      cpuModel: c.cpuModel,
      totalMemMB: c.totalMemMB,
      clientVersion: c.clientVersion,
      capabilities,
      capabilityDetails,
      online: c.online,
      cpuPercent: c.cpuPercent ?? null,
      memPercent: c.memPercent ?? null,
      disks,
      lastHeartbeatAt: c.lastHeartbeatAt?.toISOString() ?? null,
    };
    if (installation !== null) {
      info.installation = installation;
    }
    if (releasePlatform !== null) {
      info.releasePlatform = releasePlatform;
    }
    if (launcherFeatures !== null) {
      info.launcherFeatures = launcherFeatures;
    }
    if (launcherVersion !== null) {
      info.launcherVersion = launcherVersion;
    }
    if (machineFingerprint !== null) {
      info.machineFingerprint = machineFingerprint;
    }
    const annotations = this.parseStoredAnnotations(c.annotations);
    if (annotations !== null) {
      info.annotations = annotations;
    }
    // 退役投影（ADR-0070）：仅已退役行携带；retiredName 供 UI 与历史回退展示。
    if (c.retiredAt) {
      info.retiredAt = c.retiredAt.toISOString();
      if (c.retiredName) info.retiredName = c.retiredName;
      info.retiredByName = c.retiredByName ?? null;
      info.retireReason = c.retireReason ?? null;
    }
    return info;
  }

  /**
   * 解析持久化的注解 JSON；损坏或空值按“未补充”处理，不影响 Client 列表。
   */
  private parseStoredAnnotations(
    json: string | undefined,
  ): ClientAnnotations | null {
    if (!json || json.trim() === "" || json === "{}") return null;
    try {
      return parseClientAnnotations(JSON.parse(json));
    } catch {
      return null;
    }
  }

  /**
   * 严格解析持久化的 capabilityDetails JSON 列。
   * 逐字段投影；损坏/未知字段省略，不宽松猜测（缺失 = 未报告，不推断为任何模式）。
   */
  private parseStoredDetails(
    json: string,
  ): {
    details: {
      terminal?: TerminalCapabilityStatus;
      frp?: FrpCapabilityStatus;
      privileged?: PrivilegedCapabilityStatus;
      gitSsh?: ClientInfo["capabilityDetails"]["gitSsh"];
      acp?: ClientInfo["capabilityDetails"]["acp"];
      remoteDev?: ClientInfo["capabilityDetails"]["remoteDev"];
      tailnet?: ClientInfo["capabilityDetails"]["tailnet"];
      projectforge?: ClientInfo["capabilityDetails"]["projectforge"];
    };
    installation: MachineInstallationStatus | null;
    /** 已持久化的发布平台；旧记录/无法探测时为 null（未报告），不推断 */
    releasePlatform: ReleasePlatform | null;
    /** 已持久化的 Launcher 特性列表；旧记录未上报时为 null */
    launcherFeatures: LauncherFeature[] | null;
    /** 已持久化的 Launcher 版本（离线保留）；旧记录未上报时为 null */
    launcherVersion: string | null;
    /** 已持久化的 OS 确定性机器指纹（ADR-0078）；旧记录未上报时为 null */
    machineFingerprint: string | null;
  } {
    const result: {
      details: {
        terminal?: TerminalCapabilityStatus;
        frp?: FrpCapabilityStatus;
        privileged?: PrivilegedCapabilityStatus;
        gitSsh?: ClientInfo["capabilityDetails"]["gitSsh"];
        acp?: ClientInfo["capabilityDetails"]["acp"];
        remoteDev?: ClientInfo["capabilityDetails"]["remoteDev"];
        tailnet?: ClientInfo["capabilityDetails"]["tailnet"];
        projectforge?: ClientInfo["capabilityDetails"]["projectforge"];
      };
      installation: MachineInstallationStatus | null;
      releasePlatform: ReleasePlatform | null;
      launcherFeatures: LauncherFeature[] | null;
      launcherVersion: string | null;
      machineFingerprint: string | null;
    } = {
      details: {},
      installation: null,
      releasePlatform: null,
      launcherFeatures: null,
      launcherVersion: null,
      machineFingerprint: null,
    };
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch {
      // 整体损坏：回退为空能力详情，不宽松猜测。
      return result;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;
    const record = raw as Record<string, unknown>;
    if (record.terminal !== undefined) {
      result.details.terminal = record.terminal as TerminalCapabilityStatus;
    }
    if (record.frp !== undefined) {
      try {
        result.details.frp = parseFrpCapabilityStatus(record.frp);
      } catch {
        // frp 详情损坏：省略该字段，不宽松猜测（旧 Client 缺省时无此字段）。
      }
    }
    if (record.privileged !== undefined) {
      try {
        result.details.privileged = parsePrivilegedCapabilityStatus(record.privileged);
      } catch {
        // privileged 摘要损坏：省略，UI 显示“未报告”，不推断为 root 等价。
      }
    }
    if (record.gitSsh !== undefined) {
      try {
        result.details.gitSsh = parseGitSshCapability(record.gitSsh);
      } catch {
        // gitSsh 摘要损坏：省略，UI 按“未上报”处理，不推断支持状态。
      }
    }
    if (record.acp !== undefined) {
      try {
        result.details.acp = parseAcpCapabilityStatus(record.acp);
      } catch {
        // acp 摘要损坏：省略，不宽松猜测。
      }
    }
    if (record.remoteDev !== undefined) {
      try {
        result.details.remoteDev = parseRemoteDevCapabilityStatus(
          record.remoteDev,
        );
      } catch {
        // remoteDev 摘要损坏：省略，不宽松猜测。
      }
    }
    if (record.tailnet !== undefined) {
      try {
        result.details.tailnet = parseTailnetCapability(record.tailnet);
      } catch {
        // tailnet 能力摘要损坏：省略；旧 Client 缺省时视为未声明。
      }
    }
    if (record.projectforge !== undefined) {
      try {
        result.details.projectforge = parseProjectForgeCapabilityStatus(
          record.projectforge,
        );
      } catch {
        // projectforge 摘要损坏：省略；旧 Client 缺省时视为未声明。
      }
    }
    if (record.releasePlatform !== undefined) {
      try {
        result.releasePlatform = parseReleasePlatform(record.releasePlatform);
      } catch {
        // releasePlatform 损坏：省略，按未报告处理，不猜测平台。
      }
    }
    if (record.launcherFeatures !== undefined) {
      try {
        result.launcherFeatures = parseLauncherFeatures(record.launcherFeatures);
      } catch {
        // launcherFeatures 损坏：省略，按未上报处理。
      }
    }
    if (record.launcherVersion !== undefined) {
      try {
        result.launcherVersion = parseLauncherVersion(record.launcherVersion);
      } catch {
        // launcherVersion 损坏：省略，按未上报处理。
      }
    }
    if (record.installation !== undefined) {
      try {
        result.installation = parseMachineInstallation(record.installation);
      } catch {
        // installation 摘要损坏：省略，不宽松猜测。
      }
    }
    if (record.machineFingerprint !== undefined) {
      try {
        result.machineFingerprint = parseMachineFingerprint(
          record.machineFingerprint,
        );
      } catch {
        // machineFingerprint 损坏：省略，按未上报处理。
      }
    }
    return result;
  }
}
