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
import type { ClientInfo } from "@vcpdeck/shared";
import { runClientsCommand } from "./clients-command.js";
import { saveCliConfig, type ConfigPaths } from "./config.js";

const tempDirectories: string[] = [];
const servers: Server[] = [];

async function fixture(port: number): Promise<{
	root: string;
	paths: ConfigPaths;
	processEnv: NodeJS.ProcessEnv;
}> {
	const root = await mkdtemp(join(tmpdir(), "vcpdeck-clients-command-"));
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
	return {
		root,
		paths,
		processEnv: { VCPDECK_TEST_TOKEN: "vcp_test_token" },
	};
}

function clientInfo(overrides: Partial<ClientInfo> = {}): ClientInfo {
	return {
		clientId: "client-1",
		name: "workstation",
		hostname: "WORKSTATION",
		os: "win32 24H2",
		cpuModel: "Test CPU",
		totalMemMB: 32_768,
		clientVersion: "0.2.5",
		capabilities: ["exec", "terminal"],
		capabilityDetails: {},
		online: true,
		cpuPercent: 12.4,
		memPercent: 55.6,
		disks: [],
		lastHeartbeatAt: "2026-08-22T00:00:00.000Z",
		...overrides,
	};
}

async function listen(
	handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<{ server: Server; port: number }> {
	const server = createServer(handler);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string")
		throw new Error("测试 Server 未监听");
	return { server, port: address.port };
}

afterEach(async () => {
	await Promise.all(
		servers
			.splice(0)
			.map(
				(server) => new Promise<void>((resolve) => server.close(() => resolve())),
			),
	);
	await Promise.all(
		tempDirectories
			.splice(0)
			.map((directory) => rm(directory, { recursive: true, force: true })),
	);
});

describe("clients command", () => {
	it("未知子命令返回用法错误", async () => {
		await expect(runClientsCommand(undefined, [])).rejects.toThrow(
			"Clients 命令",
		);
		await expect(runClientsCommand("rename", [])).rejects.toThrow(
			"vcpdeck clients list",
		);
	});

	it("--help 输出用法并以零开销返回", async () => {
		const lines: string[] = [];
		await runClientsCommand("list", ["--help"], {
			log: (message) => lines.push(message),
		});
		await runClientsCommand(undefined, ["-h"], {
			log: (message) => lines.push(message),
		});
		expect(
			lines.filter((line) => line.includes("vcpdeck clients list")),
		).toHaveLength(2);
	});

	it("拒绝未知选项和冲突别名", async () => {
		await expect(runClientsCommand("list", ["--watch"])).rejects.toThrow(
			"未知选项",
		);
		await expect(
			runClientsCommand("list", ["--env=a", "--environment=b"]),
		).rejects.toThrow("不能同时使用");
	});

	it("命名 Bearer 环境请求 /api/clients 并输出人类可读摘要", async () => {
		const requests: Array<{ url: string; authorization?: string }> = [];
		const { port } = await listen((request, response) => {
			requests.push({
				url: request.url ?? "",
				authorization: request.headers.authorization,
			});
			response.setHeader("content-type", "application/json");
			if (request.url?.startsWith("/api/releases?")) {
				response.end(
					JSON.stringify({
						data: [
							{
								version: "1.2.3",
								archives: {
									"win-x64": { sha256: "a", size: 1, fileName: "w.zip" },
									"linux-x64": { sha256: "b", size: 2, fileName: "l.zip" },
								},
								status: "done",
								createdAt: "2026-08-18T00:00:00.000Z",
								updatedAt: "2026-08-18T00:00:00.000Z",
								clientStates: {},
							},
						],
						total: 1,
						page: 1,
						pageSize: 100,
						totalPages: 1,
					}),
				);
				return;
			}
			response.end(
				JSON.stringify([
					clientInfo({
						clientId: "client-2",
						name: "nas",
						online: false,
						cpuPercent: null,
						memPercent: null,
					}),
					clientInfo(),
				]),
			);
		});
		const { paths, processEnv } = await fixture(port);
		const lines: string[] = [];
		await runClientsCommand("list", [], {
			paths,
			processEnv,
			log: (message) => lines.push(message),
		});
		// 除机器列表外，还会读取当前补更目标用于落后标记
		expect(requests[0]).toEqual({
			url: "/api/clients",
			authorization: "Bearer vcp_test_token",
		});
		expect(requests[1]?.url).toContain("/api/releases?");
		expect(requests[1]?.authorization).toBe("Bearer vcp_test_token");
		expect(lines[0]).toContain("test");
		const summary = lines.join("\n");
		expect(summary).toContain("共 2 台 · 在线 1 · 离线 1");
		expect(summary).toContain("补更目标 1.2.3");
		expect(summary.indexOf("workstation")).toBeLessThan(summary.indexOf("nas"));
		expect(summary).toContain("online");
		expect(summary).toContain("offline");
		expect(summary).toContain("-");
		expect(summary).not.toContain("vcp_test_token");
	});

	it("标出落后于补更目标的机器", async () => {
		const { port } = await listen((request, response) => {
			response.setHeader("content-type", "application/json");
			if (request.url?.startsWith("/api/releases?")) {
				response.end(
					JSON.stringify({
						data: [
							{
								version: "1.2.3",
								archives: {
									"win-x64": { sha256: "a", size: 1, fileName: "w.zip" },
									"linux-x64": { sha256: "b", size: 2, fileName: "l.zip" },
								},
								status: "done",
								createdAt: "2026-08-18T00:00:00.000Z",
								updatedAt: "2026-08-18T00:00:00.000Z",
								clientStates: {},
							},
						],
						total: 1,
						page: 1,
						pageSize: 100,
						totalPages: 1,
					}),
				);
				return;
			}
			response.end(
				JSON.stringify([
					clientInfo({ clientId: "c-old", name: "old-box", clientVersion: "1.0.0" }),
					clientInfo({ clientId: "c-new", name: "new-box", clientVersion: "1.2.3" }),
				]),
			);
		});
		const { paths, processEnv } = await fixture(port);
		const lines: string[] = [];
		await runClientsCommand("list", [], {
			paths,
			processEnv,
			log: (message) => lines.push(message),
		});
		const summary = lines.join("\n");
		const oldLine = summary.split("\n").find((line) => line.includes("old-box"));
		const newLine = summary.split("\n").find((line) => line.includes("new-box"));
		expect(oldLine).toContain("yes");
		expect(newLine).toContain("no");
	});

	it("没有补更目标时标记为不可判定而不是误报落后", async () => {
		const { port } = await listen((request, response) => {
			response.setHeader("content-type", "application/json");
			if (request.url?.startsWith("/api/releases?")) {
				response.end(
					JSON.stringify({
						data: [],
						total: 0,
						page: 1,
						pageSize: 100,
						totalPages: 0,
					}),
				);
				return;
			}
			response.end(JSON.stringify([clientInfo({ clientVersion: "1.0.0" })]));
		});
		const { paths, processEnv } = await fixture(port);
		const lines: string[] = [];
		await runClientsCommand("list", [], {
			paths,
			processEnv,
			log: (message) => lines.push(message),
		});
		const summary = lines.join("\n");
		expect(summary).toContain("当前无补更目标");
		const row = summary.split("\n").find((line) => line.includes("workstation"));
		expect(row).not.toContain("yes");
	});

	it("--json 输出原始 ClientInfo 数组", async () => {
		const clients = [
			clientInfo({
				annotations: {
					publicAddress: {
						v4: ["1.2.3.4"],
						v6: [],
						host: null,
					},
					notes: "动态 IP",
					updatedAt: "2026-10-18T02:00:00.000Z",
				},
			}),
		];
		const { port } = await listen((_request, response) => {
			response.setHeader("content-type", "application/json");
			response.end(JSON.stringify(clients));
		});
		const { paths, processEnv } = await fixture(port);
		const lines: string[] = [];
		await runClientsCommand("list", ["--json"], {
			paths,
			processEnv,
			log: (message) => lines.push(message),
		});
		const parsed = JSON.parse(lines.join("\n")) as ClientInfo[];
		expect(parsed).toEqual(clients);
	});

	it("表格展示操作者注解的公网摘要", async () => {
		const { port } = await listen((request, response) => {
			response.setHeader("content-type", "application/json");
			if (request.url?.startsWith("/api/releases?")) {
				response.end(
					JSON.stringify({
						data: [],
						total: 0,
						page: 1,
						pageSize: 100,
						totalPages: 0,
					}),
				);
				return;
			}
			response.end(
				JSON.stringify([
					clientInfo({
						clientId: "c1",
						name: "nas",
						annotations: {
							publicAddress: {
								v4: ["1.2.3.4"],
								v6: [],
								host: "nas.example.com",
							},
							notes: "动态 IP",
							updatedAt: "2026-10-18T02:00:00.000Z",
						},
					}),
					clientInfo({ clientId: "c2", name: "plain" }),
					clientInfo({
						clientId: "c3",
						name: "none",
						annotations: {
							publicAddress: { v4: [], v6: [], host: null },
							notes: null,
							updatedAt: "2026-10-18T02:00:00.000Z",
						},
					}),
					clientInfo({
						clientId: "c4",
						name: "unknown",
						annotations: {
							publicAddress: null,
							notes: "待确认",
							updatedAt: "2026-10-18T02:00:00.000Z",
						},
					}),
				]),
			);
		});
		const { paths, processEnv } = await fixture(port);
		const lines: string[] = [];
		await runClientsCommand("list", [], {
			paths,
			processEnv,
			log: (message) => lines.push(message),
		});
		const summary = lines.join("\n");
		expect(summary).toContain("1.2.3.4,nas.example.com");
		expect(summary).toContain("未补充");
		expect(summary).toContain("无公网");
		expect(summary).toContain("未声明");
	});

	it("空列表给出明确提示", async () => {
		const { port } = await listen((_request, response) => {
			response.setHeader("content-type", "application/json");
			response.end(JSON.stringify([]));
		});
		const { paths, processEnv } = await fixture(port);
		const lines: string[] = [];
		await runClientsCommand("list", [], {
			paths,
			processEnv,
			log: (message) => lines.push(message),
		});
		expect(lines.at(-1)).toBe("没有已注册的 Client。");
	});

	it("launchers 盘点全量节点（含离线）并支持 --offline / --attention / --json", async () => {
		const installerConfig = {
			enabled: true,
			updatedAt: null,
			updatedByName: null,
			updatedVia: null,
			serverVersion: "0.28.0",
			serverLauncherVersion: "0.28.0",
			releaseReady: true,
			platforms: {
				"win-x64": { available: true },
				"linux-x64": { available: true },
				"linux-x64-musl": { available: true },
			},
			migration: { compliantCount: 3, needsUpgradeCount: 0, clients: [] },
			launchers: [
				{
					clientId: "c-on-ok",
					name: "alpha",
					os: "linux",
					online: true,
					clientVersion: "0.28.0",
					launcherVersion: "0.28.0",
					launcherFeatures: ["universal-layout", "deps-cache"],
					lastHeartbeatAt: "2026-12-02T00:00:00.000Z",
				},
				{
					clientId: "c-off-old",
					name: "beta-off",
					os: "win32",
					online: false,
					clientVersion: "0.27.2",
					launcherVersion: "0.27.0",
					launcherFeatures: ["universal-layout"],
					lastHeartbeatAt: "2026-12-01T00:00:00.000Z",
				},
				{
					clientId: "c-off-null",
					name: "gamma-off",
					os: "linux",
					online: false,
					clientVersion: "0.26.0",
					launcherVersion: null,
					launcherFeatures: [],
					lastHeartbeatAt: null,
				},
			],
		};
		const { port } = await listen((request, response) => {
			expect(request.url).toBe("/api/client-installer/config");
			response.setHeader("content-type", "application/json");
			response.end(JSON.stringify(installerConfig));
		});
		const { paths, processEnv } = await fixture(port);

		const allLines: string[] = [];
		await runClientsCommand("launchers", [], {
			paths,
			processEnv,
			log: (message) => allLines.push(message),
		});
		const summary = allLines.join("\n");
		expect(summary).toContain("Server: 0.28.0 · Server Launcher: 0.28.0");
		expect(summary).toContain("共 3 台 · 在线 1 · 离线 2 · 已上报 2 · 待关注 2");
		expect(summary).toContain("alpha");
		expect(summary).toContain("beta-off");
		expect(summary).toContain("gamma-off");

		const jsonLines: string[] = [];
		await runClientsCommand("launchers", ["--offline", "--attention", "--json"], {
			paths,
			processEnv,
			log: (message) => jsonLines.push(message),
		});
		const parsed = JSON.parse(jsonLines.join("\n")) as {
			serverVersion: string;
			serverLauncherVersion: string | null;
			launchers: Array<{ clientId: string }>;
		};
		expect(parsed.serverLauncherVersion).toBe("0.28.0");
		expect(parsed.launchers.map((item) => item.clientId)).toEqual([
			"c-off-old",
			"c-off-null",
		]);
	});
});

describe("clients lifecycle commands（ADR-0070）", () => {
	function jsonResponder(
		routes: Array<{ match: (method: string, url: string) => boolean; body: unknown }>,
		requests: string[],
	) {
		return (request: IncomingMessage, response: ServerResponse): void => {
			const method = request.method ?? "GET";
			const url = request.url ?? "";
			requests.push(`${method} ${url}`);
			response.setHeader("content-type", "application/json");
			const route = routes.find((entry) => entry.match(method, url));
			if (!route) {
				response.end(JSON.stringify([]));
				return;
			}
			response.end(JSON.stringify(route.body));
		};
	}

	async function commandContext(port: number) {
		const created = await fixture(port);
		return { paths: created.paths, processEnv: created.processEnv };
	}

	it("list 默认与 --all/--offline/--retired 透传 status 过滤；互斥冲突拒绝", async () => {
		const requests: string[] = [];
		const { port } = await listen(jsonResponder([], requests));
		const { paths, processEnv } = await commandContext(port);
		const logs: string[] = [];

		await runClientsCommand("list", [], { paths, processEnv, log: (m) => logs.push(m) });
		expect(requests).toContain("GET /api/clients");

		await runClientsCommand("list", ["--offline"], { paths, processEnv, log: (m) => logs.push(m) });
		expect(requests).toContain("GET /api/clients?status=offline");

		await runClientsCommand("list", ["--retired"], { paths, processEnv, log: (m) => logs.push(m) });
		expect(requests).toContain("GET /api/clients?status=retired");
		expect(logs.join("\n")).toContain("仅已退役");

		await runClientsCommand("list", ["--all"], { paths, processEnv, log: (m) => logs.push(m) });
		expect(requests).toContain("GET /api/clients?status=all");

		await expect(
			runClientsCommand("list", ["--offline", "--retired"], { paths, processEnv }),
		).rejects.toThrow("Clients 命令");
	});

	it("retire 默认预检不落改；--dry-run 显式预览；--yes --cleanup-resources 执行", async () => {
		const zeroResources = {
			frpMappings: 0,
			activeAgentPlacements: 0,
			activeFeatures: 0,
			gitSshTargets: 0,
			activeJobs: 0,
			activeTerminalSessions: 0,
			tailnetOperations: 0,
		};
		const pool = [clientInfo({ online: false })];
		const routes = [
			{ p: "/api/clients?status=all", b: pool },
			{ p: "/api/clients?status=retired", b: [] },
			{
				p: "/api/clients/client-1/retire-preview",
				b: { clientId: "client-1", canRetire: true, blockedReason: null, resources: zeroResources },
			},
			{
				p: "/api/clients/client-1/retire",
				b: {
					clientId: "client-1",
					retiredName: "workstation",
					retiredAt: "2026-12-05T00:00:00.000Z",
					retiredByName: "tester",
					retireReason: "机器报废",
					cleanup: { mode: "full" },
				},
			},
		];

		const requests: string[] = [];
		const { port } = await listen(
			jsonResponder(
				routes.map((r) => ({
					match: (method: string, url: string) =>
						method === "GET" ? url === r.p || url.startsWith("/api/releases") : url === r.p,
					body: r.b,
				})),
				requests,
			),
		);
		const { paths, processEnv } = await commandContext(port);

		const dryLogs: string[] = [];
		await runClientsCommand("retire", ["workstation", "--dry-run"], {
			paths,
			processEnv,
			log: (m) => dryLogs.push(m),
		});
		expect(dryLogs.join("\n")).toContain("可退役");
		expect(requests.join("\n")).not.toContain("POST /api/clients/client-1/retire\n");
		expect(requests.some((entry) => entry.startsWith("POST "))).toBe(false);

		const unconfirmedLogs: string[] = [];
		await runClientsCommand("retire", ["workstation"], {
			paths,
			processEnv,
			log: (m) => unconfirmedLogs.push(m),
		});
		expect(unconfirmedLogs.join("\n")).toContain("需要 --yes");
		expect(requests.some((entry) => entry.startsWith("POST "))).toBe(false);

		const execLogs: string[] = [];
		await runClientsCommand(
			"retire",
			["workstation", "--yes", "--cleanup-resources", "--reason=机器报废"],
			{ paths, processEnv, log: (m) => execLogs.push(m) },
		);
		expect(requests).toContain("POST /api/clients/client-1/retire");
		expect(execLogs.join("\n")).toContain("已退役 workstation");
	});

	it("restore 调用恢复端点并输出别名策略", async () => {
		const requests: string[] = [];
		const { port } = await listen(
			jsonResponder(
				[
					{ p: "/api/clients?status=all", b: [] },
					{
						p: "/api/clients?status=retired",
						b: [clientInfo({ online: false, retiredAt: "2026-11-01T00:00:00.000Z" })],
					},
					{
						p: "/api/clients/client-1/restore",
						b: { clientId: "client-1", name: "workstation", nameRestored: true },
					},
				].map((r) => ({
					match: (_method: string, url: string) => url === r.p,
					body: r.b,
				})),
				requests,
			),
		);
		const { paths, processEnv } = await commandContext(port);
		const logs: string[] = [];

		await runClientsCommand("restore", ["workstation"], {
			paths,
			processEnv,
			log: (m) => logs.push(m),
		});
		expect(requests).toContain("POST /api/clients/client-1/restore");
		expect(logs.join("\n")).toContain("复用退役前别名");
	});

	it("prune 无 --yes 输出预览；--yes 执行并输出明细", async () => {
		const previewBody = {
			offlineDays: 30,
			totalOfflineActive: 2,
			candidates: [
				{
					clientId: "c2",
					name: "offline-old",
					hostname: "offline-old",
					os: "win32",
					clientVersion: "0.26.5",
					offlineDays: 45,
					lastSeenAt: "2026-10-20T00:00:00.000Z",
					online: false,
					cleanupRequired: false,
					resources: {
						frpMappings: 0,
						activeAgentPlacements: 0,
						activeFeatures: 0,
						gitSshTargets: 0,
						activeJobs: 0,
						activeTerminalSessions: 0,
						tailnetOperations: 0,
					},
				},
			],
		};
		const runBody = {
			offlineDays: 30,
			retired: [{ clientId: "c2", retiredName: "offline-old" }],
			skipped: [],
			failed: [],
		};
		const paths = { preview: "/api/clients/prune/preview", run: "/api/clients/prune/run" };
		const requests: string[] = [];
		const { port } = await listen(
			jsonResponder(
				[
					{ p: paths.preview, b: previewBody },
					{ p: paths.run, b: runBody },
				].map((r) => ({
					match: (_method: string, url: string) => url === r.p,
					body: r.b,
				})),
				requests,
			),
		);
		const { paths: cfgPaths, processEnv } = await commandContext(port);

		const previewLogs: string[] = [];
		await runClientsCommand("prune", ["--offline-days=30"], {
			paths: cfgPaths,
			processEnv,
			log: (m) => previewLogs.push(m),
		});
		expect(previewLogs.join("\n")).toContain("候选 1 台");
		expect(previewLogs.join("\n")).toContain("需要 --yes");
		expect(requests.some((entry) => entry.startsWith("POST /api/clients/prune/run"))).toBe(false);

		const runLogs: string[] = [];
		await runClientsCommand(
			"prune",
			["--offline-days=30", "--yes", "--cleanup-resources"],
			{ paths: cfgPaths, processEnv, log: (m) => runLogs.push(m) },
		);
		expect(requests).toContain("POST /api/clients/prune/run");
		expect(runLogs.join("\n")).toContain("批量清理完成：退役 1");

		await expect(
			runClientsCommand("prune", ["--offline-days=0"], { paths: cfgPaths, processEnv }),
		).rejects.toThrow("取值范围");
	});

	it("purge 无 --yes 只提示；--yes 执行 DELETE", async () => {
		const routes = [
			{ p: "/api/clients?status=all", b: [] },
			{
				p: "/api/clients?status=retired",
				b: [clientInfo({ online: false, retiredAt: "2026-11-01T00:00:00.000Z" })],
			},
			{ p: "/api/clients/client-1", b: { clientId: "client-1", removed: true } },
		].map((r) => ({
			match: (method: string, url: string) =>
				url === r.p && (r.p.endsWith("/client-1") ? method === "DELETE" : method === "GET"),
			body: r.b,
		}));

		const requests: string[] = [];
		const { port } = await listen(jsonResponder(routes, requests));
		const { paths, processEnv } = await commandContext(port);

		const noticeLogs: string[] = [];
		await runClientsCommand("purge", ["client-1"], {
			paths,
			processEnv,
			log: (m) => noticeLogs.push(m),
		});
		expect(noticeLogs.join("\n")).toContain("需要 --yes");
		expect(requests.some((entry) => entry.startsWith("DELETE "))).toBe(false);

		const execLogs: string[] = [];
		await runClientsCommand("purge", ["client-1", "--yes"], {
			paths,
			processEnv,
			log: (m) => execLogs.push(m),
		});
		expect(requests).toContain("DELETE /api/clients/client-1");
		expect(execLogs.join("\n")).toContain("已物理清除");
	});
});
