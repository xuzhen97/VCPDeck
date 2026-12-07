import type {
	VcpAgentBindingInfo,
	VcpBridgeConfigInfo,
	VcpMemorySearchResult,
	VcpOneRingReadResult,
} from "@vcpdeck/shared";
import {
	BookOpen,
	Brain,
	ChevronDown,
	ChevronUp,
	MessageSquareText,
	RefreshCw,
	Search,
	Send,
	UserRound,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/auth-context";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { useResource } from "@/api/hooks/use-resource";
import { EmptyState, ErrorState, LoadingState } from "@/components/async-state";
import { PageHeading } from "@/components/page-heading";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface MemoryItemLike {
	id?: string;
	diary?: string;
	fileName?: string;
	title?: string;
	score?: number;
	similarity?: number;
	content?: string;
	text?: string;
	tags?: string[];
}

function extractMemoryGroups(data: unknown): {
	direct: MemoryItemLike[];
	associated: MemoryItemLike[];
	metaFormula: string | null;
	rawFallback: string | null;
} {
	if (!data || typeof data !== "object") {
		return {
			direct: [],
			associated: [],
			metaFormula: null,
			rawFallback: data == null ? null : String(data),
		};
	}
	const obj = data as Record<string, unknown>;
	const direct = Array.isArray(obj.direct)
		? (obj.direct as MemoryItemLike[])
		: Array.isArray(obj.results)
			? (obj.results as MemoryItemLike[])
			: [];
	const associated = Array.isArray(obj.associated)
		? (obj.associated as MemoryItemLike[])
		: [];
	const metaFormula =
		typeof obj.metaFormula === "string" && obj.metaFormula.trim()
			? obj.metaFormula.trim()
			: null;
	if (direct.length === 0 && associated.length === 0 && !metaFormula) {
		return {
			direct,
			associated,
			metaFormula: null,
			rawFallback: JSON.stringify(data, null, 2),
		};
	}
	return { direct, associated, metaFormula, rawFallback: null };
}

/** VCP 大脑视图：OneRing 跨端实时流水 + RiverMemo 语义检索 + 快捷写日记。 */
export function VcpMemoryPage() {
	const sdk = useSdk();
	const { identity } = useAuth();
	const isAdmin = identity?.isAdmin === true;

	const loadInit = useCallback(
		async (signal: AbortSignal) => {
			const [config, agents] = await Promise.all([
				sdk.vcpBridge.getConfig(signal),
				sdk.vcpBridge.listAgents(
					{ enabledOnly: true, page: 1, pageSize: 100 },
					signal,
				),
			]);
			return {
				config,
				agents: agents.data,
			} as { config: VcpBridgeConfigInfo; agents: VcpAgentBindingInfo[] };
		},
		[sdk],
	);

	const initResource = useResource(loadInit);
	const agents = initResource.data?.agents ?? [];
	const config = initResource.data?.config;

	const [selectedAgent, setSelectedAgent] = useState("");
	const [personaExpanded, setPersonaExpanded] = useState(false);
	const [activeTab, setActiveTab] = useState<"onering" | "memory" | "diary">(
		"onering",
	);

	// OneRing 状态
	const [ringLoading, setRingLoading] = useState(false);
	const [ringData, setRingData] = useState<VcpOneRingReadResult | null>(null);
	const [ringLimit, setRingLimit] = useState(12);
	const [syncUserText, setSyncUserText] = useState("");
	const [syncAssistantText, setSyncAssistantText] = useState("");

	// RiverMemo 检索状态
	const [query, setQuery] = useState("");
	const [diariesOverride, setDiariesOverride] = useState("");
	const [kOverride, setKOverride] = useState("");
	const [associate, setAssociate] = useState(false);
	const [useMetaThinking, setUseMetaThinking] = useState(false);
	const [memLoading, setMemLoading] = useState(false);
	const [memResult, setMemResult] = useState<VcpMemorySearchResult | null>(null);

	// DailyNote 状态
	const [diaryMode, setDiaryMode] = useState<"create" | "update">("create");
	const [diaryTitle, setDiaryTitle] = useState("");
	const [diaryTags, setDiaryTags] = useState("");
	const [diaryContent, setDiaryContent] = useState("");
	const [diaryTarget, setDiaryTarget] = useState("");
	const [diaryReplace, setDiaryReplace] = useState("");

	const [actionErr, setActionErr] = useState<string | null>(null);
	const [actionMsg, setActionMsg] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!selectedAgent && agents.length > 0) {
			setSelectedAgent(agents[0].name);
			setAssociate(agents[0].defaultAssociate);
			setUseMetaThinking(agents[0].metaThinkingEnabled);
		}
	}, [agents, selectedAgent]);

	const currentBinding = agents.find((a) => a.name === selectedAgent);

	const loadOneRing = useCallback(
		async (agentName: string) => {
			if (!agentName || !config?.enabled || !config.hasHumanToolToken) return;
			setRingLoading(true);
			setActionErr(null);
			try {
				const res = await sdk.vcpBridge.readOneRing(agentName, {
					limit: ringLimit,
				});
				setRingData(res);
			} catch (cause) {
				setActionErr(apiErrorMessage(cause, "读取 OneRing 流水失败"));
			} finally {
				setRingLoading(false);
			}
		},
		[sdk, config?.enabled, config?.hasHumanToolToken, ringLimit],
	);

	useEffect(() => {
		if (selectedAgent && activeTab === "onering") {
			void loadOneRing(selectedAgent);
		}
	}, [selectedAgent, activeTab, loadOneRing]);

	async function handleSyncOneRing(e: FormEvent) {
		e.preventDefault();
		if (!selectedAgent) return;
		setBusy(true);
		setActionErr(null);
		setActionMsg(null);
		try {
			await sdk.vcpBridge.recordOneRing({
				agentName: selectedAgent,
				...(syncUserText.trim() ? { userText: syncUserText.trim() } : {}),
				...(syncAssistantText.trim()
					? { assistantText: syncAssistantText.trim() }
					: {}),
			});
			setSyncUserText("");
			setSyncAssistantText("");
			setActionMsg("已写入 OneRing 跨端流水");
			await loadOneRing(selectedAgent);
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "同步 OneRing 流水失败"));
		} finally {
			setBusy(false);
		}
	}

	async function handleSearchMemory(e: FormEvent) {
		e.preventDefault();
		if (!query.trim()) return;
		setMemLoading(true);
		setActionErr(null);
		try {
			const diaries = diariesOverride
				.split(/[,，]/)
				.map((s) => s.trim())
				.filter(Boolean);
			const parsedK = kOverride.trim() ? Number.parseInt(kOverride, 10) : undefined;
			const bindingMetaOn = Boolean(currentBinding?.metaThinkingEnabled);
			const res = await sdk.vcpBridge.searchMemory({
				query: query.trim(),
				...(selectedAgent ? { agentName: selectedAgent } : {}),
				...(diaries.length > 0 ? { diaries } : {}),
				...(parsedK && Number.isInteger(parsedK) ? { k: parsedK } : {}),
				associate,
				...(useMetaThinking !== bindingMetaOn
					? { metaThinking: useMetaThinking }
					: {}),
			});
			setMemResult(res);
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "RiverMemo 语义检索失败"));
		} finally {
			setMemLoading(false);
		}
	}

	async function handleWriteDiary(e: FormEvent) {
		e.preventDefault();
		if (!selectedAgent) return;
		setBusy(true);
		setActionErr(null);
		setActionMsg(null);
		try {
			if (diaryMode === "update") {
				await sdk.vcpBridge.writeDiary({
					agentName: selectedAgent,
					mode: "update",
					target: diaryTarget,
					replace: diaryReplace,
					...(diaryTitle.trim() ? { title: diaryTitle.trim() } : {}),
				});
				setDiaryTarget("");
				setDiaryReplace("");
				setActionMsg(`已局部更新 ${selectedAgent} 日记`);
			} else {
				const tags = diaryTags
					.split(/[,，]/)
					.map((s) => s.trim())
					.filter(Boolean);
				await sdk.vcpBridge.writeDiary({
					agentName: selectedAgent,
					mode: "create",
					...(diaryTitle.trim() ? { title: diaryTitle.trim() } : {}),
					content: diaryContent,
					tags,
				});
				setDiaryTitle("");
				setDiaryContent("");
				setDiaryTags("");
				setActionMsg(`已写入 ${selectedAgent} 新日记`);
			}
		} catch (cause) {
			setActionErr(apiErrorMessage(cause, "写入日记失败"));
		} finally {
			setBusy(false);
		}
	}

	if (initResource.loading && !initResource.data) {
		return <LoadingState label="正在加载 VCP 大脑桥接…" />;
	}
	if (initResource.error && !initResource.data) {
		return (
			<ErrorState
				message="无法加载 VCPBridge 状态"
				onRetry={initResource.reload}
			/>
		);
	}

	const memGroups = memResult ? extractMemoryGroups(memResult.data) : null;

	return (
		<div className="space-y-6">
			<PageHeading
				title="记忆与 OneRing 流水"
				description="直连 VCPToolBox 共享记忆库：查看跨端 OneRing 实时流水、RiverMemo 长期语义检索与 DailyNote 沉淀。"
				actions={
					<div className="flex items-center gap-2">
						{isAdmin && (
							<Link to="/settings/vcp-bridge">
								<Button variant="outline" size="sm">
									桥接配置与角色绑定
								</Button>
							</Link>
						)}
						<Button variant="outline" size="sm" onClick={initResource.reload}>
							<RefreshCw className="mr-1.5 size-3.5" />
							刷新
						</Button>
					</div>
				}
			/>

			{(!config?.configured || !config.enabled) && (
				<Card className="border-amber-500/30 bg-amber-500/5">
					<CardContent className="flex flex-wrap items-center justify-between gap-3 pt-5 text-sm">
						<span>
							VCPBridge 当前未启用或尚未完成连接配置。
							{isAdmin
								? "请先配置 VCPToolBox 地址与凭据并完成探活。"
								: "请联系管理员在「设置 → VCP 桥接」配置连接。"}
						</span>
						{isAdmin && (
							<Link to="/settings/vcp-bridge">
								<Button size="sm">前往配置</Button>
							</Link>
						)}
					</CardContent>
				</Card>
			)}

			<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-secondary/20 p-3">
				<div className="flex flex-wrap items-center gap-2">
					<Label className="text-xs text-muted-foreground">当前视角 Agent：</Label>
					<select
						aria-label="选择 VCP Agent"
						className="h-9 rounded-md border border-border bg-background px-3 text-sm"
						value={selectedAgent}
						onChange={(e) => {
							setSelectedAgent(e.target.value);
							setPersonaExpanded(false);
							const found = agents.find((a) => a.name === e.target.value);
							if (found) {
								setAssociate(found.defaultAssociate);
								setUseMetaThinking(found.metaThinkingEnabled);
							}
						}}
					>
						<option value="">-- 请选择 Agent --</option>
						{agents.map((a) => (
							<option key={a.id} value={a.name}>
								{a.name} ({a.diaries.join(",") || "未绑日记本"})
							</option>
						))}
					</select>
					{currentBinding && (
						<div className="flex flex-wrap gap-1.5">
							<StatusChip
								label={
									currentBinding.oneRingEnabled ? "OneRing 启用" : "OneRing 停用"
								}
								tone={currentBinding.oneRingEnabled ? "success" : "neutral"}
							/>
							<StatusChip
								label={
									currentBinding.autoDiaryEnabled
										? "允许写日记"
										: "写日记已锁定"
								}
								tone={currentBinding.autoDiaryEnabled ? "success" : "warning"}
							/>
						</div>
					)}
				</div>

				<div className="flex gap-1.5">
					<Button
						size="sm"
						variant={activeTab === "onering" ? "default" : "outline"}
						onClick={() => setActiveTab("onering")}
					>
						<MessageSquareText className="mr-1.5 size-3.5" />
						OneRing 流水
					</Button>
					<Button
						size="sm"
						variant={activeTab === "memory" ? "default" : "outline"}
						onClick={() => setActiveTab("memory")}
					>
						<Brain className="mr-1.5 size-3.5" />
						RiverMemo 检索
					</Button>
					<Button
						size="sm"
						variant={activeTab === "diary" ? "default" : "outline"}
						onClick={() => setActiveTab("diary")}
					>
						<BookOpen className="mr-1.5 size-3.5" />
						写日记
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

			{currentBinding?.personaText && (
				<Card className="border-border/70">
					<CardHeader className="flex flex-row items-center justify-between space-y-0 py-3">
						<div className="flex items-center gap-2 text-sm font-medium">
							<UserRound className="size-4 text-muted-foreground" />
							<span>
								{currentBinding.name} 人设提示词（{currentBinding.personaText.length} 字）
							</span>
						</div>
						<Button
							size="sm"
							variant="ghost"
							onClick={() => setPersonaExpanded((v) => !v)}
						>
							{personaExpanded ? (
								<>
									<ChevronUp className="mr-1 size-3.5" />
									收起人设
								</>
							) : (
								<>
									<ChevronDown className="mr-1 size-3.5" />
									查看人设
								</>
							)}
						</Button>
					</CardHeader>
					{personaExpanded && (
						<CardContent className="border-t border-border/60 pt-3">
							<pre className="max-h-72 overflow-y-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground/90">
								{currentBinding.personaText}
							</pre>
						</CardContent>
					)}
				</Card>
			)}

			{activeTab === "onering" && (
				<div className="grid gap-4 lg:grid-cols-[1fr_340px]">
					<Card>
						<CardHeader className="flex flex-row items-center justify-between space-y-0">
							<CardTitle className="text-base">
								跨端近期流水 {selectedAgent ? `· ${selectedAgent}` : ""}
							</CardTitle>
							<div className="flex items-center gap-2">
								<select
									aria-label="流水条数"
									className="h-8 rounded border border-border bg-background px-2 text-xs"
									value={ringLimit}
									onChange={(e) => setRingLimit(Number(e.target.value))}
								>
									<option value={8}>最近 8 条</option>
									<option value={12}>最近 12 条</option>
									<option value={25}>最近 25 条</option>
									<option value={50}>最近 50 条</option>
								</select>
								<Button
									size="sm"
									variant="outline"
									disabled={!selectedAgent || ringLoading}
									onClick={() => loadOneRing(selectedAgent)}
								>
									刷新流水
								</Button>
							</div>
						</CardHeader>
						<CardContent className="space-y-4">
							{!selectedAgent ? (
								<EmptyState title="请先选择一个 Agent 绑定" />
							) : ringLoading ? (
								<LoadingState label="正在读取 OneRingBridge…" />
							) : !ringData ? (
								<EmptyState title="暂无流水数据" />
							) : (
								<>
									{ringData.memo?.summary && (
										<div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
											<div className="mb-1 text-xs font-semibold text-primary">
												OneRing Memo 摘要
											</div>
											<p className="whitespace-pre-wrap text-xs leading-relaxed">
												{ringData.memo.summary}
											</p>
										</div>
									)}
									{ringData.messages.length === 0 ? (
										<EmptyState title="近期无跨端流水消息" />
									) : (
										<div className="space-y-2">
											{ringData.messages.map((m, idx) => (
												<div
													key={`${m.id ?? idx}`}
													className="rounded-lg border border-border/70 bg-secondary/20 p-3 text-sm"
												>
													<div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
														<div className="flex items-center gap-2">
															<span className="font-medium text-foreground">
																{m.senderName || m.role}
															</span>
															<StatusChip
																label={m.frontendSource || m.role}
																tone={
																	m.frontendSource === "VCPDeck"
																		? "success"
																		: "neutral"
																}
															/>
														</div>
														<span>{m.timestamp ?? ""}</span>
													</div>
													<p className="whitespace-pre-wrap text-xs leading-relaxed">
														{m.content}
													</p>
												</div>
											))}
										</div>
									)}
								</>
							)}
						</CardContent>
					</Card>

					<Card className="h-fit">
						<CardHeader>
							<CardTitle className="text-base">补充一条跨端流水</CardTitle>
						</CardHeader>
						<CardContent>
							<form onSubmit={handleSyncOneRing} className="space-y-3">
								<div className="space-y-1">
									<Label>操作员/用户侧说明（可选）</Label>
									<textarea
										className="min-h-20 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
										placeholder="记录下达的指令或背景…"
										value={syncUserText}
										onChange={(e) => setSyncUserText(e.target.value)}
									/>
								</div>
								<div className="space-y-1">
									<Label>助手/结论摘要（可选）</Label>
									<textarea
										className="min-h-24 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
										placeholder="记录已完成的关键结论（默认标注来源 VCPDeck）…"
										value={syncAssistantText}
										onChange={(e) => setSyncAssistantText(e.target.value)}
									/>
								</div>
								<Button
									type="submit"
									className="w-full"
									disabled={
										busy ||
										!selectedAgent ||
										(!syncUserText.trim() && !syncAssistantText.trim())
									}
								>
									<Send className="mr-1.5 size-3.5" />
									同步至 OneRing
								</Button>
							</form>
						</CardContent>
					</Card>
				</div>
			)}

			{activeTab === "memory" && (
				<Card>
					<CardHeader>
						<CardTitle className="text-base">RiverMemo 语义检索</CardTitle>
					</CardHeader>
					<CardContent className="space-y-4">
						<form onSubmit={handleSearchMemory} className="space-y-3">
							<div className="flex flex-wrap gap-2">
								<div className="relative min-w-[240px] flex-1">
									<Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
									<Input
										className="pl-8"
										placeholder="输入要检索的问题、实体或历史决策…"
										value={query}
										onChange={(e) => setQuery(e.target.value)}
									/>
								</div>
								<Input
									className="w-56"
									placeholder="覆盖日记本（逗号分隔，可选）"
									value={diariesOverride}
									onChange={(e) => setDiariesOverride(e.target.value)}
								/>
								<Input
									className="w-24"
									placeholder="k"
									value={kOverride}
									onChange={(e) => setKOverride(e.target.value)}
								/>
								<label className="flex items-center gap-1.5 text-xs text-muted-foreground">
									<input
										type="checkbox"
										checked={associate}
										onChange={(e) => setAssociate(e.target.checked)}
									/>
									图谱联想
								</label>
								<label className="flex items-center gap-1.5 text-xs text-muted-foreground">
									<input
										type="checkbox"
										checked={useMetaThinking}
										onChange={(e) => setUseMetaThinking(e.target.checked)}
									/>
									元思考 V3
								</label>
								<Button type="submit" disabled={memLoading || !query.trim()}>
									检索记忆
								</Button>
							</div>
						</form>

						{memLoading && <LoadingState label="正在检索 RiverMemo…" />}

						{memResult && memGroups && (
							<div className="space-y-4">
								<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
									<span>命中日记本：{memResult.diaries.join(", ")}</span>
									<span>k={memResult.k}</span>
									{memResult.metaThinkingFallback && (
										<StatusChip label="MetaThinking 403 已自动降级" tone="warning" />
									)}
								</div>

								{memGroups.direct.map((item, idx) => (
									<div
										key={`d-${idx}`}
										className="rounded-lg border border-border/70 bg-secondary/20 p-3 text-sm"
									>
										<div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
											<span className="font-semibold">
												{item.fileName || item.title || item.diary || `片段 #${idx + 1}`}
											</span>
											{(item.score !== undefined || item.similarity !== undefined) && (
												<StatusChip
													label={`score ${(item.score ?? item.similarity ?? 0).toFixed(3)}`}
													tone="success"
												/>
											)}
										</div>
										<p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
											{item.content || item.text || JSON.stringify(item)}
										</p>
									</div>
								))}

								{memGroups.associated.length > 0 && (
									<div className="space-y-2">
										<div className="text-xs font-semibold text-muted-foreground">
											关联联想记忆 ({memGroups.associated.length})
										</div>
										{memGroups.associated.map((item, idx) => (
											<div
												key={`a-${idx}`}
												className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground"
											>
												{item.content || item.text || JSON.stringify(item)}
											</div>
										))}
									</div>
								)}

								{memGroups.metaFormula && (
									<div className="rounded-lg border border-primary/35 bg-primary/5 p-3 text-xs">
										<div className="mb-1.5 flex items-center gap-2 font-semibold text-foreground">
											<span>元思考 V3 推理链 (metaFormula)</span>
										</div>
										<pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground/90">
											{memGroups.metaFormula}
										</pre>
									</div>
								)}

								{memGroups.rawFallback && (
									<pre className="max-h-80 overflow-auto rounded-lg border p-3 text-xs">
										{memGroups.rawFallback}
									</pre>
								)}
							</div>
						)}
					</CardContent>
				</Card>
			)}

			{activeTab === "diary" && (
				<Card>
					<CardHeader className="flex flex-row items-center justify-between space-y-0">
						<CardTitle className="text-base">
							DailyNote 长期记忆写入 {selectedAgent ? `· ${selectedAgent}` : ""}
						</CardTitle>
						<div className="flex gap-1.5">
							<Button
								size="sm"
								variant={diaryMode === "create" ? "default" : "outline"}
								onClick={() => setDiaryMode("create")}
							>
								新建日记
							</Button>
							<Button
								size="sm"
								variant={diaryMode === "update" ? "default" : "outline"}
								onClick={() => setDiaryMode("update")}
							>
								局部更新
							</Button>
						</div>
					</CardHeader>
					<CardContent>
						<form onSubmit={handleWriteDiary} className="space-y-3">
							<div className="space-y-1">
								<Label>文件名标题（可选）</Label>
								<Input
									placeholder="例如 VCPDeck-Phase3联调小结"
									value={diaryTitle}
									onChange={(e) => setDiaryTitle(e.target.value)}
								/>
							</div>
							{diaryMode === "create" ? (
								<>
									<div className="space-y-1">
										<Label>Tags（逗号分隔，供 RiverMemo 检索建索）</Label>
										<Input
											required
											placeholder="VCPDeck, ProjectForge, 里程碑"
											value={diaryTags}
											onChange={(e) => setDiaryTags(e.target.value)}
										/>
									</div>
									<div className="space-y-1">
										<Label>正文内容（自动补全日期与 `[HH:MM]`）</Label>
										<textarea
											required
											className="min-h-40 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
											placeholder="记录核心结论、决策依据与关键路径…"
											value={diaryContent}
											onChange={(e) => setDiaryContent(e.target.value)}
										/>
									</div>
								</>
							) : (
								<>
									<div className="space-y-1">
										<Label>原文本锚点（至少 15 个字符）</Label>
										<textarea
											required
											className="min-h-24 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
											value={diaryTarget}
											onChange={(e) => setDiaryTarget(e.target.value)}
										/>
									</div>
									<div className="space-y-1">
										<Label>替换为</Label>
										<textarea
											required
											className="min-h-24 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
											value={diaryReplace}
											onChange={(e) => setDiaryReplace(e.target.value)}
										/>
									</div>
								</>
							)}
							<Button type="submit" disabled={busy || !selectedAgent}>
								{diaryMode === "create" ? "写入 DailyNote" : "提交局部更新"}
							</Button>
						</form>
					</CardContent>
				</Card>
			)}
		</div>
	);
}
