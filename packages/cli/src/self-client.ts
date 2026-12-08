import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import {
	LOCAL_CLIENT_FINGERPRINT_DOMAIN,
	PUBLIC_CLIENT_POINTER_VERSION,
	matchLocalClient,
	parsePublicClientPointer,
	type ClientInfo,
	type LocalPointerCandidate,
	type MatchLocalClientResult,
} from "@vcpdeck/shared";
import { getClientEnvironmentMeta } from "./authenticated-client.js";
import { type ConfigPaths, defaultConfigPaths, loadCliConfig } from "./config.js";

const WINDOWS_SYSTEM_POINTER = "C:\\ProgramData\\VCPDeck\\public-client.json";
const LINUX_SYSTEM_POINTER = "/etc/vcpdeck/public-client.json";

export interface LocalHostProbeDeps {
	platform?: NodeJS.Platform;
	homeDir?: string;
	hostName?: string;
	processEnv?: NodeJS.ProcessEnv;
	paths?: ConfigPaths;
	readFileSync?: (path: string, encoding: BufferEncoding) => string;
	existsSync?: (path: string) => boolean;
	execFileSync?: typeof execFileSync;
}

/** 计算当前机器的 OS 确定性指纹（与 Client 端算法完全一致，不含任何秘密）。 */
export function computeLocalMachineFingerprint(
	deps: LocalHostProbeDeps = {},
): string | undefined {
	const platform = deps.platform ?? process.platform;
	const read = deps.readFileSync ?? readFileSync;
	const exec = deps.execFileSync ?? execFileSync;
	let raw: string | null = null;

	if (platform === "linux") {
		for (const p of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
			try {
				const text = read(p, "utf8").trim().toLowerCase();
				if (text) {
					raw = text;
					break;
				}
			} catch {
				// 继续下一个候选
			}
		}
	} else if (platform === "win32") {
		try {
			const out = exec(
				"reg.exe",
				["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"],
				{ encoding: "utf8", timeout: 1500, windowsHide: true },
			);
			const match = /MachineGuid\s+REG_SZ\s+([^\r\n\s]+)/i.exec(String(out));
			raw = match?.[1]?.trim().toLowerCase() || null;
		} catch {
			raw = null;
		}
	} else if (platform === "darwin") {
		try {
			const out = exec("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
				encoding: "utf8",
				timeout: 1500,
			});
			const match = /"IOPlatformUUID"\s*=\s*"([^"]+)"/i.exec(String(out));
			raw = match?.[1]?.trim().toLowerCase() || null;
		} catch {
			raw = null;
		}
	}

	if (!raw) return undefined;
	return createHash("sha256")
		.update(`${LOCAL_CLIENT_FINGERPRINT_DOMAIN}${raw}`)
		.digest("hex");
}

function tryReadPointer(
	filePath: string,
	source: "system-pointer" | "user-pointer",
	deps: LocalHostProbeDeps,
): LocalPointerCandidate | null {
	const exists = deps.existsSync ?? existsSync;
	const read = deps.readFileSync ?? readFileSync;
	if (!exists(filePath)) return null;
	try {
		const parsed = parsePublicClientPointer(JSON.parse(read(filePath, "utf8")));
		return { source, path: filePath, pointer: parsed };
	} catch {
		return null;
	}
}

/** 按优先级收集本机可读的无秘密身份指针（系统级 → 用户级 → 旧版 ~/.vcpdeck/client-id）。 */
export function readLocalPointerCandidates(
	deps: LocalHostProbeDeps = {},
): LocalPointerCandidate[] {
	const platform = deps.platform ?? process.platform;
	const env = deps.processEnv ?? process.env;
	const homeDir = deps.homeDir ?? homedir();
	const exists = deps.existsSync ?? existsSync;
	const read = deps.readFileSync ?? readFileSync;
	const results: LocalPointerCandidate[] = [];

	const override = env.VCPDECK_PUBLIC_CLIENT_FILE?.trim();
	if (override) {
		const hit = tryReadPointer(override, "system-pointer", deps);
		if (hit) results.push(hit);
	}

	if (platform === "win32") {
		const hit = tryReadPointer(WINDOWS_SYSTEM_POINTER, "system-pointer", deps);
		if (hit) results.push(hit);
	} else if (platform === "linux") {
		const hit = tryReadPointer(LINUX_SYSTEM_POINTER, "system-pointer", deps);
		if (hit) results.push(hit);
	}

	const userPointerPath = join(homeDir, ".vcpdeck", "public-client.json");
	const userHit = tryReadPointer(userPointerPath, "user-pointer", deps);
	if (userHit) results.push(userHit);

	const legacyIdPath = join(homeDir, ".vcpdeck", "client-id");
	if (exists(legacyIdPath)) {
		try {
			const id = read(legacyIdPath, "utf8").trim();
			if (id && id.length <= 128) {
				results.push({
					source: "legacy-client-id",
					path: legacyIdPath,
					pointer: { version: PUBLIC_CLIENT_POINTER_VERSION, clientId: id },
				});
			}
		} catch {
			// 忽略不可读文件
		}
	}

	return results;
}

export interface ResolveSelfClientOptions extends LocalHostProbeDeps {
	client: VcpDeckClient;
	serverOrigin?: string | null;
	environmentName?: string | null;
	explicitClientRef?: string;
}

/** 解析当前工作机在指定 VCPDeck 环境下的活跃 Client（多命中 Fail-Closed）。 */
export async function resolveSelfClient(
	options: ResolveSelfClientOptions,
): Promise<MatchLocalClientResult<ClientInfo>> {
	const env = options.processEnv ?? process.env;
	const meta = getClientEnvironmentMeta(options.client);
	const serverOrigin =
		options.serverOrigin ??
		meta?.server ??
		(typeof options.client.serverOrigin === "string"
			? options.client.serverOrigin
			: null);
	const envName = options.environmentName ?? meta?.name ?? null;

	let envSelfClientId: string | undefined;
	if (envName) {
		const paths = options.paths ?? defaultConfigPaths();
		try {
			const config = await loadCliConfig(paths.globalConfigPath);
			envSelfClientId = config.environments[envName]?.selfClientId;
		} catch {
			// 配置读取异常不阻断本地指针/指纹识别
		}
	}

	const clients = await options.client.clients.list();
	return matchLocalClient({
		serverOrigin,
		explicitClientRef:
			options.explicitClientRef ?? env.VCPDECK_SELF_CLIENT?.trim(),
		envSelfClientId,
		pointerCandidates: readLocalPointerCandidates(options),
		machineFingerprint: computeLocalMachineFingerprint(options),
		hostname: options.hostName ?? hostname(),
		platform: options.platform ?? process.platform,
		clients,
	});
}

/** 要求本机 Client 解析唯一成功，否则抛出含候选或绑定提示的清晰错误。 */
export function assertSelfClientResolved(
	result: MatchLocalClientResult<ClientInfo>,
): ClientInfo {
	if (result.status === "resolved" && result.client) {
		return result.client;
	}
	if (result.status === "ambiguous" && result.candidates.length > 0) {
		const choices = result.candidates
			.map((c) => `${c.name} (${c.clientId})`)
			.join(", ");
		throw new Error(`${result.reason}。候选机器: ${choices}`);
	}
	throw new Error(
		`${result.reason}；可用 \`vcpdeck self bind <client>\` 显式绑定本机`,
	);
}
