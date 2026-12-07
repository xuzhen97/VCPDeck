/**
 * VCPToolBox 记忆与 OneRing 内建 MCP 工具（ADR-0077）。
 *
 * 将 RiverMemo 检索、DailyNote 写入与 OneRing 跨端流水读写接入 `builtin://vcpdeck`。
 */
import {
	asOptionalString,
	requireService,
	type BuiltinOpsContext,
	type BuiltinToolSpec,
} from "./mcp-builtin-types.js";

export function buildVcpBridgeBuiltinSpecs(
	ctx: BuiltinOpsContext,
): BuiltinToolSpec[] {
	return [
		{
			rawName: "vcp_agents",
			riskLevel: "read",
			description:
				"只读查询已绑定的 VCP Agent 角色清单、关联日记本、同步策略与角色人设提示词（personaText）。",
			inputSchema: {
				type: "object",
				properties: {
					agentName: {
						type: "string",
						description: "可选：指定某个 VCP Agent 名称或 ID；不传则列出所有已启用绑定",
					},
				},
			},
			handler: async (args, actor) => {
				const vcp = requireService(ctx.vcpBridge, "VcpBridgeService");
				const agentName = asOptionalString(args.agentName);
				if (agentName) {
					return vcp.getAgent(agentName, actor);
				}
				return vcp.listAgents({ enabledOnly: true, page: 1, pageSize: 100 }, actor);
			},
		},
		{
			rawName: "vcp_memory_search",
			riskLevel: "read",
			description:
				"只读检索 VCPToolBox RiverMemo 长期日记记忆（可按 agentName 自动匹配绑定日记本与默认召回参数）。",
			inputSchema: {
				type: "object",
				required: ["query"],
				properties: {
					query: { type: "string", description: "语义检索文本" },
					agentName: { type: "string", description: "可选：VCP Agent 名称" },
					diaries: {
						type: "array",
						items: { type: "string" },
						description: "可选：覆盖要检索的日记本列表",
					},
					k: { type: "integer", description: "可选：召回条数（1..100）" },
					associate: { type: "boolean", description: "是否开启图谱联想召回" },
					coreTags: {
						type: "array",
						items: { type: "string" },
						description: "可选：核心标签锚点",
					},
					metaThinking: {
						description: "可选：MetaThinking 配置对象或布尔开关",
					},
					conversation: {
						type: "array",
						description: "可选：近期对话历史消息（user/assistant/system），用于上下文混合召回",
						items: {
							type: "object",
							required: ["role", "content"],
							properties: {
								role: {
									type: "string",
									enum: ["user", "assistant", "system"],
								},
								content: { type: "string" },
							},
						},
					},
				},
			},
			handler: async (args, actor) => {
				const vcp = requireService(ctx.vcpBridge, "VcpBridgeService");
				return vcp.searchMemory(args, actor);
			},
		},
		{
			rawName: "vcp_diary_write",
			riskLevel: "write",
			description:
				"通过 VCPToolBox DailyNote 创建新日记或局部更新已有日记（遵循 Agent 绑定与 autoDiaryEnabled 策略）。",
			inputSchema: {
				type: "object",
				required: ["agentName"],
				properties: {
					agentName: { type: "string", description: "目标 VCP Agent 名称" },
					mode: {
						type: "string",
						enum: ["create", "update"],
						description: "写入模式，默认 create",
					},
					folder: { type: "string", description: "可选：日记目录（默认 agent maid）" },
					date: { type: "string", description: "可选：日期 YYYY-MM-DD" },
					title: { type: "string", description: "可选：文件名标题" },
					content: { type: "string", description: "create 模式下必填正文" },
					tags: {
						type: "array",
						items: { type: "string" },
						description: "create 模式下必填标签数组",
					},
					target: { type: "string", description: "update 模式下需替换的原文本（>=15字符）" },
					replace: { type: "string", description: "update 模式下替换后的文本" },
				},
			},
			handler: async (args, actor) => {
				const vcp = requireService(ctx.vcpBridge, "VcpBridgeService");
				return vcp.writeDiary(args, actor);
			},
		},
		{
			rawName: "vcp_onering_read",
			riskLevel: "read",
			description:
				"读取目标 VCP Agent 的 OneRing 近期跨端流水与摘要（聚合 VCPChat / Antigravity / VCPDeck 来源）。",
			inputSchema: {
				type: "object",
				required: ["agentName"],
				properties: {
					agentName: { type: "string", description: "目标 VCP Agent 名称" },
					limit: { type: "integer", description: "返回条数（1..50）" },
					sinceId: {
						type: "integer",
						description: "可选：仅返回 id 大于该水位的跨端增量消息",
					},
					excludeSource: {
						type: "string",
						description: "可选：过滤指定 frontendSource（避免本端消息回声）",
					},
				},
			},
			handler: async (args, actor) => {
				const vcp = requireService(ctx.vcpBridge, "VcpBridgeService");
				return vcp.readOneRing(args, actor);
			},
		},
		{
			rawName: "vcp_onering_sync",
			riskLevel: "write",
			description:
				"向目标 VCP Agent 的 OneRing 跨端流水记录一条精炼会话或任务摘要（默认标注来源 VCPDeck）。",
			inputSchema: {
				type: "object",
				required: ["agentName"],
				properties: {
					agentName: { type: "string", description: "目标 VCP Agent 名称" },
					userText: { type: "string", description: "用户侧或任务派发摘要" },
					assistantText: { type: "string", description: "助手侧结果或结论摘要" },
					senderName: { type: "string", description: "可选：发送者署名" },
					frontendSource: { type: "string", description: "可选：来源端标识（默认 VCPDeck）" },
					maxRecords: { type: "integer", description: "可选：滚动保留条数上限" },
				},
			},
			handler: async (args, actor) => {
				const vcp = requireService(ctx.vcpBridge, "VcpBridgeService");
				return vcp.recordOneRing(args, actor);
			},
		},
	];
}
