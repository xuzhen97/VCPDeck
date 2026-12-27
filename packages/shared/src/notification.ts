/**
 * VCPDeck 统一消息通知系统跨运行时契约（ADR-0081）。
 *
 * 零第三方依赖，供 Shared / Server / SDK / CLI / Frontend 共用。
 * 支持 ntfy 与腾讯官方 QQBot 群主动推送（qqbot）渠道。
 */

/** 支持的通知渠道类型；后续扩展渠道只需在此联合类型追加字面量并注册对应 Provider。 */
export const NOTIFICATION_CHANNEL_KINDS = ["ntfy", "qqbot"] as const;
export type NotificationChannelKind =
	(typeof NOTIFICATION_CHANNEL_KINDS)[number];

/** 统一消息级别。 */
export const NOTIFICATION_LEVELS = [
	"info",
	"warn",
	"error",
	"urgent",
] as const;
export type NotificationLevel = (typeof NOTIFICATION_LEVELS)[number];

/** ntfy 鉴权模式。 */
export const NTFY_AUTH_TYPES = ["none", "bearer", "basic"] as const;
export type NtfyAuthType = (typeof NTFY_AUTH_TYPES)[number];

/** ntfy 优先级（1=min, 2=low, 3=default, 4=high, 5=max/urgent）。 */
export const NTFY_PRIORITIES = [1, 2, 3, 4, 5] as const;
export type NtfyPriority = (typeof NTFY_PRIORITIES)[number];

/** 通知发送日志状态。 */
export const NOTIFICATION_LOG_STATUSES = ["sent", "failed"] as const;
export type NotificationLogStatus = (typeof NOTIFICATION_LOG_STATUSES)[number];

/** 通知系统稳定错误码。 */
export const NOTIFICATION_ERROR_CODES = {
	INVALID_INPUT: "NOTIFICATION_INVALID_INPUT",
	NOT_FOUND: "NOTIFICATION_NOT_FOUND",
	SLUG_CONFLICT: "NOTIFICATION_SLUG_CONFLICT",
	CHANNEL_DISABLED: "NOTIFICATION_CHANNEL_DISABLED",
	NO_DEFAULT_CHANNEL: "NOTIFICATION_NO_DEFAULT_CHANNEL",
	UNSUPPORTED_KIND: "NOTIFICATION_UNSUPPORTED_KIND",
	KEY_UNAVAILABLE: "NOTIFICATION_KEY_UNAVAILABLE",
	PROXY_INVALID: "NOTIFICATION_PROXY_INVALID",
	DELIVERY_FAILED: "NOTIFICATION_DELIVERY_FAILED",
	ADMIN_REQUIRED: "NOTIFICATION_ADMIN_REQUIRED",
} as const;
export type NotificationErrorCode =
	(typeof NOTIFICATION_ERROR_CODES)[keyof typeof NOTIFICATION_ERROR_CODES];

/** 通知契约校验上限与默认值。 */
export const NOTIFICATION_LIMITS = {
	slugPattern: /^[a-z][a-z0-9_-]{0,31}$/,
	maxSlugLength: 32,
	maxNameLength: 80,
	maxDescriptionLength: 500,
	maxTitleLength: 200,
	maxBodyLength: 16_000,
	maxTagsCount: 20,
	maxTagLength: 64,
	maxUrlLength: 2048,
	maxTopicLength: 128,
	maxUsernameLength: 128,
	maxSecretLength: 1024,
	maxQqbotAppIdLength: 64,
	maxQqbotGroupOpenIdsCount: 50,
	maxQqbotGroupOpenIdLength: 128,
	qqbotIdPattern: /^[A-Za-z0-9_-]{4,128}$/,
	defaultNtfyServerUrl: "https://ntfy.sh",
	defaultQqbotTokenUrl: "https://bots.qq.com/app/getAppAccessToken",
	defaultQqbotApiBaseUrl: "https://api.sgroup.qq.com",
	defaultQqbotSandboxApiBaseUrl: "https://sandbox.api.sgroup.qq.com",
	defaultTimeoutMs: 10_000,
	minTimeoutMs: 1_000,
	maxTimeoutMs: 60_000,
	defaultLogRetentionDays: 30,
} as const;

/** 通知契约或入参校验异常。 */
export class NotificationProtocolError extends Error {
	readonly code = NOTIFICATION_ERROR_CODES.INVALID_INPUT;

