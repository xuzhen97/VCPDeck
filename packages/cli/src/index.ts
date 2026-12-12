/**
 * VCPDeck CLI 入口。
 *
 * 当前能力：多环境配置、Client 列表查询、Job 查询/执行/取消与失败现场、文件只读浏览与写操作/传输、FRP 查询与映射增删、Storage 查询、Terminal 生命周期与 PTY 直连、Release 双平台上传及 Server/Client 自更新终态验收。
 */
import { VERSION } from "@vcpdeck/shared";
import { runEnvCommand } from "./env-command.js";
import { runFilesCommand } from "./files-command.js";
import { runJobsCommand } from "./jobs-command.js";
import { runFrpCommand } from "./frp-command.js";
import { runClientsCommand } from "./clients-command.js";
import { runReleaseCommand } from "./release-command.js";
import { runTailnetCommand } from "./tailnet-command.js";

/** CLI 运行时依赖，测试可注入输出。 */
export interface CliContext {
	log?: (message: string) => void;
	error?: (message: string) => void;
}

/** 执行 CLI 命令并返回进程退出码。 */
export async function run(
	argv: string[],
	context: CliContext = {},
): Promise<number> {
	const log = context.log ?? console.log;
	const error = context.error ?? console.error;
	const [command, subcommand, ...rest] = argv;
	try {
		if (command === "version" || command === "--version" || command === "-v") {
			log(VERSION);
			return 0;
		}
		if (command === "env") {
			await runEnvCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "frp") {
			await runFrpCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "storage") {
			// 懒加载：命令模块按需解析，保持启动轻量
			const { runStorageCommand } = await import("./storage-command.js");
			await runStorageCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "terminal") {
			// 懒加载：attach 数据面依赖 socket.io，按需解析保持启动轻量
			const { runTerminalCommand } = await import("./terminal-command.js");
			await runTerminalCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "completions") {
			// 懒加载：补全生成只在显式调用时解析
			const { runCompletionsCommand } = await import(
				"./completions-command.js"
			);
			await runCompletionsCommand(subcommand, { log });
			return 0;
		}
		if (command === "files") {
			await runFilesCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "jobs") {
			await runJobsCommand(subcommand, rest, { log, error });
			return 0;
		}
		if (command === "clients") {
			await runClientsCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "self") {
			const { runSelfCommand } = await import("./self-command.js");
			await runSelfCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "tailnet") {
			// 懒加载：明文密钥只从 stdin 读取，命令模块按需解析
			await runTailnetCommand(subcommand, rest, { log, error });
			return 0;
		}
		if (command === "features") {
			// 懒加载：验证执行依赖 Job 轮询
			const { runFeaturesCommand } = await import("./features-command.js");
			await runFeaturesCommand(subcommand, rest, { log, error });
			return 0;
		}
		if (command === "tasks") {
			const { runTasksCommand } = await import("./tasks-command.js");
			await runTasksCommand(subcommand, rest, { log, error });
			return 0;
		}
		if (command === "agents") {
			const { runAgentsCommand } = await import("./agents-command.js");
			await runAgentsCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "mcp") {
			// 懒加载：按需加载 stdio 桥接与运维命令
			const { runMcpCommand } = await import("./mcp-command.js");
			await runMcpCommand(subcommand, rest, { log, error });
			return 0;
		}
		if (command === "proxies") {
			const { runProxiesCommand } = await import("./proxies-command.js");
			await runProxiesCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "pf" || command === "projectforge") {
			const { runProjectForgeCommand } = await import("./projectforge-command.js");
			await runProjectForgeCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "vcp" || command === "vcp-bridge") {
			const { runVcpBridgeCommand } = await import("./vcp-bridge-command.js");
			await runVcpBridgeCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "event" || command === "events") {
			const { runEventBusCommand } = await import("./event-bus-command.js");
			await runEventBusCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "notify" || command === "notification") {
			const { runNotifyCommand } = await import("./notify-command.js");
			await runNotifyCommand(subcommand, rest, { log });
			return 0;
		}
		if (command === "release") {
			await runReleaseCommand(subcommand, rest, { log });
			return 0;
		}
		if (
			!command ||
			command === "help" ||
			command === "--help" ||
			command === "-h"
		) {
			log(helpText());
			return 0;
		}
		throw new Error(`未知命令: ${command}\n\n${helpText()}`);
	} catch (cause) {
		error(`[vcpdeck] ${messageOf(cause)}`);
		return 1;
	}
}

