import { dirname, extname, resolve } from "node:path";
import type { Stats } from "node:fs";
import {
	access,
	chmod,
	chown,
	cp,
	lstat,
	mkdir,
	open,
	readdir,
	readFile,
	readlink,
	realpath,
	rename,
	rm,
	stat,
	unlink,
	writeFile,
} from "node:fs/promises";
import { homedir, platform, userInfo } from "node:os";
import { randomUUID } from "node:crypto";
import {
	FILE_RANGE_MAX_BYTES,
	FILE_TEXT_MAX_BYTES,
	FileErrorCode,
	type FileChangeResult,
	type FileEntry,
	type FileExecutionContext,
	type FileExecutionMode,
	type FileListResult,
	type FileReadRangeResult,
	type FileReadTextResult,
	type FileRootsResult,
	type FileShortcut,
	type FileStatResult,
} from "@vcpdeck/shared";
import { assertNotProtectedPath } from "./protected-paths.js";

const KNOWN_FILE_ERROR_CODES = new Set<string>(Object.values(FileErrorCode));

/** 将 Node/文件系统异常统一映射为稳定 FileErrorCode 与可读提示。 */
export function mapFsError(err: unknown): { code: string; message: string } {
	if (err && typeof err === "object") {
		const record = err as { code?: unknown; message?: unknown };
		if (
			typeof record.code === "string" &&
			KNOWN_FILE_ERROR_CODES.has(record.code)
		) {
			return {
				code: record.code,
				message:
					typeof record.message === "string" ? record.message : record.code,
			};
		}
		if (record.code === "ENOENT") {
			return { code: FileErrorCode.PATH_NOT_FOUND, message: "路径不存在" };
		}
		if (record.code === "EACCES" || record.code === "EPERM") {
			return {
				code: FileErrorCode.PERMISSION_DENIED,
				message: "权限不足，无法访问或修改该路径",
			};
		}
		if (record.code === "EBUSY" || record.code === "ETXTBSY") {
			return {
				code: FileErrorCode.FILE_BUSY,
				message: "文件正被其他进程占用",
			};
		}
		if (record.code === "EEXIST") {
			return {
				code: FileErrorCode.PATH_CONFLICT,
				message: "目标路径已存在",
			};
		}
		if (record.code === "EISDIR") {
			return {
				code: FileErrorCode.PATH_CONFLICT,
				message: "目标路径是目录，不能作为文件操作",
			};
		}
		if (typeof record.message === "string" && record.message.length > 0) {
			return { code: FileErrorCode.IO_ERROR, message: record.message };
		}
	}
	return { code: FileErrorCode.IO_ERROR, message: String(err) };
}

function toComparePath(p: string, isWin: boolean): string {
	const normalized = p.replace(/\\/g, "/");
	return isWin ? normalized.toLowerCase() : normalized;
}

function isEnoentError(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	const record = err as { code?: unknown; message?: unknown };
	return record.code === "ENOENT" || record.message === "ENOENT";
}

function isWithinRoot(
	candidate: string,
	root: string,
	isWin: boolean,
): boolean {
	const cmpCandidate = toComparePath(candidate, isWin);
	const cmpRoot = toComparePath(root, isWin);
	const prefix = cmpRoot.endsWith("/") ? cmpRoot : `${cmpRoot}/`;
	return cmpCandidate === cmpRoot || cmpCandidate.startsWith(prefix);
}

/**
 * 路径安全校验 + 规范化。
 * - Windows 比较时忽略大小写，但返回值保留原始大小写；
 * - 对已存在目标和不存在目标的最近已存在父链执行 symlink realpath 校验；
 * - `allowRoot = false` 时禁止直接对 rootDir 本身执行写、删、移。
 */
