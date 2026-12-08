import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveDeckClient } from "../src/core/env-client.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("resolveDeckClient", () => {
	it("prefers direct VCPDECK_URL + VCPDECK_TOKEN env variables", async () => {
		const res = await resolveDeckClient({
			processEnv: {
				VCPDECK_URL: "https://vcpdeck.example.com/some/path",
				VCPDECK_TOKEN: "vcp_1234567890abcdef",
			},
		});
		expect(res.summary).toMatchObject({
			name: "direct-env",
			server: "https://vcpdeck.example.com",
			authType: "bearer",
		});
		expect(res.summary.maskedCredential).not.toContain("abcdef");
	});

	it("resolves nearest project .vcpdeck.json over global default", async () => {
		const root = makeTempDir("vcpdeck-agy-env-");
		const globalCfg = join(root, "cli-config.json");
		const repoDir = join(root, "repo");
		const subDir = join(repoDir, "nested");
		mkdirSync(subDir, { recursive: true });
		mkdirSync(join(repoDir, ".git"), { recursive: true });

		writeFileSync(
			globalCfg,
			JSON.stringify({
				version: 1,
				defaultEnvironment: "prod",
				environments: {
					prod: { server: "https://prod.example.com", auth: { type: "bearer", token: "tok_prod_secret" } },
					local: { server: "http://127.0.0.1:3001", auth: { type: "bearer", token: "tok_local_secret" } },
				},
			}),
			"utf8",
		);
		writeFileSync(
			join(repoDir, ".vcpdeck.json"),
			JSON.stringify({ version: 1, environment: "local" }),
			"utf8",
		);

		const res = await resolveDeckClient({
			cwd: subDir,
			globalConfigPath: globalCfg,
			processEnv: {},
		});
		expect(res.summary.name).toBe("local");
		expect(res.summary.server).toBe("http://127.0.0.1:3001");
	});
});
