import { describe, expect, it, vi } from "vitest";
import { CLIENT_NOT_FOUND, ClientService } from "./client.service.js";

/** 构造 Prisma mock：register 流程（findUnique → findFirst → upsert）与 rename 流程（findFirst → update） */
const prismaMock = (overrides: Record<string, unknown> = {}) => ({
	client: {
		findUnique: vi.fn().mockResolvedValue(null),
		findFirst: vi.fn().mockResolvedValue(null),
		upsert: vi.fn().mockResolvedValue({}),
		update: vi.fn().mockResolvedValue({}),
		updateMany: vi.fn().mockResolvedValue({ count: 1 }),
		findMany: vi.fn().mockResolvedValue([]),
		...overrides,
	},
});

const registerDto = {
	clientId: "c1",
	hostname: "host",
	os: "win32",
	cpuModel: "cpu",
	totalMemMB: 1,
	clientVersion: "1",
	capabilities: [] as string[],
};

const clientRow = {
	id: "c1",
	name: "host",
	hostname: "host",
	os: "win32",
	cpuModel: "cpu",
	totalMemMB: 1,
	clientVersion: "1",
	capabilities: "[]",
	capabilityDetails: "{}",
	annotations: "{}",
	disks: "[]",
	online: true,
	cpuPercent: null,
	memPercent: null,
	lastHeartbeatAt: null,
};

describe("ClientService 别名注册", () => {
	it("新机器注册时以 hostname 作为别名", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		await service.register(registerDto, "socket-1");

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		expect(upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				create: expect.objectContaining({ name: "host" }),
			}),
		);
	});

	it("hostname 重名时自动追加 _1 后缀保证唯一", async () => {
		const findFirst = vi
			.fn()
			.mockResolvedValueOnce({ id: "c-other" }) // "host" 被占用
			.mockResolvedValue(null); // "host_1" 可用
		const prisma = prismaMock({ findFirst }) as never;
		const service = new ClientService(prisma);

		await service.register(registerDto, "socket-1");

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		expect(upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				create: expect.objectContaining({ name: "host_1" }),
			}),
		);
	});

	it("已有别名的机器重连不覆盖别名", async () => {
		const findUnique = vi.fn().mockResolvedValue({ name: "my-nas" });
		const prisma = prismaMock({ findUnique }) as never;
		const service = new ClientService(prisma);

		await service.register(registerDto, "socket-1");

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		const update = (upsert.mock.calls[0][0] as { update: object }).update;
		expect(update).not.toHaveProperty("name");
	});

	it("迁移前的旧记录（name 为 null）重连时补齐唯一别名", async () => {
		const findUnique = vi.fn().mockResolvedValue({ name: null });
		const prisma = prismaMock({ findUnique }) as never;
		const service = new ClientService(prisma);

		await service.register(registerDto, "socket-1");

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		const update = (upsert.mock.calls[0][0] as { update: object }).update;
		expect(update).toMatchObject({ name: "host" });
	});

	it("注册时持久化 capabilityDetails JSON", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		await service.register(
			{
				...registerDto,
				capabilityDetails: {
					terminal: { available: true, backend: "conpty" },
				},
			},
			"socket-1",
		);

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		expect(upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				create: expect.objectContaining({
					capabilityDetails: expect.stringContaining('"backend":"conpty"'),
				}),
				update: expect.objectContaining({
					capabilityDetails: expect.stringContaining('"backend":"conpty"'),
				}),
			}),
		);
	});
});

