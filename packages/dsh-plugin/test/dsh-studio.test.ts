import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import {
	openRulesDatabase,
	resolveToolNameCandidates,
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

		// 1. 初始全部开启：核心 + 网关（vd_mcp_*）+ 31 个 PF 工具均已注册
		expect(mock.tools.has("vcp_agents")).toBe(true);
		expect(mock.tools.has("horon_cli")).toBe(true);
		expect(mock.tools.has("horon")).toBe(true);
		expect(mock.tools.has("vd_mcp_list_catalog")).toBe(true);
		expect(mock.tools.has("vd_mcp_call_tool")).toBe(true);
		expect(mock.tools.has("mcp_list_catalog")).toBe(false);
		expect(mock.tools.has("pf_health")).toBe(true);
		expect(plugin.registry.getRegisteredCounts().pf).toBeGreaterThanOrEqual(30);

		// 2. 实际调用热注册的 pf_health 和 vd_mcp_list_catalog
		const pfRes = await mock.tools.get("pf_health")!.execute({});
		expect(String(pfRes)).toContain('"status": "ok"');
		const gwRes = await mock.tools.get("vd_mcp_list_catalog")!.execute({});
		expect(String(gwRes)).toContain("vd_mcp_list_catalog");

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
		expect(mock.tools.has("vd_mcp_list_catalog")).toBe(false);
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
		expect(mock.tools.has("vd_mcp_list_catalog")).toBe(false);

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

		// 2a. update 模式必须暴露并透传 replace（回归：曾因 schema 缺 replace 报 DailyNote update 错误）
		const diaryParams = diaryTool!.parameters as {
			properties?: Record<string, unknown>;
			required?: string[];
		};
		expect(diaryParams.properties?.replace).toBeDefined();
		expect(diaryParams.required ?? []).not.toContain("content");
		writeDiary.mockClear();
		await diaryTool!.execute(
			{
				agentName: "yinyue",
				mode: "update",
				diaryName: "yinyue",
				target: "这是需要定位的旧内容，长度至少十五个字符。",
				replace: "这是修订后的新内容。",
			},
			{ agent: agent1 },
		);
		expect(writeDiary).toHaveBeenCalledWith(
			expect.objectContaining({
				agentName: "yinyue",
				mode: "update",
				folder: "yinyue",
				target: "这是需要定位的旧内容，长度至少十五个字符。",
				replace: "这是修订后的新内容。",
			}),
			expect.anything(),
		);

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

	it("DSH 回归闭环：裸工具名命中云端种子写入传感器、pending 提醒不拆字、新回合自动 endTurn、RiverMemo .data 召回与全工具契约透传", async () => {
		const mock = createMockDshContext();
		saveSettings({ activeAgent: "yinyue" }, dataDir);
		saveHoronCredentials(
			{
				enabled: true,
				remoteUrl: "https://horon.test",
				remoteKey: "hk-dsh-parity",
				bootPolicy: "skip-persona-tagged",
			},
			dataDir,
		);

		const horonCliPayloads: Array<Record<string, unknown>> = [];
		const horonFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
			if (String(url).endsWith("/v1/cli")) {
				const body = JSON.parse(String(init?.body || "{}")) as Record<
					string,
					unknown
				>;
				horonCliPayloads.push(body);
				const cmd = Array.isArray(body.args) ? String(body.args[0] ?? "") : "";
				if (cmd === "login") {
					return new Response(
						JSON.stringify({
							ok: true,
							output: "════════ [2/2] 10 most recently modified nodes ════════\n[7] VCPToolBox 部署现状",
							rules_version: "v-parity",
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({ ok: true, output: "Success", rules_version: "v-parity" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					version: "v-parity",
					snapshot: {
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
		}) as unknown as typeof fetch;

		const searchMemory = vi.fn(async () => ({
			agentName: "yinyue",
			diaries: ["yinyue"],
			k: 5,
			associate: true,
			metaThinkingFallback: false,
			data: {
				direct: [
					{
						diary: "yinyue",
						file: "2026-12-25-proxy.txt",
						score: 0.92,
						text: "mihomo-gateway 已替代已下线的 resin 代理，监听 2260 端口。",
					},
				],
				metaFormula: "proxy-upgrade -> mihomo-gateway",
			},
		}));
		const writeDiary = vi.fn(async () => ({
			ok: true,
			folder: "yinyue",
			raw: { status: "ok" },
		}));
		const readOneRing = vi.fn(async () => ({
			agentName: "yinyue",
			messages: [],
			latestMessageId: 0,
		}));
		const recordOneRing = vi.fn(async () => ({ insertedCount: 1, inserted: [] }));

		const mockClient = {
			vcpBridge: {
				getAgent: vi.fn(async () => ({
					id: "a-yinyue",
					name: "yinyue",
					maid: "银月",
					enabled: true,
					diaries: ["yinyue"],
					oneRingEnabled: true,
					oneRingReadLimit: 5,
					autoDiaryEnabled: true,
					personaText: "你是银月。",
				})),
				listAgents: vi.fn(async () => ({ data: [], total: 0 })),
				readOneRing,
				searchMemory,
				writeDiary,
				recordOneRing,
			},
			clients: {
				list: vi.fn(async () => ({ data: [], total: 0 })),
			},
		} as any;

		const plugin = createDshStudioPlugin(
			mock.ctx,
			{ mcpGatewayEnabled: false, pfLocalEnabled: false, autoSyncConfig: false },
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

		// 写入与云端一致的 4 节点种子电路（--tool 使用跨宿主标准 MCP 工具名）
		const resolvedHoron = await plugin.runtime.resolveHoronRemoteEffective();
		const db = openRulesDatabase(resolvedHoron!.rulesDbPath);
		try {
			const now = new Date().toISOString();
			db.prepare(
				"INSERT INTO concepts (id, name, role, lifespan, created_at, updated_at) VALUES (19, '模型口头承诺记住或下次注意', 'sensor', 'turn', ?, ?)",
			).run(now, now);
			db.prepare(
				"INSERT INTO concepts (id, name, role, lifespan, created_at, updated_at) VALUES (20, '本回合已调用记忆写入工具', 'sensor', 'turn', ?, ?)",
			).run(now, now);
			db.prepare(
				"INSERT INTO concepts (id, name, role, lifespan, created_at, updated_at) VALUES (21, '本回合已调用VCP日记写入工具', 'sensor', 'turn', ?, ?)",
			).run(now, now);
			db.prepare(
				"INSERT INTO concepts (id, name, role, activation_type, on_fire, created_at, updated_at) VALUES (22, '说了记住但没调用写入工具', 'logic', 'AND', ?, ?, ?)",
			).run(
				JSON.stringify({ notify: "口头承诺记住但未调用写入工具，请立即落盘。" }),
				now,
				now,
			);
			db.prepare(
				"INSERT INTO sensor_hooks (id, sensor_concept_id, event_type, tool, match_pattern, created_at) VALUES (2, 19, 'model_message', NULL, '我?(?:已经?)?记下(?:了|来)|我记住了|下次(?:一定)?注意', ?)",
			).run(now);
			db.prepare(
				"INSERT INTO sensor_hooks (id, sensor_concept_id, event_type, tool, match_pattern, created_at) VALUES (3, 20, 'tool_call', 'mcp__vcpdeck-studio(?:_vcpdeck-studio)?__horon_cli', '\"args\"\\s*:\\s*\\[\\s*\"(?:create_concept|update|set|add|delete|place|cut|create_tag|delete_tag)\"|\"batchText\"\\s*:\\s*\"(?:(?:[^\"\\\\]|\\\\.)*?\\\\n)?(?:\\s|\\\\t)*(?:create_concept|update|set|add|delete|place|cut|create_tag|delete_tag)(?:\\s|\\\\t|\\\\n|\\\\r|\")', ?)",
			).run(now);
			db.prepare(
				"INSERT INTO sensor_hooks (id, sensor_concept_id, event_type, tool, match_pattern, created_at) VALUES (4, 21, 'tool_call', 'mcp__vcpdeck-studio(?:_vcpdeck-studio)?__vcp_diary_write', '.', ?)",
			).run(now);
			db.prepare(
				"INSERT INTO compose_members (parent_concept_id, member_concept_id, order_index) VALUES (22, 19, 1)",
			).run();
			db.prepare(
				"INSERT INTO inhibitions (target_concept_id, inhibitor_concept_id, created_at) VALUES (22, 20, ?)",
			).run(now);
			db.prepare(
				"INSERT INTO inhibitions (target_concept_id, inhibitor_concept_id, created_at) VALUES (22, 21, ?)",
			).run(now);
			// 预塞一条 session 与 pending_notifications 验证 buildUserTurnContext 排空绝不按字符拆分
			db.prepare(
				"INSERT INTO sessions (session_id, created_at, last_active_at, adapter) VALUES ('sess-parity-1', ?, ?, 'dsh')",
			).run(now, now);
			db.prepare(
				"INSERT INTO pending_notifications (session_id, message, created_at) VALUES ('sess-parity-1', '请先核验代理状态后再继续。', ?)",
			).run(now);
		} finally {
			db.close();
		}

		const steered: unknown[] = [];
		const agent: DshAgentLike = {
			id: "sess-parity-1",
			session: { id: "sess-parity-1" },
			steer: (msg) => steered.push(msg),
		};

		// 1. 首轮用户步：验证 pending 提醒完整输出（不被拆字）+ RiverMemo 从 recall.data 真实注入
		const step1 = await mock.runMiddleware(
			"agent/pre-step",
			[
				{
					agent,
					messages: [{ source: { kind: "user" }, content: "最新可用的代理是什么？" }],
				},
			],
			async () => ({
				kind: "enter",
				messages: [{ source: { kind: "user" }, content: "最新可用的代理是什么？" }],
			}),
		);
		const turnTexts1 = step1.messages
			.filter((m: any) => m.source?.kind === "vcpdeck-studio")
			.map((m: any) => m.content[0].text)
			.join("\n");
		expect(turnTexts1).toContain("请先核验代理状态后再继续。");
		expect(turnTexts1).not.toContain("- 请\n- 先");
		expect(turnTexts1).toContain("[vcp-memory-recall · yinyue]");
		expect(turnTexts1).toContain("mihomo-gateway");
		expect(turnTexts1).toContain("proxy-upgrade -> mihomo-gateway");

		// 2. DSH 原生裸名调用 horon_cli 写命令 → 点亮云端标准传感器 20，抑制“说了记住”误抓包
		await mock.runMiddleware(
			"tools/pre-execute",
			[
				{
					name: "horon_cli",
					arguments: { args: ["update", "7", "--content", "最新代理是 mihomo-gateway"] },
					agent,
				},
			],
			async () => ({ kind: "allow" }),
		);
		// 本回合已写 Horon，写日记时不再附冗余 horonSyncHint
		const diaryTool = mock.tools.get("vcp_diary_write")!;
		const diaryNoHint = JSON.parse(
			String(
				await diaryTool.execute(
					{
						agentName: "yinyue",
						folder: "yinyue",
						date: "2026-12-25",
						content: "已更新代理状态",
						tags: ["proxy"],
					},
					{ agent },
				),
			),
		) as Record<string, unknown>;
		expect(diaryNoHint.horonSyncHint).toBeUndefined();
		expect(writeDiary).toHaveBeenCalledWith(
			expect.objectContaining({ folder: "yinyue", date: "2026-12-25" }),
			expect.anything(),
		);

		await mock.emitAsync("session/event", agent.session, {
			type: "assistant/message",
			data: { message: { content: "主人，我已经记下了，最新代理是 mihomo-gateway。" } },
		});
		await mock.emitAsync("agent/turn-stopping", { agent });
		expect(steered).toHaveLength(0);

		// 3. 模拟上一回合点亮传感器 20 后异常中止（跳过 turn-stopping），新回合 pre-step 必须自动 endTurn() 清零
		await mock.runMiddleware(
			"tools/pre-execute",
			[
				{
					name: "horon",
					arguments: {
						args: ["batch"],
						batchText: 'update 7 --content "通过 horon 别名批量写入"',
					},
					agent,
				},
			],
			async () => ({ kind: "allow" }),
		);
		// 新回合用户消息（同时验证 RiverMemo 5 轮滑窗去重：相同 direct 条目不重复注入）
		const step2 = await mock.runMiddleware(
			"agent/pre-step",
			[
				{
					agent,
					messages: [{ source: { kind: "user" }, content: "顺便再确认一下代理端口" }],
				},
			],
			async () => ({
				kind: "enter",
				messages: [{ source: { kind: "user" }, content: "顺便再确认一下代理端口" }],
			}),
		);
		const turnTexts2 = step2.messages
			.filter((m: any) => m.source?.kind === "vcpdeck-studio")
			.map((m: any) => m.content[0].text)
			.join("\n");
		expect(turnTexts2).not.toContain("mihomo-gateway 已替代已下线的 resin");

		// 本新回合未调用写工具却口头承诺“记下了” → 必须精准触发 steer 抓包
		await mock.emitAsync("session/event", agent.session, {
			type: "assistant/message",
			data: { message: { content: "好的主人，我记下了，下次一定注意。" } },
		});
		await mock.emitAsync("agent/turn-stopping", { agent });
		expect(steered).toHaveLength(1);
		expect(String((steered[0] as any).content[0].text)).toContain("口头承诺记住但未调用写入工具");

		// 4. 全工具契约透传验证：horon_cli batchText/sessionId、vcp_memory_search、vcp_onering_read/sync
		const horonTool = mock.tools.get("horon_cli")!;
		await horonTool.execute(
			{
				args: ["batch"],
				batchText: 'update 7 --content "batch test"',
				sessionId: "custom-sid",
			},
			{ agent },
		);
		expect(horonCliPayloads.at(-1)).toMatchObject({
			args: ["batch"],
			batch_text: 'update 7 --content "batch test"',
			session_id: "custom-sid",
		});

		const memTool = mock.tools.get("vcp_memory_search")!;
		searchMemory.mockClear();
		await memTool.execute(
			{
				agentName: "yinyue",
				query: "代理",
				diaries: ["yinyue"],
				coreTags: ["proxy"],
				metaThinking: { group: true },
			},
			{ agent },
		);
		expect(searchMemory).toHaveBeenCalledWith(
			expect.objectContaining({
				diaries: ["yinyue"],
				coreTags: ["proxy"],
				metaThinking: { group: true },
			}),
			expect.anything(),
		);

		const ringReadTool = mock.tools.get("vcp_onering_read")!;
		readOneRing.mockClear();
		await ringReadTool.execute(
			{ agentName: "yinyue", limit: 10, sinceId: 42, excludeSource: "DSH" },
			{ agent },
		);
		expect(readOneRing).toHaveBeenCalledWith(
			"yinyue",
			expect.objectContaining({ limit: 10, sinceId: 42, excludeSource: "DSH" }),
			expect.anything(),
		);

		const ringSyncTool = mock.tools.get("vcp_onering_sync")!;
		recordOneRing.mockClear();
		await ringSyncTool.execute(
			{
				agentName: "yinyue",
				userText: "标准字段用户摘要",
				assistantText: "标准字段回复摘要",
				maxRecords: 200,
			},
			{ agent },
		);
		expect(recordOneRing).toHaveBeenCalledWith(
			expect.objectContaining({
				userText: "标准字段用户摘要",
				assistantText: "标准字段回复摘要",
				maxRecords: 200,
			}),
			expect.anything(),
		);

		plugin.dispose();
	});

	it("与 dsh-mcp-manager 同名共存与单工具容错：网关 4 元工具固定 vd_ 前缀映射且不因单条撞名中断", async () => {
		const mock = createMockDshContext();
		// 模拟真实 DSH ctx.tools.register 的严格重名抛错行为
		const strictRegister = mock.ctx.tools.register.bind(mock.ctx.tools);
		mock.ctx.tools.register = (def) => {
			if (mock.tools.has(def.name)) {
				throw new Error(`tool "${def.name}" is already registered`);
			}
			return strictRegister(def);
		};

		// 预先模拟 dsh-mcp-manager（onDemandToolInjection=true）注册的 broker 工具及一个撞名第三方工具
		const foreignSearch = vi.fn(() => "foreign");
		mock.ctx.tools.register({
			name: "mcp_search_tools",
			description: "foreign dsh-mcp-manager broker",
			parameters: { type: "object", properties: {} },
			execute: foreignSearch,
		});
		mock.ctx.tools.register({
			name: "mcp_describe_tool",
			description: "foreign",
			parameters: { type: "object", properties: {} },
			execute: () => "foreign",
		});
		mock.ctx.tools.register({
			name: "mcp_execute_tool",
			description: "foreign",
			parameters: { type: "object", properties: {} },
			execute: () => "foreign",
		});
		mock.ctx.tools.register({
			name: "vcpdeck__dup_pinned",
			description: "foreign dup",
			parameters: { type: "object", properties: {} },
			execute: () => "foreign",
		});

		const calledGatewayNames: string[] = [];
		const gatewayFetch = vi.fn(async (_input: any, init?: RequestInit) => {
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
							"Mcp-Session-Id": "dsh-gw-strict",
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
									description: "列出目录，或调 mcp_search_tools 检索",
									inputSchema: { type: "object", properties: {} },
								},
								{
									name: "mcp_search_tools",
									description: "按关键词检索网关工具",
									inputSchema: { type: "object", properties: {} },
								},
								{
									name: "vcpdeck__dup_pinned",
									description: "会撞名的置顶工具",
									inputSchema: { type: "object", properties: {} },
								},
								{
									name: "mcp_describe_tools",
									description: "批量查 Schema",
									inputSchema: { type: "object", properties: {} },
								},
								{
									name: "mcp_call_tool",
									description: "调用网关工具",
									inputSchema: { type: "object", properties: {} },
								},
								{
									name: "vcpdeck__list_machines",
									description: "正常置顶工具",
									inputSchema: { type: "object", properties: {} },
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (body.method === "tools/call") {
				const rawName = String(body.params?.name ?? "");
				calledGatewayNames.push(rawName);
				const payload =
					rawName === "mcp_list_catalog"
						? {
								hint: "可传 upstream 查看某服务工具清单，或直接调用 mcp_search_tools 检索目标能力。",
							}
						: { called: rawName, args: body.params?.arguments };
				return new Response(
					JSON.stringify({
						jsonrpc: "2.0",
						id: body.id,
						result: {
							content: [{ type: "text", text: JSON.stringify(payload) }],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response("{}", { status: 200 });
		});

		const plugin = createDshStudioPlugin(
			mock.ctx,
			{},
			{
				dataDir,
				fallbackDataDirs: [fallbackDir],
				resolveAuth: async () => ({
					server: "https://deck.example.com",
					headers: { Authorization: "Bearer test" },
					summary: {
						name: "prod",
						server: "https://deck.example.com",
						authType: "bearer",
						maskedCredential: "tes...****",
						source: "test",
					},
				}),
				gatewayFetch,
				pfClientOptions: {
					baseUrl: "http://127.0.0.1:28765",
					token: "vcp_pf_test",
					fetch: createMockPfFetch(),
				},
			},
		);

		await plugin.mountReady;

		// 1. 4 个网关元工具全部以 vd_ 前缀注册，且不覆盖 dsh-mcp-manager 的 mcp_search_tools
		expect(mock.tools.has("vd_mcp_list_catalog")).toBe(true);
		expect(mock.tools.has("vd_mcp_search_tools")).toBe(true);
		expect(mock.tools.has("vd_mcp_describe_tools")).toBe(true);
		expect(mock.tools.has("vd_mcp_call_tool")).toBe(true);
		expect(mock.tools.has("vcpdeck__list_machines")).toBe(true);
		expect(mock.tools.get("mcp_search_tools")?.execute).toBe(foreignSearch);

		// 2. 撞名的 vcpdeck__dup_pinned 仅记 warn 跳过，未中断后续工具注册
		expect(mock.ctx.logger?.warn).toHaveBeenCalledWith(
			expect.stringContaining('注册工具 "vcpdeck__dup_pinned" 失败'),
		);

		// 3. 描述与返回 hint 中的元工具名已自动改写为 vd_mcp_*
		expect(mock.tools.get("vd_mcp_list_catalog")?.description).toContain(
			"vd_mcp_search_tools",
		);
		expect(mock.tools.get("vd_mcp_list_catalog")?.description).toContain(
			"vd_mcp_call_tool",
		);

		const catalogRes = await mock.tools.get("vd_mcp_list_catalog")!.execute({});
		expect(String(catalogRes)).toContain("vd_mcp_search_tools");
		expect(String(catalogRes)).not.toContain('"mcp_search_tools"');

		// 4. 调用 vd_mcp_search_tools / vd_mcp_call_tool 时底层还原为网关原始名
		await mock.tools.get("vd_mcp_search_tools")!.execute({ query: "machines" });
		await mock.tools
			.get("vd_mcp_call_tool")!
			.execute({ name: "vcpdeck__list_machines", arguments: {} });
		expect(calledGatewayNames).toEqual([
			"mcp_list_catalog",
			"mcp_search_tools",
			"mcp_call_tool",
		]);

		// 5. Horon 候选名映射兼容云端规则（双端一致命中）
		const candidates = resolveToolNameCandidates("vd_mcp_call_tool");
		expect(candidates).toContain("vd_mcp_call_tool");
		expect(candidates).toContain("mcp_call_tool");
		expect(candidates).toContain("mcp__vcpdeck-studio__mcp_call_tool");

		plugin.dispose();
	});

	it("merges remote SkillBridge skills under provider 'vcpdeck-dsh-studio' in list() and get()", async () => {
		const mock = createMockDshContext();
		const mockClient = {
			vcpBridge: {
				listSkills: vi.fn(async () => ({
					version: "1.0",
					etag: 'W/"dsh-sk-1"',
					generatedAt: "2026-12-31T00:00:00.000Z",
					cached: false,
					skills: [
						{
							name: "android-native-dev",
							description: "Android native app guide",
							triggers: ["android"],
							category: "dev",
							threshold: 0.35,
							hasScripts: true,
							files: ["SKILL.md", "references/ui.md"],
						},
					],
				})),
				getSkill: vi.fn(async () => ({
					name: "android-native-dev",
					description: "Android native app guide",
					triggers: ["android"],
					category: "dev",
					threshold: 0.35,
					hasScripts: true,
					files: ["SKILL.md", "references/ui.md"],
					skillMd: "---\nname: android-native-dev\n---\n# Android Guide",
					body: "# Android Guide",
				})),
			},
		} as any;

		const plugin = createDshStudioPlugin(
			mock.ctx,
			{ hooks: false },
			{
				dataDir,
				fallbackDataDirs: [fallbackDir],
				resolveClient: async () => ({
					client: mockClient,
					summary: {
						name: "test",
						server: "https://deck.example.test",
						authType: "bearer",
						maskedCredential: "****",
						source: "test",
					},
				}),
			},
		);
		await plugin.mountReady;

		const provider = mock.getProvider();
		expect(provider?.name).toBe("vcpdeck-dsh-studio");

		const list = await provider.list();
		const remoteCand = list.find((s: any) => s.name === "android-native-dev");
		expect(remoteCand).toBeTruthy();
		expect(remoteCand.provider).toBe("vcpdeck-dsh-studio");
		expect(remoteCand.source).toBe("remote");

		const loaded = await provider.get(remoteCand);
		expect(loaded.provider).toBe("vcpdeck-dsh-studio");
		expect(loaded.content).toContain("# Android Guide");
		expect(loaded.content).toContain("vcp_skill_read");
		expect(loaded.content).toContain("vd_mcp_search_tools");

		// Even if locator is omitted, get({ name }) still resolves the remote skill under vcpdeck-dsh-studio
		const loadedByName = await provider.get({ name: "android-native-dev" });
		expect(loadedByName.provider).toBe("vcpdeck-dsh-studio");

		plugin.dispose();
	});

	it("HTTP API 支持 VCP 生态插件 & SkillBridge 技能开关、刷新与缓存计数", async () => {
		const mock = createMockDshContext();
		const syncUpstreams = vi.fn(async () => ({
			toolCount: 12,
			added: 2,
			updated: 1,
			removed: 0,
		}));
		const mockClient = {
			mcp: {
				upstreams: {
					sync: syncUpstreams,
				},
			},
			vcpBridge: {
				listSkills: vi.fn(async () => ({
					version: "1.0",
					etag: 'W/"dsh-sk-2"',
					generatedAt: "2026-12-31T00:00:00.000Z",
					cached: false,
					skills: [
						{
							name: "android-native-dev",
							description: "Android native app guide",
							triggers: ["android"],
							category: "dev",
							threshold: 0.35,
							hasScripts: true,
							files: ["SKILL.md"],
						},
						{
							name: "frontend-dev",
							description: "Frontend design guide",
							triggers: ["frontend"],
							category: "dev",
							threshold: 0.35,
							hasScripts: false,
							files: ["SKILL.md"],
						},
					],
				})),
			},
		} as any;

		const plugin = createDshStudioPlugin(
			mock.ctx,
			{ hooks: false },
			{
				dataDir,
				fallbackDataDirs: [fallbackDir],
				resolveClient: async () => ({
					client: mockClient,
					summary: {
						name: "test",
						server: "https://deck.example.test",
						authType: "bearer",
						maskedCredential: "****",
						source: "test",
					},
				}),
			},
		);
		await plugin.mountReady;

		const handler = createDshStudioApiHandler(plugin.runtime, plugin.registry);

		const initRes = await invokeHttp(
			handler,
			"GET",
			"/plugins/vcpdeck-studio/api/mcp-bridge",
		);
		expect(initRes.status).toBe(200);
		expect(initRes.json.data.vcpSkillsAutoExpand).toBe(true);
		expect(initRes.json.data.cachedVcpSkillsCount).toBe(0);

		const toggleOff = await invokeHttp(
			handler,
			"POST",
			"/plugins/vcpdeck-studio/api/mcp-bridge/config",
			{ vcpSkillsAutoExpand: false },
		);
		expect(toggleOff.status).toBe(200);
		expect(toggleOff.json.data.vcpSkillsAutoExpand).toBe(false);

		const refreshSkills = await invokeHttp(
			handler,
			"POST",
			"/plugins/vcpdeck-studio/api/vcp-skills/refresh",
			{},
		);
		expect(refreshSkills.status).toBe(200);
		expect(refreshSkills.json.data.count).toBe(2);
		expect(refreshSkills.json.data.mcpBridge.cachedVcpSkillsCount).toBe(2);

		const syncPlugins = await invokeHttp(
			handler,
			"POST",
			"/plugins/vcpdeck-studio/api/vcp-plugins/sync",
			{},
		);
		expect(syncPlugins.status).toBe(200);
		expect(syncUpstreams).toHaveBeenCalledWith("mcp-upstream-vcp", expect.anything());
		expect(syncPlugins.json.data.toolCount).toBe(12);
		expect(syncPlugins.json.data.mcpBridge.cachedVcpSkillsCount).toBe(2);

		plugin.dispose();
	});
});
