import type { VcpDeckClient } from "@vcpdeck/sdk";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { ProxiesPanel } from "./proxies-panel";

describe("ProxiesPanel", () => {
	it("renders proxies, triggers connectivity test, and shows external reuse snippets", async () => {
		const list = vi.fn(async () => ({
			data: [
				{
					id: "p1",
					slug: "hk_socks",
					name: "香港节点",
					description: "",
					protocol: "socks5",
					host: "127.0.0.1",
					port: 7890,
					username: "u1",
					hasPassword: true,
					enabled: true,
					referenceCount: 0,
					lastTestedAt: null,
					lastTestOk: null,
					lastTestLatencyMs: null,
					lastTestError: null,
					createdAt: "2026-12-06T00:00:00Z",
					updatedAt: "2026-12-06T00:00:00Z",
				},
			],
			total: 1,
			page: 1,
			pageSize: 100,
			totalPages: 1,
		}));
		const test = vi.fn(async () => ({
			ok: true,
			targetUrl: "https://www.gstatic.com/generate_204",
			statusCode: 204,
			latencyMs: 42,
			errorMessage: null,
		}));
		const sdk = {
			auth: {
				me: async () => ({
					id: "id1",
					username: "admin",
					displayName: "Admin",
					isAdmin: true,
					disabledAt: null,
					createdAt: "2026-12-06T00:00:00Z",
				}),
			},
			proxies: { list, test, create: vi.fn(), update: vi.fn(), delete: vi.fn() },
		};

		render(
			<SdkProvider client={sdk as unknown as VcpDeckClient}>
				<AuthProvider>
					<ProxiesPanel />
				</AuthProvider>
			</SdkProvider>,
		);

		expect(await screen.findByText("香港节点")).toBeVisible();
		expect(screen.getByText("SOCKS5 (socks5h)")).toBeVisible();

		await userEvent.click(screen.getByRole("button", { name: "测试连通性" }));
		expect(test).toHaveBeenCalledWith("p1", {});
		expect(await screen.findByText(/连通测试成功/)).toBeVisible();

		await userEvent.click(screen.getByRole("button", { name: "外部复用" }));
		expect(await screen.findByText(/vcpdeck proxies url hk_socks/)).toBeVisible();
	});
});
