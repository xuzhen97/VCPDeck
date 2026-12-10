import { Inject, Injectable, Optional } from "@nestjs/common";
import {
	EVENT_BUS_LIMITS,
	type A2aAgentTargetConfig,
	type A2aTask,
	type ActorContext,
	type DomainEventInfo,
} from "@vcpdeck/shared";
import { A2aService } from "../../a2a/a2a.service.js";
import { renderPromptTemplate } from "../event-matcher.js";

export interface A2aDispatchResult {
	ok: boolean;
	taskId?: string;
	summary?: string;
	error?: string;
}

const SYSTEM_EVENT_ACTOR: ActorContext = {
	identityId: "system:event-bus",
	displayName: "event-bus",
	isAdmin: true,
	credentialId: null,
	sessionId: null,
	source: "cli",
	requestId: "event-bus",
};

@Injectable()
export class A2aDispatcher {
	constructor(
		@Optional()
		@Inject(A2aService)
		private readonly a2aService?: A2aService,
	) {}

	async dispatch(
		deliveryId: string,
		subscriptionName: string,
		event: DomainEventInfo,
		config: A2aAgentTargetConfig,
	): Promise<A2aDispatchResult> {
		if (event.hopCount >= EVENT_BUS_LIMITS.MAX_HOP_COUNT) {
			return {
				ok: false,
				error: `A2A loop guard triggered: hopCount=${event.hopCount} >= ${EVENT_BUS_LIMITS.MAX_HOP_COUNT}`,
			};
		}
		if (!this.a2aService) {
			return { ok: false, error: "A2aService 未注入，无法派发 a2a_agent 订阅" };
		}
		const agentId = config.agentId ?? config.agentPlacementId;
		if (!agentId) {
			return { ok: false, error: "a2a_agent 订阅缺少 agentId" };
		}

		const rendered = renderPromptTemplate(config.promptTemplate, event);
		const prompt = [
			`[EventBus Trigger] domain=${event.domain} type=${event.type} severity=${event.severity}`,
			`eventId=${event.id} correlationId=${event.correlationId} nextHopCount=${event.hopCount + 1}`,
			"",
			rendered,
		].join("\n");

		try {
			const resp = await this.a2aService.rpc(
				{
					jsonrpc: "2.0",
					id: `ev_${deliveryId}`,
					method: "SendMessage",
					params: {
						message: {
							messageId: `ev_${deliveryId}`,
							role: "user",
							parts: [{ text: prompt }],
							contextId: `eventbus:${event.correlationId}`,
						},
						metadata: {
							agentId,
							intent: `[Event:${subscriptionName}] ${event.domain}/${event.type}`,
						},
					},
				},
				{ ...SYSTEM_EVENT_ACTOR, requestId: `ev_${deliveryId}` },
			);
			if ("error" in resp) {
				return {
					ok: false,
					error: `A2A RPC error (${resp.error.code}): ${resp.error.message}`,
				};
			}
			const task = resp.result as A2aTask;
			return {
				ok: true,
				taskId: task.id,
				summary: `A2A Task ${task.id} (${task.status.state})`,
			};
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	}
}
