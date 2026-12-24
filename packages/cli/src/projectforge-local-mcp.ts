import * as readline from "node:readline";
import {
	handleLocalProjectForgeMcpRequest,
	type JsonRpcRequest,
	type LocalProjectForgeClientOptions,
} from "@vcpdeck/shared/projectforge-local";

export {
	callLocalProjectForgeMcpTool,
	handleLocalProjectForgeMcpRequest,
	isLocalProjectForgeToolName,
	type JsonRpcRequest,
	listLocalProjectForgeMcpTools,
	LOCAL_MCP_INSTRUCTIONS,
	LOCAL_TOOLS,
	PROJECTFORGE_DEVELOPMENT_PROMPT,
	PROJECTFORGE_PROMPT_NAME,
	PROJECTFORGE_PROMPT_URI,
} from "@vcpdeck/shared/projectforge-local";

/** 启动本机 ProjectForge stdio MCP 服务（`vcpdeck pf mcp`）。 */
export async function runLocalProjectForgeMcpServer(
	clientOptions: LocalProjectForgeClientOptions = {},
): Promise<void> {
	const rl = readline.createInterface({
		input: process.stdin,
		crlfDelay: Number.POSITIVE_INFINITY,
	});
	for await (const line of rl) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		let req: JsonRpcRequest;
		try {
			req = JSON.parse(trimmed) as JsonRpcRequest;
		} catch {
			process.stdout.write(
				`${JSON.stringify({
					jsonrpc: "2.0",
					id: null,
					error: { code: -32700, message: "Parse error" },
				})}\n`,
			);
			continue;
		}
		const resp = await handleLocalProjectForgeMcpRequest(req, clientOptions);
		if (resp) {
			process.stdout.write(`${JSON.stringify(resp)}\n`);
		}
	}
}
