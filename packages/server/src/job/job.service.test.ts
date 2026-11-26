import { describe, it, expect, vi } from "vitest";
import type { ActorContext, JobStatus } from "@vcpdeck/shared";
import { JobService } from "./job.service.js";
import { FileEphemeralStoreService } from "./file-ephemeral-store.service.js";
import type { PrismaService } from "../prisma/prisma.service.js";
import type { JobScheduler } from "./job.scheduler.js";
import type { FileService } from "../file/file.service.js";

function mockPrisma(jobs: Array<Record<string, unknown>>) {
	return {
		job: {
			findMany: vi.fn().mockResolvedValue(jobs),
			count: vi.fn().mockResolvedValue(jobs.length),
			findUnique: vi.fn(),
			update: vi.fn(),
			updateMany: vi.fn(),
			create: vi.fn(),
		},
		client: {
			findUnique: vi.fn(),
		},
		frpMapping: {
			findMany: vi.fn(),
			count: vi.fn(),
		},
	} as unknown as PrismaService;
}

function mockScheduler() {
	return {} as unknown as JobScheduler;
}

function mockFileService() {
	return {} as unknown as FileService;
}

function makeService(jobs: Array<Record<string, unknown>>): JobService {
	const storage = {
		getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
	} as never;
	return new JobService(
		mockPrisma(jobs),
		mockScheduler(),
		mockFileService(),
		storage,
	);
}

describe("JobService upload sessions", () => {
	function makeUploadDeps() {
		const prisma = mockPrisma([]) as any;
		prisma.client.findUnique.mockResolvedValue({
			id: "c1",
			online: true,
			capabilities: ["file.write"],
		});
		const scheduler = {
			tryDispatch: vi.fn(),
		} as any;
		const fileService = {
			createPending: vi.fn().mockResolvedValue({
				fileId: "file-1",
				uploadUrl: "/api/storage/upload/key?expires=1&sig=s",
				expiresAt: 1,
			}),
			findById: vi.fn(),
			createDownloadToken: vi.fn(),
		} as any;
		const storage = {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
			createDirectUploadSession: vi.fn(),
			completeDirectUploadSession: vi.fn(),
		} as any;
		return {
			prisma,
			scheduler,
			fileService,
			storage,
			service: new JobService(prisma, scheduler, fileService, storage),
		};
	}

	const actor: ActorContext = {
		identityId: "identity-1",
		displayName: "测试用户",
		isAdmin: false,
		credentialId: null,
		sessionId: "session-1",
		source: "web",
		requestId: "request-1",
	};

	it("创建 waiting_input 会话且不提前派发", async () => {
		const { prisma, scheduler, fileService, service } = makeUploadDeps();

		const result = await service.createUploadSession(
			{
				clientId: "c1",
				rootDir: "D:\\",
				targetPath: "uploads/a.txt",
				filename: "a.txt",
				size: 5,
				mimeType: "text/plain",
				overwrite: false,
			},
			actor,
		);

		expect(fileService.createPending).toHaveBeenCalledWith(
			expect.any(String),
			"c1",
			expect.objectContaining({
				filename: "a.txt",
				size: 5,
				mimeType: "text/plain",
			}),
		);
		expect(prisma.job.create).toHaveBeenCalledWith({
			data: expect.objectContaining({
				type: "file.import",
				status: "waiting_input",
				payload: JSON.stringify({
					rootDir: "D:\\",
					targetPath: "uploads/a.txt",
					fileId: "file-1",
					overwrite: false,
					storageKind: "local",
				}),
			}),
		});
		expect(scheduler.tryDispatch).not.toHaveBeenCalled();
		expect(result).toMatchObject({
			fileId: "file-1",
			status: "waiting_input",
			upload: { url: "/api/storage/upload/key?expires=1&sig=s" },
		});
	});

	it("未完成 File 时不激活 waiting_input Job", async () => {
		const { prisma, fileService, service } = makeUploadDeps();
		prisma.job.findUnique.mockResolvedValue({
			id: "job-1",
			clientId: "c1",
			type: "file.import",
			status: "waiting_input",
			payload: JSON.stringify({
				rootDir: "D:\\",
				targetPath: "a.txt",
				fileId: "file-1",
			}),
		});
		fileService.findById.mockResolvedValue({ id: "file-1", status: "pending" });

		await expect(service.completeUploadSession("job-1")).rejects.toMatchObject({
			code: "FILE_NOT_READY",
		});
		expect(prisma.job.update).not.toHaveBeenCalled();
	});

	it("完成上传后补全 payload、转 pending 并返回 dispatch", async () => {
		const { prisma, scheduler, fileService, service } = makeUploadDeps();
		prisma.job.findUnique.mockResolvedValue({
			id: "job-1",
			clientId: "c1",
			type: "file.import",
			status: "waiting_input",
			payload: JSON.stringify({
				rootDir: "D:\\",
				targetPath: "a.txt",
				fileId: "file-1",
				overwrite: true,
			}),
		});
		fileService.findById.mockResolvedValue({
			id: "file-1",
			status: "completed",
			key: "storage-key",
			size: 5,
			sha256: "sha",
		});
		fileService.createDownloadToken.mockResolvedValue({
			downloadUrl: "/api/storage/download/storage-key?expires=0&sig=x",
			size: 5,
			sha256: "sha",
		});
		const dispatch = {
			jobId: "job-1",
			clientId: "c1",
			type: "file.import",
			payload: {},
		};
		scheduler.tryDispatch.mockResolvedValue(dispatch);

		const result = await service.completeUploadSession("job-1");

		expect(prisma.job.update).toHaveBeenCalledWith({
			where: { id: "job-1" },
			data: expect.objectContaining({
				status: "pending",
				payload: expect.stringContaining("downloadRef"),
				progress: JSON.stringify({ loaded: 0, total: 5 }),
			}),
		});
		expect(result).toMatchObject({
			result: { jobId: "job-1", status: "running", type: "file.import" },
			dispatch,
		});
	});

	it("重复完成已激活会话时不重复派发", async () => {
		const { prisma, scheduler, service } = makeUploadDeps();
		prisma.job.findUnique.mockResolvedValue({
			id: "job-1",
			clientId: "c1",
			type: "file.import",
			status: "running",
			payload: "{}",
		});

		await expect(service.completeUploadSession("job-1")).resolves.toEqual({
			result: { jobId: "job-1", status: "running", type: "file.import" },
			dispatch: null,
		});
		expect(scheduler.tryDispatch).not.toHaveBeenCalled();
	});
});

