import { describe, expect, it } from "vitest";
import {
	areOriginsCompatible,
	isLocalClientAlias,
	matchLocalClient,
	normalizeOriginOrNull,
	parsePublicClientPointer,
	type LocalClientMatchCandidate,
} from "./local-client.js";

describe("local-client contract", () => {
	it("识别 self 与 @local 别名（大小写不敏感）", () => {
		expect(isLocalClientAlias("self")).toBe(true);
		expect(isLocalClientAlias(" SELF ")).toBe(true);
		expect(isLocalClientAlias("@local")).toBe(true);
		expect(isLocalClientAlias("@LOCAL")).toBe(true);
		expect(isLocalClientAlias("wujie14")).toBe(false);
	});

	it("严格解析并校验 public-client 指针", () => {
		const parsed = parsePublicClientPointer({
			version: 1,
			clientId: "f794cbdc-7147-4d43-9919-00841236e8ab",
			serverOrigin: "https://deck.example.com",
			hostname: "wujie14",
			updatedAt: "2026-12-08T06:50:00.000Z",
		});
		expect(parsed).toEqual({
			version: 1,
			clientId: "f794cbdc-7147-4d43-9919-00841236e8ab",
			serverOrigin: "https://deck.example.com",
			hostname: "wujie14",
			updatedAt: "2026-12-08T06:50:00.000Z",
		});

		expect(() =>
			parsePublicClientPointer({
				version: 1,
				clientId: "abc",
				psk: "secret",
			}),
		).toThrow(/未知字段/);
		expect(() =>
			parsePublicClientPointer({
				version: 2,
				clientId: "abc",
			}),
		).toThrow(/version/);
		expect(() =>
			parsePublicClientPointer({
				version: 1,
				clientId: "abc",
				serverOrigin: "ftp://invalid",
			}),
		).toThrow(/serverOrigin/);
	});

	it("规范化 HTTP/HTTPS origin", () => {
		expect(normalizeOriginOrNull("HTTPS://Deck.Example.Com:8443/path")).toBe(
			"https://deck.example.com:8443",
		);
		expect(normalizeOriginOrNull("not-a-url")).toBeNull();
	});

	it("loopback 同端口别名视为兼容，不同 serverOrigin 隔离", () => {
		expect(
			areOriginsCompatible("http://127.0.0.1:3001", "http://localhost:3001"),
		).toBe(true);
		expect(
			areOriginsCompatible("http://127.0.0.1:3001", "https://prod.example.com"),
		).toBe(false);
	});

	describe("matchLocalClient 优先级与歧义 Fail-Closed", () => {
		const fp = "b".repeat(64);
		const clients: LocalClientMatchCandidate[] = [
			{
				clientId: "c-sys",
				name: "wujie14",
				hostname: "wujie14",
				os: "win32 10.0.26200",
				online: true,
				machineFingerprint: fp,
			},
			{
				clientId: "c-dev",
				name: "wujie14-dev",
				hostname: "wujie14",
				os: "win32 10.0.26200",
				online: true,
				machineFingerprint: fp,
			},
			{
				clientId: "c-retired",
				name: "wujie14-old",
				hostname: "wujie14",
				os: "win32 10.0.26200",
				online: false,
				machineFingerprint: fp,
				retiredAt: "2026-12-01T00:00:00.000Z",
			},
		];

		it("按 explicit → env-binding → pointer 顺序解析并隔离 serverOrigin", () => {
			const viaPointer = matchLocalClient({
				serverOrigin: "https://prod.example.com",
				pointerCandidates: [
					{
						source: "system-pointer",
						path: "C:\\ProgramData\\VCPDeck\\public-client.json",
						pointer: {
							version: 1,
							clientId: "c-dev",
							serverOrigin: "http://127.0.0.1:3001",
						},
					},
					{
						source: "user-pointer",
						path: "~/.vcpdeck/public-client.json",
						pointer: {
							version: 1,
							clientId: "c-sys",
							serverOrigin: "https://prod.example.com",
						},
					},
				],
				clients,
			});
			expect(viaPointer.status).toBe("resolved");
			expect(viaPointer.source).toBe("user-pointer");
			expect(viaPointer.client?.clientId).toBe("c-sys");

			const viaBinding = matchLocalClient({
				serverOrigin: "https://prod.example.com",
				envSelfClientId: "c-dev",
				clients,
			});
			expect(viaBinding.status).toBe("resolved");
			expect(viaBinding.source).toBe("env-binding");
			expect(viaBinding.client?.clientId).toBe("c-dev");

			const viaExplicit = matchLocalClient({
				serverOrigin: "https://prod.example.com",
				explicitClientRef: "wujie14",
				envSelfClientId: "c-dev",
				clients,
			});
			expect(viaExplicit.status).toBe("resolved");
			expect(viaExplicit.source).toBe("explicit");
			expect(viaExplicit.client?.clientId).toBe("c-sys");
		});

		it("machineFingerprint 或 hostname 命中多台活跃 Client 时返回 ambiguous（绝不瞎猜）", () => {
			const fpAmbiguous = matchLocalClient({
				serverOrigin: "https://prod.example.com",
				machineFingerprint: fp,
				hostname: "wujie14",
				platform: "win32",
				clients,
			});
			expect(fpAmbiguous.status).toBe("ambiguous");
			expect(fpAmbiguous.source).toBe("machine-fingerprint");
			expect(fpAmbiguous.candidates.map((c) => c.clientId)).toEqual([
				"c-sys",
				"c-dev",
			]);

			const hostAmbiguous = matchLocalClient({
				serverOrigin: "https://prod.example.com",
				hostname: "wujie14",
				platform: "win32",
				clients,
			});
			expect(hostAmbiguous.status).toBe("ambiguous");
			expect(hostAmbiguous.source).toBe("hostname-unique");
		});

		it("忽略已退役 Client，唯一活跃指纹/主机名可直接解析", () => {
			const single = matchLocalClient({
				serverOrigin: "https://prod.example.com",
				machineFingerprint: fp,
				clients: [clients[0]!, clients[2]!],
			});
			expect(single.status).toBe("resolved");
			expect(single.source).toBe("machine-fingerprint");
			expect(single.client?.clientId).toBe("c-sys");
		});

		it("显式绑定失效时不静默回退（Fail-Closed）", () => {
			const missing = matchLocalClient({
				serverOrigin: "https://prod.example.com",
				envSelfClientId: "c-retired",
				hostname: "wujie14",
				clients: [clients[0]!, clients[2]!],
			});
			expect(missing.status).toBe("unbound");
		});
	});
});
