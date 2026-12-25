import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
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
import type { DeckEnvSummary } from "./env-client.js";
import { withTimeout } from "./env-client.js";

const WINDOWS_SYSTEM_POINTER = "C:\\ProgramData\\VCPDeck\\public-client.json";
const LINUX_SYSTEM_POINTER = "/etc/vcpdeck/public-client.json";

export interface PluginLocalProbeDeps {
	platform?: NodeJS.Platform;
	homeDir?: string;
	hostName?: string;
	processEnv?: NodeJS.ProcessEnv;
	globalConfigPath?: string;
	readFileSync?: (path: string, encoding: BufferEncoding) => string;
	existsSync?: (path: string) => boolean;
	execFileSync?: typeof execFileSync;
}

export interface StudioLocalClientSnapshot {
	status: "resolved" | "ambiguous" | "unbound" | "unavailable";
	source?: string;
	reason: string;
	pointerPath?: string;
	client?: {
		clientId: string;
		name: string;
		hostname: string;
		os: string;
		online: boolean;
		pfLocalPort?: number;
	};
	candidates: Array<{
		clientId: string;
		name: string;
		hostname: string;
		os: string;
		online: boolean;
		pfLocalPort?: number;
	}>;
	availableClients: Array<{
		clientId: string;
		name: string;
		hostname: string;
		os: string;
		online: boolean;
		pfLocalPort?: number;
	}>;
}

function projectClient(c: ClientInfo) {
	const pfLocalPort = c.capabilityDetails?.projectforge?.localPort;
	return {
		clientId: c.clientId,
		name: c.name,
		hostname: c.hostname,
		os: c.os,
		online: c.online,
		...(typeof pfLocalPort === "number" ? { pfLocalPort } : {}),
	};
}

function computeOsFingerprint(deps: PluginLocalProbeDeps = {}): string | undefined {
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
				/* 尝试下一候选 */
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
	deps: PluginLocalProbeDeps,
): LocalPointerCandidate | null {
	const exists = deps.existsSync ?? existsSync;
	const read = deps.readFileSync ?? readFileSync;
	if (!exists(filePath)) return null;
	try {
		const pointer = parsePublicClientPointer(JSON.parse(read(filePath, "utf8")));
		return { source, path: filePath, pointer };
	} catch {
		return null;
	}
}

function readLocalPointers(deps: PluginLocalProbeDeps = {}): LocalPointerCandidate[] {
	const platform = deps.platform ?? process.platform;
	const env = deps.processEnv ?? process.env;
	const homeDir = deps.homeDir ?? homedir();
	const exists = deps.existsSync ?? existsSync;
	const read = deps.readFileSync ?? readFileSync;
	const list: LocalPointerCandidate[] = [];

	const override = env.VCPDECK_PUBLIC_CLIENT_FILE?.trim();
	if (override) {
		const hit = tryReadPointer(override, "system-pointer", deps);
		if (hit) list.push(hit);
	}
	if (platform === "win32") {
		const hit = tryReadPointer(WINDOWS_SYSTEM_POINTER, "system-pointer", deps);
		if (hit) list.push(hit);
	} else if (platform === "linux") {
		const hit = tryReadPointer(LINUX_SYSTEM_POINTER, "system-pointer", deps);
		if (hit) list.push(hit);
	}
	const userHit = tryReadPointer(
		join(homeDir, ".vcpdeck", "public-client.json"),
		"user-pointer",
		deps,
	);
	if (userHit) list.push(userHit);

	const legacyIdPath = join(homeDir, ".vcpdeck", "client-id");
	if (exists(legacyIdPath)) {
		try {
			const id = read(legacyIdPath, "utf8").trim();
			if (id && id.length <= 128) {
				list.push({
					source: "legacy-client-id",
					path: legacyIdPath,
					pointer: { version: PUBLIC_CLIENT_POINTER_VERSION, clientId: id },
				});
			}
		} catch {
			/* 忽略不可读 */
		}
	}
	return list;
}

/**
 * 解析 Antigravity 当前所在机器对应的 VCPDeck Client（绝不抛异常，超时或失败安全降级）。
 */
export async function resolvePluginLocalClient(params: {
	client: VcpDeckClient;
	summary?: DeckEnvSummary | null;
	serverOrigin?: string | null;
	deps?: PluginLocalProbeDeps;
	timeoutMs?: number;
}): Promise<StudioLocalClientSnapshot> {
	const deps = params.deps ?? {};
	const env = deps.processEnv ?? process.env;
	try {
		const clients = await withTimeout(params.timeoutMs ?? 2000, (signal) =>
			params.client.clients.list(signal),
		);
		const matched: MatchLocalClientResult<ClientInfo> = matchLocalClient({
			serverOrigin: params.serverOrigin ?? params.summary?.server ?? null,
			explicitClientRef: env.VCPDECK_SELF_CLIENT?.trim(),
			envSelfClientId: params.summary?.selfClientId,
			pointerCandidates: readLocalPointers(deps),
			machineFingerprint: computeOsFingerprint(deps),
			hostname: deps.hostName ?? hostname(),
			platform: deps.platform ?? process.platform,
			clients,
		});
		return {
			status: matched.status,
			...(matched.source ? { source: matched.source } : {}),
			reason: matched.reason,
			...(matched.pointerPath ? { pointerPath: matched.pointerPath } : {}),
			...(matched.client ? { client: projectClient(matched.client) } : {}),
			candidates: matched.candidates.map(projectClient),
			availableClients: clients.map(projectClient),
		};
	} catch (err) {
		return {
			status: "unavailable",
			reason: err instanceof Error ? err.message : String(err),
			candidates: [],
			availableClients: [],
		};
	}
}

/** 将本机 Client 绑定持久化写入用户级 `~/.vcpdeck/cli/config.json` 对应环境，与 CLI `vcpdeck self bind` 互通。 */
export function savePluginSelfClientBinding(params: {
	envName: string;
	clientId: string | null;
	globalConfigPath?: string;
}): void {
	const cfgPath =
		params.globalConfigPath ?? join(homedir(), ".vcpdeck", "cli", "config.json");
	const raw = JSON.parse(readFileSync(cfgPath, "utf8")) as {
		version?: number;
		environments?: Record<string, Record<string, unknown>>;
	};
	if (!raw || raw.version !== 1 || !raw.environments?.[params.envName]) {
		throw new Error(`未找到环境配置: ${params.envName}`);
	}
	const entry = raw.environments[params.envName]!;
	if (params.clientId?.trim()) {
		entry.selfClientId = params.clientId.trim();
	} else {
		delete entry.selfClientId;
	}
	const dir = dirname(cfgPath);
	mkdirSync(dir, { recursive: true });
	const tmp = join(dir, `.config-${process.pid}-${Date.now()}.tmp`);
	writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	renameSync(tmp, cfgPath);
}
