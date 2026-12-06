import { Copy, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
	IdentityInfo,
	McpOAuthClientInfo,
	McpOAuthConfigInfo,
	McpOAuthGoogleEmailBinding,
	McpOAuthTokenInfo,
	OutboundProxyInfo,
} from "@vcpdeck/shared";
import { useSdk } from "@/api/context";
import { ErrorState, LoadingState } from "@/components/async-state";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * MCP OAuth 2.1 / DCR 与可选 Google 登录管理面板（ADR-0075）。
 */
export function McpOAuthSection() {
	const sdk = useSdk();
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	const [saveNotice, setSaveNotice] = useState("");

	const [config, setConfig] = useState<McpOAuthConfigInfo | null>(null);
	const [clients, setClients] = useState<McpOAuthClientInfo[]>([]);
	const [tokens, setTokens] = useState<McpOAuthTokenInfo[]>([]);
	const [proxies, setProxies] = useState<OutboundProxyInfo[]>([]);
	const [identities, setIdentities] = useState<IdentityInfo[]>([]);

	// 表单字段
	const [enabled, setEnabled] = useState(false);
	const [allowDynamicRegistration, setAllowDynamicRegistration] = useState(true);
	const [publicOrigin, setPublicOrigin] = useState("");
	const [googleEnabled, setGoogleEnabled] = useState(false);
	const [googleClientId, setGoogleClientId] = useState("");
	const [googleClientSecret, setGoogleClientSecret] = useState("");
	const [googleProxyId, setGoogleProxyId] = useState("");
	const [bindings, setBindings] = useState<McpOAuthGoogleEmailBinding[]>([]);
	const [copiedCb, setCopiedCb] = useState(false);

	const loadAll = useCallback(async () => {
		setLoading(true);
		setError("");
		try {
			const [cfg, cli, tok, prx, ids] = await Promise.all([
				sdk.mcp.oauth.getConfig(),
				sdk.mcp.oauth.listClients(),
				sdk.mcp.oauth.listTokens(),
				sdk.proxies.list({ page: 1, pageSize: 100 }),
				sdk.identities.list(),
			]);
			setConfig(cfg);
			setClients(cli);
			setTokens(tok);
			setProxies(prx.data);
			setIdentities(ids.filter((item) => !item.disabledAt));

			setEnabled(cfg.enabled);
			setAllowDynamicRegistration(cfg.allowDynamicRegistration);
			setPublicOrigin(cfg.publicOrigin ?? "");
			setGoogleEnabled(cfg.googleEnabled);
			setGoogleClientId(cfg.googleClientId ?? "");
			setGoogleClientSecret("");
			setGoogleProxyId(cfg.googleProxyId ?? "");
			setBindings(cfg.googleAllowedEmails);
		} catch (err) {
			setError(err instanceof Error ? err.message : "加载 MCP OAuth 配置失败");
		} finally {
			setLoading(false);
		}
	}, [sdk]);

	useEffect(() => {
		void loadAll();
	}, [loadAll]);

	if (loading) return <LoadingState label="正在加载 MCP OAuth 配置…" />;
	if (error) return <ErrorState message={error} onRetry={loadAll} />;

	const effectiveOrigin =
		publicOrigin.trim().replace(/\/+$/, "") ||
		(typeof window !== "undefined" ? window.location.origin : "https://your-domain");
	const googleCallbackUrl = `${effectiveOrigin}/api/mcp/oauth/google/callback`;

	async function handleSaveConfig() {
		setSaving(true);
		setSaveNotice("");
		try {
			const updated = await sdk.mcp.oauth.updateConfig({
				enabled,
				allowDynamicRegistration,
				publicOrigin: publicOrigin.trim() || null,
				googleEnabled,
				googleClientId: googleClientId.trim() || null,
				...(googleClientSecret.trim()
					? { googleClientSecret: googleClientSecret.trim() }
					: {}),
				googleProxyId: googleProxyId.trim() || null,
				googleAllowedEmails: bindings
					.map((b) => ({
						email: b.email.trim().toLowerCase(),
						identityId: b.identityId,
					}))
					.filter((b) => b.email && b.identityId),
			});
			setConfig(updated);
			setGoogleClientSecret("");
			setSaveNotice("OAuth 配置已保存");
		} catch (err) {
			setSaveNotice(err instanceof Error ? err.message : "保存失败");
		} finally {
			setSaving(false);
		}
	}

	async function handleCopyCallback() {
		try {
			await navigator.clipboard?.writeText(googleCallbackUrl);
			setCopiedCb(true);
			setTimeout(() => setCopiedCb(false), 1800);
		} catch {
			// 剪贴板权限受限忽略
		}
	}

	function handleAddBinding() {
		const fallbackId = identities[0]?.id ?? "";
		setBindings((prev) => [...prev, { email: "", identityId: fallbackId }]);
	}

	async function handleDeleteClient(clientId: string) {
		await sdk.mcp.oauth.deleteClient(clientId);
		await loadAll();
	}

	async function handleRevokeToken(tokenId: string) {
		await sdk.mcp.oauth.revokeToken(tokenId);
		await loadAll();
	}

	return (
		<div className="space-y-6">
			<Card>
				<CardHeader>
					<CardTitle>OAuth 2.1 / DCR 与 Google 登录配置</CardTitle>
					<CardDescription>
						开启后，仅对未携带凭证访问 <code>/api/mcp/:profile</code> 的标准客户端（如 Gemini）返回 OAuth 发现指引；现有 Web Cookie 与静态{" "}
						<code>vcp_...</code> Bearer Token 保持原样可用。
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-5">
					<div className="grid gap-3 sm:grid-cols-2">
						<label className="flex items-center gap-2 text-sm">
							<input
								type="checkbox"
								checked={enabled}
								onChange={(e) => setEnabled(e.target.checked)}
							/>
							<span>启用 MCP OAuth 2.1 认证服务器</span>
						</label>
						<label className="flex items-center gap-2 text-sm">
							<input
								type="checkbox"
								checked={allowDynamicRegistration}
								onChange={(e) => setAllowDynamicRegistration(e.target.checked)}
							/>
							<span>允许客户端动态注册（RFC 7591 DCR）</span>
						</label>
					</div>

					<div className="space-y-2">
						<Label htmlFor="oauth-public-origin">对外公网 Origin（可选）</Label>
						<Input
							id="oauth-public-origin"
							placeholder="https://vcpdeck.example.com"
							value={publicOrigin}
							onChange={(e) => setPublicOrigin(e.target.value)}
						/>
						<p className="text-xs text-muted-foreground">
							用于生成 <code>.well-known</code> 元数据与 Google 回调 URI；留空时按反代请求头自动推导。
						</p>
					</div>

					<div className="space-y-4 rounded-lg border border-border/60 p-4">
						<label className="flex items-center gap-2 text-sm font-medium">
							<input
								type="checkbox"
								checked={googleEnabled}
								onChange={(e) => setGoogleEnabled(e.target.checked)}
							/>
							<span>在 /oauth/authorize 同意页提供 Google OAuth2 登录</span>
						</label>

						<div className="space-y-1.5">
							<Label>Google Authorized Redirect URI</Label>
							<div className="flex items-center gap-2">
								<Input value={googleCallbackUrl} readOnly className="font-mono text-xs" />
								<Button type="button" variant="outline" size="sm" onClick={handleCopyCallback}>
									<Copy className="mr-1.5 size-3.5" />
									{copiedCb ? "已复制" : "复制"}
								</Button>
							</div>
						</div>

						<div className="grid gap-4 sm:grid-cols-2">
							<div className="space-y-1.5">
								<Label htmlFor="google-client-id">Google Client ID</Label>
								<Input
									id="google-client-id"
									placeholder="xxxx.apps.googleusercontent.com"
									value={googleClientId}
									onChange={(e) => setGoogleClientId(e.target.value)}
								/>
							</div>
							<div className="space-y-1.5">
								<Label htmlFor="google-client-secret">
									Google Client Secret {config?.hasGoogleClientSecret ? "（已加密保存）" : ""}
								</Label>
								<Input
									id="google-client-secret"
									type="password"
									placeholder={
										config?.hasGoogleClientSecret ? "留空则保留现有密文" : "输入 Client Secret"
									}
									value={googleClientSecret}
									onChange={(e) => setGoogleClientSecret(e.target.value)}
								/>
							</div>
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="google-proxy-select">Google 出站代理</Label>
							<select
								id="google-proxy-select"
								value={googleProxyId}
								onChange={(e) => setGoogleProxyId(e.target.value)}
								className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
							>
								<option value="">直连（不使用代理）</option>
								{proxies.map((proxy) => (
									<option key={proxy.id} value={proxy.id}>
										{proxy.name} ({proxy.slug} · {proxy.protocol}://{proxy.host}:{proxy.port})
										{proxy.enabled ? "" : " [已停用]"}
									</option>
								))}
							</select>
						</div>

						<div className="space-y-2">
							<div className="flex items-center justify-between">
								<Label>允许登录的 Google 邮箱白名单 → VCPDeck 身份映射</Label>
								<Button type="button" variant="outline" size="sm" onClick={handleAddBinding}>
									<Plus className="mr-1 size-3.5" />
									添加白名单邮箱
								</Button>
							</div>
							{bindings.length === 0 ? (
								<p className="text-xs text-muted-foreground">
									尚未添加白名单邮箱；仅白名单内且已验证的 Google 账号可换取 VCPDeck 会话。
								</p>
							) : (
								<div className="space-y-2">
									{bindings.map((row, idx) => (
										<div key={`${idx}-${row.identityId}`} className="flex items-center gap-2">
											<Input
												placeholder="owner@gmail.com"
												value={row.email}
												onChange={(e) => {
													const next = [...bindings];
													next[idx] = { ...next[idx], email: e.target.value };
													setBindings(next);
												}}
											/>
											<select
												aria-label={`映射身份 ${idx + 1}`}
												value={row.identityId}
												onChange={(e) => {
													const next = [...bindings];
													next[idx] = { ...next[idx], identityId: e.target.value };
													setBindings(next);
												}}
												className="h-10 min-w-[160px] rounded-md border border-input bg-background px-3 text-sm"
											>
												{identities.map((id) => (
													<option key={id.id} value={id.id}>
														{id.displayName} ({id.username})
													</option>
												))}
											</select>
											<Button
												type="button"
												variant="ghost"
												size="icon"
												aria-label="移除邮箱映射"
												onClick={() =>
													setBindings((prev) => prev.filter((_, i) => i !== idx))
												}
											>
												<Trash2 className="size-4" />
											</Button>
										</div>
									))}
								</div>
							)}
						</div>
					</div>

					<div className="flex items-center justify-between gap-4">
						<span className="text-sm text-muted-foreground">{saveNotice}</span>
						<Button type="button" onClick={handleSaveConfig} disabled={saving}>
							{saving ? "保存中…" : "保存 OAuth 配置"}
						</Button>
					</div>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>已注册 OAuth 客户端 ({clients.length})</CardTitle>
				</CardHeader>
				<CardContent>
					{clients.length === 0 ? (
						<p className="text-sm text-muted-foreground">暂无已注册客户端。</p>
					) : (
						<div className="space-y-2">
							{clients.map((c) => (
								<div
									key={c.clientId}
									className="flex items-center justify-between gap-4 rounded-md border border-border/60 p-3 text-sm"
								>
									<div className="min-w-0">
										<div className="font-medium">{c.clientName}</div>
										<div className="font-mono text-xs text-muted-foreground truncate">
											{c.clientId} · {c.redirectUris.join(", ")}
										</div>
									</div>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => handleDeleteClient(c.clientId)}
									>
										删除
									</Button>
								</div>
							))}
						</div>
					)}
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>已颁发 OAuth 令牌 ({tokens.length})</CardTitle>
				</CardHeader>
				<CardContent>
					{tokens.length === 0 ? (
						<p className="text-sm text-muted-foreground">暂无活跃或历史 OAuth 令牌。</p>
					) : (
						<div className="space-y-2">
							{tokens.map((t) => (
								<div
									key={t.id}
									className="flex items-center justify-between gap-4 rounded-md border border-border/60 p-3 text-sm"
								>
									<div className="min-w-0">
										<div className="font-medium">
											{t.clientName} → profile: <code>{t.profileSlug}</code>
										</div>
										<div className="text-xs text-muted-foreground">
											操作者：{t.actorName} · 状态：{t.revokedAt ? "已吊销" : "有效"}
										</div>
									</div>
									{!t.revokedAt && (
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => handleRevokeToken(t.id)}
										>
											吊销
										</Button>
									)}
								</div>
							))}
						</div>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