export async function resolveSafePath(
	rootDir: string,
	userPath: string,
	opts: { allowRoot?: boolean } = {},
): Promise<string> {
	const isWin = platform() === "win32";
	const resolvedRoot = resolve(rootDir).replace(/\\/g, "/");
	const resolved = resolve(resolvedRoot, userPath).replace(/\\/g, "/");

	if (!isWithinRoot(resolved, resolvedRoot, isWin)) {
		throw {
			code: FileErrorCode.PATH_NOT_ALLOWED,
			message: "Path escapes rootDir",
		};
	}

	if (
		opts.allowRoot === false &&
		toComparePath(resolved, isWin) === toComparePath(resolvedRoot, isWin)
	) {
		throw {
			code: FileErrorCode.PATH_NOT_ALLOWED,
			message: "Cannot modify root directory directly",
		};
	}

	// 先解析规范化 root 的真实路径（若存在）
	let realRoot = resolvedRoot;
	try {
		realRoot = (await realpath(resolvedRoot)).replace(/\\/g, "/");
	} catch {
		// 测试或特殊虚拟根不可 realpath 时回退 lexical root
	}

	// 1. 尝试对目标本身做 realpath（不在 try 内吞掉越界异常）
	let realTarget: string | null = null;
	let targetMissing = false;
	try {
		realTarget = (await realpath(resolved)).replace(/\\/g, "/");
	} catch (err) {
		if (isEnoentError(err)) {
			targetMissing = true;
		} else {
			// 其他错误（如权限不足）交由后续操作处理
		}
	}

	if (realTarget !== null) {
		if (
			!isWithinRoot(realTarget, resolvedRoot, isWin) &&
			!isWithinRoot(realTarget, realRoot, isWin)
		) {
			throw {
				code: FileErrorCode.PATH_NOT_ALLOWED,
				message: "Symlink escapes rootDir",
			};
		}
		return resolved;
	}

	// 2. 目标尚不存在时，沿父目录向上寻找最近已存在祖先并校验其 realpath
	if (targetMissing) {
		let current = dirname(resolved).replace(/\\/g, "/");
		for (let depth = 0; depth < 64; depth++) {
			if (!isWithinRoot(current, resolvedRoot, isWin)) break;
			try {
				const realParent = (await realpath(current)).replace(/\\/g, "/");
				if (
					!isWithinRoot(realParent, resolvedRoot, isWin) &&
					!isWithinRoot(realParent, realRoot, isWin)
				) {
					throw {
						code: FileErrorCode.PATH_NOT_ALLOWED,
						message: "Parent symlink escapes rootDir",
					};
				}
				break;
			} catch (err) {
				if (
					err &&
					typeof err === "object" &&
					(err as { code?: unknown }).code === FileErrorCode.PATH_NOT_ALLOWED
				) {
					throw err;
				}
				const next = dirname(current).replace(/\\/g, "/");
				if (next === current) break;
				current = next;
			}
		}
	}

	return resolved;
}

/** 构造当前执行进程的 FileExecutionContext 摘要。 */
export function getCurrentExecutionContext(
	modeOverride?: FileExecutionMode,
): FileExecutionContext {
	const currentPlatform = platform();
	if (currentPlatform === "win32") {
		let runAs = "unknown";
		try {
			runAs = userInfo().username;
		} catch {
			runAs = process.env.USERNAME || "unknown";
		}
		const isSystem =
			modeOverride === "windows-system" ||
			runAs.toUpperCase() === "SYSTEM" ||
			runAs.toUpperCase().endsWith("$");
		return {
			elevated: isSystem,
			mode: isSystem ? "windows-system" : "process",
			runAs: isSystem ? "SYSTEM" : runAs,
		};
	}

	const euid =
		typeof process.geteuid === "function" ? process.geteuid() : undefined;
	if (euid === 0) {
		return {
			elevated: true,
			mode: modeOverride ?? "direct-root",
			runAs: "root",
		};
	}
	let runAs = "unknown";
	try {
		runAs = userInfo().username;
	} catch {
		runAs = process.env.USER || process.env.LOGNAME || "unknown";
	}
	return {
		elevated: false,
		mode: modeOverride ?? "process",
		runAs,
	};
}

