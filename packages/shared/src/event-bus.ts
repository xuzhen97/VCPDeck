import {
	NOTIFICATION_LEVELS,
	type NotificationLevel,
} from "./notification.js";

// ── 领域事件总线协议契约（ADR-0080 / ADR-0082） ──

export const EVENT_SEVERITIES = ["info", "warn", "critical"] as const;
export type EventSeverity = (typeof EVENT_SEVERITIES)[number];

export const EVENT_TARGET_TYPES = [
	"a2a_agent",
	"pull_queue",
	"webhook",
	"notification",
] as const;
export type EventTargetType = (typeof EVENT_TARGET_TYPES)[number];

export const EVENT_DELIVERY_STATUSES = [
	"pending",
	"leased",
	"running",
	"acked",
	"failed",
	"dead",
] as const;
export type EventDeliveryStatus = (typeof EVENT_DELIVERY_STATUSES)[number];

export const EVENT_COOLDOWN_SCOPES = [
	"dedupeKey",
	"subject",
	"subscription",
] as const;
export type EventCooldownScope = (typeof EVENT_COOLDOWN_SCOPES)[number];

export const EVENT_QUIET_HOURS_MODES = ["suppress", "silent", "once"] as const;
export type EventQuietHoursMode = (typeof EVENT_QUIET_HOURS_MODES)[number];

export const EVENT_BUS_LIMITS = {
	DOMAIN_MAX_LENGTH: 64,
	TYPE_MAX_LENGTH: 128,
	SOURCE_MAX_LENGTH: 128,
	SUBJECT_MAX_LENGTH: 256,
	DEDUPE_KEY_MAX_LENGTH: 256,
	IDEMPOTENCY_KEY_MAX_LENGTH: 128,
	SUBSCRIPTION_NAME_MAX_LENGTH: 64,
	TOPIC_PATTERNS_MAX: 32,
	PAYLOAD_MAX_BYTES: 64 * 1024,
	MAX_HOP_COUNT: 3,
	PULL_LIMIT_DEFAULT: 10,
	PULL_LIMIT_MAX: 50,
	LEASE_SEC_DEFAULT: 60,
	LEASE_SEC_MIN: 5,
	LEASE_SEC_MAX: 3600,
	COOLDOWN_SEC_MAX: 86400 * 7,
	SETTLE_SEC_MAX: 3600,
	CONSECUTIVE_HITS_MAX: 100,
	MAX_ATTEMPTS_MIN: 1,
	MAX_ATTEMPTS_MAX: 20,
	WEBHOOK_TIMEOUT_MS_DEFAULT: 10_000,
	WEBHOOK_TIMEOUT_MS_MIN: 1_000,
	WEBHOOK_TIMEOUT_MS_MAX: 60_000,
	NOTIFICATION_TITLE_TEMPLATE_MAX_LENGTH: 512,
	NOTIFICATION_BODY_TEMPLATE_MAX_LENGTH: 8192,
	NOTIFICATION_CLICK_URL_TEMPLATE_MAX_LENGTH: 2048,
	NOTIFICATION_MAPS_MAX_TABLES: 16,
	NOTIFICATION_MAPS_MAX_ENTRIES_PER_TABLE: 256,
	NOTIFICATION_TAGS_MAX: 16,
	CONDITION_IN_MAX_ITEMS: 128,
} as const;

export const EVENT_BUS_ERROR_CODES = [
	"EVENT_BUS_INVALID_INPUT",
	"EVENT_SUBSCRIPTION_NOT_FOUND",
	"EVENT_SUBSCRIPTION_CONFLICT",
	"EVENT_SUBSCRIPTION_TYPE_MISMATCH",
	"EVENT_DELIVERY_NOT_FOUND",
	"EVENT_DELIVERY_STATE_INVALID",
	"EVENT_NOT_FOUND",
] as const;
export type EventBusErrorCode = (typeof EVENT_BUS_ERROR_CODES)[number];

export class EventBusProtocolError extends Error {
	readonly code: EventBusErrorCode;
	constructor(
		message: string,
		code: EventBusErrorCode = "EVENT_BUS_INVALID_INPUT",
	) {
		super(message);
		this.name = "EventBusProtocolError";
		this.code = code;
	}
}

// ── 条件表达式模型 ──

export interface EventConditionOperators {
	eq?: unknown;
	ne?: unknown;
	gt?: number;
	gte?: number;
	lt?: number;
	lte?: number;
	in?: unknown[];
	inIgnoreCase?: string[];
	contains?: string;
	exists?: boolean;
}

/**
 * 订阅条件对象：
 * - key 可为顶层字段（severity / source / subject / domain / type）或 `payload.xxx.yyy` 路径；
 * - value 可为标量（等价 eq）、数组（等价 in）或比较操作符对象（gt/gte/lt/lte/eq/ne/in/contains/exists）。
 */
export type EventCondition = Record<
	string,
	string | number | boolean | null | unknown[] | EventConditionOperators
>;

// ── Target Config（按 targetType 区分） ──

export interface A2aAgentTargetConfig {
	agentId?: string;
	agentPlacementId?: string;
	promptTemplate: string;
}

export interface PullQueueTargetConfig {
	leaseSec?: number;
}

export interface WebhookTargetConfig {
	url: string;
	secret?: string;
	headers?: Record<string, string>;
	timeoutMs?: number;
}

export interface NotificationQuietHoursConfig {
	enabled: boolean;
	start: string;
	end: string;
	mode: EventQuietHoursMode;
	allowTypes?: string[];
	timezoneOffsetMin?: number;
}

export interface NotificationTargetConfig {
	channel?: string;
	level?: NotificationLevel | "auto";
	titleTemplate?: string;
	bodyTemplate: string;
	tags?: string[];
	clickUrlTemplate?: string;
	markdown?: boolean;
	maps?: Record<string, Record<string, string>>;
	skipIfEmptyBody?: boolean;
	quietHours?: NotificationQuietHoursConfig;
	pairGuard?: boolean;
}

