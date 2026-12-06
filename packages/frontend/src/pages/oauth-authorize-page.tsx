import { ShieldCheck, ExternalLink, LockKeyhole } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import type { McpOAuthAuthorizationTxInfo } from "@vcpdeck/shared";
import { useSdk } from "@/api/context";
import { useAuth } from "@/auth-context";
import { LoadingState } from "@/components/async-state";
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

export interface OAuthAuthorizePageProps {
	onRedirect?: (url: string) => void;
}

/**
 * 独立 MCP OAuth 2.1 授权同意页（`/oauth/authorize`，ADR-0075）。
 *
 * 已登录用户直接确认授权范围并签发 Code；未登录用户可使用本地密码或可选的 Google OAuth2 登录，
 * 完成后留在当前页面确认同意。
 */
export function OAuthAuthorizePage({ onRedirect }: OAuthAuthorizePageProps = {}) {
	const sdk = useSdk();
	const auth = useAuth();
	const [searchParams] = useSearchParams();
	const txId = searchParams.get("tx")?.trim() ?? "";
	const googleError = searchParams.get("google_error")?.trim() ?? "";

	const [txInfo, setTxInfo] = useState<McpOAuthAuthorizationTxInfo | null>(null);
	const [loading, setLoading] = useState(Boolean(txId));
	const [loadError, setLoadError] = useState("");
	const [actionError, setActionError] = useState("");
	const [submitting, setSubmitting] = useState(false);

	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [loginError, setLoginError] = useState("");
	const [loggingIn, setLoggingIn] = useState(false);

	function performRedirect(url: string) {
		if (onRedirect) {
			onRedirect(url);
			return;
		}
		window.location.assign(url);
	}

	useEffect(() => {
		if (!txId) {
			setLoading(false);
			setLoadError(googleError || "缺少授权事务参数 (tx)，请从 MCP 客户端重新发起连接。");
			return;
		}
		let cancelled = false;
		setLoading(true);
		setLoadError("");
		sdk.mcp.oauth
			.getAuthorizeTx(txId)
			.then((data) => {
				if (!cancelled) setTxInfo(data);
			})
			.catch((err) => {
				if (!cancelled) {
					setLoadError(
						err instanceof Error
							? err.message
							: "授权会话已过期或不存在，请从客户端重新发起连接。",
					);
				}
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [sdk, txId, googleError]);

	async function handleLocalLogin(event: FormEvent) {
		event.preventDefault();
		setLoggingIn(true);
		setLoginError("");
		try {
			await auth.login({ username, password });
			setPassword("");
		} catch {
			setLoginError("用户名或密码不正确");
		} finally {
			setLoggingIn(false);
		}
	}

	async function handleApprove() {
		if (!txInfo) return;
		setSubmitting(true);
		setActionError("");
		try {
			const res = await sdk.mcp.oauth.approveAuthorizeTx(txInfo.txId);
			performRedirect(res.redirectUrl);
		} catch (err) {
			setActionError(err instanceof Error ? err.message : "授权确认失败");
			setSubmitting(false);
		}
	}

	async function handleDeny() {
		if (!txInfo) return;
		setSubmitting(true);
		setActionError("");
		try {
			const res = await sdk.mcp.oauth.denyAuthorizeTx(txInfo.txId);
			performRedirect(res.redirectUrl);
		} catch (err) {
			setActionError(err instanceof Error ? err.message : "拒绝授权失败");
			setSubmitting(false);
		}
	}

	if (loading) {
		return (
			<div className="vcpdeck-background flex min-h-dvh items-center justify-center p-5">
				<LoadingState label="正在加载授权详情…" />
			</div>
		);
	}

	return (
		<div className="vcpdeck-background flex min-h-dvh items-center justify-center p-5">
			<Card className="w-full max-w-lg">
				<CardHeader>
					<div className="mb-1 flex items-center gap-2 text-primary">
						<ShieldCheck className="size-5" />
						<span className="text-sm font-medium">VCPDeck MCP OAuth 2.1</span>
					</div>
					<CardTitle>授权第三方应用访问 MCP</CardTitle>
					<CardDescription>
						请确认以下客户端请求的 MCP 网关包范围与操作权限
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-5">
					{googleError && (
						<p
							role="alert"
							className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400"
						>
							{googleError}
						</p>
					)}

					{loadError || !txInfo ? (
						<p role="alert" className="text-sm text-red-400">
							{loadError || "授权会话无效"}
						</p>
					) : (
						<>
							<dl className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3.5 text-sm">
								<div className="flex justify-between gap-4">
									<dt className="text-muted-foreground">客户端名称</dt>
									<dd className="font-medium text-right">{txInfo.clientName}</dd>
								</div>
								<div className="flex justify-between gap-4">
									<dt className="text-muted-foreground">客户端 ID</dt>
									<dd className="font-mono text-xs text-right break-all">{txInfo.clientId}</dd>
								</div>
								<div className="flex justify-between gap-4">
									<dt className="text-muted-foreground">授权网关 Profile</dt>
									<dd className="font-mono font-semibold text-primary">
										{txInfo.profileSlug}
									</dd>
								</div>
								<div className="flex justify-between gap-4">
									<dt className="text-muted-foreground">受限权限 Scope</dt>
									<dd className="font-mono text-xs">{txInfo.scope}</dd>
								</div>
								<div className="flex justify-between gap-4">
									<dt className="text-muted-foreground">目标资源 URI</dt>
									<dd className="font-mono text-xs text-right break-all">{txInfo.resource}</dd>
								</div>
								<div className="flex justify-between gap-4">
									<dt className="text-muted-foreground">回调地址</dt>
									<dd className="font-mono text-xs text-right break-all">{txInfo.redirectUri}</dd>
								</div>
							</dl>

							<p className="text-xs leading-relaxed text-muted-foreground">
								安全隔离：本次签发的 OAuth Token 仅允许访问{" "}
								<code className="rounded bg-muted px-1 py-0.5 font-mono">
									/api/mcp/{txInfo.profileSlug}
								</code>
								，无法访问管理后台、其他 Profile 或出站代理凭据。
							</p>

							{auth.identity ? (
								<div className="space-y-4">
									<div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-400">
										<LockKeyhole className="size-4 shrink-0" />
										<span>当前已登录身份：{auth.identity.displayName}</span>
									</div>
									{actionError && (
										<p role="alert" className="text-sm text-red-400">
											{actionError}
										</p>
									)}
									<div className="flex justify-end gap-3">
										<Button
											type="button"
											variant="outline"
											onClick={handleDeny}
											disabled={submitting}
										>
											拒绝
										</Button>
										<Button
											type="button"
											onClick={handleApprove}
											disabled={submitting}
										>
											{submitting ? "正在签发授权…" : "同意并授权"}
										</Button>
									</div>
								</div>
							) : (
								<div className="space-y-4 border-t border-border/60 pt-4">
									<form className="space-y-3" onSubmit={handleLocalLogin}>
										{loginError && (
											<p role="alert" className="text-sm text-red-400">
												{loginError}
											</p>
										)}
										<div className="space-y-1.5">
											<Label htmlFor="oauth-username">VCPDeck 用户名</Label>
											<Input
												id="oauth-username"
												value={username}
												onChange={(e) => setUsername(e.target.value)}
												autoComplete="username"
												required
											/>
										</div>
										<div className="space-y-1.5">
											<Label htmlFor="oauth-password">密码</Label>
											<Input
												id="oauth-password"
												type="password"
												value={password}
												onChange={(e) => setPassword(e.target.value)}
												autoComplete="current-password"
												required
											/>
										</div>
										<div className="flex justify-end gap-3 pt-1">
											<Button
												type="button"
												variant="outline"
												onClick={handleDeny}
												disabled={loggingIn}
											>
												拒绝
											</Button>
											<Button type="submit" disabled={loggingIn}>
												{loggingIn ? "正在登录…" : "登录并继续"}
											</Button>
										</div>
									</form>

									{txInfo.googleEnabled && (
										<div className="border-t border-border/60 pt-4">
											<a
												href={`/api/mcp/oauth/google/start?tx=${encodeURIComponent(txInfo.txId)}`}
												className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-border bg-background px-4 text-sm font-medium transition-colors hover:bg-accent"
											>
												<ExternalLink className="size-4" />
												使用 Google 账号登录
											</a>
										</div>
									)}
								</div>
							)}
						</>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
