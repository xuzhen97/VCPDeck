import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	assertMuslPtyProvenance,
	createMuslClientArchive,
	loadVerifiedMuslPtyCache,
	MUSL_PTY_META_RELATIVE_PATH,
	MUSL_PTY_RELATIVE_PATH,
	resolveMuslPtyConfig,
} from "../../build/pack-release.js";
import { generateKeyPairSync } from "node:crypto";
import { gzipSync } from "node:zlib";
import { loadMuslInputLock, MUSL_INPUT_LOCK_PATH } from "../../build/musl-inputs.js";

const roots: string[] = [];
const PTY_PATH =
	"client/node_modules/@lydell/node-pty-linux-x64/prebuilds/linux-x64/pty.node";

function makeRoot(): string {
	const root = mkdtempSync(join(tmpdir(), "musl-pty-"));
	roots.push(root);
	return root;
}

/** 写入伪造的 pty.node 与同目录 build-meta.json，返回 pty.node 的真实 SHA-256。 */
function writePty(root: string, bytes: Buffer, meta: unknown): string {
	const target = join(root, PTY_PATH);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, bytes);
	writeFileSync(join(dirname(target), "build-meta.json"), JSON.stringify(meta));
	return createHash("sha256").update(bytes).digest("hex");
}

after(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("musl pty.node 来源证据", () => {
	it("没有 pty.node 时不冒充已验证", () => {
		assert.doesNotThrow(() =>
			assertMuslPtyProvenance(makeRoot(), [
				{ path: "client/dist/main.js", sha256: "a".repeat(64) },
			]),
		);
	});

	it("build-meta 的平台与 SHA 全对时通过", () => {
		const root = makeRoot();
		const bytes = Buffer.from("musl-pty-binary");
		const sha256 = writePty(root, bytes, {
			platform: "linux-x64-musl",
			role: "client",
			ptySha256: createHash("sha256").update(bytes).digest("hex"),
		});
		assert.doesNotThrow(() =>
			assertMuslPtyProvenance(root, [{ path: PTY_PATH, sha256 }]),
		);
	});

	it("缺少 build-meta.json 时拒绝", () => {
		const root = makeRoot();
		const sha256 = writePty(root, Buffer.from("x"), {
			platform: "linux-x64-musl",
			ptySha256: "x",
		});
		rmSync(join(root, dirname(PTY_PATH), "build-meta.json"));
		assert.throws(
			() => assertMuslPtyProvenance(root, [{ path: PTY_PATH, sha256 }]),
			/MUSL_PTY_UNVERIFIED: .*build-meta\.json/,
		);
	});

	it("build-meta 平台不是 musl 时拒绝", () => {
		const root = makeRoot();
		const bytes = Buffer.from("glibc-pty");
		const sha256 = writePty(root, bytes, {
			platform: "linux-x64",
			ptySha256: createHash("sha256").update(bytes).digest("hex"),
		});
		assert.throws(
			() => assertMuslPtyProvenance(root, [{ path: PTY_PATH, sha256 }]),
			/MUSL_PTY_UNVERIFIED: .*平台/,
		);
	});

	it("SHA 与 build-meta 不一致时拒绝", () => {
		const root = makeRoot();
		const bytes = Buffer.from("swapped-pty");
		const sha256 = writePty(root, bytes, {
			platform: "linux-x64-musl",
			ptySha256: "b".repeat(64),
		});
		assert.throws(
			() => assertMuslPtyProvenance(root, [{ path: PTY_PATH, sha256 }]),
			/MUSL_PTY_UNVERIFIED: .*SHA-256/,
		);
	});
});

describe("musl PTY 本机缓存解析与隔离注入", () => {
	const lock = loadMuslInputLock(join(process.cwd(), MUSL_INPUT_LOCK_PATH));

	function makeCacheDir(overrides: Record<string, unknown> = {}): {
		dir: string;
		ptyBytes: Buffer;
		ptySha256: string;
	} {
		const dir = makeRoot();
		const ptyBytes = Buffer.from("musl-compiled-pty-binary");
		const ptySha256 = createHash("sha256").update(ptyBytes).digest("hex");
		writeFileSync(join(dir, "pty.node"), ptyBytes);
		writeFileSync(
			join(dir, "build-meta.json"),
			JSON.stringify({
				schema: 1,
				platform: "linux-x64-musl",
				role: "client",
				runtime: {
					version: lock.runtime.version,
					sha256: lock.runtime.sha256,
				},
				source: "node-pty@1.2.0-beta.15",
				ptySha256,
				...overrides,
			}),
		);
		return { dir, ptyBytes, ptySha256 };
	}

	it("默认缓存目录完整时自动启用 musl 打包，--no-musl-client 可显式跳过", () => {
		const { dir } = makeCacheDir();
		assert.deepEqual(
			resolveMuslPtyConfig({
				includeFlag: false,
				noMuslFlag: false,
				defaultDir: dir,
			}),
			{
				includeMuslClient: true,
				muslPtyDir: dir,
				source: "default-cache",
			},
		);
		assert.deepEqual(
			resolveMuslPtyConfig({
				includeFlag: true,
				noMuslFlag: true,
				defaultDir: dir,
			}),
			{ includeMuslClient: false },
		);
	});

	it("缓存的 runtime 锁版本或 node-pty 来源不匹配时 fail-closed 拒绝", () => {
		const { dir: badRuntimeDir } = makeCacheDir({
			runtime: { version: "22.0.0", sha256: "0".repeat(64) },
		});
		assert.throws(
			() => loadVerifiedMuslPtyCache(badRuntimeDir, lock, "1.2.0-beta.15"),
			/MUSL_PTY_LOCK_MISMATCH/,
		);

		const { dir: badSourceDir } = makeCacheDir({
			source: "node-pty@1.1.0",
		});
		assert.throws(
			() => loadVerifiedMuslPtyCache(badSourceDir, lock, "1.2.0-beta.15"),
			/MUSL_PTY_SOURCE_MISMATCH/,
		);
	});

	it("从缓存注入 musl 包时不改动 staging 中的 glibc pty.node", async () => {
		const { dir: cacheDir, ptySha256 } = makeCacheDir();
		const staging = makeRoot();
		const outputRel = join(".tmp", `musl-cache-out-${Date.now()}`);
		const outputAbs = join(process.cwd(), outputRel);
		roots.push(outputAbs);

		// 在 staging 中写入 glibc 占位 pty.node（无 build-meta.json）
		const glibcPath = join(staging, MUSL_PTY_RELATIVE_PATH);
		mkdirSync(dirname(glibcPath), { recursive: true });
		writeFileSync(glibcPath, Buffer.from("glibc-pty-binary"));

		mkdirSync(join(staging, "client/dist/frp/linux-x64"), { recursive: true });
		writeFileSync(join(staging, "client/dist/index.js"), "client");
		writeFileSync(
			join(staging, "client/dist/frp/linux-x64/frpc.gz"),
			gzipSync(Buffer.from("FRPC")),
		);
		mkdirSync(join(staging, "launcher/dist"), { recursive: true });
		writeFileSync(join(staging, "launcher/dist/main.js"), "launcher");
		writeFileSync(
			join(staging, "manifest.json"),
			JSON.stringify({
				version: "0.24.1",
				nodeVersion: ">=24",
				launcherMinVersion: "0.0.0",
				sha256: "",
				launcher: { dir: "launcher", entry: "dist/main.js" },
				artifacts: {
					server: { dir: "server", entry: "dist/main.js" },
					client: { dir: "client", entry: "dist/index.js" },
				},
				protocolVersion: 2,
				files: [],
			}),
		);

		const { privateKey } = generateKeyPairSync("ed25519");
		const prevPem = process.env.VCPDECK_RELEASE_PRIVATE_KEY_PEM;
		process.env.VCPDECK_RELEASE_PRIVATE_KEY_PEM = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString();
		try {
			await createMuslClientArchive(staging, "0.24.1", outputRel, {
				muslPtyDir: cacheDir,
				expectedNodePtyVersion: "1.2.0-beta.15",
			});
		} finally {
			if (prevPem === undefined) delete process.env.VCPDECK_RELEASE_PRIVATE_KEY_PEM;
			else process.env.VCPDECK_RELEASE_PRIVATE_KEY_PEM = prevPem;
		}

		// staging 磁盘上的 glibc pty.node 保持原样未被覆盖
		const remainingGlibc = createHash("sha256")
			.update(Buffer.from("glibc-pty-binary"))
			.digest("hex");
		const actualDiskGlibc = createHash("sha256")
			.update(
				(await import("node:fs")).readFileSync(glibcPath),
			)
			.digest("hex");
		assert.equal(actualDiskGlibc, remainingGlibc);

		// sidecar 清单中的 pty.node 必须是 musl 缓存的 SHA，且包含 build-meta.json
		const sidecar = JSON.parse(
			(await import("node:fs")).readFileSync(
				join(outputAbs, "vcpdeck-0.24.1-linux-x64-musl.manifest.json"),
				"utf8",
			),
		) as { files: Array<{ path: string; sha256: string }> };
		assert.equal(
			sidecar.files.find((f) => f.path === MUSL_PTY_RELATIVE_PATH)?.sha256,
			ptySha256,
		);
		assert.ok(
			sidecar.files.some((f) => f.path === MUSL_PTY_META_RELATIVE_PATH),
		);
	});
});
