/**
 * 内置特化子 Agent 跨运行时契约（ADR-0089）。
 *
 * 零第三方依赖，供 Shared / Server / SDK / Frontend 共用。
 * 支持 machine（绑定目标机）与 global（无机器绑定，配小模型+Cron+状态KV）双作用域。
 */

/** 特化子 Agent 作用域。 */
export const BUILTIN_AGENT_SCOPES = ["machine", "global"] as const;
export type BuiltinAgentScope = (typeof BUILTIN_AGENT_SCOPES)[number];

/** 内置子 Agent 稳定错误码。 */
export const BUILTIN_AGENT_ERROR_CODES = {
	INVALID_INPUT: "BUILTIN_AGENT_INVALID_INPUT",
	NOT_FOUND: "BUILTIN_AGENT_NOT_FOUND",
	SLUG_CONFLICT: "BUILTIN_AGENT_SLUG_CONFLICT",
	MODEL_NOT_FOUND: "BUILTIN_AGENT_MODEL_NOT_FOUND",
	CLIENT_UNKNOWN: "BUILTIN_AGENT_CLIENT_UNKNOWN",
	IN_USE: "BUILTIN_AGENT_IN_USE",
	STATE_LIMIT_EXCEEDED: "BUILTIN_AGENT_STATE_LIMIT_EXCEEDED",
	CONCURRENCY_EXCEEDED: "BUILTIN_AGENT_CONCURRENCY_EXCEEDED",
} as const;
export type BuiltinAgentErrorCode =
	(typeof BUILTIN_AGENT_ERROR_CODES)[keyof typeof BUILTIN_AGENT_ERROR_CODES];

/** 校验上限与默认值。 */
export const BUILTIN_AGENT_LIMITS = {
	slugPattern: /^[a-z][a-z0-9_-]{0,47}$/,
	maxSlugLength: 48,
	maxNameLength: 80,
	maxDescriptionLength: 500,
	maxSystemPromptLength: 32_000,
	maxMcpToolPatterns: 64,
	maxMcpToolPatternLength: 96,
	maxStateKeys: 64,
	maxStateKeyLength: 64,
	stateKeyPattern: /^[a-zA-Z0-9._:-]{1,64}$/,
	maxStateValueBytes: 16 * 1024,
	defaultMaxSteps: 15,
	minMaxSteps: 1,
	maxMaxSteps: 50,
	defaultMaxDurationSec: 300,
	minMaxDurationSec: 10,
	maxMaxDurationSec: 3600,
	defaultMaxToolOutputBytes: 8_192,
	minMaxToolOutputBytes: 512,
	maxMaxToolOutputBytes: 65_536,
	defaultMaxConsecutiveErrors: 3,
	minMaxConsecutiveErrors: 1,
	maxMaxConsecutiveErrors: 10,
	defaultGlobalConcurrency: 4,
} as const;

/** 特化子 Agent 协议校验异常。 */
export class BuiltinAgentProtocolError extends Error {
	readonly code = BUILTIN_AGENT_ERROR_CODES.INVALID_INPUT;

	constructor(message: string) {
		super(message);
		this.name = "BuiltinAgentProtocolError";
	}
}

/** 工具权限白名单策略。 */
export interface BuiltinAgentToolPolicy {
	allowExec: boolean;
	allowFiles: boolean;
	allowFeatures: boolean;
	allowNotify: boolean;
	allowProposeScript: boolean;
	mcpTools: string[];
}

/** 单次运行预算护栏。 */
export interface BuiltinAgentBudget {
	maxSteps: number;
	maxDurationSec: number;
	maxToolOutputBytes: number;
	maxConsecutiveErrors: number;
}

/** 事件与异常升级策略。 */
export interface BuiltinAgentEscalationPolicy {
	emitEventBus: boolean;
	notifyChannelSlug: string | null;
	escalateOnFailure: boolean;
	escalateOnInputRequired: boolean;
}

/** 默认工具策略（最小权限起步）。 */
export const DEFAULT_BUILTIN_AGENT_TOOL_POLICY: BuiltinAgentToolPolicy = {
	allowExec: false,
	allowFiles: false,
	allowFeatures: true,
	allowNotify: false,
	allowProposeScript: true,
	mcpTools: [],
};

