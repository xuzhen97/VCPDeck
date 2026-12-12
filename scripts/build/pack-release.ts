/**
 * Release 构件打包（详见 docs/design/release-and-update.md 与 docs/adr/0012-bundled-release-artifacts.md）：
 *   pnpm release --version=1.2.1 [--output=dist-release/] [--node-constraint=">=24"]
 *
 * 步骤：
 *   1. 同步 SDK/Shared/CLI/VCPDeckBridge 版本与 Shared 运行时版本 → 全量构建
 *      （shared/sdk/cli/vcp-plugin/server/client/launcher/frontend）→ 多平台 frp 下载
 *   2. esbuild 将业务代码 + 纯 JS 依赖打成少量单文件（原生模块、Prisma 运行时、
 *      原生模块与 Prisma 运行时等外部保留，staging 只安装这部分依赖）；
 *      Launcher 单文件同时内置由签名私钥派生的可信公钥（只注入公钥，不含私钥）
 *   3. staging 组装：launcher/、server/ 与 client/（Launcher 单文件 + 业务构件与精简依赖）
 *   4. 产出 win-x64 / linux-x64 两份 zip（均含 Launcher、Server、Client；archiver，构建机平台无关），供分发与自动
 *      更新上传（Server 按目标机平台选择对应包）；linux frp 裸 ELF 从 .gz 内存解压
 *      直接注入 zip（规避开发机杀毒删除裸 ELF）；计算 sha256
 *      同时为每个平台写同版本 sidecar 清单（`vcpdeck-<version>-<variant>.manifest.json`），
 *      并以最近 3 个历史 sidecar 为基线求差集，产出内容寻址增量包（ADR-0062）
 *   5. 保留版本文件与 skills/vcpdeck/vcpdeck.cjs，供提交后创建同版本 Git Tag
 *
 * 注意：manifest.sha256 由服务端上传时计算并写入 Release 表（zip 内含 manifest，
 * 无法自指），此处留空；客户端校验以服务端下发的 sha256 为准。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	createWriteStream,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { ZipArchive } from "archiver";
import type { ReleaseArtifactDeps, ReleaseFileEntry } from "@vcpdeck/shared";
import {
	bundleClient,
	bundleLauncher,
	bundleServer,
} from "./bundle-apps.js";
import { copyInstallerAsset } from "./release-installer-assets.js";
import { includeInMuslClientArchive } from "./client-musl-layout.js";
import { MUSL_INPUT_LOCK_PATH, loadMuslInputLock } from "./musl-inputs.js";
import {
	buildFileList,
	derivePublicKeyPem,
	diffFileList,
	signManifest,
} from "./release-manifest.js";
import {
	createRemoteReleaseClient,
	ensureLocalMuslPtyCache,
	type ReleaseManifestSigner,
	type RemoteReleaseClient,
	resolveReleaseSigner,
	syncRemoteBaselines,
} from "./remote-release-context.js";

const ROOT = resolve(__dirname, "../..");
const PLATFORMS = "win-x64,linux-x64";

export type ReleaseLayout = "universal" | "platform";

interface Args {
	version: string;
	output: string;
	nodeConstraint: string;
	/** 打包布局：universal（默认）产出单一通用包；platform 保留旧双平台布局作应急回退。 */
	layout: ReleaseLayout;
	/** 显式开启可选的 linux-x64-musl Client 构件（ADR-0065）。 */
	includeMuslClient: boolean;
	/** 显式禁用 musl Client 构件，即使本机存在 musl PTY 缓存。 */
	noMuslClient: boolean;
	/** 显式指定的 musl PTY 缓存目录（含 pty.node 与 build-meta.json）。 */
	muslPtyDir?: string;
	/** 指定用于远程签名与缓存同步的 CLI 环境名。 */
	env?: string;
	/** 禁用远程签名与远程缓存拉取，仅使用本地私钥与本地缓存。 */
	offline: boolean;
}

function parseArgs(argv: string[]): Args {
	const version = argv.find((a) => a.startsWith("--version="))?.split("=")[1];
	if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
		throw new Error("用法: pnpm release --version=<x.y.z> [--output=<dir>] [--env=<name>] [--offline]");
	}
	const output =
		argv.find((a) => a.startsWith("--output="))?.split("=")[1] ?? "dist-release";
	// 输出目录白名单：仅允许路径安全字符，防命令注入
	if (!/^[A-Za-z0-9._/\\-]+$/.test(output)) {
		throw new Error(`--output 含非法字符: ${output}`);
	}
	const nodeConstraint =
		argv.find((a) => a.startsWith("--node-constraint="))?.split("=")[1] ?? ">=24";
	if (!/^>=\d+$/.test(nodeConstraint)) {
		throw new Error(`--node-constraint 格式应为 >=数字: ${nodeConstraint}`);
	}
	const layoutArg = argv.find((a) => a.startsWith("--layout="))?.split("=")[1];
	const layout: ReleaseLayout = (layoutArg ?? "universal") as ReleaseLayout;
	if (layout !== "universal" && layout !== "platform") {
		throw new Error(`--layout 必须为 universal 或 platform: ${layoutArg}`);
	}
	const muslPtyDirArg = argv.find((a) => a.startsWith("--musl-pty-dir="));
	const muslPtyDir = muslPtyDirArg
		? muslPtyDirArg.slice("--musl-pty-dir=".length)
		: undefined;
	if (muslPtyDir !== undefined && (muslPtyDir.trim() === "" || /\0/.test(muslPtyDir))) {
		throw new Error(`--musl-pty-dir 非法: ${muslPtyDir}`);
	}
	const envArg = argv.find((a) => a.startsWith("--env="))?.slice("--env=".length);
	if (envArg !== undefined && envArg.trim() === "") {
		throw new Error("--env 不能为空");
	}
	return {
		version,
		output,
		nodeConstraint,
		layout,
		includeMuslClient: argv.includes("--include-musl-client"),
		noMuslClient: argv.includes("--no-musl-client"),
		muslPtyDir,
		env: envArg,
		offline: argv.includes("--offline"),
	};
}

/** 以 argv 数组执行命令（无 shell 拼接）。Windows 下 pnpm/npx 等 shell 包装脚本需经 .cmd。 */
const CMD_ALIASES = new Set(["pnpm", "npx"]);

function run(argv: string[], label: string): void {
	console.log(`[pack-release] ${label}`);
	try {
		const [bin, ...rest] = argv;
		if (process.platform === "win32" && CMD_ALIASES.has(bin)) {
			// .cmd 不能被 execFile 直接 spawn，需经 cmd.exe（Node 自行转义参数）
			execFileSync("cmd.exe", ["/c", bin, ...rest], {
				cwd: ROOT,
				stdio: "inherit",
			});
		} else {
			execFileSync(bin, rest, { cwd: ROOT, stdio: "inherit" });
		}
	} catch (e) {
		throw new Error(
			`${label} 失败: ${e instanceof Error ? e.message : String(e)}`,
		);
	}
}

/**
 * 发布构件外部保留的依赖（原生模块、引擎、大体积且含动态加载的 SDK 不入 bundle）。
 * 版本优先取源码 package.json 的声明；平台绑定包（构建机可能未安装目标平台）
 * 从父包 optionalDependencies 取精确版本。
 */
export const EXTERNAL_DEPS: Record<"server" | "client", string[]> = {
	server: [
		"@prisma/client-runtime-utils",
		"@prisma/adapter-libsql",
		"@libsql/client",
		"@libsql/win32-x64-msvc",
		"@libsql/linux-x64-gnu",
		"prisma",
	],
	client: [
		"@lydell/node-pty",
		"@lydell/node-pty-win32-x64",
		"@lydell/node-pty-linux-x64",
	],
};

/** 平台绑定包的父包（读取 optionalDependencies 用） */
export const PLATFORM_PKG_PARENT: Record<string, string> = {
	"@libsql/win32-x64-msvc": "libsql",
	"@libsql/linux-x64-gnu": "libsql",
	"@lydell/node-pty-win32-x64": "@lydell/node-pty",
	"@lydell/node-pty-linux-x64": "@lydell/node-pty",
};

interface PkgJson {
	name?: string;
	version?: string;
	dependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
}

function readPkgJson(path: string): PkgJson {
	try {
		return JSON.parse(readFileSync(path, "utf-8")) as PkgJson;
	} catch (e) {
		throw new Error(
			`解析 ${path} 失败: ${e instanceof Error ? e.message : String(e)}`,
		);
	}
}

/**
 * 从 pnpm 虚拟 store（node_modules/.pnpm）按编码目录名找已安装包的 package.json。
 * 不依赖 require 解析路径：嵌套依赖（如 @libsql/client 的 libsql）在严格隔离下
 * 无法从工作区根解析，但一定存在于 store。多个版本时取最高版本。
 */
function findStorePkgJson(name: string): PkgJson {
	const storeDir = join(ROOT, "node_modules", ".pnpm");
	const prefix = name.replace("/", "+");
	let best: { version: string; pj: PkgJson } | null = null;
	for (const d of readdirSync(storeDir)) {
		if (!d.startsWith(`${prefix}@`)) continue;
		const pjPath = join(storeDir, d, "node_modules", name, "package.json");
		if (!existsSync(pjPath)) continue;
		const pj = readPkgJson(pjPath);
		const v = pj.version ?? "0.0.0";
		if (!best || compareVersions(v, best.version) > 0) {
			best = { version: v, pj };
		}
	}
	if (!best) throw new Error(`store 中未找到已安装包: ${name}`);
	return best.pj;
}

/** 简单语义化版本比较（x.y.z[-pre]；预发布低于正式版） */
export function compareVersions(a: string, b: string): number {
	const [aCore, aPre] = a.split("-");
	const [bCore, bPre] = b.split("-");
	const aParts = aCore.split(".").map(Number);
	const bParts = bCore.split(".").map(Number);
	for (let i = 0; i < 3; i++) {
		const d = (aParts[i] ?? 0) - (bParts[i] ?? 0);
		if (d !== 0) return d;
	}
	if (!aPre && !bPre) return 0;
	if (!aPre) return 1;
	if (!bPre) return -1;
	return aPre < bPre ? -1 : 1;
}

