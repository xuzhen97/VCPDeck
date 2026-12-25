import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import {
	openRulesDatabase,
	saveHoronCredentials,
	saveSettings,
} from "@vcpdeck/studio-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createDshStudioApiHandler,
	createDshStudioPlugin,
	type DshAgentLike,
	type DshContextLike,
	type DshToolDefinition,
} from "../src/index.js";

function createMockDshContext() {
	const tools = new Map<string, DshToolDefinition>();
	const listeners = new Map<string, Array<(...args: any[]) => any>>();
	let registeredProviderFactory: (() => any) | null = null;
	let httpRoute: { path: string; handler: any } | null = null;
	const restrictedBySession = new Map<string, string[]>();

	const ctx: DshContextLike = {
		tools: {
			register(def) {
				tools.set(def.name, def);
				return () => {
					if (tools.get(def.name) === def) tools.delete(def.name);
				};
			},
			restrict(policy) {
				restrictedBySession.set("global", policy.deny ?? []);
				return () => restrictedBySession.delete("global");
			},
		},
		skills: {
			registerProvider(factory) {
				registeredProviderFactory = factory;
				return () => {
					registeredProviderFactory = null;
				};
			},
		},
		webServer: {
			register(route) {
				httpRoute = route;
				return () => {
					httpRoute = null;
				};
			},
		},
		logger: {
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
		},
		on(event, fn, opts) {
			const arr = listeners.get(event) ?? [];
			if (opts?.prepend) arr.unshift(fn);
			else arr.push(fn);
			listeners.set(event, arr);
			return () => {
				const cur = listeners.get(event);
				if (!cur) return;
				const idx = cur.indexOf(fn);
				if (idx >= 0) cur.splice(idx, 1);
			};
		},
		effect(fn) {
			const clean = fn();
			return () => {
				if (typeof clean === "function") clean();
			};
		},
		inject(deps, fn) {
			if (deps.includes("webServer") || deps.includes("settings")) {
				fn(ctx);
			}
		},
	};

	const emitAsync = async (event: string, ...args: any[]) => {
		const list = listeners.get(event) ?? [];
		for (const fn of list) {
			await fn(...args);
		}
	};

	const runMiddleware = async (
		event: string,
		args: any[],
		terminal: () => Promise<any>,
	) => {
		const list = listeners.get(event) ?? [];
		const dispatch = (i: number): Promise<any> => {
			if (i >= list.length) return terminal();
			return Promise.resolve(list[i](...args, () => dispatch(i + 1)));
		};
		return dispatch(0);
	};

	return {
		ctx,
		tools,
		getProvider: () => registeredProviderFactory?.() ?? null,
		getHttpRoute: () => httpRoute,
		emitAsync,
		runMiddleware,
	};
}