/** 默认预算护栏。 */
export const DEFAULT_BUILTIN_AGENT_BUDGET: BuiltinAgentBudget = {
	maxSteps: BUILTIN_AGENT_LIMITS.defaultMaxSteps,
	maxDurationSec: BUILTIN_AGENT_LIMITS.defaultMaxDurationSec,
	maxToolOutputBytes: BUILTIN_AGENT_LIMITS.defaultMaxToolOutputBytes,
	maxConsecutiveErrors: BUILTIN_AGENT_LIMITS.defaultMaxConsecutiveErrors,
};

/** 默认升级通知策略。 */
export const DEFAULT_BUILTIN_AGENT_ESCALATION_POLICY: BuiltinAgentEscalationPolicy =
	{
		emitEventBus: true,
		notifyChannelSlug: null,
		escalateOnFailure: true,
		escalateOnInputRequired: true,
	};

/** 特化子 Agent 完整投影信息。 */
export interface BuiltinAgentSpecInfo {
	id: string;
	slug: string;
	name: string;
	description: string;
	scope: BuiltinAgentScope;
	targetClientId: string | null;
	scriptRunnerClientId: string | null;
	modelProfileId: string;
	fallbackModelProfileId: string | null;
	systemPrompt: string;
	toolPolicy: BuiltinAgentToolPolicy;
	budget: BuiltinAgentBudget;
	escalationPolicy: BuiltinAgentEscalationPolicy;
	scheduleCron: string | null;
	scheduleEnabled: boolean;
	lastScheduledAt: string | null;
	lastRunTaskId: string | null;
	enabled: boolean;
	placementId: string | null;
	createdAt: string;
	updatedAt: string;
}

/** 创建特化子 Agent 入参。 */
export interface BuiltinAgentSpecCreateInput {
	slug: string;
	name: string;
	description?: string;
	scope: BuiltinAgentScope;
	targetClientId?: string | null;
	scriptRunnerClientId?: string | null;
	modelProfileId: string;
	fallbackModelProfileId?: string | null;
	systemPrompt?: string;
	toolPolicy?: Partial<BuiltinAgentToolPolicy>;
	budget?: Partial<BuiltinAgentBudget>;
	escalationPolicy?: Partial<BuiltinAgentEscalationPolicy>;
	scheduleCron?: string | null;
	scheduleEnabled?: boolean;
	enabled?: boolean;
}

/** 更新特化子 Agent 入参。 */
export interface BuiltinAgentSpecUpdateInput {
	name?: string;
	description?: string;
	scope?: BuiltinAgentScope;
	targetClientId?: string | null;
	scriptRunnerClientId?: string | null;
	modelProfileId?: string;
	fallbackModelProfileId?: string | null;
	systemPrompt?: string;
	toolPolicy?: Partial<BuiltinAgentToolPolicy>;
	budget?: Partial<BuiltinAgentBudget>;
	escalationPolicy?: Partial<BuiltinAgentEscalationPolicy>;
	scheduleCron?: string | null;
	scheduleEnabled?: boolean;
	enabled?: boolean;
}

/** 轻量持久化状态 KV 条目。 */
export interface BuiltinAgentStateEntry {
	agentSpecId: string;
	key: string;
	value: unknown;
	updatedAt: string;
}

/** 写入单条状态 KV 入参。 */
export interface BuiltinAgentStateSetInput {
	key: string;
	value: unknown;
}

/** 手动触发特化子 Agent 入参。 */
export interface BuiltinAgentTriggerInput {
	message?: string;
	intent?: string;
	contextId?: string;
}

/** 中途纠偏（Steer）入参。 */
export interface BuiltinAgentSteerInput {
	message: string;
}

/** 写入 TaskEvent 的结构化进度快照（供主 Agent 巡查与 UI 展示）。 */
export interface BuiltinAgentProgressSnapshot {
	step: number;
	maxSteps: number;
	phase: "planning" | "fast_path" | "exploring" | "verifying" | "summarizing";
	summary: string;
	completedSteps: string[];
	pendingSteps: string[];
	blocker?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
	value: Record<string, unknown>,
	allowed: readonly string[],
	context: string,
): void {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) {
			throw new BuiltinAgentProtocolError(`${context} 含未知字段 ${key}`);
		}
	}
}

