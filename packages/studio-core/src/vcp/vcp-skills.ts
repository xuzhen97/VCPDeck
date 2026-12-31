import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { VcpDeckClient } from "@vcpdeck/sdk";
import type {
	VcpSkillDetail,
	VcpSkillSummary,
} from "@vcpdeck/shared";
import { withTimeout } from "../core/env-client.js";
import { resolveStudioDataDir } from "../core/studio-store.js";
import { isTrivialShortInput } from "../core/transcript-parser.js";
import type { ResolvedHoronJevConfig } from "../horon/credentials.js";
import { askJev, type JevChoiceQuestion } from "../horon/jev-client.js";

const DEFAULT_INDEX_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_EXPAND_CHARS = 4500;
const DEFAULT_JEV_TIMEOUT_MS = 2200;
const MANAGED_MANIFEST_FILE = ".vcpdeck-managed.json";
const SYNC_ALLOWED_PREFIXES = ["references/", "templates/"];
const MAX_SYNC_EXTRA_FILES_PER_SKILL = 20;

interface CachedSkillsIndexFile {
	version: 1;
	server: string;
	etag: string | null;
	fetchedAt: number;
	skills: VcpSkillSummary[];
}

interface CachedSkillDetailFile {
	version: 1;
	server: string;
	etag: string | null;
	fetchedAt: number;
	detail: VcpSkillDetail;
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
	try {
		if (!existsSync(filePath)) return fallback;
		return JSON.parse(readFileSync(filePath, "utf8")) as T;
	} catch {
		return fallback;
	}
}

function writeJsonAtomic(filePath: string, data: unknown): void {
	try {
		mkdirSync(dirname(filePath), { recursive: true });
		const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
		renameSync(tmp, filePath);
	} catch {
		/* 非阻塞本地缓存容错 */
	}
}

function indexCachePath(dataDir?: string): string {
	return join(resolveStudioDataDir(dataDir), "vcp-skills-index.json");
}

function detailCachePath(name: string, dataDir?: string): string {
	const safe = name.replace(/[^A-Za-z0-9._-]/g, "_");
	return join(resolveStudioDataDir(dataDir), "vcp-skills-cache", `${safe}.json`);
}

/** 读取本地缓存的 VCP Skills 索引（按 server 隔离）。 */
export function loadCachedVcpSkillsIndex(
	server?: string,
	dataDir?: string,
): CachedSkillsIndexFile | null {
	const cached = readJsonSafe<CachedSkillsIndexFile | null>(
		indexCachePath(dataDir),
		null,
	);
	if (!cached || !Array.isArray(cached.skills)) return null;
	if (server && cached.server && cached.server !== server) return null;
	return cached;
}

/** 拉取并缓存 VCP Skills 索引（支持 TTL 复用与失败回退缓存）。 */
export async function fetchVcpSkillsIndexCached(params: {
	client: Pick<VcpDeckClient, "vcpBridge">;
	server: string;
	dataDir?: string;
	forceRefresh?: boolean;
	ttlMs?: number;
	timeoutMs?: number;
}): Promise<{ skills: VcpSkillSummary[]; etag: string | null; fromCache: boolean }> {
	const ttlMs = params.ttlMs ?? DEFAULT_INDEX_TTL_MS;
	const cached = loadCachedVcpSkillsIndex(params.server, params.dataDir);
	const now = Date.now();
	if (
		!params.forceRefresh &&
		cached &&
		now - cached.fetchedAt < ttlMs &&
		cached.skills.length > 0
	) {
		return { skills: cached.skills, etag: cached.etag, fromCache: true };
	}

	try {
		const res = await withTimeout(params.timeoutMs ?? 2500, (signal) =>
			params.client.vcpBridge.listSkills(
				{ refresh: Boolean(params.forceRefresh) },
				signal,
			),
		);
		const entry: CachedSkillsIndexFile = {
			version: 1,
			server: params.server,
			etag: res.etag ?? null,
			fetchedAt: now,
			skills: res.skills,
		};
		writeJsonAtomic(indexCachePath(params.dataDir), entry);
		return { skills: res.skills, etag: entry.etag, fromCache: false };
	} catch {
		if (cached) {
			return { skills: cached.skills, etag: cached.etag, fromCache: true };
		}
		return { skills: [], etag: null, fromCache: true };
	}
}

