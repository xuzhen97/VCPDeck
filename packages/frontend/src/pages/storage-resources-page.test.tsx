import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { StorageResourcesPage } from "./storage-resources-page";

function makeItem(id: string, filename: string, activeShareCount = 0) {
	return {
		id,
		key: `k-${id}/${filename}`,
		filename,
		mimeType: "text/markdown",
		category: "document" as const,
		size: 2048,
		sha256: "deadbeef1234",
		status: "completed",
		storageKind: "local",
		purpose: "manual",
		namespace: "docs",
		tags: ["spec"],
		note: "设计文档",
		pinned: false,
		jobId: null,
		clientId: "",
		expiresAt: null,
		expired: false,
		createdAt: "2027-01-01T00:00:00.000Z",
		updatedAt: "2027-01-01T00:00:00.000Z",
		activeShareCount,
		previewable: true,
		previewUrl: `/api/storage/preview/k-${id}%2F${filename}`,
		downloadUrl: `/api/storage/download-redirect/k-${id}%2F${filename}`,
	};
}

function makeSdkMock() {
	return {
		auth: {
			me: vi.fn().mockResolvedValue({
				id: "i1",
				username: "admin",
				displayName: "管理员",
				isAdmin: true,
				disabledAt: null,
				createdAt: "2026-07-26T00:00:00.000Z",
			}),
		},
		storage: {
			getStats: vi.fn().mockResolvedValue({
				activeBackend: "local",
				files: {
					totalCount: 25,
					completedCount: 25,
					pendingCount: 0,
					failedCount: 0,
					expiredCount: 0,
					pinnedCount: 1,
					totalBytes: 51200,
				},
				releases: { versionCount: 2, archiveCount: 4, totalBytes: 8192 },
				combinedBytes: 59392,
				activeShareCount: 2,
				inactiveBackendFileCount: 1,
				byNamespace: [{ key: "docs", count: 25, bytes: 51200 }],
				byPurpose: [{ key: "manual", count: 25, bytes: 51200 }],
				byCategory: [
					{ key: "document", count: 25, bytes: 51200 },
					{ key: "image", count: 0, bytes: 0 },
					{ key: "video", count: 0, bytes: 0 },
					{ key: "audio", count: 0, bytes: 0 },
					{ key: "archive", count: 0, bytes: 0 },
					{ key: "other", count: 0, bytes: 0 },
				],
			}),
			listFiles: vi.fn().mockResolvedValue({
				data: [makeItem("f1", "design.md", 1), makeItem("f2", "notes.md", 0)],
				total: 25,
				page: 1,
				pageSize: 20,
				totalPages: 2,
			}),
			previewUrl: vi.fn(
				(k: string) => `/api/storage/preview/${encodeURIComponent(k)}`,
			),
			downloadUrl: vi.fn(
				(k: string) => `/api/storage/download-redirect/${encodeURIComponent(k)}`,
			),
			updateFile: vi.fn().mockResolvedValue({ id: "f1", pinned: true }),
			batchUpdateFiles: vi
				.fn()
				.mockResolvedValue({ updatedIds: ["f1", "f2"], skipped: [] }),
			deleteFile: vi.fn().mockResolvedValue({
				id: "f1",
				deleted: true,
				invalidatedShares: 1,
			}),
			batchDeleteFiles: vi
				.fn()
				.mockResolvedValue({ deletedIds: ["f1", "f2"], skipped: [] }),
			previewGc: vi.fn().mockResolvedValue({
				activeBackend: "local",
				diskScanSupported: true,
				stalePendingHours: 24,
				expiredFiles: [],
				stalePendingFiles: [],
				dbGhostFiles: [],
				diskOrphanFiles: [
					{
						key: "stray/a.tmp",
						size: 128,
						modifiedAt: "2027-01-01T00:00:00Z",
					},
				],
				estimatedReclaimableBytes: 128,
			}),
			runGc: vi.fn().mockResolvedValue({
				activeBackend: "local",
				cleanedExpiredCount: 0,
				cleanedPendingCount: 0,
				cleanedGhostCount: 0,
				cleanedOrphanCount: 1,
				reclaimedBytes: 128,
				skipped: [],
			}),
			listReleaseArchives: vi.fn().mockResolvedValue({
				activeBackend: "local",
				versionCount: 2,
				archiveCount: 2,
				totalBytes: 8192,
				groups: [
					{
						version: "0.48.1",
						status: "done",
						createdAt: "2027-01-02T00:00:00.000Z",
						protected: true,
						hardProtected: true,
						hardProtectedReason: "current_server",
						archiveCount: 1,
						totalBytes: 4096,
						platforms: [
							{
								platform: "universal",
								fileName: "vcpdeck-0.48.1-universal.zip",
								size: 4096,
								deltaCount: 0,
								deltaBytes: 0,
								availability: "available",
							},
						],
					},
					{
						version: "0.40.0",
						status: "done",
						createdAt: "2026-12-01T00:00:00.000Z",
						protected: false,
						hardProtected: false,
						hardProtectedReason: null,
						archiveCount: 1,
						totalBytes: 4096,
						platforms: [
							{
								platform: "universal",
								fileName: "vcpdeck-0.40.0-universal.zip",
								size: 4096,
								deltaCount: 0,
								deltaBytes: 0,
								availability: "available",
							},
						],
					},
				],
			}),
		},
		storageShares: {
			list: vi.fn().mockResolvedValue({
				data: [
					{
						id: "s1",
						fileId: "f1",
						filename: "design.md",
						mimeType: "text/markdown",
						storageKind: "local",
						status: "active",
						previewable: true,
						fileSize: 2048,
						fileNamespace: "docs",
						fileKey: "k-f1/design.md",
						createdByIdentityId: "i1",
						createdByName: "管理员",
						createdVia: "web",
						createdAt: "2027-01-01T00:00:00.000Z",
						revokedAt: null,
						revokedByIdentityId: null,
						invalidatedAt: null,
						invalidReason: null,
					},
				],
				total: 35,
				page: 1,
				pageSize: 20,
				totalPages: 2,
			}),
			create: vi.fn().mockResolvedValue({
				id: "share-1",
				sharePath: "/api/public/storage-shares/tok",
			}),
			revoke: vi.fn(),
			batchRevoke: vi
				.fn()
				.mockResolvedValue({ revokedIds: ["s1"], skipped: [] }),
			purgeInactive: vi.fn().mockResolvedValue({ purgedCount: 5 }),
		},
		releases: {
			cleanupPreview: vi.fn().mockResolvedValue({
				policy: {
					successfulReleaseCount: 3,
					minimumAgeDays: 30,
					uploadSessionGraceHours: 24,
				},
				candidates: [],
				expiredUploadSessions: { count: 0, bytes: 0 },
				estimatedReclaimableBytes: 0,
			}),
			cleanupRun: vi.fn(),
			cleanupVersions: vi.fn().mockResolvedValue({
				cleanedVersions: ["0.40.0"],
				cleanedItems: 1,
				cleanedBytes: 4096,
				skipped: [],
			}),
		},
	};
}

