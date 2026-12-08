/**
 * VCPDeck CLI MCP 子命令（ADR-0068）：
 *  - `vcpdeck mcp stdio`：为仅支持 stdio 的第三方程序桥接至 Streamable HTTP 网关；
 *  - `vcpdeck mcp catalog|search|describe|call`：直接通过 CLI 消费网关懒加载能力；
 *  - `vcpdeck mcp upstreams list|add|update|delete|sync|tools`：上游服务全生命周期管理；
 *  - `vcpdeck mcp profiles list|create|update|delete|preview`：网关包打包与裁剪管理；
 *  - `vcpdeck mcp audit`：最小调用审计查询。
 */
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { VcpDeckClient } from "@vcpdeck/sdk";
import {
	LOCAL_CLIENT_HEADER,
	MCP_AUDIT_STATUSES,
	MCP_DEFAULT_PROFILE_SLUG,
	parseMcpProfileCreateInput,
	parseMcpProfileUpdateInput,
	parseMcpServersJson,
	parseMcpUpstreamCreateInput,
	parseMcpUpstreamUpdateInput,
	type McpAuditStatus,
	type McpCallToolResult,
	type McpExposureMode,
	type McpExternalTransport,
	type McpProfileBindingInput,
	type McpProfileInfo,
	type McpUpstreamInfo,
} from "@vcpdeck/shared";
import { parseCommandArgs, stringOption } from "./arguments.js";
import { createAuthenticatedClient } from "./authenticated-client.js";
import type { ConfigPaths } from "./config.js";
import { resolveEnvironment } from "./environment.js";
import { resolveSelfClient } from "./self-client.js";
import { formatTable } from "./table.js";

const MAX_INPUT_BYTES = 128 * 1024;

export interface McpCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
	error?: (message: string) => void;
	stdin?: Readable;
	stdinIsTTY?: boolean;
	stdout?: NodeJS.WritableStream;
	fetch?: typeof globalThis.fetch;
	/** 测试可注入已认证客户端。 */
	client?: VcpDeckClient;
}

function hasHelp(argv: string[]): boolean {
	return argv.includes("--help") || argv.includes("-h");
}

function mcpUsage(): string {
	return [
		"用法:",
		"  网关消费与 stdio 桥接:",
		"    vcpdeck mcp stdio [--profile=<slug>] [--client=<name|id>] [--env=<name>] [--server=<url> --token=<token>]",
		"    vcpdeck mcp catalog [--profile=<slug>] [--upstream=<slug>] [--offset=<n>] [--limit=<n>] [--env=<name>] [--json]",
		"    vcpdeck mcp search <query> [--profile=<slug>] [--upstream=<slug>] [--limit=<n>] [--schema|--no-schema] [--env=<name>] [--json]",
		"    vcpdeck mcp describe <toolName...> [--profile=<slug>] [--env=<name>] [--json]",
		"    vcpdeck mcp call <toolName> [--args-json=<json> | --args-file=<path> | --args-stdin] [--profile=<slug>] [--env=<name>] [--json]",
		"",
		"  上游服务管理:",
		"    vcpdeck mcp upstreams list [--env=<name>] [--json]",
		"    vcpdeck mcp upstreams add --slug=<slug> --name=<name> --transport=streamable-http|sse|stdio [--url=<url> | --command=<cmd>] [--arg=<arg>]... [--cwd=<dir>] [--description=<text>] [--timeout=<ms>] [--proxy=<slug|id|none>] [--disabled] [--public-header=<K:V>]... [--secret-headers-file=<path> | --secret-headers-stdin] [--public-env=<K=V>]... [--secret-env-file=<path> | --secret-env-stdin] [--from-mcp-json=<path> [--server-key=<name>]] [--sync] [--env=<name>] [--json]",
		"    vcpdeck mcp upstreams update <idOrSlug> [--name=<name>] [--description=<text>] [--transport=streamable-http|sse|stdio] [--url=<url>] [--command=<cmd>] [--arg=<arg>]... [--cwd=<dir>] [--timeout=<ms>] [--proxy=<slug|id|none>] [--enable|--disable] [--public-header=<K:V>]... [--secret-headers-file=<path> | --secret-headers-stdin] [--public-env=<K=V>]... [--secret-env-file=<path> | --secret-env-stdin] [--clear-secrets] [--env=<name>] [--json]",
		"    vcpdeck mcp upstreams delete <idOrSlug> [--env=<name>] [--json]",
		"    vcpdeck mcp upstreams sync <idOrSlug> [--env=<name>] [--json]",
		"    vcpdeck mcp upstreams tools <idOrSlug> [--query=<text>] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"",
		"  网关包（Profile）管理:",
		"    vcpdeck mcp profiles list [--env=<name>] [--json]",
		"    vcpdeck mcp profiles create --slug=<slug> --name=<name> [--description=<text>] [--mode=lazy-meta|eager] [--pinned=<a,b>] [--max-output-bytes=<n>] [--disabled] [--bind=<upstream[:allow1,allow2][:deny1,deny2]>]... [--bindings-file=<path>] [--env=<name>] [--json]",
		"    vcpdeck mcp profiles update <idOrSlug> [--name=<name>] [--description=<text>] [--mode=lazy-meta|eager] [--pinned=<a,b>] [--max-output-bytes=<n>] [--enable|--disable] [--bind=<upstream[:allow1,allow2][:deny1,deny2]>]... [--bindings-file=<path>] [--env=<name>] [--json]",
		"    vcpdeck mcp profiles delete <idOrSlug> [--env=<name>] [--json]",
		"    vcpdeck mcp profiles preview <idOrSlug> [--env=<name>] [--json]",
		"",
		"  审计查询:",
		"    vcpdeck mcp audit [--profile=<slug>] [--upstream=<slug>] [--status=ok|error|denied] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"",
		"安全说明:",
		"  敏感认证 Headers 与敏感环境变量只允许经 --secret-*-file 或 --secret-*-stdin（非 TTY 重定向）传入，",
		"  禁止写入命令行参数；Headers 支持 JSON 对象或每行 'Key: Value'，环境变量支持 JSON 对象或每行 'KEY=VALUE'。",
	].join("\n");
}