/** CLI 总帮助。 */
export function helpText(): string {
	return [
		"vcpdeck",
		"  vcpdeck --version",
		"",
		"环境配置:",
		"  vcpdeck env list",
		"  vcpdeck env show <name>",
		"  vcpdeck env current [--env=<name>]",
		"  vcpdeck env check [--env=<name>]",
		"  vcpdeck env add <name> --server=<url> --token-env=<VAR>",
		"  兼容密码: ... --auth=password --username=<name> --password-env=<VAR>",
		"  vcpdeck env remove <name>",
		"  vcpdeck env use <name> --global|--local",
		"",
		"Clients:",
		"  vcpdeck clients list [--env=<name>] [--json]",
		"  vcpdeck clients launchers [--offline] [--attention] [--env=<name>] [--json]",
		"  vcpdeck self [bind <client>|unbind] [--env=<name>] [--json]  # 识别/绑定当前工作机（各命令 <client> 均可用 self/@local）",
		"",
		"Tailnet（ADR-0062）:",
		"  vcpdeck tailnet keys import --name=<name> --key-stdin [--reuse=unknown|single|reusable] [--expires-at=<ISO>] [--env=<name>] [--json]",
		"  vcpdeck tailnet keys list [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck tailnet keys delete <id> [--env=<name>] [--json]",
		"  vcpdeck tailnet status <client-name-or-id> [--env=<name>] [--json]",
		"  vcpdeck tailnet inspect <client-name-or-id> [--wait] [--env=<name>] [--json]",
		"  vcpdeck tailnet ensure <client-name-or-id> --key-id=<id> [--install-if-missing] [--allow-uncertain-reuse] [--wait] [--env=<name>] [--json]",
		"  密钥只从受限文件重定向的 stdin 读取；删除仅清理本地记录，不撤销 Provider 密钥",
		"",
		"Features:",
		"  vcpdeck features list [--client=<name|id>] [--scope=generic|machine] [--status=<status>] [--include-retired] [--env=<name>] [--json]",
		"  vcpdeck features get <slug|id> [--client=<name|id>] [--env=<name>] [--json]",
		"  vcpdeck features add --client=<name|id> --slug=<slug> --name=<name> --summary=<text> --scope=<generic|machine>",
		"      (--invoke-command=<cmd> | --invoke-url=<url>) (--verify-command=<cmd> | --verify-url=<url>)",
		"      [--inputs-file=<json>] [--output=<text>] [--notes-file=<path>] [--timeout=<seconds>] [--skip-verify] [--json]",
		"  vcpdeck features verify <slug|id> [--client=<name|id>] [--env=<name>] [--json]",
		"  vcpdeck features update <slug|id> [--client=<name|id>] [字段...] [--status=draft|retired] [--env=<name>] [--json]",
		"  验证由 CLI 执行（command 型走 exec Job，http 型直连）；active 只能由成功验证产生",
		"",
		"Tasks / Agents（A2A v1.0）:",
		"  vcpdeck tasks send --agent=<id> --intent=<text> --message=<text> [--accept=<a,b>] [--env=<name>] [--json]",
		"  vcpdeck tasks get <taskId> [--env=<name>] [--json]",
		"  vcpdeck tasks list [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck tasks cancel <taskId> [--env=<name>] [--json]",
		"  vcpdeck tasks answer <taskId> --request=<id> --option=<id> [--message=<text>] [--json]",
		"  vcpdeck tasks events <taskId> [--since=<seq>] [--limit=<n>] [--json]",
		"  vcpdeck agents list [--env=<name>] [--json]",
		"  vcpdeck agents create --client=<name|id> --agent=<slug> --command=<cmd> [--arg=<v>]... [--workspace-root=<dir>]...",
		"      [--name=<显示名>] [--adapter=acp|cli] [--cwd=<dir>] [--skill=<s>]... [--disabled] [--env=<name>] [--json]",
		"",
		"Jobs:",
		"  vcpdeck jobs list [--client=<name|id>] [--status=<status>] [--page=<n>] [--env=<name>] [--json]",
		"  vcpdeck jobs get <jobId> [--env=<name>] [--json]",
		"  vcpdeck jobs logs <jobId> [--since=<seq>] [--limit=<n>] [--level=<info|warn|error>] [--env=<name>] [--json]",
		"  vcpdeck jobs run <client> [--cwd=<dir>] [--timeout=<seconds>] [--wait] [--wait-timeout=<seconds>] [--env=<name>] [--json] -- <command...>",
		"  复杂命令建议作为 -- 后的单一参数；--json 仅在 stdout 输出 JSON，状态提示走 stderr",
		"  vcpdeck jobs cancel <jobId> [--env=<name>] [--json]",
		"",
		"Files:",
		"  vcpdeck files roots <client> [--env=<name>] [--json]",
		"  vcpdeck files list <client> <path> [--root=<dir>] [--env=<name>] [--json]",
		"  vcpdeck files stat <client> <path> [--root=<dir>] [--env=<name>] [--json]",
		"  vcpdeck files read <client> <path> [--root=<dir>] [--max-bytes=<n>] [--env=<name>] [--json]",
		"  vcpdeck files read-range <client> <path> [--root=<dir>] [--offset=<n>] [--length=<n>] [--from-end] [--env=<name>] [--json]",
		"  vcpdeck files write <client> <path> [--root=<dir>] [--input=<file>] [--env=<name>] [--json]",
		"  vcpdeck files mkdir <client> <path> [--root=<dir>] [--env=<name>] [--json]",
		"  vcpdeck files delete <client> <path> [--root=<dir>] [--recursive] [--env=<name>] [--json]",
		"  vcpdeck files move <client> <source> <destination> [--root=<dir>] [--overwrite] [--env=<name>] [--json]",
		"  vcpdeck files download <client> <remotePath> <localPath> [--root=<dir>] [--timeout=<seconds>] [--env=<name>] [--json]",
		"  vcpdeck files upload <client> <localPath> <remotePath> [--root=<dir>] [--overwrite] [--timeout=<seconds>] [--env=<name>] [--json]",
		"  vcpdeck files share <client> <path> [--root=<dir>] [--base-url=<url>] [--timeout=<seconds>] [--env=<name>] [--json]",
		"  vcpdeck files share --file-id=<fileId> [--base-url=<url>] [--env=<name>] [--json]",
		"",
		"FRP:",
		"  vcpdeck frp instances [--page=<n>] [--env=<name>] [--json]",
		"  vcpdeck frp mappings [--client=<name|id>] [--page=<n>] [--env=<name>] [--json]",
		"  vcpdeck frp mapping create <client> --local-port=<port> [--type=tcp|http|https] [--domain=<domain>] [--name=<name>] [--instance=<id>] [--timeout=<seconds>] [--env=<name>] [--json]",
		"  vcpdeck frp mapping delete <mappingId> [--timeout=<seconds>] [--env=<name>] [--json]",
		"",
		"Storage:",
		"  vcpdeck storage status [--env=<name>] [--json]",
		"",
		"MCP 网关（ADR-0068）:",
		"  vcpdeck mcp stdio [--profile=<slug>] [--env=<name>] [--server=<url> --token=<token>]",
		"  vcpdeck mcp catalog|search|describe|call [--profile=<slug>] [--env=<name>] [--json]",
		"  vcpdeck mcp upstreams list|add|update|delete|sync|tools [--env=<name>] [--json]",
		"  vcpdeck mcp profiles list|create|update|delete|preview [--env=<name>] [--json]",
		"  vcpdeck mcp audit [--profile=<slug>] [--upstream=<slug>] [--status=ok|error|denied] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"",
		"出站代理（ADR-0074）:",
		"  vcpdeck proxies list|get|add|update|delete|test [--env=<name>] [--json]",
		"  vcpdeck proxies url <slug|id> [--env=<name>]",
		"  vcpdeck proxies env <slug|id> [--shell=bash|powershell|json] [--env=<name>]",
		"",
		"ProjectForge 分布式 V 工程（ADR-0076）:",
		"  vcpdeck pf clients [--env=<name>] [--json]",
		"  vcpdeck pf workspaces list|add|remove <client> [...] [--env=<name>] [--json]",
		"  vcpdeck pf projects [--client=<name|id>] [--status=active|review|accepted] [--q=<kw>] [--env=<name>] [--json]",
		"  vcpdeck pf invoke <client> <command> [--params=<json> | --params-file=<path>] [--timeout=<ms>] [--env=<name>] [--json]",
		"",
		"VCP 记忆与 OneRing（ADR-0077）:",
		"  vcpdeck vcp config get|set [--env=<name>] [--json]",
		"  vcpdeck vcp probe [--env=<name>] [--json]",
		"  vcpdeck vcp agents list|create|delete [...] [--env=<name>] [--json]",
		"  vcpdeck vcp memory <query> [--agent=<name>] [--diaries=<a,b>] [--k=<n>] [--associate] [--env=<name>] [--json]",
		"  vcpdeck vcp diary <agentName> (--content=<text> --tags=<a,b> | --update --target=<old> --replace=<new>) [--env=<name>] [--json]",
		"  vcpdeck vcp onering read|sync <agentName> [...] [--env=<name>] [--json]",
		"",
		"领域事件总线（ADR-0080）:",
		"  vcpdeck event emit <type> [--domain=<d>] [--source=<src>] [--severity=info|warn|critical] [--subject=<s>] [--payload=<json>] [--env=<name>] [--json]",
		"  vcpdeck event list [--domain=<d>] [--type=<t>] [--severity=<sev>] [--page=<n>] [--env=<name>] [--json]",
		"  vcpdeck event sub list|get|create|update|enable|disable|delete [...] [--env=<name>] [--json]",
		"  vcpdeck event deliveries [--event-id=<id>] [--sub-id=<id>] [--status=<st>] [--env=<name>] [--json]",
		"  vcpdeck event pull <queue> [--limit=<n>] [--lease=<sec>] [--consumer=<name>] [--env=<name>] [--json]",
		"  vcpdeck event ack|nack|replay <deliveryId> [...] [--env=<name>] [--json]",
		"",
		"消息通知（ADR-0081）:",
		"  vcpdeck notify send --body=<text> [--title=<text>] [--channel=<slug|id>] [--level=info|warn|error|urgent] [--tags=a,b] [--click=<url>] [--markdown] [--env=<name>] [--json]",
		"  vcpdeck notify channel list|get|add|update|delete|test [...] [--env=<name>] [--json]",
		"  vcpdeck notify logs [--channel=<slug|id>] [--status=sent|failed] [--source=<src>] [--env=<name>] [--json]",
		"",
		"Terminal:",
		"  vcpdeck terminal new <client> [--shell=<id>] [--cols=<n>] [--rows=<n>] [--env=<name>] [--json]",
		"  vcpdeck terminal shells <client> [--env=<name>] [--json]",
		"  vcpdeck terminal list <client> [--status=<status>] [--env=<name>] [--json]",
		"  vcpdeck terminal close <client> <sessionId> [--env=<name>] [--json]  # 写操作需确认",
		"  vcpdeck terminal attach <client> <sessionId> [--env=<name>]  # 本地终端直连远端 PTY；Ctrl+Q 退出",
		"",
		"Release:",
		"  vcpdeck release list [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck release status <version> [--env=<name>] [--json]",
		"  vcpdeck release wait <version> [--env=<name>] [--timeout=<seconds>]",
		"  vcpdeck release signing-status [--env=<name>] [--json]",
		"  vcpdeck release seed-musl-pty [<dir>] [--env=<name>] [--json]",
		"  vcpdeck release upload <universal.zip | win-x64.zip linux-x64.zip> [--scope=all|server-only] [--notes=<text> | --notes-file=<path>] [--env=<name>] [--wait] [--timeout=<seconds>]",
		"  兼容直连: 添加 --server=<url> [--username=<name> --password=<value>]",
		"",
		"Shell 补全:",
		"  vcpdeck completions bash        # 输出 Bash 补全脚本（Git Bash，追加到 ~/.bashrc）",
		"  vcpdeck completions powershell  # 输出 PowerShell 补全脚本（追加到 $PROFILE）",
		"  环境增删后请重新生成以刷新 --env= 候选",
	].join("\n");
}

function messageOf(cause: unknown): string {
	if (!(cause instanceof Error)) return "未知错误";
	const code =
		"code" in cause && typeof cause.code === "string" ? cause.code : undefined;
	return `${cause.message}${code ? ` (${code})` : ""}`;
}

void run(process.argv.slice(2)).then((exitCode) => {
	process.exitCode = exitCode;
});
