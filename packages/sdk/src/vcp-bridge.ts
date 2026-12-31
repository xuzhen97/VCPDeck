import type {
	PaginatedResult,
	VcpAgentBindingCreateInput,
	VcpAgentBindingInfo,
	VcpAgentBindingUpdateInput,
	VcpBridgeConfigInfo,
	VcpBridgeConfigUpsertInput,
	VcpBridgeHealthStatus,
	VcpDiaryWriteInput,
	VcpDiaryWriteResult,
	VcpHumanPluginsListResult,
	VcpMemorySearchInput,
	VcpMemorySearchResult,
	VcpOneRingReadResult,
	VcpOneRingSyncInput,
	VcpOneRingSyncResult,
	VcpPluginCallInput,
	VcpPluginCallResult,
	VcpSkillDetail,
	VcpSkillFileResult,
	VcpSkillsListResult,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** VCPToolBox 记忆（RiverMemo / DailyNote）与 OneRing 桥接 REST API（ADR-0077）。 */
export function createVcpBridgeApi(client: Pick<VcpDeckClient, "request">) {
	return {
		getConfig: (signal?: AbortSignal) =>
			client.request<VcpBridgeConfigInfo>(
				"GET",
				"/api/vcp-bridge/config",
				undefined,
				signal,
			),
		updateConfig: (input: VcpBridgeConfigUpsertInput, signal?: AbortSignal) =>
			client.request<VcpBridgeConfigInfo>(
				"PUT",
				"/api/vcp-bridge/config",
				input,
				signal,
			),
		probeHealth: (signal?: AbortSignal) =>
			client.request<VcpBridgeHealthStatus>(
				"POST",
				"/api/vcp-bridge/probe",
				undefined,
				signal,
			),
		listAgents: (
			options: {
				page?: number;
				pageSize?: number;
				enabledOnly?: boolean;
				q?: string;
			} = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.page) params.set("page", String(options.page));
			if (options.pageSize) params.set("pageSize", String(options.pageSize));
			if (options.enabledOnly) params.set("enabledOnly", "true");
			if (options.q) params.set("q", options.q);
			const qs = params.toString();
			return client.request<PaginatedResult<VcpAgentBindingInfo>>(
				"GET",
				`/api/vcp-bridge/agents${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
		getAgent: (idOrName: string, signal?: AbortSignal) =>
			client.request<VcpAgentBindingInfo>(
				"GET",
				`/api/vcp-bridge/agents/${encodeURIComponent(idOrName)}`,
				undefined,
				signal,
			),
		createAgent: (input: VcpAgentBindingCreateInput, signal?: AbortSignal) =>
			client.request<VcpAgentBindingInfo>(
				"POST",
				"/api/vcp-bridge/agents",
				input,
				signal,
			),
		updateAgent: (
			idOrName: string,
			input: VcpAgentBindingUpdateInput,
			signal?: AbortSignal,
		) =>
			client.request<VcpAgentBindingInfo>(
				"PATCH",
				`/api/vcp-bridge/agents/${encodeURIComponent(idOrName)}`,
				input,
				signal,
			),
		deleteAgent: (idOrName: string, signal?: AbortSignal) =>
			client.request<{ deleted: true; id: string }>(
				"DELETE",
				`/api/vcp-bridge/agents/${encodeURIComponent(idOrName)}`,
				undefined,
				signal,
			),
		searchMemory: (input: VcpMemorySearchInput, signal?: AbortSignal) =>
			client.request<VcpMemorySearchResult>(
				"POST",
				"/api/vcp-bridge/memory/search",
				input,
				signal,
			),
		writeDiary: (input: VcpDiaryWriteInput, signal?: AbortSignal) =>
			client.request<VcpDiaryWriteResult>(
				"POST",
				"/api/vcp-bridge/diary",
				input,
				signal,
			),
		readOneRing: (
			agentName: string,
			options: { limit?: number; sinceId?: number; excludeSource?: string } = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.limit !== undefined) {
				params.set("limit", String(options.limit));
			}
			if (options.sinceId !== undefined) {
				params.set("sinceId", String(options.sinceId));
			}
			if (options.excludeSource !== undefined && options.excludeSource.trim()) {
				params.set("excludeSource", options.excludeSource.trim());
			}
			const qs = params.toString();
			return client.request<VcpOneRingReadResult>(
				"GET",
				`/api/vcp-bridge/onering/${encodeURIComponent(agentName)}${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
		recordOneRing: (input: VcpOneRingSyncInput, signal?: AbortSignal) =>
			client.request<VcpOneRingSyncResult>(
				"POST",
				"/api/vcp-bridge/onering/sync",
				input,
				signal,
			),
		listPlugins: (
			options: { refresh?: boolean } = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.refresh) params.set("refresh", "true");
			const qs = params.toString();
			return client.request<VcpHumanPluginsListResult>(
				"GET",
				`/api/vcp-bridge/plugins${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
		callPlugin: (input: VcpPluginCallInput, signal?: AbortSignal) =>
			client.request<VcpPluginCallResult>(
				"POST",
				"/api/vcp-bridge/plugins/call",
				input,
				signal,
			),
		listSkills: (
			options: { refresh?: boolean } = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.refresh) params.set("refresh", "true");
			const qs = params.toString();
			return client.request<VcpSkillsListResult>(
				"GET",
				`/api/vcp-bridge/skills${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
		getSkill: (name: string, signal?: AbortSignal) =>
			client.request<VcpSkillDetail>(
				"GET",
				`/api/vcp-bridge/skills/${encodeURIComponent(name)}`,
				undefined,
				signal,
			),
		readSkillFile: (name: string, path: string, signal?: AbortSignal) => {
			const params = new URLSearchParams({ path });
			return client.request<VcpSkillFileResult>(
				"GET",
				`/api/vcp-bridge/skills/${encodeURIComponent(name)}/file?${params.toString()}`,
				undefined,
				signal,
			);
		},
	};
}
