import type { VcpDeckClient } from "@vcpdeck/sdk";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { MachineProjectForgePanel } from "./machine-projectforge-panel";
import { ProjectForgePage } from "./projectforge-page";

describe("ProjectForge Frontend Pages", () => {
	it("renders cross-machine ProjectForgePage with online/offline states and audit toggle", async () => {
		const sdk = {
			auth: {
				me: vi.fn(async () => ({
					id: "id-admin",
					username: "admin",
					displayName: "Admin",
					isAdmin: true,
					disabledAt: null,
					createdAt: "2026-12-07T00:00:00.000Z",
				})),
			},
			projectforge: {
				listClients: vi.fn(async () => [
					{
						clientId: "c1",
						name: "alpha-win",
						online: true,
						projectCount: 1,
						projectforge: {
							available: true,
							protocolVersion: 1,
							serviceSchemaVersion: 5,
							binaryFound: true,
							workspaceCount: 2,
						},
					},
					{
						clientId: "c2",
						name: "beta-linux",
						online: false,
						projectCount: 1,
						projectforge: {
							available: false,
							protocolVersion: 1,
							binaryFound: false,
							workspaceCount: 0,
							code: "BINARY_NOT_FOUND",
						},
					},
				]),
				listProjects: vi.fn(async () => ({
					data: [
						{
							clientId: "c1",
							clientName: "alpha-win",
							clientOnline: true,
							projectId: "p101",
							name: "distributed-pf",
							workspaceId: "ws_1",
							workspaceAlias: "repo",
							status: "active",
							deletedAt: null,
							todoDone: 2,
							todoTotal: 4,
							hasReport: false,
							latestBatchId: 3,
							latestReason: "refactor broker",
							updatedAt: "2026-12-07T08:00:00.000Z",
							syncedAt: "2026-12-07T08:00:00.000Z",
						},
						{
							clientId: "c2",
							clientName: "beta-linux",
							clientOnline: false,
							projectId: "p202",
							name: "offline-service",
							workspaceId: "ws_2",
							workspaceAlias: "svc",
							status: "accepted",
							deletedAt: null,
							todoDone: 5,
							todoTotal: 5,
							hasReport: true,
							latestBatchId: 9,
							latestReason: "done",
							updatedAt: "2026-12-06T12:00:00.000Z",
							syncedAt: "2026-12-06T12:00:00.000Z",
						},
					],
					total: 2,
					page: 1,
					pageSize: 20,
					totalPages: 1,
				})),
				listAudits: vi.fn(async () => ({
					data: [
						{
							id: "a1",
							clientId: "c1",
							command: "EditCode",
							projectId: "p101",
							actorName: "Kerr",
							ok: true,
							errorCode: null,
							durationMs: 45,
							createdAt: "2026-12-07T08:00:00.000Z",
						},
					],
					total: 1,
					page: 1,
					pageSize: 20,
					totalPages: 1,
				})),
				getLocalAuth: vi.fn(async (opts?: { reveal?: boolean }) => ({
					configured: true,
					version: 1,
					tokenPreview: "vcp_pf_abc...1234",
					...(opts?.reveal ? { token: "vcp_pf_abcdef12345678901234" } : {}),
					updatedAt: "2026-12-14T09:00:00.000Z",
					updatedBy: "admin",
				})),
				rotateLocalAuth: vi.fn(async () => ({
					configured: true,
					version: 2,
					tokenPreview: "vcp_pf_xyz...9999",
					token: "vcp_pf_xyz98765432109879999",
					updatedAt: "2026-12-14T09:05:00.000Z",
					updatedBy: "admin",
					connectedSyncedClients: 2,
				})),
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter initialEntries={["/projectforge"]}>
				<SdkProvider client={sdk}>
					<AuthProvider>
						<ProjectForgePage />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("distributed-pf")).toBeInTheDocument();
		expect(screen.getByText("offline-service")).toBeInTheDocument();
		expect(screen.getByText("进入施工台")).toBeInTheDocument();
		expect(screen.getByText("查看摘要")).toBeInTheDocument();
		expect(screen.getByText("本机直连凭证（全集群统一）")).toBeInTheDocument();
		expect(screen.getByText("vcp_pf_abc...1234")).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: "显示 Token" }));
		expect(
			await screen.findByText("vcp_pf_abcdef12345678901234"),
		).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: "轮换 Token" }));
		expect(
			await screen.findByText(/已轮换统一 Token（v2），并同步至 2 台在线机器/),
		).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: "控制面审计" }));
		expect(await screen.findByText("EditCode")).toBeInTheDocument();
		expect(screen.getByText(/45ms/)).toBeInTheDocument();
	});

	it("renders MachineProjectForgePanel with Todos, Timeline, Diff and SubmitReport", async () => {
		const invoke = vi.fn(async (_clientId: string, command: string) => {
			if (command === "GetProject") {
				return {
					details: {
						project: { id: "p101", name: "demo-proj", report: "# Report" },
						todos: [{ seq: 1, title: "实现路由", status: "pending" }],
						stats: { nodeCount: 2, fileCount: 1, added: 10, removed: 2 },
						timeline: [
							{
								id: 1,
								kind: "edit",
								reason: "initial edit",
								maid: "Kerr",
								nodeCount: 2,
								added: 10,
								removed: 2,
							},
						],
					},
				};
			}
			if (command === "GetNodeDiff") {
				return {
					content: [{ type: "text", text: "--- a/a.ts\n+++ b/a.ts\n+const ok = true;" }],
				};
			}
			if (command === "SearchHistory") {
				return {
					details: {
						command: "SearchHistory",
						count: 1,
						nodes: [
							{
								id: 10,
								batch_id: 1,
								op: "edit",
								file_path: "src/a.ts",
								reason: "fix edge",
								maid: "Kerr",
							},
						],
					},
				};
			}
			return { ok: true };
		});

		const sdk = {
			projectforge: {
				listProjects: vi.fn(async () => ({
					data: [
						{
							clientId: "c1",
							clientName: "alpha",
							clientOnline: true,
							projectId: "p101",
							name: "demo-proj",
							workspaceId: "ws_1",
							workspaceAlias: "repo",
							status: "active",
							deletedAt: null,
							todoDone: 0,
							todoTotal: 1,
							hasReport: false,
							latestBatchId: 1,
							latestReason: "initial edit",
							updatedAt: "2026-12-07T08:00:00.000Z",
							syncedAt: "2026-12-07T08:00:00.000Z",
						},
					],
					total: 1,
					page: 1,
					pageSize: 100,
					totalPages: 1,
				})),
				listWorkspaces: vi.fn(async () => [
					{
						id: "ws_1",
						alias: "repo",
						path: "D:/repo",
						enabled: true,
						createdAt: "2026-12-07T00:00:00Z",
						updatedAt: "2026-12-07T00:00:00Z",
					},
				]),
				invoke,
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter initialEntries={["/machines/c1/projectforge?projectId=p101"]}>
				<SdkProvider client={sdk}>
					<Routes>
						<Route
							path="/machines/:clientId/:tab?"
							element={
								<MachineProjectForgePanel
									clientId="c1"
									client={{
										clientId: "c1",
										name: "alpha",
										hostname: "ALPHA",
										os: "win32",
										cpuModel: "CPU",
										totalMemMB: 8192,
										clientVersion: "0.35.0",
										launcherVersion: "0.35.0",
										online: true,
										cpuPercent: 5,
										memPercent: 20,
										disks: [],
										lastHeartbeatAt: "2026-12-07T08:00:00.000Z",
										capabilities: ["projectforge"],
										capabilityDetails: {
											projectforge: {
												available: true,
												protocolVersion: 1,
												serviceSchemaVersion: 5,
												binaryFound: true,
												workspaceCount: 1,
											},
										},
									}}
								/>
							}
						/>
					</Routes>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("实现路由")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "完成" }));
		expect(invoke).toHaveBeenCalledWith("c1", "UpdateTodos", {
			projectId: "p101",
			done: [1],
		});

		await userEvent.click(screen.getByRole("button", { name: /开发脉络/ }));
		expect(await screen.findByText("initial edit")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "查看 Diff" }));
		expect(await screen.findByText("+const ok = true;")).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: /历史检索/ }));
		await userEvent.type(screen.getByPlaceholderText(/操作者/), "Kerr");
		await userEvent.selectOptions(screen.getByLabelText("操作类型"), "edit");
		await userEvent.click(screen.getByRole("button", { name: "检索历史" }));
		expect(invoke).toHaveBeenCalledWith("c1", "SearchHistory", {
			projectId: "p101",
			byMaid: "Kerr",
			op: "edit",
			limit: 30,
		});
		expect(await screen.findByText("src/a.ts")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "单文件回退" }));
		expect(invoke).toHaveBeenCalledWith("c1", "Rollback", {
			projectId: "p101",
			node: 10,
			mode: "before",
			dryRun: false,
			reason: "单文件回退 n10 (src/a.ts)",
		});

		await userEvent.click(screen.getByRole("button", { name: /验收报告/ }));
		expect(await screen.findByRole("heading", { name: "Report" })).toBeInTheDocument();
	});

	it("refreshes both project list summary and right-hand Todo detail on refresh click without duplicate initial overview fetch", async () => {
		let phase = 1;
		const invoke = vi.fn(async (_clientId: string, command: string) => {
			if (command === "GetProject") {
				return {
					details: {
						project: { id: "p101", name: "demo-proj" },
						todos: [
							{
								seq: 1,
								title: "第一项任务",
								status: phase === 1 ? "pending" : "done",
							},
							{ seq: 2, title: "第二项任务", status: "pending" },
						],
						stats: { nodeCount: phase === 1 ? 0 : 3, fileCount: phase === 1 ? 0 : 2, added: 0, removed: 0 },
						timeline: [],
					},
				};
			}
			return { ok: true };
		});
		const listProjects = vi.fn(async () => ({
			data: [
				{
					clientId: "c1",
					clientName: "alpha",
					clientOnline: true,
					projectId: "p101",
					name: "demo-proj",
					workspaceId: "ws_1",
					workspaceAlias: "repo",
					status: "active",
					deletedAt: null,
					todoDone: phase === 1 ? 0 : 1,
					todoTotal: 2,
					hasReport: false,
					latestBatchId: null,
					latestReason: null,
					updatedAt: "2026-12-08T06:57:00.000Z",
					syncedAt: "2026-12-08T06:57:00.000Z",
				},
			],
			total: 1,
			page: 1,
			pageSize: 100,
			totalPages: 1,
		}));

		const sdk = {
			projectforge: {
				listProjects,
				listWorkspaces: vi.fn(async () => []),
				invoke,
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter initialEntries={["/machines/c1/projectforge"]}>
				<SdkProvider client={sdk}>
					<Routes>
						<Route
							path="/machines/:clientId/:tab?"
							element={
								<MachineProjectForgePanel
									clientId="c1"
									client={{
										clientId: "c1",
										name: "alpha",
										hostname: "ALPHA",
										os: "win32",
										cpuModel: "CPU",
										totalMemMB: 8192,
										clientVersion: "0.36.4",
										launcherVersion: "0.36.4",
										online: true,
										cpuPercent: 5,
										memPercent: 20,
										disks: [],
										lastHeartbeatAt: "2026-12-08T06:57:00.000Z",
										capabilities: ["projectforge"],
										capabilityDetails: {
											projectforge: {
												available: true,
												protocolVersion: 1,
												serviceSchemaVersion: 5,
												binaryFound: true,
												workspaceCount: 1,
											},
										},
									}}
								/>
							}
						/>
					</Routes>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("第一项任务")).toBeInTheDocument();
		expect(screen.getByText("Todo 0/2")).toBeInTheDocument();
		expect(listProjects).toHaveBeenCalledTimes(1);

		phase = 2;
		await userEvent.click(screen.getByRole("button", { name: "刷新" }));

		expect(await screen.findByText("Todo 1/2")).toBeInTheDocument();
		expect(await screen.findByText("done")).toBeInTheDocument();
		expect(invoke).toHaveBeenCalledTimes(2);
	});

	it("supports single and batch delete only for online accepted projects", async () => {
		const invoke = vi.fn(async () => ({ ok: true }));
		const sdk = {
			auth: {
				me: vi.fn(async () => ({
					id: "id-admin",
					username: "admin",
					displayName: "Admin",
					isAdmin: true,
					disabledAt: null,
					createdAt: "2026-12-07T00:00:00.000Z",
				})),
			},
			projectforge: {
				listClients: vi.fn(async () => [
					{
						clientId: "c1",
						name: "alpha-win",
						online: true,
						projectCount: 3,
						projectforge: {
							available: true,
							protocolVersion: 1,
							serviceSchemaVersion: 5,
							binaryFound: true,
							workspaceCount: 1,
						},
					},
					{
						clientId: "c2",
						name: "beta-linux",
						online: false,
						projectCount: 1,
						projectforge: {
							available: false,
							protocolVersion: 1,
							binaryFound: false,
							workspaceCount: 0,
						},
					},
				]),
				listProjects: vi.fn(async () => ({
					data: [
						{
							clientId: "c1",
							clientName: "alpha-win",
							clientOnline: true,
							projectId: "p_active",
							name: "active-work",
							workspaceId: "ws_1",
							workspaceAlias: "repo",
							status: "active",
							deletedAt: null,
							todoDone: 1,
							todoTotal: 3,
							hasReport: false,
							latestBatchId: 1,
							latestReason: "wip",
							updatedAt: "2026-12-17T08:00:00.000Z",
							syncedAt: "2026-12-17T08:00:00.000Z",
						},
						{
							clientId: "c1",
							clientName: "alpha-win",
							clientOnline: true,
							projectId: "p_acc_1",
							name: "accepted-one",
							workspaceId: "ws_1",
							workspaceAlias: "repo",
							status: "accepted",
							deletedAt: null,
							todoDone: 4,
							todoTotal: 4,
							hasReport: true,
							latestBatchId: 4,
							latestReason: "done 1",
							updatedAt: "2026-12-16T08:00:00.000Z",
							syncedAt: "2026-12-16T08:00:00.000Z",
						},
						{
							clientId: "c1",
							clientName: "alpha-win",
							clientOnline: true,
							projectId: "p_acc_2",
							name: "accepted-two",
							workspaceId: "ws_1",
							workspaceAlias: "repo",
							status: "accepted",
							deletedAt: null,
							todoDone: 2,
							todoTotal: 2,
							hasReport: true,
							latestBatchId: 2,
							latestReason: "done 2",
							updatedAt: "2026-12-15T08:00:00.000Z",
							syncedAt: "2026-12-15T08:00:00.000Z",
						},
						{
							clientId: "c2",
							clientName: "beta-linux",
							clientOnline: false,
							projectId: "p_off_acc",
							name: "offline-accepted",
							workspaceId: "ws_2",
							workspaceAlias: "svc",
							status: "accepted",
							deletedAt: null,
							todoDone: 1,
							todoTotal: 1,
							hasReport: true,
							latestBatchId: 1,
							latestReason: "offline done",
							updatedAt: "2026-12-14T08:00:00.000Z",
							syncedAt: "2026-12-14T08:00:00.000Z",
						},
					],
					total: 4,
					page: 1,
					pageSize: 20,
					totalPages: 1,
				})),
				listAudits: vi.fn(async () => ({
					data: [],
					total: 0,
					page: 1,
					pageSize: 20,
					totalPages: 0,
				})),
				getLocalAuth: vi.fn(async () => ({
					configured: true,
					version: 1,
					tokenPreview: "vcp_pf_abc...1234",
				})),
				invoke,
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter initialEntries={["/projectforge"]}>
				<SdkProvider client={sdk}>
					<AuthProvider>
						<ProjectForgePage />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("accepted-one")).toBeInTheDocument();

		// 施工中与离线已验收不可勾选、无单条删除按钮
		expect(screen.getByLabelText("选择工程 active-work")).toBeDisabled();
		expect(screen.getByLabelText("选择工程 offline-accepted")).toBeDisabled();
		expect(
			screen.queryByRole("button", { name: "删除工程 active-work" }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "删除工程 offline-accepted" }),
		).not.toBeInTheDocument();

		// 在线已验收支持单条删除
		await userEvent.click(
			screen.getByRole("button", { name: "删除工程 accepted-one" }),
		);
		expect(await screen.findByText("确认删除已验收 V工程")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "确认删除" }));
		expect(invoke).toHaveBeenCalledWith("c1", "DeleteProjects", {
			projectIds: ["p_acc_1"],
		});

		// 全选当前页已验收并批量删除（同机器一次合并发送）
		await userEvent.click(screen.getByLabelText("全选当前页已验收工程"));
		await userEvent.click(
			screen.getByRole("button", { name: /批量删除 \(2\)/ }),
		);
		expect(
			await screen.findByText("确认批量删除 2 个已验收 V工程"),
		).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "确认删除" }));
		expect(invoke).toHaveBeenLastCalledWith("c1", "DeleteProjects", {
			projectIds: ["p_acc_1", "p_acc_2"],
		});
		expect(await screen.findByText("已删除 2 个已验收工程")).toBeInTheDocument();
	});
});
