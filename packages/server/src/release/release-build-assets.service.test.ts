import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	canonicalReleaseManifestJson,
	type MuslPtyBuildMeta,
	ReleaseSigningErrorCode,
} from "@vcpdeck/shared";
import { ReleaseBuildAssetsService } from "./release-build-assets.service.js";
import { writeReleaseSigningKey } from "./release-signing-key.js";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "vcp-assets-"));
	dirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (dirs.length > 0) {
		await rm(dirs.pop() as string, { recursive: true, force: true });
	}
});

const SAMPLE_MANIFEST = {
	version: "0.30.0",
	layout: "universal",
	protocolVersion: 2,
	sha256: "",
	files: [
		{
			path: "server/dist/main.js",
			sha256: "a".repeat(64),
			size: 100,
			mode: 0o644,
		},
	],
};

function makeMeta(ptyBytes: Buffer): MuslPtyBuildMeta {
	return {
		schema: 1,
		platform: "linux-x64-musl",
		role: "client",
		runtime: { version: "24.22.3", sha256: "b".repeat(64) },
		node: { version: "24.22.3", abi: "137" },
		compiler: "g++ 14.2.0",
		source: "node-pty@1.2.0-beta.15",
		ptySha256: createHash("sha256").update(ptyBytes).digest("hex"),
	};
}

describe("ReleaseBuildAssetsService", () => {
	it("未配置私钥时 status 返回 configured=false 且签名 fail closed", async () => {
		const dir = await tempDir();
		const svc = ReleaseBuildAssetsService.createForTest(dir);
		expect(await svc.getSigningKeyStatus()).toEqual({
			configured: false,
			keyFingerprint: null,
			publicKeyPem: null,
		});
		await expect(svc.signManifest(SAMPLE_MANIFEST)).rejects.toMatchObject({
			code: ReleaseSigningErrorCode.KEY_UNAVAILABLE,
		});
	});

	it("托管私钥后可返回指纹并签署清单（用派生公钥验签通过）", async () => {
		const dir = await tempDir();
		const keyPath = join(dir, "signing.key");
		const { privateKey } = generateKeyPairSync("ed25519");
		const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
		await writeReleaseSigningKey(keyPath, pem, { restrict: async () => true });

		const svc = ReleaseBuildAssetsService.createForTest(dir, keyPath);
		const status = await svc.getSigningKeyStatus();
		expect(status.configured).toBe(true);
		expect(status.publicKeyPem).toContain("BEGIN PUBLIC KEY");

		const signed = await svc.signManifest(SAMPLE_MANIFEST);
		expect(signed.keyFingerprint).toBe(status.keyFingerprint);
		const canonical = canonicalReleaseManifestJson(SAMPLE_MANIFEST);
		const verified = verify(
			null,
			Buffer.from(canonical, "utf8"),
			signed.publicKeyPem,
			Buffer.from(signed.signature, "base64"),
		);
		expect(verified).toBe(true);
	});

	it("musl-pty 支持校验保存与读取，SHA-256 不一致拒绝落盘", async () => {
		const dir = await tempDir();
		const svc = ReleaseBuildAssetsService.createForTest(dir);
		await expect(svc.getMuslPtyMeta()).rejects.toMatchObject({
			code: ReleaseSigningErrorCode.BUILD_ASSET_NOT_FOUND,
		});

		const bytes = Buffer.from("fake-musl-pty-binary");
		const meta = makeMeta(bytes);
		await expect(
			svc.saveMuslPty({ ...meta, ptySha256: "f".repeat(64) }, bytes),
		).rejects.toMatchObject({
			code: ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
		});

		await expect(svc.saveMuslPty(meta, bytes)).resolves.toEqual(meta);
		const loaded = await svc.readMuslPtyBinary();
		expect(loaded.meta).toEqual(meta);
		expect(loaded.content.equals(bytes)).toBe(true);
	});

	it("baselines 按语义版本降序返回并自动裁剪至最多 5 版，拒绝 delta 与错版写入", async () => {
		const dir = await tempDir();
		const svc = ReleaseBuildAssetsService.createForTest(dir);
		for (const v of ["0.26.0", "0.27.0", "0.28.0", "0.29.0", "0.30.0", "0.31.0"]) {
			await svc.saveBaseline(v, "universal", { ...SAMPLE_MANIFEST, version: v });
		}

		const top3 = await svc.listBaselines("universal", 3);
		expect(top3.map((b) => b.version)).toEqual(["0.31.0", "0.30.0", "0.29.0"]);

		const allStored = await svc.listBaselines("universal", 10);
		expect(allStored.map((b) => b.version)).toEqual([
			"0.31.0",
			"0.30.0",
			"0.29.0",
			"0.28.0",
			"0.27.0",
		]);

		await expect(
			svc.saveBaseline("0.32.0", "universal", {
				...SAMPLE_MANIFEST,
				version: "0.32.0",
				kind: "delta",
				fromVersion: "0.31.0",
			}),
		).rejects.toMatchObject({ code: ReleaseSigningErrorCode.BASELINE_INVALID });

		await expect(
			svc.saveBaseline("0.32.0", "universal", {
				...SAMPLE_MANIFEST,
				version: "0.31.0",
			}),
		).rejects.toMatchObject({ code: ReleaseSigningErrorCode.BASELINE_INVALID });
	});
});
