import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as readline from "node:readline";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import {
	MCP_VCP_UPSTREAM_ID,
	type VcpAgentBindingInfo,
	type VcpBridgeHealthStatus,
	type VcpOneRingReadResult,
} from "@vcpdeck/shared";
import {
	callLocalProjectForgeMcpTool,
	isLocalProjectForgeToolName,
	listLocalProjectForgeMcpTools,
	type LocalProjectForgeClientOptions,
	PROJECTFORGE_DEVELOPMENT_PROMPT,
	PROJECTFORGE_PROMPT_NAME,
	PROJECTFORGE_PROMPT_URI,
	probeLocalProjectForge,
	resolveLocalAuthToken,
	resolveLocalEndpointUrl,
} from "@vcpdeck/shared/projectforge-local";
import { buildAgentContextBlock } from "../core/context-builder.js";
import {
	type AntigravityConversationRecord,
	agentTopicTag,
	callConversationService,
	getConversationServiceAuth,
	isConversationOwnedByAgent,
} from "../core/conversation-service.js";
import {
	type DeckAuthContext,
	type DeckEnvSummary,
	resolveDeckAuthContext,
	resolveDeckClient,
	saveDeckCliConnection,
	withTimeout,
} from "../core/env-client.js";
import {
	resolvePluginLocalClient,
	type StudioLocalClientSnapshot,
	savePluginSelfClientBinding,
} from "../core/local-client.js";
import {
	pullStudioConfigFromServer,
	pushStudioConfigToServer,
} from "../core/studio-store.js";
import { detectGlobalMcpConflicts } from "../core/mcp-conflict-detector.js";
import {
	appendToolCallRecord,
	DEFAULT_TOPIC_CATEGORIES,
	deleteTopic,
	deleteTopicsBatch,
	formatAgentTitle,
	getToolCallRecordById,
	getTopicById,
	isPlaceholderTitle,
	listToolCallRecords,
	listTopicsByAgent,
	loadCachedAgents,
	loadCachedVcpSkillsIndex,
	loadSessionState,
	loadSettings,
	normalizeMcpGatewayProfile,
	type StudioSettings,
	type StudioTopic,
	saveCachedAgents,
	saveSessionState,
	saveSettings,
	syncVcpSkillsToLocalDir,
	updateTopic,
	updateTopicsBatch,
	upsertCachedAgent,
	upsertTopic,
} from "../core/studio-store.js";
import { VcpDeckGatewayBridge } from "./gateway-bridge.js";
import { clampText, matchBinding } from "../core/transcript-parser.js";
import {
	buildHoronManualPointerNotice,
	buildVcpPersonaPriorityNotice,
	filterHoronLoginOutput,
} from "../horon/boot-filter.js";
import {
	compileConcept,
	formatCompileResult,
	formatLocalCircuitOverlay,
	parseCompileCliArgs,
} from "../horon/compiler.js";
import {
	type HoronBootPolicy,
	resolveHoronRemote,
	saveHoronCredentials,
	summarizeHoronCredentials,
} from "../horon/credentials.js";
import { buildVcpDiaryHoronSyncHint } from "../horon/concept-hints.js";
import { compileTarget, HoronEvaluator, syncSession } from "../horon/evaluator.js";
import {
	markHoronLoginCacheStale,
	readHoronLoginCache,
	writeHoronLoginCache,
} from "../horon/login-cache.js";
import {
	refreshHoronRules,
	runHoronCli,
	syncRulesIfNeeded,
} from "../horon/remote-client.js";
import {
	appendAuditRow,
	isNodeSqliteAvailable,
	openRulesDatabase,
	readLocalRulesVersion,
	rulesDatabaseExists,
} from "../horon/rules-db.js";
import { installHoronStarterCircuits } from "../horon/starter-circuits.js";

declare const __VCPDECK_STUDIO_VERSION__: string | undefined;
function resolveStudioVersion(): string {
	if (typeof __VCPDECK_STUDIO_VERSION__ === "string") {
		return __VCPDECK_STUDIO_VERSION__;
	}
	try {
		const raw = readFileSync(
			resolve(
				typeof __dirname !== "undefined" ? __dirname : process.cwd(),
				"..",
				"..",
				"package.json",
			),
			"utf8",
		);
		const v = (JSON.parse(raw) as { version?: unknown })?.version;
		if (typeof v === "string" && v.trim()) return v.trim();
	} catch {
		/* fallback */
	}
	return "0.46.0";
}
const STUDIO_VERSION = resolveStudioVersion();
const SERVER_INFO = { name: "vcpdeck-studio", version: STUDIO_VERSION };
const PROTOCOL_VERSION = "2024-11-05";
const APP_URI = "ui://vcpdeck-studio/app.html";

/** MCP Tool 元数据与调用结果。 */
export interface McpToolResult {
	isError?: boolean;
	content: Array<{ type: "text"; text: string }>;
	structuredContent?: Record<string, unknown>;
}

/** `vcpdeck-studio` MCP 服务依赖注入接口（便于单测 mock）。 */
export interface StudioServerDeps {
	dataDir?: string;
	appHtmlPath?: string;
	processEnv?: NodeJS.ProcessEnv;
	resolveClient?: () => Promise<{ client: VcpDeckClient; summary: DeckEnvSummary }>;
	resolveAuth?: () => Promise<DeckAuthContext>;
	horonFetch?: typeof fetch;
	gatewayFetch?: typeof fetch;
	pfClientOptions?: LocalProjectForgeClientOptions;
	globalMcpConfigPath?: string;
	onNotify?: (notification: Record<string, unknown>) => void;
}

interface McpToolDef {
	name: string;
	title?: string;
	description: string;
	inputSchema: Record<string, unknown>;
	_meta?: Record<string, unknown>;
}

const HORON_MUTATING_COMMANDS = new Set([
	"create_concept",
	"update",
	"set",
	"add",
	"delete",
	"create_tag",
	"delete_tag",
	"place",
	"cut",
	"batch",
]);

/** MCP 单次工具调用请求上下文（携带从 `_meta` 提取的宿主会话归属）。 */
export interface McpToolCallContext {
	conversationId?: string;
}

const APP_ONLY_META = { ui: { visibility: ["app"] } };

