import { closeSync, openSync, readSync, statSync } from "node:fs";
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
	senseAsync,
	syncSession,
	wrapHarnessMessage,
} from "../horon/evaluator.js";
import {
	isNodeSqliteAvailable,
	openRulesDatabase,
	rulesDatabaseExists,
} from "../horon/rules-db.js";

/** `PostInvocation` 钩子返回值（对齐上游 `antigravity.py`）。 */
export interface PostInvocationHookOutput {
	injectSteps?: Array<{ systemMessage: { systemMessage: string } }>;
	terminationBehavior?: "force_continue";
}

/** `PostInvocation` 可注入依赖（便于单元测试）。 */
export interface PostInvocationDeps {
	hookInput?: AgyHookInput;
	dataDir?: string;
	processEnv?: NodeJS.ProcessEnv;
	jevFetch?: typeof fetch;
}

function extractTextContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		const parts: string[] = [];
		for (const item of content) {
			if (typeof item === "string") {
				parts.push(item);
			} else if (item && typeof item === "object") {
				const obj = item as Record<string, unknown>;
				if (typeof obj.text === "string") parts.push(obj.text);
				else if (typeof obj.content === "string") parts.push(obj.content);
			}
		}
		return parts.join("\n").trim();
	}
	if (content && typeof content === "object") {
		const obj = content as Record<string, unknown>;
		if (typeof obj.text === "string") return obj.text;
		if (typeof obj.content === "string") return obj.content;
	}
	return "";
}

/**
 * 倒序读取 `transcript.jsonl` 尾部最新步骤，**只检查最新一条 `PLANNER_RESPONSE`**。
 * 若最新一条 `PLANNER_RESPONSE` 仅调工具没有说话（content 为空），返回 `""`，绝不往前翻旧回合回复。
 */
export function extractLatestModelResponseStrict(
	transcriptPath: string,
	maxTailBytes = 128 * 1024,
): string {
	if (!transcriptPath) return "";
	try {
		const st = statSync(transcriptPath);
		if (!st.isFile() || st.size === 0) return "";
		const slice = Math.min(st.size, maxTailBytes);
		const offset = st.size - slice;
		const fd = openSync(transcriptPath, "r");
		let raw = "";
		try {
			const buf = Buffer.alloc(slice);
			readSync(fd, buf, 0, slice, offset);
			raw = buf.toString("utf8");
		} finally {
			closeSync(fd);
		}
		let lines = raw.split("\n");
		if (offset > 0 && lines.length > 1) lines = lines.slice(1);

		let checked = 0;
		for (let i = lines.length - 1; i >= 0 && checked < 5; i--) {
			const line = lines[i].trim();
			if (!line) continue;
			let entry: Record<string, unknown>;
			try {
				entry = JSON.parse(line) as Record<string, unknown>;
			} catch {
				continue;
			}
			checked++;
			const isPlanner = entry.type === "PLANNER_RESPONSE";
			const isModelSource =
				entry.source === undefined || entry.source === "MODEL";
			if (isPlanner && isModelSource) {
				// 命中最新一条 PLANNER_RESPONSE 即刻停止（即使内容为空也绝不往前翻）
				return extractTextContent(entry.content).trim();
			}
		}
		return "";
	} catch {
		return "";
	}
}

/**
 * Antigravity `PostInvocation` 钩子主逻辑（对齐上游 `backend/harness/adapters/antigravity.py`）：
 * - 严格只读取最新一条 `PLANNER_RESPONSE` 文本，触发 `model_message` 传感器（含可选 Jev 复筛）；
 * - 若有触发提醒，注入 `systemMessage` 并返回 `terminationBehavior: "force_continue"`。
 */
export async function runPostInvocation(
	deps: PostInvocationDeps = {},
): Promise<PostInvocationHookOutput> {
	const env = deps.processEnv ?? process.env;
	const dataDir = deps.dataDir;
	const hookInput = deps.hookInput ?? (await readHookStdin(350));

	const convId = (
		hookInput.conversationId ||
		hookInput.conversation_id ||
		env.ANTIGRAVITY_CONVERSATION_ID ||
		""
	).trim();
	const transcriptPath = (hookInput.transcriptPath || "").trim();

	if (
		!convId ||
		!transcriptPath ||
		isSubagentSession({
			hookInput,
			transcriptPath,
			isSessionStart: false,
			processEnv: env,
		})
	) {
		return {};
	}

	if (!isNodeSqliteAvailable()) return {};
	const remote = resolveHoronRemote({ dataDir, processEnv: env });
	if (!remote || !rulesDatabaseExists(remote.rulesDbPath)) return {};

	const modelText = extractLatestModelResponseStrict(transcriptPath);
	const jevConfig = resolveHoronJevConfig({ dataDir, processEnv: env });

	const db = openRulesDatabase(remote.rulesDbPath);
	try {
		syncSession(db, convId, "antigravity");
		if (!modelText) return {};
		const fired = await senseAsync(
			db,
			convId,
			{ eventType: "model_message", text: modelText },
			{ jevConfig, timeoutMs: 5500, fetchImpl: deps.jevFetch },
		);
		if (fired.length > 0) {
			const broadcast = wrapHarnessMessage(fired);
			if (broadcast) {
				return {
					injectSteps: [{ systemMessage: { systemMessage: broadcast } }],
					terminationBehavior: "force_continue",
				};
			}
		}
		return {};
	} catch {
		return {};
	} finally {
		db.close();
	}
}

if (!process.env.VITEST) {
	const watchdog = setTimeout(() => {
		process.stdout.write("{}\n");
		process.exit(0);
	}, 7000);
	watchdog.unref?.();

	runPostInvocation()
		.then((out) => {
			process.stdout.write(`${JSON.stringify(out)}\n`);
		})
		.catch(() => {
			process.stdout.write("{}\n");
		});
}
