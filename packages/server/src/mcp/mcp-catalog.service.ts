/**
 * MCP 目录缓存、Profile 裁剪视图、零依赖检索与凭据托管服务（ADR-0068）。
 */
import { Inject, Injectable, OnModuleDestroy, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
	MCP_BUILTIN_UPSTREAM_ID,
	MCP_BUILTIN_UPSTREAM_SLUG,
	MCP_VCP_UPSTREAM_ID,
	MCP_VCP_UPSTREAM_SLUG,
	MCP_ERROR_CODES,
	MCP_LIMITS,
	isMcpToolAllowed,
	type McpCallToolResult,
	type McpExposureMode,
	type McpHttpTransport,
	type McpProfileBindingInfo,
	type McpSyncResult,
	type McpToolInfo,
	type McpToolRiskLevel,
} from "@vcpdeck/shared";
import { PrismaService } from "../prisma/prisma.service.js";
import { ProxyService } from "../proxy/proxy.service.js";
import { createProxyFetch } from "../proxy/proxy-transport.js";
import { VcpBridgeService } from "../vcp-bridge/vcp-bridge.service.js";
import { McpBuiltinProvider } from "./mcp-builtin-provider.js";
import {
	loadMcpKeyCipher,
	mcpCipherFromKey,
	mcpServiceError,
	type McpSecretCipher,
} from "./mcp-crypto.js";
import {
	createMcpRootKey,
	isExplicitMcpRootKey,
	readMcpRootKey,
	resolveMcpRootKeyPath,
} from "./mcp-root-key.js";
import {
	compactToolSchema,
	inferToolRiskLevel,
	normalizeExposedToolName,
	truncateUtf8Output,
} from "./mcp-schema-compactor.js";
import {
	McpUpstreamClientPool,
	type UpstreamMcpTransport,
	type UpstreamToolItem,
} from "./mcp-upstream-client.js";

/** 控制面本机 stdio MCP 总开关环境变量名（默认开启，设为 "false" 时禁用）。 */
export const MCP_STDIO_ENABLED_ENV = "VCPDECK_MCP_STDIO_ENABLED";

export interface StoredUpstreamConfig {
	url: string | null;
	command: string | null;
	args: string[];
	cwd: string | null;
	timeoutMs: number;
	publicHeaders: Record<string, string>;
	publicEnv: Record<string, string>;
}

export interface ResolvedProfileContext {
	profileId: string;
	profileSlug: string;
	profileName: string;
	exposureMode: McpExposureMode;
	pinnedTools: string[];
	maxOutputBytes: number;
	bindings: McpProfileBindingInfo[];
	tools: McpToolInfo[];
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function parseStringMap(raw: unknown): Record<string, string> {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return {};
	}
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw)) {
		if (typeof v === "string") out[k] = v;
	}
	return out;
}

export function parseUpstreamConfig(raw: string): StoredUpstreamConfig {
	const parsed = safeJsonParse<Partial<StoredUpstreamConfig>>(raw, {});
	return {
		url: typeof parsed.url === "string" ? parsed.url : null,
		command: typeof parsed.command === "string" ? parsed.command : null,
		args: Array.isArray(parsed.args)
			? parsed.args.filter((item): item is string => typeof item === "string")
			: [],
		cwd: typeof parsed.cwd === "string" ? parsed.cwd : null,
		timeoutMs:
			typeof parsed.timeoutMs === "number"
				? parsed.timeoutMs
				: MCP_LIMITS.defaultTimeoutMs,
		publicHeaders: parseStringMap(parsed.publicHeaders),
		publicEnv: parseStringMap(parsed.publicEnv),
	};
}

