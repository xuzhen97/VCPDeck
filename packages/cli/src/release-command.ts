import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { VcpDeckApiError, type VcpDeckClient } from "@vcpdeck/sdk";
import {
	RELEASE_NOTES_MAX_LENGTH,
	REQUIRED_RELEASE_PLATFORMS,
	ReleaseClientState,
	ReleaseStatus,
	parseMuslPtyBuildMeta,
	parseReleaseNotes,
	parseReleaseScope,
	parseReleaseSignableManifest,
	selectLatestCatchUpTarget,
	type ReleaseArtifactKind,
	type ReleaseBaselineVariant,
	type ReleaseInfo,
	type ReleasePlatform,
	type ReleaseScope,
} from "@vcpdeck/shared";
import { createAuthenticatedClient } from "./authenticated-client.js";
import { resolveClientId } from "./client-resolver.js";
import { parseCommandArgs, stringOption } from "./arguments.js";
import type { ConfigPaths } from "./config.js";
import {
	formatEnvironmentSummary,
	resolveEnvironment,
	type ResolvedEnvironment,
} from "./environment.js";
import { formatTable } from "./table.js";

const VERSION_RE =
	/^vcpdeck-(\d+\.\d+\.\d+)-(linux-x64-musl|win-x64|linux-x64|universal)(?:-delta-(\d+\.\d+\.\d+))?\.zip$/;
const VERSION_INPUT_RE = /^\d+\.\d+\.\d+$/;
const DEFAULT_WAIT_TIMEOUT_SECONDS = 1_800;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

// 阿里云盘 OSS 对同一文件启用顺序分片约束（PartNotSequential），单文件默认按序串行直传；
// 跨文件增量包仍通过 PRE_FULL_UPLOAD_CONCURRENCY 保持 3 路并发。
const DEFAULT_PART_UPLOAD_CONCURRENCY = 1;
const PRE_FULL_UPLOAD_CONCURRENCY = 3;

export interface ReleaseCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
	pollIntervalMs?: number;
	requestTimeoutMs?: number;
	/** Release 直传 Provider 时使用；测试可注入。 */
	directFetch?: typeof globalThis.fetch;
	/** 分片重试退避；测试可缩短。 */
	directRetryDelayMs?: number;
	/** 直传分片并发数；默认 1（阿里云盘 OSS PartNotSequential 要求单文件按序上传），测试可覆盖。 */
	partConcurrency?: number;
}

interface ReleaseClientCounts {
	done: number;
	failed: number;
	updating: number;
	pending: number;
}

/** 执行 Release 命令组。 */
export async function runReleaseCommand(
	subcommand: string | undefined,
	argv: string[],
	context: ReleaseCommandContext = {},
): Promise<void> {
	if (subcommand === "list") {
		await runListReleases(argv, context);
		return;
	}
	if (subcommand === "upload") {
		await runUploadCommand(argv, context);
		return;
	}
	if (subcommand === "status" || subcommand === "wait") {
		await runInspectCommand(subcommand, argv, context);
		return;
	}
	if (subcommand === "retry") {
		await runRetryCommand(argv, context);
		return;
	}
	if (subcommand === "signing-status") {
		await runSigningStatusCommand(argv, context);
		return;
	}
	if (subcommand === "seed-musl-pty") {
		await runSeedMuslPtyCommand(argv, context);
		return;
	}
	throw new Error(releaseUsage());
}

function releaseUsage(): string {
	return [
		"Release 命令:",
		"  vcpdeck release list [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck release status <version> [--env=<name>] [--json]",
		"  vcpdeck release wait <version> [--env=<name>] [--timeout=<seconds>]",
		"  vcpdeck release retry <client> [--version=<version>] [--env=<name>] [--json]",
		"  vcpdeck release signing-status [--env=<name>] [--json]",
		"  vcpdeck release seed-musl-pty [<dir>] [--env=<name>] [--json]",
		"  vcpdeck release upload <universal.zip | win-x64.zip linux-x64.zip> [--scope=all|server-only] [--notes=<text> | --notes-file=<path>] [--env=<name>] [--wait] [--timeout=<seconds>]",
		"  兼容直连: 添加 --server=<url> [--username=<name> --password=<value>]",
	].join("\n");
}

/**
 * 人工强制重试某个客户端的补更。
 * 省略 `--version` 时使用当前补更目标（双平台构件齐备且已进入客户端更新阶段或已完成）。
 */
async function runRetryCommand(
	argv: string[],
	context: ReleaseCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: [
			"env",
			"environment",
			"server",
			"username",
			"password",
			"version",
		],
		boolean: ["json"],
	});
	if (positionals.length !== 1) throw new Error(releaseUsage());
	const version = stringOption(options, "version");
	if (version !== undefined && !VERSION_INPUT_RE.test(version)) {
		throw new Error(`版本号格式非法: ${version}`);
	}
	const environment = await resolveCommandEnvironment(options, context);
	const log = context.log ?? console.log;
	log(formatEnvironmentSummary(environment));
	const client = await createAuthenticatedClient(environment);
	const clientId = await resolveClientId(positionals[0], client);
	const targetVersion = version ?? (await resolveCatchUpTargetVersion(client));
	const result = await client.releases.retryClient(targetVersion, clientId);
	if (options.json) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	log(
		[
			`环境: ${environment.name}`,
			`机器: ${positionals[0]}`,
			`目标版本: ${result.version}`,
			"已触发补更；终态以该机器重新注册的版本为准，可用 release status 核对。",
		].join("\n"),
	);
}

