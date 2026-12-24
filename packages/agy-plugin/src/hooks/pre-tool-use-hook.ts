import { readHookStdin } from "../core/context-builder.js";
import {
	type AgyHookInput,
	isSubagentSession,
} from "../core/transcript-parser.js";
import { resolveHoronRemote } from "../horon/credentials.js";
import {
	guardTool,
	pushPendingNotifications,
	syncSession,
	wrapHarnessMessage,
} from "../horon/evaluator.js";
import {
	isNodeSqliteAvailable,
	openRulesDatabase,
	rulesDatabaseExists,
} from "../horon/rules-db.js";

/** `PreToolUse` 钩子入参（兼容 Antigravity / Cursor 宿主字段形态）。 */
export interface PreToolUseHookInput extends AgyHookInput {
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
}

/** `PreToolUse` 钩子返回值。 */
export interface PreToolUseHookOutput {
	decision: "allow" | "deny";
	reason?: string;
}

/** `PreToolUse` 可注入依赖（便于单元测试）。 */
export interface PreToolUseDeps {
	hookInput?: PreToolUseHookInput;
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
}

function extractToolCall(input: PreToolUseHookInput): {
	toolName: string;
	toolArgs: unknown;
} {
	const tc = input.toolCall ?? {};
	const toolName = String(
		tc.name || input.toolName || input.tool || "",
	).trim();
	const toolArgs =
		tc.args ??
		tc.arguments ??
		tc.parameters ??
		tc.input ??
		input.toolInput ??
		input.args ??
		{};
	return { toolName, toolArgs };
}

/**
 * Antigravity `PreToolUse` 钩子主逻辑（纯本地零网络求值）：
 * - 未配置 Horon、缺少本地 `rules.db` 或处于子代理会话时静默放行；
 * - 命中未通电守卫时物理拦截，返回 `{ decision: "deny", reason: "【Horon Harness】..." }`；
 * - 放行时将本次触发的 `tool_call` 传感器提醒入队待发。
 */
export async function runPreToolUse(
	deps: PreToolUseDeps = {},
): Promise<PreToolUseHookOutput> {
	const env = deps.processEnv ?? process.env;
	const dataDir = deps.dataDir;
	const hookInput =
		deps.hookInput ?? ((await readHookStdin(300)) as PreToolUseHookInput);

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
		return { decision: "allow" };
	}

	if (!isNodeSqliteAvailable()) {
		return { decision: "allow" };
	}

	const remote = resolveHoronRemote({ dataDir, processEnv: env });
	if (!remote || !rulesDatabaseExists(remote.rulesDbPath)) {
		return { decision: "allow" };
	}

	const { toolName, toolArgs } = extractToolCall(hookInput);
	if (!toolName) {
		return { decision: "allow" };
	}

	let db: ReturnType<typeof openRulesDatabase> | null = null;
	try {
		db = openRulesDatabase(remote.rulesDbPath);
		syncSession(db, convId, "antigravity");
		const res = guardTool(db, convId, { toolName, toolArgs });
		if (!res.allowed) {
			const denyItems = res.denyReason
				? [...res.firedMessages, res.denyReason]
				: res.firedMessages;
			return {
				decision: "deny",
				reason: wrapHarnessMessage(denyItems),
			};
		}

		if (res.firedMessages.length > 0) {
			pushPendingNotifications(db, convId, res.firedMessages);
		}
		return { decision: "allow" };
	} catch {
		return { decision: "allow" };
	} finally {
		db?.close();
	}
}

if (!process.env.VITEST) {
	const watchdog = setTimeout(() => {
		process.stdout.write('{"decision":"allow"}\n');
		process.exit(0);
	}, 4000);
	watchdog.unref?.();

	runPreToolUse()
		.then((out) => {
			process.stdout.write(`${JSON.stringify(out)}\n`);
		})
		.catch(() => {
			process.stdout.write('{"decision":"allow"}\n');
		});
}
