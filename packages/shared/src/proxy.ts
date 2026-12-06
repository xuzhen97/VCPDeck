/**
 * 受管出站代理池跨运行时契约（ADR-0074）。
 *
 * 零第三方依赖，供 Shared / Server / SDK / CLI / Frontend 共用。
 */

/** 支持的出站代理协议；`socks5` 运行期与导出均采用远端 DNS 解析语义（socks5h）。 */
export const OUTBOUND_PROXY_PROTOCOLS = ["http", "https", "socks5"] as const;
export type OutboundProxyProtocol = (typeof OUTBOUND_PROXY_PROTOCOLS)[number];

/** 出站代理稳定错误码。 */
export const PROXY_ERROR_CODES = {
	INVALID_INPUT: "PROXY_INVALID_INPUT",
	NOT_FOUND: "PROXY_NOT_FOUND",
	SLUG_CONFLICT: "PROXY_SLUG_CONFLICT",
	IN_USE: "PROXY_IN_USE",
	DISABLED: "PROXY_DISABLED",
	KEY_UNAVAILABLE: "PROXY_KEY_UNAVAILABLE",
	TEST_FAILED: "PROXY_TEST_FAILED",
	ADMIN_REQUIRED: "PROXY_ADMIN_REQUIRED",
} as const;
export type ProxyErrorCode =
	(typeof PROXY_ERROR_CODES)[keyof typeof PROXY_ERROR_CODES];

/** 受管出站代理校验上限与格式。 */
export const PROXY_LIMITS = {
	slugPattern: /^[a-z][a-z0-9_-]{0,31}$/,
	maxSlugLength: 32,
	maxNameLength: 80,
	maxDescriptionLength: 500,
	maxHostLength: 255,
	maxUsernameLength: 128,
	maxPasswordLength: 512,
	minPort: 1,
	maxPort: 65535,
	defaultTestUrl: "https://www.gstatic.com/generate_204",
	maxTestUrlLength: 2048,
} as const;

/** 代理契约或入参校验异常。 */
export class ProxyProtocolError extends Error {
	readonly code = PROXY_ERROR_CODES.INVALID_INPUT;

	constructor(message: string) {
		super(message);
		this.name = "ProxyProtocolError";
	}
}

/** 列表与详情默认返回的脱敏代理信息（不含明文密码）。 */
export interface OutboundProxyInfo {
	id: string;
	slug: string;
	name: string;
	description: string;
	protocol: OutboundProxyProtocol;
	host: string;
	port: number;
	username: string | null;
	hasPassword: boolean;
	enabled: boolean;
	referenceCount: number;
	lastTestedAt: string | null;
	lastTestOk: boolean | null;
	lastTestLatencyMs: number | null;
	lastTestError: string | null;
	createdAt: string;
	updatedAt: string;
}

/** 显式解析返回的完整代理配置（含明文凭据与环境变量字典，仅供授权调用方复用）。 */
export interface ResolvedOutboundProxy {
	id: string;
	slug: string;
	name: string;
	protocol: OutboundProxyProtocol;
	host: string;
	port: number;
	username: string | null;
	password: string | null;
	/** 可直接消费的标准代理 URL（`socks5` 导出为 `socks5h://`）。 */
	url: string;
	/** 可直接注入进程环境的标准代理变量映射。 */
	env: {
		HTTP_PROXY: string;
		HTTPS_PROXY: string;
		ALL_PROXY: string;
	};
}

/** 创建代理入参。 */
export interface OutboundProxyCreateInput {
	slug: string;
	name: string;
	description?: string;
	protocol: OutboundProxyProtocol;
	host: string;
	port: number;
	username?: string | null;
	password?: string | null;
	enabled?: boolean;
}

/** 更新代理入参。 */
export interface OutboundProxyUpdateInput {
	name?: string;
	description?: string;
	protocol?: OutboundProxyProtocol;
	host?: string;
	port?: number;
	username?: string | null;
	/** 传入非空字符串覆盖密码；传入 null 或空串清空；省略则保留原密码。 */
	password?: string | null;
	enabled?: boolean;
}

/** 代理连通性测试入参。 */
export interface OutboundProxyTestInput {
	targetUrl?: string;
}

/** 代理连通性测试结果。 */
export interface OutboundProxyTestResult {
	ok: boolean;
	targetUrl: string;
	statusCode: number | null;
	latencyMs: number;
	errorMessage: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 校验代理 `slug`：小写字母开头，仅含小写字母/数字/`_`/`-`，禁用 `__`。 */
export function isValidProxySlug(value: unknown): value is string {
	return (
		typeof value === "string" &&
		PROXY_LIMITS.slugPattern.test(value) &&
		!value.includes("__")
	);
}

function parseProxySlug(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new ProxyProtocolError("slug 必须是字符串");
	}
	const trimmed = raw.trim();
	if (!isValidProxySlug(trimmed)) {
		throw new ProxyProtocolError(
			"slug 必须以小写字母开头，仅含小写字母、数字、下划线和短横线，且不能包含 '__'（最长 32 位）",
		);
	}
	return trimmed;
}

