import { Inject, Injectable } from "@nestjs/common";
import {
	EVENT_BUS_LIMITS,
	EventBusProtocolError,
	parseAckDeliveryInput,
	parseCreateEventSubscriptionInput,
	parseNackDeliveryInput,
	parsePreviewSubscriptionInput,
	parsePruneEventsInput,
	parsePublishEventInput,
	parsePullEventsInput,
	parseUpdateEventSubscriptionInput,
	parseUpsertEventAnnotationInput,
	type A2aAgentTargetConfig,
	type ActorContext,
	type DomainEventInfo,
	type EventBusBroadcastPayload,
	type EventBusCatalog,
	type EventCatalogAnnotationInfo,
	type EventCondition,
	type EventCooldownScope,
	type EventDeliveryInfo,
	type EventDeliveryStatus,
	type EventDomainSummary,
	type EventSeverity,
	type EventSourceSummary,
	type EventSubscriptionInfo,
	type EventTargetConfig,
	type EventTargetType,
	type EventTypeSummary,
	type NotificationTargetConfig,
	type PaginatedResult,
	type PreviewSubscriptionResult,
	type PruneEventsResult,
	type PublishEventResult,
	type PullEventsResult,
} from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";
import {
	getOppositeEventType,
	isRecoveryEventType,
	isTransientProneType,
	renderNotificationPreview,
} from "./dispatchers/notification.dispatcher.js";
import {
	matchAnyTopic,
	matchCondition,
	matchDomain,
	renderPromptTemplate,
} from "./event-matcher.js";
import { generateUlid } from "./ulid.js";

/** 退避阶梯（秒）：5s -> 30s -> 2m -> 10m -> 30m */
export const RETRY_BACKOFF_SECONDS = [5, 30, 120, 600, 1800] as const;

export function computeNextRetryDate(attempts: number, now = Date.now()): Date {
	const idx = Math.min(
		Math.max(0, attempts - 1),
		RETRY_BACKOFF_SECONDS.length - 1,
	);
	return new Date(now + RETRY_BACKOFF_SECONDS[idx] * 1000);
}

