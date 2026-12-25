import { constants } from "node:fs";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { VcpDeckClient } from "@vcpdeck/sdk";

const PROJECT_CONFIG_FILE = ".vcpdeck.json";

interface CliBearerEnv {
	server: string;
	selfClientId?: string;
	auth: { type: "bearer"; token: string };
}

interface CliPasswordEnv {
	server: string;
	selfClientId?: string;
	auth: { type: "password"; username: string; passwordEnv: string };
}

interface CliConfigFile {
	version: number;
	defaultEnvironment?: string;
	environments?: Record<string, CliBearerEnv | CliPasswordEnv>;
}

/** 已解析的 VCPDeck 环境摘要（绝不含明文凭据）。 */
export interface DeckEnvSummary {
	name: string | null;
	server: string;
	authType: "bearer" | "password";
	maskedCredential: string;
	source: string;
	selfClientId?: string;
}

/** 环境解析选项，支持测试注入路径与环境变量。 */
export interface ResolveDeckClientOptions {
	cwd?: string;
	globalConfigPath?: string;
	processEnv?: NodeJS.ProcessEnv;
}

/** 对 Token 或用户名脱敏展示，避免在 UI 与日志泄露凭据。 */
export function maskCredential(raw: string): string {
	if (!raw) return "****";
	return raw.length > 8 ? `${raw.slice(0, 7)}...****` : "****";
}

function normalizeOrigin(rawUrl: string): string {
	const u = new URL(rawUrl.trim());
	if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) {
		throw new Error(`无效的 VCPDeck Server 地址: ${rawUrl}`);
	}
	if (u.username || u.password) {
		throw new Error("Server URL 不得内嵌用户名或密码");
	}
	return u.origin;
}

async function fileExists(path: string): Promise<boolean> {
	try {
		await access(path, constants.F_OK);
		return true;
	} catch {
		return false;
	}
}

async function findNearestProjectConfig(cwd: string): Promise<string | null> {
	let dir = resolve(cwd);
	for (;;) {
		const candidate = join(dir, PROJECT_CONFIG_FILE);
		if (await fileExists(candidate)) return candidate;
		if (await fileExists(join(dir, ".git"))) return null;
		const parent = dirname(dir);
		if (parent === dir || dir === parse(dir).root) return null;
		dir = parent;
	}
}

async function readJsonSafe<T>(path: string): Promise<T | null> {
	try {
		const text = await readFile(path, "utf8");
		return JSON.parse(text) as T;
	} catch {
		return null;
	}
}

/** 带超时控制的异步包装，超时或结束后自动清理定时器。 */
export async function withTimeout<T>(
	timeoutMs: number,
	fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	timer.unref?.();
	try {
		return await fn(controller.signal);
	} finally {
		clearTimeout(timer);
	}
}

/** 仅供同进程 HTTP 桥接复用的认证上下文（严禁写入日志或返回 UI）。 */
export interface DeckAuthContext {
	server: string;
	headers: Record<string, string>;
	summary: DeckEnvSummary;
}

/**
 * 复用 VCPDeck CLI 配置体系构造已认证 SDK 客户端与同进程 HTTP 认证头：
 * 优先级 `VCPDECK_URL + VCPDECK_TOKEN` → `VCPDECK_ENVIRONMENT` → `.vcpdeck.json` → 全局默认环境。
 */
