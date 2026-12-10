import {
	Events,
	type CreateEventSubscriptionInput,
	type DomainEventInfo,
	type EventBusBroadcastPayload,
	type EventDeliveryInfo,
	type EventDeliveryStatus,
	type EventSeverity,
	type EventSubscriptionInfo,
	type EventTargetType,
	type PaginatedResult,
} from "@vcpdeck/shared";
import { Plus, Radio, RefreshCw, RotateCcw, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { io } from "socket.io-client";
import { useSdk } from "@/api/context";
import { useResource } from "@/api/hooks/use-resource";
import { EmptyState, ErrorState, LoadingState } from "@/components/async-state";
import { PageHeading } from "@/components/page-heading";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type TabId = "events" | "subscriptions" | "deliveries";

const SEVERITY_TONE: Record<EventSeverity, "neutral" | "warning" | "danger"> = {
	info: "neutral",
	warn: "warning",
	critical: "danger",
};

const DELIVERY_TONE: Record<
	EventDeliveryStatus,
	"neutral" | "warning" | "success" | "danger"
> = {
	pending: "neutral",
	leased: "warning",
	running: "warning",
	acked: "success",
	failed: "danger",
	dead: "danger",
};

function formatTime(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** 领域事件总线控制台（ADR-0080）：实时事件流、订阅规则管理与投递/死信重放。 */
export function EventBusPage() {
	const sdk = useSdk();
	const [tab, setTab] = useState<TabId>("events");
	const [domainFilter, setDomainFilter] = useState("");
	const [typeFilter, setTypeFilter] = useState("");
	const [severityFilter, setSeverityFilter] = useState<"" | EventSeverity>("");
	const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<
		"" | EventDeliveryStatus
	>("");
	const [liveConnected, setLiveConnected] = useState(false);
	const [liveEvents, setLiveEvents] = useState<DomainEventInfo[]>([]);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	// 快速发事件表单
	const [showEmitForm, setShowEmitForm] = useState(false);
	const [emitDomain, setEmitDomain] = useState("system");
	const [emitType, setEmitType] = useState("manual.ping");
	const [emitSeverity, setEmitSeverity] = useState<EventSeverity>("info");
	const [emitSubject, setEmitSubject] = useState("");
	const [emitPayload, setEmitPayload] = useState("{}");

	// 新建订阅表单
	const [showSubForm, setShowSubForm] = useState(false);
	const [subName, setSubName] = useState("");
	const [subDomain, setSubDomain] = useState("system");
	const [subTopics, setSubTopics] = useState("client.*");
	const [subTargetType, setSubTargetType] =
		useState<EventTargetType>("pull_queue");
	const [subWebhookUrl, setSubWebhookUrl] = useState("");
	const [subWebhookSecret, setSubWebhookSecret] = useState("");
	const [subAgentId, setSubAgentId] = useState("");
	const [subPromptTemplate, setSubPromptTemplate] = useState(
		"处理事件 {{event.domain}}/{{event.type}}: {{event.payloadJson}}",
	);
	const [subCooldown, setSubCooldown] = useState("0");
	const [subConsecutive, setSubConsecutive] = useState("1");
	const [subOrdered, setSubOrdered] = useState(false);

	const loadBundle = useCallback(
		async (signal: AbortSignal) => {
			const [events, subscriptions, deliveries] = await Promise.all([
				sdk.eventBus.listEvents(
					{
						...(domainFilter.trim() ? { domain: domainFilter.trim() } : {}),
						...(typeFilter.trim() ? { type: typeFilter.trim() } : {}),
						...(severityFilter ? { severity: severityFilter } : {}),
						page: 1,
						pageSize: 50,
					},
					signal,
				),
				sdk.eventBus.listSubscriptions(
					{
						...(domainFilter.trim() ? { domain: domainFilter.trim() } : {}),
					},
					signal,
				),
				sdk.eventBus.listDeliveries(
					{
						...(deliveryStatusFilter ? { status: deliveryStatusFilter } : {}),
						page: 1,
						pageSize: 50,
					},
					signal,
				),
			]);
			return {
				events,
				subscriptions,
				deliveries,
			} as {
				events: PaginatedResult<DomainEventInfo>;
				subscriptions: EventSubscriptionInfo[];
				deliveries: PaginatedResult<EventDeliveryInfo>;
			};
		},
		[sdk, domainFilter, typeFilter, severityFilter, deliveryStatusFilter],
	);

	const resource = useResource(loadBundle);

	// 订阅 /app 实时事件推送（测试或无 socket 环境静默降级）
	useEffect(() => {
		if (typeof window === "undefined" || !window.location?.origin) return;
		if (import.meta.env.MODE === "test") return;
		const socket = io("/app", {
			withCredentials: true,
			transports: ["websocket", "polling"],
		});
		const onConnect = () => setLiveConnected(true);
		const onDisconnect = () => setLiveConnected(false);
		const onEvent = (payload: EventBusBroadcastPayload) => {
			if (!payload?.event) return;
			setLiveEvents((prev) => {
				if (prev.some((e) => e.id === payload.event.id)) return prev;
				return [payload.event, ...prev].slice(0, 50);
			});
		};
		socket.on("connect", onConnect);
		socket.on("disconnect", onDisconnect);
		socket.on(Events.EVENTBUS_EVENT, onEvent);
		return () => {
			socket.off("connect", onConnect);
			socket.off("disconnect", onDisconnect);
			socket.off(Events.EVENTBUS_EVENT, onEvent);
			socket.disconnect();
		};
	}, []);

	const mergedEvents = useMemo(() => {
		const base = resource.data?.events.data ?? [];
		const seen = new Set<string>();
		const out: DomainEventInfo[] = [];
		for (const ev of [...liveEvents, ...base]) {
			if (seen.has(ev.id)) continue;
			if (domainFilter.trim() && ev.domain !== domainFilter.trim()) continue;
			if (typeFilter.trim() && !ev.type.includes(typeFilter.trim())) continue;
			if (severityFilter && ev.severity !== severityFilter) continue;
			seen.add(ev.id);
			out.push(ev);
		}
		return out;
	}, [liveEvents, resource.data, domainFilter, typeFilter, severityFilter]);

	const stats = useMemo(() => {
		const subs = resource.data?.subscriptions ?? [];
		const dels = resource.data?.deliveries.data ?? [];
		return {
			eventTotal: resource.data?.events.total ?? 0,
			enabledSubs: subs.filter((s) => s.enabled).length,
			totalSubs: subs.length,
			deadCount: dels.filter((d) => d.status === "dead").length,
		};
	}, [resource.data]);

	async function handleEmitEvent(e: React.FormEvent) {
		e.preventDefault();
		setActionError(null);
		setBusyId("emit");
		try {
			const parsedPayload = emitPayload.trim()
				? (JSON.parse(emitPayload) as Record<string, unknown>)
				: {};
			await sdk.eventBus.publish({
				domain: emitDomain.trim() || "default",
				type: emitType.trim(),
				source: "console-ui",
				severity: emitSeverity,
				subject: emitSubject.trim() || undefined,
				payload: parsedPayload,
			});
			setShowEmitForm(false);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	async function handleCreateSubscription(e: React.FormEvent) {
		e.preventDefault();
		setActionError(null);
		setBusyId("create-sub");
		try {
			const topics = subTopics
				.split(/[,，]/)
				.map((s) => s.trim())
				.filter(Boolean);
			const targetConfig: CreateEventSubscriptionInput["targetConfig"] =
				subTargetType === "webhook"
					? {
							url: subWebhookUrl.trim(),
							...(subWebhookSecret.trim()
								? { secret: subWebhookSecret.trim() }
								: {}),
						}
					: subTargetType === "a2a_agent"
						? {
								agentId: subAgentId.trim(),
								promptTemplate: subPromptTemplate,
							}
						: { leaseSec: 60 };

			await sdk.eventBus.createSubscription({
				name: subName.trim(),
				domain: subDomain.trim() || "default",
				topicPatterns: topics,
				cooldownSec: Number.parseInt(subCooldown, 10) || 0,
				consecutiveHits: Number.parseInt(subConsecutive, 10) || 1,
				orderedBySubject: subOrdered,
				targetType: subTargetType,
				targetConfig,
			});
			setSubName("");
			setShowSubForm(false);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	async function handleToggleSub(sub: EventSubscriptionInfo) {
		setActionError(null);
		setBusyId(sub.id);
		try {
			await sdk.eventBus.updateSubscription(sub.id, { enabled: !sub.enabled });
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	async function handleDeleteSub(sub: EventSubscriptionInfo) {
		setActionError(null);
		setBusyId(sub.id);
		try {
			await sdk.eventBus.deleteSubscription(sub.id);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	async function handleReplayDelivery(deliveryId: string) {
		setActionError(null);
		setBusyId(deliveryId);
		try {
			await sdk.eventBus.replay(deliveryId);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	if (resource.loading && !resource.data) {
		return <LoadingState label="正在加载领域事件总线…" />;
	}
	if (resource.error && !resource.data) {
		const errMsg =
			resource.error instanceof Error
				? resource.error.message
				: String(resource.error);
		return <ErrorState message={errMsg} onRetry={resource.reload} />;
	}

	return (
		<div className="space-y-6">
			<PageHeading
				title="领域事件总线"
				description="按业务区隔离的不可变事件流、规则扇出（A2A / Pull 队列 / Webhook）与死信重放。"
				actions={
					<div className="flex items-center gap-2">
						<StatusChip
							label={liveConnected ? "实时推送在线" : "轮询模式"}
							tone={liveConnected ? "success" : "neutral"}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setShowEmitForm((v) => !v)}
						>
							<Send className="mr-1.5 size-4" />
							发布事件
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => {
								setLiveEvents([]);
								resource.reload();
							}}
						>
							<RefreshCw className="mr-1.5 size-4" />
							刷新
						</Button>
					</div>
				}
			/>

			{actionError && (
				<div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">
					{actionError}
				</div>
			)}

			<div className="grid gap-4 sm:grid-cols-3">
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-xs font-medium text-muted-foreground">
							事件总数
						</CardTitle>
					</CardHeader>
					<CardContent className="text-2xl font-semibold">
						{stats.eventTotal}
					</CardContent>
				</Card>
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-xs font-medium text-muted-foreground">
							活跃订阅规则
						</CardTitle>
					</CardHeader>
					<CardContent className="text-2xl font-semibold">
						{stats.enabledSubs} / {stats.totalSubs}
					</CardContent>
				</Card>
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-xs font-medium text-muted-foreground">
							死信投递（当前页）
						</CardTitle>
					</CardHeader>
					<CardContent className="text-2xl font-semibold">
						{stats.deadCount}
					</CardContent>
				</Card>
			</div>

			{showEmitForm && (
				<Card>
					<CardHeader>
						<CardTitle className="text-base">发布测试事件</CardTitle>
					</CardHeader>
					<CardContent>
						<form onSubmit={handleEmitEvent} className="grid gap-3 sm:grid-cols-2">
							<div className="space-y-1">
								<Label htmlFor="emit-domain">业务区（domain）</Label>
								<Input
									id="emit-domain"
									value={emitDomain}
									onChange={(e) => setEmitDomain(e.target.value)}
									placeholder="system / dev / todo"
								/>
							</div>
							<div className="space-y-1">
								<Label htmlFor="emit-type">主题（type）</Label>
								<Input
									id="emit-type"
									value={emitType}
									onChange={(e) => setEmitType(e.target.value)}
									placeholder="manual.ping"
									required
								/>
							</div>
							<div className="space-y-1">
								<Label htmlFor="emit-severity">级别</Label>
								<select
									id="emit-severity"
									className="h-9 w-full rounded-md border bg-background px-3 text-sm"
									value={emitSeverity}
									onChange={(e) =>
										setEmitSeverity(e.target.value as EventSeverity)
									}
								>
									<option value="info">info</option>
									<option value="warn">warn</option>
									<option value="critical">critical</option>
								</select>
							</div>
							<div className="space-y-1">
								<Label htmlFor="emit-subject">主体（subject，可选）</Label>
								<Input
									id="emit-subject"
									value={emitSubject}
									onChange={(e) => setEmitSubject(e.target.value)}
									placeholder="client:wujie14"
								/>
							</div>
							<div className="space-y-1 sm:col-span-2">
								<Label htmlFor="emit-payload">Payload（JSON）</Label>
								<Input
									id="emit-payload"
									value={emitPayload}
									onChange={(e) => setEmitPayload(e.target.value)}
									placeholder='{"note":"hello"}'
								/>
							</div>
							<div className="flex justify-end gap-2 sm:col-span-2">
								<Button
									type="button"
									variant="ghost"
									onClick={() => setShowEmitForm(false)}
								>
									取消
								</Button>
								<Button type="submit" disabled={busyId === "emit"}>
									确认发布
								</Button>
							</div>
						</form>
					</CardContent>
				</Card>
			)}

			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex gap-2">
					<Button
						type="button"
						size="sm"
						variant={tab === "events" ? "default" : "outline"}
						onClick={() => setTab("events")}
					>
						<Radio className="mr-1.5 size-4" />
						事件流
					</Button>
					<Button
						type="button"
						size="sm"
						variant={tab === "subscriptions" ? "default" : "outline"}
						onClick={() => setTab("subscriptions")}
					>
						订阅规则 ({stats.totalSubs})
					</Button>
					<Button
						type="button"
						size="sm"
						variant={tab === "deliveries" ? "default" : "outline"}
						onClick={() => setTab("deliveries")}
					>
						投递与死信
					</Button>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Input
						aria-label="按业务区筛选"
						placeholder="业务区 domain（如 system）"
						value={domainFilter}
						onChange={(e) => setDomainFilter(e.target.value)}
						className="h-8 w-44"
					/>
					{tab === "events" && (
						<>
							<Input
								aria-label="按主题筛选"
								placeholder="主题 type"
								value={typeFilter}
								onChange={(e) => setTypeFilter(e.target.value)}
								className="h-8 w-40"
							/>
							<select
								aria-label="按级别筛选"
								className="h-8 rounded-md border bg-background px-2 text-xs"
								value={severityFilter}
								onChange={(e) =>
									setSeverityFilter(e.target.value as "" | EventSeverity)
								}
							>
								<option value="">全部级别</option>
								<option value="info">info</option>
								<option value="warn">warn</option>
								<option value="critical">critical</option>
							</select>
						</>
					)}
					{tab === "deliveries" && (
						<select
							aria-label="按投递状态筛选"
							className="h-8 rounded-md border bg-background px-2 text-xs"
							value={deliveryStatusFilter}
							onChange={(e) =>
								setDeliveryStatusFilter(
									e.target.value as "" | EventDeliveryStatus,
								)
							}
						>
							<option value="">全部状态</option>
							<option value="pending">pending</option>
							<option value="leased">leased</option>
							<option value="running">running</option>
							<option value="acked">acked</option>
							<option value="failed">failed</option>
							<option value="dead">dead</option>
						</select>
					)}
					{tab === "subscriptions" && (
						<Button
							type="button"
							size="sm"
							onClick={() => setShowSubForm((v) => !v)}
						>
							<Plus className="mr-1.5 size-4" />
							新建订阅
						</Button>
					)}
				</div>
			</div>

			{tab === "events" && (
				<Card>
					<CardContent className="p-0">
						{mergedEvents.length === 0 ? (
							<div className="p-6">
								<EmptyState
									title="暂无领域事件"
									description="可点击右上角「发布事件」测试事件流与规则扇出。"
								/>
							</div>
						) : (
							<div className="divide-y">
								{mergedEvents.map((ev) => (
									<div key={ev.id} className="space-y-1.5 p-4 text-sm">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex flex-wrap items-center gap-2">
												<StatusChip
													label={ev.severity}
													tone={SEVERITY_TONE[ev.severity]}
												/>
												<span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
													{ev.domain}
												</span>
												<span className="font-mono font-medium">{ev.type}</span>
												{ev.subject && (
													<span className="text-xs text-muted-foreground">
														subject={ev.subject}
													</span>
												)}
											</div>
											<span className="text-xs text-muted-foreground">
												{formatTime(ev.occurredAt)} · {ev.source}
											</span>
										</div>
										<pre className="overflow-x-auto rounded bg-muted/50 p-2 font-mono text-xs">
											{JSON.stringify(ev.payload)}
										</pre>
									</div>
								))}
							</div>
						)}
					</CardContent>
				</Card>
			)}

			{tab === "subscriptions" && (
				<div className="space-y-4">
					{showSubForm && (
						<Card>
							<CardHeader>
								<CardTitle className="text-base">新建订阅规则</CardTitle>
							</CardHeader>
							<CardContent>
								<form
									onSubmit={handleCreateSubscription}
									className="grid gap-3 sm:grid-cols-2"
								>
									<div className="space-y-1">
										<Label htmlFor="sub-name">规则名称</Label>
										<Input
											id="sub-name"
											value={subName}
											onChange={(e) => setSubName(e.target.value)}
											placeholder="ops-offline-queue"
											required
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="sub-domain">业务区（domain）</Label>
										<Input
											id="sub-domain"
											value={subDomain}
											onChange={(e) => setSubDomain(e.target.value)}
											placeholder="system 或 *"
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="sub-topics">主题模式（逗号分隔）</Label>
										<Input
											id="sub-topics"
											value={subTopics}
											onChange={(e) => setSubTopics(e.target.value)}
											placeholder="client.*,client.cpu.**"
											required
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="sub-target-type">目标类型</Label>
										<select
											id="sub-target-type"
											className="h-9 w-full rounded-md border bg-background px-3 text-sm"
											value={subTargetType}
											onChange={(e) =>
												setSubTargetType(e.target.value as EventTargetType)
											}
										>
											<option value="pull_queue">pull_queue（Pull 队列）</option>
											<option value="webhook">webhook（HTTP 推送）</option>
											<option value="a2a_agent">a2a_agent（A2A Agent）</option>
										</select>
									</div>
									{subTargetType === "webhook" && (
										<>
											<div className="space-y-1">
												<Label htmlFor="sub-url">Webhook URL</Label>
												<Input
													id="sub-url"
													value={subWebhookUrl}
													onChange={(e) => setSubWebhookUrl(e.target.value)}
													placeholder="https://example.com/hook"
													required
												/>
											</div>
											<div className="space-y-1">
												<Label htmlFor="sub-secret">HMAC Secret（可选）</Label>
												<Input
													id="sub-secret"
													value={subWebhookSecret}
													onChange={(e) => setSubWebhookSecret(e.target.value)}
												/>
											</div>
										</>
									)}
									{subTargetType === "a2a_agent" && (
										<>
											<div className="space-y-1">
												<Label htmlFor="sub-agent">Agent ID</Label>
												<Input
													id="sub-agent"
													value={subAgentId}
													onChange={(e) => setSubAgentId(e.target.value)}
													required
												/>
											</div>
											<div className="space-y-1 sm:col-span-2">
												<Label htmlFor="sub-prompt">Prompt 模板</Label>
												<Input
													id="sub-prompt"
													value={subPromptTemplate}
													onChange={(e) => setSubPromptTemplate(e.target.value)}
													required
												/>
											</div>
										</>
									)}
									<div className="space-y-1">
										<Label htmlFor="sub-cooldown">冷却秒数（cooldownSec）</Label>
										<Input
											id="sub-cooldown"
											type="number"
											min={0}
											value={subCooldown}
											onChange={(e) => setSubCooldown(e.target.value)}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="sub-consecutive">
											连续命中次数（consecutiveHits）
										</Label>
										<Input
											id="sub-consecutive"
											type="number"
											min={1}
											value={subConsecutive}
											onChange={(e) => setSubConsecutive(e.target.value)}
										/>
									</div>
									<label className="flex items-center gap-2 text-sm sm:col-span-2">
										<input
											type="checkbox"
											checked={subOrdered}
											onChange={(e) => setSubOrdered(e.target.checked)}
										/>
										按主体串行保序（orderedBySubject）
									</label>
									<div className="flex justify-end gap-2 sm:col-span-2">
										<Button
											type="button"
											variant="ghost"
											onClick={() => setShowSubForm(false)}
										>
											取消
										</Button>
										<Button type="submit" disabled={busyId === "create-sub"}>
											创建规则
										</Button>
									</div>
								</form>
							</CardContent>
						</Card>
					)}

					<Card>
						<CardContent className="p-0">
							{(resource.data?.subscriptions ?? []).length === 0 ? (
								<div className="p-6">
									<EmptyState
										title="暂无订阅规则"
										description="创建 A2A / Pull 队列 / Webhook 订阅规则以承接领域事件。"
									/>
								</div>
							) : (
								<div className="divide-y">
									{(resource.data?.subscriptions ?? []).map((sub) => (
										<div
											key={sub.id}
											className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
										>
											<div className="space-y-1">
												<div className="flex flex-wrap items-center gap-2">
													<span className="font-medium">{sub.name}</span>
													<StatusChip
														label={sub.enabled ? "启用" : "停用"}
														tone={sub.enabled ? "success" : "neutral"}
													/>
													<span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
														{sub.domain}
													</span>
													<span className="rounded border px-1.5 py-0.5 font-mono text-xs">
														{sub.targetType}
													</span>
													{sub.orderedBySubject && (
														<span className="text-xs text-muted-foreground">
															按主体保序
														</span>
													)}
												</div>
												<div className="font-mono text-xs text-muted-foreground">
													topics: {sub.topicPatterns.join(", ")} · cooldown=
													{sub.cooldownSec}s · hits={sub.consecutiveHits}x
												</div>
											</div>
											<div className="flex items-center gap-2">
												<Button
													type="button"
													size="sm"
													variant="outline"
													disabled={busyId === sub.id}
													onClick={() => handleToggleSub(sub)}
												>
													{sub.enabled ? "停用" : "启用"}
												</Button>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													aria-label={`删除订阅 ${sub.name}`}
													disabled={busyId === sub.id}
													onClick={() => handleDeleteSub(sub)}
												>
													<Trash2 className="size-4 text-destructive" />
												</Button>
											</div>
										</div>
									))}
								</div>
							)}
						</CardContent>
					</Card>
				</div>
			)}

			{tab === "deliveries" && (
				<Card>
					<CardContent className="p-0">
						{(resource.data?.deliveries.data ?? []).length === 0 ? (
							<div className="p-6">
								<EmptyState
									title="暂无投递记录"
									description="当事件命中订阅规则后，投递状态与重试轨迹会显示在这里。"
								/>
							</div>
						) : (
							<div className="divide-y">
								{(resource.data?.deliveries.data ?? []).map((del) => (
									<div
										key={del.id}
										className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
									>
										<div className="space-y-1">
											<div className="flex flex-wrap items-center gap-2">
												<StatusChip
													label={del.status}
													tone={DELIVERY_TONE[del.status]}
												/>
												<span className="font-medium">
													{del.subscriptionName ?? del.subscriptionId}
												</span>
												<span className="rounded border px-1.5 py-0.5 font-mono text-xs">
													{del.targetType}
												</span>
												<span className="font-mono text-xs text-muted-foreground">
													event={del.eventId} · attempts={del.attempts}
												</span>
											</div>
											{del.lastError && (
												<div className="text-xs text-destructive">
													{del.lastError}
												</div>
											)}
											{del.responseSummary && (
												<div className="text-xs text-muted-foreground">
													{del.responseSummary}
												</div>
											)}
										</div>
										{(del.status === "dead" || del.status === "failed") && (
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={busyId === del.id}
												onClick={() => handleReplayDelivery(del.id)}
											>
												<RotateCcw className="mr-1.5 size-3.5" />
												重放
											</Button>
										)}
									</div>
								))}
							</div>
						)}
					</CardContent>
				</Card>
			)}
		</div>
	);
}
