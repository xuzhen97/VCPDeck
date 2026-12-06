/**
 * VCPDeck CLI 出站代理命令域（`vcpdeck proxies ...`，ADR-0074）。
 *
 * 支持维护受管出站代理池，并提供 `url` / `env` 快捷子命令供其他脚本直接复用代理配置。
 */
import { readFile } from "node:fs/promises";
import type { Readable } from "node:stream";
import { VcpDeckClient } from "@vcpdeck/sdk";
import {
	OUTBOUND_PROXY_PROTOCOLS,
	parseOutboundProxyCreateInput,
	parseOutboundProxyTestInput,
	parseOutboundProxyUpdateInput,
	type OutboundProxyProtocol,
} from "@vcpdeck/shared";
import { parseCommandArgs, stringOption } from "./arguments.js";
import { createAuthenticatedClient } from "./authenticated-client.js";
import type { ConfigPaths } from "./config.js";
import { formatEnvironmentSummary, resolveEnvironment } from "./environment.js";
import { formatTable } from "./table.js";

const MAX_PASSWORD_FILE_BYTES = 16 * 1024;

export interface ProxiesCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
	stdin?: Readable;
	stdinIsTTY?: boolean;
	client?: VcpDeckClient;
}

function proxiesUsage(): string {
	return [
		"用法:",
		"  vcpdeck proxies list [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck proxies get <slug|id> [--env=<name>] [--json]",
		"  vcpdeck proxies url <slug|id> [--env=<name>]             # stdout 仅输出裸代理 URL 供脚本捕获",
		"  vcpdeck proxies env <slug|id> [--shell=bash|powershell|json] [--env=<name>]",
		"  vcpdeck proxies add --slug=<slug> --name=<name> --protocol=http|https|socks5 --host=<host> --port=<port> [--description=<text>] [--username=<user>] [--password-file=<path> | --password-stdin] [--disabled] [--env=<name>] [--json]",
		"  vcpdeck proxies update <slug|id> [--name=<name>] [--description=<text>] [--protocol=...] [--host=...] [--port=...] [--username=...] [--password-file=<path> | --password-stdin] [--clear-password] [--enable|--disable] [--env=<name>] [--json]",
		"  vcpdeck proxies delete <slug|id> [--env=<name>] [--json]",
		"  vcpdeck proxies test <slug|id> [--url=<http(s)://...>] [--env=<name>] [--json]",
		"",
		"安全说明:",
		"  代理密码只允许经 --password-file 或 --password-stdin（非 TTY 重定向）传入，禁止写进命令行参数。",
	].join("\n");
}

function envOption(options: Record<string, string | true>): string | undefined {
	return stringOption(options, "env") ?? stringOption(options, "environment");
}

async function resolveClient(
	options: Record<string, string | true>,
	context: ProxiesCommandContext,
	quiet: boolean,
): Promise<VcpDeckClient> {
	if (context.client) return context.client;
	const environment = await resolveEnvironment({
		environment: envOption(options),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	if (!quiet) {
		(context.log ?? console.log)(formatEnvironmentSummary(environment));
	}
	return createAuthenticatedClient(environment);
}

async function readStdinText(stdin: Readable): Promise<string> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of stdin) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.length;
		if (total > MAX_PASSWORD_FILE_BYTES) {
			throw new Error("代理密码输入过长");
		}
		chunks.push(buf);
	}
	return Buffer.concat(chunks).toString("utf8").replace(/[\r\n]+$/, "");
}

async function resolveOptionalPasswordInput(
	options: Record<string, string | true>,
	context: ProxiesCommandContext,
): Promise<string | null | undefined> {
	if (options.password !== undefined) {
		throw new Error(
			"禁止通过命令行 --password 传入明文密码，请改用 --password-file 或 --password-stdin",
		);
	}
	if (options["clear-password"] === true) return null;
	const filePath = stringOption(options, "password-file");
	const fromStdin = options["password-stdin"] === true;
	if (filePath && fromStdin) {
		throw new Error("--password-file 与 --password-stdin 不能同时使用");
	}
	if (filePath) {
		const raw = await readFile(filePath, "utf8");
		return raw.replace(/[\r\n]+$/, "");
	}
	if (fromStdin) {
		const isTTY =
			context.stdinIsTTY ??
			Boolean(((context.stdin ?? process.stdin) as { isTTY?: boolean }).isTTY);
		if (isTTY) {
			throw new Error("--password-stdin 仅允许从受限文件重定向读取，拒绝 TTY 交互输入");
		}
		return readStdinText(context.stdin ?? process.stdin);
	}
	return undefined;
}

