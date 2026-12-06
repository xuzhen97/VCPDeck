import type {
	McpAuditLogInfo,
	McpAuditStatus,
	McpJsonRpcRequest,
	McpJsonRpcResponse,
	McpOAuthAuthorizationTxInfo,
	McpOAuthClientInfo,
	McpOAuthConfigInfo,
	McpOAuthConfigUpdateInput,
	McpOAuthTokenInfo,
	McpProfileCreateInput,
	McpProfileInfo,
	McpProfileUpdateInput,
	McpResolvedToolsPreview,
	McpSyncResult,
	McpToolInfo,
	McpUpstreamCreateInput,
	McpUpstreamInfo,
	McpUpstreamUpdateInput,
	PaginatedResult,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 创建 MCP 网关管理及协议调用 REST API。 */
export function createMcpApi(client: Pick<VcpDeckClient, "request">) {
	return {
		/** 向指定 Profile 发起单次 MCP JSON-RPC 2.0 POST 调用。 */
		rpc: (
			profileSlug: string,
			body: McpJsonRpcRequest,
			signal?: AbortSignal,
		) =>
			client.request<McpJsonRpcResponse>(
				"POST",
				`/api/mcp/${encodeURIComponent(profileSlug)}`,
				body,
				signal,
			),
		/** 发起 MCP JSON-RPC 请求并解包 result，遇到 JSON-RPC error 时抛出错误。 */
		async callRpc<T = unknown>(
			profileSlug: string,
			method: string,
			params?: Record<string, unknown>,
			id: string | number = 1,
			signal?: AbortSignal,
		): Promise<T> {
			const res = await client.request<McpJsonRpcResponse>(
				"POST",
				`/api/mcp/${encodeURIComponent(profileSlug)}`,
				{
					jsonrpc: "2.0",
					id,
					method,
					...(params !== undefined ? { params } : {}),
				} satisfies McpJsonRpcRequest,
				signal,
			);
			if (res.error) {
				throw new Error(
					`MCP RPC error (${res.error.code}): ${res.error.message}`,
				);
			}
			return res.result as T;
		},
		upstreams: {
			list: (
				options?: { page?: number; pageSize?: number },
				signal?: AbortSignal,
			) => {
				const params = new URLSearchParams();
				if (options?.page) params.set("page", String(options.page));
				if (options?.pageSize) params.set("pageSize", String(options.pageSize));
				const qs = params.toString();
				return client.request<PaginatedResult<McpUpstreamInfo>>(
					"GET",
					`/api/mcp-admin/upstreams${qs ? `?${qs}` : ""}`,
					undefined,
					signal,
				);
			},
			create: (input: McpUpstreamCreateInput, signal?: AbortSignal) =>
				client.request<McpUpstreamInfo>(
					"POST",
					"/api/mcp-admin/upstreams",
					input,
					signal,
				),
			update: (
				id: string,
				input: McpUpstreamUpdateInput,
				signal?: AbortSignal,
			) =>
				client.request<McpUpstreamInfo>(
					"PATCH",
					`/api/mcp-admin/upstreams/${encodeURIComponent(id)}`,
					input,
					signal,
				),
			delete: (id: string, signal?: AbortSignal) =>
				client.request<{ id: string; deleted: true }>(
					"DELETE",
					`/api/mcp-admin/upstreams/${encodeURIComponent(id)}`,
					undefined,
					signal,
				),
			sync: (idOrSlug: string, signal?: AbortSignal) =>
				client.request<McpSyncResult>(
					"POST",
					`/api/mcp-admin/upstreams/${encodeURIComponent(idOrSlug)}/sync`,
					undefined,
					signal,
				),
			listTools: (
				id: string,
				options?: { query?: string; page?: number; pageSize?: number },
				signal?: AbortSignal,
			) => {
				const params = new URLSearchParams();
				if (options?.query) params.set("query", options.query);
				if (options?.page) params.set("page", String(options.page));
				if (options?.pageSize) params.set("pageSize", String(options.pageSize));
				const qs = params.toString();
				return client.request<PaginatedResult<McpToolInfo>>(
					"GET",
					`/api/mcp-admin/upstreams/${encodeURIComponent(id)}/tools${qs ? `?${qs}` : ""}`,
					undefined,
					signal,
				);
			},
		},
		profiles: {
			list: (
				options?: { page?: number; pageSize?: number },
				signal?: AbortSignal,
			) => {
				const params = new URLSearchParams();
				if (options?.page) params.set("page", String(options.page));
				if (options?.pageSize) params.set("pageSize", String(options.pageSize));
				const qs = params.toString();
				return client.request<PaginatedResult<McpProfileInfo>>(
					"GET",
					`/api/mcp-admin/profiles${qs ? `?${qs}` : ""}`,
					undefined,
					signal,
				);
			},
			create: (input: McpProfileCreateInput, signal?: AbortSignal) =>
				client.request<McpProfileInfo>(
					"POST",
					"/api/mcp-admin/profiles",
					input,
					signal,
				),
			update: (
				id: string,
				input: McpProfileUpdateInput,
				signal?: AbortSignal,
			) =>
				client.request<McpProfileInfo>(
					"PATCH",
					`/api/mcp-admin/profiles/${encodeURIComponent(id)}`,
					input,
					signal,
				),
			delete: (id: string, signal?: AbortSignal) =>
				client.request<{ id: string; deleted: true }>(
					"DELETE",
					`/api/mcp-admin/profiles/${encodeURIComponent(id)}`,
					undefined,
					signal,
				),
			resolvedTools: (id: string, signal?: AbortSignal) =>
				client.request<McpResolvedToolsPreview>(
					"GET",
					`/api/mcp-admin/profiles/${encodeURIComponent(id)}/resolved-tools`,
					undefined,
					signal,
				),
		},
		auditLogs: {
			list: (
				options?: {
					profileSlug?: string;
					upstreamSlug?: string;
					status?: McpAuditStatus;
					page?: number;
					pageSize?: number;
				},
				signal?: AbortSignal,
			) => {
				const params = new URLSearchParams();
				if (options?.profileSlug) params.set("profileSlug", options.profileSlug);
				if (options?.upstreamSlug) {
					params.set("upstreamSlug", options.upstreamSlug);
				}
				if (options?.status) params.set("status", options.status);
				if (options?.page) params.set("page", String(options.page));
				if (options?.pageSize) params.set("pageSize", String(options.pageSize));
				const qs = params.toString();
				return client.request<PaginatedResult<McpAuditLogInfo>>(
					"GET",
					`/api/mcp-admin/audit-logs${qs ? `?${qs}` : ""}`,
					undefined,
					signal,
				);
			},
		},
		oauth: {
			getConfig: (signal?: AbortSignal) =>
				client.request<McpOAuthConfigInfo>(
					"GET",
					"/api/mcp-admin/oauth/config",
					undefined,
					signal,
				),
			updateConfig: (input: McpOAuthConfigUpdateInput, signal?: AbortSignal) =>
				client.request<McpOAuthConfigInfo>(
					"PUT",
					"/api/mcp-admin/oauth/config",
					input,
					signal,
				),
			listClients: (signal?: AbortSignal) =>
				client.request<McpOAuthClientInfo[]>(
					"GET",
					"/api/mcp-admin/oauth/clients",
					undefined,
					signal,
				),
			deleteClient: (clientId: string, signal?: AbortSignal) =>
				client.request<{ deleted: true }>(
					"DELETE",
					`/api/mcp-admin/oauth/clients/${encodeURIComponent(clientId)}`,
					undefined,
					signal,
				),
			listTokens: (signal?: AbortSignal) =>
				client.request<McpOAuthTokenInfo[]>(
					"GET",
					"/api/mcp-admin/oauth/tokens",
					undefined,
					signal,
				),
			revokeToken: (tokenId: string, signal?: AbortSignal) =>
				client.request<{ revoked: true }>(
					"DELETE",
					`/api/mcp-admin/oauth/tokens/${encodeURIComponent(tokenId)}`,
					undefined,
					signal,
				),
			getAuthorizeTx: (txId: string, signal?: AbortSignal) =>
				client.request<McpOAuthAuthorizationTxInfo>(
					"GET",
					`/api/mcp/oauth/tx/${encodeURIComponent(txId)}`,
					undefined,
					signal,
				),
			approveAuthorizeTx: (txId: string, signal?: AbortSignal) =>
				client.request<{ redirectUrl: string }>(
					"POST",
					"/api/mcp/oauth/authorize/approve",
					{ txId },
					signal,
				),
			denyAuthorizeTx: (txId: string, signal?: AbortSignal) =>
				client.request<{ redirectUrl: string }>(
					"POST",
					"/api/mcp/oauth/authorize/deny",
					{ txId },
					signal,
				),
		},
	};
}
