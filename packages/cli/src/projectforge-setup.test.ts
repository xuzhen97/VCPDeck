import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runProjectForgeLocalSetup } from "./projectforge-setup.js";

describe("vcpdeck pf setup (cross-platform)", () => {
	const temps: string[] = [];

	afterEach(() => {
		while (temps.length > 0) {
			const dir = temps.pop();
			if (dir) rmSync(dir, { recursive: true, force: true });
		}
	});

	it("fetches token from Server, merges mcp_config.json, and writes skill/rule/posix env on linux", async () => {
		const home = mkdtempSync(join(tmpdir(), "vcp-pf-setup-linux-"));
		temps.push(home);
		const geminiCfgDir = join(home, ".gemini", "config");
		mkdirSync(geminiCfgDir, { recursive: true });
		writeFileSync(
			join(geminiCfgDir, "mcp_config.json"),
			JSON.stringify({
				mcpServers: {
					existing: { type: "streamable-http", url: "https://example.com" },
				},
			}),
		);

		const clusterToken = "vcp_pf_linux_cluster_token_1234567";
		const res = await runProjectForgeLocalSetup({
			homeDir: home,
			platform: "linux",
			processEnv: {},
			cliEntryPath: "/home/dev/.vcpdeck/bin/vcpdeck.cjs",
			connectClient: async () =>
				({
					projectforge: {
						getLocalAuth: vi.fn(async () => ({
							configured: true,
							version: 1,
							tokenPreview: "vcp_pf_lin...4567",
							token: clusterToken,
							updatedAt: "2026-12-14T10:00:00.000Z",
							updatedBy: "system",
						})),
					},
				}) as never,
			probeHealth: async () => ({ ok: true, port: 28765 }),
		});

		expect(res.tokenSource).toBe("server");
		expect(res.healthCheck.ok).toBe(true);
		expect(res.posixEnvFile).toBe(join(home, ".vcpdeck", "pf-local.env"));
		expect(existsSync(res.skillPath)).toBe(true);
		expect(res.rulePath && existsSync(res.rulePath)).toBe(true);

		const mcpJson = JSON.parse(
			readFileSync(join(geminiCfgDir, "mcp_config.json"), "utf8"),
		) as { mcpServers: Record<string, unknown> };
		expect(mcpJson.mcpServers.existing).toBeDefined();
		expect(mcpJson.mcpServers["vcpdeck-pf-local"]).toEqual({
			command: "node",
			args: ["/home/dev/.vcpdeck/bin/vcpdeck.cjs", "pf", "mcp"],
			env: { VCPDECK_PF_LOCAL_TOKEN: clusterToken },
		});

		const envText = readFileSync(res.posixEnvFile!, "utf8");
		expect(envText).toContain(`export VCPDECK_PF_LOCAL_TOKEN='${clusterToken}'`);
	});

	it("supports offline --local-token on win32 and --skip-agy", async () => {
		const home = mkdtempSync(join(tmpdir(), "vcp-pf-setup-win-"));
		temps.push(home);
		const setEnvSpy = vi.fn();
		const token = "vcp_pf_win_offline_token_12345678";

		const res = await runProjectForgeLocalSetup({
			homeDir: home,
			platform: "win32",
			processEnv: {},
			cliEntryPath: "C:\\Users\\alice\\.vcpdeck\\bin\\vcpdeck.cjs",
			localToken: token,
			skipAgy: true,
			skipHealth: true,
			persistWindowsUserEnv: setEnvSpy,
		});

		expect(res.tokenSource).toBe("flag");
		expect(res.mcpConfigPath).toBeNull();
		expect(res.rulePath).toBeNull();
		expect(res.windowsUserEnvUpdated).toBe(true);
		expect(setEnvSpy).toHaveBeenCalledWith(token);
		expect(existsSync(res.skillPath)).toBe(true);
	});
});