/** 读取当前补更目标版本；没有可用目标时明确失败。 */
async function resolveCatchUpTargetVersion(
	client: VcpDeckClient,
): Promise<string> {
	const result = await client.releases.list({ page: 1, pageSize: 100 });
	const target = selectLatestCatchUpTarget(result.data);
	if (!target) {
		throw new Error(
			"当前没有可用的补更目标；请用 --version=<version> 显式指定版本",
		);
	}
	return target.version;
}

async function runUploadCommand(
	argv: string[],
	context: ReleaseCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: [
			"env",
			"environment",
			"server",
			"username",
			"password",
			"timeout",
			"scope",
			"notes",
			"notes-file",
		],
		boolean: ["wait"],
	});
	if (positionals.length < 1) throw new Error(releaseUsage());
	validateArchives(positionals);
	if (!options.wait && options.timeout !== undefined) {
		throw new Error("--timeout 仅与 --wait 一起使用");
	}
	const version = platformOfFile(positionals[0]).version;
	const scope = parseReleaseScope(stringOption(options, "scope"));
	const log = context.log ?? console.log;
	const notes = await resolveUploadNotes(
		version,
		options,
		context.paths?.cwd ?? process.cwd(),
		log,
	);
	const environment = await resolveCommandEnvironment(options, context);
	const client = await uploadRelease(
		positionals,
		environment,
		log,
		context,
		notes,
		scope,
	);
	if (options.wait) {
		await waitForRelease(
			client,
			version,
			parseTimeoutSeconds(options),
			log,
			context,
		);
	} else {
		log(
			"[vcpdeck] 上传成功不代表更新完成；使用 release wait <version> 或上传时添加 --wait 验收终态",
		);
	}
}

/**
 * 解析本次发版说明：优先读取显式 --notes / --notes-file；
 * 均未提供时尝试从当前目录 CHANGELOG.md 提取对应版本小节，缺失则留空不阻塞上传。
 */
async function resolveUploadNotes(
	version: string,
	options: Record<string, string | true>,
	cwd: string,
	log: (message: string) => void,
): Promise<string | undefined> {
	const inlineNotes = stringOption(options, "notes");
	const notesFile = stringOption(options, "notes-file");
	if (inlineNotes !== undefined && notesFile !== undefined) {
		throw new Error("--notes 与 --notes-file 不能同时使用");
	}
	if (inlineNotes !== undefined) {
		const parsed = parseReleaseNotes(inlineNotes);
		if (!parsed) throw new Error("--notes 不能为空");
		return parsed;
	}
	if (notesFile !== undefined) {
		const content = await readFile(notesFile, "utf8");
		const parsed = parseReleaseNotes(content);
		if (!parsed) throw new Error("--notes-file 文件内容不能为空");
		return parsed;
	}
	try {
		const changelog = await readFile(join(cwd, "CHANGELOG.md"), "utf8");
		const extracted = extractChangelogSection(changelog, version);
		if (!extracted) return undefined;
		const truncated = truncateReleaseNotes(
			extracted,
			RELEASE_NOTES_MAX_LENGTH,
		);
		log(`[vcpdeck] 已从 CHANGELOG.md 提取 ${version} 发版说明`);
		return truncated;
	} catch {
		return undefined;
	}
}

