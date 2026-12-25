import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import {
	parseProjectForgeLocalAuthSyncPayload,
	type ProjectForgeLocalAuthSyncPayload,
	type StudioPluginConfigInfo,
} from "@vcpdeck/shared";
import {
	loadHoronCredentials,
	resolveHoronJevConfig,
	resolveHoronRemote,
	saveHoronCredentials,
} from "../horon/credentials.js";
import { loadSettings, saveSettings } from "./studio-store.js";

function pfLocalAuthFilePath(
	env: NodeJS.ProcessEnv = process.env,
	homeDir: string = homedir(),
): string {
	const override = env.VCPDECK_PF_LOCAL_AUTH_FILE?.trim();
	if (override) return override;
	return join(homeDir, ".vcpdeck", "projectforge", "local-auth.json");
}

function writePfLocalAuthIfMissingOrStale(
	payload: ProjectForgeLocalAuthSyncPayload,
	env: NodeJS.ProcessEnv = process.env,
	homeDir: string = homedir(),
): boolean {
	const authFile = pfLocalAuthFilePath(env, homeDir);
	try {
		if (existsSync(authFile)) {
			const existing = parseProjectForgeLocalAuthSyncPayload(
				JSON.parse(readFileSync(authFile, "utf8")) as unknown,
			);
			if (existing.version >= payload.version && existing.token === payload.token) {
				return false;
			}
		}
	} catch {
		/* 损坏或格式旧，覆盖刷新 */
	}
	const dir = dirname(authFile);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const tmp = `${authFile}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	renameSync(tmp, authFile);
	return true;
}

export interface PullStudioConfigOutcome {
	synced: boolean;
	upToDate: boolean;
	uninitialized: boolean;
	configVersion: number;
	pfLocalTokenWritten: boolean;
	pfLocalToken?: string;
}

/**
 * 从 VCPDeck Server 自动拉取插件配置中心参数，并合并写入本机 Studio 目录（ADR-0087）。
 *
 * - 当 `configVersion === 0`（服务端尚未配置）时不覆盖本机现有配置，但仍尝试落地 PF Token 兜底；
 * - 端侧独占状态（本地话题台账 `topics.json`、会话角色绑定、规则库缓存）绝不被覆盖。
 */
export async function pullStudioConfigFromServer(params: {
	client: VcpDeckClient;
	serverUrl?: string;
	dataDir?: string;
	force?: boolean;
	processEnv?: NodeJS.ProcessEnv;
	homeDir?: string;
	includePfLocalToken?: boolean;
}): Promise<PullStudioConfigOutcome> {
	const current = loadSettings(params.dataDir);
	const knownVersion = params.force
		? undefined
		: (current.syncedConfigVersion ?? 0);

	const res = await params.client.studioConfig.pull({
		...(knownVersion && knownVersion > 0 ? { knownVersion } : {}),
		includePfLocalToken: params.includePfLocalToken !== false,
	});

	if (res.upToDate || !res.config) {
		saveSettings(
			{
				...current,
				lastConfigSyncAt: new Date().toISOString(),
				...(params.serverUrl
					? { lastConfigSyncServer: params.serverUrl }
					: {}),
			},
			params.dataDir,
		);
		return {
			synced: false,
			upToDate: true,
			uninitialized: false,
			configVersion: res.configVersion,
			pfLocalTokenWritten: false,
		};
	}

	const cfg = res.config;
	let pfLocalTokenWritten = false;
	let pfLocalToken: string | undefined;
	if (cfg.pfLocalAuth?.token) {
		pfLocalToken = cfg.pfLocalAuth.token;
		try {
			pfLocalTokenWritten = writePfLocalAuthIfMissingOrStale(
				cfg.pfLocalAuth,
				params.processEnv,
				params.homeDir,
			);
		} catch {
			/* 无法写全局 .vcpdeck 目录时仍通过内存返回值兜底 */
		}
	}

	if (cfg.configVersion <= 0) {
		return {
			synced: false,
			upToDate: false,
			uninitialized: true,
			configVersion: 0,
			pfLocalTokenWritten,
			...(pfLocalToken ? { pfLocalToken } : {}),
		};
	}

	saveSettings(
		{
			...current,
			activeAgent: cfg.defaultActiveAgent,
			defaultUserName: cfg.defaultUserName || current.defaultUserName,
			accentByAgent: {
				...current.accentByAgent,
				...(cfg.accentByAgent || {}),
			},
			mcpGatewayEnabled: cfg.mcpGatewayEnabled,
			mcpGatewayProfile: cfg.mcpGatewayProfile,
			pfLocalEnabled: cfg.pfLocalEnabled,
			syncedConfigVersion: cfg.configVersion,
			lastConfigSyncAt: new Date().toISOString(),
			...(params.serverUrl
				? { lastConfigSyncServer: params.serverUrl }
				: {}),
		},
		params.dataDir,
	);

	saveHoronCredentials(
		{
			enabled: cfg.horonEnabled,
			remoteUrl: cfg.horonRemoteUrl,
			remoteKey: cfg.horonRemoteKey,
			bootPolicy: cfg.horonBootPolicy,
			jevBaseUrl: cfg.jevBaseUrl,
			jevApiKey: cfg.jevApiKey,
			jevModel: cfg.jevModel,
		},
		params.dataDir,
	);

	return {
		synced: true,
		upToDate: false,
		uninitialized: false,
		configVersion: cfg.configVersion,
		pfLocalTokenWritten,
		...(pfLocalToken ? { pfLocalToken } : {}),
	};
}

/**
 * 将当前宿主的设置与 Horon/Jev 凭据推送至 VCPDeck Server（需管理员权限）。
 */
export async function pushStudioConfigToServer(params: {
	client: VcpDeckClient;
	serverUrl?: string;
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
	fallbackDataDirs?: string[];
}): Promise<StudioPluginConfigInfo> {
	const settings = loadSettings(params.dataDir);
	const horonFile = loadHoronCredentials(params.dataDir);
	const resolvedHoron = resolveHoronRemote({
		dataDir: params.dataDir,
		processEnv: params.processEnv,
		fallbackDataDirs: params.fallbackDataDirs,
	});
	const resolvedJev = resolveHoronJevConfig({
		dataDir: params.dataDir,
		processEnv: params.processEnv,
		fallbackDataDirs: params.fallbackDataDirs,
	});

	const remoteUrl = resolvedHoron?.url ?? horonFile.remoteUrl;
	const remoteKey = resolvedHoron?.key ?? horonFile.remoteKey;
	const jevBaseUrl = resolvedJev?.baseUrl ?? horonFile.jevBaseUrl;
	const jevApiKey = resolvedJev?.apiKey ?? horonFile.jevApiKey;
	const jevModel = resolvedJev?.model ?? horonFile.jevModel;

	const updated = await params.client.studioConfig.push({
		defaultActiveAgent: settings.activeAgent,
		defaultUserName: settings.defaultUserName,
		accentByAgent: settings.accentByAgent,
		horonEnabled: Boolean(horonFile.enabled || remoteKey),
		...(remoteUrl ? { horonRemoteUrl: remoteUrl } : {}),
		...(remoteKey ? { horonRemoteKey: remoteKey } : { clearHoronRemoteKey: true }),
		horonBootPolicy: resolvedHoron?.bootPolicy ?? horonFile.bootPolicy,
		...(jevBaseUrl ? { jevBaseUrl } : {}),
		...(jevApiKey ? { jevApiKey } : { clearJevApiKey: true }),
		...(jevModel ? { jevModel } : {}),
		mcpGatewayEnabled: settings.mcpGatewayEnabled,
		mcpGatewayProfile: settings.mcpGatewayProfile,
		pfLocalEnabled: settings.pfLocalEnabled,
	});

	saveSettings(
		{
			...settings,
			syncedConfigVersion: updated.configVersion,
			lastConfigSyncAt: new Date().toISOString(),
			...(params.serverUrl
				? { lastConfigSyncServer: params.serverUrl }
				: {}),
		},
		params.dataDir,
	);

	return updated;
}
