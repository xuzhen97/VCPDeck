import type { DatabaseSync } from "node:sqlite";
import { type ConceptRow, HoronEvaluator } from "./evaluator.js";

const SAVEPOINT_NAME = "horon_compile_probe";
const MAX_DEPTH = 32;

/** `CHAIN` 步进进度摘要。 */
export interface CompileChainProgress {
	currentStep: number;
	totalSteps: number;
	waitingFor: string;
}

/** 逆推诊断结果（对齐上游 `backend/models.py:CompileResult`）。 */
export interface FullCompileResult {
	target: string;
	status: "active" | "inhibited" | "unmet_prerequisites";
	missingPrerequisites: string[];
	activeInhibitors: string[];
	chainProgress: CompileChainProgress | null;
	diagnosticTree: string[];
}

interface CompileSnapshot {
	concepts: Map<number, ConceptRow>;
	active: Map<number, number>;
	members: Map<number, Array<[number, number]>>;
	inhibitors: Map<number, number[]>;
	chainSteps: Map<number, Set<number>>;
	hooks: Map<
		number,
		{ eventType: string; tool: string | null; matchPattern: string }
	>;
	assumed: Set<number>;
	reqCache: Map<number, string[]>;
}

function resolveConceptId(
	db: DatabaseSync,
	query: string | number,
): number {
	const raw = String(query).trim();
	if (!raw) {
		throw new Error("Concept target cannot be empty.");
	}
	if (typeof query === "number" || /^\d+$/.test(raw)) {
		const row = db
			.prepare("SELECT id FROM concepts WHERE id = ?")
			.get(Number(raw)) as { id?: number } | undefined;
		if (row?.id !== undefined) return Number(row.id);
	}
	const byName = db
		.prepare("SELECT id FROM concepts WHERE name = ?")
		.get(raw) as { id?: number } | undefined;
	if (byName?.id !== undefined) return Number(byName.id);

	const byAlias = db
		.prepare("SELECT concept_id FROM aliases WHERE alias = ?")
		.get(raw) as { concept_id?: number } | undefined;
	if (byAlias?.concept_id !== undefined) return Number(byAlias.concept_id);

	throw new Error(`Concept not found in local rules.db: '${raw}'.`);
}

function ruleMet(cid: number, snap: CompileSnapshot): boolean {
	const row = snap.concepts.get(cid);
	const mems = snap.members.get(cid) ?? [];
	if (!row || mems.length === 0) return false;
	if (row.activation_type === "AND") {
		return mems.every(([, m]) => snap.active.get(m) === 1);
	}
	if (row.activation_type === "OR") {
		return mems.some(([, m]) => snap.active.get(m) === 1);
	}
	if (row.activation_type === "CHAIN") {
		const maxOrder = Math.max(...mems.map(([idx]) => idx));
		return snap.chainSteps.get(cid)?.has(maxOrder) ?? false;
	}
	return false;
}

function chainPosition(
	cid: number,
	snap: CompileSnapshot,
): { k: number; total: number; waiting: number | null } {
	const mems = snap.members.get(cid) ?? [];
	const total = mems.length > 0 ? Math.max(...mems.map(([idx]) => idx)) : 0;
	const steps = snap.chainSteps.get(cid) ?? new Set<number>();
	const k = steps.size > 0 ? Math.max(...steps) : 0;
	const waitingEntry =
		k < total ? mems.find(([idx]) => idx === k + 1) : undefined;
	return { k, total, waiting: waitingEntry ? waitingEntry[1] : null };
}

function chainProgressOf(
	cid: number,
	snap: CompileSnapshot,
): CompileChainProgress | null {
	const row = snap.concepts.get(cid);
	if (!row || row.activation_type !== "CHAIN") return null;
	const { k, total, waiting } = chainPosition(cid, snap);
	if (waiting === null) return null;
	return {
		currentStep: k,
		totalSteps: total,
		waitingFor: snap.concepts.get(waiting)?.name ?? String(waiting),
	};
}

function memberRef(cid: number, snap: CompileSnapshot): string {
	const row = snap.concepts.get(cid);
	if (!row) return String(cid);
	if (row.role === "sensor") return row.name;
	if (row.role === "plain") {
		return `「${row.name}」[配置错误: plain 恒为 0]`;
	}
	return `「${row.name}」`;
}

