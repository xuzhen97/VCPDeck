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
							timeoutMs: 30000,
							publicHeaders: {},
							hasSecrets: false,
							secretHeaderNames: [],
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
});