export type EventTargetConfig =
	| A2aAgentTargetConfig
	| PullQueueTargetConfig
	| WebhookTargetConfig
	| NotificationTargetConfig;

export interface PreviewSubscriptionInput {
	eventId?: string;
	sampleEvent?: Partial<PublishEventInput> & { type: string };
	domain?: string;
	topicPatterns: string[];
	condition?: EventCondition;
	targetType: EventTargetType;
	targetConfig: EventTargetConfig;
}

export interface PreviewNotificationRenderResult {
	channel: string;
	level: NotificationLevel;
	title?: string;
	body: string;
	tags?: string[];
	clickUrl?: string;
	markdown?: boolean;
	skipped: boolean;
	quietHoursApplied?: "suppressed" | "silenced";
}

export interface PreviewSubscriptionResult {
	event: DomainEventInfo;
	domainMatched: boolean;
	topicMatched: boolean;
	conditionMatched: boolean;
	matched: boolean;
	renderedNotification?: PreviewNotificationRenderResult;
	renderedPrompt?: string;
}
// ── REST DTO / Read Models ──

export interface DomainEventInfo {
	id: string;
	domain: string;
	type: string;
	source: string;
	severity: EventSeverity;
	subject: string | null;
	dedupeKey: string | null;
	idempotencyKey: string | null;
	correlationId: string;
	causationId: string | null;
	hopCount: number;
	payload: Record<string, unknown>;
	actorId: string | null;
	occurredAt: string;
	createdAt: string;
}

export interface PublishEventInput {
	domain?: string;
	type: string;
	source: string;
	severity?: EventSeverity;
	subject?: string;
	dedupeKey?: string;
	idempotencyKey?: string;
	correlationId?: string;
	causationId?: string;
	hopCount?: number;
	payload?: Record<string, unknown>;
	occurredAt?: string;
}

export interface PublishEventResult {
	event: DomainEventInfo;
	deduplicated: boolean;
	matchedSubscriptions: number;
	createdDeliveries: number;
}

export interface EventSubscriptionInfo {
	id: string;
	name: string;
	enabled: boolean;
	domain: string;
	topicPatterns: string[];
	condition: EventCondition;
	cooldownSec: number;
	cooldownScope: EventCooldownScope;
	consecutiveHits: number;
	orderedBySubject: boolean;
	settleSec: number;
	targetType: EventTargetType;
	targetConfig: EventTargetConfig;
	maxAttempts: number;
	createdAt: string;
	updatedAt: string;
}

export interface CreateEventSubscriptionInput {
	name: string;
	enabled?: boolean;
	domain?: string;
	topicPatterns: string[];
	condition?: EventCondition;
	cooldownSec?: number;
	cooldownScope?: EventCooldownScope;
	consecutiveHits?: number;
	orderedBySubject?: boolean;
	settleSec?: number;
	targetType: EventTargetType;
	targetConfig: EventTargetConfig;
	maxAttempts?: number;
}

export interface UpdateEventSubscriptionInput {
	name?: string;
	enabled?: boolean;
	domain?: string;
	topicPatterns?: string[];
	condition?: EventCondition;
	cooldownSec?: number;
	cooldownScope?: EventCooldownScope;
	consecutiveHits?: number;
	orderedBySubject?: boolean;
	settleSec?: number;
	targetConfig?: EventTargetConfig;
	maxAttempts?: number;
}

export interface EventDeliveryInfo {
	id: string;
	eventId: string;
	subscriptionId: string;
	subscriptionName?: string;
	targetType: EventTargetType;
	status: EventDeliveryStatus;
	attempts: number;
	nextRetryAt: string | null;
	leaseOwner: string | null;
	leaseExpiresAt: string | null;
	taskId: string | null;
	responseSummary: string | null;
	lastError: string | null;
	ackedAt: string | null;
	createdAt: string;
	updatedAt: string;
	event?: DomainEventInfo;
}

export interface PullEventsInput {
	limit?: number;
	leaseSec?: number;
	consumer?: string;
}

export interface PulledDelivery {
	deliveryId: string;
	subscriptionId: string;
	subscriptionName: string;
	attempts: number;
	leaseOwner: string;
	leaseExpiresAt: string;
	event: DomainEventInfo;
}

export interface PullEventsResult {
	queue: string;
	deliveries: PulledDelivery[];
}

export interface AckDeliveryInput {
	summary?: string;
}

export interface NackDeliveryInput {
	error?: string;
	retryAfterSec?: number;
	dead?: boolean;
}

export interface EventBusBroadcastPayload {
	event: DomainEventInfo;
	matchedSubscriptions: number;
	createdDeliveries: number;
}

// ── 内置监控探针配置与治理契约 ──

export const EVENT_PROBE_CLIENT_SCOPES = [
	"all",
	"whitelist",
	"blacklist",
] as const;
export type EventProbeClientScope = (typeof EVENT_PROBE_CLIENT_SCOPES)[number];

export interface EventProbeConfig {
	enabled: boolean;
	clientLifecycleEnabled: boolean;
	cpuHighEnabled: boolean;
	memHighEnabled: boolean;
	diskHighEnabled: boolean;
	cpuThreshold: number;
	cpuCriticalThreshold: number;
	memThreshold: number;
	memCriticalThreshold: number;
	diskThreshold: number;
	diskCriticalThreshold: number;
	diskMinTotalMB: number;
	diskIgnoreMounts: string[];
	diskRearmCooldownSec: number;
	hysteresisPercent: number;
	rearmCooldownSec: number;
	emitRecovered: boolean;
	clientScope: EventProbeClientScope;
	clientIds: string[];
	systemRetentionDays: number;
	defaultRetentionDays: number;
	updatedAt: string;
}

