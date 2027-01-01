/**
 * 轻量统一 LLM 客户端（ADR-0089）。
 *
 * 零第三方 SDK 依赖，直接基于 Node.js fetch 调用 OpenAI Chat Completions
 * 与 Anthropic Messages 协议，支持 Tool Calling、AbortSignal 取消与错误处理。
 */
import type { LlmProtocol, LlmReasoningEffort } from "@vcpdeck/shared";

export interface LlmToolDefinition {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
}

export interface LlmToolCall {
	id: string;
	name: string;
	arguments: Record<string, unknown>;
}

export type LlmMessage =
	| { role: "system"; content: string }
	| {
			role: "user";
			content: string;
	  }
	| {
			role: "assistant";
			content: string;
			toolCalls?: LlmToolCall[];
	  }
	| {
			role: "tool";
			toolCallId: string;
			toolName: string;
			content: string;
	  };

export interface LlmChatRequest {
	protocol: LlmProtocol;
	baseUrl: string;
	model: string;
	apiKey: string | null;
	messages: LlmMessage[];
	tools?: LlmToolDefinition[];
	maxOutputTokens: number;
	temperature?: number | null;
	reasoningEffort?: LlmReasoningEffort | null;
	timeoutMs: number;
	signal?: AbortSignal;
	fetcher?: typeof globalThis.fetch;
}

export interface LlmChatResponse {
	text: string;
	toolCalls: LlmToolCall[];
	finishReason: string;
	usage?: {
		inputTokens?: number;
		outputTokens?: number;
	};
}

function safeJsonParseObject(raw: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
		return {};
	} catch {
		return {};
	}
}

function combineSignals(
	timeoutMs: number,
	external?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => {
		controller.abort(new Error(`LLM request timed out after ${timeoutMs}ms`));
	}, timeoutMs);
	const onExternalAbort = () => {
		controller.abort(external?.reason ?? new Error("Aborted"));
	};
	if (external) {
		if (external.aborted) {
			onExternalAbort();
		} else {
			external.addEventListener("abort", onExternalAbort, { once: true });
		}
	}
	return {
		signal: controller.signal,
		cleanup: () => {
			clearTimeout(timer);
			external?.removeEventListener("abort", onExternalAbort);
		},
	};
}

function buildOpenAiEndpoint(baseUrl: string): string {
	const trimmed = baseUrl.replace(/\/+$/, "");
	if (trimmed.endsWith("/chat/completions")) return trimmed;
	if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
	return `${trimmed}/v1/chat/completions`;
}

function buildAnthropicEndpoint(baseUrl: string): string {
	const trimmed = baseUrl.replace(/\/+$/, "");
	if (trimmed.endsWith("/messages")) return trimmed;
	if (trimmed.endsWith("/v1")) return `${trimmed}/messages`;
	return `${trimmed}/v1/messages`;
}

function sanitizeHttpError(status: number, bodyText: string): string {
	const compact = bodyText.replace(/\s+/g, " ").trim().slice(0, 280);
	return compact ? `HTTP ${status}: ${compact}` : `HTTP ${status}`;
}

async function callOpenAiCompatible(
	req: LlmChatRequest,
	fetcher: typeof globalThis.fetch,
	signal: AbortSignal,
): Promise<LlmChatResponse> {
	const messages = req.messages.map((msg) => {
		if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
			return {
				role: "assistant",
				content: msg.content || null,
				tool_calls: msg.toolCalls.map((tc) => ({
					id: tc.id,
					type: "function",
					function: {
						name: tc.name,
						arguments: JSON.stringify(tc.arguments),
					},
				})),
			};
		}
		if (msg.role === "tool") {
			return {
				role: "tool",
				tool_call_id: msg.toolCallId,
				content: msg.content,
			};
		}
		return { role: msg.role, content: msg.content };
	});

	const body: Record<string, unknown> = {
		model: req.model,
		messages,
		max_tokens: req.maxOutputTokens,
	};
	if (req.temperature !== undefined && req.temperature !== null) {
		body.temperature = req.temperature;
	}
	if (req.reasoningEffort) {
		body.reasoning_effort = req.reasoningEffort;
	}
	if (req.tools && req.tools.length > 0) {
		body.tools = req.tools.map((tool) => ({
			type: "function",
			function: {
				name: tool.name,
				description: tool.description,
				parameters: tool.inputSchema,
			},
		}));
		body.tool_choice = "auto";
	}

	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};
	if (req.apiKey) {
		headers.Authorization = `Bearer ${req.apiKey}`;
	}

	const res = await fetcher(buildOpenAiEndpoint(req.baseUrl), {
		method: "POST",
		headers,
		body: JSON.stringify(body),
		signal,
		redirect: "manual",
	});
	const rawText = await res.text();
	if (!res.ok) {
		throw new Error(sanitizeHttpError(res.status, rawText));
	}

	const json = JSON.parse(rawText) as {
		choices?: Array<{
			finish_reason?: string | null;
			message?: {
				content?: string | null;
				tool_calls?: Array<{
					id?: string;
					function?: { name?: string; arguments?: string };
				}>;
			};
		}>;
		usage?: { prompt_tokens?: number; completion_tokens?: number };
	};
	const choice = json.choices?.[0];
	const msg = choice?.message;
	const toolCalls: LlmToolCall[] = (msg?.tool_calls ?? [])
		.filter((tc) => Boolean(tc.function?.name))
		.map((tc, index) => ({
			id: tc.id || `call_${index}_${Date.now()}`,
			name: tc.function!.name!,
			arguments: safeJsonParseObject(tc.function?.arguments ?? "{}"),
		}));

	return {
		text: typeof msg?.content === "string" ? msg.content : "",
		toolCalls,
		finishReason: choice?.finish_reason ?? "stop",
		usage: json.usage
			? {
					inputTokens: json.usage.prompt_tokens,
					outputTokens: json.usage.completion_tokens,
				}
			: undefined,
	};
}

