import { randomUUID } from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
	PROJECTFORGE_CAPABILITY,
	PROJECTFORGE_DEFAULT_TIMEOUT_MS,
	PROJECTFORGE_ERROR_CODES,
	PROJECTFORGE_PROTOCOL_VERSION,
	parseProjectForgeCapabilityStatus,
	parseProjectForgeInvokeInput,
	parseProjectForgeProjectsSync,
	parseWorkspaceUpsertInput,
	type ActorContext,
	type PaginatedResult,
	type ProjectForgeAuditInfo,
	type ProjectForgeClientOverview,
	type ProjectForgeCommand,
	type ProjectForgeProjectStatus,
	type ProjectForgeProjectsSyncPayload,
	type ProjectForgeRemoteProjectItem,
	type ProjectForgeWorkspaceInfo,
	type ProjectForgeWorkspaceUpsertInput,
} from "@vcpdeck/shared";
import { ClientService } from "../client/client.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { VcpBridgeService } from "../vcp-bridge/vcp-bridge.service.js";
import {
	ProjectForgeBroker,
	projectForgeError,
} from "./projectforge-broker.js";

function parseJsonArray(raw: string): string[] {
	try {
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed)
			? parsed.filter((x): x is string => typeof x === "string")
			: [];
	} catch {
		return [];
	}
}

