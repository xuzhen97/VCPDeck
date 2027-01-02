import { createReadStream } from "node:fs";
import { stat, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { Readable } from "node:stream";
import type {
	StorageMediaCategory,
	StorageResourceSortField,
	StorageSortOrder,
} from "@vcpdeck/shared";
import { createAuthenticatedClient } from "./authenticated-client.js";
import { parseCommandArgs, stringOption } from "./arguments.js";
import type { ConfigPaths } from "./config.js";
import { formatEnvironmentSummary, resolveEnvironment } from "./environment.js";

/** Storage 命令运行时依赖，测试可注入。 */
export interface StorageCommandContext {
	paths?: ConfigPaths;
	processEnv?: NodeJS.ProcessEnv;
	log?: (message: string) => void;
}

/** 执行 Storage 命令组。 */
export async function runStorageCommand(
	subcommand: string | undefined,
	argv: string[],
	context: StorageCommandContext = {},
): Promise<void> {
	const helpRequested =
		subcommand === "--help" ||
		subcommand === "-h" ||
		(subcommand === undefined && hasHelp(argv)) ||
		hasHelp(argv);
	if (helpRequested || subcommand === undefined) {
		if (!helpRequested && subcommand === undefined) {
			throw new Error(storageUsage());
		}
		(context.log ?? console.log)(storageUsage());
		return;
	}

	switch (subcommand) {
		case "status":
			await runStatus(argv, context);
			return;
		case "stats":
			await runStats(argv, context);
			return;
		case "list":
			await runList(argv, context);
			return;
		case "upload":
			await runUpload(argv, context);
			return;
		case "download":
			await runDownload(argv, context);
			return;
		case "update":
			await runUpdate(argv, context);
			return;
		case "delete":
			await runDelete(argv, context);
			return;
		case "gc":
			await runGc(argv, context);
			return;
		default:
			throw new Error(storageUsage());
	}
}

function hasHelp(argv: string[]): boolean {
	return argv.includes("--help") || argv.includes("-h");
}

function storageUsage(): string {
	return [
		"Storage 命令:",
		"  vcpdeck storage status [--env=<name>] [--json]",
		"  vcpdeck storage stats [--env=<name>] [--json]",
		"  vcpdeck storage list [--q=<kw>] [--namespace=<ns>] [--purpose=<p>] [--tag=<t>] [--category=<cat>] [--status=<s>] [--pinned] [--page=<n>] [--page-size=<n>] [--env=<name>] [--json]",
		"  vcpdeck storage upload <localPath> [--name=<filename>] [--namespace=<ns>] [--tag=<a,b>] [--note=<text>] [--ttl=<sec>] [--pin] [--share] [--env=<name>] [--json]",
		"  vcpdeck storage download <fileId> [--out=<path>] [--env=<name>] [--json]",
		"  vcpdeck storage update <fileId> [--name=<filename>] [--namespace=<ns>] [--tag=<a,b>] [--note=<text>] [--pin|--unpin] [--env=<name>] [--json]",
		"  vcpdeck storage delete <fileId> [--force] [--env=<name>] [--json]",
		"  vcpdeck storage gc [--run] [--expired] [--pending] [--ghosts] [--orphans] [--stale-hours=<n>] [--env=<name>] [--json]",
	].join("\n");
}

function formatBytes(bytes: number): string {
	if (bytes >= 1024 * 1024 * 1024) {
		return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
	}
	if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${bytes} B`;
}

async function resolveClient(
	options: Record<string, string | true>,
	context: StorageCommandContext,
) {
	const environment = await resolveEnvironment({
		environment: exclusiveAlias(options, "env", "environment"),
		paths: context.paths,
		processEnv: context.processEnv,
	});
	const client = await createAuthenticatedClient(environment);
	return { environment, client };
}

async function runStatus(
	argv: string[],
	context: StorageCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["json"],
	});
	if (positionals.length > 0) throw new Error(storageUsage());
	const { environment, client } = await resolveClient(options, context);
	const config = await client.storage.getBackendConfig();
	if (options.json === true) {
		(context.log ?? console.log)(JSON.stringify(config, null, 2));
		return;
	}
	const log = context.log ?? console.log;
	log(formatEnvironmentSummary(environment));
	log(`Storage 后端: ${config.kind}`);
	if (config.updatedAt) log(`配置更新时间: ${config.updatedAt}`);
}

async function runStats(
	argv: string[],
	context: StorageCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["json"],
	});
	if (positionals.length > 0) throw new Error(storageUsage());
	const { environment, client } = await resolveClient(options, context);
	const stats = await client.storage.getStats();
	if (options.json === true) {
		(context.log ?? console.log)(JSON.stringify(stats, null, 2));
		return;
	}
	const log = context.log ?? console.log;
	log(formatEnvironmentSummary(environment));
	log(`激活后端: ${stats.activeBackend}`);
	log(
		`普通文件: ${stats.files.totalCount} 个（已完成 ${stats.files.completedCount} / pending ${stats.files.pendingCount} / 已过期 ${stats.files.expiredCount}），占用 ${formatBytes(stats.files.totalBytes)}`,
	);
	log(
		`发版归档: ${stats.releases.versionCount} 个版本 / ${stats.releases.archiveCount} 个产物，占用 ${formatBytes(stats.releases.totalBytes)}`,
	);
	log(`总计占用: ${formatBytes(stats.combinedBytes)}`);
	log(`活跃分享: ${stats.activeShareCount} 条`);
	if (stats.inactiveBackendFileCount > 0) {
		log(`非当前后端历史文件: ${stats.inactiveBackendFileCount} 个（切换后端后可管理）`);
	}
}

async function runList(
	argv: string[],
	context: StorageCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: [
			"env",
			"environment",
			"q",
			"namespace",
			"purpose",
			"tag",
			"category",
			"status",
			"sort-by",
			"sort-order",
			"page",
			"page-size",
		],
		boolean: ["json", "pinned"],
	});
	if (positionals.length > 0) throw new Error(storageUsage());
	const { environment, client } = await resolveClient(options, context);
	const result = await client.storage.listFiles({
		q: stringOption(options, "q"),
		namespace: stringOption(options, "namespace"),
		purpose: stringOption(options, "purpose"),
		tag: stringOption(options, "tag"),
		category: stringOption(options, "category") as
			| StorageMediaCategory
			| undefined,
		status: stringOption(options, "status") as
			| "pending"
			| "completed"
			| "failed"
			| undefined,
		pinned: options.pinned === true ? true : undefined,
		sortBy: stringOption(options, "sort-by") as
			| StorageResourceSortField
			| undefined,
		sortOrder: stringOption(options, "sort-order") as
			| StorageSortOrder
			| undefined,
		page: intOption(options, "page"),
		pageSize: intOption(options, "page-size"),
	});
	if (options.json === true) {
		(context.log ?? console.log)(JSON.stringify(result, null, 2));
		return;
	}
	const log = context.log ?? console.log;
	log(formatEnvironmentSummary(environment));
	log(`共 ${result.total} 条（第 ${result.page}/${Math.max(1, result.totalPages)} 页）:`);
	for (const item of result.data) {
		const flags = [
			item.namespace,
			item.purpose,
			item.pinned ? "pinned" : null,
			item.activeShareCount > 0 ? `shares:${item.activeShareCount}` : null,
		]
			.filter(Boolean)
			.join(" · ");
		log(
			`  [${item.id}] ${item.filename} (${formatBytes(item.size)}) [${flags}]`,
		);
	}
}

async function runUpload(
	argv: string[],
	context: StorageCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: [
			"env",
			"environment",
			"name",
			"namespace",
			"purpose",
			"tag",
			"note",
			"ttl",
		],
		boolean: ["json", "pin", "share"],
	});
	if (positionals.length !== 1) throw new Error(storageUsage());
	const localPath = resolve(context.paths?.cwd ?? process.cwd(), positionals[0]!);
	const st = await stat(localPath);
	if (!st.isFile()) {
		throw new Error(`不是常规文件: ${localPath}`);
	}

	const { client } = await resolveClient(options, context);
	const filename = stringOption(options, "name") ?? basename(localPath);
	const rawTag = stringOption(options, "tag");
	const tags = rawTag
		? rawTag
				.split(",")
				.map((t) => t.trim())
				.filter(Boolean)
		: undefined;
	const ttl = intOption(options, "ttl");

	const stream = Readable.toWeb(createReadStream(localPath)) as unknown as BodyInit;
	const uploaded = await client.storage.uploadFile({
		filename,
		body: stream,
		duplex: "half",
		namespace: stringOption(options, "namespace"),
		purpose: stringOption(options, "purpose") ?? "manual",
		tags,
		note: stringOption(options, "note"),
		pinned: options.pin === true,
		ttlSeconds: ttl,
	});

	let share: { id: string; sharePath: string } | undefined;
	if (options.share === true) {
		share = await client.storageShares.create({ fileId: uploaded.item.id });
	}

	if (options.json === true) {
		(context.log ?? console.log)(
			JSON.stringify({ ...uploaded, ...(share ? { share } : {}) }, null, 2),
		);
		return;
	}
	const log = context.log ?? console.log;
	log(`已上传: ${uploaded.item.filename} (id=${uploaded.item.id}, ${formatBytes(uploaded.item.size)})`);
	if (uploaded.duplicateOf.length > 0) {
		log(`提示: 发现 ${uploaded.duplicateOf.length} 个相同 sha256 文件`);
	}
	if (share) {
		log(`公开分享路径: ${share.sharePath}`);
	}
}

async function runDownload(
	argv: string[],
	context: StorageCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment", "out"],
		boolean: ["json"],
	});
	if (positionals.length !== 1) throw new Error(storageUsage());
	const fileId = positionals[0]!;
	const { client } = await resolveClient(options, context);
	const detail = await client.storage.getFile(fileId);
	const token = await client.storage.createDownloadToken({ key: detail.key });

	let bytes: Uint8Array;
	if (token.url.startsWith("/")) {
		const res = await client.storage.downloadBinary(token.url);
		bytes = res.data;
	} else {
		const resp = await fetch(token.url);
		if (!resp.ok) {
			throw new Error(`下载失败: HTTP ${resp.status}`);
		}
		bytes = new Uint8Array(await resp.arrayBuffer());
	}

	const outPath = resolve(
		context.paths?.cwd ?? process.cwd(),
		stringOption(options, "out") ?? detail.filename,
	);
	await writeFile(outPath, bytes);
	if (options.json === true) {
		(context.log ?? console.log)(
			JSON.stringify({ id: detail.id, outPath, size: bytes.byteLength }, null, 2),
		);
		return;
	}
	(context.log ?? console.log)(
		`已下载到 ${outPath} (${formatBytes(bytes.byteLength)})`,
	);
}

async function runUpdate(
	argv: string[],
	context: StorageCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment", "name", "namespace", "tag", "note"],
		boolean: ["json", "pin", "unpin"],
	});
	if (positionals.length !== 1) throw new Error(storageUsage());
	if (options.pin === true && options.unpin === true) {
		throw new Error("--pin 与 --unpin 不能同时使用");
	}
	const fileId = positionals[0]!;
	const { client } = await resolveClient(options, context);
	const rawTag = stringOption(options, "tag");
	const updated = await client.storage.updateFile(fileId, {
		...(stringOption(options, "name") ? { filename: stringOption(options, "name") } : {}),
		...(stringOption(options, "namespace")
			? { namespace: stringOption(options, "namespace") }
			: {}),
		...(rawTag !== undefined
			? {
					tags: rawTag
						.split(",")
						.map((t) => t.trim())
						.filter(Boolean),
				}
			: {}),
		...(stringOption(options, "note") !== undefined
			? { note: stringOption(options, "note") }
			: {}),
		...(options.pin === true ? { pinned: true } : {}),
		...(options.unpin === true ? { pinned: false } : {}),
	});
	if (options.json === true) {
		(context.log ?? console.log)(JSON.stringify(updated, null, 2));
		return;
	}
	(context.log ?? console.log)(
		`已更新 ${updated.id}: ${updated.filename} (namespace=${updated.namespace}, pinned=${updated.pinned})`,
	);
}

async function runDelete(
	argv: string[],
	context: StorageCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment"],
		boolean: ["json", "force"],
	});
	if (positionals.length !== 1) throw new Error(storageUsage());
	const fileId = positionals[0]!;
	const { client } = await resolveClient(options, context);
	const res = await client.storage.deleteFile(fileId, {
		force: options.force === true,
	});
	if (options.json === true) {
		(context.log ?? console.log)(JSON.stringify(res, null, 2));
		return;
	}
	(context.log ?? console.log)(
		`已删除 ${res.id}（失效分享 ${res.invalidatedShares} 条）`,
	);
}

async function runGc(
	argv: string[],
	context: StorageCommandContext,
): Promise<void> {
	const { positionals, options } = parseCommandArgs(argv, {
		value: ["env", "environment", "stale-hours"],
		boolean: ["json", "run", "expired", "pending", "ghosts", "orphans"],
	});
	if (positionals.length > 0) throw new Error(storageUsage());
	const { client } = await resolveClient(options, context);
	const stalePendingHours = intOption(options, "stale-hours");
	const log = context.log ?? console.log;

	if (options.run !== true) {
		const preview = await client.storage.previewGc({ stalePendingHours });
		if (options.json === true) {
			log(JSON.stringify(preview, null, 2));
			return;
		}
		log(`GC 预览（后端: ${preview.activeBackend}）:`);
		log(`  过期文件: ${preview.expiredFiles.length}`);
		log(`  超时 pending: ${preview.stalePendingFiles.length}`);
		log(`  DB 幽灵: ${preview.dbGhostFiles.length}`);
		log(`  磁盘孤儿: ${preview.diskOrphanFiles.length}`);
		log(`  预计可回收: ${formatBytes(preview.estimatedReclaimableBytes)}`);
		return;
	}

	const anySelected =
		options.expired === true ||
		options.pending === true ||
		options.ghosts === true ||
		options.orphans === true;
	const result = await client.storage.runGc({
		cleanExpired: anySelected ? options.expired === true : true,
		cleanStalePending: anySelected ? options.pending === true : true,
		cleanDbGhosts: options.ghosts === true,
		cleanDiskOrphans: options.orphans === true,
		stalePendingHours,
	});
	if (options.json === true) {
		log(JSON.stringify(result, null, 2));
		return;
	}
	log(
		`GC 完成: 过期 ${result.cleanedExpiredCount} / pending ${result.cleanedPendingCount} / 幽灵 ${result.cleanedGhostCount} / 孤儿 ${result.cleanedOrphanCount}，释放 ${formatBytes(result.reclaimedBytes)}`,
	);
}

function intOption(
	options: Record<string, string | true>,
	name: string,
): number | undefined {
	const raw = stringOption(options, name);
	if (!raw) return undefined;
	const n = Number(raw);
	if (!Number.isInteger(n) || n < 1) {
		throw new Error(`--${name} 必须是正整数`);
	}
	return n;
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
