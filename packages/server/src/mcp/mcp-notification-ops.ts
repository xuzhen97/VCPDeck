/**
 * 统一消息通知系统内建 MCP 工具（ADR-0081）。
 *
 * 将脱敏渠道列表（list_notification_channels）与通知发送（send_notification）
 * 暴露至 `builtin://vcpdeck`。
 */
import {
	MCP_ERROR_CODES,
	NOTIFICATION_LEVELS,
	NotificationProtocolError,
} from "@vcpdeck/shared";
import { mcpServiceError } from "./mcp-crypto.js";
import {
	asOptionalInt,
	asOptionalString,
	asRequiredString,
	requireService,
	type BuiltinOpsContext,
	type BuiltinToolSpec,
} from "./mcp-builtin-types.js";

function mapNotificationMcpError(error: unknown): never {
	if (error instanceof NotificationProtocolError) {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`[${error.code}] ${error.message}`,
			400,
		);
	}
	throw error;
}

export function buildNotificationBuiltinSpecs(
	ctx: BuiltinOpsContext,
): BuiltinToolSpec[] {
	return [
		{
			rawName: "list_notification_channels",
			riskLevel: "read",
			description:
				"列出已配置的消息通知渠道（脱敏视图，不含凭据），返回 id/slug/name/kind/enabled/isDefault/lastTestOk。",
			inputSchema: {
				type: "object",
				properties: {
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: {
						type: "integer",
						description: "每页条数（1–100，默认 20）",
					},
				},
			},
			handler: async (args) => {
				const svc = requireService(ctx.notifications, "NotificationService");
				const page = asOptionalInt(args.page, 1, 1, 1000);
				const pageSize = asOptionalInt(args.pageSize, 20, 1, 100);
				const res = await svc.listChannels(page, pageSize);
				return {
					total: res.total,
					page: res.page,
					pageSize: res.pageSize,
					items: res.items.map((c) => ({
						id: c.id,
						slug: c.slug,
						name: c.name,
						kind: c.kind,
						enabled: c.enabled,
						isDefault: c.isDefault,
						lastTestOk: c.lastTestOk,
						lastTestedAt: c.lastTestedAt,
					})),
				};
			},
		},
		{
			rawName: "send_notification",
			riskLevel: "write",
			description:
				"通过 VCPDeck 统一通知渠道发送一条消息（省略 channel 时自动走默认启用渠道），支持标题、级别、标签、点击链接与 Markdown。",
			inputSchema: {
				type: "object",
				required: ["body"],
				properties: {
					channel: {
						type: "string",
						description: "可选：目标渠道 id 或 slug（省略时使用默认启用渠道）",
					},
					title: { type: "string", description: "可选：消息标题" },
					body: { type: "string", description: "消息正文内容" },
					level: {
						type: "string",
						enum: [...NOTIFICATION_LEVELS],
						description: "可选：通知级别（info | warn | error | urgent，默认 info）",
					},
					tags: {
						type: "array",
						items: { type: "string" },
						description: "可选：标签或 emoji 名称列表",
					},
					clickUrl: {
						type: "string",
						description: "可选：点击通知跳转的 http/https URL",
					},
					markdown: {
						type: "boolean",
						description: "可选：是否按 Markdown 渲染正文",
					},
				},
			},
			handler: async (args, actor) => {
				const svc = requireService(ctx.notifications, "NotificationService");
				const body = asRequiredString(args.body, "body");
				try {
					return await svc.send(
						{
							channel: asOptionalString(args.channel),
							title: asOptionalString(args.title),
							body,
							level: asOptionalString(args.level),
							tags: Array.isArray(args.tags) ? args.tags : undefined,
							clickUrl: asOptionalString(args.clickUrl),
							markdown:
								typeof args.markdown === "boolean"
									? args.markdown
									: undefined,
						},
						{ source: "mcp", actor },
					);
				} catch (error) {
					mapNotificationMcpError(error);
				}
			},
		},
	];
}