describe("ClientService rename", () => {
	it("改名成功并返回更新后的 ClientInfo", async () => {
		const update = vi.fn().mockResolvedValue({ ...clientRow, name: "new-name" });
		const prisma = prismaMock({ update }) as never;
		const service = new ClientService(prisma);

		const result = await service.rename("c1", "new-name");

		expect(result).toMatchObject({ clientId: "c1", name: "new-name" });
		expect(update).toHaveBeenCalledWith({
			where: { id: "c1" },
			data: { name: "new-name" },
		});
	});

	it("改名为已存在的别名时拒绝并抛 CLIENT_NAME_TAKEN", async () => {
		const update = vi.fn();
		const findFirst = vi.fn().mockResolvedValue({ id: "c2" });
		const prisma = prismaMock({ findFirst, update }) as never;
		const service = new ClientService(prisma);

		await expect(service.rename("c1", "c2-name")).rejects.toMatchObject({
			code: "CLIENT_NAME_TAKEN",
			statusCode: 409,
		});
		expect(update).not.toHaveBeenCalled();
	});

	it("别名不能为空白字符串", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		await expect(service.rename("c1", "   ")).rejects.toMatchObject({
			code: "INVALID_CLIENT_NAME",
			statusCode: 400,
		});
	});

	it("目标客户端不存在时抛 CLIENT_NOT_FOUND", async () => {
		const update = vi.fn().mockRejectedValue({ code: "P2025" });
		const prisma = prismaMock({ update }) as never;
		const service = new ClientService(prisma);

		await expect(service.rename("ghost", "name")).rejects.toMatchObject({
			code: "CLIENT_NOT_FOUND",
			statusCode: 404,
		});
	});
});

describe("ClientService heartbeat liveness", () => {
	it("超过 30 秒未收到心跳的在线 Client 被标记离线", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{ id: "c1", socketId: "socket-1" },
		]);
		const updateMany = vi.fn().mockResolvedValue({ count: 1 });
		const prisma = prismaMock({ findMany, updateMany }) as never;
		const service = new ClientService(prisma);

		await expect(
			service.expireStaleClients(new Date("2026-08-26T09:35:08.000Z")),
		).resolves.toEqual([{ clientId: "c1", socketId: "socket-1" }]);
		expect(findMany).toHaveBeenCalledWith({
			where: {
				online: true,
				OR: [
					{ lastHeartbeatAt: { lt: new Date("2026-08-26T09:34:38.000Z") } },
					{ lastHeartbeatAt: null, connectedAt: { lt: new Date("2026-08-26T09:34:38.000Z") } },
				],
			},
			select: { id: true, socketId: true },
		});
		expect(updateMany).toHaveBeenCalledWith({
			where: {
				id: "c1",
				online: true,
				socketId: "socket-1",
				OR: [
					{ lastHeartbeatAt: { lt: new Date("2026-08-26T09:34:38.000Z") } },
					{ lastHeartbeatAt: null, connectedAt: { lt: new Date("2026-08-26T09:34:38.000Z") } },
				],
			},
			data: { online: false, socketId: null },
		});
	});

	it("注册和状态重绑刷新存活基线", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		await service.register(registerDto, "socket-1");
		await service.bindSocket("c1", "socket-2");

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		const update = (prisma as { client: { update: ReturnType<typeof vi.fn> } })
			.client.update;
		expect(upsert.mock.calls[0]?.[0].create).toEqual(
			expect.objectContaining({ lastHeartbeatAt: expect.any(Date) }),
		);
		expect(update).toHaveBeenCalledWith({
			where: { id: "c1" },
			data: expect.objectContaining({ lastHeartbeatAt: expect.any(Date) }),
		});
	});
});

