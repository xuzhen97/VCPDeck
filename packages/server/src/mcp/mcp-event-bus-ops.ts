/**
 * 领域事件总线内建 MCP 工具（ADR-0080）。
 *
 * 将事件发布（emit_event）、Pull 队列拉取（pull_events）、消费确认（ack_event / nack_event）
 * 与事件流查询（list_events）暴露至 `builtin://vcpdeck`。
 */
import { EventBusProtocolError, MCP_ERROR_CODES } from "@vcpdeck/shared";
import { mcpServiceError } from "./mcp-crypto.js";
import {
	asOptionalInt,
	asOptionalString,
	asRequiredString,
	requireService,
	type BuiltinOpsContext,
	type BuiltinToolSpec,
} from "./mcp-builtin-types.js";

function mapEventBusMcpError(error: unknown): never {
	if (error instanceof EventBusProtocolError) {
		const status =
			error.code === "EVENT_NOT_FOUND" ||
			error.code === "EVENT_SUBSCRIPTION_NOT_FOUND" ||
			error.code === "EVENT_DELIVERY_NOT_FOUND"
				? 404
				: error.code === "EVENT_SUBSCRIPTION_CONFLICT" ||
						error.code === "EVENT_DELIVERY_STATE_INVALID"
					? 409
					: 400;
		throw mcpServiceError(MCP_ERROR_CODES.INVALID_TOOL_ARGS, `[${error.code}] ${error.message}`, status);
	}
	throw error;
}

