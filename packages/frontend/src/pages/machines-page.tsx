import type { ClientInfo, ClientListStatus } from "@vcpdeck/shared";
import { getClientInstallationCompliance } from "@vcpdeck/shared";
import {
	BrainCircuit,
	FolderOpen,
	History,
	LayoutDashboard,
	Network,
	SquareTerminal,
	TerminalSquare,
	type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { useResource } from "@/api/hooks/use-resource";
import { useAuth } from "@/auth-context";
import { ErrorState, LoadingState } from "@/components/async-state";
import { OperatingSystemIcon } from "@/components/operating-system-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeading } from "@/components/page-heading";
import { StatusChip } from "@/components/status-chip";
import { useSelfClientPin } from "@/lib/self-client";
import { MACHINE_TABS, capabilitiesLabel, upgradeReasonLabel } from "@/lib/utils";
import { ClientPruneDialog } from "./client-prune-dialog";
import { ClientRetireDialog } from "./client-retire-dialog";

/** 机器列表视图（ADR-0070）：online 保历史行为，offline/retired 治理视图。 */
type MachinesView = Extract<ClientListStatus, "online" | "offline" | "retired">;

const VIEWS: Array<{ key: MachinesView; label: string }> = [
	{ key: "online", label: "在线" },
	{ key: "offline", label: "离线" },
	{ key: "retired", label: "已退役" },
];

const VIEW_COPY: Record<MachinesView, { loading: string; error: string; description: string }> = {
	online: {
		loading: "正在加载在线机器…",
		error: "无法加载在线机器",
		description: "当前连接到 Server 的在线 Client。",
	},
	offline: {
		loading: "正在加载离线机器…",
		error: "无法加载离线机器",
		description: "离线未退役的机器；可在此退役以释放别名与端口占用。",
	},
	retired: {
		loading: "正在加载已退役机器…",
		error: "无法加载已退役机器",
		description: "已退役机器档案；恢复后重新上线，无历史引用者可物理清除。",
	},
};

/**
 * 非交互特权能力展示（ADR-0023/ADR-0027）：
 * sudo-all → root 等价风险；windows-system → Windows SYSTEM；其余按可用性显示。
 */
function privilegedLabel(client: ClientInfo): string {
	const p = client.capabilityDetails?.privileged;
	if (!p) return "特权未报告";
	if (p.mode === "windows-system") {
		return p.available && p.nonInteractive ? "SYSTEM 特权" : "SYSTEM 特权不可用";
	}
	if (p.mode === "direct-root") {
		return p.available && p.nonInteractive
			? "procd · 直接 root（整机权限，非沙箱）"
			: "直接 root 特权不可用";
	}
	if (p.available && p.mode === "sudo-all" && p.nonInteractive) return "root 等价特权";
	return "root 等价特权不可用";
}

/**
 * 部署合规展示（ADR-0027）：统一调用 Shared 判定，独立于业务版本。
 * 合规 → 系统级部署；不合规 → 需要人工升级 + 稳定原因文案。
 */
function installationChip(client: ClientInfo): {
	label: string;
	tone: "success" | "warning";
} {
	const compliance = getClientInstallationCompliance(client);
	if (compliance.compliant) return { label: "系统级部署", tone: "success" };
	return {
		label: `需要人工升级：${upgradeReasonLabel(compliance.reason ?? "未报告")}`,
		tone: "warning",
	};
}

/** 详情页 tab → 卡片快捷跳转图标 */
const tabIcons: Record<string, LucideIcon> = {
	overview: LayoutDashboard,
	execute: TerminalSquare,
	files: FolderOpen,
	frp: Network,
	jobs: History,
	terminal: SquareTerminal,
};

/**
 * 卡片上只放高频入口。
 *
 * 映射 / 任务记录 / 功能 都有全局页，重复摆在这里只会把卡片撑成一行 tab 栏；
 * 详情页仍然保留全部 tab。
 */
const CARD_TABS = ["overview", "execute", "files", "terminal"] as const;

export function MachinesPage() {
	const sdk = useSdk();
	const { identity } = useAuth();
	const { selfPin, setSelfPin } = useSelfClientPin(identity?.id);
	const [view, setView] = useState<MachinesView>("online");
	const [retireTarget, setRetireTarget] = useState<ClientInfo | null>(null);
	const [pruneOpen, setPruneOpen] = useState(false);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [actionError, setActionError] = useState("");
	const load = useCallback(
		(signal: AbortSignal) =>
			view === "online"
				? sdk.clients.list(signal)
				: sdk.clients.list({ status: view, signal }),
		[sdk, view],
	);
	const resource = useResource(load);
	const { reload } = resource;
	const copy = VIEW_COPY[view];

	useEffect(() => {
		if (!selfPin || selfPin.name || !resource.data) return;
		const matched = resource.data.find((item) => item.clientId === selfPin.clientId);
		if (!matched) return;
		setSelfPin({ clientId: matched.clientId, name: matched.name ?? matched.hostname });
	}, [resource.data, selfPin, setSelfPin]);

	async function restoreRetired(client: ClientInfo) {
		setBusyId(client.clientId);
		setActionError("");
		try {
			await sdk.clients.restore(client.clientId);
			reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "恢复失败"));
		} finally {
			setBusyId(null);
		}
	}

	async function purgeRetired(client: ClientInfo) {
		setBusyId(client.clientId);
		setActionError("");
		try {
			await sdk.clients.purge(client.clientId);
			reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "物理清除失败"));
		} finally {
			setBusyId(null);
		}
	}

	if (resource.loading) return <LoadingState label={copy.loading} />;
	if (resource.error) return <ErrorState message={copy.error} onRetry={resource.reload} />;

	const rawClients = resource.data ?? [];
	const clients = selfPin
		? [
				...rawClients.filter((item) => item.clientId === selfPin.clientId),
				...rawClients.filter((item) => item.clientId !== selfPin.clientId),
			]
		: rawClients;
	const cards = clients.map((client) =>
		view === "retired" ? (
			<RetiredMachineCard
				key={client.clientId}
				client={client}
				busy={busyId === client.clientId}
				onRestore={() => void restoreRetired(client)}
				onPurge={() => void purgeRetired(client)}
			/>
		) : (
			<MachineCard
				key={client.clientId}
				client={client}
				isSelf={selfPin?.clientId === client.clientId}
				onToggleSelf={() =>
					setSelfPin(
						selfPin?.clientId === client.clientId
							? null
							: { clientId: client.clientId, name: client.name ?? client.hostname },
					)
				}
				onRetire={view === "offline" ? () => setRetireTarget(client) : undefined}
			/>
		),
	);
	const emptyText =
		view === "online"
			? "当前没有在线机器"
			: view === "offline"
				? "当前没有离线机器"
				: "没有已退役机器";
	const emptyHint =
		view === "online"
			? "Server 只提供在线 Client，离线历史不会显示在此处。"
			: view === "offline"
				? "所有活跃机器都在线，或离线机器已被退役。"
				: "退役后的机器会出现在这里；重连会自动复活。";

	return (
		<div className="space-y-6">
			<PageHeading
				title="机器"
				description={copy.description}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						{VIEWS.map((entry) => (
							<Button
								key={entry.key}
								size="sm"
								variant={view === entry.key ? "secondary" : "outline"}
								onClick={() => setView(entry.key)}
							>
								{entry.label}
							</Button>
						))}
						{view !== "retired" && (
							<Button size="sm" variant="outline" onClick={() => setPruneOpen(true)}>
								清理长期离线…
							</Button>
						)}
						{resource.refreshing && (
							<span className="text-sm text-muted-foreground">正在刷新…</span>
						)}
					</div>
				}
			/>
			{actionError && <p className="text-sm text-red-400">{actionError}</p>}
			{cards.length === 0 ? (
				<Card>
					<CardContent className="py-12 text-center">
						<h2 className="font-semibold">{emptyText}</h2>
						<p className="mt-2 text-sm text-muted-foreground">{emptyHint}</p>
					</CardContent>
				</Card>
			) : (
				<div className="grid gap-4 xl:grid-cols-2">{cards}</div>
			)}
			{retireTarget && (
				<ClientRetireDialog
					clientId={retireTarget.clientId}
					clientName={retireTarget.name ?? retireTarget.hostname}
					onClose={() => setRetireTarget(null)}
					onRetired={() => {
						setRetireTarget(null);
						reload();
					}}
				/>
			)}
			{pruneOpen && (
				<ClientPruneDialog
					onClose={() => setPruneOpen(false)}
					onDone={() => {
						setPruneOpen(false);
						reload();
					}}
				/>
			)}
		</div>
	);
}