/** 从 Keep a Changelog 风格文档提取指定版本 `## [x.y.z]` 小节正文。 */
function extractChangelogSection(
	markdown: string,
	version: string,
): string | undefined {
	const escaped = version.replaceAll(".", "\\.");
	const headerRe = new RegExp(`^##\\s+\\[${escaped}\\](?:\\s|$)`);
	const lines = markdown.split(/\r?\n/);
	let start = -1;
	for (let i = 0; i < lines.length; i += 1) {
		if (headerRe.test(lines[i] ?? "")) {
			start = i + 1;
			break;
		}
	}
	if (start === -1) return undefined;
	const section: string[] = [];
	for (let i = start; i < lines.length; i += 1) {
		const line = lines[i] ?? "";
		if (/^##\s+/.test(line)) break;
		section.push(line);
	}
	const body = section.join("\n").trim();
	return body || undefined;
}

function truncateReleaseNotes(notes: string, maxLength: number): string {
	if (notes.length <= maxLength) return notes;
	const sliced = notes.slice(0, maxLength - 1);
	const lastNewline = sliced.lastIndexOf("\n");
	const prefix = lastNewline > maxLength / 2 ? sliced.slice(0, lastNewline) : sliced;
	return `${prefix.trimEnd()}…`;
}

async function runListReleases(
	argv: string[],
	context: ReleaseCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: [
			"env",
			"environment",
			"server",
			"username",
			"password",
			"page",
			"page-size",
		],
		boolean: ["json"],
	});
	if (positionals.length > 0) throw new Error(releaseUsage());
	const page = parsePositiveIntOption(stringOption(options, "page"), "page");
	const pageSize = parsePositiveIntOption(
		stringOption(options, "page-size"),
		"page-size",
		100,
	);
	const environment = await resolveCommandEnvironment(options, context);
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	const result = await client.releases.list({
		...(page === undefined ? {} : { page }),
		...(pageSize === undefined ? {} : { pageSize }),
	});
	if (options.json === true) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	log(formatEnvironmentSummary(environment));
	log(
		`共 ${result.total} 条发版记录（第 ${result.page}/${Math.max(1, result.totalPages)} 页，每页 ${result.pageSize} 条）`,
	);
	if (result.data.length === 0) {
		log("暂无发版记录。");
		return;
	}
	log(
		formatTable(
			result.data.map((item) => ({
				version: item.version,
				scope: item.scope ?? "all",
				status: item.status,
				created_at: item.createdAt,
				notes: formatNotePreview(item.notes),
			})),
			["version", "scope", "status", "created_at", "notes"],
		),
	);
}

function parsePositiveIntOption(
	raw: string | undefined,
	name: string,
	max?: number,
): number | undefined {
	if (raw === undefined) return undefined;
	const parsed = Number(raw);
	if (
		!Number.isInteger(parsed) ||
		parsed < 1 ||
		(max !== undefined && parsed > max)
	) {
		throw new Error(
			max !== undefined
				? `--${name} 必须是 1-${max} 之间的整数`
				: `--${name} 必须是不小于 1 的整数`,
		);
	}
	return parsed;
}

function formatNotePreview(notes: string | null | undefined): string {
	if (!notes) return "-";
	const singleLine = notes.replace(/\s+/g, " ").trim();
	if (!singleLine) return "-";
	return singleLine.length <= 48
		? singleLine
		: `${singleLine.slice(0, 47).trimEnd()}…`;
}

async function runInspectCommand(
	subcommand: "status" | "wait",
	argv: string[],
	context: ReleaseCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: [
			"env",
			"environment",
			"server",
			"username",
			"password",
			...(subcommand === "wait" ? ["timeout"] : []),
		],
		...(subcommand === "status" ? { boolean: ["json"] } : {}),
	});
	if (positionals.length !== 1 || !VERSION_INPUT_RE.test(positionals[0])) {
		throw new Error(releaseUsage());
	}
	const environment = await resolveCommandEnvironment(options, context);
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	if (subcommand === "wait") {
		log(formatEnvironmentSummary(environment));
		await waitForRelease(
			client,
			positionals[0],
			parseTimeoutSeconds(options),
			log,
			context,
		);
		return;
	}
	const snapshot = await readReleaseSnapshot(
		client,
		positionals[0],
		context.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
	);
	if (!snapshot.release) throw new Error(`Release 不存在: ${positionals[0]}`);
	if (options.json === true) {
		log(JSON.stringify(snapshot, null, 2));
		return;
	}
	log(formatEnvironmentSummary(environment));
	log(
		formatReleaseSummary(
			snapshot.release,
			snapshot.serverVersion,
			await readClientNames(client),
		),
	);
}

async function resolveCommandEnvironment(
	options: Record<string, string | true>,
	context: ReleaseCommandContext,
): Promise<ResolvedEnvironment> {
	const environment = exclusiveAlias(options, "env", "environment");
	const server = stringOption(options, "server");
	const username = stringOption(options, "username");
	const password = stringOption(options, "password");
	if (!server && (username || password)) {
		throw new Error("--username/--password 只用于 --server 直连模式");
	}
	return resolveEnvironment({
		environment,
		server,
		username,
		password,
		paths: context.paths,
		processEnv: context.processEnv,
	});
}

