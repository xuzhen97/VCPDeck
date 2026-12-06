/**
 * MCP 上游凭据受管根密钥管理（Server 侧，ADR-0068）。
 *
 * 根密钥位于版本目录外的数据根（`<VCPDECK_APP_DIR|cwd>/data/mcp/root.key`），
 * 显式 `VCPDECK_MCP_KEY_FILE` 优先且只读；已有密文而根密钥缺失/损坏时 fail closed。
 */
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmod, link, lstat, mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { MCP_ERROR_CODES } from "@vcpdeck/shared";
import { MCP_KEY_FILE_ENV, mcpServiceError } from "./mcp-crypto.js";

const MCP_ROOT_KEY_BYTES = 32;
const ROOT_KEY_FILE = "root.key";
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const UNAVAILABLE_MESSAGE = "MCP 根密钥不可用";

export interface McpRootKeyOptions {
	platform?: NodeJS.Platform;
	restrict?: (dir: string) => Promise<boolean>;
	randomKey?: () => Buffer;
	currentUser?: () => string | null;
	errorCode?: string;
}

function keyUnavailable(
	message = UNAVAILABLE_MESSAGE,
	code: string = MCP_ERROR_CODES.KEY_UNAVAILABLE,
): Error {
	return mcpServiceError(code, message, 503);
}

function pathApi(platform: NodeJS.Platform) {
	return platform === "win32" ? win32 : posix;
}

/** 解析受管根密钥路径（支持指定数据子目录与显式覆盖环境变量）。 */
export function resolveManagedRootKeyPath(
	config: {
		subdir: string;
		envVar: string;
		errorCode?: string;
	},
	env: NodeJS.ProcessEnv = process.env,
	cwd: string = process.cwd(),
	platform: NodeJS.Platform = process.platform,
): string {
	const explicit = env[config.envVar];
	if (typeof explicit === "string" && explicit.length > 0) return explicit;
	const appDir = env.VCPDECK_APP_DIR || cwd;
	const p = pathApi(platform);
	const dataRoot = p.resolve(p.join(appDir, "data"));
	const releaseRoot = p.resolve(p.join(appDir, "apps"));
	const comparable = (value: string) =>
		platform === "win32" ? value.toLowerCase() : value;
	const data = comparable(dataRoot);
	const releases = comparable(releaseRoot);
	if (data === releases || data.startsWith(`${releases}${p.sep}`)) {
		throw keyUnavailable(
			"受管根密钥数据根不得位于版本目录内",
			config.errorCode,
		);
	}
	return p.join(dataRoot, config.subdir, ROOT_KEY_FILE);
}

/** 解析 MCP 根密钥路径。 */
export function resolveMcpRootKeyPath(
	env: NodeJS.ProcessEnv = process.env,
	cwd: string = process.cwd(),
	platform: NodeJS.Platform = process.platform,
): string {
	return resolveManagedRootKeyPath(
		{
			subdir: "mcp",
			envVar: MCP_KEY_FILE_ENV,
			errorCode: MCP_ERROR_CODES.KEY_UNAVAILABLE,
		},
		env,
		cwd,
		platform,
	);
}

/** 是否配置了显式只读环境变量路径。 */
export function isExplicitMcpRootKey(
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	const explicit = env[MCP_KEY_FILE_ENV];
	return typeof explicit === "string" && explicit.length > 0;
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
			throw keyUnavailable("MCP 根密钥路径不得经过符号链接");
		}
		const parent = p.dirname(current);
		if (parent === current) return;
		current = parent;
	}
}

function decodeRootKey(content: string): Buffer {
	const trimmed = content.trim();
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
		throw keyUnavailable();
	}
	const key = Buffer.from(trimmed, "base64");
	if (key.length !== MCP_ROOT_KEY_BYTES || key.toString("base64") !== trimmed) {
		throw keyUnavailable();
	}
	return key;
}

/** 读取已有受管根密钥；仅文件不存在返回 null，其余异常 fail closed。 */
export async function readMcpRootKey(
	path: string,
	options: Pick<McpRootKeyOptions, "platform"> = {},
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
	return decodeRootKey(content);
}

function isGrantableAccountName(value: string): boolean {
	return (
		value.length > 0 &&
		!value.includes('"') &&
		!value.includes(":") &&
		!value.includes("/")
	);
}

