import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
	PROJECTFORGE_ERROR_CODES,
	PROJECTFORGE_MUTATING_COMMANDS,
	PROJECTFORGE_PROTOCOL_VERSION,
	parseWorkspaceUpsertInput,
	type ProjectForgeCapabilityStatus,
	type ProjectForgeCommand,
	type ProjectForgeProjectStatus,
	type ProjectForgeProjectSummary,
	type ProjectForgeProjectsSyncPayload,
} from "@vcpdeck/shared";
import { ProjectForgeWorkspaceStore } from "./projectforge-workspaces.js";

type RuntimeModule = typeof import("@vcpdeck/projectforge-runtime");

function defaultDbPath(): string {
	return resolve(
		process.env.VCPDECK_PF_DB_PATH ||
			join(homedir(), ".vcpdeck", "projectforge", "projectforge.db"),
	);
}

function loadRuntime(): RuntimeModule | null {
	try {
		return require("@vcpdeck/projectforge-runtime") as RuntimeModule;
	} catch {
		return null;
	}
}

function toIsoString(raw: unknown): string {
	if (typeof raw === "string" && raw.trim()) {
		const d = new Date(raw);
		if (!Number.isNaN(d.getTime())) return d.toISOString();
		return raw.trim();
	}
	return new Date().toISOString();
}

function normalizeStatus(raw: unknown): ProjectForgeProjectStatus {
	if (raw === "review" || raw === "accepted") return raw;
	return "active";
}

function toProjectSummary(
	item: Record<string, unknown>,
	latest?: { id?: number | null; reason?: string | null },
): ProjectForgeProjectSummary {
	const deletedRaw = item.deleted_at;
	return {
		projectId: String(item.id || ""),
		name: String(item.name || ""),
		workspaceId:
			typeof item.workspace_id === "string" ? item.workspace_id : null,
		workspaceAlias:
			typeof item.workspace_alias === "string" ? item.workspace_alias : null,
		status: normalizeStatus(item.status),
		deletedAt: deletedRaw ? toIsoString(deletedRaw) : null,
		todoDone: Math.max(0, Number(item.todo_done) || 0),
		todoTotal: Math.max(0, Number(item.todo_total) || 0),
		hasReport: Boolean(item.hasReport ?? item.report),
		latestBatchId:
			typeof latest?.id === "number" && Number.isInteger(latest.id)
				? latest.id
				: null,
		latestReason:
			typeof latest?.reason === "string" ? latest.reason.slice(0, 500) : null,
		updatedAt: toIsoString(item.updated_at),
	};
}

export interface ProjectForgeHostOptions {
	dbPath?: string;
	binaryPath?: string;
	workspacesFile?: string;
	runtime?: RuntimeModule | null;
}

export interface ProjectForgeInvokeOutcome {
	data: unknown;
	syncPayload?: ProjectForgeProjectsSyncPayload;
}

/**
 * Client 本机 ProjectForge 托管宿主（ADR-0076）：
 * - 懒启动：仅在收到首个 `pf:request`（或本机已有 db 且上线做初始投影）时拉起 Rust 进程；
 * - 零手工配置接入：加入集群即提供完整 ProjectForge 能力与 Server 下发工作区治理；
 * - 停机/更新前完整 `dispose()` 释放原生进程锁。
 */
export class ProjectForgeHost {
	readonly workspaces: ProjectForgeWorkspaceStore;
	private readonly dbPath: string;
	private readonly binaryPath?: string;
	private readonly runtime: RuntimeModule | null;
	private initialized = false;
	private disposed = false;
	private localPort: number | undefined;

	constructor(options: ProjectForgeHostOptions = {}) {
		this.dbPath = resolve(options.dbPath || defaultDbPath());
		this.binaryPath = options.binaryPath;
		this.workspaces = new ProjectForgeWorkspaceStore(options.workspacesFile);
		this.runtime =
			options.runtime === undefined ? loadRuntime() : options.runtime;
	}

