import { createAliyunDriveApi } from "./aliyundrive.js";
import { createAuthApi, createIdentitiesApi } from "./auth.js";
import { createClientsApi } from "./clients.js";
import { createClientInstallerApi } from "./client-installer.js";
import { createFeaturesApi } from "./features.js";
import { createFilesApi } from "./files.js";
import { createFrpApi } from "./frp.js";
import { createJobsApi } from "./jobs.js";
import { createGitSshApi } from "./git-ssh.js";
import { createReleasesApi } from "./releases.js";
import { createStorageApi } from "./storage.js";
import { createStorageSharesApi } from "./storage-shares.js";
import { createTasksApi } from "./tasks.js";
import { createTailnetApi } from "./tailnet.js";
import { createTerminalsApi } from "./terminal.js";
import { createAgentsApi } from "./agents.js";
import { createMcpApi } from "./mcp.js";
import { createProjectForgeApi } from "./projectforge.js";
import { createProxiesApi } from "./proxies.js";
import { createVcpBridgeApi } from "./vcp-bridge.js";
import { createEventBusApi } from "./event-bus.js";
import { createNotificationsApi } from "./notifications.js";
import { createStudioConfigApi } from "./studio-config.js";
import { createLlmProvidersApi } from "./llm-providers.js";
import { createBuiltinAgentsApi } from "./builtin-agents.js";
import { createSolidifiedScriptsApi } from "./solidified-scripts.js";

/** SDK 认证模式；显式 cookie 仅用于不会自动维护 Cookie 的 Node.js 调用方。 */
export type AuthMode =
	| { type: "cookie"; cookie?: string }
	| { type: "bearer"; token: string };

/** VCPDeck 客户端配置。 */
export interface VcpDeckClientOptions {
	baseUrl: string;
	auth: AuthMode;
	fetch?: typeof globalThis.fetch;
}

/** 原始请求选项，用于 archive 等非 JSON 请求体。 */
export interface VcpDeckRawRequestOptions {
	body?: BodyInit;
	headers?: Record<string, string>;
	signal?: AbortSignal;
	/** Node.js 流式请求体必须声明为 half。 */
	duplex?: "half";
}

/** 带底层响应元数据的 SDK 返回值。 */
export interface VcpDeckResponse<T> {
	data: T;
	response: Response;
}

/** VCPDeck REST API 归一化错误。 */
export class VcpDeckApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly code?: string,
		readonly details?: unknown,
	) {
		super(message);
		this.name = "VcpDeckApiError";
	}
}

/** VCPDeck 框架无关 REST 客户端。 */
export class VcpDeckClient {
	private readonly fetcher: typeof globalThis.fetch;
	private readonly baseUrl: string;
	readonly jobs;
	readonly files;
	readonly auth;
	readonly identities;
	readonly clients;
	readonly clientInstaller;
	/** 功能目录（ADR-0056）。 */
	readonly features;
	readonly storage;
	readonly storageShares;
	readonly aliyundrive;
	readonly frp;
	/** Git SSH 共享密钥管理（ADR-0037）。 */
	readonly gitSsh;
	readonly releases;
	readonly terminals;
	/** A2A Task 契约（ADR-0057）。 */
	readonly tasks;
	/** Agent placement 只读投影。 */
	readonly agents;
	/** Tailnet 凭据与机器管理（ADR-0062）。 */
	readonly tailnet;
	/** MCP Server 与懒加载网关管理（ADR-0068）。 */
	readonly mcp;
	/** 受管出站代理池（ADR-0074）。 */
	readonly proxies;
	/** 分布式 ProjectForge（ADR-0076）。 */
	readonly projectforge;
	/** VCPToolBox 记忆与 OneRing 桥接（ADR-0077）。 */
	readonly vcpBridge;
	/** 领域事件总线（ADR-0080）。 */
	readonly eventBus;
	/** 统一消息通知系统（ADR-0081）。 */
	readonly notifications;
	/** 跨宿主 Agent Studio 插件统一配置中心（ADR-0087）。 */
	readonly studioConfig;
	/** LLM 模型分级池（ADR-0089）。 */
	readonly llmProviders;
	/** 内置特化子 Agent（ADR-0089）。 */
	readonly builtinAgents;
	/** 纠错脚本固化沉淀（ADR-0089）。 */
	readonly solidifiedScripts;
	/** Remote Dev Session（ADR-0058）。 */
	readonly health = {
		get: (signal?: AbortSignal) =>
			this.request<{ ok: true }>("GET", "/api/health", undefined, signal),
	};

