import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { McpPage } from "./mcp-page";

function mockSdk(): VcpDeckClient {
	return {
		auth: {
			me: vi.fn().mockResolvedValue({
				id: "id-1",
				username: "admin",
				displayName: "Admin",
				isAdmin: true,
				disabledAt: null,
				createdAt: "2026-12-01T00:00:00.000Z",
			}),
			login: vi.fn(),
			logout: vi.fn(),
		},
		mcp: {
			profiles: {
				list: vi.fn().mockResolvedValue({
					data: [
						{
							id: "mcp-profile-default",
							slug: "default",
							name: "默认全功能网关",
							description: "lazy-meta",
							exposureMode: "lazy-meta",
							pinnedTools: [],
							maxOutputBytes: 16384,
							enabled: true,
							bindings: [
								{
									id: "b1",
									upstreamId: "mcp-upstream-vcpdeck",
									upstreamSlug: "vcpdeck",
									upstreamName: "VCPDeck 内建控制面",
									allowTools: [],
									denyTools: [],
								},
							],
							resolvedToolCount: 13,
							createdAt: "2026-12-01T00:00:00.000Z",
							updatedAt: "2026-12-01T00:00:00.000Z",
						},
					],
					total: 1,
					page: 1,
					pageSize: 100,
					totalPages: 1,
				}),
				resolvedTools: vi.fn(),
			},
			upstreams: {
				list: vi.fn().mockResolvedValue({
					data: [
						{
							id: "mcp-upstream-vcpdeck",
							slug: "vcpdeck",
							name: "VCPDeck 内建控制面",
							description: "",
							transport: "builtin",
							enabled: true,
							url: null,
							command: null,
							args: [],
							cwd: null,
							timeoutMs: 30000,
							publicHeaders: {},
							hasSecrets: false,
							secretHeaderNames: [],
							publicEnv: {},
							secretEnvNames: [],
							healthStatus: "healthy",
							lastSyncedAt: "2026-12-01T00:00:00.000Z",
							lastErrorCode: null,
							lastErrorMessage: null,
							toolCount: 13,
							createdAt: "2026-12-01T00:00:00.000Z",
							updatedAt: "2026-12-01T00:00:00.000Z",
						},
					],
					total: 1,
					page: 1,
					pageSize: 100,
					totalPages: 1,
				}),
				create: vi.fn().mockResolvedValue({}),
			},
			auditLogs: {
				list: vi.fn().mockResolvedValue({
					data: [],
					total: 0,
					page: 1,
					pageSize: 50,
					totalPages: 1,
				}),
			},
		},
	} as unknown as VcpDeckClient;
}