export function buildEventBusBuiltinSpecs(
	ctx: BuiltinOpsContext,
): BuiltinToolSpec[] {
	return [
		{
			rawName: "emit_event",
			riskLevel: "write",
			description:
				"向 VCPDeck 领域事件总线发布一条不可变事件（支持业务区 domain、分层主题 type、防抖 dedupeKey 与幂等 idempotencyKey），并按订阅规则自动扇出到 A2A / Pull 队列 / Webhook。",
			inputSchema: {
				type: "object",
				required: ["type"],
				properties: {
					domain: {
						type: "string",
						description: "可选：业务区名称（默认 default，如 system / dev / todo / home）",
					},
					type: {
						type: "string",
						description: "分层主题名（点分格式，如 repo.update_available、client.offline）",
					},
					source: {
						type: "string",
						description: "可选：事件来源标识（默认按当前调用者推导）",
					},
					severity: {
						type: "string",
						enum: ["info", "warn", "critical"],
						description: "可选：事件级别（默认 info）",
					},
					subject: {
						type: "string",
						description: "可选：关联实体标识（如机器 ID、仓库名；开启 orderedBySubject 时按此串行保序）",
					},
					dedupeKey: {
						type: "string",
						description: "可选：冷却防抖与连击计数键（缺省自动用 domain:type:subject）",
					},
					idempotencyKey: {
						type: "string",
						description: "可选：幂等键，重复发布直接返回原事件且不二次扇出",
					},
					correlationId: {
						type: "string",
						description: "可选：链路追踪关联 ID",
					},
					causationId: {
						type: "string",
						description: "可选：因果上游事件 ID",
					},
					hopCount: {
						type: "integer",
						description: "可选：事件派生跳数（防环熔断上限 3）",
					},
					payload: {
						type: "object",
						description: "可选：结构化事件负载对象",
					},
					occurredAt: {
						type: "string",
						description: "可选：ISO8601 发生时间",
					},
				},
			},
			handler: async (args, actor) => {
				const bus = requireService(ctx.eventBus, "EventBusService");
				const payload = {
					...args,
					source:
						asOptionalString(args.source) ??
						(actor.displayName ? `mcp:${actor.displayName}` : "mcp"),
				};
				try {
					return await bus.publish(payload, actor);
				} catch (error) {
					mapEventBusMcpError(error);
				}
			},
		},
		{
			rawName: "pull_events",
			riskLevel: "write",
			description:
				"从指定的 Pull 队列订阅（targetType=pull_queue）批量拉取待消费投递并授予租约（lease）；消费完成后必须调用 ack_event 或 nack_event。",
			inputSchema: {
				type: "object",
				required: ["queue"],
				properties: {
					queue: {
						type: "string",
						description: "Pull 队列订阅的名称或 ID",
					},
					limit: {
						type: "integer",
						description: "可选：单次最大拉取条数（1–50，默认 10）",
					},
					leaseSec: {
						type: "integer",
						description: "可选：租约时长（秒，5–3600，默认按订阅配置或 60s）",
					},
					consumer: {
						type: "string",
						description: "可选：消费者标识（缺省使用当前调用者身份）",
					},
				},
			},
			handler: async (args, actor) => {
				const bus = requireService(ctx.eventBus, "EventBusService");
				const queue = asRequiredString(args.queue, "queue");
				try {
					return await bus.pullQueue(
						queue,
						{
							limit: args.limit,
							leaseSec: args.leaseSec,
							consumer: asOptionalString(args.consumer),
						},
						actor,
					);
				} catch (error) {
					mapEventBusMcpError(error);
				}
			},
		},
		{
			rawName: "ack_event",
			riskLevel: "write",
			description: "确认一条 Pull 队列投递（EventDelivery）已成功消费，终结其租约。",
			inputSchema: {
				type: "object",
				required: ["deliveryId"],
				properties: {
					deliveryId: {
						type: "string",
						description: "投递记录 ID（pull_events 返回的 deliveryId）",
					},
					summary: {
						type: "string",
						description: "可选：消费结果摘要（最多 2000 字符）",
					},
				},
			},
			handler: async (args) => {
				const bus = requireService(ctx.eventBus, "EventBusService");
				const deliveryId = asRequiredString(args.deliveryId, "deliveryId");
				try {
					return await bus.ackDelivery(deliveryId, {
						summary: asOptionalString(args.summary),
					});
				} catch (error) {
					mapEventBusMcpError(error);
				}
			},
		},
		{
			rawName: "nack_event",
			riskLevel: "write",
			description:
				"拒绝一条 Pull 队列投递（EventDelivery），按退避策略重新入队待重试，或直接打入死信（dead=true）。",
			inputSchema: {
				type: "object",
				required: ["deliveryId"],
				properties: {
					deliveryId: {
						type: "string",
						description: "投递记录 ID",
					},
					error: {
						type: "string",
						description: "可选：失败原因说明",
					},
					retryAfterSec: {
						type: "integer",
						description: "可选：显式指定多少秒后重试（0–86400）",
					},
					dead: {
						type: "boolean",
						description: "可选：设为 true 直接转入死信队列，不再重试",
					},
				},
			},
			handler: async (args) => {
				const bus = requireService(ctx.eventBus, "EventBusService");
				const deliveryId = asRequiredString(args.deliveryId, "deliveryId");
				try {
					return await bus.nackDelivery(deliveryId, {
						error: asOptionalString(args.error),
						retryAfterSec: args.retryAfterSec,
						dead: args.dead === true,
					});
				} catch (error) {
					mapEventBusMcpError(error);
				}
			},
		},
		{
			rawName: "list_events",
			riskLevel: "read",
			description: "按业务区、主题前缀、来源、主体或级别分页查询领域事件流。",
			inputSchema: {
				type: "object",
				properties: {
					domain: { type: "string", description: "可选：业务区名称过滤" },
					type: { type: "string", description: "可选：主题精确值或前缀过滤" },
					source: { type: "string", description: "可选：来源过滤" },
					subject: { type: "string", description: "可选：关联实体过滤" },
					severity: {
						type: "string",
						enum: ["info", "warn", "critical"],
						description: "可选：事件级别过滤",
					},
					since: { type: "string", description: "可选：ISO8601 起始时间" },
					page: { type: "integer", description: "可选：页码（默认 1）" },
					pageSize: { type: "integer", description: "可选：每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const bus = requireService(ctx.eventBus, "EventBusService");
				return bus.listEvents({
					domain: asOptionalString(args.domain),
					type: asOptionalString(args.type),
					source: asOptionalString(args.source),
					subject: asOptionalString(args.subject),
					severity: asOptionalString(args.severity),
					since: asOptionalString(args.since),
					page: asOptionalInt(args.page, 1, 1, 1000),
					pageSize: asOptionalInt(args.pageSize, 20, 1, 100),
				});
			},
		},
	];
}