	constructor(message: string) {
		super(message);
		this.name = "NotificationProtocolError";
	}
}

/** 渠道配置表单字段元信息（供前端动态表单与 MCP/CLI 提示消费）。 */
export interface NotificationChannelConfigField {
	key: string;
	label: string;
	type: "text" | "url" | "select" | "number" | "tags" | "password";
	required?: boolean;
	secret?: boolean;
	placeholder?: string;
	description?: string;
	options?: Array<{ value: string; label: string }>;
	defaultValue?: unknown;
}

/** 已注册通知 Provider 的元信息。 */
export interface NotificationProviderMeta {
	kind: NotificationChannelKind;
	displayName: string;
	description: string;
	supportsMarkdown: boolean;
	supportsTags: boolean;
	supportsClickUrl: boolean;
	fields: NotificationChannelConfigField[];
}

/** ntfy 渠道非敏感配置。 */
export interface NtfyChannelConfig {
	serverUrl: string;
	topic: string;
	authType: NtfyAuthType;
	username?: string;
	defaultPriority?: NtfyPriority;
	defaultTags?: string[];
	timeoutMs?: number;
}

/** ntfy 渠道敏感凭据（仅在服务端根密钥加密落盘，绝不回传前端/CLI/MCP）。 */
export interface NtfyChannelSecret {
	token?: string;
	password?: string;
}

/** QQBot 群主动推送渠道非敏感配置。 */
export interface QqbotChannelConfig {
	appId: string;
	groupOpenIds: string[];
	sandbox?: boolean;
	timeoutMs?: number;
}

/** QQBot 渠道敏感凭据（仅在服务端根密钥加密落盘，绝不回传前端/CLI/MCP）。 */
export interface QqbotChannelSecret {
	appSecret: string;
}

export type NotificationChannelConfig = NtfyChannelConfig | QqbotChannelConfig;
export type NotificationChannelSecret = NtfyChannelSecret | QqbotChannelSecret;

/** 类型守卫：判断配置是否为 ntfy 渠道配置。 */
export function isNtfyChannelConfig(
	config: NotificationChannelConfig,
): config is NtfyChannelConfig {
	return "topic" in config;
}

/** 类型守卫：判断配置是否为 QQBot 渠道配置。 */
export function isQqbotChannelConfig(
	config: NotificationChannelConfig,
): config is QqbotChannelConfig {
	return "appId" in config && Array.isArray(config.groupOpenIds);
}

/** 列表与详情返回的脱敏通知渠道信息（不含任何明文凭据）。 */
export interface NotificationChannelInfo {
	id: string;
	slug: string;
	name: string;
	description: string;
	kind: NotificationChannelKind;
	enabled: boolean;
	isDefault: boolean;
	config: NotificationChannelConfig;
	hasSecret: boolean;
	proxyId: string | null;
	proxySlug: string | null;
	proxyName: string | null;
	lastTestedAt: string | null;
	lastTestOk: boolean | null;
	lastTestError: string | null;
	createdAt: string;
	updatedAt: string;
}

/** 创建通知渠道入参。 */
export interface NotificationChannelCreateInput {
	slug: string;
	name: string;
	description?: string;
	kind: NotificationChannelKind;
	enabled?: boolean;
	isDefault?: boolean;
	config: NotificationChannelConfig;
	secret?: NotificationChannelSecret | null;
	proxyId?: string | null;
}

/** 更新通知渠道入参。 */
export interface NotificationChannelUpdateInput {
	name?: string;
	description?: string;
	enabled?: boolean;
	isDefault?: boolean;
	config?: NotificationChannelConfig;
	/** 传入对象覆盖凭据；传入 null 清空凭据；省略则保留原凭据。 */
	secret?: NotificationChannelSecret | null;
	proxyId?: string | null;
}

/** 统一发送通知入参。 */
export interface SendNotificationInput {
	/** 目标渠道 id 或 slug；省略时使用默认启用渠道。 */
	channel?: string;
	title?: string;
	body: string;
	level?: NotificationLevel;
	tags?: string[];
	clickUrl?: string;
	markdown?: boolean;
	extras?: Record<string, unknown>;
}