export async function resolveDeckAuthContext(
	options: ResolveDeckClientOptions = {},
): Promise<{
	client: VcpDeckClient;
	summary: DeckEnvSummary;
	auth: DeckAuthContext;
}> {
	const processEnv = options.processEnv ?? process.env;
	const cwd = options.cwd ?? process.cwd();
	const globalConfigPath =
		options.globalConfigPath ?? join(homedir(), ".vcpdeck", "cli", "config.json");

	const directUrl = processEnv.VCPDECK_URL?.trim();
	const directToken = processEnv.VCPDECK_TOKEN?.trim();
	if (directUrl && directToken) {
		const server = normalizeOrigin(directUrl);
		const summary: DeckEnvSummary = {
			name: "direct-env",
			server,
			authType: "bearer",
			maskedCredential: maskCredential(directToken),
			source: "VCPDECK_URL + VCPDECK_TOKEN",
		};
		return {
			client: new VcpDeckClient({
				baseUrl: server,
				auth: { type: "bearer", token: directToken },
			}),
			summary,
			auth: {
				server,
				headers: { Authorization: `Bearer ${directToken}` },
				summary,
			},
		};
	}

	const cliConfig = await readJsonSafe<CliConfigFile>(globalConfigPath);
	if (!cliConfig || cliConfig.version !== 1 || !cliConfig.environments) {
		throw new Error(`未找到可用的 VCPDeck CLI 配置（${globalConfigPath}）`);
	}

	let envName = processEnv.VCPDECK_ENVIRONMENT?.trim() || "";
	let source = "VCPDECK_ENVIRONMENT";
	if (!envName) {
		const projectCfgPath = await findNearestProjectConfig(cwd);
		if (projectCfgPath) {
			const proj = await readJsonSafe<{ version?: number; environment?: string }>(
				projectCfgPath,
			);
			if (proj?.version === 1 && typeof proj.environment === "string" && proj.environment.trim()) {
				envName = proj.environment.trim();
				source = projectCfgPath;
			}
		}
	}
	if (!envName && cliConfig.defaultEnvironment) {
		envName = cliConfig.defaultEnvironment;
		source = `${globalConfigPath} (default)`;
	}
	if (!envName) {
		throw new Error("未选择 VCPDeck 默认环境，请先运行 `vcpdeck env use <name> --global`");
	}

	const targetEnv = Object.hasOwn(cliConfig.environments, envName)
		? cliConfig.environments[envName]
		: undefined;
	if (!targetEnv) {
		throw new Error(`VCPDeck 环境不存在: ${envName}`);
	}

	const server = normalizeOrigin(targetEnv.server);
	if (targetEnv.auth.type === "bearer") {
		const token = targetEnv.auth.token.trim();
		if (!token) throw new Error(`环境 ${envName} 缺少 Bearer Token`);
		const summary: DeckEnvSummary = {
			name: envName,
			server,
			authType: "bearer",
			maskedCredential: maskCredential(token),
			source,
			...(targetEnv.selfClientId?.trim()
				? { selfClientId: targetEnv.selfClientId.trim() }
				: {}),
		};
		return {
			client: new VcpDeckClient({
				baseUrl: server,
				auth: { type: "bearer", token },
			}),
			summary,
			auth: {
				server,
				headers: { Authorization: `Bearer ${token}` },
				summary,
			},
		};
	}

	const password = processEnv[targetEnv.auth.passwordEnv];
	if (!password) {
		throw new Error(
			`环境 ${envName} 需要密码环境变量 ${targetEnv.auth.passwordEnv}`,
		);
	}
	const loginClient = new VcpDeckClient({
		baseUrl: server,
		auth: { type: "cookie" },
	});
	const { cookie } = await loginClient.auth.loginSession({
		username: targetEnv.auth.username,
		password,
	});
	const summary: DeckEnvSummary = {
		name: envName,
		server,
		authType: "password",
		maskedCredential: targetEnv.auth.username,
		source,
		...(targetEnv.selfClientId?.trim()
			? { selfClientId: targetEnv.selfClientId.trim() }
			: {}),
	};
	return {
		client: new VcpDeckClient({
			baseUrl: server,
			auth: { type: "cookie", cookie },
		}),
		summary,
		auth: {
			server,
			headers: { Cookie: cookie },
			summary,
		},
	};
}

/**
 * 复用 VCPDeck CLI 配置体系构造已认证 SDK 客户端。
 */
export async function resolveDeckClient(
	options: ResolveDeckClientOptions = {},
): Promise<{ client: VcpDeckClient; summary: DeckEnvSummary }> {
	const { client, summary } = await resolveDeckAuthContext(options);
	return { client, summary };
}

/**
 * 将 `Server URL + CLI Token` 写入标准 `~/.vcpdeck/cli/config.json`（与 VCPDeck CLI / AGY / DSH 三端互通）。
 */
export async function saveDeckCliConnection(params: {
	server: string;
	token: string;
	envName?: string;
	setAsDefault?: boolean;
	globalConfigPath?: string;
}): Promise<{ server: string; envName: string; configPath: string }> {
	const server = normalizeOrigin(params.server);
	const token = params.token.trim();
	if (!token) {
		throw new Error("CLI Token 不能为空");
	}
	if (/\s/.test(token)) {
		throw new Error("CLI Token 不得包含空白字符");
	}

	const cfgPath =
		params.globalConfigPath ?? join(homedir(), ".vcpdeck", "cli", "config.json");
	const existing = await readJsonSafe<CliConfigFile>(cfgPath);
	const envs: Record<string, CliBearerEnv | CliPasswordEnv> =
		existing?.environments && typeof existing.environments === "object"
			? { ...existing.environments }
			: {};

	const targetEnvName =
		params.envName?.trim() || existing?.defaultEnvironment?.trim() || "default";
	const prev = envs[targetEnvName];
	envs[targetEnvName] = {
		server,
		...(prev?.selfClientId ? { selfClientId: prev.selfClientId } : {}),
		auth: { type: "bearer", token },
	};

	const nextFile: CliConfigFile = {
		version: 1,
		defaultEnvironment:
			params.setAsDefault === false && existing?.defaultEnvironment
				? existing.defaultEnvironment
				: targetEnvName,
		environments: envs,
	};

	const dir = dirname(cfgPath);
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const tmp = join(dir, `.config-${process.pid}-${Date.now()}.tmp`);
	await writeFile(tmp, `${JSON.stringify(nextFile, null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	await rename(tmp, cfgPath);

	return { server, envName: targetEnvName, configPath: cfgPath };
}