describe("ClientService ADR-0023 安装/特权摘要", () => {
	const a2Register = {
		...registerDto,
		capabilityDetails: {
			privileged: {
				available: true,
				mode: "sudo-all",
				nonInteractive: true,
				runAsUser: "vcpdeck",
			},
		},
		installation: { mode: "systemd-root-equivalent" },
	};

	it("注册时持久化 privileged 与 installation 到 capabilityDetails 存储", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		await service.register(a2Register as never, "socket-1");

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		expect(upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				create: expect.objectContaining({
					capabilityDetails: expect.stringContaining('"runAsUser":"vcpdeck"'),
				}),
			}),
		);
		const blob = JSON.parse(
			(upsert.mock.calls[0][0] as { create: { capabilityDetails: string } }).create
				.capabilityDetails,
		);
		expect(blob.installation).toEqual({ mode: "systemd-root-equivalent" });
	});

	it("listOnline 严格投影 privileged 与 installation", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails: JSON.stringify({
					privileged: {
						available: true,
						mode: "sudo-all",
						nonInteractive: true,
						runAsUser: "vcpdeck",
					},
					installation: { mode: "systemd-root-equivalent" },
				}),
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails.privileged).toEqual({
			available: true,
			mode: "sudo-all",
			nonInteractive: true,
			runAsUser: "vcpdeck",
		});
		expect(client?.installation).toEqual({ mode: "systemd-root-equivalent" });
	});

	it("listOnline 严格投影 gitSsh 能力摘要（ADR-0037）", async () => {
		// 写入路径（register parser）接受 gitSsh，但读取路径的严格投影也必须保留它，
		// 否则 Client 上报的能力在 /api/clients 上被静默丢弃。
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails: JSON.stringify({
					gitSsh: { available: true, protocolVersion: 1 },
				}),
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails.gitSsh).toEqual({
			available: true,
			protocolVersion: 1,
		});
	});

	it("gitSsh 摘要非法时省略该字段但保留其余详情（不推断支持状态）", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails: JSON.stringify({
					terminal: { available: true, backend: "conpty" },
					gitSsh: { available: "yes" },
				}),
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails.gitSsh).toBeUndefined();
		expect(client?.capabilityDetails.terminal).toEqual({
			available: true,
			backend: "conpty",
		});
	});

	it("旧 Client 未报告时省略 installation 与 privileged（不推断）", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.installation).toBeUndefined();
		expect(client?.capabilityDetails.privileged).toBeUndefined();
	});

	it("privileged 摘要损坏时省略该字段但保留其余详情", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails: JSON.stringify({
					privileged: { available: "yes" },
					installation: { mode: "pm2" },
				}),
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails.privileged).toBeUndefined();
		expect(client?.installation).toBeUndefined();
	});

	it("getInstallerStatus 投影 installationMode 与 nonInteractiveSudo", async () => {
		const findUnique = vi.fn().mockResolvedValue({
			...clientRow,
			name: "nas",
			capabilityDetails: JSON.stringify({
				privileged: {
					available: true,
					mode: "sudo-all",
					nonInteractive: true,
					runAsUser: "vcpdeck",
				},
				installation: { mode: "systemd-root-equivalent" },
			}),
		});
		const prisma = prismaMock({ findUnique }) as never;
		const service = new ClientService(prisma);

		const status = await service.getInstallerStatus("c1");
		expect(status.installationMode).toBe("systemd-root-equivalent");
		expect(status.nonInteractiveSudo).toBe(true);
	});

	it("getInstallerStatus 对未报告的旧 Client 返回 null 摘要", async () => {
		const findUnique = vi.fn().mockResolvedValue({ ...clientRow, name: "nas" });
		const prisma = prismaMock({ findUnique }) as never;
		const service = new ClientService(prisma);

		const status = await service.getInstallerStatus("c1");
		expect(status.installationMode).toBeNull();
		expect(status.nonInteractiveSudo).toBeNull();
	});

	it("getInstallerStatus 对未注册 Client 返回未注册且 null 摘要", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		const status = await service.getInstallerStatus("ghost");
		expect(status.registered).toBe(false);
		expect(status.installationMode).toBeNull();
		expect(status.nonInteractiveSudo).toBeNull();
	});
});

