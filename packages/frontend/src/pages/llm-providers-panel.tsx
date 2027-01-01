import {
	LLM_MODEL_TIERS,
	LLM_PROTOCOLS,
	LLM_REASONING_EFFORTS,
	type LlmModelProfileInfo,
	type LlmModelTier,
	type LlmProtocol,
	type LlmReasoningEffort,
} from "@vcpdeck/shared";
import { type FormEvent, useCallback, useState } from "react";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { useResource } from "@/api/hooks/use-resource";
import { useAuth } from "@/auth-context";
import { ErrorState, LoadingState } from "@/components/async-state";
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

const TIER_LABEL: Record<LlmModelTier, string> = {
	small: "Small（便宜高频/盯盘）",
	balanced: "Balanced（均衡）",
	strong: "Strong（强推理/排障升档）",
	local: "Local（本地模型）",
};

const PROTOCOL_LABEL: Record<LlmProtocol, string> = {
	"openai-compatible": "OpenAI 兼容",
	anthropic: "Anthropic Messages",
};

export function LlmProvidersPanel() {
	const sdk = useSdk();
	const { identity } = useAuth();
	const isAdmin = identity?.isAdmin === true;

	const load = useCallback(
		(signal: AbortSignal) => sdk.llmProviders.list({ page: 1, pageSize: 100 }, signal),
		[sdk],
	);
	const resource = useResource(load);

	const [editing, setEditing] = useState<LlmModelProfileInfo | "new" | null>(null);
	const [testingId, setTestingId] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionInfo, setActionInfo] = useState<string | null>(null);

	async function handleTest(item: LlmModelProfileInfo) {
		setActionError(null);
		setActionInfo(null);
		setTestingId(item.id);
		try {
			const res = await sdk.llmProviders.test(item.id);
			setActionInfo(
				res.ok
					? `模型 ${item.slug} 探活成功（${res.latencyMs}ms）：${res.replyPreview ?? "OK"}`
					: `模型 ${item.slug} 探活失败（${res.latencyMs}ms）：${res.errorMessage ?? "未知错误"}`,
			);
			resource.reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "探活失败"));
		} finally {
			setTestingId(null);
		}
	}

	async function handleDelete(item: LlmModelProfileInfo) {
		setActionError(null);
		setActionInfo(null);
		setBusyId(item.id);
		try {
			await sdk.llmProviders.delete(item.id);
			resource.reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "删除模型配置失败"));
		} finally {
			setBusyId(null);
		}
	}

	if (resource.loading) return <LoadingState label="正在加载模型分级池…" />;
	if (resource.error) {
		return <ErrorState message="无法加载模型分级池" onRetry={resource.reload} />;
	}

	const list = resource.data?.data ?? [];

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader className="flex flex-row items-center justify-between gap-4">
					<div>
						<CardTitle>LLM 模型分级池</CardTitle>
						<p className="mt-1 text-xs text-muted-foreground">
							为内置特化子 Agent 提供按档位（small / balanced / strong / local）分级的推理模型。API Key 使用独立受管根密钥 AES-256-GCM 加密存储，绝不下发给远端 Client。
						</p>
					</div>
					{isAdmin && (
						<Button size="sm" onClick={() => setEditing("new")}>
							新增模型
						</Button>
					)}
				</CardHeader>
				<CardContent className="space-y-3">
					{actionError && (
						<p className="rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-400">
							{actionError}
						</p>
					)}
					{actionInfo && (
						<p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs text-emerald-400">
							{actionInfo}
						</p>
					)}
					{list.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							尚未配置任何模型。建议先新增一个 small 档位模型用于高频定时盯盘与初筛。
						</p>
					) : (
						<div className="space-y-2">
							{list.map((item) => (
								<div
									key={item.id}
									className="flex flex-col justify-between gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center"
								>
									<div className="space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-medium">{item.name}</span>
											<code className="rounded bg-secondary px-1.5 py-0.5 text-xs">
												{item.slug}
											</code>
											<StatusChip
												tone={item.enabled ? "success" : "neutral"}
												label={item.enabled ? "已启用" : "已停用"}
											/>
											<StatusChip tone="neutral" label={item.tier} />
											{item.reasoningEffort && (
												<StatusChip
													tone="neutral"
													label={`思考: ${item.reasoningEffort}`}
												/>
											)}
											{item.lastTestOk !== null && (
												<StatusChip
													tone={item.lastTestOk ? "success" : "danger"}
													label={item.lastTestOk ? "探活正常" : "探活异常"}
												/>
											)}
										</div>
										<p className="text-xs text-muted-foreground">
											{PROTOCOL_LABEL[item.protocol]} · 模型 <code>{item.model}</code> · 接口{" "}
											<code>{item.baseUrl}</code> · {item.hasApiKey ? "已加密托管密钥" : "无密钥"}
										</p>
									</div>
									{isAdmin && (
										<div className="flex flex-wrap gap-2">
											<Button
												size="sm"
												variant="outline"
												disabled={testingId === item.id}
												onClick={() => handleTest(item)}
											>
												{testingId === item.id ? "测试中…" : "测试连通"}
											</Button>
											<Button
												size="sm"
												variant="outline"
												onClick={() => setEditing(item)}
											>
												编辑
											</Button>
											<Button
												size="sm"
												variant="outline"
												disabled={busyId === item.id}
												onClick={() => handleDelete(item)}
											>
												删除
											</Button>
										</div>
									)}
								</div>
							))}
						</div>
					)}
				</CardContent>
			</Card>

			<LlmModelEditDialog
				target={editing}
				onClose={() => setEditing(null)}
				onSaved={() => {
					setEditing(null);
					resource.reload();
				}}
			/>
		</div>
	);
}