async function callAnthropic(
	req: LlmChatRequest,
	fetcher: typeof globalThis.fetch,
	signal: AbortSignal,
): Promise<LlmChatResponse> {
	const systemParts: string[] = [];
	const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [];

	for (const msg of req.messages) {
		if (msg.role === "system") {
			if (msg.content.trim()) systemParts.push(msg.content);
			continue;
		}
		if (msg.role === "user") {
			messages.push({ role: "user", content: msg.content });
			continue;
		}
		if (msg.role === "assistant") {
			const blocks: unknown[] = [];
			if (msg.content) blocks.push({ type: "text", text: msg.content });
			for (const tc of msg.toolCalls ?? []) {
				blocks.push({
					type: "tool_use",
					id: tc.id,
					name: tc.name,
					input: tc.arguments,
				});
			}
			messages.push({
				role: "assistant",
				content: blocks.length > 0 ? blocks : [{ type: "text", text: "" }],
			});
			continue;
		}
		if (msg.role === "tool") {
			const block = {
				type: "tool_result",
				tool_use_id: msg.toolCallId,
				content: msg.content,
			};
			const prev = messages[messages.length - 1];
			if (prev && prev.role === "user" && Array.isArray(prev.content)) {
				prev.content.push(block);
			} else {
				messages.push({ role: "user", content: [block] });
			}
		}
	}

	const body: Record<string, unknown> = {
		model: req.model,
		max_tokens: req.maxOutputTokens,
		messages,
	};
	if (systemParts.length > 0) {
		body.system = systemParts.join("\n\n");
	}
	if (req.temperature !== undefined && req.temperature !== null) {
		body.temperature = req.temperature;
	}
	if (req.reasoningEffort === "none") {
		body.thinking = { type: "disabled" };
	} else if (req.reasoningEffort) {
		const budgetByEffort: Record<Exclude<LlmReasoningEffort, "none">, number> = {
			minimal: 1024,
			low: 2048,
			medium: 8192,
			high: 16384,
			xhigh: 32768,
		};
		const budget = Math.min(
			budgetByEffort[req.reasoningEffort],
			Math.max(1024, req.maxOutputTokens - 256),
		);
		body.thinking = { type: "enabled", budget_tokens: budget };
	}
	if (req.tools && req.tools.length > 0) {
		body.tools = req.tools.map((tool) => ({
			name: tool.name,
			description: tool.description,
			input_schema: tool.inputSchema,
		}));
	}

	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		"anthropic-version": "2023-06-01",
	};
	if (req.apiKey) {
		headers["x-api-key"] = req.apiKey;
	}

	const res = await fetcher(buildAnthropicEndpoint(req.baseUrl), {
		method: "POST",
		headers,
		body: JSON.stringify(body),
		signal,
		redirect: "manual",
	});
	const rawText = await res.text();
	if (!res.ok) {
		throw new Error(sanitizeHttpError(res.status, rawText));
	}

	const json = JSON.parse(rawText) as {
		stop_reason?: string | null;
		content?: Array<
			| { type: "text"; text?: string }
			| {
					type: "tool_use";
					id?: string;
					name?: string;
					input?: Record<string, unknown>;
			  }
		>;
		usage?: { input_tokens?: number; output_tokens?: number };
	};
	const textParts: string[] = [];
	const toolCalls: LlmToolCall[] = [];
	for (const block of json.content ?? []) {
		if (block.type === "text" && typeof block.text === "string") {
			textParts.push(block.text);
		} else if (block.type === "tool_use" && block.name) {
			toolCalls.push({
				id: block.id || `toolu_${Date.now()}_${toolCalls.length}`,
				name: block.name,
				arguments: block.input ?? {},
			});
		}
	}

	return {
		text: textParts.join("\n"),
		toolCalls,
		finishReason: json.stop_reason ?? "end_turn",
		usage: json.usage
			? {
					inputTokens: json.usage.input_tokens,
					outputTokens: json.usage.output_tokens,
				}
			: undefined,
	};
}

/** 执行一次统一 LLM 对话/工具调用请求。 */
export async function invokeLlmChat(req: LlmChatRequest): Promise<LlmChatResponse> {
	const fetcher = req.fetcher ?? globalThis.fetch.bind(globalThis);
	const { signal, cleanup } = combineSignals(req.timeoutMs, req.signal);
	try {
		if (req.protocol === "anthropic") {
			return await callAnthropic(req, fetcher, signal);
		}
		return await callOpenAiCompatible(req, fetcher, signal);
	} finally {
		cleanup();
	}
}
