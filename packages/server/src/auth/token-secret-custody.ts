/**
 * 访问 Token 服务端加密托管与独立根密钥管理（ADR-0072）。
 *
 * - 根密钥位于版本目录外的数据根（`<VCPDECK_APP_DIR|cwd>/data/auth/token-secret.key`），
 *   显式 `VCPDECK_AUTH_TOKEN_KEY_FILE` 只读优先，不回退默认路径；
 * - 拒绝路径上的符号链接或 Windows junction，收紧目录/文件权限；
 * - 使用 AES-256-GCM（12 字节随机 IV + 16 字节 authTag）加解密 `Credential.encryptedToken`，
 *   密钥缺失、损坏或密文篡改一律 fail closed，不泄露路径与密钥正文。
 */
import { spawnSync } from "node:child_process";
import {
	createCipheriv,
	createDecipheriv,
	randomBytes,
} from "node:crypto";
import {
	chmod,
	link,
	lstat,
	mkdir,
	open,
	readFile,
	rm,
	stat,
} from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { AuthTokenErrorCode } from "@vcpdeck/shared";

/** 显式外部 Token 根密钥文件路径环境变量（只读使用）。 */
export const AUTH_TOKEN_KEY_FILE_ENV = "VCPDECK_AUTH_TOKEN_KEY_FILE";

const TOKEN_KEY_FILENAME = "token-secret.key";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const CIPHER_PREFIX = "v1:";

/** Token 加密托管稳定领域错误。 */
export class AuthTokenCustodyError extends Error {
	constructor(
		readonly code: AuthTokenErrorCode,
		message: string,
		readonly statusCode: number,
	) {
		super(message);
		this.name = "AuthTokenCustodyError";
	}
}

export interface AuthTokenKeyOptions {
	platform?: NodeJS.Platform;
	restrict?: (dir: string) => Promise<boolean>;
	randomKey?: () => Buffer;
	currentUser?: () => string | null;
	explicit?: boolean;
}

function keyUnavailable(message = "Token 托管根密钥不可用"): AuthTokenCustodyError {
	return new AuthTokenCustodyError(
		AuthTokenErrorCode.KEY_UNAVAILABLE,
		message,
		503,
	);
}

function pathApi(platform: NodeJS.Platform) {
	return platform === "win32" ? win32 : posix;
}

/** 是否配置了显式只读环境变量路径。 */
export function isExplicitAuthTokenKey(
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	const explicit = env[AUTH_TOKEN_KEY_FILE_ENV];
	return typeof explicit === "string" && explicit.trim().length > 0;
}

/** 解析 Token 托管根密钥路径；严禁落入版本目录 `apps/` 内。 */
export function resolveAuthTokenKeyPath(
	env: NodeJS.ProcessEnv = process.env,
	cwd: string = process.cwd(),
	platform: NodeJS.Platform = process.platform,
): string {
	const explicit = env[AUTH_TOKEN_KEY_FILE_ENV];
	if (typeof explicit === "string" && explicit.trim().length > 0) {
		return explicit.trim();
	}
	const appDir = env.VCPDECK_APP_DIR || cwd;
	const p = pathApi(platform);
	const dataRoot = p.resolve(p.join(appDir, "data"));
	const releaseRoot = p.resolve(p.join(appDir, "apps"));
	const comparable = (value: string) =>
		platform === "win32" ? value.toLowerCase() : value;
	const data = comparable(dataRoot);
	const releases = comparable(releaseRoot);
	if (data === releases || data.startsWith(`${releases}${p.sep}`)) {
		throw keyUnavailable("Token 托管数据根不得位于版本目录内");
	}
	return p.join(dataRoot, "auth", TOKEN_KEY_FILENAME);
}

async function assertNoSymlinkAncestors(
	dir: string,
	platform: NodeJS.Platform,
): Promise<void> {
	const p = pathApi(platform);
	let current = p.resolve(dir);
	for (;;) {
		const info = await lstat(current).catch(() => null);
		if (info?.isSymbolicLink()) {
			throw keyUnavailable("Token 托管路径不得经过符号链接");
		}
		const parent = p.dirname(current);
		if (parent === current) return;
		current = parent;
	}
}

function decodeKey(content: string): Buffer {
	const trimmed = content.trim();
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
		throw keyUnavailable();
	}
	const key = Buffer.from(trimmed, "base64");
	if (key.length !== KEY_BYTES || key.toString("base64") !== trimmed) {
		throw keyUnavailable();
	}
	return key;
}

/** 只读读取已有 Token 托管根密钥；仅 ENOENT 返回 null，其余异常 fail closed。 */
export async function readAuthTokenKey(
	path: string,
	options: Pick<AuthTokenKeyOptions, "platform"> = {},
): Promise<Buffer | null> {
	const platform = options.platform ?? process.platform;
	await assertNoSymlinkAncestors(pathApi(platform).dirname(path), platform);
	const info = await lstat(path).catch(() => null);
	if (info === null) return null;
	if (info.isSymbolicLink() || !info.isFile()) {
		throw keyUnavailable();
	}
	let content: string;
	try {
		content = await readFile(path, "utf8");
	} catch (error) {
		if ((error as { code?: string }).code === "ENOENT") return null;
		throw keyUnavailable();
	}
	return decodeKey(content);
}

function isGrantableAccountName(value: string): boolean {
	return (
		value.length > 0 &&
		!value.includes('"') &&
		!value.includes(":") &&
		!value.includes("/")
	);
}

