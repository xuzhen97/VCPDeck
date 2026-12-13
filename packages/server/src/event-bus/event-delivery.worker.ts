import {
	Inject,
	Injectable,
	Optional,
	type OnModuleDestroy,
	type OnModuleInit,
} from "@nestjs/common";
import type {
	A2aAgentTargetConfig,
	NotificationTargetConfig,
	WebhookTargetConfig,
} from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";
import { A2aDispatcher } from "./dispatchers/a2a.dispatcher.js";
import {
	NotificationDispatcher,
	getActiveQuietHoursWindowStart,
	getOppositeEventType,
	isRecoveryEventType,
} from "./dispatchers/notification.dispatcher.js";
import { matchAnyTopic } from "./event-matcher.js";
import { WebhookDispatcher } from "./dispatchers/webhook.dispatcher.js";
import {
	EventBusService,
	computeNextRetryDate,
	toDomainEventInfo,
	toSubscriptionInfo,
} from "./event-bus.service.js";
import { EventProbesService } from "./event-probes.service.js";

const WORKER_POLL_INTERVAL_MS = 5_000;
const PRUNE_INTERVAL_MS = 6 * 3600 * 1000;
const MAX_PUSH_CONCURRENCY = 5;

@Injectable()
export class EventDeliveryWorker implements OnModuleInit, OnModuleDestroy {
	private timer: ReturnType<typeof setInterval> | null = null;
	private wakeTimer: ReturnType<typeof setTimeout> | null = null;
	private draining = false;
	private pendingWake = false;
	private lastPruneAt = 0;

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(EventBusService) private readonly eventBus: EventBusService,
		@Inject(A2aDispatcher) private readonly a2aDispatcher: A2aDispatcher,
		@Inject(WebhookDispatcher)
		private readonly webhookDispatcher: WebhookDispatcher,
		@Optional()
		@Inject(NotificationDispatcher)
		private readonly notificationDispatcher?: NotificationDispatcher,
		@Optional()
		@Inject(EventProbesService)
		private readonly probes?: EventProbesService,
	) {}
	onModuleInit(): void {
		this.eventBus.bindWakeWorker(() => this.scheduleWake());
		if (process.env.VCPDECK_EVENT_BUS_DISABLE_WORKER === "1") return;
		this.timer = setInterval(() => {
			void this.tick();
		}, WORKER_POLL_INTERVAL_MS);
		this.timer.unref?.();
	}

	onModuleDestroy(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		if (this.wakeTimer) {
			clearTimeout(this.wakeTimer);
			this.wakeTimer = null;
		}
	}

	/** 新 Push 投递入库时调用，合并微批并在下一个 tick 立即排空。 */
	scheduleWake(): void {
		if (this.wakeTimer) return;
		this.wakeTimer = setTimeout(() => {
			this.wakeTimer = null;
			void this.tick();
		}, 10);
		this.wakeTimer.unref?.();
	}

	/** 单轮巡检：回收过期 Pull 租约 → 派发待执行的 Push 投递 → 定期清理过期事件。 */
	async tick(now = new Date()): Promise<number> {
		if (this.draining) {
			this.pendingWake = true;
			return 0;
		}
		this.draining = true;
		let processed = 0;
		try {
			await this.eventBus.reclaimExpiredLeases(now);
			processed = await this.drainPushDeliveries(now);
			await this.maybePruneExpired(now);
		} catch (error) {
			console.error(
				"[event-bus] worker tick failed:",
				error instanceof Error ? error.message : String(error),
			);
		} finally {
			this.draining = false;
			if (this.pendingWake) {
				this.pendingWake = false;
				this.scheduleWake();
			}
		}
		return processed;
	}

	async drainPushDeliveries(now = new Date()): Promise<number> {
		const candidates = await this.prisma.eventDelivery.findMany({
			where: {
				targetType: { in: ["a2a_agent", "webhook", "notification"] },
				status: "pending",
				OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
			},
			include: {
				event: true,
				subscription: true,
			},
			orderBy: { id: "asc" },
			take: 50,
		});

		if (candidates.length === 0) return 0;

		// 收集已开启 orderedBySubject 的订阅中正在 running 的 subject
		const orderedSubIds = Array.from(
			new Set(
				candidates
					.filter((c) => c.subscription.orderedBySubject)
					.map((c) => c.subscriptionId),
			),
		);
		const busyBySub = new Map<string, Set<string>>();
		if (orderedSubIds.length > 0) {
			const runningRows = await this.prisma.eventDelivery.findMany({
				where: {
					subscriptionId: { in: orderedSubIds },
					status: "running",
				},
				include: { event: { select: { subject: true } } },
			});
			for (const r of runningRows) {
				if (!r.event.subject) continue;
				let set = busyBySub.get(r.subscriptionId);
				if (!set) {
					set = new Set<string>();
					busyBySub.set(r.subscriptionId, set);
				}
				set.add(r.event.subject);
			}
		}

		// 按并发上限挑出本轮可执行的批次
		const batch: typeof candidates = [];
		for (const cand of candidates) {
			if (batch.length >= MAX_PUSH_CONCURRENCY) break;
			if (cand.subscription.orderedBySubject && cand.event.subject) {
				let set = busyBySub.get(cand.subscriptionId);
				if (!set) {
					set = new Set<string>();
					busyBySub.set(cand.subscriptionId, set);
				}
				if (set.has(cand.event.subject)) continue;
				set.add(cand.event.subject);
			}
			batch.push(cand);
		}

		await Promise.all(batch.map((item) => this.executeOne(item, now)));
		return batch.length;
	}

	private async executeOne(
		item: {
			id: string;
			attempts: number;
			targetType: string;
			event: Parameters<typeof toDomainEventInfo>[0];
			subscription: Parameters<typeof toSubscriptionInfo>[0];
		},
		now: Date,
	): Promise<void> {
		// 乐观抢占 pending -> running
		const claimed = await this.prisma.eventDelivery.updateMany({
			where: { id: item.id, status: "pending" },
			data: {
				status: "running",
				attempts: { increment: 1 },
				nextRetryAt: null,
			},
		});
		if (claimed.count === 0) return;

		const nextAttempts = item.attempts + 1;
		const event = toDomainEventInfo(item.event);
		const sub = toSubscriptionInfo(item.subscription);

		let ok = false;
		let taskId: string | undefined;
		let summary: string | undefined;
		let errorMsg: string | undefined;

		if (item.targetType === "webhook") {
			const res = await this.webhookDispatcher.dispatch(
				item.id,
				sub.name,
				event,
				sub.targetConfig as WebhookTargetConfig,
			);
			ok = res.ok;
			summary = res.summary;
			errorMsg = res.error;
		} else if (item.targetType === "a2a_agent") {
			const res = await this.a2aDispatcher.dispatch(
				item.id,
				sub.name,
				event,
				sub.targetConfig as A2aAgentTargetConfig,
			);
			ok = res.ok;
			taskId = res.taskId;
			summary = res.summary;
			errorMsg = res.error;
		} else if (item.targetType === "notification") {
			if (!this.notificationDispatcher) {
				errorMsg = "NotificationDispatcher not available";
			} else {
				const notifConfig = sub.targetConfig as NotificationTargetConfig;
				const pairGuardSubjectKey = event.subject
					? `subject:${event.subject}`
					: `dedupe:${event.dedupeKey ?? event.type}`;
				let suppressedPreDispatch = false;
				if (notifConfig.pairGuard && isRecoveryEventType(event.type)) {
					const oppositeType = getOppositeEventType(event.type);
					const ruleState = await this.prisma.eventRuleState.findUnique({
						where: {
							subscriptionId_dedupeKey: {
								subscriptionId: sub.id,
								dedupeKey: pairGuardSubjectKey,
							},
						},
						select: { lastNotifiedType: true },
					});
					if (!oppositeType || ruleState?.lastNotifiedType !== oppositeType) {
						ok = true;
						summary = "suppressed: pairGuard (no prior offline notification)";
						suppressedPreDispatch = true;
					}
				}
				if (!suppressedPreDispatch && notifConfig.quietHours?.mode === "once") {
					const windowStart = getActiveQuietHoursWindowStart(notifConfig.quietHours, now);
					const allowTypes = notifConfig.quietHours.allowTypes;
					const typeAllowed = !allowTypes || allowTypes.length === 0 || matchAnyTopic(allowTypes, event.type);
					if (windowStart && typeAllowed) {
						const alreadySent = await this.prisma.eventDelivery.findFirst({ where: { subscriptionId: sub.id, id: { not: item.id }, status: "acked", ackedAt: { gte: windowStart }, NOT: { responseSummary: { startsWith: "suppressed:" } }, ...(sub.cooldownScope === "subject" ? { event: { subject: event.subject ?? null } } : {}) }, select: { id: true } });
						if (alreadySent) { ok = true; summary = "suppressed: quiet hours (once per window)"; suppressedPreDispatch = true; }
					}
				}
				if (!suppressedPreDispatch) {
					const res = await this.notificationDispatcher.dispatch(item.id, sub.name, event, notifConfig, now);
					ok = res.ok;
					summary = res.summary;
					errorMsg = res.error;
					if (
						ok &&
						notifConfig.pairGuard &&
						summary &&
						!summary.startsWith("suppressed:") &&
						!summary.startsWith("skipped:")
					) {
						await this.prisma.eventRuleState.upsert({
							where: {
								subscriptionId_dedupeKey: {
									subscriptionId: sub.id,
									dedupeKey: pairGuardSubjectKey,
								},
							},
							create: {
								subscriptionId: sub.id,
								dedupeKey: pairGuardSubjectKey,
								consecutive: 0,
								lastEventAt: now,
								lastNotifiedType: event.type,
								lastNotifiedAt: now,
							},
							update: {
								lastNotifiedType: event.type,
								lastNotifiedAt: now,
							},
						});
					}
				}
			}
		} else {
			errorMsg = `Unsupported push targetType: ${item.targetType}`;
		}

		if (ok) {
			await this.prisma.eventDelivery.update({
				where: { id: item.id },
				data: {
					status: "acked",
					ackedAt: now,
					nextRetryAt: null,
					taskId: taskId ?? null,
					responseSummary: summary ?? null,
					lastError: null,
				},
			});
			return;
		}

		const isDead = nextAttempts >= sub.maxAttempts;
		await this.prisma.eventDelivery.update({
			where: { id: item.id },
			data: {
				status: isDead ? "dead" : "pending",
				nextRetryAt: isDead
					? null
					: computeNextRetryDate(nextAttempts, now.getTime()),
				lastError: (errorMsg ?? "Dispatch failed").slice(0, 2000),
			},
		});
	}

	private async maybePruneExpired(now: Date): Promise<void> {
		if (now.getTime() - this.lastPruneAt < PRUNE_INTERVAL_MS) return;
		this.lastPruneAt = now.getTime();
		const envDays = Number(process.env.VCPDECK_EVENT_BUS_RETENTION_DAYS);
		if (Number.isFinite(envDays) && envDays > 0) {
			await this.eventBus.pruneExpiredEvents(envDays, now);
			return;
		}
		if (this.probes) {
			const cfg = await this.probes.getProbeConfig();
			await this.eventBus.pruneByRetentionPolicy(
				cfg.systemRetentionDays,
				cfg.defaultRetentionDays,
				now,
			);
			return;
		}
		await this.eventBus.pruneByRetentionPolicy(7, 30, now);
	}
}
