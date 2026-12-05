import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventsController } from "./events.controller.js";
import { IS_PUBLIC_KEY } from "../auth/public.decorator.js";
import {
	CLIENT_NOT_FOUND,
	INVALID_CLIENT_ANNOTATIONS,
} from "../client/client.service.js";

const TEST_PSK = "test-client-psk";

function makeController() {
	const jobService = {
		createUploadSession: vi.fn(),
		completeUploadSession: vi.fn(),
		findById: vi.fn(),
	} as never;
	const jobLogService = {
		list: vi.fn(),
	} as never;
	const clientService = {
		rename: vi.fn(),
		updateAnnotations: vi.fn(),
		listByStatus: vi.fn(),
		previewRetire: vi.fn(),
		retire: vi.fn(),
		restore: vi.fn(),
		purge: vi.fn(),
		previewPrune: vi.fn(),
		runPrune: vi.fn(),
	} as never;
	const gateway = {
		sendDispatch: vi.fn(),
	} as never;
	const storageService = {
		createExportSession: vi.fn(),
		completeExportUpload: vi.fn(),
		refreshDirectPartUrls: vi.fn(),
		updateUploadProgress: vi.fn(),
	} as never;
	return {
		controller: new EventsController(
			jobService,
			jobLogService,
			clientService,
			gateway,
			storageService,
		),
		jobService: jobService as {
			createUploadSession: ReturnType<typeof vi.fn>;
			completeUploadSession: ReturnType<typeof vi.fn>;
			findById: ReturnType<typeof vi.fn>;
		},
		jobLogService: jobLogService as { list: ReturnType<typeof vi.fn> },
		gateway: gateway as { sendDispatch: ReturnType<typeof vi.fn> },
		storageService: storageService as {
			createExportSession: ReturnType<typeof vi.fn>;
			completeExportUpload: ReturnType<typeof vi.fn>;
			refreshDirectPartUrls: ReturnType<typeof vi.fn>;
			updateUploadProgress: ReturnType<typeof vi.fn>;
		},
		clientService: clientService as {
			rename: ReturnType<typeof vi.fn>;
			updateAnnotations: ReturnType<typeof vi.fn>;
			listByStatus: ReturnType<typeof vi.fn>;
			previewRetire: ReturnType<typeof vi.fn>;
			retire: ReturnType<typeof vi.fn>;
			restore: ReturnType<typeof vi.fn>;
			purge: ReturnType<typeof vi.fn>;
			previewPrune: ReturnType<typeof vi.fn>;
			runPrune: ReturnType<typeof vi.fn>;
		},
	};
}

