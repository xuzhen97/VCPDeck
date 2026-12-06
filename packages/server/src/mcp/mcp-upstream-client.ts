/**
 * 远程 / 本机 MCP 上游传输客户端与懒连接池（ADR-0068 / ADR-0073）。
 *
 * 实现 `streamable-http`、Legacy `sse` 与本机 `stdio` 三种外部上游传输，
 * 通过 `UpstreamMcpTransport` 抽象统一编排与空闲回收。
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { createInterface, type Interface as ReadlineInterface } from "node:readline";
import {
	MCP_ERROR_CODES,
	MCP_PROTOCOL_VERSIONS,
	buildOutboundProxyEnv,
	type McpCallToolResult,
	type McpHttpTransport,
	type McpJsonRpcResponse,
} from "@vcpdeck/shared";
import { mcpServiceError } from "./mcp-crypto.js";
import { parseSseStream } from "./mcp-sse-parser.js";
import {
	buildSafeChildEnv,
	killStdioProcessTree,
	redactStdioSecrets,
	resolveStdioSpawnTarget,
} from "./mcp-stdio-launcher.js";

/** 从上游 `tools/list` 解析得到的原始工具条目。 */
export interface UpstreamToolItem {
	rawName: string;
	description?: string;
	inputSchema?: unknown;
	annotations?: unknown;
}

/** 统一上游传输抽象。 */
export interface UpstreamMcpTransport {
	listTools(signal?: AbortSignal): Promise<UpstreamToolItem[]>;
	callTool(
		rawName: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<McpCallToolResult>;
	close(): Promise<void>;
}

export interface HttpUpstreamConfig {
	upstreamId: string;
	transport: McpHttpTransport;
	url: string;
	timeoutMs: number;
	headers: Record<string, string>;
	proxyUrl?: string | null;
	fetcher?: typeof globalThis.fetch;
}

export interface StdioUpstreamConfig {
	upstreamId: string;
	transport: "stdio";
	command: string;
	args: string[];
	cwd: string | null;
	timeoutMs: number;
	publicEnv: Record<string, string>;
	secretEnv: Record<string, string>;
	proxyUrl?: string | null;
	proxySecret?: string | null;
}

export type UpstreamClientConfig = HttpUpstreamConfig | StdioUpstreamConfig;

const CLIENT_INFO = { name: "vcpdeck-mcp-gateway", version: "1.0.0" };
const MAX_TOOL_PAGES = 50;
const IDLE_TTL_MS = 5 * 60_000;
const MAX_STDIO_LINE_BYTES = 4 * 1024 * 1024;
const MAX_STDIO_STDERR_BYTES = 4096;

function mergeAbortSignals(
	timeoutMs: number,
	external?: AbortSignal,
): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	if (!external) return timeout;
	return AbortSignal.any([timeout, external]);
}

function normalizeCallResult(raw: unknown): McpCallToolResult {
	if (typeof raw !== "object" || raw === null) {
		return { content: [{ type: "text", text: String(raw ?? "") }] };
	}
	const obj = raw as { content?: unknown; isError?: unknown };
	const isError = obj.isError === true;
	const items = Array.isArray(obj.content) ? obj.content : [];
	const texts: Array<{ type: "text"; text: string }> = [];
	for (const item of items) {
		if (typeof item === "object" && item !== null) {
			const rec = item as { type?: unknown; text?: unknown };
			if (rec.type === "text" && typeof rec.text === "string") {
				texts.push({ type: "text", text: rec.text });
				continue;
			}
			texts.push({ type: "text", text: JSON.stringify(item) });
		}
	}
	if (texts.length === 0) {
		texts.push({ type: "text", text: JSON.stringify(raw) });
	}
	return isError ? { content: texts, isError: true } : { content: texts };
}

function parseToolItems(rawResult: unknown): {
	tools: UpstreamToolItem[];
	nextCursor?: string;
} {
	if (typeof rawResult !== "object" || rawResult === null) {
		throw mcpServiceError(
			MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
			"上游 tools/list 返回格式无效",
			502,
		);
	}
	const obj = rawResult as { tools?: unknown; nextCursor?: unknown };
	if (!Array.isArray(obj.tools)) {
		throw mcpServiceError(
			MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
			"上游 tools/list 缺少 tools 数组",
			502,
		);
	}
	const tools: UpstreamToolItem[] = [];
	for (const item of obj.tools) {
		if (typeof item !== "object" || item === null) continue;
		const rec = item as Record<string, unknown>;
		if (typeof rec.name !== "string" || rec.name.trim().length === 0) continue;
		tools.push({
			rawName: rec.name,
			description:
				typeof rec.description === "string" ? rec.description : undefined,
			inputSchema: rec.inputSchema,
			annotations: rec.annotations,
		});
	}
	const nextCursor =
		typeof obj.nextCursor === "string" && obj.nextCursor.length > 0
			? obj.nextCursor
			: undefined;
	return { tools, nextCursor };
}

