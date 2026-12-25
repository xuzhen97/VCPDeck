import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { resolveStudioDataDir } from "../core/studio-store.js";

/** Horon 默认云端地址（与上游 `backend/remote_client.py` 对齐）。 */
export const DEFAULT_HORON_REMOTE_URL = "https://aisoulkeeper.com";

/** Jev 默认推理端点（Phase 2.5 预留）。 */
export const DEFAULT_HORON_JEV_BASE_URL = "https://openrouter.ai/api/alpha";

/** Jev 默认判定模型（Phase 2.5 预留）。 */
export const DEFAULT_HORON_JEV_MODEL = "perplexity/pplx-decider-v1.2";

/** VCP 激活状态下处理 Horon `boot` 节点的人设冲突策略。 */
export type HoronBootPolicy = "skip-persona-tagged" | "circuit-only" | "full";

const VALID_BOOT_POLICIES = new Set<HoronBootPolicy>([
	"skip-persona-tagged",
	"circuit-only",
	"full",
]);

/** 落盘在 `<studioDataDir>/horon-credentials.json` 的 Horon 云端与 Jev 配置。 */
export interface HoronCredentialsConfig {
	enabled: boolean;
	remoteUrl: string;
	remoteKey: string;
	bootPolicy: HoronBootPolicy;
	jevBaseUrl?: string;
	jevApiKey?: string;
	jevModel?: string;
}

/** 面向 UI / MCP / 日志的脱敏配置摘要（绝不包含明文 Key）。 */
export interface HoronCredentialsSummary {
	enabled: boolean;
	remoteUrl: string;
	hasRemoteKey: boolean;
	remoteKeyMasked: string;
	bootPolicy: HoronBootPolicy;
	source: "env" | "file" | "none";
	rulesDbPath: string | null;
	versionPath: string | null;
	hasJevApiKey: boolean;
	jevApiKeyMasked: string;
	jevBaseUrl: string;
	jevModel: string;
}

/** 运行期已解析的 Horon 远程连接与本地规则库路径。 */
export interface ResolvedHoronRemote {
	url: string;
	key: string;
	bootPolicy: HoronBootPolicy;
	source: "env" | "file";
	rulesDbPath: string;
	versionPath: string;
	loginCachePath: string;
}

/** 运行期已解析的可选 Jev 复筛端点配置（Phase 2.5 预留）。 */
export interface ResolvedHoronJevConfig {
	baseUrl: string;
	apiKey: string;
	model: string;
	source: "env" | "file";
}

/** 解析凭据时的可注入参数（便于单元测试与跨宿主密钥兜底继承）。 */
export interface ResolveHoronOptions {
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
	/** 当当前 dataDir 未配置凭证时，按序只读兜底检索的其他宿主数据目录。 */
	fallbackDataDirs?: string[];
}

function normalizeUrl(raw: string | undefined, fallback: string): string {
	const trimmed = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
	return trimmed || fallback;
}

function normalizeBootPolicy(raw: unknown): HoronBootPolicy {
	if (typeof raw === "string" && VALID_BOOT_POLICIES.has(raw as HoronBootPolicy)) {
		return raw as HoronBootPolicy;
	}
	return "skip-persona-tagged";
}

function credentialsFilePath(dataDir?: string): string {
	return join(resolveStudioDataDir(dataDir), "horon-credentials.json");
}

function writeJsonAtomic(filePath: string, data: unknown): void {
	mkdirSync(dirname(filePath), { recursive: true });
	const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random()
		.toString(16)
		.slice(2, 6)}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	renameSync(tmp, filePath);
}

/** 对敏感凭据字符串执行脱敏掩码。 */
export function maskSecret(secret: string | undefined): string {
	const value = typeof secret === "string" ? secret.trim() : "";
	if (!value) return "";
	if (value.length <= 8) return "***";
	return `${value.slice(0, 3)}***${value.slice(-4)}`;
}

/** 计算与上游 Python `RemoteSettings.rules_db` 逐字节一致的 16 位十六进制摘要。 */
export function computeHoronRulesDigest(url: string, key: string): string {
	const normalizedUrl = normalizeUrl(url, DEFAULT_HORON_REMOTE_URL);
	return createHash("sha256")
		.update(`${normalizedUrl}\n${key}`, "utf8")
		.digest("hex")
		.slice(0, 16);
}