describe("EventsController upload sessions", () => {
	it("把创建会话请求交给 JobService", async () => {
		const { controller, jobService } = makeController();
		const body = {
			clientId: "client-1",
			rootDir: "D:\\",
			targetPath: "report.txt",
			filename: "report.txt",
			size: 5,
		};
		const actor = { identityId: "identity-1", source: "web" };
		const expected = {
			jobId: "job-1",
			fileId: "file-1",
			status: "waiting_input",
		};
		jobService.createUploadSession.mockResolvedValue(expected);

		await expect(
			controller.createUploadSession(body, actor as never),
		).resolves.toBe(expected);
		expect(jobService.createUploadSession).toHaveBeenCalledWith(body, actor);
	});

	it("完成会话时转发 dispatch 但只返回结果", async () => {
		const { controller, jobService, gateway } = makeController();
		const result = { jobId: "job-1", status: "running", type: "file.import" };
		const dispatch = {
			jobId: "job-1",
			clientId: "client-1",
			type: "file.import",
			payload: {},
		};
		jobService.completeUploadSession.mockResolvedValue({ result, dispatch });

		await expect(controller.completeUploadSession("job-1", {})).resolves.toBe(
			result,
		);
		expect(gateway.sendDispatch).toHaveBeenCalledWith(dispatch);
	});

	it("没有 dispatch 时不发送 Client 消息", async () => {
		const { controller, jobService, gateway } = makeController();
		const result = { jobId: "job-1", status: "pending", type: "file.import" };
		jobService.completeUploadSession.mockResolvedValue({
			result,
			dispatch: null,
		});

		await controller.completeUploadSession("job-1", {});
		expect(gateway.sendDispatch).not.toHaveBeenCalled();
	});

	describe("导出直传会话端点", () => {
		beforeEach(() => {
			vi.stubEnv("VCPDECK_PSK", TEST_PSK);
		});

		afterEach(() => {
			vi.unstubAllEnvs();
		});

		it("创建导出直传会话", async () => {
			const { controller, storageService } = makeController();
			const session = {
				fileId: "aliyun-file",
				uploadId: "up-1",
				partSize: 64,
				parts: [{ partNumber: 1, url: "https://oss.example/p1" }],
			};
			storageService.createExportSession.mockResolvedValue(session);

			await expect(
				controller.createExportSession({ jobId: "j1", size: 100 }),
			).resolves.toBe(session);
			expect(storageService.createExportSession).toHaveBeenCalledWith(
				"j1",
				100,
			);
		});

		it("完成导出直传并返回 key", async () => {
			const { controller, storageService } = makeController();
			storageService.completeExportUpload.mockResolvedValue({
				key: "aliyun-file",
			});

			await expect(
				controller.completeExportSession("j1", { uploadedBytes: 100 }),
			).resolves.toEqual({ key: "aliyun-file" });
			expect(storageService.completeExportUpload).toHaveBeenCalledWith(
				"j1",
				100,
			);
		});

		it("续期分片 URL", async () => {
			const { controller, storageService } = makeController();
			storageService.refreshDirectPartUrls.mockResolvedValue([
				{ partNumber: 2, url: "https://oss.example/p2-new" },
			]);

			await expect(
				controller.refreshPartUrls("j1", { partNumbers: [2] }),
			).resolves.toEqual([
				{ partNumber: 2, url: "https://oss.example/p2-new" },
			]);
			expect(storageService.refreshDirectPartUrls).toHaveBeenCalledWith(
				"j1",
				[2],
			);
		});

		it("上报直传进度", async () => {
			const { controller, storageService } = makeController();
			storageService.updateUploadProgress.mockResolvedValue(undefined);

			await expect(
				controller.updateProgress("j1", { loaded: 64 }),
			).resolves.toBeUndefined();
			expect(storageService.updateUploadProgress).toHaveBeenCalledWith(
				"j1",
				64,
			);
		});

		it.each([
			[
				"createClientExportSession",
				(controller: EventsController, psk?: string) =>
					controller.createClientExportSession(psk, {
						jobId: "j1",
						size: 100,
					}),
			],
			[
				"completeClientExportSession",
				(controller: EventsController, psk?: string) =>
					controller.completeClientExportSession("j1", psk, {
						uploadedBytes: 100,
					}),
			],
			[
				"refreshClientExportPartUrls",
				(controller: EventsController, psk?: string) =>
					controller.refreshClientExportPartUrls("j1", psk, {
						partNumbers: [1],
					}),
			],
		])("%s 缺失 PSK时返回稳定 401", async (_name, call) => {
			const { controller, storageService } = makeController();
			await expect(call(controller)).rejects.toMatchObject({
				status: 401,
				response: {
					code: "CLIENT_AUTH_REQUIRED",
					message: "Client authentication required",
				},
			});
			expect(storageService.createExportSession).not.toHaveBeenCalled();
			expect(storageService.completeExportUpload).not.toHaveBeenCalled();
			expect(storageService.refreshDirectPartUrls).not.toHaveBeenCalled();
		});

		it.each([
			[
				"createClientExportSession",
				(controller: EventsController) =>
					controller.createClientExportSession("wrong-client-psk", {
						jobId: "j1",
						size: 100,
					}),
			],
			[
				"completeClientExportSession",
				(controller: EventsController) =>
					controller.completeClientExportSession("j1", "wrong-client-psk", {
						uploadedBytes: 100,
					}),
			],
			[
				"refreshClientExportPartUrls",
				(controller: EventsController) =>
					controller.refreshClientExportPartUrls("j1", "wrong-client-psk", {
						partNumbers: [1],
					}),
			],
		])("%s 错误 PSK时返回稳定 401", async (_name, call) => {
			const { controller, storageService } = makeController();
			await expect(call(controller)).rejects.toMatchObject({
				status: 401,
				response: {
					code: "CLIENT_AUTH_REQUIRED",
					message: "Client authentication required",
				},
			});
			expect(storageService.createExportSession).not.toHaveBeenCalled();
			expect(storageService.completeExportUpload).not.toHaveBeenCalled();
			expect(storageService.refreshDirectPartUrls).not.toHaveBeenCalled();
		});

		it.each([
			"createClientExportSession",
			"completeClientExportSession",
			"refreshClientExportPartUrls",
		])("%s 标记为 Public", (name) => {
			const method = EventsController.prototype[
				name as keyof EventsController
			] as unknown as object;
			expect(Reflect.getMetadata(IS_PUBLIC_KEY, method)).toBe(true);
		});

		it("旧 SDK export-session 方法保持非 Public", () => {
			expect(
				Reflect.getMetadata(
					IS_PUBLIC_KEY,
					EventsController.prototype.createExportSession,
				),
			).not.toBe(true);
			expect(
				Reflect.getMetadata(
					IS_PUBLIC_KEY,
					EventsController.prototype.completeExportSession,
				),
			).not.toBe(true);
		});

		it("正确 PSK创建 Client export session并复用 StorageService", async () => {
			const { controller, storageService } = makeController();
			const session = {
				fileId: "aliyun-file",
				uploadId: "up-1",
				partSize: 64,
				parts: [{ partNumber: 1, url: "https://oss.example/p1" }],
			};
			storageService.createExportSession.mockResolvedValue(session);

			await expect(
				controller.createClientExportSession(TEST_PSK, {
					jobId: "j1",
					size: 100,
				}),
			).resolves.toBe(session);
			expect(storageService.createExportSession).toHaveBeenCalledWith(
				"j1",
				100,
			);
		});

		it("正确 PSK完成 Client export upload并复用 StorageService", async () => {
			const { controller, storageService } = makeController();
			storageService.completeExportUpload.mockResolvedValue({
				key: "aliyun-file",
			});

			await expect(
				controller.completeClientExportSession("j1", TEST_PSK, {
					uploadedBytes: 100,
				}),
			).resolves.toEqual({ key: "aliyun-file" });
			expect(storageService.completeExportUpload).toHaveBeenCalledWith(
				"j1",
				100,
			);
		});

		it("正确 PSK续期 Client export 分片 URL", async () => {
			const { controller, storageService } = makeController();
			storageService.refreshDirectPartUrls.mockResolvedValue([
				{ partNumber: 2, url: "https://oss.example/p2-new" },
			]);

			await expect(
				controller.refreshClientExportPartUrls("j1", TEST_PSK, {
					partNumbers: [2],
				}),
			).resolves.toEqual([
				{ partNumber: 2, url: "https://oss.example/p2-new" },
			]);
			expect(storageService.refreshDirectPartUrls).toHaveBeenCalledWith(
				"j1",
				[2],
			);
		});

		it.each<[number[]]>([
			[[]],
			[[0]],
			[[-1]],
			[[1.5]],
			[[1, 1]],
		])(
			"Client export 续期拒绝非法分片编号 %j",
			async (partNumbers) => {
				const { controller, storageService } = makeController();
				await expect(
					controller.refreshClientExportPartUrls("j1", TEST_PSK, {
						partNumbers,
					}),
				).rejects.toMatchObject({ status: 400 });
				expect(storageService.refreshDirectPartUrls).not.toHaveBeenCalled();
			},
		);
	});
});

