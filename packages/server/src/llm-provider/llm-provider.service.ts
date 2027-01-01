/**
 * LLM 模型分级池服务（ADR-0089）。
 *
 * 托管 `small / balanced / strong / local` 等多档位模型配置，
 * API Key 使用独立受管根密钥（`data/llm-provider/root.key`）AES-256-GCM 加密落盘，
 * 支持可选绑定受管出站代理（ProxyService）并做连通性探活。
 */

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
	type ActorContext,
	LLM_PROVIDER_ERROR_CODES,
	LLM_PROVIDER_LIMITS,
	type LlmModelProfileInfo,
	type LlmModelTestResult,
	type LlmModelTier,
	type LlmProtocol,
	type LlmReasoningEffort,
	type PaginatedResult,
	parseLlmModelProfileCreateInput,
	parseLlmModelProfileUpdateInput,
} from "@vcpdeck/shared";
import {
	type McpSecretCipher,
	mcpCipherFromKey,
	mcpServiceError,
} from "../mcp/mcp-crypto.js";
import {
	createMcpRootKey,
	readMcpRootKey,
	resolveManagedRootKeyPath,
} from "../mcp/mcp-root-key.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { ProxyService } from "../proxy/proxy.service.js";
import { invokeLlmChat } from "./llm-client.js";

export const LLM_PROVIDER_KEY_FILE_ENV = "VCPDECK_LLM_PROVIDER_KEY_FILE";

export interface LlmModelProfileRow {
	id: string;
	slug: string;
	name: string;
	tier: string;
	protocol: string;
	baseUrl: string;
	model: string;
	apiKeyCiphertext: string | null;
	apiKeyVersion: number | null;
	proxyId: string | null;
	timeoutMs: number;
	maxOutputTokens: number;
	temperature: number | null;
	reasoningEffort: string | null;
	enabled: boolean;
	lastTestedAt: Date | null;
	lastTestOk: boolean | null;
	lastTestError: string | null;
	createdAt: Date;
	updatedAt: Date;
}

export interface ResolvedLlmModelRuntime {
	id: string;
	slug: string;
	name: string;
	tier: LlmModelTier;
	protocol: LlmProtocol;
	baseUrl: string;
	model: string;
	apiKey: string | null;
	timeoutMs: number;
	maxOutputTokens: number;
	temperature: number | null;
	reasoningEffort: LlmReasoningEffort | null;
	fetcher: typeof globalThis.fetch;
}

export interface LlmProviderServiceOptions {
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	readFile?: (path: string) => Promise<string>;
	fetcher?: typeof globalThis.fetch;
}

function llmError(code: string, message: string, statusCode = 400): Error {
	return mcpServiceError(code, message, statusCode);
}

function assertBlockedHostSafe(baseUrl: string): void {
	const parsed = new URL(baseUrl);
	const host = parsed.hostname.toLowerCase();
	if (
		host === "169.254.169.254" ||
		host.startsWith("169.254.") ||
		host === "0.0.0.0" ||
		host === "::"
	) {
		throw llmError(
			LLM_PROVIDER_ERROR_CODES.INVALID_INPUT,
			`不允许指向受限制地址: ${host}`,
			400,
		);
	}
}

