import { generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ReleaseSigningErrorCode } from "@vcpdeck/shared";
import {
	parseEd25519PrivateKeyPem,
	readReleaseSigningKey,
	RELEASE_SIGNING_KEY_FILE_ENV,
	resolveReleaseDataRoot,
	resolveReleaseSigningKeyPath,
	writeReleaseSigningKey,
} from "./release-signing-key.js";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "vcp-relkey-"));
	dirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (dirs.length > 0) {
		await rm(dirs.pop() as string, { recursive: true, force: true });
	}
});

function genEd25519Pem(): string {
	const { privateKey } = generateKeyPairSync("ed25519");
	return privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}

describe("resolveReleaseDataRoot / resolveReleaseSigningKeyPath", () => {
	it("缺省位于 VCPDECK_APP_DIR/data/release 且拒绝落入 apps 版本目录", async () => {
		const appDir = await tempDir();
		expect(resolveReleaseDataRoot({ VCPDECK_APP_DIR: appDir }, appDir, process.platform)).toBe(
			join(appDir, "data", "release"),
		);
		expect(
			resolveReleaseSigningKeyPath({ VCPDECK_APP_DIR: appDir }, appDir, process.platform),
		).toBe(join(appDir, "data", "release", "signing.key"));

		const explicit = join(appDir, "custom.pem");
		expect(
			resolveReleaseSigningKeyPath(
				{ VCPDECK_APP_DIR: appDir, [RELEASE_SIGNING_KEY_FILE_ENV]: explicit },
				appDir,
				process.platform,
			),
		).toBe(explicit);
	});
});

describe("readReleaseSigningKey / writeReleaseSigningKey", () => {
	it("缺失文件返回 null；合法 Ed25519 私钥可写入、读取并派生稳定指纹", async () => {
		const dir = await tempDir();
		const keyPath = join(dir, "release", "signing.key");
		expect(await readReleaseSigningKey(keyPath)).toBeNull();

		const pem = genEd25519Pem();
		const written = await writeReleaseSigningKey(keyPath, pem, {
			restrict: async () => true,
		});
		const read = await readReleaseSigningKey(keyPath);
		expect(read).not.toBeNull();
		expect(read?.keyFingerprint).toBe(written.keyFingerprint);
		expect(read?.publicKeyPem).toBe(written.publicKeyPem);
		expect(read?.keyFingerprint).toMatch(/^[a-f0-9]{64}$/);
	});

	it("非 Ed25519 私钥或乱码一律 fail closed 且错误信息不泄露路径与私钥", async () => {
		const { privateKey: rsaKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
		const rsaPem = rsaKey.export({ type: "pkcs8", format: "pem" }).toString();
		expect(() => parseEd25519PrivateKeyPem(rsaPem)).toThrow();

		const dir = await tempDir();
		const keyPath = join(dir, "bad.key");
		const secret = "SECRET-KEY-BODY-MARKER";
		await writeFile(keyPath, secret, "utf8");
		try {
			await readReleaseSigningKey(keyPath);
			throw new Error("should have thrown");
		} catch (error) {
			const err = error as Error & { code?: string };
			expect(err.code).toBe(ReleaseSigningErrorCode.KEY_UNAVAILABLE);
			expect(err.message).not.toContain(dir);
			expect(err.message).not.toContain(secret);
		}
	});

	it("祖先目录为符号链接/junction 时拒绝读取", async () => {
		const root = await tempDir();
		const target = await tempDir();
		const link = join(root, "link-release");
		await symlink(target, link, process.platform === "win32" ? "junction" : "dir");
		await expect(readReleaseSigningKey(join(link, "signing.key"))).rejects.toMatchObject({
			code: ReleaseSigningErrorCode.KEY_UNAVAILABLE,
		});
	});

	it("权限收紧失败时 fail closed 且不落盘私钥", async () => {
		const dir = await tempDir();
		const keyPath = join(dir, "release", "signing.key");
		await expect(
			writeReleaseSigningKey(keyPath, genEd25519Pem(), {
				restrict: async () => false,
			}),
		).rejects.toMatchObject({ code: ReleaseSigningErrorCode.KEY_UNAVAILABLE });
		expect(await readReleaseSigningKey(keyPath)).toBeNull();
	});
});
