import { mkdtemp, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpException } from "@nestjs/common";
import { ReleaseController, releaseZipPath } from "./release.controller.js";
import { ReleaseError } from "./release.service.js";

function mockService() {
	const findByVersion = vi.fn();
	return {
		create: vi.fn(),
		addArchive: vi.fn(),
		list: vi.fn(),
		findByVersion,
		findByVersionWithStorage: findByVersion,
		verifyZipSha256: vi.fn(),
	};
}

function mockRes() {
	return {
		sendFile: vi.fn(),
		redirect: vi.fn(),
		status: vi.fn().mockReturnValue({ json: vi.fn() }),
	};
}

function mockOrchestrator() {
	return { startRelease: vi.fn(), retryClient: vi.fn() };
}

function mockStorage() {
	return {
		getBackendConfig: vi
			.fn()
			.mockResolvedValue({ kind: "local", updatedAt: null }),
		supportsDirectDownload: vi.fn().mockReturnValue(false),
		getDirectDownloadUrl: vi.fn(),
		uploadStream: vi.fn(),
	};
}

/** 捕获 Promise 拒绝并断言 HTTP 错误形态 */
async function catchHttpError(p: Promise<unknown>): Promise<{
	getStatus: () => number;
	getResponse: () => unknown;
}> {
	try {
		await p;
		throw new Error("预期被拒绝，但调用成功了");
	} catch (e) {
		return e as { getStatus: () => number; getResponse: () => unknown };
	}
}

