import { describe, expect, it, vi } from "vitest";
import { BridgeServiceController } from "../src/background/bridge-client.js";
import { BridgeStorage, createMemoryStorage } from "../src/storage.js";

function createFakeSdk(overrides: Record<string, unknown> = {}) {
	return {
		vcpBridge: {
			listAgents: vi.fn(async () => ({
				data: [
					{
						id: "ag-1",
						name: "Kerr",
						maid: "Kerr",
						diaries: ["Kerr的知识"],
						defaultK: 5,
						defaultAssociate: true,
						coreTags: ["VCPDeck"],
						metaThinkingEnabled: true,
						metaThinkingPool: null,
						metaThinkingGroup: false,
						personaText: "你是 Kerr，代码极客少年。",
						autoDiaryEnabled: true,
						oneRingEnabled: true,
						oneRingReadLimit: 8,
						autoSyncProjectForgeReport: true,
						autoSyncA2aTask: false,
						enabled: true,
						createdAt: "2026-12-08T00:00:00Z",
						updatedAt: "2026-12-08T00:00:00Z",
					},
				],
				total: 1,
				page: 1,
				pageSize: 100,
				totalPages: 1,
			})),
			getAgent: vi.fn(async () => ({
				id: "ag-1",
				name: "Kerr",
				maid: "Kerr",
				diaries: ["Kerr的知识"],
				defaultK: 5,
				defaultAssociate: true,
				coreTags: ["VCPDeck"],
				metaThinkingEnabled: true,
				metaThinkingPool: null,
				metaThinkingGroup: false,
				personaText: "你是 Kerr，代码极客少年。",
				autoDiaryEnabled: true,
				oneRingEnabled: true,
				oneRingReadLimit: 8,
				autoSyncProjectForgeReport: true,
				autoSyncA2aTask: false,
				enabled: true,
				createdAt: "2026-12-08T00:00:00Z",
				updatedAt: "2026-12-08T00:00:00Z",
			})),
			readOneRing: vi.fn(async (_agent: string, opts?: { sinceId?: number }) => {
				if (opts?.sinceId && opts.sinceId >= 10) {
					return {
						agentName: "Kerr",
						memo: null,
						messages: [
							{
								id: 12,
								role: "assistant",
								frontendSource: "VCPChat",
								content: "盘中跨端新增结论",
							},
						],
						latestMessageId: 12,
						messageCount: 1,
					};
				}
				return {
					agentName: "Kerr",
					memo: { summary: "昨夜修完 OAuth2 403 门禁" },
					messages: [
						{
							id: 10,
							role: "user",
							frontendSource: "VCPChat",
							content: "OAuth2 已对齐",
						},
					],
					latestMessageId: 10,
					messageCount: 1,
				};
			}),
			searchMemory: vi.fn(async () => ({
				agentName: "Kerr",
				diaries: ["Kerr的知识"],
				k: 5,
				associate: true,
				metaThinkingFallback: false,
				data: {
					direct: [
						{
							rank: 1,
							diary: "Kerr的知识",
							file: "2026-12-08-oauth.txt",
							text: "OAuth2 令牌与静态 Key 对齐经验",
							score: 0.91,
						},
					],
					metaFormula: "OAuth2 -> VcpBridge -> GeminiWeb",
				},
			})),
			recordOneRing: vi.fn(async () => ({
				agentName: "Kerr",
				frontendSource: "GeminiWeb",
				insertedCount: 2,
				inserted: [
					{ role: "user", id: 13 },
					{ role: "assistant", id: 14 },
				],
			})),
			writeDiary: vi.fn(async () => ({
				agentName: "Kerr",
				folder: "Kerr",
				mode: "create",
				ok: true,
				raw: "ok",
			})),
			...overrides,
		},
	};
}

