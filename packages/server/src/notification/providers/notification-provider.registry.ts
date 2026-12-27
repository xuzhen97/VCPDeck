import { Injectable, Optional } from "@nestjs/common";
import {
	NOTIFICATION_ERROR_CODES,
	type NotificationProviderMeta,
} from "@vcpdeck/shared";
import { mcpServiceError } from "../../mcp/mcp-crypto.js";
import type { NotificationProvider } from "./notification-provider.interface.js";
import { NtfyNotificationProvider } from "./ntfy.provider.js";
import { QqbotNotificationProvider } from "./qqbot.provider.js";

/**
 * 通知渠道 Provider 注册表（ADR-0081）。
 * 通过 kind 路由到具体适配器；新增渠道只需注册新 Provider。
 */
@Injectable()
export class NotificationProviderRegistry {
	private readonly providers = new Map<string, NotificationProvider>();

	constructor(@Optional() customProviders?: NotificationProvider[]) {
		const list = customProviders ?? [
			new NtfyNotificationProvider(),
			new QqbotNotificationProvider(),
		];
		for (const provider of list) {
			this.providers.set(provider.kind, provider);
		}
	}

	has(kind: string): boolean {
		return this.providers.has(kind);
	}

	get(kind: string): NotificationProvider {
		const provider = this.providers.get(kind);
		if (!provider) {
			throw mcpServiceError(
				NOTIFICATION_ERROR_CODES.UNSUPPORTED_KIND,
				`不支持的通知渠道类型: ${kind}`,
				400,
			);
		}
		return provider;
	}

	listMeta(): NotificationProviderMeta[] {
		return Array.from(this.providers.values()).map((p) => p.meta);
	}
}
