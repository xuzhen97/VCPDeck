import type { VcpDeckClient } from "@vcpdeck/sdk";
import type { ClientInfo, IdentityInfo } from "@vcpdeck/shared";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { MachineNetworkPanel } from "./machine-network-panel";

const identity: IdentityInfo = {
	id: "identity-1",
	username: "admin",
	displayName: "管理员",
	isAdmin: true,
	disabledAt: null,
	createdAt: "2026-07-26T00:00:00.000Z",
};

const onlineClient: ClientInfo = {
	clientId: "c1",
	name: "workstation",
	hostname: "workstation",
	os: "linux",
	cpuModel: "CPU",
	totalMemMB: 4096,
	disks: [],
	clientVersion: "0.37.1",
	capabilities: ["frp", "tailnet.manage"],
	capabilityDetails: {},
	online: true,
	cpuPercent: 10,
	memPercent: 20,
	lastHeartbeatAt: null,
	annotations: {
		publicAddress: { v4: ["1.2.3.4"], v6: [], host: null },
		notes: "仅在概览显示备注",
		updatedAt: "2026-12-27T00:00:00.000Z",
	},
};

function renderNetworkPanel(client: ClientInfo | null) {
	const sdk = {
		auth: { me: async () => identity },
		clients: {
			list: vi.fn(async () => (client ? [client] : [])),
			updateAnnotations: vi.fn(async () => client),
		},
		tailnet: {
			status: vi.fn(async () => ({
				clientId: "c1",
				online: client?.online ?? false,
				supported: true,
				snapshot: null,
			})),
			listKeys: vi.fn(async () => ({
				data: [],
				total: 0,
				page: 1,
				pageSize: 20,
				totalPages: 0,
			})),
		},
		frp: {
			list: vi.fn(async () => ({
				data: [],
				total: 0,
				page: 1,
				pageSize: 20,
				totalPages: 0,
			})),
		},
	} as unknown as VcpDeckClient;

	render(
		<MemoryRouter>
			<SdkProvider client={sdk}>
				<AuthProvider>
					<MachineNetworkPanel client={client} clientId="c1" />
				</AuthProvider>
			</SdkProvider>
		</MemoryRouter>,
	);
}

describe("MachineNetworkPanel", () => {
	it("在线机器同时聚合展示公网地址声明、Tailnet 与机器映射", async () => {
		renderNetworkPanel(onlineClient);

		expect(screen.getByTestId("machine-public-address")).toHaveTextContent(
			"1.2.3.4",
		);
		expect(screen.queryByTestId("machine-notes")).toBeNull();
		expect(await screen.findByRole("heading", { name: "Tailnet" })).toBeVisible();
		expect(await screen.findByRole("heading", { name: "机器映射" })).toBeVisible();
	});

	it("离线机器展示持久化公网声明与 Tailnet 历史，并禁用映射下发", async () => {
		renderNetworkPanel({ ...onlineClient, online: false });

		expect(screen.getByTestId("machine-public-address")).toHaveTextContent(
			"1.2.3.4",
		);
		expect(await screen.findByRole("heading", { name: "Tailnet" })).toBeVisible();
		expect(screen.getByText(/机器当前不在线，暂不支持在机器页操作 FRP 映射/)).toBeVisible();
	});
});
