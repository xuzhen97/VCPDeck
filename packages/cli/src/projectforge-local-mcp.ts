import * as path from "node:path";
import * as readline from "node:readline";
import type { ProjectForgeCommand } from "@vcpdeck/shared";
import {
	invokeLocalProjectForge,
	type LocalProjectForgeClientOptions,
	probeLocalProjectForge,
} from "./projectforge-local-client.js";

const SERVER_INFO = { name: "vcpdeck-projectforge-local", version: "0.45.0" };
const PROTOCOL_VERSION = "2024-11-05";

/** 与上游 `VCPChat/mcpbridge/bridge.cjs` 对齐的指令资源 URI。 */
export const PROJECTFORGE_PROMPT_NAME = "projectforge_development";
export const PROJECTFORGE_PROMPT_URI = "projectforge://instructions/development";

const LOCAL_MCP_INSTRUCTIONS = [
	"本机 ProjectForge（V 工程）直连服务，与上游 VCPChat ProjectForge MCP 契约对齐，无需 VCPDeck Server 中转。",
	"调用规则：",
	"1. 工具契约：使用独立强类型 `pf_*` 工具并传入顶层 JSON 参数（不再使用 `command`/`params` 二次包装）。调用入口遵循当前宿主机制：直挂 MCP 时直接调用 `pf_*` / `mcp__<server>__pf_*`；按需/延迟加载宿主（如 agy 的 Lazy 工具走 `call_mcp_tool`，DSH 开启 on-demand MCP tools 时走 `mcp_execute_tool`）务必通过宿主代理入口调度，切勿硬调未暴露或被隐藏的直调工具名。",
	"2. 对齐工作区：先调用 `pf_ensure_workspace({ path: '<仓库绝对路径>' })`（必须显式传项目绝对路径，避免落到宿主进程 cwd），获取 `workspace.id` 与 `activeProjectId`。",
	"3. 只读梳理逻辑免立项：仅做代码阅读与逻辑调查时，6 个只读工具（`pf_read_code` / `pf_outline` / `pf_find_symbol` / `pf_references` / `pf_query` / `pf_trace`）可省略 `projectId`（直接按当前激活工作区、显式 `workspace` 或 `workspacePath` 只读执行，**不会**自动创建工程）；仅 `q.history` / `q.diff` 依赖工程账本需传 `projectId`。",
	"4. 正式施工立项：准备修改代码、记 Todo 或交报告前，若无对应工程请调用 `pf_create_project({ name, workspace, todos })` 取得 `projectId`；所有写操作仍严格要求显式传 `projectId`。",
	"5. 先骨架后高效读取（禁止百行碎切）：先用 `pf_outline` / `pf_find_symbol` / `pf_references` / `pf_query` 定位；对 ≤ 600 行或需通读的核心文件直接整文件一次读取（`pf_read_code({ path })` 不传 `lines`），严禁把几百行文件拆成 80–150 行多轮翻页；仅 > 600 行大文件用 `path#symbol` 或 300–500 行大段切片。多文件读取优先用 `pf_read_code({ paths: [...] })` 一次打包（最多 20 个），`pf_ensure_workspace` 对齐后可省略 `workspacePath`。",
	"6. 组合只读调查与架构依赖矩阵：用 `pf_query({ code })`（`code` 为可 `await` 的 JS 函数体，支持 `q.files/search/read/outline/symbols/refs/graph/history/diff` 九原语，`q.graph()` 可直接算模块/包依赖矩阵）。",
	"7. `pf_trace` 仅用于 JS 前端 / Electron 工程的 `ipc:/api:/global:/page:/file:` 链路地图，不做 Java 等其他语言的方法级调用链。",
	"8. 原子编辑与回退：用 `pf_edit_code`（支持 `edits` 数组、`files` 跨文件事务、`symbol` 窗口、`expect`+`drift`），歧义用 `pf_resolve_edit`，回退用 `pf_get_node_diff` / `pf_rollback`。",
	"9. 试跑与验收：用 `pf_eval_symbol` / `pf_bash` 验证，用 `pf_update_todos` 更新待办，用 `pf_submit_report` 提交验收报告。",
	`完整开发指南可通过 MCP prompt \`${PROJECTFORGE_PROMPT_NAME}\` 或 resource \`${PROJECTFORGE_PROMPT_URI}\` 读取。`,
].join("\n");

