import { Readable } from "node:stream";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
	ReleaseStatus,
	STORAGE_RESOURCE_ERROR_CODES,
} from "@vcpdeck/shared";
import { StorageResourceService } from "./storage-resource.service.js";

function makeRow(overrides: Record<string, unknown> = {}) {
	const createdAt = new Date("2027-01-01T00:00:00.000Z");
	return {
		id: "f1",
		key: "k1/photo.png",
		jobId: null,
		clientId: "",
		filename: "photo.png",
		mimeType: "image/png",
		size: 1024,
		sha256: "abc123",
		status: "completed",
		storageKind: "local",
		expiresAt: null,
		createdAt,
		updatedAt: createdAt,
		purpose: "manual",
		namespace: "assets",
		tags: '["hero"]',
		note: "封面图",
		pinned: false,
		...overrides,
	};
}

describe("StorageResourceService", () => {
	let prisma: {
		file: {
			findMany: ReturnType<typeof vi.fn>;
			findUnique: ReturnType<typeof vi.fn>;
			count: ReturnType<typeof vi.fn>;
			create: ReturnType<typeof vi.fn>;
			update: ReturnType<typeof vi.fn>;
			delete: ReturnType<typeof vi.fn>;
		};
		storageShare: {
			findMany: ReturnType<typeof vi.fn>;
			count: ReturnType<typeof vi.fn>;
			updateMany: ReturnType<typeof vi.fn>;
		};
		release: {
			findMany: ReturnType<typeof vi.fn>;
		};
		$transaction: ReturnType<typeof vi.fn>;
	};
	let localProvider: {
		existsKey: ReturnType<typeof vi.fn>;
		listAllKeys: ReturnType<typeof vi.fn>;
		delete: ReturnType<typeof vi.fn>;
	};
	let storage: {
		currentKind: ReturnType<typeof vi.fn>;
		getLocalProvider: ReturnType<typeof vi.fn>;
		uploadStream: ReturnType<typeof vi.fn>;
		delete: ReturnType<typeof vi.fn>;
	};
	let service: StorageResourceService;

	beforeEach(() => {
		prisma = {
			file: {
				findMany: vi.fn().mockResolvedValue([]),
				findUnique: vi.fn().mockResolvedValue(null),
				count: vi.fn().mockResolvedValue(0),
				create: vi.fn(),
				update: vi.fn(),
				delete: vi.fn().mockResolvedValue({}),
			},
			storageShare: {
				findMany: vi.fn().mockResolvedValue([]),
				count: vi.fn().mockResolvedValue(0),
				updateMany: vi.fn().mockResolvedValue({ count: 0 }),
			},
			release: {
				findMany: vi.fn().mockResolvedValue([]),
			},
			$transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
				cb(prisma),
			),
		};
		localProvider = {
			existsKey: vi.fn().mockResolvedValue(true),
			listAllKeys: vi.fn().mockResolvedValue([]),
			delete: vi.fn().mockResolvedValue(undefined),
		};
		storage = {
			currentKind: vi.fn().mockReturnValue("local"),
			getLocalProvider: vi.fn().mockReturnValue(localProvider),
			uploadStream: vi.fn(),
			delete: vi.fn().mockResolvedValue(undefined),
		};
		service = new StorageResourceService(prisma as never, storage as never);
	});

	it("aggregates active backend stats including releases and inactive count", async () => {
		prisma.file.findMany.mockResolvedValue([
			makeRow({ id: "f1", size: 1000, namespace: "assets", pinned: true }),
			makeRow({
				id: "f2",
				filename: "doc.pdf",
				mimeType: "application/pdf",
				size: 500,
				purpose: "job",
				namespace: "default",
				expiresAt: new Date("2020-01-01T00:00:00Z"),
			}),
		]);
		prisma.file.count.mockResolvedValue(3); // inactive backend files
		prisma.storageShare.count.mockResolvedValue(2);

		prisma.release.findMany.mockResolvedValue([
			{
				version: "0.1.0",
				status: ReleaseStatus.DONE,
				scope: "all",
				notes: null,
				errorMessage: null,
				createdByName: null,
				createdVia: null,
				createdAt: new Date("2026-01-01T00:00:00.000Z"),
				updatedAt: new Date("2026-01-01T00:00:00.000Z"),
				archives: JSON.stringify({
					"linux-x64": {
						sha256: "aaa",
						size: 4000,
						fileName: "vcpdeck-0.1.0.tar.gz",
						availability: "available",
						storage: { provider: "local", mode: "direct", key: "rel/0.1.0" },
					},
				}),
			},
		]);

		const stats = await service.getStats();
		expect(stats.activeBackend).toBe("local");
		expect(stats.files).toEqual({
			totalCount: 2,
			completedCount: 2,
			pendingCount: 0,
			failedCount: 0,
			expiredCount: 1,
			pinnedCount: 1,
			totalBytes: 1500,
		});
		expect(stats.releases).toEqual({
			versionCount: 1,
			archiveCount: 1,
			totalBytes: 4000,
		});
		expect(stats.combinedBytes).toBe(5500);
		expect(stats.inactiveBackendFileCount).toBe(3);
		expect(stats.activeShareCount).toBe(2);
	});

	it("streams upload, computes sha256/size, and reports duplicate sha256 ids", async () => {
		storage.uploadStream.mockImplementation(
			async (stream: Readable, meta: { filename: string }) => {
				for await (const _chunk of stream) {
					// consume stream so Transform updates hash & byte meter
				}
				return {
					key: `uuid/${meta.filename}`,
					storageKind: "local",
					createdAt: new Date(),
				};
			},
		);
		prisma.file.create.mockImplementation(
			async ({ data }: { data: Record<string, unknown> }) =>
				makeRow({
					...data,
					createdAt: new Date("2027-01-02T00:00:00.000Z"),
					updatedAt: new Date("2027-01-02T00:00:00.000Z"),
				}),
		);
		prisma.file.findMany.mockResolvedValue([{ id: "existing-dup" }]);

		const res = await service.uploadFile(Readable.from(["hello world"]), {
			filename: "note.md",
			namespace: "docs",
			tags: ["a", "b"],
			note: "测试上传",
			pinned: true,
		});

		expect(res.item.size).toBe(11);
		expect(res.item.sha256).toHaveLength(64);
		expect(res.item.namespace).toBe("docs");
		expect(res.item.tags).toEqual(["a", "b"]);
		expect(res.item.pinned).toBe(true);
		expect(res.duplicateOf).toEqual(["existing-dup"]);
	});

	it("protects pinned files and active-shared files unless forced", async () => {
		prisma.file.findUnique.mockResolvedValueOnce(makeRow({ pinned: true }));
		await expect(service.deleteFile("f1")).rejects.toMatchObject({
			code: STORAGE_RESOURCE_ERROR_CODES.FILE_PINNED,
		});

		prisma.file.findUnique.mockResolvedValue(makeRow({ pinned: false }));
		prisma.storageShare.count.mockResolvedValue(1);
		await expect(service.deleteFile("f1")).rejects.toMatchObject({
			code: STORAGE_RESOURCE_ERROR_CODES.FILE_HAS_ACTIVE_SHARES,
		});

		prisma.storageShare.updateMany.mockResolvedValue({ count: 1 });
		const forced = await service.deleteFile("f1", { force: true });
		expect(forced).toEqual({ id: "f1", deleted: true, invalidatedShares: 1 });
		expect(storage.delete).toHaveBeenCalledWith("k1/photo.png");
		expect(prisma.file.delete).toHaveBeenCalledWith({ where: { id: "f1" } });
	});

	it("previews and runs GC for expired files, db ghosts, and disk orphans while skipping releases/", async () => {
		const expiredRow = makeRow({
			id: "exp-1",
			key: "exp/old.txt",
			size: 200,
			expiresAt: new Date("2026-01-01T00:00:00Z"),
		});
		const ghostRow = makeRow({
			id: "ghost-1",
			key: "ghost/missing.txt",
			size: 300,
		});

		prisma.file.findMany
			.mockResolvedValueOnce([expiredRow]) // expired
			.mockResolvedValueOnce([]) // pending
			.mockResolvedValueOnce([expiredRow, ghostRow]); // localCompletedRows

		localProvider.listAllKeys.mockResolvedValue([
			{ key: "exp/old.txt", size: 200, modifiedAt: new Date() },
			{ key: "orphan/stray.bin", size: 450, modifiedAt: new Date() },
			{ key: "releases/0.1.0/linux-x64.tar.gz", size: 9999, modifiedAt: new Date() },
		]);

		const preview = await service.previewGc();
		expect(preview.expiredFiles).toHaveLength(1);
		expect(preview.dbGhostFiles.map((f) => f.id)).toEqual(["ghost-1"]);
		expect(preview.diskOrphanFiles.map((o) => o.key)).toEqual([
			"orphan/stray.bin",
		]);
		expect(preview.estimatedReclaimableBytes).toBe(650);

		// Setup runGc
		prisma.file.findMany
			.mockResolvedValueOnce([expiredRow])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([expiredRow, ghostRow]);
		prisma.file.findUnique.mockResolvedValue(expiredRow);
		prisma.storageShare.count.mockResolvedValue(0);

		const runResult = await service.runGc({
			cleanExpired: true,
			cleanDbGhosts: true,
			cleanDiskOrphans: true,
		});
		expect(runResult).toMatchObject({
			cleanedExpiredCount: 1,
			cleanedGhostCount: 1,
			cleanedOrphanCount: 1,
			reclaimedBytes: 650,
		});
		expect(localProvider.delete).toHaveBeenCalledWith("orphan/stray.bin");
	});
});
