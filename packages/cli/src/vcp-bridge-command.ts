import { readFile } from "node:fs/promises";
import {
	cleanVcpPersonaText,
	type VcpAgentBindingCreateInput,
	type VcpAgentBindingUpdateInput,
	type VcpBridgeConfigUpsertInput,
	type VcpDiaryWriteInput,
	type VcpMemorySearchInput,
	type VcpOneRingSyncInput,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { parseCommandArgs, stringOption } from "./arguments.js";
import { createAuthenticatedClient } from "./authenticated-client.js";
import type { ConfigPaths } from "./config.js";
import { resolveEnvironment } from "./environment.js";
import { formatTable } from "./table.js";

export interface VcpBridgeCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
}

function hasHelp(argv: string[]): boolean {
	return argv.includes("--help") || argv.includes("-h");
}

function vcpUsage(): string {
	return [
		"VCPToolBox 记忆与 OneRing 桥接（ADR-0077）:",
		"  vcpdeck vcp config get [--env=<name>] [--json]",
		"  vcpdeck vcp config set [--enable|--disable] [--vcp-url=<url>] [--human-url=<url>]",
		"      [--memory-token-env=<VAR> | --memory-token-file=<path>] [--human-token-env=<VAR> | --human-token-file=<path>]",
		"      [--allow-private-http|--deny-private-http] [--proxy=<id>] [--source=<name>] [--sender=<name>] [--env=<name>] [--json]",
		"  vcpdeck vcp probe [--env=<name>] [--json]",
		"  vcpdeck vcp agents list [--enabled-only] [--q=<kw>] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck vcp agents get <idOrName> [--env=<name>] [--json]",
		"  vcpdeck vcp agents create <name> [--maid=<maid>] [--diaries=<a,b>] [--core-tags=<a,b>] [--k=<n>]",
		"      [--meta-thinking] [--meta-pool=<pool>] [--meta-group] [--onering-limit=<n>]",
		"      [--persona=<text> | --persona-file=<path>] [--clean-persona] [--associate] [--no-auto-diary] [--no-onering] [--sync-a2a] [--no-sync-pf] [--env=<name>] [--json]",
		"  vcpdeck vcp agents update <idOrName> [--name=<new>] [--maid=<maid>] [--diaries=<a,b>] [--core-tags=<a,b>] [--k=<n>]",
		"      [--meta-thinking|--no-meta-thinking] [--meta-pool=<pool>|--clear-meta-pool] [--meta-group|--no-meta-group] [--onering-limit=<n>]",
		"      [--persona=<text> | --persona-file=<path> | --clear-persona] [--clean-persona] [--associate|--no-associate] [--auto-diary|--no-auto-diary] [--onering|--no-onering] [--sync-a2a|--no-sync-a2a] [--sync-pf|--no-sync-pf] [--env=<name>] [--json]",
		"  vcpdeck vcp agents delete <idOrName> [--env=<name>] [--json]",
		"  vcpdeck vcp memory <query> [--agent=<name>] [--diaries=<a,b>] [--core-tags=<a,b>] [--k=<n>] [--associate]",
		"      [--meta-thinking|--no-meta-thinking] [--meta-pool=<pool>] [--meta-group] [--env=<name>] [--json]",
		"  vcpdeck vcp diary <agentName> (--content=<text> --tags=<a,b> | --update --target=<old> --replace=<new>)",
		"      [--title=<t>] [--folder=<f>] [--date=<YYYY-MM-DD>] [--env=<name>] [--json]",
		"  vcpdeck vcp onering read <agentName> [--limit=<n>] [--since-id=<n>] [--exclude-source=<src>] [--env=<name>] [--json]",
		"  vcpdeck vcp onering sync <agentName> [--user=<text>] [--assistant=<text>] [--sender=<name>] [--source=<src>] [--max-records=<n>] [--env=<name>] [--json]",
		"  vcpdeck vcp plugins list [--refresh] [--env=<name>] [--json]",
		"  vcpdeck vcp plugins call <pluginOrRawName> [--args=<json>] [--agent=<name>] [--timeout-ms=<n>] [--env=<name>] [--json]",
		"  vcpdeck vcp skills list [--refresh] [--env=<name>] [--json]",
		"  vcpdeck vcp skills read <name> [--file=<relPath>] [--env=<name>] [--json]",
	].join("\n");
}

