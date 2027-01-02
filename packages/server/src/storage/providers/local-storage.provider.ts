import { Injectable } from "@nestjs/common";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rmdir, stat, unlink } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { randomUUID, createHmac } from "node:crypto";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import {
	StorageObjectNotFoundError,
	type StorageProvider,
	type FileMeta,
	type FileEntry,
} from "./storage-provider.interface.js";

const SIGN_UPLOAD_PREFIX = "upload";
const SIGN_DOWNLOAD_PREFIX = "download";

/**
 * 解析 local 存储根目录：绝对 baseDir 原样返回；相对 baseDir 锚定到
 * VCPDECK_APP_DIR（版本目录外，Launcher 场景下自更新切换版本不漂移）
 * 或 cwd（无 app-dir 的裸 node 快速验证，维持原行为）。
 */
export function resolveStorageBaseDir(
	raw: string | undefined,
	appDir = process.env.VCPDECK_APP_DIR,
): string {
	const base = raw || "./data/storage";
	return resolve(appDir || process.cwd(), base);
}

@Injectable()
export class LocalStorageProvider implements StorageProvider {
	private readonly baseDir: string;
	private readonly signSecret: string;

	constructor(config: Record<string, unknown> = {}) {
		this.baseDir = resolveStorageBaseDir(config.baseDir as string | undefined);
		this.signSecret = (config.signSecret as string) || randomUUID();
	}

	async upload(stream: Readable, meta: FileMeta): Promise<FileEntry> {
		return this.uploadToKey(stream, meta, this.makeKey(meta));
	}

	async uploadToKey(
		stream: Readable,
		meta: FileMeta,
		key: string,
	): Promise<FileEntry> {
		const filePath = resolve(this.baseDir, key);
		await mkdir(dirname(filePath), { recursive: true });
		await pipeline(stream, createWriteStream(filePath));
		return {
			...meta,
			key,
			storageKind: "local",
			createdAt: new Date(),
		};
	}

