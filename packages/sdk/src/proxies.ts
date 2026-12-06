import type {
	OutboundProxyCreateInput,
	OutboundProxyInfo,
	OutboundProxyTestInput,
	OutboundProxyTestResult,
	OutboundProxyUpdateInput,
	PaginatedResult,
	ResolvedOutboundProxy,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 创建受管出站代理池 REST API（ADR-0074）。 */
export function createProxiesApi(client: Pick<VcpDeckClient, "request">) {
	return {
		list: (
			options?: { page?: number; pageSize?: number },
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options?.page) params.set("page", String(options.page));
			if (options?.pageSize) params.set("pageSize", String(options.pageSize));
			const qs = params.toString();
			return client.request<PaginatedResult<OutboundProxyInfo>>(
				"GET",
				`/api/proxies${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
		get: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<OutboundProxyInfo>(
				"GET",
				`/api/proxies/${encodeURIComponent(idOrSlug)}`,
				undefined,
				signal,
			),
		create: (input: OutboundProxyCreateInput, signal?: AbortSignal) =>
			client.request<OutboundProxyInfo>("POST", "/api/proxies", input, signal),
		update: (
			idOrSlug: string,
			input: OutboundProxyUpdateInput,
			signal?: AbortSignal,
		) =>
			client.request<OutboundProxyInfo>(
				"PATCH",
				`/api/proxies/${encodeURIComponent(idOrSlug)}`,
				input,
				signal,
			),
		delete: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<{ deleted: true }>(
				"DELETE",
				`/api/proxies/${encodeURIComponent(idOrSlug)}`,
				undefined,
				signal,
			),
		test: (
			idOrSlug: string,
			input?: OutboundProxyTestInput,
			signal?: AbortSignal,
		) =>
			client.request<OutboundProxyTestResult>(
				"POST",
				`/api/proxies/${encodeURIComponent(idOrSlug)}/test`,
				input ?? {},
				signal,
			),
		/** 显式解析可用代理 URL 与环境变量映射供外部程序复用。 */
		resolve: (idOrSlug: string, signal?: AbortSignal) =>
			client.request<ResolvedOutboundProxy>(
				"POST",
				`/api/proxies/${encodeURIComponent(idOrSlug)}/resolve`,
				{},
				signal,
			),
	};
}
