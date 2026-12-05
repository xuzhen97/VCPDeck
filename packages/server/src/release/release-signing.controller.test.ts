import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { ReleaseSigningErrorCode } from "@vcpdeck/shared";
import { ReleaseBuildAssetsError } from "./release-build-assets.service.js";
import {
	ReleaseBuildAssetsController,
	ReleaseSigningController,
} from "./release-signing.controller.js";

describe("ReleaseSigningController / ReleaseBuildAssetsController", () => {
	it("signing status 与 manifest 签名把 KEY_UNAVAILABLE 映射为 503", async () => {
		const assets = {
			getSigningKeyStatus: vi
				.fn()
				.mockRejectedValueOnce(
					new ReleaseBuildAssetsError(
						ReleaseSigningErrorCode.KEY_UNAVAILABLE,
						"发布签名私钥不可用",
					),
				),
			signManifest: vi.fn().mockResolvedValueOnce({
				signature: "sig==",
				publicKeyPem: "PEM",
				keyFingerprint: "a".repeat(64),
			}),
		};
		const controller = new ReleaseSigningController(assets as never);

		await expect(controller.status()).rejects.toMatchObject({ status: 503 });
		await expect(
			controller.signManifest({
				manifest: {
					version: "0.30.0",
					protocolVersion: 2,
					files: [
						{
							path: "server/dist/main.js",
							sha256: "a".repeat(64),
							size: 1,
							mode: 0o644,
						},
					],
				},
			}),
		).resolves.toMatchObject({ signature: "sig==" });
	});

	it("uploadMuslPty 解析 Base64 元数据头与流式字节体并拒绝缺失头", async () => {
		const meta = {
			schema: 1,
			platform: "linux-x64-musl",
			role: "client",
			runtime: { version: "24.22.3", sha256: "b".repeat(64) },
			node: { version: "24.22.3", abi: "137" },
			compiler: "g++",
			source: "node-pty",
			ptySha256: "c".repeat(64),
		};
		const assets = {
			saveMuslPty: vi.fn().mockResolvedValue(meta),
			readMuslPtyBinary: vi.fn().mockResolvedValue({
				meta,
				content: Buffer.from("pty-bin"),
			}),
		};
		const controller = new ReleaseBuildAssetsController(assets as never);

		await expect(
			controller.uploadMuslPty(Readable.from([Buffer.from("x")]) as never, undefined),
		).rejects.toMatchObject({ status: 400 });

		const header = Buffer.from(JSON.stringify(meta), "utf8").toString("base64");
		const saved = await controller.uploadMuslPty(
			Readable.from([Buffer.from("pty-bin")]) as never,
			header,
		);
		expect(saved).toEqual(meta);
		expect(assets.saveMuslPty).toHaveBeenCalledWith(
			meta,
			Buffer.from("pty-bin"),
			undefined,
		);

		const res = { setHeader: vi.fn(), send: vi.fn() };
		await controller.downloadMuslPtyBinary(res as never);
		expect(res.setHeader).toHaveBeenCalledWith("X-Content-Sha256", meta.ptySha256);
		expect(res.send).toHaveBeenCalledWith(Buffer.from("pty-bin"));
	});
});