function requirementsOfNode(
	cid: number,
	snap: CompileSnapshot,
	depth: number,
): string[] {
	if (snap.active.get(cid) === 1 || depth > MAX_DEPTH) return [];
	const cached = snap.reqCache.get(cid);
	if (cached) return cached;

	const row = snap.concepts.get(cid);
	if (!row) return [];

	let reqs: string[];
	if (row.role === "sensor") {
		reqs = [row.name];
	} else if (row.role === "plain") {
		reqs = [`[配置错误] plain「${row.name}」被当作前置，但它电位恒为 0`];
	} else {
		reqs = ruleMet(cid, snap)
			? []
			: requirementsOfRule(cid, snap, depth);
		const inhs = (snap.inhibitors.get(cid) ?? [])
			.filter((i) => snap.active.get(i) === 1)
			.map((i) => snap.concepts.get(i)?.name ?? String(i));
		if (inhs.length > 0) {
			reqs = [
				...reqs,
				`解除「${row.name}」的抑制（抑制源: ${inhs.join("、")}）`,
			];
		}
	}
	snap.reqCache.set(cid, reqs);
	return reqs;
}

function requirementsOfRule(
	cid: number,
	snap: CompileSnapshot,
	depth: number,
): string[] {
	const row = snap.concepts.get(cid);
	if (!row) return [];
	const mems = snap.members.get(cid) ?? [];
	if (mems.length === 0) {
		return [`[配置错误]「${row.name}」未配置任何前置（孤岛死锁）`];
	}

	if (row.activation_type === "AND") {
		const out: string[] = [];
		for (const [, m] of mems) {
			for (const req of requirementsOfNode(m, snap, depth + 1)) {
				if (!out.includes(req)) out.push(req);
			}
		}
		return out;
	}

	if (row.activation_type === "OR") {
		const alts: string[] = [];
		for (const [, m] of mems) {
			if (snap.active.get(m) === 1) continue;
			const alt = memberRef(m, snap);
			if (!alts.includes(alt)) alts.push(alt);
		}
		if (alts.length === 0) return [];
		return alts.length === 1 ? [alts[0]] : [alts.join(" 或 ")];
	}

	if (row.activation_type === "CHAIN") {
		const { k, total, waiting } = chainPosition(cid, snap);
		if (waiting === null) {
			if (k >= total) return [];
			return [
				`[配置错误] CHAIN「${row.name}」步骤编号不连续，找不到第 ${k + 1} 步`,
			];
		}
		const wname = snap.concepts.get(waiting)?.name ?? String(waiting);
		const rest = total - k - 1;
		const tail = rest > 0 ? `（之后还有 ${rest} 步）` : "";
		if (snap.active.get(waiting) === 1) {
			return [
				`「${wname}」再产生一次上升沿（0→1），推进 CHAIN「${row.name}」第 ${k + 1}/${total} 步${tail}`,
			];
		}
		if (depth === 0) {
			return requirementsOfNode(waiting, snap, depth + 1);
		}
		return [
			`CHAIN「${row.name}」第 ${k + 1}/${total} 步需要 ${memberRef(waiting, snap)}${tail}`,
		];
	}

	return [`[配置错误]「${row.name}」的 activation_type 无效: ${String(row.activation_type)}`];
}

function nodeLabel(cid: number, snap: CompileSnapshot): string {
	const row = snap.concepts.get(cid)!;
	const on = snap.active.get(cid) === 1;
	const inhibited =
		!on &&
		(row.role === "logic" || row.role === "guard") &&
		ruleMet(cid, snap) &&
		(snap.inhibitors.get(cid) ?? []).some((i) => snap.active.get(i) === 1);
	const mark = on ? "✓" : inhibited ? "⛔" : "✗";
	let kind: string = row.role;
	if (row.role === "sensor") {
		kind = `sensor/${row.lifespan ?? "unknown"}`;
	} else if (row.role === "logic" || row.role === "guard") {
		kind = `${row.role}/${row.activation_type ?? "unknown"}`;
	}
	const suffix = snap.assumed.has(cid) ? " (假设)" : "";
	return `${mark} ${row.name} [${kind}]${suffix}`;
}

