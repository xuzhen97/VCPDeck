import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	Daemon,
	createLauncherLogger,
	downloadWithRetry,
	shouldAcceptDelta,
	type VersionRetentionLike,
} from "./daemon.js";

const tempDirs: string[] = [];

async function tempZipPath(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "launcher-download-"));
	tempDirs.push(dir);
	return join(dir, "x.zip");
}

describe("Daemon 版本保留生命周期", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	function makeRetention(): VersionRetentionLike & {
		initialize: ReturnType<typeof vi.fn>;
		recordSuccessful: ReturnType<typeof vi.fn>;
		cleanup: ReturnType<typeof vi.fn>;
	} {
		return {
			initialize: vi.fn().mockResolvedValue(undefined),
			recordSuccessful: vi.fn().mockResolvedValue(true),
			cleanup: vi.fn().mockResolvedValue({
				removed: [],
				failed: [],
				disabled: false,
			}),
		};
	}

	function internals(daemon: Daemon): {
		initializeRetention(): Promise<void>;
		scheduleRetentionStartupCleanup(): void;
		cancelRetentionStartupCleanup(): void;
		onSuccessfulApply(version: string, previous: string | null): Promise<void>;
		pendingVersion: string | null;
	} {
		return daemon as unknown as {
			initializeRetention(): Promise<void>;
			scheduleRetentionStartupCleanup(): void;
			cancelRetentionStartupCleanup(): void;
			onSuccessfulApply(version: string, previous: string | null): Promise<void>;
			pendingVersion: string | null;
		};
	}

	it("启动 current 后初始化，并在稳定延时后执行补扫", async () => {
		vi.useFakeTimers();
		const retention = makeRetention();
		const daemon = new Daemon({
			appDir: "/tmp/vcpdeck-launcher-test",
			artifact: "client",
			retention,
		});
		const methods = internals(daemon);

		await methods.initializeRetention();
		methods.scheduleRetentionStartupCleanup();
		await vi.advanceTimersByTimeAsync(29_999);
		expect(retention.cleanup).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1);
		expect(retention.cleanup).toHaveBeenCalledOnce();
		expect(retention.cleanup).toHaveBeenCalledWith(undefined);
	});

	it("启动补扫执行时保护尚未 apply 的 pending target", async () => {
		vi.useFakeTimers();
		const retention = makeRetention();
		const daemon = new Daemon({
			appDir: "/tmp/vcpdeck-launcher-test",
			artifact: "client",
			retention,
		});
		const methods = internals(daemon);
		methods.pendingVersion = "1.3.0";

		methods.scheduleRetentionStartupCleanup();
		await vi.advanceTimersByTimeAsync(30_000);

		expect(retention.cleanup).toHaveBeenCalledWith(new Set(["1.3.0"]));
	});

	it("成功 apply 记录 target，并保护 target 与 previous", async () => {
		const retention = makeRetention();
		const daemon = new Daemon({
			appDir: "/tmp/vcpdeck-launcher-test",
			artifact: "client",
			retention,
		});

		await internals(daemon).onSuccessfulApply("1.3.0", "1.2.0");

		expect(retention.recordSuccessful).toHaveBeenCalledWith("1.3.0");
		expect(retention.cleanup).toHaveBeenCalledWith(new Set(["1.3.0", "1.2.0"]));
	});

	it("shutdown 前取消尚未执行的启动补扫", async () => {
		vi.useFakeTimers();
		const retention = makeRetention();
		const daemon = new Daemon({
			appDir: "/tmp/vcpdeck-launcher-test",
			artifact: "client",
			retention,
		});
		const methods = internals(daemon);

		methods.scheduleRetentionStartupCleanup();
		methods.cancelRetentionStartupCleanup();
		await vi.advanceTimersByTimeAsync(30_000);

		expect(retention.cleanup).not.toHaveBeenCalled();
	});
});

