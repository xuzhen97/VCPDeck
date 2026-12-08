/**
 * 工作机本机 Client 感知协议与纯类型契约（ADR-0078）。
 *
 * 约定：
 * - `PublicClientPointer` 只保存无秘密的机器级指针，绝不承载 PSK、Bearer Token 或凭据；
 * - `LOCAL_CLIENT_HEADER` 为 MCP Gateway / 外部调用方透传的建议性本机提示，
 *   Server 端仍须校验目标 Client 存在且未退役。
 */

export const PUBLIC_CLIENT_POINTER_VERSION = 1 as const;
export const LOCAL_CLIENT_HEADER = "x-vcpdeck-client-id" as const;
export const LOCAL_CLIENT_FINGERPRINT_DOMAIN = "vcpdeck-machine-v1:" as const;
export const LOCAL_CLIENT_ALIASES = ["self", "@local"] as const;

const MAX_CLIENT_ID = 128;
const MAX_HOSTNAME = 256;
const MAX_SERVER_ORIGIN = 512;

/** 公开只读身份指针文件内容（由安装器与 Client 写入，不含任何秘密）。 */
export interface PublicClientPointer {
	version: 1;
	clientId: string;
	serverOrigin?: string;
	hostname?: string;
	updatedAt?: string;
}

/** 本地 Client 解析来源（按可信优先级从高到低）。 */
export type LocalClientResolutionSource =
	| "explicit"
	| "env-binding"
	| "system-pointer"
	| "user-pointer"
	| "legacy-client-id"
	| "machine-fingerprint"
	| "hostname-unique"
	| "header";

/** 本地 Client 解析状态。 */
export type LocalClientResolutionStatus =
	| "resolved"
	| "ambiguous"
	| "unbound";

/** 判定引用字符串是否为本机别名（`self` / `@local`，大小写不敏感）。 */
export function isLocalClientAlias(value: string): boolean {
	const normalized = value.trim().toLowerCase();
	return normalized === "self" || normalized === "@local";
}