describe("JobService.updateProgress()", () => {
	it("写入序列化进度", async () => {
		const prisma = mockPrisma([]);
		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);

		await svc.updateProgress("job-1", 65536, 158601385);

		expect(prisma.job.update).toHaveBeenCalledWith({
			where: { id: "job-1" },
			data: {
				progress: JSON.stringify({ loaded: 65536, total: 158601385 }),
			},
		});
	});
});

describe("JobService.list() 进度透出", () => {
	it("toJobInfo 解析 progress JSON，无效时返回 null", async () => {
		const svc = makeService([
			{
				id: "j1",
				clientId: "c1",
				client: { hostname: "machine-1" },
				type: "file.export",
				status: "running",
				payload: "{}",
				result: null,
				progress: JSON.stringify({ loaded: 66, total: 158 }),
				timeout: 40_000,
				errorCode: null,
				errorMessage: null,
				createdAt: new Date(),
				startedAt: null,
				finishedAt: null,
				createdByIdentityId: "i1",
				createdByName: "测试",
				createdVia: "web",
			},
		]);

		const page = await svc.list({ page: 1, pageSize: 20 });
		expect(page.data[0]?.progress).toEqual({ loaded: 66, total: 158 });
		expect(page.data[0]?.timeout).toBe(40_000);

		const svcBad = makeService([
			{
				id: "j2",
				clientId: "c1",
				client: { hostname: "machine-1" },
				type: "exec",
				status: "done",
				payload: "{}",
				result: null,
				progress: "not-json",
				timeout: null,
				errorCode: null,
				errorMessage: null,
				createdAt: new Date(),
				startedAt: null,
				finishedAt: null,
				createdByIdentityId: null,
				createdByName: null,
				createdVia: null,
			},
		]);
		const pageBad = await svcBad.list({ page: 1, pageSize: 20 });
		expect(pageBad.data[0]?.progress).toBeNull();
	});
});

