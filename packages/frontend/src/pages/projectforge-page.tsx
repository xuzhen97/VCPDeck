import type {
	PaginatedResult,
	ProjectForgeAuditInfo,
	ProjectForgeClientOverview,
	ProjectForgeRemoteProjectItem,
} from "@vcpdeck/shared";
import { FolderGit2, RefreshCw, Search } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useSdk } from "@/api/context";
import { useResource } from "@/api/hooks/use-resource";
import { EmptyState, ErrorState, LoadingState } from "@/components/async-state";
import { PageHeading } from "@/components/page-heading";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const STATUS_TONE: Record<string, "success" | "warning" | "neutral"> = {
	accepted: "success",
	review: "warning",
	active: "neutral",
};

const STATUS_LABEL: Record<string, string> = {
	accepted: "已验收",
	review: "待验收",
	active: "施工中",
};

/** 跨机 V工程总览：直接读取 Server 轻量工程投影表，离线机器保留只读摘要可见。 */
export function ProjectForgePage() {
	const sdk = useSdk();
	const [clientId, setClientId] = useState("");
	const [status, setStatus] = useState("");
	const [q, setQ] = useState("");
	const [includeDeleted, setIncludeDeleted] = useState(false);
	const [onlineOnly, setOnlineOnly] = useState(false);
	const [page, setPage] = useState(1);
	const [viewMode, setViewMode] = useState<"projects" | "audits">("projects");

	const loadBundle = useCallback(
		async (signal: AbortSignal) => {
			const [clients, projects, audits] = await Promise.all([
				sdk.projectforge.listClients(signal),
				sdk.projectforge.listProjects(
					{
						...(clientId ? { clientId } : {}),
						...(status ? { status } : {}),
						...(q.trim() ? { q: q.trim() } : {}),
						includeDeleted,
						onlineOnly,
						page,
						pageSize: 20,
					},
					signal,
				),
				sdk.projectforge.listAudits(
					{ ...(clientId ? { clientId } : {}), page: 1, pageSize: 20 },
					signal,
				),
			]);
			return {
				clients,
				projects,
				audits,
			} as {
				clients: ProjectForgeClientOverview[];
				projects: PaginatedResult<ProjectForgeRemoteProjectItem>;
				audits: PaginatedResult<ProjectForgeAuditInfo>;
			};
		},
		[sdk, clientId, status, q, includeDeleted, onlineOnly, page],
	);

	const resource = useResource(loadBundle);

	const summary = useMemo(() => {
		const clients = resource.data?.clients ?? [];
		const readyCount = clients.filter(
			(c) => c.online && c.projectforge?.available,
		).length;
		const totalWorkspaces = clients.reduce(
			(acc, c) => acc + (c.projectforge?.workspaceCount ?? 0),
			0,
		);
		const totalProjects = clients.reduce((acc, c) => acc + c.projectCount, 0);
		return {
			nodeCount: clients.length,
			readyCount,
			totalWorkspaces,
			totalProjects,
		};
	}, [resource.data]);

	if (resource.loading && !resource.data) {
		return <LoadingState label="正在加载跨机 V工程总览…" />;
	}
	if (resource.error && !resource.data) {
		return (
			<ErrorState
				message="无法加载跨机 V工程数据"
				onRetry={resource.reload}
			/>
		);
	}

	const clients = resource.data?.clients ?? [];
	const projectsPage = resource.data?.projects;
	const auditsPage = resource.data?.audits;

	return (
		<div className="space-y-6">
			<PageHeading
				title="分布式 V工程"
				description="统一统筹多台目标机器的 ProjectForge 代码施工；列表来自 Server 轻量投影，离线节点保持只读可见。"
				actions={
					<div className="flex items-center gap-2">
						<Button
							type="button"
							variant={viewMode === "projects" ? "default" : "outline"}
							size="sm"
							onClick={() => setViewMode("projects")}
						>
							工程看板
						</Button>
						<Button
							type="button"
							variant={viewMode === "audits" ? "default" : "outline"}
							size="sm"
							onClick={() => setViewMode("audits")}
						>
							控制面审计
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={resource.reload}
						>
							<RefreshCw className="mr-1.5 size-3.5" />
							刷新
						</Button>
					</div>
				}
			/>

			<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				<Card>
					<CardContent className="pt-5">
						<div className="text-xs text-muted-foreground">就绪施工节点</div>
						<div className="mt-1 text-2xl font-semibold">
							{summary.readyCount} / {summary.nodeCount}
						</div>
					</CardContent>
				</Card>
				<Card>
					<CardContent className="pt-5">
						<div className="text-xs text-muted-foreground">已挂载工作区</div>
						<div className="mt-1 text-2xl font-semibold">
							{summary.totalWorkspaces}
						</div>
					</CardContent>
				</Card>
				<Card>
					<CardContent className="pt-5">
						<div className="text-xs text-muted-foreground">活跃投影工程</div>
						<div className="mt-1 text-2xl font-semibold">
							{summary.totalProjects}
						</div>
					</CardContent>
				</Card>
				<Card>
					<CardContent className="pt-5">
						<div className="text-xs text-muted-foreground">近期审计记录</div>
						<div className="mt-1 text-2xl font-semibold">
							{auditsPage?.total ?? 0}
						</div>
					</CardContent>
				</Card>
			</div>

			{clients.length > 0 && (
				<Card>
					<CardHeader className="pb-3">
						<CardTitle className="text-base">节点状态</CardTitle>
					</CardHeader>
					<CardContent className="flex flex-wrap gap-3">
						{clients.map((node) => {
							const ready = node.online && node.projectforge?.available;
							return (
								<Link
									key={node.clientId}
									to={`/machines/${encodeURIComponent(node.clientId)}/projectforge`}
									className="flex items-center gap-2.5 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-sm transition-colors hover:bg-secondary/50"
								>
									<FolderGit2 className="size-4 text-primary" />
									<span className="font-medium">{node.name}</span>
									<StatusChip
										label={
											ready
												? `${node.projectforge?.workspaceCount ?? 0} 工作区 · ${node.projectCount} 工程`
												: node.online
													? node.projectforge?.code === "BINARY_NOT_FOUND"
														? "缺索引二进制"
														: "未就绪"
													: "离线"
										}
										tone={
											ready ? "success" : node.online ? "warning" : "neutral"
										}
									/>
								</Link>
							);
						})}
					</CardContent>
				</Card>
			)}

			{viewMode === "projects" ? (
				<Card>
					<CardHeader className="space-y-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<CardTitle className="text-base">跨机工程投影列表</CardTitle>
							<span className="text-xs text-muted-foreground">
								共 {projectsPage?.total ?? 0} 条记录
							</span>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<div className="relative min-w-[200px] flex-1">
								<Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
								<Input
									aria-label="搜索工程"
									className="pl-8"
									placeholder="按工程 ID、名称或工作区搜索…"
									value={q}
									onChange={(e) => {
										setQ(e.target.value);
										setPage(1);
									}}
								/>
							</div>
							<select
								aria-label="筛选机器"
								className="h-9 rounded-md border border-border bg-background px-3 text-sm"
								value={clientId}
								onChange={(e) => {
									setClientId(e.target.value);
									setPage(1);
								}}
							>
								<option value="">全部机器</option>
								{clients.map((c) => (
									<option key={c.clientId} value={c.clientId}>
										{c.name} ({c.online ? "在线" : "离线"})
									</option>
								))}
							</select>
							<select
								aria-label="筛选状态"
								className="h-9 rounded-md border border-border bg-background px-3 text-sm"
								value={status}
								onChange={(e) => {
									setStatus(e.target.value);
									setPage(1);
								}}
							>
								<option value="">全部状态</option>
								<option value="active">施工中 (active)</option>
								<option value="review">待验收 (review)</option>
								<option value="accepted">已验收 (accepted)</option>
							</select>
							<label className="flex items-center gap-1.5 text-xs text-muted-foreground">
								<input
									type="checkbox"
									checked={onlineOnly}
									onChange={(e) => {
										setOnlineOnly(e.target.checked);
										setPage(1);
									}}
								/>
								仅看在线
							</label>
							<label className="flex items-center gap-1.5 text-xs text-muted-foreground">
								<input
									type="checkbox"
									checked={includeDeleted}
									onChange={(e) => {
										setIncludeDeleted(e.target.checked);
										setPage(1);
									}}
								/>
								含软删
							</label>
						</div>
					</CardHeader>
					<CardContent>
						{!projectsPage || projectsPage.data.length === 0 ? (
							<EmptyState
								title="暂无 V工程投影"
								description="可先进入任意在线机器的「V工程」页签挂载工作区并创建工程。"
							/>
						) : (
							<div className="space-y-3">
								<div className="divide-y divide-border/60 rounded-lg border border-border/70">
									{projectsPage.data.map((proj) => {
										const pct =
											proj.todoTotal > 0
												? Math.round((proj.todoDone / proj.todoTotal) * 100)
												: 0;
										return (
											<div
												key={`${proj.clientId}:${proj.projectId}`}
												className={`flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between ${
													!proj.clientOnline ? "opacity-75" : ""
												}`}
											>
												<div className="min-w-0 space-y-1">
													<div className="flex flex-wrap items-center gap-2">
														<code className="rounded bg-secondary px-1.5 py-0.5 text-xs">
															{proj.projectId}
														</code>
														<span className="truncate font-medium">
															{proj.name}
														</span>
														<StatusChip
															label={
																proj.deletedAt
																	? "已软删"
																	: STATUS_LABEL[proj.status] ?? proj.status
															}
															tone={
																proj.deletedAt
																	? "danger"
																	: STATUS_TONE[proj.status] ?? "neutral"
															}
														/>
														<StatusChip
															label={`${proj.clientName} · ${proj.clientOnline ? "在线" : "离线只读"}`}
															tone={proj.clientOnline ? "success" : "neutral"}
														/>
													</div>
													<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
														<span>
															工作区：{proj.workspaceAlias ?? "默认"}
														</span>
														<span>
															Todo：{proj.todoDone}/{proj.todoTotal}
															{proj.todoTotal > 0 ? ` (${pct}%)` : ""}
														</span>
														{proj.latestBatchId !== null && (
															<span>
																最新批次：b{proj.latestBatchId}
																{proj.latestReason
																	? ` · ${proj.latestReason}`
																	: ""}
															</span>
														)}
														<span>
															更新：{new Date(proj.updatedAt).toLocaleString()}
														</span>
													</div>
												</div>
												<div className="flex shrink-0 items-center gap-2">
													<Link
														to={`/machines/${encodeURIComponent(proj.clientId)}/projectforge?projectId=${encodeURIComponent(proj.projectId)}`}
													>
														<Button
															size="sm"
															variant={proj.clientOnline ? "default" : "outline"}
														>
															{proj.clientOnline ? "进入施工台" : "查看摘要"}
														</Button>
													</Link>
												</div>
											</div>
										);
									})}
								</div>

								{projectsPage.totalPages > 1 && (
									<div className="flex items-center justify-end gap-2 pt-2">
										<Button
											size="sm"
											variant="outline"
											disabled={page <= 1}
											onClick={() => setPage((p) => Math.max(1, p - 1))}
										>
											上一页
										</Button>
										<span className="text-xs text-muted-foreground">
											第 {projectsPage.page} / {projectsPage.totalPages} 页
										</span>
										<Button
											size="sm"
											variant="outline"
											disabled={page >= projectsPage.totalPages}
											onClick={() => setPage((p) => p + 1)}
										>
											下一页
										</Button>
									</div>
								)}
							</div>
						)}
					</CardContent>
				</Card>
			) : (
				<Card>
					<CardHeader>
						<CardTitle className="text-base">
							ProjectForge 控制面审计（只记操作与耗时，不记源码正文）
						</CardTitle>
					</CardHeader>
					<CardContent>
						{!auditsPage || auditsPage.data.length === 0 ? (
							<EmptyState title="暂无审计记录" />
						) : (
							<div className="divide-y divide-border/60 rounded-lg border border-border/70">
								{auditsPage.data.map((audit) => (
									<div
										key={audit.id}
										className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
									>
										<div className="flex flex-wrap items-center gap-2">
											<StatusChip
												label={audit.ok ? "OK" : audit.errorCode ?? "ERR"}
												tone={audit.ok ? "success" : "danger"}
											/>
											<code className="text-xs font-semibold">
												{audit.command}
											</code>
											{audit.projectId && (
												<code className="rounded bg-secondary px-1.5 py-0.5 text-xs">
													{audit.projectId}
												</code>
											)}
											<span className="text-xs text-muted-foreground">
												@{audit.actorName} · 节点 {audit.clientId.slice(0, 8)}
											</span>
										</div>
										<div className="text-xs text-muted-foreground">
											{audit.durationMs}ms ·{" "}
											{new Date(audit.createdAt).toLocaleString()}
										</div>
									</div>
								))}
							</div>
						)}
					</CardContent>
				</Card>
			)}
		</div>
	);
}