/** 与上游 `VCPChat/mcpbridge/MCPPrompt.md` 对齐的开发指南正文。 */
export const PROJECTFORGE_DEVELOPMENT_PROMPT = `# ProjectForge 本机直连开发指令

## 调用与工程边界

- ProjectForge 是本机直连 MCP 工具集（与上游 VCPChat \`mcpbridge\` 契约一致），传入顶层 JSON 参数即可，不需要外层 \`command\` / \`params\` 封装。工具名是原命令的 snake_case 加 \`pf_\` 前缀；参数保留原 camelCase 字段名。调用入口遵循当前宿主机制：直挂宿主直接调用，按需/延迟加载宿主（如 agy 走 \`call_mcp_tool\`、DSH 走 \`mcp_execute_tool\`）须经宿主代理入口执行，勿硬调被隐藏的直调工具名。
- 开局第一步必须显式传入目标仓库绝对路径调用 \`pf_ensure_workspace({ path })\`（MCP 子进程 \`cwd\` 通常是宿主状态目录而非项目根，切勿省略 \`path\`），获取 \`workspace\` 与 \`activeProjectId\`。
- 文件路径以工程根为基准；\`workspace\` 是登记的别名或 ID，\`dir\` 是工作区内的工程子目录。不得绕过工程和工作区写入边界；\`scope=workspace\` 找到的工程外结果只读。
- 工程源码的定位、读取、创建、编辑、移动、删除及回退主用 \`pf_*\`，以保留快照、原因和施工历史。
- 同一文件的多处修改优先放入一次 \`pf_edit_code\` 的 \`edits\` 数组；跨文件联动修改可用 \`files\` 原子事务；不要并发独立写入同一文件。
- 以下签名仅为速查：\`?\` 表示可选，\`|\` 表示择一；以 \`tools/list\` 的实际 \`inputSchema\` 为准。

## 工作区与工程进度

\`\`\`text
pf_ensure_workspace(path, alias?, projectName?)
pf_health()
pf_manage_workspaces(action, id?, alias?, path?, enabled?, setActive?)
pf_list_workspaces()
pf_create_project(name, workspace?, dir?, todos?)
pf_list_projects(workspace?, query?, includeDeleted?, limit?)
pf_search_projects(workspace, query, includeDeleted?, limit?)
pf_get_project(projectId, timeline?)
pf_update_todos(projectId, add?, done?, doing?, pending?, blocked?, remove?, seq?, title?, note?)
pf_submit_report(projectId, conclusion, issues?, status?)
\`\`\`

- \`pf_list_projects\` 默认返回最新 10 项；\`workspace=all\` 可跨工作区列出。\`pf_search_projects\` 搜索已登记工程，不扫描磁盘；必须指定工作区，不能使用 \`all\`。
- \`todos\` / \`add\` 使用换行、逗号分隔字符串或字符串数组；\`done\` / \`doing\` / \`pending\` / \`blocked\` / \`remove\` 使用序号列表（如 \`[1, 2]\` 或 \`"1,2"\`）；\`seq\` 配合 \`title\` / \`note\` 修改单项。
- \`pf_get_project\` 查看待办、最近批次及报告，续接工程时优先读取。

## 定位、读取与链路

\`\`\`text
pf_read_code(projectId, path?|paths?|glob?, lines?, showLine?, find?, symbol?, range?, context?, pick?, line?)
pf_outline(projectId, path?|paths?, depth?, kind?)
pf_find_symbol(projectId, name, kind?, glob?, exact?, limit?, scope?)
pf_references(projectId, name, path?, glob?, includeTests?, limit?, budgetMs?, maxPerFile?, scope?)
pf_trace(projectId, target, scope?, glob?)
pf_query(projectId, code, timeoutMs?, scope?)
\`\`\`

- \`path=src/file.js:40-80\` 按行读取；\`path=src/file.js#Store.put\` 或 \`path\` 配合 \`symbol\` 按符号读取。\`lines=head:N|tail:N|M-N|N\`；默认带行号，\`showLine=false\` 关闭。
- **高效读取纪律（适用于所有宿主）**：≤ 600 行的目标文件或需通读的核心模块请直接传 \`path\`（不带 \`lines\`）一次读完，禁止拆成 80–150 行连续翻页浪费轮次；仅 > 600 行大文件结合 \`pf_outline\` 使用 \`path#symbol\` 或 300–500 行大段读取；多文件调查优先传 \`paths\` 数组一次打包（最多 20 个文件 / 30 MB）；已通过 \`pf_ensure_workspace\` 对齐后可省略 \`workspacePath\`。
- \`pf_outline\` 面对大文件时请配合 \`depth\`（如 \`depth=1\`）或 \`kind\`（如 \`["class","method"]\`）缩小输出。
- \`pf_references\` 可传 \`includeTests=false\`、\`path\`、\`glob\` 过滤测试类与无关目录，按 \`import-bound / code-lexical / dispatch-key\` 置信度分层。
- \`pf_trace\` 面向 JS 前端 / Electron 工程的链路地图，\`target\` 支持 \`ipc:通道\`、\`api:preloadAPI\`、\`global:名称\`、\`page:页面.html\`、\`file:相对路径\`；不做 Java/Python/Rust 等语言的方法级调用链。

## 组合只读查询（\`pf_query\`）

\`\`\`text
pf_query(projectId, code, timeoutMs?, scope?)
\`\`\`

- \`code\` 是**可 \`await\` 的多行 JS 函数体**（不是自然语言或关键字搜索），显式 \`return\` 可 JSON 序列化的值。
- 内置 9 大只读原语 + \`q.help()\` 自省：
  - \`q.files(glob?, { limit?, groupByDir? })\`：文件清单或按目录分组摘要（大仓优先 \`{ groupByDir: true }\`）；
  - \`q.search(pattern, { glob?, isRegex?, caseSensitive?, maxResults?, maxBytes?, timeoutMs?, withMeta? })\`：正则/文本检索（\`withMeta: true\` 返回 \`{ hits, partial, scannedFiles, candidateFiles, totalFiles, budgetReason }\` 防假阴性）；
  - \`q.read(target)\`（支持 \`:M-N\` / \`:head:N\` / \`:tail:N\` / \`#Symbol\`）、\`q.outline(path)\`、\`q.symbols({ name?, kind?, glob?, exact?, limit? })\`、\`q.refs(name, opts?)\`；
  - \`q.graph(glob? | { glob?, includeExternal? })\`：依赖图句柄（提供 \`files()\` / \`depsOf(p)\` / \`rdepsOf(p)\` / \`edges()\` / \`summary()\` / \`ipc()\`，直接 \`return\` 自动序列化；\`glob\` 默认只看匹配子图，传 \`includeExternal: true\` 保留跨出边界的边）；
  - \`q.history(opts?)\` / \`q.diff(target)\`：工程账本历史与 diff（需传 \`projectId\`）。
- 超时默认 10 秒，上限 30 秒；默认输出上限 16 KiB（超限时注水法软截断），请在脚本内先聚合再返回。
- 包/目录级依赖矩阵示例：
  \`\`\`js
  const g = await q.graph();
  const matrix = {};
  const pkgOf = (p) => p.split('/').slice(0, 3).join('/');
  for (const from of g.files()) {
    const src = pkgOf(from);
    for (const e of g.depsOf(from)) {
      const dst = pkgOf(e.path);
      if (src !== dst) {
        matrix[src] ??= {};
        matrix[src][dst] = (matrix[src][dst] || 0) + 1;
      }
    }
  }
  return { totalFiles: g.files().length, matrix };
  \`\`\`

## 编辑、文件与历史

\`\`\`text
pf_edit_code(projectId, path?, reason, 编辑字段 | edits?, files?, todo?, mode?, drift?, revertOnSyntaxError?)
pf_resolve_edit(ticketId, pick)
pf_create_file(projectId, path, content, reason, overwrite?, todo?, revertOnSyntaxError?)
pf_remove_file(projectId, path?|paths?, reason)
pf_move_file(projectId, from, to, reason)
pf_move_code(projectId, from, reason, to?, lines?|start/end?|target?|symbol?, expect?, range?, pick?, line?, after?|before?, indent?, todo?, revertOnSyntaxError?)
pf_copy_code(projectId, from, reason, to?, lines?|start/end?|target?|symbol?, expect?, range?, pick?, line?, after?|before?, indent?, todo?, revertOnSyntaxError?)
pf_search_history(projectId?, file?, keyword?, content?, byMaid?, todo?, op?, batch?, since?, until?, limit?)
pf_get_node_diff(projectId, node?|batch?, maxLines?)
pf_rollback(projectId, batch?|toNode?, path?, dryRun?, force?, reason?)
pf_delete_projects(projectIds)
pf_restore_projects(projectIds)
pf_purge_projects(projectIds, confirm)
\`\`\`

## 试跑与终端

\`\`\`text
pf_eval_symbol(projectId, path, args?, kwargs?, setup?, timeoutMs?, symbol?, pick?, line?, package?, features?, target?, testPick?)
pf_bash(projectId, script, workdir?, timeoutMs?, maxBytes?)
\`\`\`
`;

interface McpToolAnnotations {
	readOnlyHint: boolean;
	destructiveHint: boolean;
	idempotentHint: boolean;
	openWorldHint: boolean;
}

interface McpToolDef {
	name: string;
	command?: ProjectForgeCommand;
	description: string;
	inputSchema: Record<string, unknown>;
	annotations: McpToolAnnotations;
}