function MachineCard({
	client,
	isSelf,
	onToggleSelf,
	onRetire,
}: {
	client: ClientInfo;
	isSelf: boolean;
	onToggleSelf: () => void;
	onRetire?: () => void;
}) {
	const base = `/machines/${encodeURIComponent(client.clientId)}`;
	const installation = installationChip(client);
	return (
		<Card className="overflow-hidden transition-shadow hover:shadow-2xl">
			<CardHeader className="pb-4">
				<div className="flex items-start gap-4">
					<div className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
						<OperatingSystemIcon os={client.os} />
					</div>
					<div className="min-w-0 flex-1">
						<CardTitle className="truncate">
							<Link
								className="rounded-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								to={`${base}/overview`}
							>
								{client.name ?? client.hostname}
							</Link>
						</CardTitle>
						<p className="mt-1 truncate font-mono text-xs text-muted-foreground">
							{client.hostname} · {client.clientId}
						</p>
					</div>
					<div className="flex shrink-0 items-center gap-1.5">
						{isSelf && (
							<span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
								本机
							</span>
						)}
						<StatusChip label={client.online ? "在线" : "离线"} tone={client.online ? "success" : "neutral"} />
					</div>
				</div>
			</CardHeader>
			<CardContent>
				<p className="text-sm text-muted-foreground">
					{client.os} ·{" "}
					{client.online
						? "心跳 "
						: "最后在线 "}
					{client.lastHeartbeatAt
						? new Date(client.lastHeartbeatAt).toLocaleString()
						: "未知"}
				</p>
				<div className="mt-4 flex flex-wrap gap-2">
					{capabilitiesLabel(client.capabilities).map((item) => (
						<StatusChip key={item} label={item} />
					))}
				</div>
				<div className="mt-2 flex flex-wrap gap-2">
					<StatusChip
						label={privilegedLabel(client)}
						tone={
							client.capabilityDetails?.privileged?.mode === "sudo-all" ||
							client.capabilityDetails?.privileged?.mode === "windows-system" ||
							client.capabilityDetails?.privileged?.mode === "direct-root"
								? "warning"
								: "neutral"
						}
					/>
					<StatusChip label={installation.label} tone={installation.tone} />
				</div>
				<div className="mt-5 flex flex-wrap gap-3 border-t border-border/60 pt-4 text-sm">
					{CARD_TABS.map((key) => {
						const label = MACHINE_TABS.find(([tab]) => tab === key)?.[1] ?? key;
						const Icon = tabIcons[key];
						return (
							<Link
								key={key}
								className="inline-flex items-center gap-1 text-primary"
								to={`${base}/${key}`}
							>
								{Icon && <Icon className="size-4" />}
								{label}
							</Link>
						);
					})}
					<div className="ml-auto flex items-center gap-2">
						<Button
							size="sm"
							variant={isSelf ? "secondary" : "outline"}
							onClick={onToggleSelf}
						>
							{isSelf ? "取消本机" : "设为本机"}
						</Button>
						{onRetire && (
							<Button
								size="sm"
								variant="outline"
								onClick={onRetire}
							>
								退役…
							</Button>
						)}
					</div>
				</div>
			</CardContent>
		</Card>
	);
}

