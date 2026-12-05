/**
 * Release 领域服务：上传记录、状态流转、客户端状态维护、sha256 校验。
 * 详见 docs/design/release-and-update.md。
 */
import { Injectable, Inject } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
	ReleaseStatus,
	type PaginatedResult,
	ReleaseClientState,
	isReleasePlatform,
	type ReleaseClientEntry,
	type ReleaseFailureKind,
	type ReleaseInfo,
	type ReleasePlatform,
	type ReleaseScope,
	isCatchUpTarget,
	type ReleaseArchiveAvailableInfo,
	type ReleaseArchiveDeletingInfo,
	type ReleaseArchiveDelta,
	type ReleaseArchiveInfo,
	type ReleaseArchiveStorage,
	type ReleaseArchiveStorageSummary,
} from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";

/** release 领域错误：code 稳定，message 安全（不含文件内容/密钥） */
export class ReleaseError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "ReleaseError";
	}
}

/** Release 状态机允许的流转。 */
const ALLOWED_TRANSITIONS: Record<ReleaseStatus, readonly ReleaseStatus[]> = {
	[ReleaseStatus.UPLOADED]: [ReleaseStatus.UPDATING_SERVER, ReleaseStatus.FAILED],
	[ReleaseStatus.UPDATING_SERVER]: [
		ReleaseStatus.UPDATING_CLIENTS,
		ReleaseStatus.FAILED,
	],
	[ReleaseStatus.UPDATING_CLIENTS]: [ReleaseStatus.DONE, ReleaseStatus.FAILED],
	[ReleaseStatus.DONE]: [],
	[ReleaseStatus.FAILED]: [],
};

export type ReleaseArchiveStorageRecord = ReleaseArchiveStorage & {
	/** Server 内部 Provider 对象 key；不得进入 API 响应。 */
	key: string;
};

/** Server 内部增量构件记录：额外持有 Provider 对象 key，仅供下载定位，不得进入 API 响应。 */
export type ServerReleaseArchiveDelta = ReleaseArchiveDelta & {
	/** 外部存储对象 key；本次改动前上传的存量记录缺省。 */
	providerKey?: string;
};

/** archives JSON 中的增量元数据；清理/恢复流程需原样保留，避免整表回写时抹掉。 */
type ReleaseArchiveExtras = Pick<
	ReleaseArchiveAvailableInfo,
	"protocolVersion" | "expectedFromVersions"
> & { deltas?: ServerReleaseArchiveDelta[] };

export type ServerReleaseArchiveInfo =
	| (Omit<ReleaseArchiveAvailableInfo, "storage" | "deltas"> & {
			storage?: ReleaseArchiveStorageRecord;
	  } & ReleaseArchiveExtras)
	| (Omit<ReleaseArchiveDeletingInfo, "storage"> & {
			storage?: ReleaseArchiveStorageRecord;
	  } & ReleaseArchiveExtras)
	| (Extract<ReleaseArchiveInfo, { availability: "cleaned" }> &
			ReleaseArchiveExtras);

export type ServerReleaseInfo = Omit<ReleaseInfo, "archives"> & {
	archives: Partial<Record<ReleasePlatform, ServerReleaseArchiveInfo>>;
};

export interface CreateReleaseInput {
	version: string;
	/** 平台 -> 构件信息（首次上传至少含一个平台，另一个平台经 addArchive 补充） */
	archives: Record<string, ServerReleaseArchiveInfo>;
	/** 发版作用域（默认 all；server-only 仅更新 Server，跳过 Client） */
	scope?: ReleaseScope;
	/** 发版说明（本次发版变更内容摘要；可选） */
	notes?: string | null;
	/** 上传者（由 AuthGuard 注入） */
	createdByName?: string;
	createdVia?: string;
}