	setLocalPort(port: number | null): void {
		if (
			typeof port === "number" &&
			Number.isInteger(port) &&
			port >= 1 &&
			port <= 65535
		) {
			this.localPort = port;
		} else {
			this.localPort = undefined;
		}
	}

	probe(): ProjectForgeCapabilityStatus {
		const workspaceCount = this.workspaces.list().filter((w) => w.enabled).length;
		if (!this.runtime) {
			return {
				available: false,
				protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
				binaryFound: false,
				workspaceCount,
				...(this.localPort !== undefined ? { localPort: this.localPort } : {}),
				code: "BINARY_NOT_FOUND",
			};
		}
		const { binaryFound } = this.runtime.probeBinary(this.binaryPath);
		if (!binaryFound) {
			return {
				available: false,
				protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
				binaryFound: false,
				workspaceCount,
				...(this.localPort !== undefined ? { localPort: this.localPort } : {}),
				code: "BINARY_NOT_FOUND",
			};
		}
		return {
			available: true,
			protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
			serviceSchemaVersion: 5,
			binaryFound: true,
			workspaceCount,
			...(this.localPort !== undefined ? { localPort: this.localPort } : {}),
		};
	}

	hasExistingDatabase(): boolean {
		return existsSync(this.dbPath);
	}

	private ensureInitialized(): RuntimeModule {
		if (this.disposed) {
			throw Object.assign(new Error("ProjectForge 宿主已关闭"), {
				code: PROJECTFORGE_ERROR_CODES.CLIENT_OFFLINE,
			});
		}
		if (!this.runtime) {
			throw Object.assign(
				new Error("当前机器未提供 @vcpdeck/projectforge-runtime 运行时"),
				{ code: PROJECTFORGE_ERROR_CODES.BINARY_NOT_FOUND },
			);
		}
		const { binaryFound } = this.runtime.probeBinary(this.binaryPath);
		if (!binaryFound) {
			throw Object.assign(
				new Error("当前机器缺少 projectforge_indexer 原生二进制"),
				{ code: PROJECTFORGE_ERROR_CODES.BINARY_NOT_FOUND },
			);
		}
		if (!this.initialized) {
			this.runtime.initialize({
				dbPath: this.dbPath,
				serviceBinaryPath: this.binaryPath,
				indexerBinaryPath: this.binaryPath,
				config: {
					BASH_ENABLED: true,
					AST_INDEX_ENABLED: true,
				},
				workspaceService: this.workspaces,
			});
			this.initialized = true;
		}
		return this.runtime;
	}

	async collectFullSync(): Promise<ProjectForgeProjectsSyncPayload | null> {
		if (!this.probe().available || !this.hasExistingDatabase()) {
			return null;
		}
		const runtime = this.ensureInitialized();
		const rows = await runtime.gui.listProjects({ includeDeleted: true });
		return {
			protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
			full: true,
			projects: rows.map((row) => toProjectSummary(row)),
		};
	}