export function resolveExternalDeps(
	pkgName: "server" | "client",
): Record<string, string> {
	const srcPkg = readPkgJson(join(ROOT, "packages", pkgName, "package.json"));
	const deps: Record<string, string> = {};
	for (const name of EXTERNAL_DEPS[pkgName]) {
		const fromSrc = srcPkg.dependencies?.[name];
		if (fromSrc) {
			// 锁定到工作区虚拟 store 中的真实精确版本，避免 staging 无锁重装产生漂移。
			deps[name] = findStorePkgJson(name).version ?? fromSrc.replace(/^[~^]/, "");
			continue;
		}
		const parent = PLATFORM_PKG_PARENT[name];
		if (!parent) throw new Error(`无法解析依赖版本: ${name}`);
		const parentPkg = findStorePkgJson(parent);
		const spec =
			parentPkg.optionalDependencies?.[name] ?? parentPkg.dependencies?.[name];
		if (!spec) throw new Error(`${parent} 未声明平台包 ${name}`);
		deps[name] = spec.replace(/^[~^]/, "");
	}
	return deps;
}



/** 构件自检用的 CJS 加载器（pack-release 自身是 ESM）。 */
const stageRequire = createRequire(import.meta.url);


/** 判断是否属于 Linux 裸 ProjectForge 索引器（需要 0o755 可执行权限）。 */
function isLinuxProjectForgeIndexerPath(relPath: string): boolean {
	return relPath.endsWith(
		"/@vcpdeck/projectforge-runtime/bin/linux-x64/projectforge_indexer",
	);
}

/** 从已过滤文件集合中提取 linux-x64 `projectforge_indexer.gz` 并内存解压为 0o755 裸 ELF。 */
function extractLinuxProjectForgeElfs(
	packedFiles: Array<{
		abs: string;
		name: string;
		sha256: string;
		size: number;
		mode: number;
	}>,
): {
	files: typeof packedFiles;
	elfs: Array<{ entry: string; content: Buffer }>;
} {
	const gzSuffix =
		"/@vcpdeck/projectforge-runtime/bin/linux-x64/projectforge_indexer.gz";
	const elfs: Array<{ entry: string; content: Buffer }> = [];
	const dropped = new Set<string>();
	for (const f of packedFiles) {
		if (!f.name.endsWith(gzSuffix)) continue;
		const bareEntry = f.name.slice(0, -3);
		dropped.add(f.name);
		dropped.add(bareEntry);
		elfs.push({
			entry: bareEntry,
			content: gunzipSync(readFileSync(f.abs)),
		});
	}
	if (elfs.length === 0) {
		return { files: packedFiles, elfs };
	}
	return {
		files: packedFiles.filter((f) => !dropped.has(f.name)),
		elfs,
	};
}

/** 组装单个构件的生产部署目录（esbuild 单文件 + frp + 外部依赖精简安装） */
export function stageProjectForgeRuntime(
	nodeModulesRoot: string,
	platform: "win32-x64" | "linux-x64" | "all" | "none",
): void {
	const srcRoot = join(ROOT, "packages", "projectforge-runtime");
	const destRoot = join(nodeModulesRoot, "@vcpdeck", "projectforge-runtime");
	mkdirSync(destRoot, { recursive: true });
	cpSync(join(srcRoot, "package.json"), join(destRoot, "package.json"));
	cpSync(join(srcRoot, "src"), join(destRoot, "src"), { recursive: true });
	if (platform === "none") return;
	const binSrc = join(srcRoot, "bin");
	if (!existsSync(binSrc)) return;
	const targets = platform === "all" ? ["win32-x64", "linux-x64"] : [platform];
	for (const plat of targets) {
		const platBin = join(binSrc, plat);
		if (existsSync(platBin)) {
			cpSync(platBin, join(destRoot, "bin", plat), { recursive: true });
		}
	}
}
/** 安装资产源路径：musl 输入锁在 scripts/build/，其余在 scripts/ 根。 */
export function installerAssetSource(name: string): string {
	return name === "musl-inputs.lock.json"
		? join(ROOT, MUSL_INPUT_LOCK_PATH)
		: join(ROOT, "scripts", name);
}

async function stagePackage(
	pkgName: "server" | "client",
	stagingDir: string,
): Promise<void> {
	const pkgDir = join(ROOT, "packages", pkgName);
	const target = join(stagingDir, pkgName);
	mkdirSync(join(target, "dist"), { recursive: true });

	// 1. frp 多平台二进制：仅 Client 需要随包携带 frpc（Server 运行时不拉起 frps，
	//    frps 只由 scripts/build/download-frp.ts 供本地开发与测试脚本使用）。
	//    linux 平台以 .gz 包装副本为准：开发机杀毒会删除裸 ELF，裸文件由打包步骤从 .gz 内存解压注入 zip。
	if (pkgName === "client") {
		for (const p of ["win-x64", "linux-x64"]) {
			cpSync(join(pkgDir, "dist", "frp", p), join(target, "dist", "frp", p), {
				recursive: true,
			});
		}
		const checks: Array<[string, string[]]> = [
			["win-x64", ["frpc.exe"]],
			["linux-x64", ["frpc.gz"]],
		];
		for (const [p, names] of checks) {
			const dir = join(target, "dist", "frp", p);
			const found = names.some((name) => existsSync(join(dir, name)));
			if (!found) {
				throw new Error(`${pkgName} 缺少 frp 二进制: ${p}/${names.join("|")}`);
			}
		}
		for (const bare of ["frpc", "frps", "frpc.bin", "frps.bin"]) {
			const p = join(target, "dist", "frp", "linux-x64", bare);
			if (existsSync(p)) rmSync(p, { force: true });
		}
	}

	console.log(`[pack-release] ${pkgName} esbuild 打包`);
	if (pkgName === "server") {
		await bundleServer(join(target, "dist", "main.js"));
	} else {
		await bundleClient([
			{
				entry: "packages/client/src/index.ts",
				outfile: join(target, "dist", "index.js"),
			},
		]);
	}

	// 3. server 额外文件（Prisma 运行时与 preStart 共用；Frontend 静态资源同源托管）
	if (pkgName === "server") {
		cpSync(join(pkgDir, "generated"), join(target, "generated"), {
			recursive: true,
		});
		cpSync(
			join(pkgDir, "prisma", "schema.prisma"),
			join(target, "schema.prisma"),
		);
		// Prisma 7 CLI 强制要求 config 文件(preStart db push 与运行时共用 DATABASE_URL)
		cpSync(join(pkgDir, "prisma.config.cjs"), join(target, "prisma.config.cjs"));
		// ADR-0049 后构件不再分发 Agent 迁移脚本：preStart 只剩 db push。
		// Frontend 构建产物 → <server>/public，由 ServeStatic 同源托管（见 ADR-0013）
		// （frontend 已在 main() 中先于 staging 构建，此处校验防遗漏）
		const frontendDist = join(ROOT, "packages", "frontend", "dist");
		if (!existsSync(join(frontendDist, "index.html"))) {
			throw new Error(
				"packages/frontend/dist 缺少 index.html，请先构建 frontend（pnpm --filter @vcpdeck/frontend build）",
			);
		}
		cpSync(frontendDist, join(target, "public"), { recursive: true });
		// Client 一键安装资产随 Server 构件分发；公开脚本不含 PSK，bootstrap 运行时再取。
		const installerDir = join(target, "installer");
		mkdirSync(installerDir, { recursive: true });
		for (const name of [
			"install-client-bootstrap.sh",
			"install-client-bootstrap.ps1",
			"install-client.cjs",
			"install-client-linux.cjs",
			"install.cjs",
			"client-procd-layout.cjs",
			"client-procd-lifecycle.cjs",
			"procd-archive.cjs",
			"vcpdeck-client.procd",
			"install-client-procd.cjs",
			"uninstall-client-procd.cjs",
			"upgrade-launcher-procd.cjs",
			"install-client-procd-bootstrap.sh",
			"musl-inputs.lock.json",
			"uninstall-client-bootstrap.sh",
			"uninstall-client-bootstrap.ps1",
			"uninstall-client.cjs",
			"uninstall-client-linux.cjs",
		]) {
			copyInstallerAsset(installerAssetSource(name), join(installerDir, name));
		}
	}

	// Client 一键升级 Launcher 脚本随包分发（apps/<V>/client/installer/），供远程 Job 执行
	if (pkgName === "client") {
		const installerDir = join(target, "installer");
		mkdirSync(installerDir, { recursive: true });
		cpSync(
			join(ROOT, "scripts", "upgrade-launcher.cjs"),
			join(installerDir, "upgrade-launcher.cjs"),
			);
		// A2 systemd 部署的 Launcher 自升级脚本（脱离 Client cgroup，ADR-0023 §5）。
		cpSync(
			join(ROOT, "scripts", "upgrade-launcher-systemd.cjs"),
			join(installerDir, "upgrade-launcher-systemd.cjs"),
			);
	}

	// 4. 外部依赖精简安装：supportedArchitectures（pnpm 11 从 pnpm-workspace.yaml 读取）
	//    允许 Windows 构建机同时安装 linux 平台绑定包（libsql / node-pty），实现单包跨平台
	const deps = resolveExternalDeps(pkgName);
	writeFileSync(
		join(target, "package.json"),
		JSON.stringify(
			{
				name: `@vcpdeck/${pkgName}-release`,
				version: "0.0.0",
				private: true,
				dependencies: deps,
			},
			null,
			2,
		),
	);
	writeFileSync(
		join(target, "pnpm-workspace.yaml"),
		[
			"supportedArchitectures:",
			"  os: [win32, linux]",
			"  cpu: [x64]",
			// hoisted：扁平 node_modules（真实目录、无软链），保证 zip 解压后模块可解析
			"nodeLinker: hoisted",
			"",
		].join("\n"),
	);
	console.log(`[pack-release] ${pkgName} 外部依赖安装`);
	try {
		// 参数全部为固定字面量；Windows 经 cmd.exe 调 pnpm.cmd（避免 DEP0190）
		if (process.platform === "win32") {
			execFileSync(
				"cmd.exe",
				["/c", "pnpm", "install", "--prod", "--ignore-scripts", "--prefer-offline"],
				{ cwd: target, stdio: "inherit" },
			);
		} else {
			execFileSync(
				"pnpm",
				["install", "--prod", "--ignore-scripts", "--prefer-offline"],
				{ cwd: target, stdio: "inherit" },
			);
		}
	} catch (e) {
		throw new Error(
			`${pkgName} 外部依赖安装失败: ${e instanceof Error ? e.message : String(e)}`,
		);
	}
	if (pkgName === "client") {
		stageProjectForgeRuntime(join(target, "node_modules"), "all");
	}

}

