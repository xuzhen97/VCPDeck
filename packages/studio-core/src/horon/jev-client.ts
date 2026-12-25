import type { ResolvedHoronJevConfig } from "./credentials.js";

/** OpenRouter 零数据留存策略（对齐上游 `backend/llm.py:ZERO_RETENTION`）。 */
const ZERO_RETENTION = { zdr: true, data_collection: "deny" } as const;

/** Jev 选择题请求结构。 */
export interface JevChoiceQuestion {
	type: "choice";
	instructions: string;
	criteria: Record<string, string>;
}

/** Jev 单题返回结构。 */
export interface JevAnswerEntry {
	probabilities: Record<string, number>;
}

/** `askJev` 可注入选项。 */
export interface AskJevOptions {
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
}

function sanitizeKey(message: string, apiKey: string): string {
	if (!apiKey) return message;
	return message.split(apiKey).join("***");
}

function isOpenRouterUrl(rawUrl: string): boolean {
	try {
		return new URL(rawUrl).hostname === "openrouter.ai";
	} catch {
		return false;
	}
}

/**
 * 调用 Jev 判定接口（与上游 `backend/llm.py:ask_jev` 协议一致）：
 * - 若 `baseUrl` 以 `/decisions` 或 `/systemone` 结尾则直连，否则拼 `/decisions`；
 * - OpenRouter 端点自动附带 `provider: { zdr: true, data_collection: "deny" }`；
 * - 返回 `{ [questionKey]: { probabilities: { yes: number, no: number } } }`。
 */
export async function askJev(
	config: ResolvedHoronJevConfig,
	state: string,
	questions: Record<string, JevChoiceQuestion>,
	options: AskJevOptions = {},
): Promise<Record<string, JevAnswerEntry>> {
	const fetchFn = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? 8000;
	const base = config.baseUrl.replace(/\/+$/, "");
	const url =
		base.endsWith("/decisions") || base.endsWith("/systemone")
			? base
			: `${base}/decisions`;

	const payload: Record<string, unknown> = {
		model: config.model,
		state,
		questions,
	};
	if (isOpenRouterUrl(base)) {
		payload.provider = { ...ZERO_RETENTION };
	}

	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		"User-Agent": "horon",
	};
	if (config.apiKey) {
		headers.Authorization = `Bearer ${config.apiKey}`;
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	timer.unref?.();

	let response: Response;
	try {
		response = await fetchFn(url, {
			method: "POST",
			headers,
			body: JSON.stringify(payload),
			signal: controller.signal,
		});
	} catch (err) {
		const raw = err instanceof Error ? err.message : String(err);
		throw new Error(sanitizeKey(`Jev request failed: ${raw}`, config.apiKey));
	} finally {
		clearTimeout(timer);
	}

	const rawText = await response.text();
	if (!response.ok) {
		throw new Error(
			sanitizeKey(
				`HTTP ${response.status} from ${url}: ${rawText.slice(0, 240)}`,
				config.apiKey,
			),
		);
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch {
		throw new Error(
			sanitizeKey(
				`Invalid JSON from Jev endpoint (${response.status}): ${rawText.slice(0, 200)}`,
				config.apiKey,
			),
		);
	}

	const answers = (parsed as { answers?: unknown } | null)?.answers;
	if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
		throw new Error("Jev response missing 'answers' object.");
	}
	return answers as Record<string, JevAnswerEntry>;
}
