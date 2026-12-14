import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, posix, resolve, win32 } from "node:path";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { validateProjectForgeLocalToken } from "@vcpdeck/shared";
import {
	probeLocalProjectForge,
	resolveLocalAuthToken,
} from "./projectforge-local-client.js";

export const PROJECTFORGE_LOCAL_SKILL_MD = `---
name: projectforge-local
description: 本机直连 ProjectForge（V 工程）施工指南（适用于 agy、dsh 等任意本地宿主）。当使用 pf_local_* MCP 工具或 vcpdeck pf invoke --local 进行代码定位（Outline/FindSymbol/References/Trace）、切片读取（ReadCode）、原子编辑（EditCode/ResolveEdit）、节点回退（GetNodeDiff/Rollback）、原位试跑（EvalSymbol）及工程 Todo/验收报告管理时阅读。
---

# 本机 ProjectForge（V 工程）施工规范

本机已通过 \`vcpdeck-client\` 在 \`127.0.0.1:28765\` 提供直连 ProjectForge 服务，经 \`vcpdeck pf mcp\`（\`pf_local_*\` 工具）调用，**不经 Server 中转、断网可用**。

## 1. 对齐宿主工作目录（开局第一步）

不同宿主获取工作目录的方式不同：
- **IDE 宿主（如 \`agy\`）**：显式把当前 Active Workspace 绝对路径传给 \`pf_local_ensure_workspace\`；
- **终端/CLI 宿主（如 \`dsh\`）**：若启动目录就是仓库根，可直接无参调用 \`pf_local_ensure_workspace({})\`（默认取 \`process.cwd()\`）。

返回 \`{ workspace, createdWorkspace, projects, activeProjectId }\`：
- 若 \`activeProjectId\` 为 \`null\`（首次在该目录建工程），调用 \`pf_local_projects(CreateProject, { name, workspaceId, todos })\` 创建。

## 2. 先骨架后切片（省 Token）

定位代码优先使用 \`pf_local_inspect\`：
1. \`Outline\`：查看单文件符号大纲与行号区间（\`{ projectId, path }\`）；
2. \`FindSymbol\`：跨仓按名称搜符号（\`{ projectId, query }\`）；
3. \`References\` / \`Trace\`：查跨文件引用或入口链路；
4. \`ReadCode\`：按行号或符号精确切片读取，**禁止无差别全文件读取**。

## 3. 原子编辑与消歧

- \`EditCode\`：支持 \`symbol\` 定位、\`expect\` + \`drift\` 防漂移、\`...\` 省略号块，每次尽量附带简洁 \`reason\`；
- 多候选歧义时核对 \`scope\` 与行号后调用 \`ResolveEdit\`；
- 需要撤回修改时，用 \`pf_local_history(GetNodeDiff / Rollback)\` 按节点回退。

## 4. 试跑、Todo 与验收

- 单函数/单测试跑优先 \`pf_local_run(EvalSymbol)\`；完整构建/单测用 \`pf_local_run(Bash)\`；
- 每完成一步调用 \`pf_local_projects(UpdateTodos)\`；全部验证通过后调用 \`SubmitReport\` 提交验收报告。
`;

export const PROJECTFORGE_LOCAL_RULE_MD = `# 本机 ProjectForge（V 工程）主动使用准则

当环境里挂载了 \`vcpdeck-pf-local\` MCP（\`pf_local_*\` 工具）时，遇到以下场景**主动优先使用 V 工程**，而不是退回整文件读取与手工盲改：
- 多文件重构、跨文件符号引用/调用链追踪（\`References\` / \`Trace\` / \`FindSymbol\`）；
- 需要按 AST 符号边界精确读写、保留每步快照账本与节点级 \`Diff\` / \`Rollback\`；
- 用户明确要求使用「V 工程」或 \`ProjectForge\`。

## 施工流程
1. **对齐工作区**：先调用 \`pf_local_ensure_workspace\`（\`agy\` 等 IDE 传入当前工作区绝对路径；\`dsh\` 等终端宿主可省略 \`path\` 默认取 \`cwd\`），获取 \`workspace.id\` 与 \`activeProjectId\`。
2. **立项**：若 \`activeProjectId\` 为空，用 \`pf_local_projects(CreateProject)\` 创建工程并拆解 \`todos\`。
3. **先骨架后切片**：先用 \`pf_local_inspect(Outline / FindSymbol / References / Trace)\` 定位符号与行号，再用 \`ReadCode\` 按行/符号切片读取。
4. **原子编辑与回退**：用 \`pf_local_edit(EditCode)\`（\`symbol\` + \`expect\`/\`drift\`）修改，歧义时用 \`ResolveEdit\`；改偏时用 \`pf_local_history(GetNodeDiff / Rollback)\` 回退。
5. **试跑与验收**：单函数/单测优先 \`pf_local_run(EvalSymbol)\`，全量构建测试用 \`Bash\`；完成后 \`UpdateTodos\` 并 \`SubmitReport\`。

详细参数规范见技能 \`projectforge-local\`（\`~/.agents/skills/projectforge-local/SKILL.md\`）。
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
