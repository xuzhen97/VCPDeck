/**
 * VCPDeck CLI 统一消息通知命令域（`vcpdeck notify ...`，ADR-0081）。
 *
 * 支持发送通知（`send`）、管理通知渠道（`channel list|add|update|delete|test`）
 * 与查询发送审计日志（`logs`）。
 */
import { VcpDeckClient } from "@vcpdeck/sdk";
import {
	isNtfyChannelConfig,
	isQqbotChannelConfig,
	NOTIFICATION_CHANNEL_KINDS,
	NOTIFICATION_LEVELS,
	NTFY_AUTH_TYPES,
	parseQqbotGroupOpenIds,
	type NotificationChannelConfig,
	type NotificationChannelKind,
	type NotificationChannelSecret,
	type NtfyAuthType,
	type NtfyChannelConfig,
	type NtfyChannelSecret,
	type NtfyPriority,
	type QqbotChannelConfig,
	type QqbotChannelSecret,
} from "@vcpdeck/shared";
import { parseCommandArgs, stringOption } from "./arguments.js";
import { createAuthenticatedClient } from "./authenticated-client.js";
import type { ConfigPaths } from "./config.js";
import { formatEnvironmentSummary, resolveEnvironment } from "./environment.js";
import { formatTable } from "./table.js";

export interface NotifyCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
	client?: VcpDeckClient;
}

function notifyUsage(): string {
	return [
		"用法:",
		"  vcpdeck notify send --body=<text> [--title=<text>] [--channel=<slug|id>] [--level=info|warn|error|urgent] [--tags=a,b] [--click=<url>] [--markdown] [--env=<name>] [--json]",
		"  vcpdeck notify kinds [--env=<name>] [--json]",
		"  vcpdeck notify channel list [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck notify channel get <slug|id> [--env=<name>] [--json]",
		"  vcpdeck notify channel add --slug=<slug> --name=<name> --topic=<topic> [--kind=ntfy] [--server-url=<url>] [--auth=none|bearer|basic] [--username=<user>] [--token=<tok>] [--password=<pwd>] [--priority=1..5] [--tags=a,b] [--proxy=<id|slug>] [--default] [--disabled] [--description=<text>] [--env=<name>] [--json]",
		"  vcpdeck notify channel add --kind=qqbot --slug=<slug> --name=<name> --app-id=<id> --app-secret=<secret> --group-open-ids=<id1,id2> [--sandbox] [--timeout=<ms>] [--proxy=<id|slug>] [--default] [--disabled] [--description=<text>] [--env=<name>] [--json]",
		"  vcpdeck notify channel update <slug|id> [--name=<name>] [--description=<text>] [--server-url=<url>] [--topic=<topic>] [--auth=none|bearer|basic] [--username=<user>] [--token=<tok>] [--password=<pwd>] [--priority=1..5] [--tags=a,b] [--app-id=<id>] [--app-secret=<secret>] [--group-open-ids=<id1,id2>] [--sandbox|--no-sandbox] [--timeout=<ms>] [--clear-secret] [--proxy=<id|slug>] [--clear-proxy] [--default|--no-default] [--enable|--disable] [--env=<name>] [--json]",
		"  vcpdeck notify channel delete <slug|id> [--env=<name>] [--json]",
		"  vcpdeck notify channel test <slug|id> [--title=<text>] [--body=<text>] [--env=<name>] [--json]",
		"  vcpdeck notify logs [--channel=<slug|id>] [--status=sent|failed] [--source=<src>] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
	].join("\n");
}

function envOption(options: Record<string, string | true>): string | undefined {
	return stringOption(options, "env") ?? stringOption(options, "environment");
}

