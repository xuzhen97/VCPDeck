import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { validateProjectForgeLocalToken } from "@vcpdeck/shared";
import {
	probeLocalProjectForge,
	resolveLocalAuthToken,
} from "./projectforge-local-client.js";

export const PROJECTFORGE_LOCAL_SKILL_MD = `---
name: projectforge-local
description: 本机直连 ProjectForge（V 工程）施工指南（适用于 agy、dsh 等任意本地宿主，与上游 VCPChat ProjectForge MCP 契约对齐）。当使用 pf_* MCP 工具或 vcpdeck pf invoke --local 进行代码定位（pf_outline/pf_find_symbol/pf_references/pf_query/pf_trace）、切片读取（pf_read_code）、原子编辑（pf_edit_code/pf_resolve_edit）、节点回退（pf_get_node_diff/pf_rollback）、原位试跑（pf_eval_symbol）及工程 Todo/验收报告管理时阅读。
---

# 本机 ProjectForge（V 工程）施工规范

本机已通过 \`vcpdeck-client\` 在 \`127.0.0.1:28765\` 提供直连 ProjectForge 服务，经 \`vcpdeck pf mcp\`（独立强类型 \`pf_*\` 工具，与上游 VCPChat \`mcpbridge\` 契约一致）调用，**不经 Server 中转、断网可用**。

参数使用顶层 JSON 传入 \`pf_*\` 工具，无需 \`command\`/\`params\` 包装。**调用入口以当前宿主为准**：
- **直挂 MCP 宿主**（工具已在顶层列表暴露，如 VCPChat / 关闭按需加载的宿主）：直接调用 \`pf_*\` 或 \`mcp__<server>__pf_*\`；
- **延迟 / 按需加载宿主**：工具被隐藏或标记为 Lazy 时，**禁止硬调直调工具名**，必须走宿主代理入口——例如 **agy** 读 schema 后走 \`call_mcp_tool({ ServerName: "vcpdeck-pf-local", ToolName: "pf_*", Arguments: {...} })\`，**DSH** 开启 \`on-demand MCP tools\` 时走 \`mcp_execute_tool\`（实际工具名形如 \`mcp__vcpdeck-pf-local__pf_*\`，切勿使用旧名 \`pf_local_*\`）。

## 1. 对齐工作区与工程（开局第一步）

**必须显式传入目标仓库绝对路径 \`path\`** 调用 \`pf_ensure_workspace\`（MCP 子进程 \`cwd\` 通常是宿主状态目录而非项目根，切勿省略 \`path\`）：

\`\`\`json
{ "path": "D:\\\\VCPHub\\\\VCPDeck" }
\`\`\`

返回 \`{ workspace, createdWorkspace, projects, activeProjectId }\`（对齐后当前会话即可省略 \`workspacePath\`）：
- **仅梳理逻辑（只读调查，不打算建工程）**：无需手动创建工程，直接调用 \`pf_outline\` / \`pf_find_symbol\` / \`pf_references\` / \`pf_query\` / \`pf_read_code\` / \`pf_trace\` 即可（省略 \`projectId\` 时直接基于当前激活工作区只读执行，**不会**自动创建空壳工程）；
- **准备正式施工**：若 \`activeProjectId\` 为 \`null\`（或需要立新项目），显式调用 \`pf_create_project\`（所有写操作及 \`q.history\`/\`q.diff\` 均要求显式 \`projectId\`）：
  \`\`\`json
  { "name": "需求简述", "workspace": "<workspace.alias>", "todos": ["步骤1", "步骤2"] }
  \`\`\`

## 2. 先骨架后高效读取（禁止百行碎切）

- \`pf_outline({ projectId?, workspace?, path, depth?, kind? })\`：查看单文件符号大纲与行号；大文件请传 \`depth: 1\` 或 \`kind: ["class", "method"]\` 控制输出体积；
- \`pf_find_symbol({ projectId?, workspace?, name, kind?, glob?, exact?, limit?, scope? })\`：跨仓按 AST 定义名搜符号；
- \`pf_references({ projectId?, workspace?, name, path?, glob?, includeTests?, limit?, maxPerFile?, scope? })\`：查跨文件声明与引用分层；排噪请传 \`includeTests: false\` 或用 \`path\`/\`glob\` 缩小范围；
- \`pf_read_code({ projectId?, workspace?, path?, paths?, lines?, symbol?, find?, range?, context? })\`：单批最多支持 20 文件 / 30 MB。**高效读取纪律**：
  - **≤ 600 行或需通读的核心文件**：直接传 \`path\`（**不传 \`lines\`**）一次读完，**严禁拆成 80–150 行连续翻页浪费轮次**；
  - **> 600 行大文件**：先用 \`pf_outline\` 看骨架，再用 \`path#symbol\` 或 \`300–500\` 行大段读取；
  - **多个相关小/中文件**：用 \`paths: ["a.js", "b.js#fn", "c.js:1-400"]\` 一次打包读取，不要分多轮单点；
- \`pf_trace({ projectId?, workspace?, target, scope?, glob? })\`：**仅面向 JS 前端 / Electron 工程**（\`ipc:\` / \`api:\` / \`global:\` / \`page:\` / \`file:\`），不做 Java 等其他语言的方法级调用链。

## 3. 组合只读查询与架构视图（\`pf_query\`）

\`pf_query({ projectId?, workspace?, workspacePath?, code, timeoutMs?, scope? })\` 的 \`code\` 是**可 \`await\` 的多行 JS 函数体**（不是自然语言搜索），显式 \`return\` 可 JSON 序列化的值。内置 9 原语 + \`q.help()\`：\`q.files\`（支持 \`{ limit, groupByDir }\`） / \`q.search\`（支持 \`{ glob, maxBytes, timeoutMs, withMeta }\`） / \`q.read\` / \`q.outline\` / \`q.symbols\` / \`q.refs\` / \`q.graph\`（支持 \`{ glob, includeExternal }\`，含 \`files()/depsOf()/rdepsOf()/edges()/summary()\`） / \`q.history\` / \`q.diff\`。

计算包/目录级依赖矩阵示例：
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

## 4. 原子编辑、消歧与回退

- \`pf_edit_code({ projectId, path?, reason, edits?, files?, symbol?, target?, replace?, content?, expect?, drift?, revertOnSyntaxError? })\`：支持单文件 \`edits\` 数组、跨文件 \`files\` 原子事务、符号窗口局部替换、首尾 \`...\` 锚定与 \`expect\`+\`drift\` 防漂移；
- 多候选歧义时核对候选行号后调用 \`pf_resolve_edit({ ticketId, pick })\`；
- 回退与审计用 \`pf_search_history\`、\`pf_get_node_diff({ projectId, node?|batch? })\`、\`pf_rollback({ projectId, batch?|toNode?, dryRun?, force? })\`。

## 5. 试跑、Todo 与验收

- 单函数/单测试跑优先 \`pf_eval_symbol({ projectId, path: "file#symbol", args?, kwargs?, setup? })\`；完整构建/单测用 \`pf_bash({ projectId, script, workdir?, timeoutMs? })\`；
- 更新待办调用 \`pf_update_todos({ projectId, add?, done?, doing?, pending?, blocked?, remove?, seq?, title?, note? })\`（如 \`{ projectId, done: [1, 2] }\`）；
- 全部验证通过后调用 \`pf_submit_report({ projectId, conclusion, issues?, status? })\` 提交验收报告。
`;