function parseRequiredText(raw: unknown, field: string, maxLen: number): string {
	if (typeof raw !== "string") {
		throw new ProxyProtocolError(`${field} 必须是字符串`);
	}
	const trimmed = raw.trim();
	if (trimmed.length === 0 || trimmed.length > maxLen) {
		throw new ProxyProtocolError(`${field} 长度必须在 1 到 ${maxLen} 之间`);
	}
	if (/[\r\n\0]/.test(trimmed)) {
		throw new ProxyProtocolError(`${field} 不能包含换行或控制字符`);
	}
	return trimmed;
}

function parseOptionalDescription(raw: unknown): string {
	if (raw === undefined || raw === null) return "";
	if (typeof raw !== "string") {
		throw new ProxyProtocolError("description 必须是字符串");
	}
	const trimmed = raw.trim();
	if (trimmed.length > PROXY_LIMITS.maxDescriptionLength) {
		throw new ProxyProtocolError(
			`description 最长 ${PROXY_LIMITS.maxDescriptionLength} 字符`,
		);
	}
	return trimmed;
}

function parseProtocol(raw: unknown): OutboundProxyProtocol {
	if (
		typeof raw !== "string" ||
		!(OUTBOUND_PROXY_PROTOCOLS as readonly string[]).includes(raw)
	) {
		throw new ProxyProtocolError(
			`protocol 必须是 ${OUTBOUND_PROXY_PROTOCOLS.join("、")}`,
		);
	}
	return raw as OutboundProxyProtocol;
}