function resolveWindowsServerAccount(): string | null {
	const result = spawnSync("whoami", [], {
		windowsHide: true,
		encoding: "utf8",
	});
	const whoami =
		result.status === 0 && typeof result.stdout === "string"
			? result.stdout.trim()
			: null;
	if (whoami && isGrantableAccountName(whoami)) return whoami;
	const name = process.env.USERNAME?.trim();
	if (!name) return null;
	const domain = process.env.USERDOMAIN?.trim();
	const candidate = domain ? `${domain}\\${name}` : name;
	return isGrantableAccountName(candidate) ? candidate : null;
}

async function restrictDirectoryPermissions(
	dir: string,
	platform: NodeJS.Platform,
	currentUser?: () => string | null,
): Promise<boolean> {
	if (platform === "win32") {
		const account = (currentUser ?? resolveWindowsServerAccount)();
		const args = [
			dir,
			"/inheritance:r",
			"/grant:r",
			"SYSTEM:(OI)(CI)F",
			"Administrators:(OI)(CI)F",
		];
		if (account && isGrantableAccountName(account)) {
			args.push(`${account}:(OI)(CI)F`);
		}
		const acl = spawnSync("icacls", args, {
			windowsHide: true,
			stdio: "ignore",
		});
		if (acl.status !== 0) return false;
		const probe = join(dir, `.acl-probe.${randomBytes(8).toString("hex")}`);
		try {
			const handle = await open(probe, "wx");
			await handle.close();
			await rm(probe, { force: true });
			return true;
		} catch {
			await rm(probe, { force: true }).catch(() => {});
			return false;
		}
	}
	try {
		await chmod(dir, DIR_MODE);
		const info = await stat(dir);
		return (info.mode & 0o777) === DIR_MODE;
	} catch {
		return false;
	}
}

/** 读取或首次原子发布 Token 托管根密钥；显式只读路径缺失时 fail closed。 */
export async function ensureAuthTokenKey(
	path: string,
	options: AuthTokenKeyOptions = {},
): Promise<Buffer> {
	const platform = options.platform ?? process.platform;
	const existing = await readAuthTokenKey(path, { platform });
	if (existing) return existing;
	if (options.explicit) {
		throw keyUnavailable("显式指定的 Token 托管根密钥不存在");
	}

	const p = pathApi(platform);
	const dir = p.dirname(path);
	await mkdir(dir, { recursive: true }).catch(() => {
		throw keyUnavailable();
	});
	const dirInfo = await lstat(dir).catch(() => null);
	if (dirInfo === null || dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
		throw keyUnavailable();
	}

	const restrict =
		options.restrict ??
		((target: string) =>
			restrictDirectoryPermissions(target, platform, options.currentUser));
	if (!(await restrict(dir))) {
		throw keyUnavailable();
	}

	const key = (options.randomKey ?? (() => randomBytes(KEY_BYTES)))();
	if (key.length !== KEY_BYTES) {
		throw keyUnavailable();
	}

	const temp = p.join(
		dir,
		`.token-secret.key.${randomBytes(8).toString("hex")}.tmp`,
	);
	let handle: Awaited<ReturnType<typeof open>> | null = null;
	try {
		handle = await open(temp, "wx", FILE_MODE);
		await handle.writeFile(`${key.toString("base64")}\n`, "utf8");
		await handle.sync();
		await handle.close();
		handle = null;
		try {
			await link(temp, path);
		} catch {
			const winner = await readAuthTokenKey(path, { platform });
			if (winner) return winner;
			throw keyUnavailable();
		}
		const published = await readAuthTokenKey(path, { platform });
		if (!published || !published.equals(key)) {
			throw keyUnavailable();
		}
		return published;
	} catch (error) {
		if (error instanceof AuthTokenCustodyError) throw error;
		throw keyUnavailable();
	} finally {
		await handle?.close().catch(() => {});
		await rm(temp, { force: true }).catch(() => {});
	}
}

/** 使用 AES-256-GCM 加密访问 Token 明文。 */
export function encryptAuthToken(plaintext: string, key: Buffer): string {
	if (key.length !== KEY_BYTES || !plaintext) {
		throw keyUnavailable();
	}
	const iv = randomBytes(IV_BYTES);
	const gcm = createCipheriv("aes-256-gcm", key, iv);
	const body = Buffer.concat([gcm.update(plaintext, "utf8"), gcm.final()]);
	return `${CIPHER_PREFIX}${Buffer.concat([iv, gcm.getAuthTag(), body]).toString("base64")}`;
}

/** 解密并校验 AES-256-GCM 托管的 Token 密文；篡改或格式损坏一律 fail closed。 */
export function decryptAuthToken(stored: string, key: Buffer): string {
	if (key.length !== KEY_BYTES || !stored.startsWith(CIPHER_PREFIX)) {
		throw keyUnavailable();
	}
	const encoded = stored.slice(CIPHER_PREFIX.length);
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
		throw keyUnavailable();
	}
	const raw = Buffer.from(encoded, "base64");
	if (raw.length <= IV_BYTES + TAG_BYTES) {
		throw keyUnavailable();
	}
	const iv = raw.subarray(0, IV_BYTES);
	const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
	const gcm = createDecipheriv("aes-256-gcm", key, iv, {
		authTagLength: TAG_BYTES,
	});
	gcm.setAuthTag(tag);
	try {
		return Buffer.concat([
			gcm.update(raw.subarray(IV_BYTES + TAG_BYTES)),
			gcm.final(),
		]).toString("utf8");
	} catch {
		throw keyUnavailable("Token 密文校验失败或托管根密钥不匹配");
	}
}
