import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	PROJECTFORGE_LOCAL_DEFAULT_PORT,
	parseProjectForgeLocalAuthSyncPayload,
	parseProjectForgeLocalEndpointPointer,
	type ProjectForgeCommand,
} from "./projectforge.js";

/** 本机 ProjectForge 回环客户端选项。 */
export interface LocalProjectForgeClientOptions {
	baseUrl?: string;
	token?: string;
	timeoutMs?: number;
	actorName?: string;
	processEnv?: NodeJS.ProcessEnv;
	homeDir?: string;
	fetch?: typeof fetch;
}

function isPidAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException)?.code;
		return code === "EPERM";
	}
}

/** 本机发现解析选项。 */
export interface ResolveLocalEndpointOptions {
	fallbackPort?: number;
}

/** 解析本机 ProjectForge 回环端点地址。 */
export function resolveLocalEndpointUrl(
	env: NodeJS.ProcessEnv = process.env,
	home: string = homedir(),
	options: ResolveLocalEndpointOptions = {},
): { baseUrl: string; source: "env" | "pointer" | "reported" | "default" } {
	const override = env.VCPDECK_PF_LOCAL_URL?.trim();
	if (override) {
		return { baseUrl: override.replace(/\/+$/, ""), source: "env" };
	}

	const pointerPath =
		env.VCPDECK_PF_LOCAL_ENDPOINT_FILE?.trim() ||
		join(home, ".vcpdeck", "projectforge", "local-endpoint.json");
	try {
		const raw = JSON.parse(readFileSync(pointerPath, "utf8")) as unknown;
		const pointer = parseProjectForgeLocalEndpointPointer(raw);
		if (isPidAlive(pointer.pid)) {
			return {
				baseUrl: `http://${pointer.host}:${pointer.port}`,
				source: "pointer",
			};
		}
	} catch {
		// 无发现文件或已过期，尝试 Server 上报端口或回退默认端口
	}

	if (
		typeof options.fallbackPort === "number" &&
		Number.isInteger(options.fallbackPort) &&
		options.fallbackPort >= 1 &&
		options.fallbackPort <= 65535
	) {
		return {
			baseUrl: `http://127.0.0.1:${options.fallbackPort}`,
			source: "reported",
		};
	}

	return {
		baseUrl: `http://127.0.0.1:${PROJECTFORGE_LOCAL_DEFAULT_PORT}`,
		source: "default",
	};
}

/** 解析本机 ProjectForge 认证 Token（显式参数 > 环境变量 > 本机同步缓存）。 */
export function resolveLocalAuthToken(
	explicitToken?: string,
	env: NodeJS.ProcessEnv = process.env,
	home: string = homedir(),
): string | null {
	if (explicitToken?.trim()) return explicitToken.trim();
	const envToken = env.VCPDECK_PF_LOCAL_TOKEN?.trim();
	if (envToken) return envToken;

	const authFile =
		env.VCPDECK_PF_LOCAL_AUTH_FILE?.trim() ||
		join(home, ".vcpdeck", "projectforge", "local-auth.json");
	try {
		const raw = JSON.parse(readFileSync(authFile, "utf8")) as unknown;
		return parseProjectForgeLocalAuthSyncPayload(raw).token;
	} catch {
		return null;
	}
}

async function callLocalEndpoint<T>(
	path: string,
	init: RequestInit,
	options: LocalProjectForgeClientOptions,
): Promise<T> {
	const env = options.processEnv ?? process.env;
	const home = options.homeDir ?? homedir();
	const baseUrl =
		options.baseUrl?.replace(/\/+$/, "") ??
		resolveLocalEndpointUrl(env, home).baseUrl;
	const token = resolveLocalAuthToken(options.token, env, home);
	if (!token) {
		throw new Error(
			"未找到本机 ProjectForge 认证 Token：请先连接过 Server，或通过 --local-token / VCPDECK_PF_LOCAL_TOKEN 指定",
		);
	}

	const fetchImpl = options.fetch ?? fetch;
	const timeoutMs = options.timeoutMs ?? 30_000;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetchImpl(`${baseUrl}${path}`, {
			...init,
			signal: controller.signal,
			headers: {
				...(init.headers ?? {}),
				Authorization: `Bearer ${token}`,
			},
		});
		const json = (await res.json().catch(() => null)) as {
			ok?: boolean;
			data?: T;
			error?: { code?: string; message?: string };
		} | null;
		if (!res.ok || !json || json.ok === false) {
			const msg =
				json?.error?.message || `本机 ProjectForge 请求失败 (HTTP ${res.status})`;
			const code = json?.error?.code;
			throw new Error(code ? `[${code}] ${msg}` : msg);
		}
		return (json.data !== undefined ? json.data : json) as T;
	} finally {
		clearTimeout(timer);
	}
}

/** 探测本机 ProjectForge 端点健康状态。 */
export async function probeLocalProjectForge(
	options: LocalProjectForgeClientOptions = {},
): Promise<Record<string, unknown>> {
	return callLocalEndpoint<Record<string, unknown>>(
		"/health",
		{ method: "GET" },
		options,
	);
}

/** 直接在本机 Client 回环端点执行 ProjectForge 命令（无需 Server 中转）。 */
export async function invokeLocalProjectForge<T = unknown>(
	command: ProjectForgeCommand,
	params: Record<string, unknown> = {},
	options: LocalProjectForgeClientOptions = {},
): Promise<T> {
	return callLocalEndpoint<T>(
		"/pf/invoke",
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				command,
				params,
				...(options.actorName ? { actorName: options.actorName } : {}),
			}),
		},
		options,
	);
}