describe("McpPage", () => {
	it("renders profiles, upstreams, and audit tabs", async () => {
		const user = userEvent.setup();
		render(
			<SdkProvider client={mockSdk()}>
				<AuthProvider>
					<McpPage />
				</AuthProvider>
			</SdkProvider>,
		);

		await waitFor(() => {
			expect(screen.getByText("默认全功能网关")).toBeInTheDocument();
		});
		expect(screen.getByText("已聚合工具：13 个")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "上游服务（Upstreams）" }));
		await waitFor(() => {
			expect(screen.getByText("VCPDeck 内建控制面")).toBeInTheDocument();
		});

		await user.click(screen.getByRole("button", { name: "调用审计" }));
		await waitFor(() => {
			expect(screen.getByText("暂无调用记录")).toBeInTheDocument();
		});
	});

	it("supports audit log pagination, pageSize change, and status/slug filters", async () => {
		const user = userEvent.setup();
		const sdk = mockSdk();
		const listMock = vi.fn().mockImplementation(async (params) => {
			const page = params?.page ?? 1;
			const pageSize = params?.pageSize ?? 20;
			return {
				data: [
					{
						id: page === 1 ? 42 : 22,
						profileSlug: params?.profileSlug ?? "default",
						upstreamSlug: params?.upstreamSlug ?? "vcpdeck",
						toolName:
							page === 1 ? "vcpdeck__list_machines" : "vcpdeck__get_machine",
						identityId: "id-1",
						actorName: "admin",
						status: params?.status ?? "ok",
						errorCode: null,
						durationMs: 5,
						outputBytes: 1200,
						truncated: false,
						createdAt: "2026-12-02T05:00:00.000Z",
					},
				],
				total: 45,
				page,
				pageSize,
				totalPages: Math.max(1, Math.ceil(45 / pageSize)),
			};
		});
		(sdk.mcp.auditLogs.list as unknown as typeof listMock) = listMock;

		render(
			<SdkProvider client={sdk}>
				<AuthProvider>
					<McpPage />
				</AuthProvider>
			</SdkProvider>,
		);

		await user.click(screen.getByRole("button", { name: "调用审计" }));
		await waitFor(() => {
			expect(screen.getByText("第 1 / 3 页 · 共 45 条")).toBeInTheDocument();
		});
		expect(screen.getByText("vcpdeck__list_machines")).toBeInTheDocument();
		expect(listMock).toHaveBeenLastCalledWith(
			{
				page: 1,
				pageSize: 20,
				status: undefined,
				profileSlug: undefined,
				upstreamSlug: undefined,
			},
			expect.any(AbortSignal),
		);

		await user.click(screen.getByRole("button", { name: "下一页" }));
		await waitFor(() => {
			expect(screen.getByText("第 2 / 3 页 · 共 45 条")).toBeInTheDocument();
		});
		expect(screen.getByText("vcpdeck__get_machine")).toBeInTheDocument();

		await user.selectOptions(screen.getByLabelText("每页条数"), "50");
		await waitFor(() => {
			expect(screen.getByText("第 1 / 1 页 · 共 45 条")).toBeInTheDocument();
		});
		expect(listMock).toHaveBeenLastCalledWith(
			{
				page: 1,
				pageSize: 50,
				status: undefined,
				profileSlug: undefined,
				upstreamSlug: undefined,
			},
			expect.any(AbortSignal),
		);

		await user.selectOptions(screen.getByLabelText("按状态筛选"), "error");
		await user.type(screen.getByLabelText("按 Profile 筛选"), "ops");
		await user.click(screen.getByRole("button", { name: "筛选" }));
		await waitFor(() => {
			expect(listMock).toHaveBeenLastCalledWith(
				{
					page: 1,
					pageSize: 50,
					status: "error",
					profileSlug: "ops",
					upstreamSlug: undefined,
				},
				expect.any(AbortSignal),
			);
		});
	});

	it("imports standard mcpServers JSON into stdio upstream form and submits encrypted secretEnv", async () => {
		const user = userEvent.setup();
		const sdk = mockSdk();
		render(
			<SdkProvider client={sdk}>
				<AuthProvider>
					<McpPage />
				</AuthProvider>
			</SdkProvider>,
		);

		await user.click(screen.getByRole("button", { name: "上游服务（Upstreams）" }));
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "接入上游 MCP" })).toBeInTheDocument();
		});
		await user.click(screen.getByRole("button", { name: "接入上游 MCP" }));
		await user.click(screen.getByRole("button", { name: "粘贴 JSON 导入" }));

		const jsonInput = screen.getByLabelText("mcpServers JSON");
		await user.click(jsonInput);
		await user.paste(
			JSON.stringify({
				mcpServers: {
					github: {
						command: "npx",
						args: ["-y", "@modelcontextprotocol/server-github"],
						env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_ui_secret" },
					},
				},
			}),
		);
		await user.click(screen.getByRole("button", { name: "解析并填充" }));

		expect(screen.getByLabelText("启动命令（Command）")).toHaveValue("npx");
		await user.click(screen.getByRole("button", { name: "保存" }));

		await waitFor(() => {
			expect(sdk.mcp.upstreams.create).toHaveBeenCalledWith(
				expect.objectContaining({
					slug: "github",
					name: "github",
					transport: "stdio",
					command: "npx",
					args: ["-y", "@modelcontextprotocol/server-github"],
					timeoutMs: 60000,
					secretEnv: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_ui_secret" },
				}),
			);
		});
	});
});
