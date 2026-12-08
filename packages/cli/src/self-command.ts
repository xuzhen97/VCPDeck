import type { VcpDeckClient } from "@vcpdeck/sdk";
import { isLocalClientAlias, type ClientInfo } from "@vcpdeck/shared";
import { parseCommandArgs, stringOption } from "./arguments.js";
import { createAuthenticatedClient } from "./authenticated-client.js";
import { resolveClientId } from "./client-resolver.js";
import {
	type ConfigPaths,
	defaultConfigPaths,
	loadCliConfig,
	saveCliConfig,
} from "./config.js";
import { resolveEnvironment } from "./environment.js";
import {
	type LocalHostProbeDeps,
	resolveSelfClient,
} from "./self-client.js";

export interface SelfCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
	/** 测试可注入已认证客户端与环境元信息。 */
	client?: VcpDeckClient;
	environmentName?: string | null;
	serverOrigin?: string | null;
	probeDeps?: LocalHostProbeDeps;
}

function selfUsage(): string {
	return [
		"本机 Client 感知与绑定（ADR-0078）:",
		"  vcpdeck self [--env=<name>] [--json]",
		"  vcpdeck self bind <client-name-or-id> [--env=<name>] [--json]",
		"  vcpdeck self unbind [--env=<name>] [--json]",
		"",
		"说明:",
		"  - 所有支持 <client> 参数的子命令均可传 self 或 @local 指代当前机器。",
		"  - 显式绑定仅保存在用户本机 ~/.vcpdeck/cli/config.json，绝不写入仓库 .vcpdeck.json。",
	].join("\n");
}

function exclusiveEnvOption(options: Record<string, string | true>): string | undefined {
	const env = stringOption(options, "env");
	const environment = stringOption(options, "environment");
	if (env && environment) {
		throw new Error("--env 与 --environment 不能同时使用");
	}
	return env ?? environment;
}

function summarizeClient(c: ClientInfo) {
	return {
		clientId: c.clientId,
		name: c.name,
		hostname: c.hostname,
		os: c.os,
		online: c.online,
		machineFingerprint: c.machineFingerprint ?? null,
	};
}

/** 执行 `vcpdeck self` 子命令。 */
export async function runSelfCommand(
	subcommand: string | undefined,
	argv: string[],
	context: SelfCommandContext = {},
): Promise<void> {
	const log = context.log ?? console.log;
	const paths = context.paths ?? defaultConfigPaths();
	const processEnv = context.processEnv ?? process.env;

	if (subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
		log(selfUsage());
		return;
	}

	// `vcpdeck self`（无子命令或直接传 --env/--json）等同于 show
	const isDirectOption = subcommand?.startsWith("-");
	const action = !subcommand || isDirectOption ? "show" : subcommand;
	const effectiveArgv = isDirectOption && subcommand ? [subcommand, ...argv] : argv;

	switch (action) {
		case "show":
			await showSelf(effectiveArgv, { ...context, paths, processEnv, log });
			return;
		case "bind":
			await bindSelf(effectiveArgv, { ...context, paths, processEnv, log });
			return;
		case "unbind":
			await unbindSelf(effectiveArgv, { ...context, paths, processEnv, log });
			return;
		default:
			throw new Error(`未知 self 子命令: ${action}\n\n${selfUsage()}`);
	}
}

async function resolveTargetContext(
	argv: string[],
	optionsSpec: { value: string[]; boolean: string[] },
	context: Required<Pick<SelfCommandContext, "paths" | "processEnv" | "log">> &
		SelfCommandContext,
) {
	const parsed = parseCommandArgs(argv, optionsSpec);
	const envFlag = exclusiveEnvOption(parsed.options);
	const json = parsed.options.json === true;

	let client = context.client;
	let envName = context.environmentName ?? null;
	let serverOrigin = context.serverOrigin ?? null;

	if (!client) {
		const resolvedEnv = await resolveEnvironment({
			environment: envFlag,
			paths: context.paths,
			processEnv: context.processEnv,
		});
		client = await createAuthenticatedClient(resolvedEnv);
		envName = resolvedEnv.name;
		serverOrigin = resolvedEnv.server;
	} else if (!serverOrigin && typeof client.serverOrigin === "string") {
		serverOrigin = client.serverOrigin;
	}

	return { parsed, json, client, envName, serverOrigin };
}