describe("ClientService listOnline", () => {
	it("name 为 null 时回退 hostname", async () => {
		const findMany = vi
			.fn()
			.mockResolvedValue([{ ...clientRow, name: null }]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.name).toBe("host");
	});

	it("listOnline 安全解析 capabilityDetails", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails:
					'{"terminal":{"available":true,"backend":"conpty"}}',
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails.terminal).toMatchObject({ available: true });
		expect(client?.capabilityDetails.terminal).toMatchObject({
			backend: "conpty",
		});
	});

	it("listOnline 对损坏的 capabilityDetails 回退为 {}", async () => {
		const findMany = vi
			.fn()
			.mockResolvedValue([{ ...clientRow, capabilityDetails: "{not-json" }]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails).toEqual({});
	});

	it("listOnline 安全投影 frp capability 详情（protocol v1）", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails: JSON.stringify({
					frp: { available: true, reconcileProtocolVersion: 1 },
				}),
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails.frp).toEqual({
			available: true,
			reconcileProtocolVersion: 1,
		});
	});

	it("listOnline 忽略已退役的 p2pTunnel 摘要（ADR-0053）", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails: JSON.stringify({
					p2pTunnel: { available: true, protocolVersion: 1 },
				}),
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails).not.toHaveProperty("p2pTunnel");
	});

	it("frp 能力详情损坏时省略 frp 字段但保留其余详情", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails: JSON.stringify({
					terminal: { available: true, backend: "conpty" },
					frp: { available: "yes" },
				}),
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const [client] = await service.listOnline();
		expect(client?.capabilityDetails.terminal).toMatchObject({ available: true });
		expect(client?.capabilityDetails.frp).toBeUndefined();
	});
});

/** ADR-0027：构造全量 Client 行（含在线/离线与安装/特权摘要）。 */
function makeClientRow(overrides: {
	id: string;
	name: string;
	os: string;
	online: boolean;
	installation?: { mode: string };
	privileged?: { available: boolean; mode: string; nonInteractive: boolean; runAsUser: string };
} = { id: "c", name: "n", os: "linux 6.8", online: false }) {
	const details: Record<string, unknown> = {};
	if (overrides.installation !== undefined) details.installation = overrides.installation;
	if (overrides.privileged !== undefined) details.privileged = overrides.privileged;
	return {
		...clientRow,
		id: overrides.id,
		name: overrides.name,
		os: overrides.os,
		online: overrides.online,
		capabilityDetails: JSON.stringify(details),
	};
}