/** 发现客户端可访问的根目录列表（兼容旧调用）。 */
export async function discoverRoots(): Promise<string[]> {
	if (platform() === "win32") {
		const results = await Promise.allSettled(
			Array.from({ length: 26 }, (_, i) => {
				const drive = `${String.fromCharCode(65 + i)}:\\`;
				return access(drive).then(() => drive);
			}),
		);
		return results
			.filter(
				(r): r is PromiseFulfilledResult<string> => r.status === "fulfilled",
			)
			.map((r) => r.value);
	}
	try {
		await readdir("/");
		return ["/"];
	} catch {
		return [homedir()];
	}
}

/** 发现根目录、跨平台常用快捷入口与执行身份摘要。 */
export async function discoverRootsInfo(
	executionContext: FileExecutionContext = getCurrentExecutionContext(),
): Promise<FileRootsResult> {
	const roots = await discoverRoots();
	const shortcuts: FileShortcut[] = [];
	const currentPlatform = platform();

	if (currentPlatform === "win32") {
		const candidates: Array<{ label: string; rootDir: string; path: string; check: string }> = [];
		if (roots.includes("C:\\")) {
			candidates.push({
				label: "用户目录",
				rootDir: "C:\\",
				path: "Users",
				check: "C:\\Users",
			});
		}
		const home = homedir();
		const homeDrive = `${home.slice(0, 2)}\\`;
		if (roots.some((r) => r.toLowerCase() === homeDrive.toLowerCase())) {
			const rel = home.slice(3).replace(/\\/g, "/") || ".";
			candidates.push({
				label: "当前用户主目录",
				rootDir: roots.find((r) => r.toLowerCase() === homeDrive.toLowerCase())!,
				path: rel,
				check: home,
			});
		}
		for (const item of candidates) {
			try {
				await access(item.check);
				shortcuts.push({
					label: item.label,
					rootDir: item.rootDir,
					path: item.path,
				});
			} catch {
				// 不可访问则跳过
			}
		}
	} else {
		const rootDir = roots[0] ?? "/";
		if (rootDir === "/") {
			const posixCandidates: Array<{ label: string; path: string; abs: string }> = [
				{ label: "根目录", path: ".", abs: "/" },
				{ label: "root 主目录", path: "root", abs: "/root" },
				{ label: "用户目录", path: "home", abs: "/home" },
				{ label: "系统配置", path: "etc", abs: "/etc" },
				{ label: "应用目录", path: "opt", abs: "/opt" },
				{ label: "系统日志", path: "var/log", abs: "/var/log" },
			];
			for (const item of posixCandidates) {
				try {
					await access(item.abs);
					shortcuts.push({ label: item.label, rootDir: "/", path: item.path });
				} catch {
					// 跳过不存在或无权限目录
				}
			}
		} else {
			shortcuts.push({ label: "主目录", rootDir, path: "." });
		}
	}

	return { roots, shortcuts, executionContext };
}

function buildEntryMetadata(
	name: string,
	lst: Stats,
	targetStat: Stats | null,
	linkTarget?: string,
): FileEntry {
	const isSymlink =
		typeof lst.isSymbolicLink === "function" ? lst.isSymbolicLink() : false;
	const brokenSymlink = isSymlink && targetStat === null;
	const effective = targetStat ?? lst;
	const kind: "dir" | "file" = effective.isDirectory() ? "dir" : "file";
	const isWin = platform() === "win32";
	const modeNum = typeof lst.mode === "number" ? lst.mode : undefined;

	const entry: FileEntry = {
		name,
		kind,
		size: effective.size,
		mtime: effective.mtime.toISOString(),
		mtimeMs:
			typeof effective.mtimeMs === "number"
				? effective.mtimeMs
				: effective.mtime.getTime(),
	};
	if (isSymlink) {
		entry.isSymlink = true;
		if (linkTarget !== undefined) entry.linkTarget = linkTarget;
		if (brokenSymlink) entry.brokenSymlink = true;
	}
	if (!isWin && modeNum !== undefined) {
		entry.mode = (modeNum & 0o7777).toString(8).padStart(4, "0");
		if (typeof lst.uid === "number" && typeof lst.gid === "number") {
			entry.owner = `${lst.uid}:${lst.gid}`;
		}
	} else if (isWin && modeNum !== undefined) {
		entry.readonly = (modeNum & 0o200) === 0;
	}
	return entry;
}

