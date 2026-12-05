import type { CreateTokenResponse, TokenInfo } from "@vcpdeck/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";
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

export function TokensPanel() {
	const sdk = useSdk();
	const load = useCallback(
		(signal: AbortSignal) => sdk.auth.tokens.list(signal),
		[sdk],
	);
	const resource = useResource(load);
	const [label, setLabel] = useState("");
	const [created, setCreated] = useState<CreateTokenResponse>();
	const [revoking, setRevoking] = useState<TokenInfo>();
	const [revealed, setRevealed] = useState<Record<string, string>>({});
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [copiedKey, setCopiedKey] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	useEffect(() => {
		if (!copiedKey) return;
		const timer = setTimeout(() => setCopiedKey(null), 1800);
		return () => clearTimeout(timer);
	}, [copiedKey]);

	async function create(event: FormEvent) {
		event.preventDefault();
		setActionError(null);
		try {
			setCreated(await sdk.auth.tokens.create({ label }));
			setLabel("");
			resource.reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "创建 Token 失败"));
		}
	}

	async function revoke() {
		if (!revoking) return;
		setActionError(null);
		try {
			await sdk.auth.tokens.revoke(revoking.id);
			setRevoking(undefined);
			resource.reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "撤销 Token 失败"));
		}
	}

	async function fetchTokenSecret(tokenId: string): Promise<string> {
		const cached = revealed[tokenId];
		if (cached) return cached;
		const result = await sdk.auth.tokens.reveal(tokenId);
		return result.token;
	}

	async function toggleReveal(token: TokenInfo) {
		setActionError(null);
		if (revealed[token.id]) {
			setRevealed((prev) => {
				const next = { ...prev };
				delete next[token.id];
				return next;
			});
			return;
		}
		setPendingId(token.id);
		try {
			const secret = await fetchTokenSecret(token.id);
			setRevealed((prev) => ({ ...prev, [token.id]: secret }));
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "无法查看 Token"));
		} finally {
			setPendingId(null);
		}
	}

	async function handleCopyRow(token: TokenInfo) {
		setActionError(null);
		setPendingId(token.id);
		try {
			const secret = await fetchTokenSecret(token.id);
			await copyText(secret);
			setCopiedKey(token.id);
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "复制 Token 失败"));
		} finally {
			setPendingId(null);
		}
	}

	async function handleCopyCreated() {
		if (!created) return;
		setActionError(null);
		try {
			await copyText(created.token);
			setCopiedKey("created");
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "复制 Token 失败"));
		}
	}

	if (resource.loading) return <LoadingState label="正在加载 Token…" />;
	if (resource.error)
		return <ErrorState message="无法加载 Token" onRetry={resource.reload} />;
	return (
		<div className="space-y-5">
			<Card>
				<CardHeader>
					<CardTitle>创建访问 Token（CLI / MCP / API）</CardTitle>
				</CardHeader>
				<CardContent className="space-y-2">
					<p className="text-xs text-muted-foreground">
						同一个访问 Token 可同时用于 CLI、REST API 与 MCP 网关（/api/mcp/:profile）接入；建议为每台接入机器创建独立 Token 以便单独撤销。
					</p>
					<form className="flex max-w-xl gap-2" onSubmit={create}>
						<div className="flex-1">
							<Label className="sr-only" htmlFor="token-label">
								Token 标签
							</Label>
							<Input
								id="token-label"
								value={label}
								onChange={(event) => setLabel(event.target.value)}
								required
							/>
						</div>
						<Button type="submit">创建 Token</Button>
					</form>
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle>现有 Token</CardTitle>
				</CardHeader>
				<CardContent className="space-y-3">
					{actionError && (
						<p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
							{actionError}
						</p>
					)}
					{resource.data?.length ? (
						<div className="divide-y divide-border/60">
							{resource.data.map((token) => {
								const secret = revealed[token.id];
								const isBusy = pendingId === token.id;
								return (
									<article
										key={token.id}
										className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
									>
										<div className="min-w-0 flex-1 space-y-1">
											<div className="flex flex-wrap items-center gap-2">
												<p className="font-medium">{token.label}</p>
												{token.revokedAt && (
													<span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
														已撤销
													</span>
												)}
											</div>
											<p className="text-xs text-muted-foreground">
												创建于 {token.createdAt}
												{token.revokedAt ? ` · 撤销于 ${token.revokedAt}` : ""}
											</p>
											{!token.canReveal && (
												<p className="text-xs text-muted-foreground">
													历史仅哈希记录，不支持查看明文
												</p>
											)}
											{secret && (
												<pre className="mt-2 overflow-x-auto rounded-lg bg-black/30 px-3 py-2 font-mono text-xs select-all">
													{secret}
												</pre>
											)}
										</div>
										<div className="flex shrink-0 flex-wrap items-center gap-2">
											{token.canReveal && (
												<>
													<Button
														type="button"
														variant="outline"
														size="sm"
														disabled={isBusy}
														onClick={() => void toggleReveal(token)}
													>
														{secret ? "隐藏 Token" : "查看 Token"}
													</Button>
													<Button
														type="button"
														variant="outline"
														size="sm"
														disabled={isBusy}
														onClick={() => void handleCopyRow(token)}
													>
														{copiedKey === token.id ? "已复制" : "复制 Token"}
													</Button>
												</>
											)}
											{!token.revokedAt && (
												<Button
													type="button"
													variant="destructive"
													size="sm"
													onClick={() => setRevoking(token)}
												>
													撤销 Token
												</Button>
											)}
										</div>
									</article>
								);
							})}
						</div>
					) : (
						<p className="text-sm text-muted-foreground">暂无 Token</p>
					)}
				</CardContent>
			</Card>
			<Dialog
				open={Boolean(created)}
				onOpenChange={(open) => {
					if (!open) setCreated(undefined);
				}}
			>
				<DialogContent>
					<DialogTitle>Token 已创建</DialogTitle>
					<DialogDescription>
						Token 已加密托管保存，关闭后仍可在下方列表中随时查看或复制。
					</DialogDescription>
					<pre className="mt-4 overflow-x-auto rounded-lg bg-black/30 p-3 font-mono text-sm select-all">
						{created?.token}
					</pre>
					<div className="mt-5 flex justify-end gap-2">
						<Button type="button" variant="outline" onClick={() => void handleCopyCreated()}>
							{copiedKey === "created" ? "已复制" : "复制 Token"}
						</Button>
						<Button type="button" onClick={() => setCreated(undefined)}>
							我已保存
						</Button>
					</div>
				</DialogContent>
			</Dialog>
			<Dialog
				open={Boolean(revoking)}
				onOpenChange={(open) => {
					if (!open) setRevoking(undefined);
				}}
			>
				<DialogContent>
					<DialogTitle>撤销 Token？</DialogTitle>
					<DialogDescription>
						撤销后使用该 Token 的客户端将无法继续访问，但仍可查看或复制记录。
					</DialogDescription>
					<div className="mt-5 flex justify-end gap-2">
						<Button variant="outline" onClick={() => setRevoking(undefined)}>
							取消
						</Button>
						<Button variant="destructive" onClick={revoke}>
							确认撤销
						</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}
