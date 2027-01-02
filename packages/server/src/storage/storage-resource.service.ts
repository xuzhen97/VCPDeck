import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { Transform, type Readable } from "node:stream";
import {
	RELEASE_PLATFORMS,
	ReleaseStatus,
	STORAGE_MEDIA_CATEGORIES,
	STORAGE_RESOURCE_ERROR_CODES,
	STORAGE_RESOURCE_LIMITS,
	VERSION,
	classifyStorageMimeCategory,
	isCatchUpTarget,
	isReleasePlatform,
	isStoragePreviewable,
	parseStorageFilename,
	parseStorageNamespace,
	parseStorageTags,
	type ActiveStorageBackendKind,
	type BatchDeleteStorageResourcesResult,
	type BatchUpdateStorageResourcesRequest,
	type BatchUpdateStorageResourcesResult,
	type PaginatedResult,
	type ReleaseArchiveInfo,
	type ReleaseInfo,
	type ReleasePlatform,
	type ReleaseScope,
	type StorageDistributionBucket,
	type StorageGcDiskOrphan,
	type StorageGcFileCandidate,
	type StorageGcPreview,
	type StorageGcRunRequest,
	type StorageGcRunResult,
	type StorageMediaCategory,
	type StorageReleaseArchiveGroup,
	type StorageReleaseArchivesSummary,
	type StorageResourceDetail,
	type StorageResourceItem,
	type StorageResourceListQuery,
	type StorageResourceUploadResult,
	type StorageStatsSummary,
	type UpdateStorageResourceRequest,
} from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";
import { computeReleaseCleanupPlan } from "../release/release-cleanup.policy.js";
import { StorageObjectNotFoundError } from "./providers/storage-provider.interface.js";
import { StorageService } from "./storage.service.js";

export interface UploadResourceOptions {
	filename: string;
	mimeType?: string;
	namespace?: string;
	purpose?: string;
	tags?: string[];
	note?: string | null;
	pinned?: boolean;
	ttlSeconds?: number;
	clientId?: string;
}

interface FileRecordRow {
	id: string;
	key: string;
	jobId: string | null;
	clientId: string;
	filename: string;
	mimeType: string | null;
	size: number;
	sha256: string;
	status: string;
	storageKind: string;
	expiresAt: Date | null;
	createdAt: Date;
	updatedAt?: Date | null;
	purpose: string;
	namespace?: string;
	tags?: string;
	note?: string | null;
	pinned?: boolean;
}

function resourceError(code: string, message: string, statusCode: number): Error {
	return Object.assign(new Error(message), { code, statusCode });
}

function parseTagsColumn(raw: string | undefined): string[] {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((item): item is string => typeof item === "string");
	} catch {
		return [];
	}
}

function encodePreviewPath(key: string): string {
	return `/api/storage/preview/${encodeURIComponent(key)}`;
}

function encodeDownloadPath(key: string): string {
	return `/api/storage/download-redirect/${encodeURIComponent(key)}`;
}

type ReleaseDeltaLite = {
	size: number;
};

type ReleaseArchiveWithDeltas = ReleaseArchiveInfo & {
	deltas?: ReleaseDeltaLite[];
};