/** 递归规范化 JSON（键排序），用于比较跨版本 artifacts 元数据是否一致。 */
export function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
	}
	if (value && typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
			a < b ? -1 : a > b ? 1 : 0,
		);
		return `{${entries
			.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
			.join(",")}}`;
	}
	return JSON.stringify(value);
}

/** 计算 package.json + package-lock.json 规范化哈希（与 launcher deps-cache.ts 保持一致）。 */
export function computePackageLockDepsHash(
	packageJsonBytes: Buffer,
	lockfileBytes: Buffer,
): string {
	return createHash("sha256")
		.update(packageJsonBytes)
		.update(Buffer.from([0]))
		.update(lockfileBytes)
		.digest("hex");
}

/** 校验 package-lock.json 必须为给定包记录非空 integrity（防止锁文件缺失平台原生绑定）。 */
export function assertLockIntegrities(
	lockfileText: string,
	requiredPackages: readonly string[],
): void {
	const parsed = JSON.parse(lockfileText) as {
		packages?: Record<string, { integrity?: unknown }>;
	};
	const packages = parsed.packages ?? {};
	for (const pkg of requiredPackages) {
		const entry = packages[`node_modules/${pkg}`];
		if (!entry || typeof entry.integrity !== "string" || entry.integrity.trim() === "") {
			throw new Error(`package-lock.json 缺少 ${pkg} 的 integrity 校验记录`);
		}
	}
}

function runNpmLockOnly(cwd: string): void {
	const argv = ["install", "--package-lock-only", "--omit=dev", "--ignore-scripts"];
	if (process.platform === "win32") {
		execFileSync("cmd.exe", ["/c", "npm", ...argv], { cwd, stdio: "inherit" });
	} else {
		execFileSync("npm", argv, { cwd, stdio: "inherit" });
	}
}

function runPnpmProdInstall(cwd: string): void {
	const argv = ["install", "--prod", "--ignore-scripts", "--prefer-offline"];
	if (process.platform === "win32") {
		execFileSync("cmd.exe", ["/c", "pnpm", ...argv], { cwd, stdio: "inherit" });
	} else {
		execFileSync("pnpm", argv, { cwd, stdio: "inherit" });
	}
}

function copyFilteredDir(src: string, dest: string, excludes: readonly string[]): void {
	mkdirSync(dest, { recursive: true });
	for (const entry of readdirSync(src, { withFileTypes: true })) {
		const srcPath = join(src, entry.name);
		const destPath = join(dest, entry.name);
		if (excludes.some((rule) => entry.name.endsWith(rule))) continue;
		if (entry.isDirectory()) {
			copyFilteredDir(srcPath, destPath, excludes);
		} else if (entry.isFile()) {
			cpSync(srcPath, destPath);
		}
	}
}

/** 组装 universal 布局的 server 目录（不含 node_modules，仅含签名的 package.json + package-lock.json）。 */
async function stageUniversalServer(stagingDir: string): Promise<ReleaseArtifactDeps> {
	const pkgDir = join(ROOT, "packages", "server");
	const target = join(stagingDir, "server");
	mkdirSync(join(target, "dist"), { recursive: true });

	console.log("[pack-release] server esbuild 打包");
	await bundleServer(join(target, "dist", "main.js"));

	cpSync(join(pkgDir, "generated"), join(target, "generated"), { recursive: true });
	cpSync(join(pkgDir, "prisma", "schema.prisma"), join(target, "schema.prisma"));
	cpSync(join(pkgDir, "prisma.config.cjs"), join(target, "prisma.config.cjs"));
	const frontendDist = join(ROOT, "packages", "frontend", "dist");
	if (!existsSync(join(frontendDist, "index.html"))) {
		throw new Error(
			"packages/frontend/dist 缺少 index.html，请先构建 frontend（pnpm --filter @vcpdeck/frontend build）",
		);
	}
	cpSync(frontendDist, join(target, "public"), { recursive: true });

	const installerDir = join(target, "installer");
	mkdirSync(installerDir, { recursive: true });
	for (const name of [
		"install-client-bootstrap.sh",
		"install-client-bootstrap.ps1",
		"install-client.cjs",
		"install-client-linux.cjs",
		"install.cjs",
		"client-procd-layout.cjs",
		"client-procd-lifecycle.cjs",
		"procd-archive.cjs",
		"vcpdeck-client.procd",
		"install-client-procd.cjs",
		"uninstall-client-procd.cjs",
		"upgrade-launcher-procd.cjs",
		"install-client-procd-bootstrap.sh",
		"musl-inputs.lock.json",
		"uninstall-client-bootstrap.sh",
		"uninstall-client-bootstrap.ps1",
		"uninstall-client.cjs",
		"uninstall-client-linux.cjs",
	]) {
		copyInstallerAsset(installerAssetSource(name), join(installerDir, name));
	}

	const allDeps = resolveExternalDeps("server");
	const dependencies: Record<string, string> = {
		"@prisma/client-runtime-utils": allDeps["@prisma/client-runtime-utils"],
		"@prisma/adapter-libsql": allDeps["@prisma/adapter-libsql"],
		"@libsql/client": allDeps["@libsql/client"],
		prisma: allDeps.prisma,
	};
	const optionalDependencies: Record<string, string> = {
		"@libsql/win32-x64-msvc": allDeps["@libsql/win32-x64-msvc"],
		"@libsql/linux-x64-gnu": allDeps["@libsql/linux-x64-gnu"],
	};
	const pkgJsonPath = join(target, "package.json");
	writeFileSync(
		pkgJsonPath,
		JSON.stringify(
			{
				name: "@vcpdeck/server-release",
				version: "0.0.0",
				private: true,
				dependencies,
				optionalDependencies,
			},
			null,
			2,
		),
	);
	console.log("[pack-release] server 生成通用 package-lock.json");
	runNpmLockOnly(target);
	const lockPath = join(target, "package-lock.json");
	const pkgBytes = readFileSync(pkgJsonPath);
	const lockBytes = readFileSync(lockPath);
	assertLockIntegrities(lockBytes.toString("utf8"), [
		"@libsql/win32-x64-msvc",
		"@libsql/linux-x64-gnu",
	]);
	return {
		mode: "npm",
		packageJson: "package.json",
		lockfile: "package-lock.json",
		hash: computePackageLockDepsHash(pkgBytes, lockBytes),
		verifyEntries: [
			"prisma/build/index.js",
			"@libsql/client/package.json",
		],
	};
}

/** 组装 universal 布局的 client 目录（frpc 双平台 + 三平台 vendored native/node_modules）。 */
async function stageUniversalClient(
	stagingDir: string,
	muslPtyDir: string,
): Promise<ReleaseArtifactDeps> {
	const pkgDir = join(ROOT, "packages", "client");
	const target = join(stagingDir, "client");
	mkdirSync(join(target, "dist"), { recursive: true });

	for (const p of ["win-x64", "linux-x64"]) {
		cpSync(join(pkgDir, "dist", "frp", p), join(target, "dist", "frp", p), {
			recursive: true,
		});
	}
	if (!existsSync(join(target, "dist", "frp", "win-x64", "frpc.exe"))) {
		throw new Error("client 缺少 frp 二进制: win-x64/frpc.exe");
	}
	if (!existsSync(join(target, "dist", "frp", "linux-x64", "frpc.gz"))) {
		throw new Error("client 缺少 frp 二进制: linux-x64/frpc.gz");
	}
	for (const bare of ["frpc", "frps", "frpc.bin", "frps.bin"]) {
		const p = join(target, "dist", "frp", "linux-x64", bare);
		if (existsSync(p)) rmSync(p, { force: true });
	}

	console.log("[pack-release] client esbuild 打包");
	await bundleClient([
		{
			entry: "packages/client/src/index.ts",
			outfile: join(target, "dist", "index.js"),
		},
	]);

	const installerDir = join(target, "installer");
	mkdirSync(installerDir, { recursive: true });
	cpSync(
		join(ROOT, "scripts", "upgrade-launcher.cjs"),
		join(installerDir, "upgrade-launcher.cjs"),
	);
	cpSync(
		join(ROOT, "scripts", "upgrade-launcher-systemd.cjs"),
		join(installerDir, "upgrade-launcher-systemd.cjs"),
	);

	const clientDeps = resolveExternalDeps("client");
	const expectedNodePtyVersion = clientDeps["@lydell/node-pty"]?.replace(/^[^\d]+/, "");
	const muslLock = loadMuslInputLock(join(ROOT, MUSL_INPUT_LOCK_PATH));
	const cachedPty = loadVerifiedMuslPtyCache(
		muslPtyDir,
		muslLock,
		expectedNodePtyVersion,
	);

	const depsTmp = join(stagingDir, ".client-deps-tmp");
	rmSync(depsTmp, { recursive: true, force: true });
	mkdirSync(depsTmp, { recursive: true });
	writeFileSync(
		join(depsTmp, "package.json"),
		JSON.stringify(
			{
				name: "@vcpdeck/client-native-staging",
				version: "0.0.0",
				private: true,
				dependencies: clientDeps,
			},
			null,
			2,
		),
	);
	writeFileSync(
		join(depsTmp, "pnpm-workspace.yaml"),
		[
			"supportedArchitectures:",
			"  os: [win32, linux]",
			"  cpu: [x64]",
			"nodeLinker: hoisted",
			"",
		].join("\n"),
	);
	console.log("[pack-release] client 准备三平台 vendored 原生依赖");
	runPnpmProdInstall(depsTmp);

	const stripExcludes = [".pdb", ".d.ts", ".d.ts.map", ".js.map"];
	const copyNativePlatform = (
		platformName: "win-x64" | "linux-x64" | "linux-x64-musl",
		nativePkg: string,
	) => {
		const nmRoot = join(target, "native", platformName, "node_modules");
		copyFilteredDir(
			join(depsTmp, "node_modules", "@lydell", "node-pty"),
			join(nmRoot, "@lydell", "node-pty"),
			stripExcludes,
		);
		copyFilteredDir(
			join(depsTmp, "node_modules", "@lydell", nativePkg),
			join(nmRoot, "@lydell", nativePkg),
			stripExcludes,
		);
	};
	copyNativePlatform("win-x64", "node-pty-win32-x64");
	copyNativePlatform("linux-x64", "node-pty-linux-x64");
	copyNativePlatform("linux-x64-musl", "node-pty-linux-x64");
	stageProjectForgeRuntime(
		join(target, "native", "win-x64", "node_modules"),
		"win32-x64",
	);
	stageProjectForgeRuntime(
		join(target, "native", "linux-x64", "node_modules"),
		"linux-x64",
	);
	stageProjectForgeRuntime(
		join(target, "native", "linux-x64-musl", "node_modules"),
		"none",
	);
	const muslPrebuildDir = join(
		target,
		"native",
		"linux-x64-musl",
		"node_modules",
		"@lydell",
		"node-pty-linux-x64",
		"prebuilds",
		"linux-x64",
	);
	mkdirSync(muslPrebuildDir, { recursive: true });
	writeFileSync(join(muslPrebuildDir, "pty.node"), cachedPty.ptyBytes);
	writeFileSync(join(muslPrebuildDir, "build-meta.json"), cachedPty.metaBytes);
	writeFileSync(
		join(target, "native", "linux-x64-musl", "release-target.json"),
		`${JSON.stringify(muslLock, null, 2)}\n`,
	);

	rmSync(depsTmp, { recursive: true, force: true });

	return {
		mode: "vendored",
		dir: "native/{platform}/node_modules",
	};
}