export const PROJECTFORGE_LOCAL_RULE_MD = `# 本机 ProjectForge（V 工程）主动使用准则

当环境里挂载了 \`vcpdeck-pf-local\` MCP（独立强类型 \`pf_*\` 工具，与上游 VCPChat 契约对齐）时，遇到以下场景**主动优先使用 V 工程**，而不是退回整文件读取与手工盲改：
- 多文件重构、跨文件符号引用/架构依赖调查（\`pf_find_symbol\` / \`pf_references\` / \`pf_query\` / \`pf_trace\`）；
- 需要按 AST 符号边界精确读写、保留每步快照账本与节点级 \`pf_get_node_diff\` / \`pf_rollback\`；
- 用户明确要求使用「V 工程」或 \`ProjectForge\`。

## 施工流程
0. **遵循宿主调用方式**：直挂 MCP 宿主可直接调用 \`pf_*\`；延迟/按需加载宿主（如 agy 的 Lazy 工具走 \`call_mcp_tool\`、DSH 开启 \`on-demand MCP tools\` 时走 \`mcp_execute_tool\`）须走宿主代理入口，勿硬调被隐藏的直调工具名。
1. **对齐工作区**：先调用 \`pf_ensure_workspace({ path: "<目标仓库绝对路径>" })\`（必须显式传 \`path\`，不要依赖 MCP 进程 \`cwd\`），获取 \`workspace\` 与 \`activeProjectId\`；对齐后后续调用可省略 \`workspacePath\`。
2. **按需立项**：仅梳理代码逻辑时无需立项，6 个只读工具（\`pf_outline\` / \`pf_find_symbol\` / \`pf_references\` / \`pf_query\` / \`pf_read_code\` / \`pf_trace\`）均支持省略 \`projectId\`（直接按工作区只读执行，不产生空壳工程）；准备动手改代码时再通过 \`pf_create_project\` 显式立项。
3. **先骨架后高效读取（禁止百行碎切）**：先用 \`pf_outline\`（大文件加 \`depth\`/\`kind\`）、\`pf_find_symbol\`、\`pf_references\`（可加 \`includeTests: false\`）或 \`pf_query\` 定位；随后对 **≤ 600 行或需通读的核心文件直接一次读完**（\`pf_read_code({ path })\` 不传 \`lines\`，或直接 \`read_file\`），**严禁把 100–600 行文件拆成多个 80–150 行切片多轮串行翻页**；仅 **> 600 行大文件**按 \`path#symbol\` 或 \`300–500\` 行大段读取，多文件优先用 \`pf_read_code({ paths: [...] })\` 一次打包。\`pf_trace\` 仅用于 JS/Electron 链路地图。
4. **原子编辑与回退**：用 \`pf_edit_code\`（\`edits\` / \`files\` / \`symbol\` + \`expect\`/\`drift\`）修改，歧义用 \`pf_resolve_edit\`；改偏用 \`pf_get_node_diff\` / \`pf_rollback\` 回退。
5. **试跑与验收**：单函数/单测优先 \`pf_eval_symbol\`，全量构建测试用 \`pf_bash\`；完成后 \`pf_update_todos\` 并 \`pf_submit_report\`。

详细参数规范见技能 \`projectforge-local\`（\`~/.agents/skills/projectforge-local/SKILL.md\`）或 MCP prompt \`projectforge_development\`。
`;