export interface UpdateEventProbeConfigInput {
	enabled?: boolean;
	clientLifecycleEnabled?: boolean;
	cpuHighEnabled?: boolean;
	memHighEnabled?: boolean;
	diskHighEnabled?: boolean;
	cpuThreshold?: number;
	cpuCriticalThreshold?: number;
	memThreshold?: number;
	memCriticalThreshold?: number;
	diskThreshold?: number;
	diskCriticalThreshold?: number;
	diskMinTotalMB?: number;
	diskIgnoreMounts?: string[];
	diskRearmCooldownSec?: number;
	hysteresisPercent?: number;
	rearmCooldownSec?: number;
	emitRecovered?: boolean;
	clientScope?: EventProbeClientScope;
	clientIds?: string[];
	systemRetentionDays?: number;
	defaultRetentionDays?: number;
}

export interface PruneEventsInput {
	domain?: string;
	type?: string;
	beforeDays?: number;
}

export interface PruneEventsResult {
	deletedCount: number;
}

// ── 事件总线目录聚合与可选备注契约 ──

export const EVENT_CATALOG_TARGET_TYPES = ["domain", "source", "type"] as const;
export type EventCatalogTargetType =
	(typeof EVENT_CATALOG_TARGET_TYPES)[number];

export interface EventDomainSummary {
	domain: string;
	eventCount: number;
	subscriptionCount: number;
	enabledSubscriptionCount: number;
	typeCount: number;
	sourceCount: number;
	types: string[];
	sources: string[];
	lastEventAt: string | null;
	description: string | null;
}

export interface EventSourceSummary {
	source: string;
	eventCount: number;
	recent24hCount: number;
	domains: string[];
	types: string[];
	lastEventAt: string | null;
	description: string | null;
	builtin: boolean;
	registered: boolean;
}

export interface EventTypeSummary {
	domain: string;
	type: string;
	eventCount: number;
	lastSeverity: EventSeverity | null;
	sampleSubject: string | null;
	sources: string[];
	lastEventAt: string | null;
	description: string | null;
}

export interface EventBusCatalog {
	generatedAt: string;
	domains: EventDomainSummary[];
	sources: EventSourceSummary[];
	types: EventTypeSummary[];
}

export interface UpsertEventAnnotationInput {
	targetType: EventCatalogTargetType;
	targetKey: string;
	description: string;
	keepEmpty?: boolean;
}

export interface EventCatalogAnnotationInfo {
	targetType: EventCatalogTargetType;
	targetKey: string;
	description: string;
	updatedAt: string;
}

// ── 严格校验 Parser ──

const DOMAIN_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SUBSCRIPTION_DOMAIN_RE = /^(\*|[a-z0-9][a-z0-9._-]{0,63})$/;
const TYPE_RE = /^[a-z0-9][a-z0-9._:-]{0,127}$/;
const TOPIC_PATTERN_RE = /^[a-z0-9*][a-z0-9._:*-]{0,127}$/;
const SUB_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const NOTIFICATION_MAP_TABLE_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function assertPlainObject(
	value: unknown,
	label: string,
): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new EventBusProtocolError(`${label} 必须是 JSON 对象`);
	}
	return value as Record<string, unknown>;
}

function reqString(
	value: unknown,
	field: string,
	maxLength: number,
	pattern?: RegExp,
): string {
	if (typeof value !== "string") {
		throw new EventBusProtocolError(`${field} 必须是非空字符串`);
	}
	const trimmed = value.trim();
	if (trimmed.length < 1 || trimmed.length > maxLength) {
		throw new EventBusProtocolError(
			`${field} 长度必须在 1–${maxLength} 之间`,
		);
	}
	if (pattern && !pattern.test(trimmed)) {
		throw new EventBusProtocolError(`${field} 格式无效: ${trimmed}`);
	}
	return trimmed;
}

function optString(
	value: unknown,
	field: string,
	maxLength: number,
	pattern?: RegExp,
): string | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	return reqString(value, field, maxLength, pattern);
}

function optInt(
	value: unknown,
	field: string,
	min: number,
	max: number,
): number | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
		throw new EventBusProtocolError(`${field} 必须是 ${min}–${max} 的整数`);
	}
	return value;
}

export function isEventSeverity(value: unknown): value is EventSeverity {
	return (
		typeof value === "string" &&
		(EVENT_SEVERITIES as readonly string[]).includes(value)
	);
}

export function isEventTargetType(value: unknown): value is EventTargetType {
	return (
		typeof value === "string" &&
		(EVENT_TARGET_TYPES as readonly string[]).includes(value)
	);
}

export function isEventCooldownScope(
	value: unknown,
): value is EventCooldownScope {
	return (
		typeof value === "string" &&
		(EVENT_COOLDOWN_SCOPES as readonly string[]).includes(value)
	);
}

function parseQuietHoursConfig(
	value: unknown,
): NotificationQuietHoursConfig | undefined {
	if (value === undefined || value === null) return undefined;
	const raw = assertPlainObject(value, "targetConfig.quietHours");
	const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
	const start = reqString(raw.start, "targetConfig.quietHours.start", 5, HH_MM_RE);
	const end = reqString(raw.end, "targetConfig.quietHours.end", 5, HH_MM_RE);
	let mode: EventQuietHoursMode = "suppress";
	if (raw.mode !== undefined && raw.mode !== null && raw.mode !== "") {
		if (
			typeof raw.mode !== "string" ||
			!(EVENT_QUIET_HOURS_MODES as readonly string[]).includes(raw.mode)
		) {
			throw new EventBusProtocolError(
				`targetConfig.quietHours.mode 必须是 ${EVENT_QUIET_HOURS_MODES.join(" / ")}`,
			);
		}
		mode = raw.mode as EventQuietHoursMode;
	}
	let allowTypes: string[] | undefined;
	if (raw.allowTypes !== undefined && raw.allowTypes !== null) {
		if (!Array.isArray(raw.allowTypes)) {
			throw new EventBusProtocolError(
				"targetConfig.quietHours.allowTypes 必须是字符串数组",
			);
		}
		if (raw.allowTypes.length > EVENT_BUS_LIMITS.TOPIC_PATTERNS_MAX) {
			throw new EventBusProtocolError(
				`targetConfig.quietHours.allowTypes 数量不得超过 ${EVENT_BUS_LIMITS.TOPIC_PATTERNS_MAX}`,
			);
		}
		const seen = new Set<string>();
		const list: string[] = [];
		for (const item of raw.allowTypes) {
			const p = reqString(
				item,
				"targetConfig.quietHours.allowTypes[]",
				EVENT_BUS_LIMITS.TYPE_MAX_LENGTH,
				TOPIC_PATTERN_RE,
			);
			if (!seen.has(p)) {
				seen.add(p);
				list.push(p);
			}
		}
		if (list.length > 0) allowTypes = list;
	}
	const timezoneOffsetMin = optInt(
		raw.timezoneOffsetMin,
		"targetConfig.quietHours.timezoneOffsetMin",
		-720,
		840,
	);
	return {
		enabled,
		start,
		end,
		mode,
		...(allowTypes ? { allowTypes } : {}),
		...(timezoneOffsetMin !== undefined ? { timezoneOffsetMin } : {}),
	};
}