describe("JobService.list()", () => {
	it("returns PaginatedResult with default page/pageSize", async () => {
		const svc = makeService([
			{
				id: "j1",
				clientId: "c1",
				client: { hostname: "machine-1" },
				type: "exec",
				status: "done",
				payload: "{}",
				result: null,
				errorCode: null,
				errorMessage: null,
				createdAt: new Date(),
				startedAt: null,
				finishedAt: null,
				createdByIdentityId: "i1",
				createdByName: "测试",
				createdVia: "web",
			},
		]);

		const result = await svc.list();

		expect(result.data).toHaveLength(1);
		expect(result.total).toBe(1);
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
		expect(result.totalPages).toBe(1);
	});

	it("passes skip/take from page and pageSize", async () => {
		const prisma = {
			job: {
				findMany: vi.fn().mockResolvedValue([]),
				count: vi.fn().mockResolvedValue(50),
				findUnique: vi.fn(),
				update: vi.fn(),
				updateMany: vi.fn(),
				create: vi.fn(),
			},
			client: { findUnique: vi.fn() },
			frpMapping: { findMany: vi.fn(), count: vi.fn() },
		} as unknown as PrismaService;

		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);
		await svc.list({ page: 3, pageSize: 10 });

		expect(prisma.job.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ skip: 20, take: 10 }),
		);
	});

	it("filters by clientId", async () => {
		const prisma = {
			job: {
				findMany: vi.fn().mockResolvedValue([]),
				count: vi.fn().mockResolvedValue(0),
				findUnique: vi.fn(),
				update: vi.fn(),
				updateMany: vi.fn(),
				create: vi.fn(),
			},
			client: { findUnique: vi.fn() },
			frpMapping: { findMany: vi.fn(), count: vi.fn() },
		} as unknown as PrismaService;

		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);
		await svc.list({ clientId: "c1" });

		// ADR-0041:Agent 类型恒被排除,过滤条件需同时携带 clientId 与排除项。
		expect(prisma.job.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { clientId: "c1", type: { notIn: ["agent.session", "agent.run"] } } }),
		);
		expect(prisma.job.count).toHaveBeenCalledWith(
			expect.objectContaining({ where: { clientId: "c1", type: { notIn: ["agent.session", "agent.run"] } } }),
		);
	});

	it("filters by status", async () => {
		const prisma = {
			job: {
				findMany: vi.fn().mockResolvedValue([]),
				count: vi.fn().mockResolvedValue(0),
				findUnique: vi.fn(),
				update: vi.fn(),
				updateMany: vi.fn(),
				create: vi.fn(),
			},
			client: { findUnique: vi.fn() },
			frpMapping: { findMany: vi.fn(), count: vi.fn() },
		} as unknown as PrismaService;

		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);
		await svc.list({ status: "running" as JobStatus });

		expect(prisma.job.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { status: "running", type: { notIn: ["agent.session", "agent.run"] } } }),
		);
	});

	it("filters active statuses before pagination", async () => {
		const prisma = {
			job: {
				findMany: vi.fn().mockResolvedValue([]),
				count: vi.fn().mockResolvedValue(0),
				findUnique: vi.fn(),
				update: vi.fn(),
				updateMany: vi.fn(),
				create: vi.fn(),
			},
			client: { findUnique: vi.fn() },
			frpMapping: { findMany: vi.fn(), count: vi.fn() },
		} as unknown as PrismaService;
		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);

		await svc.list({ status: "active" });

		const where = {
			status: { in: ["pending", "running", "waiting_input"] },
			type: {
				notIn: [
					"agent.session",
					"agent.run",
					"file.roots",
					"file.list",
					"file.stat",
					"file.readText",
					"file.readRange",
					"frp.list",
				],
			},
		};
		expect(prisma.job.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where }),
		);
		expect(prisma.job.count).toHaveBeenCalledWith({ where });
	});

	it("clamps pageSize to max 100", async () => {
		const prisma = {
			job: {
				findMany: vi.fn().mockResolvedValue([]),
				count: vi.fn().mockResolvedValue(0),
				findUnique: vi.fn(),
				update: vi.fn(),
				updateMany: vi.fn(),
				create: vi.fn(),
			},
			client: { findUnique: vi.fn() },
			frpMapping: { findMany: vi.fn(), count: vi.fn() },
		} as unknown as PrismaService;

		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);
		await svc.list({ pageSize: 999 });
		expect(prisma.job.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ take: 100 }),
		);

		await svc.list({ pageSize: 0 });
		expect(prisma.job.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ take: 1 }),
		);
	});

	it("computes totalPages correctly", async () => {
		const prisma = {
			job: {
				findMany: vi.fn().mockResolvedValue([]),
				count: vi.fn().mockResolvedValue(25),
				findUnique: vi.fn(),
				update: vi.fn(),
				updateMany: vi.fn(),
				create: vi.fn(),
			},
			client: { findUnique: vi.fn() },
			frpMapping: { findMany: vi.fn(), count: vi.fn() },
		} as unknown as PrismaService;

		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);
		const result = await svc.list({ pageSize: 10 });
		expect(result.totalPages).toBe(3);
	});

	it("applies multiple filters together", async () => {
		const prisma = {
			job: {
				findMany: vi.fn().mockResolvedValue([]),
				count: vi.fn().mockResolvedValue(0),
				findUnique: vi.fn(),
				update: vi.fn(),
				updateMany: vi.fn(),
				create: vi.fn(),
			},
			client: { findUnique: vi.fn() },
			frpMapping: { findMany: vi.fn(), count: vi.fn() },
		} as unknown as PrismaService;

		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);
		await svc.list({
			clientId: "c1",
			status: "done" as JobStatus,
			page: 2,
			pageSize: 5,
		});

		expect(prisma.job.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					clientId: "c1",
					status: "done",
					type: { notIn: ["agent.session", "agent.run"] },
				},
				skip: 5,
				take: 5,
			}),
		);
	});
});

function jobRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "reconcile-1",
		clientId: "c1",
		type: "frp.reconcile",
		status: "done",
		payload: JSON.stringify({
			connectionGeneration: "conn-1",
			expectedRuntimeGeneration: 4,
			attempt: 1,
			timeoutSeconds: 30,
			frpsInfo: { serverAddr: "frps.example.com", serverPort: 7000, authToken: "SUPER_SECRET" },
			mappings: [{ mappingId: "fm_1", name: "tcp-one" }, { mappingId: "fm_2", name: "tcp-two" }],
			preservedMappings: [{ mappingId: "fm_orphan", name: "orphan-9999" }],
		}),
		result: null,
		progress: null,
		timeout: 30,
		errorCode: null,
		errorMessage: null,
		createdAt: new Date("2026-08-30T00:00:00.000Z"),
		startedAt: new Date("2026-08-30T00:00:00.000Z"),
		finishedAt: new Date("2026-08-30T00:00:30.000Z"),
		createdByIdentityId: null,
		createdByName: null,
		createdVia: "system:frp-reconcile",
		client: { hostname: "host", name: "host" },
		...overrides,
	} as Record<string, unknown>;
}

describe("JobService 安全 payload 投影", () => {
	it("frp.reconcile Job 对 REST 隐藏 frpsInfo 和 preserved mapping 正文", async () => {
		const prisma = mockPrisma([jobRow()]) as any;
		prisma.job.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
			jobRow({ id: where.id }),
		);
		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);

		const job = await svc.findById("reconcile-1");

		expect(job?.payload).toEqual({
			attempt: 1,
			mappingCount: 2,
			connectionGeneration: "conn-1",
			expectedRuntimeGeneration: 4,
		});
		expect(JSON.stringify(job)).not.toContain("SUPER_SECRET");
		expect(JSON.stringify(job)).not.toContain("fm_orphan");
	});

	it("frp.create Job 公开 payload 时移除 frpsInfo.authToken", async () => {
		const row = jobRow({
			id: "create-1",
			type: "frp.create",
			payload: JSON.stringify({
				mappingId: "fm_1",
				name: "tcp-1919",
				frpsInfo: { serverAddr: "frps.example.com", serverPort: 7000, authToken: "TOP_SECRET" },
			}),
		});
		const prisma = mockPrisma([row]) as any;
		prisma.job.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
			jobRow({ id: where.id, type: "frp.create" }) as never,
		);
		const svc = new JobService(prisma, mockScheduler(), mockFileService(), {
			getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }),
		} as never);

		// list 路径同样经过 toJobInfo
		const page = await svc.list({ clientId: "c1", page: 1, pageSize: 20 });
		const info = page.data[0] as { payload: Record<string, unknown> };
		const frpsInfo = info.payload.frpsInfo as Record<string, unknown> | undefined;
		expect(frpsInfo).toEqual({ serverAddr: "frps.example.com", serverPort: 7000 });
		expect(JSON.stringify(page)).not.toContain("TOP_SECRET");
	});
});