function parseReleaseRowForStats(row: {
	version: string;
	status: string;
	scope: string;
	archives: string;
	notes: string | null;
	errorMessage: string | null;
	createdByName: string | null;
	createdVia: string | null;
	createdAt: Date;
	updatedAt: Date;
}): ReleaseInfo {
	const archives: Partial<Record<ReleasePlatform, ReleaseArchiveWithDeltas>> = {};
	try {
		const raw = JSON.parse(row.archives || "{}") as Record<string, unknown>;
		for (const [platform, val] of Object.entries(raw)) {
			if (!isReleasePlatform(platform) || typeof val !== "object" || val === null) {
				continue;
			}
			const entry = val as Record<string, unknown>;
			if (
				typeof entry.sha256 !== "string" ||
				typeof entry.size !== "number" ||
				typeof entry.fileName !== "string"
			) {
				continue;
			}
			const rawStorage =
				typeof entry.storage === "object" && entry.storage !== null
					? (entry.storage as Record<string, unknown>)
					: undefined;
			const storage =
				rawStorage &&
				typeof rawStorage.provider === "string" &&
				rawStorage.mode === "direct"
					? {
							provider: rawStorage.provider,
							mode: "direct" as const,
						}
					: undefined;
			const deltas = Array.isArray(entry.deltas)
				? (entry.deltas as Array<Record<string, unknown>>)
						.filter((d) => typeof d?.size === "number")
						.map((d) => ({ size: d.size as number }))
				: undefined;
			const availability =
				entry.availability === "cleaned" || entry.availability === "deleting"
					? entry.availability
					: "available";
			archives[platform] = {
				sha256: entry.sha256,
				size: entry.size,
				fileName: entry.fileName,
				availability,
				...(storage ? { storage } : {}),
				...(deltas ? { deltas } : {}),
			} as ReleaseArchiveWithDeltas;
		}
	} catch {
		// 忽略损坏 JSON
	}
	return {
		version: row.version,
		status: row.status as ReleaseStatus,
		scope: (row.scope === "server-only" ? "server-only" : "all") as ReleaseScope,
		notes: row.notes,
		errorMessage: row.errorMessage,
		createdByName: row.createdByName,
		createdVia: row.createdVia,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
		clientStates: {},
		archives,
	};
}

