import {
	isNtfyChannelConfig,
	isQqbotChannelConfig,
	NOTIFICATION_LEVELS,
	NOTIFICATION_LIMITS,
	NTFY_AUTH_TYPES,
	NTFY_PRIORITIES,
	parseQqbotGroupOpenIds,
	type NotificationChannelConfig,
	type NotificationChannelInfo,
	type NotificationChannelKind,
	type NotificationChannelSecret,
	type NotificationLevel,
	type NotificationLogStatus,
	type NotificationProviderMeta,
	type NtfyAuthType,
	type NtfyChannelConfig,
	type NtfyChannelSecret,
	type NtfyPriority,
	type OutboundProxyInfo,
	type QqbotChannelConfig,
	type QqbotChannelSecret,
} from "@vcpdeck/shared";
import { useCallback, useState, type FormEvent } from "react";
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

const LEVEL_LABEL: Record<NotificationLevel, string> = {
	info: "信息 (info)",
	warn: "警告 (warn)",
	error: "错误 (error)",
	urgent: "紧急 (urgent)",
};

const AUTH_LABEL: Record<NtfyAuthType, string> = {
	none: "无鉴权 (none)",
	bearer: "Bearer Token",
	basic: "用户名/密码 (basic)",
};

interface PanelData {
	kinds: NotificationProviderMeta[];
	channels: NotificationChannelInfo[];
	proxies: OutboundProxyInfo[];
}

