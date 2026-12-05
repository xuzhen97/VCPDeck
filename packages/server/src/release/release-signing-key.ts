/**
 * Release 签名私钥与托管数据目录的受管文件工具（Server 侧，ADR-0071）。
 *
 * 复用 `git-ssh-root-key.ts` 的安全边界：
 * - 数据根位于**版本目录外**（`<VCPDECK_APP_DIR|cwd>/data/release`），不落入 `apps/`；
 * - 显式 `VCPDECK_RELEASE_SIGNING_KEY_FILE` 只读优先；
 * - 拒绝经由符号链接或 junction 的路径；
 * - 仅接受有效 Ed25519 私钥，缺失不静默自动生成（避免破坏存量机器公钥）；
 * - 错误只暴露稳定安全码，不回显路径或私钥正文。
 */
import { spawnSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { ReleaseSigningErrorCode } from "@vcpdeck/shared";

/** 显式私钥文件路径环境变量；配置后只读使用，不回退默认路径。 */
export const RELEASE_SIGNING_KEY_FILE_ENV = "VCPDECK_RELEASE_SIGNING_KEY_FILE";

const SIGNING_KEY_FILENAME = "signing.key";
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const UNAVAILABLE_MESSAGE = "发布签名私钥不可用";

/** 已加载并校验通过的 Ed25519 发布签名密钥。 */
export interface LoadedReleaseSigningKey {
	privateKeyPem: string;
	publicKeyPem: string;
	keyFingerprint: string;
}

/** 受管文件权限收紧可选钩子（测试可注入）。 */
export interface ReleaseKeySecurityOptions {
	platform?: NodeJS.Platform;
	restrict?: (dir: string) => Promise<boolean>;
	currentUser?: () => string | null;
}

function signingKeyError(message: string): Error {
	return Object.assign(new Error(message), {
		code: ReleaseSigningErrorCode.KEY_UNAVAILABLE,
	});
}

function pathApi(platform: NodeJS.Platform) {
	return platform === "win32" ? win32 : posix;
}

/**
 * 解析 Server 托管的 release 数据根路径：`<VCPDECK_APP_DIR|cwd>/data/release`。
 * 强制拒绝落入 Launcher `apps/` 版本目录内。
 */
export function resolveReleaseDataRoot(
	env: NodeJS.ProcessEnv = process.env,
	cwd: string = process.cwd(),
	platform: NodeJS.Platform = process.platform,
): string {
	const appDir = env.VCPDECK_APP_DIR || cwd;
	const p = pathApi(platform);
	const dataRoot = p.resolve(p.join(appDir, "data"));
	const releaseRoot = p.resolve(p.join(appDir, "apps"));
	const comparable = (value: string) =>
		platform === "win32" ? value.toLowerCase() : value;
	const data = comparable(dataRoot);
	const releases = comparable(releaseRoot);
	if (data === releases || data.startsWith(`${releases}${p.sep}`)) {
		throw signingKeyError("发布数据根不得位于版本目录内");
	}
	return p.join(dataRoot, "release");
}

/** 解析签名私钥路径：显式环境变量优先，否则 `<dataRoot>/signing.key`。 */
export function resolveReleaseSigningKeyPath(
	env: NodeJS.ProcessEnv = process.env,
	cwd: string = process.cwd(),
	platform: NodeJS.Platform = process.platform,
): string {
	const explicit = env[RELEASE_SIGNING_KEY_FILE_ENV];
	if (typeof explicit === "string" && explicit.trim().length > 0) {
		return explicit.trim();
	}
	return pathApi(platform).join(
		resolveReleaseDataRoot(env, cwd, platform),
		SIGNING_KEY_FILENAME,
	);
}

/** 逐级检查祖先目录，拒绝符号链接或 Windows junction。 */
export async function assertNoSymlinkAncestors(
	dir: string,
	platform: NodeJS.Platform = process.platform,
): Promise<void> {
	const p = pathApi(platform);
	let current = p.resolve(dir);
	for (;;) {
		const info = await lstat(current).catch(() => null);
		if (info?.isSymbolicLink()) {
			throw signingKeyError("发布托管路径不得经过符号链接");
		}
		const parent = p.dirname(current);
		if (parent === current) return;
		current = parent;
	}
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
	input: {
		whoami?: () => string | null;
		env?: NodeJS.ProcessEnv;
	} = {},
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

function windowsGrantArgs(currentUser: string | null): string[] {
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

async function verifyDirWritable(dir: string): Promise<boolean> {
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

/** 收紧受管目录权限：POSIX 目录 0700，Windows 禁用继承并仅授权运行账户/SYSTEM/Administrators。 */
export async function restrictManagedDirPermissions(
	dir: string,
	options: ReleaseKeySecurityOptions = {},
): Promise<boolean> {
	const platform = options.platform ?? process.platform;
	if (options.restrict) {
		return options.restrict(dir);
	}
	if (platform === "win32") {
		const account = options.currentUser ? options.currentUser() : resolveWindowsServerAccount();
		const result = spawnSync("icacls", [dir, ...windowsGrantArgs(account)], {
			windowsHide: true,
			stdio: "ignore",
		});
		if (result.status !== 0) return false;
		return verifyDirWritable(dir);
	}
	try {
		await chmod(dir, DIR_MODE);
		const info = await stat(dir);
		return (info.mode & 0o777) === DIR_MODE;
	} catch {
		return false;
	}
}

/** 校验并解析 Ed25519 私钥 PEM，派生 SPKI 公钥与 SHA-256 指纹。 */
export function parseEd25519PrivateKeyPem(pem: string): LoadedReleaseSigningKey {
	if (typeof pem !== "string" || pem.trim().length === 0) {
		throw signingKeyError(UNAVAILABLE_MESSAGE);
	}
	try {
		const privateKey = createPrivateKey(pem);
		if (privateKey.asymmetricKeyType !== "ed25519") {
			throw signingKeyError(UNAVAILABLE_MESSAGE);
		}
		const publicKey = createPublicKey(privateKey);
		const publicKeyPem = publicKey
			.export({ type: "spki", format: "pem" })
			.toString();
		const spkiDer = publicKey.export({ type: "spki", format: "der" });
		const keyFingerprint = createHash("sha256").update(spkiDer).digest("hex");
		return {
			privateKeyPem: pem,
			publicKeyPem,
			keyFingerprint,
		};
	} catch (error) {
		if (
			error instanceof Error &&
			(error as { code?: string }).code === ReleaseSigningErrorCode.KEY_UNAVAILABLE
		) {
			throw error;
		}
		throw signingKeyError(UNAVAILABLE_MESSAGE);
	}
}

/**
 * 读取并校验发布签名私钥。
 * 文件不存在返回 `null`；任何符号链接、权限类型异常或非 Ed25519 内容均 fail closed 抛安全错误。
 */
export async function readReleaseSigningKey(
	keyPath: string,
	options: Pick<ReleaseKeySecurityOptions, "platform"> = {},
): Promise<LoadedReleaseSigningKey | null> {
	const platform = options.platform ?? process.platform;
	await assertNoSymlinkAncestors(pathApi(platform).dirname(keyPath), platform);
	const info = await lstat(keyPath).catch(() => null);
	if (info === null) return null;
	if (info.isSymbolicLink() || !info.isFile()) {
		throw signingKeyError(UNAVAILABLE_MESSAGE);
	}
	let pem: string;
	try {
		pem = await readFile(keyPath, "utf8");
	} catch (error) {
		if ((error as { code?: string }).code === "ENOENT") return null;
		throw signingKeyError(UNAVAILABLE_MESSAGE);
	}
	return parseEd25519PrivateKeyPem(pem);
}

/** 将受校验的 Ed25519 私钥原子写入受管目录（供测试或受控导入使用）。 */
export async function writeReleaseSigningKey(
	keyPath: string,
	pem: string,
	options: ReleaseKeySecurityOptions = {},
): Promise<LoadedReleaseSigningKey> {
	const parsed = parseEd25519PrivateKeyPem(pem);
	const platform = options.platform ?? process.platform;
	const p = pathApi(platform);
	const dir = p.dirname(keyPath);
	await assertNoSymlinkAncestors(dir, platform);
	await mkdir(dir, { recursive: true }).catch(() => {
		throw signingKeyError(UNAVAILABLE_MESSAGE);
	});
	if (!(await restrictManagedDirPermissions(dir, options))) {
		throw signingKeyError(UNAVAILABLE_MESSAGE);
	}
	const tempPath = p.join(dir, `.signing.key.${randomBytes(8).toString("hex")}.tmp`);
	let handle: Awaited<ReturnType<typeof open>> | null = null;
	try {
		handle = await open(tempPath, "wx", FILE_MODE);
		await handle.writeFile(parsed.privateKeyPem, "utf8");
		await handle.sync();
		await handle.close();
		handle = null;
		await rename(tempPath, keyPath);
		if (platform !== "win32") {
			await chmod(keyPath, FILE_MODE);
		}
		return parsed;
	} catch {
		throw signingKeyError(UNAVAILABLE_MESSAGE);
	} finally {
		await handle?.close().catch(() => {});
		await rm(tempPath, { force: true }).catch(() => {});
	}
}