function parseRequiredString(
	raw: unknown,
	field: string,
	maxLen: number,
): string {
	if (typeof raw !== "string") {
		throw new BuiltinAgentProtocolError(`${field} 必须是字符串`);
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new BuiltinAgentProtocolError(`${field} 不能为空`);
	}
	if (trimmed.length > maxLen) {
		throw new BuiltinAgentProtocolError(`${field} 不能超过 ${maxLen} 字符`);
	}
	return trimmed;
}

function parseOptionalString(
	raw: unknown,
	field: string,
	maxLen: number,
): string {
	if (typeof raw !== "string") {
		throw new BuiltinAgentProtocolError(`${field} 必须是字符串`);
	}
	const trimmed = raw.trim();
	if (trimmed.length > maxLen) {
		throw new BuiltinAgentProtocolError(`${field} 不能超过 ${maxLen} 字符`);
	}
	return trimmed;
}

function parseNullableId(
	raw: unknown,
	field: string,
	maxLen = 128,
): string | null | undefined {
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	if (typeof raw !== "string") {
		throw new BuiltinAgentProtocolError(`${field} 必须是字符串或 null`);
	}
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (trimmed.length > maxLen) {
		throw new BuiltinAgentProtocolError(`${field} 不能超过 ${maxLen} 字符`);
	}
	return trimmed;
}

function parseSlug(raw: unknown): string {
	const slug = parseRequiredString(
		raw,
		"slug",
		BUILTIN_AGENT_LIMITS.maxSlugLength,
	);
	if (!BUILTIN_AGENT_LIMITS.slugPattern.test(slug) || slug.includes("__")) {
		throw new BuiltinAgentProtocolError(
			"slug 必须以小写字母开头，仅含小写字母、数字、下划线和短横线，且不能包含 '__'",
		);
	}
	return slug;
}

function parseScope(raw: unknown): BuiltinAgentScope {
	if (
		typeof raw !== "string" ||
		!(BUILTIN_AGENT_SCOPES as readonly string[]).includes(raw)
	) {
		throw new BuiltinAgentProtocolError("scope 必须是 machine 或 global");
	}
	return raw as BuiltinAgentScope;
}

function parseIntInRange(
	raw: unknown,
	field: string,
	min: number,
	max: number,
): number {
	if (
		typeof raw !== "number" ||
		!Number.isInteger(raw) ||
		raw < min ||
		raw > max
	) {
		throw new BuiltinAgentProtocolError(`${field} 必须是 ${min}-${max} 的整数`);
	}
	return raw;
}

/** 解析并校验 5 段标准 Cron 表达式（分 时 日 月 周）。 */
export function validateCronExpression(raw: string): string {
	const trimmed = raw.trim().replace(/\s+/g, " ");
	const parts = trimmed.split(" ");
	if (parts.length !== 5) {
		throw new BuiltinAgentProtocolError(
			"scheduleCron 必须是标准 5 段格式（分 时 日 月 周）",
		);
	}
	const ranges: Array<[number, number, string]> = [
		[0, 59, "分钟"],
		[0, 23, "小时"],
		[1, 31, "日"],
		[1, 12, "月"],
		[0, 7, "周"],
	];
	for (let i = 0; i < 5; i++) {
		const field = parts[i] ?? "";
		const [min, max, label] = ranges[i]!;
		const segments = field.split(",");
		for (const seg of segments) {
			if (!seg) {
				throw new BuiltinAgentProtocolError(`Cron ${label}字段格式无效`);
			}
			const stepParts = seg.split("/");
			if (stepParts.length > 2) {
				throw new BuiltinAgentProtocolError(`Cron ${label}字段步长格式无效`);
			}
			const base = stepParts[0]!;
			const stepStr = stepParts[1];
			if (stepStr !== undefined) {
				const step = Number(stepStr);
				if (!Number.isInteger(step) || step < 1 || step > max) {
					throw new BuiltinAgentProtocolError(`Cron ${label}步长超出范围`);
				}
			}
			if (base === "*") continue;
			const rangeParts = base.split("-");
			if (rangeParts.length > 2) {
				throw new BuiltinAgentProtocolError(`Cron ${label}范围格式无效`);
			}
			for (const numStr of rangeParts) {
				if (!/^\d+$/.test(numStr)) {
					throw new BuiltinAgentProtocolError(`Cron ${label}仅支持数字与 *`);
				}
				const num = Number(numStr);
				if (num < min || num > max) {
					throw new BuiltinAgentProtocolError(
						`Cron ${label}数值必须在 ${min}-${max} 之间`,
					);
				}
			}
			if (rangeParts.length === 2) {
				const start = Number(rangeParts[0]);
				const end = Number(rangeParts[1]);
				if (start > end) {
					throw new BuiltinAgentProtocolError(`Cron ${label}起始值不能大于结束值`);
				}
			}
		}
	}
	return trimmed;
}