function parseJsonRecord(raw: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(raw) as unknown;
		return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

function extractProjectIdFromParams(
	params: Record<string, unknown>,
	data: unknown,
): string | null {
	if (typeof params.projectId === "string" && params.projectId.trim()) {
		return params.projectId.trim().slice(0, 64);
	}
	if (typeof data === "object" && data !== null) {
		const details = (data as { details?: Record<string, unknown> }).details;
		if (details) {
			if (typeof details.projectId === "string" && details.projectId.trim()) {
				return details.projectId.trim().slice(0, 64);
			}
			const proj = details.project as Record<string, unknown> | undefined;
			if (proj && typeof proj.id === "string" && proj.id.trim()) {
				return proj.id.trim().slice(0, 64);
			}
		}
	}
	return null;
}

/**
 * 分布式 ProjectForge 控制面总控服务（ADR-0076）：
 * - 管理各 Client 的可用性投影与工作区调度；
 * - 维护轻量跨机工程投影表 `ProjectForgeProjectIndex`；
 * - 强注登录操作者 `actorName` 并记录控制面最小审计。
 */
@Injectable()
export class ProjectForgeService {
	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(ClientService) private readonly clients: ClientService,
		@Inject(ProjectForgeBroker) private readonly broker: ProjectForgeBroker,
		@Optional()
		@Inject(VcpBridgeService)
		private readonly vcpBridge?: VcpBridgeService,
	) {}

	/** 列出所有活跃（未退役）机器的 ProjectForge 状态及已投影工程数。 */
	async listClients(): Promise<ProjectForgeClientOverview[]> {
		const [allClients, counts] = await Promise.all([
			this.clients.listAll(),
			this.prisma.projectForgeProjectIndex.groupBy({
				by: ["clientId"],
				where: { deletedAt: null },
				_count: { _all: true },
			}),
		]);
		const countByClient = new Map<string, number>();
		for (const row of counts) {
			countByClient.set(row.clientId, row._count._all);
		}
		return allClients.map((c) => ({
			clientId: c.clientId,
			name: c.name,
			hostname: c.hostname,
			os: c.os,
			online: c.online,
			projectforge: c.capabilityDetails.projectforge ?? null,
			projectCount: countByClient.get(c.clientId) ?? 0,
		}));
	}

	/** 跨机分页查询工程投影表（机器离线时仍保留历史进度与状态）。 */
	async listProjects(query: {
		clientId?: string;
		status?: string;
		q?: string;
		includeDeleted?: boolean;
		onlineOnly?: boolean;
		page?: number;
		pageSize?: number;
	} = {}): Promise<PaginatedResult<ProjectForgeRemoteProjectItem>> {
		const page = Math.max(1, Number(query.page) || 1);
		const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
		const where: Record<string, unknown> = {};
		if (query.clientId?.trim()) {
			where.clientId = query.clientId.trim();
		}
		if (query.status?.trim()) {
			where.status = query.status.trim();
		}
		if (!query.includeDeleted) {
			where.deletedAt = null;
		}
		if (query.onlineOnly) {
			where.client = { online: true, retiredAt: null };
		} else {
			where.client = { retiredAt: null };
		}
		const kw = query.q?.trim();
		if (kw) {
			where.OR = [
				{ projectId: { contains: kw } },
				{ name: { contains: kw } },
				{ workspaceAlias: { contains: kw } },
			];
		}

		const [rows, total] = await Promise.all([
			this.prisma.projectForgeProjectIndex.findMany({
				where,
				include: {
					client: {
						select: { id: true, name: true, hostname: true, online: true },
					},
				},
				orderBy: [{ projectUpdatedAt: "desc" }, { projectId: "asc" }],
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.projectForgeProjectIndex.count({ where }),
		]);

		const data: ProjectForgeRemoteProjectItem[] = rows.map((row) => ({
			clientId: row.clientId,
			clientName: row.client.name ?? row.client.hostname,
			clientOnline: row.client.online,
			projectId: row.projectId,
			name: row.name,
			workspaceId: row.workspaceId,
			workspaceAlias: row.workspaceAlias,
			status: (row.status === "review" || row.status === "accepted"
				? row.status
				: "active") as ProjectForgeProjectStatus,
			deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
			todoDone: row.todoDone,
			todoTotal: row.todoTotal,
			hasReport: row.hasReport,
			latestBatchId: row.latestBatchId,
			latestReason: row.latestReason,
			updatedAt: row.projectUpdatedAt.toISOString(),
			syncedAt: row.syncedAt.toISOString(),
		}));

		return {
			data,
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	/** 列出近期控制面审计记录。 */
	async listAudits(query: {
		clientId?: string;
		page?: number;
		pageSize?: number;
	} = {}): Promise<PaginatedResult<ProjectForgeAuditInfo>> {
		const page = Math.max(1, Number(query.page) || 1);
		const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
		const where = query.clientId?.trim()
			? { clientId: query.clientId.trim() }
			: {};
		const [rows, total] = await Promise.all([
			this.prisma.projectForgeAudit.findMany({
				where,
				orderBy: { createdAt: "desc" },
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.projectForgeAudit.count({ where }),
		]);
		return {
			data: rows.map((r) => ({
				id: r.id,
				clientId: r.clientId,
				command: r.command,
				projectId: r.projectId,
				actorName: r.actorName,
				ok: r.ok,
				errorCode: r.errorCode,
				durationMs: r.durationMs,
				createdAt: r.createdAt.toISOString(),
			})),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	/** 处理 Client 推送的 `pf:projects-sync` 摘要同步。 */
	async syncProjects(
		clientId: string,
		rawPayload: unknown,
	): Promise<{ synced: number; purged: number }> {
		const payload: ProjectForgeProjectsSyncPayload =
			parseProjectForgeProjectsSync(rawPayload);
		const now = new Date();
		let purged = 0;

		await this.prisma.$transaction(async (tx) => {
			if (payload.full) {
				const incomingIds = payload.projects.map((p) => p.projectId);
				const removed = await tx.projectForgeProjectIndex.deleteMany({
					where: incomingIds.length
						? { clientId, projectId: { notIn: incomingIds } }
						: { clientId },
				});
				purged += removed.count;
			} else if (payload.purgedProjectIds?.length) {
				const removed = await tx.projectForgeProjectIndex.deleteMany({
					where: {
						clientId,
						projectId: { in: payload.purgedProjectIds },
					},
				});
				purged += removed.count;
			}

			for (const p of payload.projects) {
				const updatedDate = new Date(p.updatedAt);
				const projectUpdatedAt = Number.isNaN(updatedDate.getTime())
					? now
					: updatedDate;
				const deletedAt = p.deletedAt ? new Date(p.deletedAt) : null;
				const validDeletedAt =
					deletedAt && !Number.isNaN(deletedAt.getTime()) ? deletedAt : null;

				await tx.projectForgeProjectIndex.upsert({
					where: {
						clientId_projectId: { clientId, projectId: p.projectId },
					},
					create: {
						id: randomUUID(),
						clientId,
						projectId: p.projectId,
						name: p.name,
						workspaceId: p.workspaceId,
						workspaceAlias: p.workspaceAlias,
						status: p.status,
						deletedAt: validDeletedAt,
						todoDone: p.todoDone,
						todoTotal: p.todoTotal,
						hasReport: p.hasReport,
						latestBatchId: p.latestBatchId,
						latestReason: p.latestReason,
						projectUpdatedAt,
						syncedAt: now,
					},
					update: {
						name: p.name,
						workspaceId: p.workspaceId,
						workspaceAlias: p.workspaceAlias,
						status: p.status,
						deletedAt: validDeletedAt,
						todoDone: p.todoDone,
						todoTotal: p.todoTotal,
						hasReport: p.hasReport,
						latestBatchId: p.latestBatchId,
						latestReason: p.latestReason,
						projectUpdatedAt,
						syncedAt: now,
					},
				});
			}
		});

		return { synced: payload.projects.length, purged };
	}

	async listWorkspaces(
		clientId: string,
		actor?: ActorContext,
	): Promise<ProjectForgeWorkspaceInfo[]> {
		const res = (await this.invoke(
			clientId,
			{ command: "ListWorkspaces", params: {} },
			actor,
		)) as { workspaces?: ProjectForgeWorkspaceInfo[] };
		return Array.isArray(res?.workspaces) ? res.workspaces : [];
	}

	async upsertWorkspace(
		clientId: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<{
		workspace: ProjectForgeWorkspaceInfo;
		workspaces: ProjectForgeWorkspaceInfo[];
	}> {
		const input: ProjectForgeWorkspaceUpsertInput =
			parseWorkspaceUpsertInput(rawInput);
		const res = (await this.invoke(
			clientId,
			{
				command: "UpsertWorkspace",
				params: input as unknown as Record<string, unknown>,
			},
			actor,
		)) as {
			workspace: ProjectForgeWorkspaceInfo;
			workspaces: ProjectForgeWorkspaceInfo[];
		};
		await this.refreshClientWorkspaceCount(clientId, res.workspaces);
		return res;
	}

	async removeWorkspace(
		clientId: string,
		idOrAlias: string,
		actor?: ActorContext,
	): Promise<{
		removed: string;
		workspaces: ProjectForgeWorkspaceInfo[];
	}> {
		const res = (await this.invoke(
			clientId,
			{ command: "RemoveWorkspace", params: { id: idOrAlias } },
			actor,
		)) as {
			removed: string;
			workspaces: ProjectForgeWorkspaceInfo[];
		};
		await this.refreshClientWorkspaceCount(clientId, res.workspaces);
		return res;
	}

	/** 工作区变更后就地更新 Client capabilityDetails.projectforge.workspaceCount，免去重连才可见。 */
	private async refreshClientWorkspaceCount(
		clientId: string,
		workspaces: ProjectForgeWorkspaceInfo[] | undefined,
	): Promise<void> {
		if (!Array.isArray(workspaces)) return;
		try {
			const row = await this.prisma.client.findUnique({
				where: { id: clientId },
				select: { capabilityDetails: true },
			});
			if (!row) return;
			const details = parseJsonRecord(row.capabilityDetails);
			const pf = details.projectforge;
			if (pf && typeof pf === "object" && !Array.isArray(pf)) {
				details.projectforge = {
					...(pf as Record<string, unknown>),
					workspaceCount: workspaces.filter((w) => w.enabled).length,
				};
				await this.prisma.client.update({
					where: { id: clientId },
					data: { capabilityDetails: JSON.stringify(details) },
				});
			}
		} catch {
			// 刷新计数失败不影响主操作
		}
	}

	/**
	 * 核心调用入口：校验目标 Client 在线与 ProjectForge 能力后转发到目标机执行。
	 * 强制覆盖 `actorName` 并写最小审计。
	 */
	async invoke(
		clientId: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<unknown> {
		const input = parseProjectForgeInvokeInput(rawInput);
		const actorName = (actor?.displayName || "operator").trim().slice(0, 100);
		const startedAt = Date.now();

		const client = await this.prisma.client.findFirst({
			where: { id: clientId, retiredAt: null },
		});
		if (!client?.online || !client.socketId) {
			throw projectForgeError(
				PROJECTFORGE_ERROR_CODES.CLIENT_OFFLINE,
				`机器 "${clientId}" 当前不在线`,
				503,
			);
		}
		const caps = parseJsonArray(client.capabilities);
		const details = parseJsonRecord(client.capabilityDetails);
		let pfCap: ReturnType<typeof parseProjectForgeCapabilityStatus> | null =
			null;
		if (details.projectforge !== undefined) {
			try {
				pfCap = parseProjectForgeCapabilityStatus(details.projectforge);
			} catch {
				pfCap = null;
			}
		}
		if (!caps.includes(PROJECTFORGE_CAPABILITY) || !pfCap?.available) {
			const code =
				pfCap?.code === "BINARY_NOT_FOUND"
					? PROJECTFORGE_ERROR_CODES.BINARY_NOT_FOUND
					: PROJECTFORGE_ERROR_CODES.UNSUPPORTED;
			throw projectForgeError(
				code,
				pfCap?.code === "BINARY_NOT_FOUND"
					? `机器 "${client.name ?? clientId}" 未安装 projectforge_indexer 原生二进制`
					: `机器 "${client.name ?? clientId}" 未启用分布式 ProjectForge 能力`,
				400,
			);
		}
		if (pfCap.protocolVersion !== PROJECTFORGE_PROTOCOL_VERSION) {
			throw projectForgeError(
				PROJECTFORGE_ERROR_CODES.UNSUPPORTED,
				`机器 ProjectForge 协议版本不兼容: ${pfCap.protocolVersion}`,
				400,
			);
		}

		// 剥离外部调用方可能传入的伪造 maid 字段，只保留其余业务参数
		const sanitizedParams: Record<string, unknown> = { ...input.params };
		delete sanitizedParams.maid;
		delete sanitizedParams.command;
		delete sanitizedParams.action;

		const timeoutMs = input.timeoutMs ?? PROJECTFORGE_DEFAULT_TIMEOUT_MS;
		let ok = false;
		let errorCode: string | null = null;
		let projectId: string | null = extractProjectIdFromParams(
			sanitizedParams,
			null,
		);

		try {
			const response = await this.broker.request(
				{ clientId: client.id, socketId: client.socketId },
				{
					requestId: randomUUID(),
					protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
					command: input.command as ProjectForgeCommand,
					actorName,
					params: sanitizedParams,
					timeoutMs,
				},
				timeoutMs,
			);
			if (!response.ok) {
				errorCode = response.error?.code || PROJECTFORGE_ERROR_CODES.COMMAND_FAILED;
				throw projectForgeError(
					errorCode,
					response.error?.message || "ProjectForge 执行失败",
					response.error?.statusCode || 400,
				);
			}
			ok = true;
			projectId = extractProjectIdFromParams(sanitizedParams, response.data);
			if (input.command === "SubmitReport" && this.vcpBridge) {
				void this.vcpBridge
					.onProjectForgeReportSubmitted({
						clientId: client.id,
						clientName: client.name ?? client.id,
						actorName,
						projectId,
						params: sanitizedParams,
						result: response.data,
					})
					.catch(() => undefined);
			}
			return response.data;
		} catch (error) {
			if (!errorCode) {
				errorCode =
					typeof (error as { code?: unknown }).code === "string"
						? ((error as { code: string }).code)
						: PROJECTFORGE_ERROR_CODES.COMMAND_FAILED;
			}
			throw error;
		} finally {
			const durationMs = Math.max(0, Date.now() - startedAt);
			void this.recordAudit({
				clientId: client.id,
				command: input.command,
				projectId,
				actorName,
				ok,
				errorCode,
				durationMs,
			});
		}
	}

	private async recordAudit(entry: {
		clientId: string;
		command: string;
		projectId: string | null;
		actorName: string;
		ok: boolean;
		errorCode: string | null;
		durationMs: number;
	}): Promise<void> {
		try {
			await this.prisma.projectForgeAudit.create({
				data: {
					id: randomUUID(),
					clientId: entry.clientId,
					command: entry.command,
					projectId: entry.projectId,
					actorName: entry.actorName,
					ok: entry.ok,
					errorCode: entry.errorCode,
					durationMs: entry.durationMs,
				},
			});
		} catch {
			// 审计落盘异常不得反杀主请求
		}
	}
}
