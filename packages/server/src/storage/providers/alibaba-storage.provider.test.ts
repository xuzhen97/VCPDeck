import { afterEach, describe, expect, it, vi } from "vitest";
import {
	AlibabaStorageProvider,
	ALIBABA_PART_SIZE,
} from "./alibaba-storage.provider.js";

const baseConfig = {
	clientId: "app-id",
	accessToken: "token",
	expiresAt: Date.now() + 3_600_000,
	transferFolder: "VCPDeckTransfers",
};

function openapiOk(body: unknown) {
	return vi.fn().mockResolvedValue(Response.json(body));
}

describe("AlibabaStorageProvider 直传会话", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("刷新 token 后调用持久化回调写回新凭证", async () => {
		const provider = new AlibabaStorageProvider({
			clientId: "app-id",
			accessToken: "old-token",
			refreshToken: "refresh-old",
			expiresAt: Date.now() - 60_000, // 已过期 → 触发刷新
			driveId: "drive-1",
		} as never);
		const persist = vi.fn();
		provider.setTokenPersistence(persist);
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValueOnce(
					Response.json({
						access_token: "new-token",
						refresh_token: "refresh-new",
						expires_in: 3600,
					}),
				)
				.mockResolvedValueOnce(
					Response.json({ url: "https://download.example/x", expire_time: 1 }),
				),
		);

		await provider.getExternalDownloadUrl("file-1");

		expect(persist).toHaveBeenCalledWith({
			accessToken: "new-token",
			refreshToken: "refresh-new",
			expiresAt: expect.any(Number),
		});
	});

	it("未设置持久化回调时刷新不抛错", async () => {
		const provider = new AlibabaStorageProvider({
			clientId: "app-id",
			accessToken: "old-token",
			refreshToken: "refresh-old",
			expiresAt: Date.now() - 60_000,
			driveId: "drive-1",
		} as never);
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValueOnce(
					Response.json({
						access_token: "new-token",
						refresh_token: "refresh-new",
						expires_in: 3600,
					}),
				)
				.mockResolvedValueOnce(
					Response.json({ url: "https://download.example/x", expire_time: 1 }),
				),
		);

		await expect(
			provider.getExternalDownloadUrl("file-1"),
		).resolves.toMatchObject({ url: "https://download.example/x" });
	});

	it("createDirectUpload 按 size 分片并返回各片 URL", async () => {
		const provider = new AlibabaStorageProvider(baseConfig as never);
		const fetcher = vi
			.fn()
			// ensureReady：getDriveInfo
			.mockResolvedValueOnce(Response.json({ default_drive_id: "drive-1" }))
			// ensureFolderPath：列出 VCPDeckTransfers → 空
			.mockResolvedValueOnce(Response.json({ items: [] }))
			// ensureFolderPath：创建文件夹
			.mockResolvedValueOnce(Response.json({ file_id: "folder-1" }))
			// createFileUpload
			.mockResolvedValueOnce(
				Response.json({
					file_id: "file-1",
					upload_id: "upload-1",
					part_info_list: [
						{ part_number: 1, upload_url: "https://oss.example/p1" },
						{ part_number: 2, upload_url: "https://oss.example/p2" },
					],
				}),
			);
		vi.stubGlobal("fetch", fetcher);

		const result = await provider.createDirectUpload(
			ALIBABA_PART_SIZE + 1,
			"big.bin",
		);

		expect(result).toMatchObject({
			fileId: "file-1",
			uploadId: "upload-1",
			partSize: ALIBABA_PART_SIZE,
			parts: [
				{ partNumber: 1, url: "https://oss.example/p1" },
				{ partNumber: 2, url: "https://oss.example/p2" },
			],
		});
	});

	it("createDirectUpload 的 create 响应缺 URL 时调 getUploadUrl 补齐", async () => {
		const provider = new AlibabaStorageProvider(baseConfig as never);
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ default_drive_id: "drive-1" }))
			.mockResolvedValueOnce(Response.json({ items: [] }))
			.mockResolvedValueOnce(Response.json({ file_id: "folder-1" }))
			// create 不带 upload_url
			.mockResolvedValueOnce(
				Response.json({
					file_id: "file-1",
					upload_id: "upload-1",
					part_info_list: [{ part_number: 1 }, { part_number: 2 }],
				}),
			)
			// getUploadUrl 补齐
			.mockResolvedValueOnce(
				Response.json({
					part_info_list: [
						{ part_number: 1, upload_url: "https://oss.example/p1" },
						{ part_number: 2, upload_url: "https://oss.example/p2" },
					],
				}),
			);
		vi.stubGlobal("fetch", fetcher);

		const result = await provider.createDirectUpload(
			ALIBABA_PART_SIZE + 1,
			"big.bin",
		);

		expect(result.parts).toHaveLength(2);
		expect(result.parts[0]?.url).toBe("https://oss.example/p1");
	});

	it("refreshPartUrls 返回续期后的分片 URL", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		vi.stubGlobal(
			"fetch",
			openapiOk({
				part_info_list: [
					{ part_number: 2, upload_url: "https://oss.example/p2-new" },
				],
			}),
		);
		const parts = await provider.refreshPartUrls("file-1", "upload-1", [2]);
		expect(parts).toEqual([{ partNumber: 2, url: "https://oss.example/p2-new" }]);
	});

	it("completeDirectUpload 调 complete 接口", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		const fetcher = openapiOk({});
		vi.stubGlobal("fetch", fetcher);
		await provider.completeDirectUpload("file-1", "upload-1");
		let body: Record<string, unknown> = {};
		try {
			body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
		} catch {
			body = {};
		}
		expect(body).toMatchObject({ file_id: "file-1", upload_id: "upload-1" });
	});

	it("对象不存在时只将明确的 OpenAPI 404 分类为永久缺失", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("missing", { status: 404 })));

		await expect(provider.download("file-missing")).rejects.toMatchObject({
			name: "StorageObjectNotFoundError",
		});
	});

	it("OpenAPI 返回 HTTP 400 NotFound.File 时 download 映射为永久缺失且 delete 幂等通过", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		const body = JSON.stringify({
			code: "NotFound.File",
			message: "The resource file cannot be found. Please check.",
		});
		vi.stubGlobal(
			"fetch",
			vi.fn().mockImplementation(async () => new Response(body, { status: 400 })),
		);

		await expect(provider.download("file-missing-400")).rejects.toMatchObject({
			name: "StorageObjectNotFoundError",
		});
		await expect(provider.delete("file-missing-400")).resolves.toBeUndefined();
	});

	it("OpenAPI delete 返回 HTTP 400 OperationNotSupport（已在回收站）时视为幂等已删除", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		const trashedBody = JSON.stringify({
			code: "OperationNotSupport",
			message:
				"This operation is not supported. file in system recycle bin is not supported",
		});
		const otherOpBody = JSON.stringify({
			code: "OperationNotSupport",
			message: "This operation is not supported for current account",
		});
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValueOnce(new Response(trashedBody, { status: 400 }))
				.mockResolvedValueOnce(new Response(otherOpBody, { status: 400 })),
		);

		await expect(provider.delete("file-in-recycle-bin")).resolves.toBeUndefined();
		await expect(provider.delete("file-other-op-error")).rejects.toThrow(/400/);
	});

	it("授权、参数或临时 OpenAPI 错误不分类为永久缺失，delete 仍向上抛错", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValueOnce(new Response("down", { status: 503 }))
				.mockResolvedValueOnce(
					new Response(
						JSON.stringify({ code: "InvalidParameter.FileId", message: "bad" }),
						{ status: 400 },
					),
				),
		);

		await expect(provider.download("file-temporary-failure")).rejects.not.toMatchObject({
			name: "StorageObjectNotFoundError",
		});
		await expect(provider.delete("bad-id")).rejects.toThrow(/400/);
	});

	it("getExternalDownloadUrl 返回外部 URL", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		vi.stubGlobal(
			"fetch",
			openapiOk({
				url: "https://download.example/x",
				expire_time: 1760000000000,
			}),
		);
		const result = await provider.getExternalDownloadUrl("file-1");
		expect(result).toEqual({
			url: "https://download.example/x",
			expiresAt: 1760000000000,
		});
	});

	it("将阿里云盘过期证书下载域名替换为有效域名并保留签名参数", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		vi.stubGlobal(
			"fetch",
			openapiOk({
				url: "https://dl1-v6.aliyundrive.cloud/object/path?x-oss-signature=test",
				expire_time: 1760000000000,
			}),
		);

		await expect(provider.getExternalDownloadUrl("file-1")).resolves.toEqual({
			url: "https://cn-beijing-data.aliyundrive.net/object/path?x-oss-signature=test",
			expiresAt: 1760000000000,
		});
	});

	it("getDirectDownloadUrl（ADR-0016）委托外部下载 URL", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		vi.stubGlobal(
			"fetch",
			openapiOk({
				url: "https://download.example/y",
				expire_time: 1760000000000,
			}),
		);
		await expect(provider.getDirectDownloadUrl("file-1")).resolves.toEqual({
			url: "https://download.example/y",
			expiresAt: 1760000000000,
		});
	});

	it("expire_time 为 ISO 字符串时解析为毫秒时间戳", async () => {
		const provider = new AlibabaStorageProvider({
			...baseConfig,
			driveId: "drive-1",
		} as never);
		vi.stubGlobal(
			"fetch",
			openapiOk({
				url: "https://download.example/z",
				expire_time: "2026-08-18T12:00:00.000Z",
			}),
		);
		const result = await provider.getExternalDownloadUrl("file-1");
		expect(result.url).toBe("https://download.example/z");
		expect(result.expiresAt).toBe(Date.parse("2026-08-18T12:00:00.000Z"));
	});
});
