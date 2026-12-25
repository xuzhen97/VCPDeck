import type {
	StudioPluginConfigInfo,
	StudioPluginConfigPullInput,
	StudioPluginConfigPullResponse,
	StudioPluginConfigUpsertInput,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 跨宿主 Agent Studio 插件统一配置中心 REST API（ADR-0087）。 */
export function createStudioConfigApi(client: Pick<VcpDeckClient, "request">) {
	return {
		get: (signal?: AbortSignal) =>
			client.request<StudioPluginConfigInfo>(
				"GET",
				"/api/studio-config",
				undefined,
				signal,
			),
		update: (input: StudioPluginConfigUpsertInput, signal?: AbortSignal) =>
			client.request<StudioPluginConfigInfo>(
				"PUT",
				"/api/studio-config",
				input,
				signal,
			),
		pull: (input: StudioPluginConfigPullInput = {}, signal?: AbortSignal) =>
			client.request<StudioPluginConfigPullResponse>(
				"POST",
				"/api/studio-config/pull",
				input,
				signal,
			),
		push: (input: StudioPluginConfigUpsertInput, signal?: AbortSignal) =>
			client.request<StudioPluginConfigInfo>(
				"POST",
				"/api/studio-config/push",
				input,
				signal,
			),
	};
}