/** 根据关键词对工具列表执行轻量中英文分词检索打分。 */
export function scoreAndSearchTools(
	tools: readonly McpToolInfo[],
	query: string,
	limit: number,
): McpToolInfo[] {
	const trimmed = query.trim().toLowerCase();
	if (!trimmed) return tools.slice(0, limit);
	const tokens = trimmed
		.split(/[\s_/.-]+/)
		.map((t) => t.trim())
		.filter((t) => t.length > 0);

	const scored: Array<{ tool: McpToolInfo; score: number }> = [];
	for (const tool of tools) {
		const rawLower = tool.rawName.toLowerCase();
		const exposedLower = tool.exposedName.toLowerCase();
		const slugLower = tool.upstreamSlug.toLowerCase();
		const summaryLower = tool.summary.toLowerCase();
		const descLower = tool.description.toLowerCase();

		let score = 0;
		if (exposedLower === trimmed || rawLower === trimmed) score += 100;
		else if (exposedLower.includes(trimmed) || rawLower.includes(trimmed)) {
			score += 45;
		}
		if (slugLower === trimmed) score += 30;
		if (summaryLower.includes(trimmed)) score += 20;
		if (descLower.includes(trimmed)) score += 10;

		for (const tok of tokens) {
			if (rawLower.includes(tok)) score += 15;
			if (exposedLower.includes(tok)) score += 10;
			if (slugLower.includes(tok)) score += 8;
			if (summaryLower.includes(tok)) score += 6;
			if (descLower.includes(tok)) score += 3;
		}

		if (score > 0) scored.push({ tool, score });
	}

	scored.sort((a, b) => b.score - a.score || a.tool.exposedName.localeCompare(b.tool.exposedName));
	return scored.slice(0, limit).map((item) => item.tool);
}

