import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Inject, Injectable } from "@nestjs/common";
import {
	ReleaseStatus,
	VERSION,
	getClientInstallationCompliance,
	isReleaseArchiveAvailable,
	parseLauncherVersion,
	type ActorContext,
	type ClientInstallationComplianceReason,
	type ClientInfo,
	type ClientLauncherInventoryEntry,
	type ReleaseArchiveAvailableInfo,
	type ReleaseInfo,
	type ReleasePlatform,
	type RuntimePlatform,
} from "@vcpdeck/shared";
import { ClientService } from "../client/client.service.js";
import { clientPsk } from "../client/client-psk.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { ReleaseService } from "../release/release.service.js";

const CONFIG_ID = "default";

const ClientInstallerErrorCode = {
	DISABLED: "CLIENT_INSTALLER_DISABLED",
	RELEASE_NOT_READY: "CLIENT_INSTALLER_RELEASE_NOT_READY",
	ARCHIVE_MISSING: "CLIENT_INSTALLER_ARCHIVE_MISSING",
	ASSET_MISSING: "CLIENT_INSTALLER_ASSET_MISSING",
	PSK_INVALID: "CLIENT_INSTALLER_PSK_INVALID",
} as const;
/** ADR-0065：三平台均在此入口暴露；musl 复用同一配置/预检通道，但安装与低层脚本独立。 */
type ClientInstallerPlatform = RuntimePlatform;
export interface ClientInstallerConfigInfo {
	enabled: boolean;
	updatedAt: string | null;
	updatedByName: string | null;
	updatedVia: string | null;
	serverVersion: string;
	serverLauncherVersion?: string | null;
	releaseReady: boolean;
	platforms: Record<ClientInstallerPlatform, { available: boolean; reasonCode?: string }>;
	/** 系统级部署迁移汇总（ADR-0027）：全部 Client（含离线）按最后有效摘要判定，独立于业务版本 */
	migration: {
		compliantCount: number;
		needsUpgradeCount: number;
		clients: Array<{
			clientId: string;
			name: string;
			os: string;
			online: boolean;
			reason: ClientInstallationComplianceReason;
		}>;
	};
	/** 全部已注册节点（含离线）的 Launcher 版本与在线状态清单 */
	launchers?: ClientLauncherInventoryEntry[];
}

/** 读取 Server 本机 Launcher 注入的版本号；缺失或格式非法返回 null。 */
function readServerLauncherVersion(
	env: NodeJS.ProcessEnv = process.env,
): string | null {
	const raw = env.VCPDECK_LAUNCHER_VERSION;
	if (!raw) return null;
	try {
		return parseLauncherVersion(raw);
	} catch {
		return null;
	}
}

/** 汇总全部节点（含离线）的持久化 Launcher 版本，供发版页运维盘点。 */
function buildLauncherInventory(
	clients: ClientInfo[],
): ClientLauncherInventoryEntry[] {
	return [...clients]
		.map((client) => ({
			clientId: client.clientId,
			name: client.name,
			os: client.os,
			online: client.online,
			clientVersion: client.clientVersion,
			launcherVersion: client.launcherVersion ?? null,
			launcherFeatures: client.launcherFeatures ?? [],
			lastHeartbeatAt: client.lastHeartbeatAt,
		}))
		.sort(
			(a, b) =>
				Number(b.online) - Number(a.online) || a.name.localeCompare(b.name),
		);
}

