/**
 * 受管出站代理池服务（ADR-0074）。
 *
 * 管理命名代理条目，独立根密钥（`data/proxy/root.key`）AES-256-GCM 加密托管可选密码，
 * 对外提供脱敏列表、管理员连通性测试与供外部程序消费的显式解析接口。
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
	PROXY_ERROR_CODES,
	PROXY_LIMITS,
	buildOutboundProxyEnv,
	buildOutboundProxyUrl,
	parseOutboundProxyCreateInput,
	parseOutboundProxyTestInput,
	parseOutboundProxyUpdateInput,
	redactProxyUrl,
	type ActorContext,
	type OutboundProxyCreateInput,
	type OutboundProxyInfo,
	type OutboundProxyProtocol,
	type OutboundProxyTestResult,
	type OutboundProxyUpdateInput,
	type PaginatedResult,
	type ResolvedOutboundProxy,
} from "@vcpdeck/shared";
import {
	mcpCipherFromKey,
	mcpServiceError,
	type McpSecretCipher,
} from "../mcp/mcp-crypto.js";
import {
	createMcpRootKey,
	readMcpRootKey,
	resolveManagedRootKeyPath,
} from "../mcp/mcp-root-key.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { createProxyFetch, type ProxyEndpointSpec } from "./proxy-transport.js";

export const PROXY_KEY_FILE_ENV = "VCPDECK_PROXY_KEY_FILE";

export interface OutboundProxyRow {
	id: string;
	slug: string;
	name: string;
	description: string;
	protocol: string;
	host: string;
	port: number;
	username: string | null;
	passwordCiphertext: string | null;
	passwordKeyVersion: number | null;
	enabled: boolean;
	lastTestedAt: Date | null;
	lastTestOk: boolean | null;
	lastTestLatencyMs: number | null;
	lastTestError: string | null;
	createdAt: Date;
	updatedAt: Date;
	_count?: {
		mcpUpstreams?: number;
		mcpOAuthConfigs?: number;
		notificationChannels?: number;
	};
}

export interface ProxyServiceOptions {
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	readFile?: (path: string) => Promise<string>;
	fetchFactory?: (proxy: ProxyEndpointSpec) => typeof globalThis.fetch;
}

function proxyError(code: string, message: string, statusCode = 400): Error {
	return mcpServiceError(code, message, statusCode);
}

@Injectable()
export class ProxyService {
	private readonly env: NodeJS.ProcessEnv;
	private readonly cwd: string;
	private readonly readFileImpl: (path: string) => Promise<string>;
	private readonly fetchFactory: (proxy: ProxyEndpointSpec) => typeof globalThis.fetch;
	private readonly invalidators = new Set<(proxyId: string) => Promise<void> | void>();

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Optional() options: ProxyServiceOptions = {},
	) {
		this.env = options.env ?? process.env;
		this.cwd = options.cwd ?? process.cwd();
		this.readFileImpl =
			options.readFile ?? ((filePath) => readFile(filePath, "utf8"));
		this.fetchFactory =
			options.fetchFactory ?? ((proxy) => createProxyFetch(proxy));
	}

	/** 注册代理变更失效钩子（供 McpModule 清理关联连接池）。 */
	registerInvalidator(
		fn: (proxyId: string) => Promise<void> | void,
	): void {
		this.invalidators.add(fn);
	}

	private async notifyInvalidators(proxyId: string): Promise<void> {
		for (const fn of this.invalidators) {
			await Promise.resolve(fn(proxyId)).catch(() => {});
		}
	}

	private assertAdmin(actor?: ActorContext): void {
		if (!actor?.isAdmin) {
			throw proxyError(
				PROXY_ERROR_CODES.ADMIN_REQUIRED,
				"仅管理员可修改或测试出站代理配置",
				403,
			);
		}
	}

	/** 读取或首次创建代理池根密钥；已有密文而密钥丢失或损坏时 fail closed。 */
	async requireCipher(): Promise<McpSecretCipher> {
		const explicitPath = this.env[PROXY_KEY_FILE_ENV];
		if (typeof explicitPath === "string" && explicitPath.length > 0) {
			try {
				const content = (await this.readFileImpl(explicitPath)).trim();
				const key = Buffer.from(content, "base64");
				if (key.length === 32 && key.toString("base64") === content) {
					return mcpCipherFromKey(key);
				}
			} catch {
				// 交由下方统一 fail closed
			}
			throw proxyError(
				PROXY_ERROR_CODES.KEY_UNAVAILABLE,
				"出站代理根密钥不可用",
				503,
			);
		}

		const path = resolveManagedRootKeyPath(
			{
				subdir: "proxy",
				envVar: PROXY_KEY_FILE_ENV,
				errorCode: PROXY_ERROR_CODES.KEY_UNAVAILABLE,
			},
			this.env,
			this.cwd,
		);
		const existing = await readMcpRootKey(path).catch(() => {
			throw proxyError(
				PROXY_ERROR_CODES.KEY_UNAVAILABLE,
				"出站代理根密钥不可用",
				503,
			);
		});
		if (existing) return mcpCipherFromKey(existing);

		const hasCiphertext =
			(await this.prisma.outboundProxy.count({
				where: { passwordCiphertext: { not: null } },
			})) > 0;
		if (hasCiphertext) {
			throw proxyError(
				PROXY_ERROR_CODES.KEY_UNAVAILABLE,
				"存在历史加密代理密码但出站代理根密钥缺失，已拒绝操作",
				503,
			);
		}
		const created = await createMcpRootKey(path, {
			errorCode: PROXY_ERROR_CODES.KEY_UNAVAILABLE,
		});
		return mcpCipherFromKey(created);
	}

	private async encryptPassword(
		password: string | null,
	): Promise<{ ciphertext: string | null; keyVersion: number | null }> {
		if (!password) return { ciphertext: null, keyVersion: null };
		const cipher = await this.requireCipher();
		const enc = cipher.encrypt(password);
		return { ciphertext: enc.ciphertext, keyVersion: enc.keyVersion };
	}

	private async decryptPassword(row: OutboundProxyRow): Promise<string | null> {
		if (!row.passwordCiphertext || !row.passwordKeyVersion) return null;
		const cipher = await this.requireCipher();
		return cipher.decrypt(row.passwordCiphertext, row.passwordKeyVersion);
	}

	private toInfo(row: OutboundProxyRow): OutboundProxyInfo {
		const refCount =
			(row._count?.mcpUpstreams ?? 0) +
			(row._count?.mcpOAuthConfigs ?? 0) +
			(row._count?.notificationChannels ?? 0);
		return {
			id: row.id,
			slug: row.slug,
			name: row.name,
			description: row.description,
			protocol: row.protocol as OutboundProxyProtocol,
			host: row.host,
			port: row.port,
			username: row.username,
			hasPassword: Boolean(row.passwordCiphertext),
			enabled: row.enabled,
			referenceCount: refCount,
			lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
			lastTestOk: row.lastTestOk ?? null,
			lastTestLatencyMs: row.lastTestLatencyMs ?? null,
			lastTestError: row.lastTestError ?? null,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	private async findByIdOrSlug(idOrSlug: string): Promise<OutboundProxyRow> {
		const row = (await this.prisma.outboundProxy.findFirst({
			where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
			include: {
				_count: {
					select: {
						mcpUpstreams: true,
						mcpOAuthConfigs: true,
						notificationChannels: true,
					},
				},
			},
		})) as OutboundProxyRow | null;
		if (!row) {
			throw proxyError(
				PROXY_ERROR_CODES.NOT_FOUND,
				`出站代理不存在: ${idOrSlug}`,
				404,
			);
		}
		return row;
	}

	/** 分页列出受管代理（默认脱敏，并发查列表与总数）。 */
	async list(
		page = 1,
		pageSize = 20,
	): Promise<PaginatedResult<OutboundProxyInfo>> {
		const skip = (page - 1) * pageSize;
		const [rows, total] = await Promise.all([
			this.prisma.outboundProxy.findMany({
				orderBy: [{ createdAt: "asc" }],
				skip,
				take: pageSize,
				include: {
					_count: {
						select: {
							mcpUpstreams: true,
							mcpOAuthConfigs: true,
							notificationChannels: true,
						},
					},
				},
			}) as Promise<OutboundProxyRow[]>,
			this.prisma.outboundProxy.count(),
		]);
		return {
			data: rows.map((row) => this.toInfo(row)),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	/** 查询单条受管代理脱敏详情。 */
	async get(idOrSlug: string): Promise<OutboundProxyInfo> {
		return this.toInfo(await this.findByIdOrSlug(idOrSlug));
	}

	/** 创建受管代理（仅 admin）。 */
	async create(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<OutboundProxyInfo> {
		this.assertAdmin(actor);
		const input: OutboundProxyCreateInput =
			parseOutboundProxyCreateInput(rawInput);

		const existing = await this.prisma.outboundProxy.findUnique({
			where: { slug: input.slug },
			select: { id: true },
		});
		if (existing) {
			throw proxyError(
				PROXY_ERROR_CODES.SLUG_CONFLICT,
				`代理 slug '${input.slug}' 已存在`,
				409,
			);
		}

		const enc = await this.encryptPassword(input.password ?? null);
		const created = (await this.prisma.outboundProxy.create({
			data: {
				id: randomUUID(),
				slug: input.slug,
				name: input.name,
				description: input.description ?? "",
				protocol: input.protocol,
				host: input.host,
				port: input.port,
				username: input.username ?? null,
				passwordCiphertext: enc.ciphertext,
				passwordKeyVersion: enc.keyVersion,
				enabled: input.enabled ?? true,
			},
			include: {
				_count: {
					select: {
						mcpUpstreams: true,
						mcpOAuthConfigs: true,
						notificationChannels: true,
					},
				},
			},
		})) as OutboundProxyRow;
		return this.toInfo(created);
	}

	/** 更新受管代理（仅 admin），变更后失效依赖它的 MCP 连接池。 */
	async update(
		idOrSlug: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<OutboundProxyInfo> {
		this.assertAdmin(actor);
		const existing = await this.findByIdOrSlug(idOrSlug);
		const patch: OutboundProxyUpdateInput =
			parseOutboundProxyUpdateInput(rawInput);

		const nextUsername =
			patch.username !== undefined ? patch.username : existing.username;
		let nextCipher = existing.passwordCiphertext;
		let nextVersion = existing.passwordKeyVersion;
		if (patch.password !== undefined) {
			const enc = await this.encryptPassword(patch.password);
			nextCipher = enc.ciphertext;
			nextVersion = enc.keyVersion;
		}
		if (nextCipher !== null && !nextUsername) {
			throw proxyError(
				PROXY_ERROR_CODES.INVALID_INPUT,
				"保留或设置代理密码时必须配置 username",
				400,
			);
		}

		const updated = (await this.prisma.outboundProxy.update({
			where: { id: existing.id },
			data: {
				...(patch.name !== undefined ? { name: patch.name } : {}),
				...(patch.description !== undefined
					? { description: patch.description }
					: {}),
				...(patch.protocol !== undefined ? { protocol: patch.protocol } : {}),
				...(patch.host !== undefined ? { host: patch.host } : {}),
				...(patch.port !== undefined ? { port: patch.port } : {}),
				...(patch.username !== undefined ? { username: patch.username } : {}),
				...(patch.password !== undefined
					? {
							passwordCiphertext: nextCipher,
							passwordKeyVersion: nextVersion,
						}
					: {}),
				...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
			},
			include: {
				_count: {
					select: {
						mcpUpstreams: true,
						mcpOAuthConfigs: true,
						notificationChannels: true,
					},
				},
			},
		})) as OutboundProxyRow;
		await this.notifyInvalidators(existing.id);
		return this.toInfo(updated);
	}

	/** 删除受管代理（仅 admin；存在引用时拒绝删除）。 */
	async delete(idOrSlug: string, actor?: ActorContext): Promise<{ deleted: true }> {
		this.assertAdmin(actor);
		const existing = await this.findByIdOrSlug(idOrSlug);
		const refCount =
			(existing._count?.mcpUpstreams ?? 0) +
			(existing._count?.mcpOAuthConfigs ?? 0) +
			(existing._count?.notificationChannels ?? 0);
		if (refCount > 0) {
			throw proxyError(
				PROXY_ERROR_CODES.IN_USE,
				`代理 '${existing.slug}' 正被 ${refCount} 处配置引用，请先切换为直连或其它代理后再删除`,
				409,
			);
		}
		await this.prisma.outboundProxy.delete({ where: { id: existing.id } });
		return { deleted: true };
	}

	private async toResolved(row: OutboundProxyRow): Promise<ResolvedOutboundProxy> {
		if (!row.enabled) {
			throw proxyError(
				PROXY_ERROR_CODES.DISABLED,
				`出站代理 '${row.slug}' 已被停用`,
				409,
			);
		}
		const password = await this.decryptPassword(row);
		const protocol = row.protocol as OutboundProxyProtocol;
		const url = buildOutboundProxyUrl({
			protocol,
			host: row.host,
			port: row.port,
			username: row.username,
			password,
		});
		return {
			id: row.id,
			slug: row.slug,
			name: row.name,
			protocol,
			host: row.host,
			port: row.port,
			username: row.username,
			password,
			url,
			env: buildOutboundProxyEnv(url),
		};
	}

	/**
	 * 解析供外部程序复用的完整代理配置（拒绝受限 mcp-oauth 令牌调用）。
	 */
	async resolveForExternal(
		idOrSlug: string,
		actor?: ActorContext,
	): Promise<ResolvedOutboundProxy> {
		if (actor?.source === "mcp-oauth") {
			throw proxyError(
				PROXY_ERROR_CODES.ADMIN_REQUIRED,
				"受限 MCP OAuth 令牌禁止读取代理明文凭据",
				403,
			);
		}
		const row = await this.findByIdOrSlug(idOrSlug);
		return this.toResolved(row);
	}

	/** 解析内部服务使用的代理完整配置（ID 为空返回 null）。 */
	async resolveInternalById(
		proxyId: string | null | undefined,
	): Promise<ResolvedOutboundProxy | null> {
		if (!proxyId) return null;
		const row = await this.findByIdOrSlug(proxyId);
		return this.toResolved(row);
	}

	/** 校验绑定时引用的代理存在且已启用，返回规范化 ID。 */
	async assertBindableProxy(proxyId: string): Promise<{ id: string; slug: string; name: string }> {
		const row = await this.findByIdOrSlug(proxyId);
		if (!row.enabled) {
			throw proxyError(
				PROXY_ERROR_CODES.DISABLED,
				`所选出站代理 '${row.slug}' 已停用，请先启用或更换`,
				409,
			);
		}
		return { id: row.id, slug: row.slug, name: row.name };
	}

	/** 为内部消费者构造绑定代理的 `fetch` 实现。 */
	async createFetcherForProxy(
		proxyId: string,
	): Promise<{ resolved: ResolvedOutboundProxy; fetcher: typeof globalThis.fetch }> {
		const resolved = await this.resolveInternalById(proxyId);
		if (!resolved) {
			throw proxyError(PROXY_ERROR_CODES.NOT_FOUND, "代理不存在", 404);
		}
		return {
			resolved,
			fetcher: this.fetchFactory({
				protocol: resolved.protocol,
				host: resolved.host,
				port: resolved.port,
				username: resolved.username,
				password: resolved.password,
				url: resolved.url,
			}),
		};
	}

	/** 测试受管代理连通性并持久化最近一次测速结果（仅 admin）。 */
	async test(
		idOrSlug: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<OutboundProxyTestResult> {
		this.assertAdmin(actor);
		const row = await this.findByIdOrSlug(idOrSlug);
		const input = parseOutboundProxyTestInput(rawInput);
		const targetUrl = input.targetUrl ?? PROXY_LIMITS.defaultTestUrl;
		const password = await this.decryptPassword(row);
		const protocol = row.protocol as OutboundProxyProtocol;
		const url = buildOutboundProxyUrl({
			protocol,
			host: row.host,
			port: row.port,
			username: row.username,
			password,
		});
		const fetcher = this.fetchFactory({
			protocol,
			host: row.host,
			port: row.port,
			username: row.username,
			password,
			url,
		});

		const started = Date.now();
		let ok = false;
		let statusCode: number | null = null;
		let errorMessage: string | null = null;
		try {
			const res = await fetcher(targetUrl, {
				method: "GET",
				signal: AbortSignal.timeout(15_000),
			});
			statusCode = res.status;
			ok = res.status >= 200 && res.status < 400;
			if (!ok) {
				errorMessage = `目标返回 HTTP ${res.status}`;
			}
			await res.body?.cancel().catch(() => {});
		} catch (error) {
			const rawMsg = error instanceof Error ? error.message : String(error);
			errorMessage = password
				? rawMsg.replaceAll(password, "***").replaceAll(encodeURIComponent(password), "***")
				: redactProxyUrl(rawMsg);
		}
		const latencyMs = Math.max(1, Date.now() - started);

		await this.prisma.outboundProxy.update({
			where: { id: row.id },
			data: {
				lastTestedAt: new Date(),
				lastTestOk: ok,
				lastTestLatencyMs: latencyMs,
				lastTestError: errorMessage,
			},
		});

		return { ok, targetUrl, statusCode, latencyMs, errorMessage };
	}
}
