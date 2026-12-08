import type {
	ClientInfo,
	ProjectForgeRemoteProjectItem,
	ProjectForgeWorkspaceInfo,
} from "@vcpdeck/shared";
import {
	CheckCircle2,
	FolderPlus,
	GitCompare,
	History,
	ListTodo,
	Plus,
	RefreshCw,
	RotateCcw,
	Search,
	Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import { useSearchParams } from "react-router-dom";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { EmptyState, ErrorState, LoadingState } from "@/components/async-state";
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
import { Label } from "@/components/ui/label";

type PfSubTab = "overview" | "timeline" | "diff" | "history" | "report";

interface ProjectTodoItem {
	seq: number;
	title: string;
	status: "pending" | "doing" | "done" | "blocked";
}

interface TimelineEntry {
	id: number;
	kind?: string;
	reason?: string | null;
	actor?: string;
	maid?: string;
	created_at?: string;
	nodeCount?: number;
	added?: number;
	removed?: number;
}

interface HistoryNodeItem {
	id: number;
	batch_id?: number;
	op: string;
	file_path: string;
	reason?: string | null;
	maid?: string;
	created_at?: string;
}

interface GetProjectPayload {
	content?: Array<{ type: string; text?: string }>;
	details?: {
		project?: Record<string, unknown>;
		todos?: ProjectTodoItem[];
		stats?: {
			nodeCount?: number;
			fileCount?: number;
			added?: number;
			removed?: number;
			lastAt?: string;
		};
		timeline?: TimelineEntry[];
	};
}

/** 语法着色展示 Unified Diff 文本。 */
function DiffTextBlock({ text }: { text: string }) {
	const lines = text.split("\n");
	return (
		<pre className="max-h-[480px] overflow-auto rounded-lg border border-border/70 bg-zinc-950 p-3 font-mono text-xs leading-relaxed">
			{lines.map((line, idx) => {
				let cls = "text-zinc-300";
				if (line.startsWith("+") && !line.startsWith("+++")) {
					cls = "bg-emerald-500/10 text-emerald-300";
				} else if (line.startsWith("-") && !line.startsWith("---")) {
					cls = "bg-red-500/10 text-red-300";
				} else if (line.startsWith("@@")) {
					cls = "text-sky-400";
				} else if (line.startsWith("### ") || line.startsWith("--- ") || line.startsWith("+++ ")) {
					cls = "font-semibold text-amber-300";
				}
				return (
					<div key={idx} className={`whitespace-pre-wrap px-1 ${cls}`}>
						{line || " "}
					</div>
				);
			})}
		</pre>
	);
}

/** 单机 V工程施工台（接入机器详情页 `projectforge` Tab）。 */
export function MachineProjectForgePanel({
	clientId,
	client,
}: {
	clientId: string;
	client?: ClientInfo;
}) {
	const sdk = useSdk();
	const [searchParams, setSearchParams] = useSearchParams();
	const initialProjectId = searchParams.get("projectId") ?? "";

	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const hasOverviewRef = useRef(false);
	const detailReqSeqRef = useRef(0);
	const [projects, setProjects] = useState<ProjectForgeRemoteProjectItem[]>([]);
	const [workspaces, setWorkspaces] = useState<ProjectForgeWorkspaceInfo[]>([]);
	const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId);
	const [subTab, setSubTab] = useState<PfSubTab>("overview");

	const [detailLoading, setDetailLoading] = useState(false);
	const [projectDetail, setProjectDetail] = useState<GetProjectPayload | null>(null);
	const [newTodoTitle, setNewTodoTitle] = useState("");

	const [historyQuery, setHistoryQuery] = useState("");
	const [historyPath, setHistoryPath] = useState("");
	const [historyMaid, setHistoryMaid] = useState("");
	const [historyOp, setHistoryOp] = useState("");
	const [historyNodes, setHistoryNodes] = useState<HistoryNodeItem[]>([]);
	const [diffText, setDiffText] = useState("");
	const [diffRefLabel, setDiffRefLabel] = useState("");

	const [reportStatus, setReportStatus] = useState<"review" | "accepted">("review");
	const [reportSummary, setReportSummary] = useState("");
	const [reportConclusion, setReportConclusion] = useState("");
	const [actionMsg, setActionMsg] = useState<string | null>(null);
	const [actionErr, setActionErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const [wsDialogOpen, setWsDialogOpen] = useState(false);
	const [wsAlias, setWsAlias] = useState("");
	const [wsPath, setWsPath] = useState("");
	const [wsActive, setWsActive] = useState(true);

	const [createProjOpen, setCreateProjOpen] = useState(false);
	const [newProjName, setNewProjName] = useState("");
	const [newProjWsId, setNewProjWsId] = useState("");
	const [newProjTodos, setNewProjTodos] = useState("");

	const isOnline = client?.online ?? false;
	const pfCap = client?.capabilityDetails?.projectforge;
	const canInvoke = isOnline && pfCap?.available === true;

	const loadOverview = useCallback(
		async (options?: { silent?: boolean }) => {
			const silent = options?.silent ?? hasOverviewRef.current;
			if (!silent) setLoading(true);
			setError(null);
			try {
				const page = await sdk.projectforge.listProjects({
					clientId,
					page: 1,
					pageSize: 100,
				});
				hasOverviewRef.current = true;
				setProjects(page.data);
				setSelectedProjectId((prev) =>
					prev && page.data.some((p) => p.projectId === prev)
						? prev
						: (page.data[0]?.projectId ?? ""),
				);
				if (canInvoke) {
					const ws = await sdk.projectforge.listWorkspaces(clientId);
					setWorkspaces(ws);
				}
			} catch (cause) {
				setError(apiErrorMessage(cause, "加载机器 ProjectForge 数据失败"));
			} finally {
				if (!silent) setLoading(false);
			}
		},
		[sdk, clientId, canInvoke],
	);

	useEffect(() => {
		hasOverviewRef.current = false;
		void loadOverview({ silent: false });
	}, [loadOverview]);

	const loadProjectDetail = useCallback(
		async (projectId: string, options?: { silent?: boolean }) => {
			const seq = ++detailReqSeqRef.current;
			if (!projectId || !canInvoke) {
				setProjectDetail(null);
				setDetailLoading(false);
				return;
			}
			const silent = options?.silent ?? false;
			if (!silent) setDetailLoading(true);
			setActionErr(null);
			try {
				const res = (await sdk.projectforge.invoke(clientId, "GetProject", {
					projectId,
					limit: 30,
				})) as GetProjectPayload;
				if (seq === detailReqSeqRef.current) {
					setProjectDetail(res);
				}
			} catch (cause) {
				if (seq === detailReqSeqRef.current) {
					setActionErr(apiErrorMessage(cause, "读取工程详情失败"));
				}
			} finally {
				if (seq === detailReqSeqRef.current && !silent) {
					setDetailLoading(false);
				}
			}
		},
		[sdk, clientId, canInvoke],
	);

	async function handleRefresh() {
		setRefreshing(true);
		try {
			await Promise.all([
				loadOverview({ silent: true }),
				selectedProjectId
					? loadProjectDetail(selectedProjectId, { silent: true })
					: Promise.resolve(),
			]);
		} finally {
			setRefreshing(false);
		}
	}

	useEffect(() => {
		if (selectedProjectId) {
			void loadProjectDetail(selectedProjectId);
		}
	}, [selectedProjectId, loadProjectDetail]);

	function selectProject(id: string) {
		setSelectedProjectId(id);
		setSearchParams((prev) => {
			const next = new URLSearchParams(prev);
			next.set("projectId", id);
			return next;
		});
	}

	async function handleUpsertWorkspace(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setActionErr(null);
		setActionMsg(null);
		try {
			const res = await sdk.projectforge.upsertWorkspace(clientId, {
				alias: wsAlias.trim(),
				path: wsPath.trim(),
				setActive: wsActive,
			});
			setWorkspaces(res.workspaces);
			setWsAlias("");
			setWsPath("");
			setActionMsg(`已登记工作区 ${res.workspace.alias}`);
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "登记工作区失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleRemoveWorkspace(id: string) {
		setBusy(true);
		setActionErr(null);
		try {
			const res = await sdk.projectforge.removeWorkspace(clientId, id);
			setWorkspaces(res.workspaces);
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "移除工作区失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleCreateProject(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setActionErr(null);
		try {
			const todos = newProjTodos
				.split("\n")
				.map((s) => s.trim())
				.filter(Boolean);
			const res = (await sdk.projectforge.invoke(clientId, "CreateProject", {
				name: newProjName.trim(),
				...(newProjWsId ? { workspace: newProjWsId } : {}),
				...(todos.length > 0 ? { todos } : {}),
			})) as { details?: { project?: { id?: string } } };
			const createdId = res?.details?.project?.id;
			setCreateProjOpen(false);
			setNewProjName("");
			setNewProjTodos("");
			await loadOverview();
			if (createdId) selectProject(createdId);
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "创建工程失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleTodoUpdate(params: Record<string, unknown>) {
		if (!selectedProjectId) return;
		setBusy(true);
		setActionErr(null);
		try {
			await sdk.projectforge.invoke(clientId, "UpdateTodos", {
				projectId: selectedProjectId,
				...params,
			});
			await loadProjectDetail(selectedProjectId);
			await loadOverview();
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "更新 Todo 失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleAddTodo(e: FormEvent) {
		e.preventDefault();
		const title = newTodoTitle.trim();
		if (!title) return;
		await handleTodoUpdate({ add: [title] });
		setNewTodoTitle("");
	}

	async function handleInspectDiff(ref: { batch?: number; node?: number }) {
		if (!selectedProjectId) return;
		setBusy(true);
		setActionErr(null);
		try {
			const res = (await sdk.projectforge.invoke(clientId, "GetNodeDiff", {
				projectId: selectedProjectId,
				...(ref.batch !== undefined ? { batch: `b${ref.batch}` } : {}),
				...(ref.node !== undefined ? { node: `n${ref.node}` } : {}),
			})) as { content?: Array<{ text?: string }> };
			setDiffRefLabel(
				ref.batch !== undefined ? `批次 b${ref.batch}` : `节点 n${ref.node}`,
			);
			setDiffText(res?.content?.[0]?.text ?? "（无 diff 内容）");
			setSubTab("diff");
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "获取 Diff 失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleRollback(batchId: number, dryRun: boolean) {
		if (!selectedProjectId) return;
		setBusy(true);
		setActionErr(null);
		setActionMsg(null);
		try {
			const res = (await sdk.projectforge.invoke(clientId, "Rollback", {
				projectId: selectedProjectId,
				batch: batchId,
				dryRun,
				reason: `控制台回退 b${batchId}`,
			})) as { content?: Array<{ text?: string }> };
			const text = res?.content?.[0]?.text ?? "已执行回退";
			setActionMsg(dryRun ? `预演结果：${text.slice(0, 160)}` : `回退完成 (b${batchId})`);
			if (!dryRun) {
				await loadProjectDetail(selectedProjectId);
				await loadOverview();
			}
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "回退失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleRollbackNode(
		nodeId: number,
		filePath: string,
		dryRun: boolean,
	) {
		if (!selectedProjectId) return;
		setBusy(true);
		setActionErr(null);
		setActionMsg(null);
		try {
			const res = (await sdk.projectforge.invoke(clientId, "Rollback", {
				projectId: selectedProjectId,
				node: nodeId,
				mode: "before",
				dryRun,
				reason: `单文件回退 n${nodeId} (${filePath})`,
			})) as { content?: Array<{ text?: string }> };
			const text = res?.content?.[0]?.text ?? "已执行单文件回退";
			setActionMsg(
				dryRun
					? `单文件预演 (n${nodeId})：${text.slice(0, 160)}`
					: `单文件回退完成 (n${nodeId} · ${filePath})`,
			);
			if (!dryRun) {
				await loadProjectDetail(selectedProjectId);
				await loadOverview();
			}
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "单文件回退失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleSearchHistory(e: FormEvent) {
		e.preventDefault();
		if (!selectedProjectId) return;
		setBusy(true);
		setActionErr(null);
		try {
			const res = (await sdk.projectforge.invoke(clientId, "SearchHistory", {
				projectId: selectedProjectId,
				...(historyQuery.trim() ? { query: historyQuery.trim() } : {}),
				...(historyPath.trim() ? { path: historyPath.trim() } : {}),
				...(historyMaid.trim() ? { byMaid: historyMaid.trim() } : {}),
				...(historyOp ? { op: historyOp } : {}),
				limit: 30,
			})) as { details?: { nodes?: HistoryNodeItem[] } };
			setHistoryNodes(res?.details?.nodes ?? []);
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "检索改动历史失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleSubmitReport(e: FormEvent) {
		e.preventDefault();
		if (!selectedProjectId) return;
		setBusy(true);
		setActionErr(null);
		setActionMsg(null);
		try {
			await sdk.projectforge.invoke(clientId, "SubmitReport", {
				projectId: selectedProjectId,
				status: reportStatus,
				...(reportSummary.trim() ? { summary: reportSummary.trim() } : {}),
				...(reportConclusion.trim()
					? { conclusion: reportConclusion.trim() }
					: {}),
			});
			setActionMsg(`验收报告已提交（状态：${reportStatus}）`);
			await loadProjectDetail(selectedProjectId);
			await loadOverview();
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "提交验收报告失败"));
		} finally {
			setBusy(false);
		}
	}

	if (loading) return <LoadingState label="正在加载该机器 V工程…" />;
	if (error) return <ErrorState message={error} onRetry={loadOverview} />;

	const detailProj = projectDetail?.details?.project;
	const todos = projectDetail?.details?.todos ?? [];
	const stats = projectDetail?.details?.stats;
	const timeline = projectDetail?.details?.timeline ?? [];

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-secondary/20 p-3">
				<div className="flex flex-wrap items-center gap-2 text-sm">
					<span className="font-medium">ProjectForge 运行时：</span>
					<StatusChip
						label={
							canInvoke
								? `就绪 · schema v${pfCap?.serviceSchemaVersion ?? 5} · ${workspaces.length} 个工作区`
								: isOnline
									? pfCap?.code === "BINARY_NOT_FOUND"
										? "缺少 projectforge_indexer 二进制"
										: "未启用"
									: "机器离线（仅展示 Server 投影）"
						}
						tone={canInvoke ? "success" : isOnline ? "warning" : "neutral"}
					/>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{canInvoke && (
						<>
							<Button
								size="sm"
								variant="outline"
								onClick={() => setWsDialogOpen(true)}
							>
								工作区管理 ({workspaces.length})
							</Button>
							<Button size="sm" onClick={() => setCreateProjOpen(true)}>
								<FolderPlus className="mr-1.5 size-4" />
								新建工程
							</Button>
						</>
					)}
					<Button
						size="sm"
						variant="outline"
						aria-label="刷新"
						disabled={refreshing || busy}
						onClick={handleRefresh}
					>
						<RefreshCw className={`size-3.5${refreshing ? " animate-spin" : ""}`} />
					</Button>
				</div>
			</div>

			{actionErr && (
				<div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
					{actionErr}
				</div>
			)}
			{actionMsg && (
				<div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
					{actionMsg}
				</div>
			)}

			<div className="grid gap-4 lg:grid-cols-[280px_1fr]">
				<Card className="h-fit">
					<CardHeader className="pb-2">
						<CardTitle className="text-sm">工程列表 ({projects.length})</CardTitle>
					</CardHeader>
					<CardContent className="space-y-1.5">
						{projects.length === 0 ? (
							<p className="py-4 text-xs text-muted-foreground">
								该机器暂无工程记录
							</p>
						) : (
							projects.map((proj) => {
								const active = proj.projectId === selectedProjectId;
								return (
									<button
										key={proj.projectId}
										type="button"
										onClick={() => selectProject(proj.projectId)}
										className={`w-full rounded-md border px-3 py-2 text-left text-sm transition-colors ${
											active
												? "border-primary bg-primary/10"
												: "border-transparent hover:bg-secondary/50"
										}`}
									>
										<div className="flex items-center justify-between gap-2">
											<span className="truncate font-medium">{proj.name}</span>
											<code className="text-[11px] text-muted-foreground">
												{proj.projectId}
											</code>
										</div>
										<div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
											<span>{proj.status}</span>
											<span>
												Todo {proj.todoDone}/{proj.todoTotal}
											</span>
										</div>
									</button>
								);
							})
						)}
					</CardContent>
				</Card>

				<Card>
					<CardHeader className="border-b border-border/60 pb-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div>
								<CardTitle className="text-base">
									{selectedProjectId
										? `${String(detailProj?.name ?? projects.find((p) => p.projectId === selectedProjectId)?.name ?? selectedProjectId)} (${selectedProjectId})`
										: "请选择左侧工程"}
								</CardTitle>
								{stats && (
									<p className="mt-1 text-xs text-muted-foreground">
										{stats.nodeCount ?? 0} 个节点 · {stats.fileCount ?? 0} 个文件 · +
										{stats.added ?? 0}/-{stats.removed ?? 0}
									</p>
								)}
							</div>
							{canInvoke && selectedProjectId && (
								<div className="flex flex-wrap gap-1.5">
									{(
										[
											["overview", "概览 & Todo", ListTodo],
											["timeline", "开发脉络", History],
											["history", "历史检索", Search],
											["diff", "Diff / 回退", GitCompare],
											["report", "验收报告", CheckCircle2],
										] as const
									).map(([key, label, Icon]) => (
										<Button
											key={key}
											size="sm"
											variant={subTab === key ? "default" : "outline"}
											onClick={() => setSubTab(key)}
										>
											<Icon className="mr-1 size-3.5" />
											{label}
										</Button>
									))}
								</div>
							)}
						</div>
					</CardHeader>

					<CardContent className="pt-4">
						{!selectedProjectId ? (
							<EmptyState title="未选中工程" />
						) : !canInvoke ? (
							<div className="space-y-2 text-sm text-muted-foreground">
								<p>当前机器不在线或未就绪原生索引器，仅保留 Server 侧投影摘要查看。</p>
								{projects
									.filter((p) => p.projectId === selectedProjectId)
									.map((p) => (
										<div key={p.projectId} className="rounded border p-3 text-xs">
											<div>状态：{p.status}</div>
											<div>工作区：{p.workspaceAlias ?? "默认"}</div>
											<div>
												Todo：{p.todoDone}/{p.todoTotal}
											</div>
											<div>最新批次：b{p.latestBatchId ?? "-"} {p.latestReason ?? ""}</div>
										</div>
									))}
							</div>
						) : detailLoading ? (
							<LoadingState label="正在加载工程明细…" />
						) : (
							<>
								{subTab === "overview" && (
									<div className="space-y-4">
										<form onSubmit={handleAddTodo} className="flex gap-2">
											<Input
												placeholder="输入新 Todo 条目后回车添加…"
												value={newTodoTitle}
												onChange={(e) => setNewTodoTitle(e.target.value)}
												disabled={busy}
											/>
											<Button type="submit" size="sm" disabled={busy || !newTodoTitle.trim()}>
												<Plus className="mr-1 size-3.5" />
												添加 Todo
											</Button>
										</form>

										{todos.length === 0 ? (
											<EmptyState title="暂无 Todo 项" />
										) : (
											<div className="divide-y divide-border/60 rounded-lg border border-border/70">
												{todos.map((t) => (
													<div
														key={t.seq}
														className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
													>
														<div className="flex items-center gap-2">
															<code className="text-xs text-muted-foreground">
																#{t.seq}
															</code>
															<span
																className={
																	t.status === "done"
																		? "line-through text-muted-foreground"
																		: ""
																}
															>
																{t.title}
															</span>
															<StatusChip
																label={t.status}
																tone={
																	t.status === "done"
																		? "success"
																		: t.status === "blocked"
																			? "danger"
																			: t.status === "doing"
																				? "warning"
																				: "neutral"
																}
															/>
														</div>
														<div className="flex items-center gap-1">
															{t.status !== "done" && (
																<Button
																	size="sm"
																	variant="outline"
																	disabled={busy}
																	onClick={() => handleTodoUpdate({ done: [t.seq] })}
																>
																	完成
																</Button>
															)}
															{t.status !== "doing" && (
																<Button
																	size="sm"
																	variant="outline"
																	disabled={busy}
																	onClick={() => handleTodoUpdate({ doing: [t.seq] })}
																>
																	进行中
																</Button>
															)}
															<Button
																size="sm"
																variant="ghost"
																disabled={busy}
																onClick={() => handleTodoUpdate({ remove: [t.seq] })}
															>
																<Trash2 className="size-3.5 text-muted-foreground" />
															</Button>
														</div>
													</div>
												))}
											</div>
										)}
									</div>
								)}

								{subTab === "timeline" && (
									<div className="space-y-2">
										{timeline.length === 0 ? (
											<EmptyState title="暂无改动批次" />
										) : (
											<div className="divide-y divide-border/60 rounded-lg border border-border/70">
												{timeline.map((b) => (
													<div
														key={b.id}
														className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
													>
														<div>
															<div className="flex items-center gap-2">
																<code className="rounded bg-secondary px-1.5 py-0.5 text-xs">
																	b{b.id}
																</code>
																<span className="font-medium">
																	{b.reason || b.kind || "改动批次"}
																</span>
																<span className="text-xs text-muted-foreground">
																	@{b.maid ?? b.actor ?? "operator"}
																</span>
															</div>
															<div className="mt-1 text-xs text-muted-foreground">
																{b.created_at ?? ""} · {b.nodeCount ?? 0} 节点 · +
																{b.added ?? 0}/-{b.removed ?? 0}
															</div>
														</div>
														<div className="flex items-center gap-2">
															<Button
																size="sm"
																variant="outline"
																disabled={busy}
																onClick={() => handleInspectDiff({ batch: b.id })}
															>
																查看 Diff
															</Button>
															<Button
																size="sm"
																variant="outline"
																disabled={busy}
																onClick={() => handleRollback(b.id, true)}
															>
																<RotateCcw className="mr-1 size-3.5" />
																预演回退
															</Button>
															<Button
																size="sm"
																variant="destructive"
																disabled={busy}
																onClick={() => handleRollback(b.id, false)}
															>
																执行回退
															</Button>
														</div>
													</div>
												))}
											</div>
										)}
									</div>
								)}

								{subTab === "history" && (
									<div className="space-y-4">
										<form onSubmit={handleSearchHistory} className="flex flex-wrap gap-2">
											<Input
												className="min-w-[160px] flex-1"
												placeholder="关键字（query）…"
												value={historyQuery}
												onChange={(e) => setHistoryQuery(e.target.value)}
											/>
											<Input
												className="w-44"
												placeholder="路径通配（如 src/*.ts）"
												value={historyPath}
												onChange={(e) => setHistoryPath(e.target.value)}
											/>
											<Input
												className="w-32"
												placeholder="操作者 (@maid)"
												value={historyMaid}
												onChange={(e) => setHistoryMaid(e.target.value)}
											/>
											<select
												aria-label="操作类型"
												className="h-9 rounded-md border border-border bg-background px-2.5 text-sm"
												value={historyOp}
												onChange={(e) => setHistoryOp(e.target.value)}
											>
												<option value="">全部操作</option>
												<option value="edit">edit</option>
												<option value="create">create</option>
												<option value="remove">remove</option>
												<option value="move">move</option>
												<option value="rollback">rollback</option>
											</select>
											<Button type="submit" size="sm" disabled={busy}>
												检索历史
											</Button>
										</form>
										{historyNodes.length === 0 ? (
											<EmptyState title="输入条件后点击「检索历史」" />
										) : (
											<div className="divide-y divide-border/60 rounded-lg border border-border/70">
												{historyNodes.map((n) => (
													<div
														key={n.id}
														className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
													>
														<div className="min-w-0">
															<div className="flex flex-wrap items-center gap-2">
																<code className="text-xs">n{n.id}</code>
																<StatusChip label={n.op} />
																<code className="truncate text-xs">
																	{n.file_path}
																</code>
																{n.maid && (
																	<span className="text-xs text-muted-foreground">
																		@{n.maid}
																	</span>
																)}
															</div>
															{n.reason && (
																<p className="mt-1 text-xs text-muted-foreground">
																	{n.reason}
																</p>
															)}
														</div>
														<div className="flex items-center gap-1.5">
															<Button
																size="sm"
																variant="outline"
																disabled={busy}
																onClick={() => handleInspectDiff({ node: n.id })}
															>
																节点 Diff
															</Button>
															<Button
																size="sm"
																variant="outline"
																disabled={busy}
																onClick={() =>
																	handleRollbackNode(n.id, n.file_path, true)
																}
															>
																预演单文件回退
															</Button>
															<Button
																size="sm"
																variant="destructive"
																disabled={busy}
																onClick={() =>
																	handleRollbackNode(n.id, n.file_path, false)
																}
															>
																单文件回退
															</Button>
														</div>
													</div>
												))}
											</div>
										)}
									</div>
								)}

								{subTab === "diff" && (
									<div className="space-y-3">
										<div className="text-xs text-muted-foreground">
											{diffRefLabel
												? `当前查看：${diffRefLabel}`
												: "请在「开发脉络」或「历史检索」选择具体批次/节点查看 Diff。"}
										</div>
										{diffText ? (
											<DiffTextBlock text={diffText} />
										) : (
											<EmptyState title="暂无选中 Diff" />
										)}
									</div>
								)}

								{subTab === "report" && (
									<div className="space-y-4">
										{typeof detailProj?.report === "string" && detailProj.report && (
											<div className="prose prose-sm dark:prose-invert max-h-80 max-w-none overflow-y-auto rounded-lg border border-border/70 bg-secondary/20 p-4">
												<ReactMarkdown
													remarkPlugins={[remarkGfm]}
													rehypePlugins={[rehypeSanitize]}
												>
													{detailProj.report}
												</ReactMarkdown>
											</div>
										)}
										<form onSubmit={handleSubmitReport} className="space-y-3">
											<div className="flex flex-wrap items-center gap-3">
												<Label>目标状态</Label>
												<select
													className="h-9 rounded-md border border-border bg-background px-3 text-sm"
													value={reportStatus}
													onChange={(e) =>
														setReportStatus(
															e.target.value as "review" | "accepted",
														)
													}
												>
													<option value="review">提交验收 (review)</option>
													<option value="accepted">验收通过 (accepted)</option>
												</select>
											</div>
											<div className="space-y-1">
												<Label>交付摘要 (summary)</Label>
												<Input
													placeholder="本阶段实现的核心改动…"
													value={reportSummary}
													onChange={(e) => setReportSummary(e.target.value)}
												/>
											</div>
											<div className="space-y-1">
												<Label>验收结论 (conclusion)</Label>
												<Input
													placeholder="验收结果、ADR 路径或遗留边界…"
													value={reportConclusion}
													onChange={(e) => setReportConclusion(e.target.value)}
												/>
											</div>
											<Button type="submit" disabled={busy}>
												提交验收报告（触发 OneRing 联动）
											</Button>
										</form>
									</div>
								)}
							</>
						)}
					</CardContent>
				</Card>
			</div>

			<Dialog open={wsDialogOpen} onOpenChange={setWsDialogOpen}>
				<DialogContent>
					<DialogTitle>目标机 ProjectForge 工作区白名单</DialogTitle>
					<DialogDescription>
						控制面下发的工作区会持久化到目标机 `~/.vcpdeck/projectforge/workspaces.json`。
					</DialogDescription>
					<form onSubmit={handleUpsertWorkspace} className="space-y-3">
						<div className="space-y-1">
							<Label>别名 (alias)</Label>
							<Input
								required
								placeholder="例如 repo"
								value={wsAlias}
								onChange={(e) => setWsAlias(e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<Label>目标机绝对路径</Label>
							<Input
								required
								placeholder="D:/Projects/my-app 或 /srv/my-app"
								value={wsPath}
								onChange={(e) => setWsPath(e.target.value)}
							/>
						</div>
						<label className="flex items-center gap-2 text-xs">
							<input
								type="checkbox"
								checked={wsActive}
								onChange={(e) => setWsActive(e.target.checked)}
							/>
							设为默认工作区
						</label>
						<Button type="submit" disabled={busy}>
							登记工作区
						</Button>
					</form>
					<div className="mt-3 max-h-52 space-y-2 overflow-y-auto">
						{workspaces.map((ws) => (
							<div
								key={ws.id}
								className="flex items-center justify-between rounded border px-3 py-2 text-xs"
							>
								<div className="min-w-0">
									<div className="font-medium">{ws.alias}</div>
									<div className="truncate text-muted-foreground">{ws.path}</div>
								</div>
								<Button
									size="sm"
									variant="ghost"
									disabled={busy}
									onClick={() => handleRemoveWorkspace(ws.id)}
								>
									移除
								</Button>
							</div>
						))}
					</div>
				</DialogContent>
			</Dialog>

			<Dialog open={createProjOpen} onOpenChange={setCreateProjOpen}>
				<DialogContent>
					<DialogTitle>新建分布式 V工程</DialogTitle>
					<DialogDescription>
						工程代码与历史快照将落盘在当前目标机节点上。
					</DialogDescription>
					<form onSubmit={handleCreateProject} className="space-y-3">
						<div className="space-y-1">
							<Label>工程名称</Label>
							<Input
								required
								placeholder="例如 fix-auth-race"
								value={newProjName}
								onChange={(e) => setNewProjName(e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<Label>所属工作区（可选）</Label>
							<select
								className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
								value={newProjWsId}
								onChange={(e) => setNewProjWsId(e.target.value)}
							>
								<option value="">使用当前默认工作区</option>
								{workspaces.map((ws) => (
									<option key={ws.id} value={ws.id}>
										{ws.alias} ({ws.path})
									</option>
								))}
							</select>
						</div>
						<div className="space-y-1">
							<Label>初始 Todo（每行一条，可选）</Label>
							<textarea
								className="min-h-20 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
								placeholder={"梳理调用链\n修复边界问题\n补充单元测试"}
								value={newProjTodos}
								onChange={(e) => setNewProjTodos(e.target.value)}
							/>
						</div>
						<Button type="submit" disabled={busy}>
							创建工程
						</Button>
					</form>
				</DialogContent>
			</Dialog>
		</div>
	);
}