	constructor(private readonly options: VcpDeckClientOptions) {
		this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
		this.baseUrl = options.baseUrl.replace(/\/$/, "");
		this.jobs = createJobsApi(this);
		this.files = createFilesApi(this, this.jobs);
		this.auth = createAuthApi(this);
		this.identities = createIdentitiesApi(this);
		this.clients = createClientsApi(this);
		this.clientInstaller = createClientInstallerApi(this);
		this.features = createFeaturesApi(this);
		this.storage = createStorageApi(this);
		this.storageShares = createStorageSharesApi(this);
		this.aliyundrive = createAliyunDriveApi(this);
		this.frp = createFrpApi(this, this.jobs);
		this.gitSsh = createGitSshApi(this);
		this.releases = createReleasesApi(this);
		this.terminals = createTerminalsApi(this);
		this.tasks = createTasksApi(this);
		this.agents = createAgentsApi(this);
		this.tailnet = createTailnetApi(this);
		this.mcp = createMcpApi(this);
		this.proxies = createProxiesApi(this);
		this.projectforge = createProjectForgeApi(this);
		this.vcpBridge = createVcpBridgeApi(this);
		this.eventBus = createEventBusApi(this);
		this.notifications = createNotificationsApi(this);
		this.studioConfig = createStudioConfigApi(this);
		this.llmProviders = createLlmProvidersApi(this);
		this.builtinAgents = createBuiltinAgentsApi(this);
		this.solidifiedScripts = createSolidifiedScriptsApi(this);
	}

	/** 当前客户端绑定的 VCPDeck Server Origin（规范化无尾斜杠）。 */
	get serverOrigin(): string {
		return this.baseUrl;
	}

	/** 发起 JSON REST 请求并归一化失败响应。 */
	async request<T>(
		method: string,
		path: string,
		body?: unknown,
		signal?: AbortSignal,
	): Promise<T> {
		const result = await this.requestRaw<T>(method, path, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers:
				body === undefined ? undefined : { "Content-Type": "application/json" },
			signal,
		});
		return result.data;
	}

	/** 发起原始 body 请求，同时返回响应头供 Node.js 会话等协议使用。 */
	async requestRaw<T>(
		method: string,
		path: string,
		options: VcpDeckRawRequestOptions = {},
	): Promise<VcpDeckResponse<T>> {
		const response = await this.performFetch(method, path, options);
		const text = await response.text();
		const parsed = text ? parseJson(text) : undefined;
		if (!response.ok) {
			throwNormalizedApiError(response, parsed);
		}
		return { data: parsed as T, response };
	}

	/** 发起二进制下载请求；失败时仍按 VCPDeck JSON 错误体归一化抛出。 */
	async requestBinary(
		method: string,
		path: string,
		options: VcpDeckRawRequestOptions = {},
	): Promise<VcpDeckResponse<Uint8Array>> {
		const response = await this.performFetch(method, path, options);
		if (!response.ok) {
			const text = await response.text().catch(() => "");
			const parsed = text ? parseJson(text) : undefined;
			throwNormalizedApiError(response, parsed);
		}
		const buffer = await response.arrayBuffer();
		return { data: new Uint8Array(buffer), response };
	}

	private async performFetch(
		method: string,
		path: string,
		options: VcpDeckRawRequestOptions,
	): Promise<Response> {
		const headers: Record<string, string> = { ...options.headers };
		if (this.options.auth.type === "bearer") {
			headers.Authorization = `Bearer ${this.options.auth.token}`;
		} else if (this.options.auth.cookie) {
			headers.Cookie = this.options.auth.cookie;
		}

		try {
			return await this.fetcher(`${this.baseUrl}${path}`, {
				method,
				signal: options.signal,
				credentials: this.options.auth.type === "cookie" ? "include" : undefined,
				headers,
				body: options.body,
				...(options.duplex ? { duplex: options.duplex } : {}),
			} as RequestInit);
		} catch (error) {
			if (options.signal?.aborted) throw error;
			throw new VcpDeckApiError("Network request failed", 0);
		}
	}
}

function throwNormalizedApiError(response: Response, parsed: JsonValue): never {
	const details = isRecord(parsed) ? parsed : undefined;
	const code = typeof details?.code === "string" ? details.code : undefined;
	const message =
		typeof details?.message === "string"
			? details.message
			: response.statusText || `HTTP ${response.status}`;
	throw new VcpDeckApiError(message, response.status, code, parsed);
}

type JsonValue =
	| null
	| boolean
	| number
	| string
	| JsonValue[]
	| { [key: string]: JsonValue }
	| undefined;

function parseJson(text: string): JsonValue {
	try {
		return JSON.parse(text) as JsonValue;
	} catch {
		return undefined;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
