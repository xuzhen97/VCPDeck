import type {
	ClientInstallerConfigInfo,
	ReleaseArchiveInfo,
	ReleaseClientEntry,
	ReleaseClientState,
	ReleaseInfo,
	ReleaseStatus,
} from "@vcpdeck/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useSdk } from "@/api/context";
import { useResource } from "@/api/hooks/use-resource";
import { ErrorState, LoadingState } from "@/components/async-state";
import { copyText } from "@/lib/clipboard";
import { PageHeading } from "@/components/page-heading";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";
import { upgradeReasonLabel } from "@/lib/utils";
import type { ClientLauncherInventoryEntry } from "@vcpdeck/shared";
import { ClientRetireDialog } from "./client-retire-dialog.js";
import { ReleaseCleanupCard } from "./release-cleanup-card.js";

function releaseSizeSummary(release: ReleaseInfo): string {
	const entries = Object.entries(release.archives);
	if (entries.length === 0) return "—";
	const total = entries.reduce((sum, [, a]) => sum + (a?.size ?? 0), 0);
	const summary =
		entries.length === 1
			? formatSize(total)
			: entries
					.map(([platform, a]) => `${platform} ${formatSize(a?.size ?? 0)}`)
					.join(" · ");
	const notes: string[] = [];
	if (entries.some(([platform]) => platform === "universal")) {
		notes.push("通用单包");
	}
	if (entries.some(([platform]) => platform === "linux-x64-musl")) {
		// musl 是本版本的可选 Client-only 构件，不代表双平台齐备状态。
		notes.push("含可选 musl（仅 Client）");
	}
	if (entries.some(([, archive]) => archive?.availability === "cleaned")) {
		notes.push("归档已清理");
	}
	return notes.length > 0 ? `${summary} · ${notes.join(" · ")}` : summary;
}

function archiveStatus(archive: ReleaseArchiveInfo): {
	label: string;
	tone: "success" | "warning" | "danger" | "neutral";
} {
	if (archive.availability === "deleting") {
		return { label: "正在清理", tone: "warning" };
	}
	if (archive.availability === "cleaned") {
		return { label: "已清理", tone: "neutral" };
	}
	return { label: "可下载", tone: "success" };
}

function releaseStatusLabel(status: ReleaseStatus): string {
	switch (status) {
		case "uploaded":
			return "已上传";
		case "updating_server":
			return "服务端更新中";
		case "updating_clients":
			return "客户端更新中";
		case "done":
			return "完成";
		case "failed":
			return "失败";
		default:
			return status;
	}
}

function releaseStatusTone(
	status: ReleaseStatus,
): "success" | "warning" | "danger" | "neutral" {
	if (status === "done") return "success";
	if (status === "failed") return "danger";
	if (status === "uploaded") return "neutral";
	return "warning";
}

function clientStateLabel(state: ReleaseClientState): string {
	switch (state) {
		case "pending":
			return "待更新";
		case "updating":
			return "更新中";
		case "done":
			return "成功";
		case "failed":
			return "失败";
		default:
			return state;
	}
}

function clientStateTone(
	state: ReleaseClientState,
): "success" | "warning" | "danger" | "neutral" {
	if (state === "done") return "success";
	if (state === "failed") return "danger";
	if (state === "updating") return "warning";
	return "neutral";
}

function formatTime(value: string | null | undefined): string {
	if (!value) return "—";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleString("zh-CN", { hour12: false });
}

function formatSize(bytes: number): string {
	if (!Number.isFinite(bytes)) return "—";
	if (bytes >= 1024 * 1024 * 1024)
		return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
	if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	return `${(bytes / 1024).toFixed(1)} KB`;
}

function summarizeClients(
	states: Record<string, ReleaseClientEntry>,
	scope?: ReleaseInfo["scope"],
): string {
	if (scope === "server-only") return "仅 Server（跳过）";
	const entries = Object.entries(states);
	if (entries.length === 0) return "尚未开始";
	const counts = { done: 0, failed: 0, updating: 0, pending: 0 };
	for (const [, entry] of entries) counts[entry.state] += 1;
	return `成功 ${counts.done} · 失败 ${counts.failed} · 进行中 ${counts.updating} · 待更新 ${counts.pending}`;
}