function envOption(options: Record<string, string | true>): string | undefined {
	return stringOption(options, "env") ?? stringOption(options, "environment");
}

async function getAuthenticatedClient(
	options: Record<string, string | true>,
	context: McpCommandContext,
): Promise<VcpDeckClient> {
	if (context.client) return context.client;
	const env = await resolveEnvironment({
		environment: envOption(options),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	return createAuthenticatedClient(env);
}

async function readStreamLimited(
	stream: Readable,
	limit = MAX_INPUT_BYTES,
): Promise<string> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of stream) {
		const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
		total += buf.length;
		if (total > limit) {
			throw new Error(`输入内容超过 ${limit} 字节上限`);
		}
		chunks.push(buf);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function parseHeadersText(raw: string): Record<string, string> {
	const trimmed = raw.trim();
	if (!trimmed) return {};
	if (trimmed.startsWith("{")) {
		const parsed = JSON.parse(trimmed) as unknown;
		if (
			typeof parsed !== "object" ||
			parsed === null ||
			Array.isArray(parsed)
		) {
			throw new Error("Headers JSON 必须是键值对象");
		}
		const out: Record<string, string> = {};
		for (const [k, v] of Object.entries(parsed)) {
			if (typeof v !== "string") {
				throw new Error(`Header ${k} 的值必须是字符串`);
			}
			out[k] = v;
		}
		return out;
	}
	const out: Record<string, string> = {};
	for (const line of trimmed.split(/\r?\n/)) {
		const item = line.trim();
		if (!item || item.startsWith("#")) continue;
		const idx = item.indexOf(":");
		if (idx <= 0) {
			throw new Error(`Header 格式无效（需要 Key: Value）: ${item}`);
		}
		const key = item.slice(0, idx).trim();
		const value = item.slice(idx + 1).trim();
		if (!key || !value) {
			throw new Error(`Header 键或值不能为空: ${item}`);
		}
		out[key] = value;
	}
	return out;
}

function parsePublicHeaderFlags(values: string[] | undefined): Record<string, string> {
	if (!values || values.length === 0) return {};
	const out: Record<string, string> = {};
	for (const raw of values) {
		const idx = raw.indexOf(":");
		if (idx <= 0) {
			throw new Error(`--public-header 格式无效（需要 Key:Value）: ${raw}`);
		}
		out[raw.slice(0, idx).trim()] = raw.slice(idx + 1).trim();
	}
	return out;
}

function parseEnvText(raw: string): Record<string, string> {
	const trimmed = raw.trim();
	if (!trimmed) return {};
	if (trimmed.startsWith("{")) {
		const parsed = JSON.parse(trimmed) as unknown;
		if (
			typeof parsed !== "object" ||
			parsed === null ||
			Array.isArray(parsed)
		) {
			throw new Error("环境变量 JSON 必须是键值对象");
		}
		const out: Record<string, string> = {};
		for (const [k, v] of Object.entries(parsed)) {
			if (typeof v !== "string") {
				throw new Error(`环境变量 ${k} 的值必须是字符串`);
			}
			out[k] = v;
		}
		return out;
	}
	const out: Record<string, string> = {};
	for (const line of trimmed.split(/\r?\n/)) {
		const item = line.trim();
		if (!item || item.startsWith("#")) continue;
		const idx = item.indexOf("=");
		if (idx <= 0) {
			throw new Error(`环境变量格式无效（需要 KEY=VALUE）: ${item}`);
		}
		const key = item.slice(0, idx).trim();
		const value = item.slice(idx + 1);
		if (!key) {
			throw new Error(`环境变量名不能为空: ${item}`);
		}
		out[key] = value;
	}
	return out;
}

function parsePublicEnvFlags(values: string[] | undefined): Record<string, string> {
	if (!values || values.length === 0) return {};
	const out: Record<string, string> = {};
	for (const raw of values) {
		const idx = raw.indexOf("=");
		if (idx <= 0) {
			throw new Error(`--public-env 格式无效（需要 KEY=VALUE）: ${raw}`);
		}
		out[raw.slice(0, idx).trim()] = raw.slice(idx + 1);
	}
	return out;
}

async function readSecretHeadersFromOptions(
	options: Record<string, string | true>,
	context: McpCommandContext,
): Promise<Record<string, string> | null | undefined> {
	const clear = options["clear-secrets"] === true;
	const file = stringOption(options, "secret-headers-file");
	const fromStdin = options["secret-headers-stdin"] === true;
	const selectedCount = [clear, Boolean(file), fromStdin].filter(Boolean).length;
	if (selectedCount > 1) {
		throw new Error(
			"--secret-headers-file、--secret-headers-stdin 与 --clear-secrets 不能同时使用",
		);
	}
	if (clear) return null;
	if (file) {
		const raw = await readFile(file, "utf8");
		return parseHeadersText(raw);
	}
	if (fromStdin) {
		const isTTY = context.stdinIsTTY ?? process.stdin.isTTY === true;
		if (isTTY) {
			throw new Error(
				"--secret-headers-stdin 拒绝终端交互输入；请从受限本地文件重定向传入",
			);
		}
		const stdin = context.stdin ?? process.stdin;
		const raw = await readStreamLimited(stdin);
		const headers = parseHeadersText(raw);
		if (Object.keys(headers).length === 0) {
			throw new Error("stdin 未提供任何敏感 Header");
		}
		return headers;
	}
	return undefined;
}

async function readSecretEnvFromOptions(
	options: Record<string, string | true>,
	context: McpCommandContext,
): Promise<Record<string, string> | null | undefined> {
	const clear = options["clear-secrets"] === true;
	const file = stringOption(options, "secret-env-file");
	const fromStdin = options["secret-env-stdin"] === true;
	const selectedCount = [clear, Boolean(file), fromStdin].filter(Boolean).length;
	if (selectedCount > 1) {
		throw new Error(
			"--secret-env-file、--secret-env-stdin 与 --clear-secrets 不能同时使用",
		);
	}
	if (clear) return null;
	if (file) {
		const raw = await readFile(file, "utf8");
		return parseEnvText(raw);
	}
	if (fromStdin) {
		const isTTY = context.stdinIsTTY ?? process.stdin.isTTY === true;
		if (isTTY) {
			throw new Error(
				"--secret-env-stdin 拒绝终端交互输入；请从受限本地文件重定向传入",
			);
		}
		const stdin = context.stdin ?? process.stdin;
		const raw = await readStreamLimited(stdin);
		const envMap = parseEnvText(raw);
		if (Object.keys(envMap).length === 0) {
			throw new Error("stdin 未提供任何敏感环境变量");
		}
		return envMap;
	}
	return undefined;
}

function parseIntArg(raw: string | undefined, name: string): number | undefined {
	if (raw === undefined) return undefined;
	const n = Number.parseInt(raw, 10);
	if (!Number.isInteger(n)) {
		throw new Error(`--${name} 必须是整数`);
	}
	return n;
}

function splitCommaList(raw: string): string[] {
	return raw
		.split(",")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

async function listAllUpstreams(client: VcpDeckClient): Promise<McpUpstreamInfo[]> {
	const page = await client.mcp.upstreams.list({ page: 1, pageSize: 100 });
	return page.data;
}

async function listAllProfiles(client: VcpDeckClient): Promise<McpProfileInfo[]> {
	const page = await client.mcp.profiles.list({ page: 1, pageSize: 100 });
	return page.data;
}

async function resolveUpstreamByRef(
	client: VcpDeckClient,
	idOrSlug: string,
): Promise<McpUpstreamInfo> {
	const all = await listAllUpstreams(client);
	const matched = all.find((u) => u.id === idOrSlug || u.slug === idOrSlug);
	if (!matched) {
		throw new Error(`未找到上游服务: ${idOrSlug}`);
	}
	return matched;
}

async function resolveProfileByRef(
	client: VcpDeckClient,
	idOrSlug: string,
): Promise<McpProfileInfo> {
	const all = await listAllProfiles(client);
	const matched = all.find((p) => p.id === idOrSlug || p.slug === idOrSlug);
	if (!matched) {
		throw new Error(`未找到网关包 Profile: ${idOrSlug}`);
	}
	return matched;
}

async function resolveBindings(
	client: VcpDeckClient,
	bindFlags: string[] | undefined,
	bindingsFile: string | undefined,
): Promise<McpProfileBindingInput[] | undefined> {
	if (bindFlags && bindFlags.length > 0 && bindingsFile) {
		throw new Error("--bind 与 --bindings-file 不能同时使用");
	}
	if (!bindFlags?.length && !bindingsFile) return undefined;

	const upstreams = await listAllUpstreams(client);
	const findUpstreamId = (ref: string): string => {
		const hit = upstreams.find((u) => u.id === ref || u.slug === ref);
		if (!hit) throw new Error(`绑定引用了未知上游: ${ref}`);
		return hit.id;
	};

	if (bindingsFile) {
		const raw = JSON.parse(await readFile(bindingsFile, "utf8")) as unknown;
		if (!Array.isArray(raw)) {
			throw new Error("--bindings-file 内容必须是 JSON 数组");
		}
		return raw.map((item) => {
			if (typeof item !== "object" || item === null) {
				throw new Error("bindings 元素必须是对象");
			}
			const rec = item as {
				upstreamId?: unknown;
				upstreamSlug?: unknown;
				allowTools?: string[];
				denyTools?: string[];
			};
			const ref =
				typeof rec.upstreamId === "string"
					? rec.upstreamId
					: typeof rec.upstreamSlug === "string"
						? rec.upstreamSlug
						: "";
			if (!ref) throw new Error("bindings 元素缺少 upstreamId 或 upstreamSlug");
			return {
				upstreamId: findUpstreamId(ref),
				...(rec.allowTools ? { allowTools: rec.allowTools } : {}),
				...(rec.denyTools ? { denyTools: rec.denyTools } : {}),
			};
		});
	}

	return (bindFlags ?? []).map((spec) => {
		const [ref, allowRaw, denyRaw, ...extra] = spec.split(":");
		if (!ref || extra.length > 0) {
			throw new Error(
				`--bind 格式无效: ${spec}（期望 upstream[:allow1,allow2][:deny1,deny2]）`,
			);
		}
		return {
			upstreamId: findUpstreamId(ref.trim()),
			allowTools: allowRaw ? splitCommaList(allowRaw) : [],
			denyTools: denyRaw ? splitCommaList(denyRaw) : [],
		};
	});
}

// ── stdio 桥接 ──

async function resolveStdioTarget(
	options: Record<string, string | true>,
	context: McpCommandContext,
): Promise<{
	serverUrl: string;
	authHeader: Record<string, string>;
	resolveLocalClientId: () => Promise<string | undefined>;
}> {
	const processEnv = context.processEnv ?? process.env;
	const explicitClientRef = stringOption(options, "client");
	const directServer = stringOption(options, "server");
	const directToken =
		stringOption(options, "token") ?? processEnv.VCPDECK_TOKEN;

	const makeLazyResolver = (
		sdkClient: VcpDeckClient,
		serverOrigin: string,
		environmentName: string | null,
	): (() => Promise<string | undefined>) => {
		let pending: Promise<string | undefined> | null = null;
		return () => {
			if (!pending) {
				pending = (async () => {
					try {
						const result = await Promise.race([
							resolveSelfClient({
								client: sdkClient,
								serverOrigin,
								environmentName,
								explicitClientRef,
								paths: context.paths,
								processEnv,
							}),
							new Promise<null>((resolve) =>
								setTimeout(() => resolve(null), 1500),
							),
						]);
						return result && result.status === "resolved" && result.client
							? result.client.clientId
							: undefined;
					} catch {
						return undefined;
					}
				})();
			}
			return pending;
		};
	};

	if (directServer) {
		if (!directToken) {
			throw new Error("使用 --server 直连 mcp stdio 时必须提供 --token 或 VCPDECK_TOKEN");
		}
		const serverUrl = directServer.replace(/\/$/, "");
		const sdk = new VcpDeckClient({
			baseUrl: serverUrl,
			auth: { type: "bearer", token: directToken },
			fetch: context.fetch,
		});
		return {
			serverUrl,
			authHeader: { Authorization: `Bearer ${directToken}` },
			resolveLocalClientId: makeLazyResolver(sdk, serverUrl, null),
		};
	}

	const env = await resolveEnvironment({
		environment: envOption(options),
		paths: context.paths,
		processEnv,
	});
	if (!env.credentials) {
		throw new Error("当前环境缺少认证凭据");
	}
	if (env.credentials.type === "bearer") {
		const sdk = new VcpDeckClient({
			baseUrl: env.server,
			auth: { type: "bearer", token: env.credentials.token },
			fetch: context.fetch,
		});
		return {
			serverUrl: env.server,
			authHeader: { Authorization: `Bearer ${env.credentials.token}` },
			resolveLocalClientId: makeLazyResolver(sdk, env.server, env.name),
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
	const sdk = new VcpDeckClient({
		baseUrl: env.server,
		auth: { type: "cookie", cookie },
		fetch: context.fetch,
	});
	return {
		serverUrl: env.server,
		authHeader: { Cookie: cookie },
		resolveLocalClientId: makeLazyResolver(sdk, env.server, env.name),
	};
}

/** 运行 `vcpdeck mcp stdio` 桥接循环。 */
export async function runMcpStdioBridge(
	argv: string[],
	context: McpCommandContext = {},
): Promise<void> {
	const parsed = parseCommandArgs(argv, {
		value: ["profile", "client", "env", "environment", "server", "token"],
	});
	if (parsed.positionals.length > 0) {
		throw new Error(`mcp stdio 不接受位置参数: ${parsed.positionals[0]}`);
	}

	const profile = stringOption(parsed.options, "profile") ?? MCP_DEFAULT_PROFILE_SLUG;
	const { serverUrl, authHeader, resolveLocalClientId } = await resolveStdioTarget(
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
		let rpcMsg: { id?: string | number | null; method?: string };
		try {
			rpcMsg = JSON.parse(trimmed) as { id?: string | number | null; method?: string };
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
		if (rpcMsg.method === "tools/call") {
			const localClientId = await resolveLocalClientId();
			if (localClientId) headers[LOCAL_CLIENT_HEADER] = localClientId;
		}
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
				writeLine(JSON.parse(bodyText));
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

// ── 消费网关（catalog / search / describe / call） ──

async function callGatewayTool(
	client: VcpDeckClient,
	profile: string,
	name: string,
	args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
	const result = await client.mcp.callRpc<McpCallToolResult>(
		profile,
		"tools/call",
		{ name, arguments: args },
	);
	const text = (result.content ?? []).map((c) => c.text).join("\n");
	return { text, isError: result.isError === true };
}

async function runCatalogCommand(
	argv: string[],
	context: McpCommandContext,
	log: (msg: string) => void,
): Promise<void> {
	const parsed = parseCommandArgs(argv, {
		value: ["profile", "upstream", "offset", "limit", "env", "environment"],
		boolean: ["json"],
	});
	const profile = stringOption(parsed.options, "profile") ?? MCP_DEFAULT_PROFILE_SLUG;
	const upstream = stringOption(parsed.options, "upstream");
	const offset = parseIntArg(stringOption(parsed.options, "offset"), "offset");
	const limit = parseIntArg(stringOption(parsed.options, "limit"), "limit");
	const client = await getAuthenticatedClient(parsed.options, context);

	const res = await callGatewayTool(client, profile, "mcp_list_catalog", {
		...(upstream ? { upstream } : {}),
		...(offset !== undefined ? { offset } : {}),
		...(limit !== undefined ? { limit } : {}),
	});
	if (res.isError) throw new Error(res.text);
	log(res.text);
}

async function runSearchCommand(
	argv: string[],
	context: McpCommandContext,
	log: (msg: string) => void,
): Promise<void> {
	const parsed = parseCommandArgs(argv, {
		value: ["profile", "upstream", "limit", "env", "environment"],
		boolean: ["schema", "no-schema", "json"],
	});
	const query = parsed.positionals.join(" ").trim();
	if (!query) throw new Error("请提供检索关键词，例如: vcpdeck mcp search machines");
	const profile = stringOption(parsed.options, "profile") ?? MCP_DEFAULT_PROFILE_SLUG;
	const upstream = stringOption(parsed.options, "upstream");
	const limit = parseIntArg(stringOption(parsed.options, "limit"), "limit");
	if (parsed.options.schema === true && parsed.options["no-schema"] === true) {
		throw new Error("--schema 与 --no-schema 不能同时使用");
	}
	const includeSchema =
		parsed.options.schema === true
			? true
			: parsed.options["no-schema"] === true
				? false
				: undefined;

	const client = await getAuthenticatedClient(parsed.options, context);
	const res = await callGatewayTool(client, profile, "mcp_search_tools", {
		query,
		...(upstream ? { upstream } : {}),
		...(limit !== undefined ? { limit } : {}),
		...(includeSchema !== undefined ? { includeSchema } : {}),
	});
	if (res.isError) throw new Error(res.text);
	log(res.text);
}

async function runDescribeCommand(
	argv: string[],
	context: McpCommandContext,
	log: (msg: string) => void,
): Promise<void> {
	const parsed = parseCommandArgs(argv, {
		value: ["profile", "env", "environment"],
		boolean: ["json"],
	});
	const names = parsed.positionals.map((s) => s.trim()).filter(Boolean);
	if (names.length === 0) {
		throw new Error("请至少指定一个工具名，例如: vcpdeck mcp describe vcpdeck__run_command");
	}
	const profile = stringOption(parsed.options, "profile") ?? MCP_DEFAULT_PROFILE_SLUG;
	const client = await getAuthenticatedClient(parsed.options, context);
	const res = await callGatewayTool(client, profile, "mcp_describe_tools", {
		names,
	});
	if (res.isError) throw new Error(res.text);
	log(res.text);
}

async function runCallCommand(
	argv: string[],
	context: McpCommandContext,
	log: (msg: string) => void,
): Promise<void> {
	const parsed = parseCommandArgs(argv, {
		value: ["profile", "args-json", "args-file", "env", "environment"],
		boolean: ["args-stdin", "json"],
	});
	const toolName = parsed.positionals[0]?.trim();
	if (!toolName) {
		throw new Error("请指定要调用的暴露工具名，例如: vcpdeck mcp call vcpdeck__list_machines");
	}
	const argsJson = stringOption(parsed.options, "args-json");
	const argsFile = stringOption(parsed.options, "args-file");
	const argsStdin = parsed.options["args-stdin"] === true;
	if ([Boolean(argsJson), Boolean(argsFile), argsStdin].filter(Boolean).length > 1) {
		throw new Error("--args-json、--args-file 与 --args-stdin 不能同时使用");
	}

	let rawArgs = "{}";
	if (argsJson !== undefined) {
		rawArgs = argsJson;
	} else if (argsFile !== undefined) {
		rawArgs = await readFile(argsFile, "utf8");
	} else if (argsStdin) {
		rawArgs = (await readStreamLimited(context.stdin ?? process.stdin)).trim() || "{}";
	}
	const parsedArgs = JSON.parse(rawArgs) as unknown;
	if (
		typeof parsedArgs !== "object" ||
		parsedArgs === null ||
		Array.isArray(parsedArgs)
	) {
		throw new Error("工具参数必须是 JSON 对象");
	}

	const profile = stringOption(parsed.options, "profile") ?? MCP_DEFAULT_PROFILE_SLUG;
	const client = await getAuthenticatedClient(parsed.options, context);
	const res = await callGatewayTool(client, profile, "mcp_call_tool", {
		name: toolName,
		arguments: parsedArgs,
	});
	if (res.isError) throw new Error(res.text);
	if (parsed.options.json === true) {
		try {
			log(JSON.stringify(JSON.parse(res.text), null, 2));
			return;
		} catch {
			// 原样输出非 JSON 文本
		}
	}
	log(res.text);
}

// ── 上游管理命令 ──

async function runUpstreamsCommand(
	action: string | undefined,
	rest: string[],
	context: McpCommandContext,
	log: (msg: string) => void,
): Promise<void> {
	if (action === "list") {
		const parsed = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const client = await getAuthenticatedClient(parsed.options, context);
		const items = await listAllUpstreams(client);
		if (parsed.options.json === true) {
			log(JSON.stringify(items, null, 2));
			return;
		}
		log(
			formatTable(
				items.map((u) => ({
					slug: u.slug,
					name: u.name,
					transport: u.transport,
					status: u.enabled ? u.healthStatus : "disabled",
					tools: String(u.toolCount),
					target:
						u.transport === "stdio"
							? [u.command, ...(u.args ?? [])].filter(Boolean).join(" ")
							: (u.url ?? "builtin://vcpdeck"),
				})),
				["slug", "name", "transport", "status", "tools", "target"],
			),
		);
		return;
	}

	if (action === "add") {
		const parsed = parseCommandArgs(rest, {
			value: [
				"slug",
				"name",
				"description",
				"transport",
				"url",
				"command",
				"cwd",
				"timeout",
				"secret-headers-file",
				"secret-env-file",
				"from-mcp-json",
				"server-key",
				"proxy",
				"env",
				"environment",
			],
			boolean: [
				"disabled",
				"secret-headers-stdin",
				"secret-env-stdin",
				"sync",
				"json",
			],
			multiValue: ["public-header", "arg", "public-env"],
		});
		const fromMcpJson = stringOption(parsed.options, "from-mcp-json");
		const serverKey = stringOption(parsed.options, "server-key");

		let imported:
			| {
					suggestedSlug: string;
					name: string;
					command: string;
					args: string[];
					cwd: string | null;
					env: Record<string, string>;
			  }
			| undefined;
		if (fromMcpJson) {
			const rawJson = await readFile(fromMcpJson, "utf8");
			const candidates = parseMcpServersJson(rawJson);
			if (serverKey) {
				imported = candidates.find(
					(c) => c.key === serverKey || c.suggestedSlug === serverKey,
				);
				if (!imported) {
					throw new Error(
						`在 ${fromMcpJson} 中未找到 server "${serverKey}"（可用: ${candidates.map((c) => c.key).join(", ")}）`,
					);
				}
			} else if (candidates.length === 1) {
				imported = candidates[0];
			} else {
				throw new Error(
					`${fromMcpJson} 包含多个 MCP 服务（${candidates.map((c) => c.key).join(", ")}），请通过 --server-key=<name> 指定`,
				);
			}
		}

		const transport = (stringOption(parsed.options, "transport") ??
			(imported ? "stdio" : undefined)) as McpExternalTransport | undefined;
		const secretHeaders = await readSecretHeadersFromOptions(
			parsed.options,
			context,
		);
		const secretEnvFromFlags = await readSecretEnvFromOptions(
			parsed.options,
			context,
		);
		const mergedSecretEnv =
			imported || (secretEnvFromFlags && secretEnvFromFlags !== null)
				? {
						...(imported?.env ?? {}),
						...(secretEnvFromFlags && secretEnvFromFlags !== null
							? secretEnvFromFlags
							: {}),
					}
				: undefined;

		const proxyOpt = stringOption(parsed.options, "proxy");
		const proxyId =
			proxyOpt === undefined || proxyOpt === "none" ? undefined : proxyOpt;
		const isStdio = transport === "stdio";
		const input = parseMcpUpstreamCreateInput({
			slug: stringOption(parsed.options, "slug") ?? imported?.suggestedSlug,
			name: stringOption(parsed.options, "name") ?? imported?.name,
			...(stringOption(parsed.options, "description") !== undefined
				? { description: stringOption(parsed.options, "description") }
				: {}),
			transport,
			...(proxyId !== undefined ? { proxyId } : {}),
			...(isStdio
				? {
						command: stringOption(parsed.options, "command") ?? imported?.command,
						args:
							parsed.multi.arg && parsed.multi.arg.length > 0
								? parsed.multi.arg
								: (imported?.args ?? []),
						cwd: stringOption(parsed.options, "cwd") ?? imported?.cwd ?? null,
						publicEnv: parsePublicEnvFlags(parsed.multi["public-env"]),
						...(mergedSecretEnv ? { secretEnv: mergedSecretEnv } : {}),
					}
				: {
						url: stringOption(parsed.options, "url"),
						publicHeaders: parsePublicHeaderFlags(parsed.multi["public-header"]),
						...(secretHeaders && secretHeaders !== null
							? { secretHeaders }
							: {}),
					}),
			...(stringOption(parsed.options, "timeout") !== undefined
				? { timeoutMs: parseIntArg(stringOption(parsed.options, "timeout"), "timeout") }
				: {}),
			enabled: parsed.options.disabled !== true,
		});
		const client = await getAuthenticatedClient(parsed.options, context);
		const created = await client.mcp.upstreams.create(input);
		const syncRes =
			parsed.options.sync === true
				? await client.mcp.upstreams.sync(created.id)
				: undefined;

		if (parsed.options.json === true) {
			log(JSON.stringify(syncRes ? { upstream: created, sync: syncRes } : created, null, 2));
			return;
		}
		log(
			`已添加上游 ${created.slug} (${created.id})${syncRes ? `，已同步 ${syncRes.toolCount} 个工具` : ""}`,
		);
		return;
	}

	if (action === "update") {
		const parsed = parseCommandArgs(rest, {
			value: [
				"name",
				"description",
				"transport",
				"url",
				"command",
				"cwd",
				"timeout",
				"secret-headers-file",
				"secret-env-file",
				"proxy",
				"env",
				"environment",
			],
			boolean: [
				"enable",
				"disable",
				"secret-headers-stdin",
				"secret-env-stdin",
				"clear-secrets",
				"json",
			],
			multiValue: ["public-header", "arg", "public-env"],
		});
		const targetRef = parsed.positionals[0];
		if (!targetRef) throw new Error("请指定上游 id 或 slug");
		if (parsed.options.enable === true && parsed.options.disable === true) {
			throw new Error("--enable 与 --disable 不能同时使用");
		}

		const client = await getAuthenticatedClient(parsed.options, context);
		const target = await resolveUpstreamByRef(client, targetRef);
		const nextTransport = (stringOption(parsed.options, "transport") ??
			target.transport) as McpExternalTransport;

		const clearSecrets = parsed.options["clear-secrets"] === true;
		const secretHeaders =
			nextTransport === "stdio"
				? undefined
				: await readSecretHeadersFromOptions(parsed.options, context);
		const secretEnv =
			nextTransport === "stdio"
				? await readSecretEnvFromOptions(parsed.options, context)
				: undefined;
		if (clearSecrets && nextTransport !== "stdio" && secretEnv !== undefined) {
			// 互斥由下方统一处理
		}
		const publicHeaders = parsed.multi["public-header"]?.length
			? parsePublicHeaderFlags(parsed.multi["public-header"])
			: undefined;
		const publicEnv = parsed.multi["public-env"]?.length
			? parsePublicEnvFlags(parsed.multi["public-env"])
			: undefined;

		const proxyOpt = stringOption(parsed.options, "proxy");
		const patch = parseMcpUpstreamUpdateInput({
			...(proxyOpt !== undefined
				? { proxyId: proxyOpt === "none" || proxyOpt === "" ? null : proxyOpt }
				: {}),
			...(stringOption(parsed.options, "name") !== undefined
				? { name: stringOption(parsed.options, "name") }
				: {}),
			...(stringOption(parsed.options, "description") !== undefined
				? { description: stringOption(parsed.options, "description") }
				: {}),
			...(stringOption(parsed.options, "transport") !== undefined
				? {
						transport: stringOption(
							parsed.options,
							"transport",
						) as McpExternalTransport,
					}
				: {}),
			...(stringOption(parsed.options, "url") !== undefined
				? { url: stringOption(parsed.options, "url") }
				: {}),
			...(stringOption(parsed.options, "command") !== undefined
				? { command: stringOption(parsed.options, "command") }
				: {}),
			...(parsed.multi.arg?.length ? { args: parsed.multi.arg } : {}),
			...(stringOption(parsed.options, "cwd") !== undefined
				? { cwd: stringOption(parsed.options, "cwd") }
				: {}),
			...(stringOption(parsed.options, "timeout") !== undefined
				? { timeoutMs: parseIntArg(stringOption(parsed.options, "timeout"), "timeout") }
				: {}),
			...(parsed.options.enable === true
				? { enabled: true }
				: parsed.options.disable === true
					? { enabled: false }
					: {}),
			...(publicHeaders ? { publicHeaders } : {}),
			...(secretHeaders !== undefined ? { secretHeaders } : {}),
			...(publicEnv ? { publicEnv } : {}),
			...(secretEnv !== undefined ? { secretEnv } : {}),
		});

		const updated = await client.mcp.upstreams.update(target.id, patch);
		if (parsed.options.json === true) {
			log(JSON.stringify(updated, null, 2));
			return;
		}
		log(`已更新上游 ${updated.slug} (${updated.id})`);
		return;
	}

	if (action === "delete") {
		const parsed = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const targetRef = parsed.positionals[0];
		if (!targetRef) throw new Error("请指定上游 id 或 slug");
		const client = await getAuthenticatedClient(parsed.options, context);
		const target = await resolveUpstreamByRef(client, targetRef);
		const res = await client.mcp.upstreams.delete(target.id);
		if (parsed.options.json === true) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已删除上游 ${target.slug} (${target.id})`);
		return;
	}

	if (action === "sync") {
		const parsed = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const target = parsed.positionals[0];
		if (!target) throw new Error("请指定上游 id 或 slug");
		const client = await getAuthenticatedClient(parsed.options, context);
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

	if (action === "tools") {
		const parsed = parseCommandArgs(rest, {
			value: ["query", "page", "page-size", "env", "environment"],
			boolean: ["json"],
		});
		const targetRef = parsed.positionals[0];
		if (!targetRef) throw new Error("请指定上游 id 或 slug");
		const client = await getAuthenticatedClient(parsed.options, context);
		const target = await resolveUpstreamByRef(client, targetRef);
		const page = await client.mcp.upstreams.listTools(target.id, {
			query: stringOption(parsed.options, "query"),
			page: parseIntArg(stringOption(parsed.options, "page"), "page"),
			pageSize: parseIntArg(stringOption(parsed.options, "page-size"), "page-size"),
		});
		if (parsed.options.json === true) {
			log(JSON.stringify(page, null, 2));
			return;
		}
		log(
			formatTable(
				page.data.map((t) => ({
					exposed: t.exposedName,
					risk: t.riskLevel,
					summary: t.summary,
				})),
				["exposed", "risk", "summary"],
			),
		);
		return;
	}

	throw new Error(mcpUsage());
}

// ── Profile 管理命令 ──

async function runProfilesCommand(
	action: string | undefined,
	rest: string[],
	context: McpCommandContext,
	log: (msg: string) => void,
): Promise<void> {
	if (action === "list") {
		const parsed = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const client = await getAuthenticatedClient(parsed.options, context);
		const items = await listAllProfiles(client);
		if (parsed.options.json === true) {
			log(JSON.stringify(items, null, 2));
			return;
		}
		log(
			formatTable(
				items.map((p) => ({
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

	if (action === "create") {
		const parsed = parseCommandArgs(rest, {
			value: [
				"slug",
				"name",
				"description",
				"mode",
				"pinned",
				"max-output-bytes",
				"bindings-file",
				"env",
				"environment",
			],
			boolean: ["disabled", "json"],
			multiValue: ["bind"],
		});
		const client = await getAuthenticatedClient(parsed.options, context);
		const bindings = await resolveBindings(
			client,
			parsed.multi.bind,
			stringOption(parsed.options, "bindings-file"),
		);
		const pinnedRaw = stringOption(parsed.options, "pinned");
		const input = parseMcpProfileCreateInput({
			slug: stringOption(parsed.options, "slug"),
			name: stringOption(parsed.options, "name"),
			...(stringOption(parsed.options, "description") !== undefined
				? { description: stringOption(parsed.options, "description") }
				: {}),
			...(stringOption(parsed.options, "mode") !== undefined
				? { exposureMode: stringOption(parsed.options, "mode") as McpExposureMode }
				: {}),
			...(pinnedRaw !== undefined
				? { pinnedTools: splitCommaList(pinnedRaw) }
				: {}),
			...(stringOption(parsed.options, "max-output-bytes") !== undefined
				? {
						maxOutputBytes: parseIntArg(
							stringOption(parsed.options, "max-output-bytes"),
							"max-output-bytes",
						),
					}
				: {}),
			enabled: parsed.options.disabled !== true,
			...(bindings ? { bindings } : {}),
		});
		const created = await client.mcp.profiles.create(input);
		if (parsed.options.json === true) {
			log(JSON.stringify(created, null, 2));
			return;
		}
		log(
			`已创建网关包 ${created.slug} (${created.id})，端点 /api/mcp/${created.slug}，已聚合 ${created.resolvedToolCount} 个工具`,
		);
		return;
	}

	if (action === "update") {
		const parsed = parseCommandArgs(rest, {
			value: [
				"name",
				"description",
				"mode",
				"pinned",
				"max-output-bytes",
				"bindings-file",
				"env",
				"environment",
			],
			boolean: ["enable", "disable", "json"],
			multiValue: ["bind"],
		});
		const targetRef = parsed.positionals[0];
		if (!targetRef) throw new Error("请指定 Profile id 或 slug");
		if (parsed.options.enable === true && parsed.options.disable === true) {
			throw new Error("--enable 与 --disable 不能同时使用");
		}
		const client = await getAuthenticatedClient(parsed.options, context);
		const target = await resolveProfileByRef(client, targetRef);
		const bindings = await resolveBindings(
			client,
			parsed.multi.bind,
			stringOption(parsed.options, "bindings-file"),
		);
		const pinnedRaw = stringOption(parsed.options, "pinned");
		const patch = parseMcpProfileUpdateInput({
			...(stringOption(parsed.options, "name") !== undefined
				? { name: stringOption(parsed.options, "name") }
				: {}),
			...(stringOption(parsed.options, "description") !== undefined
				? { description: stringOption(parsed.options, "description") }
				: {}),
			...(stringOption(parsed.options, "mode") !== undefined
				? { exposureMode: stringOption(parsed.options, "mode") as McpExposureMode }
				: {}),
			...(pinnedRaw !== undefined
				? { pinnedTools: splitCommaList(pinnedRaw) }
				: {}),
			...(stringOption(parsed.options, "max-output-bytes") !== undefined
				? {
						maxOutputBytes: parseIntArg(
							stringOption(parsed.options, "max-output-bytes"),
							"max-output-bytes",
						),
					}
				: {}),
			...(parsed.options.enable === true
				? { enabled: true }
				: parsed.options.disable === true
					? { enabled: false }
					: {}),
			...(bindings ? { bindings } : {}),
		});
		const updated = await client.mcp.profiles.update(target.id, patch);
		if (parsed.options.json === true) {
			log(JSON.stringify(updated, null, 2));
			return;
		}
		log(
			`已更新网关包 ${updated.slug} (${updated.id})，已聚合 ${updated.resolvedToolCount} 个工具`,
		);
		return;
	}

	if (action === "delete") {
		const parsed = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const targetRef = parsed.positionals[0];
		if (!targetRef) throw new Error("请指定 Profile id 或 slug");
		const client = await getAuthenticatedClient(parsed.options, context);
		const target = await resolveProfileByRef(client, targetRef);
		const res = await client.mcp.profiles.delete(target.id);
		if (parsed.options.json === true) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已删除网关包 ${target.slug} (${target.id})`);
		return;
	}

	if (action === "preview") {
		const parsed = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const targetRef = parsed.positionals[0];
		if (!targetRef) throw new Error("请指定 Profile id 或 slug");
		const client = await getAuthenticatedClient(parsed.options, context);
		const target = await resolveProfileByRef(client, targetRef);
		const preview = await client.mcp.profiles.resolvedTools(target.id);
		if (parsed.options.json === true) {
			log(JSON.stringify(preview, null, 2));
			return;
		}
		log(
			`网关包 ${preview.profileSlug} (${preview.exposureMode})：总聚合 ${preview.totalTools} 个工具，列表暴露 ${preview.exposedOnListCount} 个，估算 ${preview.estimatedCurrentTokens} Token（全量约 ${preview.estimatedEagerTokens} Token）`,
		);
		if (preview.tools.length > 0) {
			log(
				formatTable(
					preview.tools.map((t) => ({
						exposed: t.exposedName,
						risk: t.riskLevel,
						summary: t.summary,
					})),
					["exposed", "risk", "summary"],
				),
			);
		}
		return;
	}

	throw new Error(mcpUsage());
}

// ── 审计查询 ──

async function runAuditCommand(
	argv: string[],
	context: McpCommandContext,
	log: (msg: string) => void,
): Promise<void> {
	const parsed = parseCommandArgs(argv, {
		value: [
			"profile",
			"upstream",
			"status",
			"page",
			"page-size",
			"env",
			"environment",
		],
		boolean: ["json"],
	});
	const statusRaw = stringOption(parsed.options, "status");
	if (
		statusRaw &&
		!(MCP_AUDIT_STATUSES as readonly string[]).includes(statusRaw)
	) {
		throw new Error(`--status 必须是 ${MCP_AUDIT_STATUSES.join(" / ")}`);
	}
	const client = await getAuthenticatedClient(parsed.options, context);
	const page = await client.mcp.auditLogs.list({
		profileSlug: stringOption(parsed.options, "profile"),
		upstreamSlug: stringOption(parsed.options, "upstream"),
		status: statusRaw as McpAuditStatus | undefined,
		page: parseIntArg(stringOption(parsed.options, "page"), "page"),
		pageSize: parseIntArg(stringOption(parsed.options, "page-size"), "page-size"),
	});
	if (parsed.options.json === true) {
		log(JSON.stringify(page, null, 2));
		return;
	}
	log(
		`共 ${page.total} 条（第 ${page.page}/${Math.max(1, page.totalPages)} 页，每页 ${page.pageSize} 条）`,
	);
	if (page.data.length === 0) {
		log("暂无匹配的 MCP 调用审计记录。");
		return;
	}
	log(
		formatTable(
			page.data.map((row) => ({
				at: row.createdAt,
				profile: row.profileSlug,
				upstream: row.upstreamSlug,
				tool: row.toolName,
				actor: row.actorName ?? "-",
				status: row.status,
				error: row.errorCode ?? "-",
				duration: `${row.durationMs}ms`,
				bytes: `${row.outputBytes}${row.truncated ? "+" : ""}`,
			})),
			[
				"at",
				"profile",
				"upstream",
				"tool",
				"actor",
				"status",
				"error",
				"duration",
				"bytes",
			],
		),
	);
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

	switch (subcommand) {
		case "stdio":
			await runMcpStdioBridge(argv, context);
			return;
		case "catalog":
			await runCatalogCommand(argv, context, log);
			return;
		case "search":
			await runSearchCommand(argv, context, log);
			return;
		case "describe":
			await runDescribeCommand(argv, context, log);
			return;
		case "call":
			await runCallCommand(argv, context, log);
			return;
		case "upstreams":
			await runUpstreamsCommand(argv[0], argv.slice(1), context, log);
			return;
		case "profiles":
			await runProfilesCommand(argv[0], argv.slice(1), context, log);
			return;
		case "audit":
			await runAuditCommand(argv, context, log);
			return;
		default:
			throw new Error(mcpUsage());
	}
}
