import { readFile } from "node:fs/promises";
import type {
	CreateEventSubscriptionInput,
	EventCatalogTargetType,
	EventCondition,
	EventCooldownScope,
	EventDeliveryStatus,
	EventProbeClientScope,
	EventQuietHoursMode,
	EventSeverity,
	EventTargetConfig,
	EventTargetType,
	NotificationLevel,
	NotificationQuietHoursConfig,
	NotificationTargetConfig,
	PreviewSubscriptionInput,
	PublishEventInput,
	UpdateEventProbeConfigInput,
	UpdateEventSubscriptionInput,
} from "@vcpdeck/shared";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import { parseCommandArgs, stringOption } from "./arguments.js";
import { createAuthenticatedClient } from "./authenticated-client.js";
import type { ConfigPaths } from "./config.js";
import { resolveEnvironment } from "./environment.js";
import { formatTable } from "./table.js";

export interface EventBusCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
}

function hasHelp(argv: string[]): boolean {
	return argv.includes("--help") || argv.includes("-h");
}

function eventUsage(): string {
	return [
		"领域事件总线（ADR-0080）:",
		"  vcpdeck event emit <type> [--domain=<d>] [--source=<src>] [--severity=info|warn|critical]",
		"      [--subject=<subj>] [--dedupe-key=<k>] [--idempotency-key=<k>] [--correlation-id=<id>]",
		"      [--causation-id=<id>] [--hop=<n>] [--payload=<json> | --payload-file=<path>] [--env=<name>] [--json]",
		"  vcpdeck event list [--domain=<d>] [--type=<t>] [--source=<src>] [--subject=<subj>]",
		"      [--severity=info|warn|critical] [--since=<ISO>] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck event get <eventId> [--env=<name>] [--json]",
		"  vcpdeck event sub list [--domain=<d>] [--target-type=a2a_agent|pull_queue|webhook|notification] [--enabled|--disabled] [--env=<name>] [--json]",
		"  vcpdeck event sub get <idOrName> [--env=<name>] [--json]",
		"  vcpdeck event sub create <name> --topics=<a,b> --target-type=a2a_agent|pull_queue|webhook|notification",
		"      [--domain=<d>] [--condition=<json>] [--cooldown=<sec>] [--cooldown-scope=dedupeKey|subject|subscription] [--settle=<sec>] [--consecutive=<n>] [--ordered] [--max-attempts=<n>] [--disabled]",
		"      [--agent-id=<id>] [--agent-placement-id=<id>] [--prompt=<tpl> | --prompt-file=<path>]",
		"      [--lease=<sec>] [--url=<url>] [--secret=<sec>] [--headers=<json>] [--timeout-ms=<ms>]",
		"      [--channel=<slug>] [--level=auto|info|warn|error|urgent] [--title-template=<tpl>] --body-template=<tpl>",
		"      [--maps=<json|@file>] [--tags=<a,b>] [--click-url-template=<tpl>] [--markdown] [--skip-if-empty-body] [--pair-guard|--no-pair-guard]",
		"      [--quiet-hours|--no-quiet-hours] [--quiet-hours-start=<HH:mm>] [--quiet-hours-end=<HH:mm>] [--quiet-hours-mode=suppress|silent|once] [--quiet-hours-allow-types=<a,b>] [--quiet-hours-tz-offset=<min>] [--env=<name>] [--json]",
		"  vcpdeck event sub update <idOrName> [--cooldown=<sec>] [--cooldown-scope=dedupeKey|subject|subscription] [--settle=<sec>] [...]",
		"  vcpdeck event sub preview [--event-id=<id> | --sample-event=<json|@file>] [--domain=<d>] [--topics=<a,b>] [--condition=<json>]",
		"      [--target-type=notification|a2a_agent|pull_queue|webhook] [target options...] [--env=<name>] [--json]",
		"      [--cooldown=<sec>] [--consecutive=<n>] [--ordered|--unordered] [--max-attempts=<n>] [--enable|--disable]",
		"      [--target-config=<json>] [--env=<name>] [--json]",
		"  vcpdeck event sub delete <idOrName> [--env=<name>] [--json]",
		"  vcpdeck event deliveries [--event-id=<id>] [--sub-id=<id>] [--status=<st>] [--target-type=<t>] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck event pull <queue> [--limit=<n>] [--lease=<sec>] [--consumer=<name>] [--env=<name>] [--json]",
		"  vcpdeck event ack <deliveryId> [--summary=<text>] [--env=<name>] [--json]",
		"  vcpdeck event nack <deliveryId> [--error=<text>] [--retry-after=<sec>] [--dead] [--env=<name>] [--json]",
		"  vcpdeck event replay <deliveryId> [--env=<name>] [--json]",
		"  vcpdeck event probe [get] [--env=<name>] [--json]",
		"  vcpdeck event probe set [--enable|--disable] [--lifecycle|--no-lifecycle] [--cpu-probe|--no-cpu-probe] [--mem-probe|--no-mem-probe] [--disk-probe|--no-disk-probe]",
		"      [--cpu-threshold=<1-100>] [--cpu-critical=<1-100>] [--mem-threshold=<1-100>] [--mem-critical=<1-100>]",
		"      [--disk-threshold=<1-100>] [--disk-critical=<1-100>] [--disk-min-mb=<MB>] [--disk-ignore-mounts=<m1,m2>] [--disk-rearm-cooldown=<sec>]",
		"      [--hysteresis=<0-50>] [--rearm-cooldown=<sec>] [--recovered|--no-recovered]",
		"      [--scope=all|whitelist|blacklist] [--clients=<id1,id2>] [--system-retention=<days>] [--default-retention=<days>] [--env=<name>] [--json]",
		"  vcpdeck event prune [--domain=<d>] [--type=<t>] [--before-days=<n>] [--env=<name>] [--json]",
		"  vcpdeck event catalog [--section=all|domains|sources|types] [--env=<name>] [--json]",
		"  vcpdeck event annotate <domain|source|type> <key> [--desc=<text>] [--register] [--env=<name>] [--json]",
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

function parseSignedIntOption(
	options: Record<string, string | true>,
	name: string,
	min: number,
	max: number,
): number | undefined {
	const raw = stringOption(options, name);
	if (!raw) return undefined;
	const n = Number.parseInt(raw, 10);
	if (!Number.isInteger(n) || n < min || n > max) {
		throw new Error(`--${name} 必须是 ${min}..${max} 之间的整数`);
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

async function parseJsonObjectOption(
	options: Record<string, string | true>,
	inlineKey: string,
	fileKey?: string,
): Promise<Record<string, unknown> | undefined> {
	const rawInline = stringOption(options, inlineKey);
	const filePath = fileKey ? stringOption(options, fileKey) : undefined;
	if (rawInline && filePath) {
		throw new Error(`--${inlineKey} 与 --${fileKey} 不能同时指定`);
	}
	const rawText = filePath
		? await readFile(filePath, "utf8")
		: rawInline;
	if (!rawText) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch (err) {
		throw new Error(
			`--${filePath ? fileKey : inlineKey} 不是合法 JSON: ${(err as Error).message}`,
		);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`--${filePath ? fileKey : inlineKey} 必须是 JSON 对象`);
	}
	return parsed as Record<string, unknown>;
}

async function connectClient(
	options: Record<string, string | true>,
	context: EventBusCommandContext,
): Promise<VcpDeckClient> {
	const env = await resolveEnvironment({
		environment:
			stringOption(options, "env") ?? stringOption(options, "environment"),
		server: stringOption(options, "server"),
		username: stringOption(options, "username"),
		password: stringOption(options, "password"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	return createAuthenticatedClient(env);
}

const SUB_OPTION_SCHEMA = {
	value: [
		"env",
		"environment",
		"server",
		"auth",
		"username",
		"password",
		"name",
		"domain",
		"topics",
		"target-type",
		"condition",
		"cooldown",
		"cooldown-scope",
		"settle",
		"consecutive",
		"max-attempts",
		"target-config",
		"agent-id",
		"agent-placement-id",
		"prompt",
		"prompt-file",
		"lease",
		"url",
		"secret",
		"headers",
		"timeout-ms",
		"channel",
		"level",
		"title-template",
		"body-template",
		"maps",
		"tags",
		"click-url-template",
		"quiet-hours-start",
		"quiet-hours-end",
		"quiet-hours-mode",
		"quiet-hours-allow-types",
		"quiet-hours-tz-offset",
		"event-id",
		"sample-event",
	],
	boolean: [
		"json",
		"enabled",
		"disabled",
		"enable",
		"disable",
		"ordered",
		"unordered",
		"markdown",
		"skip-if-empty-body",
		"quiet-hours",
		"no-quiet-hours",
		"pair-guard",
		"no-pair-guard",
	],
} as const;
const EVENT_OPTION_SCHEMA = {
	value: [
		"env",
		"environment",
		"server",
		"auth",
		"username",
		"password",
		"domain",
		"type",
		"source",
		"severity",
		"subject",
		"dedupe-key",
		"idempotency-key",
		"correlation-id",
		"causation-id",
		"hop",
		"payload",
		"payload-file",
		"since",
		"page",
		"page-size",
		"event-id",
		"sub-id",
		"status",
		"target-type",
		"limit",
		"lease",
		"consumer",
		"summary",
		"error",
		"retry-after",
		"cpu-threshold",
		"cpu-critical",
		"mem-threshold",
		"mem-critical",
		"disk-threshold",
		"disk-critical",
		"disk-min-mb",
		"disk-ignore-mounts",
		"disk-rearm-cooldown",
		"hysteresis",
		"rearm-cooldown",
		"scope",
		"clients",
		"system-retention",
		"default-retention",
		"before-days",
		"section",
		"desc",
	],
	boolean: [
		"json",
		"dead",
		"enable",
		"disable",
		"lifecycle",
		"no-lifecycle",
		"cpu-probe",
		"no-cpu-probe",
		"mem-probe",
		"no-mem-probe",
		"disk-probe",
		"no-disk-probe",
		"recovered",
		"no-recovered",
		"register",
	],
} as const;

async function parseJsonOrAtFile(
	raw: string,
	flagName: string,
): Promise<Record<string, unknown>> {
	const rawText = raw.startsWith("@")
		? await readFile(raw.slice(1), "utf8")
		: raw;
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch (err) {
		throw new Error(`--${flagName} 不是合法 JSON: ${(err as Error).message}`);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`--${flagName} 必须是 JSON 对象`);
	}
	return parsed as Record<string, unknown>;
}

async function resolveTargetConfig(
	targetType: EventTargetType,
	options: Record<string, string | true>,
): Promise<EventTargetConfig> {
	const explicitTargetConfig = await parseJsonObjectOption(
		options,
		"target-config",
	);
	if (explicitTargetConfig) {
		return explicitTargetConfig as unknown as EventTargetConfig;
	}
	if (targetType === "a2a_agent") {
		const promptFile = stringOption(options, "prompt-file");
		const promptTemplate = promptFile
			? await readFile(promptFile, "utf8")
			: stringOption(options, "prompt");
		if (!promptTemplate) {
			throw new Error("a2a_agent 订阅必须提供 --prompt=<tpl> 或 --prompt-file=<path>");
		}
		return {
			agentId: stringOption(options, "agent-id"),
			agentPlacementId: stringOption(options, "agent-placement-id"),
			promptTemplate,
		};
	}
	if (targetType === "pull_queue") {
		return {
			leaseSec: parseIntOption(options, "lease"),
		};
	}
	if (targetType === "webhook") {
		const url = stringOption(options, "url");
		if (!url) throw new Error("webhook 订阅必须提供 --url=<url>");
		const headers = (await parseJsonObjectOption(
			options,
			"headers",
		)) as Record<string, string> | undefined;
		return {
			url,
			secret: stringOption(options, "secret"),
			headers,
			timeoutMs: parseIntOption(options, "timeout-ms"),
		};
	}
	if (targetType === "notification") {
		const bodyTemplate = stringOption(options, "body-template");
		if (!bodyTemplate) {
			throw new Error("notification 订阅必须提供 --body-template=<tpl>（或 --target-config=<json>）");
		}
		const rawMaps = stringOption(options, "maps");
		const maps = rawMaps
			? ((await parseJsonOrAtFile(rawMaps, "maps")) as Record<
					string,
					Record<string, string>
				>)
			: undefined;
		const hasQuietHoursFlag = Boolean(
			options["quiet-hours"] ||
				options["no-quiet-hours"] ||
				stringOption(options, "quiet-hours-start") ||
				stringOption(options, "quiet-hours-end") ||
				stringOption(options, "quiet-hours-mode") ||
				stringOption(options, "quiet-hours-allow-types") ||
				stringOption(options, "quiet-hours-tz-offset"),
		);
		const quietHoursTzOffset = parseSignedIntOption(
			options,
			"quiet-hours-tz-offset",
			-720,
			840,
		);
		const quietHoursAllowTypes = splitCsv(
			stringOption(options, "quiet-hours-allow-types"),
		);
		const quietHours: NotificationQuietHoursConfig | undefined = hasQuietHoursFlag
			? {
					enabled: options["no-quiet-hours"] ? false : true,
					start: stringOption(options, "quiet-hours-start") ?? "23:00",
					end: stringOption(options, "quiet-hours-end") ?? "07:30",
					mode:
						(stringOption(options, "quiet-hours-mode") as
							| EventQuietHoursMode
							| undefined) ?? "suppress",
					...(quietHoursAllowTypes ? { allowTypes: quietHoursAllowTypes } : {}),
					...(quietHoursTzOffset !== undefined
						? { timezoneOffsetMin: quietHoursTzOffset }
						: {}),
				}
			: undefined;
		const config: NotificationTargetConfig = {
			channel: stringOption(options, "channel"),
			level: stringOption(options, "level") as
				| NotificationLevel
				| "auto"
				| undefined,
			titleTemplate: stringOption(options, "title-template"),
			bodyTemplate,
			tags: splitCsv(stringOption(options, "tags")),
			clickUrlTemplate: stringOption(options, "click-url-template"),
			...(options.markdown ? { markdown: true } : {}),
			...(options["skip-if-empty-body"] ? { skipIfEmptyBody: true } : {}),
			...(options["pair-guard"]
				? { pairGuard: true }
				: options["no-pair-guard"]
					? { pairGuard: false }
					: {}),
			...(maps ? { maps } : {}),
			...(quietHours ? { quietHours } : {}),
		};
		return config;
	}
	throw new Error(`不支持的 targetType: ${String(targetType)}`);
}

async function runSubCommand(
	action: string | undefined,
	argv: string[],
	context: EventBusCommandContext,
	log: (msg: string) => void,
): Promise<void> {
	if (!action || action === "--help" || action === "-h" || hasHelp(argv)) {
		log(eventUsage());
		return;
	}
	const parsed = parseCommandArgs(argv, SUB_OPTION_SCHEMA);
	const asJson = Boolean(parsed.options.json);
	const client = await connectClient(parsed.options, context);

	if (action === "list" || action === "ls") {
		const enabled = parsed.options.enabled
			? true
			: parsed.options.disabled
				? false
				: undefined;
		const subs = await client.eventBus.listSubscriptions({
			domain: stringOption(parsed.options, "domain"),
			targetType: stringOption(parsed.options, "target-type") as
				| EventTargetType
				| undefined,
			enabled,
		});
		if (asJson) {
			log(JSON.stringify(subs, null, 2));
			return;
		}
		if (subs.length === 0) {
			log("暂无事件订阅规则。");
			return;
		}
		log(
			formatTable(
				subs.map((s) => ({
					name: s.name,
					status: s.enabled ? "enabled" : "disabled",
					domain: s.domain,
					topics: s.topicPatterns.join(", "),
					target: s.targetType,
					debounce: `${s.cooldownSec}s(${s.cooldownScope ?? "dedupeKey"}) / settle=${s.settleSec ?? 0}s / ${s.consecutiveHits}x`,
					ordered: s.orderedBySubject ? "yes" : "no",
				})),
				["name", "status", "domain", "topics", "target", "debounce", "ordered"],
			),
		);
		return;
	}

	if (action === "get") {
		const idOrName = parsed.positionals[0];
		if (!idOrName) throw new Error("用法: vcpdeck event sub get <idOrName>");
		const sub = await client.eventBus.getSubscription(idOrName);
		log(JSON.stringify(sub, null, 2));
		return;
	}

	if (action === "create" || action === "add") {
		const name = parsed.positionals[0] ?? stringOption(parsed.options, "name");
		if (!name) {
			throw new Error("缺少订阅名称：vcpdeck event sub create <name> --topics=... --target-type=...");
		}
		const topicPatterns = splitCsv(stringOption(parsed.options, "topics"));
		if (!topicPatterns || topicPatterns.length === 0) {
			throw new Error("缺少 --topics=<a,b>");
		}
		const targetType = stringOption(parsed.options, "target-type") as
			| EventTargetType
			| undefined;
		if (!targetType) {
			throw new Error("缺少 --target-type=a2a_agent|pull_queue|webhook|notification");
		}

		const condition = (await parseJsonObjectOption(
			parsed.options,
			"condition",
		)) as EventCondition | undefined;
		const targetConfig = await resolveTargetConfig(targetType, parsed.options);
		const input: CreateEventSubscriptionInput = {
			name,
			enabled: parsed.options.disabled ? false : true,
			domain: stringOption(parsed.options, "domain"),
			topicPatterns,
			condition,
			cooldownSec: parseIntOption(parsed.options, "cooldown", true),
			cooldownScope: stringOption(parsed.options, "cooldown-scope") as
				| EventCooldownScope
				| undefined,
			consecutiveHits: parseIntOption(parsed.options, "consecutive"),
			orderedBySubject: Boolean(parsed.options.ordered),
			settleSec: parseIntOption(parsed.options, "settle", true),
			targetType,
			targetConfig,
			maxAttempts: parseIntOption(parsed.options, "max-attempts"),
		};
		const created = await client.eventBus.createSubscription(input);
		if (asJson) {
			log(JSON.stringify(created, null, 2));
			return;
		}
		log(`已创建订阅 ${created.name} (${created.id}) -> ${created.targetType} [${created.domain}]`);
		return;
	}

	if (action === "update" || action === "enable" || action === "disable") {
		const idOrName = parsed.positionals[0];
		if (!idOrName) {
			throw new Error(`用法: vcpdeck event sub ${action} <idOrName>`);
		}
		const input: UpdateEventSubscriptionInput = {};
		if (action === "enable" || parsed.options.enable) input.enabled = true;
		if (action === "disable" || parsed.options.disable) input.enabled = false;
		const newName = stringOption(parsed.options, "name");
		if (newName) input.name = newName;
		const domain = stringOption(parsed.options, "domain");
		if (domain) input.domain = domain;
		const topics = splitCsv(stringOption(parsed.options, "topics"));
		if (topics && topics.length > 0) input.topicPatterns = topics;
		const condition = (await parseJsonObjectOption(
			parsed.options,
			"condition",
		)) as EventCondition | undefined;
		if (condition) input.condition = condition;
		const cooldownSec = parseIntOption(parsed.options, "cooldown", true);
		if (cooldownSec !== undefined) input.cooldownSec = cooldownSec;
		const settleSec = parseIntOption(parsed.options, "settle", true);
		if (settleSec !== undefined) input.settleSec = settleSec;
		const cooldownScope = stringOption(parsed.options, "cooldown-scope") as
			| EventCooldownScope
			| undefined;
		if (cooldownScope) input.cooldownScope = cooldownScope;
		const consecutiveHits = parseIntOption(parsed.options, "consecutive");
		if (consecutiveHits !== undefined) input.consecutiveHits = consecutiveHits;
		if (parsed.options.ordered) input.orderedBySubject = true;
		if (parsed.options.unordered) input.orderedBySubject = false;
		const maxAttempts = parseIntOption(parsed.options, "max-attempts");
		if (maxAttempts !== undefined) input.maxAttempts = maxAttempts;
		const targetConfig = await parseJsonObjectOption(
			parsed.options,
			"target-config",
		);
		if (targetConfig) {
			input.targetConfig = targetConfig as unknown as EventTargetConfig;
		}

		const updated = await client.eventBus.updateSubscription(idOrName, input);
		if (asJson) {
			log(JSON.stringify(updated, null, 2));
			return;
		}
		log(`已更新订阅 ${updated.name} (${updated.enabled ? "启用" : "停用"})`);
		return;
	}

	if (action === "delete" || action === "rm") {
		const idOrName = parsed.positionals[0];
		if (!idOrName) throw new Error("用法: vcpdeck event sub delete <idOrName>");
		const result = await client.eventBus.deleteSubscription(idOrName);
		if (asJson) {
			log(JSON.stringify(result, null, 2));
			return;
		}
		log(`已删除订阅 ${idOrName} (${result.id})`);
		return;
	}

	if (action === "preview") {
		const eventId = stringOption(parsed.options, "event-id");
		const rawSampleEvent = stringOption(parsed.options, "sample-event");
		const sampleEvent = rawSampleEvent
			? ((await parseJsonOrAtFile(
					rawSampleEvent,
					"sample-event",
				)) as PreviewSubscriptionInput["sampleEvent"])
			: undefined;
		if (!eventId && !sampleEvent) {
			throw new Error("用法: vcpdeck event sub preview [--event-id=<id> | --sample-event=<json|@file>] ...");
		}
		const targetType = (stringOption(parsed.options, "target-type") as
			| EventTargetType
			| undefined) ?? "notification";
		const topicPatterns = splitCsv(stringOption(parsed.options, "topics")) ?? ["*"];
		const condition = (await parseJsonObjectOption(
			parsed.options,
			"condition",
		)) as EventCondition | undefined;
		const targetConfig = await resolveTargetConfig(targetType, parsed.options);
		const result = await client.eventBus.previewSubscription({
			...(eventId ? { eventId } : {}),
			...(sampleEvent ? { sampleEvent } : {}),
			domain: stringOption(parsed.options, "domain"),
			topicPatterns,
			condition,
			targetType,
			targetConfig,
		});
		if (asJson) {
			log(JSON.stringify(result, null, 2));
			return;
		}
		log(
			`匹配结果: ${result.matched ? "MATCHED" : "NOT MATCHED"} (domain=${result.domainMatched}, topic=${result.topicMatched}, condition=${result.conditionMatched})`,
		);
		if (result.renderedNotification) {
			const n = result.renderedNotification;
			log(
				`通知渠道: ${n.channel} | 级别: ${n.level}${n.skipped ? " | [SKIPPED: empty body]" : ""}${n.quietHoursApplied ? ` | [QUIET HOURS: ${n.quietHoursApplied}]` : ""}`,
			);
			if (n.title) log(`标题: ${n.title}`);
			log(`正文: ${n.body}`);
			if (n.tags?.length) log(`标签: ${n.tags.join(", ")}`);
			if (n.clickUrl) log(`跳转: ${n.clickUrl}`);
		} else if (result.renderedPrompt !== undefined) {
			log(`渲染 Prompt: ${result.renderedPrompt}`);
		}
		return;
	}
	throw new Error(`未知 event sub 子命令: ${action}\n\n${eventUsage()}`);
}

export async function runEventBusCommand(
	subcommand: string | undefined,
	argv: string[],
	context: EventBusCommandContext = {},
): Promise<void> {
	const log = context.log ?? console.log;
	if (!subcommand || subcommand === "--help" || subcommand === "-h" || hasHelp(argv)) {
		log(eventUsage());
		return;
	}

	if (subcommand === "sub" || subcommand === "subs" || subcommand === "subscription") {
		const [action, ...rest] = argv;
		await runSubCommand(action, rest, context, log);
		return;
	}

	const parsed = parseCommandArgs(argv, EVENT_OPTION_SCHEMA);
	const asJson = Boolean(parsed.options.json);
	const client = await connectClient(parsed.options, context);

	if (subcommand === "emit" || subcommand === "publish") {
		const type = parsed.positionals[0] ?? stringOption(parsed.options, "type");
		if (!type) {
			throw new Error("用法: vcpdeck event emit <type> [--domain=<d>] [--payload=<json>]");
		}
		const payload = await parseJsonObjectOption(
			parsed.options,
			"payload",
			"payload-file",
		);
		const input: PublishEventInput = {
			domain: stringOption(parsed.options, "domain"),
			type,
			source: stringOption(parsed.options, "source") ?? "cli",
			severity: stringOption(parsed.options, "severity") as
				| EventSeverity
				| undefined,
			subject: stringOption(parsed.options, "subject"),
			dedupeKey: stringOption(parsed.options, "dedupe-key"),
			idempotencyKey: stringOption(parsed.options, "idempotency-key"),
			correlationId: stringOption(parsed.options, "correlation-id"),
			causationId: stringOption(parsed.options, "causation-id"),
			hopCount: parseIntOption(parsed.options, "hop", true),
			payload,
		};
		const result = await client.eventBus.publish(input);
		if (asJson) {
			log(JSON.stringify(result, null, 2));
			return;
		}
		log(
			`事件已发布: ${result.event.id} [${result.event.domain}/${result.event.type}]` +
				(result.deduplicated
					? " (幂等复用)"
					: ` · 命中订阅 ${result.matchedSubscriptions} · 生成投递 ${result.createdDeliveries}`),
		);
		return;
	}

	if (subcommand === "list" || subcommand === "ls") {
		const res = await client.eventBus.listEvents({
			domain: stringOption(parsed.options, "domain"),
			type: stringOption(parsed.options, "type"),
			source: stringOption(parsed.options, "source"),
			subject: stringOption(parsed.options, "subject"),
			severity: stringOption(parsed.options, "severity") as
				| EventSeverity
				| undefined,
			since: stringOption(parsed.options, "since"),
			page: parseIntOption(parsed.options, "page"),
			pageSize: parseIntOption(parsed.options, "page-size"),
		});
		if (asJson) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		if (res.data.length === 0) {
			log("暂无匹配事件。");
			return;
		}
		log(
			formatTable(
				res.data.map((e) => ({
					id: e.id,
					time: e.occurredAt,
					domain: e.domain,
					type: e.type,
					severity: e.severity,
					subject: e.subject ?? "-",
					source: e.source,
				})),
				["id", "time", "domain", "type", "severity", "subject", "source"],
			),
		);
		return;
	}

	if (subcommand === "get") {
		const eventId = parsed.positionals[0];
		if (!eventId) throw new Error("用法: vcpdeck event get <eventId>");
		const ev = await client.eventBus.getEvent(eventId);
		log(JSON.stringify(ev, null, 2));
		return;
	}

	if (subcommand === "deliveries") {
		const res = await client.eventBus.listDeliveries({
			eventId: stringOption(parsed.options, "event-id"),
			subscriptionId: stringOption(parsed.options, "sub-id"),
			status: stringOption(parsed.options, "status") as
				| EventDeliveryStatus
				| undefined,
			targetType: stringOption(parsed.options, "target-type") as
				| EventTargetType
				| undefined,
			page: parseIntOption(parsed.options, "page"),
			pageSize: parseIntOption(parsed.options, "page-size"),
		});
		if (asJson) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		if (res.data.length === 0) {
			log("暂无投递记录。");
			return;
		}
		log(
			formatTable(
				res.data.map((d) => ({
					deliveryId: d.id,
					sub: d.subscriptionName ?? d.subscriptionId,
					target: d.targetType,
					status: d.status,
					attempts: String(d.attempts),
					eventId: d.eventId,
					error: d.lastError ?? "-",
				})),
				["deliveryId", "sub", "target", "status", "attempts", "eventId", "error"],
			),
		);
		return;
	}

	if (subcommand === "pull") {
		const queue = parsed.positionals[0];
		if (!queue) {
			throw new Error("用法: vcpdeck event pull <queue> [--limit=<n>] [--lease=<sec>] [--consumer=<name>]");
		}
		const res = await client.eventBus.pull(queue, {
			limit: parseIntOption(parsed.options, "limit"),
			leaseSec: parseIntOption(parsed.options, "lease"),
			consumer: stringOption(parsed.options, "consumer"),
		});
		if (asJson) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		if (res.deliveries.length === 0) {
			log(`队列 ${res.queue} 当前无待消费事件。`);
			return;
		}
		log(
			formatTable(
				res.deliveries.map((d) => ({
					deliveryId: d.deliveryId,
					type: d.event.type,
					domain: d.event.domain,
					subject: d.event.subject ?? "-",
					attempts: String(d.attempts),
					leaseExpires: d.leaseExpiresAt,
				})),
				["deliveryId", "type", "domain", "subject", "attempts", "leaseExpires"],
			),
		);
		return;
	}

	if (subcommand === "ack") {
		const deliveryId = parsed.positionals[0];
		if (!deliveryId) throw new Error("用法: vcpdeck event ack <deliveryId> [--summary=<text>]");
		const res = await client.eventBus.ack(deliveryId, {
			summary: stringOption(parsed.options, "summary"),
		});
		if (asJson) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已 ACK 投递 ${res.id} (status=${res.status})`);
		return;
	}

	if (subcommand === "nack") {
		const deliveryId = parsed.positionals[0];
		if (!deliveryId) {
			throw new Error("用法: vcpdeck event nack <deliveryId> [--error=<text>] [--retry-after=<sec>] [--dead]");
		}
		const res = await client.eventBus.nack(deliveryId, {
			error: stringOption(parsed.options, "error"),
			retryAfterSec: parseIntOption(parsed.options, "retry-after", true),
			dead: Boolean(parsed.options.dead),
		});
		if (asJson) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已 NACK 投递 ${res.id} (status=${res.status}${res.nextRetryAt ? `, nextRetryAt=${res.nextRetryAt}` : ""})`);
		return;
	}

	if (subcommand === "replay") {
		const deliveryId = parsed.positionals[0];
		if (!deliveryId) throw new Error("用法: vcpdeck event replay <deliveryId>");
		const res = await client.eventBus.replay(deliveryId);
		if (asJson) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已重放投递 ${res.id} (status=${res.status})`);
		return;
	}

	if (subcommand === "probe") {
		const action = parsed.positionals[0] ?? "get";
		if (action === "get") {
			const cfg = await client.eventBus.getProbeConfig();
			if (asJson) {
				log(JSON.stringify(cfg, null, 2));
				return;
			}
			log(
				formatTable(
					[
						{
							enabled: String(cfg.enabled),
							lifecycle: String(cfg.clientLifecycleEnabled),
							cpu: `${cfg.cpuHighEnabled ? "on" : "off"} (${cfg.cpuThreshold}%/${cfg.cpuCriticalThreshold}%)`,
							mem: `${cfg.memHighEnabled ? "on" : "off"} (${cfg.memThreshold}%/${cfg.memCriticalThreshold}%)`,
							disk: `${cfg.diskHighEnabled ? "on" : "off"} (${cfg.diskThreshold}%/${cfg.diskCriticalThreshold}%, min=${cfg.diskMinTotalMB}MB)`,
							hysteresis: `${cfg.hysteresisPercent}%`,
							cooldown: `${cfg.rearmCooldownSec}s`,
							scope: `${cfg.clientScope}${cfg.clientIds.length ? `(${cfg.clientIds.length})` : ""}`,
							retention: `sys=${cfg.systemRetentionDays}d, def=${cfg.defaultRetentionDays}d`,
						},
					],
					[
						"enabled",
						"lifecycle",
						"cpu",
						"mem",
						"disk",
						"hysteresis",
						"cooldown",
						"scope",
						"retention",
					],
				),
			);
			return;
		}
		if (action === "set") {
			const patch: UpdateEventProbeConfigInput = {};
			if (parsed.options.enable) patch.enabled = true;
			if (parsed.options.disable) patch.enabled = false;
			if (parsed.options.lifecycle) patch.clientLifecycleEnabled = true;
			if (parsed.options["no-lifecycle"]) patch.clientLifecycleEnabled = false;
			if (parsed.options["cpu-probe"]) patch.cpuHighEnabled = true;
			if (parsed.options["no-cpu-probe"]) patch.cpuHighEnabled = false;
			if (parsed.options["mem-probe"]) patch.memHighEnabled = true;
			if (parsed.options["no-mem-probe"]) patch.memHighEnabled = false;
			if (parsed.options["disk-probe"]) patch.diskHighEnabled = true;
			if (parsed.options["no-disk-probe"]) patch.diskHighEnabled = false;
			const cpuTh = parseIntOption(parsed.options, "cpu-threshold");
			if (cpuTh !== undefined) patch.cpuThreshold = cpuTh;
			const cpuCrit = parseIntOption(parsed.options, "cpu-critical");
			if (cpuCrit !== undefined) patch.cpuCriticalThreshold = cpuCrit;
			const memTh = parseIntOption(parsed.options, "mem-threshold");
			if (memTh !== undefined) patch.memThreshold = memTh;
			const memCrit = parseIntOption(parsed.options, "mem-critical");
			if (memCrit !== undefined) patch.memCriticalThreshold = memCrit;
			const diskTh = parseIntOption(parsed.options, "disk-threshold");
			if (diskTh !== undefined) patch.diskThreshold = diskTh;
			const diskCrit = parseIntOption(parsed.options, "disk-critical");
			if (diskCrit !== undefined) patch.diskCriticalThreshold = diskCrit;
			const diskMinMb = parseIntOption(parsed.options, "disk-min-mb", true);
			if (diskMinMb !== undefined) patch.diskMinTotalMB = diskMinMb;
			if (parsed.options["disk-ignore-mounts"] !== undefined) {
				const rawMounts = stringOption(parsed.options, "disk-ignore-mounts");
				patch.diskIgnoreMounts = rawMounts ? splitCsv(rawMounts) ?? [] : [];
			}
			const diskCooldown = parseIntOption(
				parsed.options,
				"disk-rearm-cooldown",
				true,
			);
			if (diskCooldown !== undefined) patch.diskRearmCooldownSec = diskCooldown;
			const hyst = parseIntOption(parsed.options, "hysteresis", true);
			if (hyst !== undefined) patch.hysteresisPercent = hyst;
			const cooldown = parseIntOption(parsed.options, "rearm-cooldown", true);
			if (cooldown !== undefined) patch.rearmCooldownSec = cooldown;
			if (parsed.options.recovered) patch.emitRecovered = true;
			if (parsed.options["no-recovered"]) patch.emitRecovered = false;
			const scope = stringOption(parsed.options, "scope");
			if (scope !== undefined) patch.clientScope = scope as EventProbeClientScope;
			if (parsed.options.clients !== undefined) {
				const rawClients = stringOption(parsed.options, "clients");
				patch.clientIds = rawClients ? splitCsv(rawClients) ?? [] : [];
			}
			const sysRet = parseIntOption(parsed.options, "system-retention");
			if (sysRet !== undefined) patch.systemRetentionDays = sysRet;
			const defRet = parseIntOption(parsed.options, "default-retention");
			if (defRet !== undefined) patch.defaultRetentionDays = defRet;

			const cfg = await client.eventBus.updateProbeConfig(patch);
			if (asJson) {
				log(JSON.stringify(cfg, null, 2));
				return;
			}
			log(
				`已更新探针配置：enabled=${cfg.enabled}, scope=${cfg.clientScope}, cpu=${cfg.cpuThreshold}%, mem=${cfg.memThreshold}%, cooldown=${cfg.rearmCooldownSec}s`,
			);
			return;
		}
		throw new Error(`未知 event probe 子动作: ${action}（支持 get / set）`);
	}

	if (subcommand === "prune") {
		const res = await client.eventBus.pruneEvents({
			domain: stringOption(parsed.options, "domain"),
			type: stringOption(parsed.options, "type"),
			beforeDays: parseIntOption(parsed.options, "before-days", true),
		});
		if (asJson) {
			log(JSON.stringify(res, null, 2));
			return;
		}
		log(`已清理 ${res.deletedCount} 条历史领域事件。`);
		return;
	}

	if (subcommand === "catalog") {
		const catalog = await client.eventBus.getCatalog();
		if (asJson) {
			log(JSON.stringify(catalog, null, 2));
			return;
		}
		const section = stringOption(parsed.options, "section") ?? "all";
		if (section === "all" || section === "domains") {
			log("=== 业务区（Domains） ===");
			if (catalog.domains.length === 0) {
				log("暂无业务区记录。");
			} else {
				log(
					formatTable(
						catalog.domains.map((d) => ({
							domain: d.domain,
							events: String(d.eventCount),
							subs: `${d.enabledSubscriptionCount}/${d.subscriptionCount}`,
							types: String(d.typeCount),
							sources: String(d.sourceCount),
							lastEventAt: d.lastEventAt ?? "-",
							description: d.description ?? "-",
						})),
						[
							"domain",
							"events",
							"subs",
							"types",
							"sources",
							"lastEventAt",
							"description",
						],
					),
				);
			}
		}
		if (section === "all" || section === "sources") {
			log("=== 生产端（Sources） ===");
			if (catalog.sources.length === 0) {
				log("暂无生产端记录。");
			} else {
				log(
					formatTable(
						catalog.sources.map((s) => ({
							source: s.source,
							kind: s.builtin
								? "builtin"
								: s.registered
									? "registered"
									: "observed",
							events: String(s.eventCount),
							recent24h: String(s.recent24hCount),
							domains: s.domains.join(",") || "-",
							lastEventAt: s.lastEventAt ?? "-",
							description: s.description ?? "-",
						})),
						[
							"source",
							"kind",
							"events",
							"recent24h",
							"domains",
							"lastEventAt",
							"description",
						],
					),
				);
			}
		}
		if (section === "types") {
			log("=== 主题目录（Types） ===");
			if (catalog.types.length === 0) {
				log("暂无主题记录。");
			} else {
				log(
					formatTable(
						catalog.types.map((t) => ({
							domain: t.domain,
							type: t.type,
							events: String(t.eventCount),
							severity: t.lastSeverity ?? "-",
							sources: t.sources.join(",") || "-",
							description: t.description ?? "-",
						})),
						[
							"domain",
							"type",
							"events",
							"severity",
							"sources",
							"description",
						],
					),
				);
			}
		}
		return;
	}

	if (subcommand === "annotate") {
		const targetType = parsed.positionals[0] as EventCatalogTargetType | undefined;
		const targetKey = parsed.positionals[1];
		const description = stringOption(parsed.options, "desc") ?? "";
		if (!targetType || !targetKey) {
			throw new Error(
				"用法: vcpdeck event annotate <domain|source|type> <key> --desc=<text>",
			);
		}
		const saved = await client.eventBus.upsertCatalogAnnotation({
			targetType,
			targetKey,
			description,
			...(parsed.options.register ? { keepEmpty: true } : {}),
		});
		if (asJson) {
			log(JSON.stringify(saved, null, 2));
			return;
		}
		log(
			saved.description
				? `已更新目录备注：${saved.targetType}:${saved.targetKey} -> ${saved.description}`
				: parsed.options.register
					? `已预登记目录项：${saved.targetType}:${saved.targetKey}`
					: `已清空目录备注：${saved.targetType}:${saved.targetKey}`,
		);
		return;
	}

	throw new Error(`未知 event 子命令: ${subcommand}\n\n${eventUsage()}`);
}