/** 已退役机器档案卡（ADR-0070）：恢复 / 双击确认的物理清除。 */
function RetiredMachineCard({
	client,
	busy,
	onRestore,
	onPurge,
}: {
	client: ClientInfo;
	busy: boolean;
	onRestore: () => void;
	onPurge: () => void;
}) {
	const [confirming, setConfirming] = useState(false);
	return (
		<Card className="overflow-hidden">
			<CardHeader className="pb-4">
				<div className="flex items-start gap-4">
					<div className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-secondary/30 text-muted-foreground">
						<OperatingSystemIcon os={client.os} />
					</div>
					<div className="min-w-0 flex-1">
						<CardTitle className="truncate text-muted-foreground">
							{client.retiredName ?? client.name ?? client.hostname}
						</CardTitle>
						<p className="mt-1 truncate font-mono text-xs text-muted-foreground">
							{client.hostname} · {client.clientId}
						</p>
					</div>
					<StatusChip label="已退役" tone="neutral" />
				</div>
			</CardHeader>
			<CardContent>
				<p className="text-sm text-muted-foreground">
					{client.os} · 退役于{" "}
					{client.retiredAt ? new Date(client.retiredAt).toLocaleString() : "未知"}
					{client.retiredByName ? ` · 操作者 ${client.retiredByName}` : ""}
					{client.retireReason ? ` · 备注：${client.retireReason}` : ""}
				</p>
				<div className="mt-5 flex gap-2 border-t border-border/60 pt-4">
					<Button
						size="sm"
						variant="outline"
						disabled={busy}
						onClick={onRestore}
					>
						恢复
					</Button>
					<Button
						size="sm"
						variant="destructive"
						disabled={busy}
						className="ml-auto"
						onClick={() => {
							if (!confirming) {
								setConfirming(true);
								return;
							}
							setConfirming(false);
							onPurge();
						}}
					>
						{confirming ? "确认物理清除？" : "物理清除"}
					</Button>
				</div>
			</CardContent>
		</Card>
	);
}
