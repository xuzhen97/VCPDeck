import { createHash } from "node:crypto";
import {
	NOTIFICATION_LIMITS,
	NotificationProtocolError,
	parseQqbotChannelConfig,
	parseQqbotChannelSecret,
	parseQqbotGroupOpenIds,
	redactNotificationText,
	type NotificationChannelConfig,
	type NotificationChannelSecret,
	type NotificationProviderMeta,
	type QqbotChannelConfig,
	type QqbotChannelSecret,
} from "@vcpdeck/shared";
import type {
	NotificationProvider,
	NotificationProviderSendResult,
	NotificationSendContext,
	NotificationSendPayload,
} from "./notification-provider.interface.js";

interface CachedAccessToken {
	token: string;
	expiresAtMs: number;
}

class QqbotApiError extends Error {
	constructor(
		readonly statusCode: number | null,
		message: string,
		readonly errorCode?: number | string | null,
	) {
		super(message);
		this.name = "QqbotApiError";
	}
}

function truncateError(text: string, maxLen = 500): string {
	const trimmed = text.trim();
	if (trimmed.length <= maxLen) return trimmed;
	return `${trimmed.slice(0, maxLen - 3)}...`;
}

function parseJsonObject(rawText: string): Record<string, unknown> | null {
	if (!rawText) return null;
	try {
		const obj = JSON.parse(rawText);
		if (typeof obj === "object" && obj !== null && !Array.isArray(obj)) {
			return obj as Record<string, unknown>;
		}
		return null;
	} catch {
		return null;
	}
}

function extractQqbotErrorCode(
	parsed: Record<string, unknown> | null,
): number | string | null {
	if (!parsed) return null;
	if (
		typeof parsed.err_code === "number" ||
		typeof parsed.err_code === "string"
	) {
		return parsed.err_code;
	}
	if (typeof parsed.code === "number" || typeof parsed.code === "string") {
		return parsed.code;
	}
	return null;
}

function translateQqbotErrorHint(code: number | string | null): string {
	const str = code === null || code === undefined ? "" : String(code);
	switch (str) {
		case "40034105":
			return "（目标群未开启『机器人主动在群聊内发言』，需群主在手机端 QQ 群设置 → 群聊成员 → 机器人资料卡中开启）";
		case "100016":
		case "100007":
			return "（请核对 QQBot AppID 与 AppSecret 是否正确或机器人状态是否异常）";
		case "40012002":
			return "（QQBot Access Token 无效或已过期）";
		default:
			return "";
	}
}

function formatQqbotMessageText(payload: NotificationSendPayload): string {
	const parts: string[] = [];
	const levelPrefix =
		payload.level !== "info" ? `[${payload.level.toUpperCase()}] ` : "";
	if (payload.title) {
		parts.push(`${levelPrefix}【${payload.title}】`);
		parts.push(payload.body);
	} else {
		parts.push(`${levelPrefix}${payload.body}`);
	}
	if (payload.clickUrl) {
		parts.push(`详情: ${payload.clickUrl}`);
	}
	return parts.join("\n");
}

function isTokenAuthFailure(
	statusCode: number,
	errorCode: number | string | null,
): boolean {
	if (statusCode === 401) return true;
	const codeStr = errorCode === null ? "" : String(errorCode);
	return codeStr === "40012002" || codeStr === "11244";
}

/**
 * 腾讯官方 QQBot 群主动推送 Provider。
 *
 * 鉴权使用 v2 `access_token` 模式（POST bots.qq.com/app/getAppAccessToken），
 * 群推送调用 `POST /v2/groups/{groupOpenId}/messages`（`msg_type: 0` 纯文本），
 * 支持单群与多群顺序发送、Access Token 内存缓存与 401 自动续期重试。
 */
export class QqbotNotificationProvider implements NotificationProvider {
	readonly kind = "qqbot" as const;

	private readonly tokenCache = new Map<string, CachedAccessToken>();
	private readonly inFlightTokens = new Map<string, Promise<string>>();
	private readonly fetcherIds = new WeakMap<typeof globalThis.fetch, number>();
	private nextFetcherId = 1;

	readonly meta: NotificationProviderMeta = {
		kind: "qqbot",
		displayName: "QQBot（官方群主动推送）",
		description:
			"通过腾讯官方 QQBot OpenAPI v2 向一个或多个 QQ 群发送主动通知（需群主在手机端开启群主动发言开关）。",
		supportsMarkdown: false,
		supportsTags: false,
		supportsClickUrl: false,
		fields: [
			{
				key: "appId",
				label: "AppID",
				type: "text",
				required: true,
				placeholder: "1906812435",
				description: "QQ 开放平台机器人 AppID",
			},
			{
				key: "appSecret",
				label: "AppSecret",
				type: "password",
				secret: true,
				required: true,
				placeholder: "••••••••",
				description: "QQ 开放平台机器人 AppSecret；编辑留空保留原凭据",
			},
			{
				key: "groupOpenIds",
				label: "目标群 OpenID 列表",
				type: "tags",
				required: true,
				placeholder: "EF3D3E9FE747F751E99DF9A8DBF7CCFD",
				description: "支持多个群 OpenID（逗号或换行分隔，最多 50 个）",
			},
			{
				key: "sandbox",
				label: "沙箱环境",
				type: "select",
				defaultValue: "false",
				options: [
					{ value: "false", label: "正式环境 (api.sgroup.qq.com)" },
					{ value: "true", label: "沙箱环境 (sandbox.api.sgroup.qq.com)" },
				],
			},
			{
				key: "timeoutMs",
				label: "超时时间 (ms)",
				type: "number",
				defaultValue: NOTIFICATION_LIMITS.defaultTimeoutMs,
				placeholder: "10000",
			},
		],
	};

