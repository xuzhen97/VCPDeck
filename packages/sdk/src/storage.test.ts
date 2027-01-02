import { describe, expect, it, vi } from "vitest";
import { createStorageApi } from "./storage.js";

describe("storage API", () => {
	it("构造编码后的稳定下载与预览地址且不发请求", () => {
		const request = vi.fn();
		const storage = createStorageApi({ request } as never);

		expect(storage.downloadUrl("folder/a b.zip")).toBe(
			"/api/storage/download-redirect/folder%2Fa%20b.zip",
		);
		expect(storage.previewUrl("folder/a b.png")).toBe(
			"/api/storage/preview/folder%2Fa%20b.png",
		);
		expect(request).not.toHaveBeenCalled();
	});

	it("使用受控 raw 路径删除对象", async () => {
		const request = vi.fn().mockResolvedValue({ ok: true });
		const storage = createStorageApi({ request } as never);

		await storage.delete("folder/a b.zip");

		expect(request).toHaveBeenCalledWith(
			"DELETE",
			"/api/storage/raw/folder%2Fa%20b.zip",
			undefined,
			undefined,
		);
	});

	it("封装存储资源管理查询、上传、更新、删除与 GC 端点", async () => {
		const request = vi.fn().mockResolvedValue({ ok: true });
		const requestRaw = vi
			.fn()
			.mockResolvedValue({ data: { item: { id: "f1" }, duplicateOf: [] } });
		const storage = createStorageApi({ request, requestRaw } as never);

		await storage.getStats();
		expect(request).toHaveBeenCalledWith(
			"GET",
			"/api/storage/stats",
			undefined,
			undefined,
		);

		await storage.listFiles({
			q: "report",
			namespace: "docs",
			pinned: true,
			page: 2,
			pageSize: 50,
		});
		expect(request).toHaveBeenCalledWith(
			"GET",
			"/api/storage/files?q=report&namespace=docs&pinned=true&page=2&pageSize=50",
			undefined,
			undefined,
		);

		await storage.uploadFile({
			filename: "test.json",
			body: "{}",
			mimeType: "application/json",
			namespace: "docs",
			tags: ["a", "b"],
			pinned: true,
		});
		expect(requestRaw).toHaveBeenCalledWith(
			"POST",
			"/api/storage/files/upload?filename=test.json&namespace=docs&tags=a%2Cb&pinned=true&mimeType=application%2Fjson",
			expect.objectContaining({
				body: "{}",
				headers: {
					"Content-Type": "application/octet-stream",
					"X-File-Mime-Type": "application/json",
				},
			}),
		);

		await storage.deleteFile("f1", { force: true });
		expect(request).toHaveBeenCalledWith(
			"DELETE",
			"/api/storage/files/f1?force=true",
			undefined,
			undefined,
		);

		await storage.previewGc({ stalePendingHours: 48, includeLocalScan: false });
		expect(request).toHaveBeenCalledWith(
			"GET",
			"/api/storage/gc/preview?stalePendingHours=48&includeLocalScan=false",
			undefined,
			undefined,
		);
	});
});
