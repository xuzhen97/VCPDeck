import {
	SOLIDIFIED_SCRIPT_STATUSES,
	type SolidifiedScriptInfo,
	type SolidifiedScriptStatus,
	type SolidifiedScriptVersionInfo,
} from "@vcpdeck/shared";
import { useCallback, useState } from "react";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { useResource } from "@/api/hooks/use-resource";
import { ErrorState, LoadingState } from "@/components/async-state";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";

const STATUS_LABEL: Record<
	SolidifiedScriptStatus,
	{ label: string; tone: "success" | "warning" | "neutral" }
> = {
	draft: { label: "待审批草案", tone: "warning" },
	active: { label: "已转正生效", tone: "success" },
	deprecated: { label: "已停用", tone: "neutral" },
};

export function SolidifiedScriptsTab() {
	const sdk = useSdk();
	const [statusFilter, setStatusFilter] = useState<SolidifiedScriptStatus | "">(
		"",
	);
	const [detailId, setDetailId] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const load = useCallback(
		(signal: AbortSignal) =>
			sdk.solidifiedScripts.list(
				{ page: 1, pageSize: 100, ...(statusFilter ? { status: statusFilter } : {}) },
				signal,
			),
		[sdk, statusFilter],
	);
	const resource = useResource(load);

	async function handleApprove(script: SolidifiedScriptInfo, version?: number) {
		setErrorMsg(null);
		setNotice(null);
		setBusyId(script.id);
		try {
			const updated = await sdk.solidifiedScripts.approve(script.id, {
				version: version ?? script.latestVersion,
			});
			setNotice(
				`已审批转正「${updated.name}」v${updated.activeVersion}，并同步至 Feature 目录`,
			);
			resource.reload();
		} catch (cause) {
			setErrorMsg(apiErrorMessage(cause, "审批转正失败"));
		} finally {
			setBusyId(null);
		}
	}

	async function handleRun(script: SolidifiedScriptInfo) {
		setErrorMsg(null);
		setNotice(null);
		setBusyId(script.id);
		try {
			const res = await sdk.solidifiedScripts.run(script.id, {});
			setNotice(
				res.ok
					? `试跑成功（${res.durationMs}ms）：${res.stdout.slice(0, 180) || "无输出"}`
					: `试跑失败（exit=${res.exitCode}）：${res.errorMessage ?? res.stderr}`,
			);
		} catch (cause) {
			setErrorMsg(apiErrorMessage(cause, "执行固化脚本失败"));
		} finally {
			setBusyId(null);
		}
	}

	if (resource.loading) return <LoadingState label="正在加载固化沉淀脚本…" />;
	if (resource.error) {
		return <ErrorState message="无法加载固化沉淀脚本" onRetry={resource.reload} />;
	}

	const items = resource.data?.data ?? [];

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<select
					aria-label="筛选固化脚本状态"
					value={statusFilter}
					onChange={(e) =>
						setStatusFilter(e.target.value as SolidifiedScriptStatus | "")
					}
					className="h-9 rounded-md border border-input bg-background px-2 text-sm"
				>
					<option value="">全部状态</option>
					{SOLIDIFIED_SCRIPT_STATUSES.map((s) => (
						<option key={s} value={s}>
							{STATUS_LABEL[s].label}
						</option>
					))}
				</select>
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
						暂无纠错固化脚本。当特化子 Agent 在探索任务中跑通可复用逻辑并提交草案后，可在此审阅源码、回放验证证据并一键转正。
					</CardContent>
				</Card>
			) : (
				<div className="space-y-3">
					{items.map((script) => {
						const badge = STATUS_LABEL[script.status];
						const latestVerify = script.latestVersionInfo?.verifyStatus;
						return (
							<Card key={script.id}>
								<CardContent className="flex flex-col justify-between gap-3 pt-4 sm:flex-row sm:items-center">
									<div className="space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-semibold">{script.name}</span>
											<code className="rounded bg-secondary px-1.5 py-0.5 text-xs">
												{script.slug}
											</code>
											<StatusChip tone={badge.tone} label={badge.label} />
											<StatusChip tone="neutral" label={script.runtime} />
											{latestVerify && (
												<StatusChip
													tone={
														latestVerify === "passed"
															? "success"
															: latestVerify === "failed"
																? "danger"
																: "neutral"
													}
													label={`最新验证: ${latestVerify}`}
												/>
											)}
										</div>
										<p className="text-xs text-muted-foreground">
											归属 Agent: <code>{script.agentSlug ?? script.agentSpecId}</code> ·
											执行宿主机: <code>{script.runnerClientId}</code> ·
											当前生效: {script.activeVersion ? `v${script.activeVersion}` : "未转正"} /
											最新: v{script.latestVersion}
										</p>
									</div>
									<div className="flex flex-wrap gap-2">
										<Button
											size="sm"
											variant="outline"
											onClick={() => setDetailId(script.id)}
										>
											审阅与版本
										</Button>
										{script.latestVersionInfo?.verifyStatus === "passed" &&
											script.activeVersion !== script.latestVersion && (
												<Button
													size="sm"
													disabled={busyId === script.id}
													onClick={() => handleApprove(script)}
												>
													审批转正 v{script.latestVersion}
												</Button>
											)}
										{script.status === "active" && (
											<Button
												size="sm"
												variant="outline"
												disabled={busyId === script.id}
												onClick={() => handleRun(script)}
											>
												立即试跑
											</Button>
										)}
									</div>
								</CardContent>
							</Card>
						);
					})}
				</div>
			)}

			<Drawer
				open={detailId !== null}
				onClose={() => setDetailId(null)}
				title="固化脚本详情与版本历史"
				size="wide"
			>
				{detailId && (
					<ScriptDetailInspector
						scriptId={detailId}
						onChanged={() => resource.reload()}
					/>
				)}
			</Drawer>
		</div>
	);
}

