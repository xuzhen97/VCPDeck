import {
	LOCAL_CLIENT_HEADER,
	MCP_META_TOOL_NAMES,
	type McpToolDefinition,
} from "@vcpdeck/shared";
import type { DeckAuthContext } from "../core/env-client.js";

const GATEWAY_PROTOCOL_VERSION = "2025-03-26";
const DEFAULT_LIST_TIMEOUT_MS = 3500;
const DEFAULT_CALL_TIMEOUT_MS = 60_000;
const TOOLS_CACHE_TTL_MS = 60_000;

/** 网关离线或启动超时时的 4 个标准元工具静态兜底定义（与 Server 侧一致）。 */
export const FALLBACK_GATEWAY_META_TOOLS: McpToolDefinition[] = [
	{
		name: "mcp_list_catalog",
		description:
			"列出当前 VCPDeck MCP 网关挂载的 MCP 服务概览；传入 upstream 时列出该服务下所有工具名与单行摘要（不含 Schema，极省 Token）。",
		inputSchema: {
			type: "object",
			properties: {
				upstream: {
					type: "string",
					description: "可选：指定上游 slug（如 vcpdeck）；不传则返回各上游统计摘要",
				},
				offset: { type: "integer", description: "分页偏移（默认 0）" },
				limit: { type: "integer", description: "返回条数（1–100，默认 40）" },
			},
		},
	},
	{
		name: "mcp_search_tools",
		description:
			"按关键词检索 VCPDeck MCP 网关内可用工具。命中数量较少（<=3）或设置 includeSchema=true 时直接附带精简 inputSchema，一跳即可调用。",
		inputSchema: {
			type: "object",
			required: ["query"],
			properties: {
				query: {
					type: "string",
					description: "检索关键词（工具名、功能描述或服务名）",
				},
				upstream: { type: "string", description: "可选：限定上游 slug" },
				limit: { type: "integer", description: "最大返回条数（1–20，默认 8）" },
				includeSchema: {
					type: "boolean",
					description: "是否附带精简 inputSchema（默认命中<=3条时自动附带）",
				},
			},
		},
	},
	{
		name: "mcp_describe_tools",
		description: "批量获取指定网关工具的完整精简 inputSchema 与参数约束。",
		inputSchema: {
			type: "object",
			required: ["names"],
			properties: {
				names: {
					type: "array",
					items: { type: "string" },
					description: "工具名列表（最多 10 个）",
				},
			},
		},
	},
	{
		name: "mcp_call_tool",
		description:
			"调用 VCPDeck MCP 网关内的真实工具。调用前会在网关侧校验必填参数与基础类型，错误时附带精简 Schema 以便立即纠正。",
		inputSchema: {
			type: "object",
			required: ["name"],
			properties: {
				name: {
					type: "string",
					description: "完整暴露工具名（如 vcpdeck__list_machines）",
				},
				arguments: {
					type: "object",
					description: "传递给目标工具的参数对象",
				},
			},
		},
	},
];

const FALLBACK_META_TOOL_SET = new Set<string>(MCP_META_TOOL_NAMES);

/** VCPDeck MCP 网关探测结果。 */
export interface GatewayProbeResult {
	ok: boolean;
	profile: string;
	server?: string;
	toolCount: number;
	fallback: boolean;
	error?: string;
}

/** 网关桥接依赖。 */
export interface VcpDeckGatewayBridgeDeps {
	resolveAuth: () => Promise<DeckAuthContext>;
	resolveLocalClientId?: () => Promise<string | undefined>;
	fetchImpl?: typeof fetch;
}

interface CachedToolsEntry {
	key: string;
	fetchedAt: number;
	tools: McpToolDefinition[];
	fallback: boolean;
}

/**
 * 将 `vcpdeck-studio` 内的网关工具请求桥接到 VCPDeck Server `/api/mcp/:profile`
 * （Streamable HTTP JSON-RPC 2.0）。
 */
export class VcpDeckGatewayBridge {
	private sessionByKey = new Map<string, string>();
	private toolsCache: CachedToolsEntry | null = null;
	private knownToolNames = new Set<string>(FALLBACK_META_TOOL_SET);
	private nextRpcId = 1;

	constructor(private readonly deps: VcpDeckGatewayBridgeDeps) {}

	/** 使内存会话与工具表缓存失效（切换 profile 或开关时调用）。 */
	invalidate(): void {
		this.sessionByKey.clear();
		this.toolsCache = null;
	}

	/** 判断工具名是否归属于网关（包含 4 元工具及最近一次拉取到的置顶/eager 工具）。 */
	isGatewayToolName(name: string): boolean {
		return this.knownToolNames.has(name) || FALLBACK_META_TOOL_SET.has(name);
	}