/** Streamable HTTP (2025-03-26) 上游客户端。 */
export class StreamableHttpUpstreamClient implements UpstreamMcpTransport {
	private sessionId: string | null = null;
	private initialized = false;
	private initPromise: Promise<void> | null = null;
	private nextRpcId = 1;

	constructor(
		private readonly cfg: HttpUpstreamConfig,
		private readonly fetcher: typeof globalThis.fetch = globalThis.fetch.bind(
			globalThis,
		),
	) {}

	private async ensureInitialized(signal?: AbortSignal): Promise<void> {
		if (this.initialized) return;
		if (this.initPromise) return this.initPromise;
		this.initPromise = (async () => {
			await this.sendRpc(
				"initialize",
				{
					protocolVersion: MCP_PROTOCOL_VERSIONS[0],
					capabilities: {},
					clientInfo: CLIENT_INFO,
				},
				signal,
				false,
			);
			await this.sendNotification("notifications/initialized", {}, signal);
			this.initialized = true;
		})();
		try {
			await this.initPromise;
		} finally {
			this.initPromise = null;
		}
	}

	private async sendNotification(
		method: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<void> {
		const headers: Record<string, string> = {
			...this.cfg.headers,
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		};
		if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
		await this.fetcher(this.cfg.url, {
			method: "POST",
			headers,
			body: JSON.stringify({ jsonrpc: "2.0", method, params }),
			signal: mergeAbortSignals(this.cfg.timeoutMs, signal),
		}).catch(() => {});
	}

	private async sendRpc(
		method: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
		allowReinit = true,
	): Promise<unknown> {
		const id = this.nextRpcId++;
		const headers: Record<string, string> = {
			...this.cfg.headers,
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		};
		if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;

		const combinedSignal = mergeAbortSignals(this.cfg.timeoutMs, signal);
		let res: Response;
		try {
			res = await this.fetcher(this.cfg.url, {
				method: "POST",
				headers,
				body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
				signal: combinedSignal,
			});
		} catch (error) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
				`连接上游失败: ${(error as Error).message}`,
				502,
			);
		}

		// 上游会话失效时清空会话并重试一次
		if (res.status === 404 && allowReinit && this.sessionId) {
			this.sessionId = null;
			this.initialized = false;
			await this.ensureInitialized(signal);
			return this.sendRpc(method, params, signal, false);
		}

		const newSessionId = res.headers.get("mcp-session-id");
		if (newSessionId) this.sessionId = newSessionId;

		if (!res.ok) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
				`上游返回 HTTP ${res.status}`,
				502,
			);
		}

		const contentType = res.headers.get("content-type") ?? "";
		let rpcRes: McpJsonRpcResponse | null = null;
		if (contentType.includes("text/event-stream") && res.body) {
			for await (const evt of parseSseStream(res.body, combinedSignal)) {
				if (!evt.data) continue;
				try {
					const parsed = JSON.parse(evt.data) as McpJsonRpcResponse;
					if (parsed.id === id) {
						rpcRes = parsed;
						break;
					}
				} catch {
					// 忽略非 JSON 事件帧
				}
			}
		} else {
			try {
				rpcRes = (await res.json()) as McpJsonRpcResponse;
			} catch {
				throw mcpServiceError(
					MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
					"上游返回无效 JSON 响应",
					502,
				);
			}
		}

		if (!rpcRes) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
				"上游未返回匹配的 JSON-RPC 响应",
				502,
			);
		}
		if (rpcRes.error) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
				rpcRes.error.message || "上游 MCP 返回错误",
				502,
			);
		}
		return rpcRes.result;
	}

	async listTools(signal?: AbortSignal): Promise<UpstreamToolItem[]> {
		await this.ensureInitialized(signal);
		const all: UpstreamToolItem[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < MAX_TOOL_PAGES; page++) {
			const res = await this.sendRpc(
				"tools/list",
				cursor ? { cursor } : {},
				signal,
			);
			const parsed = parseToolItems(res);
			all.push(...parsed.tools);
			if (!parsed.nextCursor) break;
			cursor = parsed.nextCursor;
		}
		return all;
	}

	async callTool(
		rawName: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<McpCallToolResult> {
		await this.ensureInitialized(signal);
		const res = await this.sendRpc(
			"tools/call",
			{ name: rawName, arguments: args },
			signal,
		);
		return normalizeCallResult(res);
	}

	async close(): Promise<void> {
		if (!this.sessionId) return;
		const sid = this.sessionId;
		this.sessionId = null;
		this.initialized = false;
		await this.fetcher(this.cfg.url, {
			method: "DELETE",
			headers: { ...this.cfg.headers, "Mcp-Session-Id": sid },
			signal: AbortSignal.timeout(3000),
		}).catch(() => {});
	}
}