/** 解析工具白名单策略（与默认值合并，用于局部更新或持久化恢复）。 */
export function parseBuiltinAgentToolPolicy(
	raw: unknown,
	base: BuiltinAgentToolPolicy = DEFAULT_BUILTIN_AGENT_TOOL_POLICY,
): BuiltinAgentToolPolicy {
	if (!isPlainObject(raw)) {
		throw new BuiltinAgentProtocolError("toolPolicy 必须是对象");
	}
	rejectUnknownKeys(
		raw,
		[
			"allowExec",
			"allowFiles",
			"allowFeatures",
			"allowNotify",
			"allowProposeScript",
			"mcpTools",
		],
		"toolPolicy",
	);
	const next: BuiltinAgentToolPolicy = { ...base, mcpTools: [...base.mcpTools] };
	for (const flag of [
		"allowExec",
		"allowFiles",
		"allowFeatures",
		"allowNotify",
		"allowProposeScript",
	] as const) {
		if (raw[flag] !== undefined) {
			if (typeof raw[flag] !== "boolean") {
				throw new BuiltinAgentProtocolError(`toolPolicy.${flag} 必须是布尔值`);
			}
			next[flag] = raw[flag] as boolean;
		}
	}
	if (raw.mcpTools !== undefined) {
		if (
			!Array.isArray(raw.mcpTools) ||
			raw.mcpTools.length > BUILTIN_AGENT_LIMITS.maxMcpToolPatterns
		) {
			throw new BuiltinAgentProtocolError(
				`toolPolicy.mcpTools 必须是不超过 ${BUILTIN_AGENT_LIMITS.maxMcpToolPatterns} 项的数组`,
			);
		}
		const patterns: string[] = [];
		for (const item of raw.mcpTools) {
			const pattern = parseRequiredString(
				item,
				"toolPolicy.mcpTools[]",
				BUILTIN_AGENT_LIMITS.maxMcpToolPatternLength,
			);
			if (!patterns.includes(pattern)) patterns.push(pattern);
		}
		next.mcpTools = patterns;
	}
	return next;
}