/**
 * 用 archiver 生成 zip（构建机平台无关），按平台产出两份：
 *  - win-x64 / linux-x64：仅含对应平台构件，供手动分发与自动更新上传
 *    （Server 更新流程按目标机平台选择对应包，见 ADR-0012）。
 * linux frp 裸 ELF 由 .gz 内存解压后直接追加进 zip（开发机杀毒会删除磁盘上的裸 ELF），
 * 仅 linux-x64 变体需要。
 */
type ArchiveVariant = "win-x64" | "linux-x64";

/**
 * 平台族排除规则：不再逐项枚举具体原生依赖目录，改为按目录名 token 统一命中。
 * 语义由 isExcluded 解释——不含 "/" 的 token 命中任意目录段名子串，
 * 以 "." 开头的规则命中任意路径段后缀，含 "/" 的规则保持旧的精确目录排除。
 * 新增对方平台的原生依赖会自动被覆盖，无需改表。
 */
export const VARIANT_EXCLUDES: Record<ArchiveVariant, string[]> = {
	"win-x64": ["linux", ".pdb", ".d.ts", ".d.ts.map", ".js.map"],
	"linux-x64": [
		"win32",
		"win-x64",
		"linux-x64-musl",
		".pdb",
		".d.ts",
		".d.ts.map",
		".js.map",
	],
};

/** 判断相对路径是否命中排除规则；目录命中时由调用方跳过整棵子树。 */
function isExcluded(
	relPath: string,
	excludes: string[],
	isDirectory: boolean,
): boolean {
	const segments = relPath.split("/");
	for (const rule of excludes) {
		if (rule.includes("/")) {
			// 向后兼容：精确目录路径排除（含其子路径）
			if (relPath === rule || relPath.startsWith(`${rule}/`)) return true;
		} else if (rule.startsWith(".")) {
			// 扩展名规则：任意路径段（含文件名）以此结尾
			if (segments.some((seg) => seg.endsWith(rule))) return true;
		} else {
			// 平台族 token：任意目录段名包含此 token 即排除（文件名不参与）
			const dirSegments = isDirectory ? segments : segments.slice(0, -1);
			if (dirSegments.some((seg) => seg.includes(rule))) return true;
		}
	}
	return false;
}

/** 递归收集 staging 文件（正斜杠相对路径），按排除规则过滤并计算内容哈希与权限元数据。 */
export function collectFiles(
	root: string,
	excludes: string[],
): Array<{ abs: string; name: string; sha256: string; size: number; mode: number }> {
	const out: Array<{
		abs: string;
		name: string;
		sha256: string;
		size: number;
		mode: number;
	}> = [];
	const walk = (dir: string, rel: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const abs = join(dir, entry.name);
			const relPath = rel ? `${rel}/${entry.name}` : entry.name;
			if (isExcluded(relPath, excludes, entry.isDirectory())) continue;
			if (entry.isDirectory()) {
				walk(abs, relPath);
			} else if (entry.isFile()) {
				const content = readFileSync(abs);
				const stats = statSync(abs);
				const rawMode = stats.mode & 0o777;
				const mode = isLinuxProjectForgeIndexerPath(relPath) ? 0o755 : rawMode;
				out.push({
					abs,
					name: relPath,
					sha256: createHash("sha256").update(content).digest("hex"),
					size: stats.size,
					mode,
				});
			}
		}
	};
	walk(root, "");
	return out;
}

/** 读取发布签名私钥：优先 PEM 环境变量，其次 PEM 文件路径；缺失即报错，绝不静默跳过签名。 */
function readReleasePrivateKeyPem(): string {
	const pem = process.env.VCPDECK_RELEASE_PRIVATE_KEY_PEM;
	if (pem && pem.trim().length > 0) return pem;
	const keyPath = process.env.VCPDECK_RELEASE_PRIVATE_KEY_PATH;
	if (keyPath && keyPath.trim().length > 0) {
		return readFileSync(keyPath, "utf8");
	}
	throw new Error(
		"缺少发布签名私钥：请设置 VCPDECK_RELEASE_PRIVATE_KEY_PEM 或 VCPDECK_RELEASE_PRIVATE_KEY_PATH",
	);
}

/** 生成 full zip：按 variant 投影出与包内文件集合自洽的清单，签名绑定该清单后随包分发。 */
export async function createArchive(
	stagingDir: string,
	version: string,
	output: string,
	variant: ArchiveVariant,
	signer?: ReleaseManifestSigner,
): Promise<string> {
	// 磁盘 manifest.json 由 main() 生成，是全平台权威元数据源；签名器缺失即抛，绝不产出未签名发布包。
	const baseManifest = JSON.parse(
		readFileSync(join(stagingDir, "manifest.json"), "utf8"),
	) as Record<string, unknown>;
	const localPrivateKeyPem = signer ? null : readReleasePrivateKeyPem();

	// 包内磁盘文件按 variant 排除规则裁剪；manifest.json 不再原样入包，改由下方写入 variant 专属清单。
	// linux-x64 同时剔除已准备内存解压为裸 ELF 的 frpc.gz（以及历史测试夹具中的 frps.gz），避免双份打包。
	const rawPackedFiles = collectFiles(stagingDir, VARIANT_EXCLUDES[variant]).filter(
		(f) =>
			f.name !== "manifest.json" &&
			!(
				variant === "linux-x64" &&
				(f.name === "client/dist/frp/linux-x64/frpc.gz" ||
					f.name === "server/dist/frp/linux-x64/frps.gz")
			),
	);
	const pfExtracted =
		variant === "linux-x64"
			? extractLinuxProjectForgeElfs(rawPackedFiles)
			: { files: rawPackedFiles, elfs: [] };
	const packedFiles = pfExtracted.files;

	// linux frp 与可选 projectforge_indexer 裸 ELF 由 .gz 内存解压注入（开发机杀毒会删磁盘裸 ELF）。
	const linuxElfs: Array<{ entry: string; content: Buffer }> =
		variant === "win-x64"
			? []
			: [
					...[
						{
							gz: join(stagingDir, "client", "dist", "frp", "linux-x64", "frpc.gz"),
							entry: "client/dist/frp/linux-x64/frpc",
						},
					].map(({ gz, entry }) => {
						if (!existsSync(gz)) throw new Error(`缺少 gz 包装: ${gz}`);
						return { entry, content: gunzipSync(readFileSync(gz)) };
					}),
					...pfExtracted.elfs,
				];

	// 以磁盘清单元数据为权威，按包内实际条目投影：清单条目集合严格等于包内非元数据文件集合，
	// 裸 ELF 按解压内容补 sha256/size/mode，杜绝两份包共用同一份全平台清单。
	const baseFiles = Array.isArray(baseManifest.files)
		? (baseManifest.files as ReleaseFileEntry[])
		: [];
	const baseByPath = new Map(baseFiles.map((f) => [f.path, f]));
	const variantFiles: ReleaseFileEntry[] = [
		...packedFiles.map((f) => {
			const declared = baseByPath.get(f.name);
			if (!declared) {
				throw new Error(`manifest.json 缺少包内文件条目: ${f.name}`);
			}
			return declared;
		}),
		...linuxElfs.map(({ entry, content }) => ({
			path: entry,
			sha256: createHash("sha256").update(content).digest("hex"),
			size: content.length,
			mode: 0o755,
		})),
	].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

	const variantManifest: Record<string, unknown> = {
		...baseManifest,
		files: variantFiles,
	};
	const manifestJson = JSON.stringify(variantManifest, null, 2);
	const signature = signer
		? await signer.signManifest(variantManifest)
		: signManifest(variantManifest, localPrivateKeyPem as string);

	const archivePath = join(ROOT, output, `vcpdeck-${version}-${variant}.zip`);
	mkdirSync(join(ROOT, output), { recursive: true });
	if (existsSync(archivePath)) rmSync(archivePath, { force: true });
	// 同版本 sidecar 清单：供后续版本求增量差集；旧发布包的 manifest 没有 files，无法充当基线。
	writeFileSync(
		join(ROOT, output, `vcpdeck-${version}-${variant}.manifest.json`),
		manifestJson,
	);

	return new Promise((resolvePromise, reject) => {
		const out = createWriteStream(archivePath);
		const archive = new ZipArchive({ zlib: { level: 6 } });
		out.on("close", () => resolvePromise(archivePath));
		out.on("error", reject);
		archive.on("error", reject);
		archive.pipe(out);
		for (const f of packedFiles) {
			archive.file(f.abs, {
				name: f.name,
				...(f.mode & 0o111 ? { mode: f.mode } : {}),
			});
		}
		for (const { entry, content } of linuxElfs) {
			// mode 0o755：zip 内记录 Unix 可执行位，Linux unzip 解压后 frpc/frps 可直接运行
			archive.append(content, { name: entry, mode: 0o755 });
		}
		archive.append(manifestJson, { name: "manifest.json" });
		archive.append(signature, { name: "manifest.json.sig" });
		void archive.finalize();
	});
}

