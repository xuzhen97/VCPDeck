import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VersionStore, type VersionFsOps } from "./versions.js";

/** 测试辅助：带错误包装的 mkdir（满足静态检查的防御性要求） */
async function ensureDir(p: string): Promise<void> {
	try {
		await mkdir(p, { recursive: true });
	} catch (e) {
		throw new Error(
			`创建测试目录失败 ${p}: ${e instanceof Error ? e.message : String(e)}`,
		);
	}
}

/** 测试辅助：带错误包装的写文件 */
async function writeTextFile(p: string, content: string): Promise<void> {
	try {
		await writeFile(p, content);
	} catch (e) {
		throw new Error(
			`写测试文件失败 ${p}: ${e instanceof Error ? e.message : String(e)}`,
		);
	}
}

/** 测试辅助：带错误包装的读 JSON 文件 */
async function readJsonFile(p: string): Promise<unknown> {
	try {
		return JSON.parse(await readFile(p, "utf-8"));
	} catch (e) {
		throw new Error(
			`读测试 JSON 失败 ${p}: ${e instanceof Error ? e.message : String(e)}`,
		);
	}
}

/** 内存 fake fs：模拟 symlink 语义（Windows 开发机上无法真实创建 symlink） */
function makeFakeFs(dirs: string[]): VersionFsOps {
	const links = new Map<string, string>();
	const files = new Map<string, string>();
	return {
		readFile: async (p: string) => {
			const v = files.get(p);
			if (v === undefined) throw new Error("ENOENT");
			return v;
		},
		writeFile: async (p: string, d: string) => {
			files.set(p, d);
		},
		readdir: async () => dirs,
		readlink: async (p: string) => {
			const v = links.get(p);
			if (v === undefined) throw new Error("ENOENT");
			return v;
		},
		symlinkSync: (t: string, p: string) => {
			links.set(p, t);
		},
		renameSync: (o: string, n: string) => {
			if (links.has(o)) {
				links.set(n, links.get(o) as string);
				links.delete(o);
			} else if (files.has(o)) {
				files.set(n, files.get(o) as string);
				files.delete(o);
			}
		},
		unlinkSync: (p: string) => {
			links.delete(p);
			files.delete(p);
		},
		existsSync: () => true,
		rm: async () => undefined,
	};
}