/** 派生指定 `(url, key)` 对应的本地 `rules.db`、`.version` 与 `login` 缓存路径。 */
export function resolveHoronRulesPaths(
	url: string,
	key: string,
	dataDir?: string,
): { rulesDbPath: string; versionPath: string; loginCachePath: string } {
	const horonDir = join(resolveStudioDataDir(dataDir), "horon");
	const digest = computeHoronRulesDigest(url, key);
	return {
		rulesDbPath: join(horonDir, `rules-${digest}.db`),
		versionPath: join(horonDir, `rules-${digest}.version`),
		loginCachePath: join(horonDir, `login-${digest}.cache.json`),
	};
}

/** 从 `<studioDataDir>/horon-credentials.json` 读取原始配置（文件缺失或损坏返回默认值）。 */
export function loadHoronCredentials(dataDir?: string): HoronCredentialsConfig {
	const filePath = credentialsFilePath(dataDir);
	let raw: Partial<HoronCredentialsConfig> = {};
	try {
		if (existsSync(filePath)) {
			const parsed = JSON.parse(readFileSync(filePath, "utf8"));
			if (parsed && typeof parsed === "object") {
				raw = parsed as Partial<HoronCredentialsConfig>;
			}
		}
	} catch {
		raw = {};
	}

	const jevBaseUrl =
		typeof raw.jevBaseUrl === "string" && raw.jevBaseUrl.trim()
			? normalizeUrl(raw.jevBaseUrl, DEFAULT_HORON_JEV_BASE_URL)
			: undefined;
	const jevApiKey =
		typeof raw.jevApiKey === "string" && raw.jevApiKey.trim()
			? raw.jevApiKey.trim()
			: undefined;
	const jevModel =
		typeof raw.jevModel === "string" && raw.jevModel.trim()
			? raw.jevModel.trim()
			: undefined;

	return {
		enabled: Boolean(raw.enabled),
		remoteUrl: normalizeUrl(raw.remoteUrl, DEFAULT_HORON_REMOTE_URL),
		remoteKey: typeof raw.remoteKey === "string" ? raw.remoteKey.trim() : "",
		bootPolicy: normalizeBootPolicy(raw.bootPolicy),
		...(jevBaseUrl ? { jevBaseUrl } : {}),
		...(jevApiKey ? { jevApiKey } : {}),
		...(jevModel ? { jevModel } : {}),
	};
}

/** 原子合并保存 Horon 凭据配置；传 `remoteKey: undefined` 保留原值，传 `""` 清空。 */
export function saveHoronCredentials(
	patch: Partial<HoronCredentialsConfig>,
	dataDir?: string,
): HoronCredentialsConfig {
	const current = loadHoronCredentials(dataDir);
	const nextRemoteUrl =
		patch.remoteUrl !== undefined
			? normalizeUrl(patch.remoteUrl, DEFAULT_HORON_REMOTE_URL)
			: current.remoteUrl;
	const nextRemoteKey =
		patch.remoteKey !== undefined ? patch.remoteKey.trim() : current.remoteKey;
	const nextJevBaseUrl =
		patch.jevBaseUrl !== undefined
			? patch.jevBaseUrl.trim()
				? normalizeUrl(patch.jevBaseUrl, DEFAULT_HORON_JEV_BASE_URL)
				: undefined
			: current.jevBaseUrl;
	const nextJevApiKey =
		patch.jevApiKey !== undefined
			? patch.jevApiKey.trim() || undefined
			: current.jevApiKey;
	const nextJevModel =
		patch.jevModel !== undefined
			? patch.jevModel.trim() || undefined
			: current.jevModel;

	const next: HoronCredentialsConfig = {
		enabled:
			typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
		remoteUrl: nextRemoteUrl,
		remoteKey: nextRemoteKey,
		bootPolicy:
			patch.bootPolicy !== undefined
				? normalizeBootPolicy(patch.bootPolicy)
				: current.bootPolicy,
		...(nextJevBaseUrl ? { jevBaseUrl: nextJevBaseUrl } : {}),
		...(nextJevApiKey ? { jevApiKey: nextJevApiKey } : {}),
		...(nextJevModel ? { jevModel: nextJevModel } : {}),
	};

	writeJsonAtomic(credentialsFilePath(dataDir), next);
	return next;
}

/**
 * 解析当前生效的 Horon 云端连接配置：
 * - 环境变量 `HORON_REMOTE_KEY`（及可选 `HORON_REMOTE_URL`）优先于本地文件；
 * - 未设置环境变量时，仅当本地文件 `enabled === true` 且 `remoteKey` 非空时生效；
 * - 否则返回 `null`。
 */