function LlmModelEditDialog({
	target,
	onClose,
	onSaved,
}: {
	target: LlmModelProfileInfo | "new" | null;
	onClose: () => void;
	onSaved: () => void;
}) {
	const sdk = useSdk();
	const isNew = target === "new";
	const initial = target && target !== "new" ? target : null;

	const [slug, setSlug] = useState(initial?.slug ?? "");
	const [name, setName] = useState(initial?.name ?? "");
	const [tier, setTier] = useState<LlmModelTier>(initial?.tier ?? "small");
	const [protocol, setProtocol] = useState<LlmProtocol>(
		initial?.protocol ?? "openai-compatible",
	);
	const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? "");
	const [model, setModel] = useState(initial?.model ?? "");
	const [apiKey, setApiKey] = useState("");
	const [proxyId, setProxyId] = useState(initial?.proxyId ?? "");
	const [reasoningEffort, setReasoningEffort] = useState<string>(
		initial?.reasoningEffort ?? "",
	);
	const [enabled, setEnabled] = useState(initial?.enabled ?? true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	if (!target) return null;

	async function onSubmit(e: FormEvent) {
		e.preventDefault();
		setError(null);
		setSaving(true);
		try {
			if (isNew) {
				await sdk.llmProviders.create({
					slug: slug.trim(),
					name: name.trim(),
					tier,
					protocol,
					baseUrl: baseUrl.trim(),
					model: model.trim(),
					...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
					...(proxyId.trim() ? { proxyId: proxyId.trim() } : {}),
					...(reasoningEffort
						? { reasoningEffort: reasoningEffort as LlmReasoningEffort }
						: {}),
					enabled,
				});
			} else if (initial) {
				await sdk.llmProviders.update(initial.id, {
					name: name.trim(),
					tier,
					protocol,
					baseUrl: baseUrl.trim(),
					model: model.trim(),
					...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
					proxyId: proxyId.trim() ? proxyId.trim() : null,
					reasoningEffort: reasoningEffort
						? (reasoningEffort as LlmReasoningEffort)
						: null,
					enabled,
				});
			}
			onSaved();
		} catch (cause) {
			setError(apiErrorMessage(cause, "保存模型配置失败"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog open={true} onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="max-w-lg">
				<DialogTitle>{isNew ? "新增 LLM 模型配置" : `编辑模型 ${initial?.slug}`}</DialogTitle>
				<DialogDescription>
					配置推理端点与能力档位；密钥留空则保持原有加密密钥不变。
				</DialogDescription>
				<form onSubmit={onSubmit} className="space-y-3">
					{error && (
						<p className="rounded border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-400">
							{error}
						</p>
					)}
					{isNew && (
						<div className="space-y-1">
							<Label htmlFor="llm-slug">Slug</Label>
							<Input
								id="llm-slug"
								value={slug}
								onChange={(e) => setSlug(e.target.value)}
								placeholder="small-flash"
								required
							/>
						</div>
					)}
					<div className="space-y-1">
						<Label htmlFor="llm-name">名称</Label>
						<Input
							id="llm-name"
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="Gemini Flash 小模型"
							required
						/>
					</div>
					<div className="grid grid-cols-2 gap-3">
						<div className="space-y-1">
							<Label htmlFor="llm-tier">档位</Label>
							<select
								id="llm-tier"
								value={tier}
								onChange={(e) => setTier(e.target.value as LlmModelTier)}
								className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
							>
								{LLM_MODEL_TIERS.map((t) => (
									<option key={t} value={t}>
										{TIER_LABEL[t]}
									</option>
								))}
							</select>
						</div>
						<div className="space-y-1">
							<Label htmlFor="llm-proto">协议</Label>
							<select
								id="llm-proto"
								value={protocol}
								onChange={(e) => setProtocol(e.target.value as LlmProtocol)}
								className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
							>
								{LLM_PROTOCOLS.map((p) => (
									<option key={p} value={p}>
										{PROTOCOL_LABEL[p]}
									</option>
								))}
							</select>
						</div>
					</div>
					<div className="space-y-1">
						<Label htmlFor="llm-baseurl">Base URL</Label>
						<Input
							id="llm-baseurl"
							value={baseUrl}
							onChange={(e) => setBaseUrl(e.target.value)}
							placeholder="https://api.openai.com/v1"
							required
						/>
					</div>
					<div className="space-y-1">
						<Label htmlFor="llm-model">模型 ID</Label>
						<Input
							id="llm-model"
							value={model}
							onChange={(e) => setModel(e.target.value)}
							placeholder="gemini-2.5-flash"
							required
						/>
					</div>
					<div className="space-y-1">
						<Label htmlFor="llm-key">API Key（可选）</Label>
						<Input
							id="llm-key"
							type="password"
							value={apiKey}
							onChange={(e) => setApiKey(e.target.value)}
							placeholder={initial?.hasApiKey ? "留空保持原密钥" : "sk-..."}
						/>
					</div>
					<div className="space-y-1">
						<Label htmlFor="llm-proxy">绑定出站代理 ID/Slug（可选）</Label>
						<Input
							id="llm-proxy"
							value={proxyId}
							onChange={(e) => setProxyId(e.target.value)}
							placeholder="留空直连"
						/>
					</div>
					<div className="space-y-1">
						<Label htmlFor="llm-reasoning">思考级别（可选）</Label>
						<select
							id="llm-reasoning"
							value={reasoningEffort}
							onChange={(e) => setReasoningEffort(e.target.value)}
							className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
						>
							<option value="">默认（不传）</option>
							{LLM_REASONING_EFFORTS.map((effort) => (
								<option key={effort} value={effort}>
									{effort === "none" ? "none（关闭思考）" : effort}
								</option>
							))}
						</select>
					</div>
					<label className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={enabled}
							onChange={(e) => setEnabled(e.target.checked)}
						/>
						启用该模型
					</label>
					<div className="flex justify-end gap-2 pt-2">
						<Button type="button" variant="outline" onClick={onClose}>
							取消
						</Button>
						<Button type="submit" disabled={saving}>
							{saving ? "保存中…" : "保存"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
