/**
 * VCPDeck CLI MCP 子命令（ADR-0068）：
 *  - `vcpdeck mcp stdio`：为仅支持 stdio 的第三方程序桥接至 Streamable HTTP 网关；
 *  - `vcpdeck mcp upstreams list|sync` / `vcpdeck mcp profiles list`：快捷运维查询。
 */
import { createInterface } from "node:readline";
import { VcpDeckClient } from "@vcpdeck/sdk";
import { MCP_DEFAULT_PROFILE_SLUG } from "@vcpdeck/shared";
import { parseCommandArgs, stringOption } from "./arguments.js";
import { createAuthenticatedClient } from "./authenticated-client.js";
import type { ConfigPaths } from "./config.js";
import { resolveEnvironment } from "./environment.js";
import { formatTable } from "./table.js";

export interface McpCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
	error?: (message: string) => void;
	stdin?: NodeJS.ReadableStream;
	stdout?: NodeJS.WritableStream;
	fetch?: typeof globalThis.fetch;
}

function hasHelp(argv: string[]): boolean {
	return argv.includes("--help") || argv.includes("-h");
}

function mcpUsage(): string {
	return [
		"用法:",
		"  vcpdeck mcp stdio [--profile=<slug>] [--env=<name>] [--server=<url> --token=<token>]",
		"  vcpdeck mcp upstreams list [--env=<name>] [--json]",
		"  vcpdeck mcp upstreams sync <idOrSlug> [--env=<name>] [--json]",
		"  vcpdeck mcp profiles list [--env=<name>] [--json]",
		"",
		"说明:",
		"  stdio 模式会把 stdin 的 NDJSON MCP 消息转发到 /api/mcp/<profile>，",
		"  响应严格按行写回 stdout；所有错误与诊断提示只输出到 stderr。",
	].join("\n");
}

async function resolveStdioTarget(
	options: Record<string, string | true>,
	context: McpCommandContext,
): Promise<{
	serverUrl: string;
	authHeader: Record<string, string>;
}> {
	const processEnv = context.processEnv ?? process.env;
	const directServer = stringOption(options, "server");
	const directToken =
		stringOption(options, "token") ?? processEnv.VCPDECK_TOKEN;

	if (directServer) {
		if (!directToken) {
			throw new Error("使用 --server 直连 mcp stdio 时必须提供 --token 或 VCPDECK_TOKEN");
		}
		return {
			serverUrl: directServer.replace(/\/$/, ""),
			authHeader: { Authorization: `Bearer ${directToken}` },
		};
	}

	const env = await resolveEnvironment({
		environment: stringOption(options, "env"),
		paths: context.paths,
		processEnv,
	});
	if (!env.credentials) {
		throw new Error("当前环境缺少认证凭据");
	}
	if (env.credentials.type === "bearer") {
		return {
			serverUrl: env.server,
			authHeader: { Authorization: `Bearer ${env.credentials.token}` },
		};
	}
	const loginClient = new VcpDeckClient({
		baseUrl: env.server,
		auth: { type: "cookie" },
		fetch: context.fetch,
	});
	const { cookie } = await loginClient.auth.loginSession({
		username: env.credentials.username,
		password: env.credentials.password,
	});
	return {
		serverUrl: env.server,
		authHeader: { Cookie: cookie },
	};
}

/** 运行 `vcpdeck mcp stdio` 桥接循环。 */
export async function runMcpStdioBridge(
	argv: string[],
	context: McpCommandContext = {},
): Promise<void> {
	const parsed = parseCommandArgs(argv, {
		value: ["profile", "env", "server", "token"],
	});
	if (parsed.positionals.length > 0) {
		throw new Error(`mcp stdio 不接受位置参数: ${parsed.positionals[0]}`);
	}

	const profile = stringOption(parsed.options, "profile") ?? MCP_DEFAULT_PROFILE_SLUG;
	const { serverUrl, authHeader } = await resolveStdioTarget(
		parsed.options,
		context,
	);
	const endpoint = `${serverUrl}/api/mcp/${encodeURIComponent(profile)}`;
	const fetcher = context.fetch ?? globalThis.fetch.bind(globalThis);
	const stdin = context.stdin ?? process.stdin;
	const stdout = context.stdout ?? process.stdout;
	const errOut = context.error ?? console.error;

	let sessionId: string | null = null;
	let protocolVersion: string | null = null;

	const writeLine = (obj: unknown) => {
		stdout.write(`${JSON.stringify(obj)}\n`);
	};

	const forwardLine = async (line: string): Promise<void> => {
		const trimmed = line.trim();
		if (!trimmed) return;
		let rpcMsg: { id?: string | number | null };
		try {
			rpcMsg = JSON.parse(trimmed) as { id?: string | number | null };
		} catch {
			writeLine({
				jsonrpc: "2.0",
				id: null,
				error: { code: -32700, message: "Parse error" },
			});
			return;
		}

		const headers: Record<string, string> = {
			...authHeader,
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		};
		if (sessionId) headers["Mcp-Session-Id"] = sessionId;
		if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;

		try {
			const res = await fetcher(endpoint, {
				method: "POST",
				headers,
				body: trimmed,
			});
			const sid = res.headers.get("mcp-session-id");
			if (sid) sessionId = sid;
			const ver = res.headers.get("mcp-protocol-version");
			if (ver) protocolVersion = ver;

			if (res.status === 202) return;
			const bodyText = await res.text();
			if (!res.ok) {
				let msg = `HTTP ${res.status}`;
				try {
					const errJson = JSON.parse(bodyText) as { message?: string };
					if (errJson.message) msg = errJson.message;
				} catch {
					// 忽略非 JSON 响应体
				}
				if (rpcMsg.id !== undefined) {
					writeLine({
						jsonrpc: "2.0",
						id: rpcMsg.id,
						error: { code: -32000, message: msg },
					});
				} else {
					errOut(`[vcpdeck mcp stdio] ${msg}`);
				}
				return;
			}
			if (bodyText.trim().length > 0) {
				const parsedRes = JSON.parse(bodyText);
				writeLine(parsedRes);
			}
		} catch (cause) {
			const message = cause instanceof Error ? cause.message : String(cause);
			if (rpcMsg.id !== undefined) {
				writeLine({
					jsonrpc: "2.0",
					id: rpcMsg.id,
					error: { code: -32000, message },
				});
			} else {
				errOut(`[vcpdeck mcp stdio] ${message}`);
			}
		}
	};

	const rl = createInterface({ input: stdin, crlfDelay: Infinity });
	// 使用串行链保序处理，避免 initialize 尚未拿到 sessionId 时后续请求抢跑
	let chain = Promise.resolve();
	await new Promise<void>((resolve) => {
		rl.on("line", (line) => {
			chain = chain.then(() => forwardLine(line));
		});
		rl.on("close", () => {
			void chain.finally(async () => {
				if (sessionId) {
					await fetcher(endpoint, {
						method: "DELETE",
						headers: { ...authHeader, "Mcp-Session-Id": sessionId },
					}).catch(() => {});
				}
				resolve();
			});
		});
	});
}