	async invoke(
		command: ProjectForgeCommand,
		params: Record<string, unknown>,
		actorName: string,
	): Promise<ProjectForgeInvokeOutcome> {
		// 工作区管理命令直接在 Client 本地持久化，无需启动 Rust 引擎
		if (command === "ListWorkspaces") {
			return {
				data: {
					command: "ListWorkspaces",
					workspaces: this.workspaces.list(),
				},
			};
		}
		if (command === "UpsertWorkspace") {
			const parsed = parseWorkspaceUpsertInput(params);
			const workspace = this.workspaces.upsert(parsed);
			return {
				data: {
					command: "UpsertWorkspace",
					workspace,
					workspaces: this.workspaces.list(),
				},
			};
		}
		if (command === "RemoveWorkspace") {
			const ref = String(params.id ?? params.alias ?? "").trim();
			if (!ref) {
				throw Object.assign(new Error("RemoveWorkspace 需要 id 或 alias"), {
					code: PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID,
				});
			}
			const removed = this.workspaces.remove(ref);
			if (!removed) {
				throw Object.assign(new Error(`工作区不存在: ${ref}`), {
					code: PROJECTFORGE_ERROR_CODES.WORKSPACE_NOT_FOUND,
				});
			}
			return {
				data: {
					command: "RemoveWorkspace",
					removed: ref,
					workspaces: this.workspaces.list(),
				},
			};
		}
		if (command === "SetActiveWorkspace") {
			const ref = String(params.id ?? params.alias ?? "").trim();
			if (!ref) {
				throw Object.assign(new Error("SetActiveWorkspace 需要 id 或 alias"), {
					code: PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID,
				});
			}
			const workspace = this.workspaces.setActive(ref);
			return {
				data: {
					command: "SetActiveWorkspace",
					workspace,
					workspaces: this.workspaces.list(),
				},
			};
		}

		const runtime = this.ensureInitialized();

		// 强制注入由 Server 鉴权后的操作者署名，不允许调用方覆盖伪造 maid
		const forwardArgs: Record<string, unknown> = {
			...params,
			command,
			maid: actorName,
		};
		const result = await runtime.processToolCall(forwardArgs, {
			allowBash: true,
		});
		let syncPayload: ProjectForgeProjectsSyncPayload | undefined;
		if (PROJECTFORGE_MUTATING_COMMANDS.has(command)) {
			syncPayload = await this.buildIncrementalSync(command, params, result);
		}
		return {
			data: result,
			...(syncPayload ? { syncPayload } : {}),
		};
	}

	private async buildIncrementalSync(
		command: ProjectForgeCommand,
		params: Record<string, unknown>,
		result: { details?: Record<string, unknown> },
	): Promise<ProjectForgeProjectsSyncPayload | undefined> {
		try {
			const details = result.details ?? {};
			if (command === "PurgeProjects") {
				const purged = Array.isArray(details.purged)
					? details.purged.map((id) => String(id))
					: [];
				return {
					protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
					full: false,
					projects: [],
					purgedProjectIds: purged,
				};
			}

			const affectedIds = new Set<string>();
			const singleId =
				(details.projectId as string | undefined) ||
				((details.project as Record<string, unknown> | undefined)?.id as
					| string
					| undefined) ||
				(typeof params.projectId === "string" ? params.projectId : undefined);
			if (singleId) affectedIds.add(String(singleId));
			for (const listKey of ["deleted", "restored"] as const) {
				const list = details[listKey];
				if (Array.isArray(list)) {
					for (const id of list) affectedIds.add(String(id));
				}
			}

			const all =
				(await this.runtime?.gui.listProjects({ includeDeleted: true })) ?? [];
			const matched =
				affectedIds.size > 0
					? all.filter((row) => affectedIds.has(String(row.id)))
					: all;
			const summaries: ProjectForgeProjectSummary[] = [];
			for (const row of matched) {
				let latest: { id?: number | null; reason?: string | null } | undefined;
				if (matched.length <= 5) {
					try {
						const tl = await this.runtime!.gui.getTimeline(String(row.id), {
							limit: 1,
						});
						const first = Array.isArray(tl.timeline)
							? (tl.timeline[0] as Record<string, unknown> | undefined)
							: undefined;
						if (first) {
							latest = {
								id: typeof first.id === "number" ? first.id : null,
								reason:
									typeof first.reason === "string" ? first.reason : null,
							};
						}
					} catch {
						// timeline 读取失败不阻塞主命令结果
					}
				}
				summaries.push(toProjectSummary(row, latest));
			}
			return {
				protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
				full: false,
				projects: summaries,
			};
		} catch {
			return undefined;
		}
	}

	async dispose(): Promise<void> {
		this.disposed = true;
		if (this.initialized && this.runtime) {
			this.initialized = false;
			await this.runtime.cleanup();
		}
	}
}
