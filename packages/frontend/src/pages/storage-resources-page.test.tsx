import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { StorageResourcesPage } from "./storage-resources-page";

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
					totalCount: 2,
					completedCount: 2,
					pendingCount: 0,
					failedCount: 0,
					expiredCount: 0,
					pinnedCount: 1,
					totalBytes: 2048,
				},
				releases: { versionCount: 1, archiveCount: 2, totalBytes: 4096 },
				combinedBytes: 6144,
				activeShareCount: 1,
				inactiveBackendFileCount: 1,
				byNamespace: [{ key: "docs", count: 2, bytes: 2048 }],
				byPurpose: [{ key: "manual", count: 2, bytes: 2048 }],
				byCategory: [
					{ key: "document", count: 2, bytes: 2048 },
					{ key: "image", count: 0, bytes: 0 },
					{ key: "video", count: 0, bytes: 0 },
					{ key: "audio", count: 0, bytes: 0 },
					{ key: "archive", count: 0, bytes: 0 },
					{ key: "other", count: 0, bytes: 0 },
				],
			}),
			listFiles: vi.fn().mockResolvedValue({
				data: [
					{
						id: "f1",
						key: "k1/design.md",
						filename: "design.md",
						mimeType: "text/markdown",
						category: "document",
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
						activeShareCount: 1,
						previewable: true,
						previewUrl: "/api/storage/preview/k1%2Fdesign.md",
						downloadUrl: "/api/storage/download-redirect/k1%2Fdesign.md",
					},
				],
				total: 1,
				page: 1,
				pageSize: 20,
				totalPages: 1,
			}),
			previewUrl: vi.fn((k: string) => `/api/storage/preview/${encodeURIComponent(k)}`),
			downloadUrl: vi.fn(
				(k: string) => `/api/storage/download-redirect/${encodeURIComponent(k)}`,
			),
			updateFile: vi.fn().mockResolvedValue({ id: "f1", pinned: true }),
			deleteFile: vi.fn().mockResolvedValue({
				id: "f1",
				deleted: true,
				invalidatedShares: 1,
			}),
			previewGc: vi.fn().mockResolvedValue({
				activeBackend: "local",
				diskScanSupported: true,
				stalePendingHours: 24,
				expiredFiles: [],
				stalePendingFiles: [],
				dbGhostFiles: [],
				diskOrphanFiles: [{ key: "stray/a.tmp", size: 128, modifiedAt: "2027-01-01T00:00:00Z" }],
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
				versionCount: 1,
				archiveCount: 2,
				totalBytes: 4096,
				groups: [],
			}),
		},
		storageShares: {
			list: vi.fn().mockResolvedValue({
				data: [],
				total: 0,
				page: 1,
				pageSize: 50,
				totalPages: 0,
			}),
			create: vi.fn().mockResolvedValue({
				id: "share-1",
				sharePath: "/api/public/storage-shares/tok",
			}),
			revoke: vi.fn(),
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
		},
	};
}

describe("StorageResourcesPage", () => {
	it("renders stats, file list, share creation, and gc tab", async () => {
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
		expect(screen.getByText("6.0 KB")).toBeVisible();
		expect(
			screen.getByText("另有 1 条记录位于非当前后端"),
		).toBeVisible();

		await userEvent.click(screen.getByRole("button", { name: "分享 design.md" }));
		await waitFor(() =>
			expect(sdk.storageShares.create).toHaveBeenCalledWith({ fileId: "f1" }),
		);
		expect(await screen.findByText("公开分享链接已生成")).toBeVisible();
		await userEvent.click(screen.getByRole("button", { name: "完成" }));

		await userEvent.click(screen.getByRole("tab", { name: "回收与对账" }));
		expect(await screen.findByText("stray/a.tmp")).toBeVisible();
		await userEvent.click(screen.getByRole("button", { name: "执行选中清理" }));
		await waitFor(() => expect(sdk.storage.runGc).toHaveBeenCalled());
	});
});