describe("downloadWithRetry", () => {
	afterEach(async () => {
		await Promise.all(
			tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
		);
	});

	it("下载收到 502 后重新请求更新入口并成功", async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
			.mockResolvedValueOnce(new Response("zip", { status: 200 }));
		const dest = await tempZipPath();

		await downloadWithRetry(
			"http://server/api/releases/1.2.1/file",
			dest,
			fetchImpl,
			async () => {},
		);

		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(await readFile(dest, "utf8")).toBe("zip");
	});

	it("下载网络异常后重试并成功", async () => {
		const fetchImpl = vi
			.fn()
			.mockRejectedValueOnce(new TypeError("fetch failed"))
			.mockResolvedValueOnce(new Response("zip", { status: 200 }));
		const dest = await tempZipPath();

		await downloadWithRetry(
			"http://server/api/releases/1.2.1/file",
			dest,
			fetchImpl,
			async () => {},
		);

		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(await readFile(dest, "utf8")).toBe("zip");
	});

	it("下载收到 404 不重试", async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValue(new Response("missing", { status: 404 }));
		const dest = await tempZipPath();

		await expect(
			downloadWithRetry(
				"http://server/api/releases/1.2.1/file",
				dest,
				fetchImpl,
				async () => {},
			),
		).rejects.toThrow("HTTP 404");
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it("连续网络异常达到三次上限后失败", async () => {
		const fetchImpl = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
		const dest = await tempZipPath();

		await expect(
			downloadWithRetry(
				"http://server/api/releases/1.2.1/file",
				dest,
				fetchImpl,
				async () => {},
			),
		).rejects.toThrow("下载失败: 网络错误");
		expect(fetchImpl).toHaveBeenCalledTimes(3);
	});

	it("成功响应写盘失败时不重试", async () => {
		const fetchImpl = vi.fn().mockResolvedValue(new Response("zip", { status: 200 }));
		const dir = await mkdtemp(join(tmpdir(), "launcher-download-"));
		tempDirs.push(dir);
		const dest = join(dir, "missing", "x.zip");

		await expect(
			downloadWithRetry(
				"http://server/api/releases/1.2.1/file",
				dest,
				fetchImpl,
				async () => {},
			),
		).rejects.toMatchObject({ code: "DOWNLOAD_FAILED" });
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it("响应体传流中途中断时清理残片并重试成功", async () => {
		const brokenStream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode("partial-"));
				controller.error(new Error("premature close"));
			},
		});
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(new Response(brokenStream, { status: 200 }))
			.mockResolvedValueOnce(new Response("complete-zip", { status: 200 }));
		const dest = await tempZipPath();

		await downloadWithRetry(
			"http://server/api/releases/1.2.1/file",
			dest,
			fetchImpl,
			async () => {},
		);

		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(await readFile(dest, "utf8")).toBe("complete-zip");
	});
});

describe("shouldAcceptDelta 与 createLauncherLogger", () => {
	afterEach(async () => {
		await Promise.all(
			tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
		);
	});

	it("Windows 即使存在 runtime/node 也允许接收 delta，仅 Linux musl/runtime 禁用", async () => {
		const { mkdirSync } = await import("node:fs");
		const dir = await mkdtemp(join(tmpdir(), "launcher-delta-"));
		tempDirs.push(dir);
		mkdirSync(join(dir, "runtime", "node"), { recursive: true });

		expect(shouldAcceptDelta(dir, "win32", false)).toBe(true);
		expect(shouldAcceptDelta(dir, "linux", false)).toBe(false);
		expect(shouldAcceptDelta(dir, "linux", true)).toBe(false);

		const cleanLinuxDir = await mkdtemp(join(tmpdir(), "launcher-delta-linux-"));
		tempDirs.push(cleanLinuxDir);
		expect(shouldAcceptDelta(cleanLinuxDir, "linux", false)).toBe(true);
		expect(shouldAcceptDelta(cleanLinuxDir, "linux", true)).toBe(false);
	});

	it("createLauncherLogger 写入 launcher.log 并在超限时滚动到 launcher.log.1", async () => {
		const dir = await mkdtemp(join(tmpdir(), "launcher-log-"));
		tempDirs.push(dir);
		const log = createLauncherLogger(dir, { maxBytes: 80, mirrorConsole: false });

		log("first-line-" + "x".repeat(60));
		log("second-line");

		const current = await readFile(join(dir, "launcher.log"), "utf8");
		const rotated = await readFile(join(dir, "launcher.log.1"), "utf8");
		expect(rotated).toContain("first-line-");
		expect(current).toContain("second-line");
	});
});