function sensorHint(cid: number, snap: CompileSnapshot): string {
	const row = snap.concepts.get(cid)!;
	if (row.lifespan === "permanent") {
		return "需人工 `set active`（permanent 开关）";
	}
	const hook = snap.hooks.get(cid);
	if (!hook) {
		return `[配置错误] ${row.lifespan ?? "unknown"} 传感器没有 sensor_hook，永远无法点亮`;
	}
	const tool = hook.tool ? `[${hook.tool}]` : "";
	return `等待 ${hook.eventType}${tool} 事件（规则用 read_hook ${cid} 查看）`;
}

function renderTree(
	cid: number,
	snap: CompileSnapshot,
	out: string[],
	depth: number,
	seen: Set<number>,
	root = false,
	prefix = "",
): void {
	const indent = "  ".repeat(depth);
	const label = nodeLabel(cid, snap);
	if (seen.has(cid)) {
		out.push(`${indent}${prefix}${label} (见上)`);
		return;
	}
	seen.add(cid);

	const row = snap.concepts.get(cid);
	if (!row) return;
	const on = snap.active.get(cid) === 1;

	if (row.role === "sensor") {
		const hint = on ? "" : ` — ${sensorHint(cid, snap)}`;
		out.push(`${indent}${prefix}${label}${hint}`);
		return;
	}
	out.push(`${indent}${prefix}${label}`);

	if ((row.role !== "logic" && row.role !== "guard") || depth > MAX_DEPTH) {
		return;
	}

	const childIndent = "  ".repeat(depth + 1);
	for (const i of snap.inhibitors.get(cid) ?? []) {
		if (snap.active.get(i) === 1) {
			out.push(
				`${childIndent}⛔ 活跃抑制源: ${snap.concepts.get(i)?.name ?? String(i)}`,
			);
		}
	}

	if (on && !root) return;

	const mems = snap.members.get(cid) ?? [];
	if (mems.length === 0) {
		out.push(`${childIndent}[配置错误] 未配置任何前置（孤岛死锁）`);
		return;
	}

	if (row.activation_type === "CHAIN") {
		const { k, total } = chainPosition(cid, snap);
		out.push(`${childIndent}CHAIN 进度 ${k}/${total}`);
		for (const [idx, m] of mems) {
			const pos = idx <= k ? "✓ 已过" : idx === k + 1 ? "→ 等待" : "  未到";
			if (idx === k + 1 && snap.active.get(m) === 0) {
				renderTree(m, snap, out, depth + 1, seen, false, `${idx}. ${pos} `);
			} else {
				out.push(`${childIndent}${idx}. ${pos} ${nodeLabel(m, snap)}`);
			}
		}
		return;
	}

	if (row.activation_type === "OR" && mems.length > 1) {
		out.push(`${childIndent}(任一满足即可)`);
	}
	for (const [, m] of mems) {
		renderTree(m, snap, out, depth + 1, seen);
	}
}

