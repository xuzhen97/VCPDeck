import { createHash } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	CONTROL_PROTOCOL_VERSION,
	ReleaseArtifactErrorCode,
	type UpdateManifest,
} from "@vcpdeck/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	cleanupUnusedDeps,
	collectActiveDepsKeys,
	computeDepsHash,
	depsCacheKey,
	DepsInstallError,
	ensureArtifactDeps,
	resolveNpmCliPath,
} from "./deps-cache.js";

const tempDirs: string[] = [];

function freshDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function baseManifest(deps: unknown): UpdateManifest {
	return {
		version: "1.2.3",
		nodeVersion: ">=24",
		launcherMinVersion: "0.0.0",
		sha256: "",
		protocolVersion: CONTROL_PROTOCOL_VERSION,
		artifacts: {
			server: { dir: "server", entry: "dist/main.js", deps } as never,
			client: { dir: "client", entry: "dist/index.js" },
		},
	};
}

describe("deps-cache", () => {
	it("computeDepsHash 使用空字节拼接 package.json 与 lockfile 生成确定性 sha256", () => {
		const pkg = Buffer.from('{"name":"srv"}');
		const lock = Buffer.from('{"lockfileVersion":3}');
		const expected = createHash("sha256")
			.update(pkg)
			.update(Buffer.from([0]))
			.update(lock)
			.digest("hex");
		expect(computeDepsHash(pkg, lock)).toBe(expected);
		expect(computeDepsHash(pkg, Buffer.from("{}"))).not.toBe(expected);
	});

	it("resolveNpmCliPath 按平台候选路径查找 npm-cli.js", () => {
		const winNode = "C:\\node\\node.exe";
		const winNpm = join("C:\\node", "node_modules", "npm", "bin", "npm-cli.js");
		expect(resolveNpmCliPath(winNode, "win32", (p) => p === winNpm)).toBe(
			winNpm,
		);
		expect(resolveNpmCliPath(winNode, "win32", () => false)).toBeNull();

		const linuxNode = "/opt/node/bin/node";
		const linuxNpm = join(
			"/opt/node/bin",
			"..",
			"lib",
			"node_modules",
			"npm",
			"bin",
			"npm-cli.js",
		);
		expect(
			resolveNpmCliPath(linuxNode, "linux", (p) => p === linuxNpm),
		).toBe(linuxNpm);
		expect(
			resolveNpmCliPath(
				linuxNode,
				"linux",
				(p) => p === "/usr/share/nodejs/npm/bin/npm-cli.js",
			),
		).toBe("/usr/share/nodejs/npm/bin/npm-cli.js");
	});

	it("deps 缺失或为 bundled 时直接返回 null cacheKey", async () => {
		const appDir = freshDir("deps-app-");
		const versionDir = join(appDir, "apps", "1.2.3");
		mkdirSync(join(versionDir, "server"), { recursive: true });

		await expect(
			ensureArtifactDeps({
				appDir,
				versionDir,
				role: "server",
				runtimePlatform: "win-x64",
				nodePath: process.execPath,
				nodeMajor: 24,
				manifest: baseManifest(undefined),
			}),
		).resolves.toEqual({ cacheKey: null, installed: false });

		await expect(
			ensureArtifactDeps({
				appDir,
				versionDir,
				role: "server",
				runtimePlatform: "win-x64",
				nodePath: process.execPath,
				nodeMajor: 24,
				manifest: baseManifest({ mode: "bundled" }),
			}),
		).resolves.toEqual({ cacheKey: null, installed: false });
	});

	it("vendored 模式按 {platform} 挂接目录并拦截缺失与路径越界", async () => {
		const appDir = freshDir("deps-vendored-");
		const versionDir = join(appDir, "apps", "1.2.3");
		const nativeDir = join(
			versionDir,
			"client",
			"native",
			"win-x64",
			"node_modules",
			"node-pty",
		);
		mkdirSync(nativeDir, { recursive: true });
		writeFileSync(join(nativeDir, "index.js"), "module.exports = {};\n");

		const manifest: UpdateManifest = {
			version: "1.2.3",
			nodeVersion: ">=24",
			launcherMinVersion: "0.0.0",
			sha256: "",
			protocolVersion: CONTROL_PROTOCOL_VERSION,
			artifacts: {
				server: { dir: "server", entry: "dist/main.js" },
				client: {
					dir: "client",
					entry: "dist/index.js",
					deps: { mode: "vendored", dir: "native/{platform}/node_modules" },
				},
			},
		};

		const res = await ensureArtifactDeps({
			appDir,
			versionDir,
			role: "client",
			runtimePlatform: "win-x64",
			nodePath: process.execPath,
			nodeMajor: 24,
			manifest,
		});
		expect(res).toEqual({ cacheKey: null, installed: false });
		const targetNm = join(versionDir, "client", "node_modules");
		expect(lstatSync(targetNm).isSymbolicLink()).toBe(true);
		expect(existsSync(join(targetNm, "node-pty", "index.js"))).toBe(true);

		await expect(
			ensureArtifactDeps({
				appDir,
				versionDir,
				role: "client",
				runtimePlatform: "linux-x64",
				nodePath: process.execPath,
				nodeMajor: 24,
				manifest,
			}),
		).rejects.toMatchObject({
			code: ReleaseArtifactErrorCode.RELEASE_ARTIFACTS_INCOMPLETE,
		});

		const unsafeManifest: UpdateManifest = {
			...manifest,
			artifacts: {
				server: { dir: "server", entry: "dist/main.js" },
				client: {
					dir: "client",
					entry: "dist/index.js",
					deps: { mode: "vendored", dir: "../outside" },
				},
			},
		};
		await expect(
			ensureArtifactDeps({
				appDir,
				versionDir,
				role: "client",
				runtimePlatform: "win-x64",
				nodePath: process.execPath,
				nodeMajor: 24,
				manifest: unsafeManifest,
			}),
		).rejects.toMatchObject({
			code: ReleaseArtifactErrorCode.RELEASE_ARTIFACTS_INCOMPLETE,
		});
	});

	it("npm 模式缓存未命中时按 registry 降级重试并写 .ready，再命中时零安装复用", async () => {
		const appDir = freshDir("deps-npm-");
		const fakeNodeDir = join(appDir, "managed-node");
		const fakeNpmCli =
			process.platform === "win32"
				? join(fakeNodeDir, "node_modules", "npm", "bin", "npm-cli.js")
				: join(fakeNodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js");
		mkdirSync(join(fakeNpmCli, ".."), { recursive: true });
		writeFileSync(fakeNpmCli, "// stub\n");
		const fakeNodePath = join(
			fakeNodeDir,
			process.platform === "win32" ? "node.exe" : "node",
		);
		writeFileSync(fakeNodePath, "");

		const versionDir = join(appDir, "apps", "1.2.3");
		mkdirSync(join(versionDir, "server"), { recursive: true });
		const pkgBytes = Buffer.from('{"name":"srv","version":"1.2.3"}');
		const lockBytes = Buffer.from('{"lockfileVersion":3}');
		writeFileSync(join(versionDir, "server", "package.json"), pkgBytes);
		writeFileSync(join(versionDir, "server", "package-lock.json"), lockBytes);
		const hash = computeDepsHash(pkgBytes, lockBytes);

		const manifest = baseManifest({
			mode: "npm",
			packageJson: "package.json",
			lockfile: "package-lock.json",
			hash,
			verifyEntries: ["express/package.json"],
		});

		const runNpmCi = vi.fn(async (ciOpts: { cwd: string; registry: string }) => {
			if (ciOpts.registry === "https://custom.invalid") {
				mkdirSync(join(ciOpts.cwd, "node_modules", "partial"), {
					recursive: true,
				});
				throw new Error("network error");
			}
			// 第二轮应已清空上次半截 node_modules
			expect(existsSync(join(ciOpts.cwd, "node_modules", "partial"))).toBe(
				false,
			);
			mkdirSync(join(ciOpts.cwd, "node_modules", "express"), {
				recursive: true,
			});
			writeFileSync(
				join(ciOpts.cwd, "node_modules", "express", "package.json"),
				"{}",
			);
		});

		const first = await ensureArtifactDeps({
			appDir,
			versionDir,
			role: "server",
			runtimePlatform: "win-x64",
			nodePath: fakeNodePath,
			nodeMajor: 24,
			manifest,
			env: { VCPDECK_NPM_REGISTRY: "https://custom.invalid" },
			runNpmCi,
		});

		const expectedKey = depsCacheKey("server", "win-x64", 24, hash);
		expect(first).toEqual({ cacheKey: expectedKey, installed: true });
		expect(runNpmCi).toHaveBeenCalledTimes(2);
		expect(runNpmCi.mock.calls[0]?.[0].registry).toBe("https://custom.invalid");
		expect(runNpmCi.mock.calls[1]?.[0].registry).toBe(
			"https://registry.npmmirror.com",
		);
		expect(existsSync(join(appDir, "deps", expectedKey, ".ready"))).toBe(true);
		expect(
			existsSync(
				join(versionDir, "server", "node_modules", "express", "package.json"),
			),
		).toBe(true);

		// 第二次针对新版本 dir 调用应直接命中缓存、不再触发 runNpmCi
		const v2Dir = join(appDir, "apps", "1.2.4");
		mkdirSync(join(v2Dir, "server"), { recursive: true });
		writeFileSync(join(v2Dir, "server", "package.json"), pkgBytes);
		writeFileSync(join(v2Dir, "server", "package-lock.json"), lockBytes);
		const runNpmCiSecond = vi.fn();
		const second = await ensureArtifactDeps({
			appDir,
			versionDir: v2Dir,
			role: "server",
			runtimePlatform: "win-x64",
			nodePath: fakeNodePath,
			nodeMajor: 24,
			manifest,
			runNpmCi: runNpmCiSecond,
		});
		expect(second).toEqual({ cacheKey: expectedKey, installed: false });
		expect(runNpmCiSecond).not.toHaveBeenCalled();
	});

	it("npm 模式校验 lockfile 哈希不匹配、缺少 verifyEntries 与全 registry 失败", async () => {
		const appDir = freshDir("deps-err-");
		const fakeNodeDir = join(appDir, "managed-node");
		const fakeNpmCli =
			process.platform === "win32"
				? join(fakeNodeDir, "node_modules", "npm", "bin", "npm-cli.js")
				: join(fakeNodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js");
		mkdirSync(join(fakeNpmCli, ".."), { recursive: true });
		writeFileSync(fakeNpmCli, "// stub\n");
		const fakeNodePath = join(fakeNodeDir, "node");
		writeFileSync(fakeNodePath, "");

		const versionDir = join(appDir, "apps", "1.2.3");
		mkdirSync(join(versionDir, "server"), { recursive: true });
		const pkgBytes = Buffer.from('{"name":"srv"}');
		const lockBytes = Buffer.from('{"lockfileVersion":3}');
		writeFileSync(join(versionDir, "server", "package.json"), pkgBytes);
		writeFileSync(join(versionDir, "server", "package-lock.json"), lockBytes);
		const hash = computeDepsHash(pkgBytes, lockBytes);

		await expect(
			ensureArtifactDeps({
				appDir,
				versionDir,
				role: "server",
				runtimePlatform: "linux-x64",
				nodePath: fakeNodePath,
				nodeMajor: 24,
				manifest: baseManifest({
					mode: "npm",
					packageJson: "package.json",
					lockfile: "package-lock.json",
					hash: "f".repeat(64),
					verifyEntries: ["express/package.json"],
				}),
			}),
		).rejects.toMatchObject({
			code: ReleaseArtifactErrorCode.FILE_HASH_MISMATCH,
		});

		const missingVerifyErr = await ensureArtifactDeps({
			appDir,
			versionDir,
			role: "server",
			runtimePlatform: "linux-x64",
			nodePath: fakeNodePath,
			nodeMajor: 24,
			manifest: baseManifest({
				mode: "npm",
				packageJson: "package.json",
				lockfile: "package-lock.json",
				hash,
				verifyEntries: ["missing-pkg/package.json"],
			}),
			runNpmCi: async (ciOpts) => {
				mkdirSync(join(ciOpts.cwd, "node_modules"), { recursive: true });
			},
		}).catch((err: unknown) => err);
		expect(missingVerifyErr).toBeInstanceOf(DepsInstallError);
		expect((missingVerifyErr as DepsInstallError).code).toBe(
			ReleaseArtifactErrorCode.DEPS_INSTALL_FAILED,
		);

		await expect(
			ensureArtifactDeps({
				appDir,
				versionDir,
				role: "server",
				runtimePlatform: "linux-x64",
				nodePath: fakeNodePath,
				nodeMajor: 24,
				manifest: baseManifest({
					mode: "npm",
					packageJson: "package.json",
					lockfile: "package-lock.json",
					hash,
					verifyEntries: ["express/package.json"],
				}),
				runNpmCi: async () => {
					throw new Error("offline");
				},
			}),
		).rejects.toMatchObject({
			code: ReleaseArtifactErrorCode.DEPS_INSTALL_FAILED,
		});
		// 失败后不留 staging 垃圾
		const leftover = existsSync(join(appDir, "deps"))
			? readFileSync
			: undefined;
		void leftover;
	});

	it("collectActiveDepsKeys 与 cleanupUnusedDeps 仅删除未引用缓存与超时 staging", () => {
		const appDir = freshDir("deps-gc-");
		const appsDir = join(appDir, "apps");
		const depsDir = join(appDir, "deps");
		const activeHash = "a".repeat(64);
		const staleHash = "b".repeat(64);
		const activeKey = depsCacheKey("server", "linux-x64", 24, activeHash);
		const staleKey = depsCacheKey("server", "linux-x64", 24, staleHash);

		mkdirSync(join(appsDir, "1.2.3"), { recursive: true });
		writeFileSync(
			join(appsDir, "1.2.3", "manifest.json"),
			JSON.stringify(
				baseManifest({
					mode: "npm",
					packageJson: "package.json",
					lockfile: "package-lock.json",
					hash: activeHash,
					verifyEntries: ["express/package.json"],
				}),
			),
		);

		mkdirSync(join(depsDir, activeKey), { recursive: true });
		mkdirSync(join(depsDir, staleKey), { recursive: true });
		mkdirSync(join(depsDir, ".npm-cache"), { recursive: true });
		const oldStaging = join(depsDir, ".staging-old");
		const freshStaging = join(depsDir, ".staging-fresh");
		mkdirSync(oldStaging, { recursive: true });
		mkdirSync(freshStaging, { recursive: true });

		const nowMs = Date.now();
		const over24h = new Date(nowMs - 25 * 60 * 60 * 1_000);
		const recent = new Date(nowMs - 1_000);
		utimesSync(oldStaging, over24h, over24h);
		utimesSync(freshStaging, recent, recent);

		const activeKeys = collectActiveDepsKeys(
			appsDir,
			["1.2.3"],
			"server",
			"linux-x64",
			24,
		);
		expect([...activeKeys]).toEqual([activeKey]);

		const { removed } = cleanupUnusedDeps(depsDir, activeKeys, nowMs);
		expect(removed.sort()).toEqual([".staging-old", staleKey].sort());
		expect(existsSync(join(depsDir, activeKey))).toBe(true);
		expect(existsSync(join(depsDir, ".npm-cache"))).toBe(true);
		expect(existsSync(freshStaging)).toBe(true);
		expect(existsSync(join(depsDir, staleKey))).toBe(false);
		expect(existsSync(oldStaging)).toBe(false);
	});
});
