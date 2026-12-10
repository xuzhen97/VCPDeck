import { Inject, Injectable } from "@nestjs/common";
import type { Heartbeat } from "@vcpdeck/shared";
import { EventBusService } from "./event-bus.service.js";

const DEFAULT_CPU_HIGH_THRESHOLD = 85;
const DEFAULT_MEM_HIGH_THRESHOLD = 90;

function readThreshold(envKey: string, fallback: number): number {
	const raw = Number(process.env[envKey]);
	return Number.isFinite(raw) && raw > 0 && raw <= 100 ? raw : fallback;
}

/**
 * 内置系统探针（ADR-0080）：将 Client 上下线、Heartbeat CPU/内存过载转化为标准领域事件，
 * 并在指标回落正常值时主动归零对应 dedupeKey 的连续命中计数，防止跨时段偶发毛刺累加。
 */
@Injectable()
export class EventProbesService {
	constructor(
		@Inject(EventBusService) private readonly eventBus: EventBusService,
	) {}

	async onClientOnline(info: {
		clientId: string;
		name?: string | null;
		hostname?: string;
		os?: string;
		clientVersion?: string;
	}): Promise<void> {
		try {
			await this.eventBus.publish({
				domain: "system",
				type: "client.online",
				source: "vcpdeck:client-gateway",
				severity: "info",
				subject: `client:${info.clientId}`,
				dedupeKey: `system:client.online:${info.clientId}`,
				payload: {
					clientId: info.clientId,
					name: info.name ?? info.hostname ?? info.clientId,
					hostname: info.hostname ?? null,
					os: info.os ?? null,
					clientVersion: info.clientVersion ?? null,
				},
			});
		} catch (error) {
			console.error(
				"[event-bus] probe onClientOnline failed:",
				error instanceof Error ? error.message : String(error),
			);
		}
	}

	async onClientOffline(info: {
		clientId: string;
		reason: "disconnect" | "heartbeat_timeout";
	}): Promise<void> {
		try {
			await this.eventBus.publish({
				domain: "system",
				type: "client.offline",
				source: "vcpdeck:client-gateway",
				severity: "warn",
				subject: `client:${info.clientId}`,
				dedupeKey: `system:client.offline:${info.clientId}`,
				payload: {
					clientId: info.clientId,
					reason: info.reason,
				},
			});
		} catch (error) {
			console.error(
				"[event-bus] probe onClientOffline failed:",
				error instanceof Error ? error.message : String(error),
			);
		}
	}

	async onHeartbeat(dto: Heartbeat): Promise<void> {
		const cpuThreshold = readThreshold(
			"VCPDECK_EVENT_CPU_HIGH_THRESHOLD",
			DEFAULT_CPU_HIGH_THRESHOLD,
		);
		const memThreshold = readThreshold(
			"VCPDECK_EVENT_MEM_HIGH_THRESHOLD",
			DEFAULT_MEM_HIGH_THRESHOLD,
		);
		const cpuDedupeKey = `system:client.cpu.high:${dto.clientId}`;
		const memDedupeKey = `system:client.mem.high:${dto.clientId}`;

		try {
			if (dto.cpuPercent >= cpuThreshold) {
				await this.eventBus.publish({
					domain: "system",
					type: "client.cpu.high",
					source: "vcpdeck:heartbeat",
					severity: dto.cpuPercent >= 95 ? "critical" : "warn",
					subject: `client:${dto.clientId}`,
					dedupeKey: cpuDedupeKey,
					payload: {
						clientId: dto.clientId,
						cpuPercent: dto.cpuPercent,
						threshold: cpuThreshold,
						memPercent: dto.memPercent,
						runningJobs: dto.runningJobs,
					},
				});
			} else {
				await this.eventBus.resetConsecutiveState(cpuDedupeKey);
			}

			if (dto.memPercent >= memThreshold) {
				await this.eventBus.publish({
					domain: "system",
					type: "client.mem.high",
					source: "vcpdeck:heartbeat",
					severity: dto.memPercent >= 95 ? "critical" : "warn",
					subject: `client:${dto.clientId}`,
					dedupeKey: memDedupeKey,
					payload: {
						clientId: dto.clientId,
						memPercent: dto.memPercent,
						threshold: memThreshold,
						cpuPercent: dto.cpuPercent,
					},
				});
			} else {
				await this.eventBus.resetConsecutiveState(memDedupeKey);
			}
		} catch (error) {
			console.error(
				"[event-bus] probe onHeartbeat failed:",
				error instanceof Error ? error.message : String(error),
			);
		}
	}
}