async function showSelf(
	argv: string[],
	context: Required<Pick<SelfCommandContext, "paths" | "processEnv" | "log">> &
		SelfCommandContext,
): Promise<void> {
	const { parsed, json, client, envName, serverOrigin } =
		await resolveTargetContext(
			argv,
			{ value: ["env", "environment"], boolean: ["json"] },
			context,
		);
	if (parsed.positionals.length > 0) {
		throw new Error(`self 不接受多余参数: ${parsed.positionals[0]}`);
	}

	const result = await resolveSelfClient({
		...context.probeDeps,
		client,
		serverOrigin,
		environmentName: envName,
		paths: context.paths,
		processEnv: context.processEnv,
	});

	if (json) {
		context.log(
			JSON.stringify(
				{
					environment: envName,
					server: serverOrigin,
					status: result.status,
					source: result.source ?? null,
					pointerPath: result.pointerPath ?? null,
					reason: result.reason,
					client: result.client ? summarizeClient(result.client) : null,
					candidates: result.candidates.map(summarizeClient),
				},
				null,
				2,
			),
		);
		return;
	}

	context.log(`环境: ${envName ?? "direct"}${serverOrigin ? ` (${serverOrigin})` : ""}`);
	context.log(`状态: ${result.status}${result.source ? ` [${result.source}]` : ""}`);
	if (result.status === "resolved" && result.client) {
		context.log(
			`本机 Client: ${result.client.name} (${result.client.clientId}) · ${result.client.online ? "在线" : "离线"} · hostname=${result.client.hostname}`,
		);
		if (result.pointerPath) {
			context.log(`指针文件: ${result.pointerPath}`);
		}
		return;
	}
	context.log(`说明: ${result.reason}`);
	if (result.candidates.length > 0) {
		context.log("候选机器:");
		for (const c of result.candidates) {
			context.log(`  - ${c.name} (${c.clientId}) · hostname=${c.hostname} · ${c.online ? "在线" : "离线"}`);
		}
	}
}

async function bindSelf(
	argv: string[],
	context: Required<Pick<SelfCommandContext, "paths" | "processEnv" | "log">> &
		SelfCommandContext,
): Promise<void> {
	const { parsed, json, client, envName } = await resolveTargetContext(
		argv,
		{ value: ["env", "environment"], boolean: ["json"] },
		context,
	);
	if (parsed.positionals.length !== 1) {
		throw new Error("用法: vcpdeck self bind <client-name-or-id> [--env=<name>] [--json]");
	}
	if (!envName) {
		throw new Error(
			"直连模式无法写入环境配置，请先使用 `vcpdeck env add` 注册命名环境，或设置 VCPDECK_SELF_CLIENT",
		);
	}
	const targetRef = parsed.positionals[0]!;
	if (isLocalClientAlias(targetRef)) {
		throw new Error("self bind 不能以 self/@local 作为目标，请指定具体机器名或 clientId");
	}
	const targetId = await resolveClientId(targetRef, client);
	const all = await client.clients.list();
	const matched = all.find((c) => c.clientId === targetId);
	if (!matched) {
		throw new Error(`未找到 Client "${targetRef}"`);
	}

	const config = await loadCliConfig(context.paths.globalConfigPath, {
		required: true,
	});
	const envEntry = config.environments[envName];
	if (!envEntry) {
		throw new Error(`环境不存在: ${envName}`);
	}
	envEntry.selfClientId = matched.clientId;
	await saveCliConfig(context.paths.globalConfigPath, config);

	if (json) {
		context.log(
			JSON.stringify(
				{
					bound: true,
					environment: envName,
					client: summarizeClient(matched),
				},
				null,
				2,
			),
		);
		return;
	}
	context.log(
		`已将环境 "${envName}" 的本机 Client 绑定为 ${matched.name} (${matched.clientId})`,
	);
}

async function unbindSelf(
	argv: string[],
	context: Required<Pick<SelfCommandContext, "paths" | "processEnv" | "log">> &
		SelfCommandContext,
): Promise<void> {
	const parsed = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["json"],
	});
	if (parsed.positionals.length > 0) {
		throw new Error(`self unbind 不接受位置参数: ${parsed.positionals[0]}`);
	}
	const json = parsed.options.json === true;
	const envFlag = exclusiveEnvOption(parsed.options);

	let envName = context.environmentName ?? null;
	if (!envName) {
		const resolved = await resolveEnvironment({
			environment: envFlag,
			requireCredentials: false,
			paths: context.paths,
			processEnv: context.processEnv,
		});
		envName = resolved.name;
	}
	if (!envName) {
		throw new Error("直连模式未关联命名环境，无法解绑");
	}

	const config = await loadCliConfig(context.paths.globalConfigPath, {
		required: true,
	});
	const envEntry = config.environments[envName];
	if (!envEntry) {
		throw new Error(`环境不存在: ${envName}`);
	}
	const previous = envEntry.selfClientId ?? null;
	delete envEntry.selfClientId;
	await saveCliConfig(context.paths.globalConfigPath, config);

	if (json) {
		context.log(
			JSON.stringify(
				{
					unbound: true,
					environment: envName,
					previousClientId: previous,
				},
				null,
				2,
			),
		);
		return;
	}
	context.log(
		previous
			? `已解除环境 "${envName}" 的本机绑定（原 ${previous}）`
			: `环境 "${envName}" 当前未设置显式本机绑定`,
	);
}
