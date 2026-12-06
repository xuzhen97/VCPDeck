import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { OAuthAuthorizePage } from "./oauth-authorize-page";

function renderConsent(options: {
	url: string;
	authenticated: boolean;
	googleEnabled?: boolean;
}) {
	const meMock = options.authenticated
		? vi.fn().mockResolvedValue({
				id: "id-owner",
				username: "owner",
				displayName: "主人",
				isAdmin: true,
				disabledAt: null,
				createdAt: "2026-12-01T00:00:00.000Z",
			})
		: vi.fn().mockRejectedValue(new Error("401"));

	const loginMock = vi.fn().mockResolvedValue({
		identity: {
			id: "id-owner",
			username: "owner",
			displayName: "主人",
			isAdmin: true,
			disabledAt: null,
			createdAt: "2026-12-01T00:00:00.000Z",
		},
	});

	const approveAuthorizeTx = vi
		.fn()
		.mockResolvedValue({ redirectUrl: "https://gemini.google.com/oauth/callback?code=c1&state=s1" });
	const denyAuthorizeTx = vi
		.fn()
		.mockResolvedValue({ redirectUrl: "https://gemini.google.com/oauth/callback?error=access_denied" });
	const onRedirect = vi.fn();

	const sdk = {
		auth: {
			me: meMock,
			login: loginMock,
			logout: vi.fn(),
		},
		mcp: {
			oauth: {
				getAuthorizeTx: vi.fn().mockResolvedValue({
					txId: "tx-123",
					clientId: "mcp_cli_123",
					clientName: "Gemini MCP Client",
					profileSlug: "per",
					resource: "https://vcpdeck.example.com/api/mcp/per",
					scope: "mcp:tools",
					redirectUri: "https://gemini.google.com/oauth/callback",
					googleEnabled: Boolean(options.googleEnabled),
					authenticated: options.authenticated,
					actorDisplayName: options.authenticated ? "主人" : null,
				}),
				approveAuthorizeTx,
				denyAuthorizeTx,
			},
		},
	} as unknown as VcpDeckClient;

	render(
		<SdkProvider client={sdk}>
			<AuthProvider>
				<MemoryRouter initialEntries={[options.url]}>
					<Routes>
						<Route
							path="/oauth/authorize"
							element={<OAuthAuthorizePage onRedirect={onRedirect} />}
						/>
					</Routes>
				</MemoryRouter>
			</AuthProvider>
		</SdkProvider>,
	);

	return { sdk, approveAuthorizeTx, denyAuthorizeTx, loginMock, onRedirect };
}

describe("OAuthAuthorizePage", () => {
	it("shows Google login and local login when unauthenticated, then switches to consent", async () => {
		const user = userEvent.setup();
		const { loginMock } = renderConsent({
			url: "/oauth/authorize?tx=tx-123",
			authenticated: false,
			googleEnabled: true,
		});

		await waitFor(() => {
			expect(screen.getByText("Gemini MCP Client")).toBeTruthy();
		});
		expect(screen.getByText("per")).toBeTruthy();

		const googleLink = screen.getByRole("link", { name: /使用 Google 账号登录/ });
		expect(googleLink.getAttribute("href")).toBe("/api/mcp/oauth/google/start?tx=tx-123");

		await user.type(screen.getByLabelText("VCPDeck 用户名"), "owner");
		await user.type(screen.getByLabelText("密码"), "pw123");
		await user.click(screen.getByRole("button", { name: "登录并继续" }));
		await waitFor(() => {
			expect(loginMock).toHaveBeenCalledWith({ username: "owner", password: "pw123" });
		});
	});

	it("approves authorization transaction and redirects with code when authenticated", async () => {
		const user = userEvent.setup();
		const { approveAuthorizeTx, onRedirect } = renderConsent({
			url: "/oauth/authorize?tx=tx-123",
			authenticated: true,
		});

		await waitFor(() => {
			expect(screen.getByText(/当前已登录身份：主人/)).toBeTruthy();
		});

		await user.click(screen.getByRole("button", { name: "同意并授权" }));
		await waitFor(() => {
			expect(approveAuthorizeTx).toHaveBeenCalledWith("tx-123");
			expect(onRedirect).toHaveBeenCalledWith(
				"https://gemini.google.com/oauth/callback?code=c1&state=s1",
			);
		});
	});
});