// 与上游 `VCPChat/mcpbridge/tools.cjs` 对齐的 JSON Schema 复用构件
const textSchema = { type: "string" };
const nonemptySchema = { type: "string", minLength: 1, pattern: "\\S" };
const booleanSchema = { type: "boolean" };
const positiveSchema = { type: "integer", minimum: 1 };
const naturalSchema = { type: "integer", minimum: 0 };
const enumSchema = (...values: string[]) => ({ type: "string", enum: values });
const listSchema = {
	anyOf: [nonemptySchema, { type: "array", minItems: 1, items: nonemptySchema }],
};
const referenceSchema = { anyOf: [positiveSchema, nonemptySchema] };
const edgeSchema = { anyOf: [naturalSchema, nonemptySchema] };
const evalScalarSchema = {
	anyOf: [
		{ type: "string" },
		{ type: "number" },
		{ type: "boolean" },
		{ type: "null" },
	],
};
const rangeSchema = enumSchema("full", "body");
const scopeSchema = enumSchema("project", "workspace");
const projectProp = { projectId: nonemptySchema };
const readOnlyProjectProps = {
	projectId: {
		...nonemptySchema,
		description:
			"可选：工程 ID；省略时直接按当前激活工作区（或 workspace / workspacePath）只读执行，不创建隐式工程",
	},
	workspace: {
		...nonemptySchema,
		description: "可选：未传 projectId 时指定已登记的工作区 ID 或别名",
	},
	workspacePath: {
		...nonemptySchema,
		description:
			"可选：未传 projectId 时用于定位/挂载目标仓库的绝对路径；省略时使用当前激活工作区",
	},
};
const signatureProp = {
	maid: { type: "string", description: "可选：操作者署名，默认由本机环境注入。" },
};
const operationProp = {
	operationId: { ...nonemptySchema, maxLength: 128 },
};
const sequenceSchema = {
	type: "string",
	pattern: "^\\s*#?[1-9][0-9]*(?:\\s*[,\\n]\\s*#?[1-9][0-9]*)*\\s*$",
};
const sequencesSchema = {
	anyOf: [
		sequenceSchema,
		{
			type: "array",
			minItems: 1,
			items: {
				anyOf: [positiveSchema, { type: "string", pattern: "^#?[1-9][0-9]*$" }],
			},
		},
	],
};
const todoSchema = { anyOf: [positiveSchema, ...sequencesSchema.anyOf] };
const writeProps = { ...projectProp, reason: nonemptySchema, todo: todoSchema };
const syntaxProps = { revertOnSyntaxError: booleanSchema };

function objectSchema(
	properties: Record<string, unknown>,
	required: string[] = [],
): Record<string, unknown> {
	return {
		type: "object",
		properties,
		required,
		additionalProperties: false,
	};
}

const blockProps = {
	target: nonemptySchema,
	start: positiveSchema,
	end: positiveSchema,
	lines: nonemptySchema,
	symbol: nonemptySchema,
	range: rangeSchema,
	line: positiveSchema,
	pick: positiveSchema,
	expect: textSchema,
};

const stepFields = {
	op: enumSchema("replace", "delete", "symbol", "insert", "target"),
	start: positiveSchema,
	end: positiveSchema,
	lines: nonemptySchema,
	after: edgeSchema,
	before: edgeSchema,
	content: textSchema,
	target: nonemptySchema,
	replace: textSchema,
	expect: textSchema,
	line: positiveSchema,
	pick: {
		anyOf: [
			positiveSchema,
			nonemptySchema,
			{ type: "array", minItems: 1, items: positiveSchema },
		],
	},
	symbol: nonemptySchema,
	range: rangeSchema,
	drift: naturalSchema,
};

const stepSchema = objectSchema({
	...stepFields,
	reason: nonemptySchema,
	todo: todoSchema,
});

const fileEditEntrySchema = objectSchema(
	{
		path: nonemptySchema,
		edits: { type: "array", minItems: 1, items: stepSchema },
		...stepFields,
		...syntaxProps,
		expectedHash: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
	},
	["path"],
);

const relocationProps = {
	...writeProps,
	...syntaxProps,
	from: nonemptySchema,
	to: nonemptySchema,
	...blockProps,
	block: objectSchema(blockProps),
	after: edgeSchema,
	before: edgeSchema,
	indent: { anyOf: [naturalSchema, nonemptySchema] },
	create: booleanSchema,
};

const projectFilterProps = {
	workspace: nonemptySchema,
	query: nonemptySchema,
	limit: positiveSchema,
	includeDeleted: booleanSchema,
};

function commandTool(
	command: ProjectForgeCommand,
	description: string,
	properties: Record<string, unknown> = {},
	required: string[] = [],
	readOnly = false,
): McpToolDef {
	const name = `pf_${command.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()}`;
	return {
		name,
		command,
		description,
		inputSchema: objectSchema(
			{
				...properties,
				...signatureProp,
				...(!readOnly && command !== "Bash" ? operationProp : {}),
			},
			required,
		),
		annotations: {
			readOnlyHint: readOnly,
			destructiveHint: !readOnly,
			idempotentHint: false,
			openWorldHint: command === "EvalSymbol" || command === "Bash",
		},
	};
}