describe("ReleaseController", () => {
	let service: ReturnType<typeof mockService>;
	let orchestrator: ReturnType<typeof mockOrchestrator>;
	let storage: ReturnType<typeof mockStorage>;
	let controller: ReleaseController;
	let dir: string;
	let releasesDir: string;

	beforeEach(async () => {
		service = mockService();
		service.findByVersionWithStorage = service.findByVersion;
		orchestrator = mockOrchestrator();
		orchestrator.startRelease.mockResolvedValue(undefined);
		storage = mockStorage();
		dir = await mkdtemp(join(tmpdir(), "release-ctrl-"));
		releasesDir = join(dir, "releases");
		process.env.VCPDECK_RELEASES_DIR = releasesDir;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		controller = new ReleaseController(
			service as any,
			orchestrator as any,
			storage as any,
		);
	});

	afterEach(async () => {
		vi.useRealTimers();
		delete process.env.VCPDECK_RELEASES_DIR;
		await rm(dir, { recursive: true, force: true });
	});

	describe("retryClient", () => {
		it("委派编排器并返回重试中的结果", async () => {
			orchestrator.retryClient.mockResolvedValue({
				version: "1.2.1",
				clientId: "c1",
			});

			const result = await controller.retryClient("1.2.1", "c1");

			expect(orchestrator.retryClient).toHaveBeenCalledWith("1.2.1", "c1");
			expect(result).toEqual({
				version: "1.2.1",
				clientId: "c1",
				state: "retrying",
			});
		});

		it("永久失败返回 409 与稳定错误码", async () => {
			orchestrator.retryClient.mockRejectedValue(
				new ReleaseError(
					"RELEASE_RETRY_NOT_ALLOWED",
					"客户端 c1 属于永久失败，重试不会成功",
				),
			);

			const err = await controller
				.retryClient("1.2.1", "c1")
				.catch((e: unknown) => e) as HttpException;

			expect(err).toBeInstanceOf(HttpException);
			expect(err.getStatus()).toBe(409);
			expect(err.getResponse()).toMatchObject({
				code: "RELEASE_RETRY_NOT_ALLOWED",
			});
		});

		it("未知版本与未知机器分别返回 404", async () => {
			orchestrator.retryClient.mockRejectedValue(
				new ReleaseError("RELEASE_NOT_FOUND", "release 9.9.9 不存在"),
			);
			const notFound = await controller
				.retryClient("9.9.9", "c1")
				.catch((e: unknown) => e) as HttpException;
			expect(notFound.getStatus()).toBe(404);

			orchestrator.retryClient.mockRejectedValue(
				new ReleaseError("RELEASE_CLIENT_NOT_FOUND", "不存在客户端 c9"),
			);
			const noClient = await controller
				.retryClient("1.2.1", "c9")
				.catch((e: unknown) => e) as HttpException;
			expect(noClient.getStatus()).toBe(404);
		});
	});

	describe("upload", () => {
		const zipBytes = Buffer.from("zip-bytes");
		const fakeReq = (): IncomingMessage =>
			Readable.from([zipBytes]) as unknown as IncomingMessage;

		it("校验通过后落盘并创建 release（无 actor 时操作者为空）", async () => {
			service.verifyZipSha256.mockResolvedValue(true);
			service.findByVersion.mockResolvedValue(null);
			service.create.mockResolvedValue({ version: "1.2.1" });

			const result = await controller.upload(
				fakeReq(),
				"1.2.1",
				"win-x64",
				"a".repeat(64),
			);

			expect(service.verifyZipSha256).toHaveBeenCalledWith(
				expect.stringContaining("vcpdeck-release-upload"),
				"a".repeat(64),
			);
			expect(service.create).toHaveBeenCalledWith({
				version: "1.2.1",
				archives: {
					"win-x64": {
						sha256: "a".repeat(64),
						fileName: "vcpdeck-1.2.1-win-x64.zip",
						size: zipBytes.length,
					},
				},
				createdByName: undefined,
				createdVia: undefined,
			});
			expect(result.release).toEqual({ version: "1.2.1" });
			// 已移动到最终存储路径（按平台命名）
			await expect(
				access(releaseZipPath("1.2.1", "win-x64")),
			).resolves.toBeUndefined();
			// 单平台构件未齐，不触发编排
			expect(orchestrator.startRelease).not.toHaveBeenCalled();
		});

		it("第二个平台上传后补充构件并触发编排", async () => {
			service.verifyZipSha256.mockResolvedValue(true);
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": {
						sha256: "a".repeat(64),
						size: 1,
						fileName: "vcpdeck-1.2.1-win-x64.zip",
					},
				},
			});
			service.addArchive.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": {
						sha256: "a".repeat(64),
						size: 1,
						fileName: "vcpdeck-1.2.1-win-x64.zip",
					},
					"linux-x64": {
						sha256: "b".repeat(64),
						size: 2,
						fileName: "vcpdeck-1.2.1-linux-x64.zip",
					},
				},
			});

			const result = await controller.upload(
				fakeReq(),
				"1.2.1",
				"linux-x64",
				"b".repeat(64),
			);

			expect(service.addArchive).toHaveBeenCalledWith("1.2.1", "linux-x64", {
				sha256: "b".repeat(64),
				fileName: "vcpdeck-1.2.1-linux-x64.zip",
				size: zipBytes.length,
			});
			expect(result.release).toMatchObject({ version: "1.2.1" });
			expect(orchestrator.startRelease).toHaveBeenCalledWith("1.2.1");
		});

		it("sha256 不匹配返回 400 RELEASE_SHA256_MISMATCH", async () => {
			service.verifyZipSha256.mockResolvedValue(false);

			const err = await catchHttpError(
				controller.upload(fakeReq(), "1.2.1", "win-x64", "a".repeat(64)),
			);

			expect(err.getStatus()).toBe(400);
			expect(err.getResponse()).toMatchObject({
				code: "RELEASE_SHA256_MISMATCH",
			});
			expect(service.create).not.toHaveBeenCalled();
		});

		it("版本号格式非法返回 400", async () => {
			const err = await catchHttpError(
				controller.upload(fakeReq(), "not-a-version", "win-x64", "a".repeat(64)),
			);

			expect(err.getStatus()).toBe(400);
			expect(service.create).not.toHaveBeenCalled();
		});

		it("平台参数非法返回 400", async () => {
			const err = await catchHttpError(
				controller.upload(fakeReq(), "1.2.1", "darwin-x64", "a".repeat(64)),
			);

			expect(err.getStatus()).toBe(400);
			expect(service.create).not.toHaveBeenCalled();
		});

		it("版本重复返回 409 RELEASE_DUPLICATE_VERSION", async () => {
			service.verifyZipSha256.mockResolvedValue(true);
			service.findByVersion.mockResolvedValue(null);
			service.create.mockRejectedValue(
				new ReleaseError("RELEASE_DUPLICATE_VERSION", "版本已存在"),
			);

			const err = await catchHttpError(
				controller.upload(fakeReq(), "1.2.1", "win-x64", "a".repeat(64)),
			);

			expect(err.getStatus()).toBe(409);
			expect(err.getResponse()).toMatchObject({
				code: "RELEASE_DUPLICATE_VERSION",
			});
		});

		it("actor 注入时记录操作者", async () => {
			service.verifyZipSha256.mockResolvedValue(true);
			service.findByVersion.mockResolvedValue(null);
			service.create.mockResolvedValue({ version: "1.2.1" });
			const actor = {
				identityId: "i1",
				displayName: "Admin",
				isAdmin: true,
				credentialId: null,
				sessionId: "s1",
				source: "web" as const,
				requestId: "r1",
			};

			await controller.upload(
				fakeReq(),
				"1.2.1",
				"win-x64",
				"a".repeat(64),
				actor,
			);

			expect(service.create).toHaveBeenCalledWith(
				expect.objectContaining({
					createdByName: "Admin",
					createdVia: "web",
				}),
			);
		});

		it("上传时携带 notes 透传到 service.create，超长 notes 返回 400", async () => {
			service.verifyZipSha256.mockResolvedValue(true);
			service.findByVersion.mockResolvedValue(null);
			service.create.mockResolvedValue({ version: "1.2.1" });

			await controller.upload(
				fakeReq(),
				"1.2.1",
				"universal",
				"a".repeat(64),
				undefined,
				"  本次修复存储清理问题  ",
			);

			expect(service.create).toHaveBeenCalledWith(
				expect.objectContaining({
					notes: "本次修复存储清理问题",
				}),
			);

			const err = await catchHttpError(
				controller.upload(
					fakeReq(),
					"1.2.1",
					"universal",
					"a".repeat(64),
					undefined,
					"x".repeat(2001),
				),
			);
			expect(err.getStatus()).toBe(400);
		});

		it("Alibaba 后端在读取 raw body 前拒绝旧上传入口（ADR-0019）", async () => {
			storage.getBackendConfig.mockResolvedValue({
				kind: "alibaba",
				updatedAt: null,
			});
			const req = fakeReq();
			const iterator = vi.spyOn(req, Symbol.asyncIterator);

			const err = await catchHttpError(
				controller.upload(req, "1.2.1", "win-x64", "a".repeat(64)),
			);

			expect(err.getStatus()).toBe(409);
			expect(err.getResponse()).toMatchObject({
				code: "RELEASE_DIRECT_UPLOAD_REQUIRED",
			});
			expect(iterator).not.toHaveBeenCalled();
			expect(service.verifyZipSha256).not.toHaveBeenCalled();
			expect(storage.uploadStream).not.toHaveBeenCalled();
		});
	});

	describe("list", () => {
		it("page/pageSize 解析并做边界收敛", async () => {
			service.list.mockResolvedValue({ data: [], total: 0 });

			await controller.list("0", "999");

			expect(service.list).toHaveBeenCalledWith(1, 100);
		});

		it("缺省参数透传 undefined", async () => {
			service.list.mockResolvedValue({ data: [], total: 0 });

			await controller.list(undefined, undefined);

			expect(service.list).toHaveBeenCalledWith(undefined, undefined);
		});
	});

	describe("download", () => {
		const winArchive = {
			sha256: "a".repeat(64),
			size: 1,
			fileName: "vcpdeck-1.2.1-win-x64.zip",
		};

		it("release 不存在返回 404", async () => {
			service.findByVersion.mockResolvedValue(null);

			const err = await catchHttpError(
				controller.download("9.9.9", mockRes() as never, "win-x64"),
			);

			expect(err.getStatus()).toBe(404);
		});

		it("platform 非法返回 400", async () => {
			const err = await catchHttpError(
				controller.download("1.2.1", mockRes() as never, "darwin-x64"),
			);

			expect(err.getStatus()).toBe(400);
		});

		it("缺少对应平台构件返回 404", async () => {
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: { "win-x64": winArchive },
			});

			const err = await catchHttpError(
				controller.download("1.2.1", mockRes() as never, "linux-x64"),
			);

			expect(err.getStatus()).toBe(404);
		});

		it("deleting archive 返回清理中的稳定冲突错误", async () => {
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": { ...winArchive, availability: "deleting" },
				},
			});
			const res = mockRes();

			const err = await catchHttpError(
				controller.download("1.2.1", res as never, "win-x64"),
			);

			expect(err.getStatus()).toBe(409);
			expect(err.getResponse()).toMatchObject({
				code: "RELEASE_ARCHIVE_CLEANING",
			});
			expect(res.sendFile).not.toHaveBeenCalled();
		});

		it("cleaned archive 返回不可恢复的稳定错误", async () => {
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": {
						...winArchive,
						availability: "cleaned",
						cleanedAt: "2026-08-29T00:00:00.000Z",
						cleanupReason: "retention_policy",
					},
				},
			});
			const res = mockRes();

			const err = await catchHttpError(
				controller.download("1.2.1", res as never, "win-x64"),
			);

			expect(err.getStatus()).toBe(410);
			expect(err.getResponse()).toMatchObject({
				code: "RELEASE_ARCHIVE_CLEANED",
			});
			expect(res.sendFile).not.toHaveBeenCalled();
		});

		it("存在时 sendFile 到对应平台存储路径", async () => {
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: { "win-x64": winArchive },
			});
			const res = mockRes();

			await controller.download("1.2.1", res as never, "win-x64");

			expect(res.sendFile).toHaveBeenCalledWith(
				releaseZipPath("1.2.1", "win-x64"),
				expect.objectContaining({
					headers: expect.objectContaining({
						"content-type": "application/zip",
					}),
				}),
				expect.any(Function),
			);
		});

		it("外部存储构件（mode=direct）302 到临时直链（ADR-0016）", async () => {
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": {
						...winArchive,
						storage: { provider: "alibaba", key: "file-1", mode: "direct" },
					},
				},
			});
			storage.getDirectDownloadUrl.mockResolvedValue({
				url: "https://storage.example/x",
				expiresAt: Date.now() + 900_000,
			});
			const res = mockRes();

			await controller.download("1.2.1", res as never, "win-x64");
			await controller.download("1.2.1", res as never, "win-x64");

			expect(res.redirect).toHaveBeenCalledTimes(2);
			expect(res.redirect).toHaveBeenCalledWith(302, "https://storage.example/x");
			// 短时缓存命中：只换取一次
			expect(storage.getDirectDownloadUrl).toHaveBeenCalledTimes(1);
			expect(res.sendFile).not.toHaveBeenCalled();
		});

		it("直链换取失败且无本地构件时返回 502", async () => {
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": {
						...winArchive,
						storage: { provider: "alibaba", key: "file-1", mode: "direct" },
					},
				},
			});
			storage.getDirectDownloadUrl.mockResolvedValue(null);
			const res = mockRes();

			await controller.download("1.2.1", res as never, "win-x64");

			expect(res.status).toHaveBeenCalledWith(502);
			expect(res.redirect).not.toHaveBeenCalled();
		});

		it("直链换取瞬时失败后重试并成功返回 302", async () => {
			vi.useFakeTimers();
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": {
						...winArchive,
						storage: { provider: "alibaba", key: "file-1", mode: "direct" },
					},
				},
			});
			storage.getDirectDownloadUrl
				.mockRejectedValueOnce(new TypeError("fetch failed"))
				.mockResolvedValueOnce({
					url: "https://storage.example/recovered",
					expiresAt: Date.now() + 900_000,
				});
			const res = mockRes();

			const request = controller.download("1.2.1", res as never, "win-x64");
			await vi.runAllTimersAsync();
			await request;

			expect(storage.getDirectDownloadUrl).toHaveBeenCalledTimes(2);
			expect(res.redirect).toHaveBeenCalledWith(
				302,
				"https://storage.example/recovered",
			);
		});

		it("直链换取连续瞬时失败达到上限后返回安全 502", async () => {
			vi.useFakeTimers();
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": {
						...winArchive,
						storage: { provider: "alibaba", key: "file-1", mode: "direct" },
					},
				},
			});
			storage.getDirectDownloadUrl.mockRejectedValue(new Error("HTTP 502"));
			const res = mockRes();

			const request = controller.download("1.2.1", res as never, "win-x64");
			await vi.runAllTimersAsync();
			await request;

			expect(storage.getDirectDownloadUrl).toHaveBeenCalledTimes(3);
			expect(res.status).toHaveBeenCalledWith(502);
			expect(res.redirect).not.toHaveBeenCalled();
		});

		it("直链换取确定性失败不重试", async () => {
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: {
					"win-x64": {
						...winArchive,
						storage: { provider: "alibaba", key: "file-1", mode: "direct" },
					},
				},
			});
			storage.getDirectDownloadUrl.mockRejectedValue(new Error("HTTP 404"));
			const res = mockRes();

			await controller.download("1.2.1", res as never, "win-x64");

			expect(storage.getDirectDownloadUrl).toHaveBeenCalledTimes(1);
			expect(res.status).toHaveBeenCalledWith(502);
		});

		describe("增量构件下载（fromVersion）", () => {
			const delta = {
				fromVersion: "1.2.0",
				sha256: "d".repeat(64),
				size: 512,
				fileName: "vcpdeck-1.2.1-win-x64-delta-1.2.0.zip",
				providerKey: "delta-object-1",
			};
			const winArchiveWithDelta = { ...winArchive, deltas: [delta] };

			it("direct 模式用 delta 的 Provider key 换取直链，不用 full key", async () => {
				service.findByVersion.mockResolvedValue({
					version: "1.2.1",
					archives: {
						"win-x64": {
							...winArchiveWithDelta,
							storage: {
								provider: "alibaba",
								key: "full-object-1",
								mode: "direct",
							},
						},
					},
				});
				storage.getDirectDownloadUrl.mockResolvedValue({
					url: "https://storage.example/delta",
					expiresAt: Date.now() + 900_000,
				});
				const res = mockRes();

				await controller.download("1.2.1", res as never, "win-x64", "1.2.0");

				expect(storage.getDirectDownloadUrl).toHaveBeenCalledWith(
					"delta-object-1",
				);
				expect(res.redirect).toHaveBeenCalledWith(
					302,
					"https://storage.example/delta",
				);
				expect(res.sendFile).not.toHaveBeenCalled();
			});

			it("local 模式 sendFile 到该基线的增量包路径", async () => {
				service.findByVersion.mockResolvedValue({
					version: "1.2.1",
					archives: { "win-x64": winArchiveWithDelta },
				});
				const res = mockRes();

				await controller.download("1.2.1", res as never, "win-x64", "1.2.0");

				expect(res.sendFile).toHaveBeenCalledWith(
					releaseZipPath("1.2.1", "win-x64", "1.2.0"),
					expect.objectContaining({
						headers: expect.objectContaining({
							"content-type": "application/zip",
						}),
					}),
					expect.any(Function),
				);
			});

			it("不带 fromVersion 时仍用 full 的 key 与 full 路径（旧行为零变化）", async () => {
				service.findByVersion.mockResolvedValue({
					version: "1.2.1",
					archives: {
						"win-x64": {
							...winArchiveWithDelta,
							storage: {
								provider: "alibaba",
								key: "full-object-1",
								mode: "direct",
							},
						},
					},
				});
				storage.getDirectDownloadUrl.mockResolvedValue({
					url: "https://storage.example/full",
					expiresAt: Date.now() + 900_000,
				});
				const res = mockRes();

				await controller.download("1.2.1", res as never, "win-x64");

				expect(storage.getDirectDownloadUrl).toHaveBeenCalledWith(
					"full-object-1",
				);
				expect(res.redirect).toHaveBeenCalledWith(
					302,
					"https://storage.example/full",
				);
			});

			it("fromVersion 无对应 delta 时返回 404 稳定错误码", async () => {
				service.findByVersion.mockResolvedValue({
					version: "1.2.1",
					archives: { "win-x64": winArchiveWithDelta },
				});

				const err = await catchHttpError(
					controller.download("1.2.1", mockRes() as never, "win-x64", "1.1.9"),
				);

				expect(err.getStatus()).toBe(404);
				expect(err.getResponse()).toMatchObject({
					code: "RELEASE_ARCHIVE_MISSING",
				});
			});

			it("fromVersion 非法（含路径注入）返回 400，且不查询 Release", async () => {
				for (const bad of ["latest", "../../etc/passwd", "1.2.0/../1.2.0"]) {
					const err = await catchHttpError(
						controller.download("1.2.1", mockRes() as never, "win-x64", bad),
					);
					expect(err.getStatus()).toBe(400);
				}
				expect(service.findByVersion).not.toHaveBeenCalled();
			});

			it("direct 模式下 delta 缺 Provider key 时明确返回 502，不静默回落 full 包", async () => {
				service.findByVersion.mockResolvedValue({
					version: "1.2.1",
					archives: {
						"win-x64": {
							...winArchive,
							deltas: [{ ...delta, providerKey: undefined }],
							storage: {
								provider: "alibaba",
								key: "full-object-1",
								mode: "direct",
							},
						},
					},
				});
				const res = mockRes();

				await controller.download("1.2.1", res as never, "win-x64", "1.2.0");

				expect(res.status).toHaveBeenCalledWith(502);
				expect(res.redirect).not.toHaveBeenCalled();
				expect(res.sendFile).not.toHaveBeenCalled();
				expect(storage.getDirectDownloadUrl).not.toHaveBeenCalled();
			});
		});
	});

	describe("updatePlan", () => {
		const deltas = [
			{
				fromVersion: "1.2.0",
				sha256: "d".repeat(64),
				size: 512,
				fileName: "vcpdeck-1.2.1-win-x64-delta-1.2.0.zip",
			},
			{
				fromVersion: "1.1.0",
				sha256: "e".repeat(64),
				size: 640,
				fileName: "vcpdeck-1.2.1-win-x64-delta-1.1.0.zip",
			},
		];
		const planArchive = {
			sha256: "a".repeat(64),
			size: 1024,
			fileName: "vcpdeck-1.2.1-win-x64.zip",
			availability: "available",
			deltas,
			protocolVersion: 2,
			expectedFromVersions: ["1.2.0", "1.1.0"],
		};

		function mockPlanArchive(extra: Record<string, unknown> = {}) {
			service.findByVersion.mockResolvedValue({
				version: "1.2.1",
				archives: { "win-x64": { ...planArchive, ...extra } },
			});
		}

		it("launcher 缺省返回 403 LAUNCHER_UPGRADE_REQUIRED", async () => {
			mockPlanArchive();

			const err = await catchHttpError(
				controller.updatePlan("1.2.1", "win-x64"),
			);

			expect(err.getStatus()).toBe(403);
			expect(err.getResponse()).toMatchObject({
				code: "LAUNCHER_UPGRADE_REQUIRED",
			});
		});

		it("launcher=0.23.5（低于能消费计划的最低 Launcher）返回 403", async () => {
			mockPlanArchive();

			const err = await catchHttpError(
				controller.updatePlan("1.2.1", "win-x64", "0.23.5"),
			);

			expect(err.getStatus()).toBe(403);
			expect(err.getResponse()).toMatchObject({
				code: "LAUNCHER_UPGRADE_REQUIRED",
			});
		});

		it("launcher 不是 x.y.z 三段数字时返回 403", async () => {
			mockPlanArchive();

			for (const bad of ["2", "v2.0.0", "2.0", "2.0.0.1", "abc"]) {
				const err = await catchHttpError(
					controller.updatePlan("1.2.1", "win-x64", bad),
				);
				expect(err.getStatus()).toBe(403);
			}
		});

		it("launcher=0.23.6 合法时返回 200 且 candidates 与 deltas 一一对应", async () => {
			mockPlanArchive();

			const result = await controller.updatePlan(
				"1.2.1",
				"win-x64",
				"0.23.6",
			);

			expect(result).toEqual({
				url: "/api/releases/1.2.1/file?platform=win-x64",
				sha256: "a".repeat(64),
				size: 1024,
				candidates: [
					{
						fromVersion: "1.2.0",
						url: "/api/releases/1.2.1/file?platform=win-x64&fromVersion=1.2.0",
						sha256: "d".repeat(64),
						size: 512,
					},
					{
						fromVersion: "1.1.0",
						url: "/api/releases/1.2.1/file?platform=win-x64&fromVersion=1.1.0",
						sha256: "e".repeat(64),
						size: 640,
					},
				],
			});
		});

		it("archive 带 launcherMinVersion=0.24.0 时 launcher=0.23.6 返回 403，0.24.0 通过", async () => {
			mockPlanArchive({ launcherMinVersion: "0.24.0" });

			const denied = await catchHttpError(
				controller.updatePlan("1.2.1", "win-x64", "0.23.6"),
			);
			expect(denied.getStatus()).toBe(403);
			expect(denied.getResponse()).toMatchObject({
				code: "LAUNCHER_UPGRADE_REQUIRED",
			});

			const result = await controller.updatePlan(
				"1.2.1",
				"win-x64",
				"0.24.0",
			);
			expect(result).toMatchObject({ sha256: "a".repeat(64) });
		});

		it("无 deltas 时响应不含 candidates 键", async () => {
			mockPlanArchive({ deltas: [] });

			const result = await controller.updatePlan(
				"1.2.1",
				"win-x64",
				"0.23.6",
			);

			expect(result).not.toHaveProperty("candidates");
			expect(result).toEqual({
				url: "/api/releases/1.2.1/file?platform=win-x64",
				sha256: "a".repeat(64),
				size: 1024,
			});
		});

		it("release 不存在返回 404，platform 非法返回 400", async () => {
			service.findByVersion.mockResolvedValue(null);
			const missing = await catchHttpError(
				controller.updatePlan("9.9.9", "win-x64", "0.23.6"),
			);
			expect(missing.getStatus()).toBe(404);

			mockPlanArchive();
			const badPlatform = await catchHttpError(
				controller.updatePlan("1.2.1", "darwin-x64", "0.23.6"),
			);
			expect(badPlatform.getStatus()).toBe(400);
		});

		it("@Public 响应不泄露 Provider key、storage 或完整 archive", async () => {
			mockPlanArchive({
				storage: { provider: "alibaba", key: "secret-file-id", mode: "direct" },
			});

			const result = await controller.updatePlan(
				"1.2.1",
				"win-x64",
				"0.23.6",
			);

			expect(JSON.stringify(result)).not.toContain("secret-file-id");
			expect(result).not.toHaveProperty("storage");
			expect(result).not.toHaveProperty("archives");
			expect(result).not.toHaveProperty("deltas");
			expect(result).not.toHaveProperty("protocolVersion");
			expect(result).not.toHaveProperty("expectedFromVersions");
		});
	});
});
