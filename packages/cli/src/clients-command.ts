import {
	selectLatestCatchUpTarget,
	type ClientInfo,
	type ClientLauncherInventoryEntry,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { createAuthenticatedClient } from "./authenticated-client.js";
import { parseCommandArgs, stringOption } from "./arguments.js";
import type { ConfigPaths } from "./config.js";
import {
	formatEnvironmentSummary,
	resolveEnvironment,
} from "./environment.js";
import { formatPrivilegeSummary } from "./privileged-capability.js";
import { formatTable } from "./table.js";

/** Clients 命令运行时依赖，测试可注入。 */
export interface ClientsCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
}

/** 执行 Clients 命令组（当前只读）。 */
export async function runClientsCommand(
	subcommand: string | undefined,
	argv: string[],
	context: ClientsCommandContext = {},
): Promise<void> {
	const helpRequested =
		subcommand === "--help" ||
		subcommand === "-h" ||
		((subcommand === "list" ||
			subcommand === "launchers" ||
			subcommand === "retire" ||
			subcommand === "restore" ||
			subcommand === "prune" ||
			subcommand === "purge" ||
			subcommand === undefined) &&
			hasHelp(argv));
	if (helpRequested) {
		(context.log ?? console.log)(clientsUsage());
		return;
	}
	if (subcommand === "list") {
		await runListClients(argv, context);
		return;
	}
	if (subcommand === "launchers") {
		await runListLaunchers(argv, context);
		return;
	}
	if (subcommand === "retire") {
		await runClientsRetire(argv, context);
		return;
	}
	if (subcommand === "restore") {
		await runClientsRestore(argv, context);
		return;
	}
	if (subcommand === "prune") {
		await runClientsPrune(argv, context);
		return;
	}
	if (subcommand === "purge") {
		await runClientsPurge(argv, context);
		return;
	}
	throw new Error(clientsUsage());
}

function hasHelp(argv: string[]): boolean {
	return argv.includes("--help") || argv.includes("-h");
}

function clientsUsage(): string {
	return [
		"Clients 命令:",
		"  vcpdeck clients list [--all | --offline | --retired] [--env=<name>] [--json]               # 在线/离线/已退役机器列表",
		"  vcpdeck clients launchers [--offline] [--attention] [--env=<name>] [--json]                # 全量节点 Launcher 版本盘点（含离线）",
		"  vcpdeck clients retire <client> [--dry-run] [--cleanup-resources] [--reason=<text>] [--yes] [--env=<name>] [--json]  # 退役指定离线机器（ADR-0070）",
		"  vcpdeck clients restore <client> [--env=<name>] [--json]                                   # 恢复已退役机器",
		"  vcpdeck clients prune --offline-days=<1-3650> [--dry-run] [--cleanup-resources] [--reason=<text>] [--yes] [--env=<name>] [--json]  # 批量清理长期离线机器",
		"  vcpdeck clients purge <client> [--yes] [--env=<name>] [--json]                             # 物理清除已退役且无历史关联的机器",
	].join("\n");
}