function probeSnapshot(
	db: DatabaseSync,
	sessionId: string,
	assumeIds: number[],
): CompileSnapshot {
	const ev = new HoronEvaluator(db, sessionId);
	let usedSavepoint = false;

	// 优先以 BEGIN IMMEDIATE 获取写锁（享受 busy_timeout，避免 WAL 下 DEFERRED 升级写锁触发 SQLITE_BUSY_SNAPSHOT）；
	// 若外层已在事务中，自动降级使用 SAVEPOINT。无论何种分支，退出时必回滚保证零副作用。
	try {
		db.exec("BEGIN IMMEDIATE");
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (/within a transaction/i.test(msg)) {
			db.exec(`SAVEPOINT ${SAVEPOINT_NAME}`);
			usedSavepoint = true;
		} else {
			throw err;
		}
	}

	try {
		// 在同一事务快照内读取 baseline 并无条件跑一趟 evaluate（兼做环检测，对齐上游 _db_compile.py）
		const baseline = ev.deriveActiveStates();
		ev.evaluate({ inTransaction: true });
		for (const sid of assumeIds) {
			if (baseline.get(sid) === 1) {
				ev.evaluate({ deactivatedSensors: [sid], inTransaction: true });
			}
			ev.evaluate({ activatedSensors: [sid], inTransaction: true });
		}

		const conceptRows = db
			.prepare(
				"SELECT id, name, role, is_active, lifespan, activation_type, on_fire FROM concepts",
			)
			.all() as unknown as ConceptRow[];
		const concepts = new Map<number, ConceptRow>();
		for (const r of conceptRows) {
			const id = Number(r.id);
			concepts.set(id, {
				id,
				name: String(r.name),
				role: r.role,
				is_active: Number(r.is_active) === 1 ? 1 : 0,
				lifespan: r.lifespan ?? null,
				activation_type: r.activation_type ?? null,
				on_fire: r.on_fire ?? null,
			});
		}

		const active = ev.deriveActiveStates();

		const members = new Map<number, Array<[number, number]>>();
		const cmRows = db
			.prepare(
				"SELECT parent_concept_id, member_concept_id, order_index " +
					"FROM compose_members ORDER BY parent_concept_id, order_index",
			)
			.all() as Array<Record<string, unknown>>;
		for (const r of cmRows) {
			const pId = Number(r.parent_concept_id);
			const list = members.get(pId) ?? [];
			list.push([Number(r.order_index), Number(r.member_concept_id)]);
			members.set(pId, list);
		}

		const inhibitors = new Map<number, number[]>();
		const inhRows = db
			.prepare(
				"SELECT target_concept_id, inhibitor_concept_id FROM inhibitions ORDER BY inhibitor_concept_id",
			)
			.all() as Array<Record<string, unknown>>;
		for (const r of inhRows) {
			const tId = Number(r.target_concept_id);
			const list = inhibitors.get(tId) ?? [];
			list.push(Number(r.inhibitor_concept_id));
			inhibitors.set(tId, list);
		}

		const chainSteps = new Map<number, Set<number>>();
		const stepRows = db
			.prepare(
				"SELECT chain_concept_id, current_order FROM active_chain_instances WHERE session_id = ?",
			)
			.all(sessionId) as Array<Record<string, unknown>>;
		for (const r of stepRows) {
			const cid = Number(r.chain_concept_id);
			const set = chainSteps.get(cid) ?? new Set<number>();
			set.add(Number(r.current_order));
			chainSteps.set(cid, set);
		}

		const hooks = new Map<
			number,
			{ eventType: string; tool: string | null; matchPattern: string }
		>();
		const hookRows = db
			.prepare(
				"SELECT sensor_concept_id, event_type, tool, match_pattern FROM sensor_hooks",
			)
			.all() as Array<Record<string, unknown>>;
		for (const r of hookRows) {
			hooks.set(Number(r.sensor_concept_id), {
				eventType: String(r.event_type),
				tool: r.tool == null ? null : String(r.tool),
				matchPattern: String(r.match_pattern),
			});
		}

		return {
			concepts,
			active,
			members,
			inhibitors,
			chainSteps,
			hooks,
			assumed: new Set(assumeIds),
			reqCache: new Map(),
		};
	} finally {
		if (usedSavepoint) {
			try {
				db.exec(`ROLLBACK TO ${SAVEPOINT_NAME}`);
			} catch {
				/* 绝不覆盖 try 块中的原始异常 */
			}
			try {
				db.exec(`RELEASE ${SAVEPOINT_NAME}`);
			} catch {
				/* ignore */
			}
		} else {
			try {
				db.exec("ROLLBACK");
			} catch {
				/* 绝不覆盖 try 块中的原始异常 */
			}
		}
	}
}

/**
 * 完整逆向求解诊断（对齐上游 `backend/_db_compile.py:compile`）：
 * 在 SQLite `SAVEPOINT` 中运行假设求值后回滚，保证对本地 `rules.db` 零副作用。
 */
