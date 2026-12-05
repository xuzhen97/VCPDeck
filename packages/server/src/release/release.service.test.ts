import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { ReleaseClientState, ReleaseStatus } from "@vcpdeck/shared";
import { ReleaseService } from "./release.service.js";

function mockPrisma() {
	return {
		release: {
			findUnique: vi.fn(),
			findFirst: vi.fn(),
			findMany: vi.fn(),
			count: vi.fn(),
			create: vi.fn(),
			updateMany: vi.fn(),
			update: vi.fn(),
		},
		client: {
			findMany: vi.fn().mockResolvedValue([]),
		},
	};
}

function dbRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "rel_1",
		version: "1.2.1",
		archives: JSON.stringify({
			"win-x64": {
				sha256: "abc",
				size: 1024,
				fileName: "vcpdeck-1.2.1-win-x64.zip",
			},
		}),
		status: "uploaded",
		clientStates: "{}",
		errorMessage: null,
		createdByName: null,
		createdVia: null,
		createdAt: new Date("2026-06-15T00:00:00Z"),
		updatedAt: new Date("2026-06-15T00:00:00Z"),
		...overrides,
	};
}

describe("ReleaseService", () => {
	let prisma: ReturnType<typeof mockPrisma>;
	let service: ReleaseService;

	beforeEach(() => {
		prisma = mockPrisma();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		service = new ReleaseService(prisma as any);
	});

	describe("create", () => {
		it("新版本创建成功，status 为 uploaded（含操作者与平台构件）", async () => {
			prisma.release.findUnique.mockResolvedValue(null);
			prisma.release.create.mockResolvedValue(dbRow());

			const info = await service.create({
				version: "1.2.1",
				archives: {
					"win-x64": {
						sha256: "abc",
						fileName: "vcpdeck-1.2.1-win-x64.zip",
						size: 1024,
					},
				},
				createdByName: "Admin",
				createdVia: "web",
			});

			expect(info.status).toBe(ReleaseStatus.UPLOADED);
			expect(info.clientStates).toEqual({});
			expect(info.archives["win-x64"]).toMatchObject({ sha256: "abc" });
			expect(prisma.release.create).toHaveBeenCalledWith({
				data: expect.objectContaining({
					version: "1.2.1",
					archives: expect.stringContaining('"win-x64"'),
					status: "uploaded",
					createdByName: "Admin",
					createdVia: "web",
				}),
			});
		});

		it("版本重复抛出 RELEASE_DUPLICATE_VERSION", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow());

			await expect(
				service.create({
					version: "1.2.1",
					archives: {},
				}),
			).rejects.toMatchObject({ code: "RELEASE_DUPLICATE_VERSION" });
			expect(prisma.release.create).not.toHaveBeenCalled();
		});
	});

	describe("addArchive", () => {
		it("补充新平台构件并返回合并结果", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow());
			prisma.release.update.mockResolvedValue(
				dbRow({
					archives: JSON.stringify({
						"win-x64": { sha256: "abc", size: 1024, fileName: "w.zip" },
						"linux-x64": { sha256: "def", size: 2048, fileName: "l.zip" },
					}),
				}),
			);

			const info = await service.addArchive("1.2.1", "linux-x64", {
				sha256: "def",
				size: 2048,
				fileName: "l.zip",
			});

			expect(info.archives["linux-x64"]).toMatchObject({ sha256: "def" });
			expect(prisma.release.update).toHaveBeenCalledWith({
				where: { version: "1.2.1" },
				data: { archives: expect.stringContaining('"linux-x64"') },
			});
		});

		it("同平台构件已存在抛出 RELEASE_ARCHIVE_EXISTS", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow());

			await expect(
				service.addArchive("1.2.1", "win-x64", {
					sha256: "abc",
					size: 1024,
					fileName: "w.zip",
				}),
			).rejects.toMatchObject({ code: "RELEASE_ARCHIVE_EXISTS" });
		});

		it("release 不存在抛出 RELEASE_NOT_FOUND", async () => {
			prisma.release.findUnique.mockResolvedValue(null);

			await expect(
				service.addArchive("9.9.9", "win-x64", {
					sha256: "abc",
					size: 1,
					fileName: "w.zip",
				}),
			).rejects.toMatchObject({ code: "RELEASE_NOT_FOUND" });
		});
	});

	describe("archive cleanup CAS", () => {
		it("旧记录归一化为 available", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow());
			const info = await service.findByVersion("1.2.1");
			expect(info?.archives["win-x64"]?.availability).toBe("available");
		});

		it("claim 只在原始 archive JSON 未变化时进入 deleting", async () => {
			const row = dbRow();
			prisma.release.findUnique
				.mockResolvedValueOnce(row)
				.mockResolvedValueOnce(row);
			prisma.release.updateMany.mockResolvedValue({ count: 1 });

			const claimed = await service.claimArchiveForCleanup("1.2.1", "win-x64");

			expect(claimed?.availability).toBe("deleting");
			expect(prisma.release.updateMany).toHaveBeenCalledWith({
				where: { version: "1.2.1", archives: row.archives },
				data: { archives: expect.stringContaining('"availability":"deleting"') },
			});
		});

		it("完成清理后保留审计摘要并移除存储 key", async () => {
			const row = dbRow({
				archives: JSON.stringify({
					"win-x64": {
						sha256: "abc",
						size: 1024,
						fileName: "w.zip",
						availability: "deleting",
						storage: { provider: "alibaba", key: "secret-key", mode: "direct" },
					},
				}),
			});
			prisma.release.findUnique.mockResolvedValue(row);
			prisma.release.updateMany.mockResolvedValue({ count: 1 });

			await expect(
				service.finishArchiveCleanup(
					"1.2.1",
					"win-x64",
					"2026-08-29T00:00:00.000Z",
				),
			).resolves.toBe(true);
			const args = prisma.release.updateMany.mock.calls[0]![0] as any;
			expect(args.where).toEqual({ version: "1.2.1", archives: row.archives });
			expect(args.data.archives).not.toContain("secret-key");
			expect(args.data.archives).toContain('"availability":"cleaned"');
		});
	});

	describe("transitionStatus", () => {
		it("合法流转 uploaded → updating_server 成功", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow({ status: "uploaded" }));
			prisma.release.updateMany.mockResolvedValue({ count: 1 });

			await expect(
				service.transitionStatus("1.2.1", ReleaseStatus.UPDATING_SERVER),
			).resolves.toBeUndefined();

			expect(prisma.release.updateMany).toHaveBeenCalledWith({
				where: { version: "1.2.1", status: "uploaded" },
				data: expect.objectContaining({ status: "updating_server" }),
			});
		});

		it("非法流转抛出 RELEASE_INVALID_TRANSITION", async () => {
			prisma.release.updateMany.mockResolvedValue({ count: 0 });
			prisma.release.findUnique.mockResolvedValue(dbRow({ status: "done" }));

			await expect(
				service.transitionStatus("1.2.1", ReleaseStatus.UPDATING_CLIENTS),
			).rejects.toMatchObject({ code: "RELEASE_INVALID_TRANSITION" });
		});

		it("release 不存在抛出 RELEASE_NOT_FOUND", async () => {
			prisma.release.updateMany.mockResolvedValue({ count: 0 });
			prisma.release.findUnique.mockResolvedValue(null);

			await expect(
				service.transitionStatus("9.9.9", ReleaseStatus.UPDATING_SERVER),
			).rejects.toMatchObject({ code: "RELEASE_NOT_FOUND" });
		});
	});

	describe("markClientState", () => {
		it("合并写入条目（state+at），兼容旧格式并保留其他客户端", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({ clientStates: '{"client_a":"pending"}' }),
			);
			prisma.release.update.mockResolvedValue(dbRow());

			const states = await service.markClientState(
				"1.2.1",
				"client_b",
				ReleaseClientState.UPDATING,
			);

			expect(states.client_a).toMatchObject({ state: "pending" });
			expect(states.client_b).toMatchObject({
				state: "updating",
				at: expect.any(String),
			});
			const written = (
				prisma.release.update.mock.calls[0]![0] as {
					data: { clientStates: string };
				}
			).data.clientStates;
			let parsed: Record<string, unknown>;
			try {
				parsed = JSON.parse(written) as Record<string, unknown>;
			} catch (e) {
				throw new Error(
					`clientStates 写入值非法 JSON: ${e instanceof Error ? e.message : String(e)}`,
				);
			}
			expect(parsed.client_a).toMatchObject({ state: "pending" });
			expect(parsed.client_b).toMatchObject({
				state: "updating",
				at: expect.any(String),
			});
		});

		it("failed 状态带失败原因与时间落库", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow());
			prisma.release.update.mockResolvedValue(dbRow());

			const states = await service.markClientState(
				"1.2.1",
				"c1",
				ReleaseClientState.FAILED,
				"校验失败",
			);

			expect(states.c1).toMatchObject({
				state: "failed",
				reason: "校验失败",
				at: expect.any(String),
			});
		});

		it("失败时累计尝试次数并保留既有类别", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({
					clientStates: JSON.stringify({
						c1: {
							state: "failed",
							reason: "等待重连注册超时",
							at: "2026-10-13T00:00:00.000Z",
							kind: "transient",
							attempts: 1,
						},
					}),
				}),
			);
			prisma.release.update.mockResolvedValue(dbRow());

			const states = await service.markClientState(
				"1.2.1",
				"c1",
				ReleaseClientState.FAILED,
				"等待重连注册超时",
			);

			expect(states.c1).toMatchObject({
				state: "failed",
				kind: "transient",
				attempts: 2,
			});
		});

		it("首次失败记为一次尝试，旧格式裸字符串同样兼容", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({ clientStates: '{"c1":"failed"}' }),
			);
			prisma.release.update.mockResolvedValue(dbRow());

			const states = await service.markClientState(
				"1.2.1",
				"c1",
				ReleaseClientState.FAILED,
				"等待重连注册超时",
				{ kind: "transient" },
			);

			expect(states.c1).toMatchObject({
				state: "failed",
				kind: "transient",
				attempts: 1,
			});
		});

		it("重试进行中保留尝试次数，否则上限永远不会达到", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({
					clientStates: JSON.stringify({
						c1: {
							state: "failed",
							at: "2026-10-13T00:00:00.000Z",
							kind: "transient",
							attempts: 2,
						},
					}),
				}),
			);
			prisma.release.update.mockResolvedValue(dbRow());

			const states = await service.markClientState(
				"1.2.1",
				"c1",
				ReleaseClientState.UPDATING,
			);

			expect(states.c1).toMatchObject({ state: "updating", attempts: 2 });
		});

		it("成功后清除失败类别与尝试次数", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({
					clientStates: JSON.stringify({
						c1: {
							state: "failed",
							at: "2026-10-13T00:00:00.000Z",
							kind: "transient",
							attempts: 3,
						},
					}),
				}),
			);
			prisma.release.update.mockResolvedValue(dbRow());

			const states = await service.markClientState(
				"1.2.1",
				"c1",
				ReleaseClientState.DONE,
			);

			expect(states.c1).toMatchObject({ state: "done" });
			expect(states.c1.kind).toBeUndefined();
			expect(states.c1.attempts).toBeUndefined();
		});

		it("永久失败类别可完整读回", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow());
			prisma.release.update.mockResolvedValue(dbRow());

			const states = await service.markClientState(
				"1.2.1",
				"c1",
				ReleaseClientState.FAILED,
				"unsupported platform",
				{ kind: "permanent" },
			);

			expect(states.c1).toMatchObject({
				state: "failed",
				kind: "permanent",
				attempts: 1,
			});
		});

		it("永久失败原因与类别保留", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow());
			prisma.release.update.mockResolvedValue(dbRow());

			const states = await service.markClientState(
				"1.2.1",
				"c1",
				ReleaseClientState.FAILED,
				"平台不受支持或构件缺失: linux",
				{ kind: "permanent" },
			);

			expect(states.c1).toMatchObject({
				state: "failed",
				kind: "permanent",
				attempts: 1,
			});
		});

		it("并发 markClientState 按版本串行化，不发生读-改-写互相覆盖", async () => {
			let stored = "{}";
			prisma.release.findUnique.mockImplementation(async () => {
				const snapshot = stored;
				await new Promise((r) => setTimeout(r, 1));
				return dbRow({ clientStates: snapshot });
			});
			prisma.release.update.mockImplementation(
				async ({ data }: { data: { clientStates: string } }) => {
					stored = data.clientStates;
					return dbRow({ clientStates: stored });
				},
			);

			await Promise.all(
				Array.from({ length: 20 }, (_, i) =>
					service.markClientState(
						"1.2.1",
						`client-${i}`,
						ReleaseClientState.DONE,
					),
				),
			);

			const finalStates = JSON.parse(stored) as Record<string, unknown>;
			expect(Object.keys(finalStates)).toHaveLength(20);
			for (let i = 0; i < 20; i++) {
				expect(finalStates[`client-${i}`]).toMatchObject({ state: "done" });
			}
		});
	});

	describe("list", () => {
		it("分页返回 data/total/totalPages", async () => {
			prisma.release.findMany.mockResolvedValue([dbRow({ notes: "修复某问题" })]);
			prisma.release.count.mockResolvedValue(1);

			const result = await service.list(1, 20);

			expect(result).toMatchObject({
				total: 1,
				page: 1,
				pageSize: 20,
				totalPages: 1,
			});
			expect(result.data[0].version).toBe("1.2.1");
			expect(result.data[0].notes).toBe("修复某问题");
		});

		it("为 clientStates 动态注入 Client 名称（含离线与 hostname 回退）", async () => {
			prisma.release.findMany.mockResolvedValue([
				dbRow({
					clientStates: JSON.stringify({
						c_named: { state: "done", at: "2026-08-15T00:00:00.000Z" },
						c_host: { state: "failed", reason: "超时", at: "2026-08-15T00:00:00.000Z" },
						c_deleted: { state: "pending", at: "2026-08-15T00:00:00.000Z" },
					}),
				}),
			]);
			prisma.release.count.mockResolvedValue(1);
			prisma.client.findMany.mockResolvedValue([
				{ id: "c_named", name: "北京生产机", hostname: "bj-01" },
				{ id: "c_host", name: null, hostname: "win-fallback" },
			]);

			const result = await service.list(1, 20);
			const states = result.data[0].clientStates;
			expect(states.c_named.clientName).toBe("北京生产机");
			expect(states.c_host.clientName).toBe("win-fallback");
			expect(states.c_deleted.clientName).toBeUndefined();
			expect(prisma.client.findMany).toHaveBeenCalledWith({
				where: { id: { in: ["c_named", "c_host", "c_deleted"] } },
				select: { id: true, name: true, retiredName: true, hostname: true },
			});
		});
	});

	describe("getActiveRelease", () => {
		it("返回 updating_server/updating_clients 状态的 release", async () => {
			prisma.release.findFirst.mockResolvedValue(
				dbRow({ status: "updating_server" }),
			);

			const active = await service.getActiveRelease();

			expect(active?.status).toBe(ReleaseStatus.UPDATING_SERVER);
			expect(prisma.release.findFirst).toHaveBeenCalledWith({
				where: { status: { in: ["updating_server", "updating_clients"] } },
				orderBy: { createdAt: "desc" },
			});
		});

		it("无活动 release 时返回 null", async () => {
			prisma.release.findFirst.mockResolvedValue(null);
			await expect(service.getActiveRelease()).resolves.toBeNull();
		});
	});

		describe("getLatestActiveTarget", () => {
		it("返回最近一条具有双平台可用构件的 release", async () => {
			prisma.release.findMany.mockResolvedValue([
				dbRow({
					status: "updating_clients",
					archives: JSON.stringify({
						"win-x64": {
							sha256: "abc",
							size: 1024,
							fileName: "w.zip",
						},
						"linux-x64": {
							sha256: "def",
							size: 2048,
							fileName: "l.zip",
						},
					}),
				}),
			]);

			const target = await service.getLatestActiveTarget();

			expect(target?.status).toBe(ReleaseStatus.UPDATING_CLIENTS);
			expect(prisma.release.findMany).toHaveBeenCalledWith({
				where: { status: { in: ["updating_clients", "done"] } },
				orderBy: { createdAt: "desc" },
			});
		});

		it("最新 done 构件已清理时回退到最近的可用目标", async () => {
			prisma.release.findMany.mockResolvedValue([
				dbRow({
					version: "1.2.2",
					status: "done",
					archives: JSON.stringify({
						"win-x64": {
							sha256: "a",
							size: 1,
							fileName: "w.zip",
							availability: "cleaned",
							cleanedAt: "2026-08-29T00:00:00.000Z",
							cleanupReason: "retention_policy",
						},
						"linux-x64": {
							sha256: "b",
							size: 1,
							fileName: "l.zip",
							availability: "cleaned",
							cleanedAt: "2026-08-29T00:00:00.000Z",
							cleanupReason: "retention_policy",
						},
					}),
				}),
				dbRow({
					version: "1.2.1",
					status: "done",
					archives: JSON.stringify({
						"win-x64": {
							sha256: "abc",
							size: 1024,
							fileName: "w.zip",
						},
						"linux-x64": {
							sha256: "def",
							size: 2048,
							fileName: "l.zip",
						},
					}),
				}),
			]);

			const target = await service.getLatestActiveTarget();

			expect(target?.version).toBe("1.2.1");
			expect(prisma.release.findMany).toHaveBeenCalledWith({
				where: { status: { in: ["updating_clients", "done"] } },
				orderBy: { createdAt: "desc" },
			});
		});

		it("无活动 release 时返回 null", async () => {
			prisma.release.findMany.mockResolvedValue([]);
			await expect(service.getLatestActiveTarget()).resolves.toBeNull();
		});
	});

	describe("verifyZipSha256", () => {
		let dir: string;

		beforeEach(async () => {
			dir = await mkdtemp(join(tmpdir(), "release-test-"));
		});

		afterEach(async () => {
			await rm(dir, { recursive: true, force: true });
		});

		it("文件哈希与期望值匹配返回 true", async () => {
			const file = join(dir, "a.zip");
			const content = Buffer.from("hello release");
			await writeFile(file, content);
			const expected = createHash("sha256").update(content).digest("hex");

			await expect(service.verifyZipSha256(file, expected)).resolves.toBe(true);
		});

		it("哈希不匹配返回 false", async () => {
			const file = join(dir, "a.zip");
			await writeFile(file, "hello release");

			await expect(service.verifyZipSha256(file, "deadbeef")).resolves.toBe(false);
		});

		it("文件不存在返回 false", async () => {
			await expect(
				service.verifyZipSha256(join(dir, "missing.zip"), "deadbeef"),
			).resolves.toBe(false);
		});
	});

	describe("toReleaseInfo 存储信息透传（ADR-0016）", () => {
		it("公开 Release 隐藏 Provider key，内部读取仍保留 key", async () => {
			const row = dbRow({
				archives: JSON.stringify({
					"win-x64": {
						sha256: "abc",
						size: 1024,
						fileName: "vcpdeck-1.2.1-win-x64.zip",
						storage: { provider: "alibaba", key: "file-1", mode: "direct" },
					},
				}),
			});
			prisma.release.findUnique.mockResolvedValue(row);

			const info = await service.findByVersion("1.2.1");
			const archive = info?.archives["win-x64"];
			expect(archive && "storage" in archive ? archive.storage : undefined).toEqual({
				provider: "alibaba",
				mode: "direct",
			});
			expect(JSON.stringify(info)).not.toContain("file-1");

			prisma.release.findUnique.mockResolvedValue(row);
			const internal = await service.findByVersionWithStorage("1.2.1");
			const internalArchive = internal?.archives["win-x64"];
			expect(internalArchive && "storage" in internalArchive ? internalArchive.storage : undefined).toEqual({
				provider: "alibaba",
				key: "file-1",
				mode: "direct",
			});
		});

		it("storage 字段不完整时 fail closed，不把 archive 猜成 Local", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({
					archives: JSON.stringify({
						"win-x64": {
							sha256: "abc",
							size: 1024,
							fileName: "vcpdeck-1.2.1-win-x64.zip",
							storage: { provider: "alibaba", key: "file-1", mode: "proxy" },
						},
					}),
				}),
			);

			const info = await service.findByVersion("1.2.1");
			expect(info?.archives["win-x64"]).toBeUndefined();
		});

		it("非法 cleanedAt 或 storageSummary 时不暴露清理状态", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({
					archives: JSON.stringify({
						"win-x64": {
							sha256: "abc",
							size: 1024,
							fileName: "w.zip",
							availability: "cleaned",
							cleanedAt: "not-a-date",
							cleanupReason: "retention_policy",
						},
						"linux-x64": {
							sha256: "def",
							size: 1024,
							fileName: "l.zip",
							availability: "cleaned",
							cleanedAt: "2026-08-29T00:00:00.000Z",
							cleanupReason: "retention_policy",
							storageSummary: { provider: "alibaba", mode: "proxy" },
						},
					}),
			}),
			);

			const info = await service.findByVersion("1.2.1");
			expect(info?.archives).toEqual({});
		});

		it("无 storage 字段的旧记录不受影响", async () => {
			prisma.release.findUnique.mockResolvedValue(dbRow());

			const info = await service.findByVersion("1.2.1");
			const archive = info?.archives["win-x64"];
			expect(archive && "storage" in archive ? archive.storage : undefined).toBeUndefined();
			expect(archive?.fileName).toBe("vcpdeck-1.2.1-win-x64.zip");
		});
	});

	describe("内容寻址增量元数据透传", () => {
		const deltas = [
			{
				fromVersion: "1.2.0",
				sha256: "d".repeat(64),
				size: 512,
				fileName: "vcpdeck-1.2.1-win-x64-delta-1.2.0.zip",
			},
		];
		const archiveWithExtras = {
			sha256: "abc",
			size: 1024,
			fileName: "vcpdeck-1.2.1-win-x64.zip",
			storage: { provider: "alibaba", key: "file-1", mode: "direct" },
			deltas,
			protocolVersion: 2,
			expectedFromVersions: ["1.2.0"],
		};

		it("读取存量 Release 时保留 deltas/protocolVersion/expectedFromVersions", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({ archives: JSON.stringify({ "win-x64": archiveWithExtras }) }),
			);
			const internal = await service.findByVersionWithStorage("1.2.1");
			expect(internal?.archives["win-x64"]).toMatchObject({
				deltas,
				protocolVersion: 2,
				expectedFromVersions: ["1.2.0"],
			});
		});

		it("claim → finish → restore 全链路写回不丢 deltas[].fromVersion", async () => {
			const original = JSON.stringify({ "win-x64": archiveWithExtras });
			prisma.release.findUnique.mockResolvedValue(dbRow({ archives: original }));
			prisma.release.updateMany.mockResolvedValue({ count: 1 });

			await service.claimArchiveForCleanup("1.2.1", "win-x64");
			const claimed = (
				prisma.release.updateMany.mock.calls[0]![0] as any
			).data.archives as string;
			expect(claimed).toContain('"fromVersion":"1.2.0"');
			expect(claimed).toContain('"availability":"deleting"');

			prisma.release.findUnique.mockResolvedValue(dbRow({ archives: claimed }));
			await service.finishArchiveCleanup(
				"1.2.1",
				"win-x64",
				"2026-08-29T00:00:00.000Z",
			);
			const cleaned = (
				prisma.release.updateMany.mock.calls[1]![0] as any
			).data.archives as string;
			expect(cleaned).toContain('"fromVersion":"1.2.0"');
			expect(cleaned).toContain('"availability":"cleaned"');

			// restore 只接受 deleting 态，故以 claimed 而非 cleaned 作为输入。
			prisma.release.findUnique.mockResolvedValue(dbRow({ archives: claimed }));
			await service.restoreArchiveAfterCleanup("1.2.1", "win-x64");
			const restored = (
				prisma.release.updateMany.mock.calls[2]![0] as any
			).data.archives as string;
			expect(restored).toContain('"fromVersion":"1.2.0"');
			expect(restored).toContain('"availability":"available"');
		});

		it("create 写入增量元数据后读回不丢", async () => {
			prisma.release.findUnique.mockResolvedValue(null);
			prisma.release.create.mockImplementation(async ({ data }: any) =>
				dbRow({ archives: data.archives }),
			);
			const info = await service.create({
				version: "1.2.1",
				archives: { "win-x64": archiveWithExtras as any },
			});
			expect(info.archives["win-x64"]).toMatchObject({
				deltas,
				protocolVersion: 2,
				expectedFromVersions: ["1.2.0"],
			});
		});

		it("内部读取保留 deltas[].providerKey，对外投影剥离", async () => {
			const withKey = {
				...archiveWithExtras,
				deltas: [{ ...deltas[0], providerKey: "delta-object-key" }],
			};
			prisma.release.findUnique.mockResolvedValue(
				dbRow({ archives: JSON.stringify({ "win-x64": withKey }) }),
			);

			const internal = await service.findByVersionWithStorage("1.2.1");
			expect(internal?.archives["win-x64"]).toMatchObject({
				deltas: [{ providerKey: "delta-object-key" }],
			});

			const publicInfo = await service.findByVersion("1.2.1");
			expect(publicInfo?.archives["win-x64"]).toMatchObject({ deltas });
			expect(JSON.stringify(publicInfo)).not.toContain("delta-object-key");
			// 既有的 storage.key 剥离仍生效。
			expect(JSON.stringify(publicInfo)).not.toContain("file-1");
		});

		it("claim → finish → restore 全链路写回不丢 deltas[].providerKey", async () => {
			const withKey = {
				...archiveWithExtras,
				deltas: [{ ...deltas[0], providerKey: "delta-object-key" }],
			};
			prisma.release.findUnique.mockResolvedValue(
				dbRow({ archives: JSON.stringify({ "win-x64": withKey }) }),
			);
			prisma.release.updateMany.mockResolvedValue({ count: 1 });

			await service.claimArchiveForCleanup("1.2.1", "win-x64");
			const claimed = (
				prisma.release.updateMany.mock.calls[0]![0] as any
			).data.archives as string;
			expect(claimed).toContain('"providerKey":"delta-object-key"');

			prisma.release.findUnique.mockResolvedValue(dbRow({ archives: claimed }));
			await service.finishArchiveCleanup(
				"1.2.1",
				"win-x64",
				"2026-08-29T00:00:00.000Z",
			);
			const cleaned = (
				prisma.release.updateMany.mock.calls[1]![0] as any
			).data.archives as string;
			expect(cleaned).toContain('"providerKey":"delta-object-key"');

			prisma.release.findUnique.mockResolvedValue(dbRow({ archives: claimed }));
			await service.restoreArchiveAfterCleanup("1.2.1", "win-x64");
			const restored = (
				prisma.release.updateMany.mock.calls[2]![0] as any
			).data.archives as string;
			expect(restored).toContain('"providerKey":"delta-object-key"');
		});

		it("deltas[].providerKey 非字符串时整条 deltas 被丢弃，坏值不进内部状态", async () => {
			prisma.release.findUnique.mockResolvedValue(
				dbRow({
					archives: JSON.stringify({
						"win-x64": {
							...archiveWithExtras,
							deltas: [{ ...deltas[0], providerKey: 123 }],
						},
					}),
				}),
			);

			const internal = await service.findByVersionWithStorage("1.2.1");
			expect(internal?.archives["win-x64"]?.deltas).toBeUndefined();
		});
	});
});