/** Legacy HTTP+SSE (2024-11-05) 上游客户端。 */
export class LegacySseUpstreamClient implements UpstreamMcpTransport {
	private postUrl: string | null = null;
	private abortCtrl: AbortController | null = null;
	private connectPromise: Promise<void> | null = null;
	private pending = new Map<
		number,
		{ resolve: (res: McpJsonRpcResponse) => void; reject: (err: Error) => void }
	>();
	private nextRpcId = 1;

	constructor(
		private readonly cfg: HttpUpstreamConfig,
		private readonly fetcher: typeof globalThis.fetch = globalThis.fetch.bind(
			globalThis,
		),
	) {}

	private async ensureConnected(signal?: AbortSignal): Promise<void> {
		if (this.postUrl && this.abortCtrl && !this.abortCtrl.signal.aborted) {
			return;
		}
		if (this.connectPromise) return this.connectPromise;

		this.connectPromise = (async () => {
			const ctrl = new AbortController();
			this.abortCtrl = ctrl;
			let res: Response;
			try {
				res = await this.fetcher(this.cfg.url, {
					method: "GET",
					headers: {
						...this.cfg.headers,
						Accept: "text/event-stream",
					},
					signal: mergeAbortSignals(this.cfg.timeoutMs, signal),
				});
			} catch (error) {
				ctrl.abort();
				throw mcpServiceError(
					MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
					`连接 SSE 上游失败: ${(error as Error).message}`,
					502,
				);
			}

			if (!res.ok || !res.body) {
				ctrl.abort();
				throw mcpServiceError(
					MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
					`SSE 上游返回 HTTP ${res.status}`,
					502,
				);
			}

			const endpointPromise = new Promise<string>((resolve, reject) => {
				const timer = setTimeout(() => {
					reject(
						mcpServiceError(
							MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
							"等待 SSE endpoint 事件超时",
							504,
						),
					);
				}, Math.min(this.cfg.timeoutMs, 15_000));

				void (async () => {
					let gotEndpoint = false;
					try {
						for await (const evt of parseSseStream(res.body!, ctrl.signal)) {
							if (evt.event === "endpoint" && !gotEndpoint) {
								gotEndpoint = true;
								clearTimeout(timer);
								resolve(new URL(evt.data.trim(), this.cfg.url).toString());
								continue;
							}
							if (evt.data) {
								try {
									const msg = JSON.parse(evt.data) as McpJsonRpcResponse;
									if (typeof msg.id === "number") {
										const waiter = this.pending.get(msg.id);
										if (waiter) {
											this.pending.delete(msg.id);
											waiter.resolve(msg);
										}
									}
								} catch {
									// 忽略非 JSON 数据
								}
							}
						}
						if (!gotEndpoint) {
							clearTimeout(timer);
							reject(
								mcpServiceError(
									MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
									"SSE 流未下发 endpoint 事件即关闭",
									502,
								),
							);
						}
					} catch (error) {
						if (!gotEndpoint) {
							clearTimeout(timer);
							reject(error as Error);
						}
					} finally {
						this.postUrl = null;
						for (const [, waiter] of this.pending) {
							waiter.reject(
								mcpServiceError(
									MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
									"SSE 连接已断开",
									502,
								),
							);
						}
						this.pending.clear();
					}
				})();
			});

			this.postUrl = await endpointPromise;
			await this.sendRpc(
				"initialize",
				{
					protocolVersion: MCP_PROTOCOL_VERSIONS[1],
					capabilities: {},
					clientInfo: CLIENT_INFO,
				},
				signal,
			);
			await this.postJson({
				jsonrpc: "2.0",
				method: "notifications/initialized",
				params: {},
			});
		})();

		try {
			await this.connectPromise;
		} finally {
			this.connectPromise = null;
		}
	}