/** 导出供测试与宿主自检的完整工具表（与上游 `VCPChat/mcpbridge/tools.cjs` 契约对齐）。 */
export const LOCAL_TOOLS: McpToolDef[] = [
	// 本机直连增强工具
	{
		name: "pf_ensure_workspace",
		description:
			"一步对齐目标仓库目录与本机 ProjectForge 工作区：自动匹配或挂载白名单并设为激活，同时返回该工作区下的工程列表（含 activeProjectId）。必须显式传入目标仓库绝对路径 path，切勿依赖 MCP 子进程默认 cwd。",
		inputSchema: objectSchema(
			{
				path: {
					...nonemptySchema,
					description: "目标仓库的绝对路径（必填，如 D:\\VCPHub\\VCPDeck）",
				},
				alias: {
					...nonemptySchema,
					description: "首次挂载时的工作区别名，默认取目录名",
				},
				projectName: {
					...nonemptySchema,
					description: "可选：若该工作区下尚无工程且传了 projectName，自动创建一个工程",
				},
			},
			["path"],
		),
		annotations: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		name: "pf_health",
		description:
			"直连本机 Client 回环端点（无需 Server），探测本机 ProjectForge 可用状态、二进制与工作区数量。",
		inputSchema: objectSchema({}),
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		name: "pf_manage_workspaces",
		description:
			"管理本机 ProjectForge 工作区白名单（list / upsert / remove / set_active）。",
		inputSchema: objectSchema(
			{
				action: {
					...enumSchema("list", "upsert", "remove", "set_active"),
					description: "操作类型，默认 list",
				},
				id: { ...nonemptySchema, description: "可选：工作区 ID" },
				alias: { ...nonemptySchema, description: "工作区别名（upsert 时必填）" },
				path: { ...nonemptySchema, description: "工作区绝对路径（upsert 时必填）" },
				enabled: { ...booleanSchema, description: "是否启用（默认 true）" },
				setActive: { ...booleanSchema, description: "是否设为当前默认工作区" },
			},
			["action"],
		),
		annotations: {
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: false,
			openWorldHint: false,
		},
	},
	// 与上游 `VCPChat/mcpbridge/tools.cjs` 1:1 对齐的 28 个命令工具
	commandTool("ListWorkspaces", "列出工作区。", {}, [], true),
	commandTool(
		"CreateProject",
		"创建工程；路径相对工程根。",
		{
			name: nonemptySchema,
			workspace: nonemptySchema,
			dir: textSchema,
			todos: listSchema,
		},
		["name"],
	),
	commandTool(
		"ListProjects",
		"列出工程，默认最新10个；workspace可为all。",
		projectFilterProps,
		[],
		true,
	),
	commandTool(
		"SearchProjects",
		"搜索指定工作区工程；workspace不能为all。",
		projectFilterProps,
		["workspace", "query"],
		true,
	),
	commandTool(
		"GetProject",
		"读取工程、待办与最近脉络。",
		{
			...projectProp,
			timeline: positiveSchema,
		},
		["projectId"],
		true,
	),
	commandTool(
		"UpdateTodos",
		"更新待办；done/doing/pending/blocked/remove 为序号列表；add 为待办列表；seq 配 title/note 修改单项。",
		{
			...projectProp,
			add: listSchema,
			done: sequencesSchema,
			doing: sequencesSchema,
			pending: sequencesSchema,
			blocked: sequencesSchema,
			remove: sequencesSchema,
			seq: positiveSchema,
			title: nonemptySchema,
			note: textSchema,
		},
		["projectId"],
	),
	commandTool(
		"SubmitReport",
		"提交验收结论及遗留问题。",
		{
			...projectProp,
			conclusion: nonemptySchema,
			issues: textSchema,
			status: enumSchema("review", "accepted", "active"),
		},
		["projectId", "conclusion"],
	),
	commandTool(
		"DeleteProjects",
		"软删工程记录，不改磁盘。",
		{ projectIds: listSchema },
		["projectIds"],
	),
	commandTool(
		"RestoreProjects",
		"恢复软删工程。",
		{ projectIds: listSchema },
		["projectIds"],
	),
	commandTool(
		"PurgeProjects",
		"永久清除已软删工程及快照，不改磁盘。",
		{
			projectIds: listSchema,
			confirm: { type: "boolean", enum: [true] },
		},
		["projectIds", "confirm"],
	),
	commandTool(
		"ReadCode",
		"读文件/多模态（单批最多 20 文件 / 30MB）；path支持:M-N或#符号；支持 paths 数组一次打包多文件。≤600行文件请直接传 path 一次读完，勿拆成80–150行多轮翻页；>600行大文件再按 #符号 或 300–500 行大段切片。可省略 projectId（按激活工作区只读，不建隐式工程）。",
		{
			...readOnlyProjectProps,
			path: nonemptySchema,
			paths: listSchema,
			glob: nonemptySchema,
			lines: nonemptySchema,
			find: nonemptySchema,
			showLine: booleanSchema,
			symbol: nonemptySchema,
			range: rangeSchema,
			context: naturalSchema,
			pick: positiveSchema,
			line: positiveSchema,
		},
		[],
		true,
	),
	commandTool(
		"Outline",
		"列文件符号大纲；至少传 path/paths 其一。大文件请用 depth（层级）或 kind（类别过滤）控制输出。可省略 projectId（按激活工作区只读，不建隐式工程）。",
		{
			...readOnlyProjectProps,
			path: nonemptySchema,
			paths: listSchema,
			depth: positiveSchema,
			kind: listSchema,
		},
		[],
		true,
	),
	commandTool(
		"FindSymbol",
		"按名称定位符号；工作区外结果只读。可省略 projectId（按激活工作区只读，不建隐式工程）。",
		{
			...readOnlyProjectProps,
			name: nonemptySchema,
			kind: textSchema,
			glob: nonemptySchema,
			exact: booleanSchema,
			limit: positiveSchema,
			scope: scopeSchema,
		},
		["name"],
		true,
	),
	commandTool(
		"References",
		"查找符号声明与跨文件引用（按 import-bound / code-lexical / dispatch-key 置信度分层）；可用 includeTests=false、path、glob 过滤测试与无关目录。可省略 projectId（按激活工作区只读，不建隐式工程）。",
		{
			...readOnlyProjectProps,
			name: nonemptySchema,
			path: nonemptySchema,
			glob: nonemptySchema,
			includeTests: booleanSchema,
			limit: { ...positiveSchema, maximum: 500 },
			budgetMs: { ...positiveSchema, maximum: 30000 },
			maxPerFile: { ...positiveSchema, maximum: 50 },
			scope: scopeSchema,
		},
		["name"],
		true,
	),
	commandTool(
		"Query",
		"在工作区或工程内组合只读查询（9原语 + q.help()）：q.files(glob?, {limit?, groupByDir?})、q.search(pattern, {glob?, maxBytes?, timeoutMs?, withMeta?})、q.read(target)、q.outline(path)、q.symbols(opts)、q.refs(name, opts)、q.graph(glob? | {glob?, includeExternal?})（含 files()/depsOf()/rdepsOf()/edges()/summary()，直接 return 可序列化）、q.history(opts)/q.diff(target)（需 projectId）。code 必填且为可 await 的多行 JS 函数体，return JSON 值。可省略 projectId（直接按工作区只读执行，不建隐式工程）。",
		{
			...readOnlyProjectProps,
			code: nonemptySchema,
			timeoutMs: { ...positiveSchema, maximum: 30000 },
			scope: scopeSchema,
		},
		["code"],
		true,
	),
	commandTool(
		"Bash",
		"在可信可写工程中运行非交互 Bash，用于构建、测试和诊断。workdir 是起点，不是沙箱；脚本可写盘或联网，不生成 Forge 回滚快照。",
		{
			...projectProp,
			script: nonemptySchema,
			workdir: nonemptySchema,
			timeoutMs: { ...positiveSchema, maximum: 110000 },
			maxBytes: { ...positiveSchema, maximum: 1024 * 1024 },
		},
		["projectId", "script"],
	),
	commandTool(
		"Trace",
		"JS 前端 / Electron 工程链路地图（不做 Java 等其他语言方法级调用链）；target为ipc:/api:/global:/page:/file:。可省略 projectId（按激活工作区只读，不建隐式工程）。",
		{
			...readOnlyProjectProps,
			target: nonemptySchema,
			scope: scopeSchema,
			glob: nonemptySchema,
			traceMode: enumSchema("registry-assisted", "static"),
		},
		["target"],
		true,
	),
	commandTool(
		"EditCode",
		"支持单文件edits数组、单步平铺与跨文件files原子事务（全文件预检与语法校验通过才同批次落盘，任一失败零写入）；支持path=file#symbol+target（或edits项内{symbol,target,content}）符号窗口局部替换；range=body保留前注释；歧义用ResolveEdit。",
		{
			...writeProps,
			...syntaxProps,
			path: nonemptySchema,
			edits: { type: "array", minItems: 1, items: stepSchema },
			files: { type: "array", minItems: 1, maxItems: 200, items: fileEditEntrySchema },
			...stepFields,
			mode: enumSchema("atomic", "bestEffort"),
			expectedHash: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
			drift: naturalSchema,
		},
		["projectId", "reason"],
	),
	commandTool(
		"ResolveEdit",
		"选择歧义票据；pick如2、1,3、all或2:1;5:3。",
		{
			ticketId: nonemptySchema,
			pick: referenceSchema,
		},
		["ticketId", "pick"],
	),
	commandTool(
		"CreateFile",
		"创建文件；覆盖须overwrite=true，旧内容存快照。",
		{
			...writeProps,
			...syntaxProps,
			path: nonemptySchema,
			content: textSchema,
			overwrite: booleanSchema,
		},
		["projectId", "path", "content", "reason"],
	),
	commandTool(
		"RemoveFile",
		"删除文件并保留快照，可回退；须传 path 或 paths。",
		{
			...writeProps,
			path: nonemptySchema,
			paths: listSchema,
		},
		["projectId", "reason"],
	),
	commandTool(
		"MoveFile",
		"移动或重命名文件；目标须不存在。",
		{
			...writeProps,
			from: nonemptySchema,
			to: nonemptySchema,
		},
		["projectId", "from", "to", "reason"],
	),
	commandTool(
		"MoveCode",
		"剪切代码块；from支持:M-N/#符号；to默认同文件；after/before定位。",
		relocationProps,
		["projectId", "from", "reason"],
	),
	commandTool(
		"CopyCode",
		"复制代码块；from支持:M-N/#符号；to默认同文件；after/before定位。",
		relocationProps,
		["projectId", "from", "reason"],
	),
	commandTool(
		"Rollback",
		"回退批次或节点（batch 与 toNode 二选一）；dryRun预演，force覆盖冲突并保留快照。",
		{
			...projectProp,
			batch: referenceSchema,
			toNode: referenceSchema,
			path: nonemptySchema,
			reason: nonemptySchema,
			dryRun: booleanSchema,
			force: booleanSchema,
		},
		["projectId"],
	),
	commandTool(
		"SearchHistory",
		"搜索改动历史；byMaid按署名过滤。",
		{
			...projectProp,
			file: nonemptySchema,
			keyword: nonemptySchema,
			content: nonemptySchema,
			byMaid: nonemptySchema,
			todo: referenceSchema,
			op: enumSchema("create", "edit", "delete", "move", "rollback", "external"),
			batch: referenceSchema,
			since: nonemptySchema,
			until: nonemptySchema,
			limit: positiveSchema,
		},
		[],
		true,
	),
	commandTool(
		"GetNodeDiff",
		"查看节点或批次diff（node 与 batch 二选一）。",
		{
			...projectProp,
			node: referenceSchema,
			batch: referenceSchema,
			maxLines: positiveSchema,
		},
		["projectId"],
		true,
	),
	commandTool(
		"EvalSymbol",
		"执行可信工程代码，非沙箱，可写盘联网；JS/Python函数或Rust已有测试。须提供symbol或path#symbol；args（标量数组或JSON数组字符串）与setup互斥，kwargs为JSON对象字符串（仅Python）；testPick为Rust测试消歧。",
		{
			...projectProp,
			path: nonemptySchema,
			symbol: nonemptySchema,
			pick: positiveSchema,
			line: positiveSchema,
			args: { anyOf: [nonemptySchema, { type: "array", items: evalScalarSchema }] },
			kwargs: nonemptySchema,
			setup: textSchema,
			timeoutMs: { ...positiveSchema, maximum: 110000 },
			package: nonemptySchema,
			features: listSchema,
			target: nonemptySchema,
			testPick: positiveSchema,
		},
		["projectId", "path"],
	),
];