describe("EventsController renameClient", () => {
	it("把改名请求交给 ClientService", async () => {
		const { controller, clientService } = makeController();
		const expected = { clientId: "c1", name: "new-name" };
		clientService.rename.mockResolvedValue(expected);

		await expect(controller.renameClient("c1", "new-name")).resolves.toBe(
			expected,
		);
		expect(clientService.rename).toHaveBeenCalledWith("c1", "new-name");
	});

	it("空名直接拒绝 400", async () => {
		const { controller, clientService } = makeController();

		await expect(controller.renameClient("c1", "  ")).rejects.toMatchObject({
			status: 400,
		});
		expect(clientService.rename).not.toHaveBeenCalled();
	});

	it("服务层冲突错误映射为 409 HttpException", async () => {
		const { controller, clientService } = makeController();
		clientService.rename.mockRejectedValue(
			Object.assign(new Error("already taken"), {
				code: "CLIENT_NAME_TAKEN",
				statusCode: 409,
			}),
		);

		await expect(controller.renameClient("c1", "c2-name")).rejects.toMatchObject({
			status: 409,
			response: { code: "CLIENT_NAME_TAKEN" },
		});
	});
});

describe("EventsController GET jobs/:jobId/logs", () => {
	it("Job 不存在时抛出 NotFound", async () => {
		const { controller, jobService } = makeController();
		jobService.findById.mockResolvedValue(null);

		await expect(controller.listJobLogs("nope")).rejects.toMatchObject({
			status: 404,
		});
	});

	it("按 since/limit/level 透传给服务层", async () => {
		const { controller, jobService, jobLogService } = makeController();
		jobService.findById.mockResolvedValue({ jobId: "j1" });
		jobLogService.list.mockResolvedValue({
			jobId: "j1",
			events: [],
			nextSeq: 5,
		});

		await controller.listJobLogs("j1", "5", "20", "error");

		expect(jobLogService.list).toHaveBeenCalledWith("j1", {
			since: 5,
			limit: 20,
			level: "error",
		});
	});

	it("未传可选参数时只带 jobId 查询", async () => {
		const { controller, jobService, jobLogService } = makeController();
		jobService.findById.mockResolvedValue({ jobId: "j1" });
		jobLogService.list.mockResolvedValue({
			jobId: "j1",
			events: [],
			nextSeq: 0,
		});

		await controller.listJobLogs("j1");

		expect(jobLogService.list).toHaveBeenCalledWith("j1", {});
	});

	it("非法 level 直接 400，不进服务层", async () => {
		const { controller, jobService, jobLogService } = makeController();
		jobService.findById.mockResolvedValue({ jobId: "j1" });

		await expect(controller.listJobLogs("j1", undefined, undefined, "debug"))
			.rejects.toMatchObject({
				status: 400,
				response: { code: "INVALID_JOB_LOG_QUERY" },
			});
		expect(jobLogService.list).not.toHaveBeenCalled();
	});

	it("非法 since/limit 直接 400", async () => {
		const { controller, jobService } = makeController();
		jobService.findById.mockResolvedValue({ jobId: "j1" });

		await expect(controller.listJobLogs("j1", "-1")).rejects.toMatchObject({
			status: 400,
		});
		await expect(controller.listJobLogs("j1", "0", "0")).rejects.toMatchObject({
			status: 400,
		});
	});
});

