import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { JobStatus, type ActorContext } from "@vcpdeck/shared";
import { McpBuiltinProvider } from "./mcp-builtin-provider.js";
import { McpModule } from "./mcp.module.js";
import { compactToolSchema, normalizeExposedToolName } from "./mcp-schema-compactor.js";

const ACTOR: ActorContext = {
	identityId: "id-1",
	displayName: "tester",
	isAdmin: true,
	credentialId: "cred-1",
	sessionId: null,
	source: "cli",
	requestId: "req-1",
};

function createProviderFixture(projectForge?: unknown, vcpBridge?: unknown) {
	const clients = {
		listAll: vi.fn(async () => [
			{
				clientId: "c1",
				name: "alpha",
				hostname: "ALPHA",
				os: "linux 6.8",
				cpuModel: "CPU",
				totalMemMB: 8192,
				clientVersion: "0.28.0",
				launcherVersion: "0.28.0",
				launcherFeatures: ["universal-layout", "deps-cache"],
				capabilities: ["exec", "file.read", "file.write", "frp", "tailnet.manage"],
				capabilityDetails: {},
				online: true,
				cpuPercent: 1,
				memPercent: 20,
				disks: [],
				lastHeartbeatAt: "2026-12-02T00:00:00.000Z",
				tailnet: { ipv4: ["100.64.0.1"] },
				annotations: null,
			},
		]),
		listOnline: vi.fn(async () => []),
		listAllIncludingRetired: vi.fn(async () => []),
		listByStatus: vi.fn(async () => []),
		previewRetire: vi.fn(async () => ({
			clientId: "c1",
			canRetire: true,
			blockedReason: null,
			resources: {
				frpMappings: 0,
				activeAgentPlacements: 0,
				activeFeatures: 0,
				gitSshTargets: 0,
				activeJobs: 0,
				activeTerminalSessions: 0,
				tailnetOperations: 0,
			},
		})),
		retire: vi.fn(async (clientId: string, input: unknown, operator: unknown) => ({
			clientId,
			retiredName: "alpha",
			retiredAt: "2026-12-05T00:00:00.000Z",
			cleanup: { mode: "skipped" },
			_retiredWith: input,
			_by: operator,
		})),
		restore: vi.fn(async (clientId: string) => ({ clientId, name: "alpha", nameRestored: true })),
		previewPrune: vi.fn(async (offlineDays: number) => ({
			offlineDays,
			totalOfflineActive: 1,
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
		})),
		runPrune: vi.fn(async (input: unknown, operator: unknown) => ({
			offlineDays: 30,
			retired: [{ clientId: "c2", retiredName: "offline-old" }],
			skipped: [],
			failed: [],
			_input: input,
			_by: operator,
		})),
		purge: vi.fn(async (clientId: string) => ({ clientId, removed: true })),
	};
	const features = {
		list: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
		get: vi.fn(async (id: string) => ({ id, slug: "demo" })),
		create: vi.fn(async (input: unknown) => ({ id: "ft_1", ...(input as object) })),
		update: vi.fn(async (id: string, patch: unknown) => ({ id, ...(patch as object) })),
		reportVerification: vi.fn(async (id: string, report: unknown) => ({
			id,
			status: (report as { ok: boolean }).ok ? "active" : "draft",
		})),
	};
	const jobs = {
		create: vi.fn(async (input: { clientId: string; type: string }) => ({
			result: { jobId: "job-1", status: "pending", clientId: input.clientId, type: input.type },
			dispatch: { jobId: "job-1", clientId: input.clientId, type: input.type },
		})),
		findById: vi.fn(async () => ({
			jobId: "job-1",
			clientId: "c1",
			type: "file.export",
			status: JobStatus.DONE,
			result: { fileId: "file-9", key: "k9", size: 12, sha256: "abc" },
		})),
		list: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
		readJobOutput: vi.fn(async () => "line1\nline2"),
		cancel: vi.fn(async () => ({ jobId: "job-1", status: "cancelled", needsDispatch: false })),
	};
	const jobLogs = {
		list: vi.fn(async () => ({ data: [], nextSeq: 0 })),
	};
	const gateway = {
		sendDispatch: vi.fn(),
		sendCancel: vi.fn(),
	};
	const frp = {
		listMappings: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
		getMapping: vi.fn(async (id: string) => ({ id, name: "web", status: "active" })),
		createMapping: vi.fn(async () => ({
			mapping: { id: "m1", name: "web" },
			dispatch: { jobId: "j-frp", clientId: "c1" },
		})),
		deleteMapping: vi.fn(async () => ({
			mapping: { id: "m1", status: "deleting" },
			dispatch: { jobId: "j-del", clientId: "c1" },
		})),
	};
	const tasks = {
		listTasks: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
	};
	const clientInstaller = {
		getConfig: vi.fn(async () => ({
			enabled: true,
			updatedAt: null,
			updatedByName: null,
			updatedVia: null,
			serverVersion: "0.28.0",
			serverLauncherVersion: "0.28.0",
			releaseReady: true,
			platforms: {},
			migration: { compliantCount: 2, needsUpgradeCount: 0, clients: [] },
			launchers: [
				{
					clientId: "c1",
					name: "alpha",
					os: "linux",
					online: true,
					clientVersion: "0.28.0",
					launcherVersion: "0.28.0",
					launcherFeatures: ["universal-layout", "deps-cache"],
					lastHeartbeatAt: "2026-12-02T00:00:00.000Z",
				},
				{
					clientId: "c2",
					name: "offline-old",
					os: "win32",
					online: false,
					clientVersion: "0.26.5",
					launcherVersion: null,
					launcherFeatures: [],
					lastHeartbeatAt: "2026-11-30T00:00:00.000Z",
				},
			],
		})),
	};
	const frpInstances = {
		list: vi.fn(async () => ({
			data: [
				{
					id: "inst-1",
					name: "prod-frp",
					serverAddr: "frp.example.com",
					serverPort: 7000,
					authToken: "SUPER_SECRET_TOKEN",
					dashboardScheme: "http",
					dashboardHost: "127.0.0.1",
					dashboardPort: 7500,
					dashboardUser: "admin",
					dashboardPassword: "SUPER_SECRET_PASSWORD",
					portRangeStart: 20000,
					portRangeEnd: 29999,
					isDefault: true,
					createdAt: "2026-01-01T00:00:00.000Z",
					updatedAt: "2026-01-01T00:00:00.000Z",
				},
			],
			total: 1,
			page: 1,
			pageSize: 20,
			totalPages: 1,
		})),
	};
	const storage = {
		getBackendConfig: vi.fn(async () => ({ kind: "alibaba", updatedAt: null })),
	};
	const storageShares = {
		create: vi.fn(async ({ fileId }: { fileId: string }) => ({
			id: "share-1",
			fileId,
			sharePath: "/api/public/storage-shares/tok",
			status: "active",
		})),
		list: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
		revoke: vi.fn(async (id: string) => ({ id, status: "revoked" })),
	};
	const releases = {
		list: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
		findByVersion: vi.fn(async (version: string) => ({
			version,
			scope: "server-only",
			status: "done",
			clientStates: {},
		})),
	};
	const releaseOrchestrator = {
		retryClient: vi.fn(async (version: string, clientId: string) => ({
			version,
			clientId,
		})),
	};
	const tailnetKeys = {
		listKeys: vi.fn(async () => ({ data: [{ id: "k1", name: "k" }], total: 1, page: 1, pageSize: 20, totalPages: 1 })),
	};
	const tailnet = {
		getStatus: vi.fn(async (clientId: string) => ({ clientId, installed: true, state: "running" })),
	};
	const terminals = {
		listShells: vi.fn(async () => [{ id: "bash", label: "Bash", kind: "bash", isDefault: true }]),
		listSessions: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
		createSession: vi.fn(async (clientId: string, req: { shellId: string }) => ({
			sessionId: "ts_1",
			clientId,
			shellId: req.shellId,
			status: "detached",
		})),
		closeSession: vi.fn(async (_cid: string, sessionId: string) => ({
			sessionId,
			status: "closed",
		})),
	};
	const agents = {
		list: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
		create: vi.fn(async (input: unknown) => ({ id: "ag-1", ...(input as object) })),
	};
	const taskAudit = {
		list: vi.fn(async () => ({ data: [], nextSeq: 0 })),
	};
	const a2a = {
		rpc: vi.fn(async (req: { id: unknown; method: string }) => ({
			jsonrpc: "2.0",
			id: req.id,
			result: { id: "task-1", status: { state: "submitted" } },
		})),
	};
	const prisma = {
		mcpProfile: {
			findMany: vi.fn(async () => []),
			count: vi.fn(async () => 0),
		},
		mcpAuditLog: {
			findMany: vi.fn(async () => []),
			count: vi.fn(async () => 0),
		},
	};

	const provider = new McpBuiltinProvider(
		clients as any,
		features as any,
		jobs as any,
		jobLogs as any,
		gateway as any,
		frp as any,
		tasks as any,
		clientInstaller as any,
		frpInstances as any,
		storage as any,
		storageShares as any,
		releases as any,
		releaseOrchestrator as any,
		tailnetKeys as any,
		tailnet as any,
		terminals as any,
		agents as any,
		taskAudit as any,
		a2a as any,
		prisma as any,
		projectForge as any,
		vcpBridge as any,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		{
			getStats: vi.fn().mockResolvedValue({ activeBackend: "local", combinedBytes: 0 }),
			listFiles: vi.fn().mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 0 }),
			uploadFile: vi.fn().mockResolvedValue({ item: { id: "file-new" }, duplicateOf: [] }),
			updateFile: vi.fn().mockResolvedValue({ id: "file-1", pinned: true }),
			deleteFile: vi.fn().mockResolvedValue({ id: "file-1", deleted: true, invalidatedShares: 0 }),
			previewGc: vi.fn().mockResolvedValue({ activeBackend: "local", expiredFiles: [] }),
			runGc: vi.fn().mockResolvedValue({ activeBackend: "local", cleanedExpiredCount: 0 }),
		} as any,
	);

	return {
		provider,
		mocks: {
			clients,
			features,
			jobs,
			gateway,
			frp,
			clientInstaller,
			frpInstances,
			storage,
			storageShares,
			releases,
			releaseOrchestrator,
			tailnetKeys,
			tailnet,
			terminals,
			agents,
			taskAudit,
			a2a,
			prisma,
		},
	};
}