/** 拉取并按 index etag 缓存单个 VCP Skill 正文详情。 */
export async function fetchVcpSkillDetailCached(params: {
	client: Pick<VcpDeckClient, "vcpBridge">;
	server: string;
	name: string;
	expectedEtag?: string | null;
	dataDir?: string;
	timeoutMs?: number;
}): Promise<VcpSkillDetail | null> {
	const cacheFile = detailCachePath(params.name, params.dataDir);
	const cached = readJsonSafe<CachedSkillDetailFile | null>(cacheFile, null);
	if (
		cached?.detail &&
		cached.server === params.server &&
		(!params.expectedEtag || cached.etag === params.expectedEtag)
	) {
		return cached.detail;
	}
	try {
		const detail = await withTimeout(params.timeoutMs ?? 2500, (signal) =>
			params.client.vcpBridge.getSkill(params.name, signal),
		);
		writeJsonAtomic(cacheFile, {
			version: 1,
			server: params.server,
			etag: params.expectedEtag ?? null,
			fetchedAt: Date.now(),
			detail,
		} satisfies CachedSkillDetailFile);
		return detail;
	} catch {
		return cached?.detail ?? null;
	}
}

/** 本地初筛候选打分条目。 */
export interface ScoredVcpSkillCandidate {
	skill: VcpSkillSummary;
	score: number;
	explicitMention: boolean;
	strongTriggerHits: number;
}

const ASCII_STOPWORDS = new Set([
	"the", "and", "for", "with", "this", "that", "from", "into", "your", "have",
	"will", "can", "use", "using", "need", "want", "help", "please", "make",
	"create", "build", "file", "code", "app", "web", "new", "run",
]);

function tokenizeQuery(text: string): string[] {
	const lower = text.toLowerCase();
	const tokens = new Set<string>();
	// ASCII words >= 3 chars
	for (const m of lower.matchAll(/[a-z0-9][a-z0-9_-]{2,}/g)) {
		const tok = m[0];
		if (!ASCII_STOPWORDS.has(tok)) tokens.add(tok);
	}
	// CJK 2-4 char chunks (split by punctuation/space)
	for (const m of lower.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
		const seg = m[0];
		tokens.add(seg);
		if (seg.length > 2) {
			for (let i = 0; i <= seg.length - 2 && i < 12; i++) {
				tokens.add(seg.slice(i, i + 2));
			}
		}
	}
	return [...tokens];
}

/**
 * 阶段一：毫秒级本地初筛（`< 2ms`）。
 * - 精确点名技能名（如 `shader-dev`）直接高分并豁免滑窗去重；
 * - `triggers` 命中给予强权重；
 * - `description` 关键词重叠作为辅助信号。
 */
export function scoreVcpSkillsLocally(
	prompt: string,
	skills: readonly VcpSkillSummary[],
	options: { skipNames?: Set<string>; limit?: number } = {},
): ScoredVcpSkillCandidate[] {
	const trimmed = prompt.trim();
	if (!trimmed || skills.length === 0) return [];
	const lower = trimmed.toLowerCase();
	const tokens = tokenizeQuery(trimmed);
	const skipNames = options.skipNames ?? new Set<string>();
	const limit = options.limit ?? 3;

	const scored: ScoredVcpSkillCandidate[] = [];

	for (const skill of skills) {
		const nameLower = skill.name.toLowerCase();
		const explicitMention =
			lower.includes(nameLower) ||
			lower.includes(nameLower.replace(/-/g, " "));

		if (!explicitMention && skipNames.has(skill.name)) {
			continue;
		}

		let score = 0;
		let strongTriggerHits = 0;

		if (explicitMention) {
			score += 100;
			strongTriggerHits += 2;
		}

		for (const rawTrig of skill.triggers) {
			const trig = rawTrig.trim().toLowerCase();
			if (!trig || trig.length < 2) continue;
			if (/^[a-z0-9_-]+$/.test(trig)) {
				const re = new RegExp(`(?:^|[^a-z0-9_])${trig.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9_])`, "i");
				if (re.test(lower)) {
					score += 35;
					strongTriggerHits += 1;
				}
			} else if (lower.includes(trig)) {
				score += 35;
				strongTriggerHits += 1;
			}
		}

		const descLower = `${skill.name} ${skill.description}`.toLowerCase();
		let descHits = 0;
		for (const tok of tokens) {
			if (tok.length >= 2 && descLower.includes(tok)) {
				descHits += 1;
			}
		}
		score += Math.min(30, descHits * 7);

		// 最低入围门槛：至少 1 个 trigger 命中，或 description 命中 >= 3 个特征词
		if (explicitMention || strongTriggerHits >= 1 || descHits >= 3) {
			scored.push({ skill, score, explicitMention, strongTriggerHits });
		}
	}

	scored.sort(
		(a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name, "en"),
	);
	return scored.slice(0, limit);
}

