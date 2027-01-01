import {
	BUILTIN_AGENT_SCOPES,
	type BuiltinAgentScope,
	type BuiltinAgentSpecInfo,
	type BuiltinAgentStateEntry,
} from "@vcpdeck/shared";
import { type FormEvent, useCallback, useState } from "react";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { useResource } from "@/api/hooks/use-resource";
import { ErrorState, LoadingState } from "@/components/async-state";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function BuiltinAgentsTab({
	onTriggerCreated,
}: {
	onTriggerCreated?: (taskId: string) => void;
}) {
	const sdk = useSdk();
	const [scopeFilter, setScopeFilter] = useState<BuiltinAgentScope | "">("");
	const [editing, setEditing] = useState<BuiltinAgentSpecInfo | "new" | null>(
		null,
	);
	const [stateTarget, setStateTarget] = useState<BuiltinAgentSpecInfo | null>(
		null,
	);
	const [triggeringId, setTriggeringId] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const load = useCallback(
		(signal: AbortSignal) =>
			sdk.builtinAgents.list(
				{ page: 1, pageSize: 100, ...(scopeFilter ? { scope: scopeFilter } : {}) },
				signal,
			),
		[sdk, scopeFilter],
	);
	const resource = useResource(load);

	async function handleTrigger(spec: BuiltinAgentSpecInfo) {
		setErrorMsg(null);
		setNotice(null);
		setTriggeringId(spec.id);
		try {
			const res = await sdk.builtinAgents.trigger(spec.id, {});
			setNotice(`已触发「${spec.name}」，生成异步任务 ${res.taskId}`);
			onTriggerCreated?.(res.taskId);
			resource.reload();
		} catch (cause) {
			setErrorMsg(apiErrorMessage(cause, "触发特化子 Agent 失败"));
		} finally {
			setTriggeringId(null);
		}
	}

	async function handleToggle(spec: BuiltinAgentSpecInfo) {
		setErrorMsg(null);
		setBusyId(spec.id);
		try {
			await sdk.builtinAgents.update(spec.id, { enabled: !spec.enabled });
			resource.reload();
		} catch (cause) {
			setErrorMsg(apiErrorMessage(cause, "切换状态失败"));
		} finally {
			setBusyId(null);
		}
	}

	async function handleDelete(spec: BuiltinAgentSpecInfo) {
		if (!window.confirm(`确定删除特化子 Agent「${spec.name}」(${spec.slug}) 吗？`)) {
			return;
		}
		setErrorMsg(null);
		setNotice(null);
		setBusyId(spec.id);
		try {
			await sdk.builtinAgents.delete(spec.id);
			setNotice(`已删除特化子 Agent「${spec.name}」`);
			resource.reload();
		} catch (cause) {
			setErrorMsg(apiErrorMessage(cause, "删除特化子 Agent 失败"));
		} finally {
			setBusyId(null);
		}
	}

	if (resource.loading) return <LoadingState label="正在加载特化子 Agent…" />;
	if (resource.error) {
		return <ErrorState message="无法加载特化子 Agent" onRetry={resource.reload} />;
	}

	const items = resource.data?.data ?? [];

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-2">
					<select
						aria-label="筛选作用域"
						value={scopeFilter}
						onChange={(e) =>
							setScopeFilter(e.target.value as BuiltinAgentScope | "")
						}
						className="h-9 rounded-md border border-input bg-background px-2 text-sm"
					>
						<option value="">全部作用域</option>
						{BUILTIN_AGENT_SCOPES.map((s) => (
							<option key={s} value={s}>
								{s === "machine" ? "machine（机器专项）" : "global（全局盯盘）"}
							</option>
						))}
					</select>
				</div>
				<Button size="sm" onClick={() => setEditing("new")}>
					新建特化子 Agent
				</Button>
			</div>

			{errorMsg && (
				<p className="rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-400">
					{errorMsg}
				</p>
			)}
			{notice && (
				<p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs text-emerald-400">
					{notice}
				</p>
			)}

			{items.length === 0 ? (
				<Card>
					<CardContent className="py-10 text-center text-sm text-muted-foreground">
						尚未创建内置特化子 Agent。可创建机器专项 Agent 或小模型全局定时雷达，执行结果可通过 A2A 异步巡查并沉淀为固化脚本。
					</CardContent>
				</Card>
			) : (
				<div className="grid gap-3 md:grid-cols-2">
					{items.map((spec) => (
						<Card key={spec.id}>
							<CardContent className="space-y-3 pt-4">
								<div className="flex items-start justify-between gap-2">
									<div>
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-semibold">{spec.name}</span>
											<code className="rounded bg-secondary px-1.5 py-0.5 text-xs">
												{spec.slug}
											</code>
											<StatusChip
												tone={spec.enabled ? "success" : "neutral"}
												label={spec.enabled ? "启用" : "停用"}
											/>
											<StatusChip
												tone="neutral"
												label={spec.scope === "machine" ? "机器专项" : "全局盯盘"}
											/>
										</div>
										{spec.description && (
											<p className="mt-1 text-xs text-muted-foreground">
												{spec.description}
											</p>
										)}
									</div>
								</div>

								<div className="space-y-1 text-xs text-muted-foreground">
									<p>
										主模型: <code>{spec.modelProfileId}</code>
										{spec.fallbackModelProfileId
											? ` · 升档: ${spec.fallbackModelProfileId}`
											: ""}
									</p>
									<p>
										目标机: <code>{spec.targetClientId ?? "无（global）"}</code> ·
										脚本宿主机: <code>{spec.scriptRunnerClientId ?? "未指定"}</code>
									</p>
									<p>
										定时 Cron:{" "}
										{spec.scheduleEnabled && spec.scheduleCron
											? `开启 (${spec.scheduleCron})`
											: "关闭"}
										{spec.lastRunTaskId ? ` · 最近任务 ${spec.lastRunTaskId}` : ""}
									</p>
								</div>

								<div className="flex flex-wrap gap-2">
									<Button
										size="sm"
										disabled={!spec.enabled || triggeringId === spec.id}
										onClick={() => handleTrigger(spec)}
									>
										{triggeringId === spec.id ? "触发中…" : "立即执行"}
									</Button>
									<Button
										size="sm"
										variant="outline"
										onClick={() => setEditing(spec)}
									>
										编辑
									</Button>
									<Button
										size="sm"
										variant="outline"
										onClick={() => setStateTarget(spec)}
									>
										状态 KV
									</Button>
									<Button
										size="sm"
										variant="outline"
										disabled={busyId === spec.id}
										onClick={() => handleToggle(spec)}
									>
										{spec.enabled ? "停用" : "启用"}
									</Button>
									<Button
										size="sm"
										variant="outline"
										disabled={busyId === spec.id}
										onClick={() => handleDelete(spec)}
									>
										删除
									</Button>
								</div>
							</CardContent>
						</Card>
					))}
				</div>
			)}

			{editing && (
				<BuiltinAgentEditDialog
					target={editing}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						resource.reload();
					}}
				/>
			)}

			<Drawer
				open={stateTarget !== null}
				onClose={() => setStateTarget(null)}
				title={stateTarget ? `状态 KV · ${stateTarget.name}` : "状态 KV"}
			>
				{stateTarget && <AgentStateInspector spec={stateTarget} />}
			</Drawer>
		</div>
	);
}

