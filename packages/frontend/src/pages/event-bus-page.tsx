import {
	Events,
	type ClientInfo,
	type CreateEventSubscriptionInput,
	type DomainEventInfo,
	type EventBusBroadcastPayload,
	type EventBusCatalog,
	type EventCatalogTargetType,
	type EventCondition,
	type EventCooldownScope,
	type EventDeliveryInfo,
	type EventDeliveryStatus,
	type EventProbeClientScope,
	type EventProbeConfig,
	type EventQuietHoursMode,
	type EventSeverity,
	type EventSubscriptionInfo,
	type EventTargetType,
	type NotificationChannelInfo,
	type NotificationLevel,
	type NotificationTargetConfig,
	type PaginatedResult,
	type PreviewSubscriptionResult,
} from "@vcpdeck/shared";
import {
	Bell,
	ChevronLeft,
	ChevronRight,
	Eye,
	FolderKanban,
	Pencil,
	Plus,
	Radio,
	RefreshCw,
	RotateCcw,
	Save,
	Send,
	SlidersHorizontal,
	Trash2,
} from "lucide-react";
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

type TabId = "events" | "subscriptions" | "deliveries" | "catalog" | "probes";

const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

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

const DEFAULT_PROBE_CONFIG: EventProbeConfig = {
	enabled: true,
	clientLifecycleEnabled: true,
	cpuHighEnabled: true,
	memHighEnabled: true,
	diskHighEnabled: true,
	cpuThreshold: 85,
	cpuCriticalThreshold: 95,
	memThreshold: 90,
	memCriticalThreshold: 95,
	diskThreshold: 85,
	diskCriticalThreshold: 95,
	diskMinTotalMB: 2048,
	diskIgnoreMounts: ["/boot", "/boot/efi"],
	diskRearmCooldownSec: 3600,
	hysteresisPercent: 3,
	rearmCooldownSec: 300,
	emitRecovered: true,
	clientScope: "all",
	clientIds: [],
	systemRetentionDays: 7,
	defaultRetentionDays: 30,
	updatedAt: "",
};

interface MapTableDraft {
	id: string;
	name: string;
	entries: Array<{ id: string; key: string; value: string }>;
}

const TEMPLATE_CHIPS = [
	{
		label: "MAC->人名",
		snippet: "{{event.payload.mac | lower | map:person}}",
	},
	{
		label: "动作映射",
		snippet: "{{event.type | map:action}}",
	},
	{
		label: "本地时间",
		snippet: "{{event.occurredAt | time}}",
	},
	{
		label: "在线时长",
		snippet: "{{event.payload.onlineDurationSec | duration}}",
	},
	{
		label: "IP地址",
		snippet: "{{event.payload.ip}}",
	},
	{
		label: "主机/主体回退",
		snippet: "{{event.payload.name ?? event.subject}}",
	},
	{
		label: "条件块",
		snippet:
			"{{#if event.payload.onlineDurationSec}}本次在线：{{event.payload.onlineDurationSec | duration}}{{/if}}",
	},
] as const;

interface NotificationPreset {
	id: string;
	label: string;
	name: string;
	domain: string;
	topicPatterns: string;
	cooldownSec: string;
	cooldownScope?: EventCooldownScope;
	settleSec?: string;
	condition?: EventCondition;
	targetConfig: NotificationTargetConfig;
}

const NOTIFICATION_PRESETS: NotificationPreset[] = [
	{
		id: "lan_presence",
		label: "局域网设备上下线（MAC->人名）",
		name: "lan-device-presence",
		domain: "network",
		topicPatterns: "lan.device.*",
		cooldownSec: "300",
		cooldownScope: "subject",
		settleSec: "180",
		condition: {
			"payload.mac": {
				inIgnoreCase: ["aa:bb:cc:dd:ee:01", "aa:bb:cc:dd:ee:02"],
			},
		},
		targetConfig: {
			channel: "",
			level: "info",
			titleTemplate:
				"🏠 {{event.payload.mac | lower | map:person}}{{event.type | map:action}}",
			bodyTemplate:
				'时间：{{event.occurredAt | time}}\nIP：{{event.payload.ip ?? "未知"}}\n{{#if event.payload.onlineDurationSec}}本次在线：{{event.payload.onlineDurationSec | duration}}{{/if}}',
			tags: ["house", "lan"],
			markdown: true,
			skipIfEmptyBody: true,
			pairGuard: true,
			quietHours: {
				enabled: false,
				start: "22:00",
				end: "08:00",
				mode: "once",
				allowTypes: ["lan.device.offline"],
				timezoneOffsetMin: 480,
			},
			maps: {
				person: {
					"aa:bb:cc:dd:ee:01": "张三",
					"aa:bb:cc:dd:ee:02": "李四",
				},
				action: {
					"lan.device.online": "回来了",
					"lan.device.offline": "离开了",
				},
			},
		},
	},
	{
		id: "client_offline",
		label: "客户端离线告警",
		name: "client-offline-alert",
		domain: "system",
		topicPatterns: "client.offline",
		cooldownSec: "300",
		targetConfig: {
			channel: "",
			level: "warn",
			titleTemplate: "⚠️ 节点离线：{{event.payload.name ?? event.subject}}",
			bodyTemplate:
				"主机：{{event.payload.hostname ?? event.payload.clientId}}\n离线时间：{{event.occurredAt | time}}",
			tags: ["warning", "client"],
			markdown: true,
			skipIfEmptyBody: true,
		},
	},
	{
		id: "disk_high",
		label: "磁盘高水位告警",
		name: "disk-high-alert",
		domain: "system",
		topicPatterns: "client.disk.high",
		cooldownSec: "1800",
		targetConfig: {
			channel: "",
			level: "auto",
			titleTemplate:
				"💾 磁盘告警：{{event.payload.name ?? event.subject}} ({{event.payload.mount}})",
			bodyTemplate:
				"挂载点：{{event.payload.mount}}\n使用率：{{event.payload.usedPercent}}%\n时间：{{event.occurredAt | time}}",
			tags: ["floppy_disk", "alert"],
			markdown: true,
			skipIfEmptyBody: true,
		},
	},
];

function mapsToTables(
	maps?: Record<string, Record<string, string>>,
): MapTableDraft[] {
	if (!maps) return [];
	return Object.entries(maps).map(([name, table], idx) => ({
		id: `tbl-${idx}-${name}`,
		name,
		entries: Object.entries(table).map(([key, value], eIdx) => ({
			id: `ent-${idx}-${eIdx}`,
			key,
			value,
		})),
	}));
}