describe("EventsController 操作者注解", () => {
	it("解析并转发完整注解", async () => {
		const { controller, clientService } = makeController();
		const expected = { clientId: "c1", annotations: {} };
		clientService.updateAnnotations.mockResolvedValue(expected);

		await expect(
			controller.updateClientAnnotations("c1", {
				annotations: {
					publicAddress: { v4: ["1.2.3.4"] },
					notes: "动态 IP",
				},
			}),
		).resolves.toBe(expected);

		expect(clientService.updateAnnotations).toHaveBeenCalledWith("c1", {
			publicAddress: { v4: ["1.2.3.4"], v6: [], host: null },
			notes: "动态 IP",
		});
	});

	it("缺少 annotations 键直接拒绝 400", async () => {
		const { controller, clientService } = makeController();

		await expect(
			controller.updateClientAnnotations("c1", {}),
		).rejects.toMatchObject({
			status: 400,
			response: { code: INVALID_CLIENT_ANNOTATIONS },
		});
		expect(clientService.updateAnnotations).not.toHaveBeenCalled();
	});

	it("非法地址返回 400 且不写库", async () => {
		const { controller, clientService } = makeController();

		await expect(
			controller.updateClientAnnotations("c1", {
				annotations: { publicAddress: { v4: ["999.1.1.1"] } },
			}),
		).rejects.toMatchObject({
			status: 400,
			response: { code: INVALID_CLIENT_ANNOTATIONS },
		});
		expect(clientService.updateAnnotations).not.toHaveBeenCalled();
	});

	it("服务层 404 映射为 HttpException", async () => {
		const { controller, clientService } = makeController();
		clientService.updateAnnotations.mockRejectedValue(
			Object.assign(new Error("missing"), {
				code: CLIENT_NOT_FOUND,
				statusCode: 404,
			}),
		);

		await expect(
			controller.updateClientAnnotations("c1", { annotations: {} }),
		).rejects.toMatchObject({
			status: 404,
			response: { code: CLIENT_NOT_FOUND },
		});
	});
});