describe("ClientService ADR-0027 全量摘要", () => {
	it("listAll 返回在线与离线 Client 并保留最后安装/特权摘要", async () => {
		const findMany = vi.fn().mockResolvedValue([
			makeClientRow({
				id: "win-new",
				name: "win-new",
				os: "win32 10.0",
				online: true,
				installation: { mode: "windows-system-task" },
				privileged: { available: true, mode: "windows-system", nonInteractive: true, runAsUser: "SYSTEM" },
			}),
			makeClientRow({
				id: "linux-old",
				name: "linux-old",
				os: "linux 6.8",
				online: false,
				installation: { mode: "legacy-pm2" },
			}),
			makeClientRow({ id: "unreported", name: "unreported", os: "win32 10.0", online: false }),
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const all = await service.listAll();
		expect(findMany).toHaveBeenCalledWith({ orderBy: { connectedAt: "desc" } });
		expect(all.map((c) => c.clientId)).toEqual(["win-new", "linux-old", "unreported"]);
		expect(all[0].installation).toEqual({ mode: "windows-system-task" });
		expect(all[0].capabilityDetails.privileged).toMatchObject({ mode: "windows-system" });
		expect(all[1].installation).toEqual({ mode: "legacy-pm2" });
		expect(all[2].installation).toBeUndefined();
	});

	it("listOnline 语义不变（仅在线）", async () => {
		const findMany = vi.fn().mockResolvedValue([
			makeClientRow({ id: "a", name: "a", os: "linux 6.8", online: true }),
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);
		await service.listOnline();
		expect(findMany).toHaveBeenCalledWith({ where: { online: true }, orderBy: { connectedAt: "desc" } });
	});

	it("getInstallerStatus 投影 privilegedMode（windows-system / null）", async () => {
		const findUnique = vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) =>
			where.id === "sys"
				? makeClientRow({
						id: "sys",
						name: "sys",
						os: "win32 10.0",
						online: true,
						installation: { mode: "windows-system-task" },
						privileged: { available: true, mode: "windows-system", nonInteractive: true, runAsUser: "SYSTEM" },
					})
				: makeClientRow({ id: "old", name: "old", os: "linux 6.8", online: false }),
		);
		const prisma = prismaMock({ findUnique }) as never;
		const service = new ClientService(prisma);

		const sys = await service.getInstallerStatus("sys");
		expect(sys.installationMode).toBe("windows-system-task");
		expect(sys.privilegedMode).toBe("windows-system");
		const old = await service.getInstallerStatus("old");
		expect(old.privilegedMode).toBeNull();
	});
});

describe("ClientService 操作者注解", () => {
	const annotationsInput = {
		publicAddress: { v4: ["1.2.3.4"], v6: [], host: null },
		notes: "动态 IP",
	};
	const now = new Date("2026-10-18T02:00:00.000Z");

	it("更新注解时写入 Server 时间并返回投影", async () => {
		const updatedRow = {
			...clientRow,
			annotations: JSON.stringify({
				...annotationsInput,
				updatedAt: now.toISOString(),
			}),
		};
		const update = vi.fn().mockResolvedValue(updatedRow);
		const prisma = prismaMock({ update }) as never;
		const service = new ClientService(prisma);

		const result = await service.updateAnnotations(
			"c1",
			annotationsInput,
			now,
		);

		expect(update).toHaveBeenCalledWith({
			where: { id: "c1" },
			data: {
				annotations: JSON.stringify({
					...annotationsInput,
					updatedAt: now.toISOString(),
				}),
			},
		});
		expect(result.annotations).toEqual({
			...annotationsInput,
			updatedAt: now.toISOString(),
		});
	});

	it("空注解清空为 {}", async () => {
		const update = vi.fn().mockResolvedValue({
			...clientRow,
			annotations: "{}",
		});
		const prisma = prismaMock({ update }) as never;
		const service = new ClientService(prisma);

		const result = await service.updateAnnotations(
			"c1",
			{ publicAddress: null, notes: null },
			now,
		);

		expect(update).toHaveBeenCalledWith({
			where: { id: "c1" },
			data: { annotations: "{}" },
		});
		expect(result.annotations).toBeUndefined();
	});

	it("未知 Client 返回 CLIENT_NOT_FOUND", async () => {
		const update = vi
			.fn()
			.mockRejectedValue(
				Object.assign(new Error("missing"), { code: "P2025" }),
			);
		const prisma = prismaMock({ update }) as never;
		const service = new ClientService(prisma);

		await expect(
			service.updateAnnotations("missing", annotationsInput, now),
		).rejects.toMatchObject({
			code: CLIENT_NOT_FOUND,
			statusCode: 404,
		});
	});

	it("注册不会写入或覆盖注解", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		await service.register(registerDto, "socket-1");

		const upsert = (
			prisma as { client: { upsert: ReturnType<typeof vi.fn> } }
		).client.upsert;
		const args = upsert.mock.calls[0][0] as {
			create: Record<string, unknown>;
			update: Record<string, unknown>;
		};
		expect(args.create).not.toHaveProperty("annotations");
		expect(args.update).not.toHaveProperty("annotations");
	});

	it("投影损坏注解时省略字段", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{ ...clientRow, annotations: "{broken" },
			{
				...clientRow,
				id: "c2",
				annotations: JSON.stringify({
					...annotationsInput,
					updatedAt: now.toISOString(),
				}),
			},
		]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		const clients = await service.listOnline();

		expect(clients[0]?.annotations).toBeUndefined();
		expect(clients[1]?.annotations).toEqual({
			...annotationsInput,
			updatedAt: now.toISOString(),
		});
	});
});

