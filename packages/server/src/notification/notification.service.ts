/**
 * 统一消息通知服务（ADR-0081）。
 *
 * 负责渠道配置管理、独立根密钥（`data/notification/root.key`）AES-256-GCM 凭据托管、
 * 受管出站代理注入（ProxyService）、Provider 路由发送及发送审计日志持久化。
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
	NOTIFICATION_ERROR_CODES,
	NOTIFICATION_LIMITS,
	parseNotificationChannelCreateInput,
	parseNotificationChannelUpdateInput,
	parseNotificationTestInput,
	parseSendNotificationInput,
	type ActorContext,
	type NotificationChannelConfig,
	type NotificationChannelInfo,
	type NotificationChannelKind,
	type NotificationChannelListResponse,
	type NotificationChannelSecret,
	type NotificationLevel,
	type NotificationLogInfo,
	type NotificationLogListResponse,
	type NotificationLogStatus,
	type NotificationProviderMeta,
	type SendNotificationResult,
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
import { ProxyService } from "../proxy/proxy.service.js";
import { NotificationProviderRegistry } from "./providers/notification-provider.registry.js";

export const NOTIFICATION_KEY_FILE_ENV = "VCPDECK_NOTIFICATION_KEY_FILE";

export interface NotificationChannelRow {
	id: string;
	slug: string;
	name: string;
	description: string;
	kind: string;
	enabled: boolean;
	isDefault: boolean;
	configJson: string;
	secretCiphertext: string | null;
	secretKeyVersion: number | null;
	proxyId: string | null;
	proxy?: { id: string; slug: string; name: string } | null;
	lastTestedAt: Date | null;
	lastTestOk: boolean | null;
	lastTestError: string | null;
	createdAt: Date;
	updatedAt: Date;
}

export interface NotificationLogRow {
	id: string;
	channelId: string | null;
	channelSlug: string;
	channelKind: string;
	source: string;
	title: string;
	level: string;
	status: string;
	providerMessageId: string | null;
	statusCode: number | null;
	errorMessage: string | null;
	latencyMs: number | null;
	createdAt: Date;
}

export interface NotificationServiceOptions {
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	readFile?: (path: string) => Promise<string>;
	fetcher?: typeof globalThis.fetch;
}

function notifError(code: string, message: string, statusCode = 400): Error {
	return mcpServiceError(code, message, statusCode);
}

@Injectable()
export class NotificationService {
	private readonly env: NodeJS.ProcessEnv;
	private readonly cwd: string;
	private readonly readFileImpl: (path: string) => Promise<string>;
	private readonly defaultFetcher: typeof globalThis.fetch;

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(ProxyService) private readonly proxies: ProxyService,
		@Inject(NotificationProviderRegistry)
		private readonly registry: NotificationProviderRegistry,
		@Optional() options: NotificationServiceOptions = {},
	) {
		this.env = options.env ?? process.env;
		this.cwd = options.cwd ?? process.cwd();
		this.readFileImpl =
			options.readFile ?? ((filePath) => readFile(filePath, "utf8"));
		this.defaultFetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
	}

	private assertAdmin(actor?: ActorContext): void {
		if (!actor?.isAdmin) {
			throw notifError(
				NOTIFICATION_ERROR_CODES.ADMIN_REQUIRED,
				"仅管理员可创建、修改、删除或测试通知渠道",
				403,
			);
		}
	}

	/** 读取或首次创建通知根密钥；已有密文而密钥丢失或损坏时 fail closed（503）。 */
	async requireCipher(): Promise<McpSecretCipher> {
		const explicitPath = this.env[NOTIFICATION_KEY_FILE_ENV];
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
			throw notifError(
				NOTIFICATION_ERROR_CODES.KEY_UNAVAILABLE,
				"通知服务根密钥不可用",
				503,
			);
		}

		const path = resolveManagedRootKeyPath(
			{
				subdir: "notification",
				envVar: NOTIFICATION_KEY_FILE_ENV,
				errorCode: NOTIFICATION_ERROR_CODES.KEY_UNAVAILABLE,
			},
			this.env,
			this.cwd,
		);
		const existing = await readMcpRootKey(path).catch(() => {
			throw notifError(
				NOTIFICATION_ERROR_CODES.KEY_UNAVAILABLE,
				"通知服务根密钥不可用",
				503,
			);
		});
		if (existing) return mcpCipherFromKey(existing);

		const hasCiphertext =
			(await this.prisma.notificationChannel.count({
				where: { secretCiphertext: { not: null } },
			})) > 0;
		if (hasCiphertext) {
			throw notifError(
				NOTIFICATION_ERROR_CODES.KEY_UNAVAILABLE,
				"存在历史加密通知凭据但通知根密钥缺失，已拒绝操作",
				503,
			);
		}
		const created = await createMcpRootKey(path, {
			errorCode: NOTIFICATION_ERROR_CODES.KEY_UNAVAILABLE,
		});
		return mcpCipherFromKey(created);
	}

	private async encryptSecret(
		secret: NotificationChannelSecret | null | undefined,
	): Promise<{ ciphertext: string | null; keyVersion: number | null }> {
		if (!secret || Object.keys(secret).length === 0) {
			return { ciphertext: null, keyVersion: null };
		}
		const cipher = await this.requireCipher();
		const enc = cipher.encrypt(JSON.stringify(secret));
		return { ciphertext: enc.ciphertext, keyVersion: enc.keyVersion };
	}

	private async decryptSecret(
		row: NotificationChannelRow,
	): Promise<NotificationChannelSecret | null> {
		if (!row.secretCiphertext || !row.secretKeyVersion) return null;
		const cipher = await this.requireCipher();
		const raw = cipher.decrypt(row.secretCiphertext, row.secretKeyVersion);
		return JSON.parse(raw) as NotificationChannelSecret;
	}

	private parseStoredConfig(row: NotificationChannelRow): NotificationChannelConfig {
		return JSON.parse(row.configJson) as NotificationChannelConfig;
	}

	private toChannelInfo(row: NotificationChannelRow): NotificationChannelInfo {
		const provider = this.registry.get(row.kind);
		const rawConfig = this.parseStoredConfig(row);
		return {
			id: row.id,
			slug: row.slug,
			name: row.name,
			description: row.description,
			kind: row.kind as NotificationChannelKind,
			enabled: row.enabled,
			isDefault: row.isDefault,
			config: provider.maskConfig(rawConfig),
			hasSecret: Boolean(row.secretCiphertext),
			proxyId: row.proxyId ?? null,
			proxySlug: row.proxy?.slug ?? null,
			proxyName: row.proxy?.name ?? null,
			lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
			lastTestOk: row.lastTestOk ?? null,
			lastTestError: row.lastTestError ?? null,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	private toLogInfo(row: NotificationLogRow): NotificationLogInfo {
		return {
			id: row.id,
			channelId: row.channelId ?? null,
			channelSlug: row.channelSlug,
			channelKind: row.channelKind as NotificationChannelKind,
			source: row.source,
			title: row.title,
			level: row.level as NotificationLevel,
			status: row.status as NotificationLogStatus,
			providerMessageId: row.providerMessageId ?? null,
			statusCode: row.statusCode ?? null,
			errorMessage: row.errorMessage ?? null,
			latencyMs: row.latencyMs ?? null,
			createdAt: row.createdAt.toISOString(),
		};
	}

	private async findChannelByIdOrSlug(
		idOrSlug: string,
	): Promise<NotificationChannelRow> {
		const row = (await this.prisma.notificationChannel.findFirst({
			where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
			include: {
				proxy: { select: { id: true, slug: true, name: true } },
			},
		})) as NotificationChannelRow | null;
		if (!row) {
			throw notifError(
				NOTIFICATION_ERROR_CODES.NOT_FOUND,
				`通知渠道不存在: ${idOrSlug}`,
				404,
			);
		}
		return row;
	}

	/** 返回已注册通知渠道类型的元信息列表。 */
	listKinds(): NotificationProviderMeta[] {
		return this.registry.listMeta();
	}

	/** 分页列出通知渠道（脱敏，绝不返回明文凭据）。 */
	async listChannels(
		page = 1,
		pageSize = 20,
	): Promise<NotificationChannelListResponse> {
		const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
		const safeSize =
			Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100
				? pageSize
				: 20;
		const skip = (safePage - 1) * safeSize;
		const [rows, total] = await Promise.all([
			this.prisma.notificationChannel.findMany({
				orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
				skip,
				take: safeSize,
				include: {
					proxy: { select: { id: true, slug: true, name: true } },
				},
			}) as Promise<NotificationChannelRow[]>,
			this.prisma.notificationChannel.count(),
		]);
		return {
			items: rows.map((row) => this.toChannelInfo(row)),
			total,
			page: safePage,
			pageSize: safeSize,
		};
	}

	/** 查询单个通知渠道脱敏详情。 */
	async getChannel(idOrSlug: string): Promise<NotificationChannelInfo> {
		return this.toChannelInfo(await this.findChannelByIdOrSlug(idOrSlug));
	}

	/** 创建通知渠道（仅 admin）。 */
	async createChannel(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<NotificationChannelInfo> {
		this.assertAdmin(actor);
		const input = parseNotificationChannelCreateInput(rawInput);
		const provider = this.registry.get(input.kind);
		const config = provider.validateConfig(input.config);
		const secret = provider.validateSecret(input.secret, config, true);

		const existing = await this.prisma.notificationChannel.findUnique({
			where: { slug: input.slug },
			select: { id: true },
		});
		if (existing) {
			throw notifError(
				NOTIFICATION_ERROR_CODES.SLUG_CONFLICT,
				`通知渠道 slug '${input.slug}' 已存在`,
				409,
			);
		}

		let resolvedProxyId: string | null = null;
		if (input.proxyId) {
			const proxy = await this.proxies.assertBindableProxy(input.proxyId);
			resolvedProxyId = proxy.id;
		}

		const enc = await this.encryptSecret(secret);
		const id = randomUUID();
		const isDefault = Boolean(input.isDefault);

		const created = (await this.prisma.$transaction(async (tx) => {
			if (isDefault) {
				await tx.notificationChannel.updateMany({
					where: { isDefault: true },
					data: { isDefault: false },
				});
			}
			return tx.notificationChannel.create({
				data: {
					id,
					slug: input.slug,
					name: input.name,
					description: input.description ?? "",
					kind: input.kind,
					enabled: input.enabled ?? true,
					isDefault,
					configJson: JSON.stringify(config),
					secretCiphertext: enc.ciphertext,
					secretKeyVersion: enc.keyVersion,
					proxyId: resolvedProxyId,
				},
				include: {
					proxy: { select: { id: true, slug: true, name: true } },
				},
			});
		})) as NotificationChannelRow;

		return this.toChannelInfo(created);
	}

	/** 更新通知渠道（仅 admin；secret 未传保留原密文，传 null 清空）。 */
	async updateChannel(
		idOrSlug: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<NotificationChannelInfo> {
		this.assertAdmin(actor);
		const existing = await this.findChannelByIdOrSlug(idOrSlug);
		const patch = parseNotificationChannelUpdateInput(rawInput);
		const provider = this.registry.get(existing.kind);

		const prevConfig = this.parseStoredConfig(existing);
		const nextConfig =
			patch.config !== undefined
				? provider.validateConfig(patch.config)
				: prevConfig;

		let nextCipher = existing.secretCiphertext;
		let nextVersion = existing.secretKeyVersion;

		if (patch.secret === null) {
			// 明确清空凭据时校验新配置是否允许无凭据
			provider.validateSecret(null, nextConfig, true);
			nextCipher = null;
			nextVersion = null;
		} else if (patch.secret !== undefined) {
			const validatedSecret = provider.validateSecret(
				patch.secret,
				nextConfig,
				true,
			);
			const enc = await this.encryptSecret(validatedSecret);
			nextCipher = enc.ciphertext;
			nextVersion = enc.keyVersion;
		} else if (patch.config !== undefined) {
			// 未传新 secret 但切换了配置（如从 none 切为 bearer/basic）
			if (existing.secretCiphertext) {
				const prevSecret = await this.decryptSecret(existing);
				provider.validateSecret(prevSecret, nextConfig, true);
			} else {
				provider.validateSecret(null, nextConfig, true);
			}
		}

		let nextProxyId: string | null | undefined = undefined;
		if (patch.proxyId !== undefined) {
			if (patch.proxyId === null) {
				nextProxyId = null;
			} else {
				const proxy = await this.proxies.assertBindableProxy(patch.proxyId);
				nextProxyId = proxy.id;
			}
		}

		const updated = (await this.prisma.$transaction(async (tx) => {
			if (patch.isDefault === true) {
				await tx.notificationChannel.updateMany({
					where: { isDefault: true, NOT: { id: existing.id } },
					data: { isDefault: false },
				});
			}
			return tx.notificationChannel.update({
				where: { id: existing.id },
				data: {
					...(patch.name !== undefined ? { name: patch.name } : {}),
					...(patch.description !== undefined
						? { description: patch.description }
						: {}),
					...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
					...(patch.isDefault !== undefined
						? { isDefault: patch.isDefault }
						: {}),
					...(patch.config !== undefined
						? { configJson: JSON.stringify(nextConfig) }
						: {}),
					...(patch.secret !== undefined
						? {
								secretCiphertext: nextCipher,
								secretKeyVersion: nextVersion,
							}
						: {}),
					...(nextProxyId !== undefined ? { proxyId: nextProxyId } : {}),
				},
				include: {
					proxy: { select: { id: true, slug: true, name: true } },
				},
			});
		})) as NotificationChannelRow;

		return this.toChannelInfo(updated);
	}

	/** 删除通知渠道（仅 admin；历史日志通过 channelId SetNull 保留）。 */
	async deleteChannel(
		idOrSlug: string,
		actor?: ActorContext,
	): Promise<{ deleted: true }> {
		this.assertAdmin(actor);
		const existing = await this.findChannelByIdOrSlug(idOrSlug);
		await this.prisma.notificationChannel.delete({
			where: { id: existing.id },
		});
		return { deleted: true };
	}

	/** 向指定渠道发送测试通知并回写测试状态（仅 admin）。 */
	async testChannel(
		idOrSlug: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<SendNotificationResult> {
		this.assertAdmin(actor);
		const row = await this.findChannelByIdOrSlug(idOrSlug);
		const input = parseNotificationTestInput(rawInput);
		const title = input.title ?? "VCPDeck 通知测试";
		const body =
			input.body ??
			`来自渠道 ${row.slug} 的测试通知（${new Date().toISOString()}）`;

		const result = await this.deliverToChannel(
			row,
			{ title, body, level: "info" },
			"test",
		);

		await this.prisma.notificationChannel.update({
			where: { id: row.id },
			data: {
				lastTestedAt: new Date(),
				lastTestOk: result.ok,
				lastTestError: result.errorMessage,
			},
		});

		return result;
	}

	/** 统一发送通知入口（API / CLI / MCP 共用）。 */
	async send(
		rawInput: unknown,
		opts: { source?: string; actor?: ActorContext } = {},
	): Promise<SendNotificationResult> {
		const input = parseSendNotificationInput(rawInput);
		let row: NotificationChannelRow;

		if (input.channel) {
			row = await this.findChannelByIdOrSlug(input.channel);
			if (!row.enabled) {
				throw notifError(
					NOTIFICATION_ERROR_CODES.CHANNEL_DISABLED,
					`通知渠道 '${row.slug}' 已被停用`,
					409,
				);
			}
		} else {
			const defaultRow = (await this.prisma.notificationChannel.findFirst({
				where: { isDefault: true, enabled: true },
				include: {
					proxy: { select: { id: true, slug: true, name: true } },
				},
			})) as NotificationChannelRow | null;
			if (!defaultRow) {
				throw notifError(
					NOTIFICATION_ERROR_CODES.NO_DEFAULT_CHANNEL,
					"未指定通知渠道且当前没有可用的默认启用渠道",
					409,
				);
			}
			row = defaultRow;
		}

		return this.deliverToChannel(
			row,
			{
				title: input.title,
				body: input.body,
				level: input.level,
				tags: input.tags,
				clickUrl: input.clickUrl,
				markdown: input.markdown,
				extras: input.extras,
			},
			opts.source ?? "api",
		);
	}

	private async deliverToChannel(
		row: NotificationChannelRow,
		payload: {
			title?: string;
			body: string;
			level: NotificationLevel;
			tags?: string[];
			clickUrl?: string;
			markdown?: boolean;
			extras?: Record<string, unknown>;
		},
		source: string,
	): Promise<SendNotificationResult> {
		const provider = this.registry.get(row.kind);
		const config = this.parseStoredConfig(row);
		const secret = await this.decryptSecret(row);

		let fetcher = this.defaultFetcher;
		if (row.proxyId) {
			const proxied = await this.proxies.createFetcherForProxy(row.proxyId);
			fetcher = proxied.fetcher;
		}

		const started = Date.now();
		const sendRes = await provider.send(payload, {
			config,
			secret,
			fetcher,
		});
		const latencyMs = Math.max(1, Date.now() - started);

		const logId = randomUUID();
		await this.prisma.notificationLog.create({
			data: {
				id: logId,
				channelId: row.id,
				channelSlug: row.slug,
				channelKind: row.kind,
				source,
				title: payload.title ?? "",
				level: payload.level,
				status: sendRes.ok ? "sent" : "failed",
				providerMessageId: sendRes.providerMessageId,
				statusCode: sendRes.statusCode,
				errorMessage: sendRes.errorMessage,
				latencyMs,
			},
		});

		// 惰性清理超过 30 天的历史日志（异步不阻塞响应）
		const cutoff = new Date(
			Date.now() -
				NOTIFICATION_LIMITS.defaultLogRetentionDays * 24 * 60 * 60 * 1000,
		);
		void this.prisma.notificationLog
			.deleteMany({ where: { createdAt: { lt: cutoff } } })
			.catch(() => {});

		return {
			ok: sendRes.ok,
			logId,
			channelId: row.id,
			channelSlug: row.slug,
			channelKind: row.kind as NotificationChannelKind,
			providerMessageId: sendRes.providerMessageId,
			statusCode: sendRes.statusCode,
			latencyMs,
			errorMessage: sendRes.errorMessage,
		};
	}

	/** 分页查询通知发送审计日志。 */
	async listLogs(query: {
		channel?: string;
		status?: string;
		source?: string;
		page?: number;
		pageSize?: number;
	} = {}): Promise<NotificationLogListResponse> {
		const safePage =
			Number.isInteger(query.page) && (query.page ?? 0) >= 1
				? (query.page as number)
				: 1;
		const safeSize =
			Number.isInteger(query.pageSize) &&
			(query.pageSize ?? 0) >= 1 &&
			(query.pageSize ?? 0) <= 100
				? (query.pageSize as number)
				: 20;
		const skip = (safePage - 1) * safeSize;

		const where: Record<string, unknown> = {};
		if (query.channel && query.channel.trim()) {
			const c = query.channel.trim();
			where.OR = [{ channelId: c }, { channelSlug: c }];
		}
		if (query.status && query.status.trim()) {
			where.status = query.status.trim();
		}
		if (query.source && query.source.trim()) {
			where.source = query.source.trim();
		}

		const [rows, total] = await Promise.all([
			this.prisma.notificationLog.findMany({
				where,
				orderBy: [{ createdAt: "desc" }],
				skip,
				take: safeSize,
			}) as Promise<NotificationLogRow[]>,
			this.prisma.notificationLog.count({ where }),
		]);

		return {
			items: rows.map((row) => this.toLogInfo(row)),
			total,
			page: safePage,
			pageSize: safeSize,
		};
	}
}