/** 解析单次执行预算护栏。 */
export function parseBuiltinAgentBudget(
	raw: unknown,
	base: BuiltinAgentBudget = DEFAULT_BUILTIN_AGENT_BUDGET,
): BuiltinAgentBudget {
	if (!isPlainObject(raw)) {
		throw new BuiltinAgentProtocolError("budget 必须是对象");
	}
	rejectUnknownKeys(
		raw,
		[
			"maxSteps",
			"maxDurationSec",
			"maxToolOutputBytes",
			"maxConsecutiveErrors",
		],
		"budget",
	);
	return {
		maxSteps:
			raw.maxSteps === undefined
				? base.maxSteps
				: parseIntInRange(
						raw.maxSteps,
						"budget.maxSteps",
						BUILTIN_AGENT_LIMITS.minMaxSteps,
						BUILTIN_AGENT_LIMITS.maxMaxSteps,
					),
		maxDurationSec:
			raw.maxDurationSec === undefined
				? base.maxDurationSec
				: parseIntInRange(
						raw.maxDurationSec,
						"budget.maxDurationSec",
						BUILTIN_AGENT_LIMITS.minMaxDurationSec,
						BUILTIN_AGENT_LIMITS.maxMaxDurationSec,
					),
		maxToolOutputBytes:
			raw.maxToolOutputBytes === undefined
				? base.maxToolOutputBytes
				: parseIntInRange(
						raw.maxToolOutputBytes,
						"budget.maxToolOutputBytes",
						BUILTIN_AGENT_LIMITS.minMaxToolOutputBytes,
						BUILTIN_AGENT_LIMITS.maxMaxToolOutputBytes,
					),
		maxConsecutiveErrors:
			raw.maxConsecutiveErrors === undefined
				? base.maxConsecutiveErrors
				: parseIntInRange(
						raw.maxConsecutiveErrors,
						"budget.maxConsecutiveErrors",
						BUILTIN_AGENT_LIMITS.minMaxConsecutiveErrors,
						BUILTIN_AGENT_LIMITS.maxMaxConsecutiveErrors,
					),
	};
}

/** 解析升级通知策略。 */
export function parseBuiltinAgentEscalationPolicy(
	raw: unknown,
	base: BuiltinAgentEscalationPolicy = DEFAULT_BUILTIN_AGENT_ESCALATION_POLICY,
): BuiltinAgentEscalationPolicy {
	if (!isPlainObject(raw)) {
		throw new BuiltinAgentProtocolError("escalationPolicy 必须是对象");
	}
	rejectUnknownKeys(
		raw,
		[
			"emitEventBus",
			"notifyChannelSlug",
			"escalateOnFailure",
			"escalateOnInputRequired",
		],
		"escalationPolicy",
	);
	const next: BuiltinAgentEscalationPolicy = { ...base };
	for (const flag of [
		"emitEventBus",
		"escalateOnFailure",
		"escalateOnInputRequired",
	] as const) {
		if (raw[flag] !== undefined) {
			if (typeof raw[flag] !== "boolean") {
				throw new BuiltinAgentProtocolError(
					`escalationPolicy.${flag} 必须是布尔值`,
				);
			}
			next[flag] = raw[flag] as boolean;
		}
	}
	if (raw.notifyChannelSlug !== undefined) {
		next.notifyChannelSlug =
			parseNullableId(
				raw.notifyChannelSlug,
				"escalationPolicy.notifyChannelSlug",
				32,
			) ?? null;
	}
	return next;
}

const CREATE_ALLOWED = [
	"slug",
	"name",
	"description",
	"scope",
	"targetClientId",
	"scriptRunnerClientId",
	"modelProfileId",
	"fallbackModelProfileId",
	"systemPrompt",
	"toolPolicy",
	"budget",
	"escalationPolicy",
	"scheduleCron",
	"scheduleEnabled",
	"enabled",
] as const;

const UPDATE_ALLOWED = [
	"name",
	"description",
	"scope",
	"targetClientId",
	"scriptRunnerClientId",
	"modelProfileId",
	"fallbackModelProfileId",
	"systemPrompt",
	"toolPolicy",
	"budget",
	"escalationPolicy",
	"scheduleCron",
	"scheduleEnabled",
	"enabled",
] as const;

