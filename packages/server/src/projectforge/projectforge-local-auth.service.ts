import { randomBytes } from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
	PROJECTFORGE_ERROR_CODES,
	type ProjectForgeLocalAuthInfo,
	type ProjectForgeLocalAuthSyncPayload,
	validateProjectForgeLocalToken,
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

const CONFIG_ID = "default";
const KEY_FILE_ENV = "VCPDECK_PF_LOCAL_KEY_FILE";

function pfLocalAuthError(
	code: string,
	message: string,
	statusCode = 400,
): Error {
	return Object.assign(new Error(message), { code, statusCode });
}

function generateClusterToken(): string {
	return `vcp_pf_${randomBytes(24).toString("base64url")}`;
}

function maskToken(token: string): string {
	if (token.length <= 12) return "****";
	return `${token.slice(0, 10)}...${token.slice(-4)}`;
}

/**
 * 分布式 ProjectForge 本机直连全集群统一认证凭证管理（ADR-0085）。
 *
 * - 单例落盘于 `ProjectForgeLocalAuthConfig`（AES-256-GCM 加密）；
 * - 首次有 Client 注册或首次查询时自动初始化一份高熵随机 Token；
 * - 支持查看、自定义设置与轮换，并通过 `ClientGateway` 广播同步给所有在线 Client。
 */
@Injectable()
export class ProjectForgeLocalAuthService {
	private broadcaster:
		| ((payload: ProjectForgeLocalAuthSyncPayload) => number)
		| null = null;
	private initInFlight: Promise<ProjectForgeLocalAuthSyncPayload> | null = null;

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Optional()
		private readonly env: NodeJS.ProcessEnv = process.env,
		@Optional()
		private readonly cwd: string = process.cwd(),
	) {}

	/** 由 `ClientGateway.afterInit` 绑定全集群广播发送器，返回收到推送的在线 socket 数。 */
	bindBroadcaster(
		broadcaster: (payload: ProjectForgeLocalAuthSyncPayload) => number,
	): void {
		this.broadcaster = broadcaster;
	}

	private async requireCipher(): Promise<McpSecretCipher> {
		const keyPath = resolveManagedRootKeyPath(
			{
				subdir: "projectforge",
				envVar: KEY_FILE_ENV,
				errorCode: PROJECTFORGE_ERROR_CODES.COMMAND_FAILED,
			},
			this.env,
			this.cwd,
		);
		const existing = await readMcpRootKey(keyPath).catch(() => {
			throw pfLocalAuthError(
				PROJECTFORGE_ERROR_CODES.COMMAND_FAILED,
				"ProjectForge 凭证根密钥不可用",
				503,
			);
		});
		if (existing) return mcpCipherFromKey(existing);

		const existingRow = await this.prisma.projectForgeLocalAuthConfig.findUnique({
			where: { id: CONFIG_ID },
			select: { id: true },
		});
		if (existingRow) {
			throw pfLocalAuthError(
				PROJECTFORGE_ERROR_CODES.COMMAND_FAILED,
				"存在已加密的 ProjectForge 本机凭证但根密钥缺失，已拒绝操作",
				503,
			);
		}
		const created = await createMcpRootKey(keyPath, {
			errorCode: PROJECTFORGE_ERROR_CODES.COMMAND_FAILED,
		});
		return mcpCipherFromKey(created);
	}

	private async ensureOrCreate(): Promise<{
		version: number;
		token: string;
		updatedAt: Date;
		updatedBy: string | null;
	}> {
		const row = await this.prisma.projectForgeLocalAuthConfig.findUnique({
			where: { id: CONFIG_ID },
		});
		const cipher = await this.requireCipher();
		if (row) {
			const token = cipher.decrypt(row.tokenCiphertext, row.tokenKeyVersion);
			return {
				version: row.tokenVersion,
				token,
				updatedAt: row.updatedAt,
				updatedBy: row.updatedBy,
			};
		}

		const token = generateClusterToken();
		const enc = cipher.encrypt(token);
		const created = await this.prisma.projectForgeLocalAuthConfig.create({
			data: {
				id: CONFIG_ID,
				tokenCiphertext: enc.ciphertext,
				tokenKeyVersion: enc.keyVersion,
				tokenVersion: 1,
				updatedBy: "system",
			},
		});
		return {
			version: created.tokenVersion,
			token,
			updatedAt: created.updatedAt,
			updatedBy: created.updatedBy,
		};
	}

	/** 供 Client 注册时获取同步载荷；并发调用共享同一初始化承诺。 */
	async buildSyncPayload(): Promise<ProjectForgeLocalAuthSyncPayload> {
		if (!this.initInFlight) {
			this.initInFlight = this.ensureOrCreate()
				.then((record) => ({
					version: record.version,
					token: record.token,
					updatedAt: record.updatedAt.toISOString(),
				}))
				.finally(() => {
					this.initInFlight = null;
				});
		}
		return this.initInFlight;
	}

	/** 查询集群本机直连凭证状态；仅当 `reveal=true` 时返回明文 Token。 */
	async getAuthInfo(
		options: { reveal?: boolean } = {},
	): Promise<ProjectForgeLocalAuthInfo> {
		const record = await this.ensureOrCreate();
		return {
			configured: true,
			version: record.version,
			tokenPreview: maskToken(record.token),
			...(options.reveal ? { token: record.token } : {}),
			updatedAt: record.updatedAt.toISOString(),
			updatedBy: record.updatedBy,
		};
	}

	/** 设置自定义统一 Token，并立即广播给全部在线 Client。 */
	async setCustomToken(
		rawToken: string,
		actorName = "operator",
	): Promise<ProjectForgeLocalAuthInfo> {
		const token = validateProjectForgeLocalToken(rawToken);
		return this.saveAndBroadcast(token, actorName);
	}

	/** 轮换统一 Token，并立即广播给全部在线 Client。 */
	async rotateToken(actorName = "operator"): Promise<ProjectForgeLocalAuthInfo> {
		const token = generateClusterToken();
		return this.saveAndBroadcast(token, actorName);
	}

	private async saveAndBroadcast(
		token: string,
		actorName: string,
	): Promise<ProjectForgeLocalAuthInfo> {
		const cipher = await this.requireCipher();
		const enc = cipher.encrypt(token);
		const safeActor = actorName.trim().slice(0, 100) || "operator";

		const existing = await this.prisma.projectForgeLocalAuthConfig.findUnique({
			where: { id: CONFIG_ID },
			select: { tokenVersion: true },
		});
		const nextVersion = existing ? existing.tokenVersion + 1 : 1;

		const saved = await this.prisma.projectForgeLocalAuthConfig.upsert({
			where: { id: CONFIG_ID },
			create: {
				id: CONFIG_ID,
				tokenCiphertext: enc.ciphertext,
				tokenKeyVersion: enc.keyVersion,
				tokenVersion: 1,
				updatedBy: safeActor,
			},
			update: {
				tokenCiphertext: enc.ciphertext,
				tokenKeyVersion: enc.keyVersion,
				tokenVersion: nextVersion,
				updatedBy: safeActor,
			},
		});

		const syncPayload: ProjectForgeLocalAuthSyncPayload = {
			version: saved.tokenVersion,
			token,
			updatedAt: saved.updatedAt.toISOString(),
		};
		const connectedSyncedClients = this.broadcaster
			? this.broadcaster(syncPayload)
			: 0;

		return {
			configured: true,
			version: saved.tokenVersion,
			tokenPreview: maskToken(token),
			token,
			updatedAt: saved.updatedAt.toISOString(),
			updatedBy: saved.updatedBy,
			connectedSyncedClients,
		};
	}
}
