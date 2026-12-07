import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type {
	ProjectForgeWorkspaceInfo,
	ProjectForgeWorkspaceUpsertInput,
} from "@vcpdeck/shared";

interface WorkspaceFileState {
	version: 1;
	activeWorkspaceId: string | null;
	workspaces: ProjectForgeWorkspaceInfo[];
}

function defaultWorkspacesFile(): string {
	return (
		process.env.VCPDECK_PF_WORKSPACES_FILE ||
		join(homedir(), ".vcpdeck", "projectforge", "workspaces.json")
	);
}

function sanitizeAlias(raw: string): string {
	return raw
		.trim()
		.toLowerCase()
		.replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

function computeWorkspaceId(absPath: string): string {
	const normalized =
		process.platform === "win32" ? absPath.toLowerCase() : absPath;
	return `ws_${createHash("sha1").update(normalized).digest("hex").slice(0, 12)}`;
}

function parseSeedWorkspaces(raw: string | undefined): ProjectForgeWorkspaceUpsertInput[] {
	const trimmed = String(raw || "").trim();
	if (!trimmed) return [];
	if (trimmed.startsWith("[")) {
		try {
			const parsed = JSON.parse(trimmed) as unknown;
			if (!Array.isArray(parsed)) return [];
			return parsed
				.filter(
					(item): item is Record<string, unknown> =>
						typeof item === "object" && item !== null,
				)
				.map((item) => ({
					...(typeof item.id === "string" && item.id.trim()
						? { id: item.id.trim() }
						: {}),
					alias:
						typeof item.alias === "string" && item.alias.trim()
							? item.alias.trim()
							: basename(String(item.path || "")),
					path: String(item.path || "").trim(),
					enabled: item.enabled !== false,
				}))
				.filter((item) => item.path.length > 0);
		} catch {
			return [];
		}
	}
	return trimmed
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean)
		.map((part) => {
			const eq = part.indexOf("=");
			if (eq > 0) {
				const alias = part.slice(0, eq).trim();
				const wsPath = part.slice(eq + 1).trim();
				return { alias, path: wsPath, enabled: true };
			}
			return {
				alias: basename(resolve(part)) || "workspace",
				path: part,
				enabled: true,
			};
		})
		.filter((item) => item.path.length > 0);
}

/**
 * 目标机本地 ProjectForge 工作区存储。
 * 持久化于 `~/.vcpdeck/projectforge/workspaces.json`，重启自动恢复，
 * 并作为 `WorkspaceServiceFacade` 实时提供给 `@vcpdeck/projectforge-runtime`。
 */
export class ProjectForgeWorkspaceStore {
	private readonly filePath: string;
	private state: WorkspaceFileState;

	constructor(filePath: string = defaultWorkspacesFile()) {
		this.filePath = resolve(filePath);
		this.state = this.loadOrSeed();
	}

	private loadOrSeed(): WorkspaceFileState {
		if (existsSync(this.filePath)) {
			try {
				const raw = JSON.parse(readFileSync(this.filePath, "utf8")) as unknown;
				if (
					typeof raw === "object" &&
					raw !== null &&
					Array.isArray((raw as WorkspaceFileState).workspaces)
				) {
					const parsed = raw as WorkspaceFileState;
					return {
						version: 1,
						activeWorkspaceId:
							typeof parsed.activeWorkspaceId === "string"
								? parsed.activeWorkspaceId
								: null,
						workspaces: parsed.workspaces
							.filter(
								(w) =>
									w &&
									typeof w.id === "string" &&
									typeof w.alias === "string" &&
									typeof w.path === "string",
							)
							.map((w) => ({
								id: w.id,
								alias: w.alias,
								path: resolve(w.path),
								enabled: w.enabled !== false,
							})),
					};
				}
			} catch {
				// 损坏文件不阻塞启动，回退为空列表
			}
		}
		const seeded: WorkspaceFileState = {
			version: 1,
			activeWorkspaceId: null,
			workspaces: [],
		};
		const seeds = parseSeedWorkspaces(process.env.VCPDECK_PF_WORKSPACES);
		for (const seed of seeds) {
			const abs = resolve(seed.path);
			const id = seed.id || computeWorkspaceId(abs);
			const alias =
				sanitizeAlias(seed.alias) || sanitizeAlias(basename(abs)) || id;
			seeded.workspaces.push({
				id,
				alias,
				path: abs,
				enabled: seed.enabled !== false,
			});
			if (!seeded.activeWorkspaceId && seed.enabled !== false) {
				seeded.activeWorkspaceId = id;
			}
		}
		if (seeds.length > 0) {
			this.saveState(seeded);
		}
		return seeded;
	}