/** 发送通知响应结果。 */
export interface SendNotificationResult {
	ok: boolean;
	logId: string;
	channelId: string;
	channelSlug: string;
	channelKind: NotificationChannelKind;
	providerMessageId: string | null;
	statusCode: number | null;
	latencyMs: number;
	errorMessage: string | null;
}

/** 测试通知渠道入参。 */
export interface NotificationTestInput {
	title?: string;
	body?: string;
}

/** 通知发送审计日志项。 */
export interface NotificationLogInfo {
	id: string;
	channelId: string | null;
	channelSlug: string;
	channelKind: NotificationChannelKind;
	source: string;
	title: string;
	level: NotificationLevel;
	status: NotificationLogStatus;
	providerMessageId: string | null;
	statusCode: number | null;
	errorMessage: string | null;
	latencyMs: number | null;
	createdAt: string;
}

export interface NotificationChannelListResponse {
	items: NotificationChannelInfo[];
	total: number;
	page: number;
	pageSize: number;
}

export interface NotificationLogListResponse {
	items: NotificationLogInfo[];
	total: number;
	page: number;
	pageSize: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireNonEmptyString(
	value: unknown,
	field: string,
	maxLength: number,
): string {
	if (typeof value !== "string") {
		throw new NotificationProtocolError(`${field} 必须为字符串`);
	}
	const trimmed = value.trim();
	if (!trimmed) {
		throw new NotificationProtocolError(`${field} 不能为空`);
	}
	if (trimmed.length > maxLength) {
		throw new NotificationProtocolError(
			`${field} 长度不能超过 ${maxLength} 个字符`,
		);
	}
	return trimmed;
}

function optionalString(
	value: unknown,
	field: string,
	maxLength: number,
): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") {
		throw new NotificationProtocolError(`${field} 必须为字符串`);
	}
	const trimmed = value.trim();
	if (!trimmed) return undefined;
	if (trimmed.length > maxLength) {
		throw new NotificationProtocolError(
			`${field} 长度不能超过 ${maxLength} 个字符`,
		);
	}
	return trimmed;
}

function parseHttpUrl(value: unknown, field: string): string {
	const raw = requireNonEmptyString(value, field, NOTIFICATION_LIMITS.maxUrlLength);
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		throw new NotificationProtocolError(`${field} URL 格式无效`);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new NotificationProtocolError(`${field} 仅支持 http 或 https 协议`);
	}
	if (parsed.username || parsed.password) {
		throw new NotificationProtocolError(
			`${field} 不允许在 URL 中内嵌用户名或密码`,
		);
	}
	return parsed.toString().replace(/\/+$/, "");
}

function parseTags(value: unknown, field: string): string[] | undefined {
	if (value === undefined || value === null) return undefined;
	const list = Array.isArray(value)
		? value
		: typeof value === "string"
			? value.split(",")
			: null;
	if (!list) {
		throw new NotificationProtocolError(`${field} 必须为字符串数组或逗号分隔文本`);
	}
	const result: string[] = [];
	for (const item of list) {
		if (typeof item !== "string") {
			throw new NotificationProtocolError(`${field} 元素必须为字符串`);
		}
		const trimmed = item.trim();
		if (!trimmed) continue;
		if (trimmed.length > NOTIFICATION_LIMITS.maxTagLength) {
			throw new NotificationProtocolError(
				`${field} 单个标签长度不能超过 ${NOTIFICATION_LIMITS.maxTagLength}`,
			);
		}
		if (!result.includes(trimmed)) {
			result.push(trimmed);
		}
	}
	if (result.length > NOTIFICATION_LIMITS.maxTagsCount) {
		throw new NotificationProtocolError(
			`${field} 最多支持 ${NOTIFICATION_LIMITS.maxTagsCount} 个标签`,
		);
	}
	return result.length > 0 ? result : undefined;
}

/** 校验并规范化渠道 slug。 */
export function parseNotificationSlug(raw: unknown): string {
	const slug = requireNonEmptyString(
		raw,
		"slug",
		NOTIFICATION_LIMITS.maxSlugLength,
	);
	if (!NOTIFICATION_LIMITS.slugPattern.test(slug)) {
		throw new NotificationProtocolError(
			"slug 必须以小写字母开头，仅包含小写字母、数字、下划线或短横线（1–32 位）",
		);
	}
	return slug;
}

