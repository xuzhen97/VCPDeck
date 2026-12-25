import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { StudioConfigPanel } from "./studio-config-panel";

describe("StudioConfigPanel", () => {
	it("加载脱敏配置并提交更新", async () => {
		const user = userEvent.setup();
		const get = vi.fn().mockResolvedValue({
			id: "default",
			configVersion: 2,
			defaultActiveAgent: "yinyue",
			defaultUserName: "主人",
			accentByAgent: {},
			horonEnabled: true,
			horonRemoteUrl: "https://aisoulkeeper.com",
			hasHoronRemoteKey: true,
			horonRemoteKeyMasked: "horo****7890",
			horonBootPolicy: "skip-persona-tagged",
			jevBaseUrl: "https://openrouter.ai/api/alpha",
			hasJevApiKey: false,
			jevApiKeyMasked: "",
			jevModel: "perplexity/pplx-decider-v1.2",
			mcpGatewayEnabled: true,
			mcpGatewayProfile: "default",
			pfLocalEnabled: true,
			pfLocalAuthReady: true,
			pfLocalTokenMasked: "vcp_pf_***abcd",
			updatedBy: "Kerr",
			updatedAt: "2026-12-25T00:00:00.000Z",
		});
		const update = vi.fn().mockResolvedValue({
			id: "default",
			configVersion: 3,
		});
		const listAgents = vi.fn().mockResolvedValue({
			data: [
				{
					id: "a1",
					name: "yinyue",
					maid: "银月",
				},
			],
		});

		render(
			<SdkProvider
				client={
					{
						auth: {
							me: async () => ({
								id: "i1",
								username: "admin",
								displayName: "Kerr",
								isAdmin: true,
								disabledAt: null,
								createdAt: "2026-12-25T00:00:00.000Z",
							}),
						},
						studioConfig: { get, update },
						vcpBridge: { listAgents },
					} as never
				}
			>
				<AuthProvider>
					<MemoryRouter>
						<StudioConfigPanel />
					</MemoryRouter>
				</AuthProvider>
			</SdkProvider>,
		);

		await waitFor(() =>
			expect(
				screen.getByText(/跨宿主插件统一配置中心/),
			).toBeInTheDocument(),
		);
		expect(screen.getByText(/版本 v2/)).toBeInTheDocument();
		expect(screen.getByText(/horo\*\*\*\*7890/)).toBeInTheDocument();

		const profileInput = screen.getByLabelText("MCP 网关 Profile");
		await user.clear(profileInput);
		await user.type(profileInput, "prod-mcp");

		await user.click(screen.getByRole("button", { name: /保存并发布新版本/ }));

		await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
		expect(update.mock.calls[0]?.[0]).toMatchObject({
			defaultActiveAgent: "yinyue",
			defaultUserName: "主人",
			mcpGatewayProfile: "prod-mcp",
			mcpGatewayEnabled: true,
			pfLocalEnabled: true,
		});
	});
});
