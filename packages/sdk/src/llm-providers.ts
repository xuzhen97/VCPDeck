import type {
	LlmModelProfileCreateInput,
	LlmModelProfileInfo,
	LlmModelProfileUpdateInput,
	LlmModelTestResult,
	LlmModelTier,
	PaginatedResult,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 创建 LLM 模型分级池 REST API（ADR-0089）。 */
export function createLlmProvidersApi(
	client: Pick<VcpDeckClient, "request">,
) {
	return {
		list: (
			options?: { page?: number; pageSize?: number; tier?: LlmModelTier },
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options?.page) params.set("page", String(options.page));
			if (options?.pageSize) params.set("pageSize", String(options.pageSize));
			if (options?.tier) params.set("tier", options.tier);
			const qs = params.toString();
			return client.request<PaginatedResult<LlmModelProfileInfo>>(
				"GET",
				`/api/llm-providers${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		get: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<LlmModelProfileInfo>(
				"GET",
				`/api/llm-providers/${encodeURIComponent(idOrSlug)}`,
				undefined,
				signal,
			),

		create: (input: LlmModelProfileCreateInput, signal?: AbortSignal) =>
			client.request<LlmModelProfileInfo>(
				"POST",
				"/api/llm-providers",
				input,
				signal,
			),

		update: (
			idOrSlug: string,
			input: LlmModelProfileUpdateInput,
			signal?: AbortSignal,
		) =>
			client.request<LlmModelProfileInfo>(
				"PATCH",
				`/api/llm-providers/${encodeURIComponent(idOrSlug)}`,
				input,
				signal,
			),

		delete: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<{ deleted: true }>(
				"DELETE",
				`/api/llm-providers/${encodeURIComponent(idOrSlug)}`,
				undefined,
				signal,
			),

		test: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<LlmModelTestResult>(
				"POST",
				`/api/llm-providers/${encodeURIComponent(idOrSlug)}/test`,
				{},
				signal,
			),
	};
}