function shellSingleQuote(value: string): string {
	return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

function pwshSingleQuote(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

/** 分发执行 `vcpdeck proxies` 子命令。 */
export async function runProxiesCommand(
	subcommand: string | undefined,
	argv: string[],
	context: ProxiesCommandContext = {},
): Promise<void> {
	const log = context.log ?? console.log;
	if (!subcommand || subcommand === "--help" || subcommand === "-h") {
		log(proxiesUsage());
		return;
	}
	if (argv.includes("--help") || argv.includes("-h")) {
		log(proxiesUsage());
		return;
	}

	if (subcommand === "list") {
		const { options } = parseCommandArgs(argv, {
			value: ["page", "page-size", "env", "environment"],
			boolean: ["json"],
		});
		const json = options.json === true;
		const client = await resolveClient(options, context, json);
		const page = stringOption(options, "page")
			? Number(stringOption(options, "page"))
			: undefined;
		const pageSize = stringOption(options, "page-size")
			? Number(stringOption(options, "page-size"))
			: undefined;
		const result = await client.proxies.list({ page, pageSize });
		if (json) {
			log(JSON.stringify(result, null, 2));
			return;
		}
		if (result.data.length === 0) {
			log("暂无受管出站代理。");
			return;
		}
		log(
			formatTable(
				result.data.map((p) => ({
					slug: p.slug,
					protocol: p.protocol,
					endpoint: `${p.host}:${p.port}`,
					auth: p.username ? (p.hasPassword ? `${p.username} (有密码)` : p.username) : "无",
					enabled: p.enabled ? "是" : "否",
					refs: String(p.referenceCount),
					test:
						p.lastTestOk === null
							? "-"
							: p.lastTestOk
								? `OK (${p.lastTestLatencyMs ?? 0}ms)`
								: "失败",
				})),
				["slug", "protocol", "endpoint", "auth", "enabled", "refs", "test"],
			),
		);
		return;
	}

	if (subcommand === "get") {
		const { positionals, options } = parseCommandArgs(argv, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		if (positionals.length !== 1) throw new Error("用法: vcpdeck proxies get <slug|id>");
		const json = options.json === true;
		const client = await resolveClient(options, context, json);
		const item = await client.proxies.get(positionals[0]);
		if (json) {
			log(JSON.stringify(item, null, 2));
			return;
		}
		log(`${item.slug} (${item.name}): ${item.protocol}://${item.host}:${item.port} enabled=${item.enabled}`);
		return;
	}

	if (subcommand === "url") {
		const { positionals, options } = parseCommandArgs(argv, {
			value: ["env", "environment"],
		});
		if (positionals.length !== 1) throw new Error("用法: vcpdeck proxies url <slug|id>");
		const client = await resolveClient(options, context, true);
		const resolved = await client.proxies.resolve(positionals[0]);
		log(resolved.url);
		return;
	}

	if (subcommand === "env") {
		const { positionals, options } = parseCommandArgs(argv, {
			value: ["shell", "env", "environment"],
			boolean: ["json"],
		});
		if (positionals.length !== 1) {
			throw new Error("用法: vcpdeck proxies env <slug|id> [--shell=bash|powershell|json]");
		}
		const shell = options.json === true ? "json" : (stringOption(options, "shell") ?? "bash");
		if (shell !== "bash" && shell !== "powershell" && shell !== "json") {
			throw new Error("--shell 必须是 bash、powershell 或 json");
		}
		const client = await resolveClient(options, context, true);
		const resolved = await client.proxies.resolve(positionals[0]);
		if (shell === "json") {
			log(JSON.stringify(resolved.env, null, 2));
			return;
		}
		if (shell === "powershell") {
			log(
				[
					`$env:HTTP_PROXY = ${pwshSingleQuote(resolved.env.HTTP_PROXY)}`,
					`$env:HTTPS_PROXY = ${pwshSingleQuote(resolved.env.HTTPS_PROXY)}`,
					`$env:ALL_PROXY = ${pwshSingleQuote(resolved.env.ALL_PROXY)}`,
				].join("\n"),
			);
			return;
		}
		log(
			[
				`export HTTP_PROXY=${shellSingleQuote(resolved.env.HTTP_PROXY)}`,
				`export HTTPS_PROXY=${shellSingleQuote(resolved.env.HTTPS_PROXY)}`,
				`export ALL_PROXY=${shellSingleQuote(resolved.env.ALL_PROXY)}`,
			].join("\n"),
		);
		return;
	}

	if (subcommand === "add") {
		const { options } = parseCommandArgs(argv, {
			value: [
				"slug",
				"name",
				"description",
				"protocol",
				"host",
				"port",
				"username",
				"password",
				"password-file",
				"env",
				"environment",
			],
			boolean: ["password-stdin", "disabled", "json"],
		});
		const password = await resolveOptionalPasswordInput(options, context);
		const protocol = stringOption(options, "protocol") as OutboundProxyProtocol | undefined;
		if (!protocol || !(OUTBOUND_PROXY_PROTOCOLS as readonly string[]).includes(protocol)) {
			throw new Error(`--protocol 必须是 ${OUTBOUND_PROXY_PROTOCOLS.join("、")}`);
		}
		const payload = parseOutboundProxyCreateInput({
			slug: stringOption(options, "slug"),
			name: stringOption(options, "name"),
			description: stringOption(options, "description"),
			protocol,
			host: stringOption(options, "host"),
			port: stringOption(options, "port"),
			username: stringOption(options, "username") ?? null,
			...(password !== undefined ? { password } : {}),
			enabled: options.disabled !== true,
		});
		const json = options.json === true;
		const client = await resolveClient(options, context, json);
		const created = await client.proxies.create(payload);
		log(json ? JSON.stringify(created, null, 2) : `已创建出站代理 ${created.slug} (${created.protocol}://${created.host}:${created.port})`);
		return;
	}

	if (subcommand === "update") {
		const { positionals, options } = parseCommandArgs(argv, {
			value: [
				"name",
				"description",
				"protocol",
				"host",
				"port",
				"username",
				"password",
				"password-file",
				"env",
				"environment",
			],
			boolean: ["password-stdin", "clear-password", "enable", "disable", "json"],
		});
		if (positionals.length !== 1) throw new Error("用法: vcpdeck proxies update <slug|id> [选项]");
		if (options.enable === true && options.disable === true) {
			throw new Error("--enable 与 --disable 不能同时使用");
		}
		const password = await resolveOptionalPasswordInput(options, context);
		const patch = parseOutboundProxyUpdateInput({
			...(stringOption(options, "name") !== undefined ? { name: stringOption(options, "name") } : {}),
			...(stringOption(options, "description") !== undefined ? { description: stringOption(options, "description") } : {}),
			...(stringOption(options, "protocol") !== undefined ? { protocol: stringOption(options, "protocol") } : {}),
			...(stringOption(options, "host") !== undefined ? { host: stringOption(options, "host") } : {}),
			...(stringOption(options, "port") !== undefined ? { port: stringOption(options, "port") } : {}),
			...(stringOption(options, "username") !== undefined ? { username: stringOption(options, "username") } : {}),
			...(password !== undefined ? { password } : {}),
			...(options.enable === true ? { enabled: true } : options.disable === true ? { enabled: false } : {}),
		});
		const json = options.json === true;
		const client = await resolveClient(options, context, json);
		const updated = await client.proxies.update(positionals[0], patch);
		log(json ? JSON.stringify(updated, null, 2) : `已更新出站代理 ${updated.slug}`);
		return;
	}

	if (subcommand === "delete") {
		const { positionals, options } = parseCommandArgs(argv, {
			value: ["env", "environment"],
			boolean: ["json"],
		});
		if (positionals.length !== 1) throw new Error("用法: vcpdeck proxies delete <slug|id>");
		const json = options.json === true;
		const client = await resolveClient(options, context, json);
		const res = await client.proxies.delete(positionals[0]);
		log(json ? JSON.stringify(res, null, 2) : `已删除出站代理 ${positionals[0]}`);
		return;
	}

	if (subcommand === "test") {
		const { positionals, options } = parseCommandArgs(argv, {
			value: ["url", "env", "environment"],
			boolean: ["json"],
		});
		if (positionals.length !== 1) throw new Error("用法: vcpdeck proxies test <slug|id> [--url=...]");
		const input = parseOutboundProxyTestInput({ targetUrl: stringOption(options, "url") });
		const json = options.json === true;
		const client = await resolveClient(options, context, json);
		const res = await client.proxies.test(positionals[0], input);
		log(
			json
				? JSON.stringify(res, null, 2)
				: `代理测试${res.ok ? "成功" : "失败"}: target=${res.targetUrl} status=${res.statusCode ?? "-"} latency=${res.latencyMs}ms${res.errorMessage ? ` err=${res.errorMessage}` : ""}`,
		);
		return;
	}

	throw new Error(`未知 proxies 子命令: ${subcommand}\n\n${proxiesUsage()}`);
}
