import type { VcpDeckClient } from "@vcpdeck/sdk";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { VcpBridgeSettingsPanel } from "./vcp-bridge-settings-panel";
import { VcpMemoryPage } from "./vcp-memory-page";

function createVcpSdkFixture() {
	const searchMemory = vi.fn(async () => ({
		agentName: "Kerr",
		diaries: ["Kerr的知识"],
		k: 5,
		associate: false,
		metaThinkingFallback: false,
		data: {
			direct: [
				{
					fileName: "2026-12-07.txt",
					score: 0.92,
					content: "VCPDeck 已接入 VCPToolBox 共享记忆库。",
				},
			],
			associated: [],
			metaFormula: "Kerr ⊗ RiverMemo ⇒ 共享记忆库已联通",
		},
	}));
	const probeHealth = vi.fn(async () => ({
		checkedAt: "2026-12-07T09:00:00.000Z",
		memoryApi: true,
		humanTool: true,
		oneRingBridge: true,
	}));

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
		proxies: {
			list: vi.fn(async () => ({
				data: [],
				total: 0,
				page: 1,
				pageSize: 100,
				totalPages: 1,
			})),
		},
		clients: {
			list: vi.fn(async () => [
				{
					clientId: "c-vcp",
					name: "vcptoolbox",
					hostname: "vcptoolbox",
					os: "linux 5.15.0",
					online: true,
					capabilities: ["file.read"],
				},
			]),
		},
		files: {
			roots: vi.fn(async () => ["/"]),
			list: vi.fn(async (_cid: string, _root: string, path: string) => {
				if (path.endsWith("dailynote")) {
					return {
						entries: [
							{ name: "Kerr的知识", kind: "dir" },
							{ name: "Nova的知识", kind: "dir" },
							{ name: "DailyNoteCreateHere.txt", kind: "file" },
						],
					};
				}
				return {
					entries: [{ name: "Kerr.txt", kind: "file" }],
				};
			}),
			readText: vi.fn(async () => ({ content: "" })),
		},
		vcpBridge: {
			getConfig: vi.fn(async () => ({
				configured: true,
				enabled: true,
				vcpUrl: "https://vcp.example.com",
				humanToolUrl: "https://vcp.example.com",
				hasMemoryToken: true,
				hasHumanToolToken: true,
				allowPrivateHttp: false,
				outboundProxyId: null,
				defaultFrontendSource: "VCPDeck",
				defaultSenderName: "User",
				lastHealthAt: null,
				lastHealthOk: null,
				lastHealthDetail: null,
				updatedAt: "2026-12-07T08:00:00.000Z",
			})),
			updateConfig: vi.fn(async () => ({})),
			probeHealth,
			listAgents: vi.fn(async () => ({
				data: [
					{
						id: "vcp_ag_1",
						name: "Kerr",
						maid: "Kerr",
						diaries: ["Kerr的知识"],
						defaultK: 5,
						defaultAssociate: false,
						coreTags: [],
						metaThinkingEnabled: false,
						metaThinkingPool: null,
						metaThinkingGroup: false,
						personaText: "你是 Kerr，擅长架构排障与工程落地。",
						autoDiaryEnabled: true,
						oneRingEnabled: true,
						oneRingReadLimit: 10,
						autoSyncProjectForgeReport: true,
						autoSyncA2aTask: false,
						enabled: true,
						createdAt: "2026-12-07T00:00:00.000Z",
						updatedAt: "2026-12-07T00:00:00.000Z",
					},
				],
				total: 1,
				page: 1,
				pageSize: 100,
				totalPages: 1,
			})),
			readOneRing: vi.fn(async () => ({
				agentName: "Kerr",
				memo: {
					summary: "Phase 2 联调成功",
					generatedAt: null,
					sourceMessageCount: 3,
				},
				messageCount: 1,
				messages: [
					{
						role: "assistant",
						senderName: "Kerr",
						frontendSource: "VCPDeck",
						content: "已接通 RiverMemo",
						timestamp: "2026-12-07 17:00",
					},
				],
			})),
			recordOneRing: vi.fn(async () => ({})),
			searchMemory,
			writeDiary: vi.fn(async () => ({ ok: true })),
			createAgent: vi.fn(async () => ({})),
			updateAgent: vi.fn(async () => ({})),
			deleteAgent: vi.fn(async () => ({ deleted: true, id: "vcp_ag_1" })),
		},
	} as unknown as VcpDeckClient;

	return { sdk, searchMemory, probeHealth };
}

describe("VCP Memory & Bridge Settings UI", () => {
	it("renders OneRing feed and performs RiverMemo semantic search", async () => {
		const { sdk, searchMemory } = createVcpSdkFixture();
		render(
			<MemoryRouter>
				<SdkProvider client={sdk}>
					<AuthProvider>
						<VcpMemoryPage />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("Phase 2 联调成功")).toBeInTheDocument();
		expect(screen.getByText("已接通 RiverMemo")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: /查看人设/ }));
		expect(
			await screen.findByText("你是 Kerr，擅长架构排障与工程落地。"),
		).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: /RiverMemo 检索/ }));
		await userEvent.type(
			screen.getByPlaceholderText(/输入要检索的问题/),
			"VCPToolBox",
		);
		await userEvent.click(screen.getByRole("button", { name: "检索记忆" }));

		expect(searchMemory).toHaveBeenCalledWith(
			expect.objectContaining({ query: "VCPToolBox", agentName: "Kerr" }),
		);
		expect(
			await screen.findByText("VCPDeck 已接入 VCPToolBox 共享记忆库。"),
		).toBeInTheDocument();
		expect(
			screen.getByText("Kerr ⊗ RiverMemo ⇒ 共享记忆库已联通"),
		).toBeInTheDocument();
	});

	it("renders VcpBridgeSettingsPanel and triggers health probe", async () => {
		const { sdk, probeHealth } = createVcpSdkFixture();
		render(
			<MemoryRouter>
				<SdkProvider client={sdk}>
					<AuthProvider>
						<VcpBridgeSettingsPanel />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText(/Kerr的知识/)).toBeInTheDocument();
		expect(screen.getByText(/已配人设/)).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: /一键探活/ }));
		expect(probeHealth).toHaveBeenCalledTimes(1);
		expect(await screen.findByText("Memory API: OK")).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: "编辑" }));
		const novaCheckbox = await screen.findByLabelText("Nova的知识");
		await userEvent.click(novaCheckbox);
		await userEvent.type(
			screen.getByLabelText(/核心幽灵锚 coreTags/),
			"架构红线, 记忆锚点",
		);
		await userEvent.click(screen.getByLabelText("元思考 V3 星池"));
		await userEvent.type(screen.getByLabelText(/元思考星池名/), "star-v3");
		const textarea = await screen.findByLabelText(/角色提示词 \/ 人设/);
		await userEvent.clear(textarea);
		await userEvent.type(textarea, "新的人设内容");
		await userEvent.click(screen.getByRole("button", { name: "保存角色绑定" }));
		expect(sdk.vcpBridge.updateAgent).toHaveBeenCalledWith(
			"vcp_ag_1",
			expect.objectContaining({
				diaries: ["Kerr的知识", "Nova的知识"],
				coreTags: ["架构红线", "记忆锚点"],
				metaThinkingEnabled: true,
				metaThinkingPool: "star-v3",
				personaText: "新的人设内容",
			}),
		);
	});
});