@Injectable()
export class McpCatalogService implements OnModuleDestroy {
	readonly pool: McpUpstreamClientPool;
	private readonly syncingUpstreams = new Map<string, Promise<McpSyncResult>>();

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(McpBuiltinProvider) private readonly builtin: McpBuiltinProvider,
		@Optional() private readonly env: NodeJS.ProcessEnv = process.env,
		@Optional()
		private readonly readFileImpl: (path: string) => Promise<string> = (p) =>
			readFile(p, "utf8"),
		@Optional() private readonly cwd: string = process.cwd(),
		@Optional() fetcher?: typeof globalThis.fetch,
		@Optional() @Inject(ProxyService) private readonly proxies?: ProxyService,
		@Optional()
		@Inject(VcpBridgeService)
		private readonly vcpBridge?: VcpBridgeService,
	) {
		this.pool = new McpUpstreamClientPool(fetcher);
		this.pool.start();
	}

	async onModuleDestroy(): Promise<void> {
		await this.pool.closeAll();
	}

	/** 代理变更或停用时，立即淘汰使用该代理的活跃上游连接。 */
	async invalidateByProxyId(proxyId: string): Promise<void> {
		const rows = await this.prisma.mcpUpstream.findMany({
			where: { proxyId },
			select: { id: true },
		});
		await Promise.all(rows.map((r) => this.pool.invalidate(r.id)));
	}

	/** 获取或按规则首次创建 MCP 根密钥 cipher；已有密文而密钥损坏/缺失时 fail closed。 */
	async requireCipher(): Promise<McpSecretCipher> {
		if (isExplicitMcpRootKey(this.env)) {
			const cipher = await loadMcpKeyCipher(this.env, this.readFileImpl);
			if (!cipher) {
				throw mcpServiceError(
					MCP_ERROR_CODES.KEY_UNAVAILABLE,
					"MCP 根密钥不可用",
					503,
				);
			}
			return cipher;
		}
		const path = resolveMcpRootKeyPath(this.env, this.cwd);
		const existing = await readMcpRootKey(path);
		if (existing) return mcpCipherFromKey(existing);

		const hasExistingSecrets =
			(await this.prisma.mcpUpstream.count({
				where: { secretCiphertext: { not: null } },
			})) > 0;
		if (hasExistingSecrets) {
			throw mcpServiceError(
				MCP_ERROR_CODES.KEY_UNAVAILABLE,
				"存在历史加密上游凭据但 MCP 根密钥缺失，已拒绝操作",
				503,
			);
		}
		const created = await createMcpRootKey(path);
		return mcpCipherFromKey(created);
	}

	/** 检查当前是否允许运行 Server 本机 stdio MCP 上游。 */
	isStdioEnabled(): boolean {
		return this.env[MCP_STDIO_ENABLED_ENV] !== "false";
	}

	/** 当 `VCPDECK_MCP_STDIO_ENABLED=false` 时 fail closed 拒绝 stdio 操作。 */
	assertStdioEnabled(): void {
		if (!this.isStdioEnabled()) {
			throw mcpServiceError(
				MCP_ERROR_CODES.STDIO_DISABLED,
				"服务端已禁用本机 stdio MCP 上游（VCPDECK_MCP_STDIO_ENABLED=false）",
				403,
			);
		}
	}

	/** 解密上游敏感键值映射（Header 或 Env）。 */
	async decryptSecretMap(
		ciphertext: string | null,
		keyVersion: number | null,
	): Promise<Record<string, string>> {
		if (!ciphertext || keyVersion === null) return {};
		const cipher = await this.requireCipher();
		const json = cipher.decrypt(ciphertext, keyVersion);
		const parsed = safeJsonParse<Record<string, unknown>>(json, {});
		const out: Record<string, string> = {};
		for (const [k, v] of Object.entries(parsed)) {
			if (typeof v === "string") out[k] = v;
		}
		return out;
	}

	/** 加密上游敏感键值映射（Header 或 Env）。 */
	async encryptSecretMap(entries: Record<string, string>): Promise<{
		secretCiphertext: string | null;
		secretKeyVersion: number | null;
		secretHeaderNames: string;
	}> {
		const keys = Object.keys(entries);
		if (keys.length === 0) {
			return {
				secretCiphertext: null,
				secretKeyVersion: null,
				secretHeaderNames: "[]",
			};
		}
		const cipher = await this.requireCipher();
		const enc = cipher.encrypt(JSON.stringify(entries));
		return {
			secretCiphertext: enc.ciphertext,
			secretKeyVersion: enc.keyVersion,
			secretHeaderNames: JSON.stringify(keys),
		};
	}

	/** 兼容别名：解密上游敏感 Headers。 */
	async decryptSecretHeaders(
		ciphertext: string | null,
		keyVersion: number | null,
	): Promise<Record<string, string>> {
		return this.decryptSecretMap(ciphertext, keyVersion);
	}

	/** 兼容别名：加密上游敏感 Headers。 */
	async encryptSecretHeaders(headers: Record<string, string>): Promise<{
		secretCiphertext: string | null;
		secretKeyVersion: number | null;
		secretHeaderNames: string;
	}> {
		return this.encryptSecretMap(headers);
	}

	private async acquireExternalClient(upstream: {
		id: string;
		transport: string;
		configJson: string;
		secretCiphertext: string | null;
		secretKeyVersion: number | null;
		proxyId?: string | null;
	}): Promise<UpstreamMcpTransport> {
		const cfg = parseUpstreamConfig(upstream.configJson);
		const secrets = await this.decryptSecretMap(
			upstream.secretCiphertext,
			upstream.secretKeyVersion,
		);
		let resolvedProxy: Awaited<ReturnType<ProxyService["resolveInternalById"]>> =
			null;
		if (upstream.proxyId) {
			if (!this.proxies) {
				throw mcpServiceError(
					MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
					"出站代理服务不可用",
					503,
				);
			}
			resolvedProxy = await this.proxies.resolveInternalById(upstream.proxyId);
		}
		if (upstream.transport === "stdio") {
			this.assertStdioEnabled();
			if (!cfg.command) {
				throw mcpServiceError(
					MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
					"stdio 上游缺少 command 配置",
					400,
				);
			}
			return this.pool.acquire({
				upstreamId: upstream.id,
				transport: "stdio",
				command: cfg.command,
				args: cfg.args,
				cwd: cfg.cwd,
				timeoutMs: cfg.timeoutMs,
				publicEnv: cfg.publicEnv,
				secretEnv: secrets,
				proxyUrl: resolvedProxy?.url ?? null,
				proxySecret: resolvedProxy?.password ?? null,
			});
		}
		if (!cfg.url) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
				"上游缺少 URL 配置",
				400,
			);
		}
		return this.pool.acquire({
			upstreamId: upstream.id,
			transport: upstream.transport as McpHttpTransport,
			url: cfg.url,
			timeoutMs: cfg.timeoutMs,
			headers: { ...cfg.publicHeaders, ...secrets },
			proxyUrl: resolvedProxy?.url ?? null,
			fetcher: resolvedProxy ? createProxyFetch(resolvedProxy) : undefined,
		});
	}

	/** 同步上游工具目录（含并发去重、Schema 瘦身与健康状态回写）。 */
	async syncUpstream(upstreamId: string): Promise<McpSyncResult> {
		const inflight = this.syncingUpstreams.get(upstreamId);
		if (inflight) return inflight;

		const run = this.doSyncUpstream(upstreamId).finally(() => {
			this.syncingUpstreams.delete(upstreamId);
		});
		this.syncingUpstreams.set(upstreamId, run);
		return run;
	}

	private async doSyncUpstream(upstreamId: string): Promise<McpSyncResult> {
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

		let rawTools: Array<UpstreamToolItem & { riskLevel?: McpToolRiskLevel }>;
		try {
			if (
				upstream.transport === "builtin" ||
				upstream.id === MCP_BUILTIN_UPSTREAM_ID
			) {
				rawTools = this.builtin.listTools();
			} else if (
				upstream.transport === "vcp-human" ||
				upstream.id === MCP_VCP_UPSTREAM_ID
			) {
				if (!this.vcpBridge) {
					rawTools = [];
				} else {
					const ready = await this.vcpBridge.isHumanToolReady();
					if (!ready) {
						await this.prisma.mcpUpstream.update({
							where: { id: upstream.id },
							data: {
								healthStatus: "unknown",
								lastErrorCode: null,
								lastErrorMessage: "VCPBridge 尚未启用或未配置 HumanTool Token",
							},
						});
						return {
							upstreamId: upstream.id,
							upstreamSlug: upstream.slug,
							toolCount: 0,
							added: 0,
							updated: 0,
							removed: 0,
							syncedAt: new Date().toISOString(),
						};
					}
					const catalog = await this.vcpBridge.listHumanPlugins({
						refresh: true,
					});
					rawTools = catalog.commands.map((cmd) => ({
						rawName: cmd.rawName,
						description: cmd.description,
						inputSchema: cmd.parametersSchema,
						riskLevel:
							cmd.category === "search" || cmd.category === "memory"
								? "read"
								: "write",
					}));
				}
			} else {
				await this.pool.invalidate(upstream.id);
				const client = await this.acquireExternalClient(upstream);
				rawTools = await client.listTools();
			}
		} catch (error) {
			const code =
				(error as { code?: string }).code ??
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE;
			const message = error instanceof Error ? error.message : String(error);
			await this.prisma.mcpUpstream.update({
				where: { id: upstream.id },
				data: {
					healthStatus: "error",
					lastErrorCode: code,
					lastErrorMessage: message.slice(0, 500),
				},
			});
			throw error;
		}

		const existing = await this.prisma.mcpToolCache.findMany({
			where: { upstreamId: upstream.id },
		});
		const existingByRaw = new Map(existing.map((row) => [row.rawName, row]));

		const seenRaw = new Set<string>();
		const seenExposed = new Set<string>();
		let added = 0;
		let updated = 0;

		const upserts: Array<{
			rawName: string;
			exposedName: string;
			summary: string;
			description: string;
			inputSchemaJson: string;
			compactedSchemaJson: string;
			riskLevel: McpToolRiskLevel;
			schemaHash: string;
		}> = [];

		for (const item of rawTools) {
			if (seenRaw.has(item.rawName)) continue;
			seenRaw.add(item.rawName);

			let exposedName = normalizeExposedToolName(upstream.slug, item.rawName);
			if (seenExposed.has(exposedName)) {
				exposedName = normalizeExposedToolName(
					upstream.slug,
					`${item.rawName}_${seenRaw.size}`,
				);
			}
			seenExposed.add(exposedName);

			const { description, summary, compactedSchema, schemaHash } =
				compactToolSchema(item.description, item.inputSchema);
			const riskLevel =
				item.riskLevel ?? inferToolRiskLevel(item.rawName, item.annotations);

			const prev = existingByRaw.get(item.rawName);
			if (!prev) added++;
			else if (
				prev.schemaHash !== schemaHash ||
				prev.exposedName !== exposedName
			) {
				updated++;
			}

			upserts.push({
				rawName: item.rawName,
				exposedName,
				summary: summary || item.rawName,
				description,
				inputSchemaJson: JSON.stringify(item.inputSchema ?? {}),
				compactedSchemaJson: JSON.stringify(compactedSchema),
				riskLevel,
				schemaHash,
			});
		}

		const removed = existing.filter((e) => !seenRaw.has(e.rawName)).length;
		const now = new Date();

		await this.prisma.$transaction(async (tx) => {
			if (removed > 0) {
				await tx.mcpToolCache.deleteMany({
					where: {
						upstreamId: upstream.id,
						rawName: { notIn: Array.from(seenRaw) },
					},
				});
			}
			for (const entry of upserts) {
				const prev = existingByRaw.get(entry.rawName);
				if (prev) {
					await tx.mcpToolCache.update({
						where: { id: prev.id },
						data: entry,
					});
				} else {
					await tx.mcpToolCache.create({
						data: {
							id: randomUUID(),
							upstreamId: upstream.id,
							...entry,
						},
					});
				}
			}
			await tx.mcpUpstream.update({
				where: { id: upstream.id },
				data: {
					healthStatus: "healthy",
					lastSyncedAt: now,
					lastErrorCode: null,
					lastErrorMessage: null,
				},
			});
		});

		return {
			upstreamId: upstream.id,
			upstreamSlug: upstream.slug,
			toolCount: upserts.length,
			added,
			updated,
			removed,
			syncedAt: now.toISOString(),
		};
	}

	/** 解析 Profile 的有效工具集合（应用 enabled 与 allow/deny glob 裁剪）。 */
	async resolveProfile(
		profileSlugOrId: string,
		byId = false,
	): Promise<ResolvedProfileContext> {
		const profile = await this.prisma.mcpProfile.findUnique({
			where: byId ? { id: profileSlugOrId } : { slug: profileSlugOrId },
			include: {
				bindings: {
					include: {
						upstream: {
							include: { tools: { orderBy: { exposedName: "asc" } } },
						},
					},
				},
			},
		});
		if (!profile || (!byId && !profile.enabled)) {
			throw mcpServiceError(
				MCP_ERROR_CODES.PROFILE_NOT_FOUND,
				`未找到或已停用 MCP Profile: ${profileSlugOrId}`,
				404,
			);
		}

		const tools: McpToolInfo[] = [];
		const bindings: McpProfileBindingInfo[] = [];

		for (const b of profile.bindings) {
			const allowTools = safeJsonParse<string[]>(b.allowToolsJson, []);
			const denyTools = safeJsonParse<string[]>(b.denyToolsJson, []);
			bindings.push({
				id: b.id,
				upstreamId: b.upstreamId,
				upstreamSlug: b.upstream.slug,
				upstreamName: b.upstream.name,
				allowTools,
				denyTools,
			});

			if (!b.upstream.enabled) continue;
			for (const t of b.upstream.tools) {
				if (!isMcpToolAllowed(t.rawName, t.exposedName, allowTools, denyTools)) {
					continue;
				}
				tools.push({
					id: t.id,
					upstreamId: t.upstreamId,
					upstreamSlug: b.upstream.slug,
					rawName: t.rawName,
					exposedName: t.exposedName,
					summary: t.summary,
					description: t.description,
					compactedSchema: safeJsonParse<Record<string, unknown>>(
						t.compactedSchemaJson,
						{ type: "object" },
					),
					riskLevel: t.riskLevel as McpToolRiskLevel,
					schemaHash: t.schemaHash,
					updatedAt: t.updatedAt.toISOString(),
				});
			}
		}

		tools.sort((a, b) => a.exposedName.localeCompare(b.exposedName));

		return {
			profileId: profile.id,
			profileSlug: profile.slug,
			profileName: profile.name,
			exposureMode: profile.exposureMode as McpExposureMode,
			pinnedTools: safeJsonParse<string[]>(profile.pinnedToolsJson, []),
			maxOutputBytes: profile.maxOutputBytes,
			bindings,
			tools,
		};
	}

	/** 懒连接路由调用指定工具，并施加 Output Guard 截断。 */
	async invokeResolvedTool(
		resolved: ResolvedProfileContext,
		tool: McpToolInfo,
		args: Record<string, unknown>,
		actor: {
			identityId: string;
			displayName: string;
			isAdmin?: boolean;
			credentialId?: string | null;
			sessionId?: string | null;
			source?: "web" | "cli" | "mcp-oauth";
			oauthProfileSlug?: string;
			requestId?: string;
		},
		signal?: AbortSignal,
		localClientId?: string,
	): Promise<{
		result: McpCallToolResult;
		outputBytes: number;
		truncated: boolean;
		durationMs: number;
		errorCode: string | null;
	}> {
		const started = Date.now();
		let rawResult: McpCallToolResult;
		let errorCode: string | null = null;

		try {
			if (
				tool.upstreamSlug === MCP_BUILTIN_UPSTREAM_SLUG ||
				tool.upstreamId === MCP_BUILTIN_UPSTREAM_ID
			) {
				rawResult = await this.builtin.callTool(
					tool.rawName,
					args,
					{
						identityId: actor.identityId,
						displayName: actor.displayName,
						isAdmin: actor.isAdmin ?? false,
						credentialId: actor.credentialId ?? null,
						sessionId: actor.sessionId ?? null,
						source: actor.source ?? "cli",
						...(actor.oauthProfileSlug
							? { oauthProfileSlug: actor.oauthProfileSlug }
							: {}),
						requestId: actor.requestId ?? randomUUID(),
					},
					signal,
					localClientId,
				);
			} else if (
				tool.upstreamSlug === MCP_VCP_UPSTREAM_SLUG ||
				tool.upstreamId === MCP_VCP_UPSTREAM_ID
			) {
				if (!this.vcpBridge) {
					throw mcpServiceError(
						MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
						"VCPBridge 服务不可用",
						503,
					);
				}
				const callRes = await this.vcpBridge.callHumanPlugin(
					{ rawName: tool.rawName, arguments: args },
					{
						identityId: actor.identityId,
						displayName: actor.displayName,
						isAdmin: actor.isAdmin ?? false,
						credentialId: actor.credentialId ?? null,
						sessionId: actor.sessionId ?? null,
						source: actor.source ?? "cli",
						...(actor.oauthProfileSlug
							? { oauthProfileSlug: actor.oauthProfileSlug }
							: {}),
						requestId: actor.requestId ?? randomUUID(),
					},
				);
				const lines: string[] = [];
				if (callRes.text) lines.push(callRes.text);
				if (callRes.media.length > 0) {
					lines.push(
						`[Media]\n${callRes.media
							.map((m) => `- (${m.type}) ${m.url}`)
							.join("\n")}`,
					);
				}
				if (callRes.omittedInlineMediaCount > 0) {
					lines.push(
						`[Note] 已自动省略 ${callRes.omittedInlineMediaCount} 处超大内联 base64 媒体数据以保护上下文预算。`,
					);
				}
				rawResult = {
					...(!callRes.ok ? { isError: true } : {}),
					content: [{ type: "text", text: lines.join("\n\n") || "(empty)" }],
				};
			} else {
				const upstream = await this.prisma.mcpUpstream.findUnique({
					where: { id: tool.upstreamId },
				});
				if (!upstream || !upstream.enabled) {
					throw mcpServiceError(
						MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
						`上游 ${tool.upstreamSlug} 不可用或已停用`,
						503,
					);
				}
				const client = await this.acquireExternalClient(upstream);
				rawResult = await client.callTool(tool.rawName, args, signal);
			}
		} catch (error) {
			errorCode =
				(error as { code?: string }).code ??
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE;
			rawResult = {
				isError: true,
				content: [
					{
						type: "text",
						text: error instanceof Error ? error.message : String(error),
					},
				],
			};
		}

		// Output Guard：合并并按 Profile 上限执行 UTF-8 字节截断
		const joined = rawResult.content.map((c) => c.text).join("\n");
		const guarded = truncateUtf8Output(joined, resolved.maxOutputBytes);
		const finalResult: McpCallToolResult = {
			...(rawResult.isError ? { isError: true } : {}),
			content: [{ type: "text", text: guarded.text }],
		};

		if (finalResult.isError && !errorCode) {
			errorCode = "TOOL_EXECUTION_ERROR";
		}

		const durationMs = Date.now() - started;
		await this.prisma.mcpAuditLog
			.create({
				data: {
					profileSlug: resolved.profileSlug,
					upstreamSlug: tool.upstreamSlug,
					toolName: tool.exposedName,
					identityId: actor.identityId,
					actorName: actor.displayName,
					status: finalResult.isError ? "error" : "ok",
					errorCode,
					durationMs,
					outputBytes: guarded.bytes,
					truncated: guarded.truncated,
				},
			})
			.catch(() => {});

		return {
			result: finalResult,
			outputBytes: guarded.bytes,
			truncated: guarded.truncated,
			durationMs,
			errorCode,
		};
	}
}
