import type {
	ClientAnnotationsInput,
	ClientInfo,
	ClientListStatus,
	ClientPruneInput,
	ClientPrunePreview,
	ClientPruneRunResult,
	ClientPurgeResult,
	ClientRetireInput,
	ClientRetirePreview,
	ClientRetireResult,
	ClientRestoreResult,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

function clientsQuery(status?: ClientListStatus): string {
	return status ? `?${new URLSearchParams({ status }).toString()}` : "";
}

/** 创建 Client API（在线/离线/退役/收尾治理，ADR-0070）。 */
export function createClientsApi(client: Pick<VcpDeckClient, "request">) {
	return {
		/**
		 * 列表；兼容旧签名 `list(signal?)`，并新增 `list({ status?, signal? })` 状态过滤。
		 * 不传 status 保持服务端历史行为（只返回在线机，零破坏）。
		 */
		list: ((
			optionsOrSignal?: { status?: ClientListStatus; signal?: AbortSignal } | AbortSignal,
			legacySignal?: AbortSignal,
		) => {
			const options =
				optionsOrSignal instanceof AbortSignal || optionsOrSignal === undefined
					? { signal: optionsOrSignal as AbortSignal | undefined }
					: optionsOrSignal;
			return client.request<ClientInfo[]>(
				"GET",
				`/api/clients${clientsQuery(options.status)}`,
				undefined,
				"signal" in options ? options.signal : legacySignal,
			);
		}) as {
			(signal?: AbortSignal): Promise<ClientInfo[]>;
			(options: { status?: ClientListStatus; signal?: AbortSignal }): Promise<ClientInfo[]>;
		},
		/** 修改客户端别名（全局唯一；重名返回 409）。 */
		rename: (clientId: string, name: string, signal?: AbortSignal) =>
			client.request<ClientInfo>(
				"PATCH",
				`/api/clients/${encodeURIComponent(clientId)}/name`,
				{ name },
				signal,
			),
		/** 全量替换操作者注解（ADR-0055）；空输入清除。 */
		updateAnnotations: (
			clientId: string,
			annotations: ClientAnnotationsInput,
			signal?: AbortSignal,
		) =>
			client.request<ClientInfo>(
				"PUT",
				`/api/clients/${encodeURIComponent(clientId)}/annotations`,
				{ annotations },
				signal,
			),
		/** 退役预检（ADR-0070）：资源占用摘要与 blocked 原因。 */
		retirePreview: (clientId: string, signal?: AbortSignal) =>
			client.request<ClientRetirePreview>(
				"GET",
				`/api/clients/${encodeURIComponent(clientId)}/retire-preview`,
				undefined,
				signal,
			),
		/** 退役（仅离线机；有活跃资源时必须显式 cleanupResources）。 */
		retire: (clientId: string, input: ClientRetireInput = {}, signal?: AbortSignal) =>
			client.request<ClientRetireResult>(
				"POST",
				`/api/clients/${encodeURIComponent(clientId)}/retire`,
				input,
				signal,
			),
		/** 恢复已退役机器（回离线池并尽量复用原别名）。 */
		restore: (clientId: string, signal?: AbortSignal) =>
			client.request<ClientRestoreResult>(
				"POST",
				`/api/clients/${encodeURIComponent(clientId)}/restore`,
				{},
				signal,
			),
		/** 零关联物理 Purge（须已退役且 11 张历史引用表全为 0）。 */
		purge: (clientId: string, signal?: AbortSignal) =>
			client.request<ClientPurgeResult>(
				"DELETE",
				`/api/clients/${encodeURIComponent(clientId)}`,
				undefined,
				signal,
			),
		/** 批量离线 Prune 预览（按离线天数；无 clientIds 锁定）。 */
		prunePreview: (
			input: { offlineDays: number; cleanupResources?: boolean },
			signal?: AbortSignal,
		) =>
			client.request<ClientPrunePreview>(
				"POST",
				"/api/clients/prune/preview",
				input,
				signal,
			),
		/** 批量离线 Prune 执行（可传 clientIds 锁定预览集）。 */
		pruneRun: (input: ClientPruneInput, signal?: AbortSignal) =>
			client.request<ClientPruneRunResult>(
				"POST",
				"/api/clients/prune/run",
				input,
				signal,
			),
	};
}
