import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { canonicalReleaseManifestJson } from "@vcpdeck/shared";
import {
	ensureLocalMuslPtyCache,
	type RemoteReleaseClient,
	resolveReleaseSigner,
	syncRemoteBaselines,
} from "../../build/remote-release-context.js";
import { derivePublicKeyPem, signManifest } from "../../build/release-manifest.js";

const dirs: string[] = [];

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	while (dirs.length > 0) {
		rmSync(dirs.pop() as string, { recursive: true, force: true });
	}
});

describe("remote-release-context（ADR-0071）", () => {
	it("resolveReleaseSigner：显式本地私钥优先，无本地私钥时回退远程签名器并互验通过", async () => {
		const { privateKey } = generateKeyPairSync("ed25519");
		const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
		const expectedPub = derivePublicKeyPem(pem);
		const manifest = {
			version: "0.31.0",
			protocolVersion: 2,
			files: [{ path: "server/dist/main.js", sha256: "a".repeat(64), size: 1, mode: 0o644 }],
		};

		const localSigner = await resolveReleaseSigner({
			processEnv: { VCPDECK_RELEASE_PRIVATE_KEY_PEM: pem },
		});
		assert.equal(localSigner.source, "local-env");
		assert.equal(localSigner.publicKeyPem, expectedPub);

		const fakeRemote: RemoteReleaseClient = {
			environmentSummary: "deck",
			signingStatus: async () => ({
				configured: true,
				keyFingerprint: "f".repeat(64),
				publicKeyPem: expectedPub,
			}),
			signManifest: async (m) => ({
				signature: signManifest(m, pem),
				publicKeyPem: expectedPub,
				keyFingerprint: "f".repeat(64),
			}),
			getMuslPtyMeta: async () => {
				throw new Error("unused");
			},
			downloadMuslPtyBinary: async () => {
				throw new Error("unused");
			},
			listBaselines: async () => ({ baselines: [] }),
		};

		const remoteSigner = await resolveReleaseSigner({
			processEnv: {},
			remoteClient: fakeRemote,
		});
		assert.equal(remoteSigner.source, "remote-server");
		assert.equal(remoteSigner.publicKeyPem, expectedPub);
		const sig = await remoteSigner.signManifest(manifest);
		assert.equal(
			verify(
				null,
				Buffer.from(canonicalReleaseManifestJson(manifest), "utf8"),
				remoteSigner.publicKeyPem,
				Buffer.from(sig, "base64"),
			),
			true,
		);
	});

	it("resolveReleaseSigner：offline 且无本地私钥时 fail closed", async () => {
		await assert.rejects(
			() => resolveReleaseSigner({ offline: true, processEnv: {} }),
			/离线模式/,
		);
	});

	it("ensureLocalMuslPtyCache：本地缺失时从远程拉取并通过 SHA-256 与锁校验", async () => {
		const cacheDir = join(tempDir("vcp-musl-"), "musl-pty");
		const ptyBytes = Buffer.from("fake-musl-pty");
		const ptySha = createHash("sha256").update(ptyBytes).digest("hex");
		const lock = {
			runtime: { version: "24.22.3", sha256: "b".repeat(64) },
		};
		const meta = {
			schema: 1 as const,
			platform: "linux-x64-musl" as const,
			role: "client" as const,
			runtime: lock.runtime,
			node: { version: "24.22.3", abi: "137" },
			compiler: "g++",
			source: "node-pty@1.2.0-beta.15",
			ptySha256: ptySha,
		};

		let verifyCount = 0;
		await ensureLocalMuslPtyCache({
			cacheDir,
			expectedLock: lock,
			expectedNodePtyVersion: "1.2.0-beta.15",
			verifyCache: (dir) => {
				verifyCount++;
				assert.equal(existsSync(join(dir, "pty.node")), true);
				assert.equal(existsSync(join(dir, "build-meta.json")), true);
			},
			remoteClient: {
				environmentSummary: "deck",
				signingStatus: async () => ({ configured: true, keyFingerprint: null, publicKeyPem: null }),
				signManifest: async () => {
					throw new Error("unused");
				},
				getMuslPtyMeta: async () => meta,
				downloadMuslPtyBinary: async () => ({ bytes: new Uint8Array(ptyBytes), sha256: ptySha }),
				listBaselines: async () => ({ baselines: [] }),
			},
		});
		assert.equal(verifyCount, 2);
		assert.equal(readFileSync(join(cacheDir, "pty.node")).equals(ptyBytes), true);
	});

	it("syncRemoteBaselines：本地不足 3 份时从 Server 同步低版本基线", async () => {
		const outputDir = tempDir("vcp-baselines-");
		const manifest = {
			version: "0.30.0",
			protocolVersion: 2,
			files: [{ path: "server/dist/main.js", sha256: "a".repeat(64), size: 1, mode: 0o644 }],
		};
		const written = await syncRemoteBaselines({
			outputDir,
			version: "0.31.0",
			variant: "universal",
			remoteClient: {
				environmentSummary: "deck",
				signingStatus: async () => ({ configured: true, keyFingerprint: null, publicKeyPem: null }),
				signManifest: async () => {
					throw new Error("unused");
				},
				getMuslPtyMeta: async () => {
					throw new Error("unused");
				},
				downloadMuslPtyBinary: async () => {
					throw new Error("unused");
				},
				listBaselines: async () => ({
					baselines: [
						{
							version: "0.30.0",
							variant: "universal",
							manifest,
							updatedAt: "2026-12-05T00:00:00.000Z",
						},
					],
				}),
			},
		});
		assert.deepEqual(written, ["vcpdeck-0.30.0-universal.manifest.json"]);
		assert.equal(
			existsSync(join(outputDir, "vcpdeck-0.30.0-universal.manifest.json")),
			true,
		);
	});
});