const TOOLS: McpToolDef[] = [
	{
		name: "vcp_open_agents_panel",
		title: "VCP Agents (Deck)",
		description:
			"打开或刷新基于 VCPDeck 的 VCP Agents 交互式侧边面板，切换当前角色、查看人设策略、OneRing 流水、话题台账与调用实况。",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		_meta: {
			ui: { resourceUri: APP_URI },
			"com.google.antigravity/ui": {
				entrypoints: [
					{ type: "aux_pane", title: "VCP Agents (Deck)" },
					{ type: "global", title: "VCP Agents (Deck)" },
				],
			},
		},
	},
	{
		name: "vcp_agents",
		description:
			"只读查询 VCPDeck 托管的已启用 VCP Agent 绑定清单、日记本、元思考策略与人设提示词（personaText）。",
		inputSchema: {
			type: "object",
			properties: {
				agentName: {
					type: "string",
					description: "可选：指定 VCP Agent 名称、maid 或 ID；不传列出全部已启用绑定",
				},
			},
			additionalProperties: false,
		},
	},
	{
		name: "vcp_memory_search",
		description:
			"经 VCPDeck 控制面检索 RiverMemo 长期日记记忆（自动补齐 agentName 绑定的日记本、coreTags 与 MetaThinking 策略）。",
		inputSchema: {
			type: "object",
			required: ["query"],
			properties: {
				query: { type: "string", description: "语义检索文本" },
				agentName: { type: "string", description: "建议显式传入所属 VCP Agent 名称" },
				diaries: { type: "array", items: { type: "string" } },
				k: { type: "integer", minimum: 1, maximum: 100 },
				associate: { type: "boolean" },
				coreTags: { type: "array", items: { type: "string" }, maxItems: 16 },
				metaThinking: {
					description: "可选：布尔值或 { pool?: string, group?: boolean }",
				},
				conversation: {
					type: "array",
					items: {
						type: "object",
						required: ["role", "content"],
						properties: {
							role: { type: "string", enum: ["user", "assistant", "system"] },
							content: { type: "string" },
						},
					},
				},
			},
			additionalProperties: false,
		},
	},
	{
		name: "vcp_diary_write",
		description:
			"经 VCPDeck 控制面创建或更新 DailyNote 长期日记（遵循 autoDiaryEnabled 门禁）。",
		inputSchema: {
			type: "object",
			required: ["agentName"],
			properties: {
				agentName: { type: "string", description: "目标 VCP Agent 名称" },
				mode: { type: "string", enum: ["create", "update"] },
				folder: { type: "string" },
				diaryName: { type: "string", description: "可选：folder 的兼容别名" },
				date: { type: "string" },
				title: { type: "string" },
				content: { type: "string" },
				tags: { type: "array", items: { type: "string" } },
				target: { type: "string" },
				replace: { type: "string" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "vcp_onering_read",
		description:
			"读取目标 VCP Agent 的 OneRing 跨端流水与摘要（支持 sinceId 增量水位与 excludeSource 过滤）。",
		inputSchema: {
			type: "object",
			properties: {
				agentName: { type: "string", description: "目标 VCP Agent 名称（不传用当前激活角色）" },
				limit: { type: "integer", minimum: 1, maximum: 50 },
				sinceId: { type: "integer", minimum: 0 },
				excludeSource: { type: "string" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "vcp_onering_sync",
		description:
			"向目标 VCP Agent 的 OneRing 同步一条精炼回合摘要（默认 frontendSource=\"Antigravity\"，返回 inserted 行 ID）。",
		inputSchema: {
			type: "object",
			properties: {
				agentName: { type: "string", description: "目标 VCP Agent 名称（不传用当前激活角色）" },
				userText: { type: "string" },
				assistantText: { type: "string" },
				senderName: { type: "string" },
				frontendSource: { type: "string" },
				maxRecords: { type: "integer", minimum: 10, maximum: 1000 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "vcp_skills_list",
		description:
			"列出 VCPToolBox SkillBridge 暴露的全部技能摘要（含名称、分类、触发词与是否含脚本），零上下文膨胀按需发现。",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", description: "可选：按名称、触发词或描述关键词过滤" },
				category: { type: "string", description: "可选：按技能分类过滤" },
				refresh: { type: "boolean", description: "可选：强制刷新上游技能目录缓存" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "vcp_skill_read",
		description:
			"读取指定 VCP Skill 的完整 SKILL.md 指南与文件列表；传入 filePath 时按需深读 references/、templates/ 等附属文件。",
		inputSchema: {
			type: "object",
			required: ["name"],
			properties: {
				name: { type: "string", description: "技能名称（如 shader-dev、nb3-sprite-game）" },
				filePath: { type: "string", description: "可选：技能内相对路径（如 references/xxx.md）" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "vcp_topics",
		description:
			"管理本地多角色话题台账（5 色分类、备注、防误删保护）并同步 Antigravity 左栏 `[AgentName]` 标题。",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: {
					type: "string",
					enum: [
						"list",
						"create",
						"register",
						"sync",
						"rename",
						"update",
						"pin",
						"archive",
						"delete",
					],
				},
				agentName: { type: "string" },
				conversationId: { type: "string" },
				title: { type: "string" },
				categoryId: {
					type: "string",
					enum: ["", "project", "knowledge", "pending", "pinned", "archived"],
				},
				note: { type: "string" },
				deleteProtected: { type: "boolean" },
				leftSynced: { type: "boolean" },
				items: { type: "array", items: { type: "object" } },
				value: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "horon_cli",
		description:
			"向云端 Horon 执行 CLI 命令（如 read_concept、search_keyword、search_semantic、create_concept、update、compile 等），并在规则版本变更时自动同步本地 rules.db。",
		inputSchema: {
			type: "object",
			required: ["args"],
			properties: {
				args: {
					type: "array",
					items: { type: "string" },
					minItems: 1,
					description: "Horon CLI 参数列表，例如 [\"search_keyword\", \"VCPDeck\"] 或 [\"read_concept\", \"15\"]",
				},
				batchText: {
					type: "string",
					description: "可选：batch 命令的脚本正文",
				},
				sessionId: {
					type: "string",
					description: "可选：会话 ID（默认取当前 Antigravity 会话 ID 或 devonly）",
				},
			},
			additionalProperties: false,
		},
	},
	{
		name: "horon_circuit_status",
		description:
			"纯本地只读查询 Horon 电路门禁实况（rules.db 同步版本、活跃传感器、守卫 PASS/BLOCKED 状态，或按 target 诊断指定节点）。",
		inputSchema: {
			type: "object",
			properties: {
				sessionId: { type: "string", description: "可选：指定会话 ID" },
				target: {
					type: "string",
					description: "可选：节点 ID、名称或别名，用于诊断该节点的成员与抑制源状态",
				},
			},
			additionalProperties: false,
		},
	},
	// ── App-Only UI Tools (hidden from model) ──
	{
		name: "vcpdeck_studio_get_state",
		description:
			"App-only: 读取 VCPDeck 连接摘要、健康探活、角色列表与本地状态；支持通过 horonAction 读取/保存/同步 Horon 电路状态。",
		inputSchema: {
			type: "object",
			properties: {
				skipHealth: { type: "boolean" },
				setDefaultUserName: { type: "string" },
				horonAction: {
					type: "string",
					enum: ["get", "save", "sync", "install-starter"],
				},
				horonSessionId: { type: "string" },
				horonConfig: {
					type: "object",
					properties: {
						enabled: { type: "boolean" },
						remoteUrl: { type: "string" },
						remoteKey: { type: "string" },
						clearRemoteKey: { type: "boolean" },
						bootPolicy: {
							type: "string",
							enum: ["skip-persona-tagged", "circuit-only", "full"],
						},
						jevBaseUrl: { type: "string" },
						jevApiKey: { type: "string" },
						clearJevApiKey: { type: "boolean" },
						jevModel: { type: "string" },
					},
					additionalProperties: false,
				},
				mcpBridgeAction: {
					type: "string",
					enum: ["get", "save", "probe", "syncVcpPlugins", "syncVcpSkillsLocal"],
				},
				mcpBridgeConfig: {
					type: "object",
					properties: {
						mcpGatewayEnabled: { type: "boolean" },
						mcpGatewayProfile: { type: "string" },
						pfLocalEnabled: { type: "boolean" },
						vcpSkillsAutoExpand: { type: "boolean" },
						vcpSkillsLocalSyncDir: { type: "string" },
					},
					additionalProperties: false,
				},
				configAction: {
					type: "string",
					enum: ["connect", "pull", "push", "setAutoSync"],
				},
				connectServerUrl: { type: "string" },
				connectToken: { type: "string" },
				autoSyncConfig: { type: "boolean" },
				includeArchivedTopics: { type: "boolean" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_activate_agent",
		description: "App-only: 切换当前默认激活角色并构建注入上下文。",
		inputSchema: {
			type: "object",
			properties: {
				agentName: { type: "string" },
				accentColor: { type: "string" },
				defaultUserName: { type: "string" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_get_onering",
		description: "App-only: 预览当前角色 OneRing 跨端流水。",
		inputSchema: {
			type: "object",
			properties: { agentName: { type: "string" }, limit: { type: "integer" } },
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_list_tool_calls",
		description: "App-only: 查询本地记录的 VCP 工具调用实况。",
		inputSchema: {
			type: "object",
			properties: {
				limit: { type: "integer" },
				agentName: { type: "string" },
				status: { type: "string", enum: ["all", "success", "failure"] },
				includeOneRing: { type: "boolean" },
				search: { type: "string" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_get_tool_call_detail",
		description: "App-only: 获取单条本地调用实况完整预览。",
		inputSchema: {
			type: "object",
			required: ["id"],
			properties: { id: { type: "string" } },
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_list_topics",
		description: "App-only: 按角色与筛选条件读取话题台账。",
		inputSchema: {
			type: "object",
			properties: {
				agentName: { type: "string" },
				includeArchived: { type: "boolean" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_create_topic",
		description: "App-only: 通过 Antigravity ConversationService 新建指定角色会话。",
		inputSchema: {
			type: "object",
			required: ["agentName"],
			properties: {
				agentName: { type: "string" },
				title: { type: "string" },
				categoryId: { type: "string" },
				note: { type: "string" },
				initialPrompt: { type: "string" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_update_topic",
		description: "App-only: 更新话题标题/分类/备注/置顶/归档并同步左栏。",
		inputSchema: {
			type: "object",
			required: ["conversationId"],
			properties: {
				conversationId: { type: "string" },
				title: { type: "string" },
				categoryId: { type: "string" },
				note: { type: "string" },
				pinned: { type: "boolean" },
				archived: { type: "boolean" },
				deleteProtected: { type: "boolean" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_delete_topic",
		description: "App-only: 删除本地话题条目。",
		inputSchema: {
			type: "object",
			required: ["conversationId"],
			properties: {
				conversationId: { type: "string" },
				force: { type: "boolean" },
				includeArchived: { type: "boolean" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_batch_topics",
		description: "App-only: 批量删除、归档、恢复或设色本地话题。",
		inputSchema: {
			type: "object",
			required: ["action", "conversationIds"],
			properties: {
				action: {
					type: "string",
					enum: ["delete", "archive", "unarchive", "category"],
				},
				conversationIds: {
					type: "array",
					items: { type: "string" },
				},
				categoryId: { type: ["string", "null"] },
				force: { type: "boolean" },
				agentName: { type: "string" },
				includeArchived: { type: "boolean" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_set_self_client",
		description: "App-only: 将当前 VCPDeck 环境绑定或解绑为指定本机 Client（写入用户级 CLI 配置）。",
		inputSchema: {
			type: "object",
			properties: {
				clientId: {
					type: "string",
					description: "目标机器 clientId；为空或省略表示解除显式绑定",
				},
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_get_horon_state",
		description: "App-only: 读取脱敏后的 Horon 云端配置、本地 rules.db 同步状态与电路门禁实况。",
		inputSchema: {
			type: "object",
			properties: { sessionId: { type: "string" } },
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_save_horon_config",
		description: "App-only: 保存 Horon 云端配置与人设过滤策略（返回脱敏摘要，不回传明文 Key）。",
		inputSchema: {
			type: "object",
			properties: {
				enabled: { type: "boolean" },
				remoteUrl: { type: "string" },
				remoteKey: { type: "string" },
				clearRemoteKey: { type: "boolean" },
				bootPolicy: {
					type: "string",
					enum: ["skip-persona-tagged", "circuit-only", "full"],
				},
				jevBaseUrl: { type: "string" },
				jevApiKey: { type: "string" },
				clearJevApiKey: { type: "boolean" },
				jevModel: { type: "string" },
			},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "vcpdeck_studio_sync_horon_rules",
		description: "App-only: 立即从云端 Horon 拉取最新规则快照并原子更新本地 rules.db。",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
];

function resolveDefaultAppHtmlPath(): string {
	const root = (process.env.VCPDECK_STUDIO_ROOT || "").trim();
	if (root) {
		const candidate = join(root, "dist", "app.html");
		if (existsSync(candidate)) return candidate;
	}
	const entryDir =
		typeof __dirname === "string"
			? __dirname
			: process.argv[1]
				? dirname(resolve(process.argv[1]))
				: process.cwd();
	const sibling = resolve(entryDir, "app.html");
	if (existsSync(sibling)) return sibling;
	return resolve(entryDir, "..", "..", "dist", "app.html");
}

function formatConvItem(conv: AntigravityConversationRecord) {
	const title = String(
		conv.annotations?.title || conv.state?.summary || "(未命名话题)",
	).trim();
	return {
		id: String(conv.id || ""),
		title,
		pinned: Boolean(conv.annotations?.pinned),
		archived: Boolean(conv.annotations?.archived),
		updateTime: conv.state?.updateTime || conv.metadata?.createTime || "",
	};
}

/** 创建可测试的 VCPDeck Studio MCP 消息处理器。 */
export function createStudioMcpHandler(deps: StudioServerDeps = {}) {
	const processEnv = deps.processEnv ?? process.env;
	const dataDir = deps.dataDir;
	const appHtmlPath = deps.appHtmlPath ?? resolveDefaultAppHtmlPath();

	const getClient = async () => {
		if (deps.resolveClient) return deps.resolveClient();
		return resolveDeckClient({ processEnv });
	};

	const getAuthContext = async (): Promise<DeckAuthContext> => {
		if (deps.resolveAuth) return deps.resolveAuth();
		const { auth } = await resolveDeckAuthContext({ processEnv });
		return auth;
	};

	const pfOptions: LocalProjectForgeClientOptions = {
		processEnv,
		...(deps.pfClientOptions ?? {}),
	};

	let cachedLocalClientId: string | undefined;
	let reportedPfLocalPort: number | undefined;
	let syncedPfLocalToken: string | undefined;

	const getEffectivePfOptions = (): LocalProjectForgeClientOptions => {
		const env = pfOptions.processEnv ?? processEnv;
		const home = pfOptions.homeDir;
		const resolvedEndpoint = resolveLocalEndpointUrl(env, home, {
			fallbackPort: reportedPfLocalPort,
		});
		const fileOrEnvToken = resolveLocalAuthToken(pfOptions.token, env, home);
		return {
			...pfOptions,
			...(pfOptions.baseUrl ? {} : { baseUrl: resolvedEndpoint.baseUrl }),
			...(fileOrEnvToken
				? {}
				: syncedPfLocalToken
					? { token: syncedPfLocalToken }
					: {}),
		};
	};

	const gatewayBridge = new VcpDeckGatewayBridge({
		resolveAuth: getAuthContext,
		resolveLocalClientId: async () => cachedLocalClientId,
		fetchImpl: deps.gatewayFetch,
	});

	const notifyToolsListChanged = () => {
		deps.onNotify?.({
			jsonrpc: "2.0",
			method: "notifications/tools/list_changed",
		});
	};

	const buildMcpBridgeSnapshot = async (includeProbe: boolean) => {
		const settings = loadSettings(dataDir);
		const conflicts = detectGlobalMcpConflicts(
			deps.globalMcpConfigPath
				? { configPath: deps.globalMcpConfigPath }
				: undefined,
		);
		const effPf = getEffectivePfOptions();
		const pfEndpoint = resolveLocalEndpointUrl(
			effPf.processEnv ?? processEnv,
			effPf.homeDir,
			{ fallbackPort: reportedPfLocalPort },
		);
		const pfHasToken = Boolean(
			resolveLocalAuthToken(
				effPf.token,
				effPf.processEnv ?? processEnv,
				effPf.homeDir,
			),
		);

		let gatewayProbe: Awaited<ReturnType<VcpDeckGatewayBridge["probe"]>> | null =
			null;
		let pfProbe: {
			ok: boolean;
			baseUrl: string;
			source: string;
			hasToken: boolean;
			detail?: Record<string, unknown>;
			error?: string;
		} | null = null;

		if (includeProbe) {
			const [gwRes, pfRes] = await Promise.all([
				settings.mcpGatewayEnabled
					? gatewayBridge.probe(settings.mcpGatewayProfile)
					: Promise.resolve({
							ok: false,
							profile: settings.mcpGatewayProfile,
							toolCount: 0,
							fallback: false,
							error: "已关闭",
						}),
				settings.pfLocalEnabled
					? probeLocalProjectForge({ ...effPf, timeoutMs: 3000 })
							.then((detail) => ({
								ok: true,
								baseUrl: effPf.baseUrl ?? pfEndpoint.baseUrl,
								source: pfEndpoint.source,
								hasToken: pfHasToken,
								detail,
							}))
							.catch((err) => ({
								ok: false,
								baseUrl: effPf.baseUrl ?? pfEndpoint.baseUrl,
								source: pfEndpoint.source,
								hasToken: pfHasToken,
								error: err instanceof Error ? err.message : String(err),
							}))
					: Promise.resolve({
							ok: false,
							baseUrl: effPf.baseUrl ?? pfEndpoint.baseUrl,
							source: pfEndpoint.source,
							hasToken: pfHasToken,
							error: "已关闭",
						}),
			]);
			gatewayProbe = gwRes;
			pfProbe = pfRes;
		}

		const cachedSkills = loadCachedVcpSkillsIndex(undefined, dataDir);
		return {
			mcpGatewayEnabled: settings.mcpGatewayEnabled,
			mcpGatewayProfile: settings.mcpGatewayProfile,
			pfLocalEnabled: settings.pfLocalEnabled,
			vcpSkillsAutoExpand: settings.vcpSkillsAutoExpand !== false,
			vcpSkillsLocalSyncDir:
				settings.vcpSkillsLocalSyncDir ||
				join(homedir(), ".gemini", "config", "plugins", "vcpdeck-studio", "skills"),
			cachedVcpSkillsCount: cachedSkills?.skills.length ?? 0,
			pfToolCount: listLocalProjectForgeMcpTools().length,
			pfEndpoint: {
				baseUrl: effPf.baseUrl ?? pfEndpoint.baseUrl,
				source: pfEndpoint.source,
				hasToken: pfHasToken,
			},
			conflicts,
			gatewayProbe,
			pfProbe,
		};
	};

	const applyMcpBridgeConfigPatch = async (
		cfg: Record<string, unknown>,
	): Promise<McpToolResult> => {
		const cur = loadSettings(dataDir);
		const next: StudioSettings = {
			...cur,
			mcpGatewayEnabled:
				typeof cfg.mcpGatewayEnabled === "boolean"
					? cfg.mcpGatewayEnabled
					: cur.mcpGatewayEnabled,
			mcpGatewayProfile:
				typeof cfg.mcpGatewayProfile === "string"
					? normalizeMcpGatewayProfile(cfg.mcpGatewayProfile)
					: cur.mcpGatewayProfile,
			pfLocalEnabled:
				typeof cfg.pfLocalEnabled === "boolean"
					? cfg.pfLocalEnabled
					: cur.pfLocalEnabled,
			vcpSkillsAutoExpand:
				typeof cfg.vcpSkillsAutoExpand === "boolean"
					? cfg.vcpSkillsAutoExpand
					: cur.vcpSkillsAutoExpand !== false,
			...(typeof cfg.vcpSkillsLocalSyncDir === "string" &&
			cfg.vcpSkillsLocalSyncDir.trim()
				? { vcpSkillsLocalSyncDir: cfg.vcpSkillsLocalSyncDir.trim() }
				: cur.vcpSkillsLocalSyncDir
					? { vcpSkillsLocalSyncDir: cur.vcpSkillsLocalSyncDir }
					: {}),
		};
		saveSettings(next, dataDir);
		gatewayBridge.invalidate();
		notifyToolsListChanged();
		const snap = await buildMcpBridgeSnapshot(false);
		return {
			content: [
				{
					type: "text",
					text: `MCP 集成配置已保存（网关=${next.mcpGatewayEnabled ? `开/${next.mcpGatewayProfile}` : "关"}，ProjectForge=${next.pfLocalEnabled ? "开" : "关"}）`,
				},
			],
			structuredContent: snap as unknown as Record<string, unknown>,
		};
	};

	const syncAgentTopicsWithIde = async (
		agentName: string,
		includeArchived = false,
	) => {
		const auth = getConversationServiceAuth(processEnv);
		if (auth.available && agentName) {
			try {
				const list = await callConversationService<{
					conversations?: AntigravityConversationRecord[];
				}>(
					"ListConversations",
					{ pageSize: 100, includeArchived: true },
					{ timeoutMs: 3000, processEnv },
				);
				for (const conv of list?.conversations ?? []) {
					if (!conv.id) continue;
					const localExisting = getTopicById(conv.id, dataDir);
					const owned =
						isConversationOwnedByAgent(conv, agentName) ||
						localExisting?.agentName === agentName;
					if (!owned) continue;
					const item = formatConvItem(conv);
					const hasCleanTitle =
						item.title &&
						item.title !== "(未命名话题)" &&
						!isPlaceholderTitle(agentName, item.title);
					const tags = Array.isArray(conv.annotations?.tags)
						? conv.annotations.tags
						: [];
					const isLeftTagged =
						tags.includes(agentTopicTag(agentName)) ||
						item.title.startsWith(`[${agentName}]`);
					upsertTopic(
						{
							id: item.id,
							agentName,
							...(hasCleanTitle ? { title: formatAgentTitle(agentName, item.title) } : {}),
							pinned: item.pinned,
							archived: item.archived,
							updatedAt: item.updateTime || new Date().toISOString(),
							leftSynced: Boolean(isLeftTagged || hasCleanTitle),
						},
						dataDir,
					);
				}
			} catch {
				/* 降级使用本地话题台账 */
			}
		}
		const local = listTopicsByAgent(agentName, { includeArchived }, dataDir);
		return {
			topicsAvailable: true,
			liveSyncAvailable: auth.available,
			topicCategories: local.categories,
			topicCounts: local.countsByAgent,
			topics: local.topics,
		};
	};

	const buildFullState = async (
		includeHealth: boolean,
		includeArchivedTopics = false,
	) => {
		let settings: StudioSettings = loadSettings(dataDir);
		let envSummary: DeckEnvSummary | null = null;
		let envError: string | null = null;
		let agents: VcpAgentBindingInfo[] = [];
		let health: VcpBridgeHealthStatus | null = null;
		let localClient: StudioLocalClientSnapshot | null = null;
		let serverConfigVersion: number | null = null;

		try {
			const { client, summary } = await getClient();
			envSummary = summary;
			const [page, detectedLocal] = await Promise.all([
				withTimeout(4500, (signal) =>
					client.vcpBridge.listAgents(
						{ enabledOnly: true, page: 1, pageSize: 100 },
						signal,
					),
				),
				resolvePluginLocalClient({
					client,
					summary,
					deps: { processEnv },
					timeoutMs: 2500,
				}),
			]);
			agents = page.data;
			localClient = detectedLocal;
			if (detectedLocal?.client?.clientId) {
				cachedLocalClientId = detectedLocal.client.clientId;
			}
			if (typeof detectedLocal?.client?.pfLocalPort === "number") {
				reportedPfLocalPort = detectedLocal.client.pfLocalPort;
			}
			saveCachedAgents(agents, summary.server, dataDir);

			if (
				settings.autoSyncConfig !== false &&
				typeof (client as { studioConfig?: { pull?: unknown } }).studioConfig
					?.pull === "function"
			) {
				try {
					const syncRes = await withTimeout(3000, () =>
						pullStudioConfigFromServer({
							client,
							serverUrl: summary.server,
							dataDir,
							processEnv,
						}),
					);
					if (syncRes.pfLocalToken) {
						syncedPfLocalToken = syncRes.pfLocalToken;
					}
					serverConfigVersion = syncRes.configVersion;
					if (syncRes.synced) {
						settings = loadSettings(dataDir);
						gatewayBridge.invalidate();
						notifyToolsListChanged();
						const remote = resolveHoronRemote({ dataDir, processEnv });
						if (remote) {
							void refreshHoronRules(remote, {
								fetchImpl: deps.horonFetch,
								timeoutMs: 8000,
							}).catch(() => {});
						}
					}
				} catch {
					/* 旧版 Server 或超时不影响主界面加载 */
				}
			}

			if (includeHealth) {
				try {
					health = await withTimeout(4500, (signal) =>
						client.vcpBridge.probeHealth(signal),
					);
				} catch {
					health = null;
				}
			}
		} catch (err) {
			envError = err instanceof Error ? err.message : String(err);
			agents = loadCachedAgents(undefined, dataDir);
		}

		const topicState = await syncAgentTopicsWithIde(
			settings.activeAgent,
			includeArchivedTopics,
		);
		const mcpBridge = await buildMcpBridgeSnapshot(false);
		return {
			activeAgent: settings.activeAgent,
			defaultUserName: settings.defaultUserName,
			accentByAgent: settings.accentByAgent,
			envSummary,
			envError,
			health,
			localClient,
			agents,
			mcpBridge,
			configSync: {
				autoSyncConfig: settings.autoSyncConfig !== false,
				syncedConfigVersion: settings.syncedConfigVersion ?? 0,
				lastConfigSyncAt: settings.lastConfigSyncAt ?? null,
				lastConfigSyncServer: settings.lastConfigSyncServer ?? null,
				serverConfigVersion,
			},
			...topicState,
		};
	};

	const recordAuditCall = (params: {
		toolName: string;
		agentName: string;
		command: string;
		summary: string;
		args: Record<string, unknown>;
		startedAt: number;
		status: "success" | "failure";
		resultPreview: string;
		errorMessage?: string;
	}) => {
		appendToolCallRecord(
			{
				id: `vds-${Date.now()}-${randomUUID().slice(0, 8)}`,
				timestamp: new Date().toISOString(),
				toolName: params.toolName,
				agentName: params.agentName,
				command: params.command,
				summary: params.summary,
				status: params.status,
				durationMs: Math.max(0, Date.now() - params.startedAt),
				argsPreview: params.args,
				resultPreview: clampText(params.resultPreview, 360),
				...(params.errorMessage ? { errorMessage: params.errorMessage } : {}),
			},
			dataDir,
		);
	};

	const resolveHoronSessionId = (
		explicitSessionId?: string,
		callCtx?: McpToolCallContext,
	): string => {
		const explicit = (explicitSessionId || "").trim();
		if (explicit) return explicit;
		const fromMeta = (callCtx?.conversationId || "").trim();
		if (fromMeta) return fromMeta;
		const fromEnv = (processEnv.ANTIGRAVITY_CONVERSATION_ID || "").trim();
		if (fromEnv) return fromEnv;
		return "devonly";
	};

	const handleToolCall = async (
		name: string,
		args: Record<string, unknown>,
		callCtx?: McpToolCallContext,
	): Promise<McpToolResult> => {
		const startedAt = Date.now();
		if (name === "vcp_open_agents_panel") {
			const state = await buildFullState(true);
			const active = state.activeAgent
				? `当前激活 VCP Agent：**${state.activeAgent}**`
				: "当前处于仅 Horon 模式（未启用 VCP 人设）";
			return {
				content: [
					{
						type: "text",
						text: `${active}；VCPDeck 环境：${state.envSummary?.server ?? state.envError ?? "未配置"}，已同步 ${state.agents.length} 个角色绑定。`,
					},
				],
				structuredContent: state,
			};
		}

		const buildHoronSnapshot = (sessionIdInput?: string) => {
			const summary = summarizeHoronCredentials({ dataDir, processEnv });
			const remote = resolveHoronRemote({ dataDir, processEnv });
			const sessionId = resolveHoronSessionId(sessionIdInput, callCtx);
			const sqliteAvailable = isNodeSqliteAvailable();
			let dbExists = Boolean(
				remote && sqliteAvailable && rulesDatabaseExists(remote.rulesDbPath),
			);
			let dbError: string | null = null;
			const localVersion = remote
				? readLocalRulesVersion(remote.versionPath)
				: null;
			const loginCache = remote
				? readHoronLoginCache(remote.loginCachePath)
				: null;

			let counts = {
				concepts: 0,
				sensors: 0,
				logics: 0,
				guards: 0,
				sensorHooks: 0,
				toolGuards: 0,
			};
			let guards: Array<{
				id: number;
				name: string;
				tool: string;
				argsPattern: string | null;
				active: boolean;
			}> = [];
			let activeSensors: Array<{
				id: number;
				name: string;
				lifespan: string | null;
			}> = [];
			let recentAudit: Array<{
				id: number;
				timestamp: string;
				command: string;
				conceptName: string | null;
				subAction: string | null;
			}> = [];

			if (remote && dbExists) {
				let db: ReturnType<typeof openRulesDatabase> | null = null;
				try {
					db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
					const roleCounts = db
						.prepare("SELECT role, COUNT(*) AS c FROM concepts GROUP BY role")
						.all() as Array<{ role: string; c: number }>;
					for (const r of roleCounts) {
						const c = Number(r.c);
						counts.concepts += c;
						if (r.role === "sensor") counts.sensors = c;
						else if (r.role === "logic") counts.logics = c;
						else if (r.role === "guard") counts.guards = c;
					}
					counts.sensorHooks = Number(
						(
							db.prepare("SELECT COUNT(*) AS c FROM sensor_hooks").get() as {
								c: number;
							}
						).c,
					);
					counts.toolGuards = Number(
						(
							db.prepare("SELECT COUNT(*) AS c FROM tool_guards").get() as {
								c: number;
							}
						).c,
					);

					const states = new HoronEvaluator(db, sessionId).deriveActiveStates();
					const guardRows = db
						.prepare(
							"SELECT c.id, c.name, tg.tool, tg.args_pattern FROM tool_guards tg " +
								"JOIN concepts c ON tg.guard_concept_id = c.id ORDER BY c.id ASC",
						)
						.all() as Array<{
						id: number;
						name: string;
						tool: string;
						args_pattern: string | null;
					}>;
					guards = guardRows.map((g) => ({
						id: Number(g.id),
						name: String(g.name),
						tool: String(g.tool),
						argsPattern: g.args_pattern ?? null,
						active: states.get(Number(g.id)) === 1,
					}));

					const sensorRows = db
						.prepare("SELECT id, name, lifespan FROM concepts WHERE role = 'sensor'")
						.all() as Array<{ id: number; name: string; lifespan: string | null }>;
					activeSensors = sensorRows
						.filter((s) => states.get(Number(s.id)) === 1)
						.map((s) => ({
							id: Number(s.id),
							name: String(s.name),
							lifespan: s.lifespan ?? null,
						}));

					const auditRows = db
						.prepare(
							"SELECT id, timestamp, command, concept_name, sub_action FROM cli_audit_log ORDER BY id DESC LIMIT 20",
						)
						.all() as Array<{
						id: number;
						timestamp: string;
						command: string;
						concept_name: string | null;
						sub_action: string | null;
					}>;
					recentAudit = auditRows.map((a) => ({
						id: Number(a.id),
						timestamp: String(a.timestamp),
						command: String(a.command),
						conceptName: a.concept_name ?? null,
						subAction: a.sub_action ?? null,
					}));
				} catch (err) {
					dbExists = false;
					dbError = err instanceof Error ? err.message : String(err);
				} finally {
					db?.close();
				}
			}

			return {
				config: summary,
				sessionId,
				sqliteAvailable,
				dbExists,
				...(dbError ? { dbError } : {}),
				localVersion,
				loginCached: Boolean(loginCache),
				loginCacheSavedAt: loginCache?.savedAt ?? null,
				loginCacheStale: Boolean(loginCache?.stale),
				counts,
				guards,
				activeSensors,
				recentAudit,
			};
		};

		const applyHoronConfigPatch = (
			cfg: Record<string, unknown>,
			sessionIdInput?: string,
		): McpToolResult => {
			const patch: Parameters<typeof saveHoronCredentials>[0] = {};
			if (typeof cfg.enabled === "boolean") patch.enabled = cfg.enabled;
			if (typeof cfg.remoteUrl === "string") patch.remoteUrl = cfg.remoteUrl;
			if (cfg.clearRemoteKey === true) {
				patch.remoteKey = "";
			} else if (typeof cfg.remoteKey === "string" && cfg.remoteKey.trim()) {
				patch.remoteKey = cfg.remoteKey.trim();
			}
			if (typeof cfg.bootPolicy === "string") {
				patch.bootPolicy = cfg.bootPolicy as HoronBootPolicy;
			}
			if (typeof cfg.jevBaseUrl === "string") patch.jevBaseUrl = cfg.jevBaseUrl;
			if (cfg.clearJevApiKey === true) {
				patch.jevApiKey = "";
			} else if (typeof cfg.jevApiKey === "string" && cfg.jevApiKey.trim()) {
				patch.jevApiKey = cfg.jevApiKey.trim();
			}
			if (typeof cfg.jevModel === "string") patch.jevModel = cfg.jevModel;

			saveHoronCredentials(patch, dataDir);
			const snap = buildHoronSnapshot(sessionIdInput);
			return {
				content: [{ type: "text", text: "Horon 配置已保存。" }],
				structuredContent: snap as unknown as Record<string, unknown>,
			};
		};

		const executeHoronRulesSync = async (
			sessionIdInput?: string,
		): Promise<McpToolResult> => {
			const remote = resolveHoronRemote({ dataDir, processEnv });
			if (!remote) {
				return {
					isError: true,
					content: [{ type: "text", text: "Horon 未启用或未配置 Remote Key。" }],
				};
			}
			const syncRes = await refreshHoronRules(remote, {
				fetchImpl: deps.horonFetch,
			});
			const snap = buildHoronSnapshot(sessionIdInput);
			return {
				content: [
					{
						type: "text",
						text: `已同步 Horon 规则库（${syncRes.conceptCount ?? 0} 个概念，版本 ${syncRes.version.slice(0, 12)}）。`,
					},
				],
				structuredContent: {
					...snap,
					syncResult: syncRes,
				},
			};
		};

		const executeHoronStarterInstall = async (
			sessionIdInput?: string,
		): Promise<McpToolResult> => {
			const remote = resolveHoronRemote({ dataDir, processEnv });
			if (!remote) {
				return {
					isError: true,
					content: [{ type: "text", text: "Horon 未启用或未配置 Remote Key。" }],
				};
			}
			const sessionId = resolveHoronSessionId(sessionIdInput, callCtx);
			const installRes = await installHoronStarterCircuits(remote, sessionId, {
				fetchImpl: deps.horonFetch,
			});
			const snap = buildHoronSnapshot(sessionId);
			const createdText =
				installRes.created.length > 0
					? `新建 ${installRes.created.length} 个节点（${installRes.created.join("、")}）`
					: "种子节点均已存在";
			const skippedText =
				installRes.skipped.length > 0
					? `，跳过已存在 ${installRes.skipped.length} 个`
					: "";
			return {
				content: [
					{
						type: "text",
						text: `种子自检电路装配完成：${createdText}${skippedText}。`,
					},
				],
				structuredContent: {
					...snap,
					starterInstallResult: installRes,
				},
			};
		};

		if (name === "vcpdeck_studio_get_horon_state") {
			const sid =
				typeof args.sessionId === "string" ? args.sessionId.trim() : undefined;
			const snap = buildHoronSnapshot(sid);
			return {
				content: [{ type: "text", text: JSON.stringify(snap, null, 2) }],
				structuredContent: snap as unknown as Record<string, unknown>,
			};
		}

		if (name === "vcpdeck_studio_save_horon_config") {
			return applyHoronConfigPatch(args);
		}

		if (name === "vcpdeck_studio_sync_horon_rules") {
			return await executeHoronRulesSync();
		}

		if (name === "horon_circuit_status") {
			const sid =
				typeof args.sessionId === "string" ? args.sessionId.trim() : undefined;
			const target =
				typeof args.target === "string" ? args.target.trim() : "";
			const snap = buildHoronSnapshot(sid);
			let targetDetail: ReturnType<typeof compileTarget> = null;
			const remote = resolveHoronRemote({ dataDir, processEnv });
			if (target && remote && snap.dbExists) {
				let db: ReturnType<typeof openRulesDatabase> | null = null;
				try {
					db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
					targetDetail = compileTarget(db, snap.sessionId, target);
				} catch {
					targetDetail = null;
				} finally {
					db?.close();
				}
			}
			const payload = { ...snap, ...(target ? { targetDetail } : {}) };
			return {
				content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
				structuredContent: payload as unknown as Record<string, unknown>,
			};
		}

		if (name === "horon_cli") {
			const remote = resolveHoronRemote({ dataDir, processEnv });
			if (!remote) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: "Horon 云端未启用或未配置 Remote Key（请在 VCP Agents 侧栏「Horon 电路」页签配置，或设置 HORON_REMOTE_KEY）。",
						},
					],
				};
			}
			const cliArgs = Array.isArray(args.args)
				? args.args.map((a) => String(a))
				: [];
			if (cliArgs.length === 0) {
				return {
					isError: true,
					content: [{ type: "text", text: "Missing Horon CLI args." }],
				};
			}
			const sessionId = resolveHoronSessionId(
				typeof args.sessionId === "string" ? args.sessionId : undefined,
				callCtx,
			);
			const batchText =
				typeof args.batchText === "string" ? args.batchText : undefined;
			const cmd = cliArgs[0] ?? "";

			// 对齐上游 _LOCAL_COMMANDS_IN_REMOTE_MODE：compile / reset 必须在本机 rules.db 当前会话求值，
			// 因为云端库不含本机 turn/session 传感器实时电位与 CHAIN 步进状态。
			if (cmd === "compile" || cmd === "reset") {
				if (cliArgs.includes("--help") || cliArgs.includes("-h")) {
					const helpText =
						cmd === "compile"
							? 'usage: compile --target <concept> [--assume <sensor1> <sensor2> ...]\n\n在本机 rules.db 当前会话上执行零副作用 SAVEPOINT 逆向诊断，列出缺失前置、活跃抑制源与完整依赖树。'
							: "usage: reset\n\n重置本机 rules.db 当前会话的临时传感器（turn/session）、CHAIN 步进进度与待发通知（保留 permanent 客观事实）。";
					return {
						content: [{ type: "text", text: helpText }],
						structuredContent: { ok: true, local: true, sessionId, output: helpText },
					};
				}
				if (!isNodeSqliteAvailable()) {
					return {
						isError: true,
						content: [
							{
								type: "text",
								text: `Local Horon '${cmd}' requires Node.js >= 22.5 (node:sqlite).`,
							},
						],
					};
				}
				try {
					if (!rulesDatabaseExists(remote.rulesDbPath)) {
						await syncRulesIfNeeded(remote, null, {
							fetchImpl: deps.horonFetch,
						});
					}
					let db: ReturnType<typeof openRulesDatabase> | null = null;
					try {
						db = openRulesDatabase(remote.rulesDbPath, {
							fastOpen: true,
							skipCleanup: true,
						});
						if (sessionId !== "devonly") {
							syncSession(db, sessionId, "antigravity");
						}
						if (cmd === "compile") {
							const parsed = parseCompileCliArgs(cliArgs);
							const compiled = compileConcept(db, sessionId, parsed);
							const text = formatCompileResult(compiled);
							db.close();
							db = null;
							appendAuditRow(remote.rulesDbPath, {
								sessionId,
								command: "compile",
								conceptName: compiled.target,
								subAction: compiled.status,
								success: 1,
							});
							recordAuditCall({
								toolName: name,
								agentName: "Horon",
								command: "compile",
								summary: clampText(cliArgs.join(" "), 80),
								args: { args: cliArgs, sessionId, local: true },
								startedAt,
								status: "success",
								resultPreview: text,
							});
							return {
								content: [{ type: "text", text }],
								structuredContent: {
									ok: true,
									local: true,
									sessionId,
									output: text,
									compileResult: compiled,
								},
							};
						}
						// reset：严格对齐上游 cli.py，不接受任何额外参数，防止误把整个会话状态清空
						if (cliArgs.length > 1) {
							throw new Error(
								`reset takes no arguments, got: ${cliArgs.slice(1).join(" ")}.`,
							);
						}
						new HoronEvaluator(db, sessionId).resetSession();
						db.close();
						db = null;
						appendAuditRow(remote.rulesDbPath, {
							sessionId,
							command: "reset",
							subAction: "session",
							success: 1,
						});
						const resetText = `已重置本地会话 \`${sessionId}\` 的 Horon 临时传感器、CHAIN 进度与待发通知（permanent 客观事实保留）。`;
						recordAuditCall({
							toolName: name,
							agentName: "Horon",
							command: "reset",
							summary: `reset ${sessionId}`,
							args: { args: cliArgs, sessionId, local: true },
							startedAt,
							status: "success",
							resultPreview: resetText,
						});
						return {
							content: [{ type: "text", text: resetText }],
							structuredContent: {
								ok: true,
								local: true,
								sessionId,
								output: resetText,
							},
						};
					} finally {
						db?.close();
					}
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					recordAuditCall({
						toolName: name,
						agentName: "Horon",
						command: cmd,
						summary: clampText(cliArgs.join(" "), 80),
						args: { args: cliArgs, sessionId, local: true },
						startedAt,
						status: "failure",
						resultPreview: "",
						errorMessage: msg,
					});
					return {
						isError: true,
						content: [{ type: "text", text: msg }],
					};
				}
			}

			// 远程 login 自动补传 --without-manual（--help/-h 不改写，也不触发缓存或人设过滤）
			const isHelpCmd = cliArgs.includes("--help") || cliArgs.includes("-h");
			const effectiveArgs =
				cmd === "login" && !isHelpCmd && !cliArgs.includes("--without-manual")
					? [...cliArgs, "--without-manual"]
					: cliArgs;

			try {
				const cliRes = await runHoronCli(
					remote,
					{ args: effectiveArgs, batchText, sessionId },
					{ fetchImpl: deps.horonFetch },
				);
				let rulesSynced = false;
				if (cliRes.rulesVersion && isNodeSqliteAvailable()) {
					try {
						const syncRes = await syncRulesIfNeeded(
							remote,
							cliRes.rulesVersion,
							{ fetchImpl: deps.horonFetch },
						);
						rulesSynced = syncRes.synced;
					} catch {
						/* 规则同步失败不阻断 CLI 结果返回 */
					}
				}

				let finalOutput = cliRes.ok ? cliRes.output || "(ok)" : cliRes.error || "Horon CLI failed.";
				if (cliRes.ok) {
					if (cmd === "login" && !isHelpCmd && cliRes.output.trim()) {
						// 本地缓存保留原始完整输出（中立会话与 VCP 会话共用，展示时按会话归属动态过滤）
						writeHoronLoginCache(remote.loginCachePath, {
							output: cliRes.output,
							rulesVersion: cliRes.rulesVersion,
							stale: false,
						});
						if (sessionId && sessionId !== "devonly") {
							const st = loadSessionState(sessionId, dataDir);
							saveSessionState(
								sessionId,
								{ ...st, horonLoginInjectedAt: Date.now() },
								dataDir,
							);
						}
						// 多窗口防串台：存在真实会话 ID 时严格按该会话登记的 VCP 角色判定（不回退全局 activeAgent）
						const sessionOwnerAgent =
							sessionId && sessionId !== "devonly"
								? (getTopicById(sessionId, dataDir)?.agentName?.trim() ?? "")
								: loadSettings(dataDir).activeAgent.trim();
						let renderedLogin = cliRes.output.trimEnd();
						if (sessionOwnerAgent && remote.bootPolicy !== "full") {
							// 显式调用 login 时即使设为 circuit-only 也仅跳过 persona 标签，防止旧人设串台同时保留非人设工作记忆
							const filtered = filterHoronLoginOutput(cliRes.output, {
								vcpAgentName: sessionOwnerAgent,
								bootPolicy: "skip-persona-tagged",
							});
							const body =
								filtered.text ||
								"(所有 Horon boot 节点均带 persona 标签，已按 VCP 人设主权规则跳过。)";
							renderedLogin = `${buildVcpPersonaPriorityNotice(sessionOwnerAgent)}\n\n${body}`;
						}
						finalOutput = cliArgs.includes("--without-manual")
							? renderedLogin
							: `${renderedLogin}\n\n${buildHoronManualPointerNotice()}`;
					} else if (!isHelpCmd && HORON_MUTATING_COMMANDS.has(cmd)) {
						markHoronLoginCacheStale(remote.loginCachePath);
					} else if (
						cmd === "read_concept" &&
						!isHelpCmd &&
						isNodeSqliteAvailable() &&
						rulesDatabaseExists(remote.rulesDbPath)
					) {
						let db: ReturnType<typeof openRulesDatabase> | null = null;
						try {
							db = openRulesDatabase(remote.rulesDbPath, { readOnly: true });
							const overlay = formatLocalCircuitOverlay(
								db,
								sessionId,
								cliArgs.slice(1),
							);
							if (overlay) {
								finalOutput = `${finalOutput.trimEnd()}${overlay}`;
							}
						} catch {
							/* 非阻塞本地电位附注 */
						} finally {
							db?.close();
						}
					}
				}

				recordAuditCall({
					toolName: name,
					agentName: "Horon",
					command: cmd || "cli",
					summary: clampText(cliArgs.join(" "), 80),
					args: { args: cliArgs, sessionId },
					startedAt,
					status: cliRes.ok ? "success" : "failure",
					resultPreview: cliRes.ok ? finalOutput : cliRes.error,
					errorMessage: cliRes.ok ? undefined : cliRes.error,
				});
				return {
					isError: !cliRes.ok,
					content: [
						{
							type: "text",
							text: finalOutput,
						},
					],
					structuredContent: {
						...cliRes,
						output: cliRes.ok ? finalOutput : cliRes.output,
						sessionId,
						rulesSynced,
					},
				};
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				recordAuditCall({
					toolName: name,
					agentName: "Horon",
					command: cliArgs[0] ?? "cli",
					summary: clampText(cliArgs.join(" "), 80),
					args: { args: cliArgs, sessionId },
					startedAt,
					status: "failure",
					resultPreview: "",
					errorMessage: msg,
				});
				return {
					isError: true,
					content: [{ type: "text", text: msg }],
				};
			}
		}

		if (name === "vcp_agents") {
			const { client, summary } = await getClient();
			const agentName =
				typeof args.agentName === "string" ? args.agentName.trim() : "";
			if (agentName) {
				const agent = await client.vcpBridge.getAgent(agentName);
				upsertCachedAgent(agent, summary.server, dataDir);
				return {
					content: [{ type: "text", text: JSON.stringify(agent, null, 2) }],
					structuredContent: agent as unknown as Record<string, unknown>,
				};
			}
			const list = await client.vcpBridge.listAgents({
				enabledOnly: true,
				page: 1,
				pageSize: 100,
			});
			saveCachedAgents(list.data, summary.server, dataDir);
			return {
				content: [{ type: "text", text: JSON.stringify(list, null, 2) }],
				structuredContent: list as unknown as Record<string, unknown>,
			};
		}

		if (name === "vcp_memory_search") {
			const settings = loadSettings(dataDir);
			const agentName =
				typeof args.agentName === "string" && args.agentName.trim()
					? args.agentName.trim()
					: settings.activeAgent || undefined;
			const query = typeof args.query === "string" ? args.query.trim() : "";
			try {
				const { client } = await getClient();
				const res = await client.vcpBridge.searchMemory({
					...(args as Record<string, unknown>),
					query,
					...(agentName ? { agentName } : {}),
				});
				recordAuditCall({
					toolName: name,
					agentName: agentName ?? "-",
					command: "search",
					summary: clampText(query, 80),
					args,
					startedAt,
					status: "success",
					resultPreview: JSON.stringify(res.data ?? {}),
				});
				return {
					content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
					structuredContent: res as unknown as Record<string, unknown>,
				};
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				recordAuditCall({
					toolName: name,
					agentName: agentName ?? "-",
					command: "search",
					summary: clampText(query, 80),
					args,
					startedAt,
					status: "failure",
					resultPreview: "",
					errorMessage: msg,
				});
				return { isError: true, content: [{ type: "text", text: msg }] };
			}
		}

		if (name === "vcp_diary_write") {
			const settings = loadSettings(dataDir);
			const agentName =
				typeof args.agentName === "string" && args.agentName.trim()
					? args.agentName.trim()
					: settings.activeAgent;
			const mode = args.mode === "update" ? "update" : "create";
			const { diaryName: rawDiaryName, ...forwardArgs } = args as Record<
				string,
				unknown
			>;
			const resolvedFolder =
				(typeof forwardArgs.folder === "string" && forwardArgs.folder.trim()) ||
				(typeof rawDiaryName === "string" && rawDiaryName.trim()) ||
				undefined;
			try {
				const { client } = await getClient();
				const res = await client.vcpBridge.writeDiary({
					...forwardArgs,
					...(resolvedFolder ? { folder: resolvedFolder } : {}),
					agentName,
					mode,
				});
				recordAuditCall({
					toolName: name,
					agentName,
					command: mode,
					summary: clampText(
						String(args.title || args.target || args.content || ""),
						80,
					),
					args,
					startedAt,
					status: res.ok ? "success" : "failure",
					resultPreview: JSON.stringify(res.raw ?? res),
				});
				const horonRemote = resolveHoronRemote({ dataDir, processEnv });
				const horonSyncHint = res.ok
					? buildVcpDiaryHoronSyncHint({
							horonRemote,
							sessionId: resolveHoronSessionId(undefined, callCtx),
							isVcpSession: Boolean(agentName),
						})
					: null;
				const payload = horonSyncHint ? { ...res, horonSyncHint } : res;
				return {
					isError: !res.ok,
					content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
					structuredContent: payload as unknown as Record<string, unknown>,
				};
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				recordAuditCall({
					toolName: name,
					agentName: agentName || "-",
					command: mode,
					summary: clampText(String(args.title || ""), 80),
					args,
					startedAt,
					status: "failure",
					resultPreview: "",
					errorMessage: msg,
				});
				return { isError: true, content: [{ type: "text", text: msg }] };
			}
		}

		if (name === "vcp_onering_read") {
			const settings = loadSettings(dataDir);
			const agentName =
				typeof args.agentName === "string" && args.agentName.trim()
					? args.agentName.trim()
					: settings.activeAgent;
			if (!agentName) {
				return {
					isError: true,
					content: [{ type: "text", text: "请指定 agentName 或先在面板激活角色" }],
				};
			}
			const { client } = await getClient();
			const res = await client.vcpBridge.readOneRing(agentName, {
				...(typeof args.limit === "number" ? { limit: args.limit } : {}),
				...(typeof args.sinceId === "number" ? { sinceId: args.sinceId } : {}),
				...(typeof args.excludeSource === "string"
					? { excludeSource: args.excludeSource }
					: {}),
			});
			return {
				content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
				structuredContent: res as unknown as Record<string, unknown>,
			};
		}

		if (name === "vcp_onering_sync") {
			const settings = loadSettings(dataDir);
			const agentName =
				typeof args.agentName === "string" && args.agentName.trim()
					? args.agentName.trim()
					: settings.activeAgent;
			if (!agentName) {
				return {
					isError: true,
					content: [{ type: "text", text: "请指定 agentName 或先在面板激活角色" }],
				};
			}
			const { client } = await getClient();
			const res = await client.vcpBridge.recordOneRing({
				agentName,
				...(typeof args.userText === "string" ? { userText: args.userText } : {}),
				...(typeof args.assistantText === "string"
					? { assistantText: args.assistantText }
					: {}),
				...(typeof args.senderName === "string"
					? { senderName: args.senderName }
					: {}),
				frontendSource:
					typeof args.frontendSource === "string" && args.frontendSource.trim()
						? args.frontendSource.trim()
						: "Antigravity",
				...(typeof args.maxRecords === "number"
					? { maxRecords: args.maxRecords }
					: {}),
			});
			recordAuditCall({
				toolName: name,
				agentName,
				command: "record",
				summary: `inserted=${res.insertedCount}`,
				args,
				startedAt,
				status: "success",
				resultPreview: JSON.stringify(res),
			});
			return {
				content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
				structuredContent: res as unknown as Record<string, unknown>,
			};
		}

		if (name === "vcp_skills_list") {
			const { client } = await getClient();
			const res = await client.vcpBridge.listSkills({
				refresh: args.refresh === true,
			});
			const q =
				typeof args.query === "string" && args.query.trim()
					? args.query.trim().toLowerCase()
					: "";
			const cat =
				typeof args.category === "string" && args.category.trim()
					? args.category.trim().toLowerCase()
					: "";
			const filtered = res.skills.filter((s) => {
				if (cat && s.category.toLowerCase() !== cat) return false;
				if (!q) return true;
				return (
					s.name.toLowerCase().includes(q) ||
					s.description.toLowerCase().includes(q) ||
					s.triggers.some((t) => t.toLowerCase().includes(q))
				);
			});
			const payload = {
				total: filtered.length,
				cached: res.cached,
				skills: filtered.map((s) => ({
					name: s.name,
					category: s.category,
					description: s.description,
					triggers: s.triggers,
					hasScripts: s.hasScripts,
				})),
			};
			recordAuditCall({
				toolName: name,
				agentName: loadSettings(dataDir).activeAgent || "(global)",
				command: "list",
				summary: `total=${filtered.length}`,
				args,
				startedAt,
				status: "success",
				resultPreview: JSON.stringify(payload).slice(0, 400),
			});
			return {
				content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
				structuredContent: payload as unknown as Record<string, unknown>,
			};
		}

		if (name === "vcp_skill_read") {
			const skillName =
				typeof args.name === "string" ? args.name.trim() : "";
			if (!skillName) {
				return {
					isError: true,
					content: [{ type: "text", text: "name 不能为空" }],
				};
			}
			const filePath =
				typeof args.filePath === "string" && args.filePath.trim()
					? args.filePath.trim()
					: "";
			const { client } = await getClient();
			const payload = filePath
				? await client.vcpBridge.readSkillFile(skillName, filePath)
				: await client.vcpBridge.getSkill(skillName);
			recordAuditCall({
				toolName: name,
				agentName: loadSettings(dataDir).activeAgent || "(global)",
				command: filePath ? "read_file" : "read",
				summary: filePath ? `${skillName}/${filePath}` : skillName,
				args,
				startedAt,
				status: "success",
				resultPreview: JSON.stringify(payload).slice(0, 400),
			});
			return {
				content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
				structuredContent: payload as unknown as Record<string, unknown>,
			};
		}

		if (name === "vcp_topics") {
			return await handleTopicsTool(args);
		}

		// ── App-Only Tools ──
		if (name === "vcpdeck_studio_get_state") {
			if (typeof args.setDefaultUserName === "string") {
				const nextName = args.setDefaultUserName.trim() || "User";
				const cur = loadSettings(dataDir);
				saveSettings({ ...cur, defaultUserName: nextName }, dataDir);
				const state = await buildFullState(false);
				return {
					content: [{ type: "text", text: `已将用户称呼更新为「${nextName}」` }],
					structuredContent: state,
				};
			}
			const horonAction =
				typeof args.horonAction === "string" ? args.horonAction.trim() : "";
			const horonSessionId =
				typeof args.horonSessionId === "string"
					? args.horonSessionId.trim()
					: undefined;
			if (horonAction === "get") {
				const snap = buildHoronSnapshot(horonSessionId);
				return {
					content: [{ type: "text", text: "ok" }],
					structuredContent: snap as unknown as Record<string, unknown>,
				};
			}
			if (horonAction === "save") {
				const cfg =
					args.horonConfig && typeof args.horonConfig === "object"
						? (args.horonConfig as Record<string, unknown>)
						: {};
				return applyHoronConfigPatch(cfg, horonSessionId);
			}
			if (horonAction === "sync") {
				return await executeHoronRulesSync(horonSessionId);
			}
			if (horonAction === "install-starter") {
				return await executeHoronStarterInstall(horonSessionId);
			}
			const mcpBridgeAction =
				typeof args.mcpBridgeAction === "string"
					? args.mcpBridgeAction.trim()
					: "";
			if (mcpBridgeAction === "get") {
				const snap = await buildMcpBridgeSnapshot(false);
				return {
					content: [{ type: "text", text: JSON.stringify(snap) }],
					structuredContent: snap as unknown as Record<string, unknown>,
				};
			}
			if (mcpBridgeAction === "probe") {
				const snap = await buildMcpBridgeSnapshot(true);
				return {
					content: [{ type: "text", text: JSON.stringify(snap) }],
					structuredContent: snap as unknown as Record<string, unknown>,
				};
			}
			if (mcpBridgeAction === "save") {
				const cfg =
					args.mcpBridgeConfig && typeof args.mcpBridgeConfig === "object"
						? (args.mcpBridgeConfig as Record<string, unknown>)
						: {};
				return await applyMcpBridgeConfigPatch(cfg);
			}
			if (mcpBridgeAction === "syncVcpPlugins") {
				const { client } = await getClient();
				const syncRes = await client.mcp.upstreams.sync(MCP_VCP_UPSTREAM_ID);
				gatewayBridge.invalidate();
				notifyToolsListChanged();
				const snap = await buildMcpBridgeSnapshot(false);
				return {
					content: [
						{
							type: "text",
							text: `已同步 VCP 生态插件目录：共 ${syncRes.toolCount} 个命令（新增 ${syncRes.added}，更新 ${syncRes.updated}，移除 ${syncRes.removed}）`,
						},
					],
					structuredContent: {
						...snap,
						vcpPluginsSync: syncRes,
					} as unknown as Record<string, unknown>,
				};
			}
			if (mcpBridgeAction === "syncVcpSkillsLocal") {
				const { client, summary } = await getClient();
				const cur = loadSettings(dataDir);
				const targetDir =
					cur.vcpSkillsLocalSyncDir ||
					join(homedir(), ".gemini", "config", "plugins", "vcpdeck-studio", "skills");
				const syncRes = await syncVcpSkillsToLocalDir({
					client,
					targetDir,
					server: summary.server,
					dataDir,
				});
				const snap = await buildMcpBridgeSnapshot(false);
				return {
					content: [
						{
							type: "text",
							text: `已同步 ${syncRes.syncedCount} 个 VCP Skills 至本地目录 ${syncRes.targetDir}（清理过期 ${syncRes.removedCount} 个）`,
						},
					],
					structuredContent: {
						...snap,
						vcpSkillsSync: syncRes,
					} as unknown as Record<string, unknown>,
				};
			}
			const configAction =
				typeof args.configAction === "string" ? args.configAction.trim() : "";
			if (configAction === "setAutoSync") {
				const cur = loadSettings(dataDir);
				saveSettings(
					{ ...cur, autoSyncConfig: Boolean(args.autoSyncConfig) },
					dataDir,
				);
				const state = await buildFullState(false);
				return {
					content: [{ type: "text", text: "ok" }],
					structuredContent: state,
				};
			}
			if (configAction === "connect") {
				const serverUrl =
					typeof args.connectServerUrl === "string"
						? args.connectServerUrl.trim()
						: "";
				const token =
					typeof args.connectToken === "string" ? args.connectToken.trim() : "";
				await saveDeckCliConnection({ server: serverUrl, token });
				const { client, summary } = await getClient();
				const syncRes = await withTimeout(6000, () =>
					pullStudioConfigFromServer({
						client,
						serverUrl: summary.server,
						dataDir,
						force: true,
						processEnv,
					}),
				);
				if (syncRes.pfLocalToken) syncedPfLocalToken = syncRes.pfLocalToken;
				if (syncRes.synced) {
					gatewayBridge.invalidate();
					notifyToolsListChanged();
					const remote = resolveHoronRemote({ dataDir, processEnv });
					if (remote) {
						await refreshHoronRules(remote, {
							fetchImpl: deps.horonFetch,
							timeoutMs: 8000,
						}).catch(() => {});
					}
				}
				const state = await buildFullState(true);
				return {
					content: [{ type: "text", text: JSON.stringify(syncRes) }],
					structuredContent: { ...state, lastSyncResult: syncRes },
				};
			}
			if (configAction === "pull") {
				const { client, summary } = await getClient();
				const syncRes = await withTimeout(6000, () =>
					pullStudioConfigFromServer({
						client,
						serverUrl: summary.server,
						dataDir,
						force: true,
						processEnv,
					}),
				);
				if (syncRes.pfLocalToken) syncedPfLocalToken = syncRes.pfLocalToken;
				if (syncRes.synced) {
					gatewayBridge.invalidate();
					notifyToolsListChanged();
					const remote = resolveHoronRemote({ dataDir, processEnv });
					if (remote) {
						await refreshHoronRules(remote, {
							fetchImpl: deps.horonFetch,
							timeoutMs: 8000,
						}).catch(() => {});
					}
				}
				const state = await buildFullState(false);
				return {
					content: [{ type: "text", text: JSON.stringify(syncRes) }],
					structuredContent: { ...state, lastSyncResult: syncRes },
				};
			}
			if (configAction === "push") {
				const { client, summary } = await getClient();
				const updated = await withTimeout(6000, () =>
					pushStudioConfigToServer({
						client,
						serverUrl: summary.server,
						dataDir,
						processEnv,
					}),
				);
				const state = await buildFullState(false);
				return {
					content: [{ type: "text", text: JSON.stringify(updated) }],
					structuredContent: { ...state, pushedConfig: updated },
				};
			}
			const state = await buildFullState(
				!args.skipHealth,
				Boolean(args.includeArchivedTopics),
			);
			return {
				content: [{ type: "text", text: "ok" }],
				structuredContent: state,
			};
		}

		if (name === "vcpdeck_studio_activate_agent") {
			const settings = loadSettings(dataDir);
			const requested =
				typeof args.agentName === "string" ? args.agentName.trim() : "";
			if (typeof args.defaultUserName === "string" && args.defaultUserName.trim()) {
				settings.defaultUserName = args.defaultUserName.trim();
			}
			if (typeof args.accentColor === "string" && requested) {
				settings.accentByAgent[requested] = args.accentColor.trim();
			}
			if (!requested) {
				settings.activeAgent = "";
				saveSettings(settings, dataDir);
				const state = await buildFullState(false);
				const horon = buildHoronSnapshot();
				return {
					content: [
						{
							type: "text",
							text: "已切换为仅 Horon 模式（不使用 VCP 人设，Horon 保持全量加载）",
						},
					],
					structuredContent: { ...state, horon, contextBlock: "" },
				};
			}

			let agent: VcpAgentBindingInfo | null = null;
			let oneRingData: VcpOneRingReadResult | null = null;
			let localClient: StudioLocalClientSnapshot | null = null;
			try {
				const { client, summary } = await getClient();
				agent = await withTimeout(4000, (signal) =>
					client.vcpBridge.getAgent(requested, signal),
				);
				if (agent) {
					upsertCachedAgent(agent, summary.server, dataDir);
					const [ringRes, localRes] = await Promise.all([
						agent.oneRingEnabled
							? withTimeout(3500, (signal) =>
									client.vcpBridge.readOneRing(
										agent!.name,
										{ limit: agent!.oneRingReadLimit },
										signal,
									),
								).catch(() => null)
							: Promise.resolve(null),
						resolvePluginLocalClient({
							client,
							summary,
							deps: { processEnv },
							timeoutMs: 2000,
						}),
					]);
					oneRingData = ringRes;
					localClient = localRes;
				}
			} catch {
				agent = matchBinding(loadCachedAgents(undefined, dataDir), requested);
			}
			if (!agent) {
				return {
					isError: true,
					content: [{ type: "text", text: `未在 VCPDeck 找到角色绑定：${requested}` }],
				};
			}

			settings.activeAgent = agent.name;
			saveSettings(settings, dataDir);
			const state = await buildFullState(false);
			const contextBlock = buildAgentContextBlock({
				agent,
				oneRingData,
				localClient: localClient ?? state.localClient,
				userName: settings.defaultUserName,
				mode: "switch",
				includeEmptyOneRingNote: true,
			});
			return {
				content: [{ type: "text", text: contextBlock }],
				structuredContent: { ...state, contextBlock },
			};
		}

		if (name === "vcpdeck_studio_set_self_client") {
			const { summary } = await getClient();
			if (!summary.name || summary.name === "direct-env") {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: "当前为环境变量直连模式，无法保存本机绑定（请先通过 vcpdeck env add 注册命名环境）",
						},
					],
				};
			}
			const clientId =
				typeof args.clientId === "string" && args.clientId.trim()
					? args.clientId.trim()
					: null;
			savePluginSelfClientBinding({
				envName: summary.name,
				clientId,
			});
			const state = await buildFullState(false);
			return {
				content: [
					{
						type: "text",
						text: clientId ? `已绑定本机 Client: ${clientId}` : "已解除本机 Client 绑定",
					},
				],
				structuredContent: state,
			};
		}

		if (name === "vcpdeck_studio_get_onering") {
			const settings = loadSettings(dataDir);
			const target =
				(typeof args.agentName === "string" ? args.agentName.trim() : "") ||
				settings.activeAgent;
			if (!target) {
				return {
					content: [{ type: "text", text: "no active agent" }],
					structuredContent: {
						available: false,
						agentName: "",
						messages: [],
						memo: "",
						error: "请先选择一位 Agent",
					},
				};
			}
			const limit =
				typeof args.limit === "number"
					? Math.max(1, Math.min(20, args.limit))
					: 8;
			try {
				const { client } = await getClient();
				const res = await withTimeout(5000, (signal) =>
					client.vcpBridge.readOneRing(target, { limit }, signal),
				);
				return {
					content: [{ type: "text", text: `OneRing: ${res.messageCount}` }],
					structuredContent: {
						available: true,
						agentName: res.agentName,
						count: res.messages.length,
						latestMessageId: res.latestMessageId ?? 0,
						memo: res.memo?.summary?.trim() || "",
						messages: [...res.messages].reverse().map((m) => ({
							id: String(m.id ?? ""),
							role: m.role,
							sender: m.senderName || m.role,
							source: m.frontendSource || "VCP",
							timestamp: m.timestamp || "",
							content: clampText(m.content || "", 200),
						})),
						fetchedAt: new Date().toISOString(),
					},
				};
			} catch (err) {
				return {
					content: [{ type: "text", text: "OneRing unavailable" }],
					structuredContent: {
						available: false,
						agentName: target,
						messages: [],
						memo: "",
						error: err instanceof Error ? err.message : String(err),
					},
				};
			}
		}

		if (name === "vcpdeck_studio_list_tool_calls") {
			const records = listToolCallRecords(
				{
					limit: typeof args.limit === "number" ? args.limit : 30,
					agentName:
						typeof args.agentName === "string" ? args.agentName.trim() : undefined,
					status:
						args.status === "success" || args.status === "failure"
							? args.status
							: "all",
					includeOneRing: Boolean(args.includeOneRing),
					search:
						typeof args.search === "string" ? args.search.trim() : undefined,
				},
				dataDir,
			);
			return {
				content: [{ type: "text", text: `Loaded ${records.length} records.` }],
				structuredContent: {
					available: true,
					total: records.length,
					records,
					fetchedAt: new Date().toISOString(),
				},
			};
		}

		if (name === "vcpdeck_studio_get_tool_call_detail") {
			const id = typeof args.id === "string" ? args.id.trim() : "";
			const rec = id ? getToolCallRecordById(id, dataDir) : null;
			if (!rec) {
				return {
					isError: true,
					content: [{ type: "text", text: `未找到调用记录：${id}` }],
				};
			}
			return {
				content: [{ type: "text", text: JSON.stringify(rec, null, 2) }],
				structuredContent: { record: rec },
			};
		}

		if (name === "vcpdeck_studio_list_topics") {
			const settings = loadSettings(dataDir);
			const target =
				(typeof args.agentName === "string" ? args.agentName.trim() : "") ||
				settings.activeAgent;
			const result = await syncAgentTopicsWithIde(
				target,
				Boolean(args.includeArchived),
			);
			return {
				content: [{ type: "text", text: "ok" }],
				structuredContent: result,
			};
		}

		if (name === "vcpdeck_studio_create_topic") {
			return await handleTopicsTool({ ...args, action: "create" });
		}

		if (name === "vcpdeck_studio_update_topic") {
			return await handleTopicsTool({ ...args, action: "update" });
		}

		if (name === "vcpdeck_studio_delete_topic") {
			return await handleTopicsTool({ ...args, action: "delete" });
		}

		if (name === "vcpdeck_studio_batch_topics") {
			const settings = loadSettings(dataDir);
			const targetAgent =
				typeof args.agentName === "string" && args.agentName.trim()
					? args.agentName.trim()
					: settings.activeAgent;
			const ids = Array.isArray(args.conversationIds)
				? args.conversationIds.map((x) => String(x || "").trim()).filter(Boolean)
				: [];
			const batchAction =
				typeof args.action === "string" ? args.action.trim() : "";
			const includeArchived = Boolean(args.includeArchived);
			let summaryPayload: Record<string, unknown> = {};

			if (batchAction === "delete") {
				summaryPayload = deleteTopicsBatch(
					ids,
					{ force: Boolean(args.force) },
					dataDir,
				);
			} else if (batchAction === "archive" || batchAction === "unarchive") {
				summaryPayload = updateTopicsBatch(
					ids,
					{ archived: batchAction === "archive" },
					dataDir,
				);
			} else if (batchAction === "category") {
				const categoryId =
					typeof args.categoryId === "string"
						? args.categoryId.trim() || null
						: null;
				summaryPayload = updateTopicsBatch(ids, { categoryId }, dataDir);
			} else {
				return {
					isError: true,
					content: [{ type: "text", text: `未知批量动作：${batchAction}` }],
				};
			}

			return {
				content: [{ type: "text", text: JSON.stringify(summaryPayload) }],
				structuredContent: {
					batchResult: summaryPayload,
					...(await syncAgentTopicsWithIde(targetAgent, includeArchived)),
				},
			};
		}

		// ── 内嵌本机 ProjectForge 工具（受 pfLocalEnabled 开关控制） ──
		if (isLocalProjectForgeToolName(name)) {
			const settings = loadSettings(dataDir);
			if (!settings.pfLocalEnabled) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: "本机 ProjectForge (pf_*) 工具已在 VCPDeck Agent Studio 中关闭，请在右侧「VCP Agents (Deck) → MCP 集成」页签开启后再试。",
						},
					],
				};
			}
			const startedAt = Date.now();
			const result = await callLocalProjectForgeMcpTool(
				name,
				args,
				getEffectivePfOptions(),
			);
			const preview = result.content[0]?.text ?? "";
			recordAuditCall({
				toolName: name,
				agentName: settings.activeAgent,
				command: "pf-local",
				summary: result.isError ? "error" : "ok",
				args,
				startedAt,
				status: result.isError ? "failure" : "success",
				resultPreview: clampText(preview, 600),
				...(result.isError ? { errorMessage: clampText(preview, 240) } : {}),
			});
			return result;
		}

		// ── 内嵌 VCPDeck MCP 网关工具（受 mcpGatewayEnabled 开关控制） ──
		if (gatewayBridge.isGatewayToolName(name)) {
			const settings = loadSettings(dataDir);
			if (!settings.mcpGatewayEnabled) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: "VCPDeck MCP 网关已在 VCPDeck Agent Studio 中关闭，请在右侧「VCP Agents (Deck) → MCP 集成」页签开启后再试。",
						},
					],
				};
			}
			const startedAt = Date.now();
			try {
				const result = await gatewayBridge.callTool(
					settings.mcpGatewayProfile,
					name,
					args,
				);
				const preview = result.content[0]?.text ?? "";
				recordAuditCall({
					toolName: name,
					agentName: settings.activeAgent,
					command: `gateway:${settings.mcpGatewayProfile}`,
					summary: result.isError ? "error" : "ok",
					args,
					startedAt,
					status: result.isError ? "failure" : "success",
					resultPreview: clampText(preview, 600),
					...(result.isError ? { errorMessage: clampText(preview, 240) } : {}),
				});
				return result;
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				recordAuditCall({
					toolName: name,
					agentName: settings.activeAgent,
					command: `gateway:${settings.mcpGatewayProfile}`,
					summary: "error",
					args,
					startedAt,
					status: "failure",
					resultPreview: "",
					errorMessage: clampText(msg, 240),
				});
				return {
					isError: true,
					content: [{ type: "text", text: msg }],
				};
			}
		}

		return {
			isError: true,
			content: [{ type: "text", text: `Unknown tool: ${name}` }],
		};
	};

	const handleTopicsTool = async (
		args: Record<string, unknown>,
	): Promise<McpToolResult> => {
		const settings = loadSettings(dataDir);
		const action = typeof args.action === "string" ? args.action : "list";
		const agentName =
			typeof args.agentName === "string" && args.agentName.trim()
				? args.agentName.trim()
				: settings.activeAgent;

		if (action === "list") {
			const state = await syncAgentTopicsWithIde(agentName, Boolean(args.value));
			return {
				content: [{ type: "text", text: JSON.stringify(state, null, 2) }],
				structuredContent: state,
			};
		}

		if (action === "create") {
			if (!agentName) {
				return {
					isError: true,
					content: [{ type: "text", text: "Missing agentName for create topic." }],
				};
			}
			const createdRpc = await callConversationService<{ conversationId?: string }>(
				"StartChat",
				{},
				{ timeoutMs: 3000, processEnv },
			);
			const convId = createdRpc?.conversationId;
			if (!convId) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: "当前环境未暴露 ConversationService（仅在 IDE 内侧栏可用）。",
						},
					],
				};
			}
			const formattedTitle = formatAgentTitle(
				agentName,
				typeof args.title === "string" ? args.title : "新话题",
			);
			await callConversationService(
				"UpdateConversation",
				{
					conversationId: convId,
					annotations: { title: formattedTitle, tags: [agentTopicTag(agentName)] },
				},
				{ timeoutMs: 2500, processEnv },
			);
			const topic = upsertTopic(
				{
					id: convId,
					agentName,
					title: formattedTitle,
					categoryId:
						typeof args.categoryId === "string" ? args.categoryId || null : null,
					note: typeof args.note === "string" ? args.note : "",
					leftSynced: true,
				},
				dataDir,
			);
			return {
				content: [{ type: "text", text: `Created topic ${topic.title} (${convId})` }],
				structuredContent: {
					conversationId: convId,
					topic,
					...(await syncAgentTopicsWithIde(agentName, true)),
				},
			};
		}

		if (action === "register") {
			const convId =
				typeof args.conversationId === "string" ? args.conversationId.trim() : "";
			if (!convId || !agentName) {
				return {
					isError: true,
					content: [{ type: "text", text: "register 需要 conversationId 与 agentName" }],
				};
			}
			const topic = upsertTopic(
				{
					id: convId,
					agentName,
					title:
						typeof args.title === "string" && args.title.trim()
							? args.title
							: "新话题",
					categoryId:
						typeof args.categoryId === "string" ? args.categoryId || null : null,
					note: typeof args.note === "string" ? args.note : "",
					leftSynced: Boolean(args.leftSynced),
				},
				dataDir,
			);
			return {
				content: [{ type: "text", text: `Registered ${topic.title}` }],
				structuredContent: { topic },
			};
		}

		if (action === "sync") {
			const items = Array.isArray(args.items) ? args.items : [];
			for (const rawItem of items) {
				const it = rawItem as Record<string, unknown>;
				const id = typeof it.conversationId === "string" ? it.conversationId.trim() : "";
				const owner =
					typeof it.agentName === "string" && it.agentName.trim()
						? it.agentName.trim()
						: agentName;
				if (!id || !owner) continue;
				upsertTopic(
					{
						id,
						agentName: owner,
						...(typeof it.title === "string" ? { title: it.title } : {}),
						...(typeof it.pinned === "boolean" ? { pinned: it.pinned } : {}),
						...(typeof it.archived === "boolean" ? { archived: it.archived } : {}),
						leftSynced:
							typeof it.leftSynced === "boolean" ? it.leftSynced : true,
					},
					dataDir,
				);
			}
			return {
				content: [{ type: "text", text: `Synced ${items.length} topics.` }],
				structuredContent: await syncAgentTopicsWithIde(agentName, true),
			};
		}

		const convId =
			typeof args.conversationId === "string" ? args.conversationId.trim() : "";
		if (!convId) {
			return {
				isError: true,
				content: [{ type: "text", text: "Missing conversationId." }],
			};
		}

		if (action === "delete") {
			const force = Boolean(args.force ?? args.value);
			const res = deleteTopic(convId, { force }, dataDir);
			return {
				content: [{ type: "text", text: res.deleted ? "Deleted" : "Not found" }],
				structuredContent: {
					...res,
					...(await syncAgentTopicsWithIde(
						agentName,
						Boolean(args.includeArchived),
					)),
				},
			};
		}

		const patch: Partial<StudioTopic> = {};
		if (typeof args.title === "string") patch.title = args.title;
		if (typeof args.categoryId === "string")
			patch.categoryId = args.categoryId || null;
		if (typeof args.note === "string") patch.note = args.note;
		if (typeof args.deleteProtected === "boolean")
			patch.deleteProtected = args.deleteProtected;
		if (action === "pin") patch.pinned = Boolean(args.value);
		else if (typeof args.value === "boolean" && action === "archive") {
			patch.archived = args.value;
		}
		if (typeof args.pinned === "boolean") patch.pinned = args.pinned;
		if (typeof args.archived === "boolean") patch.archived = args.archived;

		const updated = updateTopic(convId, patch, dataDir);
		let leftSynced = updated.leftSynced;
		const convRpc = await callConversationService(
			"UpdateConversation",
			{
				conversationId: convId,
				annotations: {
					title: updated.title,
					pinned: updated.pinned,
					archived: updated.archived,
					tags: [agentTopicTag(updated.agentName)],
				},
			},
			{ timeoutMs: 2500, processEnv },
		);
		if (convRpc) {
			leftSynced = true;
			updateTopic(convId, { leftSynced: true }, dataDir);
		}
		return {
			content: [{ type: "text", text: `Updated ${updated.title}` }],
			structuredContent: {
				topic: { ...updated, leftSynced },
				...(await syncAgentTopicsWithIde(updated.agentName, true)),
			},
		};
	};

	const handleJsonRpc = async (msg: {
		id?: string | number | null;
		method?: string;
		params?: Record<string, unknown>;
	}): Promise<Record<string, unknown> | null> => {
		const { id, method, params } = msg;
		if (id === undefined || id === null) return null;

		try {
			if (method === "initialize") {
				return {
					jsonrpc: "2.0",
					id,
					result: {
						protocolVersion: PROTOCOL_VERSION,
						capabilities: {
							tools: { listChanged: true },
							resources: {},
							prompts: {},
						},
						serverInfo: SERVER_INFO,
					},
				};
			}
			if (method === "ping") {
				return { jsonrpc: "2.0", id, result: {} };
			}
			if (method === "prompts/list") {
				const settings = loadSettings(dataDir);
				return {
					jsonrpc: "2.0",
					id,
					result: {
						prompts: settings.pfLocalEnabled
							? [
									{
										name: PROJECTFORGE_PROMPT_NAME,
										description: "ProjectForge 工程调查、批量编辑与验证工作流",
									},
								]
							: [],
					},
				};
			}
			if (method === "prompts/get") {
				const settings = loadSettings(dataDir);
				const name = typeof params?.name === "string" ? params.name : "";
				if (!settings.pfLocalEnabled || name !== PROJECTFORGE_PROMPT_NAME) {
					return {
						jsonrpc: "2.0",
						id,
						error: { code: -32602, message: `Unknown prompt: ${name}` },
					};
				}
				return {
					jsonrpc: "2.0",
					id,
					result: {
						messages: [
							{
								role: "user",
								content: { type: "text", text: PROJECTFORGE_DEVELOPMENT_PROMPT },
							},
						],
					},
				};
			}
			if (method === "resources/list") {
				const settings = loadSettings(dataDir);
				const resources: Array<Record<string, unknown>> = [
					{
						uri: APP_URI,
						name: "VCPDeck Agent Studio",
						description:
							"基于 VCPDeck 的交互式 VCP Agent 切换、OneRing 与话题面板。",
						mimeType: "text/html;profile=mcp-app",
						_meta: { ui: { prefersBorder: false } },
					},
				];
				if (settings.pfLocalEnabled) {
					resources.push({
						uri: PROJECTFORGE_PROMPT_URI,
						name: "ProjectForge development instructions",
						mimeType: "text/markdown",
					});
				}
				return {
					jsonrpc: "2.0",
					id,
					result: { resources },
				};
			}
			if (method === "resources/read") {
				const settings = loadSettings(dataDir);
				const uri = typeof params?.uri === "string" ? params.uri : "";
				if (uri === PROJECTFORGE_PROMPT_URI && settings.pfLocalEnabled) {
					return {
						jsonrpc: "2.0",
						id,
						result: {
							contents: [
								{
									uri: PROJECTFORGE_PROMPT_URI,
									mimeType: "text/markdown",
									text: PROJECTFORGE_DEVELOPMENT_PROMPT,
								},
							],
						},
					};
				}
				if (uri !== APP_URI) {
					return {
						jsonrpc: "2.0",
						id,
						error: { code: -32602, message: `Unknown resource: ${uri}` },
					};
				}
				const html = existsSync(appHtmlPath)
					? readFileSync(appHtmlPath, "utf8")
					: "<!doctype html><html><body><p>VCPDeck Agent Studio UI 尚未构建。</p></body></html>";
				return {
					jsonrpc: "2.0",
					id,
					result: {
						contents: [
							{
								uri: APP_URI,
								mimeType: "text/html;profile=mcp-app",
								text: html,
								_meta: { ui: { prefersBorder: false } },
							},
						],
					},
				};
			}
			if (method === "tools/list") {
				const settings = loadSettings(dataDir);
				const assembled: unknown[] = [...TOOLS];
				const seen = new Set<string>(TOOLS.map((t) => t.name));

				if (settings.pfLocalEnabled) {
					for (const tool of listLocalProjectForgeMcpTools()) {
						if (!seen.has(tool.name)) {
							seen.add(tool.name);
							assembled.push(tool);
						}
					}
				}
				if (settings.mcpGatewayEnabled) {
					const { tools: gwTools } = await gatewayBridge.listTools(
						settings.mcpGatewayProfile,
					);
					for (const tool of gwTools) {
						if (!seen.has(tool.name)) {
							seen.add(tool.name);
							assembled.push(tool);
						}
					}
				}
				return { jsonrpc: "2.0", id, result: { tools: assembled } };
			}
			if (method === "tools/call") {
				const toolName = typeof params?.name === "string" ? params.name : "";
				const toolArgs =
					params?.arguments && typeof params.arguments === "object"
						? (params.arguments as Record<string, unknown>)
						: {};
				const meta =
					params?._meta && typeof params._meta === "object"
						? (params._meta as Record<string, unknown>)
						: undefined;
				const metaConvId =
					typeof meta?.["antigravity.google/conversation_id"] === "string" &&
					meta["antigravity.google/conversation_id"].trim()
						? meta["antigravity.google/conversation_id"].trim()
						: typeof meta?.conversationId === "string" &&
								meta.conversationId.trim()
							? meta.conversationId.trim()
							: typeof meta?.conversation_id === "string" &&
									meta.conversation_id.trim()
								? meta.conversation_id.trim()
								: undefined;
				try {
					const result = await handleToolCall(toolName, toolArgs, {
						conversationId: metaConvId,
					});
					return { jsonrpc: "2.0", id, result };
				} catch (toolErr) {
					return {
						jsonrpc: "2.0",
						id,
						result: {
							isError: true,
							content: [
								{
									type: "text",
									text:
										toolErr instanceof Error
											? toolErr.message
											: String(toolErr),
								},
							],
						},
					};
				}
			}
			return {
				jsonrpc: "2.0",
				id,
				error: { code: -32601, message: `Method not found: ${method}` },
			};
		} catch (err) {
			return {
				jsonrpc: "2.0",
				id,
				error: {
					code: -32603,
					message: err instanceof Error ? err.message : "Internal server error",
				},
			};
		}
	};

	return {
		TOOLS,
		handleToolCall,
		handleJsonRpc,
		DEFAULT_TOPIC_CATEGORIES,
	};
}

if (!process.env.VITEST) {
	const handler = createStudioMcpHandler({
		onNotify: (notification) => {
			process.stdout.write(`${JSON.stringify(notification)}\n`);
		},
	});
	const rl = readline.createInterface({
		input: process.stdin,
		crlfDelay: Number.POSITIVE_INFINITY,
	});
	rl.on("line", (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;
		let msg: {
			id?: string | number | null;
			method?: string;
			params?: Record<string, unknown>;
		};
		try {
			msg = JSON.parse(trimmed) as {
				id?: string | number | null;
				method?: string;
				params?: Record<string, unknown>;
			};
		} catch {
			return;
		}
		void handler.handleJsonRpc(msg).then((reply) => {
			if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
		});
	});
}