	private saveState(next: WorkspaceFileState): void {
		mkdirSync(dirname(this.filePath), { recursive: true });
		const tmp = `${this.filePath}.${process.pid}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
		renameSync(tmp, this.filePath);
	}

	list(): ProjectForgeWorkspaceInfo[] {
		const activeId = this.getActiveWorkspaceId();
		return this.state.workspaces.map((ws) => ({
			...ws,
			active: ws.id === activeId,
		}));
	}

	getActiveWorkspaceId(): string | null {
		if (this.state.activeWorkspaceId) {
			const active = this.state.workspaces.find(
				(w) => w.id === this.state.activeWorkspaceId && w.enabled,
			);
			if (active) return active.id;
		}
		const firstEnabled = this.state.workspaces.find((w) => w.enabled);
		return firstEnabled ? firstEnabled.id : null;
	}

	upsert(input: ProjectForgeWorkspaceUpsertInput): ProjectForgeWorkspaceInfo {
		const absPath = resolve(input.path);
		const targetId = input.id || computeWorkspaceId(absPath);
		const normAlias =
			sanitizeAlias(input.alias) || sanitizeAlias(basename(absPath)) || targetId;
		const enabled = input.enabled !== false;

		const aliasConflict = this.state.workspaces.find(
			(w) =>
				w.id !== targetId &&
				w.alias.toLowerCase() === normAlias.toLowerCase(),
		);
		if (aliasConflict) {
			throw new Error(`工作区别名「${normAlias}」已被 ${aliasConflict.path} 占用`);
		}

		const nextList = [...this.state.workspaces];
		const existingIndex = nextList.findIndex(
			(w) =>
				w.id === targetId ||
				(process.platform === "win32"
					? w.path.toLowerCase() === absPath.toLowerCase()
					: w.path === absPath),
		);
		const record: ProjectForgeWorkspaceInfo = {
			id: existingIndex >= 0 ? (nextList[existingIndex]?.id ?? targetId) : targetId,
			alias: normAlias,
			path: absPath,
			enabled,
		};
		if (existingIndex >= 0) {
			nextList[existingIndex] = record;
		} else {
			nextList.push(record);
		}
		let activeWorkspaceId = this.state.activeWorkspaceId;
		if (input.setActive === true || (!activeWorkspaceId && enabled)) {
			activeWorkspaceId = record.id;
		} else if (activeWorkspaceId === record.id && !enabled) {
			activeWorkspaceId = null;
		}
		this.state = { version: 1, activeWorkspaceId, workspaces: nextList };
		this.saveState(this.state);
		return { ...record, active: record.id === this.getActiveWorkspaceId() };
	}

	remove(idOrAlias: string): boolean {
		const key = idOrAlias.trim().toLowerCase();
		const target = this.state.workspaces.find(
			(w) => w.id.toLowerCase() === key || w.alias.toLowerCase() === key,
		);
		if (!target) return false;
		const nextList = this.state.workspaces.filter((w) => w.id !== target.id);
		const activeWorkspaceId =
			this.state.activeWorkspaceId === target.id
				? null
				: this.state.activeWorkspaceId;
		this.state = { version: 1, activeWorkspaceId, workspaces: nextList };
		this.saveState(this.state);
		return true;
	}

	setActive(idOrAlias: string): ProjectForgeWorkspaceInfo {
		const key = idOrAlias.trim().toLowerCase();
		const target = this.state.workspaces.find(
			(w) => w.id.toLowerCase() === key || w.alias.toLowerCase() === key,
		);
		if (!target) {
			throw new Error(`工作区不存在: ${idOrAlias}`);
		}
		if (!target.enabled) {
			throw new Error(`工作区「${target.alias}」已停用，无法设为当前工作区`);
		}
		this.state = {
			...this.state,
			activeWorkspaceId: target.id,
		};
		this.saveState(this.state);
		return { ...target, active: true };
	}
}