function resolveWindowsServerAccount(
	input: { whoami?: () => string | null; env?: NodeJS.ProcessEnv } = {},
): string | null {
	const whoami =
		input.whoami ??
		(() => {
			const result = spawnSync("whoami", [], {
				windowsHide: true,
				encoding: "utf8",
			});
			return result.status === 0 && typeof result.stdout === "string"
				? result.stdout.trim()
				: null;
		});
	const fromWhoami = whoami();
	if (fromWhoami && isGrantableAccountName(fromWhoami)) return fromWhoami;
	const env = input.env ?? process.env;
	const name = env.USERNAME?.trim();
	if (!name) return null;
	const domain = env.USERDOMAIN?.trim();
	const candidate = domain ? `${domain}\\${name}` : name;
	return isGrantableAccountName(candidate) ? candidate : null;
}

function windowsRootKeyGrantArgs(currentUser: string | null): string[] {
	const args = [
		"/inheritance:r",
		"/grant:r",
		"SYSTEM:(OI)(CI)F",
		"Administrators:(OI)(CI)F",
	];
	if (currentUser && isGrantableAccountName(currentUser)) {
		args.push(`${currentUser}:(OI)(CI)F`);
	}
	return args;
}

async function verifyRootKeyDirWritable(dir: string): Promise<boolean> {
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

const restrictChains = new Map<string, Promise<unknown>>();

async function serializeByDir<T>(dir: string, task: () => Promise<T>): Promise<T> {
	const previous = restrictChains.get(dir) ?? Promise.resolve();
	const run = previous.then(() => task());
	const guarded = run.catch(() => {});
	restrictChains.set(dir, guarded);
	try {
		return await run;
	} finally {
		if (restrictChains.get(dir) === guarded) restrictChains.delete(dir);
	}
}

async function defaultRestrictPermissions(
	dir: string,
	platform: NodeJS.Platform,
	currentUser?: () => string | null,
): Promise<boolean> {
	if (platform === "win32") {
		const result = spawnSync(
			"icacls",
			[dir, ...windowsRootKeyGrantArgs((currentUser ?? resolveWindowsServerAccount)())],
			{ windowsHide: true, stdio: "ignore" },
		);
		if (result.status !== 0) return false;
		return verifyRootKeyDirWritable(dir);
	}
	try {
		await chmod(dir, DIR_MODE);
		const info = await stat(dir);
		return (info.mode & 0o777) === DIR_MODE;
	} catch {
		return false;
	}
}

/** 首次发布受管根密钥；已有合法密钥则只读复用。 */
export async function createMcpRootKey(
	path: string,
	options: McpRootKeyOptions = {},
): Promise<Buffer> {
	const errorCode = options.errorCode ?? MCP_ERROR_CODES.KEY_UNAVAILABLE;
	const platform = options.platform ?? process.platform;
	const p = pathApi(platform);
	const dir = p.dirname(path);
	await assertNoSymlinkAncestors(dir, platform).catch(() => {
		throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
	});
	await mkdir(dir, { recursive: true }).catch(() => {
		throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
	});
	const dirInfo = await lstat(dir).catch(() => null);
	if (dirInfo === null || dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
		throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
	}

	const existing = await readMcpRootKey(path, { platform }).catch(() => {
		throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
	});
	if (existing) return existing;

	const restrict =
		options.restrict ??
		((target: string) =>
			defaultRestrictPermissions(target, platform, options.currentUser));
	if (!(await serializeByDir(dir, () => restrict(dir)))) {
		throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
	}

	const key = (options.randomKey ?? (() => randomBytes(MCP_ROOT_KEY_BYTES)))();
	if (key.length !== MCP_ROOT_KEY_BYTES) {
		throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
	}
	const payload = `${key.toString("base64")}\n`;
	const temp = p.join(dir, `.root.key.${randomBytes(8).toString("hex")}.tmp`);
	let handle: Awaited<ReturnType<typeof open>> | null = null;
	try {
		handle = await open(temp, "wx", FILE_MODE);
		await handle.writeFile(payload, "utf8");
		await handle.sync();
		await handle.close();
		handle = null;
		try {
			await link(temp, path);
		} catch {
			const winner = await readMcpRootKey(path, { platform });
			if (winner) return winner;
			throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
		}
		const published = await readMcpRootKey(path, { platform });
		if (!published || !published.equals(key)) {
			throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
		}
		return published;
	} catch (error) {
		if (
			error instanceof Error &&
			(error as { code?: string }).code === errorCode
		) {
			throw error;
		}
		throw keyUnavailable(UNAVAILABLE_MESSAGE, errorCode);
	} finally {
		await handle?.close().catch(() => {});
		await rm(temp, { force: true }).catch(() => {});
	}
}
