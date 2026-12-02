import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import {
	hasClientAnnotations,
	parseAcpCapabilityStatus,
	parseRemoteDevCapabilityStatus,
	parseClientAnnotations,
	parseFrpCapabilityStatus,
	parseMachineInstallation,
	parseGitSshCapability,
	parseLauncherFeatures,
	parseLauncherVersion,
	parsePrivilegedCapabilityStatus,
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
}

@Injectable()
export class ClientService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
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

    // 别名策略：新机器首次注册生成唯一别名（默认 hostname，重名自动加后缀）；
    // 已有记录保持别名不动（迁移前的旧记录 name 为 null 时在此补齐）
    const existing = await this.prisma.client.findUnique({
      where: { id: dto.clientId },
      select: { name: true },
    });
    const name = existing?.name ?? (await this.nextAvailableName(dto.hostname));

    await this.prisma.client.upsert({
      where: { id: dto.clientId },
      create: { ...common, id: dto.clientId, name },
      update: existing?.name ? common : { ...common, name },
    });
  }

  /**
   * 生成全局唯一别名：优先 base，被占用则依次尝试 base_1、base_2 …
   * 并发注册同名机器的极小竞态由 name 唯一索引兜底（失败方下次重连自愈）。
   */
  async nextAvailableName(base: string): Promise<string> {
    const clean = base.trim() || "client";
    for (let i = 0; i < 1000; i++) {
      const candidate = i === 0 ? clean : `${clean}_${i}`;
      const hit = await this.prisma.client.findFirst({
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

  /** 返回全部 Client（含离线，按最近连接排序）；发版页迁移汇总与离线机器提示依赖此方法（ADR-0027）。 */
  async listAll(): Promise<ClientInfo[]> {
    const clients = await this.prisma.client.findMany({
      orderBy: { connectedAt: "desc" },
    });
    return clients.map((c) => this.toClientInfo(c));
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
    } = this.parseStoredDetails(c.capabilityDetails);
    const info: ClientInfo = {
      clientId: c.id,
      name: c.name ?? c.hostname,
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
    const annotations = this.parseStoredAnnotations(c.annotations);
    if (annotations !== null) {
      info.annotations = annotations;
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
    };
    installation: MachineInstallationStatus | null;
    /** 已持久化的发布平台；旧记录/无法探测时为 null（未报告），不推断 */
    releasePlatform: ReleasePlatform | null;
    /** 已持久化的 Launcher 特性列表；旧记录未上报时为 null */
    launcherFeatures: LauncherFeature[] | null;
    /** 已持久化的 Launcher 版本（离线保留）；旧记录未上报时为 null */
    launcherVersion: string | null;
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
      };
      installation: MachineInstallationStatus | null;
      releasePlatform: ReleasePlatform | null;
      launcherFeatures: LauncherFeature[] | null;
      launcherVersion: string | null;
    } = {
      details: {},
      installation: null,
      releasePlatform: null,
      launcherFeatures: null,
      launcherVersion: null,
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
    return result;
  }
}