describe("JobService failOrphaned", () => {
	function makeOrphanDeps(job: Record<string, unknown> | null) {
		const prisma = mockPrisma([]) as any;
		prisma.job.findUnique.mockResolvedValue(job);
		prisma.job.update.mockResolvedValue({ ...(job ?? {}), status: "error" });
		const scheduler = { onFinished: vi.fn().mockResolvedValue(null) } as any;
		const storage = { getBackendConfig: vi.fn() } as never;
		const service = new JobService(prisma, scheduler, mockFileService(), storage);
		return { service, prisma, scheduler };
	}

	it("客户端确认不再持有该 Job 时按 error 收尾，并推进该 Client 的队列", async () => {
		const { service, prisma, scheduler } = makeOrphanDeps({
			id: "j1",
			clientId: "c1",
			status: "running",
			type: "exec",
		});
		scheduler.onFinished.mockResolvedValue({
			jobId: "next",
			clientId: "c1",
			type: "exec",
			payload: {},
		});

		const next = await service.failOrphaned("j1", "Job not found");

		expect(prisma.job.update).toHaveBeenCalledWith({
			where: { id: "j1" },
			data: expect.objectContaining({
				status: "error",
				errorCode: "JOB_ORPHANED",
				errorMessage: "Job not found",
			}),
		});
		expect(scheduler.onFinished).toHaveBeenCalledWith("c1");
		expect(next).toMatchObject({ jobId: "next" });
	});

	it("disconnected 也属于可收尾态（Client 换代后留下的孤儿）", async () => {
		const { service, prisma, scheduler } = makeOrphanDeps({
			id: "j3",
			clientId: "c1",
			status: "disconnected",
			type: "exec",
		});

		await service.failOrphaned("j3", "Job not found");

		expect(prisma.job.update).toHaveBeenCalled();
		expect(scheduler.onFinished).toHaveBeenCalledWith("c1");
	});

	it("已是终态的 Job 不被覆盖", async () => {
		const { service, prisma, scheduler } = makeOrphanDeps({
			id: "j2",
			clientId: "c1",
			status: "done",
			type: "exec",
		});

		expect(await service.failOrphaned("j2", "Job not found")).toBeNull();
		expect(prisma.job.update).not.toHaveBeenCalled();
		expect(scheduler.onFinished).not.toHaveBeenCalled();
	});
});

describe("JobService.create() 退役类型守卫", () => {
	const actor: ActorContext = {
		identityId: "identity-1",
		displayName: "测试用户",
		isAdmin: false,
		credentialId: null,
		sessionId: "session-1",
		source: "web",
		requestId: "request-1",
	};

	it("拒绝新建已退役的 Agent Job 类型，不落库也不派发", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.client.findUnique.mockResolvedValue({
			id: "c1",
			online: true,
			capabilities: ["exec"],
		});
		const scheduler = { tryDispatch: vi.fn() } as any;
		const service = new JobService(
			prisma,
			scheduler,
			mockFileService(),
			{ getBackendConfig: vi.fn() } as never,
		);

		for (const type of ["agent.session", "agent.run"]) {
			await expect(
				service.create({ clientId: "c1", type, payload: {} }, actor),
			).rejects.toMatchObject({ code: "INVALID_JOB_TYPE" });
		}
		expect(prisma.job.create).not.toHaveBeenCalled();
		expect(scheduler.tryDispatch).not.toHaveBeenCalled();
	});

	it("基础 Job 类型仍可创建", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.client.findUnique.mockResolvedValue({
			id: "c1",
			online: true,
			capabilities: ["exec"],
		});
		prisma.job.create.mockResolvedValue({ id: "j1" });
		const scheduler = { tryDispatch: vi.fn().mockResolvedValue(null) } as any;
		const service = new JobService(
			prisma,
			scheduler,
			mockFileService(),
			{ getBackendConfig: vi.fn() } as never,
		);

		const created = await service.create(
			{ clientId: "c1", type: "exec", payload: { command: "echo hi" } },
			actor,
		);
		expect(created.result.jobId).toBeTruthy();
		expect(prisma.job.create).toHaveBeenCalledTimes(1);
	});
});

