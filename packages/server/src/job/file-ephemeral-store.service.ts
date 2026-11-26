import { Injectable, type OnModuleDestroy } from "@nestjs/common";

interface EphemeralEntry {
	content: string;
	bytes: number;
	expiresAt: number;
}

const DEFAULT_TTL_MS = 60_000;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const SWEEP_INTERVAL_MS = 30_000;

/**
 * 文件读写正文的有界内存暂存（ADR-0066）。
 *
 * 用于避免 `file.writeText`、`file.readText`、`file.readRange` 的文件正文
 * 持久化进 SQLite；按单条 TTL 与总内存上限淘汰，Server 重启后自动清空。
 */
@Injectable()
export class FileEphemeralStoreService implements OnModuleDestroy {
	private readonly writeContents = new Map<string, EphemeralEntry>();
	private readonly readContents = new Map<string, EphemeralEntry>();
	private totalBytes = 0;
	private sweepTimer: ReturnType<typeof setInterval> | null = null;

	private ttlMs: number = DEFAULT_TTL_MS;
	private maxTotalBytes: number = MAX_TOTAL_BYTES;

	/** 无参构造确保 tsc emitDecoratorMetadata 不会为 NestJS 生成原始类型 DI 参数。 */
	constructor() {
		this.sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
		(this.sweepTimer as { unref?: () => void }).unref?.();
	}

	/** 供单元测试构造自定义 TTL 与内存上限的实例。 */
	static createForTest(
		ttlMs = DEFAULT_TTL_MS,
		maxTotalBytes = MAX_TOTAL_BYTES,
	): FileEphemeralStoreService {
		const instance = new FileEphemeralStoreService();
		instance.ttlMs = ttlMs;
		instance.maxTotalBytes = maxTotalBytes;
		return instance;
	}

	onModuleDestroy(): void {
		if (this.sweepTimer) {
			clearInterval(this.sweepTimer);
			this.sweepTimer = null;
		}
		this.writeContents.clear();
		this.readContents.clear();
		this.totalBytes = 0;
	}

	/** 暂存待下发的 `file.writeText` 正文。 */
	putWriteContent(jobId: string, content: string, now = Date.now()): void {
		this.putInto(this.writeContents, jobId, content, now);
	}

	/** 取出并消费待下发的 `file.writeText` 正文；不存在或已过期返回 undefined。 */
	takeWriteContent(jobId: string, now = Date.now()): string | undefined {
		const entry = this.writeContents.get(jobId);
		if (!entry) return undefined;
		this.writeContents.delete(jobId);
		this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
		if (entry.expiresAt <= now) return undefined;
		return entry.content;
	}

	/** 取消或清理时移除尚未消费的写入正文。 */
	deleteWriteContent(jobId: string): void {
		const entry = this.writeContents.get(jobId);
		if (!entry) return;
		this.writeContents.delete(jobId);
		this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
	}

	/** 暂存刚完成的 `file.readText` / `file.readRange` 读取结果正文。 */
	putReadContent(jobId: string, content: string, now = Date.now()): void {
		this.putInto(this.readContents, jobId, content, now);
	}

	/** 查询未过期的读取结果正文。 */
	getReadContent(jobId: string, now = Date.now()): string | undefined {
		const entry = this.readContents.get(jobId);
		if (!entry) return undefined;
		if (entry.expiresAt <= now) {
			this.readContents.delete(jobId);
			this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
			return undefined;
		}
		return entry.content;
	}

	/** 清理全部已过期条目；超限时按插入顺序淘汰最旧条目。 */
	sweep(now = Date.now()): void {
		for (const map of [this.writeContents, this.readContents]) {
			for (const [key, entry] of map.entries()) {
				if (entry.expiresAt <= now) {
					map.delete(key);
					this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
				}
			}
		}

		while (this.totalBytes > this.maxTotalBytes) {
			const oldestRead = this.readContents.entries().next();
			if (!oldestRead.done) {
				const [key, entry] = oldestRead.value;
				this.readContents.delete(key);
				this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
				continue;
			}
			const oldestWrite = this.writeContents.entries().next();
			if (!oldestWrite.done) {
				const [key, entry] = oldestWrite.value;
				this.writeContents.delete(key);
				this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
				continue;
			}
			break;
		}
	}

	private putInto(
		map: Map<string, EphemeralEntry>,
		jobId: string,
		content: string,
		now: number,
	): void {
		const existing = map.get(jobId);
		if (existing) {
			map.delete(jobId);
			this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
		}
		const bytes = Buffer.byteLength(content, "utf8");
		map.set(jobId, {
			content,
			bytes,
			expiresAt: now + this.ttlMs,
		});
		this.totalBytes += bytes;
		this.sweep(now);
	}
}