function ScriptDetailInspector({
	scriptId,
	onChanged,
}: {
	scriptId: string;
	onChanged: () => void;
}) {
	const sdk = useSdk();
	const [busyVer, setBusyVer] = useState<number | null>(null);
	const [msg, setMsg] = useState<string | null>(null);
	const [err, setErr] = useState<string | null>(null);

	const load = useCallback(
		(signal: AbortSignal) => sdk.solidifiedScripts.get(scriptId, signal),
		[sdk, scriptId],
	);
	const detail = useResource<{
		script: SolidifiedScriptInfo;
		versions: SolidifiedScriptVersionInfo[];
	}>(load);

	if (detail.loading) return <LoadingState label="正在加载脚本版本…" />;
	if (detail.error || !detail.data) {
		return <ErrorState message="加载脚本详情失败" onRetry={detail.reload} />;
	}

	const { script, versions } = detail.data;

	async function verifyVer(v: number) {
		setErr(null);
		setMsg(null);
		setBusyVer(v);
		try {
			const res = await sdk.solidifiedScripts.verify(script.id, { version: v });
			setMsg(`v${v} 回放验证状态: ${res.verifyStatus}`);
			detail.reload();
			onChanged();
		} catch (cause) {
			setErr(apiErrorMessage(cause, "回放验证失败"));
		} finally {
			setBusyVer(null);
		}
	}

	async function approveVer(v: number) {
		setErr(null);
		setMsg(null);
		setBusyVer(v);
		try {
			await sdk.solidifiedScripts.approve(script.id, { version: v });
			setMsg(`已审批转正 v${v}`);
			detail.reload();
			onChanged();
		} catch (cause) {
			setErr(apiErrorMessage(cause, "审批转正失败"));
		} finally {
			setBusyVer(null);
		}
	}

	async function rollbackVer(v: number) {
		setErr(null);
		setMsg(null);
		setBusyVer(v);
		try {
			await sdk.solidifiedScripts.rollback(script.id, { targetVersion: v });
			setMsg(`已回滚至 v${v}`);
			detail.reload();
			onChanged();
		} catch (cause) {
			setErr(apiErrorMessage(cause, "回滚失败"));
		} finally {
			setBusyVer(null);
		}
	}

	return (
		<div className="space-y-4">
			{err && (
				<p className="rounded border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-400">
					{err}
				</p>
			)}
			{msg && (
				<p className="rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs text-emerald-400">
					{msg}
				</p>
			)}
			<div className="text-xs text-muted-foreground space-y-1">
				<p>
					脚本: <strong>{script.name}</strong> (<code>{script.slug}</code>)
				</p>
				<p>
					执行机: <code>{script.runnerClientId}</code> · 运行时: <code>{script.runtime}</code>
					{script.featureId ? ` · Feature: ${script.featureId}` : ""}
				</p>
			</div>

			<div className="space-y-3">
				{versions.map((ver) => {
					const isActive = script.activeVersion === ver.version;
					return (
						<div key={ver.id} className="space-y-2 rounded-lg border border-border p-3">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="flex flex-wrap items-center gap-2">
									<span className="font-mono font-semibold">v{ver.version}</span>
									{isActive && <StatusChip tone="success" label="当前生效" />}
									<StatusChip
										tone={
											ver.verifyStatus === "passed"
												? "success"
												: ver.verifyStatus === "failed"
													? "danger"
													: "neutral"
										}
										label={ver.verifyStatus}
									/>
								</div>
								<div className="flex flex-wrap gap-1.5">
									<Button
										size="sm"
										variant="outline"
										disabled={busyVer === ver.version}
										onClick={() => verifyVer(ver.version)}
									>
										回放验证
									</Button>
									{ver.verifyStatus === "passed" && !isActive && (
										<>
											<Button
												size="sm"
												disabled={busyVer === ver.version}
												onClick={() => approveVer(ver.version)}
											>
												转正
											</Button>
											{script.activeVersion !== null &&
												ver.version < script.activeVersion && (
													<Button
														size="sm"
														variant="outline"
														disabled={busyVer === ver.version}
														onClick={() => rollbackVer(ver.version)}
													>
														回滚到此版
													</Button>
												)}
										</>
									)}
								</div>
							</div>
							<p className="text-xs text-muted-foreground">
								SHA-256: <code>{ver.sha256.slice(0, 16)}…</code> · {ver.changeNote}
							</p>
							{ver.verifyEvidence && (
								<pre className="max-h-32 overflow-auto rounded bg-secondary/50 p-2 text-xs">
									{ver.verifyEvidence}
								</pre>
							)}
							<pre className="max-h-64 overflow-auto rounded bg-secondary p-2 text-xs">
								{ver.sourceCode}
							</pre>
						</div>
					);
				})}
			</div>
		</div>
	);
}
