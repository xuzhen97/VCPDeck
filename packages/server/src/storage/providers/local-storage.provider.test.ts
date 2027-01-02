import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import {
	LocalStorageProvider,
	resolveStorageBaseDir,
} from "./local-storage.provider.js";

describe("resolveStorageBaseDir 锚定", () => {
	it("绝对 baseDir 原样返回，不受 app-dir 影响", () => {
		expect(resolveStorageBaseDir("/data/storage", "/app")).toBe(
			resolve("/data/storage"),
		);
	});

	it("相对 baseDir + VCPDECK_APP_DIR 锚定到版本目录外", () => {
		expect(resolveStorageBaseDir("./data/storage", "/vcpdeck/app")).toBe(
			resolve("/vcpdeck/app", "data/storage"),
		);
	});

	it("相对 baseDir 无 app-dir 时按 cwd 解析（现状）", () => {
		expect(resolveStorageBaseDir("./data/storage")).toBe(
			resolve(process.cwd(), "data/storage"),
		);
	});

	it("默认取 process.env.VCPDECK_APP_DIR", () => {
		vi.stubEnv("VCPDECK_APP_DIR", "/env-app");
		try {
			expect(resolveStorageBaseDir("./data/storage")).toBe(
				resolve("/env-app", "data/storage"),
			);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});

describe("LocalStorageProvider download signature", () => {
	let provider: LocalStorageProvider;
	beforeEach(() => {
		provider = new LocalStorageProvider({ baseDir: "./data/storage-test" });
	});

	it("ttlSeconds <= 0 签出 expires=0（永久），verify 通过", () => {
		const qs = provider.signDownloadUrl("abc/def.txt", 0);
		expect(qs).toContain("expires=0");
		const expires = parseInt(new URLSearchParams(qs).get("expires") || "0", 10);
		const sig = new URLSearchParams(qs).get("sig") || "";
		expect(provider.verifyDownloadSignature("abc/def.txt", expires, sig)).toBe(
			true,
		);
	});

	it("正常 ttl 签出的签名过期后 verify 拒绝", () => {
		vi.useFakeTimers();
		try {
			const qs = provider.signDownloadUrl("abc/def.txt", 1); // 1 秒有效期
			const expires = parseInt(new URLSearchParams(qs).get("expires") || "0", 10);
			const sig = new URLSearchParams(qs).get("sig") || "";
			expect(provider.verifyDownloadSignature("abc/def.txt", expires, sig)).toBe(
				true,
			);
			vi.setSystemTime(expires + 1000); // 越过过期时刻
			expect(provider.verifyDownloadSignature("abc/def.txt", expires, sig)).toBe(
				false,
			);
		} finally {
			vi.useRealTimers();
		}
	});

	it("对象不存在时抛出可识别的永久缺失错误", async () => {
		await expect(provider.download("missing/file.txt")).rejects.toMatchObject({
			name: "StorageObjectNotFoundError",
		});
	});
});

describe("LocalStorageProvider inventory & safe delete", () => {
	const dirs: string[] = [];

	afterEach(async () => {
		await Promise.all(
			dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
		);
	});

	it("supports existsKey, listAllKeys, and prunes empty directories on delete", async () => {
		const dir = await mkdtemp(join(tmpdir(), "vcpdeck-local-storage-"));
		dirs.push(dir);
		const p = new LocalStorageProvider({ baseDir: dir });

		await p.uploadToKey(
			Readable.from(["hello"]),
			{ clientId: "c1", filename: "a.txt", size: 5 },
			"ns/sub/a.txt",
		);
		await p.uploadToKey(
			Readable.from(["world!"]),
			{ clientId: "c1", filename: "b.txt", size: 6 },
			"b.txt",
		);

		expect(await p.existsKey("ns/sub/a.txt")).toBe(true);
		expect(await p.existsKey("ns/missing.txt")).toBe(false);
		expect(await p.existsKey("../escape.txt")).toBe(false);

		const keys = await p.listAllKeys();
		expect(keys.map((k) => k.key).sort()).toEqual(["b.txt", "ns/sub/a.txt"]);
		expect(keys.find((k) => k.key === "ns/sub/a.txt")?.size).toBe(5);

		await p.delete("ns/sub/a.txt");
		expect(await p.existsKey("ns/sub/a.txt")).toBe(false);
		await expect(stat(join(dir, "ns"))).rejects.toThrow();
		expect(await p.existsKey("b.txt")).toBe(true);
	});
});
