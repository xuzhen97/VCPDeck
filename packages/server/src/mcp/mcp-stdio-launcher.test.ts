import { describe, expect, it, vi } from "vitest";
import {
	buildSafeChildEnv,
	killStdioProcessTree,
	redactStdioSecrets,
	resolveStdioSpawnTarget,
} from "./mcp-stdio-launcher.js";

describe("mcp-stdio-launcher", () => {
	it("resolves Windows .cmd/.bat shims via cmd.exe without shell:true and preserves POSIX commands", () => {
		const winCmd = resolveStdioSpawnTarget({
			command: "npx",
			args: ["-y", "@modelcontextprotocol/server-github"],
			platform: "win32",
			env: {
				PATH: "C:\\Program Files\\nodejs",
				PATHEXT: ".COM;.EXE;.BAT;.CMD",
				ComSpec: "C:\\Windows\\System32\\cmd.exe",
			},
			isFile: (p) => p === "C:\\Program Files\\nodejs\\npx.cmd",
		});
		expect(winCmd.command).toBe("C:\\Windows\\System32\\cmd.exe");
		expect(winCmd.windowsVerbatimArguments).toBe(true);
		expect(winCmd.args).toEqual([
			"/d",
			"/s",
			"/c",
			'"C:\\Program Files\\nodejs\\npx.cmd" "-y" "@modelcontextprotocol/server-github"',
		]);

		const winExe = resolveStdioSpawnTarget({
			command: "node",
			args: ["server.mjs"],
			platform: "win32",
			env: {
				PATH: "C:\\Program Files\\nodejs",
				PATHEXT: ".EXE;.CMD",
			},
			isFile: (p) => p === "C:\\Program Files\\nodejs\\node.exe",
		});
		expect(winExe.command).toBe("C:\\Program Files\\nodejs\\node.exe");
		expect(winExe.windowsVerbatimArguments).toBeUndefined();

		const posix = resolveStdioSpawnTarget({
			command: "npx",
			args: ["-y", "pkg"],
			platform: "linux",
		});
		expect(posix).toEqual({ command: "npx", args: ["-y", "pkg"] });
	});

	it("isolates host control-plane secrets when building child env", () => {
		const env = buildSafeChildEnv(
			{
				PATH: "/usr/bin",
				HOME: "/home/vcp",
				VCPDECK_PSK: "super-secret-psk",
				VCPDECK_ADMIN_PASSWORD: "admin-password",
				VCPDECK_MCP_KEY_FILE: "/etc/vcpdeck/root.key",
				DATABASE_URL: "file:./prod.db",
				CUSTOM_HOST_SECRET: "should-not-leak",
				HTTPS_PROXY: "http://127.0.0.1:7890",
			},
			{ NODE_ENV: "production" },
			{ GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_123456" },
		);

		expect(env.PATH).toBe("/usr/bin");
		expect(env.HOME).toBe("/home/vcp");
		expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7890");
		expect(env.NODE_ENV).toBe("production");
		expect(env.GITHUB_PERSONAL_ACCESS_TOKEN).toBe("ghp_123456");

		expect(env.VCPDECK_PSK).toBeUndefined();
		expect(env.VCPDECK_ADMIN_PASSWORD).toBeUndefined();
		expect(env.VCPDECK_MCP_KEY_FILE).toBeUndefined();
		expect(env.DATABASE_URL).toBeUndefined();
		expect(env.CUSTOM_HOST_SECRET).toBeUndefined();
	});

	it("redacts secret values from stderr hints and avoids short false positives", () => {
		const redacted = redactStdioSecrets(
			"Error using token ghp_abcdef123456 and short ab",
			["ghp_abcdef123456", "ab"],
		);
		expect(redacted).toBe("Error using token *** and short ab");
	});

	it("kills process trees appropriately on win32 and posix", async () => {
		const runTaskkill = vi.fn(async () => 0);
		await killStdioProcessTree(4321, {
			platform: "win32",
			runTaskkill,
			killGroupSignal: vi.fn(() => true),
		});
		expect(runTaskkill).toHaveBeenCalledWith(4321);

		const killGroupSignal = vi.fn(() => true);
		await killStdioProcessTree(4321, {
			platform: "linux",
			runTaskkill: vi.fn(async () => 0),
			killGroupSignal,
		});
		expect(killGroupSignal).toHaveBeenNthCalledWith(1, -4321, "SIGTERM");
		expect(killGroupSignal).toHaveBeenNthCalledWith(2, -4321, "SIGKILL");
	});
});
