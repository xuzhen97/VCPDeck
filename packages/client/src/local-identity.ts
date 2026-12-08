import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	LOCAL_CLIENT_FINGERPRINT_DOMAIN,
	PUBLIC_CLIENT_POINTER_VERSION,
	normalizeOriginOrNull,
	type PublicClientPointer,
} from "@vcpdeck/shared";

const WINDOWS_PUBLIC_POINTER_PATH = "C:\\ProgramData\\VCPDeck\\public-client.json";
const LINUX_PUBLIC_POINTER_PATH = "/etc/vcpdeck/public-client.json";

export interface MachineFingerprintDeps {
	platform?: NodeJS.Platform;
	readFileSync?: (filePath: string, encoding: BufferEncoding) => string;
	execFileSync?: typeof execFileSync;
}

/** 从 Windows `reg query` 输出中提取 `MachineGuid`。 */
export function parseWindowsMachineGuid(output: string): string | null {
	const match = /MachineGuid\s+REG_SZ\s+([^\r\n\s]+)/i.exec(output);
	const raw = match?.[1]?.trim();
	return raw ? raw.toLowerCase() : null;
}

/** 从 macOS `ioreg` 输出中提取 `IOPlatformUUID`。 */
export function parseMacPlatformUuid(output: string): string | null {
	const match = /"IOPlatformUUID"\s*=\s*"([^"]+)"/i.exec(output);
	const raw = match?.[1]?.trim();
	return raw ? raw.toLowerCase() : null;
}

/**
 * 读取当前操作系统的非秘密机器标识（Linux `/etc/machine-id`、Windows `MachineGuid`、macOS `IOPlatformUUID`）。
 * 失败或缺失时安全返回 `null`，绝不阻断 Client 注册。
 */
export function readRawOsMachineIdSync(
	deps: MachineFingerprintDeps = {},
): string | null {
	const platform = deps.platform ?? process.platform;
	const read = deps.readFileSync ?? fs.readFileSync;
	const exec = deps.execFileSync ?? execFileSync;

	if (platform === "linux") {
		for (const candidate of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
			try {
				const raw = read(candidate, "utf8").trim().toLowerCase();
				if (raw) return raw;
			} catch {
				// 尝试下一个位置
			}
		}
		return null;
	}

	if (platform === "win32") {
		try {
			const out = exec(
				"reg.exe",
				["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"],
				{ encoding: "utf8", timeout: 1500, windowsHide: true },
			);
			return parseWindowsMachineGuid(String(out));
		} catch {
			return null;
		}
	}

	if (platform === "darwin") {
		try {
			const out = exec("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
				encoding: "utf8",
				timeout: 1500,
			});
			return parseMacPlatformUuid(String(out));
		} catch {
			return null;
		}
	}

	return null;
}

/**
 * 计算带固定域前缀的 OS 确定性指纹（64 位小写 SHA-256 hex）。
 * 原始系统 GUID 不离开本机。
 */
export function computeMachineFingerprint(
	deps: MachineFingerprintDeps = {},
): string | undefined {
	const raw = readRawOsMachineIdSync(deps);
	if (!raw) return undefined;
	return createHash("sha256")
		.update(`${LOCAL_CLIENT_FINGERPRINT_DOMAIN}${raw}`)
		.digest("hex");
}

/** 计算当前 Client 应当写入的只读公开身份指针路径（绝对不含 PSK 或密钥）。 */
export function resolvePublicPointerPath(options: {
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	homeDir?: string;
	isRootUid?: boolean;
} = {}): string {
	const env = options.env ?? process.env;
	const override = env.VCPDECK_PUBLIC_CLIENT_FILE?.trim();
	if (override) return override;

	const platform = options.platform ?? process.platform;
	const homeDir = options.homeDir ?? os.homedir();
	const mode = env.VCPDECK_INSTALLATION_MODE?.trim();

	if (platform === "win32" && mode === "windows-system-task") {
		return WINDOWS_PUBLIC_POINTER_PATH;
	}
	if (
		platform === "linux" &&
		(mode === "systemd-root-equivalent" ||
			mode === "procd-root" ||
			options.isRootUid === true)
	) {
		return LINUX_PUBLIC_POINTER_PATH;
	}
	return path.join(homeDir, ".vcpdeck", "public-client.json");
}

/**
 * 原子写入公开只读身份指针（`0o644`，不含 PSK/Token）。
 * 写入失败静默告警，不阻断 Client 正常运行。
 */
export function syncPublicClientPointer(
	input: {
		clientId: string;
		serverOrigin?: string;
		hostname?: string;
		pointerPath?: string;
	},
	deps: {
		platform?: NodeJS.Platform;
		env?: NodeJS.ProcessEnv;
		homeDir?: string;
		isRootUid?: boolean;
	} = {},
): string | null {
	const targetPath =
		input.pointerPath ??
		resolvePublicPointerPath({
			platform: deps.platform,
			env: deps.env,
			homeDir: deps.homeDir,
			isRootUid: deps.isRootUid ?? (typeof process.getuid === "function" && process.getuid() === 0),
		});
	const normalizedOrigin = normalizeOriginOrNull(input.serverOrigin);
	const payload: PublicClientPointer = {
		version: PUBLIC_CLIENT_POINTER_VERSION,
		clientId: input.clientId,
		...(normalizedOrigin ? { serverOrigin: normalizedOrigin } : {}),
		...(input.hostname?.trim() ? { hostname: input.hostname.trim() } : {}),
		updatedAt: new Date().toISOString(),
	};
	try {
		const dir = path.dirname(targetPath);
		fs.mkdirSync(dir, {
			recursive: true,
			...(process.platform === "win32" ? {} : { mode: 0o755 }),
		});
		const tmp = `${targetPath}.tmp-${process.pid}`;
		fs.writeFileSync(
			tmp,
			`${JSON.stringify(payload, null, 2)}\n`,
			process.platform === "win32" ? "utf8" : { encoding: "utf8", mode: 0o644 },
		);
		fs.renameSync(tmp, targetPath);
		return targetPath;
	} catch (err) {
		console.warn(
			`[vcpdeck] 无法写入公开身份指针 ${targetPath}:`,
			err instanceof Error ? err.message : String(err),
		);
		return null;
	}
}
