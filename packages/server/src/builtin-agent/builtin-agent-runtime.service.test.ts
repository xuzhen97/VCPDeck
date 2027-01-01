import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuiltinAgentSpecInfo, ResolvedAgentPlacement } from "@vcpdeck/shared";
import * as llmClient from "../llm-provider/llm-client.js";
import { BuiltinAgentRuntimeService } from "./builtin-agent-runtime.service.js";
import { BuiltinAgentSchedulerService } from "./builtin-agent-scheduler.service.js";

describe("BuiltinAgentRuntimeService & Scheduler", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	function createHarness() {
		const stateStore = new Map<string, unknown>();
		const spec: BuiltinAgentSpecInfo = {
			id: "ba_1",
			slug: "bili-radar",
			name: "B站方向雷达",
			description: "",
			scope: "global",
			targetClientId: null,
			scriptRunnerClientId: "c1",
			modelProfileId: "llm_small",
			fallbackModelProfileId: null,
			systemPrompt: "盯盘 B 站更新",
			toolPolicy: {
				allowExec: false,
				allowFiles: false,
				allowFeatures: false,
				allowNotify: false,
				allowProposeScript: true,
				mcpTools: [],
			},
			budget: {
				maxSteps: 4,
				maxDurationSec: 60,
				maxToolOutputBytes: 4096,
				maxConsecutiveErrors: 2,
			},
			escalationPolicy: {
				emitEventBus: true,
				notifyChannelSlug: null,
				escalateOnFailure: true,
				escalateOnInputRequired: true,
			},
			scheduleCron: "*/5 * * * *",
			scheduleEnabled: true,
			lastScheduledAt: null,
			lastRunTaskId: null,
			enabled: true,
			placementId: "ap_1",
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		};

		const transitions: Array<{ taskId: string; state: string }> = [];
		const turns: Array<{ taskId: string; text: string }> = [];

		const prisma = {
			builtinAgentSpec: {
				update: vi.fn(async () => ({})),
				findMany: vi.fn(async () => [spec]),
			},
			agentPlacement: {
				findUnique: vi.fn(async () => ({ id: "ap_1" })),
			},
			task: {
				count: vi.fn(async () => 0),
			},
			taskArtifact: {
				create: vi.fn(async () => ({})),
			},
		};
		const specs = {
			get: vi.fn(async () => spec),
			getState: vi.fn(async (_id: string, key: string) =>
				stateStore.has(key)
					? { agentSpecId: "ba_1", key, value: stateStore.get(key), updatedAt: "" }
					: null,
			),
			setState: vi.fn(async (_id: string, input: { key: string; value: unknown }) => {
				stateStore.set(input.key, input.value);
				return { agentSpecId: "ba_1", key: input.key, value: input.value, updatedAt: "" };
			}),
			listStates: vi.fn(async () => []),
		};
		const llms = {
			resolveRuntimeSpec: vi.fn(async () => ({
				id: "llm_small",
				slug: "small-flash",
				name: "Flash",
				tier: "small" as const,
				protocol: "openai-compatible" as const,
				baseUrl: "https://api.example.com/v1",
				model: "gemini-flash",
				apiKey: "sk-1",
				timeoutMs: 10000,
				maxOutputTokens: 1024,
				temperature: 0,
				fetcher: globalThis.fetch,
			})),
		};
		const tasks = {
			createAttempt: vi.fn(async () => ({ attemptId: "att_1" })),
			finishAttempt: vi.fn(async () => undefined),
			transition: vi.fn(async (taskId: string, state: string) => {
				transitions.push({ taskId, state });
				return { state };
			}),
			appendAgentTurn: vi.fn(async (taskId: string, _msgId: string, text: string) => {
				turns.push({ taskId, text });
				return { id: "t1" };
			}),
			createTask: vi.fn(async () => ({ id: "task_cron_1" })),
			appendUserTurn: vi.fn(async () => ({ id: "u1" })),
		};
		const scripts = {
			listActiveForAgent: vi.fn(async () => [
				{
					script: {
						id: "ss_1",
						agentSpecId: "ba_1",
						slug: "fetch-bili",
						name: "拉B站",
						summary: "拉更新",
						runnerClientId: "c1",
						runtime: "python3" as const,
						status: "active" as const,
						activeVersion: 1,
						latestVersion: 1,
						featureId: null,
						createdAt: "",
						updatedAt: "",
					},
					version: {
						id: "sv_1",
						scriptId: "ss_1",
						version: 1,
						sourceCode: "print(1)",
						sha256: "abc",
						inputSchema: {},
						outputHint: "json",
						verifyArgs: {},
						sourceTaskId: null,
						verifyStatus: "passed" as const,
						verifyEvidence: "ok",
						verifiedAt: "",
						approvedByName: "admin",
						approvedAt: "",
						changeNote: "",
						createdAt: "",
					},
				},
			]),
			executeActive: vi.fn(async () => ({
				ok: true,
				scriptId: "ss_1",
				slug: "fetch-bili",
				version: 1,
				runnerClientId: "c1",
				exitCode: 0,
				durationMs: 25,
				stdout: JSON.stringify({ items: [{ bvid: "BV1new" }] }),
				stderr: "",
				jobId: "j1",
				errorMessage: null,
			})),
		};

		const runtime = new BuiltinAgentRuntimeService(
			prisma as never,
			specs as never,
			llms as never,
			tasks as never,
			undefined,
			scripts as never,
		);
		return { runtime, prisma, specs, tasks, scripts, transitions, turns, stateStore };
	}

	it("优先注入已转正固化脚本作为快路径工具，并写游标收口", async () => {
		const h = createHarness();
		let round = 0;
		vi.spyOn(llmClient, "invokeLlmChat").mockImplementation(async (req) => {
			round += 1;
			if (round === 1) {
				expect(req.tools?.some((t) => t.name === "script__fetch-bili")).toBe(true);
				return {
					text: "",
					finishReason: "tool_calls",
					toolCalls: [
						{ id: "c1", name: "script__fetch-bili", arguments: { args: {} } },
					],
				};
			}
			if (round === 2) {
				return {
					text: "",
					finishReason: "tool_calls",
					toolCalls: [
						{
							id: "c2",
							name: "state_set",
							arguments: { key: "last_bvid", value: "BV1new" },
						},
					],
				};
			}
			return {
				text: "发现 1 条新视频 BV1new，已更新游标。",
				finishReason: "stop",
				toolCalls: [],
			};
		});

		const placement: ResolvedAgentPlacement = {
			id: "ap_1",
			agentId: "bili-radar",
			adapter: "builtin",
			clientId: null,
			builtinSpecId: "ba_1",
			command: "builtin",
			args: [],
			cwd: ".",
			workspaceRoots: [],
			skills: [],
		};

		await h.runtime.startTask("task_1", placement, "拉取最新动态");
		await vi.waitFor(() => {
			expect(h.transitions.some((t) => t.state === "completed")).toBe(true);
		});

		expect(h.scripts.executeActive).toHaveBeenCalledTimes(1);
		expect(h.stateStore.get("last_bvid")).toBe("BV1new");
		expect(h.turns[0]?.text).toContain("BV1new");
	});

	it("支持 Cron 定时触发与在途任务防重入跳过", async () => {
		const h = createHarness();
		vi.spyOn(llmClient, "invokeLlmChat").mockResolvedValue({
			text: "无新内容",
			finishReason: "stop",
			toolCalls: [],
		});
		const scheduler = new BuiltinAgentSchedulerService(
			h.prisma as never,
			h.runtime,
		);

		const hitDate = new Date(2027, 0, 1, 10, 5);
		const first = await scheduler.tick(hitDate);
		expect(first).toBe(1);

		// 若仍有在途 Task，则防重入跳过
		h.prisma.task.count.mockResolvedValueOnce(1);
		const skipped = await scheduler.tick(new Date(2027, 0, 1, 10, 10));
		expect(skipped).toBe(0);
	});
});