/** 生成单一通用包 vcpdeck-<version>-universal.zip 及同版本 sidecar 清单。 */
export async function createUniversalArchive(
	stagingDir: string,
	version: string,
	output: string,
	signer?: ReleaseManifestSigner,
): Promise<string> {
	const baseManifest = JSON.parse(
		readFileSync(join(stagingDir, "manifest.json"), "utf8"),
	) as Record<string, unknown>;
	const localPrivateKeyPem = signer ? null : readReleasePrivateKeyPem();

	const rawPackedFiles = collectFiles(stagingDir, [".pdb", ".d.ts", ".d.ts.map", ".js.map"]).filter(
		(f) =>
			f.name !== "manifest.json" &&
			f.name !== "client/dist/frp/linux-x64/frpc.gz",
	);
	const pfExtracted = extractLinuxProjectForgeElfs(rawPackedFiles);
	const packedFiles = pfExtracted.files;
	const gz = join(stagingDir, "client", "dist", "frp", "linux-x64", "frpc.gz");
	if (!existsSync(gz)) throw new Error(`缺少 gz 包装: ${gz}`);
	const frpcContent = gunzipSync(readFileSync(gz));
	const frpcEntry: ReleaseFileEntry = {
		path: "client/dist/frp/linux-x64/frpc",
		sha256: createHash("sha256").update(frpcContent).digest("hex"),
		size: frpcContent.length,
		mode: 0o755,
	};
	const pfElfEntries: ReleaseFileEntry[] = pfExtracted.elfs.map(
		({ entry, content }) => ({
			path: entry,
			sha256: createHash("sha256").update(content).digest("hex"),
			size: content.length,
			mode: 0o755,
		}),
	);

	const baseFiles = Array.isArray(baseManifest.files)
		? (baseManifest.files as ReleaseFileEntry[])
		: [];
	const baseByPath = new Map(baseFiles.map((f) => [f.path, f]));
	const files: ReleaseFileEntry[] = [
		...packedFiles.map((f) => {
			const declared = baseByPath.get(f.name);
			if (!declared) {
				throw new Error(`manifest.json 缺少包内文件条目: ${f.name}`);
			}
			return declared;
		}),
		frpcEntry,
		...pfElfEntries,
	].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

	const manifest: Record<string, unknown> = {
		...baseManifest,
		files,
	};
	const manifestJson = JSON.stringify(manifest, null, 2);
	const signature = signer
		? await signer.signManifest(manifest)
		: signManifest(manifest, localPrivateKeyPem as string);

	const archivePath = join(ROOT, output, `vcpdeck-${version}-universal.zip`);
	mkdirSync(join(ROOT, output), { recursive: true });
	if (existsSync(archivePath)) rmSync(archivePath, { force: true });
	writeFileSync(
		join(ROOT, output, `vcpdeck-${version}-universal.manifest.json`),
		manifestJson,
	);

	return new Promise((resolvePromise, reject) => {
		const out = createWriteStream(archivePath);
		const archive = new ZipArchive({ zlib: { level: 6 } });
		out.on("close", () => resolvePromise(archivePath));
		out.on("error", reject);
		archive.on("error", reject);
		archive.pipe(out);
		for (const f of packedFiles) {
			archive.file(f.abs, {
				name: f.name,
				...(f.mode & 0o111 ? { mode: f.mode } : {}),
			});
		}
		archive.append(frpcContent, { name: frpcEntry.path, mode: 0o755 });
		for (const { entry, content } of pfExtracted.elfs) {
			archive.append(content, { name: entry, mode: 0o755 });
		}
		archive.append(manifestJson, { name: "manifest.json" });
		archive.append(signature, { name: "manifest.json.sig" });
		void archive.finalize();
	});
}

/** musl 预编译 PTY 在包内的固定目标路径（与 build-musl-pty.sh 保持一致）。 */
export const MUSL_PTY_RELATIVE_PATH =
	"client/node_modules/@lydell/node-pty-linux-x64/prebuilds/linux-x64/pty.node";
/** musl PTY 构建来源凭证在包内的固定目标路径。 */
export const MUSL_PTY_META_RELATIVE_PATH =
	"client/node_modules/@lydell/node-pty-linux-x64/prebuilds/linux-x64/build-meta.json";

/** 本机默认 musl PTY 缓存目录（存放于仓库之外，供跨版本发版免重编复用）。 */
export function defaultMuslPtyCacheDir(): string {
	return join(homedir(), ".vcpdeck", "musl-pty");
}

/** musl Client 打包策略解析结果。 */
export interface MuslPtyResolution {
	includeMuslClient: boolean;
	muslPtyDir?: string;
	source?: "flag" | "env" | "default-cache";
}

/**
 * 解析本次发布是否包含 `linux-x64-musl` 构件以及 musl PTY 缓存来源：
 * - `--no-musl-client` 显式关闭；
 * - `--musl-pty-dir` / `VCPDECK_MUSL_PTY_DIR` 显式指定并启用；
 * - 未显式关闭且默认缓存 `~/.vcpdeck/musl-pty` 同时存在 `pty.node` 与 `build-meta.json` 时自动启用；
 * - 否则回落到 `--include-musl-client` 布尔开关（无缓存机器保持双平台兼容）。
 */
export function resolveMuslPtyConfig(opts: {
	includeFlag: boolean;
	noMuslFlag: boolean;
	muslPtyDirFlag?: string;
	envDir?: string;
	defaultDir?: string;
}): MuslPtyResolution {
	if (opts.noMuslFlag) {
		return { includeMuslClient: false };
	}
	if (opts.muslPtyDirFlag && opts.muslPtyDirFlag.trim().length > 0) {
		return {
			includeMuslClient: true,
			muslPtyDir: resolve(opts.muslPtyDirFlag),
			source: "flag",
		};
	}
	if (opts.envDir && opts.envDir.trim().length > 0) {
		return {
			includeMuslClient: true,
			muslPtyDir: resolve(opts.envDir),
			source: "env",
		};
	}
	const defaultDir = opts.defaultDir ?? defaultMuslPtyCacheDir();
	if (
		existsSync(join(defaultDir, "pty.node")) &&
		existsSync(join(defaultDir, "build-meta.json"))
	) {
		return {
			includeMuslClient: true,
			muslPtyDir: defaultDir,
			source: "default-cache",
		};
	}
	return { includeMuslClient: opts.includeFlag };
}

/** 经来源、运行时锁与 SHA-256 校验通过的本地 musl PTY 缓存载荷。 */
export interface VerifiedMuslPtyPayload {
	ptyBytes: Buffer;
	ptySha256: string;
	metaBytes: Buffer;
	metaSha256: string;
}

/**
 * 从本机缓存目录加载并严格校验 musl `pty.node` 与 `build-meta.json`。
 * 只要平台、角色、SHA-256、Node 运行时锁或 `@lydell/node-pty` 版本任一项不匹配即 fail-closed 报错。
 */
export function loadVerifiedMuslPtyCache(
	cacheDir: string,
	expectedLock: { runtime: { version: string; sha256: string } },
	expectedNodePtyVersion?: string,
): VerifiedMuslPtyPayload {
	const ptyPath = join(cacheDir, "pty.node");
	const metaPath = join(cacheDir, "build-meta.json");
	if (!existsSync(ptyPath) || !existsSync(metaPath)) {
		throw new Error(
			`MUSL_PTY_CACHE_INCOMPLETE: ${cacheDir} 必须同时包含 pty.node 与 build-meta.json`,
		);
	}
	const ptyBytes = readFileSync(ptyPath);
	const metaBytes = readFileSync(metaPath);
	const ptySha256 = createHash("sha256").update(ptyBytes).digest("hex");
	const metaSha256 = createHash("sha256").update(metaBytes).digest("hex");

	let meta: Record<string, unknown>;
	try {
		meta = JSON.parse(metaBytes.toString("utf8")) as Record<string, unknown>;
	} catch {
		throw new Error(`MUSL_PTY_UNVERIFIED: ${metaPath} 不是合法 JSON`);
	}
	if (meta.platform !== "linux-x64-musl") {
		throw new Error(
			`MUSL_PTY_UNVERIFIED: 缓存 build-meta 平台为 ${String(meta.platform)}`,
		);
	}
	if (meta.role !== undefined && meta.role !== "client") {
		throw new Error(
			`MUSL_PTY_UNVERIFIED: 缓存 build-meta role 为 ${String(meta.role)}`,
		);
	}
	const expectedSha = String(meta.ptySha256 ?? "").toLowerCase();
	if (expectedSha !== ptySha256) {
		throw new Error("MUSL_PTY_UNVERIFIED: 缓存 pty.node 与 build-meta 的 SHA-256 不一致");
	}
	const runtime = meta.runtime as
		| { version?: unknown; sha256?: unknown }
		| undefined;
	if (
		!runtime ||
		runtime.version !== expectedLock.runtime.version ||
		String(runtime.sha256 ?? "").toLowerCase() !==
			expectedLock.runtime.sha256.toLowerCase()
	) {
		throw new Error(
			`MUSL_PTY_LOCK_MISMATCH: 缓存运行时 (${String(runtime?.version ?? "unknown")}) 与 musl-inputs.lock.json (${expectedLock.runtime.version}) 不一致，请使用 build-musl-pty.sh 重新编译`,
		);
	}
	if (expectedNodePtyVersion) {
		const expectedSource = `node-pty@${expectedNodePtyVersion}`;
		if (meta.source !== expectedSource) {
			throw new Error(
				`MUSL_PTY_SOURCE_MISMATCH: 缓存来源 (${String(meta.source ?? "unknown")}) 与当前 @lydell/node-pty (${expectedSource}) 不一致，请使用 build-musl-pty.sh 重新编译`,
			);
		}
	}
	return { ptyBytes, ptySha256, metaBytes, metaSha256 };
}

