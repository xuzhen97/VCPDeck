import type {
	NotificationChannelConfig,
	NotificationChannelKind,
	NotificationChannelSecret,
	NotificationLevel,
	NotificationProviderMeta,
} from "@vcpdeck/shared";

export interface NotificationSendContext {
	config: NotificationChannelConfig;
	secret: NotificationChannelSecret | null;
	fetcher: typeof globalThis.fetch;
}

export interface NotificationSendPayload {
	title?: string;
	body: string;
	level: NotificationLevel;
	tags?: string[];
	clickUrl?: string;
	markdown?: boolean;
	extras?: Record<string, unknown>;
}

export interface NotificationProviderSendResult {
	ok: boolean;
	providerMessageId: string | null;
	statusCode: number | null;
	errorMessage: string | null;
}

/**
 * 通知渠道 Provider 适配器统一接口（ADR-0081）。
 * 后续新增钉钉 / 微信等渠道时只需实现此接口并注册到 NotificationProviderRegistry。
 */
export interface NotificationProvider {
	readonly kind: NotificationChannelKind;
	readonly meta: NotificationProviderMeta;

	validateConfig(raw: unknown): NotificationChannelConfig;
	validateSecret(
		raw: unknown,
		config: NotificationChannelConfig,
		requirePresent: boolean,
	): NotificationChannelSecret | null;
	maskConfig(config: NotificationChannelConfig): NotificationChannelConfig;
	send(
		payload: NotificationSendPayload,
		ctx: NotificationSendContext,
	): Promise<NotificationProviderSendResult>;
}
