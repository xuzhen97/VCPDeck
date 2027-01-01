/**
 * 内置特化子 Agent 与纠错脚本固化沉淀内建 MCP 工具（ADR-0089）。
 */
import {
	BUILTIN_AGENT_SCOPES,
	LLM_MODEL_TIERS,
	SOLIDIFIED_SCRIPT_RUNTIMES,
	SOLIDIFIED_SCRIPT_STATUSES,
	type BuiltinAgentScope,
	type LlmModelTier,
	type SolidifiedScriptStatus,
} from "@vcpdeck/shared";
import {
	asOptionalInt,
	asOptionalString,
	asRequiredString,
	requireService,
	type BuiltinOpsContext,
	type BuiltinToolSpec,
} from "./mcp-builtin-types.js";

export function buildBuiltinAgentOps(ctx: BuiltinOpsContext): BuiltinToolSpec[] {
	return [
		{
			rawName: "list_llm_providers",
			riskLevel: "read",
			description:
				"列出 VCPDeck 模型分级池（small / balanced / strong / local，脱敏不含密钥），用于为特化子 Agent 选择主模型或升档模型。",
			inputSchema: {
				type: "object",
				properties: {
					tier: {
						type: "string",
						enum: [...LLM_MODEL_TIERS],
						description: "可选：按档位筛选",
					},
					page: { type: "integer" },
					pageSize: { type: "integer" },
				},
			},
			handler: async (args) => {
				const svc = requireService(ctx.llmProviders, "LlmProviderService");
				const tier = asOptionalString(args.tier) as LlmModelTier | undefined;
				return svc.list(
					asOptionalInt(args.page, 1, 1, 1000),
					asOptionalInt(args.pageSize, 20, 1, 100),
					tier,
				);
			},
		},
		{
			rawName: "list_builtin_agents",
			riskLevel: "read",
			description:
				"列出所有内置特化子 Agent（支持按 machine / global 作用域筛选），包含模型绑定、定时 Cron、目标机器与脚本宿主机配置。",
			inputSchema: {
				type: "object",
				properties: {
					scope: { type: "string", enum: [...BUILTIN_AGENT_SCOPES] },
					page: { type: "integer" },
					pageSize: { type: "integer" },
				},
			},
			handler: async (args) => {
				const svc = requireService(ctx.builtinAgents, "BuiltinAgentService");
				const scope = asOptionalString(args.scope) as BuiltinAgentScope | undefined;
				return svc.list(
					asOptionalInt(args.page, 1, 1, 1000),
					asOptionalInt(args.pageSize, 20, 1, 100),
					scope,
				);
			},
		},
		{
			rawName: "create_builtin_agent",
			riskLevel: "write",
			description:
				"创建内置特化子 Agent（自动投影为 A2A adapter=builtin）。machine 作用域绑定目标机；global 作用域可配便宜小模型 + Cron 定时盯盘 + 脚本执行宿主机。",
			inputSchema: {
				type: "object",
				required: ["slug", "name", "scope", "modelProfileId"],
				properties: {
					slug: { type: "string", description: "小写 slug 标识" },
					name: { type: "string", description: "显示名称" },
					description: { type: "string" },
					scope: { type: "string", enum: [...BUILTIN_AGENT_SCOPES] },
					targetClient: {
						type: "string",
						description: "machine 作用域必填：目标 clientId 或机器别名",
					},
					scriptRunnerClient: {
						type: "string",
						description: "固化脚本执行宿主机 clientId 或机器别名（global 推荐指定）",
					},
					modelProfileId: { type: "string", description: "主模型 ID 或 slug" },
					fallbackModelProfileId: {
						type: "string",
						description: "可选：连续出错自动升档模型 ID 或 slug",
					},
					systemPrompt: { type: "string" },
					toolPolicy: { type: "object" },
					budget: { type: "object" },
					escalationPolicy: { type: "object" },
					scheduleCron: { type: "string", description: "5 段 Cron 表达式" },
					scheduleEnabled: { type: "boolean" },
				},
			},
			handler: async (args, actor) => {
				const svc = requireService(ctx.builtinAgents, "BuiltinAgentService");
				const targetClientId = asOptionalString(args.targetClient)
					? await ctx.resolveClientId(asRequiredString(args.targetClient, "targetClient"))
					: undefined;
				const scriptRunnerClientId = asOptionalString(args.scriptRunnerClient)
					? await ctx.resolveClientId(
							asRequiredString(args.scriptRunnerClient, "scriptRunnerClient"),
						)
					: undefined;
				return svc.create(
					{
						slug: args.slug,
						name: args.name,
						...(args.description !== undefined ? { description: args.description } : {}),
						scope: args.scope,
						...(targetClientId ? { targetClientId } : {}),
						...(scriptRunnerClientId ? { scriptRunnerClientId } : {}),
						modelProfileId: args.modelProfileId,
						...(args.fallbackModelProfileId !== undefined
							? { fallbackModelProfileId: args.fallbackModelProfileId }
							: {}),
						...(args.systemPrompt !== undefined ? { systemPrompt: args.systemPrompt } : {}),
						...(args.toolPolicy !== undefined ? { toolPolicy: args.toolPolicy } : {}),
						...(args.budget !== undefined ? { budget: args.budget } : {}),
						...(args.escalationPolicy !== undefined
							? { escalationPolicy: args.escalationPolicy }
							: {}),
						...(args.scheduleCron !== undefined ? { scheduleCron: args.scheduleCron } : {}),
						...(args.scheduleEnabled !== undefined
							? { scheduleEnabled: args.scheduleEnabled }
							: {}),
					},
					actor,
				);
			},
		},
		{
			rawName: "trigger_builtin_agent",
			riskLevel: "write",
			description:
				"异步触发指定内置特化子 Agent 执行专项任务，立即返回 taskId；之后可间隔调用 get_task / get_task_events 巡查进度。",
			inputSchema: {
				type: "object",
				required: ["agent"],
				properties: {
					agent: { type: "string", description: "特化子 Agent ID 或 slug" },
					intent: { type: "string", description: "可选：任务意图" },
					message: { type: "string", description: "可选：派发指令正文" },
					contextId: { type: "string" },
				},
			},
			handler: async (args, actor) => {
				const rt = requireService(
					ctx.builtinRuntime,
					"BuiltinAgentRuntimeService",
				);
				return rt.triggerSpec(
					asRequiredString(args.agent, "agent"),
					{
						intent: asOptionalString(args.intent),
						message: asOptionalString(args.message),
						contextId: asOptionalString(args.contextId),
					},
					actor,
				);
			},
		},
		{
			rawName: "steer_builtin_agent",
			riskLevel: "write",
			description:
				"向正在运行或等待输入的内置特化子 Agent Task 注入中途纠偏/答复消息，不中断原有上下文。",
			inputSchema: {
				type: "object",
				required: ["taskId", "message"],
				properties: {
					taskId: { type: "string" },
					message: { type: "string" },
				},
			},
			handler: async (args) => {
				const rt = requireService(
					ctx.builtinRuntime,
					"BuiltinAgentRuntimeService",
				);
				await rt.steerOrContinue(
					asRequiredString(args.taskId, "taskId"),
					asRequiredString(args.message, "message"),
				);
				return { steered: true };
			},
		},
		{
			rawName: "get_builtin_agent_state",
			riskLevel: "read",
			description: "查看内置特化子 Agent 的持久化状态 KV（如信息流游标、去重记录）。",
			inputSchema: {
				type: "object",
				required: ["agent"],
				properties: {
					agent: { type: "string", description: "Agent ID 或 slug" },
					key: { type: "string", description: "可选：指定键名；省略则列出全部" },
				},
			},
			handler: async (args) => {
				const svc = requireService(ctx.builtinAgents, "BuiltinAgentService");
				const agent = asRequiredString(args.agent, "agent");
				const key = asOptionalString(args.key);
				if (key) return svc.getState(agent, key);
				return svc.listStates(agent);
			},
		},
		{
			rawName: "set_builtin_agent_state",
			riskLevel: "write",
			description: "写入或更新内置特化子 Agent 的持久化状态 KV。",
			inputSchema: {
				type: "object",
				required: ["agent", "key", "value"],
				properties: {
					agent: { type: "string" },
					key: { type: "string" },
					value: {},
				},
			},
			handler: async (args, actor) => {
				const svc = requireService(ctx.builtinAgents, "BuiltinAgentService");
				return svc.setState(
					asRequiredString(args.agent, "agent"),
					{ key: args.key, value: args.value },
					actor,
				);
			},
		},
		{
			rawName: "list_solidified_scripts",
			riskLevel: "read",
			description:
				"列出纠错固化沉淀脚本（支持按 draft 待审批 / active 已生效 / deprecated 筛选）。",
			inputSchema: {
				type: "object",
				properties: {
					agentSpecId: { type: "string" },
					status: { type: "string", enum: [...SOLIDIFIED_SCRIPT_STATUSES] },
					runnerClient: { type: "string" },
					page: { type: "integer" },
					pageSize: { type: "integer" },
				},
			},
			handler: async (args) => {
				const svc = requireService(
					ctx.solidifiedScripts,
					"SolidifiedScriptService",
				);
				const runnerClientId = asOptionalString(args.runnerClient)
					? await ctx.resolveClientId(
							asRequiredString(args.runnerClient, "runnerClient"),
						)
					: undefined;
				return svc.list(
					{
						agentSpecId: asOptionalString(args.agentSpecId),
						status: asOptionalString(args.status) as
							| SolidifiedScriptStatus
							| undefined,
						runnerClientId,
					},
					asOptionalInt(args.page, 1, 1, 1000),
					asOptionalInt(args.pageSize, 20, 1, 100),
				);
			},
		},
		{
			rawName: "get_solidified_script",
			riskLevel: "read",
			description: "查看固化脚本详情、全部历史版本源码、SHA-256 与回放验证证据。",
			inputSchema: {
				type: "object",
				required: ["scriptId"],
				properties: { scriptId: { type: "string" } },
			},
			handler: async (args) => {
				const svc = requireService(
					ctx.solidifiedScripts,
					"SolidifiedScriptService",
				);
				return svc.get(asRequiredString(args.scriptId, "scriptId"));
			},
		},
		{
			rawName: "propose_solidified_script",
			riskLevel: "write",
			description:
				"提交或迭代一个固化脚本草案（draft），在指定执行机 Client 上落地并在沙箱外以 JSON stdin 传参自动回放验证。",
			inputSchema: {
				type: "object",
				required: ["agentSpecId", "slug", "name", "runtime", "sourceCode"],
				properties: {
					agentSpecId: { type: "string", description: "归属特化子 Agent ID 或 slug" },
					slug: { type: "string" },
					name: { type: "string" },
					summary: { type: "string" },
					runnerClient: { type: "string", description: "可选：覆盖执行机" },
					runtime: { type: "string", enum: [...SOLIDIFIED_SCRIPT_RUNTIMES] },
					sourceCode: { type: "string" },
					verifyArgs: { type: "object" },
					outputHint: { type: "string" },
					changeNote: { type: "string" },
					autoVerify: { type: "boolean" },
				},
			},
			handler: async (args, actor) => {
				const svc = requireService(
					ctx.solidifiedScripts,
					"SolidifiedScriptService",
				);
				const runnerClientId = asOptionalString(args.runnerClient)
					? await ctx.resolveClientId(
							asRequiredString(args.runnerClient, "runnerClient"),
						)
					: undefined;
				return svc.proposeDraft(
					{
						agentSpecId: args.agentSpecId,
						slug: args.slug,
						name: args.name,
						...(args.summary !== undefined ? { summary: args.summary } : {}),
						...(runnerClientId ? { runnerClientId } : {}),
						runtime: args.runtime,
						sourceCode: args.sourceCode,
						...(args.verifyArgs !== undefined
							? { verifyArgs: args.verifyArgs }
							: {}),
						...(args.outputHint !== undefined
							? { outputHint: args.outputHint }
							: {}),
						...(args.changeNote !== undefined
							? { changeNote: args.changeNote }
							: {}),
						...(args.autoVerify !== undefined
							? { autoVerify: args.autoVerify }
							: {}),
					},
					actor,
				);
			},
		},
		{
			rawName: "verify_solidified_script",
			riskLevel: "write",
			description: "在指定执行机上用测试入参重新回放验证固化脚本版本。",
			inputSchema: {
				type: "object",
				required: ["scriptId"],
				properties: {
					scriptId: { type: "string" },
					version: { type: "integer" },
					args: { type: "object" },
					timeoutSeconds: { type: "integer" },
				},
			},
			handler: async (args, actor) => {
				const svc = requireService(
					ctx.solidifiedScripts,
					"SolidifiedScriptService",
				);
				return svc.verifyVersion(
					asRequiredString(args.scriptId, "scriptId"),
					{
						...(args.version !== undefined ? { version: args.version } : {}),
						...(args.args !== undefined ? { args: args.args } : {}),
						...(args.timeoutSeconds !== undefined
							? { timeoutSeconds: args.timeoutSeconds }
							: {}),
					},
					actor,
				);
			},
		},
		{
			rawName: "approve_solidified_script",
			riskLevel: "write",
			description:
				"审批转正已通过验证的固化脚本版本（1A 门禁），自动同步至执行机 Feature 目录并纳入子 Agent 快路径工具。",
			inputSchema: {
				type: "object",
				required: ["scriptId"],
				properties: {
					scriptId: { type: "string" },
					version: { type: "integer" },
				},
			},
			handler: async (args, actor) => {
				const svc = requireService(
					ctx.solidifiedScripts,
					"SolidifiedScriptService",
				);
				return svc.approveVersion(
					asRequiredString(args.scriptId, "scriptId"),
					...(args.version !== undefined ? [{ version: args.version }] : [{}]),
					actor,
				);
			},
		},
		{
			rawName: "rollback_solidified_script",
			riskLevel: "write",
			description: "将固化脚本回滚到指定历史已验证版本。",
			inputSchema: {
				type: "object",
				required: ["scriptId", "targetVersion"],
				properties: {
					scriptId: { type: "string" },
					targetVersion: { type: "integer" },
				},
			},
			handler: async (args, actor) => {
				const svc = requireService(
					ctx.solidifiedScripts,
					"SolidifiedScriptService",
				);
				return svc.rollbackVersion(
					asRequiredString(args.scriptId, "scriptId"),
					{ targetVersion: args.targetVersion },
					actor,
				);
			},
		},
		{
			rawName: "run_solidified_script",
			riskLevel: "write",
			description: "直接运行已审批转正的固化脚本（跳过大模型探索，直接走确定性快路径）。",
			inputSchema: {
				type: "object",
				required: ["scriptId"],
				properties: {
					scriptId: { type: "string" },
					args: { type: "object" },
					timeoutSeconds: { type: "integer" },
				},
			},
			handler: async (args, actor) => {
				const svc = requireService(
					ctx.solidifiedScripts,
					"SolidifiedScriptService",
				);
				return svc.executeActive(
					asRequiredString(args.scriptId, "scriptId"),
					{
						...(args.args !== undefined ? { args: args.args } : {}),
						...(args.timeoutSeconds !== undefined
							? { timeoutSeconds: args.timeoutSeconds }
							: {}),
					},
					actor,
				);
			},
		},
	];
}
