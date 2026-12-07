import { describe, expect, it, vi } from "vitest";
import type { ActorContext } from "@vcpdeck/shared";
import type { TaskInfo } from "@vcpdeck/shared";
import { A2aService } from "./a2a.service.js";

const ACTOR: ActorContext = {
	identityId: "i1",
	displayName: "Admin",
	isAdmin: true,
	credentialId: null,
	sessionId: null,
	source: "cli",
	requestId: "req-1",
};

function taskInfo(overrides: Partial<TaskInfo> = {}): TaskInfo {
	return {
		id: "t1",
		contextId: "c1",
		state: "submitted",
		agentId: "reviewer",
		intent: "x",
		acceptanceCriteria: [],
		constraints: {},
		artifacts: [],
		createdAt: "2026-10-18T00:00:00.000Z",
		updatedAt: "2026-10-18T00:00:00.000Z",
		...overrides,
	};
}

function makeService() {
	const tasks = {
		createTask: vi.fn(async () => taskInfo()),
		appendUserTurn: vi.fn(async () => ({})),
		getTask: vi.fn(async () => taskInfo()),
		appendAgentTurn: vi.fn(async () => ({})),
		listTurns: vi.fn(async () => [] as Array<Record<string, unknown>>),
		listTasks: vi.fn(async () => ({
			data: [taskInfo()],
			total: 1,
			page: 1,
			pageSize: 20,
			totalPages: 1,
		})),
		cancelTask: vi.fn(async () => taskInfo({ state: "canceled" })),
		transition: vi.fn(async () => taskInfo({ state: "working" })),
	};
	const agents = {
		agentCard: vi.fn(async () => ({ name: "hub" })),
	};
	return {
		tasks,
		agents,
		service: new A2aService(tasks as never, agents as never),
	};
}

describe("A2aService", () => {
	it("GetTask 返回 status.state 而不是内部 state", async () => {
		const { service } = makeService();
		const response = await service.rpc(
			{ jsonrpc: "2.0", id: 2, method: "GetTask", params: { id: "t1" } },
			ACTOR,
		);
		expect(response).toMatchObject({
			jsonrpc: "2.0",
			id: 2,
			result: {
				id: "t1",
				status: { state: "TASK_STATE_SUBMITTED" },
			},
		});
		if ("result" in response) {
			expect(response.result).not.toHaveProperty("state");
		}
	});

	it("SendMessage 新任务使用 metadata.agentId 创建 Task", async () => {
		const { service, tasks } = makeService();
		await service.rpc(
			{
				jsonrpc: "2.0",
				id: 1,
				method: "SendMessage",
				params: {
					message: { messageId: "m1", role: "user", parts: [{ text: "x" }] },
					metadata: {
						agentId: "reviewer",
						intent: "修复",
						acceptanceCriteria: ["test"],
					},
				},
			},
			ACTOR,
		);
		expect(tasks.createTask).toHaveBeenCalledWith(
			expect.objectContaining({ agentId: "reviewer", intent: "修复" }),
			ACTOR,
		);
	});

	it("ListTasks 把 wire status 映射回内部 state", async () => {
		const { service, tasks } = makeService();
		await service.rpc(
			{
				jsonrpc: "2.0",
				id: 3,
				method: "ListTasks",
				params: { status: "TASK_STATE_WORKING", pageSize: 10 },
			},
			ACTOR,
		);
		expect(tasks.listTasks).toHaveBeenCalledWith(
			expect.objectContaining({ state: "working" }),
			1,
			10,
		);
	});

	it("GetTask 把 outbound 轮次组装成 history（agent 回复可读回）", async () => {
		const { service, tasks } = makeService();
		tasks.listTurns.mockResolvedValue([
			{
				seq: 1,
				direction: "inbound",
				messageId: "m1",
				content: null, // 输入侧刻意不存正文
				summary: "去修复失败测试", // 用摘要回填，保证多轮上下文不断
			},
			{
				seq: 2,
				direction: "outbound",
				messageId: "am-1",
				content: "A2A结果回传验证成功。",
			},
		]);

		const response = await service.rpc(
			{ jsonrpc: "2.0", id: 4, method: "GetTask", params: { id: "t1" } },
			ACTOR,
		);

		if ("result" in response) {
			const history = (response.result as { history?: unknown[] }).history;
			expect(history).toHaveLength(2);
			// user 回合用 summary 回填（不暴露整段 prompt）
			expect(history?.[0]).toMatchObject({
				messageId: "m1",
				role: "user",
				parts: [{ text: "去修复失败测试" }],
			});
			expect(history?.[1]).toMatchObject({
				messageId: "am-1",
				role: "agent",
				parts: [{ text: "A2A结果回传验证成功。" }],
			});
		}
	});

	it("historyLength 保留最近 N 条", async () => {
		const { service, tasks } = makeService();
		tasks.listTurns.mockResolvedValue([
			{ seq: 1, direction: "outbound", messageId: "a1", content: "一" },
			{ seq: 2, direction: "outbound", messageId: "a2", content: "二" },
			{ seq: 3, direction: "outbound", messageId: "a3", content: "三" },
		]);

		const response = await service.rpc(
			{
				jsonrpc: "2.0",
				id: 5,
				method: "GetTask",
				params: { id: "t1", historyLength: 2 },
			},
			ACTOR,
		);
		if ("result" in response) {
			const history = (response.result as { history?: Array<{ messageId: string }> })
				.history;
			expect(history?.map((item) => item.messageId)).toEqual(["a2", "a3"]);
		}
	});

	it("SendMessage 新任务开启 VcpBridge 时会前置注入近期记忆与 OneRing 上下文", async () => {
		const { tasks, agents } = makeService();
		const dispatch = {
			start: vi.fn(async () => undefined),
			prompt: vi.fn(async () => undefined),
			resolvePermission: vi.fn(async () => undefined),
		};
		const audit = { record: vi.fn(async () => undefined) };
		const vcpBridge = {
			buildA2aStartupContext: vi.fn(
				async () => '<vcp_context agent="Kerr">\n### OneRing 近期跨端流水\n- [VCPChat] hi\n</vcp_context>',
			),
		};
		const service = A2aService.withDeps(
			tasks as never,
			agents as never,
			dispatch as never,
			audit,
			vcpBridge,
		);
		await service.rpc(
			{
				jsonrpc: "2.0",
				id: 9,
				method: "SendMessage",
				params: {
					message: {
						messageId: "m-ctx",
						role: "user",
						parts: [{ text: "继续完成接口联调" }],
					},
					metadata: {
						agentId: "Kerr",
						intent: "联调接口",
					},
				},
			},
			ACTOR,
		);
		expect(vcpBridge.buildA2aStartupContext).toHaveBeenCalledWith(
			["Kerr"],
			"联调接口\n继续完成接口联调",
		);
		expect(dispatch.start).toHaveBeenCalledWith(
			"t1",
			'<vcp_context agent="Kerr">\n### OneRing 近期跨端流水\n- [VCPChat] hi\n</vcp_context>\n\n继续完成接口联调',
		);
	});
});
