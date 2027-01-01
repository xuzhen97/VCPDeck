/**
 * 内置特化子 Agent 轻量执行引擎（ADR-0089）。
 *
 * 严格驻留 Server 侧做轻量 ReAct 编排：
 * - 不在 Server 本机跑业务脚本或拉浏览器，所有机器操作与固化脚本均派发至指定 Client；
 * - 接入既有 A2A Task 域（adapter="builtin"），支持异步巡查、结构化进度快照、预算护栏、
 *   中途纠偏（Steer）、input-required 暂停与恢复、AbortSignal 取消与 EventBus/通知联动；
 * - 自动注入所属特化 Agent 已审批转正的固化脚本（`script__<slug>`）作为快路径工具。
 */

import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
	type ActorContext,
	BUILTIN_AGENT_ERROR_CODES,
	BUILTIN_AGENT_LIMITS,
	type BuiltinAgentBudget,
	type BuiltinAgentEscalationPolicy,
	type BuiltinAgentProgressSnapshot,
	type BuiltinAgentSpecInfo,
	type BuiltinAgentToolPolicy,
	JobStatus,
	JobType,
	type ResolvedAgentPlacement,
} from "@vcpdeck/shared";
import { EventBusService } from "../event-bus/event-bus.service.js";
import { ClientGateway } from "../events/client.gateway.js";
import { FeatureService } from "../feature/feature.service.js";
import { JobService } from "../job/job.service.js";
import {
	invokeLlmChat,
	type LlmMessage,
	type LlmToolDefinition,
} from "../llm-provider/llm-client.js";
import { LlmProviderService } from "../llm-provider/llm-provider.service.js";
import { mcpServiceError } from "../mcp/mcp-crypto.js";
import { McpGatewayService } from "../mcp/mcp-gateway.service.js";
import { NotificationService } from "../notification/notification.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { SolidifiedScriptService } from "../solidified-script/solidified-script.service.js";
import { TaskService } from "../task/task.service.js";
import { TaskAuditService } from "../task/task-audit.service.js";
import { BuiltinAgentService } from "./builtin-agent.service.js";

const TERMINAL_JOB_STATUSES = new Set<string>([
	JobStatus.DONE,
	JobStatus.ERROR,
	JobStatus.CANCELLED,
	JobStatus.DISCONNECTED,
]);

interface ActiveBuiltinRun {
	taskId: string;
	attemptId: string;
	specId: string;
	abortController: AbortController;
	pendingSteers: string[];
	waitingInputResolver?: (answerText: string) => void;
}

interface ToolEntry {
	definition: LlmToolDefinition;
	execute: (args: Record<string, unknown>) => Promise<string>;
}

function globMatch(pattern: string, candidate: string): boolean {
	if (pattern === "*") return true;
	const escaped = pattern
		.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
		.replace(/\*/g, ".*");
	return new RegExp(`^${escaped}$`).test(candidate);
}

function truncateText(text: string, maxBytes: number): string {
	const buf = Buffer.from(text, "utf8");
	if (buf.byteLength <= maxBytes) return text;
	const sliced = buf.subarray(0, Math.max(64, maxBytes - 48)).toString("utf8");
	return `${sliced}\n...[已按预算截断，原长 ${buf.byteLength} 字节]`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) {
			resolve();
			return;
		}
		const t = setTimeout(resolve, ms);
		signal?.addEventListener(
			"abort",
			() => {
				clearTimeout(t);
				resolve();
			},
			{ once: true },
		);
	});
}