export function isEventDeliveryStatus(
	value: unknown,
): value is EventDeliveryStatus {
	return (
		typeof value === "string" &&
		(EVENT_DELIVERY_STATUSES as readonly string[]).includes(value)
	);
}

export function parsePublishEventInput(value: unknown): PublishEventInput {
	const input = assertPlainObject(value, "事件发布请求");
	const domain =
		optString(
			input.domain,
			"domain",
			EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH,
			DOMAIN_RE,
		) ?? "default";
	const type = reqString(
		input.type,
		"type",
		EVENT_BUS_LIMITS.TYPE_MAX_LENGTH,
		TYPE_RE,
	);
	const source = reqString(
		input.source,
		"source",
		EVENT_BUS_LIMITS.SOURCE_MAX_LENGTH,
	);
	let severity: EventSeverity = "info";
	if (input.severity !== undefined) {
		if (!isEventSeverity(input.severity)) {
			throw new EventBusProtocolError(
				`severity 必须是 ${EVENT_SEVERITIES.join(" / ")}`,
			);
		}
		severity = input.severity;
	}
	const subject = optString(
		input.subject,
		"subject",
		EVENT_BUS_LIMITS.SUBJECT_MAX_LENGTH,
	);
	const dedupeKey = optString(
		input.dedupeKey,
		"dedupeKey",
		EVENT_BUS_LIMITS.DEDUPE_KEY_MAX_LENGTH,
	);
	const idempotencyKey = optString(
		input.idempotencyKey,
		"idempotencyKey",
		EVENT_BUS_LIMITS.IDEMPOTENCY_KEY_MAX_LENGTH,
	);
	const correlationId = optString(input.correlationId, "correlationId", 128);
	const causationId = optString(input.causationId, "causationId", 128);
	const hopCount = optInt(input.hopCount, "hopCount", 0, 16) ?? 0;

	let payload: Record<string, unknown> = {};
	if (input.payload !== undefined) {
		payload = assertPlainObject(input.payload, "payload");
		const serialized = JSON.stringify(payload);
		if (serialized.length > EVENT_BUS_LIMITS.PAYLOAD_MAX_BYTES) {
			throw new EventBusProtocolError(
				`payload 体积超过上限 ${EVENT_BUS_LIMITS.PAYLOAD_MAX_BYTES} 字节`,
			);
		}
	}

	let occurredAt: string | undefined;
	if (input.occurredAt !== undefined && input.occurredAt !== null) {
		if (typeof input.occurredAt !== "string") {
			throw new EventBusProtocolError("occurredAt 必须是 ISO 时间字符串");
		}
		const ts = Date.parse(input.occurredAt);
		if (Number.isNaN(ts)) {
			throw new EventBusProtocolError("occurredAt 不是合法的时间字符串");
		}
		occurredAt = new Date(ts).toISOString();
	}

	return {
		domain,
		type,
		source,
		severity,
		...(subject !== undefined ? { subject } : {}),
		...(dedupeKey !== undefined ? { dedupeKey } : {}),
		...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
		...(correlationId !== undefined ? { correlationId } : {}),
		...(causationId !== undefined ? { causationId } : {}),
		hopCount,
		payload,
		...(occurredAt !== undefined ? { occurredAt } : {}),
	};
}

function parseTopicPatterns(value: unknown): string[] {
	if (!Array.isArray(value) || value.length === 0) {
		throw new EventBusProtocolError("topicPatterns 必须是非空字符串数组");
	}
	if (value.length > EVENT_BUS_LIMITS.TOPIC_PATTERNS_MAX) {
		throw new EventBusProtocolError(
			`topicPatterns 数量不得超过 ${EVENT_BUS_LIMITS.TOPIC_PATTERNS_MAX}`,
		);
	}
	const out: string[] = [];
	const seen = new Set<string>();
	for (const item of value) {
		const p = reqString(
			item,
			"topicPatterns[]",
			EVENT_BUS_LIMITS.TYPE_MAX_LENGTH,
			TOPIC_PATTERN_RE,
		);
		if (!seen.has(p)) {
			seen.add(p);
			out.push(p);
		}
	}
	return out;
}

function parseCondition(value: unknown): EventCondition {
	if (value === undefined || value === null) return {};
	const obj = assertPlainObject(value, "condition");
	const serialized = JSON.stringify(obj);
	if (serialized.length > 8192) {
		throw new EventBusProtocolError("condition 体积超过 8192 字节上限");
	}
	for (const [field, condVal] of Object.entries(obj)) {
		if (
			condVal &&
			typeof condVal === "object" &&
			!Array.isArray(condVal) &&
			"inIgnoreCase" in condVal
		) {
			const rawList = (condVal as Record<string, unknown>).inIgnoreCase;
			if (!Array.isArray(rawList) || rawList.length === 0) {
				throw new EventBusProtocolError(
					`condition.${field}.inIgnoreCase 必须是非空字符串数组`,
				);
			}
			if (rawList.length > EVENT_BUS_LIMITS.CONDITION_IN_MAX_ITEMS) {
				throw new EventBusProtocolError(
					`condition.${field}.inIgnoreCase 数量不得超过 ${EVENT_BUS_LIMITS.CONDITION_IN_MAX_ITEMS}`,
				);
			}
			for (const item of rawList) {
				if (typeof item !== "string" || item.trim().length === 0 || item.length > 256) {
					throw new EventBusProtocolError(
						`condition.${field}.inIgnoreCase 元素必须是 1–256 字符的非空字符串`,
					);
				}
			}
		}
	}
	return obj as EventCondition;
}

