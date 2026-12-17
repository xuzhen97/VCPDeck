import {
	PROJECTFORGE_LOCAL_DEFAULT_PORT,
	type PaginatedResult,
	type ProjectForgeAuditInfo,
	type ProjectForgeClientOverview,
	type ProjectForgeLocalAuthInfo,
	type ProjectForgeRemoteProjectItem,
} from "@vcpdeck/shared";
import {
	Copy,
	Eye,
	EyeOff,
	FolderGit2,
	KeyRound,
	RefreshCw,
	RotateCw,
	Search,
	Trash2,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useSdk } from "@/api/context";
import { useResource } from "@/api/hooks/use-resource";
import { EmptyState, ErrorState, LoadingState } from "@/components/async-state";
import { PageHeading } from "@/components/page-heading";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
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

function projectSelectionKey(
	proj: Pick<ProjectForgeRemoteProjectItem, "clientId" | "projectId">,
): string {
	return `${proj.clientId}:${proj.projectId}`;
}

/** 仅允许删除在线机器上未软删且状态为「已验收」的 V 工程。 */
function canDeleteProject(proj: ProjectForgeRemoteProjectItem): boolean {
	return proj.clientOnline && !proj.deletedAt && proj.status === "accepted";
}

function disabledDeleteReason(proj: ProjectForgeRemoteProjectItem): string {
	if (proj.deletedAt) return "工程已软删";
	if (!proj.clientOnline) return "机器离线，仅支持只读查看";
	return "仅支持删除已验收 (accepted) 状态的工程";
}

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
	const [localAuth, setLocalAuth] = useState<ProjectForgeLocalAuthInfo | null>(
		null,
	);
	const [revealedToken, setRevealedToken] = useState<string | null>(null);
	const [customTokenInput, setCustomTokenInput] = useState("");
	const [authBusy, setAuthBusy] = useState(false);
	const [authNotice, setAuthNotice] = useState<string | null>(null);
	const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
	const [deleteTargets, setDeleteTargets] = useState<
		ProjectForgeRemoteProjectItem[]
	>([]);
	const [deleteBusy, setDeleteBusy] = useState(false);
	const [deleteNotice, setDeleteNotice] = useState<{
		tone: "success" | "error";
		text: string;
	} | null>(null);

	const loadBundle = useCallback(
		async (signal: AbortSignal) => {
			const [clients, projects, audits, authInfo] = await Promise.all([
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
				sdk.projectforge.getLocalAuth?.({ signal }).catch(() => null) ??
					Promise.resolve(null),
			]);
			if (authInfo) {
				setLocalAuth(authInfo);
			}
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

	const handleToggleReveal = useCallback(async () => {
		if (revealedToken) {
			setRevealedToken(null);
			return;
		}
		if (!sdk.projectforge.getLocalAuth) return;
		setAuthBusy(true);
		setAuthNotice(null);
		try {
			const info = await sdk.projectforge.getLocalAuth({ reveal: true });
			setLocalAuth(info);
			setRevealedToken(info.token ?? null);
		} catch (error) {
			setAuthNotice(
				error instanceof Error ? error.message : "读取集群本机 Token 失败",
			);
		} finally {
			setAuthBusy(false);
		}
	}, [revealedToken, sdk]);

	const handleCopyToken = useCallback(async () => {
		if (!sdk.projectforge.getLocalAuth) return;
		setAuthBusy(true);
		setAuthNotice(null);
		try {
			let token = revealedToken;
			if (!token) {
				const info = await sdk.projectforge.getLocalAuth({ reveal: true });
				setLocalAuth(info);
				token = info.token ?? null;
				setRevealedToken(token);
			}
			if (token && navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(token);
				setAuthNotice("已复制集群统一 Token 到剪贴板");
			}
		} catch (error) {
			setAuthNotice(error instanceof Error ? error.message : "复制 Token 失败");
		} finally {
			setAuthBusy(false);
		}
	}, [revealedToken, sdk]);

	const handleSaveCustomToken = useCallback(async () => {
		if (!sdk.projectforge.setLocalAuth || !customTokenInput.trim()) return;
		setAuthBusy(true);
		setAuthNotice(null);
		try {
			const updated = await sdk.projectforge.setLocalAuth(
				customTokenInput.trim(),
			);
			setLocalAuth(updated);
			setRevealedToken(updated.token ?? null);
			setCustomTokenInput("");
			setAuthNotice(
				`已更新统一 Token（v${updated.version}），并同步至 ${updated.connectedSyncedClients ?? 0} 台在线机器`,
			);
		} catch (error) {
			setAuthNotice(
				error instanceof Error ? error.message : "设置自定义 Token 失败",
			);
		} finally {
			setAuthBusy(false);
		}
	}, [customTokenInput, sdk]);

	const handleRotateToken = useCallback(async () => {
		if (!sdk.projectforge.rotateLocalAuth) return;
		setAuthBusy(true);
		setAuthNotice(null);
		try {
			const rotated = await sdk.projectforge.rotateLocalAuth();
			setLocalAuth(rotated);
			setRevealedToken(rotated.token ?? null);
			setAuthNotice(
				`已轮换统一 Token（v${rotated.version}），并同步至 ${rotated.connectedSyncedClients ?? 0} 台在线机器`,
			);
		} catch (error) {
			setAuthNotice(error instanceof Error ? error.message : "轮换 Token 失败");
		} finally {
			setAuthBusy(false);
		}
	}, [sdk]);

	const resource = useResource(loadBundle);

	const clearSelection = useCallback(() => {
		setSelectedKeys(new Set());
	}, []);

	const toggleSelectProject = useCallback(
		(proj: ProjectForgeRemoteProjectItem, checked: boolean) => {
			const key = projectSelectionKey(proj);
			setSelectedKeys((prev) => {
				const next = new Set(prev);
				if (checked) next.add(key);
				else next.delete(key);
				return next;
			});
		},
		[],
	);

	const handleConfirmDelete = useCallback(async () => {
		if (deleteTargets.length === 0) return;
		setDeleteBusy(true);
		setDeleteNotice(null);
		try {
			const grouped = new Map<string, ProjectForgeRemoteProjectItem[]>();
			for (const item of deleteTargets) {
				const list = grouped.get(item.clientId) ?? [];
				list.push(item);
				grouped.set(item.clientId, list);
			}

			const deletedKeys = new Set<string>();
			let deletedCount = 0;
			const errors: string[] = [];

			await Promise.all(
				[...grouped.entries()].map(async ([targetClientId, items]) => {
					try {
						await sdk.projectforge.invoke(targetClientId, "DeleteProjects", {
							projectIds: items.map((i) => i.projectId),
						});
						deletedCount += items.length;
						for (const item of items) {
							deletedKeys.add(projectSelectionKey(item));
						}
					} catch (error) {
						const clientLabel = items[0]?.clientName ?? targetClientId;
						const msg =
							error instanceof Error ? error.message : "删除工程失败";
						errors.push(`${clientLabel}：${msg}`);
					}
				}),
			);

			if (deletedKeys.size > 0) {
				setSelectedKeys((prev) => {
					const next = new Set(prev);
					for (const key of deletedKeys) next.delete(key);
					return next;
				});
			}
			setDeleteTargets([]);
			if (errors.length > 0) {
				setDeleteNotice({
					tone: "error",
					text:
						deletedCount > 0
							? `已删除 ${deletedCount} 个工程，部分失败：${errors.join("；")}`
							: `删除失败：${errors.join("；")}`,
				});
			} else {
				setDeleteNotice({
					tone: "success",
					text: `已删除 ${deletedCount} 个已验收工程`,
				});
			}
			resource.reload();
		} finally {
			setDeleteBusy(false);
		}
	}, [deleteTargets, resource, sdk]);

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
	const visibleProjects = projectsPage?.data ?? [];
	const deletableProjects = visibleProjects.filter(canDeleteProject);
	const selectedProjects = deletableProjects.filter((p) =>
		selectedKeys.has(projectSelectionKey(p)),
	);
	const allDeletableSelected =
		deletableProjects.length > 0 &&
		selectedProjects.length === deletableProjects.length;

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

			{localAuth && (
				<Card>
					<CardHeader className="pb-3">
						<CardTitle className="flex items-center gap-2 text-base">
							<KeyRound className="size-4 text-primary" />
							本机直连凭证（全集群统一）
							<StatusChip
								label={`v${localAuth.version}`}
								tone="neutral"
							/>
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3 text-sm">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="text-muted-foreground">
								默认回环端点：
								<code className="ml-1 rounded bg-secondary px-1.5 py-0.5 text-xs text-foreground">
									http://127.0.0.1:{PROJECTFORGE_LOCAL_DEFAULT_PORT}
								</code>
								<span className="ml-3">
									当前凭证：
									<code className="ml-1 rounded bg-secondary px-1.5 py-0.5 text-xs text-foreground">
										{revealedToken ?? localAuth.tokenPreview ?? "未生成"}
									</code>
								</span>
							</div>
							<div className="flex flex-wrap items-center gap-2">
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={authBusy}
									onClick={() => void handleToggleReveal()}
								>
									{revealedToken ? (
										<>
											<EyeOff className="mr-1.5 size-3.5" />
											隐藏
										</>
									) : (
										<>
											<Eye className="mr-1.5 size-3.5" />
											显示 Token
										</>
									)}
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={authBusy}
									onClick={() => void handleCopyToken()}
								>
									<Copy className="mr-1.5 size-3.5" />
									复制
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={authBusy}
									onClick={() => void handleRotateToken()}
								>
									<RotateCw className="mr-1.5 size-3.5" />
									轮换 Token
								</Button>
							</div>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<Input
								value={customTokenInput}
								onChange={(e) => setCustomTokenInput(e.target.value)}
								placeholder="输入自定义集群 Token（至少 24 个字符，不含空白）"
								className="h-8 max-w-md font-mono text-xs"
							/>
							<Button
								type="button"
								size="sm"
								disabled={authBusy || customTokenInput.trim().length < 24}
								onClick={() => void handleSaveCustomToken()}
							>
								应用自定义 Token
							</Button>
						</div>
						{authNotice && (
							<div className="text-xs text-muted-foreground">{authNotice}</div>
						)}
					</CardContent>
				</Card>
			)}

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
										clearSelection();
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
									clearSelection();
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
									clearSelection();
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
										clearSelection();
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
										clearSelection();
									}}
								/>
								含软删
							</label>
						</div>
					</CardHeader>
					<CardContent>
						{deleteNotice && (
							<div
								role="status"
								className={`mb-3 rounded-md border px-3 py-2 text-xs ${
									deleteNotice.tone === "error"
										? "border-destructive/40 bg-destructive/10 text-destructive"
										: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
								}`}
							>
								{deleteNotice.text}
							</div>
						)}
						{!projectsPage || projectsPage.data.length === 0 ? (
							<EmptyState
								title="暂无 V工程投影"
								description="可先进入任意在线机器的「V工程」页签挂载工作区并创建工程。"
							/>
						) : (
							<div className="space-y-3">
								<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-secondary/20 px-3 py-2 text-xs">
									<label className="flex items-center gap-2 text-muted-foreground">
										<input
											type="checkbox"
											aria-label="全选当前页已验收工程"
											disabled={deletableProjects.length === 0 || deleteBusy}
											checked={allDeletableSelected}
											onChange={(e) => {
												if (e.target.checked) {
													setSelectedKeys(
														new Set(
															deletableProjects.map(projectSelectionKey),
														),
													);
												} else {
													clearSelection();
												}
											}}
										/>
										<span>
											全选当前页已验收（可删 {deletableProjects.length} 项）
										</span>
									</label>
									<div className="flex items-center gap-2">
										{selectedProjects.length > 0 && (
											<>
												<span className="text-muted-foreground">
													已选 {selectedProjects.length} 项
												</span>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													disabled={deleteBusy}
													onClick={clearSelection}
												>
													清空选择
												</Button>
												<Button
													type="button"
													size="sm"
													variant="destructive"
													disabled={deleteBusy}
													onClick={() => setDeleteTargets(selectedProjects)}
												>
													<Trash2 className="mr-1 size-3.5" />
													批量删除 ({selectedProjects.length})
												</Button>
											</>
										)}
									</div>
								</div>
								<div className="divide-y divide-border/60 rounded-lg border border-border/70">
									{projectsPage.data.map((proj) => {
										const pct =
											proj.todoTotal > 0
												? Math.round((proj.todoDone / proj.todoTotal) * 100)
												: 0;
										const deletable = canDeleteProject(proj);
										const key = projectSelectionKey(proj);
										const checked = deletable && selectedKeys.has(key);
										return (
											<div
												key={key}
												className={`flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between ${
													!proj.clientOnline ? "opacity-75" : ""
												}`}
											>
												<div className="flex min-w-0 items-start gap-3">
													<input
														type="checkbox"
														aria-label={`选择工程 ${proj.name}`}
														className="mt-1 shrink-0"
														disabled={!deletable || deleteBusy}
														title={
															deletable
																? "勾选以批量删除该已验收工程"
																: disabledDeleteReason(proj)
														}
														checked={checked}
														onChange={(e) =>
															toggleSelectProject(proj, e.target.checked)
														}
													/>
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
												</div>
												<div className="flex shrink-0 items-center gap-2">
													{deletable && (
														<Button
															type="button"
															size="sm"
															variant="outline"
															aria-label={`删除工程 ${proj.name}`}
															disabled={deleteBusy}
															className="border-destructive/40 text-destructive hover:bg-destructive/10"
															onClick={() => setDeleteTargets([proj])}
														>
															<Trash2 className="mr-1 size-3.5" />
															删除
														</Button>
													)}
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
											onClick={() => {
												setPage((p) => Math.max(1, p - 1));
												clearSelection();
											}}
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
											onClick={() => {
												setPage((p) => p + 1);
												clearSelection();
											}}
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

			<Dialog
				open={deleteTargets.length > 0}
				onOpenChange={(open) => {
					if (!open && !deleteBusy) setDeleteTargets([]);
				}}
			>
				<DialogContent>
					<DialogTitle>
						{deleteTargets.length === 1
							? "确认删除已验收 V工程"
							: `确认批量删除 ${deleteTargets.length} 个已验收 V工程`}
					</DialogTitle>
					<DialogDescription>
						删除后将从默认列表中移除（软删，可在「含软删」视图下查看或经工具恢复）。
					</DialogDescription>
					<ul className="mt-3 max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-border/60 bg-secondary/20 p-3 text-xs">
						{deleteTargets.slice(0, 8).map((item) => (
							<li
								key={projectSelectionKey(item)}
								className="flex items-center justify-between gap-2"
							>
								<span className="truncate font-medium">
									<code className="mr-1.5 rounded bg-secondary px-1 py-0.5">
										{item.projectId}
									</code>
									{item.name}
								</span>
								<span className="shrink-0 text-muted-foreground">
									{item.clientName}
								</span>
							</li>
						))}
						{deleteTargets.length > 8 && (
							<li className="text-muted-foreground">
								…等共 {deleteTargets.length} 个已验收工程
							</li>
						)}
					</ul>
					<div className="mt-5 flex justify-end gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={deleteBusy}
							onClick={() => setDeleteTargets([])}
						>
							取消
						</Button>
						<Button
							type="button"
							variant="destructive"
							size="sm"
							disabled={deleteBusy}
							onClick={handleConfirmDelete}
						>
							{deleteBusy ? "删除中…" : "确认删除"}
						</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}
