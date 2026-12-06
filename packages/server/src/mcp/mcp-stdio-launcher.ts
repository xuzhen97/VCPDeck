/**
 * Server 本机 stdio MCP 子进程启动、环境变量隔离、进程树清理与日志脱敏原语（ADR-0073）。
 *
 * 零第三方依赖，仅使用 Node.js 标准库。
 */
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { win32 } from "node:path";

/** spawn 目标：Windows 上的 `.cmd`/`.bat` 垫片需要改写为经 cmd.exe 包装。 */
export interface StdioSpawnTarget {
	command: string;
	args: string[];
	windowsVerbatimArguments?: boolean;
}

export interface ResolveStdioSpawnOptions {
	command: string;
	args: string[];
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	/** 文件存在性判定，缺省查真实文件系统；测试可注入。 */
	isFile?: (path: string) => boolean;
}

const DEFAULT_PATH_EXT = ".COM;.EXE;.BAT;.CMD";
const SCRIPT_EXTENSIONS = new Set([".cmd", ".bat"]);

/** 允许继承给第三方 stdio MCP 子进程的宿主最小安全环境变量白名单（小写匹配）。 */
const SAFE_HOST_ENV_KEYS = new Set([
	"path",
	"home",
	"userprofile",
	"homedrive",
	"homepath",
	"shell",
	"term",
	"tmp",
	"temp",
	"tmpdir",
	"lang",
	"lc_all",
	"lc_ctype",
	"tz",
	"ssl_cert_file",
	"ssl_cert_dir",
	"node_extra_ca_certs",
	"http_proxy",
	"https_proxy",
	"no_proxy",
	"all_proxy",
	"npm_config_cache",
	"npm_config_registry",
	"uv_cache_dir",
	"pip_cache_dir",
	"pythonioencoding",
	"pythonutf8",
	"appdata",
	"localappdata",
	"xdg_cache_home",
	"xdg_config_home",
	"xdg_data_home",
	"systemroot",
	"windir",
	"comspec",
	"pathext",
	"os",
	"programfiles",
	"programfiles(x86)",
	"programw6432",
	"programdata",
	"systemdrive",
	"processor_architecture",
]);

function defaultIsFile(filePath: string): boolean {
	try {
		return statSync(filePath).isFile();
	} catch {
		return false;
	}
}

function pathExtensions(env: NodeJS.ProcessEnv): string[] {
	const raw = env.PATHEXT ?? env.pathext ?? DEFAULT_PATH_EXT;
	return raw
		.split(";")
		.map((ext) => ext.trim())
		.filter((ext) => ext.length > 0);
}

function withExtension(
	command: string,
	extensions: string[],
	isFile: (path: string) => boolean,
): string | undefined {
	if (win32.extname(command) !== "") {
		return isFile(command) ? command : undefined;
	}
	for (const ext of extensions) {
		const candidate = command + ext;
		if (isFile(candidate)) return candidate;
		const lower = command + ext.toLowerCase();
		if (lower !== candidate && isFile(lower)) return lower;
	}
	return undefined;
}

function searchPath(
	command: string,
	env: NodeJS.ProcessEnv,
	isFile: (path: string) => boolean,
): string | undefined {
	const extensions = pathExtensions(env);
	const rawPath = env.PATH ?? env.Path ?? "";
	const dirs = rawPath.split(";").filter(Boolean);
	for (const dir of dirs) {
		const resolved = withExtension(
			win32.join(dir, command),
			extensions,
			isFile,
		);
		if (resolved) return resolved;
	}
	return undefined;
}

function quoteForCmd(token: string): string {
	return `"${token.replace(/"/g, '""')}"`;
}

/**
 * 解析实际交给 `child_process.spawn` 的可执行目标。
 *
 * Windows 上 Node 无法直接 `spawn` `.cmd`/`.bat` 垫片（如 `npx.cmd`），
 * 不开启 `shell: true`，而是按需改写为 `cmd.exe /d /s /c "<quoted>"`。
 */
