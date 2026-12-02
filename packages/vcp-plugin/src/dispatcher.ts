import type { VcpDeckClient } from "@vcpdeck/sdk";
import type { VcpRequest, VcpResponse } from "./types.js";
import { handleListClients } from "./handlers/clients.js";
import {
	handleListJobs,
	handleGetJob,
	handleGetJobOutput,
	handleRunShellJob,
	handleCancelJob,
} from "./handlers/jobs.js";
import {
	handleListRoots,
	handleListDirectory,
	handleStatFile,
	handleReadFile,
	handleWriteFile,
	handleMakeDirectory,
	handleDeleteFile,
	handleMoveFile,
} from "./handlers/files.js";
import {
	handleListFrpInstances,
	handleListFrpMappings,
	handleGetFrpMapping,
	handleCreateFrpMapping,
	handleDeleteFrpMapping,
} from "./handlers/frp.js";
import { handleGetStorageStatus } from "./handlers/storage.js";
import { handleListReleases } from "./handlers/releases.js";
import {
	handleDownloadFile,
	handleListShares,
	handleRevokeShare,
	handleShareFile,
} from "./handlers/share.js";
import {
	handleMcpCallTool,
	handleMcpDescribeTools,
	handleMcpListCatalog,
	handleMcpSearchTools,
} from "./handlers/mcp.js";

/** manifest 公开暴露的 4 个懒加载 MCP 元命令（极省 Token）。 */
export const VCP_MANIFEST_COMMANDS = [
	"McpListCatalog",
	"McpSearchTools",
	"McpDescribeTools",
	"McpCallTool",
] as const;

/** 保留向后兼容的 25 个历史直连命令。 */
export const VCP_LEGACY_COMMANDS = [
	"ListClients",
	"ListJobs",
	"GetJob",
	"GetJobOutput",
	"RunShellJob",
	"CancelJob",
	"ListRoots",
	"ListDirectory",
	"StatFile",
	"ReadFile",
	"WriteFile",
	"MakeDirectory",
	"DeleteFile",
	"MoveFile",
	"ListFrpInstances",
	"ListFrpMappings",
	"GetFrpMapping",
	"CreateFrpMapping",
	"DeleteFrpMapping",
	"GetStorageStatus",
	"ShareFile",
	"ListShares",
	"RevokeShare",
	"ListReleases",
	"DownloadFile",
] as const;

/** 分发器支持的全部动作标识符清单。 */
export const VCP_COMMANDS = [
	...VCP_MANIFEST_COMMANDS,
	...VCP_LEGACY_COMMANDS,
] as const;

export interface DispatchOptions {
	publicShareBaseUrl?: string;
	mcpProfile?: string;
}

/**
 * 分发执行 VCP 指令
 */
export async function dispatchCommand(
	client: VcpDeckClient,
	req: VcpRequest,
	optionsOrBaseUrl?: string | DispatchOptions,
): Promise<VcpResponse> {
	const dispatchOptions: DispatchOptions =
		typeof optionsOrBaseUrl === "string"
			? { publicShareBaseUrl: optionsOrBaseUrl }
			: (optionsOrBaseUrl ?? {});
	const publicShareBaseUrl = dispatchOptions.publicShareBaseUrl ?? "";
	const mcpProfile = dispatchOptions.mcpProfile;
	const { command, params: _nested, maid: _maid, ...flat } = req as Record<string, unknown>;
	const params: Record<string, unknown> = { ...flat, ...((_nested as Record<string, unknown>) ?? {}) };

	switch (command) {
		case "McpListCatalog":
			return handleMcpListCatalog(client, params, mcpProfile);
		case "McpSearchTools":
			return handleMcpSearchTools(client, params, mcpProfile);
		case "McpDescribeTools":
			return handleMcpDescribeTools(client, params, mcpProfile);
		case "McpCallTool":
			return handleMcpCallTool(client, params, mcpProfile);

		case "ListClients":
			return handleListClients(client);

		case "ListJobs":
			return handleListJobs(client, params);
		case "GetJob":
			return handleGetJob(client, params);
		case "GetJobOutput":
			return handleGetJobOutput(client, params);
		case "RunShellJob":
			return handleRunShellJob(client, params);
		case "CancelJob":
			return handleCancelJob(client, params);

		case "ListRoots":
			return handleListRoots(client, params);
		case "ListDirectory":
			return handleListDirectory(client, params);
		case "StatFile":
			return handleStatFile(client, params);
		case "ReadFile":
			return handleReadFile(client, params);
		case "WriteFile":
			return handleWriteFile(client, params);
		case "MakeDirectory":
			return handleMakeDirectory(client, params);
		case "DeleteFile":
			return handleDeleteFile(client, params);
		case "MoveFile":
			return handleMoveFile(client, params);

		case "ListFrpInstances":
			return handleListFrpInstances(client, params);
		case "ListFrpMappings":
			return handleListFrpMappings(client, params);
		case "GetFrpMapping":
			return handleGetFrpMapping(client, params);
		case "CreateFrpMapping":
			return handleCreateFrpMapping(client, params);
		case "DeleteFrpMapping":
			return handleDeleteFrpMapping(client, params);

		case "GetStorageStatus":
			return handleGetStorageStatus(client);

		case "ShareFile":
			return handleShareFile(client, params, publicShareBaseUrl);
		case "ListShares":
			return handleListShares(client, params);
		case "RevokeShare":
			return handleRevokeShare(client, params);

		case "ListReleases":
			return handleListReleases(client, params);

		case "DownloadFile":
			return handleDownloadFile(client, params, publicShareBaseUrl);

		default:
			throw new Error(`Unknown command identifier: "${command}"`);
	}
}
