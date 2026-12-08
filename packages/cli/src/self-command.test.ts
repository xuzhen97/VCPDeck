import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import type { ClientInfo } from "@vcpdeck/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveClientId } from "./client-resolver.js";
import { parseCliConfig, saveCliConfig } from "./config.js";
import { computeLocalMachineFingerprint, resolveSelfClient } from "./self-client.js";
import { runSelfCommand } from "./self-command.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "vcpdeck-cli-self-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	await Promise.all(
		tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

function makeClientInfo(overrides: Partial<ClientInfo> = {}): ClientInfo {
	return {
		clientId: "f794cbdc-7147-4d43-9919-00841236e8ab",
		name: "wujie14",
		hostname: "wujie14",
		os: "win32 10.0.26200",
		cpuModel: "AMD",
		totalMemMB: 32000,
		clientVersion: "0.36.4",
		capabilities: ["exec"],
		capabilityDetails: {},
		online: true,
		cpuPercent: null,
		memPercent: null,
		disks: [],
		lastHeartbeatAt: null,
		...overrides,
	};
}

function makeFakeSdk(clients: ClientInfo[], serverOrigin = "https://prod.example.com"): VcpDeckClient {
	return {
		serverOrigin,
		clients: {
			list: vi.fn(async () => clients),
		},
	} as unknown as VcpDeckClient;
}

describe("CLI self client awareness (ADR-0078)", () => {
	it("parseCliConfig 接受并校验可选 selfClientId", () => {
		const cfg = parseCliConfig({
			version: 1,
			defaultEnvironment: "prod",
			environments: {
				prod: {
					server: "https://prod.example.com",
					selfClientId: "c-1",
					auth: { type: "bearer", token: "tok" },
				},
			},
		});
		expect(cfg.environments.prod?.selfClientId).toBe("c-1");
		expect(() =>
			parseCliConfig({
				version: 1,
				environments: {
					prod: {
						server: "https://prod.example.com",
						selfClientId: "",
						auth: { type: "bearer", token: "tok" },
					},
				},
			}),
		).toThrow(/selfClientId/);
	});

	it("支持公开指针 + OS 指纹 + 歧义 Fail-Closed 解析", async () => {
		const dir = await makeTempDir();
		const pointerPath = join(dir, "public-client.json");
		await writeFile(
			pointerPath,
			JSON.stringify({
				version: 1,
				clientId: "c-prod",
				serverOrigin: "https://prod.example.com",
			}),
		);
		const fp = computeLocalMachineFingerprint({
			platform: "linux",
			readFileSync: () => "abcd1234",
		});
		expect(fp).toMatch(/^[a-f0-9]{64}$/);

		const cProd = makeClientInfo({
			clientId: "c-prod",
			name: "wujie14",
			machineFingerprint: fp,
		});
		const cDev = makeClientInfo({
			clientId: "c-dev",
			name: "wujie14-dev",
			machineFingerprint: fp,
		});

		const viaPointer = await resolveSelfClient({
			client: makeFakeSdk([cProd, cDev], "https://prod.example.com"),
			environmentName: "prod",
			processEnv: { VCPDECK_PUBLIC_CLIENT_FILE: pointerPath },
			homeDir: dir,
			platform: "linux",
			readFileSync: (p) => {
				if (p === pointerPath) {
					return JSON.stringify({
						version: 1,
						clientId: "c-prod",
						serverOrigin: "https://prod.example.com",
					});
				}
				return "abcd1234";
			},
			existsSync: (p) => p === pointerPath,
		});
		expect(viaPointer.status).toBe("resolved");
		expect(viaPointer.source).toBe("system-pointer");
		expect(viaPointer.client?.clientId).toBe("c-prod");

		// 切到 dev 环境时，prod 指针应被 serverOrigin 隔离跳过，随后命中 2 个指纹 → ambiguous
		const ambiguousOnDev = await resolveSelfClient({
			client: makeFakeSdk([cProd, cDev], "https://dev.example.com"),
			environmentName: "dev",
			processEnv: { VCPDECK_PUBLIC_CLIENT_FILE: pointerPath },
			homeDir: dir,
			platform: "linux",
			readFileSync: (p) => {
				if (p === pointerPath) {
					return JSON.stringify({
						version: 1,
						clientId: "c-prod",
						serverOrigin: "https://prod.example.com",
					});
				}
				return "abcd1234";
			},
			existsSync: (p) => p === pointerPath,
		});
		expect(ambiguousOnDev.status).toBe("ambiguous");
		expect(ambiguousOnDev.candidates).toHaveLength(2);
	});

	it("vcpdeck self bind / show / unbind 持久化到用户配置并驱动 resolveClientId('self')", async () => {
		const dir = await makeTempDir();
		const configPath = join(dir, "config.json");
		await saveCliConfig(configPath, {
			version: 1,
			defaultEnvironment: "prod",
			environments: {
				prod: {
					server: "https://prod.example.com",
					auth: { type: "bearer", token: "tok" },
				},
			},
		});
		const c1 = makeClientInfo({ clientId: "c-1", name: "alpha" });
		const c2 = makeClientInfo({ clientId: "c-2", name: "beta" });
		const sdk = makeFakeSdk([c1, c2], "https://prod.example.com");
		const logs: string[] = [];

		await runSelfCommand("bind", ["beta", "--json"], {
			client: sdk,
			environmentName: "prod",
			serverOrigin: "https://prod.example.com",
			paths: { globalConfigPath: configPath, cwd: dir },
			log: (m) => logs.push(m),
		});
		const saved = JSON.parse(await readFile(configPath, "utf8")) as {
			environments: { prod: { selfClientId?: string } };
		};
		expect(saved.environments.prod.selfClientId).toBe("c-2");

		logs.length = 0;
		await runSelfCommand(undefined, ["--json"], {
			client: sdk,
			environmentName: "prod",
			serverOrigin: "https://prod.example.com",
			paths: { globalConfigPath: configPath, cwd: dir },
			log: (m) => logs.push(m),
		});
		const shown = JSON.parse(logs[0]!) as { status: string; source: string; client: { clientId: string } };
		expect(shown.status).toBe("resolved");
		expect(shown.source).toBe("env-binding");
		expect(shown.client.clientId).toBe("c-2");

		// resolveClientId("@local") 通过 VCPDECK_SELF_CLIENT 覆盖也能解析
		const resolvedByEnv = await withEnv(
			{ VCPDECK_SELF_CLIENT: "alpha" },
			() => resolveClientId("@local", sdk),
		);
		expect(resolvedByEnv).toBe("c-1");

		logs.length = 0;
		await runSelfCommand("unbind", ["--json"], {
			client: sdk,
			environmentName: "prod",
			serverOrigin: "https://prod.example.com",
			paths: { globalConfigPath: configPath, cwd: dir },
			log: (m) => logs.push(m),
		});
		const afterUnbind = JSON.parse(await readFile(configPath, "utf8")) as {
			environments: { prod: { selfClientId?: string } };
		};
		expect(afterUnbind.environments.prod.selfClientId).toBeUndefined();
	});
});

async function withEnv<T>(
	vars: Record<string, string>,
	fn: () => Promise<T>,
): Promise<T> {
	const prev: Record<string, string | undefined> = {};
	for (const [k, v] of Object.entries(vars)) {
		prev[k] = process.env[k];
		process.env[k] = v;
	}
	try {
		return await fn();
	} finally {
		for (const [k, v] of Object.entries(prev)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
}