describe("prepare 后台状态机", () => {
	function makeStubRetention() {
		return {
			initialize: vi.fn().mockResolvedValue(undefined),
			recordSuccessful: vi.fn().mockResolvedValue(true),
			cleanup: vi.fn().mockResolvedValue({
				removed: [],
				failed: [],
				disabled: false,
			}),
		};
	}

	function controlHandlers(daemon: Daemon) {
		return daemon as unknown as {
			updater: { prepare: ReturnType<typeof vi.fn> };
			buildControlHandlers(): {
				prepare(input: {
					version: string;
					url: string;
					sha256: string;
				}): Promise<void>;
				prepareStatus(): {
					state: string;
					version: string | null;
					errorCode?: string;
				};
			};
		};
	}

	it("初始状态为 idle", () => {
		const daemon = new Daemon({
			appDir: "/tmp/vcpdeck-launcher-test",
			artifact: "client",
			retention: makeStubRetention(),
		});

		expect(
			controlHandlers(daemon).buildControlHandlers().prepareStatus(),
		).toEqual({ state: "idle", version: null });
	});

	it("后台 prepare 失败 → prepareStatus 为 failed 且带 errorCode", async () => {
		const daemon = new Daemon({
			appDir: "/tmp/vcpdeck-launcher-test",
			artifact: "client",
			retention: makeStubRetention(),
		});
		const d = controlHandlers(daemon);
		const err = Object.assign(new Error("签名无效"), {
			code: "MANIFEST_SIGNATURE_INVALID",
		});
		d.updater = { prepare: vi.fn().mockRejectedValue(err) };

		const handlers = d.buildControlHandlers();
		await handlers.prepare({
			version: "1.2.1",
			url: "/full.zip",
			sha256: "a".repeat(64),
		});

		await vi.waitFor(() => {
			expect(handlers.prepareStatus()).toMatchObject({
				state: "failed",
				version: "1.2.1",
				errorCode: "MANIFEST_SIGNATURE_INVALID",
			});
		});
	});

	it("后台 prepare 成功 → prepareStatus 为 ready", async () => {
		const daemon = new Daemon({
			appDir: "/tmp/vcpdeck-launcher-test",
			artifact: "client",
			retention: makeStubRetention(),
		});
		const d = controlHandlers(daemon);
		d.updater = { prepare: vi.fn().mockResolvedValue(undefined) };

		const handlers = d.buildControlHandlers();
		await handlers.prepare({
			version: "1.2.1",
			url: "/full.zip",
			sha256: "a".repeat(64),
		});

		await vi.waitFor(() => {
			expect(handlers.prepareStatus()).toEqual({
				state: "ready",
				version: "1.2.1",
			});
		});
	});

	it("materializeStagingVersion 对签名 universal staging 按角色过滤组装、挂接 vendored 依赖并切换 current", async () => {
		const { createHash, generateKeyPairSync, sign } = await import("node:crypto");
		const { existsSync, mkdirSync, writeFileSync } = await import("node:fs");
		const {
			CONTROL_PROTOCOL_VERSION,
			canonicalReleaseManifestJson,
		} = await import("@vcpdeck/shared");
		const { materializeStagingVersion } = await import("./daemon.js");

		const kp = generateKeyPairSync("ed25519");
		const prevPub = process.env.VCPDECK_RELEASE_PUBLIC_KEY_PEM;
		process.env.VCPDECK_RELEASE_PUBLIC_KEY_PEM = kp.publicKey.export({
			type: "spki",
			format: "pem",
		}) as string;

		const root = await mkdtemp(join(tmpdir(), "launcher-materialize-"));
		tempDirs.push(root);
		const appDir = join(root, "app");
		const stagingDir = join(root, "staging");
		mkdirSync(join(stagingDir, "client", "dist"), { recursive: true });
		mkdirSync(join(stagingDir, "client", "native", "win-x64", "node_modules"), {
			recursive: true,
		});
		mkdirSync(join(stagingDir, "client", "native", "linux-x64", "node_modules"), {
			recursive: true,
		});
		mkdirSync(join(stagingDir, "server", "dist"), { recursive: true });

		const filesContent: Record<string, string> = {
			"client/dist/index.js": "console.log('client');\n",
			"client/native/win-x64/node_modules/pty.txt": "win-pty\n",
			"client/native/linux-x64/node_modules/pty.txt": "linux-pty\n",
			"server/dist/main.js": "console.log('server');\n",
		};
		const files = Object.entries(filesContent).map(([rel, body]) => {
			writeFileSync(join(stagingDir, rel), body);
			return {
				path: rel,
				sha256: createHash("sha256").update(body).digest("hex"),
				size: Buffer.byteLength(body),
				mode: 0o644,
			};
		});
		const manifest: Record<string, unknown> = {
			version: "1.5.0",
			nodeVersion: ">=24",
			launcherMinVersion: "0.0.0",
			sha256: "",
			protocolVersion: CONTROL_PROTOCOL_VERSION,
			layout: "universal",
			artifacts: {
				server: { dir: "server", entry: "dist/main.js" },
				client: {
					dir: "client",
					entry: "dist/index.js",
					deps: { mode: "vendored", dir: "native/{platform}/node_modules" },
				},
			},
			files,
		};
		const sig = sign(
			null,
			Buffer.from(canonicalReleaseManifestJson(manifest), "utf-8"),
			kp.privateKey,
		).toString("base64");
		writeFileSync(join(stagingDir, "manifest.json"), JSON.stringify(manifest));
		writeFileSync(join(stagingDir, "manifest.json.sig"), sig);

		try {
			await materializeStagingVersion({
				appDir,
				artifact: "client",
				stagingDir,
				version: "1.5.0",
				runtimePlatform: "win-x64",
			});

			const vDir = join(appDir, "apps", "1.5.0");
			expect(existsSync(join(vDir, "client", "dist", "index.js"))).toBe(true);
			expect(
				existsSync(join(vDir, "client", "node_modules", "pty.txt")),
			).toBe(true);
			expect(
				existsSync(join(vDir, "client", "native", "linux-x64")),
			).toBe(false);
			expect(existsSync(join(vDir, "server"))).toBe(false);
			const stateRaw = await readFile(join(appDir, "apps", "state.json"), "utf-8");
			expect(JSON.parse(stateRaw)).toEqual({ current: "1.5.0" });
		} finally {
			if (prevPub === undefined) delete process.env.VCPDECK_RELEASE_PUBLIC_KEY_PEM;
			else process.env.VCPDECK_RELEASE_PUBLIC_KEY_PEM = prevPub;
		}
	});
});