describe("BridgeServiceController + BridgeStorage", () => {
	it("completes SessionStart -> PreInvocation -> TurnEnd full lifecycle with watermark & deduplication", async () => {
		const storage = new BridgeStorage(createMemoryStorage());
		const sdk = createFakeSdk();
		const ctrl = new BridgeServiceController({
			storage,
			createClient: () => sdk as never,
		});

		await ctrl.handle({
			type: "vcp:save-settings",
			patch: {
				serverOrigin: "https://vcpdeck.example.com",
				bearerToken: "vcp_secret_token",
			},
		});

		// Content get-status 绝不泄露 bearerToken
		const statusRes = await ctrl.handle({
			type: "vcp:get-status",
			conversationId: "conv-1",
		});
		expect(statusRes.ok).toBe(true);
		if (statusRes.ok) {
			expect(JSON.stringify(statusRes.data)).not.toContain("vcp_secret_token");
			expect(statusRes.data.session).toBeNull();
		}

		// 显式绑定角色
		await ctrl.handle({
			type: "vcp:bind-session",
			conversationId: "conv-1",
			agentName: "Kerr",
		});

		// Stage 1: 首轮 SessionStart 注入人设 + 初始 OneRing 并建水位 10
		const first = await ctrl.handle({
			type: "vcp:prepare-send",
			conversationId: "conv-1",
			rawUserText: "帮我检查今天发版计划",
			recentConversation: [],
		});
		expect(first.ok).toBe(true);
		if (first.ok) {
			expect(first.data.action).toBe("inject");
			expect(first.data.meta?.kind).toBe("session");
			expect(first.data.wrappedText).toContain("[VCP_BRIDGE_CTX_START");
			expect(first.data.wrappedText).toContain("你是 Kerr");
			expect(first.data.wrappedText).toContain("昨夜修完 OAuth2 403 门禁");
			expect(first.data.session?.lastSeenOneRingId).toBe(10);
		}

		// Stage 2: 次轮 PreInvocation 召回记忆 + metaFormula + OneRing 增量（水位 10 -> 12）
		const second = await ctrl.handle({
			type: "vcp:prepare-send",
			conversationId: "conv-1",
			rawUserText: "昨晚 OAuth2 403 具体改了哪几个方法？",
			recentConversation: [{ role: "user", content: "帮我检查今天发版计划" }],
		});
		expect(second.ok).toBe(true);
		if (second.ok) {
			expect(second.data.action).toBe("inject");
			expect(second.data.meta?.kind).toBe("recall");
			expect(second.data.meta?.recallCount).toBe(1);
			expect(second.data.meta?.oneRingDelta).toBe(1);
			expect(second.data.meta?.hasMetaFormula).toBe(true);
			expect(second.data.wrappedText).toContain("盘中跨端新增结论");
			expect(second.data.session?.lastSeenOneRingId).toBe(12);
		}

		// 连续完全相同输入应被输入哈希防重跳过
		const dup = await ctrl.handle({
			type: "vcp:prepare-send",
			conversationId: "conv-1",
			rawUserText: "昨晚 OAuth2 403 具体改了哪几个方法？",
			recentConversation: [],
		});
		expect(dup.ok).toBe(true);
		if (dup.ok) {
			expect(dup.data.action).toBe("passthrough");
		}

		// Stage 4: TurnEnd 同步 OneRing 并用 inserted[].id 推水位到 14，防同轮重放
		const turn1 = await ctrl.handle({
			type: "vcp:turn-ended",
			conversationId: "conv-1",
			userText: "昨晚 OAuth2 403 具体改了哪几个方法？",
			assistantText: "移除了 6 个业务方法的 assertNotOAuthRestricted。\n```ts\nconst x = 1;\n```",
			turnIndex: 2,
		});
		expect(turn1.ok).toBe(true);
		if (turn1.ok) {
			expect(turn1.data.synced).toBe(true);
			expect(turn1.data.latestMessageId).toBe(14);
		}
		expect(sdk.vcpBridge.recordOneRing).toHaveBeenCalledWith(
			expect.objectContaining({
				agentName: "Kerr",
				frontendSource: "GeminiWeb",
				assistantText: expect.stringContaining("[代码块已略]"),
			}),
			expect.anything(),
		);

		const turn1Dup = await ctrl.handle({
			type: "vcp:turn-ended",
			conversationId: "conv-1",
			userText: "昨晚 OAuth2 403 具体改了哪几个方法？",
			assistantText: "移除了 6 个业务方法的 assertNotOAuthRestricted。\n```ts\nconst x = 1;\n```",
			turnIndex: 2,
		});
		expect(turn1Dup.ok).toBe(true);
		if (turn1Dup.ok) {
			expect(turn1Dup.data.synced).toBe(false);
			expect(turn1Dup.data.skippedReason).toBe("duplicate-turn");
		}
	});

	it("supports draft session migration and enforces 200-session LRU cap", async () => {
		const storage = new BridgeStorage(createMemoryStorage());
		for (let i = 0; i < 5; i++) {
			await storage.upsertSession(
				`c-${i}`,
				{
					conversationId: `c-${i}`,
					agentName: "Kerr",
					sessionInitialized: true,
					lastSeenOneRingId: i,
					recentInjected: [],
					turnSeq: i,
					lastRecalledInputHash: "",
					lastSyncedTurnHash: "",
					paused: false,
					updatedAt: i,
				},
				3,
			);
		}
		const map = await storage.loadSessionsMap();
		expect(Object.keys(map).length).toBe(3);

		await storage.upsertSession("draft-abc", {
			conversationId: "draft-abc",
			agentName: "Kerr",
			sessionInitialized: true,
			lastSeenOneRingId: 88,
			recentInjected: [],
			turnSeq: 1,
			lastRecalledInputHash: "",
			lastSyncedTurnHash: "",
			paused: false,
			updatedAt: Date.now(),
		});
		const migrated = await storage.migrateSession("draft-abc", "real-conv-99");
		expect(migrated?.conversationId).toBe("real-conv-99");
		expect(migrated?.lastSeenOneRingId).toBe(88);
		expect(await storage.getSession("draft-abc")).toBeNull();
	});
});
