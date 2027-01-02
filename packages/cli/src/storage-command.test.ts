import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runStorageCommand } from "./storage-command.js";
import { saveCliConfig, type ConfigPaths } from "./config.js";

const tempDirectories: string[] = [];
const servers: Server[] = [];

async function fixture(port: number): Promise<{
	paths: ConfigPaths;
	processEnv: NodeJS.ProcessEnv;
}> {
	const root = await mkdtemp(join(tmpdir(), "vcpdeck-storage-command-"));
	tempDirectories.push(root);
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

afterEach(async () => {
	await Promise.all(
		servers
			.splice(0)
			.map(
				(server) =>
					new Promise<void>((resolve) => server.close(() => resolve())),
			),
	);
	await Promise.all(
		tempDirectories
			.splice(0)
			.map((directory) => rm(directory, { recursive: true, force: true })),
	);
});

describe("storage command", () => {
	it("未知子命令返回错误；--help 零开销输出", async () => {
		await expect(runStorageCommand("set", [])).rejects.toThrow("Storage 命令");
		await expect(
			runStorageCommand(undefined, ["--help"]),
		).resolves.toBeUndefined();
	});

	it("status 输出后端类型与更新时间", async () => {
		const server: Server = createServer((_request, response) => {
			response.setHeader("content-type", "application/json");
			response.end(
				JSON.stringify({ kind: "alibaba", updatedAt: "2026-08-20T00:00:00Z" }),
			);
		});
		servers.push(server);
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as { port: number }).port;
		const { paths, processEnv } = await fixture(port);
		const lines: string[] = [];
		await runStorageCommand("status", [], {
			paths,
			processEnv,
			log: (m) => lines.push(m),
		});
		const output = lines.join("\n");
		expect(output).toContain("Storage 后端: alibaba");
		expect(output).toContain("2026-08-20T00:00:00Z");
		expect(output).not.toContain("vcp_test_token");

		const jsonLines: string[] = [];
		await runStorageCommand("status", ["--json"], {
			paths,
			processEnv,
			log: (m) => jsonLines.push(m),
		});
		expect(JSON.parse(jsonLines.join("\n"))).toEqual({
			kind: "alibaba",
			updatedAt: "2026-08-20T00:00:00Z",
		});
	});

	it("stats、list、delete 与 gc 路由到对应 REST 接口", async () => {
		const seen: Array<{ method?: string; url?: string }> = [];
		const server: Server = createServer((request, response) => {
			seen.push({ method: request.method, url: request.url });
			response.setHeader("content-type", "application/json");
			if (request.url?.startsWith("/api/storage/stats")) {
				response.end(
					JSON.stringify({
						activeBackend: "local",
						files: {
							totalCount: 1,
							completedCount: 1,
							pendingCount: 0,
							failedCount: 0,
							expiredCount: 0,
							pinnedCount: 0,
							totalBytes: 2048,
						},
						releases: { versionCount: 1, archiveCount: 1, totalBytes: 4096 },
						combinedBytes: 6144,
						activeShareCount: 0,
						inactiveBackendFileCount: 0,
						byNamespace: [],
						byPurpose: [],
						byCategory: [],
					}),
				);
				return;
			}
			if (request.url?.startsWith("/api/storage/files/f1")) {
				response.end(
					JSON.stringify({
						id: "f1",
						deleted: true,
						invalidatedShares: 1,
					}),
				);
				return;
			}
			if (request.url?.startsWith("/api/storage/files")) {
				response.end(
					JSON.stringify({
						data: [
							{
								id: "f1",
								filename: "demo.txt",
								size: 2048,
								namespace: "docs",
								purpose: "manual",
								pinned: false,
								activeShareCount: 0,
							},
						],
						total: 1,
						page: 1,
						pageSize: 20,
						totalPages: 1,
					}),
				);
				return;
			}
			response.end(
				JSON.stringify({
					activeBackend: "local",
					diskScanSupported: true,
					stalePendingHours: 24,
					expiredFiles: [],
					stalePendingFiles: [],
					dbGhostFiles: [],
					diskOrphanFiles: [],
					estimatedReclaimableBytes: 0,
				}),
			);
		});
		servers.push(server);
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as { port: number }).port;
		const { paths, processEnv } = await fixture(port);

		const lines: string[] = [];
		await runStorageCommand("stats", [], {
			paths,
			processEnv,
			log: (m) => lines.push(m),
		});
		expect(lines.join("\n")).toContain("总计占用: 6.0 KB");

		await runStorageCommand("list", ["--namespace=docs"], {
			paths,
			processEnv,
			log: (m) => lines.push(m),
		});
		expect(lines.join("\n")).toContain("demo.txt");

		await runStorageCommand("delete", ["f1", "--force"], {
			paths,
			processEnv,
			log: (m) => lines.push(m),
		});
		await runStorageCommand("gc", [], {
			paths,
			processEnv,
			log: (m) => lines.push(m),
		});

		expect(seen).toEqual([
			{ method: "GET", url: "/api/storage/stats" },
			{ method: "GET", url: "/api/storage/files?namespace=docs" },
			{ method: "DELETE", url: "/api/storage/files/f1?force=true" },
			{ method: "GET", url: "/api/storage/gc/preview" },
		]);
	});
});
