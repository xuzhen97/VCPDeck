/**
 * 内置特化子 Agent 规格与轻量持久化状态服务（ADR-0089）。
 *
 * 维护 `BuiltinAgentSpec`、轻量状态游标 `BuiltinAgentState` KV，
 * 并自动同步投影对应的 `AgentPlacement`（`adapter = "builtin"`），供 A2A Task 体系无缝派发。
 */
import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
	BUILTIN_AGENT_ERROR_CODES,
	BUILTIN_AGENT_LIMITS,
	DEFAULT_BUILTIN_AGENT_BUDGET,
	DEFAULT_BUILTIN_AGENT_ESCALATION_POLICY,
	DEFAULT_BUILTIN_AGENT_TOOL_POLICY,
	parseBuiltinAgentBudget,
	parseBuiltinAgentEscalationPolicy,
	parseBuiltinAgentSpecCreateInput,
	parseBuiltinAgentSpecUpdateInput,
	parseBuiltinAgentStateSetInput,
	parseBuiltinAgentToolPolicy,
	type ActorContext,
	type BuiltinAgentBudget,
	type BuiltinAgentEscalationPolicy,
	type BuiltinAgentScope,
	type BuiltinAgentSpecInfo,
	type BuiltinAgentStateEntry,
	type BuiltinAgentToolPolicy,
	type PaginatedResult,
} from "@vcpdeck/shared";
import { mcpServiceError } from "../mcp/mcp-crypto.js";
import { PrismaService } from "../prisma/prisma.service.js";

export interface BuiltinAgentSpecRow {
	id: string;
	slug: string;
	name: string;
	description: string;
	scope: string;
	targetClientId: string | null;
	scriptRunnerClientId: string | null;
	modelProfileId: string;
	fallbackModelProfileId: string | null;
	systemPrompt: string;
	toolPolicyJson: string;
	budgetJson: string;
	escalationPolicyJson: string;
	scheduleCron: string | null;
	scheduleEnabled: boolean;
	lastScheduledAt: Date | null;
	lastRunTaskId: string | null;
	enabled: boolean;
	createdAt: Date;
	updatedAt: Date;
}

function builtinError(code: string, message: string, statusCode = 400): Error {
	return mcpServiceError(code, message, statusCode);
}

function safeJsonParse(raw: string, fallback: unknown): unknown {
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		return fallback;
	}
}

function parseToolPolicy(rawJson: string): BuiltinAgentToolPolicy {
	try {
		return parseBuiltinAgentToolPolicy(JSON.parse(rawJson));
	} catch {
		return {
			...DEFAULT_BUILTIN_AGENT_TOOL_POLICY,
			mcpTools: [...DEFAULT_BUILTIN_AGENT_TOOL_POLICY.mcpTools],
		};
	}
}

function parseBudget(rawJson: string): BuiltinAgentBudget {
	try {
		return parseBuiltinAgentBudget(JSON.parse(rawJson));
	} catch {
		return { ...DEFAULT_BUILTIN_AGENT_BUDGET };
	}
}

function parseEscalation(rawJson: string): BuiltinAgentEscalationPolicy {
	try {
		return parseBuiltinAgentEscalationPolicy(JSON.parse(rawJson));
	} catch {
		return { ...DEFAULT_BUILTIN_AGENT_ESCALATION_POLICY };
	}
}

@Injectable()
export class BuiltinAgentService {
	constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

	private assertOperatorWrite(actor?: ActorContext): void {
		if (actor && actor.source === "mcp-oauth") {
			throw builtinError(
				"FORBIDDEN",
				"mcp-oauth 令牌无权修改内置特化子 Agent 配置",
				403,
			);
		}
	}

	private async resolveModelId(idOrSlug: string, label: string): Promise<string> {
		const model = await this.prisma.llmModelProfile.findFirst({
			where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
			select: { id: true },
		});
		if (!model) {
			throw builtinError(
				BUILTIN_AGENT_ERROR_CODES.MODEL_NOT_FOUND,
				`${label} 不存在: ${idOrSlug}`,
				404,
			);
		}
		return model.id;
	}