/** 校验并规范化渠道类型。 */
export function parseNotificationChannelKind(
	raw: unknown,
): NotificationChannelKind {
	if (
		typeof raw !== "string" ||
		!(NOTIFICATION_CHANNEL_KINDS as readonly string[]).includes(raw)
	) {
		throw new NotificationProtocolError(
			`不支持的渠道类型: ${String(raw)}（当前支持: ${NOTIFICATION_CHANNEL_KINDS.join(", ")}）`,
		);
	}
	return raw as NotificationChannelKind;
}

/** 校验并规范化消息级别。 */
export function parseNotificationLevel(raw: unknown): NotificationLevel {
	if (raw === undefined || raw === null || raw === "") {
		return "info";
	}
	if (
		typeof raw !== "string" ||
		!(NOTIFICATION_LEVELS as readonly string[]).includes(raw)
	) {
		throw new NotificationProtocolError(
			`无效的通知级别: ${String(raw)}（可选: ${NOTIFICATION_LEVELS.join(", ")}）`,
		);
	}
	return raw as NotificationLevel;
}

/** 统一通知级别映射到 ntfy priority（1-5）。 */
export function mapNotificationLevelToNtfyPriority(
	level: NotificationLevel,
): NtfyPriority {
	switch (level) {
		case "info":
			return 3;
		case "warn":
			return 4;
		case "error":
		case "urgent":
			return 5;
	}
}

