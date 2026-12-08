import { describe, expect, it, vi } from "vitest";
import {
	CLIENT_ONLINE,
	CLIENT_PRUNE_BUSY,
	CLIENT_PURGE_BLOCKED,
	CLIENT_NOT_RETIRED,
	ClientService,
	CLIENT_NOT_FOUND,
} from "./client.service.js";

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

	it("注册时持久化 machineFingerprint 并在 listAll 中严格投影（损坏省略，ADR-0078）", async () => {
		const fp = "d".repeat(64);
		const prisma = prismaMock({
			findMany: vi.fn().mockResolvedValue([
				{
					...clientRow,
					id: "c-valid",
					capabilityDetails: JSON.stringify({ machineFingerprint: fp }),
				},
				{
					...clientRow,
					id: "c-bad",
					capabilityDetails: JSON.stringify({ machineFingerprint: "invalid" }),
				},
			]),
		}) as never;
		const service = new ClientService(prisma);

		await service.register({ ...registerDto, machineFingerprint: fp }, "socket-1");
		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } })
			.client.upsert;
		expect(upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				create: expect.objectContaining({
					capabilityDetails: expect.stringContaining(`"machineFingerprint":"${fp}"`),
				}),
			}),
		);

		const list = await service.listAll();
		expect(list[0]?.machineFingerprint).toBe(fp);
		expect(list[1]?.machineFingerprint).toBeUndefined();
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
		expect(findMany).toHaveBeenCalledWith({
			where: { retiredAt: null },
			orderBy: { connectedAt: "desc" },
		});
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

/** 构造带全部生命周期表的 Prisma mock（ADR-0070 事务测试用）。 */
// 返回 any：Record 展开会让 TS 丢失 mock 键，测试侧直接按属性访问。
function lifecyclePrisma(overrides: Record<string, unknown> = {}): any {
	const defaults: Record<string, unknown> = {
		client: {
			findUnique: vi.fn().mockResolvedValue(null),
			findFirst: vi.fn().mockResolvedValue(null),
			findMany: vi.fn().mockResolvedValue([]),
			updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			delete: vi.fn().mockResolvedValue({ id: "c1" }),
		},
		frpMapping: {
			findMany: vi.fn().mockResolvedValue([]),
			deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
		},
		agentPlacement: {
			findMany: vi.fn().mockResolvedValue([]),
			updateMany: vi.fn().mockResolvedValue({ count: 0 }),
			deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
		},
		feature: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
		gitSshTarget: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
		job: {
			count: vi.fn().mockResolvedValue(0),
			findMany: vi.fn().mockResolvedValue([]),
			updateMany: vi.fn().mockResolvedValue({ count: 0 }),
		},
		terminalSession: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
		tailnetClientOperation: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
		tailnetCredential: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
		jobLogEvent: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
		agentSession: { count: vi.fn().mockResolvedValue(0) },
		agentRun: { count: vi.fn().mockResolvedValue(0) },
		agentAuditEvent: { count: vi.fn().mockResolvedValue(0) },
		terminalAuditEvent: { count: vi.fn().mockResolvedValue(0) },
		sessionHostInstance: { count: vi.fn().mockResolvedValue(0) },
		sessionHostAuditEvent: { count: vi.fn().mockResolvedValue(0) },
		task: { count: vi.fn().mockResolvedValue(0) },
		file: { count: vi.fn().mockResolvedValue(0) },
		piClientBinding: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
	};
	Object.assign(defaults, overrides);
	return {
		...defaults,
		$transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(defaults)),
	};
}

