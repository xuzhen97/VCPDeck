import type { IncomingMessage, ServerResponse } from "node:http";
import type { LocalProjectForgeClientOptions } from "@vcpdeck/shared/projectforge-local";
import type { DeckAuthContext, DeckEnvSummary } from "@vcpdeck/studio-core";
import type { VcpDeckClient } from "@vcpdeck/sdk";

/** DSH Volatile 配置包装器或普通值。 */
export type DshVolatileValue<T> = T | { get: () => T };

/** DSH 插件行配置结构（与 `cordis.patch.yml` / Settings 表单对齐）。 */
export interface DshStudioPluginConfig {
	dataDir?: DshVolatileValue<string>;
	hooks?: DshVolatileValue<boolean>;
	startupReminder?: DshVolatileValue<boolean>;
	subagents?: DshVolatileValue<boolean>;
	remoteKeyEnv?: DshVolatileValue<string>;
	jevKeyEnv?: DshVolatileValue<string>;
	dshHome?: DshVolatileValue<string>;
}

/** DSH 工具注册定义（与 `ctx.tools.register` 契约对齐）。 */
export interface DshToolDefinition {
	name: string;
	description: string;
	parameters: Record<string, unknown>;
	output?: {
		schema?: Record<string, unknown>;
		render?: (
			args: Record<string, unknown>,
			value: unknown,
		) => Array<{ type: "text"; text: string }>;
	};
	execute: (
		args: Record<string, unknown>,
		exec?: DshToolExecContext,
	) => Promise<unknown> | unknown;
}

/** DSH 工具执行上下文。 */
export interface DshToolExecContext {
	name?: string;
	arguments?: Record<string, unknown>;
	agent?: DshAgentLike;
	signal?: AbortSignal;
}

/** DSH 会话对象最小结构。 */
export interface DshSessionLike {
	id?: string | number;
	header?: {
		parentSession?: unknown;
		origin?: string;
		title?: string;
	};
	deriveMessages?: () => Array<{
		role?: string;
		content?: unknown;
		isError?: boolean;
		toolCallId?: string;
	}>;
}

/** DSH Agent 对象最小结构。 */
export interface DshAgentLike {
	id?: string | number;
	session?: DshSessionLike;
	ctx?: DshContextLike;
	steer?: (message: DshBannerMessage) => void;
}

/** DSH 注入消息体（模拟 DSH `createUserMessage`）。 */
export interface DshBannerMessage {
	id: string;
	role: "user";
	content: Array<{ type: "text"; text: string }>;
	source: {
		kind: string;
		form: string;
		summary: string;
	};
}

/** DSH WebServer 服务最小结构。 */
export interface DshWebServerLike {
	register?: (route: {
		kind: "prefix";
		path: string;
		handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
	}) => (() => void) | void;
}

/** DSH 技能服务最小结构。 */
export interface DshSkillsServiceLike {
	registerProvider: (factory: () => {
		name: string;
		list: (options?: { signal?: AbortSignal }) => Promise<unknown[]>;
		get: (
			candidate: { locator?: string; name?: string },
			options?: { signal?: AbortSignal },
		) => Promise<unknown>;
	}) => () => void;
}

/** DSH 工具服务最小结构。 */
export interface DshToolsServiceLike {
	register: (def: DshToolDefinition) => (() => void) | void;
	restrict?: (policy: { deny?: string[]; allow?: string[] }) => (() => void) | void;
}

/** DSH 凭证服务最小结构。 */
export interface DshCredentialsServiceLike {
	resolve?: (ref: string) => Promise<{ value?: string } | null | undefined>;
}

/** DSH 工作目录服务最小结构。 */
export interface DshWorkingDirectoryServiceLike {
	ensure?: (agent: DshAgentLike, signal?: AbortSignal) => Promise<string>;
	get?: (session: DshSessionLike) => string | undefined;
}

/** DSH Cordis 上下文最小接口（便于严格类型检查与单测 mock）。 */
export interface DshContextLike {
	tools: DshToolsServiceLike;
	skills?: DshSkillsServiceLike;
	webServer?: DshWebServerLike;
	credentials?: DshCredentialsServiceLike;
	workingDirectory?: DshWorkingDirectoryServiceLike;
	settings?: { configure?: (opts: Record<string, unknown>, fiber?: unknown) => (() => void) | void };
	fiber?: unknown;
	logger?: {
		info?: (msg: string) => void;
		warn?: (msg: string) => void;
		error?: (msg: string) => void;
	};
	reflect?: { get?: (name: string, required?: boolean) => unknown };
	get?: (name: string) => unknown;
	effect?: (fn: () => (() => void) | void, label?: string) => () => void;
	inject?: (deps: string[], fn: (scoped: DshContextLike) => void) => void;
	on: (
		event: string,
		listener: (...args: any[]) => any,
		options?: { prepend?: boolean },
	) => (() => void) | void;
}

/** 可注入的外部依赖（用于单元测试）。 */
export interface DshStudioDeps {
	dataDir?: string;
	fallbackDataDirs?: string[];
	dshHome?: string;
	mcpManagerPath?: string;
	activePluginNames?: string[];
	processEnv?: NodeJS.ProcessEnv;
	resolveClient?: () => Promise<{ client: VcpDeckClient; summary: DeckEnvSummary }>;
	resolveAuth?: () => Promise<DeckAuthContext>;
	horonFetch?: typeof fetch;
	gatewayFetch?: typeof fetch;
	pfClientOptions?: LocalProjectForgeClientOptions;
	skillsRoot?: string;
	vcpdeckCliPath?: string;
}

/** 读取 DSH volatile 或普通配置字段。 */
export function readVolatile<T>(
	config: DshStudioPluginConfig | undefined,
	key: keyof DshStudioPluginConfig,
	fallback: T,
): T {
	const raw = config?.[key] as DshVolatileValue<T> | undefined;
	if (raw === undefined || raw === null) return fallback;
	if (typeof raw === "object" && "get" in raw && typeof raw.get === "function") {
		const val = raw.get();
		return val === undefined || val === null ? fallback : val;
	}
	return raw as T;
}

/** 安全读取 Cordis 可选服务（不触发缺失 inject 断言）。 */
export function getOptionalService<T>(
	ctx: DshContextLike | undefined,
	name: string,
): T | undefined {
	if (!ctx) return undefined;
	try {
		if (ctx.reflect && typeof ctx.reflect.get === "function") {
			return ctx.reflect.get(name, false) as T | undefined;
		}
		if (typeof ctx.get === "function") {
			return ctx.get(name) as T | undefined;
		}
		return (ctx as unknown as Record<string, unknown>)[name] as T | undefined;
	} catch {
		return undefined;
	}
}