export function parseTargetConfig(
	targetType: EventTargetType,
	value: unknown,
): EventTargetConfig {
	const cfg = assertPlainObject(value ?? {}, "targetConfig");
	if (targetType === "a2a_agent") {
		const agentId = optString(cfg.agentId, "targetConfig.agentId", 128);
		const agentPlacementId = optString(
			cfg.agentPlacementId,
			"targetConfig.agentPlacementId",
			128,
		);
		if (!agentId && !agentPlacementId) {
			throw new EventBusProtocolError(
				"a2a_agent 订阅必须指定 agentId 或 agentPlacementId",
			);
		}
		const promptTemplate = reqString(
			cfg.promptTemplate,
			"targetConfig.promptTemplate",
			8192,
		);
		return {
			...(agentId ? { agentId } : {}),
			...(agentPlacementId ? { agentPlacementId } : {}),
			promptTemplate,
		};
	}
	if (targetType === "pull_queue") {
		const leaseSec = optInt(
			cfg.leaseSec,
			"targetConfig.leaseSec",
			EVENT_BUS_LIMITS.LEASE_SEC_MIN,
			EVENT_BUS_LIMITS.LEASE_SEC_MAX,
		);
		return { ...(leaseSec !== undefined ? { leaseSec } : {}) };
	}
	if (targetType === "notification") {
		const channel = optString(cfg.channel, "targetConfig.channel", 128);
		let level: NotificationLevel | "auto" | undefined;
		if (cfg.level !== undefined && cfg.level !== null && cfg.level !== "") {
			if (
				typeof cfg.level !== "string" ||
				(cfg.level !== "auto" &&
					!(NOTIFICATION_LEVELS as readonly string[]).includes(cfg.level))
			) {
				throw new EventBusProtocolError(
					`targetConfig.level 必须是 auto / ${NOTIFICATION_LEVELS.join(" / ")}`,
				);
			}
			level = cfg.level as NotificationLevel | "auto";
		}
		const titleTemplate = optString(
			cfg.titleTemplate,
			"targetConfig.titleTemplate",
			EVENT_BUS_LIMITS.NOTIFICATION_TITLE_TEMPLATE_MAX_LENGTH,
		);
		const bodyTemplate = reqString(
			cfg.bodyTemplate,
			"targetConfig.bodyTemplate",
			EVENT_BUS_LIMITS.NOTIFICATION_BODY_TEMPLATE_MAX_LENGTH,
		);
		let tags: string[] | undefined;
		if (cfg.tags !== undefined && cfg.tags !== null) {
			if (!Array.isArray(cfg.tags)) {
				throw new EventBusProtocolError("targetConfig.tags 必须是字符串数组");
			}
			if (cfg.tags.length > EVENT_BUS_LIMITS.NOTIFICATION_TAGS_MAX) {
				throw new EventBusProtocolError(
					`targetConfig.tags 数量不得超过 ${EVENT_BUS_LIMITS.NOTIFICATION_TAGS_MAX}`,
				);
			}
			const parsedTags: string[] = [];
			for (const item of cfg.tags) {
				const t = reqString(item, "targetConfig.tags[]", 64);
				if (!parsedTags.includes(t)) parsedTags.push(t);
			}
			if (parsedTags.length > 0) tags = parsedTags;
		}
		const clickUrlTemplate = optString(
			cfg.clickUrlTemplate,
			"targetConfig.clickUrlTemplate",
			EVENT_BUS_LIMITS.NOTIFICATION_CLICK_URL_TEMPLATE_MAX_LENGTH,
		);
		const markdown =
			cfg.markdown === undefined ? undefined : Boolean(cfg.markdown);
		const skipIfEmptyBody =
			cfg.skipIfEmptyBody === undefined
				? undefined
				: Boolean(cfg.skipIfEmptyBody);
		const quietHours = parseQuietHoursConfig(cfg.quietHours);
		const pairGuard = cfg.pairGuard === undefined ? undefined : Boolean(cfg.pairGuard);
		let maps: Record<string, Record<string, string>> | undefined;
		if (cfg.maps !== undefined && cfg.maps !== null) {
			const rawMaps = assertPlainObject(cfg.maps, "targetConfig.maps");
			const tableEntries = Object.entries(rawMaps);
			if (tableEntries.length > EVENT_BUS_LIMITS.NOTIFICATION_MAPS_MAX_TABLES) {
				throw new EventBusProtocolError(
					`targetConfig.maps 最多支持 ${EVENT_BUS_LIMITS.NOTIFICATION_MAPS_MAX_TABLES} 张映射表`,
				);
			}
			maps = {};
			for (const [tableName, rawTable] of tableEntries) {
				if (!NOTIFICATION_MAP_TABLE_RE.test(tableName)) {
					throw new EventBusProtocolError(
						`targetConfig.maps 表名无效: ${tableName}（仅支持字母/数字/下划线/短横线，1–32 字符）`,
					);
				}
				const tableObj = assertPlainObject(
					rawTable,
					`targetConfig.maps.${tableName}`,
				);
				const entries = Object.entries(tableObj);
				if (
					entries.length >
					EVENT_BUS_LIMITS.NOTIFICATION_MAPS_MAX_ENTRIES_PER_TABLE
				) {
					throw new EventBusProtocolError(
						`targetConfig.maps.${tableName} 条目数不得超过 ${EVENT_BUS_LIMITS.NOTIFICATION_MAPS_MAX_ENTRIES_PER_TABLE}`,
					);
				}
				const cleanTable: Record<string, string> = {};
				for (const [k, v] of entries) {
					if (k.length === 0 || k.length > 256) {
						throw new EventBusProtocolError(
							`targetConfig.maps.${tableName} 的 key 长度必须在 1–256 之间`,
						);
					}
					if (typeof v !== "string" || v.length > 512) {
						throw new EventBusProtocolError(
							`targetConfig.maps.${tableName}.${k} 的值必须是 ≤512 字符的字符串`,
						);
					}
					cleanTable[k] = v;
				}
				maps[tableName] = cleanTable;
			}
		}
		return {
			...(channel ? { channel } : {}),
			...(level ? { level } : {}),
			...(titleTemplate ? { titleTemplate } : {}),
			bodyTemplate,
			...(tags ? { tags } : {}),
			...(clickUrlTemplate ? { clickUrlTemplate } : {}),
			...(markdown !== undefined ? { markdown } : {}),
			...(maps ? { maps } : {}),
			...(skipIfEmptyBody !== undefined ? { skipIfEmptyBody } : {}),
			...(quietHours ? { quietHours } : {}),
			...(pairGuard !== undefined ? { pairGuard } : {}),
		};
	}
	// webhook
	const url = reqString(cfg.url, "targetConfig.url", 2048);
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(url);
	} catch {
		throw new EventBusProtocolError("targetConfig.url 不是合法 URL");
	}
	if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
		throw new EventBusProtocolError("targetConfig.url 仅支持 http/https");
	}
	const secret = optString(cfg.secret, "targetConfig.secret", 256);
	const timeoutMs = optInt(
		cfg.timeoutMs,
		"targetConfig.timeoutMs",
		EVENT_BUS_LIMITS.WEBHOOK_TIMEOUT_MS_MIN,
		EVENT_BUS_LIMITS.WEBHOOK_TIMEOUT_MS_MAX,
	);
	let headers: Record<string, string> | undefined;
	if (cfg.headers !== undefined) {
		const raw = assertPlainObject(cfg.headers, "targetConfig.headers");
		headers = {};
		for (const [k, v] of Object.entries(raw)) {
			if (typeof v !== "string") {
				throw new EventBusProtocolError(
					`targetConfig.headers.${k} 必须是字符串`,
				);
			}
			headers[k] = v;
		}
	}
	return {
		url,
		...(secret ? { secret } : {}),
		...(headers ? { headers } : {}),
		...(timeoutMs !== undefined ? { timeoutMs } : {}),
	};
}