describe("JobService 事件链采集点（ADR-0054）", () => {
	const actor: ActorContext = {
		identityId: "identity-1",
		displayName: "测试用户",
		isAdmin: false,
		credentialId: null,
		sessionId: "session-1",
		source: "web",
		requestId: "request-1",
	};

	function makeLog() {
		return { record: vi.fn(async (_input: unknown) => {}) };
	}

	function makeService(
		prisma: any,
		scheduler: any,
		jobLog: ReturnType<typeof makeLog>,
	): JobService {
		return new JobService(
			prisma,
			scheduler,
			mockFileService(),
			{ getBackendConfig: vi.fn() } as never,
			// 不存在的 spool 目录：spoolBytes 走 ENOENT 分支返回 0
			"C:\\__vcpdeck_no_spool__",
			jobLog as never,
		);
	}

	it("markDone 记录 settled：错误级别、耗时与输出字节", async () => {
		const prisma = mockPrisma([]) as any;
		const createdAt = new Date("2026-10-17T14:00:00.000Z");
		const finishedAt = new Date("2026-10-17T14:00:02.500Z");
		prisma.job.update.mockResolvedValue({
			id: "j1",
			clientId: "c1",
			createdAt,
			finishedAt,
		});
		const jobLog = makeLog();
		const service = makeService(
			prisma,
			{ onFinished: vi.fn().mockResolvedValue(null) },
			jobLog,
		);

		await service.markDone("j1", "exec", {
			exitCode: 2,
			errorCode: "EXEC_FAILED",
			errorMessage: "boom",
			stdout: "out",
			stderr: "err",
		});

		expect(jobLog.record).toHaveBeenCalledWith(
			expect.objectContaining({
				jobId: "j1",
				event: "settled",
				source: "server",
				level: "error",
				code: "EXEC_FAILED",
				message: "boom",
				data: expect.objectContaining({
					status: "error",
					durationMs: 2500,
					exitCode: 2,
					errorCode: "EXEC_FAILED",
					stdoutBytes: 3,
					stderrBytes: 3,
					spoolBytes: 0,
				}),
			}),
		);
	});

	it("cancel 把操作者写进 cancel_requested（此前 actor 被丢弃）", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.job.findUnique.mockResolvedValue({
			id: "j1",
			clientId: "c1",
			type: "exec",
			status: "running",
		});
		const jobLog = makeLog();
		const service = makeService(prisma, {}, jobLog);

		const result = await service.cancel("j1", actor);

		expect(result).toEqual({
			cancelled: false,
			needsDispatch: true,
			clientId: "c1",
		});
		expect(jobLog.record).toHaveBeenCalledWith(
			expect.objectContaining({
				jobId: "j1",
				event: "cancel_requested",
				data: {
					actor: "测试用户",
					via: "web",
					fromStatus: "running",
					requestId: "request-1",
				},
			}),
		);
	});

	it("markCancelled 记录 cancel_confirmed", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.job.update.mockResolvedValue({
			id: "j1",
			clientId: "c1",
			createdAt: new Date(Date.now() - 100),
			finishedAt: new Date(),
		});
		const jobLog = makeLog();
		const service = makeService(
			prisma,
			{ onFinished: vi.fn().mockResolvedValue(null) },
			jobLog,
		);

		await service.markCancelled("j1");

		expect(jobLog.record).toHaveBeenCalledWith(
			expect.objectContaining({
				jobId: "j1",
				event: "cancel_confirmed",
				source: "server",
			}),
		);
	});

	it("markDisconnected 逐 Job 记录 client_offline", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.job.findMany.mockResolvedValue([{ id: "j1", status: "running" }]);
		prisma.job.updateMany.mockResolvedValue({ count: 1 });
		const jobLog = makeLog();
		const service = makeService(prisma, {}, jobLog);

		await service.markDisconnected("c1");

		expect(jobLog.record).toHaveBeenCalledWith(
			expect.objectContaining({
				jobId: "j1",
				event: "client_offline",
				level: "warn",
				data: { fromStatus: "running" },
			}),
		);
	});

	it("failOrphaned 记录 orphaned 终态", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.job.findUnique.mockResolvedValue({
			id: "j1",
			clientId: "c1",
			status: "running",
		});
		prisma.job.update.mockResolvedValue({});
		const jobLog = makeLog();
		const service = makeService(
			prisma,
			{ onFinished: vi.fn().mockResolvedValue(null) },
			jobLog,
		);

		await service.failOrphaned("j1", "Job not found");

		expect(jobLog.record).toHaveBeenCalledWith(
			expect.objectContaining({
				jobId: "j1",
				event: "orphaned",
				level: "error",
				code: "JOB_ORPHANED",
				message: "Job not found",
				data: { fromStatus: "running" },
			}),
		);
	});

	it("待派发 Job 取消时补 cancel_confirmed 终态事件", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.job.findUnique.mockResolvedValue({
			id: "j1",
			clientId: "c1",
			type: "exec",
			status: "pending",
		});
		prisma.job.update.mockResolvedValue({});
		const jobLog = makeLog();
		const service = makeService(prisma, {}, jobLog);

		await expect(service.cancel("j1", actor)).resolves.toEqual({
			cancelled: true,
			needsDispatch: false,
		});

		expect(jobLog.record).toHaveBeenCalledWith(
			expect.objectContaining({
				jobId: "j1",
				event: "cancel_confirmed",
				source: "server",
				data: { by: "server", fromStatus: "pending" },
			}),
		);
	});

	it("create 记录 created 事件，且不复述命令正文", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.client.findUnique.mockResolvedValue({
			id: "c1",
			online: true,
			capabilities: ["exec"],
		});
		prisma.job.create.mockResolvedValue({ id: "j1" });
		const scheduler = { tryDispatch: vi.fn().mockResolvedValue(null) } as any;
		const jobLog = makeLog();
		const service = makeService(prisma, scheduler, jobLog);

		await service.create(
			{
				clientId: "c1",
				type: "exec",
				payload: { mode: "command", command: "echo hi" },
				timeout: 5000,
			},
			actor,
		);

		const created = jobLog.record.mock.calls
			.map((call) => call[0] as { event: string })
			.find((input) => input.event === "created");
		expect(created).toMatchObject({
			jobId: expect.any(String),
			event: "created",
			source: "server",
			data: {
				via: "web",
				actor: "测试用户",
				type: "exec",
				mode: "command",
				timeoutMs: 5000,
				requestId: "request-1",
			},
		});
		expect(JSON.stringify(created)).not.toContain("echo hi");
	});
});

