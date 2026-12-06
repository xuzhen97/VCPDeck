import {
	OUTBOUND_PROXY_PROTOCOLS,
	type OutboundProxyInfo,
	type OutboundProxyProtocol,
} from "@vcpdeck/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/auth-context";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { useResource } from "@/api/hooks/use-resource";
import { ErrorState, LoadingState } from "@/components/async-state";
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
import { copyText } from "@/lib/clipboard";

const PROTOCOL_LABEL: Record<OutboundProxyProtocol, string> = {
	http: "HTTP",
	https: "HTTPS",
	socks5: "SOCKS5 (socks5h)",
};

export function ProxiesPanel() {
	const sdk = useSdk();
	const { identity } = useAuth();
	const isAdmin = identity?.isAdmin === true;

	const load = useCallback(
		(signal: AbortSignal) => sdk.proxies.list({ page: 1, pageSize: 100 }, signal),
		[sdk],
	);
	const resource = useResource(load);

	const [editing, setEditing] = useState<OutboundProxyInfo | "new" | null>(null);
	const [reuseTarget, setReuseTarget] = useState<OutboundProxyInfo | null>(null);
	const [testingId, setTestingId] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [copiedKey, setCopiedKey] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionInfo, setActionInfo] = useState<string | null>(null);

	useEffect(() => {
		if (!copiedKey) return;
		const timer = setTimeout(() => setCopiedKey(null), 1800);
		return () => clearTimeout(timer);
	}, [copiedKey]);

	async function handleTest(proxy: OutboundProxyInfo) {
		setActionError(null);
		setActionInfo(null);
		setTestingId(proxy.id);
		try {
			const res = await sdk.proxies.test(proxy.id, {});
			setActionInfo(
				res.ok
					? `代理 ${proxy.slug} 连通测试成功（HTTP ${res.statusCode ?? "-"}，${res.latencyMs}ms）`
					: `代理 ${proxy.slug} 连通测试失败（${res.latencyMs}ms）：${res.errorMessage ?? "未知错误"}`,
			);
			resource.reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "代理连通测试失败"));
		} finally {
			setTestingId(null);
		}
	}

	async function handleDelete(proxy: OutboundProxyInfo) {
		setActionError(null);
		setActionInfo(null);
		setBusyId(proxy.id);
		try {
			await sdk.proxies.delete(proxy.id);
			resource.reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "删除出站代理失败"));
		} finally {
			setBusyId(null);
		}
	}

	async function handleCopy(key: string, text: string) {
		setActionError(null);
		try {
			await copyText(text);
			setCopiedKey(key);
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "复制失败"));
		}
	}

	if (resource.loading) return <LoadingState label="正在加载出站代理…" />;
	if (resource.error) {
		return <ErrorState message="无法加载出站代理" onRetry={resource.reload} />;
	}

	const list = resource.data?.data ?? [];

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader className="flex flex-row items-center justify-between gap-4">
					<div>
						<CardTitle>出站代理</CardTitle>
						<p className="mt-1 text-xs text-muted-foreground">
							集中维护 HTTP / HTTPS / SOCKS5（远端域名解析）出站代理，供 MCP 网关（远程上游、本机 Stdio、Google OAuth2）与外部程序通过 API / CLI 按需复用；密码加密入库后不再回显。
						</p>
					</div>
					{isAdmin && (
						<Button size="sm" onClick={() => setEditing("new")}>
							新建代理
						</Button>
					)}
				</CardHeader>
				<CardContent className="space-y-3">
					{actionError && (
						<p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
							{actionError}
						</p>
					)}
					{actionInfo && (
						<p className="rounded-md border border-border bg-muted/40 p-2 text-xs text-foreground">
							{actionInfo}
						</p>
					)}

					{list.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							尚未配置受管出站代理。所有 MCP 链路当前均直连外网。
						</p>
					) : (
						<div className="space-y-2">
							{list.map((proxy) => (
								<div
									key={proxy.id}
									className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/50 p-3"
								>
									<div className="min-w-0 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-medium">{proxy.name}</span>
											<code className="rounded bg-muted px-1.5 py-0.5 text-xs">
												{proxy.slug}
											</code>
											<span className="rounded border border-border/70 bg-muted/40 px-2 py-0.5 text-xs">
												{PROTOCOL_LABEL[proxy.protocol]}
											</span>
											<span
												className={`rounded px-2 py-0.5 text-xs ${
													proxy.enabled
														? "bg-emerald-500/15 text-emerald-400"
														: "bg-destructive/15 text-destructive"
												}`}
											>
												{proxy.enabled ? "已启用" : "已停用"}
											</span>
											{proxy.referenceCount > 0 && (
												<span className="rounded border border-border/70 px-2 py-0.5 text-xs text-muted-foreground">
													被引用 {proxy.referenceCount} 处
												</span>
											)}
										</div>
										<p className="font-mono text-xs text-muted-foreground">
											{proxy.host}:{proxy.port}
											{proxy.username
												? ` · 认证用户: ${proxy.username}${proxy.hasPassword ? "（已存密码）" : ""}`
												: " · 无认证"}
										</p>
										{proxy.lastTestedAt && (
											<p className="text-xs text-muted-foreground">
												最近测速：{proxy.lastTestOk ? "成功" : "失败"}（
												{proxy.lastTestLatencyMs ?? 0}ms）
												{proxy.lastTestError ? ` · ${proxy.lastTestError}` : ""}
											</p>
										)}
									</div>
									<div className="flex flex-wrap items-center gap-2">
										<Button
											size="sm"
											variant="outline"
											onClick={() => setReuseTarget(proxy)}
										>
											外部复用
										</Button>
										{isAdmin && (
											<>
												<Button
													size="sm"
													variant="outline"
													disabled={testingId === proxy.id}
													onClick={() => handleTest(proxy)}
												>
													{testingId === proxy.id ? "测试中…" : "测试连通性"}
												</Button>
												<Button
													size="sm"
													variant="outline"
													onClick={() => setEditing(proxy)}
												>
													编辑
												</Button>
												<Button
													size="sm"
													variant="destructive"
													disabled={busyId === proxy.id || proxy.referenceCount > 0}
													title={
														proxy.referenceCount > 0
															? "该代理正在被引用，请先解除绑定"
															: "删除代理"
													}
													onClick={() => handleDelete(proxy)}
												>
													删除
												</Button>
											</>
										)}
									</div>
								</div>
							))}
						</div>
					)}
				</CardContent>
			</Card>

			{editing && (
				<ProxyEditorDialog
					initial={editing === "new" ? null : editing}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						resource.reload();
					}}
				/>
			)}

			{reuseTarget && (
				<Dialog open onOpenChange={(o) => !o && setReuseTarget(null)}>
					<DialogContent className="max-w-lg">
						<DialogTitle>外部程序复用代理：{reuseTarget.slug}</DialogTitle>
						<DialogDescription>
							其他脚本或工具可通过 VCPDeck CLI 或 Bearer Token 显式解析接口读取该代理地址并直接复用。
						</DialogDescription>
						<div className="mt-3 space-y-3 text-xs">
							<div className="space-y-1">
								<div className="flex items-center justify-between">
									<span className="font-medium">CLI 获取代理 URL</span>
									<Button
										size="sm"
										variant="outline"
										onClick={() =>
											handleCopy(
												"cli-url",
												`vcpdeck proxies url ${reuseTarget.slug}`,
											)
										}
									>
										{copiedKey === "cli-url" ? "已复制" : "复制"}
									</Button>
								</div>
								<pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 font-mono">
									{`vcpdeck proxies url ${reuseTarget.slug}`}
								</pre>
							</div>
							<div className="space-y-1">
								<div className="flex items-center justify-between">
									<span className="font-medium">注入环境变量（Bash / PowerShell）</span>
									<Button
										size="sm"
										variant="outline"
										onClick={() =>
											handleCopy(
												"cli-env",
												`vcpdeck proxies env ${reuseTarget.slug}`,
											)
										}
									>
										{copiedKey === "cli-env" ? "已复制" : "复制"}
									</Button>
								</div>
								<pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 font-mono">
									{`eval "$(vcpdeck proxies env ${reuseTarget.slug})"\n# PowerShell:\nInvoke-Expression (vcpdeck proxies env ${reuseTarget.slug} --shell=powershell | Out-String)`}
								</pre>
							</div>
							<div className="space-y-1">
								<span className="font-medium">REST 解析端点（需 `vcp_...` Bearer Token，响应带 `no-store`）</span>
								<pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 font-mono">
									{`POST /api/proxies/${reuseTarget.slug}/resolve`}
								</pre>
							</div>
						</div>
					</DialogContent>
				</Dialog>
			)}
		</div>
	);
}