/** 校验并规范化 ntfy 渠道非敏感配置。 */
export function parseNtfyChannelConfig(raw: unknown): NtfyChannelConfig {
	if (!isPlainObject(raw)) {
		throw new NotificationProtocolError("ntfy config 必须为对象");
	}
	const serverUrl = parseHttpUrl(
		raw.serverUrl ?? NOTIFICATION_LIMITS.defaultNtfyServerUrl,
		"config.serverUrl",
	);
	const topic = requireNonEmptyString(
		raw.topic,
		"config.topic",
		NOTIFICATION_LIMITS.maxTopicLength,
	);
	if (/[\s/\\?#\r\n]/.test(topic)) {
		throw new NotificationProtocolError(
			"config.topic 不能包含空白字符、斜杠、# 或 ? 等 URL 保留字符",
		);
	}
	const rawAuthType = raw.authType ?? "none";
	if (
		typeof rawAuthType !== "string" ||
		!(NTFY_AUTH_TYPES as readonly string[]).includes(rawAuthType)
	) {
		throw new NotificationProtocolError(
			`config.authType 必须为 ${NTFY_AUTH_TYPES.join(" | ")}`,
		);
	}
	const authType = rawAuthType as NtfyAuthType;

	const username = optionalString(
		raw.username,
		"config.username",
		NOTIFICATION_LIMITS.maxUsernameLength,
	);
	if (authType === "basic" && !username) {
		throw new NotificationProtocolError(
			"authType 为 basic 时必须填写 config.username",
		);
	}

	let defaultPriority: NtfyPriority | undefined;
	if (raw.defaultPriority !== undefined && raw.defaultPriority !== null && raw.defaultPriority !== "") {
		const num =
			typeof raw.defaultPriority === "number"
				? raw.defaultPriority
				: Number(raw.defaultPriority);
		if (!Number.isInteger(num) || num < 1 || num > 5) {
			throw new NotificationProtocolError("config.defaultPriority 必须为 1 到 5 的整数");
		}
		defaultPriority = num as NtfyPriority;
	}

	const defaultTags = parseTags(raw.defaultTags, "config.defaultTags");

	let timeoutMs: number | undefined;
	if (raw.timeoutMs !== undefined && raw.timeoutMs !== null && raw.timeoutMs !== "") {
		timeoutMs = parseTimeoutMs(raw.timeoutMs);
	}

	return {
		serverUrl,
		topic,
		authType,
		...(authType === "basic" && username ? { username } : {}),
		...(defaultPriority !== undefined ? { defaultPriority } : {}),
		...(defaultTags ? { defaultTags } : {}),
		...(timeoutMs !== undefined ? { timeoutMs } : {}),
	};
}

function parseTimeoutMs(raw: unknown): number {
	const num = typeof raw === "number" ? raw : Number(raw);
	if (
		!Number.isInteger(num) ||
		num < NOTIFICATION_LIMITS.minTimeoutMs ||
		num > NOTIFICATION_LIMITS.maxTimeoutMs
	) {
		throw new NotificationProtocolError(
			`config.timeoutMs 必须为 ${NOTIFICATION_LIMITS.minTimeoutMs} 到 ${NOTIFICATION_LIMITS.maxTimeoutMs} 的整数`,
		);
	}
	return num;
}

/** 校验并规范化 QQBot 群 OpenID 列表（支持数组或逗号/换行分隔文本）。 */
export function parseQqbotGroupOpenIds(
	value: unknown,
	field = "config.groupOpenIds",
): string[] {
	const list = Array.isArray(value)
		? value
		: typeof value === "string"
			? value.split(/[\r\n,]+/)
			: null;
	if (!list) {
		throw new NotificationProtocolError(
			`${field} 必须为字符串数组或逗号/换行分隔文本`,
		);
	}
	const result: string[] = [];
	for (const item of list) {
		if (typeof item !== "string") {
			throw new NotificationProtocolError(`${field} 元素必须为字符串`);
		}
		const trimmed = item.trim();
		if (!trimmed) continue;
		if (
			trimmed.length > NOTIFICATION_LIMITS.maxQqbotGroupOpenIdLength ||
			!NOTIFICATION_LIMITS.qqbotIdPattern.test(trimmed)
		) {
			throw new NotificationProtocolError(
				`${field} 包含无效的群 OpenID: ${trimmed}（仅支持 4–128 位字母、数字、下划线或短横线）`,
			);
		}
		if (!result.includes(trimmed)) {
			result.push(trimmed);
		}
	}
	if (result.length === 0) {
		throw new NotificationProtocolError(`${field} 至少需要 1 个群 OpenID`);
	}
	if (result.length > NOTIFICATION_LIMITS.maxQqbotGroupOpenIdsCount) {
		throw new NotificationProtocolError(
			`${field} 最多支持 ${NOTIFICATION_LIMITS.maxQqbotGroupOpenIdsCount} 个群 OpenID`,
		);
	}
	return result;
}

/** 校验并规范化 QQBot 渠道非敏感配置。 */
export function parseQqbotChannelConfig(raw: unknown): QqbotChannelConfig {
	if (!isPlainObject(raw)) {
		throw new NotificationProtocolError("qqbot config 必须为对象");
	}
	const appId = requireNonEmptyString(
		raw.appId,
		"config.appId",
		NOTIFICATION_LIMITS.maxQqbotAppIdLength,
	);
	if (!NOTIFICATION_LIMITS.qqbotIdPattern.test(appId)) {
		throw new NotificationProtocolError(
			"config.appId 格式无效（仅支持 4–64 位字母、数字、下划线或短横线）",
		);
	}
	const groupOpenIds = parseQqbotGroupOpenIds(
		raw.groupOpenIds,
		"config.groupOpenIds",
	);

	let sandbox: boolean | undefined;
	if (raw.sandbox !== undefined && raw.sandbox !== null && raw.sandbox !== "") {
		if (typeof raw.sandbox === "boolean") {
			sandbox = raw.sandbox ? true : undefined;
		} else if (raw.sandbox === "true" || raw.sandbox === "false") {
			sandbox = raw.sandbox === "true" ? true : undefined;
		} else {
			throw new NotificationProtocolError("config.sandbox 必须为布尔值");
		}
	}

	let timeoutMs: number | undefined;
	if (raw.timeoutMs !== undefined && raw.timeoutMs !== null && raw.timeoutMs !== "") {
		timeoutMs = parseTimeoutMs(raw.timeoutMs);
	}

	return {
		appId,
		groupOpenIds,
		...(sandbox ? { sandbox: true } : {}),
		...(timeoutMs !== undefined ? { timeoutMs } : {}),
	};
}

/** 校验并规范化 QQBot 敏感凭据（必须包含 appSecret）。 */
export function parseQqbotChannelSecret(
	raw: unknown,
	requirePresent: boolean,
): QqbotChannelSecret | null {
	if (raw === null || raw === undefined) {
		if (requirePresent) {
			throw new NotificationProtocolError("QQBot 渠道必须填写 secret.appSecret");
		}
		return null;
	}
	if (!isPlainObject(raw)) {
		throw new NotificationProtocolError("secret 必须为对象或 null");
	}
	const appSecret = optionalString(
		raw.appSecret,
		"secret.appSecret",
		NOTIFICATION_LIMITS.maxSecretLength,
	);
	if (!appSecret) {
		if (requirePresent) {
			throw new NotificationProtocolError("QQBot 渠道必须填写 secret.appSecret");
		}
		return null;
	}
	return { appSecret };
}

/** 校验并规范化 ntfy 敏感凭据。 */
export function parseNtfyChannelSecret(
	raw: unknown,
	authType: NtfyAuthType,
	requirePresent: boolean,
): NtfyChannelSecret | null {
	if (raw === null) {
		if (requirePresent && authType !== "none") {
			throw new NotificationProtocolError(
				`authType 为 ${authType} 时必须提供对应凭据`,
			);
		}
		return null;
	}
	if (raw === undefined) {
		if (requirePresent && authType !== "none") {
			throw new NotificationProtocolError(
				`authType 为 ${authType} 时必须提供对应凭据`,
			);
		}
		return null;
	}
	if (!isPlainObject(raw)) {
		throw new NotificationProtocolError("secret 必须为对象或 null");
	}
	if (authType === "none") {
		return null;
	}
	if (authType === "bearer") {
		const token = optionalString(
			raw.token,
			"secret.token",
			NOTIFICATION_LIMITS.maxSecretLength,
		);
		if (!token) {
			if (requirePresent) {
				throw new NotificationProtocolError("authType 为 bearer 时必须填写 secret.token");
			}
			return null;
		}
		return { token };
	}
	// basic
	const password = optionalString(
		raw.password,
		"secret.password",
		NOTIFICATION_LIMITS.maxSecretLength,
	);
	if (!password) {
		if (requirePresent) {
			throw new NotificationProtocolError("authType 为 basic 时必须填写 secret.password");
		}
		return null;
	}
	return { password };
}

/** 校验并解析创建通知渠道请求体。 */
export function parseNotificationChannelCreateInput(
	raw: unknown,
): NotificationChannelCreateInput {
	if (!isPlainObject(raw)) {
		throw new NotificationProtocolError("请求体必须为 JSON 对象");
	}
	const slug = parseNotificationSlug(raw.slug);
	const name = requireNonEmptyString(
		raw.name,
		"name",
		NOTIFICATION_LIMITS.maxNameLength,
	);
	const description =
		optionalString(
			raw.description,
			"description",
			NOTIFICATION_LIMITS.maxDescriptionLength,
		) ?? "";
	const kind = parseNotificationChannelKind(raw.kind);
	const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
	const isDefault = raw.isDefault === undefined ? false : Boolean(raw.isDefault);
	const proxyId =
		raw.proxyId === undefined || raw.proxyId === null || raw.proxyId === ""
			? null
			: requireNonEmptyString(raw.proxyId, "proxyId", 128);

	let config: NotificationChannelConfig;
	let secret: NotificationChannelSecret | null;
	if (kind === "ntfy") {
		const ntfyConfig = parseNtfyChannelConfig(raw.config);
		config = ntfyConfig;
		secret = parseNtfyChannelSecret(raw.secret, ntfyConfig.authType, true);
	} else {
		config = parseQqbotChannelConfig(raw.config);
		secret = parseQqbotChannelSecret(raw.secret, true);
	}

	return {
		slug,
		name,
		description,
		kind,
		enabled,
		isDefault,
		config,
		secret,
		proxyId,
	};
}

/** 校验并解析更新通知渠道请求体。 */
export function parseNotificationChannelUpdateInput(
	raw: unknown,
): NotificationChannelUpdateInput {
	if (!isPlainObject(raw)) {
		throw new NotificationProtocolError("请求体必须为 JSON 对象");
	}
	const out: NotificationChannelUpdateInput = {};
	if (raw.name !== undefined) {
		out.name = requireNonEmptyString(
			raw.name,
			"name",
			NOTIFICATION_LIMITS.maxNameLength,
		);
	}
	if (raw.description !== undefined) {
		if (typeof raw.description !== "string") {
			throw new NotificationProtocolError("description 必须为字符串");
		}
		const trimmed = raw.description.trim();
		if (trimmed.length > NOTIFICATION_LIMITS.maxDescriptionLength) {
			throw new NotificationProtocolError(
				`description 长度不能超过 ${NOTIFICATION_LIMITS.maxDescriptionLength} 个字符`,
			);
		}
		out.description = trimmed;
	}
	if (raw.enabled !== undefined) {
		out.enabled = Boolean(raw.enabled);
	}
	if (raw.isDefault !== undefined) {
		out.isDefault = Boolean(raw.isDefault);
	}
	if (raw.proxyId !== undefined) {
		out.proxyId =
			raw.proxyId === null || raw.proxyId === ""
				? null
				: requireNonEmptyString(raw.proxyId, "proxyId", 128);
	}
	if (raw.config !== undefined) {
		if (!isPlainObject(raw.config)) {
			throw new NotificationProtocolError("config 必须为对象");
		}
		// 由服务端 NotificationService.updateChannel 依据既有渠道 kind 交由对应 Provider 严格校验
		out.config = raw.config as unknown as NotificationChannelConfig;
	}
	if (raw.secret !== undefined) {
		if (raw.secret === null) {
			out.secret = null;
		} else {
			if (!isPlainObject(raw.secret)) {
				throw new NotificationProtocolError("secret 必须为对象或 null");
			}
			const token = optionalString(
				raw.secret.token,
				"secret.token",
				NOTIFICATION_LIMITS.maxSecretLength,
			);
			const password = optionalString(
				raw.secret.password,
				"secret.password",
				NOTIFICATION_LIMITS.maxSecretLength,
			);
			const appSecret = optionalString(
				raw.secret.appSecret,
				"secret.appSecret",
				NOTIFICATION_LIMITS.maxSecretLength,
			);
			if (!token && !password && !appSecret) {
				out.secret = null;
			} else {
				out.secret = {
					...(token ? { token } : {}),
					...(password ? { password } : {}),
					...(appSecret ? { appSecret } : {}),
				} as NotificationChannelSecret;
			}
		}
	}
	return out;
}

/** 校验并解析统一发送通知入参。 */
export function parseSendNotificationInput(
	raw: unknown,
): SendNotificationInput & { level: NotificationLevel } {
	if (!isPlainObject(raw)) {
		throw new NotificationProtocolError("发送通知入参必须为 JSON 对象");
	}
	const channel = optionalString(raw.channel, "channel", 128);
	const title = optionalString(
		raw.title,
		"title",
		NOTIFICATION_LIMITS.maxTitleLength,
	);
	const body = requireNonEmptyString(
		raw.body,
		"body",
		NOTIFICATION_LIMITS.maxBodyLength,
	);
	const level = parseNotificationLevel(raw.level);
	const tags = parseTags(raw.tags, "tags");
	const clickUrl =
		raw.clickUrl !== undefined && raw.clickUrl !== null && raw.clickUrl !== ""
			? parseHttpUrl(raw.clickUrl, "clickUrl")
			: undefined;
	const markdown = raw.markdown === undefined ? undefined : Boolean(raw.markdown);

	let extras: Record<string, unknown> | undefined;
	if (raw.extras !== undefined && raw.extras !== null) {
		if (!isPlainObject(raw.extras)) {
			throw new NotificationProtocolError("extras 必须为对象");
		}
		extras = raw.extras;
	}

	return {
		...(channel ? { channel } : {}),
		...(title ? { title } : {}),
		body,
		level,
		...(tags ? { tags } : {}),
		...(clickUrl ? { clickUrl } : {}),
		...(markdown !== undefined ? { markdown } : {}),
		...(extras ? { extras } : {}),
	};
}

/** 校验测试通知请求体。 */
export function parseNotificationTestInput(
	raw: unknown,
): NotificationTestInput {
	if (raw === undefined || raw === null) return {};
	if (!isPlainObject(raw)) {
		throw new NotificationProtocolError("测试通知参数必须为对象");
	}
	const title = optionalString(
		raw.title,
		"title",
		NOTIFICATION_LIMITS.maxTitleLength,
	);
	const body = optionalString(
		raw.body,
		"body",
		NOTIFICATION_LIMITS.maxBodyLength,
	);
	return {
		...(title ? { title } : {}),
		...(body ? { body } : {}),
	};
}

/** 对日志或错误摘要中的敏感凭据做脱敏替换。 */
export function redactNotificationText(
	text: string,
	secrets: Array<string | undefined | null>,
): string {
	let result = text;
	for (const s of secrets) {
		if (typeof s === "string" && s.length > 0) {
			result = result.split(s).join("***");
		}
	}
	return result;
}
