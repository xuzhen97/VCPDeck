import type {
	McpAuditLogInfo,
	McpAuditStatus,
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

/** 创建 MCP 网关管理 REST API。 */
export function createMcpApi(client: Pick<VcpDeckClient, "request">) {
	return {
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
	};
}
