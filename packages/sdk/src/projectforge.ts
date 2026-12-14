import type {
	PaginatedResult,
	ProjectForgeAuditInfo,
	ProjectForgeClientOverview,
	ProjectForgeCommand,
	ProjectForgeLocalAuthInfo,
	ProjectForgeRemoteProjectItem,
	ProjectForgeWorkspaceInfo,
	ProjectForgeWorkspaceUpsertInput,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "./client.js";

/** 分布式 ProjectForge REST API（ADR-0076）。 */
export function createProjectForgeApi(client: Pick<VcpDeckClient, "request">) {
	return {
		listClients: (signal?: AbortSignal) =>
			client.request<ProjectForgeClientOverview[]>(
				"GET",
				"/api/projectforge/clients",
				undefined,
				signal,
			),
		listProjects: (
			options: {
				clientId?: string;
				status?: string;
				q?: string;
				includeDeleted?: boolean;
				onlineOnly?: boolean;
				page?: number;
				pageSize?: number;
			} = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.clientId) params.set("clientId", options.clientId);
			if (options.status) params.set("status", options.status);
			if (options.q) params.set("q", options.q);
			if (options.includeDeleted) params.set("includeDeleted", "true");
			if (options.onlineOnly) params.set("onlineOnly", "true");
			if (options.page) params.set("page", String(options.page));
			if (options.pageSize) params.set("pageSize", String(options.pageSize));
			const qs = params.toString();
			return client.request<PaginatedResult<ProjectForgeRemoteProjectItem>>(
				"GET",
				`/api/projectforge/projects${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
		listAudits: (
			options: { clientId?: string; page?: number; pageSize?: number } = {},
			signal?: AbortSignal,
		) => {
			const params = new URLSearchParams();
			if (options.clientId) params.set("clientId", options.clientId);
			if (options.page) params.set("page", String(options.page));
			if (options.pageSize) params.set("pageSize", String(options.pageSize));
			const qs = params.toString();
			return client.request<PaginatedResult<ProjectForgeAuditInfo>>(
				"GET",
				`/api/projectforge/audits${qs ? `?${qs}` : ""}`,
				undefined,
				signal,
			);
		},
		listWorkspaces: (clientId: string, signal?: AbortSignal) =>
			client.request<ProjectForgeWorkspaceInfo[]>(
				"GET",
				`/api/clients/${encodeURIComponent(clientId)}/projectforge/workspaces`,
				undefined,
				signal,
			),
		upsertWorkspace: (
			clientId: string,
			input: ProjectForgeWorkspaceUpsertInput,
			signal?: AbortSignal,
		) =>
			client.request<{
				workspace: ProjectForgeWorkspaceInfo;
				workspaces: ProjectForgeWorkspaceInfo[];
			}>(
				"POST",
				`/api/clients/${encodeURIComponent(clientId)}/projectforge/workspaces`,
				input,
				signal,
			),
		removeWorkspace: (
			clientId: string,
			workspaceRef: string,
			signal?: AbortSignal,
		) =>
			client.request<{
				removed: string;
				workspaces: ProjectForgeWorkspaceInfo[];
			}>(
				"DELETE",
				`/api/clients/${encodeURIComponent(clientId)}/projectforge/workspaces/${encodeURIComponent(workspaceRef)}`,
				undefined,
				signal,
			),
		invoke: <T = unknown>(
			clientId: string,
			command: ProjectForgeCommand,
			params: Record<string, unknown> = {},
			options: { timeoutMs?: number; signal?: AbortSignal } = {},
		) =>
			client.request<T>(
				"POST",
				`/api/clients/${encodeURIComponent(clientId)}/projectforge/invoke`,
				{
					command,
					params,
					...(options.timeoutMs !== undefined
						? { timeoutMs: options.timeoutMs }
						: {}),
				},
				options.signal,
			),
		getLocalAuth: (
			options: { reveal?: boolean; signal?: AbortSignal } = {},
		) => {
			const qs = options.reveal ? "?reveal=true" : "";
			return client.request<ProjectForgeLocalAuthInfo>(
				"GET",
				`/api/projectforge/local-auth${qs}`,
				undefined,
				options.signal,
			);
		},
		setLocalAuth: (token: string, signal?: AbortSignal) =>
			client.request<ProjectForgeLocalAuthInfo>(
				"PUT",
				"/api/projectforge/local-auth",
				{ token },
				signal,
			),
		rotateLocalAuth: (signal?: AbortSignal) =>
			client.request<ProjectForgeLocalAuthInfo>(
				"POST",
				"/api/projectforge/local-auth/rotate",
				{},
				signal,
			),
	};
}