/** 由最后有效注册摘要计算迁移汇总；只暴露稳定原因，不泄漏 capability 原文。 */
function buildMigrationSummary(clients: ClientInfo[]) {
	const needsUpgrade: ClientInstallerConfigInfo["migration"]["clients"] = [];
	let compliantCount = 0;
	for (const client of clients) {
		const compliance = getClientInstallationCompliance(client);
		if (compliance.compliant) {
			compliantCount += 1;
			continue;
		}
		needsUpgrade.push({
			clientId: client.clientId,
			name: client.name,
			os: client.os,
			online: client.online,
			reason: compliance.reason ?? "installation-unreported",
		});
	}
	needsUpgrade.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
	return { compliantCount, needsUpgradeCount: needsUpgrade.length, clients: needsUpgrade };
}
export interface ClientInstallerPreflight {
	serverVersion: string;
	releaseVersion: string;
	platform: ClientInstallerPlatform;
	archiveSize: number;
	installerUrl: string;
	installerSha256: string;
	lowLevelInstallerUrl: string;
	lowLevelInstallerSha256: string;
	nodeConstraint: string;
	nodeMirrors: string[];
	npmRegistries: string[];
	/** 仅 musl：引导脚本会以 root 执行的辅助资产及其 SHA-256。 */
	procdAssets?: Array<{ name: string; sha256: string }>;
}
export interface ClientInstallerBootstrap {
	serverVersion: string;
	releaseVersion: string;
	platform: ClientInstallerPlatform;
	archiveUrl: string;
	archiveSha256: string;
	archiveSize: number;
	psk: string;
	verificationTimeoutMs: number;
}

const INSTALLER_ASSETS = [
	"install-client-bootstrap.sh",
	"install-client-bootstrap.ps1",
	"install-client.cjs",
	"install-client-linux.cjs",
	"install.cjs",
	"client-procd-layout.cjs",
	"client-procd-lifecycle.cjs",
	"procd-archive.cjs",
	"vcpdeck-client.procd",
	"install-client-procd.cjs",
	"uninstall-client-procd.cjs",
	"upgrade-launcher-procd.cjs",
	"install-client-procd-bootstrap.sh",
	"musl-inputs.lock.json",
	"uninstall-client-bootstrap.sh",
	"uninstall-client-bootstrap.ps1",
	"uninstall-client.cjs",
	"uninstall-client-linux.cjs",
] as const;

/** musl 引导脚本会下载并执行的辅助资产；逐个随 preflight 下发 SHA-256（ADR-0065）。 */
const PROCD_HELPER_ASSETS = [
	"client-procd-layout.cjs",
	"client-procd-lifecycle.cjs",
	"procd-archive.cjs",
	"vcpdeck-client.procd",
] as const satisfies readonly (typeof INSTALLER_ASSETS)[number][];

/** 按平台选择安装器资产：linux-x64 走 A2 systemd 安装器，win-x64 走 SYSTEM 开机任务安装器（ADR-0027），linux-x64-musl 走 iStoreOS procd 安装器（ADR-0065）。 */
function installerAssetName(platform: ClientInstallerPlatform): string {
	if (platform === "linux-x64-musl") return "install-client-procd-bootstrap.sh";
	return platform === "linux-x64" ? "install-client-linux.cjs" : "install-client.cjs";
}

/** Client 安装领域错误。 */
export class ClientInstallerError extends Error {
	constructor(
		readonly code: string,
		message: string,
		readonly statusCode: number,
	) {
		super(message);
	}
}

