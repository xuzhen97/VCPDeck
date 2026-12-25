import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** 落盘在 `<studioDataDir>/horon/login-<digest>.cache.json` 的 Horon 开局启动记忆热缓存。 */
export interface HoronLoginCacheEntry {
	savedAt: string;
	rulesVersion: string | null;
	output: string;
	stale: boolean;
}

/** 读取本地 `login` 热缓存（文件缺失、损坏或正文为空时返回 `null`）。 */
export function readHoronLoginCache(
	cachePath: string,
): HoronLoginCacheEntry | null {
	try {
		if (!existsSync(cachePath)) return null;
		const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as Partial<HoronLoginCacheEntry>;
		if (!parsed || typeof parsed !== "object") return null;
		const output = typeof parsed.output === "string" ? parsed.output.trim() : "";
		if (!output) return null;
		return {
			savedAt:
				typeof parsed.savedAt === "string" && parsed.savedAt.trim()
					? parsed.savedAt.trim()
					: "",
			rulesVersion:
				typeof parsed.rulesVersion === "string" && parsed.rulesVersion.trim()
					? parsed.rulesVersion.trim()
					: null,
			output,
			stale: Boolean(parsed.stale),
		};
	} catch {
		return null;
	}
}

/** 原子写入本地 `login` 热缓存。 */
export function writeHoronLoginCache(
	cachePath: string,
	entry: {
		output: string;
		rulesVersion?: string | null;
		stale?: boolean;
		savedAt?: string;
	},
): void {
	const trimmed = entry.output.trim();
	if (!trimmed) return;
	try {
		mkdirSync(dirname(cachePath), { recursive: true });
		const payload: HoronLoginCacheEntry = {
			savedAt: entry.savedAt ?? new Date().toISOString(),
			rulesVersion: entry.rulesVersion?.trim() || null,
			output: trimmed,
			stale: Boolean(entry.stale),
		};
		const tmp = `${cachePath}.${process.pid}.${Date.now()}.${Math.random()
			.toString(16)
			.slice(2, 6)}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
		renameSync(tmp, cachePath);
	} catch {
		/* 非阻塞本地缓存容错 */
	}
}

/** 写操作后标记本地 `login` 缓存为待刷新（保留旧内容以供断网/超时兜底）。 */
export function markHoronLoginCacheStale(cachePath: string): void {
	const existing = readHoronLoginCache(cachePath);
	if (!existing || existing.stale) return;
	writeHoronLoginCache(cachePath, {
		...existing,
		stale: true,
	});
}