export function parseCreateEventSubscriptionInput(
	value: unknown,
): CreateEventSubscriptionInput {
	const input = assertPlainObject(value, "创建订阅请求");
	const name = reqString(
		input.name,
		"name",
		EVENT_BUS_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH,
		SUB_NAME_RE,
	);
	if (!isEventTargetType(input.targetType)) {
		throw new EventBusProtocolError(
			`targetType 必须是 ${EVENT_TARGET_TYPES.join(" / ")}`,
		);
	}
	const domain =
		optString(
			input.domain,
			"domain",
			EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH,
			SUBSCRIPTION_DOMAIN_RE,
		) ?? "*";
	const topicPatterns = parseTopicPatterns(input.topicPatterns);
	const condition = parseCondition(input.condition);
	const cooldownSec =
		optInt(input.cooldownSec, "cooldownSec", 0, EVENT_BUS_LIMITS.COOLDOWN_SEC_MAX) ??
		0;
	let cooldownScope: EventCooldownScope = "dedupeKey";
	if (input.cooldownScope !== undefined && input.cooldownScope !== null && input.cooldownScope !== "") {
		if (!isEventCooldownScope(input.cooldownScope)) {
			throw new EventBusProtocolError(
				`cooldownScope 必须是 ${EVENT_COOLDOWN_SCOPES.join(" / ")}`,
			);
		}
		cooldownScope = input.cooldownScope;
	}
	const consecutiveHits =
		optInt(
			input.consecutiveHits,
			"consecutiveHits",
			1,
			EVENT_BUS_LIMITS.CONSECUTIVE_HITS_MAX,
		) ?? 1;
	const maxAttempts =
		optInt(
			input.maxAttempts,
			"maxAttempts",
			EVENT_BUS_LIMITS.MAX_ATTEMPTS_MIN,
			EVENT_BUS_LIMITS.MAX_ATTEMPTS_MAX,
		) ?? 5;
	const enabled =
		input.enabled === undefined ? true : Boolean(input.enabled);
	const orderedBySubject =
		input.orderedBySubject === undefined
			? false
			: Boolean(input.orderedBySubject);
	const settleSec =
		optInt(input.settleSec, "settleSec", 0, EVENT_BUS_LIMITS.SETTLE_SEC_MAX) ??
		0;
	const targetConfig = parseTargetConfig(input.targetType, input.targetConfig);

	return {
		name,
		enabled,
		domain,
		topicPatterns,
		condition,
		cooldownSec,
		cooldownScope,
		consecutiveHits,
		orderedBySubject,
		settleSec,
		targetType: input.targetType,
		targetConfig,
		maxAttempts,
	};
}

