import { readHookStdin } from "../core/context-builder.js";
import {
	type AgyHookInput,
	isSubagentSession,
} from "../core/transcript-parser.js";
import {
	resolveHoronJevConfig,
	resolveHoronRemote,
} from "../horon/credentials.js";
import {
	pushPendingNotifications,
	senseAsync,
	syncSession,
} from "../horon/evaluator.js";
import {
	isNodeSqliteAvailable,
	openRulesDatabase,
	rulesDatabaseExists,
} from "../horon/rules-db.js";

/** `PostToolUse` 钩子入参（兼容 Antigravity / Cursor 宿主字段形态）。 */
export interface PostToolUseHookInput extends AgyHookInput {
	toolCall?: {
		name?: string;
		args?: unknown;
		arguments?: unknown;
		parameters?: unknown;
		input?: unknown;
	};
	toolName?: string;
	tool?: string;
	toolInput?: unknown;
	args?: unknown;
	error?: unknown;
	result?: unknown;
	output?: unknown;
	response?: unknown;
}

/** `PostToolUse` 可注入依赖（便于单元测试）。 */
export interface PostToolUseDeps {
	hookInput?: PostToolUseHookInput;
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
	jevFetch?: typeof fetch;
}

function stringifyPayload(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
}

/**
 * Antigravity `PostToolUse` 钩子主逻辑（纯本地零网络求值）：
 * - 驱动 `tool_result` 传感器与 `CHAIN` 状态机推进；
 * - 将触发提醒写入 `pending_notifications` 队列供下一跳广播。
 */
export async function runPostToolUse(
	deps: PostToolUseDeps = {},
): Promise<Record<string, never>> {
	const env = deps.processEnv ?? process.env;
	const dataDir = deps.dataDir;
	const hookInput =
		deps.hookInput ?? ((await readHookStdin(300)) as PostToolUseHookInput);

	const convId = (
		hookInput.conversationId ||
		hookInput.conversation_id ||
		env.ANTIGRAVITY_CONVERSATION_ID ||
		""
	).trim();
	const transcriptPath = (hookInput.transcriptPath || "").trim();

	if (
		!convId ||
		isSubagentSession({
			hookInput,
			transcriptPath,
			isSessionStart: false,
			processEnv: env,
		})
	) {
		return {};
	}

	if (!isNodeSqliteAvailable()) {
		return {};
	}

	const remote = resolveHoronRemote({ dataDir, processEnv: env });
	if (!remote || !rulesDatabaseExists(remote.rulesDbPath)) {
		return {};
	}

	const toolName = String(
		hookInput.toolCall?.name || hookInput.toolName || hookInput.tool || "",
	).trim();
	const toolArgs =
		hookInput.toolCall?.args ??
		hookInput.toolCall?.arguments ??
		hookInput.toolCall?.parameters ??
		hookInput.toolCall?.input ??
		hookInput.toolInput ??
		hookInput.args;
	const rawResult =
		hookInput.result !== undefined
			? hookInput.result
			: hookInput.output !== undefined
				? hookInput.output
				: hookInput.response;
	const resultStr = stringifyPayload(rawResult);
	const errorStr = stringifyPayload(hookInput.error);
	const combined = errorStr ? `${errorStr}\n${resultStr}` : resultStr;

	const jevConfig = resolveHoronJevConfig({ dataDir, processEnv: env });
	let db: ReturnType<typeof openRulesDatabase> | null = null;
	try {
		db = openRulesDatabase(remote.rulesDbPath, {
			fastOpen: true,
			skipCleanup: true,
		});
		syncSession(db, convId, "antigravity");
		const fired = await senseAsync(
			db,
			convId,
			{
				eventType: "tool_result",
				text: combined,
				toolName,
				toolArgs,
			},
			{ jevConfig, timeoutMs: 2500, fetchImpl: deps.jevFetch },
		);
		if (fired.length > 0) {
			pushPendingNotifications(db, convId, fired);
		}
		return {};
	} catch {
		return {};
	} finally {
		db?.close();
	}
}

if (!process.env.VITEST) {
	const watchdog = setTimeout(() => {
		process.stdout.write("{}\n");
		process.exit(0);
	}, 4000);
	watchdog.unref?.();

	runPostToolUse()
		.then((out) => {
			process.stdout.write(`${JSON.stringify(out)}\n`);
		})
		.catch(() => {
			process.stdout.write("{}\n");
		});
}
