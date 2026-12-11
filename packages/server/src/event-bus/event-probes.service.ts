import { Inject, Injectable } from "@nestjs/common";
import {
	EventBusProtocolError,
	parseUpdateEventProbeConfigInput,
	type EventProbeClientScope,
	type EventProbeConfig,
	type Heartbeat,
} from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";
import { EventBusService } from "./event-bus.service.js";

const DEFAULT_CPU_HIGH_THRESHOLD = 85;
const DEFAULT_MEM_HIGH_THRESHOLD = 90;
const DEFAULT_DISK_HIGH_THRESHOLD = 85;
const DEFAULT_DISK_IGNORE_MOUNTS = ["/boot", "/boot/efi"];

function readThreshold(envKey: string, fallback: number): number {
	const raw = Number(process.env[envKey]);
	return Number.isFinite(raw) && raw > 0 && raw <= 100 ? raw : fallback;
}

function parseStringArray(rawJson: string, fallback: string[] = []): string[] {
	try {
		const parsed = JSON.parse(rawJson);
		return Array.isArray(parsed)
			? parsed.filter((v): v is string => typeof v === "string")
			: fallback;
	} catch {
		return fallback;
	}
}

export function isDiskMountIgnored(
	mount: string,
	ignoreList: string[],
): boolean {
	const normalized = mount.trim();
	if (!normalized) return true;
	for (const rawRule of ignoreList) {
		const rule = rawRule.trim();
		if (!rule) continue;
		if (normalized === rule) return true;
		// 支持 Unix 挂载点前缀匹配（如 /boot 匹配 /boot/efi，/snap 匹配 /snap/core）
		if (rule !== "/" && rule.startsWith("/") && normalized.startsWith(`${rule}/`)) {
			return true;
		}
	}
	return false;
}

export function shouldMonitorClient(
	config: Pick<EventProbeConfig, "enabled" | "clientScope" | "clientIds">,
	clientId: string,
): boolean {
	if (!config.enabled) return false;
	if (config.clientScope === "all") return true;
	const matched = config.clientIds.includes(clientId);
	return config.clientScope === "whitelist" ? matched : !matched;
}

/**
 * 内置系统探针（ADR-0080）：
 * - 支持持久化开关、动态阈值与按机白/黑名单（all / whitelist / blacklist）；
 * - 采用边沿触发（Edge-Triggered）+ 滞回恢复（Hysteresis）+ 冷却重报抑制，彻底杜绝持续超标每 5 秒刷屏。
 */