async function runListClients(
	argv: string[],
	context: ClientsCommandContext,
): Promise<void> {
	const { options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["json", "all", "offline", "retired"],
	});
	const environment = await resolveEnvironment({
		environment: exclusiveAlias(options, "env", "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	const log = context.log ?? console.log;
	const statusFlags = [
		options.all === true,
		options.offline === true,
		options.retired === true,
	].filter(Boolean).length;
	if (statusFlags > 1) throw new Error(clientsUsage());
	const status =
		options.retired === true
			? ("retired" as const)
			: options.offline === true
				? ("offline" as const)
				: options.all === true
					? ("all" as const)
					: undefined;
	if (options.json === true) {
		const client = await createAuthenticatedClient(environment);
		const clients = status
			? await client.clients.list({ status })
			: await client.clients.list();
		log(JSON.stringify(clients, null, 2));
		return;
	}
	log(formatEnvironmentSummary(environment));
	const client = await createAuthenticatedClient(environment);
	const clients = status
		? await client.clients.list({ status })
		: await client.clients.list();
	if (status) {
		log(
			`视图：${status === "all" ? "全部活跃（含离线）" : status === "offline" ? "仅离线" : "仅已退役"}`,
		);
	}
	log(formatClientsSummary(clients, await readCatchUpTargetVersion(client)));
}

async function runListLaunchers(
	argv: string[],
	context: ClientsCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["offline", "attention", "json"],
	});
	if (positionals.length > 0) throw new Error(clientsUsage());
	const environment = await resolveEnvironment({
		environment: exclusiveAlias(options, "env", "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	const config = await client.clientInstaller.getConfig();
	const allLaunchers = config.launchers ?? [];
	const targetLauncher = config.serverLauncherVersion ?? config.serverVersion;
	const needsAttention = (entry: ClientLauncherInventoryEntry): boolean =>
		entry.launcherVersion === null ||
		(Boolean(targetLauncher) && entry.launcherVersion !== targetLauncher);
	const filtered = allLaunchers
		.filter((entry) => {
			if (options.offline === true && entry.online) return false;
			if (options.attention === true && !needsAttention(entry)) return false;
			return true;
		})
		.sort((a, b) => {
			if (a.online !== b.online) return a.online ? -1 : 1;
			return a.name.localeCompare(b.name);
		});
	if (options.json === true) {
		log(
			JSON.stringify(
				{
					serverVersion: config.serverVersion,
					serverLauncherVersion: config.serverLauncherVersion ?? null,
					launchers: filtered,
				},
				null,
				2,
			),
		);
		return;
	}
	log(formatEnvironmentSummary(environment));
	log(
		formatLaunchersSummary(
			allLaunchers,
			filtered,
			config.serverVersion,
			config.serverLauncherVersion ?? null,
			needsAttention,
		),
	);
}

/** 把操作者注解压缩成单行网络摘要；保持 JSON 为完整事实来源。 */
function formatNetworkAnnotation(
	annotations: ClientInfo["annotations"],
): string {
	if (!annotations) return "未补充";
	const publicAddress = annotations.publicAddress;
	if (publicAddress === null) return "未声明";
	const values = [...publicAddress.v4, ...publicAddress.v6];
	if (publicAddress.host) values.push(publicAddress.host);
	return values.length === 0 ? "无公网" : values.join(",");
}

/** 生成人类可读的机器列表；在线优先，其余按名称稳定排序。 */
function formatClientsSummary(
	clients: ClientInfo[],
	targetVersion: string | null = null,
): string {
	if (clients.length === 0) return "没有已注册的 Client。";
	const sorted = [...clients].sort((a, b) => {
		if (a.online !== b.online) return a.online ? -1 : 1;
		return a.name.localeCompare(b.name);
	});
	const rows = sorted.map((client) => ({
		name: client.name,
		hostname: client.hostname,
		os: client.os,
		state: client.online ? "online" : client.retiredAt ? "retired" : "offline",
		cpu: formatPercent(client.cpuPercent),
		mem: formatPercent(client.memPercent),
		version: client.clientVersion,
		launcher: client.launcherVersion ?? "-",
		// 落后判定以服务端上报的 clientVersion 与当前补更目标比对，不做本地推断
		outdated:
			targetVersion === null
				? "—"
				: client.clientVersion === targetVersion
					? "no"
					: "yes",
		privilege: formatPrivilegeSummary(client),
		network: formatNetworkAnnotation(client.annotations),
	}));
	const onlineCount = clients.filter((client) => client.online).length;
	const header =
		targetVersion === null
			? `共 ${clients.length} 台 · 在线 ${onlineCount} · 离线 ${clients.length - onlineCount} · 当前无补更目标`
			: `共 ${clients.length} 台 · 在线 ${onlineCount} · 离线 ${clients.length - onlineCount} · 补更目标 ${targetVersion}`;
	return [
		header,
		formatTable(rows, [
			"name",
			"hostname",
			"os",
			"state",
			"cpu",
			"mem",
			"version",
			"launcher",
			"outdated",
			"privilege",
			"network",
		]),
	].join("\n");
}

/** 读取当前补更目标版本；无目标或读取失败时返回 null，不影响列表输出。 */
async function readCatchUpTargetVersion(
	client: VcpDeckClient,
): Promise<string | null> {
	try {
		const result = await client.releases.list({ page: 1, pageSize: 100 });
		return selectLatestCatchUpTarget(result.data)?.version ?? null;
	} catch {
		return null;
	}
}

function exclusiveAlias(
	options: Record<string, string | true>,
	first: string,
	second: string,
): string | undefined {
	const firstValue = stringOption(options, first);
	const secondValue = stringOption(options, second);
	if (firstValue && secondValue) {
		throw new Error(`--${first} 与 --${second} 不能同时使用`);
	}
	return firstValue ?? secondValue;
}

/** 生成全量节点（含离线）Launcher 版本盘点输出。 */
function formatLaunchersSummary(
	allLaunchers: ClientLauncherInventoryEntry[],
	visible: ClientLauncherInventoryEntry[],
	serverVersion: string,
	serverLauncherVersion: string | null,
	needsAttention: (entry: ClientLauncherInventoryEntry) => boolean,
): string {
	const offlineCount = allLaunchers.filter((entry) => !entry.online).length;
	const reportedCount = allLaunchers.filter(
		(entry) => entry.launcherVersion !== null,
	).length;
	const attentionCount = allLaunchers.filter(needsAttention).length;
	const header = `Server: ${serverVersion} · Server Launcher: ${serverLauncherVersion ?? "-"} | 共 ${allLaunchers.length} 台 · 在线 ${allLaunchers.length - offlineCount} · 离线 ${offlineCount} · 已上报 ${reportedCount} · 待关注 ${attentionCount}`;
	if (visible.length === 0) {
		return `${header}\n没有匹配的节点 Launcher 记录。`;
	}
	const rows = visible.map((entry) => ({
		name: entry.name,
		state: entry.online ? "online" : "offline",
		version: entry.clientVersion,
		launcher: entry.launcherVersion ?? "-",
		features:
			entry.launcherFeatures.length > 0
				? entry.launcherFeatures.join(",")
				: "-",
		os: entry.os,
		last_seen: entry.lastHeartbeatAt ?? "-",
		client_id: entry.clientId,
	}));
	return [
		header,
		formatTable(rows, [
			"name",
			"state",
			"version",
			"launcher",
			"features",
			"os",
			"last_seen",
			"client_id",
		]),
	].join("\n");
}

// ── Client 生命周期治理（ADR-0070） ──

/** 按别名/hostname/clientId 在活跃与退役视图中解析目标。 */
async function resolveClientRefId(
	client: VcpDeckClient,
	clientRef: string,
): Promise<string> {
	const [active, retired] = await Promise.all([
		client.clients.list({ status: "all" }),
		client.clients.list({ status: "retired" }),
	]);
	const hit = [...active, ...retired].find(
		(entry) =>
			entry.clientId === clientRef ||
			entry.name === clientRef ||
			entry.hostname === clientRef,
	);
	if (!hit) {
		throw new Error(
			`未找到 Client "${clientRef}"；先用 vcpdeck clients list --all 或 --retired 查看可用机器`,
		);
	}
	return hit.clientId;
}

/** 退役预检的人类可读摘要。 */
function formatRetirePreview(
	preview: Awaited<ReturnType<VcpDeckClient["clients"]["retirePreview"]>>,
): string {
	const r = preview.resources;
	return [
		`预检 ${preview.clientId}：${preview.canRetire ? "可退役" : `不可退役（${preview.blocked ? `${preview.blocked.code}: ${preview.blocked.message}` : "原因未知"}）`}`,
		`资源占用：FRP ${r.frpMappings} · Agent ${r.activeAgentPlacements} · 功能 ${r.activeFeatures} · Git SSH ${r.gitSshTargets} · 悬挂 Job ${r.activeJobs} · 终端 ${r.activeTerminalSessions} · Tailnet ${r.tailnetOperations}`,
		...(preview.cleanupRequired
			? ["存在活跃资源占用：执行退役需加 --cleanup-resources"]
			: []),
	].join("\n");
}

/** 退役指定机器：默认双段式（无 --yes 先预检）。 */
async function runClientsRetire(
	argv: string[],
	context: ClientsCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment", "reason"],
		boolean: ["dry-run", "cleanup-resources", "yes", "json"],
	});
	if (positionals.length !== 1) throw new Error(clientsUsage());
	const environment = await resolveEnvironment({
		environment: exclusiveAlias(options, "env", "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	const clientId = await resolveClientRefId(client, positionals[0]!);
	const preview = await client.clients.retirePreview(clientId);
	if (options["dry-run"] === true || options.yes !== true) {
		const lines = [formatEnvironmentSummary(environment), formatRetirePreview(preview)];
		if (options["dry-run"] !== true) {
			lines.push("需要 --yes 执行退役（或 --dry-run 显式预览）。");
		}
		log(lines.join("\n"));
		return;
	}
	const result = await client.clients.retire(clientId, {
		...(options["cleanup-resources"] === true ? { cleanupResources: true as const } : {}),
		...(typeof options.reason === "string" ? { reason: options.reason } : {}),
	});
	if (options.json === true) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	log(
		`已退役 ${result.retiredName}（retiredAt ${result.retiredAt}）；别名已释放，历史审计保留。`,
	);
}

/** 恢复已退役机器。 */
async function runClientsRestore(
	argv: string[],
	context: ClientsCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["json"],
	});
	if (positionals.length !== 1) throw new Error(clientsUsage());
	const environment = await resolveEnvironment({
		environment: exclusiveAlias(options, "env", "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	const clientId = await resolveClientRefId(client, positionals[0]!);
	const result = await client.clients.restore(clientId);
	if (options.json === true) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	log(
		`已恢复 ${result.name}（${result.nameRestored ? "复用退役前别名" : "别名被占用，已分配新名"}）；机器回到离线池，重连后自动上线。`,
	);
}

/** 批量清理长期离线机器：默认双段式（无 --yes 先预览） */
async function runClientsPrune(
	argv: string[],
	context: ClientsCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment", "reason", "offline-days"],
		boolean: ["dry-run", "cleanup-resources", "yes", "json"],
	});
	if (positionals.length > 0) throw new Error(clientsUsage());
	const daysRaw = stringOption(options, "offline-days");
	if (!daysRaw || !/^\d+$/.test(daysRaw)) {
		throw new Error("需要 --offline-days=<天数>（1–3650）");
	}
	const offlineDays = Number.parseInt(daysRaw, 10);
	if (offlineDays < 1 || offlineDays > 3650) {
		throw new Error("--offline-days 取值范围为 1–3650");
	}
	const environment = await resolveEnvironment({
		environment: exclusiveAlias(options, "env", "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	if (options["dry-run"] === true || options.yes !== true) {
		const preview = await client.clients.prunePreview({ offlineDays });
		const lines = [
			formatEnvironmentSummary(environment),
			`离线 ≥ ${offlineDays} 天候选 ${preview.candidates.length} 台（活动离线机共 ${preview.totalOfflineActive} 台）`,
			...preview.candidates.map(
				(c) =>
					`  - ${c.name}（${c.clientId}）离线 ${c.offlineDays} 天${c.cleanupRequired ? " · 有占用需 --cleanup-resources" : ""}`,
			),
		];
		if (options["dry-run"] !== true) {
			lines.push("需要 --yes 执行批量退役（或 --dry-run 显式预览）。");
		}
		log(lines.join("\n"));
		return;
	}
	const result = await client.clients.pruneRun({
		offlineDays,
		...(options["cleanup-resources"] === true ? { cleanupResources: true as const } : {}),
		...(typeof options.reason === "string" ? { reason: options.reason } : {}),
	});
	if (options.json === true) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	log(
		[
			`批量清理完成：退役 ${result.retired.length} · 跳过 ${result.skipped.length} · 失败 ${result.failed.length}`,
			...result.retired.map((entry) => `  已退役 ${entry.clientId}（${entry.retiredName}）`),
			...result.skipped.map((entry) => `  跳过 ${entry.clientId}：${entry.code} ${entry.message}`),
			...result.failed.map((entry) => `  失败 ${entry.clientId}：${entry.message}`),
		].join("\n"),
	);
}

/** 物理清除已退役且无历史关联的机器。 */
async function runClientsPurge(
	argv: string[],
	context: ClientsCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["yes", "json"],
	});
	if (positionals.length !== 1) throw new Error(clientsUsage());
	const environment = await resolveEnvironment({
		environment: exclusiveAlias(options, "env", "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	const clientId = await resolveClientRefId(client, positionals[0]!);
	if (options.yes !== true) {
		log(
			"物理清除不可撤销：需要 --yes 确认；仅允许已退役且无任何历史关联的机器，否则返回 409 与阻塞明细。",
		);
		return;
	}
	const result = await client.clients.purge(clientId);
	if (options.json === true) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	log(`已物理清除 ${result.clientId}。`);
}

function formatPercent(value: number | null): string {
	return value === null ? "-" : `${value.toFixed(0)}%`;
}