export interface ProjectForgeSetupOptions {
	homeDir?: string;
	platform?: NodeJS.Platform;
	processEnv?: NodeJS.ProcessEnv;
	cliEntryPath?: string;
	localToken?: string;
	skipAgy?: boolean;
	skipHealth?: boolean;
	dryRun?: boolean;
	connectClient?: () => Promise<VcpDeckClient>;
	probeHealth?: typeof probeLocalProjectForge;
	persistWindowsUserEnv?: (token: string) => void;
}

export interface ProjectForgeSetupResult {
	platform: NodeJS.Platform;
	tokenSource: "flag" | "server" | "env_or_cache";
	cliEntryPath: string;
	mcpConfigPath: string | null;
	skillPath: string;
	rulePath: string | null;
	posixEnvFile: string | null;
	windowsUserEnvUpdated: boolean;
	healthCheck: { ok: boolean; detail: string };
	dryRun: boolean;
}

async function atomicWriteText(
	targetPath: string,
	content: string,
	mode?: number,
): Promise<void> {
	await mkdir(dirname(targetPath), { recursive: true });
	const tmp = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
	await writeFile(tmp, content, { encoding: "utf8", ...(mode ? { mode } : {}) });
	if (mode) {
		try {
			await chmod(tmp, mode);
		} catch {
			// Windows 忽略 POSIX chmod
		}
	}
	await rename(tmp, targetPath);
}