async function readEntryByPath(
	name: string,
	fullPath: string,
): Promise<FileEntry> {
	const lst = await lstat(fullPath);
	const isSymlink =
		typeof lst.isSymbolicLink === "function" ? lst.isSymbolicLink() : false;
	if (!isSymlink) {
		return buildEntryMetadata(name, lst, lst);
	}
	const linkTarget = await readlink(fullPath).catch(() => undefined);
	const targetStat = await stat(fullPath).catch(() => null);
	return buildEntryMetadata(name, lst, targetStat, linkTarget);
}

/** 列出目录内容（包含符号链接与权限元数据）。 */
export async function listFiles(
	rootDir: string,
	userPath: string,
	executionContext?: FileExecutionContext,
): Promise<FileListResult> {
	const safe = await resolveSafePath(rootDir, userPath);
	const dirents = await readdir(safe, { withFileTypes: true });
	const results = await Promise.allSettled(
		dirents.map((d) => readEntryByPath(d.name, resolve(safe, d.name))),
	);
	const entries = results
		.filter(
			(r): r is PromiseFulfilledResult<FileEntry> => r.status === "fulfilled",
		)
		.map((r) => r.value);
	return {
		entries,
		...(executionContext ? { executionContext } : {}),
	};
}

/** 查询单个文件或目录元信息。 */
export async function statFile(
	rootDir: string,
	userPath: string,
	executionContext?: FileExecutionContext,
): Promise<FileStatResult> {
	const safe = await resolveSafePath(rootDir, userPath);
	const name = userPath.split(/[/\\]/).pop() || "";
	const entry = await readEntryByPath(name, safe);
	return {
		...entry,
		...(executionContext ? { executionContext } : {}),
	};
}

const MIME_BY_EXT: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
	".svg": "image/svg+xml",
	".avif": "image/avif",
	".bmp": "image/bmp",
	".ico": "image/x-icon",
	".pdf": "application/pdf",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".zip": "application/zip",
	".gz": "application/gzip",
	".tar": "application/x-tar",
	".exe": "application/vnd.microsoft.portable-executable",
	".dll": "application/x-msdownload",
	".so": "application/x-sharedlib",
};