export function parseUpdateEventSubscriptionInput(
	value: unknown,
	existingTargetType: EventTargetType,
): UpdateEventSubscriptionInput {
	const input = assertPlainObject(value, "更新订阅请求");
	const out: UpdateEventSubscriptionInput = {};
	if (input.name !== undefined) {
		out.name = reqString(
			input.name,
			"name",
			EVENT_BUS_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH,
			SUB_NAME_RE,
		);
	}
	if (input.enabled !== undefined) {
		out.enabled = Boolean(input.enabled);
	}
	if (input.domain !== undefined) {
		out.domain = reqString(
			input.domain,
			"domain",
			EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH,
			SUBSCRIPTION_DOMAIN_RE,
		);
	}
	if (input.topicPatterns !== undefined) {
		out.topicPatterns = parseTopicPatterns(input.topicPatterns);
	}
	if (input.condition !== undefined) {
		out.condition = parseCondition(input.condition);
	}
	if (input.cooldownSec !== undefined) {
		out.cooldownSec = optInt(
			input.cooldownSec,
			"cooldownSec",
			0,
			EVENT_BUS_LIMITS.COOLDOWN_SEC_MAX,
		);
	}
	if (input.cooldownScope !== undefined) {
		if (!isEventCooldownScope(input.cooldownScope)) {
			throw new EventBusProtocolError(
				`cooldownScope 必须是 ${EVENT_COOLDOWN_SCOPES.join(" / ")}`,
			);
		}
		out.cooldownScope = input.cooldownScope;
	}
	if (input.consecutiveHits !== undefined) {
		out.consecutiveHits = optInt(
			input.consecutiveHits,
			"consecutiveHits",
			1,
			EVENT_BUS_LIMITS.CONSECUTIVE_HITS_MAX,
		);
	}
	if (input.orderedBySubject !== undefined) {
		out.orderedBySubject = Boolean(input.orderedBySubject);
	}
	if (input.settleSec !== undefined) {
		out.settleSec = optInt(
			input.settleSec,
			"settleSec",
			0,
			EVENT_BUS_LIMITS.SETTLE_SEC_MAX,
		);
	}


	if (input.maxAttempts !== undefined) {
		out.maxAttempts = optInt(
			input.maxAttempts,
			"maxAttempts",
			EVENT_BUS_LIMITS.MAX_ATTEMPTS_MIN,
			EVENT_BUS_LIMITS.MAX_ATTEMPTS_MAX,
		);
	}
	if (input.targetConfig !== undefined) {
		out.targetConfig = parseTargetConfig(existingTargetType, input.targetConfig);
	}
	return out;
}

export function parsePreviewSubscriptionInput(
	value: unknown,
): PreviewSubscriptionInput {
	const input = assertPlainObject(value, "订阅预览请求");
	const eventId = optString(input.eventId, "eventId", 128);
	let sampleEvent: (Partial<PublishEventInput> & { type: string }) | undefined;
	if (!eventId) {
		if (input.sampleEvent === undefined || input.sampleEvent === null) {
			throw new EventBusProtocolError("预览请求必须提供 eventId 或 sampleEvent");
		}
		const rawSample = assertPlainObject(input.sampleEvent, "sampleEvent");
		const parsed = parsePublishEventInput({
			domain: "default",
			source: "preview",
			...rawSample,
		});
		sampleEvent = parsed;
	}
	if (!isEventTargetType(input.targetType)) {
		throw new EventBusProtocolError(
			`targetType 必须是 ${EVENT_TARGET_TYPES.join(" / ")}`,
		);
	}
	const domain =
		optString(
			input.domain,
			"domain",
			EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH,
			SUBSCRIPTION_DOMAIN_RE,
		) ?? "*";
	const topicPatterns = parseTopicPatterns(input.topicPatterns);
	const condition = parseCondition(input.condition);
	const targetConfig = parseTargetConfig(input.targetType, input.targetConfig);

	return {
		...(eventId ? { eventId } : {}),
		...(sampleEvent ? { sampleEvent } : {}),
		domain,
		topicPatterns,
		condition,
		targetType: input.targetType,
		targetConfig,
	};
}

export function parsePullEventsInput(value: unknown): PullEventsInput {
	if (value === undefined || value === null) return {};
	const input = assertPlainObject(value, "拉取事件请求");
	const limit = optInt(
		input.limit,
		"limit",
		1,
		EVENT_BUS_LIMITS.PULL_LIMIT_MAX,
	);
	const leaseSec = optInt(
		input.leaseSec,
		"leaseSec",
		EVENT_BUS_LIMITS.LEASE_SEC_MIN,
		EVENT_BUS_LIMITS.LEASE_SEC_MAX,
	);
	const consumer = optString(input.consumer, "consumer", 128);
	return {
		...(limit !== undefined ? { limit } : {}),
		...(leaseSec !== undefined ? { leaseSec } : {}),
		...(consumer !== undefined ? { consumer } : {}),
	};
}

export function parseAckDeliveryInput(value: unknown): AckDeliveryInput {
	if (value === undefined || value === null) return {};
	const input = assertPlainObject(value, "ACK 请求");
	const summary = optString(input.summary, "summary", 2000);
	return { ...(summary !== undefined ? { summary } : {}) };
}

export function parseNackDeliveryInput(value: unknown): NackDeliveryInput {
	if (value === undefined || value === null) return {};
	const input = assertPlainObject(value, "NACK 请求");
	const error = optString(input.error, "error", 2000);
	const retryAfterSec = optInt(input.retryAfterSec, "retryAfterSec", 0, 86400);
	const dead = input.dead === undefined ? undefined : Boolean(input.dead);
	return {
		...(error !== undefined ? { error } : {}),
		...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
		...(dead !== undefined ? { dead } : {}),
	};
}
export function isEventProbeClientScope(
	value: unknown,
): value is EventProbeClientScope {
	return (
		typeof value === "string" &&
		(EVENT_PROBE_CLIENT_SCOPES as readonly string[]).includes(value)
	);
}

