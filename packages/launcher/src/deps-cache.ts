/**
 * 目标机运行依赖缓存与挂接（ADR-0067）：
 * - bundled：依赖随包自带，直接放行；
 * - vendored：按本机平台选择包内 `native/<platform>/node_modules` 并挂接；
 * - npm：校验签名的 package.json + package-lock.json 哈希，命中 `<appDir>/deps/` 缓存则零网络挂接，
 *   未命中则用受管 Node 的 npm-cli.js 执行 `npm ci --omit=dev --ignore-scripts`。
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import {
	ReleaseArtifactErrorCode,
	parseReleaseArtifactDeps,
	type ReleaseArtifactDeps,
	type RuntimePlatform,
	type UpdateManifest,
} from "@vcpdeck/shared";

const execFileAsync = promisify(execFile);

const STAGING_MAX_AGE_MS = 24 * 60 * 60 * 1_000;
const NPM_CI_TIMEOUT_MS = 300_000;
const DEFAULT_REGISTRIES = [
	"https://registry.npmmirror.com",
	"https://registry.npmjs.org",
] as const;

type ArtifactErrorCode =
	(typeof ReleaseArtifactErrorCode)[keyof typeof ReleaseArtifactErrorCode];

/** 携带稳定错误码的依赖准备异常（消息不含路径密钥或外部日志细节）。 */
export class DepsInstallError extends Error {
	readonly code: ArtifactErrorCode;

	constructor(code: ArtifactErrorCode, message: string) {
		super(message);
		this.name = "DepsInstallError";
		this.code = code;
	}
}

export interface RunNpmCiOptions {
	nodePath: string;
	npmCliPath: string;
	cwd: string;
	cacheDir: string;
	registry: string;
}

export interface EnsureArtifactDepsOptions {
	appDir: string;
	versionDir: string;
	role: "server" | "client";
	runtimePlatform: RuntimePlatform;
	nodePath: string;
	nodeMajor: number;
	manifest: UpdateManifest;
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	/** 当系统 Node 缺少同源 npm-cli.js 时，用于获取带 npm 的受管 Node 运行时路径。 */
	ensureNpmNode?: () => Promise<string>;
	/** 测试注入：执行 npm ci。 */
	runNpmCi?: (opts: RunNpmCiOptions) => Promise<void>;
}

/** 计算 package.json + package-lock.json 的规范化哈希，构建端与目标机共用同一公式。 */
export function computeDepsHash(
	packageJsonBytes: Buffer,
	lockfileBytes: Buffer,
): string {
	return createHash("sha256")
		.update(packageJsonBytes)
		.update(Buffer.from([0]))
		.update(lockfileBytes)
		.digest("hex");
}

/** 生成目标机 `<appDir>/deps/` 缓存键。 */
export function depsCacheKey(
	role: "server" | "client",
	runtimePlatform: RuntimePlatform,
	nodeMajor: number,
	hash: string,
): string {
	return `${role}-${runtimePlatform}-n${nodeMajor}-${hash.slice(0, 16)}`;
}

