import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/** 单次随 `/v1/cli` 上报审计行的最大字节数（对齐上游 `AUDIT_ROWS_MAX_BYTES`）。 */
export const AUDIT_ROWS_MAX_BYTES = 300_000;

/** 规则表名列表（同步时整表替换为云端快照）。 */
export const HORON_RULE_TABLE_COLUMNS = {
	sensor_hooks: [
		"id",
		"sensor_concept_id",
		"event_type",
		"tool",
		"match_pattern",
		"created_at",
		"adapter",
		"jev_question",
		"jev_threshold",
	],
	tool_guards: [
		"id",
		"guard_concept_id",
		"tool",
		"args_pattern",
		"created_at",
		"adapter",
	],
	compose_members: ["parent_concept_id", "member_concept_id", "order_index"],
	inhibitions: ["target_concept_id", "inhibitor_concept_id", "created_at"],
	aliases: ["alias", "concept_id"],
} as const;

/** `concepts` 表参与云端规则同步的电路列（顺序与上游 `CONCEPT_COLUMNS` 一致）。 */
export const HORON_CONCEPT_COLUMNS = [
	"id",
	"name",
	"role",
	"is_active",
	"lifespan",
	"activation_type",
	"on_fire",
] as const;

/** 云端 `GET /v1/rules` 返回的规则快照结构。 */
export interface HoronRulesSnapshot {
	concepts: Array<Array<SQLInputValue | undefined>>;
	sensor_hooks: Array<Array<SQLInputValue | undefined>>;
	tool_guards: Array<Array<SQLInputValue | undefined>>;
	compose_members: Array<Array<SQLInputValue | undefined>>;
	inhibitions: Array<Array<SQLInputValue | undefined>>;
	aliases: Array<Array<SQLInputValue | undefined>>;
}

/** 写入本地 `cli_audit_log` 表的审计条目。 */
export interface HoronAuditEntry {
	sessionId: string;
	timestamp?: string;
	command: string;
	conceptId?: number | null;
	conceptName?: string | null;
	subAction?: string | null;
	success?: number;
}

/** 待随 `/v1/cli` 回传云端的审计行批次。 */
export interface PendingAuditRowsBatch {
	lastId: number;
	rows: Array<Array<string | number | null>>;
}

const RULES_DB_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS concepts (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT    NOT NULL UNIQUE,
    content         TEXT,
    when_to_read    TEXT,
    role            TEXT    NOT NULL DEFAULT 'plain'
                            CHECK(role IN ('plain', 'sensor', 'logic', 'guard')),
    is_active       INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0, 1)),
    lifespan        TEXT    CHECK(lifespan IS NULL OR lifespan IN ('turn', 'session', 'permanent')),
    activation_type TEXT    CHECK(activation_type IS NULL OR activation_type IN ('CHAIN', 'AND', 'OR')),
    on_fire         TEXT,
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL,
    scope_audit_fingerprint TEXT,
    CHECK (
        (role = 'plain'  AND activation_type IS NULL     AND lifespan IS NULL     AND is_active = 0) OR
        (role = 'sensor' AND activation_type IS NULL     AND lifespan IS NOT NULL) OR
        (role = 'logic'  AND activation_type IS NOT NULL AND lifespan IS NULL) OR
        (role = 'guard'  AND activation_type IS NOT NULL AND lifespan IS NULL)
    )
);

CREATE TABLE IF NOT EXISTS compose_members (
    parent_concept_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    member_concept_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    order_index       INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (parent_concept_id, order_index)
);