export function parseUpdateEventProbeConfigInput(
	value: unknown,
): UpdateEventProbeConfigInput {
	const input = assertPlainObject(value, "更新监控探针配置请求");
	const out: UpdateEventProbeConfigInput = {};
	if (input.enabled !== undefined) out.enabled = Boolean(input.enabled);
	if (input.clientLifecycleEnabled !== undefined) {
		out.clientLifecycleEnabled = Boolean(input.clientLifecycleEnabled);
	}
	if (input.cpuHighEnabled !== undefined) {
		out.cpuHighEnabled = Boolean(input.cpuHighEnabled);
	}
	if (input.memHighEnabled !== undefined) {
		out.memHighEnabled = Boolean(input.memHighEnabled);
	}
	if (input.diskHighEnabled !== undefined) {
		out.diskHighEnabled = Boolean(input.diskHighEnabled);
	}
	if (input.cpuThreshold !== undefined) {
		out.cpuThreshold = optInt(input.cpuThreshold, "cpuThreshold", 1, 100);
	}
	if (input.cpuCriticalThreshold !== undefined) {
		out.cpuCriticalThreshold = optInt(
			input.cpuCriticalThreshold,
			"cpuCriticalThreshold",
			1,
			100,
		);
	}
	if (input.memThreshold !== undefined) {
		out.memThreshold = optInt(input.memThreshold, "memThreshold", 1, 100);
	}
	if (input.memCriticalThreshold !== undefined) {
		out.memCriticalThreshold = optInt(
			input.memCriticalThreshold,
			"memCriticalThreshold",
			1,
			100,
		);
	}
	if (input.diskThreshold !== undefined) {
		out.diskThreshold = optInt(input.diskThreshold, "diskThreshold", 1, 100);
	}
	if (input.diskCriticalThreshold !== undefined) {
		out.diskCriticalThreshold = optInt(
			input.diskCriticalThreshold,
			"diskCriticalThreshold",
			1,
			100,
		);
	}
	if (input.diskMinTotalMB !== undefined) {
		out.diskMinTotalMB = optInt(
			input.diskMinTotalMB,
			"diskMinTotalMB",
			0,
			100_000_000,
		);
	}
	if (input.diskIgnoreMounts !== undefined) {
		if (!Array.isArray(input.diskIgnoreMounts)) {
			throw new EventBusProtocolError("diskIgnoreMounts 必须是字符串数组");
		}
		const seen = new Set<string>();
		const mounts: string[] = [];
		for (const raw of input.diskIgnoreMounts) {
			const m = reqString(raw, "diskIgnoreMounts[]", 256);
			if (!seen.has(m)) {
				seen.add(m);
				mounts.push(m);
			}
		}
		out.diskIgnoreMounts = mounts;
	}
	if (input.diskRearmCooldownSec !== undefined) {
		out.diskRearmCooldownSec = optInt(
			input.diskRearmCooldownSec,
			"diskRearmCooldownSec",
			0,
			86400 * 30,
		);
	}
	if (input.hysteresisPercent !== undefined) {
		out.hysteresisPercent = optInt(
			input.hysteresisPercent,
			"hysteresisPercent",
			0,
			50,
		);
	}
	if (input.rearmCooldownSec !== undefined) {
		out.rearmCooldownSec = optInt(
			input.rearmCooldownSec,
			"rearmCooldownSec",
			0,
			86400 * 7,
		);
	}
	if (input.emitRecovered !== undefined) {
		out.emitRecovered = Boolean(input.emitRecovered);
	}
	if (input.clientScope !== undefined) {
		if (!isEventProbeClientScope(input.clientScope)) {
			throw new EventBusProtocolError(
				`clientScope 必须是 ${EVENT_PROBE_CLIENT_SCOPES.join(" / ")}`,
			);
		}
		out.clientScope = input.clientScope;
	}
	if (input.clientIds !== undefined) {
		if (!Array.isArray(input.clientIds)) {
			throw new EventBusProtocolError("clientIds 必须是字符串数组");
		}
		const seen = new Set<string>();
		const list: string[] = [];
		for (const raw of input.clientIds) {
			const id = reqString(raw, "clientIds[]", 128);
			if (!seen.has(id)) {
				seen.add(id);
				list.push(id);
			}
		}
		out.clientIds = list;
	}
	if (input.systemRetentionDays !== undefined) {
		out.systemRetentionDays = optInt(
			input.systemRetentionDays,
			"systemRetentionDays",
			1,
			365,
		);
	}
	if (input.defaultRetentionDays !== undefined) {
		out.defaultRetentionDays = optInt(
			input.defaultRetentionDays,
			"defaultRetentionDays",
			1,
			365,
		);
	}
	return out;
}

export function parsePruneEventsInput(value: unknown): PruneEventsInput {
	if (value === undefined || value === null) return {};
	const input = assertPlainObject(value, "清理历史事件请求");
	const domain = optString(
		input.domain,
		"domain",
		EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH,
		DOMAIN_RE,
	);
	const type = optString(
		input.type,
		"type",
		EVENT_BUS_LIMITS.TYPE_MAX_LENGTH,
		TYPE_RE,
	);
	const beforeDays = optInt(input.beforeDays, "beforeDays", 0, 3650);
	return {
		...(domain !== undefined ? { domain } : {}),
		...(type !== undefined ? { type } : {}),
		...(beforeDays !== undefined ? { beforeDays } : {}),
	};
}

export function isEventCatalogTargetType(
	value: unknown,
): value is EventCatalogTargetType {
	return (
		typeof value === "string" &&
		(EVENT_CATALOG_TARGET_TYPES as readonly string[]).includes(value)
	);
}

export function parseUpsertEventAnnotationInput(
	value: unknown,
): UpsertEventAnnotationInput {
	const input = assertPlainObject(value, "更新目录备注请求");
	if (!isEventCatalogTargetType(input.targetType)) {
		throw new EventBusProtocolError(
			`targetType 必须是 ${EVENT_CATALOG_TARGET_TYPES.join(" / ")}`,
		);
	}
	const targetKey = reqString(input.targetKey, "targetKey", 256);
	if (typeof input.description !== "string") {
		throw new EventBusProtocolError("description 必须是字符串");
	}
	const description = input.description.trim();
	if (description.length > 500) {
		throw new EventBusProtocolError("description 长度不得超过 500 字符");
	}
	const keepEmpty =
		input.keepEmpty === undefined ? undefined : Boolean(input.keepEmpty);
	return {
		targetType: input.targetType,
		targetKey,
		description,
		...(keepEmpty !== undefined ? { keepEmpty } : {}),
	};
}