/** 解析受管 Node 对应的 `npm-cli.js` 路径，不依赖宿主机 PATH。 */
export function resolveNpmCliPath(
	nodePath: string,
	platform: NodeJS.Platform = process.platform,
	existsImpl: (p: string) => boolean = existsSync,
): string | null {
	const binDir = dirname(nodePath);
	const candidates =
		platform === "win32"
			? [join(binDir, "node_modules", "npm", "bin", "npm-cli.js")]
			: [
					join(binDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
					"/usr/share/nodejs/npm/bin/npm-cli.js",
					"/usr/lib/node_modules/npm/bin/npm-cli.js",
				];
	for (const candidate of candidates) {
		if (existsImpl(candidate)) return candidate;
	}
	return null;
}

function resolveContained(rootDir: string, rel: string): string {
	const root = resolve(rootDir);
	const target = resolve(root, rel);
	if (target !== root && !target.startsWith(root + sep)) {
		throw new DepsInstallError(
			ReleaseArtifactErrorCode.MANIFEST_PATH_UNSAFE,
			"依赖路径越界",
		);
	}
	return target;
}

/** 安全移除既有 `node_modules`（含 Windows junction / Unix symlink）而不触及目标目录。 */
function removeExistingLinkOrDir(targetPath: string): void {
	let stat: ReturnType<typeof lstatSync> | null = null;
	try {
		stat = lstatSync(targetPath);
	} catch {
		return;
	}
	if (stat.isSymbolicLink()) {
		unlinkSync(targetPath);
		return;
	}
	rmSync(targetPath, { recursive: true, force: true });
}

/** 创建目录链接（Linux 用 dir symlink，Windows 用无需管理员权限的 NTFS junction）。 */
export function linkNodeModules(
	targetNodeModules: string,
	sourceNodeModules: string,
	platform: NodeJS.Platform = process.platform,
): void {
	mkdirSync(dirname(targetNodeModules), { recursive: true });
	removeExistingLinkOrDir(targetNodeModules);
	symlinkSync(
		resolve(sourceNodeModules),
		targetNodeModules,
		platform === "win32" ? "junction" : "dir",
	);
}

interface ReadyMarker {
	hash: string;
	runtimePlatform: RuntimePlatform;
	nodeMajor: number;
	installedAt: string;
}

function isReadyCacheValid(
	cacheNodeModules: string,
	readyFile: string,
	expectedHash: string,
	runtimePlatform: RuntimePlatform,
	nodeMajor: number,
	verifyEntries: readonly string[],
): boolean {
	if (!existsSync(readyFile) || !existsSync(cacheNodeModules)) return false;
	let marker: Partial<ReadyMarker>;
	try {
		marker = JSON.parse(readFileSync(readyFile, "utf8")) as Partial<ReadyMarker>;
	} catch {
		return false;
	}
	if (
		marker.hash !== expectedHash ||
		marker.runtimePlatform !== runtimePlatform ||
		marker.nodeMajor !== nodeMajor
	) {
		return false;
	}
	return verifyEntries.every((entry) =>
		existsSync(resolveContained(cacheNodeModules, entry)),
	);
}

async function defaultRunNpmCi(opts: RunNpmCiOptions): Promise<void> {
	await execFileAsync(
		opts.nodePath,
		[
			opts.npmCliPath,
			"ci",
			"--omit=dev",
			"--ignore-scripts",
			"--no-audit",
			"--no-fund",
			"--prefer-offline",
			"--cache",
			opts.cacheDir,
			"--registry",
			opts.registry,
			"--replace-registry-host=always",
		],
		{
			cwd: opts.cwd,
			timeout: NPM_CI_TIMEOUT_MS,
			windowsHide: true,
		},
	);
}

function buildRegistryChain(env: NodeJS.ProcessEnv): string[] {
	const custom = env.VCPDECK_NPM_REGISTRY?.trim();
	const raw = [
		...(custom ? [custom] : []),
		...DEFAULT_REGISTRIES,
	];
	return [...new Set(raw)];
}

/**
 * 为指定版本目录的 `server` 或 `client` 角色准备 `node_modules`。
 * `deps` 缺失或为 `bundled` 时直通；`vendored` 链接包内原生目录；`npm` 使用 `<appDir>/deps/` 内容寻址缓存。
 */
export async function ensureArtifactDeps(
	opts: EnsureArtifactDepsOptions,
): Promise<{ cacheKey: string | null; installed: boolean }> {
	const artifactInfo = opts.manifest.artifacts?.[opts.role] as
		| { deps?: unknown }
		| undefined;
	if (!artifactInfo || artifactInfo.deps === undefined) {
		return { cacheKey: null, installed: false };
	}
	let deps: ReleaseArtifactDeps;
	try {
		deps = parseReleaseArtifactDeps(artifactInfo.deps);
	} catch {
		throw new DepsInstallError(
			ReleaseArtifactErrorCode.RELEASE_ARTIFACTS_INCOMPLETE,
			"构件依赖配置无效",
		);
	}
	const platform = opts.platform ?? process.platform;
	const roleDir = join(opts.versionDir, opts.role);

	if (deps.mode === "bundled") {
		return { cacheKey: null, installed: false };
	}

	if (deps.mode === "vendored") {
		const expanded = deps.dir.replaceAll("{platform}", opts.runtimePlatform);
		const sourceDir = resolveContained(roleDir, expanded);
		if (!existsSync(sourceDir)) {
			throw new DepsInstallError(
				ReleaseArtifactErrorCode.RELEASE_ARTIFACTS_INCOMPLETE,
				"内置平台依赖目录缺失",
			);
		}
		linkNodeModules(join(roleDir, "node_modules"), sourceDir, platform);
		return { cacheKey: null, installed: false };
	}

	const pkgPath = resolveContained(roleDir, deps.packageJson);
	const lockPath = resolveContained(roleDir, deps.lockfile);
	if (!existsSync(pkgPath) || !existsSync(lockPath)) {
		throw new DepsInstallError(
			ReleaseArtifactErrorCode.RELEASE_ARTIFACTS_INCOMPLETE,
			"缺少依赖锁定文件",
		);
	}
	const actualHash = computeDepsHash(
		readFileSync(pkgPath),
		readFileSync(lockPath),
	);
	if (actualHash !== deps.hash) {
		throw new DepsInstallError(
			ReleaseArtifactErrorCode.FILE_HASH_MISMATCH,
			"依赖锁定文件哈希不匹配",
		);
	}

	const key = depsCacheKey(
		opts.role,
		opts.runtimePlatform,
		opts.nodeMajor,
		deps.hash,
	);
	const depsDir = join(opts.appDir, "deps");
	const cacheDir = join(depsDir, key);
	const cacheNodeModules = join(cacheDir, "node_modules");
	const readyFile = join(cacheDir, ".ready");

	if (
		isReadyCacheValid(
			cacheNodeModules,
			readyFile,
			deps.hash,
			opts.runtimePlatform,
			opts.nodeMajor,
			deps.verifyEntries,
		)
	) {
		linkNodeModules(join(roleDir, "node_modules"), cacheNodeModules, platform);
		return { cacheKey: key, installed: false };
	}

	mkdirSync(depsDir, { recursive: true });
	const stagingDir = join(depsDir, `.staging-${key}-${randomUUID()}`);
	mkdirSync(stagingDir, { recursive: true });

	try {
		cpSync(pkgPath, join(stagingDir, "package.json"));
		cpSync(lockPath, join(stagingDir, "package-lock.json"));

		let runNode = opts.nodePath;
		let npmCliPath = resolveNpmCliPath(runNode, platform);
		if (!npmCliPath && opts.ensureNpmNode) {
			runNode = await opts.ensureNpmNode();
			npmCliPath = resolveNpmCliPath(runNode, platform);
		}
		if (!npmCliPath) {
			throw new DepsInstallError(
				ReleaseArtifactErrorCode.DEPS_INSTALL_FAILED,
				"缺少受管 npm 运行时",
			);
		}

		const runNpmCi = opts.runNpmCi ?? defaultRunNpmCi;
		const npmCacheDir = join(depsDir, ".npm-cache");
		const registries = buildRegistryChain(opts.env ?? process.env);
		let installed = false;
		for (const registry of registries) {
			try {
				await runNpmCi({
					nodePath: runNode,
					npmCliPath,
					cwd: stagingDir,
					cacheDir: npmCacheDir,
					registry,
				});
				installed = true;
				break;
			} catch {
				rmSync(join(stagingDir, "node_modules"), {
					recursive: true,
					force: true,
				});
			}
		}
		if (!installed) {
			throw new DepsInstallError(
				ReleaseArtifactErrorCode.DEPS_INSTALL_FAILED,
				"依赖安装失败",
			);
		}

		const stagedNodeModules = join(stagingDir, "node_modules");
		if (
			!existsSync(stagedNodeModules) ||
			!deps.verifyEntries.every((entry) =>
				existsSync(resolveContained(stagedNodeModules, entry)),
			)
		) {
			throw new DepsInstallError(
				ReleaseArtifactErrorCode.DEPS_INSTALL_FAILED,
				"依赖安装后缺少关键入口",
			);
		}

		const marker: ReadyMarker = {
			hash: deps.hash,
			runtimePlatform: opts.runtimePlatform,
			nodeMajor: opts.nodeMajor,
			installedAt: new Date().toISOString(),
		};
		writeFileSync(join(stagingDir, ".ready"), JSON.stringify(marker), "utf8");

		rmSync(cacheDir, { recursive: true, force: true });
		try {
			renameSync(stagingDir, cacheDir);
		} catch (err) {
			// 若并发路径已抢先落成且校验通过，直接复用；否则向上抛出安装失败。
			if (
				!isReadyCacheValid(
					cacheNodeModules,
					readyFile,
					deps.hash,
					opts.runtimePlatform,
					opts.nodeMajor,
					deps.verifyEntries,
				)
			) {
				throw err;
			}
			rmSync(stagingDir, { recursive: true, force: true });
		}
	} catch (err) {
		rmSync(stagingDir, { recursive: true, force: true });
		if (err instanceof DepsInstallError) throw err;
		throw new DepsInstallError(
			ReleaseArtifactErrorCode.DEPS_INSTALL_FAILED,
			"依赖安装失败",
		);
	}

	linkNodeModules(join(roleDir, "node_modules"), cacheNodeModules, platform);
	return { cacheKey: key, installed: true };
}

/** 收集保留版本目录仍在使用的 `npm` 依赖缓存键，供清理孤立缓存。 */
export function collectActiveDepsKeys(
	appsDir: string,
	versions: readonly string[],
	role: "server" | "client",
	runtimePlatform: RuntimePlatform,
	nodeMajor: number,
): Set<string> {
	const active = new Set<string>();
	for (const version of versions) {
		const manifestPath = join(appsDir, version, "manifest.json");
		if (!existsSync(manifestPath)) continue;
		try {
			const manifest = JSON.parse(
				readFileSync(manifestPath, "utf8"),
			) as UpdateManifest;
			const deps = manifest.artifacts?.[role]?.deps;
			if (deps && deps.mode === "npm" && /^[a-f0-9]{64}$/.test(deps.hash)) {
				active.add(depsCacheKey(role, runtimePlatform, nodeMajor, deps.hash));
			}
		} catch {
			// 损坏清单跳过；调用方应在保留状态可信时才执行删除。
		}
	}
	return active;
}

/** 清理未被保留版本引用的依赖缓存目录与超过 24 小时的 staging 残留。 */
export function cleanupUnusedDeps(
	depsDir: string,
	activeKeys: ReadonlySet<string>,
	nowMs: number = Date.now(),
): { removed: string[] } {
	if (!existsSync(depsDir)) return { removed: [] };
	const removed: string[] = [];
	for (const entry of readdirSync(depsDir, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const full = join(depsDir, entry.name);
		if (entry.name === ".npm-cache") continue;
		if (entry.name.startsWith(".staging-")) {
			try {
				const st = statSync(full);
				if (nowMs - st.mtimeMs >= STAGING_MAX_AGE_MS) {
					rmSync(full, { recursive: true, force: true });
					removed.push(entry.name);
				}
			} catch {
				// 忽略并发清理产生的缺失
			}
			continue;
		}
		if (entry.name.startsWith(".")) continue;
		if (!activeKeys.has(entry.name)) {
			rmSync(full, { recursive: true, force: true });
			removed.push(entry.name);
		}
	}
	return { removed };
}