const TOOL_BY_NAME = new Map<string, McpToolDef>(
	LOCAL_TOOLS.map((tool) => [tool.name, tool]),
);

const LEGACY_TOOL_HINTS: Readonly<Record<string, string>> = {
	pf_local_ensure_workspace: "请改用 pf_ensure_workspace({ path })",
	pf_local_health: "请改用 pf_health({})",
	pf_local_workspaces: "请改用 pf_list_workspaces 或 pf_manage_workspaces",
	pf_local_projects:
		"请改用独立工具：pf_list_projects / pf_create_project / pf_search_projects / pf_get_project / pf_update_todos / pf_submit_report / pf_delete_projects / pf_restore_projects / pf_purge_projects",
	pf_local_inspect:
		"请改用独立工具：pf_read_code / pf_outline / pf_find_symbol / pf_references / pf_trace / pf_query",
	pf_local_edit:
		"请改用独立工具：pf_edit_code / pf_resolve_edit / pf_create_file / pf_remove_file / pf_move_file / pf_move_code / pf_copy_code",
	pf_local_history:
		"请改用独立工具：pf_search_history / pf_get_node_diff / pf_rollback",
	pf_local_run: "请改用独立工具：pf_eval_symbol / pf_bash",
};

const FIELD_DEPENDENCIES: Readonly<Record<string, Record<string, string[]>>> = {
	pf_update_todos: { title: ["seq"], note: ["seq"] },
	pf_read_code: { symbol: ["path"] },
	pf_search_history: { todo: ["projectId"] },
};

const STEP_LOCATOR_FIELDS = [
	"target",
	"start",
	"symbol",
	"lines",
	"after",
	"before",
];
const TOP_LEVEL_STEP_KEYS = Object.keys(stepFields).filter(
	(key) => key !== "drift",
);

function hasOwnArg(args: Record<string, unknown>, key: string): boolean {
	return Object.hasOwn(args, key) && args[key] !== undefined;
}

function hasAnyArg(args: Record<string, unknown>, fields: string[]): boolean {
	return fields.some((field) => hasOwnArg(args, field));
}

function asObject(value: unknown, field = "arguments"): Record<string, unknown> {
	if (value === undefined) return {};
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error(`${field} 必须为普通对象`);
	}
	return value as Record<string, unknown>;
}

function asRequiredString(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`${field} 必须为非空字符串`);
	}
	return value.trim();
}