	private async assertClientExists(clientId: string, label: string): Promise<void> {
		const client = await this.prisma.client.findUnique({
			where: { id: clientId },
			select: { id: true, retiredAt: true },
		});
		if (!client || client.retiredAt) {
			throw builtinError(
				BUILTIN_AGENT_ERROR_CODES.CLIENT_UNKNOWN,
				`${label} 不存在或已退役: ${clientId}`,
				404,
			);
		}
	}

	async resolveRow(idOrSlug: string): Promise<BuiltinAgentSpecRow> {
		const row = await this.prisma.builtinAgentSpec.findFirst({
			where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
		});
		if (!row) {
			throw builtinError(
				BUILTIN_AGENT_ERROR_CODES.NOT_FOUND,
				`未找到内置特化子 Agent: ${idOrSlug}`,
				404,
			);
		}
		return row as BuiltinAgentSpecRow;
	}

	private async toInfo(row: BuiltinAgentSpecRow): Promise<BuiltinAgentSpecInfo> {
		const placement = await this.prisma.agentPlacement.findUnique({
			where: { builtinSpecId: row.id },
			select: { id: true },
		});
		return {
			id: row.id,
			slug: row.slug,
			name: row.name,
			description: row.description,
			scope: (row.scope === "global" ? "global" : "machine") as BuiltinAgentScope,
			targetClientId: row.targetClientId,
			scriptRunnerClientId: row.scriptRunnerClientId,
			modelProfileId: row.modelProfileId,
			fallbackModelProfileId: row.fallbackModelProfileId,
			systemPrompt: row.systemPrompt,
			toolPolicy: parseToolPolicy(row.toolPolicyJson),
			budget: parseBudget(row.budgetJson),
			escalationPolicy: parseEscalation(row.escalationPolicyJson),
			scheduleCron: row.scheduleCron,
			scheduleEnabled: row.scheduleEnabled,
			lastScheduledAt: row.lastScheduledAt
				? row.lastScheduledAt.toISOString()
				: null,
			lastRunTaskId: row.lastRunTaskId,
			enabled: row.enabled,
			placementId: placement?.id ?? null,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	/** 分页列出内置特化子 Agent。 */
	async list(
		page = 1,
		pageSize = 20,
		scope?: BuiltinAgentScope,
	): Promise<PaginatedResult<BuiltinAgentSpecInfo>> {
		const where = scope ? { scope } : {};
		const [rows, total] = await Promise.all([
			this.prisma.builtinAgentSpec.findMany({
				where,
				orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.builtinAgentSpec.count({ where }),
		]);
		const ids = rows.map((r) => r.id);
		const placements =
			ids.length > 0
				? await this.prisma.agentPlacement.findMany({
						where: { builtinSpecId: { in: ids } },
						select: { id: true, builtinSpecId: true },
					})
				: [];
		const placementMap = new Map(
			placements
				.filter((p) => p.builtinSpecId)
				.map((p) => [p.builtinSpecId!, p.id]),
		);

		return {
			data: rows.map((row) => ({
				id: row.id,
				slug: row.slug,
				name: row.name,
				description: row.description,
				scope: (row.scope === "global" ? "global" : "machine") as BuiltinAgentScope,
				targetClientId: row.targetClientId,
				scriptRunnerClientId: row.scriptRunnerClientId,
				modelProfileId: row.modelProfileId,
				fallbackModelProfileId: row.fallbackModelProfileId,
				systemPrompt: row.systemPrompt,
				toolPolicy: parseToolPolicy(row.toolPolicyJson),
				budget: parseBudget(row.budgetJson),
				escalationPolicy: parseEscalation(row.escalationPolicyJson),
				scheduleCron: row.scheduleCron,
				scheduleEnabled: row.scheduleEnabled,
				lastScheduledAt: row.lastScheduledAt
					? row.lastScheduledAt.toISOString()
					: null,
				lastRunTaskId: row.lastRunTaskId,
				enabled: row.enabled,
				placementId: placementMap.get(row.id) ?? null,
				createdAt: row.createdAt.toISOString(),
				updatedAt: row.updatedAt.toISOString(),
			})),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	/** 读取单个内置特化子 Agent。 */
	async get(idOrSlug: string): Promise<BuiltinAgentSpecInfo> {
		return this.toInfo(await this.resolveRow(idOrSlug));
	}

	/** 创建内置特化子 Agent 并同步投影 `AgentPlacement`。 */
	async create(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<BuiltinAgentSpecInfo> {
		this.assertOperatorWrite(actor);
		const input = parseBuiltinAgentSpecCreateInput(rawInput);

		const [dupSpec, dupPlacement] = await Promise.all([
			this.prisma.builtinAgentSpec.findUnique({
				where: { slug: input.slug },
				select: { id: true },
			}),
			this.prisma.agentPlacement.findFirst({
				where: { agentId: input.slug },
				select: { id: true },
			}),
		]);
		if (dupSpec || dupPlacement) {
			throw builtinError(
				BUILTIN_AGENT_ERROR_CODES.SLUG_CONFLICT,
				`agent slug 已存在或与既有 Agent 冲突: ${input.slug}`,
				409,
			);
		}

		const modelProfileId = await this.resolveModelId(
			input.modelProfileId,
			"主模型配置",
		);
		const fallbackModelProfileId = input.fallbackModelProfileId
			? await this.resolveModelId(input.fallbackModelProfileId, "升档模型配置")
			: null;

		const targetClientId =
			input.scope === "machine" ? (input.targetClientId ?? null) : null;
		if (targetClientId) {
			await this.assertClientExists(targetClientId, "targetClientId");
		}
		const scriptRunnerClientId =
			input.scriptRunnerClientId ?? targetClientId ?? null;
		if (scriptRunnerClientId) {
			await this.assertClientExists(
				scriptRunnerClientId,
				"scriptRunnerClientId",
			);
		}

		const toolPolicy = parseBuiltinAgentToolPolicy(input.toolPolicy ?? {});
		const budget = parseBuiltinAgentBudget(input.budget ?? {});
		const escalationPolicy = parseBuiltinAgentEscalationPolicy(
			input.escalationPolicy ?? {},
		);
		const specId = `ba_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
		const placementId = `ap_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

		const created = await this.prisma.$transaction(async (tx) => {
			const spec = await tx.builtinAgentSpec.create({
				data: {
					id: specId,
					slug: input.slug,
					name: input.name,
					description: input.description ?? "",
					scope: input.scope,
					targetClientId,
					scriptRunnerClientId,
					modelProfileId,
					fallbackModelProfileId,
					systemPrompt: input.systemPrompt ?? "",
					toolPolicyJson: JSON.stringify(toolPolicy),
					budgetJson: JSON.stringify(budget),
					escalationPolicyJson: JSON.stringify(escalationPolicy),
					scheduleCron: input.scheduleCron ?? null,
					scheduleEnabled: input.scheduleEnabled ?? false,
					enabled: input.enabled ?? true,
				},
			});
			await tx.agentPlacement.create({
				data: {
					id: placementId,
					agentId: input.slug,
					name: input.name,
					adapter: "builtin",
					clientId: targetClientId,
					builtinSpecId: specId,
					command: "builtin",
					args: "[]",
					cwd: ".",
					workspaceRoots: "[]",
					skills: JSON.stringify([`builtin:${input.scope}`]),
					enabled: input.enabled ?? true,
				},
			});
			return spec;
		});

		return this.toInfo(created as BuiltinAgentSpecRow);
	}

	/** 更新内置特化子 Agent 并同步刷新 `AgentPlacement`。 */
	async update(
		idOrSlug: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<BuiltinAgentSpecInfo> {
		this.assertOperatorWrite(actor);
		const existing = await this.resolveRow(idOrSlug);
		const input = parseBuiltinAgentSpecUpdateInput(rawInput);

		const nextScope = (input.scope ?? existing.scope) as BuiltinAgentScope;
		let nextTargetClientId =
			input.targetClientId !== undefined
				? input.targetClientId
				: existing.targetClientId;
		if (nextScope === "machine" && !nextTargetClientId) {
			throw builtinError(
				BUILTIN_AGENT_ERROR_CODES.INVALID_INPUT,
				"machine 作用域必须指定 targetClientId",
				400,
			);
		}
		if (nextScope === "global") {
			nextTargetClientId = null;
		}
		if (nextTargetClientId) {
			await this.assertClientExists(nextTargetClientId, "targetClientId");
		}

		const nextRunnerClientId =
			input.scriptRunnerClientId !== undefined
				? input.scriptRunnerClientId
				: existing.scriptRunnerClientId;
		if (nextRunnerClientId) {
			await this.assertClientExists(nextRunnerClientId, "scriptRunnerClientId");
		}

		const nextScheduleCron =
			input.scheduleCron !== undefined
				? input.scheduleCron
				: existing.scheduleCron;
		const nextScheduleEnabled =
			input.scheduleEnabled !== undefined
				? input.scheduleEnabled
				: existing.scheduleEnabled;
		if (nextScheduleEnabled && !nextScheduleCron) {
			throw builtinError(
				BUILTIN_AGENT_ERROR_CODES.INVALID_INPUT,
				"开启定时调度时必须提供有效 scheduleCron",
				400,
			);
		}

		const nextModelId = input.modelProfileId
			? await this.resolveModelId(input.modelProfileId, "主模型配置")
			: existing.modelProfileId;
		const nextFallbackId =
			input.fallbackModelProfileId === undefined
				? existing.fallbackModelProfileId
				: input.fallbackModelProfileId === null
					? null
					: await this.resolveModelId(
							input.fallbackModelProfileId,
							"升档模型配置",
						);

		const nextToolPolicy = input.toolPolicy
			? parseBuiltinAgentToolPolicy(
					input.toolPolicy,
					parseToolPolicy(existing.toolPolicyJson),
				)
			: parseToolPolicy(existing.toolPolicyJson);
		const nextBudget = input.budget
			? parseBuiltinAgentBudget(input.budget, parseBudget(existing.budgetJson))
			: parseBudget(existing.budgetJson);
		const nextEscalation = input.escalationPolicy
			? parseBuiltinAgentEscalationPolicy(
					input.escalationPolicy,
					parseEscalation(existing.escalationPolicyJson),
				)
			: parseEscalation(existing.escalationPolicyJson);

		const updated = await this.prisma.$transaction(async (tx) => {
			const spec = await tx.builtinAgentSpec.update({
				where: { id: existing.id },
				data: {
					name: input.name ?? existing.name,
					description: input.description ?? existing.description,
					scope: nextScope,
					targetClientId: nextTargetClientId,
					scriptRunnerClientId: nextRunnerClientId,
					modelProfileId: nextModelId,
					fallbackModelProfileId: nextFallbackId,
					systemPrompt: input.systemPrompt ?? existing.systemPrompt,
					toolPolicyJson: JSON.stringify(nextToolPolicy),
					budgetJson: JSON.stringify(nextBudget),
					escalationPolicyJson: JSON.stringify(nextEscalation),
					scheduleCron: nextScheduleCron,
					scheduleEnabled: nextScheduleEnabled,
					enabled: input.enabled ?? existing.enabled,
				},
			});
			await tx.agentPlacement.updateMany({
				where: { builtinSpecId: existing.id },
				data: {
					name: spec.name,
					clientId: spec.targetClientId,
					skills: JSON.stringify([`builtin:${spec.scope}`]),
					enabled: spec.enabled,
				},
			});
			return spec;
		});

		return this.toInfo(updated as BuiltinAgentSpecRow);
	}

	/** 删除未被 Task 引用的特化子 Agent；有历史 Task 则拒绝删除并建议停用。 */
	async delete(idOrSlug: string, actor?: ActorContext): Promise<void> {
		this.assertOperatorWrite(actor);
		const existing = await this.resolveRow(idOrSlug);
		const placement = await this.prisma.agentPlacement.findUnique({
			where: { builtinSpecId: existing.id },
			select: { id: true },
		});
		if (placement) {
			const taskCount = await this.prisma.task.count({
				where: { agentPlacementId: placement.id },
			});
			if (taskCount > 0) {
				throw builtinError(
					BUILTIN_AGENT_ERROR_CODES.IN_USE,
					`该特化子 Agent 关联 ${taskCount} 条历史 Task，不可删除以保留审计；请停用 (enabled=false)`,
					409,
				);
			}
		}
		await this.prisma.$transaction(async (tx) => {
			if (placement) {
				await tx.agentPlacement.delete({ where: { id: placement.id } });
			}
			await tx.builtinAgentSpec.delete({ where: { id: existing.id } });
		});
	}

	/** 列出状态 KV 全部条目。 */
	async listStates(idOrSlug: string): Promise<BuiltinAgentStateEntry[]> {
		const spec = await this.resolveRow(idOrSlug);
		const rows = await this.prisma.builtinAgentState.findMany({
			where: { agentSpecId: spec.id },
			orderBy: { key: "asc" },
		});
		return rows.map((row) => ({
			agentSpecId: row.agentSpecId,
			key: row.key,
			value: safeJsonParse(row.valueJson, null),
			updatedAt: row.updatedAt.toISOString(),
		}));
	}

	/** 读取单条状态 KV。 */
	async getState(
		idOrSlug: string,
		key: string,
	): Promise<BuiltinAgentStateEntry | null> {
		const spec = await this.resolveRow(idOrSlug);
		const row = await this.prisma.builtinAgentState.findUnique({
			where: { agentSpecId_key: { agentSpecId: spec.id, key } },
		});
		if (!row) return null;
		return {
			agentSpecId: row.agentSpecId,
			key: row.key,
			value: safeJsonParse(row.valueJson, null),
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	/** 写入或更新单条状态 KV（受单 Agent 64 键限制）。 */
	async setState(
		idOrSlug: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<BuiltinAgentStateEntry> {
		this.assertOperatorWrite(actor);
		const spec = await this.resolveRow(idOrSlug);
		const input = parseBuiltinAgentStateSetInput(rawInput);

		const existing = await this.prisma.builtinAgentState.findUnique({
			where: { agentSpecId_key: { agentSpecId: spec.id, key: input.key } },
			select: { key: true },
		});
		if (!existing) {
			const count = await this.prisma.builtinAgentState.count({
				where: { agentSpecId: spec.id },
			});
			if (count >= BUILTIN_AGENT_LIMITS.maxStateKeys) {
				throw builtinError(
					BUILTIN_AGENT_ERROR_CODES.STATE_LIMIT_EXCEEDED,
					`状态 KV 键数量已达上限 (${BUILTIN_AGENT_LIMITS.maxStateKeys})`,
					409,
				);
			}
		}

		const saved = await this.prisma.builtinAgentState.upsert({
			where: { agentSpecId_key: { agentSpecId: spec.id, key: input.key } },
			create: {
				agentSpecId: spec.id,
				key: input.key,
				valueJson: JSON.stringify(input.value),
			},
			update: {
				valueJson: JSON.stringify(input.value),
			},
		});
		return {
			agentSpecId: saved.agentSpecId,
			key: saved.key,
			value: safeJsonParse(saved.valueJson, null),
			updatedAt: saved.updatedAt.toISOString(),
		};
	}

	/** 删除单条状态 KV。 */
	async deleteState(
		idOrSlug: string,
		key: string,
		actor?: ActorContext,
	): Promise<void> {
		this.assertOperatorWrite(actor);
		const spec = await this.resolveRow(idOrSlug);
		await this.prisma.builtinAgentState
			.delete({ where: { agentSpecId_key: { agentSpecId: spec.id, key } } })
			.catch(() => undefined);
	}
}