describe("JobService.reconcileOrphanedJobs()（心跳租约对账）", () => {
	function makeOrphanDeps() {
		const prisma = {
			client: { findMany: vi.fn() },
			job: {
				findMany: vi.fn(),
				findUnique: vi.fn(),
				update: vi.fn(async () => ({})),
			},
		} as any;
		const scheduler = { onFinished: vi.fn(async () => null) } as any;
		const service = new JobService(
			prisma,
			scheduler,
			mockFileService(),
			{ getBackendConfig: vi.fn() } as never,
		);
		return { prisma, scheduler, service };
	}

	const now = Date.now();

	it("心跳未上报的 running Job 判为孤儿并让出并发槽", async () => {
		const { prisma, scheduler, service } = makeOrphanDeps();
		prisma.client.findMany.mockResolvedValue([
			{
				id: "c1",
				runningJobs: JSON.stringify(["job-alive"]),
				clientVersion: "0.22.4",
				lastHeartbeatAt: new Date(now - 5_000),
			},
		]);
		prisma.job.findMany.mockResolvedValue([
			{ id: "job-alive", startedAt: new Date(now - 120_000), createdAt: new Date(now - 121_000) },
			{ id: "job-lost", startedAt: new Date(now - 600_000), createdAt: new Date(now - 601_000) },
		]);
		prisma.job.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
			where.id === "job-lost"
				? { id: "job-lost", clientId: "c1", status: "running" }
				: null,
		);

		const dispatches = await service.reconcileOrphanedJobs(now);

		expect(prisma.job.update).toHaveBeenCalledTimes(1);
		expect(prisma.job.update.mock.calls[0][0]).toMatchObject({
			where: { id: "job-lost" },
			data: { status: "error", errorCode: "JOB_ORPHANED" },
		});
		expect(scheduler.onFinished).toHaveBeenCalledWith("c1");
		expect(dispatches).toEqual([]);
	});

	it("刚派发、心跳还没来得及上报的 Job 有宽限期，不误杀", async () => {
		const { prisma, service } = makeOrphanDeps();
		prisma.client.findMany.mockResolvedValue([
			{ id: "c1", runningJobs: "[]", lastHeartbeatAt: new Date(now - 5_000), clientVersion: "0.22.4" },
		]);
		prisma.job.findMany.mockResolvedValue([
			{ id: "job-new", startedAt: new Date(now - 10_000), createdAt: new Date(now - 10_000) },
		]);

		await service.reconcileOrphanedJobs(now);

		expect(prisma.job.update).not.toHaveBeenCalled();
	});

	it("心跳本身过期时不做判断（离线收敛负责）", async () => {
		const { prisma, service } = makeOrphanDeps();
		prisma.client.findMany.mockResolvedValue([
			{ id: "c1", runningJobs: "[]", lastHeartbeatAt: new Date(now - 120_000), clientVersion: "0.22.4" },
		]);

		await service.reconcileOrphanedJobs(now);

		expect(prisma.job.findMany).not.toHaveBeenCalled();
		expect(prisma.job.update).not.toHaveBeenCalled();
	});
});

