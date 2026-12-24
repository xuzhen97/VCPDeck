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

export function extractTextContent(content: unknown): string {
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
 * 倒序分块读取 `transcript.jsonl` 最新的若干条 JSON 记录（64KB 步进，对齐上游 `get_latest_transcript_entries`），
 * 避免单条超长回复超过 128KB 时被尾部固定窗口截断丢弃。
 */
export function readLatestTranscriptEntries(
	transcriptPath: string,
	maxEntries = 5,
	maxTotalBytes = 4 * 1024 * 1024,
): Array<Record<string, unknown>> {
	if (!transcriptPath || maxEntries <= 0) return [];
	try {
		const st = statSync(transcriptPath);
		if (!st.isFile() || st.size === 0) return [];
		const chunkSize = 64 * 1024;
		const entries: Array<Record<string, unknown>> = [];
		const fd = openSync(transcriptPath, "r");
		try {
			let cursor = st.size;
			let totalRead = 0;
			let carry: Buffer<ArrayBufferLike> = Buffer.alloc(0);

			while (
				cursor > 0 &&
				entries.length < maxEntries &&
				totalRead < maxTotalBytes
			) {
				const readSize = Math.min(
					chunkSize,
					cursor,
					maxTotalBytes - totalRead,
				);
				cursor -= readSize;
				totalRead += readSize;
				const chunk = Buffer.alloc(readSize);
				readSync(fd, chunk, 0, readSize, cursor);
				const combined =
					carry.length > 0 ? Buffer.concat([chunk, carry]) : chunk;

				const rawLines: Buffer<ArrayBufferLike>[] = [];
				let lineStart = 0;
				for (let i = 0; i < combined.length; i++) {
					if (combined[i] === 0x0a) {
						rawLines.push(combined.subarray(lineStart, i));
						lineStart = i + 1;
					}
				}
				rawLines.push(combined.subarray(lineStart));

				let completeLines: Buffer<ArrayBufferLike>[];
				if (cursor > 0) {
					carry = rawLines[0] ?? Buffer.alloc(0);
					completeLines = rawLines.slice(1);
				} else {
					carry = Buffer.alloc(0);
					completeLines = rawLines;
				}

				for (let i = completeLines.length - 1; i >= 0; i--) {
					const lineStr = completeLines[i].toString("utf8").trim();
					if (!lineStr) continue;
					try {
						const parsed = JSON.parse(lineStr);
						if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
							entries.push(parsed as Record<string, unknown>);
							if (entries.length >= maxEntries) break;
						}
					} catch {
						continue;
					}
				}
			}

			if (carry.length > 0 && entries.length < maxEntries && cursor === 0) {
				const lineStr = carry.toString("utf8").trim();
				if (lineStr) {
					try {
						const parsed = JSON.parse(lineStr);
						if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
							entries.push(parsed as Record<string, unknown>);
						}
					} catch {
						/* ignore */
					}
				}
			}
		} finally {
			closeSync(fd);
		}
		return entries;
	} catch {
		return [];
	}
}

/**
 * 倒序读取 `transcript.jsonl` 尾部最新步骤，**只检查最新一条 `PLANNER_RESPONSE`**。
 * 若最新一条 `PLANNER_RESPONSE` 仅调工具没有说话（content 为空），返回 `""`，绝不往前翻旧回合回复。
 */
export function extractLatestModelResponseStrict(
	transcriptPath: string,
	maxTotalBytes = 4 * 1024 * 1024,
): string {
	const entries = readLatestTranscriptEntries(transcriptPath, 5, maxTotalBytes);
	for (const entry of entries) {
		const isPlanner = entry.type === "PLANNER_RESPONSE";
		const isModelSource =
			entry.source === undefined || entry.source === "MODEL";
		if (isPlanner && isModelSource) {
			// 命中最新一条 PLANNER_RESPONSE 即刻停止（即使内容为空也绝不往前翻）
			return extractTextContent(entry.content).trim();
		}
	}
	return "";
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

	let db: ReturnType<typeof openRulesDatabase> | null = null;
	try {
		db = openRulesDatabase(remote.rulesDbPath, {
			fastOpen: true,
			skipCleanup: true,
		});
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
		db?.close();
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
