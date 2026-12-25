import { Inject, Injectable, Optional } from "@nestjs/common";
import {
	DEFAULT_STUDIO_HORON_REMOTE_URL,
	DEFAULT_STUDIO_JEV_BASE_URL,
	DEFAULT_STUDIO_JEV_MODEL,
	parseStudioPluginConfigPullInput,
	parseStudioPluginConfigUpsertInput,
	STUDIO_CONFIG_ERROR_CODES,
	type ActorContext,
	type ProjectForgeLocalAuthSyncPayload,
	type StudioHoronBootPolicy,
	type StudioPluginConfigInfo,
	type StudioPluginConfigPullResponse,
	type StudioPluginRuntimeConfig,
} from "@vcpdeck/shared";
import { mcpCipherFromKey, type McpSecretCipher } from "../mcp/mcp-crypto.js";
import {
	createMcpRootKey,
	readMcpRootKey,
	resolveManagedRootKeyPath,
} from "../mcp/mcp-root-key.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { ProjectForgeLocalAuthService } from "../projectforge/projectforge-local-auth.service.js";

const CONFIG_ID = "default";
const KEY_FILE_ENV = "VCPDECK_STUDIO_CONFIG_KEY_FILE";

function studioConfigError(
	code: string,
	message: string,
	statusCode = 400,
): Error {
	return Object.assign(new Error(message), { code, statusCode });
}

function maskSecret(secret: string | null | undefined): string {
	const value = typeof secret === "string" ? secret.trim() : "";
	if (!value) return "";
	if (value.length <= 8) return "****";
	return `${value.slice(0, 4)}****${value.slice(-4)}`;
}

function parseAccentMap(rawJson: string): Record<string, string> {
	try {
		const parsed = JSON.parse(rawJson) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		const out: Record<string, string> = {};
		for (const [k, v] of Object.entries(parsed)) {
			if (typeof v === "string" && k.trim() && v.trim()) {
				out[k.trim()] = v.trim();
			}
		}
		return out;
	} catch {
		return {};
	}
}

function normalizeBootPolicy(raw: string | undefined): StudioHoronBootPolicy {
	if (
		raw === "skip-persona-tagged" ||
		raw === "circuit-only" ||
		raw === "full"
	) {
		return raw;
	}
	return "skip-persona-tagged";
}

function assertOperatorReadable(actor?: ActorContext): void {
	if (!actor || actor.source === "mcp-oauth") {
		throw studioConfigError(
			STUDIO_CONFIG_ERROR_CODES.FORBIDDEN,
			"当前会话无权读取插件运行配置",
			403,
		);
	}
}

function assertAdminWritable(actor?: ActorContext): void {
	if (!actor || !actor.isAdmin || actor.source === "mcp-oauth") {
		throw studioConfigError(
			STUDIO_CONFIG_ERROR_CODES.FORBIDDEN,
			"仅管理员可修改全局插件配置中心",
			403,
		);
	}
}

/**
 * 跨宿主 Agent Studio 插件统一配置中心服务（ADR-0087）。
 *
 * - 集中托管默认角色/用户名、Horon Remote/Boot/Jev 凭据与 MCP/ProjectForge 默认开关；
 * - 敏感密钥使用独立 AES-256-GCM 根密钥加密落库，管理界面仅返回脱敏状态；
 * - 端侧插件/CLI 仅凭 `Server URL + CLI Token` 经 `pullConfig` 自动获取运行期配置及集群 PF Token 兜底。
 */