describe("JobService 文件正文脱敏与预览有效期 (ADR-0066)", () => {
	const actor: ActorContext = {
		identityId: "id-1",
		displayName: "测试用户",
		isAdmin: false,
		credentialId: null,
		sessionId: "s-1",
		source: "web",
		requestId: "req-1",
	};

	it("file.writeText 与 file.readText 正文不写入 SQLite，详情查询由内存回填", async () => {
		const store = new FileEphemeralStoreService();
		try {
			const prisma = mockPrisma([]) as any;
			prisma.client.findUnique.mockResolvedValue({
				id: "c1",
				online: true,
				capabilities: JSON.stringify(["file.read", "file.write"]),
			});
			prisma.job.create.mockResolvedValue({});
			prisma.job.update.mockResolvedValue({
				id: "job-read",
				clientId: "c1",
				createdAt: new Date(),
				finishedAt: new Date(),
			});
			const scheduler = {
				tryDispatch: vi.fn().mockResolvedValue(null),
				onFinished: vi.fn().mockResolvedValue(null),
			} as any;
			const fileService = { createPending: vi.fn() } as any;
			const storage = { getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }) } as any;
			const service = new JobService(
				prisma,
				scheduler,
				fileService,
				storage,
				undefined,
				undefined,
				undefined,
				store,
			);

			const created = await service.create(
				{
					clientId: "c1",
					type: "file.writeText",
					payload: { rootDir: "/", path: "etc/secret.env", content: "SECRET=123" },
				},
				actor,
			);
			const persistedPayload = JSON.parse(
				prisma.job.create.mock.calls[0][0].data.payload,
			);
			expect(persistedPayload.content).toBeUndefined();
			expect(persistedPayload.contentBytes).toBe(10);
			expect(store.takeWriteContent(created.result.jobId)).toBe("SECRET=123");

			await service.markDone("job-read", "file.readText", {
				content: "TOP_SECRET",
				size: 10,
				mtimeMs: 1000,
			});
			const persistedResult = JSON.parse(
				prisma.job.update.mock.calls[0][0].data.result,
			);
			expect(persistedResult.content).toBeUndefined();
			expect(persistedResult.size).toBe(10);

			prisma.job.findUnique.mockResolvedValue({
				id: "job-read",
				clientId: "c1",
				type: "file.readText",
				status: "done",
				payload: JSON.stringify({ rootDir: "/", path: "etc/secret.env" }),
				result: JSON.stringify(persistedResult),
				progress: null,
				timeout: null,
				errorCode: null,
				errorMessage: null,
				createdAt: new Date(),
				startedAt: new Date(),
				finishedAt: new Date(),
				createdByIdentityId: "id-1",
				createdByName: "测试用户",
				createdVia: "web",
				client: { hostname: "host", name: null },
			});
			const detail = await service.findById("job-read");
			expect(detail?.result).toMatchObject({ content: "TOP_SECRET", size: 10 });
		} finally {
			store.onModuleDestroy();
		}
	});

	it("file.export purpose=preview 创建 15 分钟过期的 File 记录", async () => {
		const prisma = mockPrisma([]) as any;
		prisma.client.findUnique.mockResolvedValue({
			id: "c1",
			online: true,
			capabilities: JSON.stringify(["file.read"]),
		});
		const fileService = {
			createPending: vi.fn().mockResolvedValue({
				fileId: "f1",
				key: "k1",
				uploadUrl: "/api/storage/upload/k1",
				expiresAt: 1,
			}),
		} as any;
		const storage = { getBackendConfig: vi.fn().mockResolvedValue({ kind: "local" }) } as any;
		const scheduler = { tryDispatch: vi.fn().mockResolvedValue(null) } as any;
		const service = new JobService(prisma, scheduler, fileService, storage);

		await service.create(
			{
				clientId: "c1",
				type: "file.export",
				payload: { rootDir: "/", path: "tmp/a.png", purpose: "preview" },
			},
			actor,
		);

		expect(fileService.createPending).toHaveBeenCalledWith(
			expect.any(String),
			"c1",
			expect.objectContaining({ filename: "a.png" }),
			expect.objectContaining({
				purpose: "preview",
				expiresAt: expect.any(Date),
			}),
		);
	});
});
