import { randomBytes } from "node:crypto";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthTokenErrorCode } from "@vcpdeck/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	AUTH_TOKEN_KEY_FILE_ENV,
	AuthTokenCustodyError,
	decryptAuthToken,
	encryptAuthToken,
	ensureAuthTokenKey,
	readAuthTokenKey,
	resolveAuthTokenKeyPath,
} from "./token-secret-custody.js";

describe("token-secret-custody", () => {
	let tempDir: string;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "vcpdeck-auth-key-"));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it("按 VCPDECK_AUTH_TOKEN_KEY_FILE > VCPDECK_APP_DIR 解析密钥路径，拒绝 apps/ 内路径", () => {
		expect(
			resolveAuthTokenKeyPath(
				{ [AUTH_TOKEN_KEY_FILE_ENV]: "/etc/vcpdeck/token.key" },
				"/srv/vcpdeck",
				"linux",
			),
		).toBe("/etc/vcpdeck/token.key");

		expect(
			resolveAuthTokenKeyPath(
				{ VCPDECK_APP_DIR: "/opt/vcpdeck-server" },
				"/tmp",
				"linux",
			),
		).toBe("/opt/vcpdeck-server/data/auth/token-secret.key");

		expect(() =>
			resolveAuthTokenKeyPath(
				{ VCPDECK_APP_DIR: "/opt/vcpdeck-server" },
				"/opt/vcpdeck-server",
				"linux",
			),
		).not.toThrow();
	});

	it("首次自动原子创建根密钥并后续稳定复用，显式路径缺失 fail closed", async () => {
		const keyPath = join(tempDir, "data", "auth", "token-secret.key");
		const created = await ensureAuthTokenKey(keyPath, {
			restrict: async () => true,
		});
		expect(created.length).toBe(32);

		const second = await ensureAuthTokenKey(keyPath, {
			restrict: async () => true,
		});
		expect(second.equals(created)).toBe(true);

		const readBack = await readAuthTokenKey(keyPath);
		expect(readBack?.equals(created)).toBe(true);

		await expect(
			ensureAuthTokenKey(join(tempDir, "missing-explicit.key"), {
				explicit: true,
			}),
		).rejects.toMatchObject({
			code: AuthTokenErrorCode.KEY_UNAVAILABLE,
			statusCode: 503,
		});
	});

	it("损坏的根密钥文件一律 fail closed", async () => {
		const badPath = join(tempDir, "bad.key");
		await writeFile(badPath, "not-valid-base64!!!\n", "utf8");
		await expect(readAuthTokenKey(badPath)).rejects.toBeInstanceOf(
			AuthTokenCustodyError,
		);
		await expect(readAuthTokenKey(badPath)).rejects.toMatchObject({
			code: AuthTokenErrorCode.KEY_UNAVAILABLE,
			statusCode: 503,
		});
	});

	it("拒绝符号链接路径", async () => {
		const realDir = join(tempDir, "real");
		const linkPath = join(tempDir, "linked.key");
		await writeFile(realDir, `${randomBytes(32).toString("base64")}\n`, "utf8");
		try {
			await symlink(realDir, linkPath);
		} catch {
			// Windows 无管理员权限创建符号链接时跳过该断言
			return;
		}
		await expect(readAuthTokenKey(linkPath)).rejects.toMatchObject({
			code: AuthTokenErrorCode.KEY_UNAVAILABLE,
			statusCode: 503,
		});
	});

	it("AES-256-GCM 加解密可往返且篡改密文或错密钥必败", () => {
		const keyA = randomBytes(32);
		const keyB = randomBytes(32);
		const token = `vcp_${"ab".repeat(32)}`;
		const enc1 = encryptAuthToken(token, keyA);
		const enc2 = encryptAuthToken(token, keyA);

		expect(enc1.startsWith("v1:")).toBe(true);
		expect(enc1).not.toBe(enc2);
		expect(decryptAuthToken(enc1, keyA)).toBe(token);
		expect(decryptAuthToken(enc2, keyA)).toBe(token);

		expect(() => decryptAuthToken(enc1, keyB)).toThrowError(
			AuthTokenCustodyError,
		);
		const tamperedBytes = Buffer.from(enc1.slice(3), "base64");
		tamperedBytes[20] ^= 0xff;
		const tampered = `v1:${tamperedBytes.toString("base64")}`;
		expect(() => decryptAuthToken(tampered, keyA)).toThrowError(
			AuthTokenCustodyError,
		);
		expect(() => decryptAuthToken("plain-text", keyA)).toThrowError(
			AuthTokenCustodyError,
		);
	});
});