	private async postRpc(
		auth: DeckAuthContext,
		profile: string,
		body: Record<string, unknown>,
		sessionId: string | undefined,
		localClientId: string | undefined,
		timeoutMs: number,
	): Promise<{
		status: number;
		sessionId: string | null;
		json: Record<string, unknown> | null;
	}> {
		const fetchImpl = this.deps.fetchImpl ?? fetch;
		const url = `${auth.server}/api/mcp/${encodeURIComponent(profile)}`;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		timer.unref?.();

		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			...auth.headers,
		};
		if (sessionId) headers["Mcp-Session-Id"] = sessionId;
		if (localClientId) headers[LOCAL_CLIENT_HEADER] = localClientId;

		try {
			const res = await fetchImpl(url, {
				method: "POST",
				headers,
				body: JSON.stringify(body),
				signal: controller.signal,
			});
			const nextSession = res.headers.get("mcp-session-id");
			if (res.status === 202) {
				return { status: res.status, sessionId: nextSession, json: null };
			}
			const json = (await res.json().catch(() => null)) as Record<
				string,
				unknown
			> | null;
			return { status: res.status, sessionId: nextSession, json };
		} finally {
			clearTimeout(timer);
		}
	}

	private async ensureSession(
		auth: DeckAuthContext,
		profile: string,
		localClientId: string | undefined,
		timeoutMs: number,
	): Promise<string> {
		const key = `${auth.server}::${profile}`;
		const existing = this.sessionByKey.get(key);
		if (existing) return existing;

		const initResp = await this.postRpc(
			auth,
			profile,
			{
				jsonrpc: "2.0",
				id: this.nextRpcId++,
				method: "initialize",
				params: {
					protocolVersion: GATEWAY_PROTOCOL_VERSION,
					capabilities: {},
					clientInfo: { name: "vcpdeck-studio-bridge", version: "1.0.0" },
				},
			},
			undefined,
			localClientId,
			timeoutMs,
		);

		if (initResp.status < 200 || initResp.status >= 300) {
			const errMsg =
				typeof (initResp.json?.error as { message?: unknown } | undefined)
					?.message === "string"
					? String((initResp.json?.error as { message: string }).message)
					: `HTTP ${initResp.status}`;
			throw new Error(`VCPDeck MCP 网关握手失败 (${profile}): ${errMsg}`);
		}
		if (initResp.json?.error) {
			const errObj = initResp.json.error as { message?: string };
			throw new Error(
				`VCPDeck MCP 网关握手错误 (${profile}): ${errObj.message || "unknown"}`,
			);
		}
		const sessionId = initResp.sessionId || "";
		if (sessionId) {
			this.sessionByKey.set(key, sessionId);
		}
		return sessionId;
	}

	private async callGatewayRpc(
		profile: string,
		method: string,
		params: Record<string, unknown>,
		timeoutMs: number,
	): Promise<{ auth: DeckAuthContext; result: Record<string, unknown> }> {
		const auth = await this.deps.resolveAuth();
		const localClientId = await this.deps.resolveLocalClientId?.().catch(() => undefined);
		const key = `${auth.server}::${profile}`;

		for (let attempt = 0; attempt < 2; attempt++) {
			const sessionId = await this.ensureSession(
				auth,
				profile,
				localClientId,
				Math.min(timeoutMs, 5000),
			);
			const resp = await this.postRpc(
				auth,
				profile,
				{
					jsonrpc: "2.0",
					id: this.nextRpcId++,
					method,
					params,
				},
				sessionId || undefined,
				localClientId,
				timeoutMs,
			);
			// 上游会话失效时清空重握一次
			if (
				attempt === 0 &&
				(resp.status === 400 || resp.status === 404) &&
				sessionId
			) {
				this.sessionByKey.delete(key);
				continue;
			}
			if (resp.status < 200 || resp.status >= 300) {
				const errMsg =
					typeof (resp.json?.error as { message?: unknown } | undefined)
						?.message === "string"
						? String((resp.json?.error as { message: string }).message)
						: `HTTP ${resp.status}`;
				throw new Error(`VCPDeck MCP 网关请求失败 (${method}): ${errMsg}`);
			}
			if (resp.json?.error) {
				const errObj = resp.json.error as { message?: string };
				throw new Error(
					`VCPDeck MCP 网关返回错误 (${method}): ${errObj.message || "unknown"}`,
				);
			}
			const result =
				resp.json?.result && typeof resp.json.result === "object"
					? (resp.json.result as Record<string, unknown>)
					: {};
			return { auth, result };
		}
		throw new Error(`VCPDeck MCP 网关重试失败 (${method})`);
	}

	/** 获取当前 profile 暴露的工具列表；若离线或超时，自动回落 4 元工具静态兜底。 */
	async listTools(
		profile: string,
		options?: { forceRefresh?: boolean; timeoutMs?: number },
	): Promise<{ tools: McpToolDefinition[]; fallback: boolean }> {
		const now = Date.now();
		if (
			!options?.forceRefresh &&
			this.toolsCache &&
			this.toolsCache.key === profile &&
			now - this.toolsCache.fetchedAt < TOOLS_CACHE_TTL_MS
		) {
			return {
				tools: this.toolsCache.tools,
				fallback: this.toolsCache.fallback,
			};
		}

		try {
			const { result } = await this.callGatewayRpc(
				profile,
				"tools/list",
				{},
				options?.timeoutMs ?? DEFAULT_LIST_TIMEOUT_MS,
			);
			const rawTools = Array.isArray(result.tools) ? result.tools : [];
			const parsed: McpToolDefinition[] = [];
			for (const item of rawTools) {
				if (!item || typeof item !== "object") continue;
				const rec = item as Record<string, unknown>;
				if (typeof rec.name !== "string" || !rec.name.trim()) continue;
				parsed.push({
					name: rec.name.trim(),
					description:
						typeof rec.description === "string" ? rec.description : "",
					inputSchema:
						rec.inputSchema && typeof rec.inputSchema === "object"
							? (rec.inputSchema as Record<string, unknown>)
							: { type: "object", properties: {} },
				});
			}
			const tools = parsed.length > 0 ? parsed : FALLBACK_GATEWAY_META_TOOLS;
			this.knownToolNames = new Set([
				...FALLBACK_META_TOOL_SET,
				...tools.map((t) => t.name),
			]);
			this.toolsCache = {
				key: profile,
				fetchedAt: now,
				tools,
				fallback: parsed.length === 0,
			};
			return { tools, fallback: parsed.length === 0 };
		} catch {
			// 启动期或离线时不阻塞，回落静态 4 元工具定义
			this.toolsCache = {
				key: profile,
				fetchedAt: now - TOOLS_CACHE_TTL_MS + 10_000, // 失败缓存 10s 后可再试
				tools: FALLBACK_GATEWAY_META_TOOLS,
				fallback: true,
			};
			return { tools: FALLBACK_GATEWAY_META_TOOLS, fallback: true };
		}
	}

	/** 转发单个网关工具调用。 */
	async callTool(
		profile: string,
		name: string,
		args: Record<string, unknown>,
		timeoutMs: number = DEFAULT_CALL_TIMEOUT_MS,
	): Promise<{
		isError?: boolean;
		content: Array<{ type: "text"; text: string }>;
	}> {
		const { result } = await this.callGatewayRpc(
			profile,
			"tools/call",
			{ name, arguments: args },
			timeoutMs,
		);
		const rawContent = Array.isArray(result.content) ? result.content : [];
		const content: Array<{ type: "text"; text: string }> = [];
		for (const part of rawContent) {
			if (part && typeof part === "object") {
				const text = (part as { text?: unknown }).text;
				if (typeof text === "string") {
					content.push({ type: "text", text });
				}
			}
		}
		if (content.length === 0) {
			content.push({ type: "text", text: JSON.stringify(result) });
		}
		return {
			...(result.isError === true ? { isError: true } : {}),
			content,
		};
	}

	/** 主动探测指定 Profile 的连通状态与暴露工具数（供侧栏 UI 展示）。 */
	async probe(profile: string): Promise<GatewayProbeResult> {
		try {
			const { auth, result } = await this.callGatewayRpc(
				profile,
				"tools/list",
				{},
				DEFAULT_LIST_TIMEOUT_MS,
			);
			const rawTools = Array.isArray(result.tools) ? result.tools : [];
			const parsed: McpToolDefinition[] = rawTools
				.filter(
					(t): t is Record<string, unknown> =>
						Boolean(t) &&
						typeof t === "object" &&
						typeof (t as { name?: unknown }).name === "string",
				)
				.map((rec) => ({
					name: String(rec.name).trim(),
					description:
						typeof rec.description === "string" ? rec.description : "",
					inputSchema:
						rec.inputSchema && typeof rec.inputSchema === "object"
							? (rec.inputSchema as Record<string, unknown>)
							: { type: "object", properties: {} },
				}));
			if (parsed.length > 0) {
				this.knownToolNames = new Set([
					...FALLBACK_META_TOOL_SET,
					...parsed.map((t) => t.name),
				]);
				this.toolsCache = {
					key: profile,
					fetchedAt: Date.now(),
					tools: parsed,
					fallback: false,
				};
			}
			return {
				ok: true,
				profile,
				server: auth.server,
				toolCount: parsed.length,
				fallback: false,
			};
		} catch (err) {
			return {
				ok: false,
				profile,
				toolCount: 0,
				fallback: true,
				error: err instanceof Error ? err.message : String(err),
			};
		}
	}
}
