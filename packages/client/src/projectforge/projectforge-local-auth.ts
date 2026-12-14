import { timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	parseProjectForgeLocalAuthSyncPayload,
	validateProjectForgeLocalToken,
	type ProjectForgeLocalAuthSyncPayload,
} from "@vcpdeck/shared";

export const PF_LOCAL_TOKEN_ENV = "VCPDECK_PF_LOCAL_TOKEN";
export const PF_LOCAL_AUTH_FILE_ENV = "VCPDECK_PF_LOCAL_AUTH_FILE";

export function defaultLocalAuthFilePath(
	env: NodeJS.ProcessEnv = process.env,
	homeDir: string = os.homedir(),
): string {
	const override = env[PF_LOCAL_AUTH_FILE_ENV]?.trim();
	if (override) return path.resolve(override);
	return path.join(homeDir, ".vcpdeck", "projectforge", "local-auth.json");
}

function timingSafeMatch(expected: string, actual: string): boolean {
	const a = Buffer.from(expected, "utf8");
	const b = Buffer.from(actual, "utf8");
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

/**
 * 本机 ProjectForge 直连凭证存储（ADR-0085）。
 *
 * 优先级：
 * 1. `VCPDECK_PF_LOCAL_TOKEN` 环境变量（纯单机或显式覆盖）；
 * 2. Server 通过 `pf:local-auth-sync` 下发并持久化于 `local-auth.json` 的集群统一 Token。
 */
export class ProjectForgeLocalAuthStore {
	private readonly filePath: string;
	private readonly env: NodeJS.ProcessEnv;
	private synced: ProjectForgeLocalAuthSyncPayload | null = null;

	constructor(
		options: {
			filePath?: string;
			env?: NodeJS.ProcessEnv;
		} = {},
	) {
		this.env = options.env ?? process.env;
		this.filePath =
			options.filePath ?? defaultLocalAuthFilePath(this.env);
		this.loadFromDisk();
	}

	private loadFromDisk(): void {
		try {
			if (!fs.existsSync(this.filePath)) return;
			const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as unknown;
			this.synced = parseProjectForgeLocalAuthSyncPayload(raw);
		} catch {
			// 损坏或旧格式缓存不阻断 Client 启动，等待 Server 下发刷新
			this.synced = null;
		}
	}

	/** 接收 Server 推送的统一凭证并原子落盘（0o600）。 */
	applySyncedPayload(raw: unknown): ProjectForgeLocalAuthSyncPayload {
		const payload = parseProjectForgeLocalAuthSyncPayload(raw);
		this.synced = payload;
		const dir = path.dirname(this.filePath);
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		const tmp = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
		fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, {
			encoding: "utf8",
			mode: 0o600,
		});
		try {
			fs.chmodSync(tmp, 0o600);
		} catch {
			// Windows 不支持 POSIX chmod，忽略
		}
		fs.renameSync(tmp, this.filePath);
		return payload;
	}

	/** 返回当前生效的 Token 及元信息；未配置返回 null。 */
	getEffectiveAuth(): {
		token: string;
		source: "env" | "synced";
		version: number;
	} | null {
		const envRaw = this.env[PF_LOCAL_TOKEN_ENV]?.trim();
		if (envRaw) {
			try {
				return {
					token: validateProjectForgeLocalToken(envRaw),
					source: "env",
					version: 0,
				};
			} catch {
				// 非法环境变量 Token 视为未配置（fail closed）
				return null;
			}
		}
		if (this.synced) {
			return {
				token: this.synced.token,
				source: "synced",
				version: this.synced.version,
			};
		}
		return null;
	}

	/** 校验 `Authorization: Bearer <token>` 请求头。 */
	verifyAuthorizationHeader(
		headerValue: string | undefined,
	):
		| { ok: true; source: "env" | "synced"; version: number }
		| { ok: false; reason: "not_configured" | "unauthorized" } {
		const effective = this.getEffectiveAuth();
		if (!effective) {
			return { ok: false, reason: "not_configured" };
		}
		if (!headerValue) {
			return { ok: false, reason: "unauthorized" };
		}
		const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
		if (!match?.[1]) {
			return { ok: false, reason: "unauthorized" };
		}
		if (!timingSafeMatch(effective.token, match[1].trim())) {
			return { ok: false, reason: "unauthorized" };
		}
		return { ok: true, source: effective.source, version: effective.version };
	}
}