	private async postJson(
		body: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<Response> {
		if (!this.postUrl) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
				"SSE endpoint 未就绪",
				502,
			);
		}
		return this.fetcher(this.postUrl, {
			method: "POST",
			headers: {
				...this.cfg.headers,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(body),
			signal: mergeAbortSignals(this.cfg.timeoutMs, signal),
		});
	}

	private async sendRpc(
		method: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<unknown> {
		const id = this.nextRpcId++;
		const waitResponse = new Promise<McpJsonRpcResponse>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(
					mcpServiceError(
						MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
						"SSE 上游响应超时",
						504,
					),
				);
			}, this.cfg.timeoutMs);

			const onAbort = () => {
				clearTimeout(timer);
				this.pending.delete(id);
				reject(
					mcpServiceError(
						MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
						"请求已取消",
						499,
					),
				);
			};
			signal?.addEventListener("abort", onAbort, { once: true });

			this.pending.set(id, {
				resolve: (msg) => {
					clearTimeout(timer);
					signal?.removeEventListener("abort", onAbort);
					resolve(msg);
				},
				reject: (err) => {
					clearTimeout(timer);
					signal?.removeEventListener("abort", onAbort);
					reject(err);
				},
			});
		});

		const res = await this.postJson({ jsonrpc: "2.0", id, method, params }, signal);
		if (!res.ok) {
			this.pending.delete(id);
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
				`SSE POST 返回 HTTP ${res.status}`,
				502,
			);
		}

		// 部分 SSE 实现也会在 POST 直接同步返回 JSON-RPC 结果
		const ct = res.headers.get("content-type") ?? "";
		if (ct.includes("application/json")) {
			try {
				const direct = (await res.json()) as McpJsonRpcResponse;
				if (direct && direct.id === id) {
					const waiter = this.pending.get(id);
					if (waiter) {
						this.pending.delete(id);
						waiter.resolve(direct);
					}
				}
			} catch {
				// 等 SSE 流推送
			}
		}

		const msg = await waitResponse;
		if (msg.error) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
				msg.error.message || "上游 MCP 返回错误",
				502,
			);
		}
		return msg.result;
	}

	async listTools(signal?: AbortSignal): Promise<UpstreamToolItem[]> {
		await this.ensureConnected(signal);
		const all: UpstreamToolItem[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < MAX_TOOL_PAGES; page++) {
			const res = await this.sendRpc(
				"tools/list",
				cursor ? { cursor } : {},
				signal,
			);
			const parsed = parseToolItems(res);
			all.push(...parsed.tools);
			if (!parsed.nextCursor) break;
			cursor = parsed.nextCursor;
		}
		return all;
	}

	async callTool(
		rawName: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<McpCallToolResult> {
		await this.ensureConnected(signal);
		const res = await this.sendRpc(
			"tools/call",
			{ name: rawName, arguments: args },
			signal,
		);
		return normalizeCallResult(res);
	}

	async close(): Promise<void> {
		this.abortCtrl?.abort();
		this.abortCtrl = null;
		this.postUrl = null;
		this.pending.clear();
	}
}

/** 本机子进程（stdio）MCP 上游客户端（NDJSON 逐行 JSON-RPC 2.0）。 */
export class StdioUpstreamClient implements UpstreamMcpTransport {
	private child: ChildProcessWithoutNullStreams | null = null;
	private rl: ReadlineInterface | null = null;
	private initialized = false;
	private startPromise: Promise<void> | null = null;
	private closing = false;
	private nextRpcId = 1;
	private stderrTail = "";
	private readonly secretValues: string[];
	private readonly pending = new Map<
		number,
		{ resolve: (res: McpJsonRpcResponse) => void; reject: (err: Error) => void }
	>();

	constructor(
		private readonly cfg: StdioUpstreamConfig,
		private readonly hostEnv: NodeJS.ProcessEnv = process.env,
		private readonly platform: NodeJS.Platform = process.platform,
	) {
		this.secretValues = [
			...Object.values(cfg.secretEnv),
			...(cfg.proxyUrl ? [cfg.proxyUrl] : []),
			...(cfg.proxySecret ? [cfg.proxySecret, encodeURIComponent(cfg.proxySecret)] : []),
		];
	}

