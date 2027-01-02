import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { STORAGE_RESOURCE_ERROR_CODES } from "@vcpdeck/shared";
import { StorageResourceController } from "./storage-resource.controller.js";

describe("StorageResourceController", () => {
	function makeController() {
		const service = {
			getStats: vi.fn().mockResolvedValue({ activeBackend: "local" }),
			listFiles: vi.fn().mockResolvedValue({
				data: [],
				total: 0,
				page: 1,
				pageSize: 20,
				totalPages: 0,
			}),
			getFile: vi.fn().mockResolvedValue({ id: "f1" }),
			uploadFile: vi.fn().mockResolvedValue({
				item: { id: "f1", filename: "a.txt" },
				duplicateOf: [],
			}),
			updateFile: vi.fn().mockResolvedValue({ id: "f1", pinned: true }),
			batchUpdate: vi.fn().mockResolvedValue({ updatedIds: ["f1"], skipped: [] }),
			deleteFile: vi.fn().mockResolvedValue({
				id: "f1",
				deleted: true,
				invalidatedShares: 0,
			}),
			batchDelete: vi.fn().mockResolvedValue({ deletedIds: ["f1"], skipped: [] }),
			previewGc: vi.fn().mockResolvedValue({ activeBackend: "local" }),
			runGc: vi.fn().mockResolvedValue({ activeBackend: "local" }),
			listReleaseArchives: vi.fn().mockResolvedValue({ versionCount: 0 }),
		};
		return {
			controller: new StorageResourceController(service as never),
			service,
		};
	}

	it("parses query filters and rejects invalid input with 400", async () => {
		const { controller, service } = makeController();
		await controller.listFiles({
			q: "logo",
			namespace: "assets",
			page: "2",
			pageSize: "50",
		});
		expect(service.listFiles).toHaveBeenCalledWith({
			q: "logo",
			namespace: "assets",
			sortBy: "createdAt",
			sortOrder: "desc",
			page: 2,
			pageSize: 50,
		});

		await expect(
			controller.listFiles({ unknownParam: "x" }),
		).rejects.toMatchObject({
			status: 400,
			response: { code: STORAGE_RESOURCE_ERROR_CODES.INVALID_INPUT },
		});
	});

	it("forwards stream upload metadata and query flags", async () => {
		const { controller, service } = makeController();
		const req = Object.assign(Readable.from(["data"]), {
			headers: {
				"content-type": "application/octet-stream",
				"x-file-mime-type": "text/plain",
			},
		});
		await controller.uploadFile(
			req as never,
			"readme.txt",
			"docs",
			"manual",
			"v1,v2",
			"备注",
			"true",
			"3600",
			"",
			undefined,
		);
		expect(service.uploadFile).toHaveBeenCalledWith(req, {
			filename: "readme.txt",
			namespace: "docs",
			purpose: "manual",
			tags: ["v1", "v2"],
			note: "备注",
			pinned: true,
			ttlSeconds: 3600,
			clientId: undefined,
			mimeType: "text/plain",
		});
	});

	it("validates patch, delete force flag, batch-delete, and gc", async () => {
		const { controller, service } = makeController();
		await controller.updateFile("f1", { pinned: true });
		expect(service.updateFile).toHaveBeenCalledWith("f1", { pinned: true });

		await controller.deleteFile("f1", "true");
		expect(service.deleteFile).toHaveBeenCalledWith("f1", { force: true });

		await controller.batchDelete({ ids: ["f1"], force: false });
		expect(service.batchDelete).toHaveBeenCalledWith(["f1"], { force: false });

		await controller.batchUpdate({ ids: ["f1"], pinned: true });
		expect(service.batchUpdate).toHaveBeenCalledWith({
			ids: ["f1"],
			pinned: true,
		});

		await controller.runGc({ cleanExpired: true });
		expect(service.runGc).toHaveBeenCalledWith({ cleanExpired: true });
	});
});
