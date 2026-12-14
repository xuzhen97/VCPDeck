import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { saveCliConfig, type ConfigPaths } from "./config.js";
import { runProjectForgeCommand } from "./projectforge-command.js";

const tempDirs: string[] = [];
const servers: Server[] = [];

async function fixture(port: number): Promise<{
	paths: ConfigPaths;
	processEnv: NodeJS.ProcessEnv;
}> {
	const root = await mkdtemp(join(tmpdir(), "vcpdeck-pf-cli-"));
	tempDirs.push(root);
	const paths = { globalConfigPath: join(root, "config.json"), cwd: root };
	await saveCliConfig(paths.globalConfigPath, {
		version: 1,
		defaultEnvironment: "test",
		environments: {
			test: {
				server: `http://127.0.0.1:${port}`,
				auth: { type: "bearer", token: "vcp_test_token" },
			},
		},
	});
	return { paths, processEnv: { VCPDECK_TEST_TOKEN: "vcp_test_token" } };
}

async function listen(
	handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ port: number }> {
	const server = createServer(handler);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	if (!addr || typeof addr === "string") throw new Error("server not listening");
	return { port: addr.port };
}

afterEach(async () => {
	await Promise.all(
		servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))),
	);
	await Promise.all(
		tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
	);
});

describe("vcpdeck pf CLI command", () => {
	it("lists projectforge clients and invokes remote command", async () => {
		let receivedInvoke: unknown = null;
		const { port } = await listen(async (req, res) => {
			if (req.url === "/api/clients") {
				res.end(
					JSON.stringify([
						{
							clientId: "c1",
							name: "alpha",
							hostname: "ALPHA",
							os: "win32",
							cpuModel: "x64",
							totalMemMB: 8192,
							clientVersion: "0.35.0",
							capabilities: ["projectforge"],
							capabilityDetails: {},
							online: true,
							cpuPercent: 1,
							memPercent: 10,
							disks: [],
							lastHeartbeatAt: null,
						},
					]),
				);
				return;
			}
			if (req.url === "/api/projectforge/clients") {
				res.end(
					JSON.stringify([
						{
							clientId: "c1",
							name: "alpha",
							hostname: "ALPHA",
							os: "win32",
							online: true,
							projectforge: {
								available: true,
								protocolVersion: 1,
								binaryFound: true,
								workspaceCount: 1,
							},
							projectCount: 2,
						},
					]),
				);
				return;
			}
			if (req.url === "/api/clients/c1/projectforge/invoke") {
				const chunks: Buffer[] = [];
				for await (const c of req) chunks.push(c as Buffer);
				receivedInvoke = JSON.parse(Buffer.concat(chunks).toString("utf8"));
				res.end(
					JSON.stringify({
						content: [{ type: "text", text: "Outline result ok" }],
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end();
		});

		const { paths, processEnv } = await fixture(port);
		const logs: string[] = [];
		await runProjectForgeCommand("clients", ["--json"], {
			paths,
			processEnv,
			log: (m) => logs.push(m),
		});
		expect(JSON.parse(logs[0] ?? "[]")).toHaveLength(1);

		const invokeLogs: string[] = [];
		await runProjectForgeCommand(
			"invoke",
			["alpha", "Outline", "--params", '{"projectId":"p1","path":"a.ts"}'],
			{
				paths,
				processEnv,
				log: (m) => invokeLogs.push(m),
			},
		);
		expect(receivedInvoke).toEqual({
			command: "Outline",
			params: { projectId: "p1", path: "a.ts" },
		});
		expect(invokeLogs[0]).toBe("Outline result ok");
	});

	it("invokes local ProjectForge endpoint directly without Server and manages local-token", async () => {
		const localToken = "vcp_pf_cli_local_test_token_123456";
		let localAuthHeader: string | undefined;
		const localSrv = await listen(async (req, res) => {
			localAuthHeader = req.headers.authorization;
			if (req.url === "/pf/invoke") {
				res.end(
					JSON.stringify({
						ok: true,
						data: { content: [{ type: "text", text: "local direct ok" }] },
						durationMs: 3,
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end();
		});

		const serverSrv = await listen(async (req, res) => {
			if (req.url === "/api/projectforge/local-auth?reveal=true") {
				res.end(
					JSON.stringify({
						configured: true,
						version: 3,
						tokenPreview: "vcp_pf_cli...3456",
						token: localToken,
						updatedAt: "2026-12-14T09:00:00.000Z",
						updatedBy: "alice",
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end();
		});

		const { paths, processEnv } = await fixture(serverSrv.port);
		const localEnv = {
			...processEnv,
			VCPDECK_PF_LOCAL_URL: `http://127.0.0.1:${localSrv.port}`,
			VCPDECK_PF_LOCAL_TOKEN: localToken,
		};

		const localLogs: string[] = [];
		await runProjectForgeCommand(
			"invoke",
			["--local", "ListWorkspaces"],
			{
				paths,
				processEnv: localEnv,
				log: (m) => localLogs.push(m),
			},
		);
		expect(localAuthHeader).toBe(`Bearer ${localToken}`);
		expect(localLogs[0]).toBe("local direct ok");

		const tokenLogs: string[] = [];
		await runProjectForgeCommand("local-token", ["--reveal"], {
			paths,
			processEnv: localEnv,
			log: (m) => tokenLogs.push(m),
		});
		expect(tokenLogs[0]).toContain("v3");
		expect(tokenLogs[1]).toContain(localToken);
	});
});