export function resolveStdioSpawnTarget(
	options: ResolveStdioSpawnOptions,
): StdioSpawnTarget {
	const platform = options.platform ?? process.platform;
	if (platform !== "win32") {
		return { command: options.command, args: options.args };
	}

	const env = options.env ?? process.env;
	const isFile = options.isFile ?? defaultIsFile;
	const extensions = pathExtensions(env);
	const isPath =
		win32.isAbsolute(options.command) ||
		options.command.includes("/") ||
		options.command.includes("\\");
	const resolved = isPath
		? withExtension(options.command, extensions, isFile)
		: searchPath(options.command, env, isFile);
	if (!resolved) {
		return { command: options.command, args: options.args };
	}

	const extension = win32.extname(resolved).toLowerCase();
	if (!SCRIPT_EXTENSIONS.has(extension)) {
		return { command: resolved, args: options.args };
	}

	const shell = env.ComSpec ?? env.COMSPEC ?? "cmd.exe";
	const line = [resolved, ...options.args].map(quoteForCmd).join(" ");
	return {
		command: shell,
		args: ["/d", "/s", "/c", line],
		windowsVerbatimArguments: true,
	};
}

/**
 * 构造隔离后的子进程环境变量：仅继承宿主最小安全白名单，
 * 屏蔽 `VCPDECK_*` / `DATABASE_URL` 等控制面敏感变量，再叠加用户显式配置的环境变量。
 */
export function buildSafeChildEnv(
	hostEnv: NodeJS.ProcessEnv = process.env,
	publicEnv: Record<string, string> = {},
	secretEnv: Record<string, string> = {},
	proxyEnv: Record<string, string> = {},
): NodeJS.ProcessEnv {
	const out: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(hostEnv)) {
		if (value === undefined) continue;
		const lower = key.toLowerCase();
		if (lower.startsWith("vcpdeck_") || lower === "database_url") continue;
		if (SAFE_HOST_ENV_KEYS.has(lower)) {
			out[key] = value;
		}
	}
	for (const [key, value] of Object.entries(proxyEnv)) {
		out[key] = value;
	}
	for (const [key, value] of Object.entries(publicEnv)) {
		out[key] = value;
	}
	for (const [key, value] of Object.entries(secretEnv)) {
		out[key] = value;
	}
	return out;
}

/** 对诊断日志中的敏感环境变量值进行脱敏替换。 */
export function redactStdioSecrets(
	text: string,
	secretValues: readonly string[],
): string {
	if (!text || secretValues.length === 0) return text;
	const unique = Array.from(
		new Set(secretValues.filter((v) => typeof v === "string" && v.length >= 4)),
	).sort((a, b) => b.length - a.length);
	let result = text;
	for (const secret of unique) {
		result = result.split(secret).join("***");
	}
	return result;
}

export interface ProcessTreeKillEnv {
	platform: NodeJS.Platform;
	killGroupSignal: (pid: number, signal: NodeJS.Signals) => boolean;
	runTaskkill: (pid: number) => Promise<number>;
}

function defaultTaskkill(pid: number): Promise<number> {
	return new Promise((resolve) => {
		const child = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
			windowsHide: true,
			stdio: "ignore",
		});
		child.on("close", (code) => resolve(code ?? 1));
		child.on("error", () => resolve(1));
	});
}

/**
 * 清理 stdio MCP 子进程树，防止 `npx`/`uvx` 派生进程成为孤儿进程。
 */
export async function killStdioProcessTree(
	pid: number,
	envOverrides: Partial<ProcessTreeKillEnv> = {},
): Promise<void> {
	if (!Number.isInteger(pid) || pid <= 0) return;
	const env: ProcessTreeKillEnv = {
		platform: envOverrides.platform ?? process.platform,
		killGroupSignal:
			envOverrides.killGroupSignal ?? ((p, sig) => process.kill(p, sig)),
		runTaskkill: envOverrides.runTaskkill ?? defaultTaskkill,
	};
	if (env.platform === "win32") {
		await env.runTaskkill(pid);
		return;
	}
	try {
		env.killGroupSignal(-pid, "SIGTERM");
	} catch {
		try {
			env.killGroupSignal(pid, "SIGTERM");
		} catch {
			return;
		}
	}
	await new Promise((resolve) => setTimeout(resolve, 150));
	try {
		env.killGroupSignal(-pid, "SIGKILL");
	} catch {
		try {
			env.killGroupSignal(pid, "SIGKILL");
		} catch {
			/* 已退出 */
		}
	}
}
