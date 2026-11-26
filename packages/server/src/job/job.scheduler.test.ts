import { describe, expect, it, vi } from "vitest";
import { JobScheduler } from "./job.scheduler.js";
import { FileEphemeralStoreService } from "./file-ephemeral-store.service.js";

function prismaMock() {
	return {
		job: {
			count: vi.fn().mockResolvedValue(0),
			findFirst: vi.fn().mockResolvedValue(null),
			updateMany: vi.fn().mockResolvedValue({ count: 1 }),
		},
	} as never;
}

describe("JobScheduler", () => {
	it("普通 pending Job 正常调度", async () => {
		const prisma = {
			job: {
				count: vi.fn().mockResolvedValue(0),
				findFirst: vi.fn().mockResolvedValue({
					id: "j1",
					clientId: "c1",
					type: "exec",
					payload: "{}",
					timeout: null,
				}),
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
		} as never;
		const scheduler = new JobScheduler(prisma);

		const dispatch = await scheduler.tryDispatch("c1");
		expect(dispatch?.type).toBe("exec");
		expect(
			(prisma as { job: { findFirst: ReturnType<typeof vi.fn> } }).job
				.findFirst,
		).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					clientId: "c1",
					status: "pending",
					type: { notIn: ["agent.run", "agent.session"] },
				},
			}),
		);
	});

	it("agent.run 不进入普通调度", async () => {
		const prisma = {
			job: {
				count: vi.fn().mockResolvedValue(0),
				// 模拟 DB：只有 agent.run pending，findFirst（排除 agent.run）返回 null
				findFirst: vi.fn().mockResolvedValue(null),
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
		} as never;
		const scheduler = new JobScheduler(prisma);

		const dispatch = await scheduler.tryDispatch("c1");
		expect(dispatch).toBeNull();
		expect(
			(prisma as { job: { findFirst: ReturnType<typeof vi.fn> } }).job
				.findFirst,
		).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					clientId: "c1",
					status: "pending",
					type: { notIn: ["agent.run", "agent.session"] },
				},
			}),
		);
		expect(
			(prisma as { job: { updateMany: ReturnType<typeof vi.fn> } }).job.updateMany,
		).not.toHaveBeenCalled();
	});

	it("Session Job 不计入普通任务并发额度", async () => {
		const prisma = prismaMock() as unknown as {
			job: {
				count: ReturnType<typeof vi.fn>;
				findFirst: ReturnType<typeof vi.fn>;
				updateMany: ReturnType<typeof vi.fn>;
			};
		};
		const scheduler = new JobScheduler(prisma as never);

		await scheduler.tryDispatch("c1");
		expect(prisma.job.count).toHaveBeenCalledWith({
			where: {
				clientId: "c1",
				status: "running",
				type: { notIn: ["agent.run", "agent.session"] },
			},
		});
	});

	it("并发上限仍生效", async () => {
		const prisma = {
			job: {
				count: vi.fn().mockResolvedValue(3),
				findFirst: vi.fn(),
				updateMany: vi.fn(),
			},
		} as never;
		const scheduler = new JobScheduler(prisma);

		const dispatch = await scheduler.tryDispatch("c1");
		expect(dispatch).toBeNull();
		expect(
			(prisma as { job: { findFirst: ReturnType<typeof vi.fn> } }).job
				.findFirst,
		).not.toHaveBeenCalled();
	});

	it("优雅停机闸门开启时不派发", async () => {
		const prisma = prismaMock() as unknown as {
			job: {
				count: ReturnType<typeof vi.fn>;
				findFirst: ReturnType<typeof vi.fn>;
				updateMany: ReturnType<typeof vi.fn>;
			};
		};
		const drainMock = { isDraining: vi.fn().mockReturnValue(true) };
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const scheduler = new JobScheduler(prisma as never, drainMock as any);

		const dispatch = await scheduler.tryDispatch("c1");

		expect(dispatch).toBeNull();
		expect(prisma.job.findFirst).not.toHaveBeenCalled();
	});

	it("派发成功时记录 dispatched 事件（含排队时长与并发数）", async () => {
		const createdAt = new Date(Date.now() - 250);
		const prisma = {
			job: {
				count: vi.fn().mockResolvedValue(1),
				findFirst: vi.fn().mockResolvedValue({
					id: "j1",
					clientId: "c1",
					type: "exec",
					payload: "{}",
					timeout: null,
					createdAt,
				}),
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
		} as never;
		const jobLog = { record: vi.fn(async (_input: unknown) => {}) };
		const scheduler = new JobScheduler(prisma as never, undefined, jobLog as never);

		await scheduler.tryDispatch("c1");

		expect(jobLog.record).toHaveBeenCalledWith(
			expect.objectContaining({
				jobId: "j1",
				event: "dispatched",
				source: "server",
				data: expect.objectContaining({ runningCount: 1 }),
			}),
		);
		const recorded = jobLog.record.mock.calls[0][0] as {
			data: { queueWaitMs: number };
		};
		expect(recorded.data.queueWaitMs).toBeGreaterThanOrEqual(200);
	});

	it("file.writeText 从内存取回正文派发；重启丢失时终结为 EPHEMERAL_CONTENT_LOST", async () => {
		const store = new FileEphemeralStoreService();
		try {
			store.putWriteContent("j-write", "PORT=8080\n");
			const prisma = {
				job: {
					count: vi.fn().mockResolvedValue(0),
					findFirst: vi
						.fn()
						.mockResolvedValueOnce({
							id: "j-write",
							clientId: "c1",
							type: "file.writeText",
							payload: JSON.stringify({
								rootDir: "/",
								path: "etc/app.env",
								contentBytes: 10,
								contentSha256: "a".repeat(64),
							}),
							timeout: null,
							createdAt: new Date(),
						})
						.mockResolvedValueOnce({
							id: "j-lost",
							clientId: "c1",
							type: "file.writeText",
							payload: JSON.stringify({ rootDir: "/", path: "etc/lost.env" }),
							timeout: null,
							createdAt: new Date(),
						})
						.mockResolvedValueOnce(null),
					updateMany: vi.fn().mockResolvedValue({ count: 1 }),
				},
			} as never;
			const scheduler = new JobScheduler(
				prisma,
				undefined,
				undefined,
				undefined,
				store,
			);

			const first = await scheduler.tryDispatch("c1");
			expect(first?.payload).toEqual({
				rootDir: "/",
				path: "etc/app.env",
				content: "PORT=8080\n",
			});

			const second = await scheduler.tryDispatch("c1");
			expect(second).toBeNull();
			expect(
				(prisma as { job: { updateMany: ReturnType<typeof vi.fn> } }).job
					.updateMany,
			).toHaveBeenCalledWith(
				expect.objectContaining({
					where: { id: "j-lost", status: "pending" },
					data: expect.objectContaining({
						status: "error",
						errorCode: "EPHEMERAL_CONTENT_LOST",
					}),
				}),
			);
		} finally {
			store.onModuleDestroy();
		}
	});
});

void prismaMock;
