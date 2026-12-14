import { readFile } from "node:fs/promises";
import type { ProjectForgeCommand } from "@vcpdeck/shared";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { parseCommandArgs, stringOption } from "./arguments.js";
import { createAuthenticatedClient } from "./authenticated-client.js";
import { resolveClientId } from "./client-resolver.js";
import type { ConfigPaths } from "./config.js";
import { resolveEnvironment } from "./environment.js";
import {
	invokeLocalProjectForge,
	probeLocalProjectForge,
} from "./projectforge-local-client.js";
import { runLocalProjectForgeMcpServer } from "./projectforge-local-mcp.js";
import { runProjectForgeLocalSetup } from "./projectforge-setup.js";
import { formatTable } from "./table.js";

export interface ProjectForgeCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
}

function hasHelp(argv: string[]): boolean {
	return argv.includes("--help") || argv.includes("-h");
}

function pfUsage(): string {
	return [
		"ProjectForge（分布式 V 工程，ADR-0076）:",
		"  vcpdeck pf clients [--env=<name>] [--json]",
		"  vcpdeck pf workspaces list <client> [--env=<name>] [--json]",
		"  vcpdeck pf workspaces add <client> --alias=<alias> --path=<dir> [--active] [--disabled] [--env=<name>] [--json]",
		"  vcpdeck pf workspaces remove <client> <id-or-alias> [--env=<name>] [--json]",
		"  vcpdeck pf projects [--client=<name|id>] [--status=<active|review|accepted>] [--q=<keyword>] [--include-deleted] [--online-only] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck pf audits [--client=<name|id>] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck pf invoke <client|local> <command> [--params=<json> | --params-file=<path>] [--local] [--local-token=<tok>] [--timeout=<ms>] [--env=<name>] [--json]",
		"  vcpdeck pf local-token [set <token> | rotate | health] [--reveal] [--local-token=<tok>] [--env=<name>] [--json]",
		"  vcpdeck pf mcp [--local-token=<tok>] [--local-url=<url>]",
		"  vcpdeck pf setup [--env=<name>] [--local-token=<tok>] [--cli-path=<path>] [--skip-agy] [--skip-health] [--dry-run] [--json]",
	].join("\n");
}

