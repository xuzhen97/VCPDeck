/**
 * 内置特化子 Agent Cron 定时盯盘调度器（ADR-0089）。
 *
 * 每 30 秒巡检已启用定时调度的特化子 Agent：
 * - 命中 5 段 Cron 表达式且当前分钟尚未调度过时自动触发执行；
 * - 防重入：若该 Agent 仍有在途 Task（submitted / working / input-required）则跳过本轮。
 */
import {
	Inject,
	Injectable,
	type OnModuleDestroy,
	type OnModuleInit,
} from "@nestjs/common";
import type { ActorContext } from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";
import { BuiltinAgentRuntimeService } from "./builtin-agent-runtime.service.js";
import { matchCronExpression, minuteBucketKey } from "./cron-matcher.js";

const POLL_INTERVAL_MS = 30_000;
const ACTIVE_TASK_STATES = ["submitted", "working", "input-required"];

@Injectable()
export class BuiltinAgentSchedulerService
	implements OnModuleInit, OnModuleDestroy
{
	private timer: ReturnType<typeof setInterval> | null = null;
	private ticking = false;

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(BuiltinAgentRuntimeService)
		private readonly runtime: BuiltinAgentRuntimeService,
	) {}

	onModuleInit(): void {
		if (process.env.VCPDECK_BUILTIN_AGENT_DISABLE_SCHEDULER === "1") return;
		this.timer = setInterval(() => {
			void this.tick();
		}, POLL_INTERVAL_MS);
		this.timer.unref?.();
	}

	onModuleDestroy(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	/** 单轮调度巡检（开放给测试直接触发验证）。 */
	async tick(now = new Date()): Promise<number> {
		if (this.ticking) return 0;
		this.ticking = true;
		let triggered = 0;
		try {
			const candidates = await this.prisma.builtinAgentSpec.findMany({
				where: {
					enabled: true,
					scheduleEnabled: true,
					scheduleCron: { not: null },
				},
			});
			const bucket = minuteBucketKey(now);
			const schedulerActor: ActorContext = {
				identityId: "system-builtin-scheduler",
				displayName: "CronScheduler",
				isAdmin: false,
				credentialId: null,
				sessionId: null,
				source: "cli",
				requestId: `cron_${bucket}`,
			};

			for (const spec of candidates) {
				if (!spec.scheduleCron) continue;
				if (
					spec.lastScheduledAt &&
					minuteBucketKey(spec.lastScheduledAt) === bucket
				) {
					continue;
				}
				if (!matchCronExpression(spec.scheduleCron, now)) {
					continue;
				}

				// 防重入：仍有未收口 Task 时跳过本轮
				const placement = await this.prisma.agentPlacement.findUnique({
					where: { builtinSpecId: spec.id },
					select: { id: true },
				});
				if (placement) {
					const activeCount = await this.prisma.task.count({
						where: {
							agentPlacementId: placement.id,
							state: { in: ACTIVE_TASK_STATES },
						},
					});
					if (activeCount > 0) continue;
				}

				await this.prisma.builtinAgentSpec.update({
					where: { id: spec.id },
					data: { lastScheduledAt: now },
				});
				try {
					await this.runtime.triggerSpec(
						spec.id,
						{
							intent: `定时盯盘巡检：${spec.name}`,
							message: `定时触发（${spec.scheduleCron}）。请检查最新状态或运行已固化的快路径脚本，更新状态游标并仅在必要时推送提醒。`,
						},
						schedulerActor,
					);
					triggered += 1;
				} catch {
					// 并发上限或模型暂时不可用时不影响其他定时任务
				}
			}
		} finally {
			this.ticking = false;
		}
		return triggered;
	}
}