/** 自动展开输出结构。 */
export interface MatchAndExpandVcpSkillsResult {
	text: string;
	expandedNames: string[];
	usedJev: boolean;
}

/**
 * 复刻 VCPChat `SkillBridge` 的按轮语义自动展开（ADR-0088）：
 * 1. 阶段一本地初筛（`< 2ms`），零命中直接跳过（0 延迟、0 Token）；
 * 2. 阶段二模糊候选可选并发走 Horon JEV 复筛（无 JEV 或超时时平滑降级为严格高分阈值）；
 * 3. 单轮最多展开 1–2 个技能、总预算 `≤ 4,500` 字符，并附带 `vcp_skill_read` 深读与脚本路由指引。
 */
export async function matchAndExpandVcpSkills(params: {
	prompt: string;
	client: Pick<VcpDeckClient, "vcpBridge">;
	server: string;
	dataDir?: string;
	skipNames?: Set<string>;
	jevConfig?: ResolvedHoronJevConfig | null;
	jevFetch?: typeof fetch;
	maxChars?: number;
	maxSkills?: number;
}): Promise<MatchAndExpandVcpSkillsResult> {
	const prompt = params.prompt.trim();
	if (!prompt || prompt.startsWith("/") || isTrivialShortInput(prompt)) {
		return { text: "", expandedNames: [], usedJev: false };
	}

	const indexRes = await fetchVcpSkillsIndexCached({
		client: params.client,
		server: params.server,
		dataDir: params.dataDir,
		timeoutMs: 2000,
	});
	if (indexRes.skills.length === 0) {
		return { text: "", expandedNames: [], usedJev: false };
	}

	const candidates = scoreVcpSkillsLocally(prompt, indexRes.skills, {
		skipNames: params.skipNames,
		limit: 3,
	});
	if (candidates.length === 0) {
		return { text: "", expandedNames: [], usedJev: false };
	}

	const maxSkills = Math.min(2, Math.max(1, params.maxSkills ?? 1));
	const maxChars = params.maxChars ?? DEFAULT_MAX_EXPAND_CHARS;

	let selected: ScoredVcpSkillCandidate[] = [];
	let usedJev = false;

	// 强确定命中（显式点名或 >=2 个触发词）直接放行，无需浪费 JEV 延迟
	const definite = candidates.filter(
		(c) => c.explicitMention || c.strongTriggerHits >= 2,
	);
	if (definite.length > 0) {
		selected = definite.slice(0, maxSkills);
	} else if (params.jevConfig) {
		// 阶段二：复用现有 Horon JEV 并发多题复筛
		usedJev = true;
		const questions: Record<string, JevChoiceQuestion> = {};
		for (const c of candidates) {
			questions[c.skill.name] = {
				type: "choice",
				instructions: `判断当前用户任务是否确实需要加载 VCP Skill「${c.skill.name}」的专业指南。仅当任务与该技能核心能力高度匹配时选 yes，泛泛提及或无关选 no。`,
				criteria: {
					yes: `需要加载技能 ${c.skill.name}（${c.skill.description.slice(0, 180)}）`,
					no: "不需要加载该技能",
				},
			};
		}
		try {
			const answers = await askJev(
				params.jevConfig,
				`用户输入：\n${prompt.slice(0, 1200)}`,
				questions,
				{ timeoutMs: DEFAULT_JEV_TIMEOUT_MS, fetchImpl: params.jevFetch },
			);
			const passed = candidates
				.map((c) => ({
					cand: c,
					yesProb: Number(answers[c.skill.name]?.probabilities?.yes ?? 0),
				}))
				.filter(
					({ cand, yesProb }) =>
						yesProb >= Math.max(0.55, cand.skill.threshold || 0.35),
				)
				.sort((a, b) => b.yesProb - a.yesProb)
				.slice(0, maxSkills)
				.map((x) => x.cand);
			selected = passed;
		} catch {
			// JEV 超时或失败时降级为严格高分阈值（避免误展开）
			selected = candidates
				.filter((c) => c.score >= 45)
				.slice(0, maxSkills);
		}
	} else {
		// 未配 JEV 时，仅对较高确定性的触发词命中放行
		selected = candidates
			.filter((c) => c.strongTriggerHits >= 1 && c.score >= 42)
			.slice(0, maxSkills);
	}

	if (selected.length === 0) {
		return { text: "", expandedNames: [], usedJev };
	}

	const details = await Promise.all(
		selected.map((c) =>
			fetchVcpSkillDetailCached({
				client: params.client,
				server: params.server,
				name: c.skill.name,
				expectedEtag: indexRes.etag,
				dataDir: params.dataDir,
				timeoutMs: 2000,
			}),
		),
	);

	const blocks: string[] = [];
	const expandedNames: string[] = [];
	let remaining = maxChars;

	for (const detail of details) {
		if (!detail || remaining < 300) continue;
		const refs = detail.files.filter(
			(f) => f.startsWith("references/") || f.startsWith("templates/"),
		);
		const hints: string[] = [];
		if (refs.length > 0) {
			hints.push(
				`如需按需查阅附属文档（${refs.slice(0, 6).join(", ")}${refs.length > 6 ? "…" : ""}），请调用 \`vcp_skill_read(name="${detail.name}", filePath="...")\`。`,
			);
		}
		if (detail.hasScripts) {
			hints.push(
				`该技能含脚本：涉及图像/媒体生成通道优先通过 MCP 网关调用 \`vcp__*\` 生态插件（免本机密钥）；重环境依赖脚本可经 VCPDeck 受控机远程执行。`,
			);
		}

		const header = `### [VCP Skill: ${detail.name}] (${detail.category})${hints.length > 0 ? `\n> ${hints.join(" ")}` : ""}\n`;
		const bodyBudget = Math.max(200, remaining - header.length - 80);
		let body = detail.body || detail.skillMd;
		if (body.length > bodyBudget) {
			body = `${body.slice(0, bodyBudget).trimEnd()}\n\n…（正文已按上下文预算截断，完整内容请调用 \`vcp_skill_read(name="${detail.name}")\`）`;
		}
		const section = `${header}\n${body}`;
		blocks.push(section);
		expandedNames.push(detail.name);
		remaining -= section.length + 4;
	}

	if (blocks.length === 0) {
		return { text: "", expandedNames: [], usedJev };
	}

	return {
		text: `[vcp-skill-auto-expanded]\n以下 VCP SkillBridge 技能与本轮需求高度相关，已自动按需展开核心指南：\n\n${blocks.join("\n\n---\n\n")}`,
		expandedNames,
		usedJev,
	};
}

