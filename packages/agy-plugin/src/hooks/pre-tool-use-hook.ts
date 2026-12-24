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
	evaluateToolGuardsReadOnly,
	guardToolAsync,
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
	jevFetch?: typeof fetch;
	/** 可选：覆盖 SQLite busy_timeout（默认 1000ms，确保总耗时严守 5.2s watchdog 预算）。 */
	busyTimeoutMs?: number;
	/** 可选：钩子开始校验本地 rules.db 守卫时的状态回调（用于 CLI 入口决定超时是否 Fail-Closed）。 */
	onGuardCheckStart?: () => void;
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

	const jevConfig = resolveHoronJevConfig({ dataDir, processEnv: env });
	const busyTimeoutMs = deps.busyTimeoutMs ?? 1000;
	deps.onGuardCheckStart?.();
	let db: ReturnType<typeof openRulesDatabase> | null = null;
	try {
		db = openRulesDatabase(remote.rulesDbPath, {
			fastOpen: true,
			skipCleanup: true,
			busyTimeoutMs,
		});
		syncSession(db, convId, "antigravity");
		const res = await guardToolAsync(
			db,
			convId,
			{ toolName, toolArgs },
			{ jevConfig, timeoutMs: 1200, fetchImpl: deps.jevFetch },
		);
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
	} catch (err) {
		// 写锁竞争（如 SQLITE_BUSY）或瞬时异常时，在 WAL 只读快照上兜底复核 tool_guards，
		// 既不误伤无守卫工具，也绝不因锁竞争静默放行未通电的高危守卫。
		let roDb: ReturnType<typeof openRulesDatabase> | null = null;
		try {
			roDb = openRulesDatabase(remote.rulesDbPath, {
				readOnly: true,
				busyTimeoutMs: 500,
			});
			const roRes = evaluateToolGuardsReadOnly(roDb, convId, {
				toolName,
				toolArgs,
				fallbackAdapter: "antigravity",
			});
			if (!roRes.allowed) {
				const denyItems = roRes.denyReason
					? [...roRes.firedMessages, roRes.denyReason]
					: roRes.firedMessages;
				return {
					decision: "deny",
					reason: wrapHarnessMessage(denyItems),
				};
			}
			return { decision: "allow" };
		} catch (roErr) {
			const msg = err instanceof Error ? err.message : String(err);
			const roMsg = roErr instanceof Error ? roErr.message : String(roErr);
			// 仅对瞬时锁竞争（SQLITE_BUSY/locked）执行 Fail-Closed 拦截；损坏的非 SQLite 文件则降级放行以免永久锁死宿主工具链
			if (/\b(?:busy|locked)\b/i.test(`${msg} ${roMsg}`)) {
				return {
					decision: "deny",
					reason: wrapHarnessMessage([
						`Local Horon rules.db is temporarily locked (${msg}); tool call blocked fail-closed to protect guards. Please retry.`,
					]),
				};
			}
			return { decision: "allow" };
		} finally {
			roDb?.close();
		}
	} finally {
		db?.close();
	}
}

if (!process.env.VITEST) {
	let guardCheckStarted = false;
	const watchdog = setTimeout(() => {
		if (guardCheckStarted) {
			const out: PreToolUseHookOutput = {
				decision: "deny",
				reason: wrapHarnessMessage([
					"PreToolUse guard check timed out; tool call blocked fail-closed to protect guards. Please retry.",
				]),
			};
			process.stdout.write(`${JSON.stringify(out)}\n`);
		} else {
			process.stdout.write('{"decision":"allow"}\n');
		}
		process.exit(0);
	}, 5200);
	watchdog.unref?.();

	runPreToolUse({
		onGuardCheckStart: () => {
			guardCheckStarted = true;
		},
	})
		.then((out) => {
			process.stdout.write(`${JSON.stringify(out)}\n`);
		})
		.catch(() => {
			if (guardCheckStarted) {
				const out: PreToolUseHookOutput = {
					decision: "deny",
					reason: wrapHarnessMessage([
						"PreToolUse guard check failed unexpectedly; tool call blocked fail-closed. Please retry.",
					]),
				};
				process.stdout.write(`${JSON.stringify(out)}\n`);
			} else {
				process.stdout.write('{"decision":"allow"}\n');
			}
		});
}