	validateConfig(raw: unknown): NotificationChannelConfig {
		return parseQqbotChannelConfig(raw);
	}

	validateSecret(
		raw: unknown,
		_config: NotificationChannelConfig,
		requirePresent: boolean,
	): NotificationChannelSecret | null {
		return parseQqbotChannelSecret(raw, requirePresent);
	}

	maskConfig(config: NotificationChannelConfig): NotificationChannelConfig {
		return { ...config };
	}

	private getFetcherId(fetcher: typeof globalThis.fetch): number {
		const existing = this.fetcherIds.get(fetcher);
		if (existing !== undefined) return existing;
		const id = this.nextFetcherId++;
		this.fetcherIds.set(fetcher, id);
		return id;
	}

	private buildTokenCacheKey(
		appId: string,
		appSecret: string,
		fetcher: typeof globalThis.fetch,
	): string {
		const digest = createHash("sha256")
			.update(`${appId}\0${appSecret}`)
			.digest("hex");
		return `${this.getFetcherId(fetcher)}:${digest}`;
	}

	private async getAccessToken(
		appId: string,
		appSecret: string,
		timeoutMs: number,
		fetcher: typeof globalThis.fetch,
		forceRefresh = false,
	): Promise<string> {
		const cacheKey = this.buildTokenCacheKey(appId, appSecret, fetcher);
		const now = Date.now();
		if (!forceRefresh) {
			const cached = this.tokenCache.get(cacheKey);
			if (cached && cached.expiresAtMs > now) {
				return cached.token;
			}
		} else {
			this.tokenCache.delete(cacheKey);
		}

		const pending = this.inFlightTokens.get(cacheKey);
		if (pending && !forceRefresh) {
			return pending;
		}

		const task = (async () => {
			const res = await fetcher(NOTIFICATION_LIMITS.defaultQqbotTokenUrl, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
				},
				body: JSON.stringify({
					appId,
					clientSecret: appSecret,
				}),
				signal: AbortSignal.timeout(timeoutMs),
			});
			const statusCode = res.status;
			const rawText = await res.text().catch(() => "");
			const parsed = parseJsonObject(rawText);
			const token =
				typeof parsed?.access_token === "string" &&
				parsed.access_token.trim().length > 0
					? parsed.access_token.trim()
					: null;

			if (!res.ok || !token) {
				const errCode = extractQqbotErrorCode(parsed);
				const detail =
					typeof parsed?.message === "string" && parsed.message.trim()
						? parsed.message.trim()
						: rawText || `HTTP ${statusCode}`;
				const hint = translateQqbotErrorHint(errCode);
				const codePart = errCode !== null ? ` code=${errCode}` : "";
				throw new QqbotApiError(
					statusCode,
					redactNotificationText(
						`获取 QQBot access_token 失败 (${statusCode}${codePart}): ${detail}${hint}`,
						[appSecret],
					),
					errCode,
				);
			}

			const rawExpires =
				typeof parsed?.expires_in === "number"
					? parsed.expires_in
					: typeof parsed?.expires_in === "string"
						? Number(parsed.expires_in)
						: 7200;
			const expiresSec =
				Number.isFinite(rawExpires) && rawExpires > 0 ? rawExpires : 7200;
			const ttlMs = expiresSec * 1000;
			const refreshBufferMs = Math.min(60_000, Math.floor(ttlMs * 0.1));
			this.tokenCache.set(cacheKey, {
				token,
				expiresAtMs: Date.now() + Math.max(1_000, ttlMs - refreshBufferMs),
			});
			return token;
		})();

		this.inFlightTokens.set(cacheKey, task);
		try {
			return await task;
		} finally {
			if (this.inFlightTokens.get(cacheKey) === task) {
				this.inFlightTokens.delete(cacheKey);
			}
		}
	}

	private async postGroupMessage(
		groupOpenId: string,
		content: string,
		apiBaseUrl: string,
		cfg: QqbotChannelConfig,
		appSecret: string,
		timeoutMs: number,
		fetcher: typeof globalThis.fetch,
		secretsToRedact: Array<string | undefined | null>,
	): Promise<{ messageId: string | null; statusCode: number }> {
		for (let attempt = 0; attempt < 2; attempt++) {
			const token = await this.getAccessToken(
				cfg.appId,
				appSecret,
				timeoutMs,
				fetcher,
				attempt > 0,
			);
			secretsToRedact.push(token);

			const endpoint = `${apiBaseUrl}/v2/groups/${encodeURIComponent(groupOpenId)}/messages`;
			const res = await fetcher(endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Authorization: `QQBot ${token}`,
				},
				body: JSON.stringify({
					msg_type: 0,
					content,
				}),
				signal: AbortSignal.timeout(timeoutMs),
			});
			const statusCode = res.status;
			const rawText = await res.text().catch(() => "");
			const parsed = parseJsonObject(rawText);

			if (res.ok) {
				const messageId =
					typeof parsed?.id === "string" && parsed.id.length > 0
						? parsed.id
						: null;
				return { messageId, statusCode };
			}

			const errCode = extractQqbotErrorCode(parsed);
			if (attempt === 0 && isTokenAuthFailure(statusCode, errCode)) {
				continue;
			}

			const detail =
				typeof parsed?.message === "string" && parsed.message.trim()
					? parsed.message.trim()
					: rawText || `HTTP ${statusCode}`;
			const hint = translateQqbotErrorHint(errCode);
			const codePart = errCode !== null ? ` code=${errCode}` : "";
			throw new QqbotApiError(
				statusCode,
				redactNotificationText(
					`QQBot 返回错误 (${statusCode}${codePart}): ${detail}${hint}`,
					secretsToRedact,
				),
				errCode,
			);
		}

		throw new QqbotApiError(401, "QQBot access_token 重试后仍然无效");
	}

	async send(
		payload: NotificationSendPayload,
		ctx: NotificationSendContext,
	): Promise<NotificationProviderSendResult> {
		const cfg = ctx.config as QqbotChannelConfig;
		const secret = (ctx.secret ?? null) as QqbotChannelSecret | null;
		const appSecret = secret?.appSecret;
		if (!appSecret) {
			return {
				ok: false,
				providerMessageId: null,
				statusCode: null,
				errorMessage: "缺少 QQBot appSecret 凭据",
			};
		}

		let targetGroups: string[];
		if (payload.extras?.groupOpenIds !== undefined) {
			try {
				targetGroups = parseQqbotGroupOpenIds(
					payload.extras.groupOpenIds,
					"extras.groupOpenIds",
				);
			} catch (error) {
				return {
					ok: false,
					providerMessageId: null,
					statusCode: null,
					errorMessage:
						error instanceof NotificationProtocolError
							? error.message
							: "extras.groupOpenIds 无效",
				};
			}
		} else {
			targetGroups = cfg.groupOpenIds;
		}

		const apiBaseUrl = cfg.sandbox
			? NOTIFICATION_LIMITS.defaultQqbotSandboxApiBaseUrl
			: NOTIFICATION_LIMITS.defaultQqbotApiBaseUrl;
		const timeoutMs = cfg.timeoutMs ?? NOTIFICATION_LIMITS.defaultTimeoutMs;
		const content = formatQqbotMessageText(payload);
		const secretsToRedact: Array<string | undefined | null> = [appSecret];

		const successIds: string[] = [];
		const failures: Array<{
			groupOpenId: string;
			statusCode: number | null;
			message: string;
		}> = [];
		let lastSuccessStatus: number | null = null;

		for (const groupOpenId of targetGroups) {
			try {
				const sent = await this.postGroupMessage(
					groupOpenId,
					content,
					apiBaseUrl,
					cfg,
					appSecret,
					timeoutMs,
					ctx.fetcher,
					secretsToRedact,
				);
				lastSuccessStatus = sent.statusCode;
				if (sent.messageId) {
					successIds.push(sent.messageId);
				}
			} catch (error) {
				if (error instanceof QqbotApiError) {
					failures.push({
						groupOpenId,
						statusCode: error.statusCode,
						message: error.message,
					});
				} else {
					const rawMsg =
						error instanceof Error ? error.message : String(error);
					failures.push({
						groupOpenId,
						statusCode: null,
						message: redactNotificationText(rawMsg, secretsToRedact),
					});
				}
			}
		}

		const providerMessageId =
			successIds.length > 0 ? successIds.join(",") : null;

		if (failures.length === 0) {
			return {
				ok: true,
				providerMessageId,
				statusCode: lastSuccessStatus ?? 200,
				errorMessage: null,
			};
		}

		const lastFailure = failures[failures.length - 1];
		const failureDetails = failures
			.map((f) => `[${f.groupOpenId}] ${f.message}`)
			.join("; ");
		const summary =
			successIds.length > 0 || failures.length < targetGroups.length
				? `部分群发送失败 (成功 ${targetGroups.length - failures.length}/${targetGroups.length}): ${failureDetails}`
				: failureDetails;

		return {
			ok: false,
			providerMessageId,
			statusCode: lastFailure?.statusCode ?? null,
			errorMessage: truncateError(
				redactNotificationText(summary, secretsToRedact),
			),
		};
	}
}