CREATE TABLE IF NOT EXISTS sensor_hooks (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    sensor_concept_id INTEGER NOT NULL UNIQUE REFERENCES concepts(id) ON DELETE CASCADE,
    event_type        TEXT    NOT NULL
                      CHECK(event_type IN ('user_message', 'model_message', 'tool_call', 'tool_result')),
    tool              TEXT,
    adapter           TEXT,
    match_pattern     TEXT    NOT NULL,
    jev_question      TEXT,
    jev_threshold     REAL,
    created_at        TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_guards (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    guard_concept_id  INTEGER NOT NULL UNIQUE REFERENCES concepts(id) ON DELETE CASCADE,
    tool              TEXT    NOT NULL,
    adapter           TEXT,
    args_pattern      TEXT,
    created_at        TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS inhibitions (
    target_concept_id    INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    inhibitor_concept_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    created_at           TEXT    NOT NULL,
    PRIMARY KEY (target_concept_id, inhibitor_concept_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    session_id         TEXT PRIMARY KEY,
    created_at         TEXT NOT NULL,
    last_active_at     TEXT NOT NULL,
    adapter            TEXT,
    last_user_message  TEXT,
    last_model_message TEXT
);

CREATE TABLE IF NOT EXISTS session_active_sensors (
    session_id   TEXT    NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
    concept_id   INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    activated_at TEXT    NOT NULL,
    PRIMARY KEY (session_id, concept_id)
);

CREATE TABLE IF NOT EXISTS active_chain_instances (
    chain_concept_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    current_order    INTEGER NOT NULL DEFAULT 0,
    session_id       TEXT    NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
    PRIMARY KEY (chain_concept_id, current_order, session_id)
);

CREATE TABLE IF NOT EXISTS pending_notifications (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
    message    TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cli_audit_log (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id   TEXT    NOT NULL DEFAULT 'default',
    timestamp    TEXT    NOT NULL,
    command      TEXT    NOT NULL,
    concept_id   INTEGER,
    concept_name TEXT,
    sub_action   TEXT,
    success      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS aliases (
    alias      TEXT    PRIMARY KEY,
    concept_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO sessions (session_id, created_at, last_active_at)
VALUES ('devonly', strftime('%Y-%m-%dT%H:%M:%S+00:00', 'now'), strftime('%Y-%m-%dT%H:%M:%S+00:00', 'now'));

CREATE INDEX IF NOT EXISTS idx_cm_member        ON compose_members(member_concept_id);
CREATE INDEX IF NOT EXISTS idx_sh_lookup        ON sensor_hooks(event_type, tool);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_sh_event ON sensor_hooks(event_type, IFNULL(tool, ''), match_pattern, IFNULL(adapter, ''));
CREATE INDEX IF NOT EXISTS idx_tg_tool          ON tool_guards(tool);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_tg_rule  ON tool_guards(tool, IFNULL(args_pattern, ''), IFNULL(adapter, ''));
CREATE INDEX IF NOT EXISTS idx_inh_inhibitor    ON inhibitions(inhibitor_concept_id);
CREATE INDEX IF NOT EXISTS idx_aci_session      ON active_chain_instances(session_id);
CREATE INDEX IF NOT EXISTS idx_audit_session    ON cli_audit_log(session_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_al_concept       ON aliases(concept_id);
CREATE INDEX IF NOT EXISTS idx_pn_session       ON pending_notifications(session_id);
`;

/** 检查当前 Node 运行时是否可用 `node:sqlite`。 */
export function isNodeSqliteAvailable(): boolean {
	return typeof DatabaseSync === "function";
}

/** 判断指定路径是否存在非空 SQLite 数据库文件。 */
export function rulesDatabaseExists(dbPath: string): boolean {
	try {
		return existsSync(dbPath) && statSync(dbPath).isFile() && statSync(dbPath).size > 0;
	} catch {
		return false;
	}
}

/** 格式化与 Horon Python `_now()` 一致的 UTC ISO 时间戳。 */
export function formatHoronUtcNow(date = new Date()): string {
	return date.toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

/** 清理超过指定天数未活跃的本地会话（保留 `devonly`，级联清理关联状态）。 */
export function cleanupExpiredSessions(db: DatabaseSync, days = 7): number {
	const cutoff = formatHoronUtcNow(
		new Date(Date.now() - days * 24 * 60 * 60 * 1000),
	);
	const res = db
		.prepare(
			"DELETE FROM sessions WHERE session_id != 'devonly' AND last_active_at < ?",
		)
		.run(cutoff);
	return Number(res.changes ?? 0);
}

/** 打开并幂等初始化本地 `rules.db`（启用 WAL、可配 busy_timeout 与外键约束）。 */
export function openRulesDatabase(
	dbPath: string,
	options: {
		readOnly?: boolean;
		skipCleanup?: boolean;
		fastOpen?: boolean;
		busyTimeoutMs?: number;
	} = {},
): DatabaseSync {
	if (!options.readOnly) {
		mkdirSync(dirname(dbPath), { recursive: true });
	}
	const db = new DatabaseSync(dbPath, {
		readOnly: Boolean(options.readOnly),
	});
	try {
		const busyTimeout =
			typeof options.busyTimeoutMs === "number" &&
			Number.isFinite(options.busyTimeoutMs) &&
			options.busyTimeoutMs >= 0
				? Math.trunc(options.busyTimeoutMs)
				: 3000;
		db.exec(`PRAGMA busy_timeout = ${busyTimeout};`);
		db.exec("PRAGMA foreign_keys = ON;");
		if (!options.readOnly) {
			let needSchemaInit = !options.fastOpen;
			if (!needSchemaInit) {
				const tbl = db
					.prepare(
						"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'concepts'",
					)
					.get() as { name?: string } | undefined;
				if (!tbl?.name) {
					needSchemaInit = true;
				}
			}
			if (needSchemaInit) {
				db.exec("PRAGMA journal_mode = WAL;");
				db.exec(RULES_DB_SCHEMA_SQL);
			}
			if (!options.skipCleanup) {
				try {
					cleanupExpiredSessions(db, 7);
				} catch {
					/* 非阻塞清理 */
				}
			}
		}
		return db;
	} catch (err) {
		try {
			db.close();
		} catch {
			/* ignore close failure */
		}
		throw err;
	}
}

/** 确保本地 `rules.db` 已创建并初始化表结构。 */
export function ensureRulesDatabase(dbPath: string): string {
	if (!rulesDatabaseExists(dbPath)) {
		const db = openRulesDatabase(dbPath);
		db.close();
	}
	return dbPath;
}

function serializeCanonicalJson(
	value: unknown,
	forcePythonFloat = false,
): string {
	if (value === null || value === undefined) return "null";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return "null";
		if (forcePythonFloat && Number.isInteger(value)) {
			return `${value}.0`;
		}
		return JSON.stringify(value);
	}
	if (typeof value === "string" || typeof value === "boolean") {
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) {
		return `[${value.map((item) => serializeCanonicalJson(item)).join(",")}]`;
	}
	if (typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, v]) => v !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries
			.map(([k, v]) => {
				if (k === "sensor_hooks" && Array.isArray(v)) {
					// 对齐 SQLite REAL 列 jev_threshold（索引 8）：Python float(0/1) 序列化为 0.0 / 1.0
					const rows = v.map((row) => {
						if (!Array.isArray(row)) return serializeCanonicalJson(row);
						return `[${row
							.map((cell, idx) => serializeCanonicalJson(cell, idx === 8))
							.join(",")}]`;
					});
					return `${JSON.stringify(k)}:[${rows.join(",")}]`;
				}
				return `${JSON.stringify(k)}:${serializeCanonicalJson(v)}`;
			})
			.join(",")}}`;
	}
	return JSON.stringify(value);
}

/**
 * 计算规则快照的 SHA-256 十六进制摘要。
 * 与上游 Python `backend/rule_sync.py:rules_version`（`sort_keys=True, ensure_ascii=False, separators=(",", ":")`）逐字节对齐，
 * 包括 `sensor_hooks.jev_threshold`（REAL 列）整数值浮点 `0.0` / `1.0` 的序列化格式。
 */
export function computeRulesVersion(rules: unknown): string {
	const canonical = serializeCanonicalJson(rules);
	return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function toSqlValue(val: SQLInputValue | undefined): SQLInputValue {
	return val === undefined ? null : val;
}

/** 校验对象是否为合法的 `HoronRulesSnapshot` 形状。 */
export function assertValidRulesSnapshot(
	raw: unknown,
): asserts raw is HoronRulesSnapshot {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		throw new Error("Invalid Horon rules payload: expected object.");
	}
	const obj = raw as Record<string, unknown>;
	const requiredKeys = [
		"concepts",
		...Object.keys(HORON_RULE_TABLE_COLUMNS),
	] as const;
	for (const key of requiredKeys) {
		if (!Array.isArray(obj[key])) {
			throw new Error(`Invalid Horon rules payload: missing array '${key}'.`);
		}
	}
}

/**
 * 在单个 SQLite 事务中原子覆盖本地规则库（6 张规则表 + `concepts` 电路列）。
 * 同步过程中保留所有本地会话表与待上报审计表；云端已删除节点通过外键级联清理其会话状态。
 */
export function applyRules(dbPath: string, rules: HoronRulesSnapshot): void {
	assertValidRulesSnapshot(rules);
	const db = openRulesDatabase(dbPath);
	const now = formatHoronUtcNow();

	try {
		db.exec("BEGIN IMMEDIATE");
		try {
			db.exec("DROP TABLE IF EXISTS temp.server_ids");
			db.exec("CREATE TEMP TABLE server_ids (id INTEGER PRIMARY KEY)");
			const insertIdStmt = db.prepare("INSERT INTO server_ids (id) VALUES (?)");
			for (const row of rules.concepts) {
				insertIdStmt.run(toSqlValue(row[0]));
			}

			db.exec(
				"DELETE FROM concepts WHERE id NOT IN (SELECT id FROM server_ids)",
			);

			for (const table of Object.keys(HORON_RULE_TABLE_COLUMNS)) {
				db.exec(`DELETE FROM ${table}`);
			}

			// 防止两节点在云端互换名称时触发 UNIQUE(name) 冲突
			const tempRenameStmt = db.prepare(
				"UPDATE concepts SET name = ? WHERE id = ? AND name != ?",
			);
			for (const row of rules.concepts) {
				const id = toSqlValue(row[0]);
				const name = toSqlValue(row[1]);
				tempRenameStmt.run(`\0${String(id)}`, id, name);
			}

			const conceptCols = HORON_CONCEPT_COLUMNS.join(", ");
			const conceptMarks = HORON_CONCEPT_COLUMNS.map(() => "?").join(", ");
			const conceptUpdates = HORON_CONCEPT_COLUMNS.slice(1)
				.map((c) => `${c} = excluded.${c}`)
				.join(", ");
			const upsertConceptStmt = db.prepare(
				`INSERT INTO concepts (${conceptCols}, created_at, updated_at) VALUES (${conceptMarks}, ?, ?) ` +
					`ON CONFLICT(id) DO UPDATE SET ${conceptUpdates}`,
			);
			for (const row of rules.concepts) {
				upsertConceptStmt.run(
					toSqlValue(row[0]),
					toSqlValue(row[1]),
					toSqlValue(row[2]),
					toSqlValue(row[3]),
					toSqlValue(row[4]),
					toSqlValue(row[5]),
					toSqlValue(row[6]),
					now,
					now,
				);
			}

			for (const [table, columns] of Object.entries(HORON_RULE_TABLE_COLUMNS)) {
				const rows = rules[table as keyof typeof HORON_RULE_TABLE_COLUMNS];
				if (rows.length === 0) continue;
				const marks = columns.map(() => "?").join(", ");
				const insertStmt = db.prepare(
					`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${marks})`,
				);
				for (const row of rows) {
					const bound = columns.map((_, idx) => toSqlValue(row[idx]));
					insertStmt.run(...bound);
				}
			}

			db.exec("DROP TABLE IF EXISTS temp.server_ids");
			db.exec("COMMIT");
		} catch (err) {
			try {
				db.exec("ROLLBACK");
			} catch {
				/* ignore rollback failure */
			}
			throw err;
		}
	} finally {
		db.close();
	}
}

/** 向本地 `rules.db` 的 `cli_audit_log` 追加一条待上报审计行。 */
export function appendAuditRow(dbPath: string, entry: HoronAuditEntry): number {
	const db = openRulesDatabase(dbPath, { fastOpen: true, skipCleanup: true });
	try {
		const res = db
			.prepare(
				"INSERT INTO cli_audit_log (session_id, timestamp, command, concept_id, concept_name, sub_action, success) " +
					"VALUES (?, ?, ?, ?, ?, ?, ?)",
			)
			.run(
				entry.sessionId,
				entry.timestamp ?? formatHoronUtcNow(),
				entry.command,
				entry.conceptId ?? null,
				entry.conceptName ?? null,
				entry.subAction ?? null,
				entry.success ?? 1,
			);
		return Number(res.lastInsertRowid);
	} finally {
		db.close();
	}
}

/** 从本地 `rules.db` 按顺序读取待上报审计行（受 `maxBytes` 体积上限保护）。 */
export function readPendingAuditRows(
	dbPath: string,
	maxBytes = AUDIT_ROWS_MAX_BYTES,
): PendingAuditRowsBatch {
	if (!rulesDatabaseExists(dbPath)) {
		return { lastId: 0, rows: [] };
	}
	let db: DatabaseSync | null = null;
	try {
		db = openRulesDatabase(dbPath, { readOnly: true });
		const rows: Array<Array<string | number | null>> = [];
		let lastId = 0;
		let totalBytes = 0;
		const records = db
			.prepare(
				"SELECT id, session_id, timestamp, command, concept_id, concept_name, sub_action, success " +
					"FROM cli_audit_log ORDER BY id ASC",
			)
			.all() as Array<Record<string, unknown>>;

		for (const rec of records) {
			const id = Number(rec.id);
			const values: Array<string | number | null> = [
				rec.session_id == null ? "" : String(rec.session_id),
				rec.timestamp == null ? "" : String(rec.timestamp),
				rec.command == null ? "" : String(rec.command),
				rec.concept_id == null ? null : Number(rec.concept_id),
				rec.concept_name == null ? null : String(rec.concept_name),
				rec.sub_action == null ? null : String(rec.sub_action),
				rec.success == null ? 1 : Number(rec.success),
			];
			totalBytes += Buffer.byteLength(JSON.stringify(values), "utf8") + 1;
			if (totalBytes > maxBytes) {
				break;
			}
			rows.push(values);
			lastId = id;
		}
		return { lastId, rows };
	} catch {
		return { lastId: 0, rows: [] };
	} finally {
		db?.close();
	}
}

/** 服务端确认保存审计行后，删除本地 `id <= lastId` 的已送出行。 */
export function dropSentAuditRows(dbPath: string, lastId: number): void {
	if (lastId <= 0 || !rulesDatabaseExists(dbPath)) return;
	let db: DatabaseSync | null = null;
	try {
		db = openRulesDatabase(dbPath, { fastOpen: true, skipCleanup: true });
		db.prepare("DELETE FROM cli_audit_log WHERE id <= ?").run(lastId);
	} catch {
		/* 删除失败下次会重传，云端按去重策略跳过 */
	} finally {
		db?.close();
	}
}

/** 读取本地旁侧 `.version` 文件中的规则版本哈希。 */
export function readLocalRulesVersion(versionPath: string): string | null {
	try {
		if (!existsSync(versionPath)) return null;
		const text = readFileSync(versionPath, "ascii").trim();
		return text || null;
	} catch {
		return null;
	}
}

/** 原子写入本地旁侧 `.version` 文件。 */
export function writeLocalRulesVersion(
	versionPath: string,
	version: string,
): void {
	mkdirSync(dirname(versionPath), { recursive: true });
	const tmp = `${versionPath}.${process.pid}.${Date.now()}.${Math.random()
		.toString(16)
		.slice(2, 6)}.tmp`;
	writeFileSync(tmp, version.trim(), "ascii");
	renameSync(tmp, versionPath);
}