function BuiltinAgentEditDialog({
	target,
	onClose,
	onSaved,
}: {
	target: BuiltinAgentSpecInfo | "new";
	onClose: () => void;
	onSaved: () => void;
}) {
	const sdk = useSdk();
	const isNew = target === "new";
	const initial = target === "new" ? null : target;

	const [slug, setSlug] = useState(initial?.slug ?? "");
	const [name, setName] = useState(initial?.name ?? "");
	const [description, setDescription] = useState(initial?.description ?? "");
	const [scope, setScope] = useState<BuiltinAgentScope>(
		initial?.scope ?? "global",
	);
	const [targetClientId, setTargetClientId] = useState(
		initial?.targetClientId ?? "",
	);
	const [scriptRunnerClientId, setScriptRunnerClientId] = useState(
		initial?.scriptRunnerClientId ?? "",
	);
	const [modelProfileId, setModelProfileId] = useState(
		initial?.modelProfileId ?? "",
	);
	const [fallbackModelProfileId, setFallbackModelProfileId] = useState(
		initial?.fallbackModelProfileId ?? "",
	);
	const [systemPrompt, setSystemPrompt] = useState(
		initial?.systemPrompt ?? "",
	);
	const [mcpToolsRaw, setMcpToolsRaw] = useState(
		initial?.toolPolicy.mcpTools.join(", ") ?? "",
	);
	const [allowExec, setAllowExec] = useState(
		initial?.toolPolicy.allowExec ?? false,
	);
	const [allowNotify, setAllowNotify] = useState(
		initial?.toolPolicy.allowNotify ?? true,
	);
	const [scheduleCron, setScheduleCron] = useState(
		initial?.scheduleCron ?? "",
	);
	const [scheduleEnabled, setScheduleEnabled] = useState(
		initial?.scheduleEnabled ?? false,
	);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function onSubmit(e: FormEvent) {
		e.preventDefault();
		setError(null);
		setSaving(true);
		try {
			const mcpTools = mcpToolsRaw
				.split(/[,\n]/)
				.map((s) => s.trim())
				.filter(Boolean);
			if (isNew) {
				await sdk.builtinAgents.create({
					slug: slug.trim(),
					name: name.trim(),
					description: description.trim(),
					scope,
					...(scope === "machine" && targetClientId.trim()
						? { targetClientId: targetClientId.trim() }
						: {}),
					...(scriptRunnerClientId.trim()
						? { scriptRunnerClientId: scriptRunnerClientId.trim() }
						: {}),
					modelProfileId: modelProfileId.trim(),
					...(fallbackModelProfileId.trim()
						? { fallbackModelProfileId: fallbackModelProfileId.trim() }
						: {}),
					systemPrompt: systemPrompt.trim(),
					toolPolicy: {
						allowExec,
						allowNotify,
						allowProposeScript: true,
						mcpTools,
					},
					...(scheduleCron.trim()
						? { scheduleCron: scheduleCron.trim() }
						: {}),
					scheduleEnabled,
				});
			} else if (initial) {
				await sdk.builtinAgents.update(initial.id, {
					name: name.trim(),
					description: description.trim(),
					scriptRunnerClientId: scriptRunnerClientId.trim()
						? scriptRunnerClientId.trim()
						: null,
					modelProfileId: modelProfileId.trim(),
					fallbackModelProfileId: fallbackModelProfileId.trim()
						? fallbackModelProfileId.trim()
						: null,
					systemPrompt: systemPrompt.trim(),
					toolPolicy: {
						...initial.toolPolicy,
						allowExec,
						allowNotify,
						mcpTools,
					},
					scheduleCron: scheduleCron.trim() ? scheduleCron.trim() : null,
					scheduleEnabled,
				});
			}
			onSaved();
		} catch (cause) {
			setError(
				apiErrorMessage(
					cause,
					isNew ? "创建特化子 Agent 失败" : "更新特化子 Agent 失败",
				),
			);
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog open={true} onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
				<DialogTitle>
					{isNew ? "新建内置特化子 Agent" : `编辑特化子 Agent · ${initial?.slug}`}
				</DialogTitle>
				<DialogDescription>
					全局盯盘或机器专项均只运行轻量编排，固化脚本严格落盘并执行于指定执行机 Client。
				</DialogDescription>
				<form onSubmit={onSubmit} className="space-y-3">
					{error && (
						<p className="rounded border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-400">
							{error}
						</p>
					)}
					<div className="grid grid-cols-2 gap-3">
						<div className="space-y-1">
							<Label htmlFor="ba-slug">Slug</Label>
							<Input
								id="ba-slug"
								value={slug}
								onChange={(e) => setSlug(e.target.value)}
								placeholder="bili-radar"
								disabled={!isNew}
								required
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="ba-name">名称</Label>
							<Input
								id="ba-name"
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder="B站更新雷达"
								required
							/>
						</div>
					</div>
					<div className="space-y-1">
						<Label htmlFor="ba-desc">简介</Label>
						<Input
							id="ba-desc"
							value={description}
							onChange={(e) => setDescription(e.target.value)}
							placeholder="定时追踪指定方向动态并语义筛选"
						/>
					</div>
					<div className="grid grid-cols-2 gap-3">
						<div className="space-y-1">
							<Label htmlFor="ba-scope">作用域</Label>
							<select
								id="ba-scope"
								value={scope}
								onChange={(e) => setScope(e.target.value as BuiltinAgentScope)}
								disabled={!isNew}
								className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
							>
								<option value="global">global（全局盯盘）</option>
								<option value="machine">machine（机器专项）</option>
							</select>
						</div>
						<div className="space-y-1">
							<Label htmlFor="ba-model">主模型 ID 或 Slug</Label>
							<Input
								id="ba-model"
								value={modelProfileId}
								onChange={(e) => setModelProfileId(e.target.value)}
								placeholder="small-flash"
								required
							/>
						</div>
					</div>
					<div className="space-y-1">
						<Label htmlFor="ba-fallback">升档模型 ID 或 Slug（可选）</Label>
						<Input
							id="ba-fallback"
							value={fallbackModelProfileId}
							onChange={(e) => setFallbackModelProfileId(e.target.value)}
							placeholder="连续出错时自动升档的模型（留空禁用）"
						/>
					</div>
					{scope === "machine" && (
						<div className="space-y-1">
							<Label htmlFor="ba-target">目标 Client ID（machine 必填）</Label>
							<Input
								id="ba-target"
								value={targetClientId}
								onChange={(e) => setTargetClientId(e.target.value)}
								placeholder="clientId"
								required
							/>
						</div>
					)}
					<div className="space-y-1">
						<Label htmlFor="ba-runner">固化脚本执行宿主机 Client ID（推荐填写）</Label>
						<Input
							id="ba-runner"
							value={scriptRunnerClientId}
							onChange={(e) => setScriptRunnerClientId(e.target.value)}
							placeholder="如 mylx 或 vcptoolbox 的 clientId"
						/>
					</div>
					<div className="space-y-1">
						<Label htmlFor="ba-prompt">专项职责 Prompt</Label>
						<textarea
							id="ba-prompt"
							rows={3}
							value={systemPrompt}
							onChange={(e) => setSystemPrompt(e.target.value)}
							className="w-full rounded-md border border-input bg-background p-2 text-sm"
							placeholder="描述专项任务规则、筛选偏好与告警条件…"
						/>
					</div>
					<div className="space-y-1">
						<Label htmlFor="ba-mcp">允许的 MCP 工具通配符（逗号或换行分隔）</Label>
						<Input
							id="ba-mcp"
							value={mcpToolsRaw}
							onChange={(e) => setMcpToolsRaw(e.target.value)}
							placeholder="vcp__UrlFetch*, shiliu__*"
						/>
					</div>
					<div className="flex flex-wrap gap-4 text-sm">
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={allowExec}
								onChange={(e) => setAllowExec(e.target.checked)}
							/>
							允许执行远端命令
						</label>
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={allowNotify}
								onChange={(e) => setAllowNotify(e.target.checked)}
							/>
							允许发送通知
						</label>
					</div>
					<div className="grid grid-cols-2 items-end gap-3">
						<div className="space-y-1">
							<Label htmlFor="ba-cron">Cron 表达式（可选，5 段）</Label>
							<Input
								id="ba-cron"
								value={scheduleCron}
								onChange={(e) => setScheduleCron(e.target.value)}
								placeholder="*/30 * * * *"
							/>
						</div>
						<label className="flex h-9 items-center gap-2 text-sm">
							<input
								type="checkbox"
								checked={scheduleEnabled}
								onChange={(e) => setScheduleEnabled(e.target.checked)}
							/>
							启用定时盯盘
						</label>
					</div>
					<div className="flex justify-end gap-2 pt-2">
						<Button type="button" variant="outline" onClick={onClose}>
							取消
						</Button>
						<Button type="submit" disabled={saving}>
							{saving ? "创建中…" : "创建"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function AgentStateInspector({ spec }: { spec: BuiltinAgentSpecInfo }) {
	const sdk = useSdk();
	const load = useCallback(
		(signal: AbortSignal) => sdk.builtinAgents.listStates(spec.id, signal),
		[sdk, spec.id],
	);
	const resource = useResource<BuiltinAgentStateEntry[]>(load);

	if (resource.loading) return <LoadingState label="正在读取状态 KV…" />;
	if (resource.error) {
		return <ErrorState message="读取状态 KV 失败" onRetry={resource.reload} />;
	}
	const entries = resource.data ?? [];
	return entries.length === 0 ? (
		<p className="text-sm text-muted-foreground">暂无持久化游标或状态记录。</p>
	) : (
		<ul className="space-y-2 text-xs">
			{entries.map((entry) => (
				<li key={entry.key} className="rounded-lg border border-border p-3">
					<div className="flex justify-between gap-2 font-mono font-medium">
						<span>{entry.key}</span>
						<span className="text-muted-foreground">
							{new Date(entry.updatedAt).toLocaleString()}
						</span>
					</div>
					<pre className="mt-2 overflow-x-auto rounded bg-secondary/50 p-2">
						{JSON.stringify(entry.value, null, 2)}
					</pre>
				</li>
			))}
		</ul>
	);
}