	async download(key: string): Promise<{ stream: Readable; meta: FileEntry }> {
		const filePath = resolve(this.baseDir, key);
		let st;
		try {
			st = await stat(filePath);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				throw new StorageObjectNotFoundError();
			}
			throw error;
		}
		const filename = key.split("/").pop() || key;
		return {
			stream: createReadStream(filePath),
			meta: {
				jobId: "",
				clientId: "",
				filename,
				size: st.size,
				key,
				storageKind: "local",
				// ponytail: birthtime 近似 createdAt，后续 File 表更准确
				createdAt: st.birthtime,
			},
		};
	}

	/** 校验并解析本地对象路径，防止 key 越界逃逸 baseDir。 */
	private resolveSafeKeyPath(key: string): string {
		const filePath = resolve(this.baseDir, key);
		const cmpBase =
			process.platform === "win32" ? this.baseDir.toLowerCase() : this.baseDir;
		const cmpPath =
			process.platform === "win32" ? filePath.toLowerCase() : filePath;
		const prefix = cmpBase.endsWith(sep) ? cmpBase : `${cmpBase}${sep}`;
		if (cmpPath !== cmpBase && !cmpPath.startsWith(prefix)) {
			throw new StorageObjectNotFoundError();
		}
		return filePath;
	}

	/** 读取本地存储对象大小与文件名（供 Range 预览使用）。 */
	async statKey(key: string): Promise<{ size: number; filename: string }> {
		const filePath = this.resolveSafeKeyPath(key);
		try {
			const st = await stat(filePath);
			return {
				size: st.size,
				filename: key.split("/").pop() || key,
			};
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				throw new StorageObjectNotFoundError();
			}
			throw error;
		}
	}

	/** 按字节范围流式读取本地对象。 */
	downloadRange(key: string, start: number, end: number): Readable {
		const filePath = this.resolveSafeKeyPath(key);
		return createReadStream(filePath, { start, end });
	}

	async delete(key: string): Promise<void> {
		const filePath = this.resolveSafeKeyPath(key);
		try {
			await unlink(filePath);
		} catch {
			// 文件已不存在，忽略
			return;
		}
		await this.pruneEmptyParents(dirname(filePath));
	}

	/** 探测本地对象是否存在且为常规文件；路径越界时返回 false。 */
	async existsKey(key: string): Promise<boolean> {
		let filePath: string;
		try {
			filePath = this.resolveSafeKeyPath(key);
		} catch {
			return false;
		}
		try {
			const st = await stat(filePath);
			return st.isFile();
		} catch {
			return false;
		}
	}

	/** 列出本地 baseDir 下所有常规文件（用于 GC 磁盘孤儿对账；跳过符号链接）。 */
	async listAllKeys(): Promise<
		Array<{ key: string; size: number; modifiedAt: Date }>
	> {
		const results: Array<{ key: string; size: number; modifiedAt: Date }> = [];
		const walk = async (dir: string): Promise<void> => {
			let entries;
			try {
				entries = await readdir(dir, { withFileTypes: true });
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
				throw error;
			}
			for (const entry of entries) {
				if (entry.isSymbolicLink()) continue;
				const full = resolve(dir, entry.name);
				if (entry.isDirectory()) {
					await walk(full);
				} else if (entry.isFile()) {
					const st = await stat(full);
					const rel = relative(this.baseDir, full).split(sep).join("/");
					if (rel) {
						results.push({
							key: rel,
							size: st.size,
							modifiedAt: st.mtime,
						});
					}
				}
			}
		};
		await walk(this.baseDir);
		return results;
	}

	/** 尝试清理已变空的父目录，绝不删除 baseDir 本身。 */
	private async pruneEmptyParents(startDir: string): Promise<void> {
		let current = startDir;
		const cmpBase =
			process.platform === "win32" ? this.baseDir.toLowerCase() : this.baseDir;
		while (true) {
			const cmpCurrent =
				process.platform === "win32" ? current.toLowerCase() : current;
			if (cmpCurrent === cmpBase || !cmpCurrent.startsWith(cmpBase)) break;
			try {
				await rmdir(current);
			} catch {
				break;
			}
			const parent = dirname(current);
			if (parent === current) break;
			current = parent;
		}
	}

	signDownloadUrl(key: string, expiresInSeconds: number): string {
		// ttlSeconds <= 0 表示永久链接（expires=0），由清理任务兜底回收
		const expiresAt =
			expiresInSeconds <= 0 ? 0 : Date.now() + expiresInSeconds * 1000;
		const sig = this.sign(`${SIGN_DOWNLOAD_PREFIX}:${key}:${expiresAt}`);
		return `expires=${expiresAt}&sig=${sig}`;
	}

	signUploadUrl(key: string, expiresInSeconds: number): string {
		const expiresAt = Date.now() + expiresInSeconds * 1000;
		const sig = this.sign(`${SIGN_UPLOAD_PREFIX}:${key}:${expiresAt}`);
		return `expires=${expiresAt}&sig=${sig}`;
	}

	verifyDownloadSignature(key: string, expiresAt: number, sig: string): boolean {
		// expires=0 为永久链接标记，不做时间校验
		if (expiresAt > 0 && Date.now() > expiresAt) return false;
		const expected = this.sign(`${SIGN_DOWNLOAD_PREFIX}:${key}:${expiresAt}`);
		return expected === sig;
	}

	verifyUploadSignature(key: string, expiresAt: number, sig: string): boolean {
		if (Date.now() > expiresAt) return false;
		const expected = this.sign(`${SIGN_UPLOAD_PREFIX}:${key}:${expiresAt}`);
		return expected === sig;
	}

	// ── internal ──
	private makeKey(meta: FileMeta): string {
		const safeFilename = meta.filename.replace(/[\\/:*?"<>|]/g, "_");
		return `${randomUUID()}/${safeFilename}`;
	}

	private sign(payload: string): string {
		return createHmac("sha256", this.signSecret).update(payload).digest("hex");
	}
}