describe("StorageResourcesPage", () => {
	it("supports select-all, batch lock, pagination size change, share batch revoke/purge, release batch cleanup, and orphan selection", async () => {
		const sdk = makeSdkMock();
		render(
			<MemoryRouter>
				<SdkProvider client={sdk as never}>
					<AuthProvider>
						<StorageResourcesPage />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("design.md")).toBeVisible();
		expect(screen.getByText("另有 1 条记录位于非当前后端")).toBeVisible();

		// 全选本页并批量锁定
		await userEvent.click(
			screen.getByRole("checkbox", { name: "全选本页资源" }),
		);
		await userEvent.click(screen.getByRole("button", { name: "批量锁定" }));
		await waitFor(() =>
			expect(sdk.storage.batchUpdateFiles).toHaveBeenCalledWith({
				ids: ["f1", "f2"],
				pinned: true,
			}),
		);

		// 修改资源库每页条数
		await userEvent.selectOptions(
			screen.getByRole("combobox", { name: "资源库分页每页条数" }),
			"50",
		);
		await waitFor(() =>
			expect(sdk.storage.listFiles).toHaveBeenCalledWith(
				expect.objectContaining({ page: 1, pageSize: 50 }),
				expect.anything(),
			),
		);

		// 公开分享 Tab：全选本页、批量撤销、清理历史失效记录
		await userEvent.click(screen.getByRole("tab", { name: "公开分享" }));
		expect(await screen.findByText(/共 35 条公开分享记录/)).toBeVisible();
		await userEvent.click(
			screen.getByRole("checkbox", { name: "全选本页分享" }),
		);
		await userEvent.click(
			screen.getByRole("button", { name: /批量撤销/ }),
		);
		await waitFor(() =>
			expect(sdk.storageShares.batchRevoke).toHaveBeenCalledWith({
				ids: ["s1"],
			}),
		);

		await userEvent.click(
			screen.getByRole("button", { name: "清理历史失效记录" }),
		);
		await userEvent.click(screen.getByRole("button", { name: "确认清理" }));
		await waitFor(() =>
			expect(sdk.storageShares.purgeInactive).toHaveBeenCalledWith({
				statuses: ["revoked", "invalid"],
			}),
		);

		// 发版归档 Tab：硬保护不可勾选，全选可清理版本并批量清理
		await userEvent.click(screen.getByRole("tab", { name: "发版归档" }));
		expect(await screen.findByText("v0.40.0")).toBeVisible();
		expect(
			screen.getByRole("checkbox", { name: "选择发版 v0.48.1" }),
		).toBeDisabled();
		await userEvent.click(
			screen.getByRole("checkbox", { name: "全选本页可清理版本" }),
		);
		await userEvent.click(
			screen.getByRole("button", { name: /清理选中归档/ }),
		);
		await userEvent.click(
			screen.getByRole("button", { name: "确认清理包体" }),
		);
		await waitFor(() =>
			expect(sdk.releases.cleanupVersions).toHaveBeenCalledWith(["0.40.0"]),
		);

		// GC Tab：精准勾选磁盘孤儿清理
		await userEvent.click(screen.getByRole("tab", { name: "回收与对账" }));
		expect(await screen.findByText("stray/a.tmp")).toBeVisible();
		await userEvent.click(
			screen.getByRole("checkbox", { name: "选择孤儿 stray/a.tmp" }),
		);
		await userEvent.click(
			screen.getByRole("button", { name: /执行清理（含 1 个选中孤儿）/ }),
		);
		await waitFor(() =>
			expect(sdk.storage.runGc).toHaveBeenCalledWith(
				expect.objectContaining({
					cleanDiskOrphans: true,
					orphanKeys: ["stray/a.tmp"],
				}),
			),
		);
	});
});