function validateCommandToolArgs(
	tool: McpToolDef,
	args: Record<string, unknown>,
): void {
	const schema = tool.inputSchema as {
		properties?: Record<string, unknown>;
		required?: string[];
	};
	const allowedKeys = new Set(Object.keys(schema.properties ?? {}));
	for (const key of Object.keys(args)) {
		if (!allowedKeys.has(key)) {
			throw new Error(
				`Invalid arguments for ${tool.name}: unknown field "${key}" (allowed: ${[...allowedKeys].join(", ")})`,
			);
		}
	}
	for (const req of schema.required ?? []) {
		if (!hasOwnArg(args, req)) {
			throw new Error(
				`Invalid arguments for ${tool.name}: missing required field "${req}"`,
			);
		}
		if (
			typeof args[req] === "string" &&
			(args[req] as string).trim().length === 0
		) {
			throw new Error(
				`Invalid arguments for ${tool.name}: "${req}" must be a non-empty string`,
			);
		}
	}

	const deps = FIELD_DEPENDENCIES[tool.name];
	if (deps) {
		for (const [field, reqFields] of Object.entries(deps)) {
			if (hasOwnArg(args, field)) {
				const missing = reqFields.filter((req) => !hasOwnArg(args, req));
				if (missing.length > 0) {
					throw new Error(
						`Invalid arguments for ${tool.name}: /${field} requires ${missing.join(", ")}`,
					);
				}
			}
		}
	}

	// 与上游 `VCPChat/mcpbridge/tools.cjs` 保持一致的自定义语义校验
	switch (tool.name) {
		case "pf_search_projects":
			if (typeof args.workspace === "string" && /^all$/i.test(args.workspace)) {
				throw new Error(
					'Invalid arguments for pf_search_projects: /workspace must NOT be "all"',
				);
			}
			break;
		case "pf_update_todos": {
			const hasAction =
				hasAnyArg(args, [
					"add",
					"done",
					"doing",
					"pending",
					"blocked",
					"remove",
				]) ||
				(hasOwnArg(args, "seq") && hasAnyArg(args, ["title", "note"]));
			if (!hasAction) {
				throw new Error(
					"Invalid arguments for pf_update_todos: must specify add/done/doing/pending/blocked/remove or seq with title/note",
				);
			}
			break;
		}
		case "pf_read_code":
			if (!hasAnyArg(args, ["path", "paths", "glob"])) {
				throw new Error(
					"Invalid arguments for pf_read_code: must specify path, paths, or glob",
				);
			}
			break;
		case "pf_outline":
			if (!hasAnyArg(args, ["path", "paths"])) {
				throw new Error(
					"Invalid arguments for pf_outline: must specify path or paths",
				);
			}
			break;
		case "pf_remove_file":
			if (!hasAnyArg(args, ["path", "paths"])) {
				throw new Error(
					"Invalid arguments for pf_remove_file: must specify path or paths",
				);
			}
			break;
		case "pf_rollback": {
			const count = ["batch", "toNode"].filter((field) =>
				hasOwnArg(args, field),
			).length;
			if (count !== 1) {
				throw new Error(
					"Invalid arguments for pf_rollback: must specify exactly one of batch or toNode",
				);
			}
			break;
		}
		case "pf_get_node_diff": {
			const count = ["node", "batch"].filter((field) =>
				hasOwnArg(args, field),
			).length;
			if (count !== 1) {
				throw new Error(
					"Invalid arguments for pf_get_node_diff: must specify exactly one of node or batch",
				);
			}
			break;
		}
		case "pf_purge_projects":
			if (args.confirm !== true) {
				throw new Error(
					"Invalid arguments for pf_purge_projects: confirm must be true",
				);
			}
			break;
		case "pf_eval_symbol": {
			const hasSymbol =
				hasOwnArg(args, "symbol") ||
				(typeof args.path === "string" && /#.+/.test(args.path));
			if (!hasSymbol) {
				throw new Error(
					"Invalid arguments for pf_eval_symbol: must specify symbol or path#symbol",
				);
			}
			if (hasOwnArg(args, "args") && hasOwnArg(args, "setup")) {
				throw new Error(
					"Invalid arguments for pf_eval_symbol: args and setup are mutually exclusive",
				);
			}
			if (typeof args.args === "string") {
				let parsed: unknown = null;
				try {
					parsed = JSON.parse(args.args);
				} catch {
					parsed = null;
				}
				if (!Array.isArray(parsed)) {
					throw new Error(
						"Invalid arguments for pf_eval_symbol: /args JSON string must encode an array",
					);
				}
			}
			if (hasOwnArg(args, "kwargs")) {
				let parsed: unknown = null;
				if (typeof args.kwargs === "string") {
					try {
						parsed = JSON.parse(args.kwargs);
					} catch {
						parsed = null;
					}
				}
				if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
					throw new Error(
						"Invalid arguments for pf_eval_symbol: /kwargs must be a JSON object string",
					);
				}
			}
			break;
		}
		case "pf_edit_code": {
			if (Array.isArray(args.files)) {
				const forbidden = [
					"path",
					"edits",
					"expectedHash",
					...TOP_LEVEL_STEP_KEYS,
				].filter((key) => hasOwnArg(args, key));
				if (forbidden.length > 0) {
					throw new Error(
						`Invalid arguments for pf_edit_code: cannot mix files array with top-level single-file fields (${forbidden.join(", ")})`,
					);
				}
				if (hasOwnArg(args, "mode") && args.mode !== "atomic") {
					throw new Error(
						'Invalid arguments for pf_edit_code: multi-file files batch requires mode="atomic"',
					);
				}
				args.files.forEach((rawEntry, fileIdx) => {
					if (
						!rawEntry ||
						typeof rawEntry !== "object" ||
						Array.isArray(rawEntry)
					) {
						throw new Error(
							`Invalid arguments for pf_edit_code: /files/${fileIdx} must be an object`,
						);
					}
					const entry = rawEntry as Record<string, unknown>;
					if (Array.isArray(entry.edits)) {
						const rawMixed = TOP_LEVEL_STEP_KEYS.filter((key) =>
							hasOwnArg(entry, key),
						);
						const mixed =
							rawMixed.length === 1 && rawMixed[0] === "symbol" ? [] : rawMixed;
						if (mixed.length > 0) {
							throw new Error(
								`Invalid arguments for pf_edit_code: /files/${fileIdx} cannot mix edits array with step fields (${mixed.join(", ")})`,
							);
						}
						entry.edits.forEach((item, idx) => {
							if (
								!item ||
								typeof item !== "object" ||
								Array.isArray(item) ||
								!hasAnyArg(item as Record<string, unknown>, STEP_LOCATOR_FIELDS)
							) {
								throw new Error(
									`Invalid arguments for pf_edit_code: /files/${fileIdx}/edits/${idx} must specify one of ${STEP_LOCATOR_FIELDS.join(", ")}`,
								);
							}
						});
						return;
					}
					const entryHasSymbol =
						typeof entry.path === "string" && /#.+/.test(entry.path);
					const entryHasStep =
						hasAnyArg(entry, STEP_LOCATOR_FIELDS) ||
						(entryHasSymbol &&
							(hasOwnArg(entry, "content") || entry.op === "delete"));
					if (!entryHasStep) {
						throw new Error(
							`Invalid arguments for pf_edit_code: /files/${fileIdx} must specify edits or a valid single-step locator`,
						);
					}
				});
				break;
			}
			if (typeof args.path !== "string" || !args.path.trim()) {
				throw new Error(
					"Invalid arguments for pf_edit_code: must specify path (single file) or files (multi-file atomic batch)",
				);
			}
			if (Array.isArray(args.edits)) {
				const rawMixed = TOP_LEVEL_STEP_KEYS.filter((key) =>
					hasOwnArg(args, key),
				);
				const mixed =
					rawMixed.length === 1 && rawMixed[0] === "symbol" ? [] : rawMixed;
				if (mixed.length > 0) {
					throw new Error(
						`Invalid arguments for pf_edit_code: cannot mix edits array with top-level step fields (${mixed.join(", ")})`,
					);
				}
				args.edits.forEach((item, idx) => {
					if (
						!item ||
						typeof item !== "object" ||
						Array.isArray(item) ||
						!hasAnyArg(item as Record<string, unknown>, STEP_LOCATOR_FIELDS)
					) {
						throw new Error(
							`Invalid arguments for pf_edit_code: /edits/${idx} must specify one of ${STEP_LOCATOR_FIELDS.join(", ")}`,
						);
					}
				});
				break;
			}
			const hasPathSymbol =
				typeof args.path === "string" && /#.+/.test(args.path);
			const hasTopStep =
				hasAnyArg(args, STEP_LOCATOR_FIELDS) ||
				(hasPathSymbol && (hasOwnArg(args, "content") || args.op === "delete"));
			if (!hasTopStep) {
				throw new Error(
					"Invalid arguments for pf_edit_code: must specify edits or a valid single-step locator",
				);
			}
			break;
		}
		default:
			break;
	}
}

function resolveTransportTimeoutMs(
	command: ProjectForgeCommand,
	args: Record<string, unknown>,
): number | undefined {
	const raw = args.timeoutMs;
	if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) {
		return Math.min(180_000, Math.max(5_000, raw + 10_000));
	}
	if (command === "Bash" || command === "EvalSymbol") {
		return 120_000;
	}
	return undefined;
}