/** `createMuslClientArchive` 可选参数：支持从本机缓存隔离注入 musl PTY 与自定义签名器。 */
export interface MuslClientArchiveOptions {
	muslPtyDir?: string;
	expectedNodePtyVersion?: string;
	signer?: ReleaseManifestSigner;
}

/**
 * 生成 musl Client-only 全量包（ADR-0065）。
 *
 * 与双平台包的区别：只保留 client/launcher/installers 三个根，只注入 frpc（不含 frps）；
 * artifacts 只声明 client；不产出 delta（跨 libc 不可增量）。
 * 当提供 `options.muslPtyDir` 时，仅在当前 musl 归档内替换 `pty.node` 并写入 `build-meta.json`，
 * 不改动 `stagingDir` 上的 glibc 文件，保证 `linux-x64` 构件完全隔离。
 */
export async function createMuslClientArchive(
	stagingDir: string,
	version: string,
	output: string,
	options: MuslClientArchiveOptions = {},
): Promise<string> {
	const baseManifest = JSON.parse(
		readFileSync(join(stagingDir, "manifest.json"), "utf8"),
	) as Record<string, unknown>;
	const localPrivateKeyPem = options.signer ? null : readReleasePrivateKeyPem();
	const muslLock = loadMuslInputLock(join(ROOT, MUSL_INPUT_LOCK_PATH));
	const cachedPty = options.muslPtyDir
		? loadVerifiedMuslPtyCache(
				options.muslPtyDir,
				muslLock,
				options.expectedNodePtyVersion,
			)
		: null;

	const rawMuslFiles = collectFiles(stagingDir, []).filter((f) => {
		if (f.name === "manifest.json" || f.name === "client/release-target.json") {
			return false;
		}
		if (
			cachedPty &&
			(f.name === MUSL_PTY_RELATIVE_PATH ||
				f.name === MUSL_PTY_META_RELATIVE_PATH)
		) {
			return false;
		}
		return includeInMuslClientArchive(f.name);
	});
	const pfExtractedMusl = extractLinuxProjectForgeElfs(rawMuslFiles);
	const packedFiles = pfExtractedMusl.files;
	// 描述文件只写入 musl 包与对应签名清单，旧平台包内容保持不变。
	const descriptorBytes = Buffer.from(
		`${JSON.stringify(muslLock, null, 2)}\n`,
		"utf8",
	);
	const descriptorEntry: ReleaseFileEntry = {
		path: "client/release-target.json",
		sha256: createHash("sha256").update(descriptorBytes).digest("hex"),
		size: descriptorBytes.length,
		mode: 0o644,
	};
	const frpc = gunzipSync(
		readFileSync(
			join(stagingDir, "client", "dist", "frp", "linux-x64", "frpc.gz"),
		),
	);
	const frpcEntry: ReleaseFileEntry = {
		path: "client/dist/frp/linux-x64/frpc",
		sha256: createHash("sha256").update(frpc).digest("hex"),
		size: frpc.length,
		mode: 0o755,
	};
	const cachedEntries: ReleaseFileEntry[] = cachedPty
		? [
				{
					path: MUSL_PTY_RELATIVE_PATH,
					sha256: cachedPty.ptySha256,
					size: cachedPty.ptyBytes.length,
					mode: 0o755,
				},
				{
					path: MUSL_PTY_META_RELATIVE_PATH,
					sha256: cachedPty.metaSha256,
					size: cachedPty.metaBytes.length,
					mode: 0o644,
				},
			]
		: [];
	const files: ReleaseFileEntry[] = [
		...packedFiles.map((f) => ({
			path: f.name,
			sha256: f.sha256,
			size: f.size,
			mode: f.mode,
		})),
		...cachedEntries,
		frpcEntry,
		...pfExtractedMusl.elfs.map(({ entry, content }) => ({
			path: entry,
			sha256: createHash("sha256").update(content).digest("hex"),
			size: content.length,
			mode: 0o755,
		})),
		descriptorEntry,
	].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

	// 若未通过本机缓存注入，则在 staging 目录内校对 musl pty.node 的来源证据；缺证或 SHA 不符直接拒绝。
	if (!cachedPty) {
		assertMuslPtyProvenance(stagingDir, files);
	}
	const manifest: Record<string, unknown> = {
		...baseManifest,
		artifacts: {
			client: (baseManifest.artifacts as Record<string, unknown>).client,
		},
		files,
	};
	const manifestJson = JSON.stringify(manifest, null, 2);
	const signature = options.signer
		? await options.signer.signManifest(manifest)
		: signManifest(manifest, localPrivateKeyPem as string);

	const archivePath = join(ROOT, output, `vcpdeck-${version}-linux-x64-musl.zip`);
	mkdirSync(join(ROOT, output), { recursive: true });
	if (existsSync(archivePath)) rmSync(archivePath, { force: true });
	// 同版本 sidecar：不匹配双平台 SIDECAR_PATTERN，因此永远不会被选为 delta 基线。
	writeFileSync(
		join(ROOT, output, `vcpdeck-${version}-linux-x64-musl.manifest.json`),
		manifestJson,
	);

	return new Promise((resolvePromise, reject) => {
		const out = createWriteStream(archivePath);
		const archive = new ZipArchive({ zlib: { level: 6 } });
		out.on("close", () => resolvePromise(archivePath));
		out.on("error", reject);
		archive.on("error", reject);
		archive.pipe(out);
		for (const f of packedFiles) {
			archive.file(f.abs, {
				name: f.name,
				...(f.mode & 0o111 ? { mode: f.mode } : {}),
			});
		}
		if (cachedPty) {
			archive.append(cachedPty.ptyBytes, {
				name: MUSL_PTY_RELATIVE_PATH,
				mode: 0o755,
			});
			archive.append(cachedPty.metaBytes, {
				name: MUSL_PTY_META_RELATIVE_PATH,
				mode: 0o644,
			});
		}
		archive.append(frpc, { name: frpcEntry.path, mode: 0o755 });
		for (const { entry, content } of pfExtractedMusl.elfs) {
			archive.append(content, { name: entry, mode: 0o755 });
		}
		archive.append(descriptorBytes, {
			name: descriptorEntry.path,
			mode: descriptorEntry.mode,
		});
		archive.append(manifestJson, { name: "manifest.json" });
		archive.append(signature, { name: "manifest.json.sig" });
		void archive.finalize();
	});
}

/**
 * 校对 musl 包内 pty.node 的来源证据。
 *
 * `scripts/build/build-musl-pty.sh` 在真实 musl 环境编译后会在同名目录写出 `build-meta.json`；
 * 若打包时没有这份证据、平台不符或 SHA-256 不一致，说明它可能是 glibc 产物，直接拒绍打包。
 * 本地没有 musl 工具链时打包目录里根本不会有 `pty.node`，此处不伪造“已验证”。
 */
export function assertMuslPtyProvenance(
	root: string,
	entries: readonly Pick<ReleaseFileEntry, "path" | "sha256">[],
): void {
	for (const entry of entries) {
		if (!entry.path.endsWith("prebuilds/linux-x64/pty.node")) continue;
		const metaPath = join(root, dirname(entry.path), "build-meta.json");
		let meta: Record<string, unknown>;
		try {
			meta = JSON.parse(readFileSync(metaPath, "utf8")) as Record<
				string,
				unknown
			>;
		} catch {
			throw new Error(`MUSL_PTY_UNVERIFIED: ${entry.path} 缺少 build-meta.json`);
		}
		if (meta.platform !== "linux-x64-musl") {
			throw new Error(
				`MUSL_PTY_UNVERIFIED: ${entry.path} 的 build-meta 平台为 ${String(meta.platform)}`,
			);
		}
		const expected = String(meta.ptySha256 ?? "").toLowerCase();
		if (expected !== entry.sha256.toLowerCase()) {
			throw new Error(
				`MUSL_PTY_UNVERIFIED: ${entry.path} 与 build-meta 的 SHA-256 不一致`,
			);
		}
	}
}

/** 同版本 sidecar 清单文件名：`vcpdeck-<version>-<variant>.manifest.json`。 */
const SIDECAR_PATTERN =
	/^vcpdeck-(\d+\.\d+\.\d+)-(win-x64|linux-x64|universal)\.manifest\.json$/;

/** 每个平台最多用于求差集的历史基线数，与 CLI 上传侧「每组最多 3 个 delta」一致。 */
const DELTA_BASELINE_LIMIT = 3;

export type DeltaVariant = ArchiveVariant | "universal";

/**
 * 挑出可用作差集基线的 sidecar：同 variant、版本低于当前版本，按版本降序最多取 3 个。
 * 旧发布包的 manifest.json 没有 files 字段，无法充当 Launcher 基线，因此只认本脚本写出的 sidecar。
 */
export function selectDeltaBaselines(
	fileNames: string[],
	version: string,
	variant: DeltaVariant,
): string[] {
	const candidates: Array<{ name: string; version: string }> = [];
	for (const name of fileNames) {
		const match = SIDECAR_PATTERN.exec(name);
		if (!match || match[2] !== variant) continue;
		if (compareVersions(match[1], version) >= 0) continue;
		candidates.push({ name, version: match[1] });
	}
	return candidates
		.sort((a, b) => compareVersions(b.version, a.version))
		.slice(0, DELTA_BASELINE_LIMIT)
		.map((entry) => entry.name);
}

/** 读取 sidecar 清单中的文件列表与可选 artifacts 元数据。 */
function readSidecar(path: string): { files: ReleaseFileEntry[]; artifacts?: unknown } {
	const parsed = JSON.parse(readFileSync(path, "utf8")) as {
		files?: unknown;
		artifacts?: unknown;
	};
	return {
		files: Array.isArray(parsed.files) ? (parsed.files as ReleaseFileEntry[]) : [],
		artifacts: parsed.artifacts,
	};
}

/**
 * 为单个发布变体产出增量包：读取输出目录里的历史 sidecar 清单，求差集后逐基线生成 delta。
 * 与基线完全一致、变更量不小于全量包、或 universal 下 artifacts 元数据变化时跳过，不产无意义或损坏的 delta。
 */