async function resolveClient(
	options: Record<string, string | true>,
	context: NotifyCommandContext,
	quiet: boolean,
): Promise<VcpDeckClient> {
	if (context.client) return context.client;
	const environment = await resolveEnvironment({
		environment: envOption(options),
		server: stringOption(options, "server"),
		username: stringOption(options, "client-username"),
		password: stringOption(options, "client-password"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	if (!quiet) {
		(context.log ?? console.log)(formatEnvironmentSummary(environment));
	}
	return createAuthenticatedClient(environment);
}

function parseOptionalInt(
	raw: string | undefined,
	field: string,
): number | undefined {
	if (raw === undefined) return undefined;
	const n = Number(raw);
	if (!Number.isInteger(n)) {
		throw new Error(`${field} 必须为整数`);
	}
	return n;
}

function parseNotifyArgs(args: string[]) {
	return parseCommandArgs(args, {
		value: [
			"env",
			"environment",
			"server",
			"client-username",
			"client-password",
			"channel",
			"title",
			"body",
			"level",
			"tags",
			"click",
			"slug",
			"name",
			"description",
			"kind",
			"server-url",
			"topic",
			"auth",
			"username",
			"token",
			"password",
			"priority",
			"timeout",
			"app-id",
			"app-secret",
			"group-open-ids",
			"groups",
			"proxy",
			"status",
			"source",
			"page",
			"page-size",
		],
		boolean: [
			"json",
			"markdown",
			"sandbox",
			"no-sandbox",
			"default",
			"no-default",
			"enable",
			"disable",
			"disabled",
			"clear-secret",
			"clear-proxy",
			"help",
			"h",
		],
	});
}

export async function runNotifyCommand(
	subcommand: string | undefined,
	rest: string[],
	context: NotifyCommandContext = {},
): Promise<void> {
	const log = context.log ?? console.log;
	if (!subcommand || subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
		log(notifyUsage());
		return;
	}

	if (subcommand === "kinds") {
		const parsed = parseNotifyArgs(rest);
		const json = parsed.options.json === true;
		const client = await resolveClient(parsed.options, context, json);
		const kinds = await client.notifications.listKinds();
		if (json) {
			log(JSON.stringify(kinds, null, 2));
			return;
		}
		log(
			formatTable(
				kinds.map((k) => ({
					kind: k.kind,
					name: k.displayName,
					markdown: k.supportsMarkdown ? "yes" : "no",
					tags: k.supportsTags ? "yes" : "no",
					click: k.supportsClickUrl ? "yes" : "no",
					description: k.description,
				})),
				["kind", "name", "markdown", "tags", "click", "description"],
			),
		);
		return;
	}

	if (subcommand === "send") {
		const parsed = parseNotifyArgs(rest);
		const json = parsed.options.json === true;
		const body = stringOption(parsed.options, "body") ?? parsed.positionals[0];
		if (!body) {
			throw new Error("缺少 --body=<text> 参数");
		}
		const levelRaw = stringOption(parsed.options, "level");
		if (
			levelRaw &&
			!(NOTIFICATION_LEVELS as readonly string[]).includes(levelRaw)
		) {
			throw new Error(`无效 --level: ${levelRaw}`);
		}
		const tagsRaw = stringOption(parsed.options, "tags");
		const tags = tagsRaw
			? tagsRaw
					.split(",")
					.map((t) => t.trim())
					.filter(Boolean)
			: undefined;

		const client = await resolveClient(parsed.options, context, json);
		const res = await client.notifications.send({
			channel: stringOption(parsed.options, "channel"),
			title: stringOption(parsed.options, "title"),
			body,
			level: levelRaw as (typeof NOTIFICATION_LEVELS)[number] | undefined,
			tags,
			clickUrl: stringOption(parsed.options, "click"),
			markdown: parsed.options.markdown === true ? true : undefined,
		});
		if (json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(
			res.ok
				? `已发送通知: channel=${res.channelSlug} status=${res.statusCode ?? 200} latency=${res.latencyMs}ms id=${res.providerMessageId ?? "-"}`
				: `通知发送失败: channel=${res.channelSlug} error=${res.errorMessage ?? "unknown"}`,
		);
		return;
	}

	if (subcommand === "logs") {
		const parsed = parseNotifyArgs(rest);
		const json = parsed.options.json === true;
		const page = parseOptionalInt(stringOption(parsed.options, "page"), "--page");
		const pageSize = parseOptionalInt(
			stringOption(parsed.options, "page-size"),
			"--page-size",
		);
		const client = await resolveClient(parsed.options, context, json);
		const res = await client.notifications.listLogs({
			channel: stringOption(parsed.options, "channel"),
			status: stringOption(parsed.options, "status"),
			source: stringOption(parsed.options, "source"),
			page,
			pageSize,
		});
		if (json) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		if (res.items.length === 0) {
			log("暂无通知发送日志。");
			return;
		}
		log(
			formatTable(
				res.items.map((item) => ({
					time: item.createdAt,
					channel: item.channelSlug,
					source: item.source,
					level: item.level,
					status: item.status,
					latency: item.latencyMs !== null ? `${item.latencyMs}ms` : "-",
					detail: item.errorMessage || item.title || "-",
				})),
				["time", "channel", "source", "level", "status", "latency", "detail"],
			),
		);
		return;
	}

	if (subcommand === "channel" || subcommand === "channels") {
		const [action, ...actionRest] = rest;
		if (!action || action === "help" || action === "--help") {
			log(notifyUsage());
			return;
		}
		const parsed = parseNotifyArgs(actionRest);
		const json = parsed.options.json === true;
		const client = await resolveClient(parsed.options, context, json);

		if (action === "list") {
			const page = parseOptionalInt(stringOption(parsed.options, "page"), "--page");
			const pageSize = parseOptionalInt(
				stringOption(parsed.options, "page-size"),
				"--page-size",
			);
			const res = await client.notifications.listChannels({ page, pageSize });
			if (json) {
				log(JSON.stringify(res, null, 2));
				return;
			}
			if (res.items.length === 0) {
				log("暂无通知渠道。");
				return;
			}
			log(
				formatTable(
					res.items.map((c) => {
						const auth = isNtfyChannelConfig(c.config)
							? c.config.authType
							: "access_token";
						const target = isNtfyChannelConfig(c.config)
							? c.config.topic
							: isQqbotChannelConfig(c.config)
								? `app=${c.config.appId} (${c.config.groupOpenIds.length}群)`
								: "-";
						return {
							slug: c.slug,
							name: c.name,
							kind: c.kind,
							default: c.isDefault ? "yes" : "no",
							enabled: c.enabled ? "yes" : "no",
							auth,
							target,
							test:
								c.lastTestOk === null
									? "-"
									: c.lastTestOk
										? "ok"
										: `fail(${c.lastTestError ?? ""})`,
						};
					}),
					["slug", "name", "kind", "default", "enabled", "auth", "target", "test"],
				),
			);
			return;
		}

		if (action === "get") {
			const target = parsed.positionals[0];
			if (!target) throw new Error("缺少渠道 <slug|id>");
			const ch = await client.notifications.getChannel(target);
			log(JSON.stringify(ch, null, 2));
			return;
		}

		if (action === "add") {
			const slug = stringOption(parsed.options, "slug");
			const name = stringOption(parsed.options, "name") ?? slug;
			if (!slug) throw new Error("缺少 --slug");
			if (!name) throw new Error("缺少 --name");
			const kindRaw = stringOption(parsed.options, "kind") ?? "ntfy";
			if (!(NOTIFICATION_CHANNEL_KINDS as readonly string[]).includes(kindRaw)) {
				throw new Error(
					`不支持的 --kind: ${kindRaw}（可选: ${NOTIFICATION_CHANNEL_KINDS.join(", ")}）`,
				);
			}
			const kind = kindRaw as NotificationChannelKind;
			const timeoutRaw = parseOptionalInt(
				stringOption(parsed.options, "timeout"),
				"--timeout",
			);

			let config: NotificationChannelConfig;
			let secret: NotificationChannelSecret | null;

			if (kind === "qqbot") {
				const appId = stringOption(parsed.options, "app-id");
				const appSecret = stringOption(parsed.options, "app-secret");
				const groupsRaw =
					stringOption(parsed.options, "group-open-ids") ??
					stringOption(parsed.options, "groups");
				if (!appId) throw new Error("QQBot 渠道缺少 --app-id");
				if (!appSecret) throw new Error("QQBot 渠道缺少 --app-secret");
				if (!groupsRaw) {
					throw new Error("QQBot 渠道缺少 --group-open-ids=<id1,id2>");
				}
				const qqConfig: QqbotChannelConfig = {
					appId,
					groupOpenIds: parseQqbotGroupOpenIds(groupsRaw, "--group-open-ids"),
					...(parsed.options.sandbox === true ? { sandbox: true } : {}),
					...(timeoutRaw !== undefined ? { timeoutMs: timeoutRaw } : {}),
				};
				const qqSecret: QqbotChannelSecret = { appSecret };
				config = qqConfig;
				secret = qqSecret;
			} else {
				const topic = stringOption(parsed.options, "topic");
				if (!topic) throw new Error("缺少 --topic");
				const authRaw = (stringOption(parsed.options, "auth") ?? "none") as NtfyAuthType;
				if (!(NTFY_AUTH_TYPES as readonly string[]).includes(authRaw)) {
					throw new Error(`无效 --auth: ${authRaw}`);
				}
				const priorityRaw = parseOptionalInt(
					stringOption(parsed.options, "priority"),
					"--priority",
				);
				const tagsRaw = stringOption(parsed.options, "tags");
				const defaultTags = tagsRaw
					? tagsRaw
							.split(",")
							.map((t) => t.trim())
							.filter(Boolean)
					: undefined;

				const ntfyConfig: NtfyChannelConfig = {
					serverUrl: stringOption(parsed.options, "server-url") ?? "https://ntfy.sh",
					topic,
					authType: authRaw,
					username: stringOption(parsed.options, "username"),
					defaultPriority: priorityRaw as NtfyPriority | undefined,
					defaultTags,
					timeoutMs: timeoutRaw,
				};
				const token = stringOption(parsed.options, "token");
				const password = stringOption(parsed.options, "password");
				const ntfySecret: NtfyChannelSecret | null =
					authRaw === "bearer"
						? { token }
						: authRaw === "basic"
							? { password }
							: null;
				config = ntfyConfig;
				secret = ntfySecret;
			}

			const created = await client.notifications.createChannel({
				slug,
				name,
				description: stringOption(parsed.options, "description"),
				kind,
				enabled: parsed.options.disabled === true ? false : true,
				isDefault: parsed.options.default === true,
				config,
				secret,
				proxyId: stringOption(parsed.options, "proxy") ?? null,
			});
			if (json) {
				log(JSON.stringify(created, null, 2));
				return;
			}
			log(`已创建通知渠道: ${created.slug} (${created.id})`);
			return;
		}

		if (action === "update") {
			const target = parsed.positionals[0];
			if (!target) throw new Error("缺少渠道 <slug|id>");
			const existing = await client.notifications.getChannel(target);

			let nextConfig: NotificationChannelConfig | undefined;
			let nextSecret: NotificationChannelSecret | null | undefined;

			if (existing.kind === "qqbot" && isQqbotChannelConfig(existing.config)) {
				const groupsRaw =
					stringOption(parsed.options, "group-open-ids") ??
					stringOption(parsed.options, "groups");
				const hasQqConfigChanges =
					parsed.options["app-id"] !== undefined ||
					groupsRaw !== undefined ||
					parsed.options.sandbox === true ||
					parsed.options["no-sandbox"] === true ||
					parsed.options.timeout !== undefined;

				if (hasQqConfigChanges) {
					const sandbox =
						parsed.options.sandbox === true
							? true
							: parsed.options["no-sandbox"] === true
								? undefined
								: existing.config.sandbox;
					nextConfig = {
						appId: stringOption(parsed.options, "app-id") ?? existing.config.appId,
						groupOpenIds: groupsRaw
							? parseQqbotGroupOpenIds(groupsRaw, "--group-open-ids")
							: existing.config.groupOpenIds,
						...(sandbox ? { sandbox: true } : {}),
						timeoutMs:
							parseOptionalInt(
								stringOption(parsed.options, "timeout"),
								"--timeout",
							) ?? existing.config.timeoutMs,
					};
				}

				if (parsed.options["clear-secret"] === true) {
					nextSecret = null;
				} else if (parsed.options["app-secret"] !== undefined) {
					const appSecret = stringOption(parsed.options, "app-secret");
					if (appSecret) {
						nextSecret = { appSecret };
					}
				}
			} else if (isNtfyChannelConfig(existing.config)) {
				const hasConfigChanges =
					parsed.options["server-url"] !== undefined ||
					parsed.options.topic !== undefined ||
					parsed.options.auth !== undefined ||
					parsed.options.username !== undefined ||
					parsed.options.priority !== undefined ||
					parsed.options.tags !== undefined ||
					parsed.options.timeout !== undefined;

				if (hasConfigChanges) {
					const tagsRaw = stringOption(parsed.options, "tags");
					nextConfig = {
						serverUrl:
							stringOption(parsed.options, "server-url") ??
							existing.config.serverUrl,
						topic: stringOption(parsed.options, "topic") ?? existing.config.topic,
						authType:
							(stringOption(parsed.options, "auth") as NtfyAuthType | undefined) ??
							existing.config.authType,
						username:
							stringOption(parsed.options, "username") ?? existing.config.username,
						defaultPriority:
							(parseOptionalInt(
								stringOption(parsed.options, "priority"),
								"--priority",
							) as NtfyPriority | undefined) ?? existing.config.defaultPriority,
						defaultTags: tagsRaw
							? tagsRaw
									.split(",")
									.map((t) => t.trim())
									.filter(Boolean)
							: existing.config.defaultTags,
						timeoutMs:
							parseOptionalInt(
								stringOption(parsed.options, "timeout"),
								"--timeout",
							) ?? existing.config.timeoutMs,
					};
				}

				if (parsed.options["clear-secret"] === true) {
					nextSecret = null;
				} else if (
					parsed.options.token !== undefined ||
					parsed.options.password !== undefined
				) {
					nextSecret = {
						...(stringOption(parsed.options, "token")
							? { token: stringOption(parsed.options, "token") }
							: {}),
						...(stringOption(parsed.options, "password")
							? { password: stringOption(parsed.options, "password") }
							: {}),
					};
				}
			}

			const updated = await client.notifications.updateChannel(target, {
				name: stringOption(parsed.options, "name"),
				description: stringOption(parsed.options, "description"),
				enabled:
					parsed.options.enable === true
						? true
						: parsed.options.disable === true
							? false
							: undefined,
				isDefault:
					parsed.options.default === true
						? true
						: parsed.options["no-default"] === true
							? false
							: undefined,
				config: nextConfig,
				secret: nextSecret,
				proxyId:
					parsed.options["clear-proxy"] === true
						? null
						: stringOption(parsed.options, "proxy"),
			});
			if (json) {
				log(JSON.stringify(updated, null, 2));
				return;
			}
			log(`已更新通知渠道: ${updated.slug}`);
			return;
		}

		if (action === "delete") {
			const target = parsed.positionals[0];
			if (!target) throw new Error("缺少渠道 <slug|id>");
			const res = await client.notifications.deleteChannel(target);
			if (json) {
				log(JSON.stringify(res, null, 2));
				return;
			}
			log(`已删除通知渠道: ${target}`);
			return;
		}

		if (action === "test") {
			const target = parsed.positionals[0];
			if (!target) throw new Error("缺少渠道 <slug|id>");
			const res = await client.notifications.testChannel(target, {
				title: stringOption(parsed.options, "title"),
				body: stringOption(parsed.options, "body"),
			});
			if (json) {
				log(JSON.stringify(res, null, 2));
				return;
			}
			log(
				res.ok
					? `测试通知发送成功: channel=${res.channelSlug} latency=${res.latencyMs}ms`
					: `测试通知发送失败: ${res.errorMessage ?? "unknown"}`,
			);
			return;
		}

		throw new Error(`未知 channel 子命令: ${action}\n\n${notifyUsage()}`);
	}

	throw new Error(`未知 notify 子命令: ${subcommand}\n\n${notifyUsage()}`);
}
