import type { VcpDeckClient } from "@vcpdeck/sdk";
import type { ClientInfo } from "@vcpdeck/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { MachinesPage } from "./machines-page";

const identity = {
	id: "identity-1",
	username: "admin",
	displayName: "管理员",
	isAdmin: true,
	disabledAt: null,
	createdAt: "2026-07-26T00:00:00.000Z",
};

function renderPage(list: () => Promise<ClientInfo[]>) {
	const client = {
		clients: { list },
		auth: { me: async () => identity },
	} as unknown as VcpDeckClient;
	return render(
		<MemoryRouter>
			<SdkProvider client={client}>
				<AuthProvider>
					<MachinesPage />
				</AuthProvider>
			</SdkProvider>
		</MemoryRouter>,
	);
}

describe("MachinesPage", () => {
	it("shows loading state", () => {
		renderPage(() => new Promise(() => undefined));
		expect(screen.getByText("正在加载在线机器…")).toHaveAttribute(
			"aria-busy",
			"true",
		);
	});

	it("shows an honest empty state without reloading after auth settles", async () => {
		const list = vi.fn().mockResolvedValue([]);
		renderPage(list);
		expect(await screen.findByText("当前没有在线机器")).toBeVisible();
		expect(list).toHaveBeenCalledTimes(1);
		expect(
			screen.getByText("Server 只提供在线 Client，离线历史不会显示在此处。"),
		).toBeVisible();
	});

	it("shows retryable errors", async () => {
		renderPage(async () => {
			throw new Error("offline");
		});
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"无法加载在线机器",
		);
		expect(screen.getByRole("button", { name: "重试" })).toBeVisible();
	});

	it("renders capabilities and workspace links", async () => {
		renderPage(async () => [
			{
				clientId: "client-1",
				name: "workstation",
				hostname: "workstation",
				os: "win32",
				cpuModel: "Intel i7",
				totalMemMB: 16384,
				disks: [],
				clientVersion: "0.0.0",
				capabilities: ["exec", "file.read", "frp", "terminal.pty"],
				capabilityDetails: {},
				online: true,
				cpuPercent: null,
				memPercent: null,
				lastHeartbeatAt: null,
			},
		]);

		expect(
			await screen.findByRole("heading", { name: "workstation" }),
		).toBeVisible();
		expect(screen.getByRole("link", { name: "workstation" })).toHaveAttribute(
			"href",
			"/machines/client-1/overview",
		);
		expect(screen.getByRole("img", { name: "Windows" })).toBeVisible();
		for (const label of ["命令执行", "文件操作"])
			expect(screen.getByText(label)).toBeVisible();
		expect(screen.queryByText("Pi 运行")).not.toBeInTheDocument();
		expect(screen.getAllByText("终端").length).toBeGreaterThanOrEqual(1);
		expect(screen.queryByText("terminal.pty")).not.toBeInTheDocument();
		expect(screen.getAllByText("映射").length).toBeGreaterThanOrEqual(1);
		expect(screen.queryByText("FRP 映射")).not.toBeInTheDocument();
		expect(screen.getByRole("link", { name: "概览" })).toHaveAttribute(
			"href",
			"/machines/client-1/overview",
		);
		expect(screen.getByRole("link", { name: "执行" })).toHaveAttribute(
			"href",
			"/machines/client-1/execute",
		);
		expect(screen.getByRole("link", { name: "文件" })).toHaveAttribute(
			"href",
			"/machines/client-1/files",
		);
		// 卡片只放高频入口：映射 / 任务记录 / 功能 走全局页，不再重复铺一排链接
		expect(screen.queryByRole("link", { name: "映射" })).toBeNull();
		expect(screen.queryByRole("link", { name: "任务记录" })).toBeNull();
			expect(screen.queryByRole("link", { name: "Agent 对话" })).not.toBeInTheDocument();
		expect(screen.queryByRole("link", { name: "Pi" })).not.toBeInTheDocument();
		expect(screen.getByRole("link", { name: "终端" })).toHaveAttribute(
			"href",
			"/machines/client-1/terminal",
		);
		expect(screen.queryByRole("link", { name: "FRP" })).not.toBeInTheDocument();
	});

	it("displays root-equivalent risk and installation mode from capability details", async () => {
		const privileged = (mode: "sudo-all" | "unavailable" | "windows-system" | "direct-root") => ({
			available: mode !== "unavailable",
			mode,
			nonInteractive: mode !== "unavailable",
			runAsUser:
				mode === "windows-system" ? "SYSTEM" : mode === "direct-root" ? "root" : "vcpdeck",
		});
		const base = {
			name: "host",
			hostname: "host",
			os: "linux 6.1.0",
			cpuModel: "CPU",
			totalMemMB: 1024,
			disks: [] as ClientInfo["disks"],
			clientVersion: "1.0.0",
			online: true,
			cpuPercent: null,
			memPercent: null,
			lastHeartbeatAt: null as string | null,
		};
		const make = (
			clientId: string,
			os: string,
			capabilityDetails: ClientInfo["capabilityDetails"],
			installation?: ClientInfo["installation"],
		) =>
			({
				clientId,
				capabilities: ["exec"],
				...base,
				os,
				capabilityDetails,
				installation,
			}) satisfies ClientInfo;

		// 合规矩阵（ADR-0027）：业务版本不参与判定。
		renderPage(async () => [
			make("win-new", "win32 10.0", { privileged: privileged("windows-system") }, { mode: "windows-system-task" }),
			make("linux-new", "linux 6.8", { privileged: privileged("sudo-all") }, { mode: "systemd-root-equivalent" }),
			make("legacy", "win32 10.0", { privileged: privileged("sudo-all") }, { mode: "legacy-pm2" }),
			make("istoreos", "linux 6.6.144", { privileged: privileged("direct-root") }, { mode: "procd-root" }),
			make("unknown", "linux 6.8", {}, undefined),
			make("drift", "linux 6.8", { privileged: privileged("unavailable") }, { mode: "systemd-root-equivalent" }),
			make("mismatch", "win32 10.0", { privileged: privileged("sudo-all") }, { mode: "systemd-root-equivalent" }),
		]);

		// 合规：Windows SYSTEM、Linux systemd 与 procd 直接 root 均显示系统级部署。
		expect((await screen.findAllByText("系统级部署")).length).toBe(3);
		// 不合规：稳定原因文案。
		expect(await screen.findByText("需要人工升级：旧版 PM2")).toBeVisible();
		expect(screen.getByText("需要人工升级：安装模式未报告")).toBeVisible();
		expect(screen.getByText("需要人工升级：特权状态异常")).toBeVisible();
		expect(screen.getByText("需要人工升级：安装状态异常")).toBeVisible();
		// 原 root 等价风险 chip 保留，并区分 Windows SYSTEM。
		expect(screen.getAllByText("root 等价特权").length).toBeGreaterThanOrEqual(1);
		expect(await screen.findByText("SYSTEM 特权")).toBeVisible();
		expect(
			await screen.findByText("procd · 直接 root（整机权限，非沙箱）"),
		).toBeVisible();
		// 未报告特权（旧 Client）。
		expect(await screen.findByText("特权未报告")).toBeVisible();
	});

	it("renders unified Windows, Linux and macOS SVG icons", async () => {
		const machine = (clientId: string, hostname: string, os: string) =>
			({
				clientId,
				name: hostname,
				hostname,
				os,
				cpuModel: "CPU",
				totalMemMB: 1024,
				disks: [],
				clientVersion: "1.0.0",
				capabilities: [],
				capabilityDetails: {},
				online: true,
				cpuPercent: null,
				memPercent: null,
				lastHeartbeatAt: null,
			}) satisfies ClientInfo;
		renderPage(async () => [
			machine("win", "win-host", "win32"),
			machine("linux", "linux-host", "linux"),
			machine("mac", "mac-host", "darwin"),
		]);

		for (const system of ["Windows", "Linux", "macOS"])
			expect(await screen.findByRole("img", { name: system })).toBeVisible();
	});
});