export function resolveHoronRemote(
	options: ResolveHoronOptions = {},
): ResolvedHoronRemote | null {
	const env = options.processEnv ?? process.env;
	const file = loadHoronCredentials(options.dataDir);
	const envKey = (env.HORON_REMOTE_KEY ?? "").trim();
	const envUrl = (env.HORON_REMOTE_URL ?? "").trim();

	if (envKey) {
		const url = normalizeUrl(envUrl, DEFAULT_HORON_REMOTE_URL);
		const paths = resolveHoronRulesPaths(url, envKey, options.dataDir);
		return {
			url,
			key: envKey,
			bootPolicy: file.bootPolicy,
			source: "env",
			...paths,
		};
	}

	if (file.enabled && file.remoteKey) {
		const url = normalizeUrl(file.remoteUrl, DEFAULT_HORON_REMOTE_URL);
		const paths = resolveHoronRulesPaths(url, file.remoteKey, options.dataDir);
		return {
			url,
			key: file.remoteKey,
			bootPolicy: file.bootPolicy,
			source: "file",
			...paths,
		};
	}

	// 仅当当前宿主尚未写入自身凭据文件时，尝试只读继承 fallbackDataDirs（例如 DSH 复用 AGY 已配好的 Horon Key）
	if (!existsSync(credentialsFilePath(options.dataDir)) && options.fallbackDataDirs) {
		for (const fbDir of options.fallbackDataDirs) {
			const fb = loadHoronCredentials(fbDir);
			if (fb.enabled && fb.remoteKey) {
				const url = normalizeUrl(fb.remoteUrl, DEFAULT_HORON_REMOTE_URL);
				const paths = resolveHoronRulesPaths(url, fb.remoteKey, options.dataDir);
				return {
					url,
					key: fb.remoteKey,
					bootPolicy: fb.bootPolicy,
					source: "file",
					...paths,
				};
			}
		}
	}

	return null;
}

/** 解析可选的 Jev 复筛端点配置（环境变量优先于本地文件）。 */
export function resolveHoronJevConfig(
	options: ResolveHoronOptions = {},
): ResolvedHoronJevConfig | null {
	const env = options.processEnv ?? process.env;
	const file = loadHoronCredentials(options.dataDir);
	const envKey = (env.HORON_JEV_API_KEY ?? "").trim();
	if (envKey) {
		return {
			baseUrl: normalizeUrl(
				env.HORON_JEV_BASE_URL,
				DEFAULT_HORON_JEV_BASE_URL,
			),
			apiKey: envKey,
			model: (env.HORON_JEV_MODEL ?? "").trim() || DEFAULT_HORON_JEV_MODEL,
			source: "env",
		};
	}
	if (file.jevApiKey) {
		return {
			baseUrl: normalizeUrl(file.jevBaseUrl, DEFAULT_HORON_JEV_BASE_URL),
			apiKey: file.jevApiKey,
			model: file.jevModel || DEFAULT_HORON_JEV_MODEL,
			source: "file",
		};
	}
	if (!existsSync(credentialsFilePath(options.dataDir)) && options.fallbackDataDirs) {
		for (const fbDir of options.fallbackDataDirs) {
			const fb = loadHoronCredentials(fbDir);
			if (fb.jevApiKey) {
				return {
					baseUrl: normalizeUrl(fb.jevBaseUrl, DEFAULT_HORON_JEV_BASE_URL),
					apiKey: fb.jevApiKey,
					model: fb.jevModel || DEFAULT_HORON_JEV_MODEL,
					source: "file",
				};
			}
		}
	}
	return null;
}

/** 生成用于 UI 与 MCP 回显的脱敏 Horon 配置摘要。 */
export function summarizeHoronCredentials(
	options: ResolveHoronOptions = {},
): HoronCredentialsSummary {
	const file = loadHoronCredentials(options.dataDir);
	const resolved = resolveHoronRemote(options);
	const jev = resolveHoronJevConfig(options);
	const effectiveKey = resolved?.key ?? file.remoteKey;
	return {
		enabled: Boolean(resolved) || file.enabled,
		remoteUrl: resolved?.url ?? file.remoteUrl,
		hasRemoteKey: Boolean(effectiveKey),
		remoteKeyMasked: maskSecret(effectiveKey),
		bootPolicy: resolved?.bootPolicy ?? file.bootPolicy,
		source: resolved?.source ?? "none",
		rulesDbPath: resolved?.rulesDbPath ?? null,
		versionPath: resolved?.versionPath ?? null,
		hasJevApiKey: Boolean(jev?.apiKey),
		jevApiKeyMasked: maskSecret(jev?.apiKey),
		jevBaseUrl:
			jev?.baseUrl ?? file.jevBaseUrl ?? DEFAULT_HORON_JEV_BASE_URL,
		jevModel: jev?.model ?? file.jevModel ?? DEFAULT_HORON_JEV_MODEL,
	};
}