export function compileConcept(
	db: DatabaseSync,
	sessionId: string,
	params: { target: string | number; assume?: Array<string | number> },
): FullCompileResult {
	const targetId = resolveConceptId(db, params.target);
	const targetRow = db
		.prepare("SELECT name, role FROM concepts WHERE id = ?")
		.get(targetId) as { name: string; role: ConceptRow["role"] } | undefined;
	if (!targetRow) {
		throw new Error(`Concept not found in local rules.db: '${String(params.target)}'.`);
	}
	if (targetRow.role === "plain") {
		throw new Error(
			`'${targetRow.name}' 是 plain 砖块，不参与电路，没有可诊断的电位。`,
		);
	}

	const assumeIds: number[] = [];
	for (const q of params.assume ?? []) {
		const cid = resolveConceptId(db, q);
		const row = db
			.prepare("SELECT name, role FROM concepts WHERE id = ?")
			.get(cid) as { name: string; role: ConceptRow["role"] } | undefined;
		if (!row || row.role !== "sensor") {
			throw new Error(
				`--assume 只接受 sensor：'${row?.name ?? String(q)}' 是 ${row?.role ?? "unknown"}。` +
					"logic/guard 的电位由规则推导，请改为假设它上游的传感器。",
			);
		}
		if (!assumeIds.includes(cid)) {
			assumeIds.push(cid);
		}
	}

	const snap = probeSnapshot(db, sessionId, assumeIds);
	const row = snap.concepts.get(targetId)!;
	const name = row.name;
	const role = row.role;

	const tree: string[] = [];
	renderTree(targetId, snap, tree, 0, new Set<number>(), true);

	if (snap.active.get(targetId) === 1) {
		return {
			target: name,
			status: "active",
			missingPrerequisites: [],
			activeInhibitors: [],
			chainProgress: null,
			diagnosticTree: tree,
		};
	}

	if (role === "sensor") {
		return {
			target: name,
			status: "unmet_prerequisites",
			missingPrerequisites: [name],
			activeInhibitors: [],
			chainProgress: null,
			diagnosticTree: tree,
		};
	}

	const activeInhs = (snap.inhibitors.get(targetId) ?? [])
		.filter((i) => snap.active.get(i) === 1)
		.map((i) => snap.concepts.get(i)?.name ?? String(i));

	if (ruleMet(targetId, snap) && activeInhs.length > 0) {
		return {
			target: name,
			status: "inhibited",
			missingPrerequisites: [],
			activeInhibitors: activeInhs,
			chainProgress: null,
			diagnosticTree: tree,
		};
	}

	const missing = [...requirementsOfRule(targetId, snap, 0)];
	if (activeInhs.length > 0) {
		missing.push(
			`解除「${name}」的抑制（抑制源: ${activeInhs.join("、")}）`,
		);
	}
	return {
		target: name,
		status: "unmet_prerequisites",
		missingPrerequisites: missing,
		activeInhibitors: activeInhs,
		chainProgress: chainProgressOf(targetId, snap),
		diagnosticTree: tree,
	};
}

/** 格式化逆推诊断结果为人类/模型可读行动指引（对齐上游 `frontend/cli.py:_format_compile`）。 */
export function formatCompileResult(result: FullCompileResult): string {
	const lines: string[] = [];
	const target = result.target;

	if (result.status === "active") {
		lines.push(`[✓ 导通放行] 概念 '${target}' 条件已全部满足，处于就绪状态。`);
	} else if (result.status === "inhibited") {
		const inhStr =
			result.activeInhibitors.length > 0
				? result.activeInhibitors.map((n) => `'${n}'`).join(", ")
				: "未知抑制源";
		lines.push(
			`[⛔ 抑制锁死] 概念 '${target}' 前置条件已达成，但受活跃抑制源 (${inhStr}) 压制，输出被切断。`,
		);
	} else {
		if (result.chainProgress) {
			const cp = result.chainProgress;
			lines.push(
				`[⏳ 序列等待] 概念 '${target}' 进行至第 ${cp.currentStep}/${cp.totalSteps} 步，等待: '${cp.waitingFor}'`,
			);
		} else {
			lines.push(`[✗ 缺少前置] 概念 '${target}' 未就绪。`);
		}
		if (result.activeInhibitors.length > 0) {
			const inhStr = result.activeInhibitors.map((n) => `'${n}'`).join(", ");
			lines.push(`  同时受活跃抑制源 (${inhStr}) 压制。`);
		}
		if (result.missingPrerequisites.length > 0) {
			lines.push("  还需要（逐项都要做到）:");
			for (const req of result.missingPrerequisites) {
				lines.push(`    - ${req}`);
			}
		}
	}

	if (result.diagnosticTree.length > 0) {
		lines.push("");
		lines.push("[ 依赖诊断树 ]");
		for (const d of result.diagnosticTree) {
			lines.push(`  ${d}`);
		}
	}

	return lines.join("\n");
}