describe("MachinesPage 生命周期视图（ADR-0070）", () => {
	function renderWithClients(clients: { list: VcpDeckClient["clients"]["list"] }) {
		const client = {
			clients,
			auth: { me: async () => identity },
		} as unknown as VcpDeckClient;
		return render(
			<MemoryRouter>
				<SdkProvider client={client}>
					<AuthProvider>
						<MachinesPage />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);
	}

	const offlineClient: ClientInfo = {
		clientId: "client-off",
		name: "old-nas",
		hostname: "OLD-NAS",
		os: "linux 6.8",
		cpuModel: "CPU",
		totalMemMB: 8192,
		clientVersion: "0.20.0",
		capabilities: ["exec"],
		capabilityDetails: {},
		online: false,
		cpuPercent: null,
		memPercent: null,
		disks: [],
		lastHeartbeatAt: "2026-11-01T00:00:00.000Z",
	};

	const retiredClient: ClientInfo = {
		...offlineClient,
		clientId: "client-ret",
		name: "ghost",
		retiredAt: "2026-12-01T00:00:00.000Z",
		retiredName: "ghost",
		retiredByName: "管理员",
		retireReason: "机器报废",
	};

	it("切换离线视图调用 list({status:'offline'}) 并显示退役入口", async () => {
		const list = vi.fn(async (optionsOrSignal?: unknown) => {
			const options = optionsOrSignal as { status?: string } | undefined;
			if (options && typeof options === "object" && "status" in options) {
				return options.status === "offline" ? [offlineClient] : [];
			}
			return [retiredClient];
		});
		renderWithClients({ list });

		await screen.findByRole("heading", { name: "ghost" });
		fireEvent.click(screen.getByRole("button", { name: "离线" }));
		expect(await screen.findByRole("heading", { name: "old-nas" })).toBeVisible();
		expect(screen.getByRole("button", { name: "退役…" })).toBeVisible();
		expect(list).toHaveBeenCalledWith({
			status: "offline",
			signal: expect.anything(),
		});
	});

	it("已退役视图渲染档案卡与恢复/物理清除操作", async () => {
		const list = vi.fn(async (optionsOrSignal?: unknown) => {
			const options = optionsOrSignal as { status?: string } | undefined;
			if (options && typeof options === "object" && "status" in options) {
				return options.status === "retired" ? [retiredClient] : [];
			}
			return [];
		});
		renderWithClients({ list });

		expect(await screen.findByText("当前没有在线机器")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "已退役" }));
		expect(await screen.findByText("已退役")).toBeVisible();
		expect(screen.getByText(/机器报废/)).toBeVisible();
		expect(screen.getByText(/管理员/)).toBeVisible();
		expect(screen.getByRole("button", { name: "恢复" })).toBeVisible();
		expect(
			screen.getByRole("button", { name: "物理清除" }),
		).toBeVisible();
	});

	it("支持设为本机置顶、优先排序与取消本机", async () => {
		window.localStorage.clear();
		const alpha: ClientInfo = {
			...offlineClient,
			clientId: "client-a",
			name: "Alpha",
			hostname: "ALPHA",
			online: true,
		};
		const beta: ClientInfo = {
			...offlineClient,
			clientId: "client-b",
			name: "Beta",
			hostname: "BETA",
			online: true,
		};
		renderWithClients({ list: vi.fn(async () => [alpha, beta]) });

		await screen.findByRole("heading", { name: "Alpha" });
		const pinButtons = screen.getAllByRole("button", { name: "设为本机" });
		fireEvent.click(pinButtons[1]);

		expect(await screen.findByText("本机")).toBeVisible();
		expect(screen.getByRole("button", { name: "取消本机" })).toBeVisible();
		const headings = screen.getAllByRole("heading", { level: 2 });
		expect(headings[0]).toHaveTextContent("Beta");
		expect(window.localStorage.getItem("vcpdeck:self-client:identity-1")).toBe(
			JSON.stringify({ clientId: "client-b", name: "Beta" }),
		);

		fireEvent.click(screen.getByRole("button", { name: "取消本机" }));
		expect(screen.queryByText("本机")).not.toBeInTheDocument();
		expect(window.localStorage.getItem("vcpdeck:self-client:identity-1")).toBeNull();
		window.localStorage.clear();
	});
});
