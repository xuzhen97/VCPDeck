import type { ResolvedHoronRemote } from "./credentials.js";
import {
	applyRules,
	assertValidRulesSnapshot,
	computeRulesVersion,
	dropSentAuditRows,
	ensureRulesDatabase,
	type HoronRulesSnapshot,
	readLocalRulesVersion,
	readPendingAuditRows,
	rulesDatabaseExists,
	writeLocalRulesVersion,
} from "./rules-db.js";

/** 与上游 `backend/remote_client.py` 对齐，避开 Cloudflare Error 1010。 */
export const HORON_USER_AGENT = "Horon-CLI";

/** `POST /v1/cli` 默认超时（云端语义检索 / audit 可能调用模型，耗时较长）。 */
export const DEFAULT_CLI_TIMEOUT_MS = 180_000;

/** `GET /v1/rules` 默认超时。 */
export const DEFAULT_RULES_TIMEOUT_MS = 15_000;

/** 云端 Horon 通信或规则校验错误（消息已脱敏，不含明文 Key）。 */
export class HoronRemoteError extends Error {
	constructor(
		message: string,
		public readonly statusCode?: number,
	) {
		super(message);
		this.name = "HoronRemoteError";
	}
}

/** `POST /v1/cli` 响应结构。 */
export interface HoronCliResponse {
	ok: boolean;
	output: string;
	error: string;
	rulesVersion: string | null;
	auditRowsSaved: number | null;
}

/** `GET /v1/rules` 同步结果。 */
export interface HoronRulesSyncResult {
	synced: boolean;
	version: string;
	conceptCount?: number;
}

/** 远端请求可注入选项（支持离线单测 mock `fetch` 与自定义超时）。 */
export interface HoronRemoteClientOptions {
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
}

function sanitizeMessage(message: string, secretKey: string): string {
	if (!secretKey) return message;
	return message.split(secretKey).join("***");
}

async function requestHoronJson(
	remote: ResolvedHoronRemote,
	path: string,
	body: Record<string, unknown> | undefined,
	options: HoronRemoteClientOptions,
	defaultTimeoutMs: number,
): Promise<Record<string, unknown>> {
	const fetchFn = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	timer.unref?.();

	let response: Response;
	try {
		response = await fetchFn(`${remote.url}${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				Authorization: `Bearer ${remote.key}`,
				"Content-Type": "application/json",
				"User-Agent": HORON_USER_AGENT,
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: controller.signal,
		});
	} catch (err) {
		const rawMsg = err instanceof Error ? err.message : String(err);
		throw new HoronRemoteError(
			sanitizeMessage(
				`Could not reach the Horon memory server ${remote.url}: ${rawMsg}`,
				remote.key,
			),
		);
	} finally {
		clearTimeout(timer);
	}

	const rawText = await response.text();
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch {
		const preview = sanitizeMessage(rawText.slice(0, 200), remote.key);
		throw new HoronRemoteError(
			`The Horon memory server sent unreadable JSON (HTTP ${response.status}): ${preview}`,
			response.status,
		);
	}

	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new HoronRemoteError(
			`The Horon memory server returned a non-object JSON payload (HTTP ${response.status}).`,
			response.status,
		);
	}

	return parsed as Record<string, unknown>;
}

/**
 * 向云端 Horon 执行一条 CLI 命令（`POST /v1/cli`）：
 * - 自动附带本地 `rules.db` 中尚未上报的 `audit_rows`；
 * - 服务端确认 `audit_rows_saved` 后，按本次 `lastId` 删除已送出审计行；
 * - 返回命令输出与云端当前 `rules_version`。
 */
export async function runHoronCli(
	remote: ResolvedHoronRemote,
	params: {
		args: string[];
		sessionId: string;
		batchText?: string;
	},
	options: HoronRemoteClientOptions = {},
): Promise<HoronCliResponse> {
	const body: Record<string, unknown> = {
		args: params.args,
		session_id: params.sessionId,
		include_rules_version: true,
	};
	if (params.batchText !== undefined) {
		body.batch_text = params.batchText;
	}

	const pending = readPendingAuditRows(remote.rulesDbPath);
	if (pending.rows.length > 0) {
		body.audit_rows = pending.rows;
	}

	const data = await requestHoronJson(
		remote,
		"/v1/cli",
		body,
		options,
		DEFAULT_CLI_TIMEOUT_MS,
	);

	const auditRowsSaved =
		typeof data.audit_rows_saved === "number" &&
		Number.isInteger(data.audit_rows_saved)
			? data.audit_rows_saved
			: null;

	if (pending.rows.length > 0 && auditRowsSaved !== null) {
		dropSentAuditRows(remote.rulesDbPath, pending.lastId);
	}

	return {
		ok: Boolean(data.ok),
		output: typeof data.output === "string" ? data.output : "",
		error: typeof data.error === "string" ? data.error : "",
		rulesVersion:
			typeof data.rules_version === "string" && data.rules_version.trim()
				? data.rules_version.trim()
				: null,
		auditRowsSaved,
	};
}

/**
 * 从云端拉取完整规则快照（`GET /v1/rules`），校验版本哈希后原子覆盖本地 `rules.db`，最后写入 `.version`。
 */
export async function refreshHoronRules(
	remote: ResolvedHoronRemote,
	options: HoronRemoteClientOptions = {},
): Promise<HoronRulesSyncResult> {
	const data = await requestHoronJson(
		remote,
		"/v1/rules",
		undefined,
		options,
		DEFAULT_RULES_TIMEOUT_MS,
	);

	const version =
		typeof data.version === "string" ? data.version.trim() : "";
	const rawRules = data.rules;
	if (!version || !rawRules || typeof rawRules !== "object") {
		const errText =
			typeof data.error === "string" && data.error.trim()
				? data.error.trim()
				: "the response has no rules";
		throw new HoronRemoteError(`Could not fetch Horon rules: ${errText}`);
	}

	try {
		assertValidRulesSnapshot(rawRules);
	} catch (err) {
		throw new HoronRemoteError(
			`Could not fetch Horon rules: ${err instanceof Error ? err.message : String(err)}`,
		);
	}

	const actualVersion = computeRulesVersion(rawRules);
	if (actualVersion !== version) {
		throw new HoronRemoteError(
			"Could not fetch Horon rules: content hash does not match reported version.",
		);
	}

	ensureRulesDatabase(remote.rulesDbPath);
	applyRules(remote.rulesDbPath, rawRules as HoronRulesSnapshot);
	writeLocalRulesVersion(remote.versionPath, version);

	return {
		synced: true,
		version,
		conceptCount: rawRules.concepts.length,
	};
}

/**
 * 若本地 `rules.db` 缺失或 `.version` 与 `expectedVersion` 不一致，则拉取并同步云端规则。
 */
export async function syncRulesIfNeeded(
	remote: ResolvedHoronRemote,
	expectedVersion?: string | null,
	options: HoronRemoteClientOptions = {},
): Promise<HoronRulesSyncResult> {
	const localVersion = readLocalRulesVersion(remote.versionPath);
	if (
		expectedVersion &&
		localVersion === expectedVersion &&
		rulesDatabaseExists(remote.rulesDbPath)
	) {
		return {
			synced: false,
			version: localVersion,
		};
	}
	return refreshHoronRules(remote, options);
}