/** 管理一键安装开关、目标 Release、安装资产与 Client 验收。 */
@Injectable()
export class ClientInstallerService {
	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(ReleaseService) private readonly releases: ReleaseService,
		@Inject(ClientService) private readonly clients: ClientService,
	) {}

	async getConfig(): Promise<ClientInstallerConfigInfo> {
		const [config, release, allClients] = await Promise.all([
			this.ensureConfig(),
			this.releases.findByVersion(VERSION),
			this.clients.listAll(),
		]);
		const releaseReady = release?.status === ReleaseStatus.DONE;
		const hasUniversal = isReleaseArchiveAvailable(release?.archives.universal);
		return {
			enabled: config.enabled,
			updatedAt: config.updatedAt?.toISOString() ?? null,
			updatedByName: config.updatedByName,
			updatedVia: config.updatedVia,
			serverVersion: VERSION,
			serverLauncherVersion: readServerLauncherVersion(),
			releaseReady,
			platforms: {
				"win-x64": this.platformStatus(
					releaseReady,
					hasUniversal || isReleaseArchiveAvailable(release?.archives["win-x64"]),
				),
				"linux-x64": this.platformStatus(
					releaseReady,
					hasUniversal || isReleaseArchiveAvailable(release?.archives["linux-x64"]),
				),
				"linux-x64-musl": this.platformStatus(
					releaseReady && this.muslInstallerReady(),
					hasUniversal || isReleaseArchiveAvailable(release?.archives["linux-x64-musl"]),
				),
			},
			migration: buildMigrationSummary(allClients),
			launchers: buildLauncherInventory(allClients),
		};
	}

	async updateConfig(enabled: boolean, actor: ActorContext): Promise<ClientInstallerConfigInfo> {
		await this.ensureConfig();
		await this.prisma.$executeRawUnsafe(
			`UPDATE ClientInstallerConfig
			 SET enabled = ?, updatedByIdentityId = ?, updatedByName = ?, updatedVia = ?, updatedAt = CURRENT_TIMESTAMP
			 WHERE id = ?`,
			enabled ? 1 : 0,
			actor.identityId,
			actor.displayName,
			actor.source,
			CONFIG_ID,
		);
		return this.getConfig();
	}

	async preflight(platform: ClientInstallerPlatform): Promise<ClientInstallerPreflight> {
		const release = await this.requireReadyRelease(platform);
		const { archive } = this.selectInstallerArchive(release, platform);
		const installerName = installerAssetName(platform);
		const installer = this.readAsset(
			installerName as (typeof INSTALLER_ASSETS)[number],
		);
		const lowLevelName =
			platform === "linux-x64-musl" ? "install-client-procd.cjs" : "install.cjs";
		const lowLevelInstaller = this.readAsset(lowLevelName);
		return {
			serverVersion: VERSION,
			releaseVersion: release.version,
			platform,
			archiveSize: archive.size,
			installerUrl: `/api/client-installer/assets/${installerName}`,
			installerSha256: sha256(installer),
			lowLevelInstallerUrl: `/api/client-installer/assets/${lowLevelName}`,
			lowLevelInstallerSha256: sha256(lowLevelInstaller),
			...(platform === "linux-x64-musl"
				? {
						procdAssets: PROCD_HELPER_ASSETS.map((name) => ({
							name,
							sha256: sha256(this.readAsset(name)),
						})),
					}
				: {}),
			// iStoreOS 系统 Node 20 只用于运行无新语法的安装器；业务与稳定 Launcher 仍用私有 Node 24。
			nodeConstraint: platform === "linux-x64-musl" ? ">=20" : ">=24",
			nodeMirrors: ["https://npmmirror.com/mirrors/node", "https://nodejs.org/dist"],
			npmRegistries: ["https://registry.npmmirror.com", "https://registry.npmjs.org"],
		};
	}

	async bootstrap(platform: ClientInstallerPlatform): Promise<ClientInstallerBootstrap> {
		const release = await this.requireReadyRelease(platform);
		const { archivePlatform, archive } = this.selectInstallerArchive(release, platform);
		return {
			serverVersion: VERSION,
			releaseVersion: release.version,
			platform,
			archiveUrl: `/api/releases/${encodeURIComponent(release.version)}/file?platform=${archivePlatform}`,
			archiveSha256: archive.sha256,
			archiveSize: archive.size,
			psk: clientPsk(),
			verificationTimeoutMs: 120_000,
		};
	}

	readAsset(name: (typeof INSTALLER_ASSETS)[number]): Buffer {
		const root = installerAssetsDir();
		const path = resolve(root, name);
		if (!path.startsWith(`${resolve(root)}${process.platform === "win32" ? "\\" : "/"}`) || !existsSync(path)) {
			throw new ClientInstallerError(
				ClientInstallerErrorCode.ASSET_MISSING,
				`安装资产 ${name} 不存在`,
				503,
			);
		}
		return readFileSync(path);
	}

	async getClientStatus(clientId: string) {
		await this.requireEnabled();
		return this.clients.getInstallerStatus(clientId);
	}

	async renameClient(clientId: string, name: string) {
		await this.requireEnabled();
		return this.clients.rename(clientId, name);
	}

	assertPsk(value: string | undefined): void {
		if (!value || value !== clientPsk()) {
			throw new ClientInstallerError(
				ClientInstallerErrorCode.PSK_INVALID,
				"Client 安装凭据无效",
				401,
			);
		}
	}

	/** musl 一键安装只有在 Reviewed 运行时锁与 procd 安装器资产同时随包分发时才就绪（ADR-0065）。 */
	private muslInstallerReady(): boolean {
		const root = installerAssetsDir();
		// 打包后锁文件与资产同目录；仓库开发环境回到 scripts/build/ 下读取同一份 Reviewed 锁。
		return (
			(existsSync(resolve(root, "musl-inputs.lock.json")) ||
				existsSync(resolve(root, "build", "musl-inputs.lock.json"))) &&
			existsSync(resolve(root, "install-client-procd-bootstrap.sh")) &&
			existsSync(resolve(root, "install-client-procd.cjs")) &&
			existsSync(resolve(root, "procd-archive.cjs"))
		);
	}

	private selectInstallerArchive(
		release: ReleaseInfo,
		platform: ClientInstallerPlatform,
	): { archivePlatform: ReleasePlatform; archive: ReleaseArchiveAvailableInfo } {
		const direct = release.archives[platform];
		if (isReleaseArchiveAvailable(direct)) {
			return { archivePlatform: platform, archive: direct };
		}
		const universal = release.archives.universal;
		if (isReleaseArchiveAvailable(universal)) {
			return { archivePlatform: "universal", archive: universal };
		}
		throw new ClientInstallerError(
			ClientInstallerErrorCode.ARCHIVE_MISSING,
			`当前 Release 缺少可用的 ${platform} 构件`,
			409,
		);
	}

	private async requireReadyRelease(platform: ClientInstallerPlatform) {
		await this.requireEnabled();
		const release = await this.releases.findByVersion(VERSION);
		if (!release || release.status !== ReleaseStatus.DONE) {
			throw new ClientInstallerError(
				ClientInstallerErrorCode.RELEASE_NOT_READY,
				"当前 Server 版本没有已完成的 Release",
				409,
			);
		}
		this.selectInstallerArchive(release, platform);
		return release;
	}

	private async requireEnabled(): Promise<void> {
		const config = await this.ensureConfig();
		if (!config.enabled) {
			throw new ClientInstallerError(
				ClientInstallerErrorCode.DISABLED,
				"Server 已关闭 Client 一键安装",
				403,
			);
		}
	}

	private async ensureConfig(): Promise<{
		enabled: boolean;
		updatedAt: Date | null;
		updatedByName: string | null;
		updatedVia: string | null;
	}> {
		await this.prisma.$executeRawUnsafe(
			`INSERT OR IGNORE INTO ClientInstallerConfig (id, enabled, createdAt, updatedAt)
			 VALUES (?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
			CONFIG_ID,
		);
		const rows = await this.prisma.$queryRawUnsafe<Array<{
			enabled: number | boolean;
			updatedAt: Date | string | null;
			updatedByName: string | null;
			updatedVia: string | null;
		}>>(
			`SELECT enabled, updatedAt, updatedByName, updatedVia
			 FROM ClientInstallerConfig WHERE id = ? LIMIT 1`,
			CONFIG_ID,
		);
		const row = rows[0];
		if (!row) throw new Error("ClientInstallerConfig 初始化失败");
		return {
			enabled: Boolean(row.enabled),
			updatedAt: row.updatedAt ? new Date(row.updatedAt) : null,
			updatedByName: row.updatedByName,
			updatedVia: row.updatedVia,
		};
	}

	private platformStatus(releaseReady: boolean, hasArchive: boolean) {
		if (!releaseReady) {
			return { available: false, reasonCode: ClientInstallerErrorCode.RELEASE_NOT_READY };
		}
		if (!hasArchive) {
			return { available: false, reasonCode: ClientInstallerErrorCode.ARCHIVE_MISSING };
		}
		return { available: true };
	}
}

/** 定位随 Server 发布或仓库开发环境提供的安装资产目录。 */
export function installerAssetsDir(): string {
	const candidates = [
		join(__dirname, "..", "installer"),
		join(__dirname, "..", "..", "installer"),
		join(__dirname, "..", "..", "..", "scripts"),
		join(__dirname, "..", "..", "..", "..", "scripts"),
	];
	return candidates.find((path) => existsSync(join(path, "install-client.cjs"))) ?? candidates[0] ?? "";
}

function sha256(value: Buffer): string {
	return createHash("sha256").update(value).digest("hex");
}
