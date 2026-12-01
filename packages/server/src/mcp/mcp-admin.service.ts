/**
 * MCP 管理面编排服务（上游注册、Profile 打包、工具目录查询、审计与开箱默认种子）。
 */
import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
	MCP_BUILTIN_UPSTREAM_ID,
	MCP_BUILTIN_UPSTREAM_SLUG,
	MCP_DEFAULT_PROFILE_ID,
	MCP_DEFAULT_PROFILE_SLUG,
	MCP_ERROR_CODES,
	MCP_LIMITS,
	type McpAuditLogInfo,
	type McpAuditStatus,
	type McpExposureMode,
	type McpProfileBindingInput,
	type McpProfileCreateInput,
	type McpProfileInfo,
	type McpProfileUpdateInput,
	type McpResolvedToolsPreview,
	type McpSyncResult,
	type McpToolInfo,
	type McpToolRiskLevel,
	type McpUpstreamCreateInput,
	type McpUpstreamHealthStatus,
	type McpUpstreamInfo,
	type McpUpstreamTransport,
	type McpUpstreamUpdateInput,
	type PaginatedResult,
} from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";
import {
	McpCatalogService,
	parseUpstreamConfig,
	safeJsonParse,
} from "./mcp-catalog.service.js";
import { mcpServiceError } from "./mcp-crypto.js";

/** 基于 JSON 字符长度估算 Token（约 3.5 chars/token，仅作 UI 对比参考）。 */
function estimateTokens(value: unknown): number {
	const chars = JSON.stringify(value).length;
	return Math.max(1, Math.ceil(chars / 3.5));
}