describe("EventsController file.* payload 严格校验", () => {
	it("拒绝未知字段与空字节路径并返回 400", async () => {
		const { controller, jobService } = makeController();
		(jobService as unknown as { create: ReturnType<typeof vi.fn> }).create =
			vi.fn();
		const actor = { identityId: "id-1", source: "web" };

		await expect(
			controller.createJob(
				{
					clientId: "c1",
					type: "file.list",
					payload: { rootDir: "/", path: "etc\0passwd" },
				},
				actor as never,
			),
		).rejects.toMatchObject({ status: 400 });

		await expect(
			controller.createJob(
				{
					clientId: "c1",
					type: "file.delete",
					payload: { rootDir: "/", path: "tmp/a", unexpected: true },
				},
				actor as never,
			),
		).rejects.toMatchObject({ status: 400 });
		expect(
			(jobService as unknown as { create: ReturnType<typeof vi.fn> }).create,
		).not.toHaveBeenCalled();
	});
});

describe("EventsController Client 生命周期（ADR-0070）", () => {
	const actor = { identityId: "identity-1", displayName: "op", source: "web" };

	it("listClients 缺省走 online 视图；非法 status 直接 400", async () => {
		const { controller, clientService } = makeController();
		await controller.listClients(undefined);
		expect(clientService.listByStatus).toHaveBeenCalledWith("online");
		await controller.listClients("retired");
		expect(clientService.listByStatus).toHaveBeenLastCalledWith("retired");
		await expect(controller.listClients("ghost")).rejects.toMatchObject({
			response: { code: "INVALID_CLIENT_STATUS" },
			status: 400,
		});
	});

	it("retireClient 解析输入并转发 actor；业务错误映射为 HttpException", async () => {
		const { controller, clientService } = makeController();
		clientService.retire.mockResolvedValue({ clientId: "c1", retiredName: "nas" });
		await expect(
			controller.retireClient(
				"c1",
				{ cleanupResources: true, reason: "机器报废" },
				actor as never,
			),
		).resolves.toEqual({ clientId: "c1", retiredName: "nas" });
		expect(clientService.retire).toHaveBeenCalledWith(
			"c1",
			{ cleanupResources: true, reason: "机器报废" },
			actor,
		);

		clientService.retire.mockRejectedValue(
			Object.assign(new Error("online"), {
				code: "CLIENT_ONLINE",
				statusCode: 409,
			}),
		);
		await expect(
			controller.retireClient("c1", {}, actor as never),
		).rejects.toMatchObject({
			response: { code: "CLIENT_ONLINE" },
			status: 409,
		});
	});

	it("retire / prune 非法输入拒绝为 400 且不触及 service", async () => {
		const { controller, clientService } = makeController();
		await expect(
			controller.retireClient("c1", { cleanupResources: "yes" }, actor as never),
		).rejects.toMatchObject({
			response: { code: "INVALID_CLIENT_LIFECYCLE_INPUT" },
			status: 400,
		});
		await expect(
			controller.pruneRun({ offlineDays: 0 }, actor as never),
		).rejects.toMatchObject({
			response: { code: "INVALID_CLIENT_LIFECYCLE_INPUT" },
		});
		expect(clientService.retire).not.toHaveBeenCalled();
		expect(clientService.runPrune).not.toHaveBeenCalled();
	});

	it("restore / purge / retire-preview 直通转发与错误映射", async () => {
		const { controller, clientService } = makeController();
		clientService.restore.mockResolvedValue({ clientId: "c1" });
		clientService.purge.mockResolvedValue({ removed: true });
		await controller.restoreClient("c1");
		expect(clientService.restore).toHaveBeenCalledWith("c1");
		await controller.purgeClient("c1");
		expect(clientService.purge).toHaveBeenCalledWith("c1");
		await controller.retirePreview("c1");
		expect(clientService.previewRetire).toHaveBeenCalledWith("c1");

		clientService.restore.mockRejectedValue(
			Object.assign(new Error("not retired"), {
				code: "CLIENT_NOT_RETIRED",
				statusCode: 409,
			}),
		);
		await expect(controller.restoreClient("c1")).rejects.toMatchObject({
			response: { code: "CLIENT_NOT_RETIRED" },
			status: 409,
		});
	});

	it("prune preview / run 映射到对应服务", async () => {
		const { controller, clientService } = makeController();
		await controller.prunePreview({ offlineDays: 7 });
		expect(clientService.previewPrune).toHaveBeenCalledWith(7);
		clientService.runPrune.mockResolvedValue({
			retired: [],
			skipped: [],
			failed: [],
		});
		await controller.pruneRun(
			{ offlineDays: 7, cleanupResources: true },
			actor as never,
		);
		expect(clientService.runPrune).toHaveBeenCalledWith(
			{ offlineDays: 7, cleanupResources: true },
			actor,
		);
	});
});