function formatToolResult(result: unknown): {
	content: Array<{ type: "text"; text: string }>;
} {
	const maybeContent = (
		result as { content?: Array<{ type?: string; text?: string }> } | null
	)?.content;
	if (Array.isArray(maybeContent)) {
		const texts = maybeContent
			.filter(
				(item): item is { type: "text"; text: string } =>
					item?.type === "text" && typeof item.text === "string",
			)
			.map((item) => ({ type: "text" as const, text: item.text }));
		if (texts.length > 0) return { content: texts };
	}
	return {
		content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
	};
}

function normalizePathForCompare(rawPath: string): string {
	const resolved = path.resolve(rawPath).replace(/[\\/]+$/, "");
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function sanitizeWorkspaceAlias(raw: string): string {
	const cleaned = raw.trim().replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "");
	return (cleaned || "workspace").slice(0, 64);
}

interface WorkspaceRecord {
	id: string;
	alias: string;
	path: string;
	enabled?: boolean;
	active?: boolean;
}

function unwrapDetails(raw: unknown): Record<string, unknown> | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	if (
		obj.details &&
		typeof obj.details === "object" &&
		!Array.isArray(obj.details)
	) {
		return obj.details as Record<string, unknown>;
	}
	return obj;
}

function extractWorkspaces(raw: unknown): WorkspaceRecord[] {
	const obj = raw as { workspaces?: unknown; details?: { workspaces?: unknown } } | null;
	const list = Array.isArray(obj?.workspaces)
		? obj.workspaces
		: Array.isArray(obj?.details?.workspaces)
			? obj.details.workspaces
			: [];
	return list.filter(
		(w): w is WorkspaceRecord =>
			typeof w === "object" &&
			w !== null &&
			typeof (w as { id?: unknown }).id === "string" &&
			typeof (w as { path?: unknown }).path === "string",
	);
}

function extractProjects(raw: unknown): Array<Record<string, unknown>> {
	const obj = raw as {
		projects?: unknown;
		data?: unknown;
		details?: { projects?: unknown; data?: unknown };
	} | null;
	const list = Array.isArray(obj?.projects)
		? obj.projects
		: Array.isArray(obj?.details?.projects)
			? obj.details.projects
			: Array.isArray(obj?.data)
				? obj.data
				: Array.isArray(obj?.details?.data)
					? obj.details.data
					: [];
	return list.filter(
		(p): p is Record<string, unknown> => typeof p === "object" && p !== null,
	);
}

function extractCreatedProject(raw: unknown): Record<string, unknown> | null {
	const obj = raw as {
		project?: unknown;
		details?: { project?: unknown };
	} | null;
	const candidate = obj?.project ?? obj?.details?.project ?? unwrapDetails(raw);
	if (
		candidate &&
		typeof candidate === "object" &&
		!Array.isArray(candidate) &&
		extractProjectId(candidate as Record<string, unknown>)
	) {
		return candidate as Record<string, unknown>;
	}
	return null;
}

async function alignWorkspaceByPath(
	rawPath: string,
	clientOptions: LocalProjectForgeClientOptions,
	options: { alias?: unknown; activate?: boolean } = {},
): Promise<{ workspace: WorkspaceRecord; createdWorkspace: boolean }> {
	const resolvedPath = path.resolve(rawPath);
	const targetNorm = normalizePathForCompare(resolvedPath);

	const wsListRes = await invokeLocalProjectForge(
		"ListWorkspaces",
		{},
		clientOptions,
	);
	const existingList = extractWorkspaces(wsListRes);
	let matched = existingList.find(
		(w) => normalizePathForCompare(w.path) === targetNorm,
	);
	let createdWorkspace = false;

	if (!matched) {
		const alias =
			typeof options.alias === "string" && options.alias.trim()
				? sanitizeWorkspaceAlias(options.alias)
				: sanitizeWorkspaceAlias(path.basename(resolvedPath));
		const upsertRes = (await invokeLocalProjectForge(
			"UpsertWorkspace",
			{
				alias,
				path: resolvedPath,
				enabled: true,
				setActive: options.activate !== false,
			},
			clientOptions,
		)) as { workspace?: WorkspaceRecord };
		matched = upsertRes.workspace ?? {
			id: "",
			alias,
			path: resolvedPath,
			enabled: true,
			active: options.activate !== false,
		};
		createdWorkspace = true;
	} else if (options.activate !== false && !matched.active) {
		await invokeLocalProjectForge(
			"SetActiveWorkspace",
			{ id: matched.id },
			clientOptions,
		);
		matched = { ...matched, active: true };
	}

	return { workspace: matched, createdWorkspace };
}

async function ensureLocalWorkspace(
	args: Record<string, unknown>,
	clientOptions: LocalProjectForgeClientOptions,
): Promise<Record<string, unknown>> {
	const rawPath = asRequiredString(args.path, "path");
	let { workspace: matched, createdWorkspace } = await alignWorkspaceByPath(
		rawPath,
		clientOptions,
		{ alias: args.alias, activate: true },
	);

	const projRes = await invokeLocalProjectForge(
		"ListProjects",
		{},
		clientOptions,
	);
	let projects = extractProjects(projRes).filter((p) => {
		const wsId = p.workspace_id ?? p.workspaceId;
		const deleted = p.deleted_at ?? p.deletedAt;
		return wsId === matched.id && !deleted;
	});

	let createdProject: Record<string, unknown> | null = null;
	const projectName =
		typeof args.projectName === "string" ? args.projectName.trim() : "";
	if (projectName && projects.length === 0 && matched.id) {
		const createRes = await invokeLocalProjectForge(
			"CreateProject",
			{ name: projectName, workspace: matched.id },
			clientOptions,
		);
		const created = extractCreatedProject(createRes);
		if (created) {
			createdProject = created;
			projects = [created];
		}
	}

	const firstProject = projects[0];
	const activeProjectId =
		typeof firstProject?.id === "string"
			? firstProject.id
			: typeof firstProject?.projectId === "string"
				? firstProject.projectId
				: null;

	return {
		workspace: matched,
		createdWorkspace,
		projects,
		activeProjectId,
		...(createdProject ? { createdProject } : {}),
	};
}

const READONLY_INSPECT_TOOLS = new Set([
	"pf_read_code",
	"pf_outline",
	"pf_find_symbol",
	"pf_references",
	"pf_query",
	"pf_trace",
]);

function extractProjectId(record: Record<string, unknown> | undefined): string | null {
	if (!record) return null;
	if (typeof record.id === "string" && record.id.trim()) return record.id.trim();
	if (typeof record.projectId === "string" && record.projectId.trim()) {
		return record.projectId.trim();
	}
	return null;
}

/**
 * 为只读分析工具解析工作区作用域：不再隐式调用 CreateProject 造空壳工程，
 * 也不触发无用的 ListProjects 往返。传了 projectId 原样透传；传了 workspacePath
 * 仅对齐工作区并透传 workspace；均未传时取当前激活工作区透传 workspace。
 */