@Injectable()
export class EventProbesService {
	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(EventBusService) private readonly eventBus: EventBusService,
	) {}

	async getProbeConfig(): Promise<EventProbeConfig> {
		const defaultCpu = readThreshold(
			"VCPDECK_EVENT_CPU_HIGH_THRESHOLD",
			DEFAULT_CPU_HIGH_THRESHOLD,
		);
		const defaultMem = readThreshold(
			"VCPDECK_EVENT_MEM_HIGH_THRESHOLD",
			DEFAULT_MEM_HIGH_THRESHOLD,
		);
		const defaultDisk = readThreshold(
			"VCPDECK_EVENT_DISK_HIGH_THRESHOLD",
			DEFAULT_DISK_HIGH_THRESHOLD,
		);
		const row = await this.prisma.eventProbeConfig.upsert({
			where: { id: "default" },
			create: {
				id: "default",
				cpuThreshold: defaultCpu,
				cpuCriticalThreshold: Math.max(defaultCpu, 95),
				memThreshold: defaultMem,
				memCriticalThreshold: Math.max(defaultMem, 95),
				diskThreshold: defaultDisk,
				diskCriticalThreshold: Math.max(defaultDisk, 95),
			},
			update: {},
		});
		return {
			enabled: row.enabled,
			clientLifecycleEnabled: row.clientLifecycleEnabled,
			cpuHighEnabled: row.cpuHighEnabled,
			memHighEnabled: row.memHighEnabled,
			diskHighEnabled: row.diskHighEnabled,
			cpuThreshold: row.cpuThreshold,
			cpuCriticalThreshold: row.cpuCriticalThreshold,
			memThreshold: row.memThreshold,
			memCriticalThreshold: row.memCriticalThreshold,
			diskThreshold: row.diskThreshold,
			diskCriticalThreshold: row.diskCriticalThreshold,
			diskMinTotalMB: row.diskMinTotalMB,
			diskIgnoreMounts: parseStringArray(
				row.diskIgnoreMountsJson,
				DEFAULT_DISK_IGNORE_MOUNTS,
			),
			diskRearmCooldownSec: row.diskRearmCooldownSec,
			hysteresisPercent: row.hysteresisPercent,
			rearmCooldownSec: row.rearmCooldownSec,
			emitRecovered: row.emitRecovered,
			clientScope: (row.clientScope as EventProbeClientScope) || "all",
			clientIds: parseStringArray(row.clientIdsJson),
			systemRetentionDays: row.systemRetentionDays,
			defaultRetentionDays: row.defaultRetentionDays,
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	async updateProbeConfig(rawInput: unknown): Promise<EventProbeConfig> {
		const patch = parseUpdateEventProbeConfigInput(rawInput);
		const current = await this.getProbeConfig();
		const nextCpu = patch.cpuThreshold ?? current.cpuThreshold;
		const nextCpuCrit =
			patch.cpuCriticalThreshold ?? Math.max(current.cpuCriticalThreshold, nextCpu);
		const nextMem = patch.memThreshold ?? current.memThreshold;
		const nextMemCrit =
			patch.memCriticalThreshold ?? Math.max(current.memCriticalThreshold, nextMem);
		const nextDisk = patch.diskThreshold ?? current.diskThreshold;
		const nextDiskCrit =
			patch.diskCriticalThreshold ??
			Math.max(current.diskCriticalThreshold, nextDisk);

		if (nextCpuCrit < nextCpu) {
			throw new EventBusProtocolError(
				"cpuCriticalThreshold 不能小于 cpuThreshold",
			);
		}
		if (nextMemCrit < nextMem) {
			throw new EventBusProtocolError(
				"memCriticalThreshold 不能小于 memThreshold",
			);
		}
		if (nextDiskCrit < nextDisk) {
			throw new EventBusProtocolError(
				"diskCriticalThreshold 不能小于 diskThreshold",
			);
		}

		const updated = await this.prisma.eventProbeConfig.upsert({
			where: { id: "default" },
			create: {
				id: "default",
				enabled: patch.enabled ?? current.enabled,
				clientLifecycleEnabled:
					patch.clientLifecycleEnabled ?? current.clientLifecycleEnabled,
				cpuHighEnabled: patch.cpuHighEnabled ?? current.cpuHighEnabled,
				memHighEnabled: patch.memHighEnabled ?? current.memHighEnabled,
				diskHighEnabled: patch.diskHighEnabled ?? current.diskHighEnabled,
				cpuThreshold: nextCpu,
				cpuCriticalThreshold: nextCpuCrit,
				memThreshold: nextMem,
				memCriticalThreshold: nextMemCrit,
				diskThreshold: nextDisk,
				diskCriticalThreshold: nextDiskCrit,
				diskMinTotalMB: patch.diskMinTotalMB ?? current.diskMinTotalMB,
				diskIgnoreMountsJson: JSON.stringify(
					patch.diskIgnoreMounts ?? current.diskIgnoreMounts,
				),
				diskRearmCooldownSec:
					patch.diskRearmCooldownSec ?? current.diskRearmCooldownSec,
				hysteresisPercent:
					patch.hysteresisPercent ?? current.hysteresisPercent,
				rearmCooldownSec: patch.rearmCooldownSec ?? current.rearmCooldownSec,
				emitRecovered: patch.emitRecovered ?? current.emitRecovered,
				clientScope: patch.clientScope ?? current.clientScope,
				clientIdsJson: JSON.stringify(patch.clientIds ?? current.clientIds),
				systemRetentionDays:
					patch.systemRetentionDays ?? current.systemRetentionDays,
				defaultRetentionDays:
					patch.defaultRetentionDays ?? current.defaultRetentionDays,
			},
			update: {
				...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
				...(patch.clientLifecycleEnabled !== undefined
					? { clientLifecycleEnabled: patch.clientLifecycleEnabled }
					: {}),
				...(patch.cpuHighEnabled !== undefined
					? { cpuHighEnabled: patch.cpuHighEnabled }
					: {}),
				...(patch.memHighEnabled !== undefined
					? { memHighEnabled: patch.memHighEnabled }
					: {}),
				...(patch.diskHighEnabled !== undefined
					? { diskHighEnabled: patch.diskHighEnabled }
					: {}),
				...(patch.cpuThreshold !== undefined ? { cpuThreshold: nextCpu } : {}),
				...(patch.cpuCriticalThreshold !== undefined ||
				patch.cpuThreshold !== undefined
					? { cpuCriticalThreshold: nextCpuCrit }
					: {}),
				...(patch.memThreshold !== undefined ? { memThreshold: nextMem } : {}),
				...(patch.memCriticalThreshold !== undefined ||
				patch.memThreshold !== undefined
					? { memCriticalThreshold: nextMemCrit }
					: {}),
				...(patch.diskThreshold !== undefined ? { diskThreshold: nextDisk } : {}),
				...(patch.diskCriticalThreshold !== undefined ||
				patch.diskThreshold !== undefined
					? { diskCriticalThreshold: nextDiskCrit }
					: {}),
				...(patch.diskMinTotalMB !== undefined
					? { diskMinTotalMB: patch.diskMinTotalMB }
					: {}),
				...(patch.diskIgnoreMounts !== undefined
					? { diskIgnoreMountsJson: JSON.stringify(patch.diskIgnoreMounts) }
					: {}),
				...(patch.diskRearmCooldownSec !== undefined
					? { diskRearmCooldownSec: patch.diskRearmCooldownSec }
					: {}),
				...(patch.hysteresisPercent !== undefined
					? { hysteresisPercent: patch.hysteresisPercent }
					: {}),
				...(patch.rearmCooldownSec !== undefined
					? { rearmCooldownSec: patch.rearmCooldownSec }
					: {}),
				...(patch.emitRecovered !== undefined
					? { emitRecovered: patch.emitRecovered }
					: {}),
				...(patch.clientScope !== undefined
					? { clientScope: patch.clientScope }
					: {}),
				...(patch.clientIds !== undefined
					? { clientIdsJson: JSON.stringify(patch.clientIds) }
					: {}),
				...(patch.systemRetentionDays !== undefined
					? { systemRetentionDays: patch.systemRetentionDays }
					: {}),
				...(patch.defaultRetentionDays !== undefined
					? { defaultRetentionDays: patch.defaultRetentionDays }
					: {}),
			},
		});

		return {
			enabled: updated.enabled,
			clientLifecycleEnabled: updated.clientLifecycleEnabled,
			cpuHighEnabled: updated.cpuHighEnabled,
			memHighEnabled: updated.memHighEnabled,
			diskHighEnabled: updated.diskHighEnabled,
			cpuThreshold: updated.cpuThreshold,
			cpuCriticalThreshold: updated.cpuCriticalThreshold,
			memThreshold: updated.memThreshold,
			memCriticalThreshold: updated.memCriticalThreshold,
			diskThreshold: updated.diskThreshold,
			diskCriticalThreshold: updated.diskCriticalThreshold,
			diskMinTotalMB: updated.diskMinTotalMB,
			diskIgnoreMounts: parseStringArray(
				updated.diskIgnoreMountsJson,
				DEFAULT_DISK_IGNORE_MOUNTS,
			),
			diskRearmCooldownSec: updated.diskRearmCooldownSec,
			hysteresisPercent: updated.hysteresisPercent,
			rearmCooldownSec: updated.rearmCooldownSec,
			emitRecovered: updated.emitRecovered,
			clientScope: (updated.clientScope as EventProbeClientScope) || "all",
			clientIds: parseStringArray(updated.clientIdsJson),
			systemRetentionDays: updated.systemRetentionDays,
			defaultRetentionDays: updated.defaultRetentionDays,
			updatedAt: updated.updatedAt.toISOString(),
		};
	}

	private async resolveClientName(
		clientId: string,
		fallback?: string | null,
	): Promise<string> {
		try {
			const row = await this.prisma.client?.findUnique({
				where: { id: clientId },
				select: { name: true, hostname: true },
			});
			if (row?.name && row.name.trim().length > 0) return row.name.trim();
			if (fallback && fallback.trim().length > 0) return fallback.trim();
			if (row?.hostname && row.hostname.trim().length > 0) {
				return row.hostname.trim();
			}
			return clientId;
		} catch {
			return fallback && fallback.trim().length > 0 ? fallback.trim() : clientId;
		}
	}

	async onClientOnline(info: {
		clientId: string;
		name?: string | null;
		hostname?: string;
		os?: string;
		clientVersion?: string;
	}): Promise<void> {
		try {
			const config = await this.getProbeConfig();
			if (
				!config.clientLifecycleEnabled ||
				!shouldMonitorClient(config, info.clientId)
			) {
				return;
			}
			const clientName = await this.resolveClientName(
				info.clientId,
				info.name ?? info.hostname ?? null,
			);
			await this.eventBus.publish({
				domain: "system",
				type: "client.online",
				source: "vcpdeck:client-gateway",
				severity: "info",
				subject: `client:${info.clientId}`,
				dedupeKey: `system:client.online:${info.clientId}`,
				payload: {
					clientId: info.clientId,
					clientName,
					name: clientName,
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
			const config = await this.getProbeConfig();
			if (
				!config.clientLifecycleEnabled ||
				!shouldMonitorClient(config, info.clientId)
			) {
				return;
			}
			const clientName = await this.resolveClientName(info.clientId);
			await this.eventBus.publish({
				domain: "system",
				type: "client.offline",
				source: "vcpdeck:client-gateway",
				severity: "warn",
				subject: `client:${info.clientId}`,
				dedupeKey: `system:client.offline:${info.clientId}`,
				payload: {
					clientId: info.clientId,
					clientName,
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

	private async evaluateGaugeProbe(params: {
		dedupeKey: string;
		highType: string;
		recoveredType: string;
		clientId: string;
		value: number;
		warnThreshold: number;
		criticalThreshold: number;
		hysteresisPercent: number;
		rearmCooldownSec: number;
		emitRecovered: boolean;
		payload: Record<string, unknown>;
		now: Date;
	}): Promise<void> {
		const state = await this.prisma.eventProbeState.findUnique({
			where: { dedupeKey: params.dedupeKey },
		});
		const wasFiring = state?.firing ?? false;

		if (params.value >= params.warnThreshold) {
			const cooldownPassed =
				params.rearmCooldownSec > 0 &&
				state?.lastTriggeredAt !== null &&
				state?.lastTriggeredAt !== undefined &&
				params.now.getTime() - state.lastTriggeredAt.getTime() >=
					params.rearmCooldownSec * 1000;

			if (!wasFiring || cooldownPassed) {
				await this.eventBus.publish({
					domain: "system",
					type: params.highType,
					source: "vcpdeck:heartbeat",
					severity:
						params.value >= params.criticalThreshold ? "critical" : "warn",
					subject: `client:${params.clientId}`,
					dedupeKey: params.dedupeKey,
					payload: params.payload,
				});
				await this.prisma.eventProbeState.upsert({
					where: { dedupeKey: params.dedupeKey },
					create: {
						dedupeKey: params.dedupeKey,
						firing: true,
						lastTriggeredAt: params.now,
						lastObservedValue: params.value,
					},
					update: {
						firing: true,
						lastTriggeredAt: params.now,
						lastObservedValue: params.value,
					},
				});
			} else {
				await this.prisma.eventProbeState.update({
					where: { dedupeKey: params.dedupeKey },
					data: { lastObservedValue: params.value },
				});
			}
			return;
		}

		const clearLine = Math.max(0, params.warnThreshold - params.hysteresisPercent);
		if (params.value < clearLine) {
			await this.eventBus.resetConsecutiveState(params.dedupeKey);
			if (wasFiring) {
				await this.prisma.eventProbeState.update({
					where: { dedupeKey: params.dedupeKey },
					data: {
						firing: false,
						lastObservedValue: params.value,
					},
				});
				if (params.emitRecovered) {
					await this.eventBus.publish({
						domain: "system",
						type: params.recoveredType,
						source: "vcpdeck:heartbeat",
						severity: "info",
						subject: `client:${params.clientId}`,
						dedupeKey: `system:${params.recoveredType}:${params.clientId}`,
						payload: params.payload,
					});
				}
			}
		}
	}

	async onHeartbeat(dto: Heartbeat, now = new Date()): Promise<void> {
		try {
			const config = await this.getProbeConfig();
			if (!shouldMonitorClient(config, dto.clientId)) {
				return;
			}
			const clientName = await this.resolveClientName(dto.clientId);

			if (config.cpuHighEnabled) {
				await this.evaluateGaugeProbe({
					dedupeKey: `system:client.cpu.high:${dto.clientId}`,
					highType: "client.cpu.high",
					recoveredType: "client.cpu.recovered",
					clientId: dto.clientId,
					value: dto.cpuPercent,
					warnThreshold: config.cpuThreshold,
					criticalThreshold: config.cpuCriticalThreshold,
					hysteresisPercent: config.hysteresisPercent,
					rearmCooldownSec: config.rearmCooldownSec,
					emitRecovered: config.emitRecovered,
					payload: {
						clientId: dto.clientId,
						clientName,
						cpuPercent: dto.cpuPercent,
						threshold: config.cpuThreshold,
						memPercent: dto.memPercent,
						runningJobs: dto.runningJobs,
					},
					now,
				});
			}

			if (config.memHighEnabled) {
				await this.evaluateGaugeProbe({
					dedupeKey: `system:client.mem.high:${dto.clientId}`,
					highType: "client.mem.high",
					recoveredType: "client.mem.recovered",
					clientId: dto.clientId,
					value: dto.memPercent,
					warnThreshold: config.memThreshold,
					criticalThreshold: config.memCriticalThreshold,
					hysteresisPercent: config.hysteresisPercent,
					rearmCooldownSec: config.rearmCooldownSec,
					emitRecovered: config.emitRecovered,
					payload: {
						clientId: dto.clientId,
						clientName,
						memPercent: dto.memPercent,
						threshold: config.memThreshold,
						cpuPercent: dto.cpuPercent,
					},
					now,
				});
			}

			if (config.diskHighEnabled && Array.isArray(dto.disks)) {
				const activeDiskKeys = new Set<string>();
				for (const disk of dto.disks) {
					if (!disk || typeof disk.name !== "string") continue;
					if (disk.totalMB < config.diskMinTotalMB) continue;
					if (isDiskMountIgnored(disk.name, config.diskIgnoreMounts)) continue;
					const dedupeKey = `system:client.disk.high:${dto.clientId}:${disk.name}`;
					activeDiskKeys.add(dedupeKey);
					const freeMB = Math.max(
						0,
						Math.round(disk.totalMB * (1 - disk.usedPercent / 100)),
					);
					await this.evaluateGaugeProbe({
						dedupeKey,
						highType: "client.disk.high",
						recoveredType: "client.disk.recovered",
						clientId: dto.clientId,
						value: disk.usedPercent,
						warnThreshold: config.diskThreshold,
						criticalThreshold: config.diskCriticalThreshold,
						hysteresisPercent: config.hysteresisPercent,
						rearmCooldownSec: config.diskRearmCooldownSec,
						emitRecovered: config.emitRecovered,
						payload: {
							clientId: dto.clientId,
							clientName,
							mount: disk.name,
							usedPercent: disk.usedPercent,
							threshold: config.diskThreshold,
							totalMB: disk.totalMB,
							freeMB,
						},
						now,
					});
				}
				// 清理该机器已卸载分区或新纳入忽略规则的孤儿探针状态
				const diskPrefix = `system:client.disk.high:${dto.clientId}:`;
				await this.prisma.eventProbeState.deleteMany({
					where: {
						dedupeKey: {
							startsWith: diskPrefix,
							notIn: Array.from(activeDiskKeys),
						},
					},
				});
			}
		} catch (error) {
			console.error(
				"[event-bus] probe onHeartbeat failed:",
				error instanceof Error ? error.message : String(error),
			);
		}
	}
}