/** 单条客户端状态：兼容旧格式（裸枚举字符串）与新格式（{ state, reason?, at }） */
function normalizeEntry(
	value: unknown,
	fallbackAt: string,
): ReleaseClientEntry | null {
	if (typeof value === "string") {
		// 旧格式：裸状态枚举值（历史数据兼容）
		return { state: value as ReleaseClientState, at: fallbackAt };
	}
	if (typeof value === "object" && value !== null) {
		const entry = value as Partial<ReleaseClientEntry>;
		if (typeof entry.state === "string") {
			return {
				state: entry.state,
				...(typeof entry.reason === "string" && entry.reason
					? { reason: entry.reason }
					: {}),
				at: typeof entry.at === "string" ? entry.at : fallbackAt,
				...(entry.kind === "transient" || entry.kind === "permanent"
					? { kind: entry.kind }
					: {}),
				...(typeof entry.attempts === "number" &&
				Number.isFinite(entry.attempts) &&
				entry.attempts > 0
					? { attempts: entry.attempts }
					: {}),
			};
		}
	}
	return null;
}

interface ReleaseDbRow {
	version: string;
	archives: string;
	status: string;
	scope?: string | null;
	notes?: string | null;
	errorMessage: string | null;
	createdByName: string | null;
	createdVia: string | null;
	clientStates: string;
	createdAt: Date;
	updatedAt: Date;
}

function parseStorage(value: unknown): ReleaseArchiveStorageRecord | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	const storage = value as Partial<ReleaseArchiveStorageRecord>;
	if (
		typeof storage.provider !== "string" ||
		!storage.provider ||
		typeof storage.key !== "string" ||
		!storage.key ||
		storage.mode !== "direct"
	) {
		return undefined;
	}
	return {
		provider: storage.provider,
		key: storage.key,
		mode: "direct",
	};
}

/**
 * archives JSON 中增量元数据的白名单投影：仅接受结构合法的三键。
 * 缺失或畸形按缺省处理，避免存量 Release 读回失败，也不宽松猜测未知形态。
 */
function parseArchiveExtras(entry: Record<string, unknown>): ReleaseArchiveExtras {
	const extras: ReleaseArchiveExtras = {};
	if (entry.deltas !== undefined) {
		if (
			Array.isArray(entry.deltas) &&
			entry.deltas.every((delta) => {
				if (typeof delta !== "object" || delta === null || Array.isArray(delta)) {
					return false;
				}
				const d = delta as Record<string, unknown>;
				return (
					typeof d.fromVersion === "string" &&
					/^\d+\.\d+\.\d+$/.test(d.fromVersion) &&
					typeof d.sha256 === "string" &&
					typeof d.size === "number" &&
					typeof d.fileName === "string" &&
					// providerKey 是 Server 内部字段；缺省兼容存量记录，存在时必须是非空字符串。
					(d.providerKey === undefined ||
						(typeof d.providerKey === "string" && d.providerKey.length > 0))
				);
			})
		) {
			extras.deltas = entry.deltas as ServerReleaseArchiveDelta[];
		}
	}
	if (
		entry.protocolVersion !== undefined &&
		typeof entry.protocolVersion === "number" &&
		Number.isInteger(entry.protocolVersion)
	) {
		extras.protocolVersion = entry.protocolVersion;
	}
	if (entry.expectedFromVersions !== undefined) {
		const list = entry.expectedFromVersions;
		if (
			Array.isArray(list) &&
			list.length <= 3 &&
			list.every((v) => typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v))
		) {
			extras.expectedFromVersions = list as string[];
		}
	}
	return extras;
}

/** 从已解析的 archive 提取增量元数据，供清理/恢复构造原样透传。 */
function archiveExtras(archive: ServerReleaseArchiveInfo): ReleaseArchiveExtras {
	const extras: ReleaseArchiveExtras = {};
	if (archive.deltas !== undefined) extras.deltas = archive.deltas;
	if (archive.protocolVersion !== undefined) {
		extras.protocolVersion = archive.protocolVersion;
	}
	if (archive.expectedFromVersions !== undefined) {
		extras.expectedFromVersions = archive.expectedFromVersions;
	}
	return extras;
}

