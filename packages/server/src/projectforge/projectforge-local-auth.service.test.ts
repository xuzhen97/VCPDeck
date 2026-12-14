import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import type { ProjectForgeLocalAuthSyncPayload } from "@vcpdeck/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "../../generated/client/index.js";
import { ProjectForgeLocalAuthService } from "./projectforge-local-auth.service.js";

const SERVER_ROOT = process.cwd();
const PRISMA_CLI = join(SERVER_ROOT, "node_modules", "prisma", "build", "index.js");
const SCHEMA_PATH = join(SERVER_ROOT, "prisma", "schema.prisma");

function toUrl(filePath: string): string {
	return `file:${filePath.replace(/\\/g, "/")}`;
}

describe("ProjectForgeLocalAuthService", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let service: ProjectForgeLocalAuthService;

	beforeAll(() => {
		tempDir = mkdtempSync(join(tmpdir(), "vcpdeck-pf-local-auth-"));
		const dbUrl = toUrl(join(tempDir, "test.db"));
		execFileSync(
			process.execPath,
			[PRISMA_CLI, "db", "push", "--schema", SCHEMA_PATH, "--url", dbUrl],
			{
				cwd: SERVER_ROOT,
				stdio: "pipe",
			},
		);
		const adapter = new PrismaLibSql({ url: dbUrl }, {});
		prisma = new PrismaClient({ adapter });
	});

	beforeEach(async () => {
		await prisma.projectForgeLocalAuthConfig.deleteMany();
		const keyDir = mkdtempSync(join(tempDir, "data-"));
		service = new ProjectForgeLocalAuthService(
			prisma as never,
			{ ...process.env, VCPDECK_APP_DIR: keyDir },
			keyDir,
		);
	});

	afterAll(async () => {
		await prisma.$disconnect();
		if (tempDir) {
			try {
				rmSync(tempDir, {
					recursive: true,
					force: true,
					maxRetries: 5,
					retryDelay: 100,
				});
			} catch {
				// Windows SQLite WAL 句柄延迟释放，忽略临时目录清理错误
			}
		}
	});

	it("auto-generates encrypted cluster token once and masks by default", async () => {
		const masked = await service.getAuthInfo();
		expect(masked.configured).toBe(true);
		expect(masked.version).toBe(1);
		expect(masked.token).toBeUndefined();
		expect(masked.tokenPreview).toMatch(/^vcp_pf_/);

		const revealed = await service.getAuthInfo({ reveal: true });
		expect(revealed.token).toMatch(/^vcp_pf_[A-Za-z0-9_-]+$/);

		const sync = await service.buildSyncPayload();
		expect(sync.version).toBe(1);
		expect(sync.token).toBe(revealed.token);
	});

	it("sets custom token, rotates token, and broadcasts updates", async () => {
		const broadcasted: ProjectForgeLocalAuthSyncPayload[] = [];
		service.bindBroadcaster((payload) => {
			broadcasted.push(payload);
			return 3;
		});

		const customToken = "vcp_pf_custom_cluster_secret_token_9999";
		const setRes = await service.setCustomToken(customToken, "alice");
		expect(setRes.version).toBe(1);
		expect(setRes.token).toBe(customToken);
		expect(setRes.updatedBy).toBe("alice");
		expect(setRes.connectedSyncedClients).toBe(3);

		const rotated = await service.rotateToken("bob");
		expect(rotated.version).toBe(2);
		expect(rotated.token).not.toBe(customToken);
		expect(rotated.updatedBy).toBe("bob");
		expect(broadcasted).toHaveLength(2);
		expect(broadcasted[1]?.version).toBe(2);
		expect(broadcasted[1]?.token).toBe(rotated.token);
	});
});
