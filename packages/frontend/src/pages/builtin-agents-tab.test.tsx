import type { VcpDeckClient } from "@vcpdeck/sdk";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { BuiltinAgentsTab } from "./builtin-agents-tab";
import { SolidifiedScriptsTab } from "./solidified-scripts-tab";

const identity = {
	id: "i1",
	username: "admin",
	displayName: "管理员",
	isAdmin: true,
	disabledAt: null,
	createdAt: "2026-07-26T00:00:00.000Z",
};

describe("BuiltinAgentsTab & SolidifiedScriptsTab", () => {
	it("渲染特化子 Agent 并支持一键触发执行", async () => {
		const trigger = vi.fn(async () => ({
			taskId: "task_99",
			agentSlug: "bili-radar",
		}));
		const onTriggerCreated = vi.fn();
		const client = {
			auth: { me: async () => identity },
			builtinAgents: {
				list: vi.fn(async () => ({
					data: [
						{
							id: "ba_1",
							slug: "bili-radar",
							name: "B站更新雷达",
							description: "小模型定时盯盘",
							scope: "global",
							targetClientId: null,
							scriptRunnerClientId: "c1",
							modelProfileId: "llm_small",
							fallbackModelProfileId: null,
							systemPrompt: "",
							toolPolicy: {
								allowExec: false,
								allowFiles: false,
								allowFeatures: true,
								allowNotify: true,
								allowProposeScript: true,
								mcpTools: [],
							},
							budget: {
								maxSteps: 15,
								maxDurationSec: 300,
								maxToolOutputBytes: 8192,
								maxConsecutiveErrors: 3,
							},
							escalationPolicy: {
								emitEventBus: true,
								notifyChannelSlug: null,
								escalateOnFailure: true,
								escalateOnInputRequired: true,
							},
							scheduleCron: "*/30 * * * *",
							scheduleEnabled: true,
							lastScheduledAt: null,
							lastRunTaskId: null,
							enabled: true,
							placementId: "ap_1",
							createdAt: "",
							updatedAt: "",
						},
					],
					total: 1,
					page: 1,
					pageSize: 100,
					totalPages: 1,
				})),
				trigger,
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter>
				<SdkProvider client={client}>
					<AuthProvider>
						<BuiltinAgentsTab onTriggerCreated={onTriggerCreated} />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("B站更新雷达")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "立即执行" }));
		await waitFor(() => {
			expect(trigger).toHaveBeenCalledWith("ba_1", {});
			expect(onTriggerCreated).toHaveBeenCalledWith("task_99");
		});
	});

	it("展示待审批固化脚本并支持一键审批转正", async () => {
		const approve = vi.fn(async () => ({
			id: "ss_1",
			name: "B站拉取",
			activeVersion: 1,
		}));
		const client = {
			auth: { me: async () => identity },
			solidifiedScripts: {
				list: vi.fn(async () => ({
					data: [
						{
							id: "ss_1",
							agentSpecId: "ba_1",
							agentSlug: "bili-radar",
							slug: "fetch-bili",
							name: "B站拉取",
							summary: "提取最新视频",
							runnerClientId: "c1",
							runtime: "python3",
							status: "draft",
							activeVersion: null,
							latestVersion: 1,
							featureId: null,
							latestVersionInfo: {
								id: "sv_1",
								scriptId: "ss_1",
								version: 1,
								sourceCode: "print(1)",
								sha256: "abc",
								inputSchema: {},
								outputHint: "",
								verifyArgs: {},
								sourceTaskId: null,
								verifyStatus: "passed",
								verifyEvidence: "exit=0",
								verifiedAt: "",
								approvedByName: null,
								approvedAt: null,
								changeNote: "初始",
								createdAt: "",
							},
							createdAt: "",
							updatedAt: "",
						},
					],
					total: 1,
					page: 1,
					pageSize: 100,
					totalPages: 1,
				})),
				approve,
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter>
				<SdkProvider client={client}>
					<AuthProvider>
						<SolidifiedScriptsTab />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("B站拉取")).toBeInTheDocument();
		await userEvent.click(
			screen.getByRole("button", { name: "审批转正 v1" }),
		);
		await waitFor(() => {
			expect(approve).toHaveBeenCalledWith("ss_1", { version: 1 });
		});
	});
});