function ProxyEditorDialog({
	initial,
	onClose,
	onSaved,
}: {
	initial: OutboundProxyInfo | null;
	onClose: () => void;
	onSaved: () => void;
}) {
	const sdk = useSdk();
	const [slug, setSlug] = useState(initial?.slug ?? "");
	const [name, setName] = useState(initial?.name ?? "");
	const [description, setDescription] = useState(initial?.description ?? "");
	const [protocol, setProtocol] = useState<OutboundProxyProtocol>(
		initial?.protocol ?? "http",
	);
	const [host, setHost] = useState(initial?.host ?? "127.0.0.1");
	const [port, setPort] = useState(String(initial?.port ?? 7890));
	const [username, setUsername] = useState(initial?.username ?? "");
	const [password, setPassword] = useState("");
	const [clearPassword, setClearPassword] = useState(false);
	const [enabled, setEnabled] = useState(initial?.enabled ?? true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setError(null);
		setSaving(true);
		try {
			const portNum = Number.parseInt(port, 10);
			if (initial) {
				await sdk.proxies.update(initial.id, {
					name,
					description,
					protocol,
					host,
					port: portNum,
					username: username.trim() || null,
					...(clearPassword
						? { password: null }
						: password.length > 0
							? { password }
							: {}),
					enabled,
				});
			} else {
				await sdk.proxies.create({
					slug,
					name,
					description,
					protocol,
					host,
					port: portNum,
					username: username.trim() || null,
					...(password.length > 0 ? { password } : {}),
					enabled,
				});
			}
			onSaved();
		} catch (cause) {
			setError(apiErrorMessage(cause, "保存代理配置失败"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-w-md">
				<DialogTitle>
					{initial ? `编辑代理 ${initial.slug}` : "新建出站代理"}
				</DialogTitle>
				<DialogDescription>
					SOCKS5 代理默认启用远端域名解析（socks5h），避免本地 DNS 污染。
				</DialogDescription>
				<form className="mt-3 space-y-3" onSubmit={submit}>
					{!initial && (
						<div className="space-y-1">
							<Label htmlFor="proxy-slug">Slug（程序按名读取标识）</Label>
							<Input
								id="proxy-slug"
								placeholder="例如 hk_clash"
								value={slug}
								onChange={(e) => setSlug(e.target.value)}
								required
							/>
						</div>
					)}
					<div className="space-y-1">
						<Label htmlFor="proxy-name">名称</Label>
						<Input
							id="proxy-name"
							placeholder="例如 香港出口代理"
							value={name}
							onChange={(e) => setName(e.target.value)}
							required
						/>
					</div>
					<div className="grid gap-3 sm:grid-cols-3">
						<div className="space-y-1">
							<Label htmlFor="proxy-protocol">协议</Label>
							<select
								id="proxy-protocol"
								className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
								value={protocol}
								onChange={(e) =>
									setProtocol(e.target.value as OutboundProxyProtocol)
								}
							>
								{OUTBOUND_PROXY_PROTOCOLS.map((p) => (
									<option key={p} value={p}>
										{PROTOCOL_LABEL[p]}
									</option>
								))}
							</select>
						</div>
						<div className="space-y-1 sm:col-span-2">
							<Label htmlFor="proxy-host">主机 / IP</Label>
							<Input
								id="proxy-host"
								value={host}
								onChange={(e) => setHost(e.target.value)}
								required
							/>
						</div>
					</div>
					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="proxy-port">端口</Label>
							<Input
								id="proxy-port"
								type="number"
								min={1}
								max={65535}
								value={port}
								onChange={(e) => setPort(e.target.value)}
								required
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="proxy-user">用户名（可选）</Label>
							<Input
								id="proxy-user"
								value={username}
								onChange={(e) => setUsername(e.target.value)}
							/>
						</div>
					</div>
					<div className="space-y-1">
						<Label htmlFor="proxy-pass">
							{initial?.hasPassword ? "密码（留空则保留原密码）" : "密码（可选）"}
						</Label>
						<Input
							id="proxy-pass"
							type="password"
							value={password}
							disabled={clearPassword}
							onChange={(e) => setPassword(e.target.value)}
						/>
						{initial?.hasPassword && (
							<label className="mt-1 flex items-center gap-2 text-xs">
								<input
									type="checkbox"
									checked={clearPassword}
									onChange={(e) => setClearPassword(e.target.checked)}
								/>
								清空已保存密码
							</label>
						)}
					</div>
					<div className="space-y-1">
						<Label htmlFor="proxy-desc">备注说明（可选）</Label>
						<Input
							id="proxy-desc"
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>
					<label className="flex items-center gap-2 text-xs">
						<input
							type="checkbox"
							checked={enabled}
							onChange={(e) => setEnabled(e.target.checked)}
						/>
						启用该代理
					</label>
					{error && (
						<p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
							{error}
						</p>
					)}
					<div className="flex justify-end gap-2">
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