/** 本地镜像同步结果统计。 */
export interface SyncVcpSkillsLocalResult {
	targetDir: string;
	syncedCount: number;
	removedCount: number;
	skillNames: string[];
}

interface ManagedSkillsManifest {
	version: 1;
	updatedAt: string;
	managedDirs: string[];
}

/**
 * 将远端 VCP SkillBridge 技能增量同步至本地目录（供 Antigravity 启动期静态 `<skills>` 发现）。
 * - 统一使用 `vcp-<name>` 目录名，并在根目录写入 `.vcpdeck-managed.json`；
 * - 仅清理上次托管但远端已移除的目录，绝不误删用户自定义或插件自带技能。
 */
export async function syncVcpSkillsToLocalDir(params: {
	client: Pick<VcpDeckClient, "vcpBridge">;
	targetDir: string;
	server?: string;
	dataDir?: string;
	includeExtraFiles?: boolean;
}): Promise<SyncVcpSkillsLocalResult> {
	const listRes = await params.client.vcpBridge.listSkills({ refresh: true });
	mkdirSync(params.targetDir, { recursive: true });

	const manifestPath = join(params.targetDir, MANAGED_MANIFEST_FILE);
	const prevManifest = readJsonSafe<ManagedSkillsManifest>(manifestPath, {
		version: 1,
		updatedAt: "",
		managedDirs: [],
	});

	const nextManagedDirs: string[] = [];
	const syncedNames: string[] = [];

	for (const summary of listRes.skills) {
		const dirName = `vcp-${summary.name}`;
		const skillDir = join(params.targetDir, dirName);
		let detail: VcpSkillDetail;
		try {
			detail = await params.client.vcpBridge.getSkill(summary.name);
		} catch {
			continue;
		}
		mkdirSync(skillDir, { recursive: true });

		// 确保 SKILL.md 包含有效 frontmatter（name + description）供 AGY 扫描识别
		const rawMd = detail.skillMd || detail.body;
		const hasFrontmatter = /^---\s*\r?\n[\s\S]*?\r?\n---/.test(rawMd);
		const safeDesc = (detail.description || detail.name)
			.replace(/\r?\n/g, " ")
			.replace(/"/g, '\\"');
		const extraHint = detail.hasScripts
			? "\n\n> [VCPDeck Sync] 涉及 VCP 通道脚本可优先通过 MCP 网关调用 `vcp__*` 生态插件，或使用 `vcp_skill_read` 读取更多远端文件。\n"
			: "";
		const finalSkillMd = hasFrontmatter
			? `${rawMd}${extraHint}`
			: `---\nname: ${dirName}\ndescription: "${safeDesc}"\n---\n\n${rawMd}${extraHint}`;

		writeFileSync(join(skillDir, "SKILL.md"), finalSkillMd, "utf8");

		if (params.includeExtraFiles !== false) {
			const extraFiles = detail.files
				.filter((f) =>
					SYNC_ALLOWED_PREFIXES.some((prefix) => f.startsWith(prefix)),
				)
				.slice(0, MAX_SYNC_EXTRA_FILES_PER_SKILL);
			for (const rel of extraFiles) {
				try {
					const fileRes = await params.client.vcpBridge.readSkillFile(
						summary.name,
						rel,
					);
					const dst = join(skillDir, ...rel.split("/"));
					mkdirSync(dirname(dst), { recursive: true });
					writeFileSync(dst, fileRes.content, "utf8");
				} catch {
					/* 单个附属文件（如二进制/超大文件）跳过，不阻断整技能同步 */
				}
			}
		}

		nextManagedDirs.push(dirName);
		syncedNames.push(summary.name);
	}

	const nextSet = new Set(nextManagedDirs);
	let removedCount = 0;
	for (const oldDir of prevManifest.managedDirs) {
		if (!oldDir.startsWith("vcp-") || nextSet.has(oldDir)) continue;
		const fullOld = join(params.targetDir, oldDir);
		try {
			if (existsSync(fullOld)) {
				rmSync(fullOld, { recursive: true, force: true });
				removedCount += 1;
			}
		} catch {
			/* ignore */
		}
	}

	writeJsonAtomic(manifestPath, {
		version: 1,
		updatedAt: new Date().toISOString(),
		managedDirs: nextManagedDirs,
	} satisfies ManagedSkillsManifest);

	// 同步更新本地索引缓存
	if (params.server) {
		writeJsonAtomic(indexCachePath(params.dataDir), {
			version: 1,
			server: params.server,
			etag: listRes.etag ?? null,
			fetchedAt: Date.now(),
			skills: listRes.skills,
		} satisfies CachedSkillsIndexFile);
	}

	return {
		targetDir: params.targetDir,
		syncedCount: syncedNames.length,
		removedCount,
		skillNames: syncedNames,
	};
}
