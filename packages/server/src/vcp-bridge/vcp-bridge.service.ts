import { Inject, Injectable, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
	VCP_BRIDGE_CONNECTION_ID,
	VCP_BRIDGE_DEFAULT_FRONTEND_SOURCE,
	VCP_BRIDGE_DEFAULT_HUMAN_TOOL_URL,
	VCP_BRIDGE_DEFAULT_SENDER_NAME,
	VCP_BRIDGE_DEFAULT_VCP_URL,
	VCP_BRIDGE_ERROR_CODES,
	VcpBridgeProtocolError,
	parseVcpAgentBindingCreateInput,
	parseVcpAgentBindingUpdateInput,
	parseVcpBridgeConfigInput,
	parseVcpDiaryWriteInput,
	parseVcpMemorySearchInput,
	parseVcpOneRingReadInput,
	parseVcpOneRingSyncInput,
	parseVcpPluginCallInput,
	parseVcpSkillName,
	parseVcpSkillRelPath,
	validateVcpBridgeUrl,
	type ActorContext,
	type PaginatedResult,
	type VcpAgentBindingInfo,
	type VcpBridgeConfigInfo,
	type VcpBridgeErrorCode,
	type VcpBridgeHealthStatus,
	type VcpDiaryWriteResult,
	type VcpHumanPluginCommandInfo,
	type VcpHumanPluginsListResult,
	type VcpMemorySearchResult,
	type VcpOneRingReadResult,
	type VcpOneRingSyncResult,
	type VcpPluginCallResult,
	type VcpPluginMediaItem,
	type VcpSkillDetail,
	type VcpSkillFileResult,
	type VcpSkillsListResult,
	type VcpSkillSummary,
} from "@vcpdeck/shared";
import {
	mcpCipherFromKey,
	type McpSecretCipher,
} from "../mcp/mcp-crypto.js";
import {
	createMcpRootKey,
	readMcpRootKey,
	resolveManagedRootKeyPath,
} from "../mcp/mcp-root-key.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { ProxyService } from "../proxy/proxy.service.js";

const VCP_BRIDGE_KEY_FILE_ENV = "VCP_BRIDGE_KEY_FILE";
const MEMORY_COOLDOWN_MS = 30_000;
const MEMORY_FAILURE_THRESHOLD = 2;
const DEFAULT_MEMORY_TIMEOUT_MS = 15_000;
const DEFAULT_HUMAN_TOOL_TIMEOUT_MS = 60_000;
const MEDIA_HUMAN_TOOL_TIMEOUT_MS = 240_000;
const DAILY_NOTE_TIMEOUT_MS = 115_000;
const A2A_CONTEXT_TIMEOUT_MS = 3_000;
const CATALOG_CACHE_TTL_MS = 60_000;
const SKILLS_CACHE_TTL_MS = 120_000;
const MAX_INLINE_DATA_URI_CHARS = 4 * 1024;
/** 已由 builtin://vcpdeck 专管封装的 HumanTool 插件，在 vcp 虚拟上游中默认跳过以防双入口冲突。 */
const DEDICATED_VCP_BRIDGE_PLUGINS = new Set(["DailyNote", "OneRingBridge"]);

export class VcpBridgeError extends Error {
	constructor(
		readonly code: VcpBridgeErrorCode | string,
		message: string,
		readonly statusCode = 400,
	) {
		super(message);
		this.name = "VcpBridgeError";
	}
}

export function vcpBridgeError(
	code: VcpBridgeErrorCode | string,
	message: string,
	statusCode = 400,
): VcpBridgeError {
	return new VcpBridgeError(code, message, statusCode);
}

interface VcpBridgeConnectionRow {
	id: string;
	enabled: boolean;
	vcpUrl: string;
	humanToolUrl: string;
	memoryTokenCiphertext: string | null;
	memoryTokenKeyVersion: number | null;
	humanToolTokenCiphertext: string | null;
	humanToolTokenKeyVersion: number | null;
	allowPrivateHttp: boolean;
	outboundProxyId: string | null;
	defaultFrontendSource: string;
	defaultSenderName: string;
	lastHealthAt: Date | null;
	lastHealthOk: boolean | null;
	lastHealthJson: string | null;
	createdAt: Date;
	updatedAt: Date;
}

interface VcpAgentBindingRow {
	id: string;
	name: string;
	maid: string;
	diariesJson: string;
	defaultK: number;
	defaultAssociate: boolean;
	coreTagsJson: string;
	metaThinkingEnabled: boolean;
	metaThinkingPool: string | null;
	metaThinkingGroup: boolean;
	personaText: string | null;
	autoDiaryEnabled: boolean;
	oneRingEnabled: boolean;
	oneRingReadLimit: number;
	autoSyncProjectForgeReport: boolean;
	autoSyncA2aTask: boolean;
	enabled: boolean;
	createdAt: Date;
	updatedAt: Date;
}

export interface VcpBridgeServiceDeps {
	prisma: PrismaService;
	proxies?: ProxyService;
	fetcher?: typeof globalThis.fetch;
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	readFileImpl?: (path: string) => Promise<string>;
	now?: () => Date;
}

function parseJsonStringArray(raw: string): string[] {
	try {
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed)
			? parsed.filter((x): x is string => typeof x === "string")
			: [];
	} catch {
		return [];
	}
}

function parseHealthJson(raw: string | null): VcpBridgeHealthStatus | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as VcpBridgeHealthStatus;
		}
		return null;
	} catch {
		return null;
	}
}

function clampText(text: string, maxChars: number): string {
	const s = text.trim();
	if (s.length <= maxChars) return s;
	return `${s.slice(0, Math.max(0, maxChars - 1))}…`;
}