async function uploadRelease(
	zipPaths: string[],
	environment: ResolvedEnvironment,
	log: (message: string) => void,
	context: ReleaseCommandContext,
	notes?: string,
	scope?: ReleaseScope,
): Promise<VcpDeckClient> {
	log(formatEnvironmentSummary(environment));
	const client = await createAuthenticatedClient(environment);
	const archives = zipPaths.map(platformOfFile);
	const expectedFromVersions = [
		...new Set(
			archives
				.filter((archive) => archive.artifactKind === "delta")
				.map((archive) => archive.fromVersion),
		),
	].sort();
	let firstFullPending = true;
	// musl 全量先传、增量次之（有界并发）、双平台 full 最后：常规编排在双平台齐备时才启动，
	// 因此必须等前置组全部完成再传 full，确保 candidates 齐备且首个 full 稳定声明 expectedFromVersions。
	const ordered = zipPaths
		.map((zipPath, index) => ({ zipPath, index, archive: archives[index] }))
		.sort(
			(a, b) =>
				uploadOrderRank(a.archive) - uploadOrderRank(b.archive) ||
				a.index - b.index,
		);
	const muslItems = ordered.filter(
		({ archive }) => uploadOrderRank(archive) === 0,
	);
	const deltaItems = ordered.filter(
		({ archive }) => uploadOrderRank(archive) === 1,
	);
	const fullItems = ordered.filter(
		({ archive }) => uploadOrderRank(archive) === 2,
	);
	const scopeOption = scope === "server-only" ? { scope } : {};
	for (const { zipPath, archive } of muslItems) {
		await uploadOne(client, zipPath, log, context, {
			...archive,
			...scopeOption,
		});
	}
	if (deltaItems.length > 0) {
		let deltaIndex = 0;
		const workers = Array.from(
			{ length: Math.min(PRE_FULL_UPLOAD_CONCURRENCY, deltaItems.length) },
			async () => {
				while (nextDeltaIndexAvailable()) {
					const { zipPath, archive } = deltaItems[deltaIndex++];
					await uploadOne(client, zipPath, log, context, {
						...archive,
						...scopeOption,
					});
				}
			},
		);
		function nextDeltaIndexAvailable() {
			return deltaIndex < deltaItems.length;
		}
		await Promise.all(workers);
	}
	for (const { zipPath, archive } of fullItems) {
		const isFirstFull = firstFullPending;
		if (isFirstFull) firstFullPending = false;
		await uploadOne(client, zipPath, log, context, {
			...archive,
			expectedFromVersions: isFirstFull ? expectedFromVersions : undefined,
			...(notes ? { notes } : {}),
			...scopeOption,
		});
	}
	await syncUploadedBaselines(client, fullItems, log);
	log("[vcpdeck] 上传完成（构件齐备后服务端自动开始更新）");
	return client;
}