/** 规范化 HTTP/HTTPS origin，用于比对指针中的 `serverOrigin` 是否属于当前环境。 */
export function normalizeOriginOrNull(raw: string | undefined): string | null {
	if (!raw || typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;
	try {
		const u = new URL(trimmed);
		if (u.protocol !== "http:" && u.protocol !== "https:") return null;
		return u.origin.toLowerCase();
	} catch {
		return null;
	}
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** 判定两个 Server Origin 是否兼容（同 origin，或同协议+同端口的 loopback 别名）。 */
export function areOriginsCompatible(
	a: string | null | undefined,
	b: string | null | undefined,
): boolean {
	const na = normalizeOriginOrNull(a ?? undefined);
	const nb = normalizeOriginOrNull(b ?? undefined);
	if (!na || !nb) return true;
	if (na === nb) return true;
	try {
		const ua = new URL(na);
		const ub = new URL(nb);
		if (ua.protocol !== ub.protocol) return false;
		const portA = ua.port || (ua.protocol === "https:" ? "443" : "80");
		const portB = ub.port || (ub.protocol === "https:" ? "443" : "80");
		return (
			portA === portB &&
			LOOPBACK_HOSTS.has(ua.hostname.toLowerCase()) &&
			LOOPBACK_HOSTS.has(ub.hostname.toLowerCase())
		);
	} catch {
		return false;
	}
}

/** 本地指针文件候选条目。 */
export interface LocalPointerCandidate {
	source: "system-pointer" | "user-pointer" | "legacy-client-id";
	path: string;
	pointer: PublicClientPointer;
}

/** 本机 Client 匹配所需的最小机器信息（兼容 ClientInfo 子集）。 */
export interface LocalClientMatchCandidate {
	clientId: string;
	name: string;
	hostname: string;
	os: string;
	online: boolean;
	machineFingerprint?: string;
	retiredAt?: string;
}

/** `matchLocalClient` 输入参数。 */
export interface MatchLocalClientInput<
	T extends LocalClientMatchCandidate = LocalClientMatchCandidate,
> {
	serverOrigin: string | null;
	explicitClientRef?: string;
	envSelfClientId?: string;
	pointerCandidates?: LocalPointerCandidate[];
	machineFingerprint?: string;
	hostname?: string;
	platform?: string;
	clients: T[];
}

/** `matchLocalClient` 解析结果；多命中时严格返回 `ambiguous` 而不静默择一。 */
export interface MatchLocalClientResult<
	T extends LocalClientMatchCandidate = LocalClientMatchCandidate,
> {
	status: LocalClientResolutionStatus;
	source?: LocalClientResolutionSource;
	client?: T;
	candidates: T[];
	pointerPath?: string;
	reason: string;
}

function findActiveByRef<T extends LocalClientMatchCandidate>(
	clients: T[],
	ref: string,
): T | undefined {
	const trimmed = ref.trim();
	const exact = clients.find((c) => c.clientId === trimmed);
	if (exact) return exact;
	const lower = trimmed.toLowerCase();
	return clients.find((c) => c.name.toLowerCase() === lower);
}

/**
 * 按 ADR-0078 优先级将本机信号解析为当前环境中的唯一活跃 Client：
 * 1. `explicitClientRef`（命令行 / `VCPDECK_SELF_CLIENT`）
 * 2. `envSelfClientId`（用户级配置中按环境绑定的本机 `clientId`）
 * 3. `pointerCandidates`（`system-pointer` → `user-pointer` → `legacy-client-id`，校验 `serverOrigin` 兼容）
 * 4. `machineFingerprint`（OS 确定性指纹，多命中 Fail-Closed 为 `ambiguous`）
 * 5. `hostname` + `platform`（唯一匹配才放行，多命中 Fail-Closed 为 `ambiguous`）
 */
export function matchLocalClient<T extends LocalClientMatchCandidate>(
	input: MatchLocalClientInput<T>,
): MatchLocalClientResult<T> {
	const activeClients = input.clients.filter((c) => !c.retiredAt);

	const explicitRef = input.explicitClientRef?.trim();
	if (explicitRef) {
		const hit = findActiveByRef(activeClients, explicitRef);
		if (hit) {
			return {
				status: "resolved",
				source: "explicit",
				client: hit,
				candidates: [hit],
				reason: `已由显式参数/环境变量匹配到 ${hit.name} (${hit.clientId})`,
			};
		}
		return {
			status: "unbound",
			candidates: [],
			reason: `显式指定的本机 Client "${explicitRef}" 在当前环境不存在或已退役`,
		};
	}

	const boundRef = input.envSelfClientId?.trim();
	if (boundRef) {
		const hit = findActiveByRef(activeClients, boundRef);
		if (hit) {
			return {
				status: "resolved",
				source: "env-binding",
				client: hit,
				candidates: [hit],
				reason: `已由当前环境的本机绑定匹配到 ${hit.name} (${hit.clientId})`,
			};
		}
		return {
			status: "unbound",
			candidates: [],
			reason: `当前环境绑定的本机 Client (${boundRef}) 不存在或已退役，请运行 vcpdeck self unbind 或重新绑定`,
		};
	}

	for (const candidate of input.pointerCandidates ?? []) {
		if (!areOriginsCompatible(candidate.pointer.serverOrigin, input.serverOrigin)) {
			continue;
		}
		const hit = activeClients.find(
			(c) => c.clientId === candidate.pointer.clientId,
		);
		if (hit) {
			return {
				status: "resolved",
				source: candidate.source,
				client: hit,
				candidates: [hit],
				pointerPath: candidate.path,
				reason: `已由本地身份指针 (${candidate.path}) 匹配到 ${hit.name} (${hit.clientId})`,
			};
		}
	}

	const fp = input.machineFingerprint?.trim().toLowerCase();
	if (fp) {
		const hits = activeClients.filter(
			(c) => c.machineFingerprint?.toLowerCase() === fp,
		);
		if (hits.length === 1) {
			return {
				status: "resolved",
				source: "machine-fingerprint",
				client: hits[0],
				candidates: hits,
				reason: `已由 OS 机器指纹匹配到 ${hits[0].name} (${hits[0].clientId})`,
			};
		}
		if (hits.length > 1) {
			return {
				status: "ambiguous",
				source: "machine-fingerprint",
				candidates: hits,
				reason: `检测到 ${hits.length} 台具有相同 OS 机器指纹的活跃 Client，请运行 vcpdeck self bind <client> 明确绑定`,
			};
		}
	}

	const host = input.hostname?.trim().toLowerCase();
	if (host) {
		const plat = input.platform?.trim().toLowerCase();
		const hits = activeClients.filter(
			(c) =>
				c.hostname.toLowerCase() === host &&
				(!plat || c.os.toLowerCase().startsWith(plat)),
		);
		if (hits.length === 1) {
			return {
				status: "resolved",
				source: "hostname-unique",
				client: hits[0],
				candidates: hits,
				reason: `已由主机名 (${input.hostname}) 唯一匹配到 ${hits[0].name} (${hits[0].clientId})`,
			};
		}
		if (hits.length > 1) {
			return {
				status: "ambiguous",
				source: "hostname-unique",
				candidates: hits,
				reason: `检测到 ${hits.length} 台主机名为 "${input.hostname}" 的活跃 Client，请运行 vcpdeck self bind <client> 明确绑定`,
			};
		}
	}

	return {
		status: "unbound",
		candidates: [],
		reason: "未能将当前工作机匹配到当前环境中的任何活跃 Client",
	};
}

/** 严格解析 `public-client.json` 内容；拒绝未知字段或超长字符串。 */
export function parsePublicClientPointer(value: unknown): PublicClientPointer {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error("public-client 指针必须为对象");
	}
	const record = value as Record<string, unknown>;
	const allowed = new Set([
		"version",
		"clientId",
		"serverOrigin",
		"hostname",
		"updatedAt",
	]);
	for (const key of Object.keys(record)) {
		if (!allowed.has(key)) {
			throw new Error(`public-client 指针含未知字段 ${key}`);
		}
	}
	if (record.version !== PUBLIC_CLIENT_POINTER_VERSION) {
		throw new Error(`public-client 指针 version 必须为 ${PUBLIC_CLIENT_POINTER_VERSION}`);
	}
	if (
		typeof record.clientId !== "string" ||
		record.clientId.trim().length === 0 ||
		record.clientId.length > MAX_CLIENT_ID
	) {
		throw new Error("public-client.clientId 无效");
	}
	const result: PublicClientPointer = {
		version: PUBLIC_CLIENT_POINTER_VERSION,
		clientId: record.clientId.trim(),
	};
	if (record.serverOrigin !== undefined) {
		if (
			typeof record.serverOrigin !== "string" ||
			record.serverOrigin.length > MAX_SERVER_ORIGIN ||
			!normalizeOriginOrNull(record.serverOrigin)
		) {
			throw new Error("public-client.serverOrigin 无效");
		}
		result.serverOrigin = record.serverOrigin.trim();
	}
	if (record.hostname !== undefined) {
		if (
			typeof record.hostname !== "string" ||
			record.hostname.trim().length === 0 ||
			record.hostname.length > MAX_HOSTNAME
		) {
			throw new Error("public-client.hostname 无效");
		}
		result.hostname = record.hostname.trim();
	}
	if (record.updatedAt !== undefined) {
		if (typeof record.updatedAt !== "string" || record.updatedAt.length > 64) {
			throw new Error("public-client.updatedAt 无效");
		}
		result.updatedAt = record.updatedAt;
	}
	return result;
}