/** 运行 `vcpdeck mcp` 命令组。 */
export async function runMcpCommand(
	subcommand: string | undefined,
	argv: string[],
	context: McpCommandContext = {},
): Promise<void> {
	const log = context.log ?? console.log;
	if (!subcommand || subcommand === "--help" || subcommand === "-h" || hasHelp(argv)) {
		log(mcpUsage());
		return;
	}

	if (subcommand === "stdio") {
		await runMcpStdioBridge(argv, context);
		return;
	}

	if (subcommand === "upstreams") {
		const [action, ...rest] = argv;
		if (action === "list") {
			const parsed = parseCommandArgs(rest, {
				value: ["env"],
				boolean: ["json"],
			});
			const env = await resolveEnvironment({
				environment: stringOption(parsed.options, "env"),
				paths: context.paths,
				processEnv: context.processEnv,
			});
			const client = await createAuthenticatedClient(env);
			const page = await client.mcp.upstreams.list({ page: 1, pageSize: 100 });
			if (parsed.options.json === true) {
				log(JSON.stringify(page.data, null, 2));
				return;
			}
			log(
				formatTable(
					page.data.map((u) => ({
						slug: u.slug,
						name: u.name,
						transport: u.transport,
						status: u.enabled ? u.healthStatus : "disabled",
						tools: String(u.toolCount),
						url: u.url ?? "builtin://vcpdeck",
					})),
					["slug", "name", "transport", "status", "tools", "url"],
				),
			);
			return;
		}
		if (action === "sync") {
			const parsed = parseCommandArgs(rest, {
				value: ["env"],
				boolean: ["json"],
			});
			const target = parsed.positionals[0];
			if (!target) throw new Error("请指定上游 id 或 slug");
			const env = await resolveEnvironment({
				environment: stringOption(parsed.options, "env"),
				paths: context.paths,
				processEnv: context.processEnv,
			});
			const client = await createAuthenticatedClient(env);
			const res = await client.mcp.upstreams.sync(target);
			if (parsed.options.json === true) {
				log(JSON.stringify(res, null, 2));
				return;
			}
			log(
				`同步完成: ${res.upstreamSlug}（总 ${res.toolCount} 个工具，新增 ${res.added}，更新 ${res.updated}，移除 ${res.removed}）`,
			);
			return;
		}
		throw new Error(mcpUsage());
	}

	if (subcommand === "profiles") {
		const [action, ...rest] = argv;
		if (action === "list") {
			const parsed = parseCommandArgs(rest, {
				value: ["env"],
				boolean: ["json"],
			});
			const env = await resolveEnvironment({
				environment: stringOption(parsed.options, "env"),
				paths: context.paths,
				processEnv: context.processEnv,
			});
			const client = await createAuthenticatedClient(env);
			const page = await client.mcp.profiles.list({ page: 1, pageSize: 100 });
			if (parsed.options.json === true) {
				log(JSON.stringify(page.data, null, 2));
				return;
			}
			log(
				formatTable(
					page.data.map((p) => ({
						slug: p.slug,
						name: p.name,
						mode: p.exposureMode,
						tools: String(p.resolvedToolCount),
						status: p.enabled ? "enabled" : "disabled",
						endpoint: `/api/mcp/${p.slug}`,
					})),
					["slug", "name", "mode", "tools", "status", "endpoint"],
				),
			);
			return;
		}
		throw new Error(mcpUsage());
	}

	throw new Error(mcpUsage());
}
