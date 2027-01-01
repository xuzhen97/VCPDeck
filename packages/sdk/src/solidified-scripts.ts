import type {
	PaginatedResult,
	SolidifiedScriptApproveInput,
	SolidifiedScriptInfo,
	SolidifiedScriptProposeInput,
	SolidifiedScriptRollbackInput,
	SolidifiedScriptRunInput,
	SolidifiedScriptRunResult,
	SolidifiedScriptStatus,
	SolidifiedScriptVerifyInput,
	SolidifiedScriptVersionInfo,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 创建纠错脚本固化沉淀 REST API（ADR-0089）。 */
export function createSolidifiedScriptsApi(
	client: Pick<VcpDeckClient, "request">,
) {
	return {
		list: (
			options?: {
				agentSpecId?: string;
				status?: SolidifiedScriptStatus;
				runnerClientId?: string;
				page?: number;
				pageSize?: number;
			},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options?.agentSpecId) params.set("agentSpecId", options.agentSpecId);
			if (options?.status) params.set("status", options.status);
			if (options?.runnerClientId) {
				params.set("runnerClientId", options.runnerClientId);
			}
			if (options?.page) params.set("page", String(options.page));
			if (options?.pageSize) params.set("pageSize", String(options.pageSize));
			const qs = params.toString();
			return client.request<PaginatedResult<SolidifiedScriptInfo>>(
				"GET",
				`/api/solidified-scripts${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},

		get: (id: string, signal?: AbortSignal) =>
			client.request<{
				script: SolidifiedScriptInfo;
				versions: SolidifiedScriptVersionInfo[];
			}>(
				"GET",
				`/api/solidified-scripts/${encodeURIComponent(id)}`,
				undefined,
				signal,
			),

		propose: (input: SolidifiedScriptProposeInput, signal?: AbortSignal) =>
			client.request<{
				script: SolidifiedScriptInfo;
				version: SolidifiedScriptVersionInfo;
			}>("POST", "/api/solidified-scripts", input, signal),

		verify: (
			id: string,
			input?: SolidifiedScriptVerifyInput,
			signal?: AbortSignal,
		) =>
			client.request<SolidifiedScriptVersionInfo>(
				"POST",
				`/api/solidified-scripts/${encodeURIComponent(id)}/verify`,
				input ?? {},
				signal,
			),

		approve: (
			id: string,
			input?: SolidifiedScriptApproveInput,
			signal?: AbortSignal,
		) =>
			client.request<SolidifiedScriptInfo>(
				"POST",
				`/api/solidified-scripts/${encodeURIComponent(id)}/approve`,
				input ?? {},
				signal,
			),

		rollback: (
			id: string,
			input: SolidifiedScriptRollbackInput,
			signal?: AbortSignal,
		) =>
			client.request<SolidifiedScriptInfo>(
				"POST",
				`/api/solidified-scripts/${encodeURIComponent(id)}/rollback`,
				input,
				signal,
			),

		deprecate: (id: string, signal?: AbortSignal) =>
			client.request<SolidifiedScriptInfo>(
				"POST",
				`/api/solidified-scripts/${encodeURIComponent(id)}/deprecate`,
				{},
				signal,
			),

		run: (
			id: string,
			input?: SolidifiedScriptRunInput,
			signal?: AbortSignal,
		) =>
			client.request<SolidifiedScriptRunResult>(
				"POST",
				`/api/solidified-scripts/${encodeURIComponent(id)}/run`,
				input ?? {},
				signal,
			),
	};
}
