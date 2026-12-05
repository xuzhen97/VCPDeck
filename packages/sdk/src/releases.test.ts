import { describe, expect, it, vi } from "vitest";
import { createReleasesApi } from "./releases.js";

describe("releases", () => {
	it("创建、刷新并完成 Release 直传会话", async () => {
		const request = vi
			.fn()
			.mockResolvedValueOnce({
				mode: "direct",
				sessionId: "s/1",
				partSize: 64,
				parts: [{ partNumber: 1, url: "https://provider.example/secret" }],
				expiresAt: "2026-08-22T00:00:00.000Z",
			})
			.mockResolvedValueOnce({
				parts: [{ partNumber: 1, url: "https://provider.example/refreshed" }],
			})
			.mockResolvedValueOnce({ release: { version: "1.2.3" } });
		const api = createReleasesApi({ request, requestRaw: vi.fn() } as never);
		const input = {
			version: "1.2.3",
			platform: "linux-x64" as const,
			sha256: "a".repeat(64),
			size: 123,
		};

		await api.createUploadSession(input);
		await api.refreshUploadParts("s/1", [1]);
		await api.completeUploadSession("s/1", 123);

		expect(request.mock.calls).toEqual([
			["POST", "/api/releases/uploads", input, undefined],
			[
				"POST",
				"/api/releases/uploads/s%2F1/parts",
				{ partNumbers: [1] },
				undefined,
			],
			[
				"POST",
				"/api/releases/uploads/s%2F1/complete",
				{ uploadedBytes: 123 },
				undefined,
			],
		]);
	});

	it("调用清理预览和按策略执行 API", async () => {
		const request = vi
			.fn()
			.mockResolvedValueOnce({
				policy: {
					successfulReleaseCount: 3,
					minimumAgeDays: 30,
					uploadSessionGraceHours: 24,
				},
				candidates: [],
				expiredUploadSessions: { count: 0, bytes: 0 },
				estimatedReclaimableBytes: 0,
			})
			.mockResolvedValueOnce({ cleanedItems: 0 });
		const api = createReleasesApi({ request, requestRaw: vi.fn() } as never);

		await api.cleanupPreview();
		await api.cleanupRun();

		expect(request.mock.calls).toContainEqual([
			"GET",
			"/api/releases/cleanup/preview",
			undefined,
			undefined,
		]);
		expect(request.mock.calls).toContainEqual([
			"POST",
			"/api/releases/cleanup/run",
			undefined,
			undefined,
		]);
	});

	it("通过原始 body 上传按平台归档并返回 Release", async () => {
		const release = {
			version: "1.2.3",
			archives: {},
			status: "uploaded",
			createdAt: "2026-08-18T00:00:00.000Z",
			updatedAt: "2026-08-18T00:00:00.000Z",
			clientStates: {},
		};
		const requestRaw = vi.fn(async () => ({
			data: { release },
			response: new Response(),
		}));
		const api = createReleasesApi({
			request: vi.fn(),
			requestRaw,
		} as never);

		await expect(
			api.upload({
				version: "1.2.3",
				platform: "linux-x64",
				sha256: "a".repeat(64),
				archive: "zip-bytes",
				duplex: "half",
			}),
		).resolves.toEqual({ release });
		expect(requestRaw).toHaveBeenCalledWith(
			"POST",
			`/api/releases/upload?version=1.2.3&platform=linux-x64&sha256=${"a".repeat(64)}`,
			{
				body: "zip-bytes",
				headers: { "Content-Type": "application/zip" },
				signal: undefined,
				duplex: "half",
			},
		);
	});

	it("可选 musl 平台按 ReleasePlatform 原样透传到上传查询串", async () => {
		const requestRaw = vi.fn(async () => ({
			data: { release: { version: "1.2.3" } },
			response: new Response(),
		}));
		const api = createReleasesApi({
			request: vi.fn(),
			requestRaw,
		} as never);

		await api.upload({
			version: "1.2.3",
			platform: "linux-x64-musl",
			sha256: "a".repeat(64),
			archive: "zip-bytes",
			duplex: "half",
		});

		expect(requestRaw).toHaveBeenCalledWith(
			"POST",
			`/api/releases/upload?version=1.2.3&platform=linux-x64-musl&sha256=${"a".repeat(64)}`,
			expect.objectContaining({ body: "zip-bytes" }),
		);
	});

	it("upload 支持透传可选 notes 查询参数", async () => {
		const requestRaw = vi.fn(async () => ({
			data: { release: { version: "1.2.3" } },
			response: new Response(),
		}));
		const api = createReleasesApi({
			request: vi.fn(),
			requestRaw,
		} as never);

		await api.upload({
			version: "1.2.3",
			platform: "universal",
			sha256: "a".repeat(64),
			archive: "zip-bytes",
			notes: "修复某问题",
			duplex: "half",
		});

		expect(requestRaw).toHaveBeenCalledWith(
			"POST",
			`/api/releases/upload?version=1.2.3&platform=universal&sha256=${"a".repeat(64)}&notes=%E4%BF%AE%E5%A4%8D%E6%9F%90%E9%97%AE%E9%A2%98`,
			expect.objectContaining({ body: "zip-bytes" }),
		);
	});

	it("调用远程签名、baselines 与 musl-pty 构建资产 API（ADR-0071）", async () => {
		const request = vi
			.fn()
			.mockResolvedValueOnce({
				configured: true,
				keyFingerprint: "f".repeat(64),
				publicKeyPem: "PEM",
			})
			.mockResolvedValueOnce({
				signature: "sig==",
				publicKeyPem: "PEM",
				keyFingerprint: "f".repeat(64),
			})
			.mockResolvedValueOnce({ baselines: [] })
			.mockResolvedValueOnce({ version: "0.30.0", variant: "universal" });
		const requestRaw = vi.fn(async () => ({
			data: { schema: 1 },
			response: new Response(),
		}));
		const requestBinary = vi.fn(async () => ({
			data: new Uint8Array([1, 2, 3]),
			response: new Response(null, {
				headers: { "x-content-sha256": "a".repeat(64) },
			}),
		}));
		const api = createReleasesApi({
			request,
			requestRaw,
			requestBinary,
		} as never);

		await api.signingStatus();
		await api.signManifest({ version: "0.30.0" });
		await api.listBaselines("universal", 3);
		await api.saveBaseline("0.30.0", "universal", { version: "0.30.0" });

		expect(request.mock.calls).toEqual([
			["GET", "/api/releases/signing/status", undefined, undefined],
			["POST", "/api/releases/signing/manifest", { manifest: { version: "0.30.0" } }, undefined],
			["GET", "/api/releases/build-assets/baselines?variant=universal&limit=3", undefined, undefined],
			["PUT", "/api/releases/build-assets/baselines/universal/0.30.0", { manifest: { version: "0.30.0" } }, undefined],
		]);

		const dl = await api.downloadMuslPtyBinary();
		expect(dl.bytes).toEqual(new Uint8Array([1, 2, 3]));
		expect(dl.sha256).toBe("a".repeat(64));

		const meta = {
			schema: 1 as const,
			platform: "linux-x64-musl" as const,
			role: "client" as const,
			runtime: { version: "24.22.3", sha256: "b".repeat(64) },
			node: { version: "24.22.3", abi: "137" },
			compiler: "g++",
			source: "node-pty",
			ptySha256: "c".repeat(64),
		};
		await api.uploadMuslPty(new Uint8Array([9, 8]), meta);
		expect(requestRaw).toHaveBeenCalledWith(
			"PUT",
			"/api/releases/build-assets/musl-pty",
			expect.objectContaining({
				headers: expect.objectContaining({
					"Content-Type": "application/octet-stream",
					"X-Vcpdeck-Musl-Meta": expect.any(String),
				}),
			}),
		);
	});
});