function safeJsonParse<T>(raw: string, fallback: T): T {
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

export function toDomainEventInfo(row: {
	id: string;
	domain: string;
	type: string;
	source: string;
	severity: string;
	subject: string | null;
	dedupeKey: string | null;
	idempotencyKey: string | null;
	correlationId: string;
	causationId: string | null;
	hopCount: number;
	payload: string;
	actorId: string | null;
	occurredAt: Date;
	createdAt: Date;
}): DomainEventInfo {
	return {
		id: row.id,
		domain: row.domain,
		type: row.type,
		source: row.source,
		severity: row.severity as EventSeverity,
		subject: row.subject,
		dedupeKey: row.dedupeKey,
		idempotencyKey: row.idempotencyKey,
		correlationId: row.correlationId,
		causationId: row.causationId,
		hopCount: row.hopCount,
		payload: safeJsonParse<Record<string, unknown>>(row.payload, {}),
		actorId: row.actorId,
		occurredAt: row.occurredAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
	};
}

export function toSubscriptionInfo(row: {
	id: string;
	name: string;
	enabled: boolean;
	domain: string;
	topicPatterns: string;
	condition: string;
	cooldownSec: number;
	cooldownScope?: string | null;
	consecutiveHits: number;
	orderedBySubject: boolean;
	settleSec?: number;
	targetType: string;
	targetConfig: string;
	maxAttempts: number;
	createdAt: Date;
	updatedAt: Date;
}): EventSubscriptionInfo {
	return {
		id: row.id,
		name: row.name,
		enabled: row.enabled,
		domain: row.domain,
		topicPatterns: safeJsonParse<string[]>(row.topicPatterns, []),
		condition: safeJsonParse<EventCondition>(row.condition, {}),
		cooldownSec: row.cooldownSec,
		cooldownScope: (row.cooldownScope ?? "dedupeKey") as EventCooldownScope,
		consecutiveHits: row.consecutiveHits,
		orderedBySubject: row.orderedBySubject,
		settleSec: row.settleSec ?? 0,
		targetType: row.targetType as EventTargetType,
		targetConfig: safeJsonParse<EventTargetConfig>(row.targetConfig, {}),
		maxAttempts: row.maxAttempts,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export function toDeliveryInfo(row: {
	id: string;
	eventId: string;
	subscriptionId: string;
	targetType: string;
	status: string;
	attempts: number;
	nextRetryAt: Date | null;
	leaseOwner: string | null;
	leaseExpiresAt: Date | null;
	taskId: string | null;
	responseSummary: string | null;
	lastError: string | null;
	ackedAt: Date | null;
	createdAt: Date;
	updatedAt: Date;
	subscription?: { name: string } | null;
	event?: Parameters<typeof toDomainEventInfo>[0] | null;
}): EventDeliveryInfo {
	return {
		id: row.id,
		eventId: row.eventId,
		subscriptionId: row.subscriptionId,
		...(row.subscription ? { subscriptionName: row.subscription.name } : {}),
		targetType: row.targetType as EventTargetType,
		status: row.status as EventDeliveryStatus,
		attempts: row.attempts,
		nextRetryAt: row.nextRetryAt ? row.nextRetryAt.toISOString() : null,
		leaseOwner: row.leaseOwner,
		leaseExpiresAt: row.leaseExpiresAt
			? row.leaseExpiresAt.toISOString()
			: null,
		taskId: row.taskId,
		responseSummary: row.responseSummary,
		lastError: row.lastError,
		ackedAt: row.ackedAt ? row.ackedAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
		...(row.event ? { event: toDomainEventInfo(row.event) } : {}),
	};
}

export interface ListEventsFilter {
	domain?: string;
	type?: string;
	source?: string;
	subject?: string;
	severity?: string;
	since?: string;
	page?: number;
	pageSize?: number;
}

export interface ListDeliveriesFilter {
	eventId?: string;
	subscriptionId?: string;
	status?: string;
	targetType?: string;
	page?: number;
	pageSize?: number;
}

@Injectable()
export class EventBusService {
	private wakeWorkerHook: (() => void) | null = null;
	private broadcastHook: ((payload: EventBusBroadcastPayload) => void) | null =
		null;

	constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

	/** 由 EventDeliveryWorker 在初始化时绑定，用于新投递入库后即时唤醒。 */
	bindWakeWorker(hook: () => void): void {
		this.wakeWorkerHook = hook;
	}

	/** 由 AppGateway 在 afterInit 时绑定，用于向 /app 浏览器推送实时事件。 */
	bindBroadcast(hook: (payload: EventBusBroadcastPayload) => void): void {
		this.broadcastHook = hook;
	}

	// ── 事件发布与扇出 ──

	async publish(
		rawInput: unknown,
		actor?: ActorContext | null,
		nowDate = new Date(),
	): Promise<PublishEventResult> {
		const input = parsePublishEventInput(rawInput);

		// 幂等键防重
		if (input.idempotencyKey) {
			const existing = await this.prisma.domainEvent.findUnique({
				where: { idempotencyKey: input.idempotencyKey },
			});
			if (existing) {
				return {
					event: toDomainEventInfo(existing),
					deduplicated: true,
					matchedSubscriptions: 0,
					createdDeliveries: 0,
				};
			}
		}

		const id = generateUlid(nowDate.getTime());
		const domain = input.domain ?? "default";
		const dedupeKey =
			input.dedupeKey ?? `${domain}:${input.type}:${input.subject ?? ""}`;
		const correlationId = input.correlationId ?? id;
		const occurredAt = input.occurredAt ? new Date(input.occurredAt) : nowDate;

		const createdRow = await this.prisma.domainEvent.create({
			data: {
				id,
				domain,
				type: input.type,
				source: input.source,
				severity: input.severity ?? "info",
				subject: input.subject ?? null,
				dedupeKey,
				idempotencyKey: input.idempotencyKey ?? null,
				correlationId,
				causationId: input.causationId ?? null,
				hopCount: input.hopCount ?? 0,
				payload: JSON.stringify(input.payload ?? {}),
				actorId: actor?.identityId ?? null,
				occurredAt,
				createdAt: nowDate,
			},
		});

		const event = toDomainEventInfo(createdRow);

		// 匹配该业务区及全域("*")的启用订阅
		const candidates = await this.prisma.eventSubscription.findMany({
			where: {
				enabled: true,
				domain: { in: ["*", domain] },
			},
		});

		let matchedSubscriptions = 0;
		let createdDeliveries = 0;
		let hasPushDelivery = false;

		for (const subRow of candidates) {
			const sub = toSubscriptionInfo(subRow);
			if (!matchDomain(sub.domain, event.domain)) continue;
			if (!matchAnyTopic(sub.topicPatterns, event.type)) continue;
			if (!matchCondition(sub.condition, event)) continue;

			matchedSubscriptions += 1;

			// A2A 防环熔断：事件本身已落库审计，但不再触发下一跳 Agent
			if (
				sub.targetType === "a2a_agent" &&
				event.hopCount >= EVENT_BUS_LIMITS.MAX_HOP_COUNT
			) {
				continue;
			}

			// 延迟静默窗口（ADR-0084）：恢复事件先检查同 subject 是否有未过期的待投递瞬断事件
			if (sub.settleSec > 0 && event.subject && isRecoveryEventType(event.type)) {
				const oppositeType = getOppositeEventType(event.type);
				const unsettled = oppositeType
					? await this.prisma.eventDelivery.findFirst({
							where: {
								subscriptionId: sub.id,
								status: "pending",
								attempts: 0,
								nextRetryAt: { gt: nowDate },
								event: { subject: event.subject, type: oppositeType },
							},
							orderBy: { id: "desc" },
							select: { id: true },
						})
					: null;
				if (unsettled) {
					const cancelled = await this.prisma.eventDelivery.updateMany({
						where: { id: unsettled.id, status: "pending" },
						data: {
							status: "acked",
							ackedAt: nowDate,
							nextRetryAt: null,
							responseSummary: "suppressed: settled before delay elapsed",
						},
					});
					if (cancelled.count > 0) {
						if (sub.cooldownSec > 0) {
							const ruleStateKey = this.resolveRuleStateKey(
								sub.cooldownScope,
								event.subject,
								dedupeKey,
							);
							await this.prisma.eventRuleState.updateMany({
								where: { subscriptionId: sub.id, dedupeKey: ruleStateKey },
								data: { lastTriggeredAt: null },
							});
						}
						await this.prisma.eventDelivery.create({
							data: {
								id: generateUlid(nowDate.getTime()),
								eventId: event.id,
								subscriptionId: sub.id,
								targetType: sub.targetType,
								status: "acked",
								attempts: 0,
								ackedAt: nowDate,
								responseSummary: "suppressed: settled within window",
								createdAt: nowDate,
							},
						});
						createdDeliveries += 1;
						continue;
					}
				}
			}

			// 防抖冷却与连续命中判定（按 cooldownScope 选择状态键）
			const ruleStateKey = this.resolveRuleStateKey(
				sub.cooldownScope,
				event.subject,
				dedupeKey,
			);
			const shouldTrigger = await this.evaluateRuleState(
				sub.id,
				ruleStateKey,
				sub.consecutiveHits,
				sub.cooldownSec,
				nowDate,
			);
			if (!shouldTrigger) continue;

			const settleDelay =
				sub.settleSec > 0 && isTransientProneType(event.type);
			await this.prisma.eventDelivery.create({
				data: {
					id: generateUlid(nowDate.getTime()),
					eventId: event.id,
					subscriptionId: sub.id,
					targetType: sub.targetType,
					status: "pending",
					attempts: 0,
					...(settleDelay
						? { nextRetryAt: new Date(nowDate.getTime() + sub.settleSec * 1000) }
						: {}),
					createdAt: nowDate,
				},
			});
			createdDeliveries += 1;
			if (
				!settleDelay &&
				(sub.targetType === "a2a_agent" ||
					sub.targetType === "webhook" ||
					sub.targetType === "notification")
			) {
				hasPushDelivery = true;
			}
		}

		if (hasPushDelivery && this.wakeWorkerHook) {
			try {
				this.wakeWorkerHook();
			} catch {
				// 唤醒失败不阻断发布，由 5s 兜底轮询接管
			}
		}

		if (this.broadcastHook) {
			try {
				this.broadcastHook({
					event,
					matchedSubscriptions,
					createdDeliveries,
				});
			} catch {
				// 广播失败不影响事件落库
			}
		}

		return {
			event,
			deduplicated: false,
			matchedSubscriptions,
			createdDeliveries,
		};
	}

	private resolveRuleStateKey(
		scope: EventCooldownScope,
		subject: string | null,
		dedupeKey: string,
	): string {
		if (scope === "subscription") return "subscription:*";
		if (scope === "subject") {
			return subject ? `subject:${subject}` : dedupeKey;
		}
		return dedupeKey;
	}

	private async evaluateRuleState(
		subscriptionId: string,
		dedupeKey: string,
		consecutiveHits: number,
		cooldownSec: number,
		now: Date,
	): Promise<boolean> {
		if (consecutiveHits <= 1 && cooldownSec <= 0) {
			return true;
		}

		const prev = await this.prisma.eventRuleState.findUnique({
			where: {
				subscriptionId_dedupeKey: { subscriptionId, dedupeKey },
			},
		});

		const nextConsecutive = (prev?.consecutive ?? 0) + 1;

		// 未达到连续命中次数门槛
		if (nextConsecutive < consecutiveHits) {
			await this.prisma.eventRuleState.upsert({
				where: {
					subscriptionId_dedupeKey: { subscriptionId, dedupeKey },
				},
				create: {
					subscriptionId,
					dedupeKey,
					consecutive: nextConsecutive,
					lastEventAt: now,
					lastTriggeredAt: prev?.lastTriggeredAt ?? null,
				},
				update: {
					consecutive: nextConsecutive,
					lastEventAt: now,
				},
			});
			return false;
		}

		// 冷却期内不重复触发
		if (
			cooldownSec > 0 &&
			prev?.lastTriggeredAt &&
			now.getTime() - prev.lastTriggeredAt.getTime() < cooldownSec * 1000
		) {
			await this.prisma.eventRuleState.upsert({
				where: {
					subscriptionId_dedupeKey: { subscriptionId, dedupeKey },
				},
				create: {
					subscriptionId,
					dedupeKey,
					consecutive: nextConsecutive,
					lastEventAt: now,
					lastTriggeredAt: prev.lastTriggeredAt,
				},
				update: {
					consecutive: nextConsecutive,
					lastEventAt: now,
				},
			});
			return false;
		}

		// 命中触发：重置连击计数并更新 lastTriggeredAt
		await this.prisma.eventRuleState.upsert({
			where: {
				subscriptionId_dedupeKey: { subscriptionId, dedupeKey },
			},
			create: {
				subscriptionId,
				dedupeKey,
				consecutive: 0,
				lastEventAt: now,
				lastTriggeredAt: now,
			},
			update: {
				consecutive: 0,
				lastEventAt: now,
				lastTriggeredAt: now,
			},
		});
		return true;
	}

	/**
	 * 重置某 dedupeKey 在全部订阅上的连击计数（供内置探针在指标回落正常值时调用，防止跨时段偶发毛刺累加）。
	 */
	async resetConsecutiveState(dedupeKey: string): Promise<number> {
		const res = await this.prisma.eventRuleState.updateMany({
			where: { dedupeKey, consecutive: { gt: 0 } },
			data: { consecutive: 0 },
		});
		return res.count;
	}

	// ── 事件查询 ──

	async listEvents(
		filter: ListEventsFilter = {},
	): Promise<PaginatedResult<DomainEventInfo>> {
		const page = Math.max(1, filter.page ?? 1);
		const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 20));
		const where: Record<string, unknown> = {};
		if (filter.domain) where.domain = filter.domain;
		if (filter.type) where.type = filter.type;
		if (filter.source) where.source = filter.source;
		if (filter.subject) where.subject = filter.subject;
		if (filter.severity) where.severity = filter.severity;
		if (filter.since) {
			const ts = Date.parse(filter.since);
			if (!Number.isNaN(ts)) {
				where.createdAt = { gte: new Date(ts) };
			}
		}

		const [total, rows] = await Promise.all([
			this.prisma.domainEvent.count({ where }),
			this.prisma.domainEvent.findMany({
				where,
				orderBy: { id: "desc" },
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
		]);

		return {
			data: rows.map(toDomainEventInfo),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	async getEvent(eventId: string): Promise<DomainEventInfo> {
		const row = await this.prisma.domainEvent.findUnique({
			where: { id: eventId },
		});
		if (!row) {
			throw new EventBusProtocolError(
				`事件不存在: ${eventId}`,
				"EVENT_NOT_FOUND",
			);
		}
		return toDomainEventInfo(row);
	}

	// ── 订阅管理 ──

	async listSubscriptions(filter?: {
		domain?: string;
		targetType?: string;
		enabled?: boolean;
	}): Promise<EventSubscriptionInfo[]> {
		const where: Record<string, unknown> = {};
		if (filter?.domain) where.domain = filter.domain;
		if (filter?.targetType) where.targetType = filter.targetType;
		if (filter?.enabled !== undefined) where.enabled = filter.enabled;

		const rows = await this.prisma.eventSubscription.findMany({
			where,
			orderBy: { createdAt: "desc" },
		});
		return rows.map(toSubscriptionInfo);
	}

	async getSubscription(idOrName: string): Promise<EventSubscriptionInfo> {
		const row = await this.prisma.eventSubscription.findFirst({
			where: { OR: [{ id: idOrName }, { name: idOrName }] },
		});
		if (!row) {
			throw new EventBusProtocolError(
				`订阅不存在: ${idOrName}`,
				"EVENT_SUBSCRIPTION_NOT_FOUND",
			);
		}
		return toSubscriptionInfo(row);
	}

	async createSubscription(rawInput: unknown): Promise<EventSubscriptionInfo> {
		const input = parseCreateEventSubscriptionInput(rawInput);
		const dup = await this.prisma.eventSubscription.findUnique({
			where: { name: input.name },
		});
		if (dup) {
			throw new EventBusProtocolError(
				`订阅名称已存在: ${input.name}`,
				"EVENT_SUBSCRIPTION_CONFLICT",
			);
		}
		const row = await this.prisma.eventSubscription.create({
			data: {
				id: generateUlid(),
				name: input.name,
				enabled: input.enabled ?? true,
				domain: input.domain ?? "*",
				topicPatterns: JSON.stringify(input.topicPatterns),
				condition: JSON.stringify(input.condition ?? {}),
				cooldownSec: input.cooldownSec ?? 0,
				cooldownScope: input.cooldownScope ?? "dedupeKey",
				consecutiveHits: input.consecutiveHits ?? 1,
				orderedBySubject: input.orderedBySubject ?? false,
				settleSec: input.settleSec ?? 0,
				targetType: input.targetType,
				targetConfig: JSON.stringify(input.targetConfig),
				maxAttempts: input.maxAttempts ?? 5,
			},
		});
		return toSubscriptionInfo(row);
	}

	async updateSubscription(
		idOrName: string,
		rawInput: unknown,
	): Promise<EventSubscriptionInfo> {
		const existing = await this.getSubscription(idOrName);
		const patch = parseUpdateEventSubscriptionInput(
			rawInput,
			existing.targetType,
		);
		if (patch.name && patch.name !== existing.name) {
			const dup = await this.prisma.eventSubscription.findUnique({
				where: { name: patch.name },
			});
			if (dup) {
				throw new EventBusProtocolError(
					`订阅名称已存在: ${patch.name}`,
					"EVENT_SUBSCRIPTION_CONFLICT",
				);
			}
		}
		const row = await this.prisma.eventSubscription.update({
			where: { id: existing.id },
			data: {
				...(patch.name !== undefined ? { name: patch.name } : {}),
				...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
				...(patch.domain !== undefined ? { domain: patch.domain } : {}),
				...(patch.topicPatterns !== undefined
					? { topicPatterns: JSON.stringify(patch.topicPatterns) }
					: {}),
				...(patch.condition !== undefined
					? { condition: JSON.stringify(patch.condition) }
					: {}),
				...(patch.cooldownSec !== undefined
					? { cooldownSec: patch.cooldownSec }
					: {}),
				...(patch.cooldownScope !== undefined
					? { cooldownScope: patch.cooldownScope }
					: {}),
				...(patch.consecutiveHits !== undefined
					? { consecutiveHits: patch.consecutiveHits }
					: {}),
				...(patch.orderedBySubject !== undefined
					? { orderedBySubject: patch.orderedBySubject }
					: {}),
				...(patch.settleSec !== undefined
					? { settleSec: patch.settleSec }
					: {}),
				...(patch.targetConfig !== undefined
					? { targetConfig: JSON.stringify(patch.targetConfig) }
					: {}),
				...(patch.maxAttempts !== undefined
					? { maxAttempts: patch.maxAttempts }
					: {}),
			},
		});
		return toSubscriptionInfo(row);
	}

	async deleteSubscription(idOrName: string): Promise<{ deleted: true; id: string }> {
		const existing = await this.getSubscription(idOrName);
		await this.prisma.eventSubscription.delete({ where: { id: existing.id } });
		return { deleted: true, id: existing.id };
	}

	async previewSubscription(
		rawInput: unknown,
		now = new Date(),
	): Promise<PreviewSubscriptionResult> {
		const input = parsePreviewSubscriptionInput(rawInput);
		let event: DomainEventInfo;
		if (input.eventId) {
			event = await this.getEvent(input.eventId);
		} else {
			const sample = input.sampleEvent!;
			const occurredAt = sample.occurredAt ?? now.toISOString();
			event = {
				id: "preview",
				domain: sample.domain ?? "default",
				type: sample.type,
				source: sample.source ?? "preview",
				severity: sample.severity ?? "info",
				subject: sample.subject ?? null,
				dedupeKey: sample.dedupeKey ?? null,
				idempotencyKey: sample.idempotencyKey ?? null,
				correlationId: sample.correlationId ?? "preview",
				causationId: sample.causationId ?? null,
				hopCount: sample.hopCount ?? 0,
				payload: sample.payload ?? {},
				actorId: null,
				occurredAt,
				createdAt: now.toISOString(),
			};
		}

		const domainMatched = matchDomain(input.domain ?? "*", event.domain);
		const topicMatched = matchAnyTopic(input.topicPatterns, event.type);
		const conditionMatched = matchCondition(input.condition ?? {}, event);
		const matched = domainMatched && topicMatched && conditionMatched;

		if (input.targetType === "notification") {
			const renderedNotification = renderNotificationPreview(
				event,
				input.targetConfig as NotificationTargetConfig,
			);
			return {
				event,
				domainMatched,
				topicMatched,
				conditionMatched,
				matched,
				renderedNotification,
			};
		}

		if (input.targetType === "a2a_agent") {
			const cfg = input.targetConfig as A2aAgentTargetConfig;
			return {
				event,
				domainMatched,
				topicMatched,
				conditionMatched,
				matched,
				renderedPrompt: renderPromptTemplate(cfg.promptTemplate, event),
			};
		}

		return {
			event,
			domainMatched,
			topicMatched,
			conditionMatched,
			matched,
		};
	}
	// ── 投递查询 & Pull / ACK / NACK / Replay ──

	async listDeliveries(
		filter: ListDeliveriesFilter = {},
	): Promise<PaginatedResult<EventDeliveryInfo>> {
		const page = Math.max(1, filter.page ?? 1);
		const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 20));
		const where: Record<string, unknown> = {};
		if (filter.eventId) where.eventId = filter.eventId;
		if (filter.subscriptionId) where.subscriptionId = filter.subscriptionId;
		if (filter.status) where.status = filter.status;
		if (filter.targetType) where.targetType = filter.targetType;

		const [total, rows] = await Promise.all([
			this.prisma.eventDelivery.count({ where }),
			this.prisma.eventDelivery.findMany({
				where,
				include: {
					subscription: { select: { name: true } },
					event: true,
				},
				orderBy: { id: "desc" },
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
		]);

		return {
			data: rows.map(toDeliveryInfo),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	/** 回收租约已过期的 Pull 投递：未超 maxAttempts 退回 pending，超限转 dead。 */
	async reclaimExpiredLeases(now = new Date()): Promise<number> {
		const expired = await this.prisma.eventDelivery.findMany({
			where: {
				status: "leased",
				leaseExpiresAt: { lte: now },
			},
			include: { subscription: { select: { maxAttempts: true } } },
			take: 200,
		});
		let count = 0;
		for (const row of expired) {
			const isDead = row.attempts >= row.subscription.maxAttempts;
			const updated = await this.prisma.eventDelivery.updateMany({
				where: {
					id: row.id,
					status: "leased",
					leaseExpiresAt: { lte: now },
				},
				data: {
					status: isDead ? "dead" : "pending",
					leaseOwner: null,
					leaseExpiresAt: null,
					nextRetryAt: isDead ? null : now,
					lastError: "Pull lease expired without ACK",
				},
			});
			count += updated.count;
		}
		return count;
	}

	async pullQueue(
		queueNameOrId: string,
		rawInput: unknown,
		actor?: ActorContext | null,
		now = new Date(),
	): Promise<PullEventsResult> {
		const sub = await this.getSubscription(queueNameOrId);
		if (sub.targetType !== "pull_queue") {
			throw new EventBusProtocolError(
				`订阅 ${sub.name} 的 targetType 为 ${sub.targetType}，不可执行 pull`,
				"EVENT_SUBSCRIPTION_TYPE_MISMATCH",
			);
		}
		const input = parsePullEventsInput(rawInput);
		const limit = input.limit ?? EVENT_BUS_LIMITS.PULL_LIMIT_DEFAULT;
		const defaultLeaseSec =
			"leaseSec" in sub.targetConfig && sub.targetConfig.leaseSec
				? sub.targetConfig.leaseSec
				: EVENT_BUS_LIMITS.LEASE_SEC_DEFAULT;
		const leaseSec = input.leaseSec ?? defaultLeaseSec;
		const leaseOwner =
			input.consumer ??
			actor?.credentialId ??
			actor?.displayName ??
			"anonymous";

		// 先回收该队列下已过期租约
		await this.reclaimExpiredLeases(now);

		// 若开启按 subject 保序，找出当前已被占用（running/未过期 leased）的 subject 集合
		const busySubjects = new Set<string>();
		if (sub.orderedBySubject) {
			const inflight = await this.prisma.eventDelivery.findMany({
				where: {
					subscriptionId: sub.id,
					status: { in: ["running", "leased"] },
				},
				include: { event: { select: { subject: true } } },
			});
			for (const item of inflight) {
				if (item.event.subject) busySubjects.add(item.event.subject);
			}
		}

		// 候选 pending（按 id 升序即时间顺序 FIFO）
		const candidates = await this.prisma.eventDelivery.findMany({
			where: {
				subscriptionId: sub.id,
				status: "pending",
				OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
			},
			include: { event: true },
			orderBy: { id: "asc" },
			take: Math.min(200, limit * 4),
		});

		const leaseExpiresAt = new Date(now.getTime() + leaseSec * 1000);
		const deliveries: PullEventsResult["deliveries"] = [];

		for (const cand of candidates) {
			if (deliveries.length >= limit) break;
			const subj = cand.event.subject;
			if (sub.orderedBySubject && subj) {
				if (busySubjects.has(subj)) continue;
				busySubjects.add(subj);
			}

			// 乐观条件更新，防并发 pull 抢同一条
			const claimed = await this.prisma.eventDelivery.updateMany({
				where: {
					id: cand.id,
					status: "pending",
				},
				data: {
					status: "leased",
					attempts: { increment: 1 },
					leaseOwner,
					leaseExpiresAt,
					nextRetryAt: null,
				},
			});
			if (claimed.count === 0) continue;

			deliveries.push({
				deliveryId: cand.id,
				subscriptionId: sub.id,
				subscriptionName: sub.name,
				attempts: cand.attempts + 1,
				leaseOwner,
				leaseExpiresAt: leaseExpiresAt.toISOString(),
				event: toDomainEventInfo(cand.event),
			});
		}

		return {
			queue: sub.name,
			deliveries,
		};
	}

	async ackDelivery(
		deliveryId: string,
		rawInput: unknown,
		now = new Date(),
	): Promise<EventDeliveryInfo> {
		const input = parseAckDeliveryInput(rawInput);
		const existing = await this.prisma.eventDelivery.findUnique({
			where: { id: deliveryId },
			include: { subscription: { select: { name: true } } },
		});
		if (!existing) {
			throw new EventBusProtocolError(
				`投递记录不存在: ${deliveryId}`,
				"EVENT_DELIVERY_NOT_FOUND",
			);
		}
		if (existing.status === "acked") {
			return toDeliveryInfo(existing);
		}
		if (existing.status !== "leased" && existing.status !== "running") {
			throw new EventBusProtocolError(
				`投递状态为 ${existing.status}，无法 ACK`,
				"EVENT_DELIVERY_STATE_INVALID",
			);
		}

		const updated = await this.prisma.eventDelivery.update({
			where: { id: deliveryId },
			data: {
				status: "acked",
				ackedAt: now,
				leaseExpiresAt: null,
				nextRetryAt: null,
				responseSummary: input.summary ?? existing.responseSummary,
			},
			include: { subscription: { select: { name: true } } },
		});
		return toDeliveryInfo(updated);
	}

	async nackDelivery(
		deliveryId: string,
		rawInput: unknown,
		now = new Date(),
	): Promise<EventDeliveryInfo> {
		const input = parseNackDeliveryInput(rawInput);
		const existing = await this.prisma.eventDelivery.findUnique({
			where: { id: deliveryId },
			include: {
				subscription: { select: { name: true, maxAttempts: true } },
			},
		});
		if (!existing) {
			throw new EventBusProtocolError(
				`投递记录不存在: ${deliveryId}`,
				"EVENT_DELIVERY_NOT_FOUND",
			);
		}
		if (existing.status !== "leased" && existing.status !== "running") {
			throw new EventBusProtocolError(
				`投递状态为 ${existing.status}，无法 NACK`,
				"EVENT_DELIVERY_STATE_INVALID",
			);
		}

		const isDead =
			input.dead === true ||
			existing.attempts >= existing.subscription.maxAttempts;
		const nextRetryAt = isDead
			? null
			: input.retryAfterSec !== undefined
				? new Date(now.getTime() + input.retryAfterSec * 1000)
				: computeNextRetryDate(existing.attempts, now.getTime());

		const updated = await this.prisma.eventDelivery.update({
			where: { id: deliveryId },
			data: {
				status: isDead ? "dead" : "pending",
				leaseOwner: null,
				leaseExpiresAt: null,
				nextRetryAt,
				lastError: input.error ?? "NACK by consumer",
			},
			include: { subscription: { select: { name: true } } },
		});
		return toDeliveryInfo(updated);
	}

	async replayDelivery(deliveryId: string): Promise<EventDeliveryInfo> {
		const existing = await this.prisma.eventDelivery.findUnique({
			where: { id: deliveryId },
			include: { subscription: { select: { name: true } } },
		});
		if (!existing) {
			throw new EventBusProtocolError(
				`投递记录不存在: ${deliveryId}`,
				"EVENT_DELIVERY_NOT_FOUND",
			);
		}
		if (existing.status !== "dead" && existing.status !== "failed") {
			throw new EventBusProtocolError(
				`仅 dead 或 failed 投递可重放（当前状态: ${existing.status}）`,
				"EVENT_DELIVERY_STATE_INVALID",
			);
		}
		const updated = await this.prisma.eventDelivery.update({
			where: { id: deliveryId },
			data: {
				status: "pending",
				attempts: 0,
				nextRetryAt: null,
				leaseOwner: null,
				leaseExpiresAt: null,
				lastError: null,
			},
			include: { subscription: { select: { name: true } } },
		});
		if (
			(updated.targetType === "a2a_agent" ||
				updated.targetType === "webhook" ||
				updated.targetType === "notification") &&
			this.wakeWorkerHook
		) {
			try {
				this.wakeWorkerHook();
			} catch {
				// 忽略即时唤醒异常
			}
		}
		return toDeliveryInfo(updated);
	}

	/** 清理超过保留天数的历史事件（级联删除关联 EventDelivery）。 */
	async pruneExpiredEvents(retentionDays = 30, now = new Date()): Promise<number> {
		const cutoff = new Date(now.getTime() - retentionDays * 86400 * 1000);
		const res = await this.prisma.domainEvent.deleteMany({
			where: { createdAt: { lt: cutoff } },
		});
		return res.count;
	}

	/** 按域分档保留天数清理过期事件（system 监控域与常规业务域独立 TTL）。 */
	async pruneByRetentionPolicy(
		systemRetentionDays = 7,
		defaultRetentionDays = 30,
		now = new Date(),
	): Promise<number> {
		const sysCutoff = new Date(
			now.getTime() - systemRetentionDays * 86400 * 1000,
		);
		const defCutoff = new Date(
			now.getTime() - defaultRetentionDays * 86400 * 1000,
		);
		const [sysRes, defRes] = await Promise.all([
			this.prisma.domainEvent.deleteMany({
				where: { domain: "system", createdAt: { lt: sysCutoff } },
			}),
			this.prisma.domainEvent.deleteMany({
				where: { domain: { not: "system" }, createdAt: { lt: defCutoff } },
			}),
		]);
		return sysRes.count + defRes.count;
	}

	/** 按条件手动清理历史领域事件（用于治理噪点告警或过期流水）。 */
	async pruneEvents(
		rawInput: unknown,
		now = new Date(),
	): Promise<PruneEventsResult> {
		const input = parsePruneEventsInput(rawInput);
		if (
			input.domain === undefined &&
			input.type === undefined &&
			input.beforeDays === undefined
		) {
			throw new EventBusProtocolError(
				"清理历史事件必须至少指定 domain、type 或 beforeDays 之一",
			);
		}
		const where: Record<string, unknown> = {};
		if (input.domain !== undefined) where.domain = input.domain;
		if (input.type !== undefined) where.type = input.type;
		if (input.beforeDays !== undefined && input.beforeDays > 0) {
			where.createdAt = {
				lt: new Date(now.getTime() - input.beforeDays * 86400 * 1000),
			};
		}
		const res = await this.prisma.domainEvent.deleteMany({ where });
		return { deletedCount: res.count };
	}

	/** 更新或清空目录项（domain / source / type）的可选人类备注（keepEmpty=true 时保留预登记占位）。 */
	async upsertCatalogAnnotation(
		rawInput: unknown,
	): Promise<EventCatalogAnnotationInfo> {
		const input = parseUpsertEventAnnotationInput(rawInput);
		if (!input.description && !input.keepEmpty) {
			await this.prisma.eventCatalogAnnotation.deleteMany({
				where: {
					targetType: input.targetType,
					targetKey: input.targetKey,
				},
			});
			return {
				targetType: input.targetType,
				targetKey: input.targetKey,
				description: "",
				updatedAt: new Date().toISOString(),
			};
		}
		const saved = await this.prisma.eventCatalogAnnotation.upsert({
			where: {
				targetType_targetKey: {
					targetType: input.targetType,
					targetKey: input.targetKey,
				},
			},
			create: {
				targetType: input.targetType,
				targetKey: input.targetKey,
				description: input.description,
			},
			update: {
				description: input.description,
			},
		});
		return {
			targetType: saved.targetType as EventCatalogAnnotationInfo["targetType"],
			targetKey: saved.targetKey,
			description: saved.description,
			updatedAt: saved.updatedAt.toISOString(),
		};
	}

	/** 聚合盘点全库业务区（domains）、生产端（sources）与主题目录（types）。 */
	async getCatalog(now = new Date()): Promise<EventBusCatalog> {
		const cutoff24h = new Date(now.getTime() - 24 * 3600 * 1000);
		const [
			domainGroups,
			sourceGroups,
			recentSourceGroups,
			typeGroups,
			subscriptions,
			annotations,
		] = await Promise.all([
			this.prisma.domainEvent.groupBy({
				by: ["domain"],
				_count: { _all: true },
				_max: { occurredAt: true },
			}),
			this.prisma.domainEvent.groupBy({
				by: ["source"],
				_count: { _all: true },
				_max: { occurredAt: true },
			}),
			this.prisma.domainEvent.groupBy({
				by: ["source"],
				where: { occurredAt: { gte: cutoff24h } },
				_count: { _all: true },
			}),
			this.prisma.domainEvent.groupBy({
				by: ["domain", "type", "source"],
				_count: { _all: true },
				_max: { occurredAt: true },
			}),
			this.prisma.eventSubscription.findMany({
				select: { domain: true, enabled: true },
			}),
			this.prisma.eventCatalogAnnotation.findMany(),
		]);

		const annotationMap = new Map<string, string>();
		for (const ann of annotations) {
			if (ann.description) {
				annotationMap.set(`${ann.targetType}:${ann.targetKey}`, ann.description);
			}
		}

		const recent24hBySource = new Map<string, number>();
		for (const row of recentSourceGroups) {
			recent24hBySource.set(row.source, row._count._all);
		}

		// 按 (domain, type) 合并不同 source，并查出最近一条事件获取 lastSeverity 与 sampleSubject
		const typeMap = new Map<
			string,
			{
				domain: string;
				type: string;
				eventCount: number;
				sources: Set<string>;
				lastEventAt: Date | null;
			}
		>();
		const sourcesByDomain = new Map<string, Set<string>>();
		const typesByDomain = new Map<string, Set<string>>();
		const domainsBySource = new Map<string, Set<string>>();
		const typesBySource = new Map<string, Set<string>>();

		for (const row of typeGroups) {
			const dtKey = `${row.domain}:${row.type}`;
			let entry = typeMap.get(dtKey);
			if (!entry) {
				entry = {
					domain: row.domain,
					type: row.type,
					eventCount: 0,
					sources: new Set<string>(),
					lastEventAt: null,
				};
				typeMap.set(dtKey, entry);
			}
			entry.eventCount += row._count._all;
			entry.sources.add(row.source);
			const maxAt = row._max.occurredAt;
			if (maxAt && (!entry.lastEventAt || maxAt > entry.lastEventAt)) {
				entry.lastEventAt = maxAt;
			}

			if (!sourcesByDomain.has(row.domain)) sourcesByDomain.set(row.domain, new Set());
			sourcesByDomain.get(row.domain)!.add(row.source);

			if (!typesByDomain.has(row.domain)) typesByDomain.set(row.domain, new Set());
			typesByDomain.get(row.domain)!.add(row.type);

			if (!domainsBySource.has(row.source)) domainsBySource.set(row.source, new Set());
			domainsBySource.get(row.source)!.add(row.domain);

			if (!typesBySource.has(row.source)) typesBySource.set(row.source, new Set());
			typesBySource.get(row.source)!.add(row.type);
		}

		const latestSamples = await Promise.all(
			Array.from(typeMap.values()).map((t) =>
				this.prisma.domainEvent.findFirst({
					where: { domain: t.domain, type: t.type },
					orderBy: { id: "desc" },
					select: {
						domain: true,
						type: true,
						severity: true,
						subject: true,
					},
				}),
			),
		);
		const sampleByDtKey = new Map<
			string,
			{ severity: EventSeverity; subject: string | null }
		>();
		for (const s of latestSamples) {
			if (s) {
				sampleByDtKey.set(`${s.domain}:${s.type}`, {
					severity: s.severity as EventSeverity,
					subject: s.subject,
				});
			}
		}

		// 汇总订阅数（包含仅存在于订阅规则中、尚未收到事件的 domain）
		const allDomains = new Set<string>();
		for (const d of domainGroups) allDomains.add(d.domain);
		for (const sub of subscriptions) {
			if (sub.domain && sub.domain !== "*") allDomains.add(sub.domain);
		}
		for (const ann of annotations) {
			if (ann.targetType === "domain" && ann.targetKey !== "*") {
				allDomains.add(ann.targetKey);
			}
		}

		const domainStatsMap = new Map<
			string,
			{ eventCount: number; lastEventAt: Date | null }
		>();
		for (const d of domainGroups) {
			domainStatsMap.set(d.domain, {
				eventCount: d._count._all,
				lastEventAt: d._max.occurredAt,
			});
		}

		const domains: EventDomainSummary[] = Array.from(allDomains)
			.map((domain) => {
				const st = domainStatsMap.get(domain);
				const matchingSubs = subscriptions.filter(
					(s) => s.domain === domain || s.domain === "*",
				);
				const dTypes = Array.from(typesByDomain.get(domain) ?? []).sort();
				const dSources = Array.from(sourcesByDomain.get(domain) ?? []).sort();
				return {
					domain,
					eventCount: st?.eventCount ?? 0,
					subscriptionCount: matchingSubs.length,
					enabledSubscriptionCount: matchingSubs.filter((s) => s.enabled).length,
					typeCount: dTypes.length,
					sourceCount: dSources.length,
					types: dTypes,
					sources: dSources,
					lastEventAt: st?.lastEventAt ? st.lastEventAt.toISOString() : null,
					description: annotationMap.get(`domain:${domain}`) ?? null,
				};
			})
			.sort((a, b) => b.eventCount - a.eventCount || a.domain.localeCompare(b.domain));

		const BUILTIN_SOURCES: Record<
			string,
			{ domains: string[]; types: string[]; defaultDescription: string }
		> = {
			"vcpdeck:client-gateway": {
				domains: ["system"],
				types: ["client.online", "client.offline"],
				defaultDescription: "内置网关探针（节点上下线生命周期）",
			},
			"vcpdeck:heartbeat": {
				domains: ["system"],
				types: [
					"client.cpu.high",
					"client.cpu.recovered",
					"client.mem.high",
					"client.mem.recovered",
					"client.disk.high",
					"client.disk.recovered",
				],
				defaultDescription: "内置心跳探针（CPU / 内存 / 磁盘阈值与恢复）",
			},
		};

		const sourceStatsMap = new Map<
			string,
			{ eventCount: number; lastEventAt: Date | null }
		>();
		for (const s of sourceGroups) {
			sourceStatsMap.set(s.source, {
				eventCount: s._count._all,
				lastEventAt: s._max.occurredAt,
			});
		}

		const registeredSourceSet = new Set<string>();
		for (const ann of annotations) {
			if (ann.targetType === "source" && ann.targetKey.trim()) {
				registeredSourceSet.add(ann.targetKey.trim());
			}
		}

		const allSources = new Set<string>([
			...Object.keys(BUILTIN_SOURCES),
			...registeredSourceSet,
			...sourceStatsMap.keys(),
		]);

		const sources: EventSourceSummary[] = Array.from(allSources)
			.map((source) => {
				const st = sourceStatsMap.get(source);
				const builtinMeta = BUILTIN_SOURCES[source];
				const domainSet = new Set<string>([
					...(builtinMeta?.domains ?? []),
					...(domainsBySource.get(source) ?? []),
				]);
				const typeSet = new Set<string>([
					...(builtinMeta?.types ?? []),
					...(typesBySource.get(source) ?? []),
				]);
				return {
					source,
					eventCount: st?.eventCount ?? 0,
					recent24hCount: recent24hBySource.get(source) ?? 0,
					domains: Array.from(domainSet).sort(),
					types: Array.from(typeSet).sort(),
					lastEventAt: st?.lastEventAt ? st.lastEventAt.toISOString() : null,
					description:
						annotationMap.get(`source:${source}`) ??
						builtinMeta?.defaultDescription ??
						null,
					builtin: Boolean(builtinMeta),
					registered: registeredSourceSet.has(source),
				};
			})
			.sort(
				(a, b) =>
					b.eventCount - a.eventCount ||
					Number(b.builtin) - Number(a.builtin) ||
					Number(b.registered) - Number(a.registered) ||
					a.source.localeCompare(b.source),
			);

		const types: EventTypeSummary[] = Array.from(typeMap.values())
			.map((t) => {
				const dtKey = `${t.domain}:${t.type}`;
				const sample = sampleByDtKey.get(dtKey);
				return {
					domain: t.domain,
					type: t.type,
					eventCount: t.eventCount,
					lastSeverity: sample?.severity ?? null,
					sampleSubject: sample?.subject ?? null,
					sources: Array.from(t.sources).sort(),
					lastEventAt: t.lastEventAt ? t.lastEventAt.toISOString() : null,
					description: annotationMap.get(`type:${dtKey}`) ?? null,
				};
			})
			.sort((a, b) => b.eventCount - a.eventCount || a.type.localeCompare(b.type));

		return {
			generatedAt: now.toISOString(),
			domains,
			sources,
			types,
		};
	}
}