function tablesToMaps(
	tables: MapTableDraft[],
): Record<string, Record<string, string>> | undefined {
	const out: Record<string, Record<string, string>> = {};
	for (const tbl of tables) {
		const tName = tbl.name.trim();
		if (!tName) continue;
		const entries: Record<string, string> = {};
		for (const ent of tbl.entries) {
			const k = ent.key.trim();
			if (!k) continue;
			entries[k] = ent.value;
		}
		if (Object.keys(entries).length > 0) {
			out[tName] = entries;
		}
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

function formatTime(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

interface PaginationBarProps {
	page: number;
	pageSize: number;
	total: number;
	totalPages: number;
	onPageChange: (nextPage: number) => void;
	onPageSizeChange: (nextSize: number) => void;
}

function PaginationBar({
	page,
	pageSize,
	total,
	totalPages,
	onPageChange,
	onPageSizeChange,
}: PaginationBarProps) {
	const safeTotalPages = Math.max(1, totalPages);
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
			<div>
				第 <span className="font-medium text-foreground">{page}</span> /{" "}
				<span className="font-medium text-foreground">{safeTotalPages}</span> 页 ·
				共 <span className="font-medium text-foreground">{total}</span> 条
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<label className="flex items-center gap-1.5">
					<span>每页</span>
					<select
						aria-label="每页条数"
						className="h-7 rounded-md border bg-background px-2 text-xs text-foreground"
						value={pageSize}
						onChange={(e) => onPageSizeChange(Number(e.target.value))}
					>
						{PAGE_SIZE_OPTIONS.map((sz) => (
							<option key={sz} value={sz}>
								{sz} 条
							</option>
						))}
					</select>
				</label>
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="h-7 px-2 text-xs"
					disabled={page <= 1}
					onClick={() => onPageChange(1)}
				>
					首页
				</Button>
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="h-7 px-2 text-xs"
					disabled={page <= 1}
					onClick={() => onPageChange(page - 1)}
				>
					<ChevronLeft className="mr-0.5 size-3.5" />
					上一页
				</Button>
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="h-7 px-2 text-xs"
					disabled={page >= safeTotalPages}
					onClick={() => onPageChange(page + 1)}
				>
					下一页
					<ChevronRight className="ml-0.5 size-3.5" />
				</Button>
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="h-7 px-2 text-xs"
					disabled={page >= safeTotalPages}
					onClick={() => onPageChange(safeTotalPages)}
				>
					末页
				</Button>
			</div>
		</div>
	);
}

/** 领域事件总线控制台（ADR-0080）：实时事件流、订阅规则管理、投递/死信重放与系统探针配置治理。 */
export function EventBusPage() {
	const sdk = useSdk();
	const [tab, setTab] = useState<TabId>("events");
	const [domainFilter, setDomainFilter] = useState("");
	const [typeFilter, setTypeFilter] = useState("");
	const [severityFilter, setSeverityFilter] = useState<"" | EventSeverity>("");
	const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<
		"" | EventDeliveryStatus
	>("");

	// 事件流与投递明细真实分页状态
	const [eventsPage, setEventsPage] = useState(1);
	const [eventsPageSize, setEventsPageSize] = useState<number>(20);
	const [deliveriesPage, setDeliveriesPage] = useState(1);
	const [deliveriesPageSize, setDeliveriesPageSize] = useState<number>(20);

	const [liveConnected, setLiveConnected] = useState(false);
	const [liveEvents, setLiveEvents] = useState<DomainEventInfo[]>([]);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionSuccess, setActionSuccess] = useState<string | null>(null);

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
	const [subCooldownScope, setSubCooldownScope] =
		useState<EventCooldownScope>("dedupeKey");
	const [subSettleSec, setSubSettleSec] = useState("0");
	const [subConsecutive, setSubConsecutive] = useState("1");
	const [subOrdered, setSubOrdered] = useState(false);
	const [subConditionJson, setSubConditionJson] = useState("");
	const [subNotifChannel, setSubNotifChannel] = useState("");
	const [subNotifLevel, setSubNotifLevel] = useState<
		NotificationLevel | "auto"
	>("auto");
	const [subNotifTitle, setSubNotifTitle] = useState("");
	const [subNotifBody, setSubNotifBody] = useState(
		"{{event.domain}}/{{event.type}}: {{event.payloadJson}}",
	);
	const [subNotifTags, setSubNotifTags] = useState("");
	const [subNotifClickUrl, setSubNotifClickUrl] = useState("");
	const [subNotifMarkdown, setSubNotifMarkdown] = useState(true);
	const [subNotifSkipEmpty, setSubNotifSkipEmpty] = useState(true);
	const [subNotifPairGuard, setSubNotifPairGuard] = useState(false);
	const [subQuietEnabled, setSubQuietEnabled] = useState(false);
	const [subQuietStart, setSubQuietStart] = useState("23:00");
	const [subQuietEnd, setSubQuietEnd] = useState("07:30");
	const [subQuietMode, setSubQuietMode] =
		useState<EventQuietHoursMode>("suppress");
	const [subQuietAllowTypes, setSubQuietAllowTypes] = useState("");
	const [subQuietTzOffset, setSubQuietTzOffset] = useState("480");
	const [subNotifMapTables, setSubNotifMapTables] = useState<MapTableDraft[]>(
		[],
	);
	const [subNotifMapsJsonMode, setSubNotifMapsJsonMode] = useState(false);
	const [subNotifMapsJsonText, setSubNotifMapsJsonText] = useState("{}");
	const [previewEventId, setPreviewEventId] = useState("");
	const [previewResult, setPreviewResult] =
		useState<PreviewSubscriptionResult | null>(null);
	const [previewError, setPreviewError] = useState<string | null>(null);
	const [previewBusy, setPreviewBusy] = useState(false);

	// 探针配置表单状态
	const [probeDraft, setProbeDraft] =
		useState<EventProbeConfig>(DEFAULT_PROBE_CONFIG);
	const [clientSearch, setClientSearch] = useState("");
	const [manualClientId, setManualClientId] = useState("");

	// 历史噪点清理表单状态
	const [pruneDomain, setPruneDomain] = useState("system");
	const [pruneType, setPruneType] = useState("client.mem.high");
	const [pruneBeforeDays, setPruneBeforeDays] = useState("0");

	// 目录备注编辑状态
	const [editingAnnotation, setEditingAnnotation] = useState<{
		targetType: EventCatalogTargetType;
		targetKey: string;
		description: string;
		keepEmpty?: boolean;
	} | null>(null);

	// 预登记生产端表单状态
	const [showRegisterSourceForm, setShowRegisterSourceForm] = useState(false);
	const [newSourceKey, setNewSourceKey] = useState("");
	const [newSourceDesc, setNewSourceDesc] = useState("");

	const loadBundle = useCallback(
		async (signal: AbortSignal) => {
			const [
				events,
				subscriptions,
				deliveries,
				probeConfig,
				clients,
				catalog,
				notificationChannelsRes,
			] = await Promise.all([
				sdk.eventBus.listEvents(
					{
						...(domainFilter.trim() ? { domain: domainFilter.trim() } : {}),
						...(typeFilter.trim() ? { type: typeFilter.trim() } : {}),
						...(severityFilter ? { severity: severityFilter } : {}),
						page: eventsPage,
						pageSize: eventsPageSize,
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
						page: deliveriesPage,
						pageSize: deliveriesPageSize,
					},
					signal,
				),
				typeof sdk.eventBus.getProbeConfig === "function"
					? sdk.eventBus.getProbeConfig(signal)
					: Promise.resolve(DEFAULT_PROBE_CONFIG),
				typeof sdk.clients?.list === "function"
					? sdk.clients.list({ status: "all", signal }).catch(() => [])
					: Promise.resolve([] as ClientInfo[]),
				typeof sdk.eventBus.getCatalog === "function"
					? sdk.eventBus.getCatalog(signal)
					: Promise.resolve({
							generatedAt: "",
							domains: [],
							sources: [],
							types: [],
						} as EventBusCatalog),
				typeof sdk.notifications?.listChannels === "function"
					? sdk.notifications
							.listChannels({ page: 1, pageSize: 100 }, signal)
							.catch(() => ({
								items: [] as NotificationChannelInfo[],
								total: 0,
								page: 1,
								pageSize: 100,
							}))
					: Promise.resolve({
							items: [] as NotificationChannelInfo[],
							total: 0,
							page: 1,
							pageSize: 100,
						}),
			]);
			return {
				events,
				subscriptions,
				deliveries,
				probeConfig,
				clients,
				catalog,
				notificationChannels: notificationChannelsRes.items,
			} as {
				events: PaginatedResult<DomainEventInfo>;
				subscriptions: EventSubscriptionInfo[];
				deliveries: PaginatedResult<EventDeliveryInfo>;
				probeConfig: EventProbeConfig;
				clients: ClientInfo[];
				catalog: EventBusCatalog;
				notificationChannels: NotificationChannelInfo[];
			};
		},
		[
			sdk,
			domainFilter,
			typeFilter,
			severityFilter,
			deliveryStatusFilter,
			eventsPage,
			eventsPageSize,
			deliveriesPage,
			deliveriesPageSize,
		],
	);

	const resource = useResource(loadBundle);

	useEffect(() => {
		if (resource.data?.probeConfig) {
			setProbeDraft(resource.data.probeConfig);
		}
	}, [resource.data?.probeConfig]);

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

	const filteredLiveEvents = useMemo(() => {
		return liveEvents.filter((ev) => {
			if (domainFilter.trim() && ev.domain !== domainFilter.trim()) return false;
			if (typeFilter.trim() && !ev.type.includes(typeFilter.trim())) return false;
			if (severityFilter && ev.severity !== severityFilter) return false;
			return true;
		});
	}, [liveEvents, domainFilter, typeFilter, severityFilter]);

	const displayedEvents = useMemo(() => {
		const base = resource.data?.events.data ?? [];
		if (eventsPage !== 1) return base;
		const seen = new Set<string>();
		const out: DomainEventInfo[] = [];
		for (const ev of [...filteredLiveEvents, ...base]) {
			if (seen.has(ev.id)) continue;
			seen.add(ev.id);
			out.push(ev);
		}
		return out.slice(0, eventsPageSize);
	}, [filteredLiveEvents, resource.data, eventsPage, eventsPageSize]);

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

	const filteredClients = useMemo(() => {
		const list = resource.data?.clients ?? [];
		const q = clientSearch.trim().toLowerCase();
		if (!q) return list;
		return list.filter(
			(c) =>
				c.clientId.toLowerCase().includes(q) ||
				(c.name ?? "").toLowerCase().includes(q) ||
				c.hostname.toLowerCase().includes(q),
		);
	}, [resource.data?.clients, clientSearch]);

	const clientDisplayNameById = useMemo(() => {
		const map = new Map<string, string>();
		for (const c of resource.data?.clients ?? []) {
			const label = (c.name && c.name.trim()) || c.hostname;
			if (label) map.set(c.clientId, label);
		}
		return map;
	}, [resource.data?.clients]);

	async function handleEmitEvent(e: React.FormEvent) {
		e.preventDefault();
		setActionError(null);
		setActionSuccess(null);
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
			setEventsPage(1);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	function parseSubCondition(): EventCondition | undefined {
		const raw = subConditionJson.trim();
		if (!raw) return undefined;
		try {
			return JSON.parse(raw) as EventCondition;
		} catch (err) {
			throw new Error(
				`过滤条件 JSON 格式无效: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
	}

	function resolveSubMaps():
		| Record<string, Record<string, string>>
		| undefined {
		if (subNotifMapsJsonMode) {
			const raw = subNotifMapsJsonText.trim();
			if (!raw) return undefined;
			let parsed: unknown;
			try {
				parsed = JSON.parse(raw);
			} catch (err) {
				throw new Error(
					`映射字典 JSON 格式无效: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
			if (
				typeof parsed !== "object" ||
				parsed === null ||
				Array.isArray(parsed)
			) {
				throw new Error("映射字典 JSON 必须是对象");
			}
			const record = parsed as Record<string, Record<string, string>>;
			return Object.keys(record).length > 0 ? record : undefined;
		}
		return tablesToMaps(subNotifMapTables);
	}

	function buildTargetConfig(): CreateEventSubscriptionInput["targetConfig"] {
		if (subTargetType === "webhook") {
			return {
				url: subWebhookUrl.trim(),
				...(subWebhookSecret.trim()
					? { secret: subWebhookSecret.trim() }
					: {}),
			};
		}
		if (subTargetType === "a2a_agent") {
			return {
				agentId: subAgentId.trim(),
				promptTemplate: subPromptTemplate,
			};
		}
		if (subTargetType === "notification") {
			const tags = subNotifTags
				.split(/[,，]/)
				.map((s) => s.trim())
				.filter(Boolean);
			const maps = resolveSubMaps();
			const quietAllowTypes = subQuietAllowTypes
				.split(/[,，]/)
				.map((s) => s.trim())
				.filter(Boolean);
			const parsedTzOffset = Number.parseInt(subQuietTzOffset, 10);
			return {
				...(subNotifChannel.trim() ? { channel: subNotifChannel.trim() } : {}),
				level: subNotifLevel,
				...(subNotifTitle.trim() ? { titleTemplate: subNotifTitle } : {}),
				bodyTemplate: subNotifBody,
				...(tags.length > 0 ? { tags } : {}),
				...(subNotifClickUrl.trim()
					? { clickUrlTemplate: subNotifClickUrl.trim() }
					: {}),
				markdown: subNotifMarkdown,
				skipIfEmptyBody: subNotifSkipEmpty,
				...(subNotifPairGuard ? { pairGuard: true } : {}),
				...(maps ? { maps } : {}),
				...(subQuietEnabled
					? {
							quietHours: {
								enabled: true,
								start: subQuietStart.trim() || "23:00",
								end: subQuietEnd.trim() || "07:30",
								mode: subQuietMode,
								...(quietAllowTypes.length > 0
									? { allowTypes: quietAllowTypes }
									: {}),
								...(Number.isInteger(parsedTzOffset)
									? { timezoneOffsetMin: parsedTzOffset }
									: {}),
							},
						}
					: {}),
			};
		}
		return { leaseSec: 60 };
	}

	function applyNotificationPreset(preset: NotificationPreset) {
		setSubTargetType("notification");
		setSubName(preset.name);
		setSubDomain(preset.domain);
		setSubTopics(preset.topicPatterns);
		setSubCooldown(preset.cooldownSec);
		setSubCooldownScope(preset.cooldownScope ?? "dedupeKey");
		setSubSettleSec(preset.settleSec ?? "0");
		const qh = preset.targetConfig.quietHours;
		setSubQuietEnabled(Boolean(qh?.enabled));
		setSubQuietStart(qh?.start ?? "23:00");
		setSubQuietEnd(qh?.end ?? "07:30");
		setSubQuietMode(qh?.mode ?? "suppress");
		setSubQuietAllowTypes((qh?.allowTypes ?? []).join(", "));
		setSubQuietTzOffset(String(qh?.timezoneOffsetMin ?? 480));
		setSubConditionJson(
			preset.condition ? JSON.stringify(preset.condition, null, 2) : "",
		);
		setSubNotifChannel(preset.targetConfig.channel ?? "");
		setSubNotifLevel(preset.targetConfig.level ?? "auto");
		setSubNotifTitle(preset.targetConfig.titleTemplate ?? "");
		setSubNotifBody(preset.targetConfig.bodyTemplate);
		setSubNotifTags((preset.targetConfig.tags ?? []).join(", "));
		setSubNotifClickUrl(preset.targetConfig.clickUrlTemplate ?? "");
		setSubNotifMarkdown(preset.targetConfig.markdown ?? true);
		setSubNotifSkipEmpty(preset.targetConfig.skipIfEmptyBody ?? true);
		setSubNotifPairGuard(Boolean(preset.targetConfig.pairGuard));
		setSubNotifMapTables(mapsToTables(preset.targetConfig.maps));
		setSubNotifMapsJsonText(
			JSON.stringify(preset.targetConfig.maps ?? {}, null, 2),
		);
		setPreviewResult(null);
		setPreviewError(null);
	}

	async function handlePreviewSubscription() {
		setPreviewError(null);
		setPreviewBusy(true);
		try {
			const topics = subTopics
				.split(/[,，]/)
				.map((s) => s.trim())
				.filter(Boolean);
			const condition = parseSubCondition();
			const targetConfig = buildTargetConfig();
			const domain = subDomain.trim() || "default";
			const fallbackType =
				topics[0]?.replace(/\*\*/g, "online").replace(/\*/g, "online") ||
				"sample.event";
			const samplePayload =
				domain === "network"
					? {
							mac: "AA:BB:CC:DD:EE:01",
							ip: "192.168.1.23",
							onlineDurationSec: 3665,
						}
					: {
							name: "wujie14",
							hostname: "wujie14",
							mount: "/",
							usedPercent: 92,
						};
			const res = await sdk.eventBus.previewSubscription({
				...(previewEventId.trim()
					? { eventId: previewEventId.trim() }
					: {
							sampleEvent: {
								domain,
								type: fallbackType,
								source: "preview-sample",
								severity: "info",
								subject:
									domain === "network" ? "aa:bb:cc:dd:ee:01" : "client:wujie14",
								payload: samplePayload,
							},
						}),
				domain,
				topicPatterns: topics.length > 0 ? topics : ["**"],
				...(condition ? { condition } : {}),
				targetType: subTargetType,
				targetConfig,
			});
			setPreviewResult(res);
		} catch (err) {
			setPreviewError(err instanceof Error ? err.message : String(err));
		} finally {
			setPreviewBusy(false);
		}
	}

	async function handleCreateSubscription(e: React.FormEvent) {
		e.preventDefault();
		setActionError(null);
		setActionSuccess(null);
		setBusyId("create-sub");
		try {
			const topics = subTopics
				.split(/[,，]/)
				.map((s) => s.trim())
				.filter(Boolean);
			const condition = parseSubCondition();
			const targetConfig = buildTargetConfig();
			await sdk.eventBus.createSubscription({
				name: subName.trim(),
				domain: subDomain.trim() || "default",
				topicPatterns: topics,
				...(condition ? { condition } : {}),
				cooldownSec: Number.parseInt(subCooldown, 10) || 0,
				cooldownScope: subCooldownScope,
				consecutiveHits: Number.parseInt(subConsecutive, 10) || 1,
				orderedBySubject: subOrdered,
				settleSec: Number.parseInt(subSettleSec, 10) || 0,
				targetType: subTargetType,
				targetConfig,
			});
			setSubName("");
			setPreviewResult(null);
			setPreviewError(null);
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
		setActionSuccess(null);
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
		setActionSuccess(null);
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
		setActionSuccess(null);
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

	function toggleProbeClientId(clientId: string) {
		setProbeDraft((prev) => {
			const exists = prev.clientIds.includes(clientId);
			return {
				...prev,
				clientIds: exists
					? prev.clientIds.filter((id) => id !== clientId)
					: [...prev.clientIds, clientId],
			};
		});
	}

	function handleAddManualClient() {
		const trimmed = manualClientId.trim();
		if (!trimmed) return;
		setProbeDraft((prev) =>
			prev.clientIds.includes(trimmed)
				? prev
				: { ...prev, clientIds: [...prev.clientIds, trimmed] },
		);
		setManualClientId("");
	}

	async function handleSaveProbeConfig(e: React.FormEvent) {
		e.preventDefault();
		setActionError(null);
		setActionSuccess(null);
		setBusyId("save-probe");
		try {
			const saved = await sdk.eventBus.updateProbeConfig({
				enabled: probeDraft.enabled,
				clientLifecycleEnabled: probeDraft.clientLifecycleEnabled,
				cpuHighEnabled: probeDraft.cpuHighEnabled,
				memHighEnabled: probeDraft.memHighEnabled,
				diskHighEnabled: probeDraft.diskHighEnabled,
				cpuThreshold: Number(probeDraft.cpuThreshold),
				cpuCriticalThreshold: Number(probeDraft.cpuCriticalThreshold),
				memThreshold: Number(probeDraft.memThreshold),
				memCriticalThreshold: Number(probeDraft.memCriticalThreshold),
				diskThreshold: Number(probeDraft.diskThreshold),
				diskCriticalThreshold: Number(probeDraft.diskCriticalThreshold),
				diskMinTotalMB: Number(probeDraft.diskMinTotalMB),
				diskIgnoreMounts: probeDraft.diskIgnoreMounts,
				diskRearmCooldownSec: Number(probeDraft.diskRearmCooldownSec),
				hysteresisPercent: Number(probeDraft.hysteresisPercent),
				rearmCooldownSec: Number(probeDraft.rearmCooldownSec),
				emitRecovered: probeDraft.emitRecovered,
				clientScope: probeDraft.clientScope,
				clientIds: probeDraft.clientIds,
				systemRetentionDays: Number(probeDraft.systemRetentionDays),
				defaultRetentionDays: Number(probeDraft.defaultRetentionDays),
			});
			setProbeDraft(saved);
			setActionSuccess("监控探针配置已保存并立即生效。");
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	async function handlePruneEvents(e: React.FormEvent) {
		e.preventDefault();
		setActionError(null);
		setActionSuccess(null);
		setBusyId("prune-events");
		try {
			const parsedDays = Number.parseInt(pruneBeforeDays, 10);
			const res = await sdk.eventBus.pruneEvents({
				...(pruneDomain.trim() ? { domain: pruneDomain.trim() } : {}),
				...(pruneType.trim() ? { type: pruneType.trim() } : {}),
				...(Number.isInteger(parsedDays) && parsedDays >= 0
					? { beforeDays: parsedDays }
					: {}),
			});
			setLiveEvents([]);
			setEventsPage(1);
			setActionSuccess(`已清理 ${res.deletedCount} 条历史领域事件。`);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	async function handleSaveAnnotation(e: React.FormEvent) {
		e.preventDefault();
		if (!editingAnnotation) return;
		setActionError(null);
		setActionSuccess(null);
		setBusyId(
			`ann:${editingAnnotation.targetType}:${editingAnnotation.targetKey}`,
		);
		try {
			await sdk.eventBus.upsertCatalogAnnotation({
				targetType: editingAnnotation.targetType,
				targetKey: editingAnnotation.targetKey,
				description: editingAnnotation.description,
				...(editingAnnotation.keepEmpty ? { keepEmpty: true } : {}),
			});
			setEditingAnnotation(null);
			setActionSuccess("目录备注已保存。");
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	async function handleRegisterSource(e: React.FormEvent) {
		e.preventDefault();
		const key = newSourceKey.trim();
		if (!key) return;
		setActionError(null);
		setActionSuccess(null);
		setBusyId(`reg-src:${key}`);
		try {
			await sdk.eventBus.upsertCatalogAnnotation({
				targetType: "source",
				targetKey: key,
				description: newSourceDesc.trim(),
				keepEmpty: true,
			});
			setNewSourceKey("");
			setNewSourceDesc("");
			setShowRegisterSourceForm(false);
			setActionSuccess(`已预登记生产端：${key}`);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	async function handleRemoveRegisteredSource(sourceKey: string) {
		setActionError(null);
		setActionSuccess(null);
		setBusyId(`unreg-src:${sourceKey}`);
		try {
			await sdk.eventBus.upsertCatalogAnnotation({
				targetType: "source",
				targetKey: sourceKey,
				description: "",
				keepEmpty: false,
			});
			setActionSuccess(`已移除生产端登记：${sourceKey}`);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	}

	function handleQuickSubscribeDomain(domain: string, suggestedTopic = "**") {
		setSubDomain(domain);
		setSubTopics(suggestedTopic);
		setShowSubForm(true);
		setTab("subscriptions");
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

	const probeCfg = resource.data?.probeConfig ?? DEFAULT_PROBE_CONFIG;
	const eventsPagination = resource.data?.events ?? {
		data: [],
		total: 0,
		page: eventsPage,
		pageSize: eventsPageSize,
		totalPages: 1,
	};
	const deliveriesPagination = resource.data?.deliveries ?? {
		data: [],
		total: 0,
		page: deliveriesPage,
		pageSize: deliveriesPageSize,
		totalPages: 1,
	};

	return (
		<div className="space-y-6">
			<PageHeading
				title="领域事件总线"
				description="按业务区隔离的不可变事件流、规则扇出（A2A / Pull 队列 / Webhook / 消息通知）、系统探针治理与死信重放。"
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

			{actionSuccess && (
				<div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-700 dark:text-emerald-300">
					{actionSuccess}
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
							系统探针状态
						</CardTitle>
					</CardHeader>
					<CardContent className="flex items-center justify-between gap-2 text-base font-semibold">
						<span>
							{probeCfg.enabled
								? probeCfg.clientScope === "all"
									? "全量监控中"
									: probeCfg.clientScope === "whitelist"
										? `白名单 (${probeCfg.clientIds.length} 台)`
										: `黑名单排除 (${probeCfg.clientIds.length} 台)`
								: "已总闸关闭"}
						</span>
						<StatusChip
							label={probeCfg.enabled ? "已启用" : "已停用"}
							tone={probeCfg.enabled ? "success" : "neutral"}
						/>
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
				<div className="flex flex-wrap gap-2">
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
					<Button
						type="button"
						size="sm"
						variant={tab === "catalog" ? "default" : "outline"}
						onClick={() => setTab("catalog")}
					>
						<FolderKanban className="mr-1.5 size-4" />
						目录与生产端 ({resource.data?.catalog.domains.length ?? 0})
					</Button>
					<Button
						type="button"
						size="sm"
						variant={tab === "probes" ? "default" : "outline"}
						onClick={() => setTab("probes")}
					>
						<SlidersHorizontal className="mr-1.5 size-4" />
						监控配置
					</Button>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{tab !== "probes" && tab !== "catalog" && (
						<>
							<select
								aria-label="按业务区快速选择"
								className="h-8 rounded-md border bg-background px-2 text-xs"
								value={
									(resource.data?.catalog.domains ?? []).some(
										(d) => d.domain === domainFilter,
									)
										? domainFilter
										: ""
								}
								onChange={(e) => {
									setDomainFilter(e.target.value);
									setTypeFilter("");
									setEventsPage(1);
									setDeliveriesPage(1);
								}}
							>
								<option value="">全部业务区</option>
								{(resource.data?.catalog.domains ?? []).map((d) => (
									<option key={d.domain} value={d.domain}>
										{d.domain} ({d.eventCount})
									</option>
								))}
							</select>
							<Input
								aria-label="按业务区筛选"
								placeholder="或输入 domain"
								value={domainFilter}
								onChange={(e) => {
									setDomainFilter(e.target.value);
									setEventsPage(1);
									setDeliveriesPage(1);
								}}
								className="h-8 w-36"
							/>
						</>
					)}
					{tab === "events" && (
						<>
							<select
								aria-label="按主题快速选择"
								className="h-8 rounded-md border bg-background px-2 text-xs"
								value={
									(resource.data?.catalog.types ?? []).some(
										(t) =>
											t.type === typeFilter &&
											(!domainFilter.trim() ||
												t.domain === domainFilter.trim()),
									)
										? typeFilter
										: ""
								}
								onChange={(e) => {
									setTypeFilter(e.target.value);
									setEventsPage(1);
								}}
							>
								<option value="">全部主题</option>
								{(resource.data?.catalog.types ?? [])
									.filter(
										(t) =>
											!domainFilter.trim() ||
											t.domain === domainFilter.trim(),
									)
									.map((t) => (
										<option key={`${t.domain}:${t.type}`} value={t.type}>
											{t.type} ({t.eventCount})
										</option>
									))}
							</select>
							<Input
								aria-label="按主题筛选"
								placeholder="或输入 type"
								value={typeFilter}
								onChange={(e) => {
									setTypeFilter(e.target.value);
									setEventsPage(1);
								}}
								className="h-8 w-36"
							/>
							<select
								aria-label="按级别筛选"
								className="h-8 rounded-md border bg-background px-2 text-xs"
								value={severityFilter}
								onChange={(e) => {
									setSeverityFilter(e.target.value as "" | EventSeverity);
									setEventsPage(1);
								}}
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
							onChange={(e) => {
								setDeliveryStatusFilter(
									e.target.value as "" | EventDeliveryStatus,
								);
								setDeliveriesPage(1);
							}}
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
						{eventsPage > 1 && filteredLiveEvents.length > 0 && (
							<div className="flex items-center justify-between border-b bg-muted/40 px-4 py-2 text-xs">
								<span>
									实时收到 {filteredLiveEvents.length} 条新事件（当前正在浏览第{" "}
									{eventsPage} 页）
								</span>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									className="h-auto px-2 py-0.5 text-xs underline"
									onClick={() => {
										setEventsPage(1);
										resource.reload();
									}}
								>
									返回第 1 页查看
								</Button>
							</div>
						)}

						{displayedEvents.length === 0 ? (
							<div className="p-6">
								<EmptyState
									title="暂无领域事件"
									description="可点击右上角「发布事件」测试事件流与规则扇出。"
								/>
							</div>
						) : (
							<>
								<div className="divide-y">
									{displayedEvents.map((ev) => {
										const payloadClientId =
											typeof ev.payload?.clientId === "string"
												? ev.payload.clientId
												: ev.subject?.startsWith("client:")
													? ev.subject.slice("client:".length)
													: null;
										const liveAlias = payloadClientId
											? clientDisplayNameById.get(payloadClientId)
											: undefined;
										const clientLabel =
											liveAlias ??
											(typeof ev.payload?.clientName === "string" &&
											ev.payload.clientName.trim()
												? ev.payload.clientName.trim()
												: typeof ev.payload?.name === "string" &&
													  ev.payload.name.trim()
													? ev.payload.name.trim()
													: null);
										const mountLabel =
											typeof ev.payload?.mount === "string" &&
											ev.payload.mount.trim()
												? ev.payload.mount.trim()
												: null;
										return (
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
														<span className="font-mono font-medium">
															{ev.type}
														</span>
														{clientLabel && (
															<span className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
																{clientLabel}
															</span>
														)}
														{mountLabel && (
															<span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-xs font-medium text-amber-700 dark:text-amber-300">
																{mountLabel}
															</span>
														)}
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
										);
									})}
								</div>
								<PaginationBar
									page={eventsPage}
									pageSize={eventsPageSize}
									total={eventsPagination.total}
									totalPages={eventsPagination.totalPages}
									onPageChange={(next) => setEventsPage(next)}
									onPageSizeChange={(nextSize) => {
										setEventsPageSize(nextSize);
										setEventsPage(1);
									}}
								/>
							</>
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
									<div className="space-y-1.5 sm:col-span-2">
										<div className="text-xs font-medium text-muted-foreground">
											通知场景一键预设
										</div>
										<div className="flex flex-wrap gap-2">
											{NOTIFICATION_PRESETS.map((preset) => (
												<Button
													key={preset.id}
													type="button"
													size="sm"
													variant="outline"
													className="h-7 px-2.5 text-xs"
													onClick={() => applyNotificationPreset(preset)}
												>
													<Bell className="mr-1 size-3" />
													{preset.label}
												</Button>
											))}
										</div>
									</div>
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
											<option value="notification">
												notification（消息通知）
											</option>
										</select>
									</div>
									<div className="space-y-1 sm:col-span-2">
										<Label htmlFor="sub-condition">
											过滤条件（condition JSON，可选，支持 inIgnoreCase 等操作符）
										</Label>
										<textarea
											id="sub-condition"
											rows={3}
											className="w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
											value={subConditionJson}
											onChange={(e) => setSubConditionJson(e.target.value)}
											placeholder='{"payload.mac":{"inIgnoreCase":["aa:bb:cc:dd:ee:01"]}}'
										/>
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
									{subTargetType === "notification" && (
										<div className="space-y-3 rounded-lg border bg-muted/20 p-3 sm:col-span-2">
											<div className="grid gap-3 sm:grid-cols-2">
												<div className="space-y-1">
													<Label htmlFor="sub-notif-channel">
														通知通道（channel，留空走默认通道）
													</Label>
													<select
														id="sub-notif-channel"
														className="h-9 w-full rounded-md border bg-background px-3 text-sm"
														value={subNotifChannel}
														onChange={(e) => setSubNotifChannel(e.target.value)}
													>
														<option value="">默认通道（auto）</option>
														{(resource.data?.notificationChannels ?? []).map(
															(ch) => (
																<option key={ch.id} value={ch.slug}>
																	{ch.name} ({ch.slug}
																	{ch.isDefault ? " · 默认" : ""})
																</option>
															),
														)}
													</select>
												</div>
												<div className="space-y-1">
													<Label htmlFor="sub-notif-level">通知级别（level）</Label>
													<select
														id="sub-notif-level"
														className="h-9 w-full rounded-md border bg-background px-3 text-sm"
														value={subNotifLevel}
														onChange={(e) =>
															setSubNotifLevel(
																e.target.value as NotificationLevel | "auto",
															)
														}
													>
														<option value="auto">
															auto（按事件 severity 自动映射）
														</option>
														<option value="info">info</option>
														<option value="warn">warn</option>
														<option value="error">error</option>
														<option value="urgent">urgent</option>
													</select>
												</div>
												<div className="space-y-1 sm:col-span-2">
													<Label htmlFor="sub-notif-title">
														标题模板（titleTemplate，可选）
													</Label>
													<Input
														id="sub-notif-title"
														value={subNotifTitle}
														onChange={(e) => setSubNotifTitle(e.target.value)}
														placeholder="🏠 {{event.payload.mac | lower | map:person}}{{event.type | map:action}}"
													/>
												</div>
												<div className="space-y-1.5 sm:col-span-2">
													<Label htmlFor="sub-notif-body">
														正文模板（bodyTemplate）
													</Label>
													<textarea
														id="sub-notif-body"
														rows={3}
														className="w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
														value={subNotifBody}
														onChange={(e) => setSubNotifBody(e.target.value)}
														required
													/>
													<div className="flex flex-wrap items-center gap-1.5">
														<span className="text-[11px] text-muted-foreground">
															插入模板片段:
														</span>
														{TEMPLATE_CHIPS.map((chip) => (
															<Button
																key={chip.label}
																type="button"
																size="sm"
																variant="outline"
																className="h-6 px-2 text-[11px]"
																onClick={() =>
																	setSubNotifBody((prev) =>
																		prev ? `${prev}${chip.snippet}` : chip.snippet,
																	)
																}
															>
																{chip.label}
															</Button>
														))}
													</div>
												</div>
												<div className="space-y-1">
													<Label htmlFor="sub-notif-tags">
														标签（tags，逗号分隔，可选）
													</Label>
													<Input
														id="sub-notif-tags"
														value={subNotifTags}
														onChange={(e) => setSubNotifTags(e.target.value)}
														placeholder="house, lan"
													/>
												</div>
												<div className="space-y-1">
													<Label htmlFor="sub-notif-click-url">
														点击跳转 URL 模板（可选）
													</Label>
													<Input
														id="sub-notif-click-url"
														value={subNotifClickUrl}
														onChange={(e) => setSubNotifClickUrl(e.target.value)}
														placeholder="https://example.com/events/{{event.id}}"
													/>
												</div>
												<div className="flex flex-wrap items-center gap-4 sm:col-span-2">
													<label className="flex items-center gap-2 text-xs">
														<input
															type="checkbox"
															checked={subNotifMarkdown}
															onChange={(e) =>
																setSubNotifMarkdown(e.target.checked)
															}
														/>
														启用 Markdown（markdown）
													</label>
													<label className="flex items-center gap-2 text-xs">
														<input
															type="checkbox"
															checked={subNotifSkipEmpty}
															onChange={(e) =>
																setSubNotifSkipEmpty(e.target.checked)
															}
														/>
														正文为空时跳过发送（skipIfEmptyBody）
													</label>
													<label className="flex items-center gap-2 text-xs">
														<input
															id="sub-notif-pair-guard"
															type="checkbox"
															checked={subNotifPairGuard}
															onChange={(e) =>
																setSubNotifPairGuard(e.target.checked)
															}
														/>
														成对守卫（pairGuard，未推离线则跳过上线）
													</label>
												</div>
												<div className="space-y-2 rounded-md border bg-background/60 p-2.5 sm:col-span-2">
													<label className="flex items-center gap-2 text-xs font-medium">
														<input
															id="sub-quiet-enabled"
															type="checkbox"
															checked={subQuietEnabled}
															onChange={(e) =>
																setSubQuietEnabled(e.target.checked)
															}
														/>
														启用夜间静默时段（quietHours）
													</label>
													{subQuietEnabled && (
														<div className="grid gap-2 sm:grid-cols-3">
															<div className="space-y-1">
																<Label htmlFor="sub-quiet-start">开始时间</Label>
																<Input
																	id="sub-quiet-start"
																	value={subQuietStart}
																	onChange={(e) =>
																		setSubQuietStart(e.target.value)
																	}
																	placeholder="23:00"
																/>
															</div>
															<div className="space-y-1">
																<Label htmlFor="sub-quiet-end">结束时间</Label>
																<Input
																	id="sub-quiet-end"
																	value={subQuietEnd}
																	onChange={(e) =>
																		setSubQuietEnd(e.target.value)
																	}
																	placeholder="07:30"
																/>
															</div>
															<div className="space-y-1">
																<Label htmlFor="sub-quiet-mode">静默模式</Label>
																<select
																	id="sub-quiet-mode"
																	className="h-9 w-full rounded-md border bg-background px-2 text-xs"
																	value={subQuietMode}
																	onChange={(e) =>
																		setSubQuietMode(
																			e.target.value as EventQuietHoursMode,
																		)
																	}
																>
																	<option value="suppress">
																		suppress（直接静默不推送）
																	</option>
																	<option value="silent">
																		silent（降级 min 级别推送）
																	</option>
																	<option value="once">
																		once（窗口内仅推 1 次）
																	</option>
																</select>
															</div>
															<div className="space-y-1 sm:col-span-2">
																<Label htmlFor="sub-quiet-allow-types">
																	白名单主题（allowTypes，逗号分隔，可选）
																</Label>
																<Input
																	id="sub-quiet-allow-types"
																	value={subQuietAllowTypes}
																	onChange={(e) =>
																		setSubQuietAllowTypes(e.target.value)
																	}
																	placeholder="lan.device.online"
																/>
															</div>
															<div className="space-y-1">
																<Label htmlFor="sub-quiet-tz-offset">
																	时区偏移（分钟，480=UTC+8）
																</Label>
																<Input
																	id="sub-quiet-tz-offset"
																	type="number"
																	min={-720}
																	max={840}
																	value={subQuietTzOffset}
																	onChange={(e) =>
																		setSubQuietTzOffset(e.target.value)
																	}
																/>
															</div>
														</div>
													)}
												</div>
											</div>

											<div className="space-y-2 border-t pt-3">
												<div className="flex flex-wrap items-center justify-between gap-2">
													<span className="text-xs font-medium">
														映射字典（maps，用于 map:&lt;table&gt; 管道翻译）
													</span>
													<div className="flex items-center gap-2">
														{!subNotifMapsJsonMode && (
															<Button
																type="button"
																size="sm"
																variant="outline"
																className="h-7 px-2 text-xs"
																onClick={() =>
																	setSubNotifMapTables((prev) => [
																		...prev,
																		{
																			id: `tbl-${Date.now()}`,
																			name: "",
																			entries: [
																				{
																					id: `ent-${Date.now()}`,
																					key: "",
																					value: "",
																				},
																			],
																		},
																	])
																}
															>
																<Plus className="mr-1 size-3" />
																新增字典表
															</Button>
														)}
														<Button
															type="button"
															size="sm"
															variant="ghost"
															className="h-7 px-2 text-xs"
															onClick={() => {
																if (!subNotifMapsJsonMode) {
																	setSubNotifMapsJsonText(
																		JSON.stringify(
																			tablesToMaps(subNotifMapTables) ?? {},
																			null,
																			2,
																		),
																	);
																	setSubNotifMapsJsonMode(true);
																} else {
																	try {
																		const parsed = JSON.parse(
																			subNotifMapsJsonText.trim() || "{}",
																		) as Record<
																			string,
																			Record<string, string>
																		>;
																		setSubNotifMapTables(mapsToTables(parsed));
																		setSubNotifMapsJsonMode(false);
																	} catch (err) {
																		setPreviewError(
																			`映射字典 JSON 无效: ${err instanceof Error ? err.message : String(err)}`,
																		);
																	}
																}
															}}
														>
															{subNotifMapsJsonMode ? "切换可视化编辑" : "切换 JSON 模式"}
														</Button>
													</div>
												</div>
												{subNotifMapsJsonMode ? (
													<textarea
														aria-label="maps JSON 编辑器"
														rows={4}
														className="w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
														value={subNotifMapsJsonText}
														onChange={(e) =>
															setSubNotifMapsJsonText(e.target.value)
														}
													/>
												) : subNotifMapTables.length === 0 ? (
													<div className="text-xs text-muted-foreground">
														暂无字典表，可点击「新增字典表」或使用上方预设。
													</div>
												) : (
													<div className="space-y-2">
														{subNotifMapTables.map((tbl, tIdx) => (
															<div
																key={tbl.id}
																className="space-y-2 rounded border bg-background p-2.5"
															>
																<div className="flex items-center gap-2">
																	<Input
																		aria-label={`字典表名 ${tIdx + 1}`}
																		placeholder="表名，如 person / action"
																		value={tbl.name}
																		onChange={(e) =>
																			setSubNotifMapTables((prev) =>
																				prev.map((item) =>
																					item.id === tbl.id
																						? { ...item, name: e.target.value }
																						: item,
																				),
																			)
																		}
																		className="h-7 w-48 font-mono text-xs"
																	/>
																	<Button
																		type="button"
																		size="sm"
																		variant="outline"
																		className="h-7 px-2 text-xs"
																		onClick={() =>
																			setSubNotifMapTables((prev) =>
																				prev.map((item) =>
																					item.id === tbl.id
																						? {
																								...item,
																								entries: [
																									...item.entries,
																									{
																										id: `ent-${Date.now()}-${item.entries.length}`,
																										key: "",
																										value: "",
																									},
																								],
																							}
																						: item,
																				),
																			)
																		}
																	>
																		+ 条目
																	</Button>
																	<Button
																		type="button"
																		size="sm"
																		variant="ghost"
																		className="h-7 px-2 text-xs text-destructive"
																		onClick={() =>
																			setSubNotifMapTables((prev) =>
																				prev.filter(
																					(item) => item.id !== tbl.id,
																				),
																			)
																		}
																	>
																		删除表
																	</Button>
																</div>
																<div className="space-y-1.5">
																	{tbl.entries.map((ent) => (
																		<div
																			key={ent.id}
																			className="flex items-center gap-2"
																		>
																			<Input
																				placeholder="key (如 aa:bb:cc:dd:ee:01)"
																				value={ent.key}
																				onChange={(e) =>
																					setSubNotifMapTables((prev) =>
																						prev.map((item) =>
																							item.id === tbl.id
																								? {
																										...item,
																										entries: item.entries.map(
																											(x) =>
																												x.id === ent.id
																													? {
																															...x,
																															key: e.target.value,
																														}
																													: x,
																										),
																									}
																								: item,
																						),
																					)
																				}
																				className="h-7 flex-1 font-mono text-xs"
																			/>
																			<span className="text-xs text-muted-foreground">
																				-&gt;
																			</span>
																			<Input
																				placeholder="value (如 张三)"
																				value={ent.value}
																				onChange={(e) =>
																					setSubNotifMapTables((prev) =>
																						prev.map((item) =>
																							item.id === tbl.id
																								? {
																										...item,
																										entries: item.entries.map(
																											(x) =>
																												x.id === ent.id
																													? {
																															...x,
																															value: e.target.value,
																														}
																													: x,
																										),
																									}
																								: item,
																						),
																					)
																				}
																				className="h-7 flex-1 text-xs"
																			/>
																			<Button
																				type="button"
																				size="sm"
																				variant="ghost"
																				className="h-7 px-2 text-xs"
																				onClick={() =>
																					setSubNotifMapTables((prev) =>
																						prev.map((item) =>
																							item.id === tbl.id
																								? {
																										...item,
																										entries:
																											item.entries.filter(
																												(x) => x.id !== ent.id,
																											),
																									}
																								: item,
																						),
																					)
																				}
																			>
																				删
																			</Button>
																		</div>
																	))}
																</div>
															</div>
														))}
													</div>
												)}
											</div>

											<div className="space-y-2 border-t pt-3">
												<div className="flex flex-wrap items-center justify-between gap-2">
													<span className="text-xs font-medium">
														Dry-Run 试运行预览（不入库、不实际发送）
													</span>
													<div className="flex flex-wrap items-center gap-2">
														<select
															aria-label="选择预览事件"
															className="h-7 rounded-md border bg-background px-2 text-xs"
															value={previewEventId}
															onChange={(e) => setPreviewEventId(e.target.value)}
														>
															<option value="">自动构造示例事件</option>
															{(resource.data?.events.data ?? []).map((ev) => (
																<option key={ev.id} value={ev.id}>
																	{ev.domain}/{ev.type} ({ev.subject ?? ev.id})
																</option>
															))}
														</select>
														<Button
															type="button"
															size="sm"
															variant="outline"
															className="h-7 px-2.5 text-xs"
															disabled={previewBusy}
															onClick={handlePreviewSubscription}
														>
															<Eye className="mr-1 size-3.5" />
															{previewBusy ? "预览中…" : "试运行预览"}
														</Button>
													</div>
												</div>
												{previewError && (
													<div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
														{previewError}
													</div>
												)}
												{previewResult && (
													<div className="space-y-2 rounded border bg-background p-3 text-xs">
														<div className="flex flex-wrap items-center gap-2">
															<StatusChip
																label={
																	previewResult.matched ? "规则命中" : "未命中"
																}
																tone={
																	previewResult.matched ? "success" : "warning"
																}
															/>
															<span>
																domain={String(previewResult.domainMatched)}
															</span>
															<span>
																topic={String(previewResult.topicMatched)}
															</span>
															<span>
																condition=
																{String(previewResult.conditionMatched)}
															</span>
														</div>
														{previewResult.renderedNotification && (
															<div className="space-y-1 rounded border bg-muted/30 p-2.5">
																<div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
																	<span>
																		level:{" "}
																		{previewResult.renderedNotification.level}
																	</span>
																	{previewResult.renderedNotification.channel && (
																		<span>
																			channel:{" "}
																			{
																				previewResult.renderedNotification
																					.channel
																			}
																		</span>
																	)}
																	{previewResult.renderedNotification.tags &&
																		previewResult.renderedNotification.tags
																			.length > 0 && (
																			<span>
																				tags:{" "}
																				{previewResult.renderedNotification.tags.join(
																					", ",
																				)}
																			</span>
																		)}
																	{previewResult.renderedNotification
																		.skipped && (
																		<span className="text-amber-600">
																			已触发空正文跳过
																		</span>
																	)}
																	{previewResult.renderedNotification
																		.quietHoursApplied && (
																		<span className="text-amber-600">
																			夜间静默：
																			{previewResult.renderedNotification
																				.quietHoursApplied === "suppressed"
																				? "已静默抑制"
																				: "已降级无声通知"}
																		</span>
																	)}
																</div>
																{previewResult.renderedNotification.title && (
																	<div className="font-semibold">
																		{previewResult.renderedNotification.title}
																	</div>
																)}
																<pre className="whitespace-pre-wrap font-sans text-xs">
																	{previewResult.renderedNotification.body}
																</pre>
															</div>
														)}
													</div>
												)}
											</div>
										</div>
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
										<Label htmlFor="sub-cooldown-scope">
											冷却作用域（cooldownScope）
										</Label>
										<select
											id="sub-cooldown-scope"
											className="h-9 w-full rounded-md border bg-background px-3 text-sm"
											value={subCooldownScope}
											onChange={(e) =>
												setSubCooldownScope(e.target.value as EventCooldownScope)
											}
										>
											<option value="dedupeKey">dedupeKey（按事件去重键）</option>
											<option value="subject">
												subject（同主体防抖，抑制上下线对偶抖动）
											</option>
											<option value="subscription">
												subscription（整条订阅全局冷却）
											</option>
										</select>
									</div>
									<div className="space-y-1">
										<Label htmlFor="sub-settle-sec">
											瞬断静默窗口（settleSec，秒）
										</Label>
										<Input
											id="sub-settle-sec"
											type="number"
											min={0}
											max={3600}
											value={subSettleSec}
											onChange={(e) => setSubSettleSec(e.target.value)}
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
										description="创建 A2A / Pull 队列 / Webhook / 消息通知订阅规则以承接领域事件。"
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
													{sub.targetType === "notification" && (
														<span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-xs text-primary">
															{((sub.targetConfig as NotificationTargetConfig)
																?.channel || "default") +
																" · " +
																((sub.targetConfig as NotificationTargetConfig)
																	?.level ?? "auto")}
															{(sub.targetConfig as NotificationTargetConfig)
																?.quietHours?.enabled
																? ` · quiet=${(sub.targetConfig as NotificationTargetConfig).quietHours?.start}-${(sub.targetConfig as NotificationTargetConfig).quietHours?.end}(${(sub.targetConfig as NotificationTargetConfig).quietHours?.mode})`
																: ""}
															{(sub.targetConfig as NotificationTargetConfig)
																?.pairGuard
																? " · pairGuard"
																: ""}
														</span>
													)}
													{sub.orderedBySubject && (
														<span className="text-xs text-muted-foreground">
															按主体保序
														</span>
													)}
												</div>
												<div className="font-mono text-xs text-muted-foreground">
													topics: {sub.topicPatterns.join(", ")} · cooldown=
													{sub.cooldownSec}s({sub.cooldownScope ?? "dedupeKey"})
													{sub.settleSec > 0 ? ` · settle=${sub.settleSec}s` : ""}
													{" "}
													· hits={sub.consecutiveHits}x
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
							<>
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
								<PaginationBar
									page={deliveriesPage}
									pageSize={deliveriesPageSize}
									total={deliveriesPagination.total}
									totalPages={deliveriesPagination.totalPages}
									onPageChange={(next) => setDeliveriesPage(next)}
									onPageSizeChange={(nextSize) => {
										setDeliveriesPageSize(nextSize);
										setDeliveriesPage(1);
									}}
								/>
							</>
						)}
					</CardContent>
				</Card>
			)}

			{tab === "catalog" && (
				<div className="space-y-4">
					{editingAnnotation && (
						<Card>
							<CardHeader>
								<CardTitle className="text-base">
									编辑目录备注 · {editingAnnotation.targetType}:
									{editingAnnotation.targetKey}
								</CardTitle>
							</CardHeader>
							<CardContent>
								<form
									onSubmit={handleSaveAnnotation}
									className="flex flex-wrap items-center gap-2"
								>
									<Input
										aria-label="目录备注内容"
										value={editingAnnotation.description}
										onChange={(e) =>
											setEditingAnnotation((prev) =>
												prev ? { ...prev, description: e.target.value } : null,
											)
										}
										placeholder="输入用途说明（留空保存即清除备注）"
										className="min-w-64 flex-1"
									/>
									<Button
										type="submit"
										size="sm"
										disabled={busyId?.startsWith("ann:")}
									>
										<Save className="mr-1.5 size-3.5" />
										保存备注
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => setEditingAnnotation(null)}
									>
										取消
									</Button>
								</form>
							</CardContent>
						</Card>
					)}

					<Card>
						<CardHeader>
							<CardTitle className="text-base">
								业务区目录（Domains · 共{" "}
								{resource.data?.catalog.domains.length ?? 0} 个）
							</CardTitle>
						</CardHeader>
						<CardContent>
							{(resource.data?.catalog.domains ?? []).length === 0 ? (
								<EmptyState
									title="暂无业务区数据"
									description="发布任意事件后将自动汇总业务区维度。"
								/>
							) : (
								<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
									{(resource.data?.catalog.domains ?? []).map((dom) => (
										<div
											key={dom.domain}
											className="flex flex-col justify-between gap-3 rounded-lg border p-4 text-sm"
										>
											<div className="space-y-1.5">
												<div className="flex items-center justify-between gap-2">
													<span className="font-mono text-base font-semibold">
														{dom.domain}
													</span>
													<StatusChip
														label={`${dom.eventCount} 条事件`}
														tone="neutral"
													/>
												</div>
												<div className="text-xs text-muted-foreground">
													{dom.description || "暂无备注说明"}
												</div>
												<div className="text-xs text-muted-foreground">
													订阅：{dom.enabledSubscriptionCount}/
													{dom.subscriptionCount} · 主题：{dom.typeCount} 种 ·
													生产端：{dom.sourceCount} 个
												</div>
												{dom.types.length > 0 && (
													<div className="flex flex-wrap gap-1 pt-1">
														{dom.types.slice(0, 6).map((tp) => (
															<button
																key={tp}
																type="button"
																onClick={() => {
																	setDomainFilter(dom.domain);
																	setTypeFilter(tp);
																	setEventsPage(1);
																	setTab("events");
																}}
																className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] hover:bg-muted/80"
															>
																{tp}
															</button>
														))}
													</div>
												)}
											</div>
											<div className="flex flex-wrap items-center gap-2 border-t pt-2.5">
												<Button
													type="button"
													size="sm"
													variant="outline"
													className="h-7 px-2 text-xs"
													onClick={() => {
														setDomainFilter(dom.domain);
														setTypeFilter("");
														setEventsPage(1);
														setTab("events");
													}}
												>
													查看事件流
												</Button>
												<Button
													type="button"
													size="sm"
													variant="outline"
													className="h-7 px-2 text-xs"
													onClick={() => handleQuickSubscribeDomain(dom.domain)}
												>
													<Plus className="mr-1 size-3" />
													建订阅
												</Button>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													className="h-7 px-2 text-xs"
													onClick={() =>
														setEditingAnnotation({
															targetType: "domain",
															targetKey: dom.domain,
															description: dom.description ?? "",
														})
													}
												>
													<Pencil className="mr-1 size-3" />
													备注
												</Button>
											</div>
										</div>
									))}
								</div>
							)}
						</CardContent>
					</Card>

					<Card>
						<CardHeader className="flex flex-row items-center justify-between gap-2">
							<CardTitle className="text-base">
								事件生产端台账（Sources · 共{" "}
								{resource.data?.catalog.sources.length ?? 0} 个）
							</CardTitle>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => setShowRegisterSourceForm((v) => !v)}
							>
								<Plus className="mr-1.5 size-4" />
								登记生产端
							</Button>
						</CardHeader>
						{showRegisterSourceForm && (
							<CardContent className="border-t pt-4">
								<form
									onSubmit={handleRegisterSource}
									className="grid gap-3 sm:grid-cols-3"
								>
									<div className="space-y-1">
										<Label htmlFor="reg-source-key">生产端标识（source）</Label>
										<Input
											id="reg-source-key"
											value={newSourceKey}
											onChange={(e) => setNewSourceKey(e.target.value)}
											placeholder="如 istoreos:lan-monitor"
											required
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="reg-source-desc">用途备注（可选）</Label>
										<Input
											id="reg-source-desc"
											value={newSourceDesc}
											onChange={(e) => setNewSourceDesc(e.target.value)}
											placeholder="iStoreOS 路由器局域网设备上线探测"
										/>
									</div>
									<div className="flex items-end gap-2">
										<Button
											type="submit"
											size="sm"
											disabled={busyId?.startsWith("reg-src:")}
										>
											确认登记
										</Button>
										<Button
											type="button"
											size="sm"
											variant="ghost"
											onClick={() => setShowRegisterSourceForm(false)}
										>
											取消
										</Button>
									</div>
								</form>
							</CardContent>
						)}
						<CardContent className="p-0">
							{(resource.data?.catalog.sources ?? []).length === 0 ? (
								<div className="p-6">
									<EmptyState
										title="暂无生产端记录"
										description="内置探针与外部采集脚本上报后将自动出现在此台账。"
									/>
								</div>
							) : (
								<div className="divide-y">
									{(resource.data?.catalog.sources ?? []).map((src) => (
										<div
											key={src.source}
											className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
										>
											<div className="space-y-1">
												<div className="flex flex-wrap items-center gap-2">
													<span className="font-mono font-semibold">
														{src.source}
													</span>
													{src.builtin && (
														<StatusChip label="内建探针" tone="neutral" />
													)}
													{src.registered && (
														<StatusChip label="已登记" tone="success" />
													)}
													{src.eventCount === 0 && (
														<StatusChip label="待上报" tone="warning" />
													)}
													<StatusChip
														label={`总计 ${src.eventCount}`}
														tone="neutral"
													/>
													<StatusChip
														label={`近24h ${src.recent24hCount}`}
														tone={src.recent24hCount > 0 ? "success" : "neutral"}
													/>
													{src.domains.map((d) => (
														<span
															key={d}
															className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
														>
															{d}
														</span>
													))}
												</div>
												<div className="text-xs text-muted-foreground">
													{src.description || "暂无说明"} · 主发主题：
													{src.types.join(", ") || "-"}
												</div>
											</div>
											<div className="flex items-center gap-2">
												{src.lastEventAt && (
													<span className="text-xs text-muted-foreground">
														最近活跃：{formatTime(src.lastEventAt)}
													</span>
												)}
												<Button
													type="button"
													size="sm"
													variant="ghost"
													className="h-7 px-2 text-xs"
													onClick={() =>
														setEditingAnnotation({
															targetType: "source",
															targetKey: src.source,
															description: src.description ?? "",
															keepEmpty: src.registered,
														})
													}
												>
													<Pencil className="mr-1 size-3" />
													备注
												</Button>
												{src.registered && (
													<Button
														type="button"
														size="sm"
														variant="ghost"
														aria-label={`移除登记 ${src.source}`}
														className="h-7 px-2 text-xs text-destructive"
														disabled={busyId === `unreg-src:${src.source}`}
														onClick={() =>
															handleRemoveRegisteredSource(src.source)
														}
													>
														<Trash2 className="size-3.5" />
													</Button>
												)}
											</div>
										</div>
									))}
								</div>
							)}
						</CardContent>
					</Card>
				</div>
			)}

			{tab === "probes" && (
				<div className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle className="text-base">
								内置系统探针与按机监控策略
							</CardTitle>
						</CardHeader>
						<CardContent>
							<form onSubmit={handleSaveProbeConfig} className="space-y-5">
								<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
									<label className="flex items-center gap-2 rounded-md border p-3 text-sm font-medium">
										<input
											type="checkbox"
											checked={probeDraft.enabled}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													enabled: e.target.checked,
												}))
											}
										/>
										启用内置系统探针（总开关）
									</label>
									<label className="flex items-center gap-2 rounded-md border p-3 text-sm">
										<input
											type="checkbox"
											checked={probeDraft.clientLifecycleEnabled}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													clientLifecycleEnabled: e.target.checked,
												}))
											}
										/>
										机器上下线探针（online / offline）
									</label>
									<label className="flex items-center gap-2 rounded-md border p-3 text-sm">
										<input
											type="checkbox"
											checked={probeDraft.cpuHighEnabled}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													cpuHighEnabled: e.target.checked,
												}))
											}
										/>
										CPU 过载探针（cpu.high）
									</label>
									<label className="flex items-center gap-2 rounded-md border p-3 text-sm">
										<input
											type="checkbox"
											checked={probeDraft.memHighEnabled}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													memHighEnabled: e.target.checked,
												}))
											}
										/>
										内存过载探针（mem.high）
									</label>
									<label className="flex items-center gap-2 rounded-md border p-3 text-sm">
										<input
											type="checkbox"
											checked={probeDraft.diskHighEnabled}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													diskHighEnabled: e.target.checked,
												}))
											}
										/>
										磁盘空间探针（disk.high）
									</label>
									<label className="flex items-center gap-2 rounded-md border p-3 text-sm">
										<input
											type="checkbox"
											checked={probeDraft.emitRecovered}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													emitRecovered: e.target.checked,
												}))
											}
										/>
										指标回落发出恢复事件（recovered）
									</label>
								</div>

								<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
									<div className="space-y-1">
										<Label htmlFor="probe-cpu-warn">CPU 警告阈值（%）</Label>
										<Input
											id="probe-cpu-warn"
											type="number"
											min={1}
											max={100}
											value={probeDraft.cpuThreshold}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													cpuThreshold: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-cpu-crit">CPU 严重阈值（%）</Label>
										<Input
											id="probe-cpu-crit"
											type="number"
											min={1}
											max={100}
											value={probeDraft.cpuCriticalThreshold}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													cpuCriticalThreshold: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-mem-warn">内存警告阈值（%）</Label>
										<Input
											id="probe-mem-warn"
											type="number"
											min={1}
											max={100}
											value={probeDraft.memThreshold}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													memThreshold: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-mem-crit">内存严重阈值（%）</Label>
										<Input
											id="probe-mem-crit"
											type="number"
											min={1}
											max={100}
											value={probeDraft.memCriticalThreshold}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													memCriticalThreshold: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-disk-warn">磁盘警告阈值（%）</Label>
										<Input
											id="probe-disk-warn"
											type="number"
											min={1}
											max={100}
											value={probeDraft.diskThreshold}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													diskThreshold: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-disk-crit">磁盘严重阈值（%）</Label>
										<Input
											id="probe-disk-crit"
											type="number"
											min={1}
											max={100}
											value={probeDraft.diskCriticalThreshold}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													diskCriticalThreshold: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-disk-min-mb">
											忽略小分区小于（MB）
										</Label>
										<Input
											id="probe-disk-min-mb"
											type="number"
											min={0}
											value={probeDraft.diskMinTotalMB}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													diskMinTotalMB: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-disk-cooldown">
											磁盘重报冷却（秒）
										</Label>
										<Input
											id="probe-disk-cooldown"
											type="number"
											min={0}
											value={probeDraft.diskRearmCooldownSec}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													diskRearmCooldownSec: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1 sm:col-span-2">
										<Label htmlFor="probe-disk-ignore">
											忽略磁盘挂载点（逗号分隔）
										</Label>
										<Input
											id="probe-disk-ignore"
											value={probeDraft.diskIgnoreMounts.join(", ")}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													diskIgnoreMounts: e.target.value
														.split(/[,，]/)
														.map((s) => s.trim())
														.filter(Boolean),
												}))
											}
											placeholder="/boot, /boot/efi"
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-hysteresis">
											滞回恢复缓冲（%）
										</Label>
										<Input
											id="probe-hysteresis"
											type="number"
											min={0}
											max={50}
											value={probeDraft.hysteresisPercent}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													hysteresisPercent: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-cooldown">
											持续超标重报冷却（秒，0=不重报）
										</Label>
										<Input
											id="probe-cooldown"
											type="number"
											min={0}
											value={probeDraft.rearmCooldownSec}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													rearmCooldownSec: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-sys-ttl">
											system 监控事件保留（天）
										</Label>
										<Input
											id="probe-sys-ttl"
											type="number"
											min={1}
											max={365}
											value={probeDraft.systemRetentionDays}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													systemRetentionDays: Number(e.target.value),
												}))
											}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="probe-def-ttl">
											业务事件保留（天）
										</Label>
										<Input
											id="probe-def-ttl"
											type="number"
											min={1}
											max={365}
											value={probeDraft.defaultRetentionDays}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													defaultRetentionDays: Number(e.target.value),
												}))
											}
										/>
									</div>
								</div>

								<div className="space-y-3 rounded-lg border p-4">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div>
											<div className="text-sm font-medium">监控机器范围</div>
											<div className="text-xs text-muted-foreground">
												可选择监控全部机器、仅监控勾选机器（白名单）或排除指定机器（黑名单）。
											</div>
										</div>
										<select
											aria-label="监控机器范围策略"
											className="h-9 rounded-md border bg-background px-3 text-sm"
											value={probeDraft.clientScope}
											onChange={(e) =>
												setProbeDraft((p) => ({
													...p,
													clientScope: e.target.value as EventProbeClientScope,
												}))
											}
										>
											<option value="all">全部机器（all）</option>
											<option value="whitelist">
												仅监控以下机器（whitelist）
											</option>
											<option value="blacklist">
												排除以下机器（blacklist）
											</option>
										</select>
									</div>

									{probeDraft.clientScope !== "all" && (
										<div className="space-y-3 pt-1">
											<div className="flex flex-wrap items-center gap-2">
												<Input
													placeholder="搜索机器别名 / hostname / clientId"
													value={clientSearch}
													onChange={(e) => setClientSearch(e.target.value)}
													className="h-8 w-64"
												/>
												<Button
													type="button"
													variant="outline"
													size="sm"
													className="h-8 text-xs"
													onClick={() =>
														setProbeDraft((p) => ({
															...p,
															clientIds: Array.from(
																new Set([
																	...p.clientIds,
																	...(resource.data?.clients ?? []).map(
																		(c) => c.clientId,
																	),
																]),
															),
														}))
													}
												>
													全选当前列表
												</Button>
												<Button
													type="button"
													variant="ghost"
													size="sm"
													className="h-8 text-xs"
													onClick={() =>
														setProbeDraft((p) => ({ ...p, clientIds: [] }))
													}
												>
													清空勾选
												</Button>
												<span className="text-xs text-muted-foreground">
													已选 {probeDraft.clientIds.length} 台
												</span>
											</div>

											{filteredClients.length > 0 && (
												<div className="grid max-h-60 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
													{filteredClients.map((c) => {
														const checked = probeDraft.clientIds.includes(
															c.clientId,
														);
														return (
															<label
																key={c.clientId}
																className="flex cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs hover:bg-muted/40"
															>
																<span className="flex items-center gap-2 truncate">
																	<input
																		type="checkbox"
																		checked={checked}
																		onChange={() =>
																			toggleProbeClientId(c.clientId)
																		}
																	/>
																	<span className="truncate font-medium">
																		{c.name || c.hostname}
																	</span>
																</span>
																<StatusChip
																	label={c.online ? "在线" : "离线"}
																	tone={c.online ? "success" : "neutral"}
																/>
															</label>
														);
													})}
												</div>
											)}

											<div className="flex flex-wrap items-center gap-2">
												<Input
													placeholder="手动补充 clientId（可选）"
													value={manualClientId}
													onChange={(e) => setManualClientId(e.target.value)}
													className="h-8 w-72 font-mono text-xs"
												/>
												<Button
													type="button"
													variant="outline"
													size="sm"
													className="h-8 text-xs"
													onClick={handleAddManualClient}
												>
													添加 ID
												</Button>
											</div>
										</div>
									)}
								</div>

								<div className="flex justify-end">
									<Button type="submit" disabled={busyId === "save-probe"}>
										<Save className="mr-1.5 size-4" />
										保存监控配置
									</Button>
								</div>
							</form>
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<CardTitle className="text-base">
								历史事件噪点治理（按条件清理）
							</CardTitle>
						</CardHeader>
						<CardContent>
							<form
								onSubmit={handlePruneEvents}
								className="grid gap-3 sm:grid-cols-4"
							>
								<div className="space-y-1">
									<Label htmlFor="prune-domain">业务区（domain）</Label>
									<Input
										id="prune-domain"
										value={pruneDomain}
										onChange={(e) => setPruneDomain(e.target.value)}
										placeholder="system"
									/>
								</div>
								<div className="space-y-1">
									<Label htmlFor="prune-type">事件主题（type，可选）</Label>
									<Input
										id="prune-type"
										value={pruneType}
										onChange={(e) => setPruneType(e.target.value)}
										placeholder="client.mem.high"
									/>
								</div>
								<div className="space-y-1">
									<Label htmlFor="prune-days">早于天数（0=全部匹配）</Label>
									<Input
										id="prune-days"
										type="number"
										min={0}
										value={pruneBeforeDays}
										onChange={(e) => setPruneBeforeDays(e.target.value)}
									/>
								</div>
								<div className="flex items-end">
									<Button
										type="submit"
										variant="destructive"
										className="w-full"
										disabled={busyId === "prune-events"}
									>
										<Trash2 className="mr-1.5 size-4" />
										清理匹配事件
									</Button>
								</div>
							</form>
						</CardContent>
					</Card>
				</div>
			)}
		</div>
	);
}