/** 解析本机 `vcpdeck.cjs` 入口路径（优先 `~/.vcpdeck/bin/vcpdeck.cjs`）。 */
export function resolveCliEntryPath(
	home: string = homedir(),
	explicit?: string,
	argv1: string | undefined = process.argv[1],
	platform: NodeJS.Platform = process.platform,
): string {
	const p = platform === "win32" ? win32 : posix;
	if (explicit?.trim()) return p.resolve(explicit.trim());
	const globalBin = p.join(home, ".vcpdeck", "bin", "vcpdeck.cjs");
	if (existsSync(globalBin)) return globalBin;
	if (argv1?.trim()) return p.resolve(argv1.trim());
	return globalBin;
}

function defaultWindowsEnvSetter(token: string): void {
	execFileSync(
		"powershell.exe",
		[
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			"[Environment]::SetEnvironmentVariable('VCPDECK_PF_LOCAL_TOKEN', $env:__VCP_PF_TOK, 'User')",
		],
		{
			env: { ...process.env, __VCP_PF_TOK: token },
			windowsHide: true,
			stdio: "pipe",
		},
	);
}

/**
 * 跨平台一键配置本机 ProjectForge 直连环境（Windows / Linux / macOS）：
 * 1. 自动从 Server 获取（或使用传入的）集群统一 Token；
 * 2. 合并写入 `agy` 的 `~/.gemini/config/mcp_config.json`（`vcpdeck-pf-local`）；
 * 3. 写入通用 Skill `~/.agents/skills/projectforge-local/SKILL.md`（兼容 agy/dsh）与 `agy` 全局 Rule；
 * 4. 持久化环境变量（Windows 用户变量 / POSIX `~/.vcpdeck/pf-local.env`）并探测 `127.0.0.1:28765/health`。
 */
