import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import {
	PROJECTFORGE_CAPABILITY,
	PROJECTFORGE_ERROR_CODES,
	PROJECTFORGE_PROTOCOL_VERSION,
	type ActorContext,
	type ProjectForgeClientRequest,
} from "@vcpdeck/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "../../generated/client/index.js";
import { ClientService } from "../client/client.service.js";
import { ProjectForgeBroker } from "./projectforge-broker.js";
import { ProjectForgeService } from "./projectforge.service.js";

const SERVER_ROOT = process.cwd();
const PRISMA_CLI = join(SERVER_ROOT, "node_modules", "prisma", "build", "index.js");
const SCHEMA_PATH = join(SERVER_ROOT, "prisma", "schema.prisma");

const ACTOR: ActorContext = {
	identityId: "id-alice",
	displayName: "alice",
	isAdmin: false,
	credentialId: "cred-1",
	sessionId: null,
	source: "cli",
	requestId: "req-1",
};

function toUrl(filePath: string): string {
	return `file:${filePath.replace(/\\/g, "/")}`;
}

describe("ProjectForgeService & ProjectForgeBroker", () => {
	let dir: string;
	let prisma: PrismaClient;
	let clientService: ClientService;
	let broker: ProjectForgeBroker;
	let service: ProjectForgeService;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "vcp-pf-server-"));
		const dbUrl = toUrl(join(dir, "test.db"));
		execFileSync(
			process.execPath,
			[PRISMA_CLI, "db", "push", "--schema", SCHEMA_PATH, "--url", dbUrl],
			{ cwd: SERVER_ROOT, stdio: "pipe" },
		);
		prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: dbUrl }, {}) });
		clientService = new ClientService(prisma as never);
	});

	afterAll(async () => {
		await prisma.$disconnect();
		if (dir) {
			try {
				rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
			} catch {
				// Windows 上 libsql 句柄由系统临时目录清理兜底。
			}
		}
	});

	beforeEach(async () => {
		await prisma.projectForgeAudit.deleteMany();
		await prisma.projectForgeProjectIndex.deleteMany();
		await prisma.client.deleteMany();
		broker = new ProjectForgeBroker();
		service = new ProjectForgeService(
			prisma as never,
			clientService,
			broker,
		);
	});

	async function seedClient(
		id: string,
		socketId: string,
		options: { online?: boolean; available?: boolean; binaryFound?: boolean } = {},
	) {
		const available = options.available ?? true;
		const binaryFound = options.binaryFound ?? available;
		await prisma.client.create({
			data: {
				id,
				hostname: id,
				name: id,
				os: "win32",
				cpuModel: "x64",
				totalMemMB: 8192,
				clientVersion: "0.35.0",
				capabilities: JSON.stringify(
					available ? ["exec", PROJECTFORGE_CAPABILITY] : ["exec"],
				),
				capabilityDetails: JSON.stringify({
					projectforge: {
						available,
						protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
						serviceSchemaVersion: 5,
						binaryFound,
						workspaceCount: 1,
						...(available ? {} : { code: "BINARY_NOT_FOUND" }),
					},
				}),
				annotations: "{}",
				disks: "[]",
				online: options.online ?? true,
				socketId,
				connectedAt: new Date(),
			},
		});
	}

	it("forces actorName override, strips forged maid, and records minimal audit", async () => {
		await seedClient("node-1", "sock-1");
		const captured: ProjectForgeClientRequest[] = [];
		broker.bindEmitter((socketId, req) => {
			captured.push(req);
			queueMicrotask(() => {
				broker.resolve(socketId, {
					requestId: req.requestId,
					ok: true,
					data: {
						content: [{ type: "text", text: "created" }],
						details: { project: { id: "p9abc" } },
					},
					durationMs: 9,
				});
			});
		});

		const result = await service.invoke(
			"node-1",
			{
				command: "CreateProject",
				params: {
					name: "my-app",
					maid: "evil-forged",
					command: "Bash",
				},
			},
			ACTOR,
		);
		expect(result).toMatchObject({
			details: { project: { id: "p9abc" } },
		});
		expect(captured).toHaveLength(1);
		expect(captured[0]?.actorName).toBe("alice");
		expect(captured[0]?.params).toEqual({ name: "my-app" });

		// await microtask/async audit write
		await new Promise((r) => setTimeout(r, 20));
		const audits = await service.listAudits({ clientId: "node-1" });
		expect(audits.total).toBe(1);
		expect(audits.data[0]).toMatchObject({
			clientId: "node-1",
			command: "CreateProject",
			projectId: "p9abc",
			actorName: "alice",
			ok: true,
		});
	});

	it("isolates projects across clients with same projectId and preserves offline visibility", async () => {
		await seedClient("win-1", "sock-w");
		await seedClient("lin-2", "sock-l", { online: false });

		await service.syncProjects("win-1", {
			protocolVersion: 1,
			full: true,
			projects: [
				{
					projectId: "p1111",
					name: "win-app",
					workspaceId: "ws1",
					workspaceAlias: "web",
					status: "active",
					deletedAt: null,
					todoDone: 1,
					todoTotal: 3,
					hasReport: false,
					latestBatchId: 2,
					latestReason: "init ui",
					updatedAt: "2026-12-07T07:00:00.000Z",
				},
			],
		});

		await service.syncProjects("lin-2", {
			protocolVersion: 1,
			full: true,
			projects: [
				{
					projectId: "p1111",
					name: "linux-api",
					workspaceId: "ws2",
					workspaceAlias: "api",
					status: "review",
					deletedAt: null,
					todoDone: 4,
					todoTotal: 4,
					hasReport: true,
					latestBatchId: 7,
					latestReason: "ready for review",
					updatedAt: "2026-12-07T07:10:00.000Z",
				},
			],
		});

		const all = await service.listProjects();
		expect(all.total).toBe(2);
		expect(all.data[0]).toMatchObject({
			clientId: "lin-2",
			clientOnline: false,
			projectId: "p1111",
			name: "linux-api",
		});
		expect(all.data[1]).toMatchObject({
			clientId: "win-1",
			clientOnline: true,
			projectId: "p1111",
			name: "win-app",
		});

		// 增量 purge 只删除目标机器的对应工程
		await service.syncProjects("win-1", {
			protocolVersion: 1,
			full: false,
			projects: [],
			purgedProjectIds: ["p1111"],
		});
		const afterPurge = await service.listProjects();
		expect(afterPurge.total).toBe(1);
		expect(afterPurge.data[0]?.clientId).toBe("lin-2");
	});

	it("rejects mismatched socket responses, offline clients, and missing binaries", async () => {
		await seedClient("missing-bin", "sock-m", { available: false });
		await expect(
			service.invoke(
				"missing-bin",
				{ command: "ListWorkspaces", params: {} },
				ACTOR,
			),
		).rejects.toMatchObject({
			code: PROJECTFORGE_ERROR_CODES.BINARY_NOT_FOUND,
		});

		await seedClient("online-1", "sock-real");
		broker.bindEmitter((_socketId, req) => {
			// 伪造另一条 socketId 的回包应被忽略，直至断线失败
			broker.resolve("sock-wrong", {
				requestId: req.requestId,
				ok: true,
				data: {},
				durationMs: 1,
			});
			queueMicrotask(() => broker.disconnect("sock-real"));
		});

		await expect(
			service.invoke(
				"online-1",
				{ command: "ListWorkspaces", params: {} },
				ACTOR,
			),
		).rejects.toMatchObject({
			code: PROJECTFORGE_ERROR_CODES.CLIENT_OFFLINE,
		});
	});
});