export async function buildDeltas(opts: {
	stagingDir: string;
	version: string;
	output: string;
	variant: DeltaVariant;
	targetFiles: ReleaseFileEntry[];
	targetArtifacts?: unknown;
	fullSize: number;
	privateKeyPem?: string;
	signer?: ReleaseManifestSigner;
}): Promise<string[]> {
	const outputDir = join(ROOT, opts.output);
	const sidecarNames = readdirSync(outputDir).filter((name) =>
		SIDECAR_PATTERN.test(name),
	);
	const deltaPaths: string[] = [];
	for (const baselineName of selectDeltaBaselines(
		sidecarNames,
		opts.version,
		opts.variant,
	)) {
		const fromVersion = SIDECAR_PATTERN.exec(baselineName)?.[1];
		if (!fromVersion) continue;
		const baseline = readSidecar(join(outputDir, baselineName));
		if (
			opts.variant === "universal" &&
			opts.targetArtifacts !== undefined &&
			canonicalJson(baseline.artifacts) !== canonicalJson(opts.targetArtifacts)
		) {
			console.log(
				`[pack-release] 跳过 delta ${fromVersion} → ${opts.version} (universal)：artifacts 元数据变化`,
			);
			continue;
		}
		const changedFiles = diffFileList(opts.targetFiles, baseline.files);
		if (changedFiles.length === 0) {
			console.log(
				`[pack-release] 跳过 delta ${fromVersion} → ${opts.version} (${opts.variant})：与基线完全一致`,
			);
			continue;
		}
		const changedBytes = changedFiles.reduce(
			(total, file) => total + file.size,
			0,
		);
		if (changedBytes >= opts.fullSize) {
			console.log(
				`[pack-release] 跳过 delta ${fromVersion} → ${opts.version} (${opts.variant})：变更量不小于全量包`,
			);
			continue;
		}
		const deltaPath = await createDeltaArchive({
			stagingDir: opts.stagingDir,
			version: opts.version,
			output: opts.output,
			variant: opts.variant,
			fromVersion,
			changedFiles,
			// delta.json 的 files 必须是完整目标清单：Launcher 逐条组装，包内有的复制校验、
			// 包内没有的从基线目录硬链接；被删除的文件由清单缺失表达。
			manifest: {
				version: opts.version,
				protocolVersion: 2,
				kind: "delta",
				fromVersion,
				files: opts.targetFiles,
			},
			privateKeyPem: opts.privateKeyPem,
			signer: opts.signer,
		});
		deltaPaths.push(deltaPath);
		console.log(
			`[pack-release] 增量包: ${deltaPath}（相对 ${fromVersion} 变更 ${changedFiles.length} 个文件）`,
		);
	}
	return deltaPaths;
}

/**
 * 生成增量包：包内只放变更集文件内容，delta.json 携带**完整**目标清单及其签名。
 *
 * 清单必须完整而不是只列变更集，否则 Launcher 组装出的目标目录只有变更文件，
 * 其余文件不会从基线硬链接补齐（0.23.9 生产事故即此）。
 */
