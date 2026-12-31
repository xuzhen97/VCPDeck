/**
 * MCP 管理面编排服务（上游注册、Profile 打包、工具目录查询、审计与开箱默认种子）。
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
	MCP_BUILTIN_UPSTREAM_ID,
	MCP_BUILTIN_UPSTREAM_SLUG,
	MCP_VCP_UPSTREAM_ID,
	MCP_VCP_UPSTREAM_SLUG,
	MCP_DEFAULT_PROFILE_ID,
	MCP_DEFAULT_PROFILE_SLUG,
	MCP_ERROR_CODES,
	MCP_LIMITS,
	isManagedMcpTransport,
	isValidMcpSlug,
	parseMcpServersJson,
	parseMcpUpstreamCreateInput,
	parseMcpUpstreamUpdateInput,
	type ActorContext,
	type McpAuditLogInfo,
	type McpAuditStatus,
	type McpExposureMode,
	type McpExternalTransport,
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
import { ProxyService } from "../proxy/proxy.service.js";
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
		@Optional() @Inject(ProxyService) private readonly proxies?: ProxyService,
	) {}

	private async resolveBindableProxyId(
		proxyId: string | null | undefined,
	): Promise<string | null> {
		if (!proxyId) return null;
		if (!this.proxies) {
			throw mcpServiceError(
				MCP_ERROR_CODES.INVALID_INPUT,
				"出站代理服务不可用",
				503,
			);
		}
		const proxy = await this.proxies.assertBindableProxy(proxyId);
		return proxy.id;
	}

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

		// 幂等初始化受管 VCPToolBox 生态插件虚拟上游（ADR-0088）
		let vcpUpstream = await this.prisma.mcpUpstream.findUnique({
			where: { id: MCP_VCP_UPSTREAM_ID },
		});
		let vcpNewlyCreated = false;
		if (!vcpUpstream) {
			const bySlug = await this.prisma.mcpUpstream.findUnique({
				where: { slug: MCP_VCP_UPSTREAM_SLUG },
			});
			if (!bySlug) {
				vcpUpstream = await this.prisma.mcpUpstream.create({
					data: {
						id: MCP_VCP_UPSTREAM_ID,
						slug: MCP_VCP_UPSTREAM_SLUG,
						name: "VCPToolBox 生态插件",
						description:
							"经 VCPBridge HumanToolBox V2 代理调用 VCPToolBox 本地与分布式生态插件（ADR-0088）。",
						transport: "vcp-human",
						enabled: true,
						configJson: "{}",
						healthStatus: "unknown",
					},
				});
				vcpNewlyCreated = true;
			} else {
				vcpUpstream = bySlug;
			}
		}

		// 非阻塞尝试同步一次 VCP 插件目录（未配置或上游离线时不阻断启动）
		await this.catalog.syncUpstream(vcpUpstream.id).catch(() => {});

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
						"默认懒加载（lazy-meta）网关包，自动聚合 VCPDeck 内建控制能力与 VCPToolBox 生态插件。",
					exposureMode: "lazy-meta",
					pinnedToolsJson: "[]",
					maxOutputBytes: MCP_LIMITS.defaultOutputBytes,
					enabled: true,
					bindings: {
						create: [
							{
								id: randomUUID(),
								upstreamId: builtin.id,
								allowToolsJson: "[]",
								denyToolsJson: "[]",
							},
							{
								id: randomUUID(),
								upstreamId: vcpUpstream.id,
								allowToolsJson: "[]",
								denyToolsJson: "[]",
							},
						],
					},
				},
			});
		} else if (vcpNewlyCreated) {
			// 老实例首次升级创建 `vcp` 上游时，自动将其绑定进 default Profile（管理员后续若手动解绑不再强制恢复）
			const existingBinding = await this.prisma.mcpProfileBinding.findFirst({
				where: {
					profileId: defaultProfile.id,
					upstreamId: vcpUpstream.id,
				},
			});
			if (!existingBinding) {
				await this.prisma.mcpProfileBinding.create({
					data: {
						id: randomUUID(),
						profileId: defaultProfile.id,
						upstreamId: vcpUpstream.id,
						allowToolsJson: "[]",
						denyToolsJson: "[]",
					},
				});
			}
		}
	}

	// ── 上游管理 ──

	async listUpstreams(
		page = 1,
		pageSize = 20,
	): Promise<PaginatedResult<McpUpstreamInfo>> {
		const [rows, total] = await Promise.all([
			this.prisma.mcpUpstream.findMany({
				include: {
					_count: { select: { tools: true } },
					proxy: { select: { id: true, slug: true, name: true } },
				},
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

	async createUpstream(
		input: McpUpstreamCreateInput,
		actor?: ActorContext,
	): Promise<McpUpstreamInfo> {
		if (input.transport === "stdio") {
			if (actor && !actor.isAdmin) {
				throw mcpServiceError(
					"FORBIDDEN",
					"仅管理员可创建本机 stdio MCP 上游",
					403,
				);
			}
			this.catalog.assertStdioEnabled();
		}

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

		const isStdio = input.transport === "stdio";
		const encrypted = await this.catalog.encryptSecretMap(
			isStdio ? (input.secretEnv ?? {}) : (input.secretHeaders ?? {}),
		);
		const configJson = isStdio
			? JSON.stringify({
					command: input.command,
					args: input.args ?? [],
					cwd: input.cwd ?? null,
					timeoutMs: input.timeoutMs ?? MCP_LIMITS.stdioDefaultTimeoutMs,
					publicEnv: input.publicEnv ?? {},
				})
			: JSON.stringify({
					url: input.url,
					timeoutMs: input.timeoutMs ?? MCP_LIMITS.defaultTimeoutMs,
					publicHeaders: input.publicHeaders ?? {},
				});

		const proxyId = await this.resolveBindableProxyId(input.proxyId);
		const created = await this.prisma.mcpUpstream.create({
			data: {
				id: randomUUID(),
				slug: input.slug,
				name: input.name,
				description: input.description ?? "",
				transport: input.transport,
				enabled: input.enabled ?? true,
				configJson,
				proxyId,
				...encrypted,
				healthStatus: "unknown",
			},
			include: { proxy: { select: { id: true, slug: true, name: true } } },
		});
		return this.toUpstreamInfo(created, 0);
	}

	async updateUpstream(
		id: string,
		input: McpUpstreamUpdateInput,
		actor?: ActorContext,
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
			isManagedMcpTransport(existing.transport) &&
			(input.transport !== undefined ||
				input.url !== undefined ||
				input.command !== undefined ||
				input.args !== undefined ||
				input.cwd !== undefined ||
				input.publicHeaders !== undefined ||
				input.secretHeaders !== undefined ||
				input.publicEnv !== undefined ||
				input.secretEnv !== undefined ||
				input.proxyId !== undefined)
		) {
			throw mcpServiceError(
				MCP_ERROR_CODES.BUILTIN_IMMUTABLE,
				"受管内置上游不允许修改传输、URL、命令、代理或凭据",
				400,
			);
		}

		const nextTransport = (input.transport ??
			existing.transport) as McpExternalTransport;
		const touchesStdio =
			existing.transport === "stdio" || nextTransport === "stdio";
		if (touchesStdio && actor && !actor.isAdmin) {
			throw mcpServiceError(
				"FORBIDDEN",
				"仅管理员可修改本机 stdio MCP 上游",
				403,
			);
		}
		const onlyTogglingDisabled =
			existing.transport === "stdio" &&
			nextTransport === "stdio" &&
			input.enabled === false &&
			input.command === undefined &&
			input.args === undefined &&
			input.cwd === undefined &&
			input.publicEnv === undefined &&
			input.secretEnv === undefined;
		if (nextTransport === "stdio" && !onlyTogglingDisabled) {
			this.catalog.assertStdioEnabled();
		}

		const prevCfg = parseUpstreamConfig(existing.configJson);
		const transportChanged =
			input.transport !== undefined && input.transport !== existing.transport;

		let nextCfgJson: string | undefined;
		let secretPatch: {
			secretCiphertext?: string | null;
			secretKeyVersion?: number | null;
			secretHeaderNames?: string;
		} = {};

		if (!isManagedMcpTransport(existing.transport)) {
			if (nextTransport === "stdio") {
				if (
					input.url !== undefined ||
					input.publicHeaders !== undefined ||
					input.secretHeaders !== undefined
				) {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_INPUT,
						"stdio 上游不支持 url 或 HTTP Headers",
						400,
					);
				}
				const nextCommand =
					input.command ?? (transportChanged ? null : prevCfg.command);
				if (!nextCommand) {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_INPUT,
						"切换为 stdio 传输时必须提供 command",
						400,
					);
				}
				const nextCfg = {
					command: nextCommand,
					args: input.args ?? (transportChanged ? [] : prevCfg.args),
					cwd:
						input.cwd !== undefined
							? input.cwd
							: transportChanged
								? null
								: prevCfg.cwd,
					timeoutMs:
						input.timeoutMs ??
						(transportChanged
							? MCP_LIMITS.stdioDefaultTimeoutMs
							: prevCfg.timeoutMs),
					publicEnv:
						input.publicEnv ?? (transportChanged ? {} : prevCfg.publicEnv),
				};
				nextCfgJson = JSON.stringify(nextCfg);

				if (input.secretEnv === null) {
					secretPatch = {
						secretCiphertext: null,
						secretKeyVersion: null,
						secretHeaderNames: "[]",
					};
				} else if (input.secretEnv !== undefined) {
					secretPatch = await this.catalog.encryptSecretMap(input.secretEnv);
				} else if (transportChanged) {
					secretPatch = {
						secretCiphertext: null,
						secretKeyVersion: null,
						secretHeaderNames: "[]",
					};
				}
			} else {
				if (
					input.command !== undefined ||
					input.args !== undefined ||
					input.cwd !== undefined ||
					input.publicEnv !== undefined ||
					input.secretEnv !== undefined
				) {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_INPUT,
						`${nextTransport} 上游不支持 command/args/cwd/env 字段`,
						400,
					);
				}
				const nextUrl = input.url ?? (transportChanged ? null : prevCfg.url);
				if (!nextUrl) {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_INPUT,
						`切换为 ${nextTransport} 传输时必须提供 url`,
						400,
					);
				}
				const nextCfg = {
					url: nextUrl,
					timeoutMs:
						input.timeoutMs ??
						(transportChanged ? MCP_LIMITS.defaultTimeoutMs : prevCfg.timeoutMs),
					publicHeaders:
						input.publicHeaders ??
						(transportChanged ? {} : prevCfg.publicHeaders),
				};
				nextCfgJson = JSON.stringify(nextCfg);

				if (input.secretHeaders === null) {
					secretPatch = {
						secretCiphertext: null,
						secretKeyVersion: null,
						secretHeaderNames: "[]",
					};
				} else if (input.secretHeaders !== undefined) {
					secretPatch = await this.catalog.encryptSecretMap(input.secretHeaders);
				} else if (transportChanged) {
					secretPatch = {
						secretCiphertext: null,
						secretKeyVersion: null,
						secretHeaderNames: "[]",
					};
				}
			}
		}

		const resolvedProxyId =
			input.proxyId !== undefined
				? await this.resolveBindableProxyId(input.proxyId)
				: undefined;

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
				...(resolvedProxyId !== undefined ? { proxyId: resolvedProxyId } : {}),
				...(nextCfgJson !== undefined ? { configJson: nextCfgJson } : {}),
				...secretPatch,
			},
			include: {
				_count: { select: { tools: true } },
				proxy: { select: { id: true, slug: true, name: true } },
			},
		});

		await this.catalog.pool.invalidate(id);
		return this.toUpstreamInfo(updated, updated._count.tools);
	}

	async deleteUpstream(
		id: string,
		actor?: ActorContext,
	): Promise<{ id: string; deleted: true }> {
		const existing = await this.prisma.mcpUpstream.findUnique({ where: { id } });
		if (!existing) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_NOT_FOUND,
				"未找到 MCP 上游",
				404,
			);
		}
		if (
			isManagedMcpTransport(existing.transport) ||
			existing.id === MCP_BUILTIN_UPSTREAM_ID ||
			existing.id === MCP_VCP_UPSTREAM_ID
		) {
			throw mcpServiceError(
				MCP_ERROR_CODES.BUILTIN_IMMUTABLE,
				"受管内置上游不可删除，可通过停用或 Profile 裁剪控制暴露范围",
				400,
			);
		}
		if (existing.transport === "stdio" && actor && !actor.isAdmin) {
			throw mcpServiceError(
				"FORBIDDEN",
				"仅管理员可删除本机 stdio MCP 上游",
				403,
			);
		}
		await this.catalog.pool.invalidate(id);
		await this.prisma.mcpUpstream.delete({ where: { id } });
		return { id, deleted: true };
	}

	async syncUpstream(idOrSlug: string): Promise<McpSyncResult> {
		const row = await this.findUpstreamRowByIdOrSlug(idOrSlug);
		return this.catalog.syncUpstream(row.id);
	}

	/** 按 id 或 slug 查找上游安全投影。 */
	async findUpstreamByIdOrSlug(idOrSlug: string): Promise<McpUpstreamInfo> {
		const row = await this.findUpstreamRowByIdOrSlug(idOrSlug);
		return this.toUpstreamInfo(row, row._count.tools);
	}

	private async findUpstreamRowByIdOrSlug(idOrSlug: string) {
		const include = {
			_count: { select: { tools: true } },
			proxy: { select: { id: true, slug: true, name: true } },
		};
		const byId = await this.prisma.mcpUpstream.findUnique({
			where: { id: idOrSlug },
			include,
		});
		if (byId) return byId;
		const bySlug = await this.prisma.mcpUpstream.findUnique({
			where: { slug: idOrSlug },
			include,
		});
		if (bySlug) return bySlug;
		throw mcpServiceError(
			MCP_ERROR_CODES.UPSTREAM_NOT_FOUND,
			`未找到 MCP 上游: ${idOrSlug}`,
			404,
		);
	}

	/** 将指定上游绑定或裁剪进目标 Profile，或从 Profile 中移除。 */
	async bindUpstreamToProfile(
		profileIdOrSlug: string,
		upstreamIdOrSlug: string,
		options: {
			allowTools?: string[];
			denyTools?: string[];
			remove?: boolean;
			preserveExistingRules?: boolean;
		} = {},
	): Promise<{
		profileId: string;
		profileSlug: string;
		upstreamId: string;
		upstreamSlug: string;
		status: "added" | "updated" | "already_bound" | "removed" | "not_bound";
		allowTools: string[];
		denyTools: string[];
	}> {
		const profile =
			(await this.prisma.mcpProfile.findUnique({
				where: { id: profileIdOrSlug },
			})) ??
			(await this.prisma.mcpProfile.findUnique({
				where: { slug: profileIdOrSlug },
			}));
		if (!profile) {
			throw mcpServiceError(
				MCP_ERROR_CODES.PROFILE_NOT_FOUND,
				`未找到 MCP Profile: ${profileIdOrSlug}`,
				404,
			);
		}
		const upstream = await this.findUpstreamRowByIdOrSlug(upstreamIdOrSlug);

		const existing = await this.prisma.mcpProfileBinding.findUnique({
			where: {
				profileId_upstreamId: {
					profileId: profile.id,
					upstreamId: upstream.id,
				},
			},
		});

		if (options.remove) {
			if (!existing) {
				return {
					profileId: profile.id,
					profileSlug: profile.slug,
					upstreamId: upstream.id,
					upstreamSlug: upstream.slug,
					status: "not_bound",
					allowTools: [],
					denyTools: [],
				};
			}
			await this.prisma.mcpProfileBinding.delete({ where: { id: existing.id } });
			return {
				profileId: profile.id,
				profileSlug: profile.slug,
				upstreamId: upstream.id,
				upstreamSlug: upstream.slug,
				status: "removed",
				allowTools: [],
				denyTools: [],
			};
		}

		if (existing) {
			const prevAllow = safeJsonParse<string[]>(existing.allowToolsJson, []);
			const prevDeny = safeJsonParse<string[]>(existing.denyToolsJson, []);
			if (
				options.preserveExistingRules &&
				options.allowTools === undefined &&
				options.denyTools === undefined
			) {
				return {
					profileId: profile.id,
					profileSlug: profile.slug,
					upstreamId: upstream.id,
					upstreamSlug: upstream.slug,
					status: "already_bound",
					allowTools: prevAllow,
					denyTools: prevDeny,
				};
			}
			const nextAllow = options.allowTools ?? prevAllow;
			const nextDeny = options.denyTools ?? prevDeny;
			await this.prisma.mcpProfileBinding.update({
				where: { id: existing.id },
				data: {
					allowToolsJson: JSON.stringify(nextAllow),
					denyToolsJson: JSON.stringify(nextDeny),
				},
			});
			return {
				profileId: profile.id,
				profileSlug: profile.slug,
				upstreamId: upstream.id,
				upstreamSlug: upstream.slug,
				status: "updated",
				allowTools: nextAllow,
				denyTools: nextDeny,
			};
		}

		const nextAllow = options.allowTools ?? [];
		const nextDeny = options.denyTools ?? [];
		await this.prisma.mcpProfileBinding.create({
			data: {
				id: randomUUID(),
				profileId: profile.id,
				upstreamId: upstream.id,
				allowToolsJson: JSON.stringify(nextAllow),
				denyToolsJson: JSON.stringify(nextDeny),
			},
		});
		return {
			profileId: profile.id,
			profileSlug: profile.slug,
			upstreamId: upstream.id,
			upstreamSlug: upstream.slug,
			status: "added",
			allowTools: nextAllow,
			denyTools: nextDeny,
		};
	}

	/** 一步导入标准 `mcpServers` JSON 配置（加密凭据、同步目录并默认挂载至目标 Profile）。 */
	async importStdioServers(
		input: {
			configJson: string | Record<string, unknown>;
			slug?: string;
			profileSlug?: string;
			bindToProfile?: boolean;
			sync?: boolean;
			overwrite?: boolean;
		},
		actor?: ActorContext,
	) {
		if (actor && !actor.isAdmin) {
			throw mcpServiceError(
				"FORBIDDEN",
				"仅管理员可导入或配置本机 stdio MCP 上游",
				403,
			);
		}
		this.catalog.assertStdioEnabled();

		const rawText =
			typeof input.configJson === "string"
				? input.configJson
				: JSON.stringify(input.configJson);
		const candidates = parseMcpServersJson(rawText);
		if (input.slug && candidates.length > 1) {
			throw mcpServiceError(
				MCP_ERROR_CODES.INVALID_INPUT,
				"导入多个 MCP 服务时不能同时指定单个覆盖 slug",
				400,
			);
		}
		if (input.slug && !isValidMcpSlug(input.slug)) {
			throw mcpServiceError(
				MCP_ERROR_CODES.INVALID_INPUT,
				"slug 必须以小写字母开头，仅含小写字母、数字、下划线和短横线，且不能包含连续双下划线 '__'（最长 32 位）",
				400,
			);
		}

		const shouldBind = input.bindToProfile !== false;
		const targetProfile =
			input.profileSlug?.trim() || MCP_DEFAULT_PROFILE_SLUG;
		const shouldSync = input.sync !== false;

		const results: Array<{
			slug: string;
			action: "created" | "updated";
			upstream: McpUpstreamInfo;
			sync: McpSyncResult | null;
			syncError: string | null;
			binding: Awaited<ReturnType<McpAdminService["bindUpstreamToProfile"]>> | null;
		}> = [];

		for (const item of candidates) {
			const slug = input.slug ?? item.suggestedSlug;
			const existing = await this.prisma.mcpUpstream.findUnique({
				where: { slug },
			});
			let action: "created" | "updated";
			let upstream: McpUpstreamInfo;

			if (existing) {
				if (isManagedMcpTransport(existing.transport)) {
					throw mcpServiceError(
						MCP_ERROR_CODES.BUILTIN_IMMUTABLE,
						`slug "${slug}" 为受管内置上游保留`,
						400,
					);
				}
				if (!input.overwrite) {
					throw mcpServiceError(
						MCP_ERROR_CODES.SLUG_CONFLICT,
						`上游 slug "${slug}" 已存在；如需覆盖更新请传 overwrite=true`,
						409,
					);
				}
				const patch = parseMcpUpstreamUpdateInput({
					name: item.name,
					transport: "stdio",
					command: item.command,
					args: item.args,
					cwd: item.cwd,
					secretEnv: item.env,
				});
				upstream = await this.updateUpstream(existing.id, patch, actor);
				action = "updated";
			} else {
				const createInput = parseMcpUpstreamCreateInput({
					slug,
					name: item.name,
					transport: "stdio",
					command: item.command,
					args: item.args,
					cwd: item.cwd,
					secretEnv: item.env,
				});
				upstream = await this.createUpstream(createInput, actor);
				action = "created";
			}

			let syncRes: McpSyncResult | null = null;
			let syncError: string | null = null;
			if (shouldSync) {
				try {
					syncRes = await this.catalog.syncUpstream(upstream.id);
					upstream = await this.findUpstreamByIdOrSlug(upstream.id);
				} catch (err) {
					syncError = err instanceof Error ? err.message : String(err);
				}
			}

			const binding = shouldBind
				? await this.bindUpstreamToProfile(targetProfile, upstream.id, {
						preserveExistingRules: true,
					})
				: null;

			results.push({
				slug: upstream.slug,
				action,
				upstream,
				sync: syncRes,
				syncError,
				binding,
			});
		}

		return {
			total: results.length,
			profileSlug: shouldBind ? targetProfile : null,
			items: results,
		};
	}

	/** 幂等创建或更新单个外部上游，并可选自动同步和挂载至 Profile。 */
	async upsertUpstream(
		input: {
			raw: Record<string, unknown>;
			sync?: boolean;
			profileSlug?: string;
			bindToProfile?: boolean;
		},
		actor?: ActorContext,
	) {
		if (actor && !actor.isAdmin) {
			throw mcpServiceError(
				"FORBIDDEN",
				"仅管理员可创建或更新 MCP 上游",
				403,
			);
		}
		const rawSlug =
			typeof input.raw.slug === "string" ? input.raw.slug.trim() : "";
		if (!rawSlug || !isValidMcpSlug(rawSlug)) {
			throw mcpServiceError(
				MCP_ERROR_CODES.INVALID_INPUT,
				"slug 必须以小写字母开头，仅含小写字母、数字、下划线和短横线，且不能包含连续双下划线 '__'（最长 32 位）",
				400,
			);
		}
		const existing = await this.prisma.mcpUpstream.findUnique({
			where: { slug: rawSlug },
		});

		let action: "created" | "updated";
		let upstream: McpUpstreamInfo;
		if (existing) {
			if (isManagedMcpTransport(existing.transport)) {
				throw mcpServiceError(
					MCP_ERROR_CODES.BUILTIN_IMMUTABLE,
					`slug "${rawSlug}" 为受管内置上游保留`,
					400,
				);
			}
			const { slug: _omitSlug, ...patchBody } = input.raw;
			const patch = parseMcpUpstreamUpdateInput(patchBody);
			upstream = await this.updateUpstream(existing.id, patch, actor);
			action = "updated";
		} else {
			const createInput = parseMcpUpstreamCreateInput(input.raw);
			upstream = await this.createUpstream(createInput, actor);
			action = "created";
		}

		let syncRes: McpSyncResult | null = null;
		let syncError: string | null = null;
		if (input.sync !== false && upstream.enabled) {
			try {
				syncRes = await this.catalog.syncUpstream(upstream.id);
				upstream = await this.findUpstreamByIdOrSlug(upstream.id);
			} catch (err) {
				syncError = err instanceof Error ? err.message : String(err);
			}
		}

		const shouldBind = input.bindToProfile !== false;
		const targetProfile =
			input.profileSlug?.trim() || MCP_DEFAULT_PROFILE_SLUG;
		const binding = shouldBind
			? await this.bindUpstreamToProfile(targetProfile, upstream.id, {
					preserveExistingRules: true,
				})
			: null;

		return {
			action,
			upstream,
			sync: syncRes,
			syncError,
			binding,
		};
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
			proxyId?: string | null;
			proxy?: { id: string; slug: string; name: string } | null;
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
		const isStdio = row.transport === "stdio";
		const secretNames = safeJsonParse<string[]>(row.secretHeaderNames, []);
		return {
			id: row.id,
			slug: row.slug,
			name: row.name,
			description: row.description,
			transport: row.transport as McpUpstreamTransport,
			enabled: row.enabled,
			url: isStdio ? null : cfg.url,
			command: isStdio ? cfg.command : null,
			args: isStdio ? cfg.args : [],
			cwd: isStdio ? cfg.cwd : null,
			timeoutMs: cfg.timeoutMs,
			publicHeaders: isStdio ? {} : cfg.publicHeaders,
			hasSecrets: Boolean(row.secretCiphertext),
			secretHeaderNames: isStdio ? [] : secretNames,
			publicEnv: isStdio ? cfg.publicEnv : {},
			secretEnvNames: isStdio ? secretNames : [],
			proxyId: row.proxyId ?? null,
			proxySlug: row.proxy?.slug ?? null,
			proxyName: row.proxy?.name ?? null,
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