describe("VersionStore", () => {
	let dir: string;
	let appsDir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "versions-"));
		appsDir = join(dir, "apps");
		await ensureDir(appsDir);
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	describe("Linux（symlink 切换，fake fs）", () => {
		it("switchTo 创建 current 符号链接，currentVersion 可解析", async () => {
			const store = new VersionStore({
				appsDir,
				platform: "linux",
				fs: makeFakeFs([]),
			});

			await store.switchTo("1.2.0");

			expect(await store.currentVersion()).toBe("1.2.0");
		});

		it("重复切换覆盖旧链接", async () => {
			const store = new VersionStore({
				appsDir,
				platform: "linux",
				fs: makeFakeFs([]),
			});
			await store.switchTo("1.1.0");

			await store.switchTo("1.2.0");

			expect(await store.currentVersion()).toBe("1.2.0");
		});

		it("未切换时 currentVersion 为 null", async () => {
			const store = new VersionStore({
				appsDir,
				platform: "linux",
				fs: makeFakeFs([]),
			});
			await expect(store.currentVersion()).resolves.toBeNull();
		});
	});

	describe("Windows（state.json 指针，真实 fs）", () => {
		it("switchTo 原子写入 state.json，currentVersion 可解析", async () => {
			const store = new VersionStore({ appsDir, platform: "win32" });
			await ensureDir(join(appsDir, "1.2.0"));

			await store.switchTo("1.2.0");

			expect(await store.currentVersion()).toBe("1.2.0");
			const state = await readJsonFile(join(appsDir, "state.json"));
			expect(state).toEqual({ current: "1.2.0" });
		});

		it("写入不留临时文件（tmp+rename）", async () => {
			const store = new VersionStore({ appsDir, platform: "win32" });
			await store.switchTo("1.2.0");

			const entries = await import("node:fs/promises").then((fs) =>
				fs.readdir(appsDir),
			);
			expect(entries.filter((n) => n.includes("tmp"))).toEqual([]);
		});

		it("未切换时 currentVersion 为 null", async () => {
			const store = new VersionStore({ appsDir, platform: "win32" });
			await expect(store.currentVersion()).resolves.toBeNull();
		});
	});

	describe("isPrepared", () => {
		const version = "1.2.3";
		const manifest = {
			version,
			nodeVersion: ">=24",
			launcherMinVersion: "0.0.0",
			sha256: "",
			artifacts: {
				server: { dir: "server", entry: "dist/main.js" },
				client: { dir: "client", entry: "dist/index.js" },
			},
		};

		async function writeManifest(): Promise<void> {
			await writeTextFile(
				join(appsDir, version, "manifest.json"),
				JSON.stringify(manifest),
			);
		}

		it("仅有 Launcher payload 的目录不视为已准备", async () => {
			await ensureDir(join(appsDir, version, "launcher", "dist"));
			await writeTextFile(
				join(appsDir, version, "launcher", "dist", "main.js"),
				"launcher",
			);

			const store = new VersionStore({ appsDir });

			expect(await store.isPrepared(version, "server")).toBe(false);
			expect(await store.isPrepared(version, "client")).toBe(false);
		});

		it("manifest 损坏、版本不符或业务入口缺失均不视为已准备", async () => {
			await ensureDir(join(appsDir, version));
			const store = new VersionStore({ appsDir });

			await writeTextFile(join(appsDir, version, "manifest.json"), "{");
			expect(await store.isPrepared(version, "server")).toBe(false);

			await writeTextFile(
				join(appsDir, version, "manifest.json"),
				JSON.stringify({ ...manifest, version: "9.9.9" }),
			);
			expect(await store.isPrepared(version, "server")).toBe(false);

			await writeTextFile(
				join(appsDir, version, "manifest.json"),
				JSON.stringify(manifest),
			);
			expect(await store.isPrepared(version, "server")).toBe(false);
		});

		it("完整 Server 和 Client 目录视为已准备", async () => {
			await ensureDir(join(appsDir, version, "server", "dist"));
			await ensureDir(join(appsDir, version, "client", "dist"));
			await writeManifest();
			await writeTextFile(
				join(appsDir, version, "server", "dist", "main.js"),
				"server",
			);
			await writeTextFile(
				join(appsDir, version, "client", "dist", "index.js"),
				"client",
			);

			const store = new VersionStore({ appsDir });

			expect(await store.isPrepared(version, "server")).toBe(true);
			expect(await store.isPrepared(version, "client")).toBe(true);
		});
	});

	describe("removeVersion", () => {
		it("递归删除版本目录", async () => {
			const versionDir = join(appsDir, "1.2.3", "launcher", "dist");
			await ensureDir(versionDir);
			await writeTextFile(join(versionDir, "main.js"), "partial");
			const store = new VersionStore({ appsDir });

			await store.removeVersion("1.2.3");

			expect((await import("node:fs")).existsSync(join(appsDir, "1.2.3"))).toBe(false);
		});
	});

	describe("硬链接共享文件留存", () => {
		it("删除基线版本目录后，新版本下由硬链接共享的文件仍完整可读", async () => {
			const { linkSync, readFileSync } = await import("node:fs");
			const baseline = join(appsDir, "0.9.0");
			const target = join(appsDir, "1.2.3");
			await ensureDir(join(baseline, "server", "dist"));
			await ensureDir(join(target, "server", "dist"));
			await writeTextFile(
				join(baseline, "server", "dist", "shared.js"),
				"shared-content",
			);
			linkSync(
				join(baseline, "server", "dist", "shared.js"),
				join(target, "server", "dist", "shared.js"),
			);

			const store = new VersionStore({ appsDir });
			await store.removeVersion("0.9.0");

			expect(
				readFileSync(join(target, "server", "dist", "shared.js"), "utf8"),
			).toBe("shared-content");
		});

		it("removeVersion 先解除 node_modules 链接/junction 再删除版本目录，不伤及共享 deps 缓存", async () => {
			const { existsSync, symlinkSync } = await import("node:fs");
			const sharedDeps = join(dir, "deps", "srv-hash", "node_modules");
			await ensureDir(sharedDeps);
			const sentinel = join(sharedDeps, "sentinel.txt");
			await writeTextFile(sentinel, "keep-me\n");

			await ensureDir(join(appsDir, "1.0.0", "server"));
			symlinkSync(
				sharedDeps,
				join(appsDir, "1.0.0", "server", "node_modules"),
				process.platform === "win32" ? "junction" : "dir",
			);

			const store = new VersionStore({ appsDir });
			await store.removeVersion("1.0.0");

			expect(existsSync(join(appsDir, "1.0.0"))).toBe(false);
			expect(existsSync(sentinel)).toBe(true);
			expect(await readFile(sentinel, "utf-8")).toBe("keep-me\n");
		});
	});

	describe("listVersions", () => {
		it("列出全部版本目录", async () => {
			const store = new VersionStore({ appsDir, platform: "linux" });
			await ensureDir(join(appsDir, "1.1.0"));
			await ensureDir(join(appsDir, "1.2.0"));
			await writeTextFile(join(appsDir, "unrelated.txt"), "x");

			const versions = await store.listVersions();

			expect(versions).toEqual(["1.1.0", "1.2.0"]);
		});
	});
});