async function syncUploadedBaselines(
	client: VcpDeckClient,
	fullItems: Array<{ zipPath: string; archive: { version: string; platform: ReleasePlatform } }>,
	log: (message: string) => void,
): Promise<void> {
	for (const { zipPath, archive } of fullItems) {
		if (
			archive.platform !== "universal" &&
			archive.platform !== "win-x64" &&
			archive.platform !== "linux-x64"
		) {
			continue;
		}
		const variant: ReleaseBaselineVariant = archive.platform;
		const sidecarPath = join(
			dirname(zipPath),
			`vcpdeck-${archive.version}-${variant}.manifest.json`,
		);
		let rawSidecar: string;
		try {
			rawSidecar = await readFile(sidecarPath, "utf8");
		} catch {
			continue;
		}
		try {
			const manifest = parseReleaseSignableManifest(JSON.parse(rawSidecar));
			await client.releases.saveBaseline(archive.version, variant, manifest);
			log(`[vcpdeck] 已同步 ${archive.version} (${variant}) 基线清单至 Server`);
		} catch (error) {
			if (error instanceof VcpDeckApiError && [404, 405, 501].includes(error.status)) {
				continue;
			}
			log(
				`[vcpdeck] 基线清单同步跳过 (${variant}): ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
}

async function runSigningStatusCommand(
	argv: string[],
	context: ReleaseCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment", "server", "username", "password"],
		boolean: ["json"],
	});
	if (positionals.length > 0) throw new Error(releaseUsage());
	const environment = await resolveCommandEnvironment(options, context);
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	const status = await client.releases.signingStatus();
	if (options.json === true) {
		log(JSON.stringify(status, null, 2));
		return;
	}
	log(formatEnvironmentSummary(environment));
	log(`发布签名私钥: ${status.configured ? "已就绪" : "未配置"}`);
	if (status.keyFingerprint) {
		log(`公钥指纹 (SHA-256): ${status.keyFingerprint}`);
	}
}

async function runSeedMuslPtyCommand(
	argv: string[],
	context: ReleaseCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment", "server", "username", "password"],
		boolean: ["json"],
	});
	if (positionals.length > 1) throw new Error(releaseUsage());
	const cacheDir =
		positionals[0] ?? join(homedir(), ".vcpdeck", "musl-pty");
	const metaRaw = JSON.parse(
		await readFile(join(cacheDir, "build-meta.json"), "utf8"),
	) as unknown;
	const meta = parseMuslPtyBuildMeta(metaRaw);
	const ptyBytes = await readFile(join(cacheDir, "pty.node"));
	const actualSha = createHash("sha256").update(ptyBytes).digest("hex");
	if (actualSha !== meta.ptySha256) {
		throw new Error(
			`本地 pty.node SHA-256 (${actualSha}) 与 build-meta.ptySha256 (${meta.ptySha256}) 不一致`,
		);
	}
	const environment = await resolveCommandEnvironment(options, context);
	const log = context.log ?? console.log;
	const client = await createAuthenticatedClient(environment);
	const saved = await client.releases.uploadMuslPty(
		new Uint8Array(ptyBytes),
		meta,
	);
	if (options.json === true) {
		log(JSON.stringify(saved, null, 2));
		return;
	}
	log(formatEnvironmentSummary(environment));
	log(
		`[vcpdeck] 已上传托管 musl-pty（runtime=${saved.runtime.version}, abi=${saved.node.abi}, sha256=${saved.ptySha256.slice(0, 12)}…）`,
	);
}

async function waitForRelease(
	client: VcpDeckClient,
	version: string,
	timeoutSeconds: number,
	log: (message: string) => void,
	context: ReleaseCommandContext,
): Promise<void> {
	const deadline = Date.now() + timeoutSeconds * 1_000;
	const pollInterval = context.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
	const requestTimeout = context.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
	let lastSummary: string | undefined;
	let waitingForServer = false;
	while (Date.now() < deadline) {
		try {
			const snapshot = await readReleaseSnapshot(client, version, requestTimeout);
			waitingForServer = false;
			if (!snapshot.release) throw new Error(`Release 不存在: ${version}`);
			const summary = formatReleaseSummary(
				snapshot.release,
				snapshot.serverVersion,
			);
			if (summary !== lastSummary) {
				log(summary);
				lastSummary = summary;
			}
			assertReleaseNotFailed(snapshot.release);
			if (snapshot.release.status === ReleaseStatus.DONE) {
				assertReleaseCompleted(snapshot.release, snapshot.serverVersion);
				log(`[vcpdeck] 发版 ${version} 验收完成`);
				return;
			}
		} catch (error) {
			if (!isTransientReadError(error)) throw error;
			if (!waitingForServer) {
				log("[vcpdeck] Server 暂时不可达，等待重启完成…");
				waitingForServer = true;
			}
		}
		await sleep(Math.min(pollInterval, Math.max(0, deadline - Date.now())));
	}
	throw new Error(`等待发版 ${version} 超时（${timeoutSeconds} 秒）`);
}

async function readReleaseSnapshot(
	client: VcpDeckClient,
	version: string,
	requestTimeoutMs: number,
): Promise<{ release: ReleaseInfo | undefined; serverVersion: string }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
	try {
		const [release, status] = await Promise.all([
			findRelease(client, version, controller.signal),
			client.releases.status(controller.signal),
		]);
		return { release, serverVersion: status.serverVersion };
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
}

async function findRelease(
	client: VcpDeckClient,
	version: string,
	signal?: AbortSignal,
): Promise<ReleaseInfo | undefined> {
	for (let page = 1; ; page++) {
		const result = await client.releases.list({ page, pageSize: 100 }, signal);
		const found = result.data.find((release) => release.version === version);
		if (found) return found;
		if (page >= result.totalPages) return undefined;
	}
}

function formatReleaseSummary(
	release: ReleaseInfo,
	serverVersion: string,
	clientNames: Map<string, string> = new Map(),
): string {
	const counts = countClientStates(release);
	const isServerOnly = release.scope === "server-only";
	const lines = [
		`版本: ${release.version}`,
		`Server: ${serverVersion}`,
		`Release: ${release.status}`,
		...(isServerOnly ? ["作用域: server-only（仅更新 Server，跳过 Client）"] : []),
		...(release.notes ? [`说明: ${release.notes}`] : []),
		isServerOnly
			? "客户端: 已跳过（server-only）"
			: `客户端: 成功 ${counts.done} · 失败 ${counts.failed} · 进行中 ${counts.updating} · 待更新 ${counts.pending}`,
	];
	const entries = Object.entries(release.clientStates).sort(([a], [b]) =>
		a.localeCompare(b),
	);
	if (entries.length > 0) {
		lines.push("逐台明细:");
		for (const [clientId, entry] of entries) {
			const name = entry.clientName ?? clientNames.get(clientId) ?? clientId;
			const parts = [`  ${name}`, entry.state];
			if (entry.kind) parts.push(entry.kind === "permanent" ? "永久失败" : "可重试");
			if (entry.attempts !== undefined) parts.push(`已试 ${entry.attempts} 次`);
			if (entry.reason) parts.push(`原因: ${entry.reason}`);
			lines.push(parts.join(" · "));
		}
	}
	return lines.join("\n");
}

/** 读取机器名称映射；失败时回退为 clientId，不影响明细展示。 */
async function readClientNames(
	client: VcpDeckClient,
): Promise<Map<string, string>> {
	try {
		const clients = await client.clients.list();
		return new Map(clients.map((entry) => [entry.clientId, entry.name]));
	} catch {
		return new Map();
	}
}

function countClientStates(release: ReleaseInfo): ReleaseClientCounts {
	const counts: ReleaseClientCounts = {
		done: 0,
		failed: 0,
		updating: 0,
		pending: 0,
	};
	for (const entry of Object.values(release.clientStates)) {
		if (entry.state === ReleaseClientState.DONE) counts.done++;
		else if (entry.state === ReleaseClientState.FAILED) counts.failed++;
		else if (entry.state === ReleaseClientState.UPDATING) counts.updating++;
		else counts.pending++;
	}
	return counts;
}

function assertReleaseNotFailed(release: ReleaseInfo): void {
	if (release.status === ReleaseStatus.FAILED) {
		throw new Error(
			`发版 ${release.version} 失败${release.errorMessage ? `: ${release.errorMessage}` : ""}`,
		);
	}
}

function assertReleaseCompleted(
	release: ReleaseInfo,
	serverVersion: string,
): void {
	const counts = countClientStates(release);
	if (serverVersion !== release.version) {
		throw new Error(
			`发版 ${release.version} 已结束，但 Server 版本为 ${serverVersion}`,
		);
	}
	if (counts.failed > 0) {
		throw new Error(
			`发版 ${release.version} 已结束，但有 ${counts.failed} 个 Client 更新失败`,
		);
	}
	if (counts.updating > 0 || counts.pending > 0) {
		throw new Error(`发版 ${release.version} 已结束，但仍有未完成的 Client`);
	}
}

function isTransientReadError(error: unknown): boolean {
	if (error instanceof VcpDeckApiError) {
		return error.status === 0 || [502, 503, 504].includes(error.status);
	}
	return error instanceof Error && error.name === "AbortError";
}

function parseTimeoutSeconds(options: Record<string, string | true>): number {
	const raw = stringOption(options, "timeout");
	if (!raw) return DEFAULT_WAIT_TIMEOUT_SECONDS;
	const seconds = Number(raw);
	if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86_400) {
		throw new Error("--timeout 必须是 1–86400 秒的整数");
	}
	return seconds;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function validateArchives(zipPaths: string[]): void {
	const archives = zipPaths.map(platformOfFile);
	if (new Set(archives.map((archive) => archive.version)).size !== 1) {
		throw new Error("所有构件必须使用相同版本号");
	}
	// 文件名由 version|platform|artifactKind|fromVersion 唯一决定，四元组重复即文件名重复。
	const identities = archives.map(
		(archive) =>
			`${archive.version}|${archive.platform}|${archive.artifactKind}|${archive.fromVersion}`,
	);
	if (new Set(identities).size !== identities.length) {
		throw new Error("构件文件名不得重复");
	}
	const universal = archives.filter(
		(archive) => archive.platform === "universal",
	);
	if (universal.length > 0) {
		if (universal.length !== archives.length) {
			throw new Error("universal 构件不能与分平台构件混传");
		}
		if (
			universal.filter((archive) => archive.artifactKind === "full").length !== 1
		) {
			throw new Error("universal 必须且只能有一个 full 构件");
		}
		const deltas = universal.filter(
			(archive) => archive.artifactKind === "delta",
		);
		if (deltas.length > 3) {
			throw new Error("每个平台的 delta 构件不得超过 3 个");
		}
		return;
	}
	const musl = archives.filter(
		(archive) => archive.platform === "linux-x64-musl",
	);
	if (musl.length > 1) {
		throw new Error("linux-x64-musl 最多只能提供一个构件");
	}
	if (musl.some((archive) => archive.artifactKind !== "full")) {
		throw new Error("linux-x64-musl 只接受 full 构件，不提供跨 libc 增量包");
	}
	const deltaSets: string[][] = [];
	for (const platform of REQUIRED_RELEASE_PLATFORMS) {
		const group = archives.filter((archive) => archive.platform === platform);
		if (
			group.filter((archive) => archive.artifactKind === "full").length !== 1
		) {
			throw new Error(`${platform} 必须且只能有一个 full 构件`);
		}
		const deltas = group.filter(
			(archive) => archive.artifactKind === "delta",
		);
		if (deltas.length > 3) {
			throw new Error("每个平台的 delta 构件不得超过 3 个");
		}
		deltaSets.push(
			[...new Set(deltas.map((archive) => archive.fromVersion))].sort(),
		);
	}
	const [winDeltas, linuxDeltas] = deltaSets;
	if (
		winDeltas.length !== linuxDeltas.length ||
		winDeltas.some((version, index) => version !== linuxDeltas[index])
	) {
		throw new Error("两个平台的 delta 基线版本集合必须一致");
	}
}

/** 上传顺序：musl 全量 0、增量 1、全量（universal 或双平台 full）2。 */
function uploadOrderRank(archive: {
	platform: ReleasePlatform;
	artifactKind: ReleaseArtifactKind;
}): number {
	if (archive.platform === "linux-x64-musl") return 0;
	return archive.artifactKind === "delta" ? 1 : 2;
}

/** 从文件名解析产物坐标（full 或 -delta-<fromVersion> 增量包）。 */
function platformOfFile(path: string): {
	version: string;
	platform: ReleasePlatform;
	artifactKind: ReleaseArtifactKind;
	fromVersion: string;
} {
	const name = path.split(/[\\/]/).pop() ?? "";
	const match = VERSION_RE.exec(name);
	if (!match) {
		throw new Error(
			`文件名应形如 vcpdeck-<x.y.z>-universal.zip / vcpdeck-<x.y.z>-win-x64.zip / vcpdeck-<x.y.z>-linux-x64.zip（可附 -delta-<fromVersion>）: ${name}`,
		);
	}
	const artifactKind: ReleaseArtifactKind = match[3] ? "delta" : "full";
	return {
		version: match[1],
		platform: match[2] as ReleasePlatform,
		artifactKind,
		fromVersion: match[3] ?? "",
	};
}

function sha256File(path: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const hash = createHash("sha256");
		createReadStream(path)
			.on("error", reject)
			.on("data", (chunk) => hash.update(chunk))
			.on("end", () => resolve(hash.digest("hex")));
	});
}

/** uploadOne 的产物描述；expectedFromVersions 仅首个 full 会话携带。 */
type ArchiveUpload = ReturnType<typeof platformOfFile> & {
	expectedFromVersions?: string[];
	notes?: string;
	scope?: ReleaseScope;
};

/**
 * 上传单个产物；Alibaba 直传 Provider，Local/旧 Server 使用 legacy raw。
 * 旧 Server 不支持增量构件时返回 null（跳过该增量包）。
 */
async function uploadOne(
	client: VcpDeckClient,
	zipPath: string,
	log: (message: string) => void,
	context: ReleaseCommandContext,
	archive: ArchiveUpload,
): Promise<ReleaseInfo | null> {
	const {
		version,
		platform,
		artifactKind,
		fromVersion,
		expectedFromVersions,
		notes,
		scope,
	} = archive;
	const sha256 = await sha256File(zipPath);
	const { size } = await stat(zipPath);
	log(
		`[vcpdeck] 上传 ${zipPath} (${(size / 1024 / 1024).toFixed(1)} MB, ${platform}, sha256=${sha256.slice(0, 12)}…)`,
	);

	let session;
	try {
		session = await client.releases.createUploadSession({
			version,
			platform,
			sha256,
			size,
			artifactKind,
			fromVersion,
			expectedFromVersions,
			...(notes ? { notes } : {}),
			...(scope === "server-only" ? { scope } : {}),
		});
	} catch (error) {
		if (!(error instanceof VcpDeckApiError)) throw error;
		// 旧 Server 有两种形态：完全没有直传会话路由（404），或路由存在但只接受
		// 较少字段请求体（400）。
		const olderServer =
			error.status === 404 ||
			(error.status === 400 &&
				error.message.includes("version/platform/sha256/size"));
		if (!olderServer) throw error;
		// 安全保护：显式要求 server-only 时，绝不静默降级为旧 Server 的全量更新。
		if (scope === "server-only") {
			throw new Error(
				"目标 Server 版本过旧，不支持 --scope=server-only；请先升级 Server 或去掉 --scope=server-only",
			);
		}
		// 旧 Server 只有一个「版本 + 平台」构件位，增量包传过去会覆盖全量包，
		// 因此直接跳过；全量包照常上传，旧 Server 走全量更新。
		if (artifactKind === "delta") {
			log(
				`[vcpdeck] 旧 Server 不支持增量构件，跳过 ${platform} 的 ${fromVersion} 增量包`,
			);
			return null;
		}
		if (error.status === 404) {
			log("[vcpdeck] 旧 Server 没有直传会话路由，使用 legacy 引导上传");
			return legacyUpload(client, zipPath, version, platform, sha256, notes);
		}
		// 若旧 Server 仅不认识 notes 字段（如 0.25–0.26.4），先去掉 notes 重试以保留增量元数据；
		// 仍被拒绝则再退回四字段请求体。
		if (notes) {
			try {
				session = await client.releases.createUploadSession({
					version,
					platform,
					sha256,
					size,
					artifactKind,
					fromVersion,
					expectedFromVersions,
				});
			} catch (withoutNotesError) {
				if (
					!(withoutNotesError instanceof VcpDeckApiError) ||
					(withoutNotesError.status !== 404 &&
						!(
							withoutNotesError.status === 400 &&
							withoutNotesError.message.includes("version/platform/sha256/size")
						))
				) {
					throw withoutNotesError;
				}
				if (withoutNotesError.status === 404) {
					log("[vcpdeck] 旧 Server 没有直传会话路由，使用 legacy 引导上传");
					return legacyUpload(client, zipPath, version, platform, sha256, notes);
				}
			}
		}
		if (!session) {
			log(`[vcpdeck] 旧 Server 只接受四字段上传会话，改用兼容请求体重试（${platform}）`);
			try {
				session = await client.releases.createUploadSession({
					version,
					platform,
					sha256,
					size,
				});
			} catch (retryError) {
				if (
					!(retryError instanceof VcpDeckApiError) ||
					retryError.status !== 404
				) {
					throw retryError;
				}
				log("[vcpdeck] 旧 Server 没有直传会话路由，使用 legacy 引导上传");
				return legacyUpload(client, zipPath, version, platform, sha256, notes);
			}
		}
	}

	if (session.mode === "existing") {
		log(`[vcpdeck] ${platform} 相同构件已登记，跳过上传`);
		return session.release;
	}
	if (session.mode === "server") {
		return legacyUpload(client, zipPath, version, platform, sha256, notes, scope);
	}
	if (session.mode !== "direct") {
		throw new Error("Server 返回未知 Release 上传模式");
	}

	await uploadDirectArchive(
		client,
		zipPath,
		platform,
		size,
		sha256,
		session,
		log,
		context,
	);
	const { release } = await client.releases.completeUploadSession(
		session.sessionId,
		size,
	);
	return release;
}

async function legacyUpload(
	client: VcpDeckClient,
	zipPath: string,
	version: string,
	platform: ReleasePlatform,
	sha256: string,
	notes?: string,
	scope?: ReleaseScope,
): Promise<ReleaseInfo> {
	const { release } = await client.releases.upload({
		version,
		platform,
		sha256,
		...(notes ? { notes } : {}),
		...(scope === "server-only" ? { scope } : {}),
		archive: createReadStream(zipPath) as unknown as BodyInit,
		duplex: "half",
	});
	return release;
}

async function uploadDirectArchive(
	client: VcpDeckClient,
	zipPath: string,
	platform: ReleasePlatform,
	size: number,
	_expectedSha256: string,
	session: {
		sessionId: string;
		partSize: number;
		parts: Array<{ partNumber: number; url: string }>;
	},
	log: (message: string) => void,
	context: ReleaseCommandContext,
): Promise<void> {
	const expectedParts = Math.ceil(size / session.partSize);
	const parts = [...session.parts].sort((a, b) => a.partNumber - b.partNumber);
	if (
		session.partSize < 1 ||
		parts.length !== expectedParts ||
		parts.some(
			(part, index) =>
				part.partNumber !== index + 1 || !isSafeDirectUploadUrl(part.url),
		)
	) {
		throw new Error("Server 返回的 Release 直传分片不完整或 URL 不安全");
	}
	const initialStat = await stat(zipPath);
	const handle = await open(zipPath, "r");
	const concurrency = Math.max(
		1,
		Math.min(
			parts.length,
			context.partConcurrency ?? DEFAULT_PART_UPLOAD_CONCURRENCY,
		),
	);
	let nextIndex = 0;
	let completedBytes = 0;
	try {
		const workers = Array.from({ length: concurrency }, async () => {
			while (nextIndex < parts.length) {
				const part = parts[nextIndex++];
				const start = (part.partNumber - 1) * session.partSize;
				const length = Math.min(session.partSize, size - start);
				const bytes = Buffer.allocUnsafe(length);
				const { bytesRead } = await handle.read(bytes, 0, length, start);
				if (bytesRead !== length) {
					throw new Error(`读取分片 ${part.partNumber} 不完整`);
				}
				await putDirectPart(
					client,
					session.sessionId,
					part.partNumber,
					part.url,
					bytes,
					context,
				);
				completedBytes += length;
				log(
					`[vcpdeck] ${platform} 直传进度 ${Math.min(100, (completedBytes / size) * 100).toFixed(1)}%`,
				);
			}
		});
		await Promise.all(workers);
	} finally {
		await handle.close();
	}
	const finalStat = await stat(zipPath);
	if (
		finalStat.size !== initialStat.size ||
		finalStat.mtimeMs !== initialStat.mtimeMs
	) {
		throw new Error("构件在计算 SHA-256 后发生变化，拒绝完成上传");
	}
}

async function putDirectPart(
	client: VcpDeckClient,
	sessionId: string,
	partNumber: number,
	initialUrl: string,
	bytes: Buffer,
	context: ReleaseCommandContext,
): Promise<void> {
	const fetcher = context.directFetch ?? globalThis.fetch;
	const retryDelay = context.directRetryDelayMs ?? 500;
	let url = initialUrl;
	let lastError: Error | undefined;
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			const response = await fetcher(url, {
				method: "PUT",
				headers: {
					"Content-Type": "",
					"Content-Length": String(bytes.length),
				},
				body: bytes as unknown as BodyInit,
			});
			if (response.ok || response.status === 409) return;
			if (response.status === 403 && attempt < 2) {
				const refreshed = await client.releases.refreshUploadParts(sessionId, [
					partNumber,
				]);
				url =
					refreshed.parts.find((part) => part.partNumber === partNumber)?.url ?? "";
				if (!isSafeDirectUploadUrl(url)) {
					throw new Error(`分片 ${partNumber} URL 刷新失败或不安全`);
				}
				continue;
			}
			lastError = new Error(
				`分片 ${partNumber} 上传失败：HTTP ${response.status}`,
			);
			if (response.status < 500) break;
		} catch (error) {
			lastError = error instanceof Error ? error : new Error(String(error));
		}
		if (attempt < 2) await sleep(retryDelay * (attempt + 1));
	}
	throw lastError ?? new Error(`分片 ${partNumber} 上传失败`);
}

function isSafeDirectUploadUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "https:" && !url.username && !url.password;
	} catch {
		return false;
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