@Injectable()
export class BuiltinAgentRuntimeService {
	private readonly activeRuns = new Map<string, ActiveBuiltinRun>();
	private readonly maxConcurrent: number;

	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(BuiltinAgentService) private readonly specs: BuiltinAgentService,
		@Inject(LlmProviderService) private readonly llms: LlmProviderService,
		@Inject(TaskService) private readonly tasks: TaskService,
		@Optional() @Inject(TaskAuditService) private readonly audit?: TaskAuditService,
		@Optional()
		@Inject(SolidifiedScriptService)
		private readonly scripts?: SolidifiedScriptService,
		@Optional() @Inject(JobService) private readonly jobs?: JobService,
		@Optional() @Inject(ClientGateway) private readonly gateway?: ClientGateway,
		@Optional() @Inject(FeatureService) private readonly features?: FeatureService,
		@Optional()
		@Inject(McpGatewayService)
		private readonly mcpGateway?: McpGatewayService,
		@Optional() @Inject(EventBusService) private readonly eventBus?: EventBusService,
		@Optional()
		@Inject(NotificationService)
		private readonly notifications?: NotificationService,
	) {
		const envLimit = Number(process.env.VCPDECK_BUILTIN_AGENT_MAX_CONCURRENT);
		this.maxConcurrent =
			Number.isInteger(envLimit) && envLimit >= 1
				? envLimit
				: BUILTIN_AGENT_LIMITS.defaultGlobalConcurrency;
	}

	/** 返回当前并发运行中的内置子 Agent 数量。 */
	getActiveRunCount(): number {
		return this.activeRuns.size;
	}

	/** 由 TaskDispatchService 路由调起：启动一个内置特化子 Agent Task。 */
	async startTask(
		taskId: string,
		placement: ResolvedAgentPlacement,
		prompt: string,
	): Promise<void> {
		if (!placement.builtinSpecId) {
			throw mcpServiceError(
				BUILTIN_AGENT_ERROR_CODES.NOT_FOUND,
				`Placement ${placement.id} 缺少关联 builtinSpecId`,
				400,
			);
		}
		if (this.activeRuns.size >= this.maxConcurrent) {
			await this.tasks
				.transition(taskId, "failed", {
					errorCode: BUILTIN_AGENT_ERROR_CODES.CONCURRENCY_EXCEEDED,
					errorMessage: `内置子 Agent 全局并发已达上限 (${this.maxConcurrent})`,
				})
				.catch(() => undefined);
			throw mcpServiceError(
				BUILTIN_AGENT_ERROR_CODES.CONCURRENCY_EXCEEDED,
				`内置子 Agent 全局并发已达上限 (${this.maxConcurrent})`,
				429,
			);
		}

		const spec = await this.specs.get(placement.builtinSpecId);
		const attempt = await this.tasks.createAttempt(taskId, "builtin");
		const abortController = new AbortController();
		const run: ActiveBuiltinRun = {
			taskId,
			attemptId: attempt.attemptId,
			specId: spec.id,
			abortController,
			pendingSteers: [],
		};
		this.activeRuns.set(taskId, run);
		await this.tasks.transition(taskId, "working");
		await this.recordAudit(taskId, "task.routed", "summary", {
			attemptId: attempt.attemptId,
			agentId: spec.slug,
			scope: spec.scope,
			modelProfileId: spec.modelProfileId,
		});

		await this.prisma.builtinAgentSpec
			.update({
				where: { id: spec.id },
				data: { lastRunTaskId: taskId },
			})
			.catch(() => undefined);

		void this.executeLoop(run, spec, prompt);
	}

	/** 中途纠偏（Steer）或回答 input-required：向正在运行的任务注入指令。 */
	async steerOrContinue(taskId: string, message: string): Promise<void> {
		const run = this.activeRuns.get(taskId);
		if (!run) {
			throw mcpServiceError(
				BUILTIN_AGENT_ERROR_CODES.NOT_FOUND,
				`未找到运行中的内置子 Agent 任务: ${taskId}`,
				404,
			);
		}
		await this.recordAudit(taskId, "human.intervention", "summary", {
			chars: message.length,
		});
		if (run.waitingInputResolver) {
			const resolver = run.waitingInputResolver;
			run.waitingInputResolver = undefined;
			await this.tasks.transition(taskId, "working").catch(() => undefined);
			resolver(message);
			return;
		}
		run.pendingSteers.push(message);
	}

	/** 取消正在运行的内置子 Agent 任务。 */
	async cancelTask(taskId: string): Promise<void> {
		const run = this.activeRuns.get(taskId);
		if (!run) return;
		run.abortController.abort(new Error("Task canceled by caller"));
		if (run.waitingInputResolver) {
			const resolver = run.waitingInputResolver;
			run.waitingInputResolver = undefined;
			resolver("[CANCELLED]");
		}
	}

	/** 创建并异步启动一个特化子 Agent Task（供手动触发与 Cron 调度复用）。 */
	async triggerSpec(
		specIdOrSlug: string,
		input: { message?: string; intent?: string; contextId?: string },
		actor: ActorContext,
	): Promise<{ taskId: string; agentSlug: string }> {
		const spec = await this.specs.get(specIdOrSlug);
		if (!spec.enabled) {
			throw mcpServiceError(
				"AGENT_DISABLED",
				`特化子 Agent 已禁用: ${spec.slug}`,
				409,
			);
		}
		const intent =
			input.intent?.trim() ||
			`执行特化子 Agent「${spec.name}」例行任务`;
		const messageText =
			input.message?.trim() ||
			`请按预设职责开始执行「${spec.name}」。如有已固化的 active 脚本优先运行快路径；执行结束后汇报简明结论。`;

		const task = await this.tasks.createTask(
			{
				agentId: spec.slug,
				intent,
				acceptanceCriteria: [],
				constraints: {},
				...(input.contextId ? { contextId: input.contextId } : {}),
			},
			actor,
		);
		await this.recordAudit(task.id, "task.created", "summary", {
			agentId: spec.slug,
			triggeredBy: actor.source ?? "api",
		});
		await this.tasks.appendUserTurn(
			task.id,
			{
				messageId: `msg_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
				role: "user",
				parts: [{ text: messageText }],
			},
			actor,
		);
		await this.startTask(
			task.id,
			{
				id: spec.placementId ?? spec.id,
				agentId: spec.slug,
				adapter: "builtin",
				clientId: spec.targetClientId,
				builtinSpecId: spec.id,
				command: "builtin",
				args: [],
				cwd: ".",
				workspaceRoots: [],
				skills: [`builtin:${spec.scope}`],
			},
			messageText,
		);
		return { taskId: task.id, agentSlug: spec.slug };
	}

	private async executeLoop(
		run: ActiveBuiltinRun,
		spec: BuiltinAgentSpecInfo,
		initialPrompt: string,
	): Promise<void> {
		const startedAt = Date.now();
		const deadline = startedAt + spec.budget.maxDurationSec * 1000;
		const actor: ActorContext = {
			identityId: `builtin-agent:${spec.id}`,
			displayName: `BuiltinAgent(${spec.slug})`,
			isAdmin: false,
			credentialId: null,
			sessionId: null,
			source: "cli",
			requestId: run.taskId,
		};

		try {
			const activeScripts = this.scripts
				? await this.scripts.listActiveForAgent(spec.id)
				: [];
			const toolsMap = await this.buildTools(run, spec, activeScripts, actor);
			const toolDefs = Array.from(toolsMap.values()).map((t) => t.definition);

			let currentModel = await this.llms.resolveRuntimeSpec(spec.modelProfileId);
			let escalatedModel = false;
			let consecutiveErrors = 0;

			const systemPrompt = this.buildSystemPrompt(spec, activeScripts);
			const messages: LlmMessage[] = [
				{ role: "system", content: systemPrompt },
				{ role: "user", content: initialPrompt },
			];

			let finalReply = "";

			for (let step = 1; step <= spec.budget.maxSteps; step++) {
				if (run.abortController.signal.aborted) {
					await this.settleCanceled(run, spec);
					return;
				}
				if (Date.now() > deadline) {
					await this.settleFailed(
						run,
						spec,
						"BUILTIN_AGENT_TIMEOUT",
						`执行耗时超过预算上限 (${spec.budget.maxDurationSec}s)`,
					);
					return;
				}

				// 注入主 Agent / 操作者发送的中途纠偏指令
				while (run.pendingSteers.length > 0) {
					const steerMsg = run.pendingSteers.shift()!;
					messages.push({
						role: "user",
						content: `[主 Agent / 操作者中途纠偏指令]\n${steerMsg}`,
					});
				}

				const res = await invokeLlmChat({
					protocol: currentModel.protocol,
					baseUrl: currentModel.baseUrl,
					model: currentModel.model,
					apiKey: currentModel.apiKey,
					messages,
					tools: toolDefs,
					maxOutputTokens: currentModel.maxOutputTokens,
					temperature: currentModel.temperature,
					reasoningEffort: currentModel.reasoningEffort,
					timeoutMs: Math.min(
						currentModel.timeoutMs,
						Math.max(5000, deadline - Date.now()),
					),
					signal: run.abortController.signal,
					fetcher: currentModel.fetcher,
				});

				if (res.toolCalls.length === 0) {
					finalReply = res.text.trim() || "任务执行完成（无额外文本输出）。";
					break;
				}

				messages.push({
					role: "assistant",
					content: res.text,
					toolCalls: res.toolCalls,
				});

				for (const tc of res.toolCalls) {
					if (run.abortController.signal.aborted) {
						await this.settleCanceled(run, spec);
						return;
					}
					await this.recordAudit(run.taskId, "tool_call", "structured", {
						step,
						tool: tc.name,
						model: currentModel.slug,
					});

					const entry = toolsMap.get(tc.name);
					let toolOutput: string;
					let isToolError = false;
					if (!entry) {
						toolOutput = JSON.stringify({
							error: `未知或未授权的工具: ${tc.name}`,
						});
						isToolError = true;
					} else {
						try {
							const rawOut = await entry.execute(tc.arguments);
							toolOutput = truncateText(rawOut, spec.budget.maxToolOutputBytes);
						} catch (err) {
							isToolError = true;
							toolOutput = truncateText(
								JSON.stringify({
									error: err instanceof Error ? err.message : String(err),
								}),
								spec.budget.maxToolOutputBytes,
							);
						}
					}

					if (isToolError) {
						consecutiveErrors++;
						if (
							consecutiveErrors >= 2 &&
							!escalatedModel &&
							spec.fallbackModelProfileId
						) {
							try {
								currentModel = await this.llms.resolveRuntimeSpec(
									spec.fallbackModelProfileId,
								);
								escalatedModel = true;
								await this.recordAudit(run.taskId, "model.escalated", "summary", {
									toModel: currentModel.slug,
									reason: `连续 ${consecutiveErrors} 次工具错误自动升档`,
								});
							} catch {
								// 升档模型不可用则继续使用当前模型
							}
						}
						if (consecutiveErrors >= spec.budget.maxConsecutiveErrors) {
							await this.settleFailed(
								run,
								spec,
								"BUILTIN_AGENT_ERROR_LIMIT",
								`连续工具调用失败 ${consecutiveErrors} 次，触发安全熔断。最后错误: ${toolOutput.slice(0, 300)}`,
							);
							return;
						}
					} else {
						consecutiveErrors = 0;
					}

					messages.push({
						role: "tool",
						toolCallId: tc.id,
						toolName: tc.name,
						content: toolOutput,
					});
				}

				if (step === spec.budget.maxSteps) {
					finalReply = `已达到最大执行步数上限 (${spec.budget.maxSteps})，请检查任务事件与进度快照。`;
				}
			}

			await this.settleCompleted(run, spec, finalReply);
		} catch (error) {
			if (run.abortController.signal.aborted) {
				await this.settleCanceled(run, spec);
				return;
			}
			await this.settleFailed(
				run,
				spec,
				"BUILTIN_AGENT_RUNTIME_ERROR",
				error instanceof Error ? error.message : String(error),
			);
		}
	}

	private buildSystemPrompt(
		spec: BuiltinAgentSpecInfo,
		activeScripts: Array<{
			script: { id: string; slug: string; name: string; summary: string; runtime: string };
			version: { version: number; outputHint: string };
		}>,
	): string {
		const sections: string[] = [
			`你是 VCPDeck 内置特化子 Agent「${spec.name}」（slug: ${spec.slug}，作用域: ${spec.scope}）。`,
		];
		if (spec.targetClientId) {
			sections.push(`- 绑定的目标机器 Client ID: ${spec.targetClientId}`);
		}
		if (spec.scriptRunnerClientId) {
			sections.push(`- 固化脚本执行宿主机 Client ID: ${spec.scriptRunnerClientId}`);
		}
		if (spec.systemPrompt.trim()) {
			sections.push(`\n## 专项职责与指令\n${spec.systemPrompt.trim()}`);
		}
		sections.push(
			`\n## 运行纪律\n` +
				`1. 复杂任务请先用 report_progress 汇报简明进度快照，便于主 Agent 定时巡查。\n` +
				`2. 若拥有状态 KV 需求（如信息流游标、上次处理的 ID），务必通过 state_get / state_set 读写持久化游标。\n` +
				`3. 遇到无法自行决断的高风险或歧义情况，调用 request_human_input 暂停并向主 Agent/主人提问。\n` +
				`4. 预算限制：最多 ${spec.budget.maxSteps} 步 / ${spec.budget.maxDurationSec} 秒，输出保持高信息密度。`,
		);
		if (activeScripts.length > 0) {
			const lines = activeScripts.map(
				(s) =>
					`- \`script__${s.script.slug}\` (v${s.version.version}, ${s.script.runtime}): ${s.script.name}${s.script.summary ? ` — ${s.script.summary}` : ""}${s.version.outputHint ? `（输出格式: ${s.version.outputHint}）` : ""}`,
			);
			sections.push(
				`\n## 已固化的快路径脚本（优先使用！）\n` +
					`若以下工具能完成任务，请**直接调用**对应 \`script__*\` 工具，省去重复探索；仅当固化脚本缺失或因外部变化执行失败时，再走探索纠错并用 \`propose_solidified_script\` 提炼新版本：\n` +
					lines.join("\n"),
			);
		} else if (spec.toolPolicy.allowProposeScript) {
			sections.push(
				`\n## 纠错沉淀纪律\n当你经过多次尝试与纠错跑通一段可复用的脚本逻辑时，可调用 \`propose_solidified_script\` 将其提炼为固化草案，系统会在执行机上自动回放验证并通知主 Agent/主人审批转正。`,
			);
		}
		return sections.join("\n");
	}

	private async buildTools(
		run: ActiveBuiltinRun,
		spec: BuiltinAgentSpecInfo,
		activeScripts: Array<{
			script: { id: string; slug: string; name: string; summary: string };
			version: { version: number; inputSchema: Record<string, unknown> };
		}>,
		actor: ActorContext,
	): Promise<Map<string, ToolEntry>> {
		const map = new Map<string, ToolEntry>();
		const policy: BuiltinAgentToolPolicy = spec.toolPolicy;

		// 1. 状态 KV 工具
		map.set("state_get", {
			definition: {
				name: "state_get",
				description: "读取当前特化子 Agent 的持久化状态 KV（如上次游标、去重记录）。",
				inputSchema: {
					type: "object",
					required: ["key"],
					properties: { key: { type: "string" } },
				},
			},
			execute: async (args) => {
				const key = String(args.key ?? "").trim();
				const item = await this.specs.getState(spec.id, key);
				return JSON.stringify(item ?? { found: false, key });
			},
		});

		map.set("state_set", {
			definition: {
				name: "state_set",
				description: "写入当前特化子 Agent 的持久化状态 KV（游标更新、偏好记录）。",
				inputSchema: {
					type: "object",
					required: ["key", "value"],
					properties: {
						key: { type: "string" },
						value: {},
					},
				},
			},
			execute: async (args) => {
				const saved = await this.specs.setState(
					spec.id,
					{ key: args.key, value: args.value },
					actor,
				);
				return JSON.stringify(saved);
			},
		});

		map.set("state_list", {
			definition: {
				name: "state_list",
				description: "列出当前特化子 Agent 所有持久化状态 KV 键值对。",
				inputSchema: { type: "object", properties: {} },
			},
			execute: async () => {
				const items = await this.specs.listStates(spec.id);
				return JSON.stringify(items);
			},
		});

		// 2. 进度快照 & 人工介入
		map.set("report_progress", {
			definition: {
				name: "report_progress",
				description: "向主 Agent 上报结构化进度快照，便于定时巡查进度。",
				inputSchema: {
					type: "object",
					required: ["phase", "summary"],
					properties: {
						phase: {
							type: "string",
							enum: ["planning", "fast_path", "exploring", "verifying", "summarizing"],
						},
						summary: { type: "string" },
						completedSteps: { type: "array", items: { type: "string" } },
						pendingSteps: { type: "array", items: { type: "string" } },
						blocker: { type: "string" },
					},
				},
			},
			execute: async (args) => {
				const snapshot: BuiltinAgentProgressSnapshot = {
					step: 0,
					maxSteps: spec.budget.maxSteps,
					phase: (String(args.phase ?? "exploring") as BuiltinAgentProgressSnapshot["phase"]),
					summary: String(args.summary ?? "").slice(0, 500),
					completedSteps: Array.isArray(args.completedSteps)
						? args.completedSteps.map(String).slice(0, 10)
						: [],
					pendingSteps: Array.isArray(args.pendingSteps)
						? args.pendingSteps.map(String).slice(0, 10)
						: [],
					...(args.blocker ? { blocker: String(args.blocker).slice(0, 300) } : {}),
				};
				await this.recordAudit(run.taskId, "agent.progress", "structured", snapshot);
				return JSON.stringify({ recorded: true });
			},
		});

		map.set("request_human_input", {
			definition: {
				name: "request_human_input",
				description: "遇到关键歧义或需人工审批决策时暂停任务，等待主 Agent 或主人答复。",
				inputSchema: {
					type: "object",
					required: ["question"],
					properties: { question: { type: "string" } },
				},
			},
			execute: async (args) => {
				const question = String(args.question ?? "需要进一步确认").slice(0, 1000);
				await this.tasks.transition(run.taskId, "input-required").catch(() => undefined);
				await this.recordAudit(run.taskId, "permission.requested", "summary", {
					question,
				});
				if (spec.escalationPolicy.emitEventBus && this.eventBus) {
					await this.eventBus
						.publish(
							{
								domain: "builtin-agent",
								type: "builtin_agent.task.input_required",
								source: `builtin-agent:${spec.slug}`,
								severity: "warn",
								subject: run.taskId,
								payload: {
									taskId: run.taskId,
									agentSlug: spec.slug,
									question,
								},
							},
							actor,
						)
						.catch(() => undefined);
				}
				if (spec.escalationPolicy.escalateOnInputRequired) {
					await this.sendEscalationNotify(
						spec,
						`[${spec.name}] 等待输入确认`,
						question,
						"warn",
						actor,
					);
				}
				const answer = await new Promise<string>((resolve) => {
					run.waitingInputResolver = resolve;
				});
				return JSON.stringify({ answer });
			},
		});

		// 3. 已转正固化脚本工具（快路径）
		if (this.scripts) {
			for (const entry of activeScripts) {
				const toolName = `script__${entry.script.slug}`;
				const schema =
					entry.version.inputSchema &&
					Object.keys(entry.version.inputSchema).length > 0
						? entry.version.inputSchema
						: { type: "object", additionalProperties: true };
				map.set(toolName, {
					definition: {
						name: toolName,
						description: `[固化脚本 v${entry.version.version}] ${entry.script.name}${entry.script.summary ? `：${entry.script.summary}` : ""}`,
						inputSchema: {
							type: "object",
							properties: {
								args: schema,
								timeoutSeconds: { type: "integer" },
							},
						},
					},
					execute: async (callArgs) => {
						const res = await this.scripts!.executeActive(
							entry.script.id,
							callArgs,
							actor,
						);
						return JSON.stringify(res);
					},
				});
			}

			// 4. 提炼固化草案工具
			if (policy.allowProposeScript) {
				map.set("propose_solidified_script", {
					definition: {
						name: "propose_solidified_script",
						description:
							"将纠错跑通的稳定逻辑提炼为固化脚本草案（draft），在指定执行机回放验证后等待主 Agent/主人审批转正。",
						inputSchema: {
							type: "object",
							required: ["slug", "name", "runtime", "sourceCode"],
							properties: {
								slug: { type: "string", description: "小写字母开头的短标识" },
								name: { type: "string", description: "可读名称" },
								summary: { type: "string" },
								runtime: {
									type: "string",
									enum: ["python3", "node", "bash", "powershell"],
								},
								sourceCode: {
									type: "string",
									description: "完整脚本源码（建议从 stdin 读取 JSON 参数并向 stdout 输出结构化结果）",
								},
								verifyArgs: { type: "object" },
								outputHint: { type: "string" },
								changeNote: { type: "string" },
							},
						},
					},
					execute: async (callArgs) => {
						const proposed = await this.scripts!.proposeDraft(
							{
								agentSpecId: spec.id,
								slug: callArgs.slug,
								name: callArgs.name,
								summary: callArgs.summary,
								runtime: callArgs.runtime,
								sourceCode: callArgs.sourceCode,
								verifyArgs: callArgs.verifyArgs,
								outputHint: callArgs.outputHint,
								changeNote: callArgs.changeNote,
								sourceTaskId: run.taskId,
								autoVerify: true,
							},
							actor,
						);
						return JSON.stringify({
							scriptId: proposed.script.id,
							slug: proposed.script.slug,
							status: proposed.script.status,
							version: proposed.version.version,
							verifyStatus: proposed.version.verifyStatus,
							verifyEvidence: proposed.version.verifyEvidence,
						});
					},
				});
			}
		}

		// 5. 机器本地受控操作（Job exec / File read/write / Feature 查询）
		const machineClientId = spec.targetClientId ?? spec.scriptRunnerClientId;
		if (machineClientId && this.jobs && this.gateway) {
			if (policy.allowExec) {
				map.set("exec_command", {
					definition: {
						name: "exec_command",
						description: `在绑定机器 (${machineClientId}) 执行命令（探索或排查阶段使用）。`,
						inputSchema: {
							type: "object",
							required: ["command"],
							properties: {
								command: { type: "string" },
								cwd: { type: "string" },
								timeoutMs: { type: "integer" },
							},
						},
					},
					execute: async (args) => {
						const command = String(args.command ?? "");
						const job = await this.runJobAndWait(
							{
								clientId: machineClientId,
								type: JobType.EXEC,
								payload: {
									mode: "command",
									command,
									...(args.cwd ? { cwd: String(args.cwd) } : {}),
								},
								...(typeof args.timeoutMs === "number"
									? { timeout: args.timeoutMs }
									: {}),
							},
							actor,
							run.abortController.signal,
						);
						return JSON.stringify(job);
					},
				});
			}

			if (policy.allowFiles) {
				map.set("read_remote_file", {
					definition: {
						name: "read_remote_file",
						description: `读取机器 (${machineClientId}) 上的文本文件。`,
						inputSchema: {
							type: "object",
							required: ["rootDir", "path"],
							properties: {
								rootDir: { type: "string" },
								path: { type: "string" },
							},
						},
					},
					execute: async (args) => {
						const job = await this.runJobAndWait(
							{
								clientId: machineClientId,
								type: JobType.FILE_READ_TEXT,
								payload: {
									rootDir: String(args.rootDir ?? ""),
									path: String(args.path ?? ""),
								},
							},
							actor,
							run.abortController.signal,
						);
						return JSON.stringify(job);
					},
				});
			}
		}

		if (policy.allowFeatures && this.features) {
			map.set("list_features", {
				definition: {
					name: "list_features",
					description: "查询已沉淀的 Feature 目录条目。",
					inputSchema: {
						type: "object",
						properties: {
							clientId: { type: "string" },
							status: { type: "string", enum: ["draft", "active", "retired"] },
						},
					},
				},
				execute: async (args) => {
					const list = await this.features!.list({
						...(args.clientId
							? { clientId: String(args.clientId) }
							: spec.targetClientId
								? { clientId: spec.targetClientId }
								: {}),
						...(args.status ? { status: String(args.status) } : {}),
						page: 1,
						pageSize: 30,
					});
					return JSON.stringify(list);
				},
			});
		}

		// 6. 通知工具
		if (policy.allowNotify && this.notifications) {
			map.set("send_notification", {
				definition: {
					name: "send_notification",
					description: "向主人发送通知消息（适用于盯盘发现重点动态或告警时主动触达）。",
					inputSchema: {
						type: "object",
						required: ["title", "body"],
						properties: {
							channel: { type: "string" },
							title: { type: "string" },
							body: { type: "string" },
							level: {
								type: "string",
								enum: ["info", "warn", "error", "urgent"],
							},
						},
					},
				},
				execute: async (args) => {
					const res = await this.notifications!.send(
						{
							...(args.channel
								? { channel: String(args.channel) }
								: spec.escalationPolicy.notifyChannelSlug
									? { channel: spec.escalationPolicy.notifyChannelSlug }
									: {}),
							title: String(args.title ?? ""),
							body: String(args.body ?? ""),
							level: String(args.level ?? "info"),
						},
						{ source: "builtin-agent", actor },
					);
					return JSON.stringify(res);
				},
			});
		}

		// 7. MCP 网关工具白名单直通（如 vcp__UrlFetch* / shiliu__* 等）
		if (policy.mcpTools.length > 0 && this.mcpGateway) {
			try {
				const catalogTools = await this.mcpGateway.resolveCatalogTools("default");
				for (const mcpTool of catalogTools) {
					if (map.has(mcpTool.exposedName)) continue;
					const allowed = policy.mcpTools.some((pattern) =>
						globMatch(pattern, mcpTool.exposedName),
					);
					if (!allowed) continue;
					// 防止长度超过 64 字符导致模型 API 拒绝
					if (mcpTool.exposedName.length > 64) continue;
					map.set(mcpTool.exposedName, {
						definition: {
							name: mcpTool.exposedName,
							description: mcpTool.description || mcpTool.summary,
							inputSchema: mcpTool.compactedSchema,
						},
						execute: async (callArgs) => {
							const res = await this.mcpGateway!.invokeToolInternal(
								"default",
								mcpTool.exposedName,
								callArgs,
								actor,
								run.abortController.signal,
								spec.targetClientId ?? spec.scriptRunnerClientId ?? undefined,
							);
							const text = res.content.map((c) => c.text).join("\n");
							return text;
						},
					});
				}
			} catch {
				// MCP 上游目录未就绪时不阻塞基础执行
			}
		}

		return map;
	}

	private async runJobAndWait(
		params: {
			clientId: string;
			type: string;
			payload: Record<string, unknown>;
			timeout?: number;
		},
		actor: ActorContext,
		signal: AbortSignal,
	): Promise<unknown> {
		if (!this.jobs || !this.gateway) {
			throw new Error("JobService 不可用");
		}
		const { result, dispatch } = await this.jobs.create(params, actor);
		if (dispatch) {
			this.gateway.sendDispatch(dispatch);
		}
		const deadline = Date.now() + (params.timeout ?? 60_000) + 10_000;
		let delay = 150;
		while (Date.now() < deadline && !signal.aborted) {
			await sleep(delay, signal);
			const info = await this.jobs.findById(result.jobId);
			if (info && TERMINAL_JOB_STATUSES.has(info.status)) {
				return info;
			}
			delay = Math.min(500, delay + 100);
		}
		return (await this.jobs.findById(result.jobId)) ?? result;
	}

	private async settleCompleted(
		run: ActiveBuiltinRun,
		spec: BuiltinAgentSpecInfo,
		replyText: string,
	): Promise<void> {
		this.activeRuns.delete(run.taskId);
		const msgId = `msg_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
		await this.tasks.appendAgentTurn(run.taskId, msgId, replyText).catch(() => undefined);
		const content = replyText.slice(0, TaskService.AGENT_TURN_MAX_CHARS);
		await this.prisma.taskArtifact
			.create({
				data: {
					id: `art_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
					taskId: run.taskId,
					name: "builtin-agent-reply",
					mimeType: "text/plain",
					uri: `task://${run.taskId}/reply/${msgId}`,
					sha256: createHash("sha256").update(content).digest("hex"),
					size: content.length,
				},
			})
			.catch(() => undefined);
		await this.tasks.finishAttempt(run.attemptId, "completed").catch(() => undefined);
		await this.tasks.transition(run.taskId, "completed").catch(() => undefined);
		await this.recordAudit(run.taskId, "task.completed", "summary", {
			agentSlug: spec.slug,
		});
		if (spec.escalationPolicy.emitEventBus && this.eventBus) {
			await this.eventBus
				.publish({
					domain: "builtin-agent",
					type: "builtin_agent.task.completed",
					source: `builtin-agent:${spec.slug}`,
					severity: "info",
					subject: run.taskId,
					payload: {
						taskId: run.taskId,
						agentSlug: spec.slug,
						summary: replyText.slice(0, 300),
					},
				})
				.catch(() => undefined);
		}
	}

	private async settleCanceled(
		run: ActiveBuiltinRun,
		spec: BuiltinAgentSpecInfo,
	): Promise<void> {
		this.activeRuns.delete(run.taskId);
		await this.tasks.finishAttempt(run.attemptId, "canceled").catch(() => undefined);
		await this.tasks.transition(run.taskId, "canceled").catch(() => undefined);
		await this.recordAudit(run.taskId, "task.canceled", "summary", {
			agentSlug: spec.slug,
		});
	}

	private async settleFailed(
		run: ActiveBuiltinRun,
		spec: BuiltinAgentSpecInfo,
		errorCode: string,
		errorMessage: string,
	): Promise<void> {
		this.activeRuns.delete(run.taskId);
		await this.tasks
			.finishAttempt(run.attemptId, "failed", errorCode)
			.catch(() => undefined);
		await this.tasks
			.transition(run.taskId, "failed", { errorCode, errorMessage })
			.catch(() => undefined);
		await this.recordAudit(run.taskId, "task.failed", "summary", {
			code: errorCode,
			message: errorMessage.slice(0, 300),
		});
		if (spec.escalationPolicy.emitEventBus && this.eventBus) {
			await this.eventBus
				.publish({
					domain: "builtin-agent",
					type: "builtin_agent.task.failed",
					source: `builtin-agent:${spec.slug}`,
					severity: "error",
					subject: run.taskId,
					payload: {
						taskId: run.taskId,
						agentSlug: spec.slug,
						errorCode,
						errorMessage: errorMessage.slice(0, 300),
					},
				})
				.catch(() => undefined);
		}
		if (spec.escalationPolicy.escalateOnFailure) {
			await this.sendEscalationNotify(
				spec,
				`[${spec.name}] 任务失败需要处理`,
				`${errorCode}: ${errorMessage.slice(0, 500)}`,
				"error",
			);
		}
	}

	private async sendEscalationNotify(
		spec: BuiltinAgentSpecInfo,
		title: string,
		body: string,
		level: "warn" | "error",
		actor?: ActorContext,
	): Promise<void> {
		if (!this.notifications) return;
		await this.notifications
			.send(
				{
					...(spec.escalationPolicy.notifyChannelSlug
						? { channel: spec.escalationPolicy.notifyChannelSlug }
						: {}),
					title,
					body,
					level,
				},
				{ source: "builtin-agent-escalation", actor },
			)
			.catch(() => undefined);
	}

	private async recordAudit(
		taskId: string,
		event: string,
		fidelity: "structured" | "text" | "summary" | "hash-only",
		data?: unknown,
	): Promise<void> {
		await this.audit
			?.record({ taskId, source: "builtin", event, fidelity, data })
			.catch(() => undefined);
	}
}