/** 严格解析创建特化子 Agent 入参。 */
export function parseBuiltinAgentSpecCreateInput(
	raw: unknown,
): BuiltinAgentSpecCreateInput {
	if (!isPlainObject(raw)) {
		throw new BuiltinAgentProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, CREATE_ALLOWED, "builtinAgent.create");
	const scope = raw.scope === undefined ? "machine" : parseScope(raw.scope);
	const targetClientId = parseNullableId(raw.targetClientId, "targetClientId");
	if (scope === "machine" && !targetClientId) {
		throw new BuiltinAgentProtocolError(
			"machine 作用域的特化子 Agent 必须指定 targetClientId",
		);
	}
	const scheduleCronRaw = parseNullableId(raw.scheduleCron, "scheduleCron", 64);
	const scheduleCron =
		scheduleCronRaw && scheduleCronRaw !== null
			? validateCronExpression(scheduleCronRaw)
			: scheduleCronRaw;
	const scheduleEnabled =
		raw.scheduleEnabled === undefined ? false : Boolean(raw.scheduleEnabled);
	if (raw.scheduleEnabled !== undefined && typeof raw.scheduleEnabled !== "boolean") {
		throw new BuiltinAgentProtocolError("scheduleEnabled 必须是布尔值");
	}
	if (scheduleEnabled && !scheduleCron) {
		throw new BuiltinAgentProtocolError("开启定时调度时必须提供有效 scheduleCron");
	}

	const result: BuiltinAgentSpecCreateInput = {
		slug: parseSlug(raw.slug),
		name: parseRequiredString(raw.name, "name", BUILTIN_AGENT_LIMITS.maxNameLength),
		scope,
		modelProfileId: parseRequiredString(raw.modelProfileId, "modelProfileId", 128),
	};
	if (raw.description !== undefined) {
		result.description = parseOptionalString(
			raw.description,
			"description",
			BUILTIN_AGENT_LIMITS.maxDescriptionLength,
		);
	}
	if (targetClientId !== undefined) result.targetClientId = targetClientId;
	if (raw.scriptRunnerClientId !== undefined) {
		result.scriptRunnerClientId = parseNullableId(
			raw.scriptRunnerClientId,
			"scriptRunnerClientId",
		);
	}
	if (raw.fallbackModelProfileId !== undefined) {
		result.fallbackModelProfileId = parseNullableId(
			raw.fallbackModelProfileId,
			"fallbackModelProfileId",
		);
	}
	if (raw.systemPrompt !== undefined) {
		result.systemPrompt = parseOptionalString(
			raw.systemPrompt,
			"systemPrompt",
			BUILTIN_AGENT_LIMITS.maxSystemPromptLength,
		);
	}
	if (raw.toolPolicy !== undefined) {
		result.toolPolicy = parseBuiltinAgentToolPolicy(raw.toolPolicy);
	}
	if (raw.budget !== undefined) {
		result.budget = parseBuiltinAgentBudget(raw.budget);
	}
	if (raw.escalationPolicy !== undefined) {
		result.escalationPolicy = parseBuiltinAgentEscalationPolicy(
			raw.escalationPolicy,
		);
	}
	if (scheduleCron !== undefined) result.scheduleCron = scheduleCron;
	if (raw.scheduleEnabled !== undefined) result.scheduleEnabled = scheduleEnabled;
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") {
			throw new BuiltinAgentProtocolError("enabled 必须是布尔值");
		}
		result.enabled = raw.enabled;
	}
	return result;
}