export async function createDeltaArchive(opts: {
	stagingDir: string;
	version: string;
	output: string;
	variant: DeltaVariant;
	fromVersion: string;
	changedFiles: ReleaseFileEntry[];
	manifest: Record<string, unknown>;
	privateKeyPem?: string;
	signer?: ReleaseManifestSigner;
}): Promise<string> {
	const archivePath = join(
		ROOT,
		opts.output,
		`vcpdeck-${opts.version}-${opts.variant}-delta-${opts.fromVersion}.zip`,
	);
	mkdirSync(join(ROOT, opts.output), { recursive: true });
	if (existsSync(archivePath)) rmSync(archivePath, { force: true });

	const deltaJson = JSON.stringify(opts.manifest);
	const signature = opts.signer
		? await opts.signer.signManifest(opts.manifest)
		: signManifest(opts.manifest, opts.privateKeyPem ?? readReleasePrivateKeyPem());
	const frpcGz = join(opts.stagingDir, "client", "dist", "frp", "linux-x64", "frpc.gz");
	// 在 Promise 之外预读，缺少变更文件直接以同步异常冒泡（async ⇒ rejected Promise）。
	const payloads = opts.changedFiles.map((f) => ({
		name: f.path,
		mode: f.mode,
		content:
			f.path === "client/dist/frp/linux-x64/frpc" && !existsSync(join(opts.stagingDir, f.path))
				? gunzipSync(readFileSync(frpcGz))
				: readFileSync(join(opts.stagingDir, f.path)),
	}));

	return new Promise((resolvePromise, reject) => {
		const out = createWriteStream(archivePath);
		const archive = new ZipArchive({ zlib: { level: 6 } });
		out.on("close", () => resolvePromise(archivePath));
		out.on("error", reject);
		archive.on("error", reject);
		archive.pipe(out);
		archive.append(deltaJson, { name: "delta.json" });
		archive.append(signature, { name: "delta.json.sig" });
		for (const p of payloads) {
			archive.append(p.content, { name: p.name, mode: p.mode });
		}
		void archive.finalize();
	});
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	let remoteClient: RemoteReleaseClient | undefined;
	if (!args.offline) {
		try {
			const ctx = await createRemoteReleaseClient({ env: args.env, cwd: ROOT });
			remoteClient = ctx.remote;
		} catch (error) {
			// 若本机已显式提供私钥且只做本地打包，允许在未配 CLI 环境时继续
			if (!process.env.VCPDECK_RELEASE_PRIVATE_KEY_PEM && !process.env.VCPDECK_RELEASE_PRIVATE_KEY_PATH) {
				throw error;
			}
		}
	}
	const signer = await resolveReleaseSigner({
		env: args.env,
		offline: args.offline,
		cwd: ROOT,
		remoteClient,
	});
	console.log(
		signer.source === "remote-server"
			? `[pack-release] 已连接远程签名器（fingerprint=${signer.keyFingerprint?.slice(0, 12) ?? "unknown"}…）`
			: "[pack-release] 使用本地私钥签名",
	);

	const preparedFiles = [
		"package.json",
		"packages/shared/package.json",
		"packages/sdk/package.json",
		"packages/cli/package.json",
		"packages/vcp-plugin/package.json",
		"packages/shared/src/version.ts",
		"plugins.json",
		"plugins/vcpdeck/plugin-manifest.json",
		"plugins/vcpdeck/index.cjs",
		"dist/VCPDeckBridge.zip",
		"pnpm-lock.yaml",
		"skills/vcpdeck/vcpdeck.cjs",
	].map((path) => join(ROOT, path));
	const originals = new Map<string, Buffer | undefined>(
		preparedFiles.map((path) => [
			path,
			existsSync(path) ? readFileSync(path) : undefined,
		]),
	);
	// staging 必须放在 workspace 之外（OS 临时目录），否则 pnpm 视其为 workspace 成员
	const stagingDir = join(tmpdir(), "vcpdeck-release-staging");
	rmSync(stagingDir, { recursive: true, force: true });
	mkdirSync(stagingDir, { recursive: true });

	try {
		// 1. 同步发布版本并全量构建（tsc 构建同时充当类型检查门禁）
		run(["node", "scripts/build/inject-version.cjs", args.version], "同步发布版本");
		run(
			["pnpm", "install", "--frozen-lockfile", "--lockfile-only"],
			"验证 lockfile",
		);
		run(["pnpm", "--filter", "@vcpdeck/shared", "build"], "shared 构建");
		run(["pnpm", "--filter", "@vcpdeck/sdk", "build"], "SDK 构建");
		run(["pnpm", "--filter", "@vcpdeck/cli", "build"], "CLI/Skill 构建");
		run(["node", "skills/vcpdeck/vcpdeck.cjs", "--help"], "CLI/Skill 冒烟");
		run(
			["pnpm", "--filter", "@vcpdeck/vcp-plugin", "build"],
			"VCPDeckBridge 商店构件",
		);
		run(["pnpm", "--filter", "@vcpdeck/server", "build"], "server 构建");
		run(["pnpm", "--filter", "@vcpdeck/client", "build"], "client 构建");
		run(["pnpm", "--filter", "@vcpdeck/launcher", "build"], "Launcher 构建");
		run(["pnpm", "--filter", "@vcpdeck/frontend", "build"], "frontend 构建");
		run(
			["pnpm", "exec", "tsx", "scripts/build/download-frp.ts", `--platform=${PLATFORMS}`],
			"多平台 frp 下载",
		);

		// 2. staging 组装
		mkdirSync(join(stagingDir, "launcher", "dist"), { recursive: true });
		console.log("[pack-release] Launcher esbuild 打包（内置可信公钥）");
		await bundleLauncher(
			join(stagingDir, "launcher", "dist", "main.js"),
			signer.publicKeyPem,
		);

		const results: Array<{
			name: string;
			sha256: string;
			platform: ArchiveVariant | "linux-x64-musl" | "universal";
		}> = [];
		const outputDir = join(ROOT, args.output);
		const deltaPaths: string[] = [];

		if (args.layout === "universal") {
			const expectedNodePtyVersion = resolveExternalDeps("client")[
				"@lydell/node-pty"
			]?.replace(/^[^\d]+/, "");
			let muslConfig = resolveMuslPtyConfig({
				includeFlag: true,
				noMuslFlag: args.noMuslClient,
				muslPtyDirFlag: args.muslPtyDir,
				envDir: process.env.VCPDECK_MUSL_PTY_DIR,
			});
			if (!args.noMuslClient && !args.muslPtyDir && !process.env.VCPDECK_MUSL_PTY_DIR) {
				const targetCacheDir = defaultMuslPtyCacheDir();
				const muslLock = loadMuslInputLock(join(ROOT, MUSL_INPUT_LOCK_PATH));
				await ensureLocalMuslPtyCache({
					cacheDir: targetCacheDir,
					expectedLock: muslLock,
					expectedNodePtyVersion,
					offline: args.offline,
					remoteClient,
					verifyCache: (dir) => {
						loadVerifiedMuslPtyCache(dir, muslLock, expectedNodePtyVersion);
					},
				});
				muslConfig = resolveMuslPtyConfig({
					includeFlag: true,
					noMuslFlag: args.noMuslClient,
					muslPtyDirFlag: args.muslPtyDir,
					envDir: process.env.VCPDECK_MUSL_PTY_DIR,
				});
			}
			if (!muslConfig.includeMuslClient || !muslConfig.muslPtyDir) {
				throw new Error(
					"universal 布局必须包含已校验的 musl PTY 缓存（~/.vcpdeck/musl-pty 或 --musl-pty-dir / VCPDECK_MUSL_PTY_DIR）",
				);
			}
			console.log(
				`[pack-release] 复用本地 musl PTY 缓存（${muslConfig.source}）: ${muslConfig.muslPtyDir}`,
			);
			const serverDeps = await stageUniversalServer(stagingDir);
			const clientDeps = await stageUniversalClient(stagingDir, muslConfig.muslPtyDir);
			const releaseFiles = buildFileList(
				collectFiles(stagingDir, []).filter(
					(f) =>
						f.name !== "manifest.json" &&
						f.name !== "client/dist/frp/linux-x64/frpc.gz",
				),
			);
			const frpcBytes = gunzipSync(
				readFileSync(join(stagingDir, "client", "dist", "frp", "linux-x64", "frpc.gz")),
			);
			releaseFiles.push({
				path: "client/dist/frp/linux-x64/frpc",
				sha256: createHash("sha256").update(frpcBytes).digest("hex"),
				size: frpcBytes.length,
				mode: 0o755,
			});
			releaseFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

			const artifacts = {
				server: {
					dir: "server",
					entry: "dist/main.js",
					preStart: "node node_modules/prisma/build/index.js db push",
					deps: serverDeps,
				},
				client: {
					dir: "client",
					entry: "dist/index.js",
					deps: clientDeps,
				},
			};
			writeFileSync(
				join(stagingDir, "manifest.json"),
				JSON.stringify(
					{
						version: args.version,
						layout: "universal",
						nodeVersion: args.nodeConstraint,
						launcherMinVersion: "0.25.0",
						sha256: "",
						launcher: { dir: "launcher", entry: "dist/main.js" },
						artifacts,
						protocolVersion: 2,
						files: releaseFiles,
					},
					null,
					2,
				),
			);
			cpSync(join(ROOT, "scripts", "install.cjs"), join(ROOT, args.output, "install.cjs"));
			cpSync(join(ROOT, "scripts", "uninstall.cjs"), join(ROOT, args.output, "uninstall.cjs"));

			const archivePath = await createUniversalArchive(
				stagingDir,
				args.version,
				args.output,
				signer,
			);
			const sha256 = createHash("sha256").update(readFileSync(archivePath)).digest("hex");
			results.push({ name: archivePath, sha256, platform: "universal" });
			const sidecar = readSidecar(
				join(outputDir, `vcpdeck-${args.version}-universal.manifest.json`),
			);
			const syncedBaselines = await syncRemoteBaselines({
				outputDir,
				version: args.version,
				variant: "universal",
				offline: args.offline,
				remoteClient,
			}).catch((error) => {
				console.warn(
					`[pack-release] 同步远程基线清单跳过: ${error instanceof Error ? error.message : String(error)}`,
				);
				return [] as string[];
			});
			if (syncedBaselines.length > 0) {
				console.log(`[pack-release] 已同步远程基线清单: ${syncedBaselines.join(", ")}`);
			}
			deltaPaths.push(
				...(await buildDeltas({
					stagingDir,
					version: args.version,
					output: args.output,
					variant: "universal",
					targetFiles: sidecar.files,
					targetArtifacts: sidecar.artifacts,
					fullSize: statSync(archivePath).size,
					signer,
				})),
			);
		} else {
			await stagePackage("server", stagingDir);
			await stagePackage("client", stagingDir);
			// 目标版本完整文件清单：在写 manifest.json 之前收集，避免清单自引用。
			// 保持旧六键不变，仅追加 protocolVersion 与 files，sha256 仍留空由服务端写入。
			const releaseFiles = buildFileList(
				collectFiles(stagingDir, []).filter((f) => f.name !== "manifest.json"),
			);
			writeFileSync(
				join(stagingDir, "manifest.json"),
				JSON.stringify(
					{
						version: args.version,
						nodeVersion: args.nodeConstraint,
						launcherMinVersion: "0.0.0",
						sha256: "",
						launcher: { dir: "launcher", entry: "dist/main.js" },
						artifacts: {
							server: {
								dir: "server",
								entry: "dist/main.js",
								// 不依赖 PATH/.bin（shell 执行时环境无 node_modules/.bin）
								preStart: "node node_modules/prisma/build/index.js db push",
							},
							client: { dir: "client", entry: "dist/index.js" },
						},
						protocolVersion: 2,
						files: releaseFiles,
					},
					null,
					2,
				),
			);
			// 安装/卸载脚本与 zip 平级提供（工具不寄生在 zip 内，避免解压拿脚本又依赖 zip 的重复解压）
			cpSync(
				join(ROOT, "scripts", "install.cjs"),
				join(ROOT, args.output, "install.cjs"),
			);
			cpSync(
				join(ROOT, "scripts", "uninstall.cjs"),
				join(ROOT, args.output, "uninstall.cjs"),
			);

			// 3. 压缩（win-x64 / linux-x64 两份）+ linux frp 内存注入 + sha256
			const variants: ArchiveVariant[] = ["win-x64", "linux-x64"];
			for (const variant of variants) {
				const archivePath = await createArchive(
					stagingDir,
					args.version,
					args.output,
					variant,
					signer,
				);
				const sha256 = createHash("sha256")
					.update(readFileSync(archivePath))
					.digest("hex");
				results.push({ name: archivePath, sha256, platform: variant });
			}

			// 3.0 可选 musl Client-only 全量包：不参与 delta，不要求 Server 侧 musl。
			//     本机存在已校验的 musl PTY 缓存（~/.vcpdeck/musl-pty 或 --musl-pty-dir / VCPDECK_MUSL_PTY_DIR）时自动打包。
			const muslConfig = resolveMuslPtyConfig({
				includeFlag: args.includeMuslClient,
				noMuslFlag: args.noMuslClient,
				muslPtyDirFlag: args.muslPtyDir,
				envDir: process.env.VCPDECK_MUSL_PTY_DIR,
			});
			if (muslConfig.includeMuslClient) {
				const expectedNodePtyVersion = resolveExternalDeps("client")[
					"@lydell/node-pty"
				]?.replace(/^[^\d]+/, "");
				if (muslConfig.muslPtyDir) {
					console.log(
						`[pack-release] 复用本地 musl PTY 缓存（${muslConfig.source}）: ${muslConfig.muslPtyDir}`,
					);
				}
				const muslPath = await createMuslClientArchive(
					stagingDir,
					args.version,
					args.output,
					{
						muslPtyDir: muslConfig.muslPtyDir,
						expectedNodePtyVersion,
						signer,
					},
				);
				const sha256 = createHash("sha256")
					.update(readFileSync(muslPath))
					.digest("hex");
				results.push({
					name: muslPath,
					sha256,
					platform: "linux-x64-musl",
				});
			}

			// 3.1 增量包：以输出目录里最近 3 个历史 sidecar 清单为基线求差集。
			//     旧发布包 manifest 没有 files，不能当基线，所以首个新格式版本自然不产 delta。
			for (const { name: fullPath, platform } of results) {
				// musl 不产 delta：跨 libc 的增量组装没有可信基线。
				if (platform === "linux-x64-musl" || platform === "universal") continue;
				await syncRemoteBaselines({
					outputDir,
					version: args.version,
					variant: platform,
					offline: args.offline,
					remoteClient,
				}).catch(() => []);
				deltaPaths.push(
					...(await buildDeltas({
						stagingDir,
						version: args.version,
						output: args.output,
						variant: platform,
						targetFiles: readSidecar(
							join(
								outputDir,
								`vcpdeck-${args.version}-${platform}.manifest.json`,
							),
						).files,
						fullSize: statSync(fullPath).size,
						signer,
					})),
				);
			}
		}

		console.log("");
		for (const { name, sha256 } of results) {
			console.log(`[pack-release] 完成: ${name}`);
			console.log(`[pack-release] sha256: ${sha256}`);
		}
		const uploadTargets = [...results.map((r) => r.name), ...deltaPaths]
			.map((path) => basename(path))
			.join(" ");
		const serverOnlyHint = detectServerOnlyHint(ROOT);
		if (serverOnlyHint) {
			console.log(
				`[pack-release] 提示：相对 ${serverOnlyHint} 未检测到 Client/Launcher/Shared 代码变更，上传时可加 --scope=server-only 仅更新 Server。`,
			);
		}
		console.log(
			`[pack-release] 使用 CLI 上传：vcpdeck release upload ${uploadTargets}${serverOnlyHint ? " [--scope=server-only]" : ""} [--env=<name>] --wait --timeout=1800（Alibaba 直传 Provider；Local 由 CLI 协商 Server raw stream）`,
		);
		console.log(
			`[pack-release] 安装/卸载脚本与 zip 平级: ${join(ROOT, args.output, "install.cjs / uninstall.cjs")}`,
		);
	} catch (error) {
		for (const [path, content] of originals) {
			if (content === undefined) rmSync(path, { force: true });
			else writeFileSync(path, content);
		}
		throw error;
	} finally {
		rmSync(stagingDir, { recursive: true, force: true });
	}
}

/**
 * 只读检测相对上一个 Git Tag 是否未修改 Client / Launcher / Shared 业务代码。
 * 仅用于提示操作者可选 `--scope=server-only`，不自动静默决策。
 */
export function detectServerOnlyHint(repoRoot: string): string | null {
	try {
		const prevTag = execFileSync("git", ["describe", "--tags", "--abbrev=0"], {
			cwd: repoRoot,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		if (!prevTag) return null;
		const diffRaw = execFileSync(
			"git",
			["diff", "--name-only", `${prevTag}..HEAD`],
			{
				cwd: repoRoot,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "ignore"],
			},
		);
		const changed = diffRaw
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);
		if (changed.length === 0) return null;
		const touchesClientSide = changed.some((file) => {
			if (file.startsWith("packages/client/")) return true;
			if (file.startsWith("packages/launcher/")) return true;
			if (
				file.startsWith("packages/shared/") &&
				file !== "packages/shared/src/version.ts" &&
				file !== "packages/shared/package.json"
			) {
				return true;
			}
			return false;
		});
		return touchesClientSide ? null : prevTag;
	} catch {
		return null;
	}
}

// 仅直接执行时运行 main；被单测 import 时不触发发布构建
const __invokedDirectly =
	process.argv[1] !== undefined &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (__invokedDirectly) void main();