function parseIntOption(
	options: Record<string, string | true>,
	name: string,
	allowZero = false,
): number | undefined {
	const raw = stringOption(options, name);
	if (!raw) return undefined;
	const n = Number.parseInt(raw, 10);
	const min = allowZero ? 0 : 1;
	if (!Number.isInteger(n) || n < min) {
		throw new Error(`--${name} 必须是${allowZero ? "非负" : "正"}整数`);
	}
	return n;
}

function splitCsv(raw: string | undefined): string[] | undefined {
	if (!raw) return undefined;
	return raw
		.split(/[,，]/)
		.map((s) => s.trim())
		.filter(Boolean);
}

async function resolveSecretOption(
	options: Record<string, string | true>,
	envKeyOpt: string,
	fileOpt: string,
	processEnv: NodeJS.ProcessEnv,
): Promise<string | undefined> {
	const envVar = stringOption(options, envKeyOpt);
	if (envVar) {
		const value = processEnv[envVar];
		if (!value || !value.trim()) {
			throw new Error(`环境变量 ${envVar} 未设置或为空`);
		}
		return value.trim();
	}
	const filePath = stringOption(options, fileOpt);
	if (filePath) {
		const text = (await readFile(filePath, "utf8")).trim();
		if (!text) throw new Error(`密钥文件 ${filePath} 为空`);
		return text;
	}
	return undefined;
}