describe("McpBuiltinProvider", () => {
	it("registers 107 unique control-plane tools within schema and 64-char naming bounds", () => {
		const { provider } = createProviderFixture();
		const tools = provider.listTools();
		expect(tools).toHaveLength(107);
		const seen = new Set<string>();
		for (const tool of tools) {
			expect(seen.has(tool.rawName)).toBe(false);
			seen.add(tool.rawName);
			expect(tool.riskLevel === "read" || tool.riskLevel === "write").toBe(true);
			const exposed = normalizeExposedToolName("vcpdeck", tool.rawName);
			expect(exposed).toBe(`vcpdeck__${tool.rawName}`);
			expect(exposed.length).toBeLessThanOrEqual(64);
			const compacted = compactToolSchema(tool.description, tool.inputSchema);
			expect(compacted.summary.length).toBeGreaterThan(0);
		}
	});

	it("McpModule imports export every constructor dependency required by McpBuiltinProvider", () => {
		const importedModules = (Reflect.getMetadata("imports", McpModule) as unknown[]) ?? [];
		const exportedTokens = new Set<unknown>();
		for (const mod of importedModules) {
			const exportsList = (Reflect.getMetadata("exports", mod as object) as unknown[]) ?? [];
			for (const token of exportsList) exportedTokens.add(token);
		}
		const paramTypes = (Reflect.getMetadata("design:paramtypes", McpBuiltinProvider) as unknown[]) ?? [];
		for (const token of paramTypes) {
			expect(exportedTokens.has(token)).toBe(true);
		}
	});

	it("supports list_machines with launcherVersion and list_client_launchers offline/attention filters", async () => {
		const { provider } = createProviderFixture();

		const machinesRes = await provider.callTool("list_machines", {}, ACTOR);
		const machines = JSON.parse(machinesRes.content[0]!.text!) as Array<Record<string, unknown>>;
		expect(machines[0]?.launcherVersion).toBe("0.28.0");
		expect(machines[0]?.launcherFeatures).toEqual(["universal-layout", "deps-cache"]);

		const launchersRes = await provider.callTool(
			"list_client_launchers",
			{ offlineOnly: true, attentionOnly: true },
			ACTOR,
		);
		const launchers = JSON.parse(launchersRes.content[0]!.text!) as {
			serverLauncherVersion: string | null;
			attentionCount: number;
			launchers: Array<{ clientId: string }>;
		};
		expect(launchers.serverLauncherVersion).toBe("0.28.0");
		expect(launchers.attentionCount).toBe(1);
		expect(launchers.launchers.map((x) => x.clientId)).toEqual(["c2"]);
	});

	it("strips credentials from list_frp_instances and validates read_file_range mutual exclusion", async () => {
		const { provider } = createProviderFixture();

		const frpRes = await provider.callTool("list_frp_instances", {}, ACTOR);
		const rawText = frpRes.content[0]!.text!;
		expect(rawText).not.toContain("SUPER_SECRET_TOKEN");
		expect(rawText).not.toContain("SUPER_SECRET_PASSWORD");
		expect(rawText).not.toContain("dashboardUser");

		const errRes = await provider.callTool(
			"read_file_range",
			{ client: "alpha", rootDir: "/", path: "a.log", offset: 0, fromEnd: true },
			ACTOR,
		);
		expect(errRes.isError).toBe(true);
		expect(errRes.content[0]!.text).toContain("offset 与 fromEnd 不能同时使用");
	});

	it("list_machines includeRetired 投影退役字段", async () => {
		const { provider, mocks } = createProviderFixture();
		const clients = mocks.clients as unknown as {
			listAllIncludingRetired: ReturnType<typeof vi.fn>;
		};
		clients.listAllIncludingRetired.mockResolvedValueOnce([
			{
				clientId: "c-ret",
				name: "ghost",
				hostname: "ghost",
				os: "win32",
				cpuModel: "CPU",
				totalMemMB: 8192,
				clientVersion: "0.20.0",
				capabilities: [],
				capabilityDetails: {},
				online: false,
				cpuPercent: null,
				memPercent: null,
				disks: [],
				lastHeartbeatAt: null,
				retiredAt: "2026-12-01T00:00:00.000Z",
				retiredName: "ghost",
				retiredByName: "op",
				retireReason: "机器报废",
			},
		]);

		const res = await provider.callTool("list_machines", { includeRetired: true }, ACTOR);
		const machines = JSON.parse(res.content[0]!.text!) as Array<Record<string, unknown>>;
		expect(clients.listAllIncludingRetired).toHaveBeenCalled();
		expect(machines[0]?.retiredAt).toBe("2026-12-01T00:00:00.000Z");
		expect(machines[0]?.retireReason).toBe("机器报废");

		await provider.callTool("list_machines", {}, ACTOR);
		expect(clients.listAllIncludingRetired).toHaveBeenCalledTimes(1);
	});

	it("retire_machine 透传输入与操作者；restore/preview 直通", async () => {
		const { provider, mocks } = createProviderFixture();
		const clients = mocks.clients as unknown as {
			retire: ReturnType<typeof vi.fn>;
			restore: ReturnType<typeof vi.fn>;
			previewRetire: ReturnType<typeof vi.fn>;
		};

		const retireRes = await provider.callTool(
			"retire_machine",
			{ client: "alpha", cleanupResources: true, reason: "机器报废" },
			ACTOR,
		);
		expect(retireRes.isError).toBeUndefined();
		expect(clients.retire).toHaveBeenCalledWith(
			"c1",
			{ cleanupResources: true, reason: "机器报废" },
			{ displayName: "tester" },
		);

		const restoreRes = await provider.callTool("restore_machine", { client: "alpha" }, ACTOR);
		expect(restoreRes.isError).toBeUndefined();
		expect(clients.restore).toHaveBeenCalledWith("c1");

		const previewRes = await provider.callTool("preview_retire_machine", { client: "alpha" }, ACTOR);
		expect(previewRes.isError).toBeUndefined();
		expect(clients.previewRetire).toHaveBeenCalledWith("c1");
	});

	it("prune_offline_machines 默认 dryRun 仅预览；显式 dryRun=false 才执行", async () => {
		const { provider, mocks } = createProviderFixture();
		const clients = mocks.clients as unknown as {
			previewPrune: ReturnType<typeof vi.fn>;
			runPrune: ReturnType<typeof vi.fn>;
		};

		const previewRes = await provider.callTool("prune_offline_machines", { offlineDays: 30 }, ACTOR);
		expect(previewRes.isError).toBeUndefined();
		expect(clients.previewPrune).toHaveBeenCalledWith(30);
		expect(clients.runPrune).not.toHaveBeenCalled();

		const runRes = await provider.callTool(
			"prune_offline_machines",
			{ offlineDays: 30, dryRun: false, cleanupResources: true },
			ACTOR,
		);
		expect(runRes.isError).toBeUndefined();
		expect(clients.runPrune).toHaveBeenCalledWith(
			{ offlineDays: 30, cleanupResources: true },
			{ displayName: "tester" },
		);
	});

	it("purge_retired_machine 直通物理清除", async () => {
		const { provider, mocks } = createProviderFixture();
		const clients = mocks.clients as unknown as { purge: ReturnType<typeof vi.fn> };
		const res = await provider.callTool("purge_retired_machine", { client: "alpha" }, ACTOR);
		expect(res.isError).toBeUndefined();
		expect(clients.purge).toHaveBeenCalledWith("c1");
	});

	it("supports share_file export flow, auto default shell in create_terminal, and A2A send_task", async () => {
		const { provider, mocks } = createProviderFixture();

		const shareRes = await provider.callTool(
			"share_file",
			{
				client: "alpha",
				rootDir: "/",
				path: "logs/out.zip",
				baseUrl: "https://deck.example.com",
			},
			ACTOR,
		);
		expect(shareRes.isError).toBeUndefined();
		const shared = JSON.parse(shareRes.content[0]!.text!) as { shareUrl: string; fileId: string };
		expect(shared.fileId).toBe("file-9");
		expect(shared.shareUrl).toBe("https://deck.example.com/api/public/storage-shares/tok");

		const termRes = await provider.callTool("create_terminal", { client: "alpha" }, ACTOR);
		expect(termRes.isError).toBeUndefined();
		expect(mocks.terminals.createSession).toHaveBeenCalledWith(
			"c1",
			{ shellId: "bash", cols: 120, rows: 36 },
			ACTOR,
		);

		const taskRes = await provider.callTool(
			"send_task",
			{ agentId: "codex", intent: "inspect", message: "hello" },
			ACTOR,
		);
		expect(taskRes.isError).toBeUndefined();
		expect(mocks.a2a.rpc).toHaveBeenCalledWith(
			expect.objectContaining({ method: "SendMessage" }),
			ACTOR,
		);
	});

	it("supports admin-only gateway auto-config tools via bindAdminOps", async () => {
		const { provider } = createProviderFixture();
		const importMock = vi.fn(async () => ({
			total: 1,
			profileSlug: "default",
			items: [{ slug: "github", action: "created" }],
		}));
		const listMock = vi.fn(async () => ({
			data: [],
			total: 0,
			page: 1,
			pageSize: 20,
			totalPages: 1,
		}));
		provider.bindAdminOps({
			listUpstreams: listMock,
			findUpstreamByIdOrSlug: vi.fn(),
			syncUpstream: vi.fn(),
			deleteUpstream: vi.fn(),
			bindUpstreamToProfile: vi.fn(),
			importStdioServers: importMock as any,
			upsertUpstream: vi.fn() as any,
		});

		const listRes = await provider.callTool("list_mcp_upstreams", {}, { ...ACTOR, isAdmin: false });
		expect(listRes.isError).toBeUndefined();
		expect(listMock).toHaveBeenCalledWith(1, 20);

		const deniedRes = await provider.callTool(
			"import_mcp_servers",
			{ configJson: { mcpServers: { github: { command: "npx", args: [] } } } },
			{ ...ACTOR, isAdmin: false },
		);
		expect(deniedRes.isError).toBe(true);
		expect(deniedRes.content[0]!.text).toContain("仅管理员");
		expect(importMock).not.toHaveBeenCalled();

		const okRes = await provider.callTool(
			"import_mcp_servers",
			{ configJson: { mcpServers: { github: { command: "npx", args: [] } } } },
			ACTOR,
		);
		expect(okRes.isError).toBeUndefined();
		expect(importMock).toHaveBeenCalledTimes(1);
	});

	it("routes distributed ProjectForge builtin tools to ProjectForgeService", async () => {
		const projectForge = {
			listClients: vi.fn(async () => [
				{ clientId: "c1", name: "alpha", online: true, projectCount: 1 },
			]),
			listProjects: vi.fn(async () => ({
				data: [{ clientId: "c1", projectId: "p1", name: "demo" }],
				total: 1,
				page: 1,
				pageSize: 20,
				totalPages: 1,
			})),
			invoke: vi.fn(async (_clientId: string, input: unknown) => ({
				ok: true,
				input,
			})),
		};
		const { provider } = createProviderFixture(projectForge);

		const listRes = await provider.callTool("pf_projects", {}, ACTOR);
		expect(listRes.isError).toBeUndefined();
		expect(projectForge.listProjects).toHaveBeenCalledTimes(1);

		const editRes = await provider.callTool(
			"pf_edit",
			{
				client: "alpha",
				command: "EditCode",
				params: { projectId: "p1", path: "src/a.ts", reason: "fix" },
			},
			ACTOR,
		);
		expect(editRes.isError).toBeUndefined();
		expect(projectForge.invoke).toHaveBeenCalledWith(
			"c1",
			{
				command: "EditCode",
				params: { projectId: "p1", path: "src/a.ts", reason: "fix" },
			},
			ACTOR,
		);
	});

	it("routes VcpBridge builtin tools (agents/memory/diary/onering) to VcpBridgeService", async () => {
		const vcpBridge = {
			listAgents: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 100, totalPages: 1 })),
			getAgent: vi.fn(async (idOrName: string) => ({ id: "vcp_ag_1", name: idOrName, personaText: "persona" })),
			searchMemory: vi.fn(async (input: unknown) => ({ ok: true, input })),
			writeDiary: vi.fn(async (input: unknown) => ({ ok: true, input })),
			readOneRing: vi.fn(async (input: unknown) => ({ ok: true, input })),
			recordOneRing: vi.fn(async (input: unknown) => ({ ok: true, input })),
		};
		const { provider } = createProviderFixture(undefined, vcpBridge);

		const agentRes = await provider.callTool(
			"vcp_agents",
			{ agentName: "Kerr" },
			ACTOR,
		);
		expect(agentRes.isError).toBeUndefined();
		expect(vcpBridge.getAgent).toHaveBeenCalledWith("Kerr", ACTOR);

		const searchRes = await provider.callTool(
			"vcp_memory_search",
			{ agentName: "Kerr", query: "ProjectForge" },
			ACTOR,
		);
		expect(searchRes.isError).toBeUndefined();
		expect(vcpBridge.searchMemory).toHaveBeenCalledWith(
			{ agentName: "Kerr", query: "ProjectForge" },
			ACTOR,
		);

		const ringRes = await provider.callTool(
			"vcp_onering_read",
			{ agentName: "Kerr", limit: 5 },
			ACTOR,
		);
		expect(ringRes.isError).toBeUndefined();
		expect(vcpBridge.readOneRing).toHaveBeenCalledWith(
			{ agentName: "Kerr", limit: 5 },
			ACTOR,
		);
	});

	it("支持 self_client 与 client=self/@local 解析请求级 localClientId（未声明 Fail-Closed）", async () => {
		const { provider } = createProviderFixture();

		const unboundRes = await provider.callTool("self_client", {}, ACTOR);
		expect(unboundRes.isError).toBeUndefined();
		expect(JSON.parse(unboundRes.content[0]!.text)).toMatchObject({
			bound: false,
			status: "unbound",
		});

		const missingAlias = await provider.callTool(
			"get_machine",
			{ client: "self" },
			ACTOR,
		);
		expect(missingAlias.isError).toBe(true);
		expect(missingAlias.content[0]!.text).toContain("未声明本机 Client");

		const boundRes = await provider.callTool(
			"self_client",
			{},
			ACTOR,
			undefined,
			"c1",
		);
		expect(boundRes.isError).toBeUndefined();
		expect(JSON.parse(boundRes.content[0]!.text)).toMatchObject({
			bound: true,
			status: "resolved",
			client: { clientId: "c1", name: "alpha" },
		});

		const viaSelf = await provider.callTool(
			"get_machine",
			{ client: "@local" },
			ACTOR,
			undefined,
			"c1",
		);
		expect(viaSelf.isError).toBeUndefined();
		expect(JSON.parse(viaSelf.content[0]!.text)).toMatchObject({
			clientId: "c1",
			name: "alpha",
		});
	});

	it("exposes storage resource management tools and invokes StorageResourceService", async () => {
		const { provider } = createProviderFixture();
		const stats = await provider.callTool("storage_stats", {}, ACTOR);
		expect(stats.isError).toBeUndefined();
		expect(JSON.parse(stats.content[0]!.text)).toMatchObject({
			activeBackend: "local",
		});

		const upload = await provider.callTool(
			"storage_upload_content",
			{
				filename: "hello.txt",
				content: "hi",
				namespace: "agent",
				createShare: true,
			},
			ACTOR,
		);
		expect(upload.isError).toBeUndefined();
		expect(JSON.parse(upload.content[0]!.text)).toMatchObject({
			item: { id: "file-new" },
			share: { id: "share-1" },
		});

		const gc = await provider.callTool("storage_gc", { mode: "preview" }, ACTOR);
		expect(gc.isError).toBeUndefined();
	});
});