	private appendStderr(chunk: Buffer | string): void {
		const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
		if (!text) return;
		const combined = this.stderrTail + text;
		this.stderrTail =
			combined.length > MAX_STDIO_STDERR_BYTES
				? combined.slice(-MAX_STDIO_STDERR_BYTES)
				: combined;
	}

	private formatStderrHint(): string {
		const cleaned = redactStdioSecrets(this.stderrTail.trim(), this.secretValues);
		if (!cleaned) return "";
		const snippet = cleaned.length > 400 ? cleaned.slice(-400) : cleaned;
		return `（stderr: ${snippet.replace(/\s+/g, " ")}）`;
	}

	private rejectAllPending(error: Error): void {
		for (const [id, waiter] of this.pending) {
			this.pending.delete(id);
			waiter.reject(error);
		}
	}

	private resetProcessState(): void {
		try {
			this.rl?.close();
		} catch {
			/* ignore */
		}
		this.rl = null;
		this.child = null;
		this.initialized = false;
	}

	private async ensureStarted(signal?: AbortSignal): Promise<void> {
		if (this.initialized && this.child && this.child.exitCode === null && !this.closing) {
			return;
		}
		if (this.startPromise) return this.startPromise;

		this.startPromise = (async () => {
			this.closing = false;
			this.stderrTail = "";
			const proxyEnv = this.cfg.proxyUrl
				? (() => {
						const upper = buildOutboundProxyEnv(this.cfg.proxyUrl);
						return {
							...upper,
							http_proxy: upper.HTTP_PROXY,
							https_proxy: upper.HTTPS_PROXY,
							all_proxy: upper.ALL_PROXY,
						};
					})()
				: {};
			const childEnv = buildSafeChildEnv(
				this.hostEnv,
				this.cfg.publicEnv,
				this.cfg.secretEnv,
				proxyEnv,
			);
			const target = resolveStdioSpawnTarget({
				command: this.cfg.command,
				args: this.cfg.args,
				platform: this.platform,
				env: childEnv,
			});

			let child: ChildProcessWithoutNullStreams;
			try {
				child = spawn(target.command, target.args, {
					cwd: this.cfg.cwd ?? undefined,
					env: childEnv,
					stdio: ["pipe", "pipe", "pipe"],
					detached: this.platform !== "win32",
					windowsHide: true,
					windowsVerbatimArguments: target.windowsVerbatimArguments,
				});
			} catch (error) {
				throw mcpServiceError(
					MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
					`启动 stdio 上游失败: ${redactStdioSecrets((error as Error).message, this.secretValues)}`,
					502,
				);
			}

			this.child = child;
			// 子进程脱离后不阻止父事件循环关闭，实际生命周期由连接池和 close() 管理
			if (this.platform !== "win32") {
				child.unref();
			}

			child.stderr.on("data", (chunk: Buffer) => {
				this.appendStderr(chunk);
			});

			const spawnErrorPromise = new Promise<never>((_resolve, reject) => {
				child.once("error", (err) => {
					const wrapped = mcpServiceError(
						MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
						`stdio 上游启动错误: ${redactStdioSecrets(err.message, this.secretValues)}${this.formatStderrHint()}`,
						502,
					);
					this.resetProcessState();
					this.rejectAllPending(wrapped);
					reject(wrapped);
				});
			});

			child.once("exit", (code, sig) => {
				const reason = sig ? `signal ${sig}` : `code ${code ?? "null"}`;
				const err = mcpServiceError(
					MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
					`stdio 上游进程已退出 (${reason})${this.formatStderrHint()}`,
					502,
				);
				this.resetProcessState();
				this.rejectAllPending(err);
			});

			const rl = createInterface({
				input: child.stdout,
				crlfDelay: Infinity,
			});
			this.rl = rl;
			rl.on("line", (line) => {
				const trimmed = line.trim();
				if (!trimmed) return;
				if (Buffer.byteLength(trimmed, "utf8") > MAX_STDIO_LINE_BYTES) {
					this.rejectAllPending(
						mcpServiceError(
							MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
							"stdio 上游单行输出超过 4 MiB 上限",
							502,
						),
					);
					void this.close();
					return;
				}
				let msg: McpJsonRpcResponse;
				try {
					const parsed = JSON.parse(trimmed) as unknown;
					if (typeof parsed !== "object" || parsed === null) return;
					msg = parsed as McpJsonRpcResponse;
				} catch {
					// 忽略子进程启动阶段可能输出的非 JSON 日志行
					return;
				}
				if (typeof msg.id === "number") {
					const waiter = this.pending.get(msg.id);
					if (waiter) {
						this.pending.delete(msg.id);
						waiter.resolve(msg);
					}
				}
			});

			try {
				await Promise.race([
					this.sendRpcRaw(
						"initialize",
						{
							protocolVersion: MCP_PROTOCOL_VERSIONS[0],
							capabilities: {},
							clientInfo: CLIENT_INFO,
						},
						signal,
					),
					spawnErrorPromise,
				]);
				this.sendNotificationRaw("notifications/initialized", {});
				this.initialized = true;
			} catch (error) {
				await this.close();
				throw error;
			}
		})();

		try {
			await this.startPromise;
		} finally {
			this.startPromise = null;
		}
	}