export async function runProjectForgeLocalSetup(
	options: ProjectForgeSetupOptions = {},
): Promise<ProjectForgeSetupResult> {
	const home = options.homeDir ?? homedir();
	const platform = options.platform ?? process.platform;
	const env = options.processEnv ?? process.env;
	const dryRun = Boolean(options.dryRun);
	const cliEntryPath = resolveCliEntryPath(
		home,
		options.cliEntryPath,
		process.argv[1],
		platform,
	);

	// 1. 获取集群统一 Token
	let token: string | null = null;
	let tokenSource: "flag" | "server" | "env_or_cache" = "env_or_cache";
	if (options.localToken?.trim()) {
		token = validateProjectForgeLocalToken(options.localToken.trim());
		tokenSource = "flag";
	} else {
		const cached = resolveLocalAuthToken(undefined, env, home);
		if (options.connectClient) {
			try {
				const sdk = await options.connectClient();
				const info = await sdk.projectforge.getLocalAuth({ reveal: true });
				if (info.token) {
					token = validateProjectForgeLocalToken(info.token);
					tokenSource = "server";
				}
			} catch (err) {
				if (!cached) {
					throw new Error(
						`无法从 Server 获取集群统一 Token，且本机无可用缓存：${err instanceof Error ? err.message : String(err)}（可用 --local-token=<tok> 离线配置）`,
					);
				}
			}
		}
		if (!token && cached) {
			token = validateProjectForgeLocalToken(cached);
			tokenSource = "env_or_cache";
		}
	}
	if (!token) {
		throw new Error(
			"未获取到集群统一 Token：请先配置 CLI 环境（vcpdeck env add）或传入 --local-token=<tok>",
		);
	}

	// 2. 目标路径（POSIX 与 Windows 统一基于 homedir）
	const skillPath = join(
		home,
		".agents",
		"skills",
		"projectforge-local",
		"SKILL.md",
	);
	const mcpConfigPath = options.skipAgy
		? null
		: join(home, ".gemini", "config", "mcp_config.json");
	const rulePath = options.skipAgy
		? null
		: join(home, ".gemini", "config", "rules", "projectforge-local.md");
	const posixEnvFile =
		platform === "win32" ? null : join(home, ".vcpdeck", "pf-local.env");

	let windowsUserEnvUpdated = false;
	if (!dryRun) {
		await atomicWriteText(skillPath, PROJECTFORGE_LOCAL_SKILL_MD);

		if (rulePath) {
			await atomicWriteText(rulePath, PROJECTFORGE_LOCAL_RULE_MD);
		}

		if (mcpConfigPath) {
			let existing: Record<string, unknown> = {};
			try {
				const raw = await readFile(mcpConfigPath, "utf8");
				const parsed = JSON.parse(raw) as unknown;
				if (
					typeof parsed === "object" &&
					parsed !== null &&
					!Array.isArray(parsed)
				) {
					existing = parsed as Record<string, unknown>;
				}
			} catch {
				// 文件不存在时新建
			}
			const prevServers =
				typeof existing.mcpServers === "object" &&
				existing.mcpServers !== null &&
				!Array.isArray(existing.mcpServers)
					? (existing.mcpServers as Record<string, unknown>)
					: {};
			const nextConfig = {
				...existing,
				mcpServers: {
					...prevServers,
					"vcpdeck-pf-local": {
						command: "node",
						args: [cliEntryPath, "pf", "mcp"],
						env: {
							VCPDECK_PF_LOCAL_TOKEN: token,
						},
					},
				},
			};
			await atomicWriteText(
				mcpConfigPath,
				`${JSON.stringify(nextConfig, null, 2)}\n`,
				0o600,
			);
		}

		if (platform === "win32") {
			try {
				const setter = options.persistWindowsUserEnv ?? defaultWindowsEnvSetter;
				setter(token);
				windowsUserEnvUpdated = true;
			} catch {
				windowsUserEnvUpdated = false;
			}
		} else if (posixEnvFile) {
			const safeQuoted = `'${token.replace(/'/g, "'\\''")}'`;
			await atomicWriteText(
				posixEnvFile,
				`# VCPDeck ProjectForge 本机直连凭证（由 vcpdeck pf setup 生成）\nexport VCPDECK_PF_LOCAL_TOKEN=${safeQuoted}\n`,
				0o600,
			);
		}
	}

	// 3. 探测本机 Client 连通性（非致命）
	let healthCheck: { ok: boolean; detail: string } = {
		ok: false,
		detail: "已跳过连通性探测",
	};
	if (!options.skipHealth) {
		try {
			const probe = options.probeHealth ?? probeLocalProjectForge;
			const res = await probe({
				token,
				processEnv: env,
				homeDir: home,
			});
			healthCheck = {
				ok: Boolean(res.ok),
				detail: `127.0.0.1:${String(res.port ?? 28765)} 就绪`,
			};
		} catch (error) {
			healthCheck = {
				ok: false,
				detail: `本机 Client 暂未就绪：${error instanceof Error ? error.message : String(error)}`,
			};
		}
	}

	return {
		platform,
		tokenSource,
		cliEntryPath,
		mcpConfigPath,
		skillPath,
		rulePath,
		posixEnvFile,
		windowsUserEnvUpdated,
		healthCheck,
		dryRun,
	};
}
