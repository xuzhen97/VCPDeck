import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/api/error-message";
import { useSdk } from "@/api/context";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

const RESOURCE_LABELS: Record<string, string> = {
	frpMappings: "FRP 映射",
	activeAgentPlacements: "Agent 配置",
	activeFeatures: "功能条目",
	gitSshTargets: "Git SSH 目标",
	activeJobs: "悬挂 Job",
	activeTerminalSessions: "终端会话",
	tailnetOperations: "Tailnet 占位",
};

/**
 * 单机退役弹窗（ADR-0070）：预检 → 显式确认（有占用时须勾选清理资源）→ 退役。
 * 历史审计记录一律保留；退役不触达远端机器本体。
 */
export function ClientRetireDialog({
	clientId,
	clientName,
	onClose,
	onRetired,
}: {
	clientId: string;
	clientName: string;
	onClose: () => void;
	onRetired: () => void;
}) {
	const sdk = useSdk();
	const [preview, setPreview] = useState<Awaited<
		ReturnType<typeof sdk.clients.retirePreview>
	> | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [cleanup, setCleanup] = useState(false);
	const [reason, setReason] = useState("");
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState("");

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setLoadError("");
		sdk.clients
			.retirePreview(clientId)
			.then((value) => {
				if (!cancelled) setPreview(value);
			})
			.catch((cause) => {
				if (!cancelled) setLoadError(apiErrorMessage(cause, "退役预检失败"));
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [sdk, clientId]);

	async function retire() {
		setSaving(true);
		setSaveError("");
		try {
			await sdk.clients.retire(clientId, {
				cleanupResources: cleanup,
				...(reason.trim() ? { reason: reason.trim() } : {}),
			});
			onRetired();
		} catch (cause) {
			setSaveError(apiErrorMessage(cause, "退役失败"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent>
				<DialogTitle>退役 {clientName}</DialogTitle>
				<DialogDescription>
					仅允许离线机器退役；别名立即释放，历史 Job / 审计与发版记录原样保留。
				</DialogDescription>
				{loading && <p className="text-sm text-muted-foreground">正在预检…</p>}
				{loadError && <p className="text-sm text-red-400">{loadError}</p>}
				{preview && !preview.canRetire && (
					<div className="space-y-2 text-sm">
						<p className="text-red-400">
							不可退役：{preview.blocked?.code ?? "未报告原因"}
							{preview.blocked?.message ? ` · ${preview.blocked.message}` : ""}
						</p>
					</div>
				)}
				{preview?.canRetire && (
					<div className="space-y-3 text-sm">
						<ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-muted-foreground">
							{Object.entries(RESOURCE_LABELS).map(([key, label]) => (
								<li key={key}>
									{label}：<span className="font-mono">{preview.resources[key as keyof typeof preview.resources] ?? 0}</span>
								</li>
							))}
						</ul>
						{preview.cleanupRequired && (
							<label className="flex items-start gap-2 rounded-md border border-border/60 p-2">
								<input
									type="checkbox"
									checked={cleanup}
									onChange={(event) => setCleanup(event.target.checked)}
								/>
								<span>
									清理资源占用（FRP / Git SSH / Agent / 功能 / 悬挂运行态）。
									<span className="block text-xs text-muted-foreground">
										不勾选时退役会以 409 拒绝；Git SSH 密钥删除后若机器仍存活需在 Git 服务侧撤钥轮换。
									</span>
								</span>
							</label>
						)}
						<div className="space-y-1">
							<label className="text-xs text-muted-foreground" htmlFor="retire-reason">
								退役备注（可选）
							</label>
							<Input
								id="retire-reason"
								value={reason}
								onChange={(event) => setReason(event.target.value)}
								placeholder="例如：机器报废 / 重装系统"
							/>
						</div>
						{saveError && <p className="text-sm text-red-400">{saveError}</p>}
						<div className="flex justify-end gap-2">
							<Button variant="outline" onClick={onClose} disabled={saving}>
								取消
							</Button>
							<Button variant="destructive" disabled={saving} onClick={() => void retire()}>
								{saving ? "退役中…" : "确认退役"}
							</Button>
						</div>
					</div>
				)}
				{preview && !preview.canRetire && (
					<div className="flex justify-end">
						<Button variant="outline" onClick={onClose}>
							关闭
						</Button>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}
