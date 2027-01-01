import type {
	BuiltinAgentScope,
	BuiltinAgentSpecCreateInput,
	BuiltinAgentSpecInfo,
	BuiltinAgentSpecUpdateInput,
	BuiltinAgentStateEntry,
	BuiltinAgentStateSetInput,
	BuiltinAgentSteerInput,
	BuiltinAgentTriggerInput,
	PaginatedResult,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 创建内置特化子 Agent REST API（ADR-0089）。 */
export function createBuiltinAgentsApi(
	client: Pick<VcpDeckClient, "request">,
) {
	return {
		list: (
			options?: {
				page?: number;
				pageSize?: number;
				scope?: BuiltinAgentScope;
			},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options?.page) params.set("page", String(options.page));
			if (options?.pageSize) params.set("pageSize", String(options.pageSize));
			if (options?.scope) params.set("scope", options.scope);
			const qs = params.toString();
			return client.request<PaginatedResult<BuiltinAgentSpecInfo>>(
				"GET",
				`/api/builtin-agents${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		get: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<BuiltinAgentSpecInfo>(
				"GET",
				`/api/builtin-agents/${encodeURIComponent(idOrSlug)}`,
				undefined,
				signal,
			),

		create: (input: BuiltinAgentSpecCreateInput, signal?: AbortSignal) =>
			client.request<BuiltinAgentSpecInfo>(
				"POST",
				"/api/builtin-agents",
				input,
				signal,
			),

		update: (
			idOrSlug: string,
			input: BuiltinAgentSpecUpdateInput,
			signal?: AbortSignal,
		) =>
			client.request<BuiltinAgentSpecInfo>(
				"PATCH",
				`/api/builtin-agents/${encodeURIComponent(idOrSlug)}`,
				input,
				signal,
			),

		delete: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<{ deleted: true }>(
				"DELETE",
				`/api/builtin-agents/${encodeURIComponent(idOrSlug)}`,
				undefined,
				signal,
			),

		listStates: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<BuiltinAgentStateEntry[]>(
				"GET",
				`/api/builtin-agents/${encodeURIComponent(idOrSlug)}/state`,
				undefined,
				signal,
			),

		setState: (
			idOrSlug: string,
			input: BuiltinAgentStateSetInput,
			signal?: AbortSignal,
		) =>
			client.request<BuiltinAgentStateEntry>(
				"PUT",
				`/api/builtin-agents/${encodeURIComponent(idOrSlug)}/state`,
				input,
				signal,
			),

		deleteState: (idOrSlug: string, key: string, signal?: AbortSignal) =>
			client.request<{ deleted: true }>(
				"DELETE",
				`/api/builtin-agents/${encodeURIComponent(idOrSlug)}/state/${encodeURIComponent(key)}`,
				undefined,
				signal,
			),

		trigger: (
			idOrSlug: string,
			input?: BuiltinAgentTriggerInput,
			signal?: AbortSignal,
		) =>
			client.request<{ taskId: string; agentSlug: string }>(
				"POST",
				`/api/builtin-agents/${encodeURIComponent(idOrSlug)}/trigger`,
				input ?? {},
				signal,
			),

		steerTask: (
			taskId: string,
			input: BuiltinAgentSteerInput,
			signal?: AbortSignal,
		) =>
			client.request<{ steered: true }>(
				"POST",
				`/api/builtin-agents/tasks/${encodeURIComponent(taskId)}/steer`,
				input,
				signal,
			),
	};
}