@Injectable()
export class McpAdminService {
	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(McpCatalogService) private readonly catalog: McpCatalogService,
	) {}

	/** 幂等初始化内建 `vcpdeck` 上游与开箱即用 `default` Profile，并刷新内建工具快照。 */
	async ensureBuiltinDefaults(): Promise<void> {
		let builtin = await this.prisma.mcpUpstream.findUnique({
			where: { id: MCP_BUILTIN_UPSTREAM_ID },
		});
		if (!builtin) {
			const bySlug = await this.prisma.mcpUpstream.findUnique({
				where: { slug: MCP_BUILTIN_UPSTREAM_SLUG },
			});
			if (!bySlug) {
				builtin = await this.prisma.mcpUpstream.create({
					data: {
						id: MCP_BUILTIN_UPSTREAM_ID,
						slug: MCP_BUILTIN_UPSTREAM_SLUG,
						name: "VCPDeck 内建控制面",
						description:
							"直接调用 VCPDeck Server 的机器、功能目录、命令执行、远程文件、FRP 与 A2A 任务能力。",
						transport: "builtin",
						enabled: true,
						configJson: "{}",
						healthStatus: "healthy",
					},
				});
			} else {
				builtin = bySlug;
			}
		}

		await this.catalog.syncUpstream(builtin.id);

		const defaultProfile = await this.prisma.mcpProfile.findUnique({
			where: { slug: MCP_DEFAULT_PROFILE_SLUG },
		});
		if (!defaultProfile) {
			await this.prisma.mcpProfile.create({
				data: {
					id: MCP_DEFAULT_PROFILE_ID,
					slug: MCP_DEFAULT_PROFILE_SLUG,
					name: "默认全功能网关",
					description:
						"默认懒加载（lazy-meta）网关包，自动聚合 VCPDeck 内建控制能力。",
					exposureMode: "lazy-meta",
					pinnedToolsJson: "[]",
					maxOutputBytes: MCP_LIMITS.defaultOutputBytes,
					enabled: true,
					bindings: {
						create: {
							id: randomUUID(),
							upstreamId: builtin.id,
							allowToolsJson: "[]",
							denyToolsJson: "[]",
						},
					},
				},
			});
		}
	}

	// ── 上游管理 ──

	async listUpstreams(
		page = 1,
		pageSize = 20,
	): Promise<PaginatedResult<McpUpstreamInfo>> {
		const [rows, total] = await Promise.all([
			this.prisma.mcpUpstream.findMany({
				include: { _count: { select: { tools: true } } },
				orderBy: [{ createdAt: "asc" }, { id: "asc" }],
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.mcpUpstream.count(),
		]);
		return {
			data: rows.map((row) => this.toUpstreamInfo(row, row._count.tools)),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	async createUpstream(input: McpUpstreamCreateInput): Promise<McpUpstreamInfo> {
		const existing = await this.prisma.mcpUpstream.findUnique({
			where: { slug: input.slug },
		});
		if (existing) {
			throw mcpServiceError(
				MCP_ERROR_CODES.SLUG_CONFLICT,
				`上游 slug "${input.slug}" 已存在`,
				409,
			);
		}

		const encrypted = await this.catalog.encryptSecretHeaders(
			input.secretHeaders ?? {},
		);
		const configJson = JSON.stringify({
			url: input.url,
			timeoutMs: input.timeoutMs ?? MCP_LIMITS.defaultTimeoutMs,
			publicHeaders: input.publicHeaders ?? {},
		});

		const created = await this.prisma.mcpUpstream.create({
			data: {
				id: randomUUID(),
				slug: input.slug,
				name: input.name,
				description: input.description ?? "",
				transport: input.transport,
				enabled: input.enabled ?? true,
				configJson,
				...encrypted,
				healthStatus: "unknown",
			},
		});
		return this.toUpstreamInfo(created, 0);
	}

	async updateUpstream(
		id: string,
		input: McpUpstreamUpdateInput,
	): Promise<McpUpstreamInfo> {
		const existing = await this.prisma.mcpUpstream.findUnique({
			where: { id },
			include: { _count: { select: { tools: true } } },
		});
		if (!existing) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_NOT_FOUND,
				"未找到 MCP 上游",
				404,
			);
		}
		if (
			existing.transport === "builtin" &&
			(input.transport !== undefined ||
				input.url !== undefined ||
				input.publicHeaders !== undefined ||
				input.secretHeaders !== undefined)
		) {
			throw mcpServiceError(
				MCP_ERROR_CODES.BUILTIN_IMMUTABLE,
				"内建 VCPDeck 上游不允许修改传输、URL 或凭据",
				400,
			);
		}

		const prevCfg = parseUpstreamConfig(existing.configJson);
		const nextCfg = {
			url: input.url ?? prevCfg.url,
			timeoutMs: input.timeoutMs ?? prevCfg.timeoutMs,
			publicHeaders: input.publicHeaders ?? prevCfg.publicHeaders,
		};

		let secretPatch: {
			secretCiphertext?: string | null;
			secretKeyVersion?: number | null;
			secretHeaderNames?: string;
		} = {};
		if (input.secretHeaders === null) {
			secretPatch = {
				secretCiphertext: null,
				secretKeyVersion: null,
				secretHeaderNames: "[]",
			};
		} else if (input.secretHeaders !== undefined) {
			secretPatch = await this.catalog.encryptSecretHeaders(
				input.secretHeaders,
			);
		}

		const updated = await this.prisma.mcpUpstream.update({
			where: { id },
			data: {
				...(input.name !== undefined ? { name: input.name } : {}),
				...(input.description !== undefined
					? { description: input.description }
					: {}),
				...(input.transport !== undefined
					? { transport: input.transport }
					: {}),
				...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
				...(existing.transport !== "builtin"
					? { configJson: JSON.stringify(nextCfg) }
					: {}),
				...secretPatch,
			},
			include: { _count: { select: { tools: true } } },
		});

		await this.catalog.pool.invalidate(id);
		return this.toUpstreamInfo(updated, updated._count.tools);
	}

	async deleteUpstream(id: string): Promise<{ id: string; deleted: true }> {
		const existing = await this.prisma.mcpUpstream.findUnique({ where: { id } });
		if (!existing) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_NOT_FOUND,
				"未找到 MCP 上游",
				404,
			);
		}
		if (
			existing.transport === "builtin" ||
			existing.id === MCP_BUILTIN_UPSTREAM_ID
		) {
			throw mcpServiceError(
				MCP_ERROR_CODES.BUILTIN_IMMUTABLE,
				"内建 VCPDeck 上游不可删除，可通过停用或 Profile 裁剪控制暴露范围",
				400,
			);
		}
		await this.catalog.pool.invalidate(id);
		await this.prisma.mcpUpstream.delete({ where: { id } });
		return { id, deleted: true };
	}

	async syncUpstream(idOrSlug: string): Promise<McpSyncResult> {
		const byId = await this.prisma.mcpUpstream.findUnique({
			where: { id: idOrSlug },
		});
		if (byId) return this.catalog.syncUpstream(byId.id);
		const bySlug = await this.prisma.mcpUpstream.findUnique({
			where: { slug: idOrSlug },
		});
		if (bySlug) return this.catalog.syncUpstream(bySlug.id);
		throw mcpServiceError(
			MCP_ERROR_CODES.UPSTREAM_NOT_FOUND,
			"未找到 MCP 上游",
			404,
		);
	}

	async listUpstreamTools(
		upstreamId: string,
		query?: string,
		page = 1,
		pageSize = 50,
	): Promise<PaginatedResult<McpToolInfo>> {
		const upstream = await this.prisma.mcpUpstream.findUnique({
			where: { id: upstreamId },
		});
		if (!upstream) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_NOT_FOUND,
				"未找到 MCP 上游",
				404,
			);
		}
		const trimmed = query?.trim();
		const where = {
			upstreamId,
			...(trimmed
				? {
						OR: [
							{ rawName: { contains: trimmed } },
							{ exposedName: { contains: trimmed } },
							{ summary: { contains: trimmed } },
						],
					}
				: {}),
		};
		const [rows, total] = await Promise.all([
			this.prisma.mcpToolCache.findMany({
				where,
				orderBy: { exposedName: "asc" },
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.mcpToolCache.count({ where }),
		]);
		return {
			data: rows.map((row) => ({
				id: row.id,
				upstreamId: row.upstreamId,
				upstreamSlug: upstream.slug,
				rawName: row.rawName,
				exposedName: row.exposedName,
				summary: row.summary,
				description: row.description,
				compactedSchema: safeJsonParse<Record<string, unknown>>(
					row.compactedSchemaJson,
					{ type: "object" },
				),
				riskLevel: row.riskLevel as McpToolRiskLevel,
				schemaHash: row.schemaHash,
				updatedAt: row.updatedAt.toISOString(),
			})),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	// ── Profile 管理 ──

	async listProfiles(
		page = 1,
		pageSize = 20,
	): Promise<PaginatedResult<McpProfileInfo>> {
		const [rows, total] = await Promise.all([
			this.prisma.mcpProfile.findMany({
				orderBy: [{ createdAt: "asc" }, { id: "asc" }],
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.mcpProfile.count(),
		]);
		const data = await Promise.all(
			rows.map((row) => this.buildProfileInfo(row.id)),
		);
		return {
			data,
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	async createProfile(input: McpProfileCreateInput): Promise<McpProfileInfo> {
		const existing = await this.prisma.mcpProfile.findUnique({
			where: { slug: input.slug },
		});
		if (existing) {
			throw mcpServiceError(
				MCP_ERROR_CODES.SLUG_CONFLICT,
				`Profile slug "${input.slug}" 已存在`,
				409,
			);
		}
		await this.assertBindingsExist(input.bindings ?? []);

		const id = randomUUID();
		await this.prisma.mcpProfile.create({
			data: {
				id,
				slug: input.slug,
				name: input.name,
				description: input.description ?? "",
				exposureMode: input.exposureMode ?? "lazy-meta",
				pinnedToolsJson: JSON.stringify(input.pinnedTools ?? []),
				maxOutputBytes: input.maxOutputBytes ?? MCP_LIMITS.defaultOutputBytes,
				enabled: input.enabled ?? true,
				bindings: {
					create: (input.bindings ?? []).map((b) => ({
						id: randomUUID(),
						upstreamId: b.upstreamId,
						allowToolsJson: JSON.stringify(b.allowTools ?? []),
						denyToolsJson: JSON.stringify(b.denyTools ?? []),
					})),
				},
			},
		});
		return this.buildProfileInfo(id);
	}

	async updateProfile(
		id: string,
		input: McpProfileUpdateInput,
	): Promise<McpProfileInfo> {
		const existing = await this.prisma.mcpProfile.findUnique({ where: { id } });
		if (!existing) {
			throw mcpServiceError(
				MCP_ERROR_CODES.PROFILE_NOT_FOUND,
				"未找到 MCP Profile",
				404,
			);
		}
		if (input.bindings !== undefined) {
			await this.assertBindingsExist(input.bindings);
		}

		await this.prisma.$transaction(async (tx) => {
			await tx.mcpProfile.update({
				where: { id },
				data: {
					...(input.name !== undefined ? { name: input.name } : {}),
					...(input.description !== undefined
						? { description: input.description }
						: {}),
					...(input.exposureMode !== undefined
						? { exposureMode: input.exposureMode }
						: {}),
					...(input.pinnedTools !== undefined
						? { pinnedToolsJson: JSON.stringify(input.pinnedTools) }
						: {}),
					...(input.maxOutputBytes !== undefined
						? { maxOutputBytes: input.maxOutputBytes }
						: {}),
					...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
				},
			});
			if (input.bindings !== undefined) {
				await tx.mcpProfileBinding.deleteMany({ where: { profileId: id } });
				for (const b of input.bindings) {
					await tx.mcpProfileBinding.create({
						data: {
							id: randomUUID(),
							profileId: id,
							upstreamId: b.upstreamId,
							allowToolsJson: JSON.stringify(b.allowTools ?? []),
							denyToolsJson: JSON.stringify(b.denyTools ?? []),
						},
					});
				}
			}
		});
		return this.buildProfileInfo(id);
	}

	async deleteProfile(id: string): Promise<{ id: string; deleted: true }> {
		const existing = await this.prisma.mcpProfile.findUnique({ where: { id } });
		if (!existing) {
			throw mcpServiceError(
				MCP_ERROR_CODES.PROFILE_NOT_FOUND,
				"未找到 MCP Profile",
				404,
			);
		}
		if (existing.slug === MCP_DEFAULT_PROFILE_SLUG) {
			throw mcpServiceError(
				MCP_ERROR_CODES.BUILTIN_IMMUTABLE,
				"默认 default Profile 不可删除，可编辑或停用",
				400,
			);
		}
		await this.prisma.mcpProfile.delete({ where: { id } });
		return { id, deleted: true };
	}

	async previewResolvedTools(id: string): Promise<McpResolvedToolsPreview> {
		const resolved = await this.catalog.resolveProfile(id, true);
		const eagerPayload = resolved.tools.map((t) => ({
			name: t.exposedName,
			description: t.description || t.summary,
			inputSchema: t.compactedSchema,
		}));
		const estimatedEagerTokens =
			resolved.tools.length === 0 ? 0 : estimateTokens(eagerPayload);

		let exposedOnListCount: number;
		let estimatedCurrentTokens: number;
		if (resolved.exposureMode === "eager") {
			exposedOnListCount = resolved.tools.length;
			estimatedCurrentTokens = estimatedEagerTokens;
		} else {
			const pinnedSet = new Set(resolved.pinnedTools);
			const pinnedTools = resolved.tools.filter((t) =>
				pinnedSet.has(t.exposedName),
			);
			exposedOnListCount = 4 + pinnedTools.length;
			estimatedCurrentTokens =
				900 + (pinnedTools.length > 0 ? estimateTokens(pinnedTools) : 0);
		}

		return {
			profileId: resolved.profileId,
			profileSlug: resolved.profileSlug,
			exposureMode: resolved.exposureMode,
			totalTools: resolved.tools.length,
			exposedOnListCount,
			estimatedEagerTokens,
			estimatedCurrentTokens,
			tools: resolved.tools,
		};
	}

	// ── 最小审计查询 ──

	async listAuditLogs(options: {
		profileSlug?: string;
		upstreamSlug?: string;
		status?: McpAuditStatus;
		page?: number;
		pageSize?: number;
	}): Promise<PaginatedResult<McpAuditLogInfo>> {
		const page = Math.max(1, options.page ?? 1);
		const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 20));
		const where = {
			...(options.profileSlug ? { profileSlug: options.profileSlug } : {}),
			...(options.upstreamSlug ? { upstreamSlug: options.upstreamSlug } : {}),
			...(options.status ? { status: options.status } : {}),
		};
		const [rows, total] = await Promise.all([
			this.prisma.mcpAuditLog.findMany({
				where,
				orderBy: [{ id: "desc" }],
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.mcpAuditLog.count({ where }),
		]);
		return {
			data: rows.map((row) => ({
				id: row.id,
				profileSlug: row.profileSlug,
				upstreamSlug: row.upstreamSlug,
				toolName: row.toolName,
				identityId: row.identityId,
				actorName: row.actorName,
				status: row.status as McpAuditStatus,
				errorCode: row.errorCode,
				durationMs: row.durationMs,
				outputBytes: row.outputBytes,
				truncated: row.truncated,
				createdAt: row.createdAt.toISOString(),
			})),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	// ── 内部映射与校验 ──

	private async assertBindingsExist(
		bindings: McpProfileBindingInput[],
	): Promise<void> {
		if (bindings.length === 0) return;
		const ids = bindings.map((b) => b.upstreamId);
		const found = await this.prisma.mcpUpstream.findMany({
			where: { id: { in: ids } },
			select: { id: true },
		});
		const foundSet = new Set(found.map((f) => f.id));
		for (const id of ids) {
			if (!foundSet.has(id)) {
				throw mcpServiceError(
					MCP_ERROR_CODES.UPSTREAM_NOT_FOUND,
					`绑定引用了不存在的上游: ${id}`,
					400,
				);
			}
		}
	}

	private async buildProfileInfo(profileId: string): Promise<McpProfileInfo> {
		const row = await this.prisma.mcpProfile.findUniqueOrThrow({
			where: { id: profileId },
		});
		const resolved = await this.catalog.resolveProfile(profileId, true);
		return {
			id: row.id,
			slug: row.slug,
			name: row.name,
			description: row.description,
			exposureMode: row.exposureMode as McpExposureMode,
			pinnedTools: resolved.pinnedTools,
			maxOutputBytes: row.maxOutputBytes,
			enabled: row.enabled,
			bindings: resolved.bindings,
			resolvedToolCount: resolved.tools.length,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	private toUpstreamInfo(
		row: {
			id: string;
			slug: string;
			name: string;
			description: string;
			transport: string;
			enabled: boolean;
			configJson: string;
			secretCiphertext: string | null;
			secretHeaderNames: string;
			healthStatus: string;
			lastSyncedAt: Date | null;
			lastErrorCode: string | null;
			lastErrorMessage: string | null;
			createdAt: Date;
			updatedAt: Date;
		},
		toolCount: number,
	): McpUpstreamInfo {
		const cfg = parseUpstreamConfig(row.configJson);
		return {
			id: row.id,
			slug: row.slug,
			name: row.name,
			description: row.description,
			transport: row.transport as McpUpstreamTransport,
			enabled: row.enabled,
			url: cfg.url,
			timeoutMs: cfg.timeoutMs,
			publicHeaders: cfg.publicHeaders,
			hasSecrets: Boolean(row.secretCiphertext),
			secretHeaderNames: safeJsonParse<string[]>(row.secretHeaderNames, []),
			healthStatus: row.healthStatus as McpUpstreamHealthStatus,
			lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
			lastErrorCode: row.lastErrorCode,
			lastErrorMessage: row.lastErrorMessage,
			toolCount,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString(),
		};
	}
}