function toInfo(row: LlmModelProfileRow): LlmModelProfileInfo {
	const hasApiKey = Boolean(row.apiKeyCiphertext && row.apiKeyVersion !== null);
	return {
		id: row.id,
		slug: row.slug,
		name: row.name,
		tier: row.tier as LlmModelTier,
		protocol: row.protocol as LlmProtocol,
		baseUrl: row.baseUrl,
		model: row.model,
		hasApiKey,
		apiKeyMasked: hasApiKey ? "sk-****" : "",
		proxyId: row.proxyId,
		timeoutMs: row.timeoutMs,
		maxOutputTokens: row.maxOutputTokens,
		temperature: row.temperature,
		reasoningEffort: (row.reasoningEffort as LlmReasoningEffort | null) ?? null,
		enabled: row.enabled,
		lastTestedAt: row.lastTestedAt ? row.lastTestedAt.toISOString() : null,
		lastTestOk: row.lastTestOk,
		lastTestError: row.lastTestError,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

@Injectable()
export class LlmProviderService {
	private readonly env: NodeJS.ProcessEnv;
	private readonly cwd: string;
	private readonly readFileImpl: (path: string) => Promise<string>;
	private readonly defaultFetcher: typeof globalThis.fetch;

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Optional() @Inject(ProxyService) private readonly proxies?: ProxyService,
		@Optional() options: LlmProviderServiceOptions = {},
	) {
		this.env = options.env ?? process.env;
		this.cwd = options.cwd ?? process.cwd();
		this.readFileImpl =
			options.readFile ?? ((filePath) => readFile(filePath, "utf8"));
		this.defaultFetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
	}

	private assertAdmin(actor?: ActorContext): void {
		if (!actor?.isAdmin || actor.source === "mcp-oauth") {
			throw llmError(
				LLM_PROVIDER_ERROR_CODES.ADMIN_REQUIRED,
				"仅管理员可创建、修改、删除或测试 LLM 模型配置",
				403,
			);
		}
	}

	private async requireCipher(): Promise<McpSecretCipher> {
		const explicit = this.env[LLM_PROVIDER_KEY_FILE_ENV]?.trim();
		const keyPath =
			explicit ||
			resolveManagedRootKeyPath(
				{
					subdir: "llm-provider",
					envVar: LLM_PROVIDER_KEY_FILE_ENV,
				},
				this.env,
				this.cwd,
			);
		if (explicit) {
			try {
				const raw = (await this.readFileImpl(keyPath)).trim();
				const buf = Buffer.from(raw, "base64");
				if (buf.length !== 32) {
					throw new Error("invalid key bytes");
				}
				return mcpCipherFromKey(buf);
			} catch {
				throw llmError(
					LLM_PROVIDER_ERROR_CODES.KEY_UNAVAILABLE,
					"LLM 模型池根密钥不可用",
					503,
				);
			}
		}

		const existing = await readMcpRootKey(keyPath);
		if (existing) return mcpCipherFromKey(existing);

		const hasExistingSecrets =
			(await this.prisma.llmModelProfile.count({
				where: { apiKeyCiphertext: { not: null } },
			})) > 0;
		if (hasExistingSecrets) {
			throw llmError(
				LLM_PROVIDER_ERROR_CODES.KEY_UNAVAILABLE,
				"存在历史加密模型凭据但根密钥缺失，已拒绝操作",
				503,
			);
		}
		const created = await createMcpRootKey(keyPath);
		return mcpCipherFromKey(created);
	}

	private async encryptApiKey(
		apiKey: string | null | undefined,
	): Promise<{ apiKeyCiphertext: string | null; apiKeyVersion: number | null }> {
		if (!apiKey) return { apiKeyCiphertext: null, apiKeyVersion: null };
		const cipher = await this.requireCipher();
		const enc = cipher.encrypt(apiKey);
		return {
			apiKeyCiphertext: enc.ciphertext,
			apiKeyVersion: enc.keyVersion,
		};
	}

	private async decryptApiKey(
		ciphertext: string | null,
		keyVersion: number | null,
	): Promise<string | null> {
		if (!ciphertext || keyVersion === null) return null;
		const cipher = await this.requireCipher();
		return cipher.decrypt(ciphertext, keyVersion);
	}

	private async validateProxyRef(
		proxyId: string | null | undefined,
	): Promise<string | null | undefined> {
		if (proxyId === undefined) return undefined;
		if (proxyId === null) return null;
		if (!this.proxies) {
			throw llmError(
				LLM_PROVIDER_ERROR_CODES.PROXY_INVALID,
				"出站代理服务不可用",
				400,
			);
		}
		try {
			const bound = await this.proxies.assertBindableProxy(proxyId);
			return bound.id;
		} catch (error) {
			throw llmError(
				LLM_PROVIDER_ERROR_CODES.PROXY_INVALID,
				error instanceof Error
					? error.message
					: `关联的出站代理不可用: ${proxyId}`,
				400,
			);
		}
	}

	private async resolveRow(idOrSlug: string): Promise<LlmModelProfileRow> {
		const row = await this.prisma.llmModelProfile.findFirst({
			where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
		});
		if (!row) {
			throw llmError(
				LLM_PROVIDER_ERROR_CODES.NOT_FOUND,
				`未找到 LLM 模型配置: ${idOrSlug}`,
				404,
			);
		}
		return row as LlmModelProfileRow;
	}

	/** 分页列出所有脱敏模型配置。 */
	async list(
		page = 1,
		pageSize = 20,
		tier?: LlmModelTier,
	): Promise<PaginatedResult<LlmModelProfileInfo>> {
		const where = tier ? { tier } : {};
		const [rows, total] = await Promise.all([
			this.prisma.llmModelProfile.findMany({
				where,
				orderBy: [{ tier: "asc" }, { createdAt: "desc" }],
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.llmModelProfile.count({ where }),
		]);
		return {
			data: rows.map((row) => toInfo(row as LlmModelProfileRow)),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	/** 读取单个模型配置（脱敏）。 */
	async get(idOrSlug: string): Promise<LlmModelProfileInfo> {
		return toInfo(await this.resolveRow(idOrSlug));
	}

	/** 创建模型配置（仅管理员）。 */
	async create(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<LlmModelProfileInfo> {
		this.assertAdmin(actor);
		const input = parseLlmModelProfileCreateInput(rawInput);
		assertBlockedHostSafe(input.baseUrl);
		const boundProxyId = await this.validateProxyRef(input.proxyId);

		const duplicate = await this.prisma.llmModelProfile.findUnique({
			where: { slug: input.slug },
			select: { id: true },
		});
		if (duplicate) {
			throw llmError(
				LLM_PROVIDER_ERROR_CODES.SLUG_CONFLICT,
				`模型 slug 已存在: ${input.slug}`,
				409,
			);
		}
		const enc = await this.encryptApiKey(input.apiKey);
		const row = await this.prisma.llmModelProfile.create({
			data: {
				id: `llm_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
				slug: input.slug,
				name: input.name,
				tier: input.tier,
				protocol: input.protocol,
				baseUrl: input.baseUrl,
				model: input.model,
				apiKeyCiphertext: enc.apiKeyCiphertext,
				apiKeyVersion: enc.apiKeyVersion,
				proxyId: boundProxyId ?? null,
				timeoutMs:
					input.timeoutMs ?? LLM_PROVIDER_LIMITS.defaultTimeoutMs,
				maxOutputTokens:
					input.maxOutputTokens ?? LLM_PROVIDER_LIMITS.defaultMaxOutputTokens,
				temperature: input.temperature ?? null,
				reasoningEffort: input.reasoningEffort ?? null,
				enabled: input.enabled ?? true,
			},
		});
		return toInfo(row as LlmModelProfileRow);
	}

	/** 更新模型配置（仅管理员）。 */
	async update(
		idOrSlug: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<LlmModelProfileInfo> {
		this.assertAdmin(actor);
		const existing = await this.resolveRow(idOrSlug);
		const input = parseLlmModelProfileUpdateInput(rawInput);
		if (input.baseUrl !== undefined) assertBlockedHostSafe(input.baseUrl);
		const boundProxyId =
			input.proxyId !== undefined
				? await this.validateProxyRef(input.proxyId)
				: undefined;

		const data: Record<string, unknown> = {};
		if (input.name !== undefined) data.name = input.name;
		if (input.tier !== undefined) data.tier = input.tier;
		if (input.protocol !== undefined) data.protocol = input.protocol;
		if (input.baseUrl !== undefined) data.baseUrl = input.baseUrl;
		if (input.model !== undefined) data.model = input.model;
		if (boundProxyId !== undefined) data.proxyId = boundProxyId;
		if (input.timeoutMs !== undefined) data.timeoutMs = input.timeoutMs;
		if (input.maxOutputTokens !== undefined) {
			data.maxOutputTokens = input.maxOutputTokens;
		}
		if (input.temperature !== undefined) data.temperature = input.temperature;
		if (input.reasoningEffort !== undefined) {
			data.reasoningEffort = input.reasoningEffort;
		}
		if (input.enabled !== undefined) data.enabled = input.enabled;
		if (input.apiKey !== undefined) {
			const enc = await this.encryptApiKey(input.apiKey);
			data.apiKeyCiphertext = enc.apiKeyCiphertext;
			data.apiKeyVersion = enc.apiKeyVersion;
		}
		const updated = await this.prisma.llmModelProfile.update({
			where: { id: existing.id },
			data,
		});
		return toInfo(updated as LlmModelProfileRow);
	}

	/** 删除未被特化子 Agent 引用的模型配置（仅管理员）。 */
	async delete(idOrSlug: string, actor?: ActorContext): Promise<void> {
		this.assertAdmin(actor);
		const existing = await this.resolveRow(idOrSlug);
		const refCount = await this.prisma.builtinAgentSpec.count({
			where: {
				OR: [
					{ modelProfileId: existing.id },
					{ fallbackModelProfileId: existing.id },
				],
			},
		});
		if (refCount > 0) {
			throw llmError(
				LLM_PROVIDER_ERROR_CODES.IN_USE,
				`该模型配置正被 ${refCount} 个内置特化 Agent 引用，请先切换后再删除`,
				409,
			);
		}
		await this.prisma.llmModelProfile.delete({ where: { id: existing.id } });
	}

	/** 解析内部可执行模型配置（含解密 API Key 与受管代理 fetcher，绝不向外暴露）。 */
	async resolveRuntimeSpec(idOrSlug: string): Promise<ResolvedLlmModelRuntime> {
		const row = await this.resolveRow(idOrSlug);
		if (!row.enabled) {
			throw llmError(
				LLM_PROVIDER_ERROR_CODES.DISABLED,
				`LLM 模型配置已禁用: ${row.slug}`,
				409,
			);
		}
		const apiKey = await this.decryptApiKey(
			row.apiKeyCiphertext,
			row.apiKeyVersion,
		);
		let fetcher = this.defaultFetcher;
		if (row.proxyId && this.proxies) {
			const proxyResolved = await this.proxies.createFetcherForProxy(row.proxyId);
			fetcher = proxyResolved.fetcher;
		}
		return {
			id: row.id,
			slug: row.slug,
			name: row.name,
			tier: row.tier as LlmModelTier,
			protocol: row.protocol as LlmProtocol,
			baseUrl: row.baseUrl,
			model: row.model,
			apiKey,
			timeoutMs: row.timeoutMs,
			maxOutputTokens: row.maxOutputTokens,
			temperature: row.temperature,
			reasoningEffort: (row.reasoningEffort as LlmReasoningEffort | null) ?? null,
			fetcher,
		};
	}

	/** 连通性探活测试（发送最小 ping 对话并记录最近测试结果，仅管理员）。 */
	async testConnection(
		idOrSlug: string,
		actor?: ActorContext,
	): Promise<LlmModelTestResult> {
		this.assertAdmin(actor);
		const row = await this.resolveRow(idOrSlug);
		const apiKey = await this.decryptApiKey(
			row.apiKeyCiphertext,
			row.apiKeyVersion,
		);
		let fetcher = this.defaultFetcher;
		if (row.proxyId && this.proxies) {
			const proxyResolved = await this.proxies.createFetcherForProxy(row.proxyId);
			fetcher = proxyResolved.fetcher;
		}
		const start = Date.now();
		let result: LlmModelTestResult;
		try {
			const res = await invokeLlmChat({
				protocol: row.protocol as LlmProtocol,
				baseUrl: row.baseUrl,
				model: row.model,
				apiKey,
				messages: [{ role: "user", content: "Reply with OK only." }],
				maxOutputTokens: 32,
				temperature: 0,
				reasoningEffort: (row.reasoningEffort as LlmReasoningEffort | null) ?? null,
				timeoutMs: Math.min(row.timeoutMs, 20_000),
				fetcher,
			});
			result = {
				ok: true,
				latencyMs: Date.now() - start,
				statusCode: 200,
				replyPreview: res.text.slice(0, 120),
				errorMessage: null,
			};
		} catch (error) {
			result = {
				ok: false,
				latencyMs: Date.now() - start,
				statusCode: null,
				errorMessage: error instanceof Error ? error.message : String(error),
			};
		}
		await this.prisma.llmModelProfile.update({
			where: { id: row.id },
			data: {
				lastTestedAt: new Date(),
				lastTestOk: result.ok,
				lastTestError: result.errorMessage,
			},
		});
		return result;
	}
}