	private sendNotificationRaw(
		method: string,
		params: Record<string, unknown>,
	): void {
		if (!this.child || !this.child.stdin.writable) return;
		this.child.stdin.write(
			`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`,
		);
	}

	private async sendRpcRaw(
		method: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<unknown> {
		const child = this.child;
		if (!child || !child.stdin.writable) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
				`stdio 上游未就绪${this.formatStderrHint()}`,
				502,
			);
		}
		if (signal?.aborted) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
				"请求已取消",
				499,
			);
		}

		const id = this.nextRpcId++;
		const waitResponse = new Promise<McpJsonRpcResponse>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(
					mcpServiceError(
						MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
						`stdio 上游响应超时${this.formatStderrHint()}`,
						504,
					),
				);
			}, this.cfg.timeoutMs);

			const onAbort = () => {
				clearTimeout(timer);
				this.pending.delete(id);
				reject(
					mcpServiceError(
						MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
						"请求已取消",
						499,
					),
				);
			};
			signal?.addEventListener("abort", onAbort, { once: true });

			this.pending.set(id, {
				resolve: (msg) => {
					clearTimeout(timer);
					signal?.removeEventListener("abort", onAbort);
					resolve(msg);
				},
				reject: (err) => {
					clearTimeout(timer);
					signal?.removeEventListener("abort", onAbort);
					reject(err);
				},
			});
		});

		try {
			await new Promise<void>((resolve, reject) => {
				child.stdin.write(
					`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
					(err) => (err ? reject(err) : resolve()),
				);
			});
		} catch (error) {
			const waiter = this.pending.get(id);
			if (waiter) {
				this.pending.delete(id);
				waiter.reject(
					mcpServiceError(
						MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
						`写入 stdio 上游失败: ${(error as Error).message}`,
						502,
					),
				);
			}
		}

		const msg = await waitResponse;
		if (msg.error) {
			throw mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_PROTOCOL_ERROR,
				redactStdioSecrets(
					msg.error.message || "上游 MCP 返回错误",
					this.secretValues,
				),
				502,
			);
		}
		return msg.result;
	}

	async listTools(signal?: AbortSignal): Promise<UpstreamToolItem[]> {
		await this.ensureStarted(signal);
		const all: UpstreamToolItem[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < MAX_TOOL_PAGES; page++) {
			const res = await this.sendRpcRaw(
				"tools/list",
				cursor ? { cursor } : {},
				signal,
			);
			const parsed = parseToolItems(res);
			all.push(...parsed.tools);
			if (!parsed.nextCursor) break;
			cursor = parsed.nextCursor;
		}
		return all;
	}

	async callTool(
		rawName: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<McpCallToolResult> {
		await this.ensureStarted(signal);
		const res = await this.sendRpcRaw(
			"tools/call",
			{ name: rawName, arguments: args },
			signal,
		);
		return normalizeCallResult(res);
	}

	async close(): Promise<void> {
		if (this.closing && !this.child) return;
		this.closing = true;
		const child = this.child;
		this.rejectAllPending(
			mcpServiceError(
				MCP_ERROR_CODES.UPSTREAM_UNREACHABLE,
				"stdio 上游连接已关闭",
				502,
			),
		);
		if (!child) {
			this.resetProcessState();
			return;
		}
		const pid = child.pid;
		const exited = new Promise<void>((resolve) => {
			if (child.exitCode !== null || child.signalCode !== null) {
				resolve();
				return;
			}
			const timer = setTimeout(resolve, 300);
			child.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
		});
		try {
			child.stdin.end();
		} catch {
			/* ignore */
		}
		await exited;
		if (pid && child.exitCode === null && child.signalCode === null) {
			await killStdioProcessTree(pid, { platform: this.platform }).catch(() => {});
		}
		this.resetProcessState();
	}
}

interface PoolEntry {
	digest: string;
	transport: UpstreamMcpTransport;
	lastUsedAt: number;
	inFlight: number;
}

function createTransportConfigDigest(cfg: UpstreamClientConfig): string {
	if (cfg.transport === "stdio") {
		return createHash("sha256")
			.update(
				JSON.stringify([
					cfg.transport,
					cfg.command,
					cfg.args,
					cfg.cwd,
					cfg.timeoutMs,
					cfg.publicEnv,
					cfg.secretEnv,
					cfg.proxyUrl ?? null,
				]),
			)
			.digest("hex");
	}
	return createHash("sha256")
		.update(
			JSON.stringify([
				cfg.transport,
				cfg.url,
				cfg.timeoutMs,
				cfg.headers,
				cfg.proxyUrl ?? null,
			]),
		)
		.digest("hex");
}

/** 懒连接池：按需建连、配置变更失效、在途保护与空闲 TTL 自动回收。 */
export class McpUpstreamClientPool {
	private readonly entries = new Map<string, PoolEntry>();
	private reaper: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly fetcher: typeof globalThis.fetch = globalThis.fetch.bind(
			globalThis,
		),
	) {}

	start(): void {
		if (this.reaper) return;
		this.reaper = setInterval(() => {
			void this.evictExpired();
		}, 60_000);
		this.reaper.unref();
	}

	acquire(cfg: UpstreamClientConfig): UpstreamMcpTransport {
		const digest = createTransportConfigDigest(cfg);
		let entry = this.entries.get(cfg.upstreamId);
		if (entry && entry.digest !== digest) {
			void entry.transport.close();
			this.entries.delete(cfg.upstreamId);
			entry = undefined;
		}
		if (!entry) {
			const transport: UpstreamMcpTransport =
				cfg.transport === "stdio"
					? new StdioUpstreamClient(cfg)
					: cfg.transport === "sse"
						? new LegacySseUpstreamClient(cfg, cfg.fetcher ?? this.fetcher)
						: new StreamableHttpUpstreamClient(cfg, cfg.fetcher ?? this.fetcher);
			entry = {
				digest,
				transport,
				lastUsedAt: Date.now(),
				inFlight: 0,
			};
			this.entries.set(cfg.upstreamId, entry);
		}
		entry.lastUsedAt = Date.now();
		const targetEntry = entry;
		return {
			listTools: async (signal) => {
				targetEntry.inFlight++;
				targetEntry.lastUsedAt = Date.now();
				try {
					return await targetEntry.transport.listTools(signal);
				} finally {
					targetEntry.inFlight = Math.max(0, targetEntry.inFlight - 1);
					targetEntry.lastUsedAt = Date.now();
				}
			},
			callTool: async (rawName, args, signal) => {
				targetEntry.inFlight++;
				targetEntry.lastUsedAt = Date.now();
				try {
					return await targetEntry.transport.callTool(rawName, args, signal);
				} finally {
					targetEntry.inFlight = Math.max(0, targetEntry.inFlight - 1);
					targetEntry.lastUsedAt = Date.now();
				}
			},
			close: () => targetEntry.transport.close(),
		};
	}

	async invalidate(upstreamId: string): Promise<void> {
		const existing = this.entries.get(upstreamId);
		if (!existing) return;
		this.entries.delete(upstreamId);
		await existing.transport.close();
	}

	async evictExpired(now = Date.now()): Promise<void> {
		const expired: UpstreamMcpTransport[] = [];
		for (const [id, entry] of this.entries) {
			if (entry.inFlight > 0) continue;
			if (now - entry.lastUsedAt > IDLE_TTL_MS) {
				this.entries.delete(id);
				expired.push(entry.transport);
			}
		}
		await Promise.all(expired.map((t) => t.close()));
	}

	async closeAll(): Promise<void> {
		if (this.reaper) {
			clearInterval(this.reaper);
			this.reaper = null;
		}
		const all = Array.from(this.entries.values(), (e) => e.transport);
		this.entries.clear();
		await Promise.all(all.map((t) => t.close()));
	}
}