/** 校验主机名或 IP（不含协议前缀、路径、空白及用户信息）。 */
export function validateProxyHost(raw: unknown): string {
	const host = parseRequiredText(raw, "host", PROXY_LIMITS.maxHostLength);
	if (
		host.includes("://") ||
		/[\s/@?#\\]/.test(host) ||
		host.startsWith("-")
	) {
		throw new ProxyProtocolError(
			"host 只能填写主机名或 IP 地址，不能包含协议前缀、空格、@ 或路径",
		);
	}
	return host;
}

function parsePort(raw: unknown): number {
	const port = typeof raw === "string" ? Number(raw.trim()) : raw;
	if (
		typeof port !== "number" ||
		!Number.isInteger(port) ||
		port < PROXY_LIMITS.minPort ||
		port > PROXY_LIMITS.maxPort
	) {
		throw new ProxyProtocolError(
			`port 必须是 ${PROXY_LIMITS.minPort}–${PROXY_LIMITS.maxPort} 之间的整数`,
		);
	}
	return port;
}

function parseOptionalUsername(raw: unknown): string | null {
	if (raw === undefined || raw === null) return null;
	if (typeof raw !== "string") {
		throw new ProxyProtocolError("username 必须是字符串或 null");
	}
	const trimmed = raw.trim();
	if (trimmed.length === 0) return null;
	if (trimmed.length > PROXY_LIMITS.maxUsernameLength || /[\r\n\0]/.test(trimmed)) {
		throw new ProxyProtocolError(
			`username 长度不能超过 ${PROXY_LIMITS.maxUsernameLength} 且不能含控制字符`,
		);
	}
	return trimmed;
}

function parseOptionalPassword(raw: unknown): string | null {
	if (raw === undefined || raw === null) return null;
	if (typeof raw !== "string") {
		throw new ProxyProtocolError("password 必须是字符串或 null");
	}
	if (raw.length === 0) return null;
	if (raw.length > PROXY_LIMITS.maxPasswordLength || /[\r\n\0]/.test(raw)) {
		throw new ProxyProtocolError(
			`password 长度不能超过 ${PROXY_LIMITS.maxPasswordLength} 且不能含控制字符`,
		);
	}
	return raw;
}

function parseOptionalBoolean(raw: unknown, field: string): boolean | undefined {
	if (raw === undefined) return undefined;
	if (typeof raw !== "boolean") {
		throw new ProxyProtocolError(`${field} 必须是布尔值`);
	}
	return raw;
}

/** 校验创建受管代理入参。 */
export function parseOutboundProxyCreateInput(
	raw: unknown,
): OutboundProxyCreateInput {
	if (!isPlainObject(raw)) {
		throw new ProxyProtocolError("请求体必须是对象");
	}
	const slug = parseProxySlug(raw.slug);
	const name = parseRequiredText(raw.name, "name", PROXY_LIMITS.maxNameLength);
	const description = parseOptionalDescription(raw.description);
	const protocol = parseProtocol(raw.protocol);
	const host = validateProxyHost(raw.host);
	const port = parsePort(raw.port);
	const username = parseOptionalUsername(raw.username);
	const password = parseOptionalPassword(raw.password);
	if (password !== null && username === null) {
		throw new ProxyProtocolError("设置代理密码时必须同时提供 username");
	}
	const enabled = parseOptionalBoolean(raw.enabled, "enabled") ?? true;
	return {
		slug,
		name,
		description,
		protocol,
		host,
		port,
		username,
		password,
		enabled,
	};
}

/** 校验更新受管代理入参。 */
export function parseOutboundProxyUpdateInput(
	raw: unknown,
): OutboundProxyUpdateInput {
	if (!isPlainObject(raw)) {
		throw new ProxyProtocolError("请求体必须是对象");
	}
	const out: OutboundProxyUpdateInput = {};
	if (raw.name !== undefined) {
		out.name = parseRequiredText(raw.name, "name", PROXY_LIMITS.maxNameLength);
	}
	if (raw.description !== undefined) {
		out.description = parseOptionalDescription(raw.description);
	}
	if (raw.protocol !== undefined) {
		out.protocol = parseProtocol(raw.protocol);
	}
	if (raw.host !== undefined) {
		out.host = validateProxyHost(raw.host);
	}
	if (raw.port !== undefined) {
		out.port = parsePort(raw.port);
	}
	if (raw.username !== undefined) {
		out.username = parseOptionalUsername(raw.username);
	}
	if (raw.password !== undefined) {
		out.password = parseOptionalPassword(raw.password);
	}
	if (raw.enabled !== undefined) {
		out.enabled = parseOptionalBoolean(raw.enabled, "enabled");
	}
	return out;
}

/** 校验连通性测试请求入参（仅允许 http/https 目标地址）。 */
export function parseOutboundProxyTestInput(
	raw: unknown,
): OutboundProxyTestInput {
	if (raw === undefined || raw === null) return {};
	if (!isPlainObject(raw)) {
		throw new ProxyProtocolError("请求体必须是对象");
	}
	if (raw.targetUrl === undefined || raw.targetUrl === null || raw.targetUrl === "") {
		return {};
	}
	if (typeof raw.targetUrl !== "string") {
		throw new ProxyProtocolError("targetUrl 必须是字符串");
	}
	const trimmed = raw.targetUrl.trim();
	if (trimmed.length > PROXY_LIMITS.maxTestUrlLength) {
		throw new ProxyProtocolError("targetUrl 过长");
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new ProxyProtocolError("targetUrl 格式无效");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new ProxyProtocolError("targetUrl 仅支持 http 或 https 协议");
	}
	if (parsed.username || parsed.password) {
		throw new ProxyProtocolError("targetUrl 不允许携带内嵌凭据");
	}
	return { targetUrl: parsed.toString() };
}

/**
 * 拼装标准代理 URL（IPv6 自动加方括号，`socks5` 统一导出为 `socks5h://` 远端解析格式）。
 */
export function buildOutboundProxyUrl(params: {
	protocol: OutboundProxyProtocol;
	host: string;
	port: number;
	username?: string | null;
	password?: string | null;
}): string {
	const scheme = params.protocol === "socks5" ? "socks5h" : params.protocol;
	const formattedHost =
		params.host.includes(":") && !params.host.startsWith("[")
			? `[${params.host}]`
			: params.host;
	let auth = "";
	if (params.username) {
		auth = encodeURIComponent(params.username);
		if (params.password) {
			auth += `:${encodeURIComponent(params.password)}`;
		}
		auth += "@";
	}
	return `${scheme}://${auth}${formattedHost}:${params.port}`;
}

/** 构造代理环境变量字典。 */
export function buildOutboundProxyEnv(proxyUrl: string): {
	HTTP_PROXY: string;
	HTTPS_PROXY: string;
	ALL_PROXY: string;
} {
	return {
		HTTP_PROXY: proxyUrl,
		HTTPS_PROXY: proxyUrl,
		ALL_PROXY: proxyUrl,
	};
}

/** 脱敏代理 URL 中的用户密码，避免日志与报错泄露凭据。 */
export function redactProxyUrl(rawUrl: string): string {
	try {
		const parsed = new URL(rawUrl);
		if (parsed.username || parsed.password) {
			parsed.username = parsed.username ? "***" : "";
			parsed.password = parsed.password ? "***" : "";
		}
		return parsed.toString();
	} catch {
		return rawUrl.replace(/\/\/[^/@]+@/g, "//***:***@");
	}
}
