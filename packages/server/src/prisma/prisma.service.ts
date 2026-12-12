import { Injectable, type OnModuleInit } from "@nestjs/common";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "../../generated/client/index.js";
import { resolveDatabaseUrl } from "./database-url.js";

/**
 * SQLite 写锁等待上限（毫秒）。WAL 下写锁窗口极短，5s 足以吸收峰值竞争；
 * 不设则沿用 libsql 默认 0 —— 遇锁立即 SQLITE_BUSY，登录等读查询会成批超时。
 */
const SQLITE_BUSY_TIMEOUT_MS = 5_000;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
	constructor() {
		const factory = new PrismaLibSql(
			{ url: resolveDatabaseUrl(), timeout: SQLITE_BUSY_TIMEOUT_MS },
			{},
		);
		super({ adapter: factory });
	}

	async onModuleInit() {
		await this.$connect();
		await this.ensureWalJournalMode();
	}

	/**
	 * WAL 是数据库文件级属性，设置成功一次即持久生效（重启保持）。
	 * 它解除读写互斥；配合连接级 busy_timeout 才能同时消除读写阻塞与写写立即失败。
	 * 失败不阻断启动：只读卷或库被外部进程占用时，退回默认 journal 模式仍可服务。
	 */
	private async ensureWalJournalMode(): Promise<void> {
		try {
			await this.$queryRawUnsafe("PRAGMA journal_mode=WAL");
		} catch {
			// 无法切换时保持原模式，不因日志模式阻断服务启动
		}
	}
}