describe("ClientService iStoreOS musl/procd 投影（ADR-0065）", () => {
	it("register 持久化 releasePlatform 与 procd-root 安装模式", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		await service.register(
			{
				...registerDto,
				os: "linux 6.6.144",
				releasePlatform: "linux-x64-musl",
				installation: { mode: "procd-root" },
				capabilityDetails: {
					privileged: {
						available: true,
						mode: "direct-root",
						nonInteractive: true,
						runAsUser: "root",
					},
				},
			},
			"socket-1",
		);

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		const args = upsert.mock.calls[0]?.[0] as {
			create: { capabilityDetails: string };
		};
		const stored = JSON.parse(args.create.capabilityDetails) as Record<
			string,
			unknown
		>;
		expect(stored.releasePlatform).toBe("linux-x64-musl");
		expect(stored.installation).toEqual({ mode: "procd-root" });
	});

	it("listAll 投影已持久化的 releasePlatform（旧记录不推断）", async () => {
		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				capabilityDetails: JSON.stringify({ releasePlatform: "linux-x64-musl" }),
			},
			{ ...clientRow, id: "c2", capabilityDetails: "{}" },
		]);
		const service = new ClientService(prismaMock({ findMany }) as never);

		const clients = await service.listAll();

		expect(clients[0]?.releasePlatform).toBe("linux-x64-musl");
		expect(clients[1]?.releasePlatform).toBeUndefined();
	});

	it("getInstallerStatus 对 direct-root 报通用特权，sudo 字段保持 null", async () => {
		const findUnique = vi.fn().mockResolvedValue({
			...clientRow,
			name: "nas",
			capabilityDetails: JSON.stringify({
				privileged: {
					available: true,
					mode: "direct-root",
					nonInteractive: true,
					runAsUser: "root",
				},
				installation: { mode: "procd-root" },
				releasePlatform: "linux-x64-musl",
			}),
		});
		const service = new ClientService(prismaMock({ findUnique }) as never);

		const status = await service.getInstallerStatus("c1");

		expect(status.installationMode).toBe("procd-root");
		expect(status.privilegedMode).toBe("direct-root");
		expect(status.privilegedAvailable).toBe(true);
		expect(status.privilegedNonInteractive).toBe(true);
		expect(status.nonInteractiveSudo).toBeNull();
		expect(status.releasePlatform).toBe("linux-x64-musl");
	});

	it("register 与 listAll/listOnline 透传并过滤损坏的 launcherFeatures 与 launcherVersion（含离线保留）", async () => {
		const prisma = prismaMock() as never;
		const service = new ClientService(prisma);

		await service.register(
			{
				...registerDto,
				launcherFeatures: ["universal-layout", "deps-cache"],
				launcherVersion: "0.28.0",
			},
			"socket-lf",
		);
		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		const callArg = upsert.mock.calls[0]?.[0] as
			| { create?: { capabilityDetails?: string } }
			| undefined;
		const stored = JSON.parse(
			callArg?.create?.capabilityDetails ?? "{}",
		) as Record<string, unknown>;
		expect(stored.launcherFeatures).toEqual(["universal-layout", "deps-cache"]);
		expect(stored.launcherVersion).toBe("0.28.0");

		const findMany = vi.fn().mockResolvedValue([
			{
				...clientRow,
				online: false,
				capabilityDetails: JSON.stringify({
					launcherFeatures: ["universal-layout"],
					launcherVersion: "0.28.0",
				}),
			},
			{
				...clientRow,
				id: "c2",
				online: true,
				capabilityDetails: JSON.stringify({
					launcherFeatures: ["bad-feature"],
					launcherVersion: "invalid",
				}),
			},
		]);
		const listService = new ClientService(prismaMock({ findMany }) as never);
		const all = await listService.listAll();
		expect(all[0]?.online).toBe(false);
		expect(all[0]?.launcherFeatures).toEqual(["universal-layout"]);
		expect(all[0]?.launcherVersion).toBe("0.28.0");
		expect(all[1]?.launcherFeatures).toBeUndefined();
		expect(all[1]?.launcherVersion).toBeUndefined();
	});
});