function guessMimeByName(filePath: string): string {
	const ext = extname(filePath).toLowerCase();
	return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

function hasBinaryNullByte(buf: Buffer): boolean {
	const sampleLen = Math.min(buf.length, 8192);
	for (let i = 0; i < sampleLen; i++) {
		if (buf[i] === 0) return true;
	}
	return false;
}

/** 在线读取文本文件（先校验普通文件并嗅探二进制）。 */
export async function readTextFile(
	rootDir: string,
	userPath: string,
	maxBytes = FILE_TEXT_MAX_BYTES,
	executionContext?: FileExecutionContext,
): Promise<FileReadTextResult> {
	const limit = Math.min(maxBytes, FILE_TEXT_MAX_BYTES);
	const safe = await resolveSafePath(rootDir, userPath);
	const st = await stat(safe);
	if (!st.isFile()) {
		throw {
			code: FileErrorCode.UNSUPPORTED_FILE_TYPE,
			message: "仅支持读取普通文件",
		};
	}
	if (st.size > limit) {
		throw {
			code: FileErrorCode.SIZE_EXCEEDED,
			message: `File larger than ${limit} bytes`,
		};
	}
	const buf = await readFile(safe);
	const mtimeMs =
		typeof st.mtimeMs === "number" ? st.mtimeMs : st.mtime.getTime();
	if (hasBinaryNullByte(buf)) {
		return {
			content: "",
			size: st.size,
			mtimeMs,
			isBinary: true,
			mimeGuess: guessMimeByName(safe),
			...(executionContext ? { executionContext } : {}),
		};
	}
	const content = buf.toString("utf8");
	const lineEnding: "lf" | "crlf" = content.includes("\r\n") ? "crlf" : "lf";
	return {
		content,
		size: st.size,
		mtimeMs,
		isBinary: false,
		lineEnding,
		...(executionContext ? { executionContext } : {}),
	};
}

/**
 * 裁剪 Buffer 首尾不完整的多字节 UTF-8 序列，防止分页/尾查边界产生乱码。
 */
function trimUtf8Boundaries(
	buf: Buffer,
	hasPrefixBytes: boolean,
	hasSuffixBytes: boolean,
): { slice: Buffer; leadTrim: number } {
	let start = 0;
	let end = buf.length;

	if (hasPrefixBytes) {
		while (start < end && start < 4 && (buf[start]! & 0b1100_0000) === 0b1000_0000) {
			start++;
		}
	}

	if (hasSuffixBytes && end > start) {
		// 从末尾最多回退 3 个字节查找 UTF-8 起始字节并校验序列是否完整
		let seqStart = end - 1;
		while (
			seqStart >= start &&
			end - seqStart < 4 &&
			(buf[seqStart]! & 0b1100_0000) === 0b1000_0000
		) {
			seqStart--;
		}
		if (seqStart >= start) {
			const lead = buf[seqStart]!;
			let expectedLen = 1;
			if ((lead & 0b1110_0000) === 0b1100_0000) expectedLen = 2;
			else if ((lead & 0b1111_0000) === 0b1110_0000) expectedLen = 3;
			else if ((lead & 0b1111_1000) === 0b1111_0000) expectedLen = 4;
			if (end - seqStart < expectedLen) {
				end = seqStart;
			}
		}
	}

	return { slice: buf.subarray(start, end), leadTrim: start };
}

/** 分段/尾查只读接口，用于大日志文件秒开与翻页。 */
export async function readRangeFile(
	rootDir: string,
	userPath: string,
	opts: { offset?: number; length?: number; fromEnd?: boolean } = {},
	executionContext?: FileExecutionContext,
): Promise<FileReadRangeResult> {
	const safe = await resolveSafePath(rootDir, userPath);
	const st = await stat(safe);
	if (!st.isFile()) {
		throw {
			code: FileErrorCode.UNSUPPORTED_FILE_TYPE,
			message: "仅支持读取普通文件",
		};
	}
	const totalSize = st.size;
	const mtimeMs =
		typeof st.mtimeMs === "number" ? st.mtimeMs : st.mtime.getTime();
	const requestedLen = Math.min(opts.length ?? 131072, FILE_RANGE_MAX_BYTES);
	const rawOffset = opts.fromEnd
		? Math.max(0, totalSize - requestedLen)
		: Math.min(Math.max(0, opts.offset ?? 0), totalSize);
	const toRead = Math.min(requestedLen, Math.max(0, totalSize - rawOffset));

	const rawBuf = Buffer.allocUnsafe(toRead);
	let actualRead = 0;
	if (toRead > 0) {
		const fh = await open(safe, "r");
		try {
			while (actualRead < toRead) {
				const { bytesRead } = await fh.read(
					rawBuf,
					actualRead,
					toRead - actualRead,
					rawOffset + actualRead,
				);
				if (bytesRead === 0) break;
				actualRead += bytesRead;
			}
		} finally {
			await fh.close();
		}
	}

	const filled = rawBuf.subarray(0, actualRead);
	if (hasBinaryNullByte(filled)) {
		return {
			content: "",
			offset: rawOffset,
			length: actualRead,
			totalSize,
			hasMoreBefore: rawOffset > 0,
			hasMoreAfter: rawOffset + actualRead < totalSize,
			mtimeMs,
			isBinary: true,
			...(executionContext ? { executionContext } : {}),
		};
	}

	const { slice, leadTrim } = trimUtf8Boundaries(
		filled,
		rawOffset > 0,
		rawOffset + actualRead < totalSize,
	);
	const actualOffset = rawOffset + leadTrim;
	const actualLength = slice.length;
	return {
		content: slice.toString("utf8"),
		offset: actualOffset,
		length: actualLength,
		totalSize,
		hasMoreBefore: actualOffset > 0,
		hasMoreAfter: actualOffset + actualLength < totalSize,
		mtimeMs,
		isBinary: false,
		...(executionContext ? { executionContext } : {}),
	};
}

/**
 * 写入文本文件：
 * - 支持 `createOnly` 新建保护；
 * - 支持 `expectedMtimeMs` 乐观并发写冲突检测；
 * - 覆写已有文件保留 `mode` / `uid` / `gid` 与符号链接本身。
 */
export async function writeTextFile(
	rootDir: string,
	userPath: string,
	opts: {
		content: string;
		expectedMtimeMs?: number;
		force?: boolean;
		createOnly?: boolean;
	},
	executionContext?: FileExecutionContext,
): Promise<FileChangeResult> {
	const safe = await resolveSafePath(rootDir, userPath, { allowRoot: false });
	const contentBytes = Buffer.byteLength(opts.content, "utf8");
	if (contentBytes > FILE_TEXT_MAX_BYTES) {
		throw {
			code: FileErrorCode.SIZE_EXCEEDED,
			message: `Content exceeds ${FILE_TEXT_MAX_BYTES} bytes`,
		};
	}

	if (opts.createOnly) {
		try {
			await writeFile(safe, opts.content, { encoding: "utf8", flag: "wx" });
		} catch (err) {
			if ((err as NodeJS.ErrnoException)?.code === "EEXIST") {
				throw {
					code: FileErrorCode.PATH_CONFLICT,
					message: "目标文件已存在",
				};
			}
			throw err;
		}
		const after = await stat(safe);
		return {
			path: safe,
			size: after.size,
			mtimeMs:
				typeof after.mtimeMs === "number"
					? after.mtimeMs
					: after.mtime.getTime(),
			...(executionContext ? { executionContext } : {}),
		};
	}

	let targetPath = safe;
	let existingMeta: { mode: number; uid: number; gid: number; mtimeMs: number } | null =
		null;

	const lst = await lstat(safe).catch((err) => {
		if (isEnoentError(err)) return null;
		throw err;
	});

	if (lst) {
		if (lst.isDirectory()) {
			throw {
				code: FileErrorCode.PATH_CONFLICT,
				message: "目标路径是目录，不能作为文件写入",
			};
		}
		const isSymlink =
			typeof lst.isSymbolicLink === "function" ? lst.isSymbolicLink() : false;
		let targetStat = lst;
		if (isSymlink) {
			targetPath = (await realpath(safe).catch(() => safe)).replace(/\\/g, "/");
			targetStat = await stat(targetPath).catch(() => lst);
			if (targetStat.isDirectory()) {
				throw {
					code: FileErrorCode.PATH_CONFLICT,
					message: "符号链接指向目录，不能作为文件写入",
				};
			}
		}
		const mtimeMs =
			typeof targetStat.mtimeMs === "number"
				? targetStat.mtimeMs
				: targetStat.mtime.getTime();
		if (
			opts.expectedMtimeMs !== undefined &&
			!opts.force &&
			Math.abs(mtimeMs - opts.expectedMtimeMs) > 2
		) {
			throw {
				code: FileErrorCode.FILE_MODIFIED,
				message: "文件在编辑期间已被其他进程修改",
			};
		}
		existingMeta = {
			mode: targetStat.mode,
			uid: targetStat.uid,
			gid: targetStat.gid,
			mtimeMs,
		};
	}

	const tmpPath = `${targetPath}.vcpdeck-tmp-${randomUUID()}`;
	try {
		await writeFile(tmpPath, opts.content, "utf8");
		if (existingMeta) {
			await chmod(tmpPath, existingMeta.mode & 0o7777).catch(() => {});
			if (
				platform() !== "win32" &&
				typeof existingMeta.uid === "number" &&
				typeof existingMeta.gid === "number"
			) {
				await chown(tmpPath, existingMeta.uid, existingMeta.gid).catch(() => {});
			}
		}
		await rename(tmpPath, targetPath);
	} catch (err) {
		await unlink(tmpPath).catch(() => {});
		throw err;
	}

	const after = await stat(targetPath).catch(() => null);
	return {
		path: safe,
		size: after?.size ?? contentBytes,
		mtimeMs: after
			? typeof after.mtimeMs === "number"
				? after.mtimeMs
				: after.mtime.getTime()
			: Date.now(),
		...(executionContext ? { executionContext } : {}),
	};
}

/** 创建目录。 */
export async function mkdirFile(
	rootDir: string,
	userPath: string,
	executionContext?: FileExecutionContext,
): Promise<FileChangeResult> {
	const safe = await resolveSafePath(rootDir, userPath, { allowRoot: false });
	await mkdir(safe, { recursive: true });
	return {
		path: safe,
		...(executionContext ? { executionContext } : {}),
	};
}

/** 删除文件或目录（受关键路径硬红线保护）。 */
export async function deleteFile(
	rootDir: string,
	userPath: string,
	recursive = false,
	executionContext?: FileExecutionContext,
): Promise<FileChangeResult> {
	const safe = await resolveSafePath(rootDir, userPath, { allowRoot: false });
	assertNotProtectedPath(safe, "delete");
	if (!recursive) {
		const st = await lstat(safe).catch(() => null);
		if (st?.isDirectory()) {
			const ents = await readdir(safe);
			if (ents.length > 0) {
				throw {
					code: FileErrorCode.PATH_CONFLICT,
					message: "Directory not empty; set recursive=true",
				};
			}
		}
	}
	await rm(safe, { recursive, force: true });
	return {
		path: safe,
		...(executionContext ? { executionContext } : {}),
	};
}

/** 移动/重命名文件或目录（支持 EXDEV 跨设备降级复制后删除）。 */
export async function moveFile(
	rootDir: string,
	source: string,
	destination: string,
	overwrite = false,
	executionContext?: FileExecutionContext,
): Promise<FileChangeResult> {
	const src = await resolveSafePath(rootDir, source, { allowRoot: false });
	const dest = await resolveSafePath(rootDir, destination, { allowRoot: false });
	assertNotProtectedPath(src, "move");

	if (!overwrite) {
		try {
			await lstat(dest);
			throw {
				code: FileErrorCode.PATH_CONFLICT,
				message: "Destination exists; set overwrite=true",
			};
		} catch (err) {
			if (
				err &&
				typeof err === "object" &&
				(err as { code?: unknown }).code === FileErrorCode.PATH_CONFLICT
			) {
				throw err;
			}
			// dest 不存在则继续
		}
	}

	try {
		await rename(src, dest);
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code === "EXDEV") {
			await cp(src, dest, {
				recursive: true,
				force: overwrite,
				preserveTimestamps: true,
			});
			await rm(src, { recursive: true, force: true });
		} else {
			throw err;
		}
	}
	return {
		path: dest,
		...(executionContext ? { executionContext } : {}),
	};
}