/** 存储资源管理核心服务：仅管理当前激活后端资产，聚合 Release 归档并执行 GC。 */
@Injectable()
export class StorageResourceService {
	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(StorageService) private readonly storage: StorageService,
	) {}

	/** 查询当前激活后端的空间总览（含文件与 Release 归档统计）。 */
	async getStats(): Promise<StorageStatsSummary> {
		const activeBackend = this.storage.currentKind();
		const now = new Date();

		const [rows, inactiveBackendFileCount, activeShareCount, releaseSummary] =
			await Promise.all([
				this.prisma.file.findMany({
					where: { storageKind: activeBackend },
					select: {
						id: true,
						filename: true,
						mimeType: true,
						size: true,
						status: true,
						purpose: true,
						namespace: true,
						expiresAt: true,
						pinned: true,
					},
				}),
				this.prisma.file.count({
					where: { storageKind: { not: activeBackend } },
				}),
				this.prisma.storageShare.count({
					where: {
						storageKind: activeBackend,
						revokedAt: null,
						invalidatedAt: null,
					},
				}),
				this.listReleaseArchives(),
			]);

		let completedCount = 0;
		let pendingCount = 0;
		let failedCount = 0;
		let expiredCount = 0;
		let pinnedCount = 0;
		let totalBytes = 0;

		const namespaceMap = new Map<string, { count: number; bytes: number }>();
		const purposeMap = new Map<string, { count: number; bytes: number }>();
		const categoryMap = new Map<
			StorageMediaCategory,
			{ count: number; bytes: number }
		>();
		for (const cat of STORAGE_MEDIA_CATEGORIES) {
			categoryMap.set(cat, { count: 0, bytes: 0 });
		}

		for (const row of rows as Array<{
			id: string;
			filename: string;
			mimeType: string | null;
			size: number;
			status: string;
			purpose: string;
			namespace?: string;
			expiresAt: Date | null;
			pinned?: boolean;
		}>) {
			if (row.status === "completed") completedCount++;
			else if (row.status === "pending") pendingCount++;
			else if (row.status === "failed") failedCount++;

			if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) {
				expiredCount++;
			}
			if (row.pinned) pinnedCount++;

			const size = row.status === "completed" ? row.size : 0;
			totalBytes += size;

			const ns = row.namespace || "default";
			const nsBucket = namespaceMap.get(ns) ?? { count: 0, bytes: 0 };
			nsBucket.count++;
			nsBucket.bytes += size;
			namespaceMap.set(ns, nsBucket);

			const purpose = row.purpose || "job";
			const pBucket = purposeMap.get(purpose) ?? { count: 0, bytes: 0 };
			pBucket.count++;
			pBucket.bytes += size;
			purposeMap.set(purpose, pBucket);

			const category = classifyStorageMimeCategory(row.mimeType, row.filename);
			const cBucket = categoryMap.get(category)!;
			cBucket.count++;
			cBucket.bytes += size;
		}

		const sortBuckets = <T extends string>(
			map: Map<T, { count: number; bytes: number }>,
		): StorageDistributionBucket<T>[] =>
			Array.from(map.entries())
				.map(([key, val]) => ({ key, count: val.count, bytes: val.bytes }))
				.sort((a, b) => b.bytes - a.bytes || b.count - a.count);

		return {
			activeBackend,
			files: {
				totalCount: rows.length,
				completedCount,
				pendingCount,
				failedCount,
				expiredCount,
				pinnedCount,
				totalBytes,
			},
			releases: {
				versionCount: releaseSummary.versionCount,
				archiveCount: releaseSummary.archiveCount,
				totalBytes: releaseSummary.totalBytes,
			},
			combinedBytes: totalBytes + releaseSummary.totalBytes,
			activeShareCount,
			inactiveBackendFileCount,
			byNamespace: sortBuckets(namespaceMap),
			byPurpose: sortBuckets(purposeMap),
			byCategory: sortBuckets(categoryMap),
		};
	}

	/** 分页筛选当前激活后端的资源列表。 */
	async listFiles(
		query: StorageResourceListQuery,
	): Promise<PaginatedResult<StorageResourceItem>> {
		const activeBackend = this.storage.currentKind();
		const now = new Date();
		const where = this.buildListWhere(activeBackend, query, now);
		const orderBy = { [query.sortBy]: query.sortOrder };

		const needsMemoryFilter = Boolean(query.category || query.tag);
		if (!needsMemoryFilter) {
			const [rows, total] = await Promise.all([
				this.prisma.file.findMany({
					where,
					orderBy,
					skip: (query.page - 1) * query.pageSize,
					take: query.pageSize,
				}),
				this.prisma.file.count({ where }),
			]);
			const shareCounts = await this.countActiveSharesByFileIds(
				rows.map((r: FileRecordRow) => r.id),
			);
			return {
				data: rows.map((row: FileRecordRow) =>
					this.toResourceItem(row, shareCounts.get(row.id) ?? 0, now),
				),
				total,
				page: query.page,
				pageSize: query.pageSize,
				totalPages: Math.ceil(total / query.pageSize),
			};
		}

		const rows = (await this.prisma.file.findMany({
			where,
			orderBy,
		})) as FileRecordRow[];
		const filtered = rows.filter((row) => {
			if (
				query.category &&
				classifyStorageMimeCategory(row.mimeType, row.filename) !==
					query.category
			) {
				return false;
			}
			if (query.tag) {
				const tags = parseTagsColumn(row.tags);
				if (!tags.includes(query.tag)) return false;
			}
			return true;
		});
		const total = filtered.length;
		const start = (query.page - 1) * query.pageSize;
		const paged = filtered.slice(start, start + query.pageSize);
		const shareCounts = await this.countActiveSharesByFileIds(
			paged.map((r) => r.id),
		);
		return {
			data: paged.map((row) =>
				this.toResourceItem(row, shareCounts.get(row.id) ?? 0, now),
			),
			total,
			page: query.page,
			pageSize: query.pageSize,
			totalPages: Math.ceil(total / query.pageSize),
		};
	}

	/** 获取单个资源详情及分享记录。 */
	async getFile(id: string): Promise<StorageResourceDetail> {
		const row = (await this.prisma.file.findUnique({
			where: { id },
			include: {
				shares: {
					orderBy: { createdAt: "desc" },
					select: {
						id: true,
						createdAt: true,
						revokedAt: true,
						invalidatedAt: true,
						invalidReason: true,
					},
				},
			},
		})) as
			| (FileRecordRow & {
					shares: Array<{
						id: string;
						createdAt: Date;
						revokedAt: Date | null;
						invalidatedAt: Date | null;
						invalidReason: string | null;
					}>;
			  })
			| null;

		if (!row) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.FILE_NOT_FOUND,
				"Storage file not found",
				404,
			);
		}
		if (row.storageKind !== this.storage.currentKind()) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.STORAGE_PROVIDER_MISMATCH,
				"File belongs to an inactive storage backend",
				409,
			);
		}
		const shares = row.shares.map((s) => ({
			id: s.id,
			status: (s.revokedAt
				? "revoked"
				: s.invalidatedAt
					? "invalid"
					: "active") as "active" | "revoked" | "invalid",
			createdAt: s.createdAt.toISOString(),
			revokedAt: s.revokedAt ? s.revokedAt.toISOString() : null,
			invalidatedAt: s.invalidatedAt ? s.invalidatedAt.toISOString() : null,
			invalidReason: s.invalidReason,
		}));
		const activeShareCount = shares.filter((s) => s.status === "active").length;
		return {
			...this.toResourceItem(row, activeShareCount, new Date()),
			shares,
		};
	}

	/** 流式上传文件到当前激活后端并写入 File 台账。 */
	async uploadFile(
		stream: Readable,
		options: UploadResourceOptions,
	): Promise<StorageResourceUploadResult> {
		const filename = parseStorageFilename(options.filename);
		const namespace = options.namespace
			? parseStorageNamespace(options.namespace)
			: "default";
		const tags = options.tags ? parseStorageTags(options.tags) : [];
		const note =
			typeof options.note === "string" && options.note.trim()
				? options.note.trim().slice(0, STORAGE_RESOURCE_LIMITS.maxNoteLength)
				: null;
		const purpose = options.purpose?.trim() || "manual";
		const pinned = options.pinned === true;
		const clientId = options.clientId?.trim() || "";
		const mimeType = options.mimeType?.trim() || undefined;
		const expiresAt =
			options.ttlSeconds !== undefined && options.ttlSeconds > 0
				? new Date(Date.now() + options.ttlSeconds * 1000)
				: null;

		const hash = createHash("sha256");
		let loaded = 0;
		const meter = new Transform({
			transform(chunk, _encoding, callback) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				hash.update(buf);
				loaded += buf.length;
				callback(null, buf);
			},
		});

		const entry = await this.storage.uploadStream(stream.pipe(meter), {
			clientId,
			filename,
			mimeType,
			size: 0,
		});
		const sha256 = hash.digest("hex");
		const activeBackend = this.storage.currentKind();
		const id = randomUUID();

		const created = (await this.prisma.file.create({
			data: {
				id,
				key: entry.key,
				jobId: null,
				clientId,
				filename,
				mimeType: mimeType ?? null,
				size: loaded,
				sha256,
				status: "completed",
				storageKind: activeBackend,
				expiresAt,
				purpose,
				namespace,
				tags: JSON.stringify(tags),
				note,
				pinned,
			},
		})) as FileRecordRow;

		const duplicates = sha256
			? await this.prisma.file.findMany({
					where: {
						storageKind: activeBackend,
						status: "completed",
						sha256,
						id: { not: id },
					},
					select: { id: true },
					take: 10,
				})
			: [];

		return {
			item: this.toResourceItem(created, 0, new Date()),
			duplicateOf: duplicates.map((d: { id: string }) => d.id),
		};
	}

	/** 更新资源元数据（文件名、命名空间、标签、备注、保护锁、过期时间）。 */
	async updateFile(
		id: string,
		patch: UpdateStorageResourceRequest,
	): Promise<StorageResourceItem> {
		const activeBackend = this.storage.currentKind();
		const existing = (await this.prisma.file.findUnique({
			where: { id },
		})) as FileRecordRow | null;
		if (!existing) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.FILE_NOT_FOUND,
				"Storage file not found",
				404,
			);
		}
		if (existing.storageKind !== activeBackend) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.STORAGE_PROVIDER_MISMATCH,
				"File belongs to an inactive storage backend",
				409,
			);
		}

		const data: Record<string, unknown> = {};
		if (patch.filename !== undefined) data.filename = patch.filename;
		if (patch.namespace !== undefined) data.namespace = patch.namespace;
		if (patch.tags !== undefined) data.tags = JSON.stringify(patch.tags);
		if (patch.note !== undefined) data.note = patch.note;
		if (patch.pinned !== undefined) data.pinned = patch.pinned;
		if (patch.expiresAt !== undefined) {
			data.expiresAt = patch.expiresAt === null ? null : new Date(patch.expiresAt);
		}

		const updated = (await this.prisma.file.update({
			where: { id },
			data,
		})) as FileRecordRow;
		const shareCounts = await this.countActiveSharesByFileIds([id]);
		return this.toResourceItem(
			updated,
			shareCounts.get(id) ?? 0,
			new Date(),
		);
	}

	/** 删除单个存储资源；默认保护 pinned 与存在有效分享的文件。 */
	async deleteFile(
		id: string,
		options: { force?: boolean } = {},
	): Promise<{ id: string; deleted: true; invalidatedShares: number }> {
		const activeBackend = this.storage.currentKind();
		const file = (await this.prisma.file.findUnique({
			where: { id },
		})) as FileRecordRow | null;
		if (!file) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.FILE_NOT_FOUND,
				"Storage file not found",
				404,
			);
		}
		if (file.storageKind !== activeBackend) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.STORAGE_PROVIDER_MISMATCH,
				"File belongs to an inactive storage backend",
				409,
			);
		}
		if (file.pinned) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.FILE_PINNED,
				"Pinned file cannot be deleted; unpin it first",
				409,
			);
		}

		const activeShares = await this.prisma.storageShare.count({
			where: { fileId: id, revokedAt: null, invalidatedAt: null },
		});
		if (activeShares > 0 && !options.force) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.FILE_HAS_ACTIVE_SHARES,
				"File has active public shares",
				409,
			);
		}

		if (file.status === "completed") {
			try {
				await this.storage.delete(file.key);
			} catch (error) {
				if (!(error instanceof StorageObjectNotFoundError)) throw error;
			}
		}

		const invalidatedShares = await this.prisma.$transaction(async (tx) => {
			let invalidated = 0;
			if (activeShares > 0) {
				const res = await tx.storageShare.updateMany({
					where: { fileId: id, revokedAt: null, invalidatedAt: null },
					data: {
						invalidatedAt: new Date(),
						invalidReason: "file_deleted",
					},
				});
				invalidated = res.count;
			}
			await tx.file.delete({ where: { id } });
			return invalidated;
		});

		return { id, deleted: true, invalidatedShares };
	}

	/** 批量更新资源元数据，逐项容错返回成功与跳过原因。 */
	async batchUpdate(
		request: BatchUpdateStorageResourcesRequest,
	): Promise<BatchUpdateStorageResourcesResult> {
		const { ids, ...patch } = request;
		const updatedIds: string[] = [];
		const skipped: BatchUpdateStorageResourcesResult["skipped"] = [];
		for (const id of ids) {
			try {
				await this.updateFile(id, patch);
				updatedIds.push(id);
			} catch (error) {
				const failure = error as { code?: string; message?: string };
				skipped.push({
					id,
					code: failure.code ?? "UPDATE_FAILED",
					message: failure.message ?? "Unable to update file",
				});
			}
		}
		return { updatedIds, skipped };
	}

	/** 批量删除资源，逐项容错返回成功与跳过原因。 */
	async batchDelete(
		ids: string[],
		options: { force?: boolean } = {},
	): Promise<BatchDeleteStorageResourcesResult> {
		const deletedIds: string[] = [];
		const skipped: BatchDeleteStorageResourcesResult["skipped"] = [];
		for (const id of ids) {
			try {
				await this.deleteFile(id, options);
				deletedIds.push(id);
			} catch (error) {
				const failure = error as { code?: string; message?: string };
				skipped.push({
					id,
					code: failure.code ?? "DELETE_FAILED",
					message: failure.message ?? "Unable to delete file",
				});
			}
		}
		return { deletedIds, skipped };
	}

	/** 预览当前后端下的可清理项与本地对账差异。 */
	async previewGc(
		options: { stalePendingHours?: number; includeLocalScan?: boolean } = {},
	): Promise<StorageGcPreview> {
		const activeBackend = this.storage.currentKind();
		const stalePendingHours =
			options.stalePendingHours ??
			STORAGE_RESOURCE_LIMITS.defaultStalePendingHours;
		const includeLocalScan = options.includeLocalScan ?? true;
		const now = new Date();
		const pendingCutoff = new Date(
			now.getTime() - stalePendingHours * 60 * 60 * 1000,
		);

		const [expiredRows, pendingRows, localCompletedRows, allLocalKeys] =
			await Promise.all([
				this.prisma.file.findMany({
					where: {
						storageKind: activeBackend,
						status: "completed",
						pinned: false,
						expiresAt: { lte: now },
					},
					orderBy: { expiresAt: "asc" },
				}),
				this.prisma.file.findMany({
					where: {
						storageKind: activeBackend,
						status: "pending",
						pinned: false,
						createdAt: { lte: pendingCutoff },
					},
					orderBy: { createdAt: "asc" },
				}),
				activeBackend === "local" && includeLocalScan
					? this.prisma.file.findMany({
							where: { storageKind: "local" },
							select: {
								id: true,
								key: true,
								filename: true,
								size: true,
								purpose: true,
								namespace: true,
								status: true,
								pinned: true,
								createdAt: true,
								expiresAt: true,
							},
						})
					: Promise.resolve([]),
				activeBackend === "local" && includeLocalScan
					? (this.storage.getLocalProvider()?.listAllKeys() ??
						Promise.resolve([]))
					: Promise.resolve([]),
			]);

		const expiredFiles = (expiredRows as FileRecordRow[]).map((r) =>
			this.toGcCandidate(r),
		);
		const stalePendingFiles = (pendingRows as FileRecordRow[]).map((r) =>
			this.toGcCandidate(r),
		);

		const dbGhostFiles: StorageGcFileCandidate[] = [];
		const diskOrphanFiles: StorageGcDiskOrphan[] = [];
		const localProvider = this.storage.getLocalProvider();
		const diskScanSupported = localProvider !== null;

		if (activeBackend === "local" && includeLocalScan && localProvider) {
			const diskKeySet = new Set(allLocalKeys.map((k) => k.key));
			const dbKeySet = new Set<string>();
			for (const row of localCompletedRows as FileRecordRow[]) {
				dbKeySet.add(row.key);
				if (
					row.status === "completed" &&
					!row.pinned &&
					!diskKeySet.has(row.key)
				) {
					dbGhostFiles.push(this.toGcCandidate(row));
				}
			}
			for (const diskItem of allLocalKeys) {
				if (diskItem.key.startsWith("releases/")) continue;
				if (!dbKeySet.has(diskItem.key)) {
					diskOrphanFiles.push({
						key: diskItem.key,
						size: diskItem.size,
						modifiedAt: diskItem.modifiedAt.toISOString(),
					});
				}
			}
		}

		const estimatedReclaimableBytes =
			expiredFiles.reduce((sum, f) => sum + f.size, 0) +
			diskOrphanFiles.reduce((sum, f) => sum + f.size, 0);

		return {
			activeBackend,
			diskScanSupported,
			stalePendingHours,
			expiredFiles,
			stalePendingFiles,
			dbGhostFiles,
			diskOrphanFiles,
			estimatedReclaimableBytes,
		};
	}

	/** 执行 GC 清理与本地孤儿对账。 */
	async runGc(request: StorageGcRunRequest): Promise<StorageGcRunResult> {
		const activeBackend = this.storage.currentKind();
		const localProvider = this.storage.getLocalProvider();
		if (
			(request.cleanDbGhosts || request.cleanDiskOrphans) &&
			(activeBackend !== "local" || !localProvider)
		) {
			throw resourceError(
				STORAGE_RESOURCE_ERROR_CODES.GC_DISK_SCAN_UNSUPPORTED,
				"DB ghost and disk orphan reconciliation is only supported on local storage backend",
				400,
			);
		}

		const preview = await this.previewGc({
			stalePendingHours: request.stalePendingHours,
			includeLocalScan: Boolean(
				request.cleanDbGhosts || request.cleanDiskOrphans,
			),
		});

		const result: StorageGcRunResult = {
			activeBackend,
			cleanedExpiredCount: 0,
			cleanedPendingCount: 0,
			cleanedGhostCount: 0,
			cleanedOrphanCount: 0,
			reclaimedBytes: 0,
			skipped: [],
		};

		if (request.cleanExpired) {
			for (const item of preview.expiredFiles) {
				try {
					await this.deleteFile(item.id, { force: false });
					result.cleanedExpiredCount++;
					result.reclaimedBytes += item.size;
				} catch (error) {
					const failure = error as { code?: string; message?: string };
					result.skipped.push({
						idOrKey: item.id,
						code: failure.code ?? "CLEAN_FAILED",
						message: failure.message ?? "Skipped expired file",
					});
				}
			}
		}

		if (request.cleanStalePending) {
			for (const item of preview.stalePendingFiles) {
				try {
					await this.deleteFile(item.id, { force: false });
					result.cleanedPendingCount++;
				} catch (error) {
					const failure = error as { code?: string; message?: string };
					result.skipped.push({
						idOrKey: item.id,
						code: failure.code ?? "CLEAN_FAILED",
						message: failure.message ?? "Skipped pending file",
					});
				}
			}
		}

		if (request.cleanDbGhosts) {
			for (const item of preview.dbGhostFiles) {
				try {
					await this.prisma.$transaction(async (tx) => {
						await tx.storageShare.updateMany({
							where: { fileId: item.id, revokedAt: null, invalidatedAt: null },
							data: {
								invalidatedAt: new Date(),
								invalidReason: "object_missing",
							},
						});
						await tx.file.delete({ where: { id: item.id } });
					});
					result.cleanedGhostCount++;
				} catch (error) {
					const failure = error as { code?: string; message?: string };
					result.skipped.push({
						idOrKey: item.id,
						code: failure.code ?? "CLEAN_FAILED",
						message: failure.message ?? "Skipped ghost record",
					});
				}
			}
		}

		if (request.cleanDiskOrphans && localProvider) {
			const allowKeys = request.orphanKeys
				? new Set(request.orphanKeys)
				: null;
			for (const orphan of preview.diskOrphanFiles) {
				if (allowKeys && !allowKeys.has(orphan.key)) continue;
				try {
					await localProvider.delete(orphan.key);
					result.cleanedOrphanCount++;
					result.reclaimedBytes += orphan.size;
				} catch (error) {
					const failure = error as { code?: string; message?: string };
					result.skipped.push({
						idOrKey: orphan.key,
						code: failure.code ?? "CLEAN_FAILED",
						message: failure.message ?? "Failed to delete orphan file",
					});
				}
			}
		}

		return result;
	}

	/** 汇总当前激活后端上的 Release 发版归档空间占用。 */
	async listReleaseArchives(): Promise<StorageReleaseArchivesSummary> {
		const activeBackend = this.storage.currentKind();
		const rows = await this.prisma.release.findMany({
			orderBy: { createdAt: "desc" },
		});
		const releases = rows.map(parseReleaseRowForStats);
		const latestTarget =
			releases.find(
				(r) =>
					(r.status === ReleaseStatus.UPDATING_CLIENTS ||
						r.status === ReleaseStatus.DONE) &&
					isCatchUpTarget(r),
			) ?? null;
		const active =
			releases.find(
				(r) =>
					r.status === ReleaseStatus.UPDATING_SERVER ||
					r.status === ReleaseStatus.UPDATING_CLIENTS,
			) ?? null;

		const plan = computeReleaseCleanupPlan({
			releases,
			now: new Date(),
			currentServerVersion: VERSION,
			latestTargetVersion: latestTarget?.version ?? null,
			activeReleaseVersion: active?.version ?? null,
			backendKind: activeBackend,
		});
		const cleanableVersions = new Set(
			plan.candidates.map((candidate) => candidate.version),
		);

		const groups: StorageReleaseArchiveGroup[] = [];
		let totalArchiveCount = 0;
		let grandTotalBytes = 0;

		for (const release of releases as ReleaseInfo[]) {
			const platforms: StorageReleaseArchiveGroup["platforms"] = [];
			let versionBytes = 0;

			for (const platform of RELEASE_PLATFORMS) {
				const rawArchive = release.archives[platform] as
					| ReleaseArchiveWithDeltas
					| undefined;
				if (!rawArchive || rawArchive.availability === "cleaned") continue;
				const provider = rawArchive.storage?.provider ?? "local";
				if (provider !== activeBackend) continue;

				const deltas = rawArchive.deltas ?? [];
				const deltaBytes = deltas.reduce((sum, d) => sum + d.size, 0);
				platforms.push({
					platform,
					fileName: rawArchive.fileName,
					size: rawArchive.size,
					deltaCount: deltas.length,
					deltaBytes,
					availability: rawArchive.availability ?? "available",
				});
				versionBytes += rawArchive.size + deltaBytes;
				totalArchiveCount += 1 + deltas.length;
			}

			if (platforms.length > 0) {
				let hardProtectedReason: StorageReleaseArchiveGroup["hardProtectedReason"] =
					null;
				if (release.version === VERSION) {
					hardProtectedReason = "current_server";
				} else if (active && release.version === active.version) {
					hardProtectedReason = "active_release";
				} else if (latestTarget && release.version === latestTarget.version) {
					hardProtectedReason = "latest_client_target";
				}
				const hardProtected = hardProtectedReason !== null;
				groups.push({
					version: release.version,
					status: release.status,
					createdAt: release.createdAt,
					protected: hardProtected || !cleanableVersions.has(release.version),
					hardProtected,
					hardProtectedReason,
					archiveCount: platforms.reduce((s, p) => s + 1 + p.deltaCount, 0),
					totalBytes: versionBytes,
					platforms,
				});
				grandTotalBytes += versionBytes;
			}
		}

		return {
			activeBackend,
			versionCount: groups.length,
			archiveCount: totalArchiveCount,
			totalBytes: grandTotalBytes,
			groups,
		};
	}

	// ── internal helpers ──

	private buildListWhere(
		activeBackend: ActiveStorageBackendKind,
		query: StorageResourceListQuery,
		now: Date,
	): Record<string, unknown> {
		const where: Record<string, unknown> = {
			storageKind: activeBackend,
		};
		if (query.namespace) where.namespace = query.namespace;
		if (query.purpose) where.purpose = query.purpose;
		if (query.status) where.status = query.status;
		if (query.pinned !== undefined) where.pinned = query.pinned;
		if (query.expired === true) {
			where.expiresAt = { lte: now };
		} else if (query.expired === false) {
			where.OR = [{ expiresAt: null }, { expiresAt: { gt: now } }];
		}
		if (query.q) {
			const searchOr = [
				{ filename: { contains: query.q } },
				{ note: { contains: query.q } },
				{ key: { contains: query.q } },
			];
			if (where.OR) {
				where.AND = [{ OR: where.OR }, { OR: searchOr }];
				delete where.OR;
			} else {
				where.OR = searchOr;
			}
		}
		return where;
	}

	private async countActiveSharesByFileIds(
		fileIds: string[],
	): Promise<Map<string, number>> {
		const map = new Map<string, number>();
		if (fileIds.length === 0) return map;
		const rows = await this.prisma.storageShare.findMany({
			where: {
				fileId: { in: fileIds },
				revokedAt: null,
				invalidatedAt: null,
			},
			select: { fileId: true },
		});
		for (const row of rows as Array<{ fileId: string | null }>) {
			if (!row.fileId) continue;
			map.set(row.fileId, (map.get(row.fileId) ?? 0) + 1);
		}
		return map;
	}

	private toResourceItem(
		row: FileRecordRow,
		activeShareCount: number,
		now: Date,
	): StorageResourceItem {
		return {
			id: row.id,
			key: row.key,
			filename: row.filename,
			mimeType: row.mimeType,
			category: classifyStorageMimeCategory(row.mimeType, row.filename),
			size: row.size,
			sha256: row.sha256,
			status: row.status,
			storageKind: row.storageKind,
			purpose: row.purpose,
			namespace: row.namespace || "default",
			tags: parseTagsColumn(row.tags),
			note: row.note ?? null,
			pinned: Boolean(row.pinned),
			jobId: row.jobId,
			clientId: row.clientId,
			expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
			expired: Boolean(row.expiresAt && row.expiresAt.getTime() <= now.getTime()),
			createdAt: row.createdAt.toISOString(),
			updatedAt: (row.updatedAt ?? row.createdAt).toISOString(),
			activeShareCount,
			previewable: isStoragePreviewable(row.filename),
			previewUrl: encodePreviewPath(row.key),
			downloadUrl: encodeDownloadPath(row.key),
		};
	}

	private toGcCandidate(row: FileRecordRow): StorageGcFileCandidate {
		return {
			id: row.id,
			key: row.key,
			filename: row.filename,
			size: row.size,
			purpose: row.purpose,
			namespace: row.namespace || "default",
			createdAt: row.createdAt.toISOString(),
			expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
		};
	}
}