function parseArchive(value: unknown): ServerReleaseArchiveInfo | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return null;
	}
	const entry = value as Record<string, unknown>;
	if (
		typeof entry.sha256 !== "string" ||
		typeof entry.fileName !== "string" ||
		typeof entry.size !== "number"
	) {
		return null;
	}
	const base = {
		sha256: entry.sha256,
		size: entry.size,
		fileName: entry.fileName,
	};
	const extras = parseArchiveExtras(entry);
	if (entry.availability === "cleaned") {
		if (
			typeof entry.cleanedAt !== "string" ||
			Number.isNaN(Date.parse(entry.cleanedAt)) ||
			entry.cleanupReason !== "retention_policy"
		) {
			return null;
		}
		const summary = entry.storageSummary;
		let storageSummary: ReleaseArchiveStorageSummary | undefined;
		if (summary !== undefined) {
			if (typeof summary !== "object" || summary === null || Array.isArray(summary)) {
				return null;
			}
			const parsedSummary = summary as Partial<ReleaseArchiveStorageSummary>;
			if (
				typeof parsedSummary.provider !== "string" ||
				!parsedSummary.provider ||
				parsedSummary.mode !== "direct"
			) {
				return null;
			}
			storageSummary = {
				provider: parsedSummary.provider,
				mode: "direct",
			};
		}
		return {
			...base,
			...extras,
			availability: "cleaned",
			...(storageSummary ? { storageSummary } : {}),
			cleanedAt: entry.cleanedAt,
			cleanupReason: "retention_policy",
		};
	}
	if (
		entry.availability !== undefined &&
		entry.availability !== "available" &&
		entry.availability !== "deleting"
	) {
		return null;
	}
	const storage =
		entry.storage === undefined ? undefined : parseStorage(entry.storage);
	if (entry.storage !== undefined && !storage) return null;
	return {
		...base,
		...extras,
		availability: entry.availability ?? "available",
		...(storage ? { storage } : {}),
	};
}

function parseArchives(raw: string): Partial<Record<ReleasePlatform, ServerReleaseArchiveInfo>> {
	const archives: Partial<Record<ReleasePlatform, ServerReleaseArchiveInfo>> = {};
	try {
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		for (const [platform, value] of Object.entries(parsed)) {
			if (!isReleasePlatform(platform)) continue;
			const archive = parseArchive(value);
			if (archive) archives[platform] = archive;
		}
	} catch {
		return {};
	}
	return archives;
}

/** 去除 Server 内部 Provider key（含每个 delta 的对象 key），生成可安全返回 API 的 archive。 */
function toPublicArchive(archive: ServerReleaseArchiveInfo): ReleaseArchiveInfo {
	const deltas = archive.deltas?.map(
		({ providerKey: _providerKey, ...publicDelta }) => publicDelta,
	);
	const withDeltas = deltas ? { ...archive, deltas } : archive;
	if (withDeltas.storage) {
		const { key: _key, ...storage } = withDeltas.storage;
		return { ...withDeltas, storage } as ReleaseArchiveInfo;
	}
	return withDeltas as ReleaseArchiveInfo;
}

/** 将 Server 内部 Release 投影为不含 Provider key 的公开对象。 */
export function toPublicReleaseInfo(info: ServerReleaseInfo): ReleaseInfo {
	return {
		...info,
		archives: Object.fromEntries(
			Object.entries(info.archives).map(([platform, archive]) => [
				platform,
				toPublicArchive(archive as ServerReleaseArchiveInfo),
			]),
		) as ReleaseInfo["archives"],
	};
}

