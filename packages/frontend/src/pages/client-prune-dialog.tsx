import type { ClientPrunePreview, ClientPruneRunResult } from "@vcpdeck/shared";
import { useState } from "react";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/**
 * 批量清理长期离线机器弹窗（ADR-0070）：双段式 —— 先按离线天数预览并锁定候选，
 * 再显式执行；锁定候选只能裁剪，逐机明细如实反馈，绝不静默。
 */
export function ClientPruneDialog({
	onClose,
	onDone,
}: {
	onClose: () => void;
	onDone: () => void;
}) {
	const sdk = useSdk();
	const [days, setDays] = useState("30");
	const [previewing, setPreviewing] = useState(false);
	const [preview, setPreview] = useState<ClientPrunePreview | null>(null);
	const [cleanup, setCleanup] = useState(false);
	const [running, setRunning] = useState(false);
	const [result, setResult] = useState<ClientPruneRunResult | null>(null);
	const [error, setError] = useState("");

	const needsCleanup = preview?.candidates.some((c) => c.cleanupRequired) ?? false;

	async function loadPreview() {
		const parsed = Number.parseInt(days, 10);
		if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
			setError("离线天数需为 1–3650 的整数");
			return;
		}
		setPreviewing(true);
		setError("");
		try {
			setPreview(await sdk.clients.prunePreview({ offlineDays: parsed }));
		} catch (cause) {
			setError(apiErrorMessage(cause, "批量清理预览失败"));
		} finally {
			setPreviewing(false);
		}
	}

	async function run() {
		if (!preview) return;
		setRunning(true);
		setError("");
		try {
			setResult(
				await sdk.clients.pruneRun({
					offlineDays: preview.offlineDays,
					clientIds: preview.candidates.map((c) => c.clientId),
					...(cleanup ? { cleanupResources: true } : {}),
					reason: "清理长期离线机器",
				}),
			);
		} catch (cause) {
			setError(apiErrorMessage(cause, "批量清理执行失败"));
		} finally {
			setRunning(false);
		}
	}

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent>
				<DialogTitle>清理长期离线机器</DialogTitle>
				<DialogDescription>
					双段式：先预览候选，再执行批量退役。历史审计记录一律保留。
				</DialogDescription>
				{!preview && (
					<div className="space-y-3 text-sm">
						<div className="flex items-center gap-2">
							<span className="whitespace-nowrap text-muted-foreground">离线超过</span>
							<Input
								type="number"
								min={1}
								max={3650}
								value={days}
								onChange={(event) => setDays(event.target.value)}
								className="w-24"
							/>
							<span className="text-muted-foreground">天</span>
							<Button size="sm" disabled={previewing} onClick={() => void loadPreview()}>
								{previewing ? "预览中…" : "预览候选"}
							</Button>
						</div>
						{error && <p className="text-sm text-red-400">{error}</p>}
					</div>
				)}
				{preview && !result && (
					<div className="space-y-3 text-sm">
						<p className="text-muted-foreground">
							离线 ≥ {preview.offlineDays} 天候选 {preview.candidates.length} 台
							（活动离线机共 {preview.totalOfflineActive} 台）
						</p>
						<ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-border/60 p-2">
							{preview.candidates.map((candidate) => (
								<li key={candidate.clientId} className="flex flex-wrap gap-2">
									<span className="font-medium">{candidate.name}</span>
									<span className="font-mono text-xs text-muted-foreground">
										{candidate.clientId}
									</span>
									<span className="text-muted-foreground">
										离线 {candidate.offlineDays} 天
									</span>
									{candidate.cleanupRequired && (
										<span className="text-amber-400">有占用</span>
									)}
								</li>
							))}
							{preview.candidates.length === 0 && (
								<li className="text-muted-foreground">该阈值下没有候选机器。</li>
							)}
						</ul>
						{needsCleanup && (
							<label className="flex items-start gap-2 rounded-md border border-border/60 p-2">
								<input
									type="checkbox"
									checked={cleanup}
									onChange={(event) => setCleanup(event.target.checked)}
								/>
								<span>
									同时清理有占用的机器（FRP / Git SSH / Agent / 功能 / 悬挂运行态）。
									<span className="block text-xs text-muted-foreground">
										不勾选时有占用的机器会被跳过并逐条列明。
									</span>
								</span>
							</label>
						)}
						{error && <p className="text-sm text-red-400">{error}</p>}
						<div className="flex justify-end gap-2">
							<Button variant="outline" onClick={onClose} disabled={running}>
								取消
							</Button>
							<Button
								variant="destructive"
								disabled={running || preview.candidates.length === 0}
								onClick={() => void run()}
							>
								{running ? "清理中…" : `执行清理（${preview.candidates.length} 台）`}
							</Button>
						</div>
					</div>
				)}
				{result && (
					<div className="space-y-3 text-sm">
						<p>
							退役 {result.retired.length} · 跳过 {result.skipped.length} · 失败{" "}
							{result.failed.length}
						</p>
						<ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-border/60 p-2 text-xs">
							{result.retired.map((entry) => (
								<li key={entry.clientId}>
									已退役 {entry.clientId}（{entry.retiredName}）
								</li>
							))}
							{result.skipped.map((entry) => (
								<li key={entry.clientId}>
									跳过 {entry.clientId}：{entry.code} {entry.message}
								</li>
							))}
							{result.failed.map((entry) => (
								<li key={entry.clientId}>
									失败 {entry.clientId}：{entry.message}
								</li>
							))}
						</ul>
						<div className="flex justify-end">
							<Button onClick={() => onDone()}>完成</Button>
						</div>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}