async function resolveReadOnlyProjectArgs(
	args: Record<string, unknown>,
	clientOptions: LocalProjectForgeClientOptions,
): Promise<Record<string, unknown>> {
	const { workspacePath, ...rest } = args;
	if (typeof rest.projectId === "string" && rest.projectId.trim().length > 0) {
		return { ...rest, projectId: rest.projectId.trim() };
	}

	if (typeof workspacePath === "string" && workspacePath.trim().length > 0) {
		const { workspace } = await alignWorkspaceByPath(
			workspacePath.trim(),
			clientOptions,
			{ activate: false },
		);
		if (workspace.id) {
			return { ...rest, workspace: workspace.id };
		}
		return { ...rest, workspacePath: workspacePath.trim() };
	}

	if (typeof rest.workspace === "string" && rest.workspace.trim().length > 0) {
		return { ...rest, workspace: rest.workspace.trim() };
	}

	const wsListRes = await invokeLocalProjectForge(
		"ListWorkspaces",
		{},
		clientOptions,
	);
	const allWorkspaces = extractWorkspaces(wsListRes);
	const enabledWorkspaces = allWorkspaces.filter((w) => w.enabled !== false);
	const activeWs =
		enabledWorkspaces.find((w) => w.active) ??
		(enabledWorkspaces.length === 1 ? enabledWorkspaces[0] : undefined);
	if (!activeWs) {
		throw new Error(
			"未指定 projectId 且当前无激活工作区：请先调用 pf_ensure_workspace({ path }) 或在参数中传入 workspace / workspacePath / projectId",
		);
	}
	return { ...rest, workspace: activeWs.id };
}

/** 分发单个本机 ProjectForge MCP 工具调用。 */
export async function callLocalProjectForgeMcpTool(
	name: string,
	rawArgs: unknown,
	clientOptions: LocalProjectForgeClientOptions = {},
): Promise<{
	isError?: boolean;
	content: Array<{ type: "text"; text: string }>;
}> {
	try {
		const tool = TOOL_BY_NAME.get(name);
		if (!tool) {
			const migrationHint = LEGACY_TOOL_HINTS[name];
			if (migrationHint) {
				throw new Error(
					`工具 ${name} 已对齐上游 ProjectForge MCP 契约升级为独立强类型工具：${migrationHint}`,
				);
			}
			throw new Error(`未知工具: ${name}`);
		}
		const args = asObject(rawArgs);
		validateCommandToolArgs(tool, args);

		if (name === "pf_ensure_workspace") {
			const res = await ensureLocalWorkspace(args, clientOptions);
			return formatToolResult(res);
		}
		if (name === "pf_health") {
			const res = await probeLocalProjectForge(clientOptions);
			return formatToolResult(res);
		}
		if (name === "pf_manage_workspaces") {
			const action = asRequiredString(args.action, "action");
			if (action === "list") {
				return formatToolResult(
					await invokeLocalProjectForge("ListWorkspaces", {}, clientOptions),
				);
			}
			if (action === "upsert") {
				return formatToolResult(
					await invokeLocalProjectForge(
						"UpsertWorkspace",
						{
							...(args.id !== undefined ? { id: args.id } : {}),
							alias: asRequiredString(args.alias, "alias"),
							path: asRequiredString(args.path, "path"),
							...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
							...(args.setActive !== undefined
								? { setActive: args.setActive }
								: {}),
						},
						clientOptions,
					),
				);
			}
			if (action === "remove") {
				const ref =
					typeof args.id === "string" && args.id.trim()
						? args.id.trim()
						: asRequiredString(args.alias, "id/alias");
				return formatToolResult(
					await invokeLocalProjectForge(
						"RemoveWorkspace",
						{ id: ref },
						clientOptions,
					),
				);
			}
			if (action === "set_active") {
				const ref =
					typeof args.id === "string" && args.id.trim()
						? args.id.trim()
						: asRequiredString(args.alias, "id/alias");
				return formatToolResult(
					await invokeLocalProjectForge(
						"SetActiveWorkspace",
						{ id: ref },
						clientOptions,
					),
				);
			}
			throw new Error(`pf_manage_workspaces 不支持 action="${action}"`);
		}

		if (tool.command) {
			const forwardArgs = READONLY_INSPECT_TOOLS.has(name)
				? await resolveReadOnlyProjectArgs(args, clientOptions)
				: args;
			const timeoutMs = resolveTransportTimeoutMs(tool.command, forwardArgs);
			return formatToolResult(
				await invokeLocalProjectForge(tool.command, forwardArgs, {
					...clientOptions,
					...(timeoutMs !== undefined ? { timeoutMs } : {}),
				}),
			);
		}
		throw new Error(`工具 ${name} 未绑定执行命令`);
	} catch (error) {
		return {
			isError: true,
			content: [
				{
					type: "text",
					text: error instanceof Error ? error.message : String(error),
				},
			],
		};
	}
}

export interface JsonRpcRequest {
	jsonrpc?: string;
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
}

/** 处理单条 MCP JSON-RPC 2.0 请求；notification 返回 null。 */
export async function handleLocalProjectForgeMcpRequest(
	req: JsonRpcRequest,
	clientOptions: LocalProjectForgeClientOptions = {},
): Promise<Record<string, unknown> | null> {
	const id = req.id;
	if (req.method === "notifications/initialized" || id === undefined) {
		return null;
	}
	if (req.method === "initialize") {
		return {
			jsonrpc: "2.0",
			id,
			result: {
				protocolVersion: PROTOCOL_VERSION,
				capabilities: { tools: {}, prompts: {}, resources: {} },
				serverInfo: SERVER_INFO,
				instructions: LOCAL_MCP_INSTRUCTIONS,
			},
		};
	}
	if (req.method === "ping") {
		return { jsonrpc: "2.0", id, result: {} };
	}
	if (req.method === "tools/list") {
		return {
			jsonrpc: "2.0",
			id,
			result: {
				tools: LOCAL_TOOLS.map(
					({ name, description, inputSchema, annotations }) => ({
						name,
						description,
						inputSchema,
						annotations,
					}),
				),
			},
		};
	}
	if (req.method === "tools/call") {
		const params = asObject(req.params, "params");
		const toolName = asRequiredString(params.name, "params.name");
		const result = await callLocalProjectForgeMcpTool(
			toolName,
			params.arguments,
			clientOptions,
		);
		return { jsonrpc: "2.0", id, result };
	}
	if (req.method === "prompts/list") {
		return {
			jsonrpc: "2.0",
			id,
			result: {
				prompts: [
					{
						name: PROJECTFORGE_PROMPT_NAME,
						description: "ProjectForge 工程调查、批量编辑与验证工作流",
					},
				],
			},
		};
	}
	if (req.method === "prompts/get") {
		const params = asObject(req.params, "params");
		const name = asRequiredString(params.name, "params.name");
		if (name !== PROJECTFORGE_PROMPT_NAME) {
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
	if (req.method === "resources/list") {
		return {
			jsonrpc: "2.0",
			id,
			result: {
				resources: [
					{
						uri: PROJECTFORGE_PROMPT_URI,
						name: "ProjectForge development instructions",
						mimeType: "text/markdown",
					},
				],
			},
		};
	}
	if (req.method === "resources/templates/list") {
		return {
			jsonrpc: "2.0",
			id,
			result: { resourceTemplates: [] },
		};
	}
	if (req.method === "resources/read") {
		const params = asObject(req.params, "params");
		const uri = asRequiredString(params.uri, "params.uri");
		if (uri !== PROJECTFORGE_PROMPT_URI) {
			return {
				jsonrpc: "2.0",
				id,
				error: { code: -32602, message: `Unknown resource: ${uri}` },
			};
		}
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
	return {
		jsonrpc: "2.0",
		id,
		error: {
			code: -32601,
			message: `Method not found: ${req.method}`,
		},
	};
}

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