async function connectClient(
	options: Record<string, string | true>,
	context: VcpBridgeCommandContext,
): Promise<VcpDeckClient> {
	const env = await resolveEnvironment({
		environment:
			stringOption(options, "env") ?? stringOption(options, "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	return createAuthenticatedClient(env);
}

export async function runVcpBridgeCommand(
	subcommand: string | undefined,
	argv: string[],
	context: VcpBridgeCommandContext = {},
): Promise<void> {
	const log = context.log ?? console.log;
	if (!subcommand || subcommand === "--help" || subcommand === "-h" || hasHelp(argv)) {
		log(vcpUsage());
		return;
	}
	if (subcommand === "config") {
		await runConfig(argv, context);
		return;
	}
	if (subcommand === "probe") {
		await runProbe(argv, context);
		return;
	}
	if (subcommand === "agents") {
		await runAgents(argv, context);
		return;
	}
	if (subcommand === "memory") {
		await runMemory(argv, context);
		return;
	}
	if (subcommand === "diary") {
		await runDiary(argv, context);
		return;
	}
	if (subcommand === "onering") {
		await runOneRing(argv, context);
		return;
	}
	if (subcommand === "plugins") {
		await runPlugins(argv, context);
		return;
	}
	if (subcommand === "skills") {
		await runSkills(argv, context);
		return;
	}
	throw new Error(`未知 vcp 子命令: ${subcommand}\n\n${vcpUsage()}`);
}

async function runConfig(
	argv: string[],
	context: VcpBridgeCommandContext,
): Promise<void> {
	const [action, ...rest] = argv;
	const log = context.log ?? console.log;
	const processEnv = context.processEnv ?? process.env;

	if (!action || action === "get" || action === "show") {
		const { options } = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const client = await connectClient(options, context);
		const cfg = await client.vcpBridge.getConfig();
		if (options.json) {
			log(JSON.stringify(cfg, null, 2));
			return;
		}
		log(
			[
				`configured: ${cfg.configured}  enabled: ${cfg.enabled}`,
				`vcpUrl: ${cfg.vcpUrl}  hasMemoryToken: ${cfg.hasMemoryToken}`,
				`humanToolUrl: ${cfg.humanToolUrl}  hasHumanToolToken: ${cfg.hasHumanToolToken}`,
				`allowPrivateHttp: ${cfg.allowPrivateHttp}  outboundProxyId: ${cfg.outboundProxyId ?? "-"}`,
				`defaultFrontendSource: ${cfg.defaultFrontendSource}  defaultSenderName: ${cfg.defaultSenderName}`,
				`lastHealthOk: ${cfg.lastHealthOk ?? "-"}  lastHealthAt: ${cfg.lastHealthAt ?? "-"}`,
			].join("\n"),
		);
		return;
	}

	if (action === "set") {
		const { options } = parseCommandArgs(rest, {
			value: [
				"env",
				"environment",
				"vcp-url",
				"human-url",
				"memory-token-env",
				"memory-token-file",
				"human-token-env",
				"human-token-file",
				"proxy",
				"source",
				"sender",
			],
			boolean: [
				"enable",
				"disable",
				"allow-private-http",
				"deny-private-http",
				"clear-proxy",
				"json",
			],
		});
		const patch: VcpBridgeConfigUpsertInput = {};
		if (options.enable) patch.enabled = true;
		if (options.disable) patch.enabled = false;
		const vcpUrl = stringOption(options, "vcp-url");
		if (vcpUrl) patch.vcpUrl = vcpUrl;
		const humanUrl = stringOption(options, "human-url");
		if (humanUrl) patch.humanToolUrl = humanUrl;
		if (options["allow-private-http"]) patch.allowPrivateHttp = true;
		if (options["deny-private-http"]) patch.allowPrivateHttp = false;
		if (options["clear-proxy"]) {
			patch.outboundProxyId = null;
		} else {
			const proxy = stringOption(options, "proxy");
			if (proxy) patch.outboundProxyId = proxy;
		}
		const source = stringOption(options, "source");
		if (source) patch.defaultFrontendSource = source;
		const sender = stringOption(options, "sender");
		if (sender) patch.defaultSenderName = sender;

		const memToken = await resolveSecretOption(
			options,
			"memory-token-env",
			"memory-token-file",
			processEnv,
		);
		if (memToken !== undefined) patch.memoryToken = memToken;

		const htToken = await resolveSecretOption(
			options,
			"human-token-env",
			"human-token-file",
			processEnv,
		);
		if (htToken !== undefined) patch.humanToolToken = htToken;

		const client = await connectClient(options, context);
		const saved = await client.vcpBridge.updateConfig(patch);
		if (options.json) {
			log(JSON.stringify(saved, null, 2));
			return;
		}
		log(`VCPBridge 配置已更新 (enabled=${saved.enabled})`);
		return;
	}

	throw new Error(`未知 vcp config 子命令: ${action}\n\n${vcpUsage()}`);
}

async function runProbe(
	argv: string[],
	context: VcpBridgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const { options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["json"],
	});
	const client = await connectClient(options, context);
	const status = await client.vcpBridge.probeHealth();
	if (options.json) {
		log(JSON.stringify(status, null, 2));
		return;
	}
	log(
		`memoryApi=${status.memoryApi} humanTool=${status.humanTool} oneRingBridge=${status.oneRingBridge}`,
	);
}

async function runAgents(
	argv: string[],
	context: VcpBridgeCommandContext,
): Promise<void> {
	const [action, ...rest] = argv;
	const log = context.log ?? console.log;

	if (!action || action === "list") {
		const { options } = parseCommandArgs(rest, {
			value: ["env", "environment", "q", "page", "page-size"],
			boolean: ["enabled-only", "json"],
		});
		const client = await connectClient(options, context);
		const page = await client.vcpBridge.listAgents({
			enabledOnly: options["enabled-only"] === true,
			q: stringOption(options, "q"),
			page: parseIntOption(options, "page"),
			pageSize: parseIntOption(options, "page-size"),
		});
		if (options.json) {
			log(JSON.stringify(page, null, 2));
			return;
		}
		if (page.data.length === 0) {
			log("暂无 VCP Agent 绑定");
			return;
		}
		log(
			formatTable(
				page.data.map((a) => ({
					name: a.name,
					maid: a.maid,
					diaries: a.diaries.join(",") || "-",
					persona: a.personaText ? `${a.personaText.length}字` : "-",
					onering: a.oneRingEnabled ? `on(${a.oneRingReadLimit})` : "off",
					pf_sync: a.autoSyncProjectForgeReport ? "on" : "off",
					a2a_sync: a.autoSyncA2aTask ? "on" : "off",
				})),
				["name", "maid", "diaries", "persona", "onering", "pf_sync", "a2a_sync"],
			),
		);
		return;
	}

	if (action === "get") {
		const { positionals, options } = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const ref = positionals[0];
		if (!ref) throw new Error("用法: vcpdeck vcp agents get <idOrName>");
		const client = await connectClient(options, context);
		const agent = await client.vcpBridge.getAgent(ref);
		if (options.json) {
			log(JSON.stringify(agent, null, 2));
			return;
		}
		log(
			[
				`${agent.name} (id=${agent.id}, maid=${agent.maid})`,
				`日记本: ${agent.diaries.join(", ") || "-"} | k=${agent.defaultK} | associate=${agent.defaultAssociate}`,
				`策略: diary=${agent.autoDiaryEnabled} | onering=${agent.oneRingEnabled}(${agent.oneRingReadLimit}) | pfSync=${agent.autoSyncProjectForgeReport} | a2aSync=${agent.autoSyncA2aTask}`,
				`人设提示词: ${agent.personaText ? `${agent.personaText.length} 字\n---\n${agent.personaText}` : "（未设置）"}`,
			].join("\n"),
		);
		return;
	}

	if (action === "create") {
		const { positionals, options } = parseCommandArgs(rest, {
			value: [
				"env",
				"environment",
				"maid",
				"diaries",
				"core-tags",
				"k",
				"meta-pool",
				"onering-limit",
				"persona",
				"persona-file",
			],
			boolean: [
				"associate",
				"meta-thinking",
				"meta-group",
				"no-auto-diary",
				"no-onering",
				"sync-a2a",
				"no-sync-pf",
				"clean-persona",
				"json",
			],
		});
		const name = positionals[0];
		if (!name) throw new Error("用法: vcpdeck vcp agents create <name>");
		let personaText: string | undefined;
		const personaInline = stringOption(options, "persona");
		const personaFile = stringOption(options, "persona-file");
		if (personaInline !== undefined && personaFile !== undefined) {
			throw new Error("--persona 与 --persona-file 不能同时使用");
		}
		if (personaFile !== undefined) {
			personaText = await readFile(personaFile, "utf8");
		} else if (personaInline !== undefined) {
			personaText = personaInline;
		}
		if (personaText !== undefined && options["clean-persona"]) {
			personaText = cleanVcpPersonaText(personaText);
		}
		const input: VcpAgentBindingCreateInput = {
			name,
			...(stringOption(options, "maid")
				? { maid: stringOption(options, "maid") }
				: {}),
			...(splitCsv(stringOption(options, "diaries"))
				? { diaries: splitCsv(stringOption(options, "diaries")) }
				: {}),
			...(splitCsv(stringOption(options, "core-tags"))
				? { coreTags: splitCsv(stringOption(options, "core-tags")) }
				: {}),
			...(parseIntOption(options, "k")
				? { defaultK: parseIntOption(options, "k") }
				: {}),
			...(parseIntOption(options, "onering-limit")
				? { oneRingReadLimit: parseIntOption(options, "onering-limit") }
				: {}),
			...(options.associate ? { defaultAssociate: true } : {}),
			...(options["meta-thinking"] ? { metaThinkingEnabled: true } : {}),
			...(stringOption(options, "meta-pool")
				? { metaThinkingPool: stringOption(options, "meta-pool") }
				: {}),
			...(options["meta-group"] ? { metaThinkingGroup: true } : {}),
			...(options["no-auto-diary"] ? { autoDiaryEnabled: false } : {}),
			...(options["no-onering"] ? { oneRingEnabled: false } : {}),
			...(options["sync-a2a"] ? { autoSyncA2aTask: true } : {}),
			...(options["no-sync-pf"] ? { autoSyncProjectForgeReport: false } : {}),
			...(personaText !== undefined ? { personaText } : {}),
		};
		const client = await connectClient(options, context);
		const created = await client.vcpBridge.createAgent(input);
		if (options.json) {
			log(JSON.stringify(created, null, 2));
			return;
		}
		log(`已创建 VCP Agent 绑定: ${created.name} (maid=${created.maid})`);
		return;
	}

	if (action === "update") {
		const { positionals, options } = parseCommandArgs(rest, {
			value: [
				"env",
				"environment",
				"name",
				"maid",
				"diaries",
				"core-tags",
				"k",
				"meta-pool",
				"onering-limit",
				"persona",
				"persona-file",
			],
			boolean: [
				"associate",
				"no-associate",
				"meta-thinking",
				"no-meta-thinking",
				"meta-group",
				"no-meta-group",
				"clear-meta-pool",
				"auto-diary",
				"no-auto-diary",
				"onering",
				"no-onering",
				"sync-a2a",
				"no-sync-a2a",
				"sync-pf",
				"no-sync-pf",
				"clean-persona",
				"clear-persona",
				"json",
			],
		});
		const ref = positionals[0];
		if (!ref) throw new Error("用法: vcpdeck vcp agents update <idOrName>");
		let personaText: string | null | undefined;
		const personaInline = stringOption(options, "persona");
		const personaFile = stringOption(options, "persona-file");
		if (
			[personaInline !== undefined, personaFile !== undefined, Boolean(options["clear-persona"])].filter(
				Boolean,
			).length > 1
		) {
			throw new Error("--persona / --persona-file / --clear-persona 互斥");
		}
		if (options["clear-persona"]) {
			personaText = null;
		} else if (personaFile !== undefined) {
			personaText = await readFile(personaFile, "utf8");
		} else if (personaInline !== undefined) {
			personaText = personaInline;
		}
		if (typeof personaText === "string" && options["clean-persona"]) {
			personaText = cleanVcpPersonaText(personaText);
		}
		const patch: VcpAgentBindingUpdateInput = {
			...(stringOption(options, "name") ? { name: stringOption(options, "name") } : {}),
			...(stringOption(options, "maid") ? { maid: stringOption(options, "maid") } : {}),
			...(splitCsv(stringOption(options, "diaries"))
				? { diaries: splitCsv(stringOption(options, "diaries")) }
				: {}),
			...(splitCsv(stringOption(options, "core-tags"))
				? { coreTags: splitCsv(stringOption(options, "core-tags")) }
				: {}),
			...(parseIntOption(options, "k") ? { defaultK: parseIntOption(options, "k") } : {}),
			...(parseIntOption(options, "onering-limit")
				? { oneRingReadLimit: parseIntOption(options, "onering-limit") }
				: {}),
			...(options.associate ? { defaultAssociate: true } : {}),
			...(options["no-associate"] ? { defaultAssociate: false } : {}),
			...(options["meta-thinking"] ? { metaThinkingEnabled: true } : {}),
			...(options["no-meta-thinking"] ? { metaThinkingEnabled: false } : {}),
			...(options["clear-meta-pool"]
				? { metaThinkingPool: null }
				: stringOption(options, "meta-pool")
					? { metaThinkingPool: stringOption(options, "meta-pool") }
					: {}),
			...(options["meta-group"] ? { metaThinkingGroup: true } : {}),
			...(options["no-meta-group"] ? { metaThinkingGroup: false } : {}),
			...(options["auto-diary"] ? { autoDiaryEnabled: true } : {}),
			...(options["no-auto-diary"] ? { autoDiaryEnabled: false } : {}),
			...(options.onering ? { oneRingEnabled: true } : {}),
			...(options["no-onering"] ? { oneRingEnabled: false } : {}),
			...(options["sync-a2a"] ? { autoSyncA2aTask: true } : {}),
			...(options["no-sync-a2a"] ? { autoSyncA2aTask: false } : {}),
			...(options["sync-pf"] ? { autoSyncProjectForgeReport: true } : {}),
			...(options["no-sync-pf"] ? { autoSyncProjectForgeReport: false } : {}),
			...(personaText !== undefined ? { personaText } : {}),
		};
		const client = await connectClient(options, context);
		const updated = await client.vcpBridge.updateAgent(ref, patch);
		if (options.json) {
			log(JSON.stringify(updated, null, 2));
			return;
		}
		log(`已更新 VCP Agent 绑定: ${updated.name} (maid=${updated.maid})`);
		return;
	}

	if (action === "delete") {
		const { positionals, options } = parseCommandArgs(rest, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		const ref = positionals[0];
		if (!ref) throw new Error("用法: vcpdeck vcp agents delete <idOrName>");
		const client = await connectClient(options, context);
		const res = await client.vcpBridge.deleteAgent(ref);
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已删除 VCP Agent 绑定: ${ref}`);
		return;
	}

	throw new Error(`未知 vcp agents 子命令: ${action}\n\n${vcpUsage()}`);
}

async function runMemory(
	argv: string[],
	context: VcpBridgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment", "agent", "diaries", "core-tags", "k", "meta-pool"],
		boolean: ["associate", "meta-thinking", "no-meta-thinking", "meta-group", "json"],
	});
	const query = positionals.join(" ").trim();
	if (!query) throw new Error("用法: vcpdeck vcp memory <query> [options]");
	const metaPool = stringOption(options, "meta-pool");
	const metaGroup = options["meta-group"] === true;
	let metaThinking: VcpMemorySearchInput["metaThinking"];
	if (options["no-meta-thinking"]) {
		metaThinking = false;
	} else if (metaPool || metaGroup) {
		metaThinking = {
			...(metaPool ? { pool: metaPool } : {}),
			...(metaGroup ? { group: true } : {}),
		};
	} else if (options["meta-thinking"]) {
		metaThinking = true;
	}
	const input: VcpMemorySearchInput = {
		query,
		...(stringOption(options, "agent")
			? { agentName: stringOption(options, "agent") }
			: {}),
		...(splitCsv(stringOption(options, "diaries"))
			? { diaries: splitCsv(stringOption(options, "diaries")) }
			: {}),
		...(splitCsv(stringOption(options, "core-tags"))
			? { coreTags: splitCsv(stringOption(options, "core-tags")) }
			: {}),
		...(parseIntOption(options, "k")
			? { k: parseIntOption(options, "k") }
			: {}),
		...(options.associate ? { associate: true } : {}),
		...(metaThinking !== undefined ? { metaThinking } : {}),
	};
	const client = await connectClient(options, context);
	const result = await client.vcpBridge.searchMemory(input);
	log(JSON.stringify(result, null, 2));
}

async function runDiary(
	argv: string[],
	context: VcpBridgeCommandContext,
): Promise<void> {
	const log = context.log ?? console.log;
	const { positionals, options } = parseCommandArgs(argv, {
		value: [
			"env",
			"environment",
			"content",
			"tags",
			"title",
			"folder",
			"date",
			"target",
			"replace",
		],
		boolean: ["update", "json"],
	});
	const agentName = positionals[0];
	if (!agentName) {
		throw new Error("用法: vcpdeck vcp diary <agentName> ...");
	}
	const input: VcpDiaryWriteInput = options.update
		? {
				agentName,
				mode: "update",
				target: stringOption(options, "target") ?? "",
				replace: stringOption(options, "replace") ?? "",
				...(stringOption(options, "folder")
					? { folder: stringOption(options, "folder") }
					: {}),
				...(stringOption(options, "title")
					? { title: stringOption(options, "title") }
					: {}),
			}
		: {
				agentName,
				mode: "create",
				content: stringOption(options, "content") ?? "",
				tags: splitCsv(stringOption(options, "tags")) ?? [],
				...(stringOption(options, "folder")
					? { folder: stringOption(options, "folder") }
					: {}),
				...(stringOption(options, "title")
					? { title: stringOption(options, "title") }
					: {}),
				...(stringOption(options, "date")
					? { date: stringOption(options, "date") }
					: {}),
			};
	const client = await connectClient(options, context);
	const result = await client.vcpBridge.writeDiary(input);
	log(JSON.stringify(result, null, 2));
}

async function runOneRing(
	argv: string[],
	context: VcpBridgeCommandContext,
): Promise<void> {
	const [action, ...rest] = argv;
	const log = context.log ?? console.log;

	if (action === "read") {
		const { positionals, options } = parseCommandArgs(rest, {
			value: ["env", "environment", "limit", "since-id", "exclude-source"],
			boolean: ["json"],
		});
		const agentName = positionals[0];
		if (!agentName) throw new Error("用法: vcpdeck vcp onering read <agentName>");
		const client = await connectClient(options, context);
		const res = await client.vcpBridge.readOneRing(agentName, {
			limit: parseIntOption(options, "limit"),
			sinceId: parseIntOption(options, "since-id", true),
			excludeSource: stringOption(options, "exclude-source"),
		});
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		const lines: string[] = [];
		if (res.memo?.summary) {
			lines.push(`[Memo] ${res.memo.summary}`);
		}
		for (const msg of res.messages) {
			lines.push(
				`[${msg.timestamp ?? "-"}] (${msg.frontendSource ?? "-"}) ${msg.senderName ?? msg.role}: ${msg.content}`,
			);
		}
		log(lines.join("\n") || "(无 OneRing 流水记录)");
		return;
	}

	if (action === "sync") {
		const { positionals, options } = parseCommandArgs(rest, {
			value: ["env", "environment", "user", "assistant", "sender", "source", "max-records"],
			boolean: ["json"],
		});
		const agentName = positionals[0];
		if (!agentName) throw new Error("用法: vcpdeck vcp onering sync <agentName> ...");
		const maxRecords = parseIntOption(options, "max-records");
		const input: VcpOneRingSyncInput = {
			agentName,
			...(stringOption(options, "user")
				? { userText: stringOption(options, "user") }
				: {}),
			...(stringOption(options, "assistant")
				? { assistantText: stringOption(options, "assistant") }
				: {}),
			...(stringOption(options, "sender")
				? { senderName: stringOption(options, "sender") }
				: {}),
			...(stringOption(options, "source")
				? { frontendSource: stringOption(options, "source") }
				: {}),
			...(maxRecords !== undefined ? { maxRecords } : {}),
		};
		const client = await connectClient(options, context);
		const res = await client.vcpBridge.recordOneRing(input);
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`OneRing 已同步 ${res.insertedCount} 条记录 (${res.frontendSource})`);
		return;
	}

	throw new Error(`未知 vcp onering 子命令: ${action ?? ""}\n\n${vcpUsage()}`);
}

async function runPlugins(
	argv: string[],
	context: VcpBridgeCommandContext,
): Promise<void> {
	const [action, ...rest] = argv;
	const log = context.log ?? console.log;

	if (!action || action === "list") {
		const { options } = parseCommandArgs(action ? rest : argv, {
			value: ["env", "environment"],
			boolean: ["json", "refresh"],
		});
		const client = await connectClient(options, context);
		const res = await client.vcpBridge.listPlugins({
			refresh: Boolean(options.refresh),
		});
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		if (res.commands.length === 0) {
			log("(未发现可用 VCP 生态插件)");
			return;
		}
		log(
			formatTable(
				res.commands.map((c) => ({
					raw_name: c.rawName,
					plugin: c.pluginName,
					category: c.category,
					source: c.source,
					description: c.description.slice(0, 60),
				})),
				["raw_name", "plugin", "category", "source", "description"],
			),
		);
		return;
	}

	if (action === "call") {
		const { positionals, options } = parseCommandArgs(rest, {
			value: ["env", "environment", "args", "agent", "timeout-ms"],
			boolean: ["json"],
		});
		const target = positionals[0];
		if (!target) {
			throw new Error("用法: vcpdeck vcp plugins call <pluginOrRawName> [--args=<json>]");
		}
		const rawArgs = stringOption(options, "args");
		let parsedArgs: Record<string, unknown> = {};
		if (rawArgs) {
			const parsed = JSON.parse(rawArgs) as unknown;
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
				throw new Error("--args 必须是 JSON 对象");
			}
			parsedArgs = parsed as Record<string, unknown>;
		}
		const timeoutMs = parseIntOption(options, "timeout-ms");
		const client = await connectClient(options, context);
		const res = await client.vcpBridge.callPlugin({
			rawName: target,
			arguments: parsedArgs,
			...(stringOption(options, "agent")
				? { agentName: stringOption(options, "agent") }
				: {}),
			...(timeoutMs !== undefined ? { timeoutMs } : {}),
		});
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(res.text || "(empty)");
		if (res.media.length > 0) {
			log(
				`\n[Media]\n${res.media.map((m) => `- (${m.type}) ${m.url}`).join("\n")}`,
			);
		}
		return;
	}

	throw new Error(`未知 vcp plugins 子命令: ${action}\n\n${vcpUsage()}`);
}

async function runSkills(
	argv: string[],
	context: VcpBridgeCommandContext,
): Promise<void> {
	const [action, ...rest] = argv;
	const log = context.log ?? console.log;

	if (!action || action === "list") {
		const { options } = parseCommandArgs(action ? rest : argv, {
			value: ["env", "environment"],
			boolean: ["json", "refresh"],
		});
		const client = await connectClient(options, context);
		const res = await client.vcpBridge.listSkills({
			refresh: Boolean(options.refresh),
		});
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		if (res.skills.length === 0) {
			log("(未发现可用 VCP Skills)");
			return;
		}
		log(
			formatTable(
				res.skills.map((s) => ({
					name: s.name,
					category: s.category,
					scripts: s.hasScripts ? "yes" : "no",
					description: s.description.slice(0, 60),
				})),
				["name", "category", "scripts", "description"],
			),
		);
		return;
	}

	if (action === "read") {
		const { positionals, options } = parseCommandArgs(rest, {
			value: ["env", "environment", "file"],
			boolean: ["json"],
		});
		const name = positionals[0];
		if (!name) {
			throw new Error("用法: vcpdeck vcp skills read <name> [--file=<relPath>]");
		}
		const relPath = stringOption(options, "file");
		const client = await connectClient(options, context);
		const res = relPath
			? await client.vcpBridge.readSkillFile(name, relPath)
			: await client.vcpBridge.getSkill(name);
		if (options.json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		if ("content" in res) {
			log(res.content);
		} else {
			log(res.body || res.skillMd);
		}
		return;
	}

	throw new Error(`未知 vcp skills 子命令: ${action}\n\n${vcpUsage()}`);
}
