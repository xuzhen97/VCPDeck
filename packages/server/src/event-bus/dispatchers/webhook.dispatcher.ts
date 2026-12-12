import { Inject, Injectable, Optional } from "@nestjs/common";
import { createHmac } from "node:crypto";
import {
	EVENT_BUS_LIMITS,
	type DomainEventInfo,
	type WebhookTargetConfig,
} from "@vcpdeck/shared";

export interface WebhookDispatchResult {
	ok: boolean;
	statusCode?: number;
	summary?: string;
	error?: string;
}

export function signWebhookBody(secret: string, body: string): string {
	return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

@Injectable()
export class WebhookDispatcher {
	constructor(
		@Optional()
		@Inject("VCPDECK_WEBHOOK_FETCH")
		private readonly fetchImpl: typeof fetch = fetch,
	) {}

	async dispatch(
		deliveryId: string,
		subscriptionName: string,
		event: DomainEventInfo,
		config: WebhookTargetConfig,
	): Promise<WebhookDispatchResult> {
		const body = JSON.stringify({
			deliveryId,
			subscription: subscriptionName,
			event,
		});

		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			"User-Agent": "VCPDeck-EventBus/1.0",
			"X-VCPDeck-Delivery-Id": deliveryId,
			"X-VCPDeck-Event-Id": event.id,
			"X-VCPDeck-Event-Domain": event.domain,
			"X-VCPDeck-Event-Type": event.type,
			...(config.headers ?? {}),
		};
		if (config.secret) {
			headers["X-VCPDeck-Signature"] = signWebhookBody(config.secret, body);
		}

		const timeoutMs =
			config.timeoutMs ?? EVENT_BUS_LIMITS.WEBHOOK_TIMEOUT_MS_DEFAULT;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);

		try {
			const res = await this.fetchImpl(config.url, {
				method: "POST",
				headers,
				body,
				signal: controller.signal,
			});
			const text = await res.text().catch(() => "");
			const snippet = text.slice(0, 300);
			if (res.ok) {
				return {
					ok: true,
					statusCode: res.status,
					summary: `HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`,
				};
			}
			return {
				ok: false,
				statusCode: res.status,
				error: `HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`,
			};
		} catch (error) {
			const msg =
				error instanceof Error
					? error.name === "AbortError"
						? `Webhook timeout after ${timeoutMs}ms`
						: error.message
					: String(error);
			return { ok: false, error: msg };
		} finally {
			clearTimeout(timer);
		}
	}
}