/** 发版审计页：展示更新包上传、状态流转与各客户端更新结果。 */
export function ReleasesPage() {
	const sdk = useSdk();
	const [page, setPage] = useState(1);
	const [selected, setSelected] = useState<ReleaseInfo | null>(null);
	const [installerSaving, setInstallerSaving] = useState(false);
	const [installerError, setInstallerError] = useState("");
	const load = useCallback(
		(signal: AbortSignal) => sdk.releases.list({ page, pageSize: 20 }, signal),
		[sdk, page],
	);
	const resource = useResource(load);
	const statusResource = useResource(
		useCallback((signal: AbortSignal) => sdk.releases.status(signal), [sdk]),
	);
	const installerResource = useResource(
		useCallback(
			(signal: AbortSignal) => sdk.clientInstaller.getConfig(signal),
			[sdk],
		),
	);

	useEffect(() => {
		const timer = setInterval(() => {
			if (!document.hidden) {
				resource.reload();
				statusResource.reload();
				installerResource.reload();
			}
		}, 10_000);
		return () => clearInterval(timer);
	}, [resource.reload, statusResource.reload, installerResource.reload]);

	const releases = useMemo(() => resource.data?.data ?? [], [resource.data]);
	const installerOrigin = window.location.origin;
	const linuxCommand = `curl -fsSL '${installerOrigin}/api/client-installer/scripts/linux-x64' | bash -s -- '${installerOrigin}'`;
	const windowsCommand = `$script = (irm '${installerOrigin}/api/client-installer/scripts/win-x64').TrimStart([char]0xFEFF); & ([scriptblock]::Create($script)) -ServerOrigin '${installerOrigin}'`;
	const linuxUninstallCommand = `curl -fsSL '${installerOrigin}/api/client-installer/assets/uninstall-client-bootstrap.sh' | bash -s -- '${installerOrigin}'`;
	const windowsUninstallCommand = `$script = (irm '${installerOrigin}/api/client-installer/assets/uninstall-client-bootstrap.ps1').TrimStart([char]0xFEFF); & ([scriptblock]::Create($script)) -ServerOrigin '${installerOrigin}'`;
	const istoreosCommand = `curl -fsSL '${installerOrigin}/api/client-installer/scripts/linux-x64-musl' | sudo sh -s -- '${installerOrigin}'`;
	const localOrigin = ["localhost", "127.0.0.1", "::1"].includes(
		window.location.hostname,
	);
	const setInstallerEnabled = async (enabled: boolean) => {
		setInstallerSaving(true);
		setInstallerError("");
		try {
			await sdk.clientInstaller.updateConfig(enabled);
			installerResource.reload();
		} catch (error) {
			setInstallerError(error instanceof Error ? error.message : "更新失败");
		} finally {
			setInstallerSaving(false);
		}
	};
	const summary = useMemo(() => {
		const counts = { done: 0, failed: 0, active: 0, total: releases.length };
		for (const release of releases) {
			if (release.status === "done") counts.done += 1;
			else if (release.status === "failed") counts.failed += 1;
			else counts.active += 1;
		}
		return counts;
	}, [releases]);

	if (resource.loading) return <LoadingState label="正在加载发版记录…" />;
	if (resource.error)
		return <ErrorState message="无法加载发版记录" onRetry={resource.reload} />;

	return (
		<div className="space-y-6">
			<PageHeading
				title="发版"
				description="更新包上传、自更新状态流转与各客户端更新结果审计"
			/>
			<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				<Card>
					<CardHeader>
						<CardTitle className="text-sm font-medium text-muted-foreground">
							服务端版本
						</CardTitle>
					</CardHeader>
					<CardContent>
						<p className="font-mono text-xl font-semibold">
							{statusResource.data?.serverVersion ?? "—"}
						</p>
						{installerResource.data?.serverLauncherVersion && (
							<p className="mt-1 font-mono text-xs text-muted-foreground">
								Launcher {installerResource.data.serverLauncherVersion}
							</p>
						)}
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle className="text-sm font-medium text-muted-foreground">
							当前活动发版
						</CardTitle>
					</CardHeader>
					<CardContent>
						{statusResource.data?.activeRelease ? (
							<p className="font-mono text-xl font-semibold">
								{statusResource.data.activeRelease.version}
							</p>
						) : (
							<p className="text-sm text-muted-foreground">无进行中发版</p>
						)}
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle className="text-sm font-medium text-muted-foreground">
							本页统计
						</CardTitle>
					</CardHeader>
					<CardContent>
						<p className="text-sm">
							完成{" "}
							<span className="font-semibold text-emerald-400">{summary.done}</span> ·
							失败 <span className="font-semibold text-red-400">{summary.failed}</span>{" "}
							· 进行中{" "}
							<span className="font-semibold text-amber-400">{summary.active}</span>
						</p>
					</CardContent>
				</Card>
			</div>
			<InstallerCard
				config={installerResource.data}
				loading={installerResource.loading}
				error={
					installerError || (installerResource.error ? "无法读取一键安装配置" : "")
				}
				saving={installerSaving}
				localOrigin={localOrigin}
				linuxCommand={linuxCommand}
				windowsCommand={windowsCommand}
				istoreosCommand={istoreosCommand}
				linuxUninstallCommand={linuxUninstallCommand}
				windowsUninstallCommand={windowsUninstallCommand}
				onToggle={setInstallerEnabled}
			/>
			<LauncherInventoryCard
				config={installerResource.data}
				onRetired={() => {
					void installerResource.reload();
				}}
			/>
			<ReleaseCleanupCard api={sdk.releases} />
			<Card>
				<CardHeader>
					<CardTitle>发版记录</CardTitle>
				</CardHeader>
				<CardContent>
					{releases.length === 0 ? (
						<p className="py-8 text-center text-sm text-muted-foreground">
							暂无发版记录——通过 CLI 上传更新包后，这里会展示完整更新过程
						</p>
					) : (
						<div className="overflow-x-auto">
							<table className="w-full text-sm">
								<thead>
									<tr className="border-b border-border/60 text-left text-muted-foreground">
										<th className="px-4 py-3 font-medium">版本</th>
										<th className="px-4 py-3 font-medium">状态</th>
										<th className="px-4 py-3 font-medium">大小</th>
										<th className="px-4 py-3 font-medium">发版说明</th>
										<th className="px-4 py-3 font-medium">操作者</th>
										<th className="px-4 py-3 font-medium">客户端</th>
										<th className="px-4 py-3 font-medium">发起时间</th>
										<th className="px-4 py-3 font-medium">最后更新</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-border/60">
									{releases.map((release) => (
										<tr
											key={release.version}
											tabIndex={0}
											className="cursor-pointer transition-colors hover:bg-secondary/40 focus-visible:bg-secondary/40 focus-visible:outline-none"
											onClick={() => setSelected(release)}
											onKeyDown={(event) => {
												if (event.key === "Enter") setSelected(release);
											}}
										>
											<td className="whitespace-nowrap px-4 py-3 font-mono font-medium">
												<div className="flex items-center gap-2">
													<span>{release.version}</span>
													{release.scope === "server-only" && (
														<StatusChip label="仅 Server" tone="neutral" />
													)}
												</div>
											</td>
											<td className="whitespace-nowrap px-4 py-3">
												<StatusChip
													label={releaseStatusLabel(release.status)}
													tone={releaseStatusTone(release.status)}
												/>
											</td>
											<td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
												{releaseSizeSummary(release)}
											</td>
											<td className="max-w-xs px-4 py-3 text-muted-foreground">
												{release.notes ? (
													<p
														className="line-clamp-2 whitespace-pre-line text-xs leading-relaxed"
														title={release.notes}
													>
														{release.notes}
													</p>
												) : (
													"—"
												)}
											</td>
											<td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
												{release.createdByName ?? "—"}
											</td>
											<td className="px-4 py-3 text-muted-foreground">
												{summarizeClients(release.clientStates, release.scope)}
											</td>
											<td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
												{formatTime(release.createdAt)}
											</td>
											<td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
												{formatTime(release.updatedAt)}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</CardContent>
			</Card>
			{resource.data && resource.data.totalPages > 0 && (
				<div className="flex flex-wrap items-center justify-between gap-3 text-sm">
					<p className="text-muted-foreground">
						第 {resource.data.page} / {resource.data.totalPages} 页 · 共{" "}
						{resource.data.total} 条
					</p>
					<div className="flex gap-2">
						<Button
							size="sm"
							variant="outline"
							disabled={resource.data.page <= 1}
							onClick={() => setPage((value) => Math.max(1, value - 1))}
						>
							上一页
						</Button>
						<Button
							size="sm"
							variant="outline"
							disabled={resource.data.page >= resource.data.totalPages}
							onClick={() => setPage((value) => value + 1)}
						>
							下一页
						</Button>
					</div>
				</div>
			)}
			<Drawer
				open={selected !== null}
				onClose={() => setSelected(null)}
				title={`发版 ${selected?.version ?? ""}`}
			>
				{selected && <ReleaseDetails release={selected} />}
			</Drawer>
		</div>
	);
}

/**
 * 节点 Launcher 版本盘点卡（含离线机器最后一次在线上报的持久化版本号）。
 */
function LauncherInventoryCard({
	config,
	onRetired,
}: {
	config: ClientInstallerConfigInfo | undefined;
	onRetired?: () => void;
}) {
	const [filter, setFilter] = useState<"all" | "offline" | "needs_attention">(
		"all",
	);
	const [retireTarget, setRetireTarget] =
		useState<ClientLauncherInventoryEntry | null>(null);
	const launchers = config?.launchers;
	if (!launchers || launchers.length === 0) return null;

	const targetLauncher = config?.serverLauncherVersion ?? config?.serverVersion;
	const offlineCount = launchers.filter((item) => !item.online).length;
	const reportedCount = launchers.filter(
		(item) => item.launcherVersion !== null,
	).length;
	const needsAttention = (item: (typeof launchers)[number]) =>
		item.launcherVersion === null ||
		(Boolean(targetLauncher) && item.launcherVersion !== targetLauncher);
	const attentionCount = launchers.filter(needsAttention).length;

	const visible = launchers.filter((item) => {
		if (filter === "offline") return !item.online;
		if (filter === "needs_attention") return needsAttention(item);
		return true;
	});

	return (
		<Card>
			<CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<CardTitle>节点 Launcher 版本（含离线）</CardTitle>
					<p className="mt-1 text-sm text-muted-foreground">
						共 {launchers.length} 台 · 离线 {offlineCount} 台 · 已上报版本{" "}
						{reportedCount} 台 · 未上报或非最新 {attentionCount} 台
					</p>
				</div>
				<div className="flex flex-wrap gap-2">
					<Button
						size="sm"
						variant={filter === "all" ? "secondary" : "outline"}
						onClick={() => setFilter("all")}
					>
						全部（{launchers.length}）
					</Button>
					<Button
						size="sm"
						variant={filter === "offline" ? "secondary" : "outline"}
						onClick={() => setFilter("offline")}
					>
						仅离线（{offlineCount}）
					</Button>
					<Button
						size="sm"
						variant={filter === "needs_attention" ? "secondary" : "outline"}
						onClick={() => setFilter("needs_attention")}
					>
						待关注（{attentionCount}）
					</Button>
				</div>
			</CardHeader>
			<CardContent>
				{visible.length === 0 ? (
					<p className="text-sm text-muted-foreground">当前筛选条件下无节点</p>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-left text-xs">
							<thead className="border-b border-border/60 text-muted-foreground">
								<tr>
									<th className="py-2 pr-3 font-medium">机器</th>
									<th className="py-2 pr-3 font-medium">状态</th>
									<th className="py-2 pr-3 font-medium">系统</th>
									<th className="py-2 pr-3 font-medium">Client 版本</th>
									<th className="py-2 pr-3 font-medium">Launcher 版本</th>
									<th className="py-2 font-medium">最后心跳</th>
									<th className="py-2 font-medium">操作</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-border/50">
								{visible.map((entry) => {
									const hasUniversal =
										entry.launcherFeatures.includes("universal-layout");
									return (
										<tr key={entry.clientId}>
											<td className="py-2 pr-3 font-medium">{entry.name}</td>
											<td className="py-2 pr-3">
												<StatusChip
													label={entry.online ? "在线" : "离线"}
													tone={entry.online ? "success" : "neutral"}
												/>
											</td>
											<td className="py-2 pr-3 text-muted-foreground">
												{entry.os}
											</td>
											<td className="py-2 pr-3 font-mono">
												{entry.clientVersion}
											</td>
											<td className="py-2 pr-3 font-mono">
												{entry.launcherVersion ? (
													<StatusChip
														label={entry.launcherVersion}
														tone={
															targetLauncher &&
															entry.launcherVersion === targetLauncher
																? "success"
																: "warning"
														}
													/>
												) : (
													<StatusChip
														label={
															hasUniversal
																? "未上报（≥ 0.25.0）"
																: "未上报（旧版）"
														}
														tone="neutral"
													/>
												)}
											</td>
											<td className="py-2 text-muted-foreground">
												{formatTime(entry.lastHeartbeatAt)}
											</td>
											<td className="py-2 text-right">
												{!entry.online && (
													<Button
														size="sm"
														variant="outline"
														onClick={() => setRetireTarget(entry)}
													>
														清理…
													</Button>
												)}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
				{retireTarget && (
					<ClientRetireDialog
						clientId={retireTarget.clientId}
						clientName={retireTarget.name}
						onClose={() => setRetireTarget(null)}
						onRetired={() => {
							setRetireTarget(null);
							onRetired?.();
						}}
					/>
				)}
			</CardContent>
		</Card>
	);
}

/**
 * 系统级部署合规摘要（ADR-0027）：全部 Client（含离线）按最后有效摘要判定，
 * 与业务 Release 版本无关；只列出需要人工升级的机器。
 */
function InstallationCompliance({ config }: { config: ClientInstallerConfigInfo | undefined }) {
	const migration = config?.migration;
	if (!migration) return null;
	return (
		<div className="space-y-2 rounded-md border border-border/60 p-3">
			<p className="text-sm font-medium">
				系统级部署 {migration.compliantCount} 台 · 需要人工升级{" "}
				{migration.needsUpgradeCount} 台
			</p>
			{migration.clients.length === 0 ? (
				<p className="text-xs text-muted-foreground">
					所有 Client 均为系统级部署，无需人工迁移。
				</p>
			) : (
				<ul className="space-y-1 text-xs">
					{migration.clients.map((entry) => (
						<li key={entry.clientId} className="flex flex-wrap items-center gap-2">
							<span className="font-medium">{entry.name}</span>
							<span className="text-muted-foreground">· {entry.os}</span>
							<StatusChip
								label={entry.online ? "在线" : "离线"}
								tone={entry.online ? "success" : "neutral"}
							/>
							<StatusChip
								label={`需要人工升级：${upgradeReasonLabel(entry.reason)}`}
								tone="warning"
							/>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

function InstallerCard({
	config,
	loading,
	error,
	saving,
	localOrigin,
	linuxCommand,
	windowsCommand,
	istoreosCommand,
	linuxUninstallCommand,
	windowsUninstallCommand,
	onToggle,
}: {
	config: ClientInstallerConfigInfo | undefined;
	loading: boolean;
	error: string;
	saving: boolean;
	localOrigin: boolean;
	linuxCommand: string;
	windowsCommand: string;
	istoreosCommand: string;
	linuxUninstallCommand: string;
	windowsUninstallCommand: string;
	onToggle: (enabled: boolean) => Promise<void>;
}) {
	const copy = async (value: string) => copyText(value);
	const installCommands: Array<[string, string, string]> = [
		["Windows PowerShell 5.1+", windowsCommand, "需在已提升管理员 PowerShell 执行，脚本不申请 UAC"],
		["Linux Bash", linuxCommand, "普通用户可运行，但必须可完成 sudo 认证；无 root/sudo 时会在下载前失败关闭，不改动现有安装"],
	];
	// 只有配置里存在第三平台时才展示 iStoreOS 命令：缺失时不伪造可用入口。
	if (config?.platforms["linux-x64-musl"]) {
		installCommands.push([
			"iStoreOS 24.10 x64（musl + procd）",
			istoreosCommand,
			"以 root 执行；只接受 linux-x64-musl 全量构件，平台或持久化路径不符时在下载大构件前失败关闭",
		]);
	}
	return (
		<div className="space-y-4">
		<Card>
			<CardHeader>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<div>
						<CardTitle>Client 一键安装</CardTitle>
						<p className="mt-1 text-sm text-muted-foreground">
							Windows SYSTEM 开机任务，Linux systemd 系统服务；两者均在用户登录前启动。
						</p>
					</div>
					<Button
						variant={config?.enabled ? "destructive" : "default"}
						disabled={loading || saving || !config}
						onClick={() => void onToggle(!config?.enabled)}
					>
						{saving ? "保存中…" : config?.enabled ? "禁用一键安装" : "启用一键安装"}
					</Button>
				</div>
			</CardHeader>
			<CardContent className="space-y-4">
				<p className="text-sm text-amber-300">
					启用后，任何能够访问此 Server 的机器都可取得共享 Client PSK
					并完成安装；禁用不会撤销已安装 Client。
				</p>
				{localOrigin && (
					<p className="text-sm text-red-400">
						当前页面使用 localhost，远程目标机通常无法访问生成的命令地址。
					</p>
				)}
				{error && <p className="text-sm text-red-400">{error}</p>}
				<div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
					<span>Server {config?.serverVersion ?? "—"}</span>
					<span>· Release {config?.releaseReady ? "已就绪" : "未就绪"}</span>
					<span>
						· Windows {config?.platforms["win-x64"].available ? "可用" : "不可用"}
					</span>
					<span>
						· Linux {config?.platforms["linux-x64"].available ? "可用" : "不可用"}
					</span>
					{config?.platforms["linux-x64-musl"] && (
						<span>
							· iStoreOS {
								config.platforms["linux-x64-musl"].available
									? "可用"
									: "不可用"
							}
						</span>
					)}
				</div>
				<InstallationCompliance config={config} />
				{installCommands.map(([label, command, hint]) => (
					<div key={label} className="space-y-2">
						<div className="flex items-center justify-between gap-2">
							<div>
								<p className="text-sm font-medium">{label}</p>
								<p className="text-xs text-muted-foreground">{hint}</p>
							</div>
							<Button size="sm" variant="outline" onClick={() => void copy(command)}>
								复制命令
							</Button>
						</div>
						<pre className="overflow-x-auto rounded-md bg-secondary/50 p-3 text-xs">
							<code>{command}</code>
						</pre>
					</div>
				))}
				<p className="text-xs text-muted-foreground">
					支持 Windows 10/11、Server 2019+ x64，以及 Ubuntu 22.04+、Debian
					12+、Rocky/Alma 9+、Alibaba Cloud Linux 3 x64 glibc/systemd；不支持 ARM64、Alpine、WSL 和容器。
				</p>
			</CardContent>
		</Card>
		<Card>
			<CardHeader>
				<CardTitle>Client 一键卸载</CardTitle>
				<p className="mt-1 text-sm text-muted-foreground">
					只清理本机 Client、系统服务与对应自启配置，不影响 Server 数据、Client ID、缓存或其他应用。
				</p>
			</CardHeader>
			<CardContent className="space-y-4">
				{[
					["Windows PowerShell 5.1+", windowsUninstallCommand],
					["Linux Bash", linuxUninstallCommand],
				].map(([label, command]) => (
					<div key={label} className="space-y-2">
						<div className="flex items-center justify-between gap-2">
							<p className="text-sm font-medium">{label}</p>
							<Button size="sm" variant="outline" onClick={() => void copy(command)}>
								复制命令
							</Button>
						</div>
						<pre className="overflow-x-auto rounded-md bg-secondary/50 p-3 text-xs">
							<code>{command}</code>
						</pre>
					</div>
				))}
				<p className="text-xs text-amber-300">
					执行前请确认目标机上的 Client 不再使用；卸载失败时会保留现场，避免误删目录。
				</p>
			</CardContent>
		</Card>
		</div>
	);
}

function ReleaseDetails({ release }: { release: ReleaseInfo }) {
	const clients = Object.entries(release.clientStates);
	return (
		<div className="space-y-5">
			<div className="flex flex-wrap items-center gap-2">
				<StatusChip
					label={releaseStatusLabel(release.status)}
					tone={releaseStatusTone(release.status)}
				/>
				<StatusChip
					label={
						release.scope === "server-only" ? "仅 Server" : "全量（Server + Client）"
					}
					tone="neutral"
				/>
				<span className="text-sm text-muted-foreground">
					{releaseSizeSummary(release)}
				</span>
			</div>
			<div className="grid gap-3 text-sm sm:grid-cols-2">
				<div>
					<p className="font-medium">发起时间</p>
					<p className="mt-1 text-muted-foreground">
						{formatTime(release.createdAt)}
					</p>
				</div>
				<div>
					<p className="font-medium">最后更新</p>
					<p className="mt-1 text-muted-foreground">
						{formatTime(release.updatedAt)}
					</p>
				</div>
				<div>
					<p className="font-medium">操作者</p>
					<p className="mt-1 text-muted-foreground">
						{release.createdByName ?? "—"}
						{release.createdVia ? `（${release.createdVia}）` : ""}
					</p>
				</div>
			</div>
			<div>
				<p className="text-sm font-medium">发版说明</p>
				{release.notes ? (
					<p className="mt-1 whitespace-pre-wrap rounded-md border border-border/60 bg-secondary/30 px-3 py-2 text-sm leading-relaxed text-foreground">
						{release.notes}
					</p>
				) : (
					<p className="mt-1 text-sm text-muted-foreground">暂无说明</p>
				)}
			</div>
			<div>
				<p className="text-sm font-medium">构件</p>
				{Object.keys(release.archives).length === 0 ? (
					<p className="mt-1 text-muted-foreground">—</p>
				) : (
					<div className="mt-1 space-y-2">
						{Object.entries(release.archives).map(([platform, archive]) => (
							<div key={platform}>
								<p className="font-mono text-xs font-medium">{platform}</p>
								{archive && (
									<div className="mb-1">
										<StatusChip
											label={archiveStatus(archive).label}
											tone={archiveStatus(archive).tone}
										/>
									</div>
								)}
								<p className="break-all font-mono text-xs text-muted-foreground">
									{formatSize(archive?.size ?? 0)} · {archive?.fileName}
									{archive && "deltas" in archive && archive.deltas?.length
										? ` · ${archive.deltas.length} 个增量`
										: ""}
								</p>
								<p className="break-all font-mono text-xs text-muted-foreground">
									sha256 {archive?.sha256}
								</p>
								{archive?.availability === "cleaned" && (
									<p className="text-xs text-muted-foreground">
										清理时间：{formatTime(archive.cleanedAt)}
									</p>
								)}
							</div>
						))}
					</div>
				)}
			</div>
			{release.errorMessage && (
				<div>
					<p className="text-sm font-medium">失败原因</p>
					<p className="mt-1 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
						{release.errorMessage}
					</p>
				</div>
			)}
			<div>
				<p className="text-sm font-medium">客户端更新明细</p>
				{release.scope === "server-only" ? (
					<p className="mt-1 text-sm text-muted-foreground">
						本次发版为 server-only 作用域，仅更新 Server，跳过 Client 更新
					</p>
				) : clients.length === 0 ? (
					<p className="mt-1 text-sm text-muted-foreground">尚未开始</p>
				) : (
					<div className="mt-2 overflow-x-auto rounded-md border border-border/60">
						<table className="w-full text-sm">
							<thead>
								<tr className="border-b border-border/60 text-left text-muted-foreground">
									<th className="px-3 py-2 font-medium">客户端</th>
									<th className="px-3 py-2 font-medium">状态</th>
									<th className="px-3 py-2 font-medium">失败原因</th>
									<th className="px-3 py-2 font-medium">时间</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-border/60">
								{clients.map(([clientId, entry]) => {
									const displayName = entry.clientName ?? clientId;
									return (
										<tr key={clientId}>
											<td className="max-w-56 truncate px-3 py-2 text-xs">
												<Link
													to={`/machines/${encodeURIComponent(clientId)}/overview`}
													className="rounded-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
													title={displayName}
												>
													{displayName}
												</Link>
											</td>
										<td className="px-3 py-2">
											<StatusChip
												label={clientStateLabel(entry.state)}
												tone={clientStateTone(entry.state)}
											/>
										</td>
										<td className="max-w-64 px-3 py-2">
											{entry.reason ? (
												<p className="truncate text-xs text-red-400" title={entry.reason}>
													{entry.reason}
												</p>
											) : (
												<span className="text-xs text-muted-foreground">—</span>
											)}
										</td>
										<td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
											{formatTime(entry.at)}
										</td>
									</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</div>
		</div>
	);
}