@Injectable()
export class StudioConfigService {
	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Optional()
		@Inject(ProjectForgeLocalAuthService)
		private readonly pfLocalAuth?: ProjectForgeLocalAuthService,
		@Optional()
		private readonly env: NodeJS.ProcessEnv = process.env,
		@Optional()
		private readonly cwd: string = process.cwd(),
	) {}

	private async resolveCipher(
		createIfMissing: boolean,
		hasEncryptedRow: boolean,
	): Promise<McpSecretCipher | null> {
		const keyPath = resolveManagedRootKeyPath(
			{
				subdir: "studio-config",
				envVar: KEY_FILE_ENV,
				errorCode: STUDIO_CONFIG_ERROR_CODES.KEY_UNAVAILABLE,
			},
			this.env,
			this.cwd,
		);
		const existing = await readMcpRootKey(keyPath).catch(() => {
			throw studioConfigError(
				STUDIO_CONFIG_ERROR_CODES.KEY_UNAVAILABLE,
				"插件配置中心根密钥不可用",
				503,
			);
		});
		if (existing) return mcpCipherFromKey(existing);
		if (hasEncryptedRow) {
			throw studioConfigError(
				STUDIO_CONFIG_ERROR_CODES.KEY_UNAVAILABLE,
				"存在已加密的插件配置密钥但根密钥缺失，已拒绝操作",
				503,
			);
		}
		if (!createIfMissing) return null;
		const created = await createMcpRootKey(keyPath, {
			errorCode: STUDIO_CONFIG_ERROR_CODES.KEY_UNAVAILABLE,
		});
		return mcpCipherFromKey(created);
	}

	private async getPfAuthSummary(): Promise<{
		ready: boolean;
		masked: string;
	}> {
		if (!this.pfLocalAuth) return { ready: false, masked: "" };
		try {
			const info = await this.pfLocalAuth.getAuthInfo({ reveal: false });
			return {
				ready: Boolean(info.configured),
				masked: info.tokenPreview || "",
			};
		} catch {
			return { ready: false, masked: "" };
		}
	}

	/** 返回驾驶台展示用脱敏配置视图（绝不返回明文密钥）。 */
	async getConfig(actor?: ActorContext): Promise<StudioPluginConfigInfo> {
		assertOperatorReadable(actor);
		const [row, pfSummary] = await Promise.all([
			this.prisma.studioPluginConfig.findUnique({ where: { id: CONFIG_ID } }),
			this.getPfAuthSummary(),
		]);

		if (!row) {
			return {
				id: CONFIG_ID,
				configVersion: 0,
				defaultActiveAgent: "",
				defaultUserName: "User",
				accentByAgent: {},
				horonEnabled: true,
				horonRemoteUrl: DEFAULT_STUDIO_HORON_REMOTE_URL,
				hasHoronRemoteKey: false,
				horonRemoteKeyMasked: "",
				horonBootPolicy: "skip-persona-tagged",
				jevBaseUrl: DEFAULT_STUDIO_JEV_BASE_URL,
				hasJevApiKey: false,
				jevApiKeyMasked: "",
				jevModel: DEFAULT_STUDIO_JEV_MODEL,
				mcpGatewayEnabled: true,
				mcpGatewayProfile: "default",
				pfLocalEnabled: true,
				pfLocalAuthReady: pfSummary.ready,
				pfLocalTokenMasked: pfSummary.masked,
				updatedBy: null,
				updatedAt: new Date(0).toISOString(),
			};
		}

		const hasCipher = Boolean(row.horonRemoteKeyCipher || row.jevApiKeyCipher);
		const cipher = hasCipher
			? await this.resolveCipher(false, hasCipher)
			: null;
		const horonPlain =
			row.horonRemoteKeyCipher && row.horonRemoteKeyVersion && cipher
				? cipher.decrypt(row.horonRemoteKeyCipher, row.horonRemoteKeyVersion)
				: "";
		const jevPlain =
			row.jevApiKeyCipher && row.jevApiKeyVersion && cipher
				? cipher.decrypt(row.jevApiKeyCipher, row.jevApiKeyVersion)
				: "";

		return {
			id: row.id,
			configVersion: row.configVersion,
			defaultActiveAgent: row.defaultActiveAgent,
			defaultUserName: row.defaultUserName,
			accentByAgent: parseAccentMap(row.accentByAgentJson),
			horonEnabled: row.horonEnabled,
			horonRemoteUrl: row.horonRemoteUrl,
			hasHoronRemoteKey: Boolean(horonPlain),
			horonRemoteKeyMasked: maskSecret(horonPlain),
			horonBootPolicy: normalizeBootPolicy(row.horonBootPolicy),
			jevBaseUrl: row.jevBaseUrl,
			hasJevApiKey: Boolean(jevPlain),
			jevApiKeyMasked: maskSecret(jevPlain),
			jevModel: row.jevModel,
			mcpGatewayEnabled: row.mcpGatewayEnabled,
			mcpGatewayProfile: row.mcpGatewayProfile,
			pfLocalEnabled: row.pfLocalEnabled,
			pfLocalAuthReady: pfSummary.ready,
			pfLocalTokenMasked: pfSummary.masked,
			updatedBy: row.updatedBy,
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	/** 管理员更新全局插件配置并递增版本号。 */
	async updateConfig(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<StudioPluginConfigInfo> {
		assertAdminWritable(actor);
		const input = parseStudioPluginConfigUpsertInput(rawInput);

		const existing = await this.prisma.studioPluginConfig.findUnique({
			where: { id: CONFIG_ID },
		});
		const needsCipher = Boolean(
			input.horonRemoteKey ||
				input.jevApiKey ||
				existing?.horonRemoteKeyCipher ||
				existing?.jevApiKeyCipher,
		);
		const cipher = needsCipher
			? await this.resolveCipher(
					Boolean(input.horonRemoteKey || input.jevApiKey),
					Boolean(existing?.horonRemoteKeyCipher || existing?.jevApiKeyCipher),
				)
			: null;

		let nextHoronCipher = existing?.horonRemoteKeyCipher ?? null;
		let nextHoronKeyVer = existing?.horonRemoteKeyVersion ?? null;
		if (input.clearHoronRemoteKey) {
			nextHoronCipher = null;
			nextHoronKeyVer = null;
		} else if (input.horonRemoteKey && cipher) {
			const enc = cipher.encrypt(input.horonRemoteKey);
			nextHoronCipher = enc.ciphertext;
			nextHoronKeyVer = enc.keyVersion;
		}

		let nextJevCipher = existing?.jevApiKeyCipher ?? null;
		let nextJevKeyVer = existing?.jevApiKeyVersion ?? null;
		if (input.clearJevApiKey) {
			nextJevCipher = null;
			nextJevKeyVer = null;
		} else if (input.jevApiKey && cipher) {
			const enc = cipher.encrypt(input.jevApiKey);
			nextJevCipher = enc.ciphertext;
			nextJevKeyVer = enc.keyVersion;
		}

		const nextVersion = existing ? existing.configVersion + 1 : 1;
		const actorName =
			(actor?.displayName || "operator").trim().slice(0, 100) || "operator";

		const commonData = {
			defaultActiveAgent:
				input.defaultActiveAgent ?? existing?.defaultActiveAgent ?? "",
			defaultUserName:
				input.defaultUserName ?? existing?.defaultUserName ?? "User",
			accentByAgentJson:
				input.accentByAgent !== undefined
					? JSON.stringify(input.accentByAgent)
					: (existing?.accentByAgentJson ?? "{}"),
			horonEnabled: input.horonEnabled ?? existing?.horonEnabled ?? true,
			horonRemoteUrl:
				input.horonRemoteUrl ??
				existing?.horonRemoteUrl ??
				DEFAULT_STUDIO_HORON_REMOTE_URL,
			horonRemoteKeyCipher: nextHoronCipher,
			horonRemoteKeyVersion: nextHoronKeyVer,
			horonBootPolicy:
				input.horonBootPolicy ??
				existing?.horonBootPolicy ??
				"skip-persona-tagged",
			jevBaseUrl:
				input.jevBaseUrl ?? existing?.jevBaseUrl ?? DEFAULT_STUDIO_JEV_BASE_URL,
			jevApiKeyCipher: nextJevCipher,
			jevApiKeyVersion: nextJevKeyVer,
			jevModel: input.jevModel ?? existing?.jevModel ?? DEFAULT_STUDIO_JEV_MODEL,
			mcpGatewayEnabled:
				input.mcpGatewayEnabled ?? existing?.mcpGatewayEnabled ?? true,
			mcpGatewayProfile:
				input.mcpGatewayProfile ?? existing?.mcpGatewayProfile ?? "default",
			pfLocalEnabled: input.pfLocalEnabled ?? existing?.pfLocalEnabled ?? true,
			updatedBy: actorName,
		};

		await this.prisma.studioPluginConfig.upsert({
			where: { id: CONFIG_ID },
			create: {
				id: CONFIG_ID,
				configVersion: 1,
				...commonData,
			},
			update: {
				configVersion: nextVersion,
				...commonData,
			},
		});

		return this.getConfig(actor);
	}

	/** 供已认证端侧插件/CLI 拉取完整运行期配置与 PF Token 兜底。 */
	async pullConfig(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<StudioPluginConfigPullResponse> {
		assertOperatorReadable(actor);
		const input = parseStudioPluginConfigPullInput(rawInput);

		const row = await this.prisma.studioPluginConfig.findUnique({
			where: { id: CONFIG_ID },
		});
		const currentVersion = row?.configVersion ?? 0;

		if (
			input.knownVersion !== undefined &&
			input.knownVersion === currentVersion &&
			currentVersion > 0
		) {
			return {
				upToDate: true,
				configVersion: currentVersion,
				config: null,
			};
		}

		const hasCipher = Boolean(
			row?.horonRemoteKeyCipher || row?.jevApiKeyCipher,
		);
		const cipher = hasCipher
			? await this.resolveCipher(false, hasCipher)
			: null;
		const horonRemoteKey =
			row?.horonRemoteKeyCipher && row.horonRemoteKeyVersion && cipher
				? cipher.decrypt(row.horonRemoteKeyCipher, row.horonRemoteKeyVersion)
				: "";
		const jevApiKey =
			row?.jevApiKeyCipher && row.jevApiKeyVersion && cipher
				? cipher.decrypt(row.jevApiKeyCipher, row.jevApiKeyVersion)
				: "";

		let pfLocalAuth: ProjectForgeLocalAuthSyncPayload | null = null;
		if (input.includePfLocalToken !== false && this.pfLocalAuth) {
			try {
				pfLocalAuth = await this.pfLocalAuth.buildSyncPayload();
			} catch {
				pfLocalAuth = null;
			}
		}

		const runtimeConfig: StudioPluginRuntimeConfig = {
			configVersion: currentVersion,
			defaultActiveAgent: row?.defaultActiveAgent ?? "",
			defaultUserName: row?.defaultUserName ?? "User",
			accentByAgent: row ? parseAccentMap(row.accentByAgentJson) : {},
			horonEnabled: row?.horonEnabled ?? true,
			horonRemoteUrl: row?.horonRemoteUrl ?? DEFAULT_STUDIO_HORON_REMOTE_URL,
			horonRemoteKey,
			horonBootPolicy: normalizeBootPolicy(row?.horonBootPolicy),
			jevBaseUrl: row?.jevBaseUrl ?? DEFAULT_STUDIO_JEV_BASE_URL,
			jevApiKey,
			jevModel: row?.jevModel ?? DEFAULT_STUDIO_JEV_MODEL,
			mcpGatewayEnabled: row?.mcpGatewayEnabled ?? true,
			mcpGatewayProfile: row?.mcpGatewayProfile ?? "default",
			pfLocalEnabled: row?.pfLocalEnabled ?? true,
			pfLocalAuth,
			updatedAt: (row?.updatedAt ?? new Date(0)).toISOString(),
		};

		return {
			upToDate: false,
			configVersion: currentVersion,
			config: runtimeConfig,
		};
	}
}