/** DB 行 → API 形态（archives/clientStates 解析为对象，日期转 ISO 字符串）。 */
export function toReleaseInfo(row: ReleaseDbRow): ReleaseInfo {
	const fallbackAt = row.updatedAt.toISOString();
	let clientStates: Record<string, ReleaseClientEntry> = {};
	try {
		const parsed = JSON.parse(row.clientStates) as Record<string, unknown>;
		for (const [clientId, value] of Object.entries(parsed)) {
			const entry = normalizeEntry(value, fallbackAt);
			if (entry) clientStates[clientId] = entry;
		}
	} catch {
		clientStates = {};
	}
	const archives = parseArchives(row.archives);
	return toPublicReleaseInfo({
		version: row.version,
		archives,
		status: row.status as ReleaseStatus,
		scope: row.scope === "server-only" ? "server-only" : "all",
		notes: row.notes ?? null,
		errorMessage: row.errorMessage,
		createdByName: row.createdByName,
		createdVia: row.createdVia,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
		clientStates,
	});
}

@Injectable()
export class ReleaseService {
	/** 按版本号串行化 clientStates 读-改-写，防止并发客户端更新互相覆盖。 */
	private readonly clientStateLocks = new Map<string, Promise<void>>();

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
	) {}

	/** 上传后登记 release（版本重复抛 RELEASE_DUPLICATE_VERSION） */
	async create(input: CreateReleaseInput): Promise<ReleaseInfo> {
		const existing = await this.prisma.release.findUnique({
			where: { version: input.version },
		});
		if (existing) {
			throw new ReleaseError(
				"RELEASE_DUPLICATE_VERSION",
				`版本 ${input.version} 已存在`,
			);
		}
		const row = await this.prisma.release.create({
			data: {
				id: randomUUID(),
				version: input.version,
				archives: JSON.stringify(
					Object.fromEntries(
						Object.entries(input.archives).map(([platform, archive]) => [
							platform,
							{ ...archive, availability: archive.availability ?? "available" },
						]),
					),
				),
				status: "uploaded",
				scope: input.scope ?? "all",
				clientStates: "{}",
				notes: input.notes ?? null,
				createdByName: input.createdByName ?? null,
				createdVia: input.createdVia ?? null,
			},
		});
		return toReleaseInfo(row);
	}

	/**
	 * 补充单个平台的构件（第二次上传）。已存在同平台构件或 release 不存在时抛错。
	 * 返回更新后的 release。
	 */
	async addArchive(
		version: string,
		platform: ReleasePlatform,
		archive: ServerReleaseArchiveInfo,
		notes?: string,
	): Promise<ReleaseInfo> {
		const row = await this.prisma.release.findUnique({ where: { version } });
		if (!row) {
			throw new ReleaseError("RELEASE_NOT_FOUND", `release ${version} 不存在`);
		}
		const archives = parseArchives(row.archives);
		if (archives[platform]) {
			throw new ReleaseError(
				"RELEASE_ARCHIVE_EXISTS",
				`release ${version} 已存在 ${platform} 构件`,
			);
		}
		const updatedArchives = {
			...archives,
			[platform]: { ...archive, availability: archive.availability ?? "available" },
		};
		const updated = await this.prisma.release.update({
			where: { version },
			data: {
				archives: JSON.stringify(updatedArchives),
				...(!row.notes && notes ? { notes } : {}),
			},
		});
		return toReleaseInfo(updated);
	}

	/** 以会话表重算结果整表覆盖 archives（可按需补齐缺失的发版说明）。 */
	async replaceArchives(
		version: string,
		archives: Record<string, ServerReleaseArchiveInfo>,
		notes?: string,
	): Promise<ReleaseInfo> {
		const row = await this.prisma.release.update({
			where: { version },
			data: {
				archives: JSON.stringify(archives),
				...(notes ? { notes } : {}),
			},
		});
		return toReleaseInfo(row);
	}

	/** 分页列表（遵循 AGENTS.md 分页规范，并动态补充客户端显示名） */
	async list(page = 1, pageSize = 20): Promise<PaginatedResult<ReleaseInfo>> {
		const [rows, total] = await Promise.all([
			this.prisma.release.findMany({
				orderBy: { createdAt: "desc" },
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.release.count(),
		]);
		const data = await this.attachClientNames(rows.map(toReleaseInfo));
		return {
			data,
			total,
			page,
			pageSize,
			totalPages: Math.ceil(total / pageSize),
		};
	}

	async findByVersion(version: string): Promise<ReleaseInfo | null> {
		const row = await this.prisma.release.findUnique({ where: { version } });
		if (!row) return null;
		const [enriched] = await this.attachClientNames([toReleaseInfo(row)]);
		return enriched;
	}

	/** Server 内部读取 Release；仅供下载/清理/直传登记使用，不可直接返回 API。 */
	async findByVersionWithStorage(
		version: string,
	): Promise<ServerReleaseInfo | null> {
		const row = await this.prisma.release.findUnique({ where: { version } });
		if (!row) return null;
		const publicInfo = toReleaseInfo(row);
		return {
			...publicInfo,
			archives: parseArchives(row.archives),
		};
	}

	/** 返回清理策略使用的全部公开 Release；具体删除时再通过 CAS 读取内部 key。 */
	async listForCleanup(): Promise<ReleaseInfo[]> {
		const rows = await this.prisma.release.findMany({
			orderBy: { createdAt: "desc" },
		});
		return rows.map(toReleaseInfo);
	}

	/** 以 archive JSON 做条件更新，声明一个 archive 进入 deleting。 */
	async claimArchiveForCleanup(
		version: string,
		platform: ReleasePlatform,
	): Promise<{
		sha256: string;
		size: number;
		fileName: string;
		availability: "deleting";
		storage?: ReleaseArchiveStorageRecord;
		deltas?: ServerReleaseArchiveDelta[];
	} | null> {
		const row = await this.prisma.release.findUnique({ where: { version } });
		if (!row) return null;
		const archives = parseArchives(row.archives);
		const archive = archives[platform];
		if (
			!archive ||
			archive.availability === "deleting" ||
			archive.availability === "cleaned"
		) {
			return null;
		}
		const deleting = {
			sha256: archive.sha256,
			size: archive.size,
			fileName: archive.fileName,
			...archiveExtras(archive),
			availability: "deleting" as const,
			...(archive.storage ? { storage: archive.storage } : {}),
		};
		const updatedArchives = { ...archives, [platform]: deleting };
		const result = await this.prisma.release.updateMany({
			where: { version, archives: row.archives },
			data: { archives: JSON.stringify(updatedArchives) },
		});
		return result.count === 1 ? deleting : null;
	}

	/** 以 archive JSON 做条件更新，完成正文删除并保留审计摘要。 */
	async finishArchiveCleanup(
		version: string,
		platform: ReleasePlatform,
		cleanedAt: string,
	): Promise<boolean> {
		if (Number.isNaN(Date.parse(cleanedAt))) return false;
		const row = await this.prisma.release.findUnique({ where: { version } });
		if (!row) return false;
		const archives = parseArchives(row.archives);
		const archive = archives[platform];
		if (!archive || archive.availability !== "deleting") return false;
		const cleaned = {
			sha256: archive.sha256,
			size: archive.size,
			fileName: archive.fileName,
			...archiveExtras(archive),
			availability: "cleaned" as const,
			...(archive.storage
				? {
						storageSummary: {
							provider: archive.storage.provider,
							mode: archive.storage.mode,
						},
					}
				: {}),
			cleanedAt,
			cleanupReason: "retention_policy" as const,
		};
		const result = await this.prisma.release.updateMany({
			where: { version, archives: row.archives },
			data: { archives: JSON.stringify({ ...archives, [platform]: cleaned }) },
		});
		return result.count === 1;
	}

	/** 清理失败时将当前 archive 恢复为可重试的 available。 */
	async restoreArchiveAfterCleanup(
		version: string,
		platform: ReleasePlatform,
	): Promise<boolean> {
		const row = await this.prisma.release.findUnique({ where: { version } });
		if (!row) return false;
		const archives = parseArchives(row.archives);
		const archive = archives[platform];
		if (!archive || archive.availability !== "deleting") return false;
		const available = { ...archive, availability: "available" as const };
		const result = await this.prisma.release.updateMany({
			where: { version, archives: row.archives },
			data: { archives: JSON.stringify({ ...archives, [platform]: available }) },
		});
		return result.count === 1;
	}

	/**
	 * 状态流转（原子）：先校验当前状态允许流转，再按 version+status 条件更新，
	 * 条件更新条数为 0 视为并发修改/非法流转。
	 */
	async transitionStatus(
		version: string,
		to: ReleaseStatus,
		errorMessage?: string,
	): Promise<void> {
		const current = await this.prisma.release.findUnique({
			where: { version },
		});
		if (!current) {
			throw new ReleaseError("RELEASE_NOT_FOUND", `release ${version} 不存在`);
		}
		const allowed = ALLOWED_TRANSITIONS[current.status as ReleaseStatus] ?? [];
		const allowServerOnlyDone =
			current.status === ReleaseStatus.UPDATING_SERVER &&
			to === ReleaseStatus.DONE &&
			(current as ReleaseDbRow).scope === "server-only";
		if (!allowed.includes(to) && !allowServerOnlyDone) {
			throw new ReleaseError(
				"RELEASE_INVALID_TRANSITION",
				`不允许从 ${current.status} 流转到 ${to}`,
			);
		}
		const result = await this.prisma.release.updateMany({
			where: { version, status: current.status },
			data: { status: to, errorMessage: errorMessage ?? null },
		});
		if (result.count === 0) {
			throw new ReleaseError(
				"RELEASE_INVALID_TRANSITION",
				`状态已被并发修改，无法流转到 ${to}`,
			);
		}
	}

	/**
	 * 记录单个客户端在 release 中的更新状态（含失败原因与时间戳，审计用）。
	 * 返回合并后的完整状态表。
	 *
	 * 尝试次数语义：`failed` 递增一次；`updating` 保留既有次数（重试进行中不得重置，
	 * 否则次数上限永远无法达到）；`done` 清除类别与次数，成功即复位。
	 */
	async markClientState(
		version: string,
		clientId: string,
		state: ReleaseClientState,
		reason?: string,
		meta: { kind?: ReleaseFailureKind } = {},
	): Promise<Record<string, ReleaseClientEntry>> {
		const previousLock = this.clientStateLocks.get(version) ?? Promise.resolve();
		let releaseLock!: () => void;
		const currentLock = new Promise<void>((resolve) => {
			releaseLock = resolve;
		});
		const queued = previousLock.then(() => currentLock);
		this.clientStateLocks.set(version, queued);
		await previousLock;
		try {
			const row = await this.prisma.release.findUnique({ where: { version } });
			if (!row) {
				throw new ReleaseError("RELEASE_NOT_FOUND", `release ${version} 不存在`);
			}
			const fallbackAt = row.updatedAt.toISOString();
			let states: Record<string, ReleaseClientEntry> = {};
			try {
				const parsed = JSON.parse(row.clientStates) as Record<string, unknown>;
				for (const [id, value] of Object.entries(parsed)) {
					const entry = normalizeEntry(value, fallbackAt);
					if (entry) states[id] = entry;
				}
			} catch {
				states = {};
			}
			const previous = states[clientId];
			const at = new Date().toISOString();
			if (state === ReleaseClientState.DONE) {
				states[clientId] = { state, ...(reason ? { reason } : {}), at };
			} else if (state === ReleaseClientState.FAILED) {
				const kind = meta.kind ?? previous?.kind;
				states[clientId] = {
					state,
					...(reason ? { reason } : {}),
					at,
					...(kind ? { kind } : {}),
					attempts: (previous?.attempts ?? 0) + 1,
				};
			} else {
				states[clientId] = {
					state,
					...(reason ? { reason } : {}),
					at,
					...(previous?.kind ? { kind: previous.kind } : {}),
					...(previous?.attempts ? { attempts: previous.attempts } : {}),
				};
			}
			await this.prisma.release.update({
				where: { version },
				data: { clientStates: JSON.stringify(states) },
			});
			return states;
		} finally {
			releaseLock();
			if (this.clientStateLocks.get(version) === queued) {
				this.clientStateLocks.delete(version);
			}
		}
	}

	/** 置为 failed（附安全错误摘要） */
	async markFailed(version: string, errorMessage: string): Promise<void> {
		await this.transitionStatus(version, ReleaseStatus.FAILED, errorMessage);
	}

	/** 当前活动目标版本：最近一条具有双平台可用构件的 updating_clients/done release。 */
	async getLatestActiveTarget(): Promise<ReleaseInfo | null> {
		const rows = await this.prisma.release.findMany({
			where: {
				status: { in: [ReleaseStatus.UPDATING_CLIENTS, ReleaseStatus.DONE] },
			},
			orderBy: { createdAt: "desc" },
		});
		for (const row of rows) {
			const release = toReleaseInfo(row);
			if (isCatchUpTarget(release)) return release;
		}
		return null;
	}

	/** 进行中的 release：updating_server / updating_clients（编排器忙检查与启动恢复用） */
	async getActiveRelease(): Promise<ReleaseInfo | null> {
		const row = await this.prisma.release.findFirst({
			where: {
				status: {
					in: [ReleaseStatus.UPDATING_SERVER, ReleaseStatus.UPDATING_CLIENTS],
				},
			},
			orderBy: { createdAt: "desc" },
		});
		if (!row) return null;
		const [enriched] = await this.attachClientNames([toReleaseInfo(row)]);
		return enriched;
	}

	/** 为 clientStates 条目补充来自 Client 表（含离线机器）的显示名。 */
	private async attachClientNames(
		releases: ReleaseInfo[],
	): Promise<ReleaseInfo[]> {
		const clientIds = [
			...new Set(
				releases.flatMap((release) => Object.keys(release.clientStates)),
			),
		];
		if (clientIds.length === 0) return releases;
		const clientDelegate = (
			this.prisma as unknown as {
				client?: {
					findMany?: (args: {
						where: { id: { in: string[] } };
						select: { id: true; name: true; retiredName: true; hostname: true };
					}) => Promise<
						Array<{ id: string; name: string | null; retiredName?: string | null; hostname: string }>
					>;
				};
			}
		).client;
		if (!clientDelegate?.findMany) return releases;
		const rows = await clientDelegate.findMany({
			where: { id: { in: clientIds } },
			select: { id: true, name: true, retiredName: true, hostname: true },
		});
		const nameMap = new Map(
			rows.map((row) => [row.id, row.name ?? row.retiredName ?? row.hostname]),
		);
		return releases.map((release) => {
			const entries = Object.entries(release.clientStates);
			if (entries.length === 0) return release;
			const clientStates: Record<string, ReleaseClientEntry> = {};
			for (const [clientId, entry] of entries) {
				const clientName = nameMap.get(clientId);
				clientStates[clientId] = clientName
					? { ...entry, clientName }
					: entry;
			}
			return { ...release, clientStates };
		});
	}

	/** 流式计算文件 sha256 并与期望值比对（文件不存在/读失败返回 false） */
	async verifyZipSha256(filePath: string, expected: string): Promise<boolean> {
		return new Promise((resolve) => {
			const hash = createHash("sha256");
			const stream = createReadStream(filePath);
			stream.on("error", () => resolve(false));
			stream.on("data", (chunk) => hash.update(chunk));
			stream.on("end", () => resolve(hash.digest("hex") === expected));
		});
	}
}