async function connectClient(
	options: Record<string, string | true>,
	context: ProjectForgeCommandContext,
): Promise<VcpDeckClient> {
	const env = await resolveEnvironment({
		environment: stringOption(options, "env") ?? stringOption(options, "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	return createAuthenticatedClient(env);
}

export async function runProjectForgeCommand(
	subcommand: string | undefined,
	argv: string[],
	context: ProjectForgeCommandContext = {},
): Promise<void> {
	const log = context.log ?? console.log;
	if (!subcommand || subcommand === "--help" || subcommand === "-h" || hasHelp(argv)) {
		log(pfUsage());
		return;
	}
	if (subcommand === "clients") {
		await runClients(argv, context);
		return;
	}
	if (subcommand === "workspaces") {
		await runWorkspaces(argv, context);
		return;
	}
	if (subcommand === "projects") {
		await runProjects(argv, context);
		return;
	}
	if (subcommand === "audits") {
		await runAudits(argv, context);
		return;
	}
	if (subcommand === "invoke") {
		await runInvoke(argv, context);
		return;
	}
	if (subcommand === "local-token") {
		await runLocalToken(argv, context);
		return;
	}
	if (subcommand === "mcp") {
		const { options } = parseCommandArgs(argv, {
			value: ["local-token", "local-url"],
		});
		await runLocalProjectForgeMcpServer({
			token: stringOption(options, "local-token"),
			baseUrl: stringOption(options, "local-url"),
			processEnv: context.processEnv,
		});
		return;
	}
	if (subcommand === "setup") {
		await runSetup(argv, context);
		return;
	}
	throw new Error(pfUsage());
}

async function runClients(
	argv: string[],
	context: ProjectForgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const { options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["json"],
	});
	const client = await connectClient(options, context);
	const list = await client.projectforge.listClients();
	if (options.json) {
		log(JSON.stringify(list, null, 2));
		return;
	}
	if (list.length === 0) {
		log("暂无机器");
		return;
	}
	log(
		formatTable(
			list.map((item) => ({
				name: item.name,
				client_id: item.clientId,
				online: item.online ? "yes" : "no",
				pf_ready: item.projectforge?.available
					? "ready"
					: item.projectforge?.code ?? "unavailable",
				workspaces: String(item.projectforge?.workspaceCount ?? 0),
				projects: String(item.projectCount),
			})),
			["name", "client_id", "online", "pf_ready", "workspaces", "projects"],
		),
	);
}

async function runWorkspaces(
	argv: string[],
	context: ProjectForgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const [action, ...rest] = argv;
	if (!action) throw new Error(pfUsage());

	const { positionals, options } = parseCommandArgs(rest, {
		value: ["env", "environment", "alias", "path", "id"],
		boolean: ["json", "active", "disabled"],
	});
	const targetRef = positionals[0];
	if (!targetRef) throw new Error("缺少 <client> 参数");
	const client = await connectClient(options, context);
	const clientId = await resolveClientId(targetRef, client);

	if (action === "list") {
		const list = await client.projectforge.listWorkspaces(clientId);
		if (options.json) {
			log(JSON.stringify(list, null, 2));
			return;
		}
		if (list.length === 0) {
			log("该机器尚未配置 ProjectForge 工作区");
			return;
		}
		log(
			formatTable(
				list.map((ws) => ({
					id: ws.id,
					alias: ws.alias,
					active: ws.active ? "*" : "",
					enabled: ws.enabled ? "yes" : "no",
					path: ws.path,
				})),
				["id", "alias", "active", "enabled", "path"],
			),
		);
		return;
	}

	if (action === "add" || action === "upsert") {
		const alias = stringOption(options, "alias");
		const wsPath = stringOption(options, "path");
		if (!alias || !wsPath) {
			throw new Error("workspaces add 需要 --alias 和 --path");
		}
		const res = await client.projectforge.upsertWorkspace(clientId, {
			...(stringOption(options, "id") ? { id: stringOption(options, "id") } : {}),
			alias,
			path: wsPath,
			enabled: !options.disabled,
			...(options.active ? { setActive: true } : {}),
		});
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已更新工作区 ${res.workspace.alias} (${res.workspace.path})`);
		return;
	}

	if (action === "remove") {
		const ref =
			positionals[1] ?? stringOption(options, "id") ?? stringOption(options, "alias");
		if (!ref) throw new Error("workspaces remove 需要 <id-or-alias>");
		const res = await client.projectforge.removeWorkspace(clientId, ref);
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已移除工作区 ${res.removed}`);
		return;
	}

	throw new Error(pfUsage());
}

async function runProjects(
	argv: string[],
	context: ProjectForgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const { options } = parseCommandArgs(argv, {
		value: ["env", "environment", "client", "status", "q", "page", "page-size"],
		boolean: ["json", "include-deleted", "online-only"],
	});
	const client = await connectClient(options, context);
	const clientRef = stringOption(options, "client");
	const clientId = clientRef ? await resolveClientId(clientRef, client) : undefined;
	const pageOpt = stringOption(options, "page");
	const page = pageOpt
		? Math.max(1, Number.parseInt(pageOpt, 10) || 1)
		: 1;
	const pageSizeOpt = stringOption(options, "page-size");
	const pageSize = pageSizeOpt
		? Math.min(100, Math.max(1, Number.parseInt(pageSizeOpt, 10) || 20))
		: 20;

	const result = await client.projectforge.listProjects({
		clientId,
		status: stringOption(options, "status"),
		q: stringOption(options, "q"),
		includeDeleted: Boolean(options["include-deleted"]),
		onlineOnly: Boolean(options["online-only"]),
		page,
		pageSize,
	});
	if (options.json) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	if (result.data.length === 0) {
		log("暂无已投影的 V 工程");
		return;
	}
	log(
		formatTable(
			result.data.map((p) => ({
				client: p.clientName,
				online: p.clientOnline ? "yes" : "offline",
				project_id: p.projectId,
				name: p.name,
				workspace: p.workspaceAlias ?? "-",
				status: p.deletedAt ? "deleted" : p.status,
				todo: `${p.todoDone}/${p.todoTotal}`,
			})),
			["client", "online", "project_id", "name", "workspace", "status", "todo"],
		),
	);
}

async function runAudits(
	argv: string[],
	context: ProjectForgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const { options } = parseCommandArgs(argv, {
		value: ["env", "environment", "client", "page", "page-size"],
		boolean: ["json"],
	});
	const client = await connectClient(options, context);
	const clientRef = stringOption(options, "client");
	const clientId = clientRef ? await resolveClientId(clientRef, client) : undefined;
	const pageOpt = stringOption(options, "page");
	const pageSizeOpt = stringOption(options, "page-size");
	const res = await client.projectforge.listAudits({
		clientId,
		page: pageOpt
			? Math.max(1, Number.parseInt(pageOpt, 10) || 1)
			: 1,
		pageSize: pageSizeOpt
			? Math.min(100, Math.max(1, Number.parseInt(pageSizeOpt, 10) || 20))
			: 20,
	});
	if (options.json) {
		log(JSON.stringify(res, null, 2));
		return;
	}
	if (res.data.length === 0) {
		log("暂无 ProjectForge 审计记录");
		return;
	}
	log(
		formatTable(
			res.data.map((a) => ({
				time: a.createdAt,
				client: a.clientId,
				actor: a.actorName,
				command: a.command,
				project: a.projectId ?? "-",
				ok: a.ok ? "ok" : a.errorCode ?? "err",
				ms: String(a.durationMs),
			})),
			["time", "client", "actor", "command", "project", "ok", "ms"],
		),
	);
}

async function runInvoke(
	argv: string[],
	context: ProjectForgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const { positionals, options } = parseCommandArgs(argv, {
		value: [
			"env",
			"environment",
			"params",
			"params-file",
			"timeout",
			"local-token",
		],
		boolean: ["json", "local", "via-server"],
	});
	const forceLocal = Boolean(options.local);
	const forceServer = Boolean(options["via-server"]);
	if (forceLocal && forceServer) {
		throw new Error("--local 与 --via-server 不能同时使用");
	}
	const [firstArg, secondArg] = positionals;
	let clientRef: string | undefined;
	let command: string | undefined;
	if (forceLocal && positionals.length === 1) {
		clientRef = "local";
		command = firstArg;
	} else {
		clientRef = firstArg;
		command = secondArg;
	}
	if (!clientRef || !command) {
		throw new Error(
			"用法: vcpdeck pf invoke <client|local> <command> [--params=<json>] [--local]",
		);
	}
	let params: Record<string, unknown> = {};
	const rawParams = stringOption(options, "params");
	const paramsFile = stringOption(options, "params-file");
	if (rawParams && paramsFile) {
		throw new Error("--params 与 --params-file 不能同时使用");
	}
	if (rawParams) {
		params = JSON.parse(rawParams) as Record<string, unknown>;
	} else if (paramsFile) {
		params = JSON.parse(await readFile(paramsFile, "utf8")) as Record<string, unknown>;
	}
	const timeoutRaw = stringOption(options, "timeout");
	const timeoutMs = timeoutRaw ? Number.parseInt(timeoutRaw, 10) : undefined;
	const useLocal =
		forceLocal ||
		(!forceServer && (clientRef === "local" || clientRef === "self"));

	let result: unknown;
	if (useLocal) {
		result = await invokeLocalProjectForge(
			command as ProjectForgeCommand,
			params,
			{
				token: stringOption(options, "local-token"),
				timeoutMs,
				processEnv: context.processEnv,
			},
		);
	} else {
		const client = await connectClient(options, context);
		const clientId = await resolveClientId(clientRef, client);
		result = await client.projectforge.invoke(
			clientId,
			command as ProjectForgeCommand,
			params,
			{ ...(timeoutMs !== undefined ? { timeoutMs } : {}) },
		);
	}
	if (options.json) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	const maybeContent = (
		result as { content?: Array<{ type?: string; text?: string }> }
	)?.content;
	if (Array.isArray(maybeContent)) {
		for (const part of maybeContent) {
			if (part?.type === "text" && typeof part.text === "string") {
				log(part.text);
			}
		}
		return;
	}
	log(JSON.stringify(result, null, 2));
}

async function runLocalToken(
	argv: string[],
	context: ProjectForgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const [action, ...rest] = argv;
	if (action === "health") {
		const { options } = parseCommandArgs(rest, {
			value: ["local-token"],
			boolean: ["json"],
		});
		const health = await probeLocalProjectForge({
			token: stringOption(options, "local-token"),
			processEnv: context.processEnv,
		});
		log(JSON.stringify(health, null, 2));
		return;
	}

	const { positionals, options } = parseCommandArgs(
		action && action !== "set" && action !== "rotate" ? argv : rest,
		{
			value: ["env", "environment"],
			boolean: ["json", "reveal"],
		},
	);
	const client = await connectClient(options, context);
	if (action === "set") {
		const token = positionals[0];
		if (!token) throw new Error("用法: vcpdeck pf local-token set <token>");
		const res = await client.projectforge.setLocalAuth(token);
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(
			`已更新集群本机直连 Token（v${res.version}），已推送到 ${res.connectedSyncedClients ?? 0} 台在线机器`,
		);
		return;
	}
	if (action === "rotate") {
		const res = await client.projectforge.rotateLocalAuth();
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(
			`已轮换集群本机直连 Token（v${res.version}）：${res.token ?? res.tokenPreview}（已推送 ${res.connectedSyncedClients ?? 0} 台在线机器）`,
		);
		return;
	}

	const info = await client.projectforge.getLocalAuth({
		reveal: Boolean(options.reveal),
	});
	if (options.json) {
		log(JSON.stringify(info, null, 2));
		return;
	}
	log(`版本: v${info.version}`);
	log(`凭证: ${info.token ?? info.tokenPreview ?? "(未配置)"}`);
	log(`更新于: ${info.updatedAt ?? "-"} (${info.updatedBy ?? "-"})`);
}

async function runSetup(
	argv: string[],
	context: ProjectForgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const { options } = parseCommandArgs(argv, {
		value: ["env", "environment", "local-token", "cli-path"],
		boolean: ["skip-agy", "skip-health", "dry-run", "json"],
	});
	const res = await runProjectForgeLocalSetup({
		processEnv: context.processEnv,
		localToken: stringOption(options, "local-token"),
		cliEntryPath: stringOption(options, "cli-path"),
		skipAgy: Boolean(options["skip-agy"]),
		skipHealth: Boolean(options["skip-health"]),
		dryRun: Boolean(options["dry-run"]),
		connectClient: () => connectClient(options, context),
	});
	if (options.json) {
		log(JSON.stringify(res, null, 2));
		return;
	}
	log(
		res.dryRun
			? "以下为 dry-run 预览（未写入任何文件）："
			: "本机 ProjectForge 直连环境已一键配置完成：",
	);
	log(`  平台: ${res.platform} (Token 来源: ${res.tokenSource})`);
	log(`  CLI 入口: ${res.cliEntryPath}`);
	if (res.mcpConfigPath) log(`  agy MCP 配置: ${res.mcpConfigPath}`);
	log(`  通用 Skill (agy/dsh): ${res.skillPath}`);
	if (res.rulePath) log(`  agy 全局 Rule: ${res.rulePath}`);
	if (res.posixEnvFile) {
		log(`  Shell 环境文件: ${res.posixEnvFile}（如需在终端直用 --local，可 source 该文件）`);
	}
	if (res.windowsUserEnvUpdated) {
		log("  Windows 用户环境变量 VCPDECK_PF_LOCAL_TOKEN: 已更新");
	}
	log(`  本机通道探测: ${res.healthCheck.ok ? "通过" : "未就绪"} (${res.healthCheck.detail})`);
}