function createMockGatewayFetch() {
	return vi.fn(async (_input: any, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body || "{}")) as {
			id?: number;
			method?: string;
			params?: Record<string, unknown>;
		};
		if (body.method === "initialize") {
			return new Response(
				JSON.stringify({
					jsonrpc: "2.0",
					id: body.id,
					result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } },
				}),
				{
					status: 200,
					headers: {
						"Content-Type": "application/json",
						"Mcp-Session-Id": "dsh-gw-1",
					},
				},
			);
		}
		if (body.method === "tools/list") {
			return new Response(
				JSON.stringify({
					jsonrpc: "2.0",
					id: body.id,
					result: {
						tools: [
							{
								name: "mcp_list_catalog",
								description: "catalog",
								inputSchema: { type: "object", properties: {} },
							},
							{
								name: "mcp_call_tool",
								description: "call",
								inputSchema: { type: "object", properties: {} },
							},
						],
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}
		if (body.method === "tools/call") {
			return new Response(
				JSON.stringify({
					jsonrpc: "2.0",
					id: body.id,
					result: {
						content: [
							{
								type: "text",
								text: JSON.stringify({
									called: body.params?.name,
									args: body.params?.arguments,
								}),
							},
						],
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}
		return new Response(
			JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	}) as unknown as typeof fetch;
}

function createMockPfFetch() {
	return vi.fn(async (input: any) => {
		const url = String(input);
		if (url.endsWith("/health")) {
			return new Response(
				JSON.stringify({ ok: true, data: { status: "ok", port: 28765 } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}
		return new Response(
			JSON.stringify({ ok: true, data: { result: "ok" } }),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	}) as unknown as typeof fetch;
}

async function invokeHttp(
	handler: ReturnType<typeof createDshStudioApiHandler>,
	method: string,
	url: string,
	body?: unknown,
) {
	const rawBody = body === undefined ? "" : JSON.stringify(body);
	const req = Readable.from(rawBody ? [Buffer.from(rawBody, "utf8")] : []) as IncomingMessage;
	req.method = method;
	req.url = url;
	req.headers = { "content-type": "application/json" };

	let status = 200;
	let payload = "";
	const res = new EventEmitter() as unknown as ServerResponse;
	res.writeHead = ((s: number) => {
		status = s;
		return res;
	}) as any;
	res.end = ((chunk?: any) => {
		if (chunk) payload += String(chunk);
		return res;
	}) as any;

	await handler(req, res);
	return { status, json: payload ? JSON.parse(payload) : null };
}

describe("@vcpdeck/dsh-studio 全功能 DSH 原生插件", () => {
	let dataDir: string;
	let fallbackDir: string;

	beforeEach(() => {
		dataDir = mkdtempSync(join(tmpdir(), "vcpdeck-dsh-studio-"));
		fallbackDir = mkdtempSync(join(tmpdir(), "vcpdeck-agy-fallback-"));
	});

	afterEach(() => {
		rmSync(dataDir, { recursive: true, force: true });
		rmSync(fallbackDir, { recursive: true, force: true });
	});

	it("默认注册核心/网关/PF 工具，并支持通过 HTTP API 毫秒级热卸载与热恢复", async () => {
		const mock = createMockDshContext();
		const mcpManagerPath = join(dataDir, "mcp-manager.json");
		writeFileSync(
			mcpManagerPath,
			JSON.stringify({
				servers: [
					{
						name: "vcpdeck-default",
						type: "http",
						url: "https://vcpdeck.example/api/mcp/default",
						enabled: true,
					},
					{
						name: "vcpdeck-pf-local",
						type: "stdio",
						command: "vcpdeck",
						args: ["pf", "mcp"],
						enabled: true,
					},
				],
			}),
			"utf8",
		);

		const plugin = createDshStudioPlugin(
			mock.ctx,
			{},
			{
				dataDir,
				fallbackDataDirs: [fallbackDir],
				mcpManagerPath,
				activePluginNames: ["horon-harness", "vcpdeck-skill"],
				resolveAuth: async () => ({
					server: "https://vcpdeck.example",
					headers: { Authorization: "Bearer secret" },
					summary: {
						name: "prod",
						server: "https://vcpdeck.example",
						authType: "bearer",
						maskedCredential: "sec...****",
						source: "test",
					},
				}),
				gatewayFetch: createMockGatewayFetch(),
				pfClientOptions: {
					baseUrl: "http://127.0.0.1:28765",
					token: "vcp_pf_test",
					fetch: createMockPfFetch(),
				},
			},
		);

		await plugin.mountReady;

		// 1. 初始全部开启：核心 + 网关 + 31 个 PF 工具均已注册
		expect(mock.tools.has("vcp_agents")).toBe(true);
		expect(mock.tools.has("horon_cli")).toBe(true);
		expect(mock.tools.has("horon")).toBe(true);
		expect(mock.tools.has("mcp_list_catalog")).toBe(true);
		expect(mock.tools.has("pf_health")).toBe(true);
		expect(plugin.registry.getRegisteredCounts().pf).toBeGreaterThanOrEqual(30);

		// 2. 实际调用热注册的 pf_health 和 mcp_list_catalog
		const pfRes = await mock.tools.get("pf_health")!.execute({});
		expect(String(pfRes)).toContain('"status": "ok"');
		const gwRes = await mock.tools.get("mcp_list_catalog")!.execute({});
		expect(String(gwRes)).toContain("mcp_list_catalog");

		// 3. 通过 HTTP API 检测冲突并关闭 PF 与网关（实时热卸载，无需重启）
		const handler = createDshStudioApiHandler(plugin.runtime, plugin.registry);
		const bridgeGet = await invokeHttp(
			handler,
			"GET",
			"/plugins/vcpdeck-studio/api/mcp-bridge",
		);
		expect(bridgeGet.status).toBe(200);
		expect(bridgeGet.json.data.conflicts.duplicateGatewayServers).toEqual([
			"vcpdeck-default",
		]);
		expect(bridgeGet.json.data.conflicts.duplicatePfServers).toEqual([
			"vcpdeck-pf-local",
		]);
		expect(bridgeGet.json.data.conflicts.legacyPlugins).toEqual([
			"horon-harness",
			"vcpdeck-skill",
		]);

		const offRes = await invokeHttp(
			handler,
			"POST",
			"/plugins/vcpdeck-studio/api/mcp-bridge/config",
			{ pfLocalEnabled: false, mcpGatewayEnabled: false },
		);
		expect(offRes.status).toBe(200);
		expect(mock.tools.has("pf_health")).toBe(false);
		expect(mock.tools.has("mcp_list_catalog")).toBe(false);
		expect(mock.tools.has("vcp_agents")).toBe(true);

		// 4. 重新开启 PF（实时热恢复）
		const onRes = await invokeHttp(
			handler,
			"POST",
			"/plugins/vcpdeck-studio/api/mcp-bridge/config",
			{ pfLocalEnabled: true },
		);
		expect(onRes.status).toBe(200);
		expect(mock.tools.has("pf_health")).toBe(true);
		expect(mock.tools.has("mcp_list_catalog")).toBe(false);

		// 5. 技能提供者包含 projectforge-local
		const provider = mock.getProvider();
		expect(provider).toBeTruthy();
		const skills = await provider.list();
		expect(skills.map((s: any) => s.name)).toContain("projectforge-local");

		plugin.dispose();
		expect(mock.tools.size).toBe(0);
	});

	it("全生命周期闭环：开局注入 VCP 人设 + 兜底继承 Horon Key + PreToolUse 门禁拦截 + Stop steer 与 OneRing 同步", async () => {
		const mock = createMockDshContext();

		// 模拟 Antigravity 目录已有 Horon Key，DSH 自身目录未填写，验证跨宿主免重填继承
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.example.test",
				remoteKey: "hrn_inherited_key_123456",
				bootPolicy: "skip-persona-tagged",
			},
			fallbackDir,
		);
		saveSettings(
			{
				activeAgent: "yinyue",
				defaultUserName: "主人",
				accentByAgent: {},
				mcpGatewayEnabled: false,
				mcpGatewayProfile: "default",
				pfLocalEnabled: false,
			},
			dataDir,
		);

		const recordOneRing = vi.fn(async () => ({
			agentName: "yinyue",
			frontendSource: "DSH",
			insertedCount: 2,
		}));
		const mockClient = {
			vcpBridge: {
				getAgent: vi.fn(async () => ({
					id: "ag-1",
					name: "yinyue",
					maid: "银月",
					diaries: ["yinyue"],
					defaultK: 5,
					defaultAssociate: true,
					coreTags: [],
					metaThinkingEnabled: false,
					metaThinkingPool: null,
					metaThinkingGroup: false,
					personaText: "你是护道器灵银月。",
					autoDiaryEnabled: true,
					oneRingEnabled: true,
					oneRingReadLimit: 10,
					autoSyncProjectForgeReport: false,
					autoSyncA2aTask: false,
				})),
				listAgents: vi.fn(async () => ({ total: 1, data: [] })),
				readOneRing: vi.fn(async () => ({
					agentName: "yinyue",
					memo: null,
					messageCount: 0,
					messages: [],
				})),
				searchMemory: vi.fn(async () => ({
					agentName: "yinyue",
					diaries: ["yinyue"],
					k: 5,
					associate: true,
					metaThinkingFallback: false,
					data: { results: [] },
				})),
				recordOneRing,
			},
			clients: {
				list: vi.fn(async () => ({ data: [], total: 0 })),
			},
		} as any;

		const horonFetch = vi.fn(async () => {
			return new Response(
				JSON.stringify({
					ok: true,
					output: "Startup nodes (Tag boot):\n- [plain] 项目规范",
					rules_version: "v-test-1",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const plugin = createDshStudioPlugin(
			mock.ctx,
			{},
			{
				dataDir,
				fallbackDataDirs: [fallbackDir],
				resolveClient: async () => ({
					client: mockClient,
					summary: {
						name: "prod",
						server: "https://vcpdeck.example",
						authType: "bearer",
						maskedCredential: "vcp...****",
						source: "test",
					},
				}),
				horonFetch,
			},
		);
		await plugin.mountReady;

		// 准备本地 rules.db，建一个拦截 `danger_tool` 的 guard 与一个 model_message 传感器
		const resolvedHoron = await plugin.runtime.resolveHoronRemoteEffective();
		expect(resolvedHoron?.key).toBe("hrn_inherited_key_123456");

		const db = openRulesDatabase(resolvedHoron!.rulesDbPath);
		try {
			const now = new Date().toISOString();
			db.prepare(
				"INSERT INTO concepts (id, name, role, content, activation_type, created_at, updated_at) VALUES (1, 'guard_danger', 'guard', '必须先完成前置检查', 'AND', ?, ?)",
			).run(now, now);
			db.prepare(
				"INSERT INTO tool_guards (guard_concept_id, tool, args_pattern, created_at) VALUES (1, 'danger_tool', NULL, ?)",
			).run(now);
			db.prepare(
				"INSERT INTO concepts (id, name, role, content, lifespan, created_at, updated_at) VALUES (2, 'prereq_sensor', 'sensor', '前置检查完成', 'turn', ?, ?)",
			).run(now, now);
			db.prepare(
				"INSERT INTO compose_members (parent_concept_id, member_concept_id, order_index) VALUES (1, 2, 1)",
			).run();
			db.prepare(
				'INSERT INTO concepts (id, name, role, content, lifespan, on_fire, created_at, updated_at) VALUES (3, \'promise_sensor\', \'sensor\', \'别光说记下了，先落库！\', \'turn\', \'{"notify":"别光说记下了，先调 horon_cli 写库！"}\', ?, ?)',
			).run(now, now);
			db.prepare(
				"INSERT INTO sensor_hooks (sensor_concept_id, event_type, match_pattern, created_at) VALUES (3, 'model_message', '记下了', ?)",
			).run(now);
		} finally {
			db.close();
		}

		const steered: any[] = [];
		const agent: DshAgentLike = {
			id: "sess-100",
			session: { id: "sess-100" },
			steer: (msg) => steered.push(msg),
		};

		// 1. agent/pre-step 首步注入 VCP 人设与 Horon Boot
		const preStepRes = await mock.runMiddleware(
			"agent/pre-step",
			[
				{
					agent,
					messages: [
						{ source: { kind: "user" }, content: "帮我查一下今天的工程进展" },
					],
				},
			],
			async () => ({
				kind: "enter",
				messages: [
					{ source: { kind: "user" }, content: "帮我查一下今天的工程进展" },
				],
			}),
		);
		const injectedTexts = preStepRes.messages
			.filter((m: any) => m.source?.kind === "vcpdeck-studio")
			.map((m: any) => m.content[0].text)
			.join("\n");
		expect(injectedTexts).toContain("你是护道器灵银月");
		expect(injectedTexts).toContain("项目规范");

		// 2. tools/pre-execute 拦截未通电守卫
		const denyRes = await mock.runMiddleware(
			"tools/pre-execute",
			[{ name: "danger_tool", arguments: {}, agent }],
			async () => ({ kind: "allow" }),
		);
		expect(denyRes.kind).toBe("deny");
		expect(denyRes.reason).toContain("guard_danger");
		expect(denyRes.reason).toContain("prereq_sensor");

		// 3. agent/turn-stopping：首轮命中 model_message 传感器触发 agent.steer 强制续跑
		await mock.emitAsync(
			"session/event",
			{ id: "sess-100" },
			{
				type: "assistant/message",
				data: { message: { content: "好的，主人，我记下了！" } },
			},
		);
		await mock.emitAsync("agent/turn-stopping", { agent });
		expect(steered).toHaveLength(1);
		expect(steered[0].content[0].text).toContain("先调 horon_cli 写库");
		expect(recordOneRing).not.toHaveBeenCalled();

		// 4. 续跑轮正常收尾：自动同步 OneRing
		await mock.emitAsync(
			"session/event",
			{ id: "sess-100" },
			{
				type: "assistant/message",
				data: { message: { content: "已通过 horon_cli 落库完毕，主人。" } },
			},
		);
		await mock.emitAsync("agent/turn-stopping", { agent });
		expect(recordOneRing).toHaveBeenCalledTimes(1);
		expect(recordOneRing).toHaveBeenCalledWith(
			expect.objectContaining({
				agentName: "yinyue",
				frontendSource: "DSH",
			}),
			expect.anything(),
		);

		plugin.dispose();
	});

	it("DSH 补齐本地概念索引提示、vcp_diary_write 温和联动与 circuit-only 不冲突行为", async () => {
		const mock = createMockDshContext();

		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.example",
				remoteKey: "hrn_dsh_hints_key_1234",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);
		saveSettings(
			{
				activeAgent: "yinyue",
				mcpGatewayEnabled: false,
				pfLocalEnabled: false,
				autoSyncConfig: false,
			},
			dataDir,
		);

		const writeDiary = vi.fn(async () => ({
			ok: true,
			folder: "yinyue",
			file: "2026-12-25-dsh.txt",
		}));
		const mockClient = {
			vcpBridge: {
				getAgent: vi.fn(async () => ({
					id: "ag-1",
					name: "yinyue",
					maid: "银月",
					diaries: ["yinyue"],
					defaultK: 5,
					defaultAssociate: true,
					coreTags: [],
					metaThinkingEnabled: false,
					metaThinkingPool: null,
					metaThinkingGroup: false,
					personaText: "你是护道器灵银月。",
					autoDiaryEnabled: true,
					oneRingEnabled: false,
					oneRingReadLimit: 10,
					autoSyncProjectForgeReport: false,
					autoSyncA2aTask: false,
				})),
				listAgents: vi.fn(async () => ({ total: 1, data: [] })),
				readOneRing: vi.fn(async () => ({
					agentName: "yinyue",
					memo: null,
					messageCount: 0,
					messages: [],
				})),
				searchMemory: vi.fn(async () => ({
					agentName: "yinyue",
					diaries: ["yinyue"],
					k: 5,
					associate: true,
					metaThinkingFallback: false,
					data: { results: [] },
				})),
				writeDiary,
			},
			clients: {
				list: vi.fn(async () => ({ data: [], total: 0 })),
			},
		} as any;

		const horonFetch = vi.fn(async (input: string | URL) => {
			const url = String(input);
			if (url.endsWith("/v1/rules")) {
				return new Response(
					JSON.stringify({
						version: "v-empty",
						rules: {
							concepts: [],
							sensor_hooks: [],
							tool_guards: [],
							compose_members: [],
							inhibitions: [],
							aliases: [],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					ok: true,
					output: "════════ [2/2] 10 most recently modified nodes ════════\n[16] OptiMinder 光路施工状态方案 v2",
					rules_version: "v-dsh-hints-1",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const plugin = createDshStudioPlugin(
			mock.ctx,
			{},
			{
				dataDir,
				fallbackDataDirs: [],
				resolveClient: async () => ({
					client: mockClient,
					summary: {
						name: "prod",
						server: "https://vcpdeck.example",
						authType: "bearer",
						maskedCredential: "vcp...****",
						source: "test",
					},
				}),
				horonFetch,
			},
		);
		await plugin.mountReady;

		const resolvedHoron = await plugin.runtime.resolveHoronRemoteEffective();
		const db = openRulesDatabase(resolvedHoron!.rulesDbPath);
		try {
			const now = new Date().toISOString();
			db.prepare(
				"INSERT INTO concepts (id, name, role, created_at, updated_at) VALUES (16, 'OptiMinder 光路施工状态方案 v2 的落点核对结论', 'plain', ?, ?)",
			).run(now, now);
			db.prepare(
				"INSERT INTO concepts (id, name, role, lifespan, created_at, updated_at) VALUES (20, '本回合已调用记忆写入工具', 'sensor', 'turn', ?, ?)",
			).run(now, now);
		} finally {
			db.close();
		}

		// 1. skip-persona-tagged：用户步注入 [horon-concept-hints]，第二轮 5 轮滑窗去重
		const agent1: DshAgentLike = { id: "sess-hints-1", session: { id: "sess-hints-1" } };
		const step1 = await mock.runMiddleware(
			"agent/pre-step",
			[
				{
					agent: agent1,
					messages: [{ source: { kind: "user" }, content: "复核 OptiMinder 光路施工方案" }],
				},
			],
			async () => ({
				kind: "enter",
				messages: [{ source: { kind: "user" }, content: "复核 OptiMinder 光路施工方案" }],
			}),
		);
		const texts1 = step1.messages
			.filter((m: any) => m.source?.kind === "vcpdeck-studio")
			.map((m: any) => m.content[0].text)
			.join("\n");
		expect(texts1).toContain("[horon-concept-hints]");
		expect(texts1).toContain("[16] OptiMinder 光路施工状态方案 v2 的落点核对结论");

		const step2 = await mock.runMiddleware(
			"agent/pre-step",
			[
				{
					agent: agent1,
					messages: [{ source: { kind: "user" }, content: "OptiMinder 光路施工字段再查一遍" }],
				},
			],
			async () => ({
				kind: "enter",
				messages: [{ source: { kind: "user" }, content: "OptiMinder 光路施工字段再查一遍" }],
			}),
		);
		const texts2 = step2.messages
			.filter((m: any) => m.source?.kind === "vcpdeck-studio")
			.map((m: any) => m.content[0].text)
			.join("\n");
		expect(texts2).not.toContain("[horon-concept-hints]");

		// 2. vcp_diary_write 工具返回温和 horonSyncHint
		const diaryTool = mock.tools.get("vcp_diary_write");
		expect(diaryTool).toBeDefined();
		const diaryOut1 = JSON.parse(
			String(
				await diaryTool!.execute(
					{ agentName: "yinyue", content: "交付记录" },
					{ agent: agent1 },
				),
			),
		) as Record<string, unknown>;
		expect(typeof diaryOut1.horonSyncHint).toBe("string");
		expect(String(diaryOut1.horonSyncHint)).toContain("horon_cli");

		// 3. 切到 circuit-only：开局跳过 /v1/cli login 请求，且不注入 concept-hints 与 diary horonSyncHint
		saveHoronCredentials({ bootPolicy: "circuit-only" }, dataDir);
		horonFetch.mockClear();
		const agent2: DshAgentLike = { id: "sess-circuit-only", session: { id: "sess-circuit-only" } };
		const stepCircuit = await mock.runMiddleware(
			"agent/pre-step",
			[
				{
					agent: agent2,
					messages: [{ source: { kind: "user" }, content: "复核 OptiMinder 光路施工方案" }],
				},
			],
			async () => ({
				kind: "enter",
				messages: [{ source: { kind: "user" }, content: "复核 OptiMinder 光路施工方案" }],
			}),
		);
		const textsCircuit = stepCircuit.messages
			.filter((m: any) => m.source?.kind === "vcpdeck-studio")
			.map((m: any) => m.content[0].text)
			.join("\n");
		expect(textsCircuit).not.toContain("[horon-concept-hints]");
		expect(textsCircuit).not.toContain("Horon 开局唤醒");
		const cliCalls = horonFetch.mock.calls.filter(([u]) => String(u).endsWith("/v1/cli"));
		expect(cliCalls).toHaveLength(0);

		const diaryOutCircuit = JSON.parse(
			String(
				await diaryTool!.execute(
					{ agentName: "yinyue", content: "纯电路模式交付记录" },
					{ agent: agent2 },
				),
			),
		) as Record<string, unknown>;
		expect(diaryOutCircuit.horonSyncHint).toBeUndefined();

		plugin.dispose();
	});
});