function formatLocalDate(now: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatLocalHhMm(now: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `[${pad(now.getHours())}:${pad(now.getMinutes())}]`;
}

function unwrapToolPayload(raw: unknown): unknown {
	if (raw && typeof raw === "object" && "result" in raw) {
		const inner = (raw as { result?: unknown }).result;
		if (typeof inner === "string") {
			try {
				return JSON.parse(inner) as unknown;
			} catch {
				return inner;
			}
		}
		return inner;
	}
	return raw;
}

function toAgentBindingInfo(row: VcpAgentBindingRow): VcpAgentBindingInfo {
	return {
		id: row.id,
		name: row.name,
		maid: row.maid,
		diaries: parseJsonStringArray(row.diariesJson),
		defaultK: row.defaultK,
		defaultAssociate: row.defaultAssociate,
		coreTags: parseJsonStringArray(row.coreTagsJson),
		metaThinkingEnabled: row.metaThinkingEnabled,
		metaThinkingPool: row.metaThinkingPool,
		metaThinkingGroup: row.metaThinkingGroup,
		personaText: row.personaText,
		autoDiaryEnabled: row.autoDiaryEnabled,
		oneRingEnabled: row.oneRingEnabled,
		oneRingReadLimit: row.oneRingReadLimit,
		autoSyncProjectForgeReport: row.autoSyncProjectForgeReport,
		autoSyncA2aTask: row.autoSyncA2aTask,
		enabled: row.enabled,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

/**
 * VCPToolBox 记忆与 OneRing 控制面桥接服务（ADR-0077）：
 * - 独立受管根密钥 AES-256-GCM 托管 Memory API & HumanTool Token；
 * - 暴露连接管理、健康探测、Agent 绑定、RiverMemo 语义检索、DailyNote 日记与 OneRing 流水读写；
 * - 提供 ProjectForge `SubmitReport` 异步回写与 A2A Task 启动记忆召回挂钩。
 */
@Injectable()
export class VcpBridgeService {
	private env: NodeJS.ProcessEnv = process.env;
	private cwd: string = process.cwd();
	private fetcher: typeof globalThis.fetch = globalThis.fetch;
	private readFileImpl: (path: string) => Promise<string> = (path) =>
		readFile(path, "utf8");
	private now: () => Date = () => new Date();

	private memoryFailureCount = 0;
	private memoryCooldownUntil = 0;
	private humanPluginsCache: {
		etag: string | null;
		fetchedAt: number;
		result: VcpHumanPluginsListResult;
		byRawName: Map<string, VcpHumanPluginCommandInfo>;
	} | null = null;
	private skillsCatalogCache: {
		etag: string | null;
		fetchedAt: number;
		result: VcpSkillsListResult;
	} | null = null;

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Optional() @Inject(ProxyService) private readonly proxies?: ProxyService,
	) {}

	/** 测试构造：注入 Prisma、ProxyService、mock fetch、env 与时钟。 */
	static withDeps(deps: VcpBridgeServiceDeps): VcpBridgeService {
		const svc = new VcpBridgeService(deps.prisma, deps.proxies);
		if (deps.env) svc.env = deps.env;
		if (deps.cwd) svc.cwd = deps.cwd;
		if (deps.fetcher) svc.fetcher = deps.fetcher;
		if (deps.readFileImpl) svc.readFileImpl = deps.readFileImpl;
		if (deps.now) svc.now = deps.now;
		return svc;
	}

	private requireAdmin(actor: ActorContext | undefined, action: string): void {
		if (!actor || !actor.isAdmin || actor.source === "mcp-oauth") {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.ADMIN_REQUIRED,
				`仅管理员可执行${action}`,
				403,
			);
		}
	}

	private assertNotOAuthRestricted(actor?: ActorContext): void {
		if (actor?.source === "mcp-oauth") {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.ADMIN_REQUIRED,
				"受限 MCP OAuth 令牌禁止访问 VCPBridge 管理配置",
				403,
			);
		}
	}

	/** 读取或首次初始化 VCPBridge 独立 AES-256-GCM 根密钥（fail closed）。 */
	async requireCipher(): Promise<McpSecretCipher> {
		const explicitPath = this.env[VCP_BRIDGE_KEY_FILE_ENV];
		if (typeof explicitPath === "string" && explicitPath.length > 0) {
			try {
				const content = (await this.readFileImpl(explicitPath)).trim();
				const key = Buffer.from(content, "base64");
				if (key.length === 32 && key.toString("base64") === content) {
					return mcpCipherFromKey(key);
				}
			} catch {
				// 交由下方 fail closed
			}
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.KEY_UNAVAILABLE,
				"VCPBridge 根密钥不可用",
				503,
			);
		}

		const path = resolveManagedRootKeyPath(
			{
				subdir: "vcp-bridge",
				envVar: VCP_BRIDGE_KEY_FILE_ENV,
				errorCode: VCP_BRIDGE_ERROR_CODES.KEY_UNAVAILABLE,
			},
			this.env,
			this.cwd,
		);
		const existing = await readMcpRootKey(path).catch(() => {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.KEY_UNAVAILABLE,
				"VCPBridge 根密钥不可用",
				503,
			);
		});
		if (existing) return mcpCipherFromKey(existing);

		const hasCiphertext =
			(await this.prisma.vcpBridgeConnection.count({
				where: {
					OR: [
						{ memoryTokenCiphertext: { not: null } },
						{ humanToolTokenCiphertext: { not: null } },
					],
				},
			})) > 0;
		if (hasCiphertext) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.KEY_UNAVAILABLE,
				"存在历史加密凭据但 VCPBridge 根密钥缺失，已拒绝操作",
				503,
			);
		}
		const created = await createMcpRootKey(path, {
			errorCode: VCP_BRIDGE_ERROR_CODES.KEY_UNAVAILABLE,
		});
		return mcpCipherFromKey(created);
	}

	private async encryptToken(
		plaintext: string,
	): Promise<{ ciphertext: string; keyVersion: number }> {
		const cipher = await this.requireCipher();
		const enc = cipher.encrypt(plaintext);
		return { ciphertext: enc.ciphertext, keyVersion: enc.keyVersion };
	}

	private async decryptToken(
		ciphertext: string | null,
		keyVersion: number | null,
	): Promise<string | null> {
		if (!ciphertext || !keyVersion) return null;
		const cipher = await this.requireCipher();
		return cipher.decrypt(ciphertext, keyVersion);
	}

	private toConfigInfo(row: VcpBridgeConnectionRow | null): VcpBridgeConfigInfo {
		if (!row) {
			return {
				configured: false,
				enabled: false,
				vcpUrl: VCP_BRIDGE_DEFAULT_VCP_URL,
				humanToolUrl: VCP_BRIDGE_DEFAULT_HUMAN_TOOL_URL,
				hasMemoryToken: false,
				hasHumanToolToken: false,
				allowPrivateHttp: false,
				outboundProxyId: null,
				defaultFrontendSource: VCP_BRIDGE_DEFAULT_FRONTEND_SOURCE,
				defaultSenderName: VCP_BRIDGE_DEFAULT_SENDER_NAME,
				lastHealthAt: null,
				lastHealthOk: null,
				lastHealthDetail: null,
				updatedAt: null,
			};
		}
		return {
			configured: true,
			enabled: row.enabled,
			vcpUrl: row.vcpUrl,
			humanToolUrl: row.humanToolUrl,
			hasMemoryToken: Boolean(row.memoryTokenCiphertext),
			hasHumanToolToken: Boolean(row.humanToolTokenCiphertext),
			allowPrivateHttp: row.allowPrivateHttp,
			outboundProxyId: row.outboundProxyId,
			defaultFrontendSource: row.defaultFrontendSource,
			defaultSenderName: row.defaultSenderName,
			lastHealthAt: row.lastHealthAt?.toISOString() ?? null,
			lastHealthOk: row.lastHealthOk,
			lastHealthDetail: parseHealthJson(row.lastHealthJson),
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	/** 获取脱敏后的 VCPBridge 连接配置。 */
	async getConfig(actor?: ActorContext): Promise<VcpBridgeConfigInfo> {
		this.assertNotOAuthRestricted(actor);
		const row = await this.prisma.vcpBridgeConnection.findUnique({
			where: { id: VCP_BRIDGE_CONNECTION_ID },
		});
		return this.toConfigInfo(row as VcpBridgeConnectionRow | null);
	}

	/** 创建或更新 VCPBridge 连接配置与加密 Token（仅管理员）。 */
	async updateConfig(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<VcpBridgeConfigInfo> {
		this.requireAdmin(actor, "修改 VCPBridge 连接配置");
		const patch = parseVcpBridgeConfigInput(rawInput);
		const existing = (await this.prisma.vcpBridgeConnection.findUnique({
			where: { id: VCP_BRIDGE_CONNECTION_ID },
		})) as VcpBridgeConnectionRow | null;

		const nextAllowPrivateHttp =
			patch.allowPrivateHttp ?? existing?.allowPrivateHttp ?? false;
		const nextVcpUrl = validateVcpBridgeUrl(
			patch.vcpUrl ?? existing?.vcpUrl ?? VCP_BRIDGE_DEFAULT_VCP_URL,
			{ allowPrivateHttp: nextAllowPrivateHttp, field: "vcpUrl" },
		);
		const nextHumanToolUrl = validateVcpBridgeUrl(
			patch.humanToolUrl ??
				existing?.humanToolUrl ??
				VCP_BRIDGE_DEFAULT_HUMAN_TOOL_URL,
			{ allowPrivateHttp: nextAllowPrivateHttp, field: "humanToolUrl" },
		);

		let nextOutboundProxyId =
			patch.outboundProxyId !== undefined
				? patch.outboundProxyId
				: (existing?.outboundProxyId ?? null);
		if (nextOutboundProxyId && this.proxies) {
			const bound = await this.proxies.assertBindableProxy(nextOutboundProxyId);
			nextOutboundProxyId = bound.id;
		}

		let memoryTokenCiphertext = existing?.memoryTokenCiphertext ?? null;
		let memoryTokenKeyVersion = existing?.memoryTokenKeyVersion ?? null;
		if (patch.memoryToken === null) {
			memoryTokenCiphertext = null;
			memoryTokenKeyVersion = null;
		} else if (typeof patch.memoryToken === "string") {
			const enc = await this.encryptToken(patch.memoryToken);
			memoryTokenCiphertext = enc.ciphertext;
			memoryTokenKeyVersion = enc.keyVersion;
		}

		let humanToolTokenCiphertext = existing?.humanToolTokenCiphertext ?? null;
		let humanToolTokenKeyVersion = existing?.humanToolTokenKeyVersion ?? null;
		if (patch.humanToolToken === null) {
			humanToolTokenCiphertext = null;
			humanToolTokenKeyVersion = null;
		} else if (typeof patch.humanToolToken === "string") {
			const enc = await this.encryptToken(patch.humanToolToken);
			humanToolTokenCiphertext = enc.ciphertext;
			humanToolTokenKeyVersion = enc.keyVersion;
		}

		const saved = await this.prisma.vcpBridgeConnection.upsert({
			where: { id: VCP_BRIDGE_CONNECTION_ID },
			create: {
				id: VCP_BRIDGE_CONNECTION_ID,
				enabled: patch.enabled ?? true,
				vcpUrl: nextVcpUrl,
				humanToolUrl: nextHumanToolUrl,
				memoryTokenCiphertext,
				memoryTokenKeyVersion,
				humanToolTokenCiphertext,
				humanToolTokenKeyVersion,
				allowPrivateHttp: nextAllowPrivateHttp,
				outboundProxyId: nextOutboundProxyId,
				defaultFrontendSource:
					patch.defaultFrontendSource ?? VCP_BRIDGE_DEFAULT_FRONTEND_SOURCE,
				defaultSenderName:
					patch.defaultSenderName ?? VCP_BRIDGE_DEFAULT_SENDER_NAME,
			},
			update: {
				...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
				vcpUrl: nextVcpUrl,
				humanToolUrl: nextHumanToolUrl,
				memoryTokenCiphertext,
				memoryTokenKeyVersion,
				humanToolTokenCiphertext,
				humanToolTokenKeyVersion,
				allowPrivateHttp: nextAllowPrivateHttp,
				outboundProxyId: nextOutboundProxyId,
				...(patch.defaultFrontendSource !== undefined
					? { defaultFrontendSource: patch.defaultFrontendSource }
					: {}),
				...(patch.defaultSenderName !== undefined
					? { defaultSenderName: patch.defaultSenderName }
					: {}),
			},
		});

		// 配置变更时重置冷却熔断器
		this.memoryFailureCount = 0;
		this.memoryCooldownUntil = 0;

		return this.toConfigInfo(saved as VcpBridgeConnectionRow);
	}

	/** 列出 VCP Agent 角色绑定（PaginatedResult，支持按关键字/启用筛选）。 */
	async listAgents(
		options: {
			page?: number;
			pageSize?: number;
			enabledOnly?: boolean;
			q?: string;
		} = {},
		_actor?: ActorContext,
	): Promise<PaginatedResult<VcpAgentBindingInfo>> {
		const page = Math.max(1, options.page ?? 1);
		const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 20));
		const keyword = options.q?.trim();
		const where = {
			...(options.enabledOnly ? { enabled: true } : {}),
			...(keyword
				? {
						OR: [
							{ name: { contains: keyword } },
							{ maid: { contains: keyword } },
						],
					}
				: {}),
		};
		const [rows, total] = await Promise.all([
			this.prisma.vcpAgentBinding.findMany({
				where,
				orderBy: [{ name: "asc" }],
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.vcpAgentBinding.count({ where }),
		]);
		return {
			data: (rows as VcpAgentBindingRow[]).map(toAgentBindingInfo),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	/** 按 id 或 name 获取单条 Agent 绑定配置。 */
	async getAgent(
		idOrName: string,
		_actor?: ActorContext,
	): Promise<VcpAgentBindingInfo> {
		const row = await this.findBindingRow(idOrName);
		if (!row) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.AGENT_NOT_FOUND,
				`未找到 VCP Agent 绑定 "${idOrName}"`,
				404,
			);
		}
		return toAgentBindingInfo(row);
	}

	/** 新建 VCP Agent 绑定配置（仅管理员）。 */
	async createAgent(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<VcpAgentBindingInfo> {
		this.requireAdmin(actor, "创建 VCP Agent 绑定");
		const input = parseVcpAgentBindingCreateInput(rawInput);
		const existing = await this.prisma.vcpAgentBinding.findUnique({
			where: { name: input.name },
		});
		if (existing) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.AGENT_CONFLICT,
				`VCP Agent "${input.name}" 已存在`,
				409,
			);
		}
		const created = await this.prisma.vcpAgentBinding.create({
			data: {
				id: `vcp_ag_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
				name: input.name,
				maid: input.maid ?? input.name,
				diariesJson: JSON.stringify(input.diaries ?? [input.maid ?? input.name]),
				defaultK: input.defaultK ?? 5,
				defaultAssociate: input.defaultAssociate ?? false,
				coreTagsJson: JSON.stringify(input.coreTags ?? []),
				metaThinkingEnabled: input.metaThinkingEnabled ?? false,
				metaThinkingPool: input.metaThinkingPool ?? null,
				metaThinkingGroup: input.metaThinkingGroup ?? false,
				personaText: input.personaText ?? null,
				autoDiaryEnabled: input.autoDiaryEnabled ?? true,
				oneRingEnabled: input.oneRingEnabled ?? true,
				oneRingReadLimit: input.oneRingReadLimit ?? 10,
				autoSyncProjectForgeReport: input.autoSyncProjectForgeReport ?? true,
				autoSyncA2aTask: input.autoSyncA2aTask ?? false,
				enabled: input.enabled ?? true,
			},
		});
		return toAgentBindingInfo(created as VcpAgentBindingRow);
	}

	/** 更新 VCP Agent 绑定配置（仅管理员）。 */
	async updateAgent(
		idOrName: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<VcpAgentBindingInfo> {
		this.requireAdmin(actor, "更新 VCP Agent 绑定");
		const existing = await this.findBindingRow(idOrName);
		if (!existing) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.AGENT_NOT_FOUND,
				`未找到 VCP Agent 绑定 "${idOrName}"`,
				404,
			);
		}
		const patch = parseVcpAgentBindingUpdateInput(rawInput);
		if (patch.name && patch.name !== existing.name) {
			const dup = await this.prisma.vcpAgentBinding.findUnique({
				where: { name: patch.name },
			});
			if (dup && dup.id !== existing.id) {
				throw vcpBridgeError(
					VCP_BRIDGE_ERROR_CODES.AGENT_CONFLICT,
					`VCP Agent "${patch.name}" 已存在`,
					409,
				);
			}
		}
		const updated = await this.prisma.vcpAgentBinding.update({
			where: { id: existing.id },
			data: {
				...(patch.name !== undefined ? { name: patch.name } : {}),
				...(patch.maid !== undefined ? { maid: patch.maid } : {}),
				...(patch.diaries !== undefined
					? { diariesJson: JSON.stringify(patch.diaries) }
					: {}),
				...(patch.defaultK !== undefined ? { defaultK: patch.defaultK } : {}),
				...(patch.defaultAssociate !== undefined
					? { defaultAssociate: patch.defaultAssociate }
					: {}),
				...(patch.coreTags !== undefined
					? { coreTagsJson: JSON.stringify(patch.coreTags) }
					: {}),
				...(patch.metaThinkingEnabled !== undefined
					? { metaThinkingEnabled: patch.metaThinkingEnabled }
					: {}),
				...(patch.metaThinkingPool !== undefined
					? { metaThinkingPool: patch.metaThinkingPool }
					: {}),
				...(patch.metaThinkingGroup !== undefined
					? { metaThinkingGroup: patch.metaThinkingGroup }
					: {}),
				...(patch.personaText !== undefined
					? { personaText: patch.personaText }
					: {}),
				...(patch.autoDiaryEnabled !== undefined
					? { autoDiaryEnabled: patch.autoDiaryEnabled }
					: {}),
				...(patch.oneRingEnabled !== undefined
					? { oneRingEnabled: patch.oneRingEnabled }
					: {}),
				...(patch.oneRingReadLimit !== undefined
					? { oneRingReadLimit: patch.oneRingReadLimit }
					: {}),
				...(patch.autoSyncProjectForgeReport !== undefined
					? { autoSyncProjectForgeReport: patch.autoSyncProjectForgeReport }
					: {}),
				...(patch.autoSyncA2aTask !== undefined
					? { autoSyncA2aTask: patch.autoSyncA2aTask }
					: {}),
				...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
			},
		});
		return toAgentBindingInfo(updated as VcpAgentBindingRow);
	}

	/** 删除 VCP Agent 绑定配置（仅管理员）。 */
	async deleteAgent(
		idOrName: string,
		actor?: ActorContext,
	): Promise<{ deleted: true; id: string }> {
		this.requireAdmin(actor, "删除 VCP Agent 绑定");
		const existing = await this.findBindingRow(idOrName);
		if (!existing) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.AGENT_NOT_FOUND,
				`未找到 VCP Agent 绑定 "${idOrName}"`,
				404,
			);
		}
		await this.prisma.vcpAgentBinding.delete({ where: { id: existing.id } });
		return { deleted: true, id: existing.id };
	}

	private async findBindingRow(
		idOrName: string,
	): Promise<VcpAgentBindingRow | null> {
		const ref = idOrName.trim();
		if (!ref) return null;
		const row = await this.prisma.vcpAgentBinding.findFirst({
			where: { OR: [{ id: ref }, { name: ref }] },
		});
		return row as VcpAgentBindingRow | null;
	}

	private async findEnabledBindingByCandidates(
		candidates: Array<string | null | undefined>,
	): Promise<VcpAgentBindingRow | null> {
		const clean = [...new Set(candidates.map((s) => s?.trim() ?? "").filter(Boolean))];
		if (clean.length === 0) return null;
		const rows = (await this.prisma.vcpAgentBinding.findMany({
			where: {
				enabled: true,
				OR: [{ name: { in: clean } }, { maid: { in: clean } }],
			},
		})) as VcpAgentBindingRow[];
		for (const cand of clean) {
			const exact = rows.find((r) => r.name === cand);
			if (exact) return exact;
		}
		for (const cand of clean) {
			const byMaid = rows.find((r) => r.maid === cand);
			if (byMaid) return byMaid;
		}
		return null;
	}

	private async requireConnection(options?: {
		requireEnabled?: boolean;
	}): Promise<VcpBridgeConnectionRow> {
		const row = (await this.prisma.vcpBridgeConnection.findUnique({
			where: { id: VCP_BRIDGE_CONNECTION_ID },
		})) as VcpBridgeConnectionRow | null;
		if (!row) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.NOT_CONFIGURED,
				"VCPBridge 尚未配置连接地址与凭据",
				400,
			);
		}
		if (options?.requireEnabled !== false && !row.enabled) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.DISABLED,
				"VCPBridge 当前处于停用状态",
				409,
			);
		}
		return row;
	}

	private async resolveTransport(
		row: VcpBridgeConnectionRow,
	): Promise<typeof globalThis.fetch> {
		if (row.outboundProxyId && this.proxies) {
			const { fetcher } = await this.proxies.createFetcherForProxy(
				row.outboundProxyId,
			);
			return fetcher;
		}
		return this.fetcher;
	}

	private async fetchJson(
		row: VcpBridgeConnectionRow,
		url: string,
		init: RequestInit,
		timeoutMs: number,
	): Promise<{ ok: boolean; status: number; data: unknown; etag: string | null }> {
		let validatedUrl: string;
		try {
			validatedUrl = validateVcpBridgeUrl(url, {
				allowPrivateHttp: row.allowPrivateHttp,
				field: "upstreamUrl",
				preserveQuery: true,
			});
		} catch (error) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.SSRF_BLOCKED,
				error instanceof Error ? error.message : "目标 URL 未通过安全策略校验",
				400,
			);
		}

		const fetcher = await this.resolveTransport(row);
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const res = await fetcher(validatedUrl, {
				...init,
				redirect: "manual",
				signal: controller.signal,
			});
			if (res.status !== 304 && res.status >= 300 && res.status < 400) {
				throw vcpBridgeError(
					VCP_BRIDGE_ERROR_CODES.SSRF_BLOCKED,
					`已拒绝上游 HTTP ${res.status} 重定向`,
					502,
				);
			}
			const etag = res.headers?.get?.("etag") ?? null;
			if (res.status === 304) {
				return { ok: true, status: 304, data: null, etag };
			}
			const text = await res.text();
			let data: unknown = null;
			if (text) {
				try {
					data = JSON.parse(text) as unknown;
				} catch {
					data = text;
				}
			}
			return { ok: res.ok, status: res.status, data, etag };
		} catch (error) {
			if (error instanceof VcpBridgeError) throw error;
			const isAbort =
				error instanceof Error && error.name === "AbortError";
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
				isAbort
					? `请求 VCPToolBox 超时（>${timeoutMs}ms）`
					: "无法连接到 VCPToolBox 服务",
				502,
			);
		} finally {
			clearTimeout(timer);
		}
	}

	private async callHumanTool(
		row: VcpBridgeConnectionRow,
		toolName: string,
		args: Record<string, unknown>,
		timeoutMs = DEFAULT_HUMAN_TOOL_TIMEOUT_MS,
	): Promise<unknown> {
		const token = await this.decryptToken(
			row.humanToolTokenCiphertext,
			row.humanToolTokenKeyVersion,
		);
		if (!token) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.NOT_CONFIGURED,
				"HumanTool Bearer Token 尚未配置",
				400,
			);
		}
		const endpoint = `${row.humanToolUrl.replace(/\/+$/, "")}/v1/human/tool`;
		const res = await this.fetchJson(
			row,
			endpoint,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({ name: toolName, arguments: args }),
			},
			timeoutMs,
		);
		if (!res.ok) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
				`HumanTool ${toolName} 调用失败（HTTP ${res.status}）`,
				res.status === 401 || res.status === 403 ? 502 : 502,
			);
		}
		return res.data;
	}

	/** 探测 VCPToolBox Memory API 与 HumanTool（OneRingBridge）连通性（仅管理员）。 */
	async probeHealth(actor?: ActorContext): Promise<VcpBridgeHealthStatus> {
		this.requireAdmin(actor, "执行 VCPBridge 连通性探测");
		const row = await this.requireConnection({ requireEnabled: false });
		const checkedAt = this.now();
		const status: VcpBridgeHealthStatus = {
			checkedAt: checkedAt.toISOString(),
			memoryApi: false,
			humanTool: false,
			oneRingBridge: false,
		};

		// 1. 探测 Memory Read API（空请求返回 400 即表明路由与 Token 鉴权均有效）
		const memoryToken = await this.decryptToken(
			row.memoryTokenCiphertext,
			row.memoryTokenKeyVersion,
		);
		if (!memoryToken) {
			status.memoryError = "未配置 memoryToken";
		} else {
			try {
				const memRes = await this.fetchJson(
					row,
					`${row.vcpUrl.replace(/\/+$/, "")}/v1/memory/search`,
					{
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							Authorization: `Bearer ${memoryToken}`,
						},
						body: "{}",
					},
					3_000,
				);
				status.memoryApi = memRes.status === 200 || memRes.status === 400;
				if (!status.memoryApi) {
					status.memoryError = `HTTP ${memRes.status}`;
				}
			} catch (err) {
				status.memoryError =
					err instanceof Error ? err.message : "Memory API 探测失败";
			}
		}

		// 2. 探测 HumanTool + OneRingBridge
		const humanToken = await this.decryptToken(
			row.humanToolTokenCiphertext,
			row.humanToolTokenKeyVersion,
		);
		if (!humanToken) {
			status.humanToolError = "未配置 humanToolToken";
		} else {
			try {
				const htRes = await this.fetchJson(
					row,
					`${row.humanToolUrl.replace(/\/+$/, "")}/v1/human/tool`,
					{
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							Authorization: `Bearer ${humanToken}`,
						},
						body: JSON.stringify({
							name: "OneRingBridge",
							arguments: { command: "list" },
						}),
					},
					4_000,
				);
				status.humanTool = htRes.ok;
				if (htRes.ok) {
					const obj = htRes.data as { status?: unknown; result?: unknown } | null;
					status.oneRingBridge = Boolean(
						obj && (obj.status === "success" || obj.result !== undefined),
					);
				} else {
					status.humanToolError = `HTTP ${htRes.status}`;
				}
			} catch (err) {
				status.humanToolError =
					err instanceof Error ? err.message : "HumanTool 探测失败";
			}
		}

		const overallOk =
			status.memoryApi && status.humanTool && status.oneRingBridge;
		await this.prisma.vcpBridgeConnection.update({
			where: { id: VCP_BRIDGE_CONNECTION_ID },
			data: {
				lastHealthAt: checkedAt,
				lastHealthOk: overallOk,
				lastHealthJson: JSON.stringify(status),
			},
		});
		return status;
	}

	/** 语义检索 RiverMemo 日记记忆（含 30s 熔断冷却与 403 metaThinking 自动降级）。 */
	async searchMemory(
		rawInput: unknown,
		_actor?: ActorContext,
	): Promise<VcpMemorySearchResult> {
		const input = parseVcpMemorySearchInput(rawInput);
		const nowMs = this.now().getTime();
		if (nowMs < this.memoryCooldownUntil) {
			const remainSec = Math.ceil((this.memoryCooldownUntil - nowMs) / 1000);
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.COOLDOWN_ACTIVE,
				`Memory API 处于冷却熔断期，请 ${remainSec}s 后重试`,
				503,
			);
		}

		const row = await this.requireConnection();
		const memoryToken = await this.decryptToken(
			row.memoryTokenCiphertext,
			row.memoryTokenKeyVersion,
		);
		if (!memoryToken) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.NOT_CONFIGURED,
				"Memory API Bearer Token 尚未配置",
				400,
			);
		}

		const binding = input.agentName
			? await this.findEnabledBindingByCandidates([input.agentName])
			: null;
		const bindingInfo = binding ? toAgentBindingInfo(binding) : null;
		const diaries =
			input.diaries && input.diaries.length > 0
				? input.diaries
				: (bindingInfo?.diaries ?? []);
		if (diaries.length === 0) {
			throw new VcpBridgeProtocolError(
				"未指定 diaries，且目标 Agent 未绑定默认日记本",
			);
		}

		const k = input.k ?? bindingInfo?.defaultK ?? 5;
		const associate = input.associate ?? bindingInfo?.defaultAssociate ?? false;
		const coreTags =
			input.coreTags && input.coreTags.length > 0
				? input.coreTags
				: (bindingInfo?.coreTags ?? []);

		const body: Record<string, unknown> = {
			query: input.query,
			diaries: [...new Set(diaries)],
			k,
			associate,
		};
		if (coreTags.length > 0) {
			body.coreTags = coreTags;
		}
		if (input.metaThinking !== undefined) {
			body.metaThinking = input.metaThinking;
		} else if (bindingInfo?.metaThinkingEnabled) {
			const mt: Record<string, unknown> = {};
			if (bindingInfo.metaThinkingPool) mt.pool = bindingInfo.metaThinkingPool;
			if (bindingInfo.metaThinkingGroup) mt.group = true;
			body.metaThinking = Object.keys(mt).length > 0 ? mt : true;
		}
		if (input.conversation && input.conversation.length > 0) {
			body.conversation = input.conversation;
		}

		const endpoint = `${row.vcpUrl.replace(/\/+$/, "")}/v1/memory/search`;
		const postSearch = (payload: Record<string, unknown>) =>
			this.fetchJson(
				row,
				endpoint,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${memoryToken}`,
					},
					body: JSON.stringify(payload),
				},
				DEFAULT_MEMORY_TIMEOUT_MS,
			);

		try {
			let res = await postSearch(body);
			let metaThinkingFallback = false;

			if (!res.ok && res.status === 403 && body.metaThinking !== undefined) {
				const fallbackBody = { ...body };
				delete fallbackBody.metaThinking;
				res = await postSearch(fallbackBody);
				metaThinkingFallback = res.ok;
			}

			if (!res.ok) {
				const hints: Record<number, string> = {
					400: "请求载荷非法",
					401: "Memory Token 被拒绝（检查 MEMORY_READ_GRANTS）",
					403: "目标日记超出 MEMORY_READ_GRANTS 授权范围",
					404: "/v1/memory/search 未注册",
					503: "Memory API 暂不可用",
				};
				throw vcpBridgeError(
					VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
					`Memory 检索失败（HTTP ${res.status}）: ${hints[res.status] ?? "上游错误"}`,
					res.status === 403 ? 403 : 502,
				);
			}

			this.memoryFailureCount = 0;
			this.memoryCooldownUntil = 0;
			return {
				agentName: bindingInfo?.name ?? input.agentName ?? null,
				diaries: body.diaries as string[],
				k,
				associate,
				metaThinkingFallback,
				data: res.data,
			};
		} catch (error) {
			if (
				error instanceof VcpBridgeError &&
				error.code === VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED &&
				error.statusCode >= 500
			) {
				this.recordMemoryFailure();
			}
			throw error;
		}
	}

	private recordMemoryFailure(): void {
		this.memoryFailureCount += 1;
		if (this.memoryFailureCount >= MEMORY_FAILURE_THRESHOLD) {
			this.memoryCooldownUntil = this.now().getTime() + MEMORY_COOLDOWN_MS;
		}
	}

	/** 通过 HumanTool `DailyNote` 创建或局部更新角色日记。 */
	async writeDiary(
		rawInput: unknown,
		_actor?: ActorContext,
	): Promise<VcpDiaryWriteResult> {
		const input = parseVcpDiaryWriteInput(rawInput);
		const row = await this.requireConnection();
		const binding = await this.findEnabledBindingByCandidates([input.agentName]);
		if (binding && !binding.autoDiaryEnabled) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.AUTO_DIARY_DISABLED,
				`「${binding.name}」已关闭允许写入日记（autoDiaryEnabled=false）`,
				403,
			);
		}

		const maid = binding?.maid || input.agentName;
		const folder = input.folder || maid;

		if (input.mode === "update") {
			const raw = await this.callHumanTool(
				row,
				"DailyNote",
				{
					command: "update",
					folder,
					maid,
					target: input.target,
					replace: input.replace,
					...(input.title ? { fileName: input.title } : {}),
				},
				DAILY_NOTE_TIMEOUT_MS,
			);
			const obj = raw as { status?: unknown } | null;
			return {
				agentName: binding?.name ?? input.agentName,
				maid,
				folder,
				mode: "update",
				ok: !obj || obj.status !== "error",
				raw,
			};
		}

		const now = this.now();
		const dateStr = input.date ?? formatLocalDate(now);
		const hhmm = formatLocalHhMm(now);
		const rawContent = input.content ?? "";
		const contentWithTime = /^\[\d{2}:\d{2}\]/.test(rawContent)
			? rawContent
			: `${hhmm}\n${rawContent}`;
		const tagStr = (input.tags ?? []).join(", ");

		const raw = await this.callHumanTool(
			row,
			"DailyNote",
			{
				command: "create",
				folder,
				maid,
				Date: dateStr,
				Content: contentWithTime,
				...(input.title ? { fileName: input.title } : {}),
				...(tagStr ? { Tag: tagStr } : {}),
			},
			DAILY_NOTE_TIMEOUT_MS,
		);
		const obj = raw as { status?: unknown } | null;
		return {
			agentName: binding?.name ?? input.agentName,
			maid,
			folder,
			mode: "create",
			ok: !obj || obj.status !== "error",
			raw,
		};
	}

	/** 读取目标 Agent 的 OneRing 近期跨端流水与摘要。 */
	async readOneRing(
		rawInput: unknown,
		_actor?: ActorContext,
	): Promise<VcpOneRingReadResult> {
		const input = parseVcpOneRingReadInput(rawInput);
		const row = await this.requireConnection();
		const binding = await this.findEnabledBindingByCandidates([input.agentName]);
		if (binding && !binding.oneRingEnabled) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.DISABLED,
				`「${binding.name}」已停用 OneRing 流水`,
				403,
			);
		}
		const target = binding?.maid || input.agentName;
		const limit = input.limit ?? binding?.oneRingReadLimit ?? 10;

		const raw = await this.callHumanTool(
			row,
			"OneRingBridge",
			{ command: "read", agentName: target, limit },
			10_000,
		);
		const parsed = unwrapToolPayload(raw) as Record<string, unknown> | null;
		const rawMessages = Array.isArray(parsed?.messages)
			? (parsed.messages as VcpOneRingReadResult["messages"])
			: [];
		const latestMessageId = rawMessages.reduce((maxId, msg) => {
			const id = Number(msg?.id);
			return Number.isSafeInteger(id) && id > maxId ? id : maxId;
		}, 0);
		const excludeLower = input.excludeSource?.trim().toLowerCase();
		const messages = rawMessages.filter((msg) => {
			if (input.sinceId !== undefined) {
				const id = Number(msg?.id);
				if (!Number.isSafeInteger(id) || id <= input.sinceId) {
					return false;
				}
			}
			if (excludeLower) {
				const src = String(msg?.frontendSource ?? "")
					.trim()
					.toLowerCase();
				if (src === excludeLower) {
					return false;
				}
			}
			return true;
		});
		const rawMemo = parsed?.memo as Record<string, unknown> | null | undefined;
		return {
			agentName: typeof parsed?.agentName === "string" ? parsed.agentName : target,
			memo:
				rawMemo && typeof rawMemo === "object"
					? {
							summary:
								typeof rawMemo.summary === "string" ? rawMemo.summary : "",
							generatedAt:
								typeof rawMemo.generatedAt === "string"
									? rawMemo.generatedAt
									: null,
							sourceMessageCount:
								typeof rawMemo.sourceMessageCount === "number"
									? rawMemo.sourceMessageCount
									: null,
						}
					: null,
			messageCount: messages.length,
			latestMessageId,
			messages,
		};
	}

	/** 向目标 Agent 的 OneRing 同步记录一条跨端摘要。 */
	async recordOneRing(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<VcpOneRingSyncResult> {
		const input = parseVcpOneRingSyncInput(rawInput);
		const row = await this.requireConnection();
		const binding = await this.findEnabledBindingByCandidates([input.agentName]);
		if (binding && !binding.oneRingEnabled) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.DISABLED,
				`「${binding.name}」已停用 OneRing 流水`,
				403,
			);
		}
		const target = binding?.maid || input.agentName;
		const frontendSource =
			input.frontendSource ||
			row.defaultFrontendSource ||
			VCP_BRIDGE_DEFAULT_FRONTEND_SOURCE;
		const senderName =
			input.senderName ||
			actor?.displayName ||
			row.defaultSenderName ||
			VCP_BRIDGE_DEFAULT_SENDER_NAME;

		const raw = await this.callHumanTool(
			row,
			"OneRingBridge",
			{
				command: "record",
				agentName: target,
				userText: input.userText ?? "",
				assistantText: input.assistantText ?? "",
				senderName,
				frontendSource,
				...(input.maxRecords !== undefined ? { maxRecords: input.maxRecords } : {}),
			},
			15_000,
		);
		const parsed = unwrapToolPayload(raw) as Record<string, unknown> | null;
		const inserted = Array.isArray(parsed?.inserted)
			? (parsed.inserted as Array<{ role?: unknown; id?: unknown }>)
					.filter(
						(item) =>
							typeof item?.role === "string" &&
							(typeof item?.id === "number" || typeof item?.id === "string"),
					)
					.map((item) => ({
						role: item.role as string,
						id: item.id as number | string,
					}))
			: undefined;
		return {
			agentName: target,
			frontendSource,
			insertedCount:
				typeof parsed?.insertedCount === "number" ? parsed.insertedCount : 0,
			...(inserted ? { inserted } : {}),
			raw: parsed ?? raw,
		};
	}

	/**
	 * ProjectForge `SubmitReport` 联动钩子：
	 * 若操作者命中开启 `autoSyncProjectForgeReport` 的 Agent 绑定，非阻塞回写 OneRing（绝不抛错阻塞主链路）。
	 */
	async onProjectForgeReportSubmitted(event: {
		clientId: string;
		clientName: string;
		actorName: string;
		projectId: string | null;
		params: Record<string, unknown>;
		result: unknown;
	}): Promise<boolean> {
		try {
			const row = (await this.prisma.vcpBridgeConnection.findUnique({
				where: { id: VCP_BRIDGE_CONNECTION_ID },
			})) as VcpBridgeConnectionRow | null;
			if (!row?.enabled || !row.humanToolTokenCiphertext) return false;

			const binding = await this.findEnabledBindingByCandidates([event.actorName]);
			if (!binding || !binding.oneRingEnabled || !binding.autoSyncProjectForgeReport) {
				return false;
			}

			const projectId =
				event.projectId ||
				(typeof event.params.projectId === "string"
					? event.params.projectId
					: "unknown");
			const status =
				typeof event.params.status === "string"
					? event.params.status
					: "submitted";
			const rawReport =
				typeof event.params.report === "string"
					? event.params.report
					: typeof event.params.summary === "string"
						? event.params.summary
						: "";
			const summaryLine = rawReport
				? clampText(rawReport.replace(/\s+/g, " "), 320)
				: "已通过 VCPDeck 提交工程验收报告";

			await this.recordOneRing({
				agentName: binding.name,
				userText: `在节点 ${event.clientName} (${event.clientId}) 为 V工程 ${projectId} 提交验收报告（状态：${status}）。`,
				assistantText: `[V工程 ${projectId} · ${event.clientName}] ${summaryLine}`,
				senderName: event.actorName,
				frontendSource: row.defaultFrontendSource || VCP_BRIDGE_DEFAULT_FRONTEND_SOURCE,
			});
			return true;
		} catch {
			return false;
		}
	}

	/**
	 * A2A Task 启动前置召回钩子：
	 * - 若目标 Agent 绑定配置了 `personaText`，注入 `<vcp_persona>` 角色人设；
	 * - 若同时开启 `autoSyncA2aTask` 且 VCPBridge 已启用，短超时内拼接 OneRing 近期流水与 Top-K 记忆片段。
	 */
	async buildA2aStartupContext(
		agentCandidates: Array<string | null | undefined>,
		queryText: string,
	): Promise<string | null> {
		try {
			const binding = await this.findEnabledBindingByCandidates(agentCandidates);
			if (!binding) return null;

			const info = toAgentBindingInfo(binding);
			const blocks: string[] = [];
			if (info.personaText) {
				blocks.push(
					`<vcp_persona agent="${info.name}">\n${clampText(info.personaText, 4000)}\n</vcp_persona>`,
				);
			}

			if (!binding.autoSyncA2aTask) {
				return blocks.length > 0 ? blocks.join("\n\n") : null;
			}

			const row = (await this.prisma.vcpBridgeConnection.findUnique({
				where: { id: VCP_BRIDGE_CONNECTION_ID },
			})) as VcpBridgeConnectionRow | null;
			if (!row?.enabled) {
				return blocks.length > 0 ? blocks.join("\n\n") : null;
			}

			const sections: string[] = [];

			const tasks: Promise<void>[] = [];
			if (info.oneRingEnabled && row.humanToolTokenCiphertext) {
				tasks.push(
					Promise.race([
						this.readOneRing({
							agentName: info.name,
							limit: Math.min(8, info.oneRingReadLimit),
						}).then((ring) => {
							const lines: string[] = [];
							if (ring.memo?.summary) {
								lines.push(`OneRing 摘要: ${clampText(ring.memo.summary, 600)}`);
							}
							for (const msg of ring.messages.slice(-5)) {
								const src = msg.frontendSource ? `[${msg.frontendSource}] ` : "";
								lines.push(
									`- ${src}${msg.senderName || msg.role}: ${clampText(msg.content, 240)}`,
								);
							}
							if (lines.length > 0) {
								sections.push(`### OneRing 近期跨端流水\n${lines.join("\n")}`);
							}
						}),
						new Promise<void>((resolve) =>
							setTimeout(resolve, A2A_CONTEXT_TIMEOUT_MS),
						),
					]).catch(() => undefined),
				);
			}

			const trimmedQuery = queryText.trim().slice(0, 400);
			if (
				trimmedQuery &&
				info.diaries.length > 0 &&
				row.memoryTokenCiphertext &&
				this.now().getTime() >= this.memoryCooldownUntil
			) {
				tasks.push(
					Promise.race([
						this.searchMemory({
							agentName: info.name,
							query: trimmedQuery,
							diaries: info.diaries,
							k: Math.min(3, info.defaultK),
						}).then((mem) => {
							const dataObj =
								mem.data && typeof mem.data === "object"
									? (mem.data as Record<string, unknown>)
									: null;
							const metaFormula =
								typeof dataObj?.metaFormula === "string"
									? dataObj.metaFormula.trim()
									: "";
							const serialized = clampText(JSON.stringify(mem.data), 1200);
							if (serialized && serialized !== "null") {
								sections.push(`### RiverMemo 相关记忆\n${serialized}`);
							}
							if (metaFormula) {
								sections.push(
									`### 元思考推理链 (metaFormula)\n${clampText(metaFormula, 800)}`,
								);
							}
						}),
						new Promise<void>((resolve) =>
							setTimeout(resolve, A2A_CONTEXT_TIMEOUT_MS),
						),
					]).catch(() => undefined),
				);
			}

			await Promise.allSettled(tasks);
			if (sections.length > 0) {
				blocks.push(
					clampText(
						`<vcp_context agent="${info.name}">\n${sections.join("\n\n")}\n</vcp_context>`,
						2800,
					),
				);
			}
			return blocks.length > 0 ? blocks.join("\n\n") : null;
		} catch {
			return null;
		}
	}

	/** 轻量检查 VCPBridge 是否已启用且配置了 HumanTool 凭据（供 MCP 网关同步前判定）。 */
	async isHumanToolReady(): Promise<boolean> {
		const row = (await this.prisma.vcpBridgeConnection.findUnique({
			where: { id: VCP_BRIDGE_CONNECTION_ID },
		})) as VcpBridgeConnectionRow | null;
		return Boolean(row?.enabled && row.humanToolTokenCiphertext);
	}

	private async requireHumanToolToken(
		row: VcpBridgeConnectionRow,
	): Promise<string> {
		const token = await this.decryptToken(
			row.humanToolTokenCiphertext,
			row.humanToolTokenKeyVersion,
		);
		if (!token) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.NOT_CONFIGURED,
				"HumanTool Bearer Token 尚未配置",
				400,
			);
		}
		return token;
	}

	/** 拉取并编译 VCPToolBox HumanTool V2 生态插件目录（支持 ETag 304 缓存与自动跳过专管插件）。 */
	async listHumanPlugins(
		options: { refresh?: boolean; includeDedicated?: boolean } = {},
	): Promise<VcpHumanPluginsListResult> {
		const nowMs = this.now().getTime();
		if (
			!options.refresh &&
			!options.includeDedicated &&
			this.humanPluginsCache &&
			nowMs - this.humanPluginsCache.fetchedAt < CATALOG_CACHE_TTL_MS
		) {
			return { ...this.humanPluginsCache.result, cached: true };
		}

		const row = await this.requireConnection();
		const token = await this.requireHumanToolToken(row);
		const endpoint = `${row.humanToolUrl.replace(/\/+$/, "")}/v1/human/catalog`;
		const headers: Record<string, string> = {
			Authorization: `Bearer ${token}`,
		};
		if (this.humanPluginsCache?.etag && !options.includeDedicated) {
			headers["If-None-Match"] = this.humanPluginsCache.etag;
		}

		const res = await this.fetchJson(
			row,
			endpoint,
			{ method: "GET", headers },
			15_000,
		);
		if (res.status === 304 && this.humanPluginsCache) {
			this.humanPluginsCache.fetchedAt = nowMs;
			return { ...this.humanPluginsCache.result, cached: true };
		}
		if (!res.ok || !res.data || typeof res.data !== "object") {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
				`拉取 VCPToolBox 插件目录失败（HTTP ${res.status}）`,
				502,
			);
		}

		const payload = res.data as Record<string, unknown>;
		const rawTools = Array.isArray(payload.tools) ? payload.tools : [];
		const commands: VcpHumanPluginCommandInfo[] = [];
		const byRawName = new Map<string, VcpHumanPluginCommandInfo>();
		let pluginCount = 0;

		for (const item of rawTools) {
			if (!item || typeof item !== "object") continue;
			const tool = item as Record<string, unknown>;
			const pluginName =
				typeof tool.name === "string" ? tool.name.trim() : "";
			if (!pluginName) continue;
			if (
				!options.includeDedicated &&
				DEDICATED_VCP_BRIDGE_PLUGINS.has(pluginName)
			) {
				continue;
			}
			const rawCmds = Array.isArray(tool.commands) ? tool.commands : [];
			if (rawCmds.length === 0) continue;

			pluginCount += 1;
			const displayName =
				typeof tool.displayName === "string" && tool.displayName.trim()
					? tool.displayName.trim()
					: pluginName;
			const category =
				typeof tool.category === "string" && tool.category.trim()
					? tool.category.trim()
					: "utility";
			const source =
				tool.source === "distributed" ? "distributed" : "local";
			const pluginShortDesc =
				typeof tool.shortDescription === "string"
					? tool.shortDescription.trim()
					: "";

			for (let idx = 0; idx < rawCmds.length; idx++) {
				const c = rawCmds[idx];
				if (!c || typeof c !== "object") continue;
				const cmd = c as Record<string, unknown>;
				const invRaw =
					cmd.invocation && typeof cmd.invocation === "object"
						? (cmd.invocation as Record<string, unknown>)
						: {};
				const injectCommand = Boolean(invRaw.injectCommand);
				const routeKey =
					injectCommand && typeof invRaw.routeKey === "string"
						? invRaw.routeKey.trim() || "command"
						: null;
				const routeValue =
					injectCommand && typeof invRaw.routeValue === "string"
						? invRaw.routeValue.trim() || null
						: null;
				const commandId =
					typeof cmd.id === "string" && cmd.id.trim()
						? cmd.id.trim()
						: routeValue || `cmd_${idx + 1}`;
				const label =
					typeof cmd.label === "string" && cmd.label.trim()
						? cmd.label.trim()
						: commandId;
				const cmdDesc =
					typeof cmd.shortDescription === "string"
						? cmd.shortDescription.trim()
						: "";
				const description =
					[displayName !== pluginName ? `${displayName} (${pluginName})` : pluginName, cmdDesc || pluginShortDesc]
						.filter(Boolean)
						.join(" · ");

				const rawName =
					rawCmds.length === 1 && !injectCommand
						? pluginName
						: `${pluginName}__${commandId}`;
				const schema =
					cmd.parametersSchema && typeof cmd.parametersSchema === "object"
						? (cmd.parametersSchema as Record<string, unknown>)
						: { type: "object", properties: {} };

				const info: VcpHumanPluginCommandInfo = {
					rawName,
					pluginName,
					displayName,
					commandId,
					label,
					category,
					source,
					description,
					invocation: {
						injectCommand,
						routeKey,
						routeValue,
					},
					hasExplicitMaid: Boolean(cmd.hasExplicitMaid),
					parametersSchema: schema,
				};
				if (!byRawName.has(rawName)) {
					byRawName.set(rawName, info);
					commands.push(info);
				}
			}
		}

		const result: VcpHumanPluginsListResult = {
			etag:
				typeof payload.etag === "string"
					? payload.etag
					: res.etag,
			generatedAt:
				typeof payload.generatedAt === "string"
					? payload.generatedAt
					: null,
			cached: false,
			pluginCount,
			commandCount: commands.length,
			commands,
		};
		if (!options.includeDedicated) {
			this.humanPluginsCache = {
				etag: result.etag,
				fetchedAt: nowMs,
				result,
				byRawName,
			};
		}
		return result;
	}

	/** 经 HumanTool V2 调用任意 VCP 生态插件，执行路由回填、maid 补齐、分级超时与多模态防爆清洗。 */
	async callHumanPlugin(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<VcpPluginCallResult> {
		const input = parseVcpPluginCallInput(rawInput);
		const row = await this.requireConnection();
		const token = await this.requireHumanToolToken(row);

		// 尽量命中路由索引（冷启动或缓存过期时懒加载一次）
		let route: VcpHumanPluginCommandInfo | undefined;
		if (input.rawName) {
			if (!this.humanPluginsCache) {
				await this.listHumanPlugins({ refresh: true }).catch(() => null);
			}
			route = this.humanPluginsCache?.byRawName.get(input.rawName);
		}
		const pluginName = route?.pluginName ?? input.pluginName ?? input.rawName!;
		const resolvedRawName = route?.rawName ?? input.rawName ?? pluginName;

		const finalArgs: Record<string, unknown> = { ...(input.arguments ?? {}) };
		if (
			route?.invocation.injectCommand &&
			route.invocation.routeKey &&
			route.invocation.routeValue !== null &&
			!(route.invocation.routeKey in finalArgs)
		) {
			finalArgs[route.invocation.routeKey] = route.invocation.routeValue;
		}

		// 若插件显式接受 maid 且调用方未传，尝试按 agentName 或 actorName 自动补齐
		if (
			route?.hasExplicitMaid &&
			(typeof finalArgs.maid !== "string" || !finalArgs.maid.trim())
		) {
			const candidate = input.agentName || actor?.displayName;
			if (candidate) {
				const binding = await this.findEnabledBindingByCandidates([candidate]);
				if (binding?.maid) {
					finalArgs.maid = binding.maid;
				} else if (input.agentName) {
					finalArgs.maid = input.agentName;
				}
			}
		}

		const timeoutMs =
			input.timeoutMs ??
			(route?.category === "media"
				? MEDIA_HUMAN_TOOL_TIMEOUT_MS
				: DEFAULT_HUMAN_TOOL_TIMEOUT_MS);

		const endpoint = `${row.humanToolUrl.replace(/\/+$/, "")}/v1/human/tool`;
		const res = await this.fetchJson(
			row,
			endpoint,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${token}`,
					"X-VCP-Envelope": "normalized",
				},
				body: JSON.stringify({ name: pluginName, arguments: finalArgs }),
			},
			timeoutMs,
		);

		if (res.status === 403) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
				`VCPToolBox HumanTool 拒绝执行 ${pluginName}（HTTP 403，请检查上游 allowlist 策略）`,
				403,
			);
		}
		if (!res.ok) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
				`调用 VCP 生态插件 ${pluginName} 失败（HTTP ${res.status}）`,
				502,
			);
		}

		const envelope =
			res.data && typeof res.data === "object"
				? (res.data as Record<string, unknown>)
				: null;
		const norm =
			envelope?.normalized && typeof envelope.normalized === "object"
				? (envelope.normalized as Record<string, unknown>)
				: null;

		const rawMedia = Array.isArray(norm?.media) ? norm.media : [];
		const media: VcpPluginMediaItem[] = [];
		let omittedInlineMediaCount = 0;

		for (const m of rawMedia) {
			if (!m || typeof m !== "object") continue;
			const item = m as Record<string, unknown>;
			const url = typeof item.url === "string" ? item.url.trim() : "";
			if (!url) continue;
			const type = typeof item.type === "string" ? item.type : "file";
			const mime = typeof item.mime === "string" ? item.mime : undefined;
			const alt = typeof item.alt === "string" ? item.alt : undefined;

			// 防上下文爆仓：拦截超过 4 KiB 的内联 base64 data URI
			if (/^data:/i.test(url) && url.length > MAX_INLINE_DATA_URI_CHARS) {
				omittedInlineMediaCount += 1;
				const approxKiB = Math.max(1, Math.round((url.length * 0.75) / 1024));
				media.push({
					type,
					url: `[inline ${mime || type} omitted, ~${approxKiB} KiB]`,
					...(mime ? { mime } : {}),
					...(alt ? { alt } : {}),
				});
				continue;
			}
			media.push({
				type,
				url,
				...(mime ? { mime } : {}),
				...(alt ? { alt } : {}),
			});
		}

		const ok = norm ? norm.ok !== false : true;
		const status: "succeeded" | "failed" | "rejected" =
			norm?.status === "failed" || norm?.status === "rejected"
				? norm.status
				: ok
					? "succeeded"
					: "failed";
		let text =
			typeof norm?.text === "string"
				? norm.text
				: typeof res.data === "string"
					? res.data
					: JSON.stringify(envelope?.raw ?? res.data, null, 2);
		// 若纯文本中夹带超大 base64 data URI，一并脱敏保护
		text = text.replace(
			/data:(?:image|audio|video)\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]{4096,}/gi,
			(match) => {
				omittedInlineMediaCount += 1;
				const approxKiB = Math.max(1, Math.round((match.length * 0.75) / 1024));
				return `[inline media omitted, ~${approxKiB} KiB]`;
			},
		);

		const metaObj =
			norm?.meta && typeof norm.meta === "object"
				? (norm.meta as Record<string, unknown>)
				: undefined;

		return {
			ok,
			status,
			rawName: resolvedRawName,
			pluginName,
			text,
			...(norm && "data" in norm ? { data: norm.data } : {}),
			media,
			omittedInlineMediaCount,
			...(metaObj
				? {
						meta: {
							tcrId: typeof metaObj.tcrId === "string" ? metaObj.tcrId : null,
							maid: typeof metaObj.maid === "string" ? metaObj.maid : null,
							timestamp:
								typeof metaObj.timestamp === "string"
									? metaObj.timestamp
									: null,
							errorCode:
								typeof metaObj.errorCode === "string"
									? metaObj.errorCode
									: null,
							errorMessage:
								typeof metaObj.errorMessage === "string"
									? metaObj.errorMessage
									: null,
						},
					}
				: {}),
		};
	}

	/** 拉取 VCPToolBox SkillBridge 只读技能索引（支持 ETag 304 缓存，上游 404 优雅识别）。 */
	async listSkills(
		options: { refresh?: boolean } = {},
	): Promise<VcpSkillsListResult> {
		const nowMs = this.now().getTime();
		if (
			!options.refresh &&
			this.skillsCatalogCache &&
			nowMs - this.skillsCatalogCache.fetchedAt < SKILLS_CACHE_TTL_MS
		) {
			return { ...this.skillsCatalogCache.result, cached: true };
		}

		const row = await this.requireConnection();
		const token = await this.requireHumanToolToken(row);
		const endpoint = `${row.humanToolUrl.replace(/\/+$/, "")}/v1/human/skills`;
		const headers: Record<string, string> = {
			Authorization: `Bearer ${token}`,
		};
		if (this.skillsCatalogCache?.etag) {
			headers["If-None-Match"] = this.skillsCatalogCache.etag;
		}

		const res = await this.fetchJson(
			row,
			endpoint,
			{ method: "GET", headers },
			10_000,
		);
		if (res.status === 304 && this.skillsCatalogCache) {
			this.skillsCatalogCache.fetchedAt = nowMs;
			return { ...this.skillsCatalogCache.result, cached: true };
		}
		if (res.status === 404) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.SKILLS_UNSUPPORTED,
				"上游 VCPToolBox 尚未启用 /v1/human/skills 接口，请更新上游 localHumanTool.js",
				501,
			);
		}
		if (!res.ok || !res.data || typeof res.data !== "object") {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
				`拉取 VCP Skills 目录失败（HTTP ${res.status}）`,
				502,
			);
		}

		const payload = res.data as Record<string, unknown>;
		const rawSkills = Array.isArray(payload.skills) ? payload.skills : [];
		const skills: VcpSkillSummary[] = [];
		for (const item of rawSkills) {
			if (!item || typeof item !== "object") continue;
			const s = item as Record<string, unknown>;
			if (typeof s.name !== "string" || !s.name.trim()) continue;
			skills.push({
				name: s.name.trim(),
				description:
					typeof s.description === "string" ? s.description.trim() : "",
				triggers: Array.isArray(s.triggers)
					? s.triggers.filter((t): t is string => typeof t === "string")
					: [],
				category:
					typeof s.category === "string" && s.category.trim()
						? s.category.trim()
						: "general",
				threshold:
					typeof s.threshold === "number" && Number.isFinite(s.threshold)
						? s.threshold
						: 0.35,
				hasScripts: Boolean(s.hasScripts),
				files: Array.isArray(s.files)
					? s.files.filter((f): f is string => typeof f === "string")
					: [],
			});
		}

		const result: VcpSkillsListResult = {
			version: typeof payload.version === "string" ? payload.version : "1.0",
			etag: typeof payload.etag === "string" ? payload.etag : res.etag,
			generatedAt:
				typeof payload.generatedAt === "string" ? payload.generatedAt : null,
			cached: false,
			skills,
		};
		this.skillsCatalogCache = {
			etag: result.etag,
			fetchedAt: nowMs,
			result,
		};
		return result;
	}

	/** 读取单个 VCP Skill 的完整 SKILL.md 与目录文件清单。 */
	async getSkill(rawName: unknown): Promise<VcpSkillDetail> {
		const name = parseVcpSkillName(rawName);
		const row = await this.requireConnection();
		const token = await this.requireHumanToolToken(row);
		const endpoint = `${row.humanToolUrl.replace(/\/+$/, "")}/v1/human/skills/${encodeURIComponent(name)}`;
		const res = await this.fetchJson(
			row,
			endpoint,
			{ method: "GET", headers: { Authorization: `Bearer ${token}` } },
			10_000,
		);
		if (res.status === 404) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.SKILL_NOT_FOUND,
				`未找到 VCP Skill：${name}`,
				404,
			);
		}
		if (!res.ok || !res.data || typeof res.data !== "object") {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
				`读取 VCP Skill ${name} 失败（HTTP ${res.status}）`,
				502,
			);
		}
		const s = res.data as Record<string, unknown>;
		return {
			name: typeof s.name === "string" ? s.name : name,
			description: typeof s.description === "string" ? s.description : "",
			triggers: Array.isArray(s.triggers)
				? s.triggers.filter((t): t is string => typeof t === "string")
				: [],
			category: typeof s.category === "string" ? s.category : "general",
			threshold: typeof s.threshold === "number" ? s.threshold : 0.35,
			hasScripts: Boolean(s.hasScripts),
			files: Array.isArray(s.files)
				? s.files.filter((f): f is string => typeof f === "string")
				: [],
			skillMd: typeof s.skillMd === "string" ? s.skillMd : "",
			body: typeof s.body === "string" ? s.body : "",
		};
	}

	/** 按需读取单个 VCP Skill 内的参考文档或模板文件（`references/`、`templates/` 等）。 */
	async readSkillFile(
		rawName: unknown,
		rawRelPath: unknown,
	): Promise<VcpSkillFileResult> {
		const name = parseVcpSkillName(rawName);
		const relPath = parseVcpSkillRelPath(rawRelPath);
		const row = await this.requireConnection();
		const token = await this.requireHumanToolToken(row);
		const endpoint = `${row.humanToolUrl.replace(/\/+$/, "")}/v1/human/skills/${encodeURIComponent(name)}/file?path=${encodeURIComponent(relPath)}`;
		const res = await this.fetchJson(
			row,
			endpoint,
			{ method: "GET", headers: { Authorization: `Bearer ${token}` } },
			10_000,
		);
		if (res.status === 404) {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.SKILL_NOT_FOUND,
				`未找到 VCP Skill 文件：${name}/${relPath}`,
				404,
			);
		}
		if (!res.ok || !res.data || typeof res.data !== "object") {
			throw vcpBridgeError(
				VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
				`读取 VCP Skill 文件 ${name}/${relPath} 失败（HTTP ${res.status}）`,
				res.status === 400 || res.status === 403 || res.status === 413
					? res.status
					: 502,
			);
		}
		const f = res.data as Record<string, unknown>;
		return {
			name: typeof f.name === "string" ? f.name : name,
			path: typeof f.path === "string" ? f.path : relPath,
			size: typeof f.size === "number" ? f.size : 0,
			content: typeof f.content === "string" ? f.content : "",
		};
	}
}
