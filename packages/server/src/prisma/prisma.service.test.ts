import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "./prisma.service.js";

/**
 * 连接配置回归：libsql 默认 busy_timeout=0 会让写锁一持有读查询立即 SQLITE_BUSY，
 * 0.39.6 因此在升级期间全面登录超时。此处验证两道防线都真实落到连接上。
 */
describe("PrismaService SQLite 连接配置", () => {
	let dir: string;
	let service: PrismaService;
	const previousDatabaseUrl = process.env.DATABASE_URL;

	beforeAll(async () => {
		dir = mkdtempSync(join(tmpdir(), "vcpdeck-prisma-"));
		process.env.DATABASE_URL = pathToFileURL(join(dir, "test.db")).href;
		service = new PrismaService();
		await service.onModuleInit();
	});

	afterAll(async () => {
		await service.$disconnect();
		if (previousDatabaseUrl === undefined) {
			delete process.env.DATABASE_URL;
		} else {
			process.env.DATABASE_URL = previousDatabaseUrl;
		}
		// 清理尽力而为：Windows 上 WAL 的 -shm/-wal 句柄释放时机不可控，
		// 失败时保留临时目录交给系统回收，不让它掩盖连接配置的断言结论。
		try {
			rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		} catch {
			// 句柄未释放，保留临时目录
		}
	});

	it("连接级 busy_timeout 已注入，不再是 libsql 默认的 0", async () => {
		const rows = await service.$queryRawUnsafe<{ timeout: number }[]>(
			"PRAGMA busy_timeout",
		);
		expect(rows).toHaveLength(1);
		expect(Number(rows[0].timeout)).toBeGreaterThan(0);
	});

	it("journal_mode 切到 WAL（数据库文件级属性，重启后保持）", async () => {
		const rows = await service.$queryRawUnsafe<{ journal_mode: string }[]>(
			"PRAGMA journal_mode",
		);
		expect(rows[0].journal_mode.toLowerCase()).toBe("wal");
	});
});