describe("ClientService 退役 / 恢复 / Purge（ADR-0070）", () => {
	const actor = { displayName: "op" };

	it("retire 拒绝在线机器（CAS 前置 online=false）", async () => {
		const prisma = lifecyclePrisma({
			client: {
				findUnique: vi.fn().mockResolvedValue({ id: "c1", online: true, retiredAt: null, name: "nas", hostname: "nas" }),
			},
		});
		const service = new ClientService(prisma as never);
		await expect(service.retire("c1", {}, actor)).rejects.toMatchObject({
			code: CLIENT_ONLINE,
			statusCode: 409,
		});
	});

	it("retire 未声明 cleanupResources 且存在活跃资源时 fail closed", async () => {
		const prisma = lifecyclePrisma({
			client: {
				findUnique: vi.fn().mockResolvedValue({ id: "c1", online: false, retiredAt: null, name: "nas", hostname: "nas" }),
			},
			frpMapping: {
				findMany: vi.fn().mockResolvedValue([{ name: "tcp-nas", proxyType: "tcp", localPort: 8080, remotePort: 18080 }]),
				deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
		});
		const service = new ClientService(prisma as never);
		await expect(service.retire("c1", {}, actor)).rejects.toMatchObject({
			code: "CLIENT_HAS_ACTIVE_RESOURCES",
		});
	});

	it("retire 成功：CAS 释放别名并收敛资源，返回逐项计数与事件链", async () => {
		const prisma = lifecyclePrisma({
			client: {
				findUnique: vi.fn().mockResolvedValue({ id: "c1", online: false, retiredAt: null, name: "nas", hostname: "nas" }),
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
			job: {
				count: vi.fn().mockResolvedValue(1),
				findMany: vi.fn().mockResolvedValue([{ id: "j1" }]),
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
			frpMapping: {
				findMany: vi.fn().mockResolvedValue([{ name: "tcp-nas", proxyType: "tcp", localPort: 8080, remotePort: 18080 }]),
				deleteMany: vi.fn().mockResolvedValue({ count: 2 }),
			},
			agentPlacement: {
				findMany: vi.fn().mockResolvedValue([{ agentId: "a1", name: "nas-agent" }]),
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
			feature: { count: vi.fn().mockResolvedValue(3), updateMany: vi.fn().mockResolvedValue({ count: 3 }) },
			gitSshTarget: { count: vi.fn().mockResolvedValue(1), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
			terminalSession: { count: vi.fn().mockResolvedValue(1), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
			tailnetClientOperation: { count: vi.fn().mockResolvedValue(1), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
			tailnetCredential: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
			jobLogEvent: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
		});
		const service = new ClientService(prisma as never);

		const result = await service.retire("c1", { cleanupResources: true, reason: "机器报废" }, actor);

		expect(result).toMatchObject({
			clientId: "c1",
			retiredName: "nas",
			cleaned: { frpMappings: 2, gitSshTargets: 1, tailnetOperations: 1 },
			disabledAgentPlacements: 1,
			retiredFeatures: 3,
			settledHangingJobs: 1,
			endedTerminalSessions: 1,
			settledTailnetCredentials: 1,
		});
		const casArgs = (prisma.client.updateMany as ReturnType<typeof vi.fn>).mock
			.calls[0]?.[0] as { where: Record<string, unknown>; data: Record<string, unknown> };
		expect(casArgs.where).toEqual({ id: "c1", online: false, retiredAt: null });
		expect(casArgs.data).toMatchObject({
			retiredName: "nas",
			name: null,
			retiredByName: "op",
			retireReason: "机器报废",
		});
		const jobArgs = (prisma.job.updateMany as ReturnType<typeof vi.fn>).mock
			.calls[0]?.[0] as { data: Record<string, unknown> };
		expect(jobArgs.data).toMatchObject({ status: "error", errorCode: "CLIENT_RETIRED" });
		expect(prisma.jobLogEvent.createMany as ReturnType<typeof vi.fn>).toHaveBeenCalledWith({
			data: [expect.objectContaining({ jobId: "j1", event: "orphaned", code: "CLIENT_RETIRED" })],
		});
		const featureArgs = (prisma.feature.updateMany as ReturnType<typeof vi.fn>).mock
			.calls[0]?.[0] as Record<string, unknown>;
		expect(featureArgs).toEqual({ where: { clientId: "c1", status: { not: "retired" } }, data: { status: "retired" } });
	});

	it("retire CAS 竞态失败（count=0）按在线拒绝", async () => {
		const prisma = lifecyclePrisma({
			client: {
				findUnique: vi.fn().mockResolvedValue({ id: "c1", online: false, retiredAt: null, name: "nas", hostname: "nas" }),
				updateMany: vi.fn().mockResolvedValue({ count: 0 }),
			},
		});
		const service = new ClientService(prisma as never);
		await expect(service.retire("c1", { cleanupResources: true }, actor)).rejects.toMatchObject({
			code: CLIENT_ONLINE,
		});
	});

	it("previewRetire 返回资源摘要；机器缺省按不存在处理", async () => {
		const prisma = lifecyclePrisma({
			client: {
				findUnique: vi.fn().mockImplementation((args: unknown) => {
					const id = (args as { where: { id: string } }).where.id;
					return Promise.resolve(id === "c1" ? { id: "c1", online: false, retiredAt: null } : null);
				}),
			},
			frpMapping: {
				findMany: vi.fn().mockResolvedValue([{ name: "tcp-nas", proxyType: "tcp", localPort: 8080, remotePort: 18080 }]),
			},
			agentPlacement: {
				findMany: vi.fn().mockResolvedValue([{ agentId: "a1", name: "nas-agent" }]),
			},
			feature: { count: vi.fn().mockResolvedValue(2) },
			gitSshTarget: { count: vi.fn().mockResolvedValue(1) },
			job: { count: vi.fn().mockResolvedValue(2) },
			terminalSession: { count: vi.fn().mockResolvedValue(0) },
			tailnetClientOperation: { count: vi.fn().mockResolvedValue(1) },
		});
		const service = new ClientService(prisma as never);

		const preview = await service.previewRetire("c1");

		expect(preview.canRetire).toBe(true);
		expect(preview.cleanupRequired).toBe(true);
		expect(preview.resources).toMatchObject({
			frpMappings: 1,
			activeAgentPlacements: 1,
			activeFeatures: 2,
			gitSshTargets: 1,
			activeJobs: 2,
			tailnetOperations: 1,
		});
		expect(preview.resources.frpMappingNames?.[0]).toContain("tcp-nas");

		const missing = await service.previewRetire("nope");
		expect(missing.canRetire).toBe(false);
		expect(missing.blocked?.code).toBe("CLIENT_NOT_FOUND");
	});

	it("restore 恢复已退役机器：无冲突复用 retiredName", async () => {
		const prisma = lifecyclePrisma({
			client: {
				findUnique: vi.fn().mockResolvedValue({ id: "c1", retiredAt: new Date(), retiredName: "nas", hostname: "nas" }),
				findFirst: vi.fn().mockResolvedValue(null),
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
		});
		const service = new ClientService(prisma as never);

		const result = await service.restore("c1");

		expect(result).toEqual({ clientId: "c1", name: "nas", nameRestored: true });
		const args = (prisma.client.updateMany as ReturnType<typeof vi.fn>).mock
			.calls[0]?.[0] as { data: Record<string, unknown> };
		expect(args.data).toMatchObject({ retiredAt: null, name: "nas" });
	});

	it("restore 在 retiredName 被占用时按 nextAvailableName 追加后缀", async () => {
		const findFirst = vi
			.fn()
			// 占用检查："nas" 被其他机器占用
			.mockResolvedValueOnce({ id: "c-other" })
			// nextAvailableName 依次探测：nas_1 被占，nas_2 可用
			.mockResolvedValueOnce({ id: "c-other2" })
			.mockResolvedValue(null);
		const prisma = lifecyclePrisma({
			client: {
				findUnique: vi.fn().mockResolvedValue({ id: "c1", retiredAt: new Date(), retiredName: "nas", hostname: "nas" }),
				findFirst,
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
		});
		const service = new ClientService(prisma as never);

		const result = await service.restore("c1");

		expect(result.name).toBe("nas_1");
		expect(result.nameRestored).toBe(false);
	});

	it("restore 未退役机器返回 CLIENT_NOT_RETIRED", async () => {
		const prisma = lifecyclePrisma({
			client: { findUnique: vi.fn().mockResolvedValue({ id: "c1", retiredAt: null }) },
		});
		const service = new ClientService(prisma as never);
		await expect(service.restore("c1")).rejects.toMatchObject({ code: CLIENT_NOT_RETIRED });
	});

	it("register 自动复活：优先复用 retiredName 并原子清空退役字段", async () => {
		const findUnique = vi.fn().mockResolvedValue({
			name: null,
			retiredAt: new Date(),
			retiredName: "old-nas",
			hostname: "old-host",
		});
		const prisma = prismaMock({ findUnique }) as never;
		const service = new ClientService(prisma);

		await service.register(registerDto, "socket-1");

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } }).client.upsert;
		const update = (upsert.mock.calls[0]?.[0] as { update?: Record<string, unknown> } | undefined)?.update;
		expect(update).toMatchObject({ name: "old-nas", retiredAt: null, retireReason: null });
	});

	it("register 自动复活：retiredName 被占时分配唯一后缀别名", async () => {
		const findUnique = vi.fn().mockResolvedValue({
			name: null,
			retiredAt: new Date(),
			retiredName: "old-nas",
			hostname: "old-host",
		});
		const findFirst = vi
			.fn()
			// 占用检查：retiredName "old-nas" 被新机占用
			.mockResolvedValueOnce({ id: "c-new" })
			// nextAvailableName 依次探测：old-nas 仍被占（mock 视角），old-nas_1 可用
			.mockResolvedValueOnce({ id: "c-hold" })
			.mockResolvedValue(null);
		const prisma = prismaMock({ findUnique, findFirst }) as never;
		const service = new ClientService(prisma);

		await service.register(registerDto, "socket-1");

		const upsert = (prisma as { client: { upsert: ReturnType<typeof vi.fn> } }).client.upsert;
		const update = (upsert.mock.calls[0]?.[0] as { update?: Record<string, unknown> } | undefined)?.update;
		expect(update).toMatchObject({ name: "old-nas_1", retiredAt: null });
	});
});

describe("零关联物理 Purge（ADR-0070）", () => {
	it("未退役机器拒绝 purge", async () => {
		const prisma = lifecyclePrisma({
			client: { findUnique: vi.fn().mockResolvedValue({ id: "c1", retiredAt: null, online: false }) },
		});
		const service = new ClientService(prisma as never);
		await expect(service.purge("c1")).rejects.toMatchObject({ code: CLIENT_NOT_RETIRED });
	});

	it("存在历史引用时返回 CLIENT_PURGE_BLOCKED 并列明细", async () => {
		const prisma = lifecyclePrisma({
			client: { findUnique: vi.fn().mockResolvedValue({ id: "c1", retiredAt: new Date(), online: false }) },
			job: { count: vi.fn().mockResolvedValue(3), findMany: vi.fn().mockResolvedValue([]) },
		});
		const service = new ClientService(prisma as never);
		await expect(service.purge("c1")).rejects.toMatchObject({ code: CLIENT_PURGE_BLOCKED });
	});

	it("11 表零引用时通过：顺带清理期望态行并物删 Client", async () => {
		const prisma = lifecyclePrisma({
			client: {
				findUnique: vi.fn().mockResolvedValue({ id: "c1", retiredAt: new Date(), online: false }),
				delete: vi.fn().mockResolvedValue({ id: "c1" }),
			},
			agentPlacement: {
				findMany: vi.fn().mockResolvedValue([]),
				updateMany: vi.fn().mockResolvedValue({ count: 0 }),
				deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
			},
			frpMapping: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
			gitSshTarget: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
			piClientBinding: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
			tailnetClientOperation: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
		});
		const service = new ClientService(prisma as never);

		const result = await service.purge("c1");

		expect(result).toEqual({
			clientId: "c1",
			removed: true,
			configCleaned: {
				agentPlacements: 1,
				frpMappings: 2,
				gitSshTargets: 1,
				piBindings: 1,
				tailnetOperations: 1,
			},
		});
		expect(prisma.client.delete as ReturnType<typeof vi.fn>).toHaveBeenCalledWith({ where: { id: "c1" } });
	});
});

describe("listByStatus 与批量 Prune（ADR-0070）", () => {
	it("listByStatus 映射四个视图的 where 条件", async () => {
		const findMany = vi.fn().mockResolvedValue([]);
		const prisma = prismaMock({ findMany }) as never;
		const service = new ClientService(prisma);

		await service.listByStatus("online");
		expect(findMany).toHaveBeenLastCalledWith({
			where: { online: true },
			orderBy: { connectedAt: "desc" },
		});
		await service.listByStatus("offline");
		expect(findMany).toHaveBeenLastCalledWith({
			where: { online: false, retiredAt: null },
			orderBy: { connectedAt: "desc" },
		});
		await service.listByStatus("retired");
		expect(findMany).toHaveBeenLastCalledWith({
			where: { retiredAt: { not: null } },
			orderBy: { retiredAt: "desc" },
		});
		await service.listByStatus("all");
		expect(findMany).toHaveBeenLastCalledWith({
			where: { retiredAt: null },
			orderBy: { connectedAt: "desc" },
		});
	});

	it("previewPrune 按离线基准时间筛选候选并由旧到新排序", async () => {
		const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
		const findMany = vi.fn().mockResolvedValue([
			{ id: "recent", name: "recent", hostname: "recent", os: "win32", clientVersion: "1", online: false, retiredAt: null, lastHeartbeatAt: daysAgo(1), connectedAt: null, createdAt: daysAgo(40) },
			{ id: "old-2", name: "old-2", hostname: "old-2", os: "win32", clientVersion: "1", online: false, retiredAt: null, lastHeartbeatAt: null, connectedAt: daysAgo(10), createdAt: daysAgo(10) },
			{ id: "old-9", name: "old-9", hostname: "old-9", os: "win32", clientVersion: "1", online: false, retiredAt: null, lastHeartbeatAt: null, connectedAt: daysAgo(9), createdAt: daysAgo(9) },
		]);
		const prisma = lifecyclePrisma({
			client: { findMany },
			frpMapping: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
			agentPlacement: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			feature: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			gitSshTarget: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
			job: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			terminalSession: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			tailnetClientOperation: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
		});
		const service = new ClientService(prisma as never);

		const preview = await service.previewPrune(7);

		expect(preview.totalOfflineActive).toBe(3);
		expect(preview.candidates.map((c) => c.clientId)).toEqual(["old-2", "old-9"]);
		expect(preview.candidates[0]?.offlineDays).toBe(10);
	});

	it("runPrune 逐机退役并如实返回 skipped 明细", async () => {
		const clientFindUnique = vi.fn((args: unknown) => {
			const id = (args as { where: { id: string } }).where.id;
			return Promise.resolve(
				id === "clean"
					? { id: "clean", online: false, retiredAt: null, name: "clean", hostname: "clean" }
					: { id: "occupied", online: false, retiredAt: null, name: "occupied", hostname: "occupied" },
			);
		});
		const frpFindMany = vi.fn((args: unknown) => {
			const clientId = (args as { where: { clientId: string } }).where.clientId;
			return Promise.resolve(
				clientId === "occupied"
					? [{ name: "p1", proxyType: "tcp", localPort: 1, remotePort: null }]
					: [],
			);
		});
		const prisma = lifecyclePrisma({
			client: {
				findMany: vi.fn().mockResolvedValue([
					{ id: "clean", name: "clean", hostname: "clean", os: "win32", clientVersion: "1", online: false, retiredAt: null, lastHeartbeatAt: new Date(Date.now() - 40 * 86_400_000), connectedAt: null, createdAt: new Date(Date.now() - 40 * 86_400_000) },
					{ id: "occupied", name: "occupied", hostname: "occupied", os: "win32", clientVersion: "1", online: false, retiredAt: null, lastHeartbeatAt: new Date(Date.now() - 40 * 86_400_000), connectedAt: null, createdAt: new Date(Date.now() - 40 * 86_400_000) },
				]),
				findUnique: clientFindUnique,
				updateMany: vi.fn().mockResolvedValue({ count: 1 }),
				delete: vi.fn().mockResolvedValue({ id: "c1" }),
			},
			frpMapping: {
				findMany: frpFindMany,
				deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
			},
			agentPlacement: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			feature: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			gitSshTarget: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
			job: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			terminalSession: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			tailnetClientOperation: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
			tailnetCredential: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
			jobLogEvent: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
		});
		const service = new ClientService(prisma as never);

		const result = await service.runPrune({ offlineDays: 30 }, { displayName: "op" });

		expect(result.retired.map((r) => r.clientId)).toEqual(["clean"]);
		expect(result.skipped[0]).toMatchObject({
			clientId: "occupied",
			code: "CLIENT_HAS_ACTIVE_RESOURCES",
		});
		expect(result.failed).toEqual([]);
	});

	it("runPrune 执行期间重入返回 CLIENT_PRUNE_BUSY", async () => {
		let release!: (value: unknown) => void;
		const findMany = vi.fn().mockImplementation(
			() =>
				new Promise((resolve) => {
					release = resolve;
				}),
		);
		const prisma = lifecyclePrisma({ client: { findMany } });
		const service = new ClientService(prisma as never);

		const first = service.runPrune({ offlineDays: 30 }, { displayName: "op" });
		await expect(service.runPrune({ offlineDays: 30 }, { displayName: "op" })).rejects.toMatchObject({
			code: CLIENT_PRUNE_BUSY,
		});
		release([]);
		await first;
	});
});