export function NotificationsPanel() {
	const sdk = useSdk();
	const { identity } = useAuth();
	const isAdmin = identity?.isAdmin === true;

	const loadChannels = useCallback(async (signal: AbortSignal): Promise<PanelData> => {
		const [kinds, channelsRes, proxiesRes] = await Promise.all([
			sdk.notifications.listKinds(signal),
			sdk.notifications.listChannels({ page: 1, pageSize: 100 }, signal),
			sdk.proxies.list({ page: 1, pageSize: 100 }, signal).catch(() => ({
				data: [] as OutboundProxyInfo[],
				total: 0,
				page: 1,
				pageSize: 100,
				totalPages: 0,
			})),
		]);
		return {
			kinds,
			channels: channelsRes.items,
			proxies: proxiesRes.data,
		};
	}, [sdk]);

	const resource = useResource(loadChannels);

	const [logChannel, setLogChannel] = useState("");
	const [logStatus, setLogStatus] = useState<"" | NotificationLogStatus>("");
	const [logPage, setLogPage] = useState(1);

	const loadLogs = useCallback(
		(signal: AbortSignal) =>
			sdk.notifications.listLogs(
				{
					channel: logChannel || undefined,
					status: logStatus || undefined,
					page: logPage,
					pageSize: 15,
				},
				signal,
			),
		[sdk, logChannel, logStatus, logPage],
	);
	const logsResource = useResource(loadLogs);

	const [editing, setEditing] = useState<NotificationChannelInfo | "new" | null>(null);
	const [sendOpen, setSendOpen] = useState(false);
	const [testingId, setTestingId] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionInfo, setActionInfo] = useState<string | null>(null);

	async function handleTest(channel: NotificationChannelInfo) {
		setActionError(null);
		setActionInfo(null);
		setTestingId(channel.id);
		try {
			const res = await sdk.notifications.testChannel(channel.id, {});
			setActionInfo(
				res.ok
					? `渠道 ${channel.slug} 测试推送成功（HTTP ${res.statusCode ?? 200}，${res.latencyMs}ms）`
					: `渠道 ${channel.slug} 测试推送失败（${res.latencyMs}ms）：${res.errorMessage ?? "未知错误"}`,
			);
			resource.reload();
			logsResource.reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "测试通知渠道失败"));
		} finally {
			setTestingId(null);
		}
	}

	async function handleDelete(channel: NotificationChannelInfo) {
		setActionError(null);
		setActionInfo(null);
		setBusyId(channel.id);
		try {
			await sdk.notifications.deleteChannel(channel.id);
			setActionInfo(`已删除通知渠道 ${channel.slug}`);
			resource.reload();
			logsResource.reload();
		} catch (cause) {
			setActionError(apiErrorMessage(cause, "删除通知渠道失败"));
		} finally {
			setBusyId(null);
		}
	}

	if (resource.loading) return <LoadingState label="正在加载消息通知配置…" />;
	if (resource.error) {
		return <ErrorState message="无法加载消息通知配置" onRetry={resource.reload} />;
	}

	const kinds = resource.data?.kinds ?? [];
	const channels = resource.data?.channels ?? [];
	const proxies = resource.data?.proxies ?? [];
	const logs = logsResource.data?.items ?? [];
	const logsTotal = logsResource.data?.total ?? 0;
	const logsTotalPages = Math.max(1, Math.ceil(logsTotal / 15));

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader className="flex flex-row items-center justify-between gap-4">
					<div>
						<CardTitle>消息通知渠道</CardTitle>
						<p className="mt-1 text-xs text-muted-foreground">
							统一配置外发通知渠道（支持 ntfy 与 QQBot 群主动推送，可绑定出站代理），供 MCP 工具、REST API、SDK 与 CLI 调用；Token、密码与 AppSecret 加密落盘后不再回显。
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Button
							size="sm"
							variant="outline"
							disabled={channels.length === 0}
							onClick={() => setSendOpen(true)}
						>
							手动发送
						</Button>
						{isAdmin && (
							<Button size="sm" onClick={() => setEditing("new")}>
								新建渠道
							</Button>
						)}
					</div>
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

					{channels.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							尚未配置通知渠道。{isAdmin ? "点击右上角「新建渠道」添加 ntfy 或 QQBot 推送目标。" : "请联系管理员配置通知渠道。"}
						</p>
					) : (
						<div className="space-y-2">
							{channels.map((ch) => (
								<div
									key={ch.id}
									className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/50 p-3"
								>
									<div className="min-w-0 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-medium">{ch.name}</span>
											<code className="rounded bg-muted px-1.5 py-0.5 text-xs">
												{ch.slug}
											</code>
											<span className="rounded border border-border/70 bg-muted/40 px-2 py-0.5 text-xs">
												{ch.kind}
											</span>
											{ch.isDefault && (
												<span className="rounded bg-primary/15 px-2 py-0.5 text-xs text-primary">
													默认
												</span>
											)}
											<span
												className={`rounded px-2 py-0.5 text-xs ${
													ch.enabled
														? "bg-emerald-500/15 text-emerald-400"
														: "bg-destructive/15 text-destructive"
												}`}
											>
												{ch.enabled ? "已启用" : "已停用"}
											</span>
											{ch.proxySlug && (
												<span className="rounded border border-border/70 px-2 py-0.5 text-xs text-muted-foreground">
													代理: {ch.proxySlug}
												</span>
											)}
										</div>
										<p className="font-mono text-xs text-muted-foreground">
											{isNtfyChannelConfig(ch.config) ? (
												<>
													{ch.config.serverUrl} · topic={ch.config.topic} · 鉴权={ch.config.authType}
													{ch.hasSecret ? "（已存凭据）" : ""}
												</>
											) : isQqbotChannelConfig(ch.config) ? (
												<>
													AppID={ch.config.appId} · 目标群={ch.config.groupOpenIds.length} 个（
													{ch.config.groupOpenIds.slice(0, 2).join(", ")}
													{ch.config.groupOpenIds.length > 2
														? ` 等 ${ch.config.groupOpenIds.length} 群`
														: ""}
													）· {ch.config.sandbox ? "沙箱" : "正式"}
													{ch.hasSecret ? "（已存凭据）" : ""}
												</>
											) : null}
										</p>
										{ch.lastTestedAt && (
											<p className="text-xs text-muted-foreground">
												最近测试：{ch.lastTestOk ? "成功" : "失败"}
												{ch.lastTestError ? ` · ${ch.lastTestError}` : ""}
											</p>
										)}
									</div>
									{isAdmin && (
										<div className="flex flex-wrap items-center gap-2">
											<Button
												size="sm"
												variant="outline"
												disabled={testingId === ch.id}
												onClick={() => handleTest(ch)}
											>
												{testingId === ch.id ? "测试中…" : "测试推送"}
											</Button>
											<Button
												size="sm"
												variant="outline"
												onClick={() => setEditing(ch)}
											>
												编辑
											</Button>
											<Button
												size="sm"
												variant="destructive"
												disabled={busyId === ch.id}
												onClick={() => handleDelete(ch)}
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

			<Card>
				<CardHeader className="flex flex-wrap flex-row items-center justify-between gap-4">
					<div>
						<CardTitle>发送审计日志</CardTitle>
						<p className="mt-1 text-xs text-muted-foreground">
							保留最近 30 天的通知发送记录（共 {logsTotal} 条）。
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<select
							aria-label="按渠道筛选"
							className="h-8 rounded-md border border-input bg-background px-2 text-xs"
							value={logChannel}
							onChange={(e) => {
								setLogChannel(e.target.value);
								setLogPage(1);
							}}
						>
							<option value="">全部渠道</option>
							{channels.map((ch) => (
								<option key={ch.id} value={ch.slug}>
									{ch.name} ({ch.slug})
								</option>
							))}
						</select>
						<select
							aria-label="按状态筛选"
							className="h-8 rounded-md border border-input bg-background px-2 text-xs"
							value={logStatus}
							onChange={(e) => {
								setLogStatus(e.target.value as "" | NotificationLogStatus);
								setLogPage(1);
							}}
						>
							<option value="">全部状态</option>
							<option value="sent">成功 (sent)</option>
							<option value="failed">失败 (failed)</option>
						</select>
						<Button size="sm" variant="outline" onClick={logsResource.reload}>
							刷新
						</Button>
					</div>
				</CardHeader>
				<CardContent>
					{logsResource.loading ? (
						<p className="text-xs text-muted-foreground">正在加载日志…</p>
					) : logsResource.error ? (
						<p className="text-xs text-destructive">无法加载发送日志</p>
					) : logs.length === 0 ? (
						<p className="text-sm text-muted-foreground">暂无发送记录。</p>
					) : (
						<div className="space-y-3">
							<div className="overflow-x-auto">
								<table className="w-full text-left text-xs">
									<thead>
										<tr className="border-b border-border/70 text-muted-foreground">
											<th className="py-2 pr-3 font-medium">时间</th>
											<th className="py-2 pr-3 font-medium">渠道</th>
											<th className="py-2 pr-3 font-medium">来源</th>
											<th className="py-2 pr-3 font-medium">级别</th>
											<th className="py-2 pr-3 font-medium">状态</th>
											<th className="py-2 pr-3 font-medium">耗时</th>
											<th className="py-2 font-medium">标题 / 错误</th>
										</tr>
									</thead>
									<tbody>
										{logs.map((item) => (
											<tr key={item.id} className="border-b border-border/40">
												<td className="py-2 pr-3 font-mono whitespace-nowrap">
													{new Date(item.createdAt).toLocaleString()}
												</td>
												<td className="py-2 pr-3 font-mono">{item.channelSlug}</td>
												<td className="py-2 pr-3">{item.source}</td>
												<td className="py-2 pr-3">{item.level}</td>
												<td className="py-2 pr-3">
													<span
														className={`rounded px-1.5 py-0.5 ${
															item.status === "sent"
																? "bg-emerald-500/15 text-emerald-400"
																: "bg-destructive/15 text-destructive"
														}`}
													>
														{item.status}
													</span>
												</td>
												<td className="py-2 pr-3 font-mono">
													{item.latencyMs !== null ? `${item.latencyMs}ms` : "-"}
												</td>
												<td className="py-2 max-w-xs truncate">
													{item.errorMessage || item.title || "-"}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
							<div className="flex items-center justify-between text-xs text-muted-foreground">
								<span>
									第 {logPage} / {logsTotalPages} 页
								</span>
								<div className="flex items-center gap-2">
									<Button
										size="sm"
										variant="outline"
										disabled={logPage <= 1}
										onClick={() => setLogPage((p) => Math.max(1, p - 1))}
									>
										上一页
									</Button>
									<Button
										size="sm"
										variant="outline"
										disabled={logPage >= logsTotalPages}
										onClick={() => setLogPage((p) => p + 1)}
									>
										下一页
									</Button>
								</div>
							</div>
						</div>
					)}
				</CardContent>
			</Card>

			{editing && (
				<ChannelEditorDialog
					initial={editing === "new" ? null : editing}
					kinds={kinds}
					proxies={proxies}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						resource.reload();
					}}
				/>
			)}

			{sendOpen && (
				<SendNotificationDialog
					channels={channels}
					onClose={() => setSendOpen(false)}
					onSent={(msg) => {
						setSendOpen(false);
						setActionInfo(msg);
						logsResource.reload();
					}}
				/>
			)}
		</div>
	);
}

function ChannelEditorDialog({
	initial,
	kinds,
	proxies,
	onClose,
	onSaved,
}: {
	initial: NotificationChannelInfo | null;
	kinds: NotificationProviderMeta[];
	proxies: OutboundProxyInfo[];
	onClose: () => void;
	onSaved: () => void;
}) {
	const sdk = useSdk();
	const [slug, setSlug] = useState(initial?.slug ?? "");
	const [name, setName] = useState(initial?.name ?? "");
	const [description, setDescription] = useState(initial?.description ?? "");
	const [kind, setKind] = useState<NotificationChannelKind>(
		initial?.kind ?? kinds[0]?.kind ?? "ntfy",
	);
	const [enabled, setEnabled] = useState(initial?.enabled ?? true);
	const [isDefault, setIsDefault] = useState(initial?.isDefault ?? false);
	const [proxyId, setProxyId] = useState(initial?.proxyId ?? "");

	const initialNtfy =
		initial && isNtfyChannelConfig(initial.config) ? initial.config : null;
	const initialQqbot =
		initial && isQqbotChannelConfig(initial.config) ? initial.config : null;

	const [serverUrl, setServerUrl] = useState(
		initialNtfy?.serverUrl ?? NOTIFICATION_LIMITS.defaultNtfyServerUrl,
	);
	const [topic, setTopic] = useState(initialNtfy?.topic ?? "");
	const [authType, setAuthType] = useState<NtfyAuthType>(
		initialNtfy?.authType ?? "none",
	);
	const [username, setUsername] = useState(initialNtfy?.username ?? "");
	const [defaultPriority, setDefaultPriority] = useState<string>(
		initialNtfy?.defaultPriority ? String(initialNtfy.defaultPriority) : "3",
	);
	const [defaultTags, setDefaultTags] = useState(
		(initialNtfy?.defaultTags ?? []).join(", "),
	);

	const [appId, setAppId] = useState(initialQqbot?.appId ?? "");
	const [groupOpenIdsText, setGroupOpenIdsText] = useState(
		(initialQqbot?.groupOpenIds ?? []).join("\n"),
	);
	const [sandbox, setSandbox] = useState(Boolean(initialQqbot?.sandbox));
	const [appSecret, setAppSecret] = useState("");

	const [timeoutMs, setTimeoutMs] = useState(
		String(initial?.config.timeoutMs ?? NOTIFICATION_LIMITS.defaultTimeoutMs),
	);

	const [token, setToken] = useState("");
	const [password, setPassword] = useState("");
	const [clearSecret, setClearSecret] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setError(null);
		setSaving(true);
		try {
			const parsedTimeout = Number.parseInt(timeoutMs, 10);
			let config: NotificationChannelConfig;
			let secret: NotificationChannelSecret | null | undefined;

			if (kind === "qqbot") {
				const qqConfig: QqbotChannelConfig = {
					appId: appId.trim(),
					groupOpenIds: parseQqbotGroupOpenIds(
						groupOpenIdsText,
						"目标群 OpenID 列表",
					),
					...(sandbox ? { sandbox: true } : {}),
					...(Number.isInteger(parsedTimeout) ? { timeoutMs: parsedTimeout } : {}),
				};
				config = qqConfig;
				if (appSecret.trim().length > 0) {
					const qqSecret: QqbotChannelSecret = {
						appSecret: appSecret.trim(),
					};
					secret = qqSecret;
				}
			} else {
				const parsedPriority = Number.parseInt(defaultPriority, 10) as NtfyPriority;
				const parsedTags = defaultTags
					.split(",")
					.map((t) => t.trim())
					.filter(Boolean);

				const ntfyConfig: NtfyChannelConfig = {
					serverUrl: serverUrl.trim(),
					topic: topic.trim(),
					authType,
					...(authType === "basic" && username.trim()
						? { username: username.trim() }
						: {}),
					...(Number.isInteger(parsedPriority) ? { defaultPriority: parsedPriority } : {}),
					...(parsedTags.length > 0 ? { defaultTags: parsedTags } : {}),
					...(Number.isInteger(parsedTimeout) ? { timeoutMs: parsedTimeout } : {}),
				};
				config = ntfyConfig;

				if (clearSecret || authType === "none") {
					secret = clearSecret ? null : undefined;
				} else if (authType === "bearer" && token.length > 0) {
					secret = { token };
				} else if (authType === "basic" && password.length > 0) {
					secret = { password };
				}
			}

			if (initial) {
				await sdk.notifications.updateChannel(initial.id, {
					name: name.trim(),
					description: description.trim(),
					enabled,
					isDefault,
					proxyId: proxyId || null,
					config,
					...(secret !== undefined ? { secret } : {}),
				});
			} else {
				await sdk.notifications.createChannel({
					slug: slug.trim(),
					name: name.trim(),
					description: description.trim(),
					kind,
					enabled,
					isDefault,
					proxyId: proxyId || null,
					config,
					...(secret ? { secret } : {}),
				});
			}
			onSaved();
		} catch (cause) {
			setError(apiErrorMessage(cause, "保存通知渠道失败"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
				<DialogTitle>
					{initial ? `编辑通知渠道 ${initial.slug}` : "新建通知渠道"}
				</DialogTitle>
				<DialogDescription>
					{kind === "qqbot"
						? "配置 QQ 开放平台机器人 AppID、AppSecret、目标群 OpenID 列表（支持多群发）与可选出站代理。"
						: "配置 ntfy 服务端地址、Topic、鉴权凭据与可选出站代理。"}
				</DialogDescription>
				<form className="mt-3 space-y-3" onSubmit={submit}>
					{!initial && (
						<div className="grid gap-3 sm:grid-cols-2">
							<div className="space-y-1">
								<Label htmlFor="notify-slug">Slug（程序调用标识）</Label>
								<Input
									id="notify-slug"
									placeholder="例如 ntfy-ops"
									value={slug}
									onChange={(e) => setSlug(e.target.value)}
									required
								/>
							</div>
							<div className="space-y-1">
								<Label htmlFor="notify-kind">渠道类型</Label>
								<select
									id="notify-kind"
									className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
									value={kind}
									onChange={(e) => setKind(e.target.value as NotificationChannelKind)}
								>
									{(kinds.length > 0 ? kinds : [{ kind: "ntfy" as const, displayName: "ntfy" }]).map(
										(k) => (
											<option key={k.kind} value={k.kind}>
												{k.displayName} ({k.kind})
											</option>
										),
									)}
								</select>
							</div>
						</div>
					)}

					<div className="space-y-1">
						<Label htmlFor="notify-name">名称</Label>
						<Input
							id="notify-name"
							placeholder="例如 运维告警推送"
							value={name}
							onChange={(e) => setName(e.target.value)}
							required
						/>
					</div>

					<div className="space-y-1">
						<Label htmlFor="notify-desc">说明（可选）</Label>
						<Input
							id="notify-desc"
							placeholder="渠道用途备注"
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>

					{kind === "qqbot" ? (
						<>
							<div className="grid gap-3 sm:grid-cols-2">
								<div className="space-y-1">
									<Label htmlFor="notify-qq-appid">AppID</Label>
									<Input
										id="notify-qq-appid"
										placeholder="1906812435"
										value={appId}
										onChange={(e) => setAppId(e.target.value)}
										required
									/>
								</div>
								<div className="space-y-1">
									<Label htmlFor="notify-qq-secret">
										AppSecret{initial?.hasSecret ? "（留空保留原凭据）" : ""}
									</Label>
									<Input
										id="notify-qq-secret"
										type="password"
										placeholder={
											initial?.hasSecret ? "留空则保留已有 AppSecret" : "输入 QQBot AppSecret"
										}
										value={appSecret}
										onChange={(e) => setAppSecret(e.target.value)}
										required={!initial}
									/>
								</div>
							</div>

							<div className="space-y-1">
								<Label htmlFor="notify-qq-groups">
									目标群 OpenID 列表（支持多群发，逗号或换行分隔）
								</Label>
								<textarea
									id="notify-qq-groups"
									className="flex min-h-[84px] w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
									placeholder={"EF3D3E9FE747F751E99DF9A8DBF7CCFD\n可换行或逗号分隔填写多个群 OpenID"}
									value={groupOpenIdsText}
									onChange={(e) => setGroupOpenIdsText(e.target.value)}
									required
								/>
								<p className="text-[11px] text-muted-foreground">
									需群主在手机端 QQ（群设置 → 群聊成员 → 机器人资料卡）开启「机器人主动在群聊内发言」开关。
								</p>
							</div>

							<div className="grid gap-3 sm:grid-cols-2">
								<div className="space-y-1">
									<Label htmlFor="notify-qq-sandbox">运行环境</Label>
									<select
										id="notify-qq-sandbox"
										className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
										value={sandbox ? "true" : "false"}
										onChange={(e) => setSandbox(e.target.value === "true")}
									>
										<option value="false">正式环境 (api.sgroup.qq.com)</option>
										<option value="true">沙箱环境 (sandbox.api.sgroup.qq.com)</option>
									</select>
								</div>
								<div className="space-y-1">
									<Label htmlFor="notify-timeout">超时 (ms)</Label>
									<Input
										id="notify-timeout"
										type="number"
										min={NOTIFICATION_LIMITS.minTimeoutMs}
										max={NOTIFICATION_LIMITS.maxTimeoutMs}
										value={timeoutMs}
										onChange={(e) => setTimeoutMs(e.target.value)}
									/>
								</div>
							</div>

							<div className="space-y-1">
								<Label htmlFor="notify-proxy">出站代理（可选）</Label>
								<select
									id="notify-proxy"
									className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
									value={proxyId}
									onChange={(e) => setProxyId(e.target.value)}
								>
									<option value="">直连（不使用代理）</option>
									{proxies.map((p) => (
										<option key={p.id} value={p.id}>
											{p.name} ({p.slug})
										</option>
									))}
								</select>
							</div>
						</>
					) : (
						<>
							<div className="grid gap-3 sm:grid-cols-2">
								<div className="space-y-1">
									<Label htmlFor="notify-server">Server URL</Label>
									<Input
										id="notify-server"
										placeholder="https://ntfy.sh"
										value={serverUrl}
										onChange={(e) => setServerUrl(e.target.value)}
										required
									/>
								</div>
								<div className="space-y-1">
									<Label htmlFor="notify-topic">Topic</Label>
									<Input
										id="notify-topic"
										placeholder="vcpdeck-alerts"
										value={topic}
										onChange={(e) => setTopic(e.target.value)}
										required
									/>
								</div>
							</div>

							<div className="grid gap-3 sm:grid-cols-3">
								<div className="space-y-1">
									<Label htmlFor="notify-auth">鉴权方式</Label>
									<select
										id="notify-auth"
										className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
										value={authType}
										onChange={(e) => setAuthType(e.target.value as NtfyAuthType)}
									>
										{NTFY_AUTH_TYPES.map((a) => (
											<option key={a} value={a}>
												{AUTH_LABEL[a]}
											</option>
										))}
									</select>
								</div>
								<div className="space-y-1">
									<Label htmlFor="notify-priority">默认优先级</Label>
									<select
										id="notify-priority"
										className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
										value={defaultPriority}
										onChange={(e) => setDefaultPriority(e.target.value)}
									>
										{NTFY_PRIORITIES.map((p) => (
											<option key={p} value={String(p)}>
												{p}
											</option>
										))}
									</select>
								</div>
								<div className="space-y-1">
									<Label htmlFor="notify-timeout">超时 (ms)</Label>
									<Input
										id="notify-timeout"
										type="number"
										min={NOTIFICATION_LIMITS.minTimeoutMs}
										max={NOTIFICATION_LIMITS.maxTimeoutMs}
										value={timeoutMs}
										onChange={(e) => setTimeoutMs(e.target.value)}
									/>
								</div>
							</div>

							{authType === "bearer" && (
								<div className="space-y-1">
									<Label htmlFor="notify-token">
										Access Token{initial?.hasSecret ? "（留空保留原凭据）" : ""}
									</Label>
									<Input
										id="notify-token"
										type="password"
										placeholder={initial?.hasSecret ? "留空则保留已有 Token" : "tk_..."}
										value={token}
										onChange={(e) => setToken(e.target.value)}
									/>
								</div>
							)}

							{authType === "basic" && (
								<div className="grid gap-3 sm:grid-cols-2">
									<div className="space-y-1">
										<Label htmlFor="notify-username">用户名</Label>
										<Input
											id="notify-username"
											value={username}
											onChange={(e) => setUsername(e.target.value)}
											required
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="notify-password">
											密码{initial?.hasSecret ? "（留空保留原凭据）" : ""}
										</Label>
										<Input
											id="notify-password"
											type="password"
											placeholder={initial?.hasSecret ? "留空则保留已有密码" : ""}
											value={password}
											onChange={(e) => setPassword(e.target.value)}
										/>
									</div>
								</div>
							)}

							<div className="grid gap-3 sm:grid-cols-2">
								<div className="space-y-1">
									<Label htmlFor="notify-tags">默认标签（逗号分隔）</Label>
									<Input
										id="notify-tags"
										placeholder="vcpdeck, server"
										value={defaultTags}
										onChange={(e) => setDefaultTags(e.target.value)}
									/>
								</div>
								<div className="space-y-1">
									<Label htmlFor="notify-proxy">出站代理（可选）</Label>
									<select
										id="notify-proxy"
										className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
										value={proxyId}
										onChange={(e) => setProxyId(e.target.value)}
									>
										<option value="">直连（不使用代理）</option>
										{proxies.map((p) => (
											<option key={p.id} value={p.id}>
												{p.name} ({p.slug})
											</option>
										))}
									</select>
								</div>
							</div>
						</>
					)}

					<div className="flex flex-wrap items-center gap-4 text-xs">
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={enabled}
								onChange={(e) => setEnabled(e.target.checked)}
							/>
							启用此渠道
						</label>
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={isDefault}
								onChange={(e) => setIsDefault(e.target.checked)}
							/>
							设为默认渠道
						</label>
						{initial?.hasSecret && kind === "ntfy" && (
							<label className="flex items-center gap-2 text-amber-400">
								<input
									type="checkbox"
									checked={clearSecret}
									onChange={(e) => setClearSecret(e.target.checked)}
								/>
								清空已存凭据
							</label>
						)}
					</div>

					{error && (
						<p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
							{error}
						</p>
					)}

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

function SendNotificationDialog({
	channels,
	onClose,
	onSent,
}: {
	channels: NotificationChannelInfo[];
	onClose: () => void;
	onSent: (summary: string) => void;
}) {
	const sdk = useSdk();
	const [channel, setChannel] = useState("");
	const [title, setTitle] = useState("");
	const [body, setBody] = useState("");
	const [level, setLevel] = useState<NotificationLevel>("info");
	const [tags, setTags] = useState("");
	const [clickUrl, setClickUrl] = useState("");
	const [markdown, setMarkdown] = useState(false);
	const [sending, setSending] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setError(null);
		setSending(true);
		try {
			const parsedTags = tags
				.split(",")
				.map((t) => t.trim())
				.filter(Boolean);
			const res = await sdk.notifications.send({
				...(channel ? { channel } : {}),
				...(title.trim() ? { title: title.trim() } : {}),
				body,
				level,
				...(parsedTags.length > 0 ? { tags: parsedTags } : {}),
				...(clickUrl.trim() ? { clickUrl: clickUrl.trim() } : {}),
				...(markdown ? { markdown: true } : {}),
			});
			onSent(
				res.ok
					? `通知已发送至 ${res.channelSlug}（${res.latencyMs}ms）`
					: `通知发送失败（${res.channelSlug}）：${res.errorMessage ?? "未知错误"}`,
			);
		} catch (cause) {
			setError(apiErrorMessage(cause, "发送通知失败"));
		} finally {
			setSending(false);
		}
	}

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-w-md">
				<DialogTitle>手动发送通知</DialogTitle>
				<DialogDescription>
					通过选定渠道（或默认启用渠道）立即发送一条测试或运维通知。
				</DialogDescription>
				<form className="mt-3 space-y-3" onSubmit={submit}>
					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="send-channel">目标渠道</Label>
							<select
								id="send-channel"
								className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
								value={channel}
								onChange={(e) => setChannel(e.target.value)}
							>
								<option value="">默认启用渠道</option>
								{channels
									.filter((c) => c.enabled)
									.map((c) => (
										<option key={c.id} value={c.slug}>
											{c.name} ({c.slug})
										</option>
									))}
							</select>
						</div>
						<div className="space-y-1">
							<Label htmlFor="send-level">消息级别</Label>
							<select
								id="send-level"
								className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
								value={level}
								onChange={(e) => setLevel(e.target.value as NotificationLevel)}
							>
								{NOTIFICATION_LEVELS.map((l) => (
									<option key={l} value={l}>
										{LEVEL_LABEL[l]}
									</option>
								))}
							</select>
						</div>
					</div>

					<div className="space-y-1">
						<Label htmlFor="send-title">标题（可选）</Label>
						<Input
							id="send-title"
							placeholder="通知标题"
							value={title}
							onChange={(e) => setTitle(e.target.value)}
						/>
					</div>

					<div className="space-y-1">
						<Label htmlFor="send-body">正文</Label>
						<textarea
							id="send-body"
							className="flex min-h-[88px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
							placeholder="请输入通知内容…"
							value={body}
							onChange={(e) => setBody(e.target.value)}
							required
						/>
					</div>

					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="send-tags">标签（逗号分隔）</Label>
							<Input
								id="send-tags"
								placeholder="rocket, deploy"
								value={tags}
								onChange={(e) => setTags(e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="send-click">点击跳转 URL（可选）</Label>
							<Input
								id="send-click"
								placeholder="https://..."
								value={clickUrl}
								onChange={(e) => setClickUrl(e.target.value)}
							/>
						</div>
					</div>

					<label className="flex items-center gap-2 text-xs">
						<input
							type="checkbox"
							checked={markdown}
							onChange={(e) => setMarkdown(e.target.checked)}
						/>
						启用 Markdown 渲染
					</label>

					{error && (
						<p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
							{error}
						</p>
					)}

					<div className="flex justify-end gap-2 pt-2">
						<Button type="button" variant="outline" onClick={onClose}>
							取消
						</Button>
						<Button type="submit" disabled={sending}>
							{sending ? "发送中…" : "发送"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
