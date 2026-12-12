import {
	NOTIFICATION_LIMITS,
	mapNotificationLevelToNtfyPriority,
	parseNtfyChannelConfig,
	parseNtfyChannelSecret,
	redactNotificationText,
	type NotificationChannelConfig,
	type NotificationChannelSecret,
	type NotificationProviderMeta,
	type NtfyChannelConfig,
	type NtfyChannelSecret,
	type NtfyPriority,
} from "@vcpdeck/shared";
import type {
	NotificationProvider,
	NotificationProviderSendResult,
	NotificationSendContext,
	NotificationSendPayload,
} from "./notification-provider.interface.js";

function truncateError(text: string, maxLen = 500): string {
	const trimmed = text.trim();
	if (trimmed.length <= maxLen) return trimmed;
	return `${trimmed.slice(0, maxLen - 3)}...`;
}

/**
 * ntfy 渠道 Provider（ADR-0081）。
 *
 * 强制使用 JSON Publish API（POST {serverUrl}），避免中文标题放入 HTTP Header
 * 触发 Node fetch 的 ByteString 非 ASCII 编码异常。
 */
export class NtfyNotificationProvider implements NotificationProvider {
	readonly kind = "ntfy" as const;

	readonly meta: NotificationProviderMeta = {
		kind: "ntfy",
		displayName: "ntfy",
		description:
			"轻量级 HTTP Pub/Sub 推送服务，支持公网 ntfy.sh 与自建实例，支持 Bearer Token / Basic 鉴权。",
		supportsMarkdown: true,
		supportsTags: true,
		supportsClickUrl: true,
		fields: [
			{
				key: "serverUrl",
				label: "服务器地址",
				type: "url",
				required: true,
				placeholder: "https://ntfy.sh",
				defaultValue: NOTIFICATION_LIMITS.defaultNtfyServerUrl,
				description: "公网 https://ntfy.sh 或自建 ntfy 实例地址",
			},
			{
				key: "topic",
				label: "Topic",
				type: "text",
				required: true,
				placeholder: "vcpdeck-alerts",
				description: "订阅主题名，不能包含斜杠或空格",
			},
			{
				key: "authType",
				label: "鉴权方式",
				type: "select",
				required: true,
				defaultValue: "none",
				options: [
					{ value: "none", label: "无鉴权 (none)" },
					{ value: "bearer", label: "Bearer Token" },
					{ value: "basic", label: "Basic（用户名 + 密码）" },
				],
			},
			{
				key: "token",
				label: "Bearer Token",
				type: "password",
				secret: true,
				placeholder: "tk_...",
				description: "authType 为 bearer 时必填；编辑留空保留原 Token",
			},
			{
				key: "username",
				label: "用户名",
				type: "text",
				placeholder: "admin",
				description: "authType 为 basic 时必填",
			},
			{
				key: "password",
				label: "密码",
				type: "password",
				secret: true,
				placeholder: "••••••••",
				description: "authType 为 basic 时必填；编辑留空保留原密码",
			},
			{
				key: "defaultPriority",
				label: "默认优先级",
				type: "select",
				defaultValue: "3",
				options: [
					{ value: "1", label: "1 - 最低 (min)" },
					{ value: "2", label: "2 - 较低 (low)" },
					{ value: "3", label: "3 - 默认 (default)" },
					{ value: "4", label: "4 - 较高 (high)" },
					{ value: "5", label: "5 - 紧急 (urgent)" },
				],
			},
			{
				key: "defaultTags",
				label: "默认标签",
				type: "tags",
				placeholder: "vcpdeck, robot",
				description: "逗号分隔的默认 emoji/标签列表",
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
		return parseNtfyChannelConfig(raw);
	}

	validateSecret(
		raw: unknown,
		config: NotificationChannelConfig,
		requirePresent: boolean,
	): NotificationChannelSecret | null {
		const ntfyCfg = config as NtfyChannelConfig;
		return parseNtfyChannelSecret(raw, ntfyCfg.authType, requirePresent);
	}

	maskConfig(config: NotificationChannelConfig): NotificationChannelConfig {
		return { ...config };
	}

	async send(
		payload: NotificationSendPayload,
		ctx: NotificationSendContext,
	): Promise<NotificationProviderSendResult> {
		const cfg = ctx.config as NtfyChannelConfig;
		const secret = (ctx.secret ?? null) as NtfyChannelSecret | null;
		const endpoint = cfg.serverUrl.replace(/\/+$/, "");

		// 优先级决策：extras.priority > 非 info 显式级别映射 > 渠道默认优先级 > level 默认映射
		let priority: NtfyPriority;
		const extraPriority = payload.extras?.priority;
		if (
			typeof extraPriority === "number" &&
			Number.isInteger(extraPriority) &&
			extraPriority >= 1 &&
			extraPriority <= 5
		) {
			priority = extraPriority as NtfyPriority;
		} else if (payload.level !== "info") {
			priority = mapNotificationLevelToNtfyPriority(payload.level);
		} else {
			priority =
				cfg.defaultPriority ?? mapNotificationLevelToNtfyPriority(payload.level);
		}

		// 标签合并去重（渠道默认 + 单次指定）
		const mergedTags: string[] = [];
		for (const tag of cfg.defaultTags ?? []) {
			if (tag && !mergedTags.includes(tag)) mergedTags.push(tag);
		}
		for (const tag of payload.tags ?? []) {
			if (tag && !mergedTags.includes(tag)) mergedTags.push(tag);
		}

		const jsonBody: Record<string, unknown> = {
			topic: cfg.topic,
			message: payload.body,
			priority,
		};
		if (payload.title) {
			jsonBody.title = payload.title;
		}
		if (mergedTags.length > 0) {
			jsonBody.tags = mergedTags;
		}
		if (payload.clickUrl) {
			jsonBody.click = payload.clickUrl;
		}
		if (payload.markdown !== undefined) {
			jsonBody.markdown = payload.markdown;
		}

		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			Accept: "application/json",
		};
		const secretsToRedact: Array<string | undefined | null> = [
			secret?.token,
			secret?.password,
		];

		if (cfg.authType === "bearer" && secret?.token) {
			headers.Authorization = `Bearer ${secret.token}`;
		} else if (
			cfg.authType === "basic" &&
			cfg.username &&
			secret?.password
		) {
			const encoded = Buffer.from(
				`${cfg.username}:${secret.password}`,
				"utf8",
			).toString("base64");
			secretsToRedact.push(encoded);
			headers.Authorization = `Basic ${encoded}`;
		}

		const timeoutMs =
			cfg.timeoutMs ?? NOTIFICATION_LIMITS.defaultTimeoutMs;

		try {
			const res = await ctx.fetcher(endpoint, {
				method: "POST",
				headers,
				body: JSON.stringify(jsonBody),
				signal: AbortSignal.timeout(timeoutMs),
			});
			const statusCode = res.status;
			const rawText = await res.text().catch(() => "");

			let parsed: Record<string, unknown> | null = null;
			if (rawText) {
				try {
					const obj = JSON.parse(rawText);
					if (typeof obj === "object" && obj !== null && !Array.isArray(obj)) {
						parsed = obj as Record<string, unknown>;
					}
				} catch {
					// 非 JSON 响应按纯文本处理
				}
			}

			if (res.ok) {
				const providerMessageId =
					typeof parsed?.id === "string" && parsed.id.length > 0
						? parsed.id
						: null;
				return {
					ok: true,
					providerMessageId,
					statusCode,
					errorMessage: null,
				};
			}

			const detail =
				typeof parsed?.error === "string" && parsed.error.trim()
					? parsed.error
					: rawText || `HTTP ${statusCode}`;
			return {
				ok: false,
				providerMessageId: null,
				statusCode,
				errorMessage: truncateError(
					redactNotificationText(`ntfy 返回错误 (${statusCode}): ${detail}`, secretsToRedact),
				),
			};
		} catch (error) {
			const rawMsg = error instanceof Error ? error.message : String(error);
			return {
				ok: false,
				providerMessageId: null,
				statusCode: null,
				errorMessage: truncateError(
					redactNotificationText(rawMsg, secretsToRedact),
				),
			};
		}
	}
}