/** 解析 `horon_cli` 传入的 `compile` 子命令参数（支持 `--target` / `--target=` / `--assume` / `--assume=`，拒绝未知选项）。 */
export function parseCompileCliArgs(cliArgs: string[]): {
	target: string;
	assume: string[];
} {
	let target = "";
	const assume: string[] = [];
	let mode: "none" | "target" | "assume" = "none";

	for (let i = 1; i < cliArgs.length; i++) {
		const token = cliArgs[i];
		if (token === "--target" || token === "-t") {
			if (mode === "target") {
				throw new Error("compile: --target requires a value.");
			}
			mode = "target";
			continue;
		}
		if (token.startsWith("--target=")) {
			if (mode === "target") {
				throw new Error("compile: --target requires a value.");
			}
			const v = token.slice("--target=".length).trim();
			if (!v) {
				throw new Error("compile: --target value cannot be empty.");
			}
			target = v;
			mode = "none";
			continue;
		}
		if (token === "--assume" || token === "-a") {
			if (mode === "target") {
				throw new Error("compile: --target requires a value.");
			}
			mode = "assume";
			continue;
		}
		if (token.startsWith("--assume=")) {
			if (mode === "target") {
				throw new Error("compile: --target requires a value.");
			}
			const v = token.slice("--assume=".length).trim();
			if (v) assume.push(v);
			mode = "none";
			continue;
		}
		if (token.startsWith("-")) {
			throw new Error(
				`compile: unrecognized option '${token}'. Supported options: --target <concept>, --assume <sensor...>.`,
			);
		}
		if (mode === "target") {
			target = token.trim();
			mode = "none";
		} else if (mode === "assume") {
			if (token.trim()) assume.push(token.trim());
		} else if (!target) {
			target = token.trim();
		} else {
			throw new Error(`compile: unexpected positional argument '${token}'.`);
		}
	}

	if (mode === "target") {
		throw new Error("compile: --target requires a value.");
	}
	if (!target) {
		throw new Error(
			'compile requires --target <concept> (e.g. args: ["compile", "--target", "守卫名"]).',
		);
	}
	return { target, assume };
}

/**
 * 为云端 `read_concept` 输出附注本机 `rules.db` 当前会话的实时电位（仅对电路节点输出，避免被云端静态电位误导）。
 */
export function formatLocalCircuitOverlay(
	db: DatabaseSync,
	sessionId: string,
	targets: string[],
): string {
	const ev = new HoronEvaluator(db, sessionId);
	const states = ev.deriveActiveStates();
	const lines: string[] = [];
	const seen = new Set<number>();
	let afterDoubleDash = false;

	for (const raw of targets) {
		const key = raw.trim();
		if (!key) continue;
		if (!afterDoubleDash) {
			if (key === "--") {
				afterDoubleDash = true;
				continue;
			}
			if (key.startsWith("-")) continue;
		}
		let cid: number;
		try {
			cid = resolveConceptId(db, key);
		} catch {
			continue;
		}
		if (seen.has(cid)) continue;
		seen.add(cid);

		const row = db
			.prepare(
				"SELECT id, name, role, lifespan, activation_type FROM concepts WHERE id = ?",
			)
			.get(cid) as
			| {
					id: number;
					name: string;
					role: ConceptRow["role"];
					lifespan: string | null;
					activation_type: string | null;
			  }
			| undefined;
		if (!row || row.role === "plain") continue;

		const isOn = states.get(cid) === 1;
		const badge =
			row.role === "guard"
				? isOn
					? "PASS"
					: "BLOCKED"
				: isOn
					? "ON"
					: "OFF";
		let extra = "";
		if (row.activation_type === "CHAIN") {
			const steps = (
				db
					.prepare(
						"SELECT current_order FROM active_chain_instances WHERE chain_concept_id = ? AND session_id = ? ORDER BY current_order ASC",
					)
					.all(cid, sessionId) as Array<{ current_order: number }>
			).map((r) => Number(r.current_order));
			extra = ` · CHAIN steps=[${steps.join(",")}]`;
		} else if (row.role === "sensor" && row.lifespan) {
			extra = ` (${row.lifespan})`;
		}
		lines.push(`- [${row.id}] ${row.name} (${row.role.toUpperCase()}): ${badge}${extra}`);
	}

	if (lines.length === 0) return "";
	return (
		`\n\n[Local Session Circuit State · session: ${sessionId}]\n` +
		`${lines.join("\n")}`
	);
}