/** 严格解析更新特化子 Agent 入参。 */
export function parseBuiltinAgentSpecUpdateInput(
	raw: unknown,
): BuiltinAgentSpecUpdateInput {
	if (!isPlainObject(raw)) {
		throw new BuiltinAgentProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, UPDATE_ALLOWED, "builtinAgent.update");
	if (Object.keys(raw).length === 0) {
		throw new BuiltinAgentProtocolError("更新字段不能为空");
	}
	const result: BuiltinAgentSpecUpdateInput = {};
	if (raw.name !== undefined) {
		result.name = parseRequiredString(
			raw.name,
			"name",
			BUILTIN_AGENT_LIMITS.maxNameLength,
		);
	}
	if (raw.description !== undefined) {
		result.description = parseOptionalString(
			raw.description,
			"description",
			BUILTIN_AGENT_LIMITS.maxDescriptionLength,
		);
	}
	if (raw.scope !== undefined) result.scope = parseScope(raw.scope);
	if (raw.targetClientId !== undefined) {
		result.targetClientId = parseNullableId(raw.targetClientId, "targetClientId");
	}
	if (raw.scriptRunnerClientId !== undefined) {
		result.scriptRunnerClientId = parseNullableId(
			raw.scriptRunnerClientId,
			"scriptRunnerClientId",
		);
	}
	if (raw.modelProfileId !== undefined) {
		result.modelProfileId = parseRequiredString(
			raw.modelProfileId,
			"modelProfileId",
			128,
		);
	}
	if (raw.fallbackModelProfileId !== undefined) {
		result.fallbackModelProfileId = parseNullableId(
			raw.fallbackModelProfileId,
			"fallbackModelProfileId",
		);
	}
	if (raw.systemPrompt !== undefined) {
		result.systemPrompt = parseOptionalString(
			raw.systemPrompt,
			"systemPrompt",
			BUILTIN_AGENT_LIMITS.maxSystemPromptLength,
		);
	}
	if (raw.toolPolicy !== undefined) {
		result.toolPolicy = parseBuiltinAgentToolPolicy(raw.toolPolicy);
	}
	if (raw.budget !== undefined) {
		result.budget = parseBuiltinAgentBudget(raw.budget);
	}
	if (raw.escalationPolicy !== undefined) {
		result.escalationPolicy = parseBuiltinAgentEscalationPolicy(
			raw.escalationPolicy,
		);
	}
	if (raw.scheduleCron !== undefined) {
		const c = parseNullableId(raw.scheduleCron, "scheduleCron", 64);
		result.scheduleCron = c ? validateCronExpression(c) : null;
	}
	if (raw.scheduleEnabled !== undefined) {
		if (typeof raw.scheduleEnabled !== "boolean") {
			throw new BuiltinAgentProtocolError("scheduleEnabled 必须是布尔值");
		}
		result.scheduleEnabled = raw.scheduleEnabled;
	}
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") {
			throw new BuiltinAgentProtocolError("enabled 必须是布尔值");
		}
		result.enabled = raw.enabled;
	}
	return result;
}

/** 严格解析单条状态 KV 写入入参。 */
export function parseBuiltinAgentStateSetInput(
	raw: unknown,
): BuiltinAgentStateSetInput {
	if (!isPlainObject(raw)) {
		throw new BuiltinAgentProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, ["key", "value"], "builtinAgentState.set");
	const key = parseRequiredString(
		raw.key,
		"key",
		BUILTIN_AGENT_LIMITS.maxStateKeyLength,
	);
	if (!BUILTIN_AGENT_LIMITS.stateKeyPattern.test(key)) {
		throw new BuiltinAgentProtocolError(
			"state key 仅允许字母、数字、点、下划线、冒号和短横线",
		);
	}
	if (raw.value === undefined) {
		throw new BuiltinAgentProtocolError("value 不能为空");
	}
	let encoded: string;
	try {
		encoded = JSON.stringify(raw.value);
	} catch {
		throw new BuiltinAgentProtocolError("value 必须可 JSON 序列化");
	}
	if (
		new TextEncoder().encode(encoded).byteLength >
		BUILTIN_AGENT_LIMITS.maxStateValueBytes
	) {
		throw new BuiltinAgentProtocolError(
			`state value 超过 ${BUILTIN_AGENT_LIMITS.maxStateValueBytes} 字节上限`,
		);
	}
	return { key, value: raw.value };
}

/** 严格解析手动触发特化子 Agent 入参。 */
export function parseBuiltinAgentTriggerInput(
	raw: unknown,
): BuiltinAgentTriggerInput {
	if (raw === undefined || raw === null) return {};
	if (!isPlainObject(raw)) {
		throw new BuiltinAgentProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, ["message", "intent", "contextId"], "builtinAgent.trigger");
	const result: BuiltinAgentTriggerInput = {};
	if (raw.message !== undefined) {
		result.message = parseRequiredString(raw.message, "message", 16_000);
	}
	if (raw.intent !== undefined) {
		result.intent = parseRequiredString(raw.intent, "intent", 4_096);
	}
	if (raw.contextId !== undefined) {
		result.contextId = parseRequiredString(raw.contextId, "contextId", 128);
	}
	return result;
}

/** 严格解析中途纠偏入参。 */
export function parseBuiltinAgentSteerInput(
	raw: unknown,
): BuiltinAgentSteerInput {
	if (!isPlainObject(raw)) {
		throw new BuiltinAgentProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, ["message"], "builtinAgent.steer");
	return {
		message: parseRequiredString(raw.message, "message", 16_000),
	};
}
