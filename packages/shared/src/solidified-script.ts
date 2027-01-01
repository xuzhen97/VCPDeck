/**
 * 纠错脚本固化沉淀跨运行时契约（ADR-0089）。
 *
 * 零第三方依赖，供 Shared / Server / SDK / Frontend 共用。
 * 所有固化脚本落地并执行于指定受控执行机 Client，严禁在 Server 进程内运行业务脚本。
 */

/** 支持的固化脚本运行时。 */
export const SOLIDIFIED_SCRIPT_RUNTIMES = [
	"python3",
	"node",
	"bash",
	"powershell",
] as const;
export type SolidifiedScriptRuntime =
	(typeof SOLIDIFIED_SCRIPT_RUNTIMES)[number];

/** 固化脚本生命周期状态。 */
export const SOLIDIFIED_SCRIPT_STATUSES = [
	"draft",
	"active",
	"deprecated",
] as const;
export type SolidifiedScriptStatus =
	(typeof SOLIDIFIED_SCRIPT_STATUSES)[number];

/** 单版本回放验证状态。 */
export const SOLIDIFIED_VERIFY_STATUSES = [
	"unverified",
	"passed",
	"failed",
] as const;
export type SolidifiedVerifyStatus =
	(typeof SOLIDIFIED_VERIFY_STATUSES)[number];

/** 固化脚本稳定错误码。 */
export const SOLIDIFIED_SCRIPT_ERROR_CODES = {
	INVALID_INPUT: "SOLIDIFIED_SCRIPT_INVALID_INPUT",
	NOT_FOUND: "SOLIDIFIED_SCRIPT_NOT_FOUND",
	VERSION_NOT_FOUND: "SOLIDIFIED_SCRIPT_VERSION_NOT_FOUND",
	AGENT_NOT_FOUND: "SOLIDIFIED_SCRIPT_AGENT_NOT_FOUND",
	CLIENT_UNKNOWN: "SOLIDIFIED_SCRIPT_CLIENT_UNKNOWN",
	CLIENT_OFFLINE: "SOLIDIFIED_SCRIPT_CLIENT_OFFLINE",
	VERIFY_REQUIRED: "SOLIDIFIED_SCRIPT_VERIFY_REQUIRED",
	NOT_ACTIVE: "SOLIDIFIED_SCRIPT_NOT_ACTIVE",
	EXECUTION_FAILED: "SOLIDIFIED_SCRIPT_EXECUTION_FAILED",
} as const;
export type SolidifiedScriptErrorCode =
	(typeof SOLIDIFIED_SCRIPT_ERROR_CODES)[keyof typeof SOLIDIFIED_SCRIPT_ERROR_CODES];

/** 体积与格式上限常量。 */
export const SOLIDIFIED_SCRIPT_LIMITS = {
	slugPattern: /^[a-z][a-z0-9_-]{0,47}$/,
	maxSlugLength: 48,
	maxNameLength: 80,
	maxSummaryLength: 500,
	maxChangeNoteLength: 500,
	maxOutputHintLength: 1_000,
	maxSourceBytes: 64 * 1024,
	maxArgsJsonBytes: 16 * 1024,
	maxEvidenceLength: 2_048,
	maxTimeoutSec: 300,
	defaultTimeoutSec: 60,
} as const;

/** 固化脚本契约校验异常。 */
export class SolidifiedScriptProtocolError extends Error {
	readonly code = SOLIDIFIED_SCRIPT_ERROR_CODES.INVALID_INPUT;

	constructor(message: string) {
		super(message);
		this.name = "SolidifiedScriptProtocolError";
	}
}

/** 固化脚本主表投影信息。 */
export interface SolidifiedScriptInfo {
	id: string;
	agentSpecId: string;
	agentSlug?: string;
	slug: string;
	name: string;
	summary: string;
	runnerClientId: string;
	runtime: SolidifiedScriptRuntime;
	status: SolidifiedScriptStatus;
	activeVersion: number | null;
	latestVersion: number;
	featureId: string | null;
	latestVersionInfo?: SolidifiedScriptVersionInfo | null;
	createdAt: string;
	updatedAt: string;
}

/** 固化脚本不可变版本快照。 */
export interface SolidifiedScriptVersionInfo {
	id: string;
	scriptId: string;
	version: number;
	sourceCode: string;
	sha256: string;
	inputSchema: Record<string, unknown>;
	outputHint: string;
	verifyArgs: Record<string, unknown>;
	sourceTaskId: string | null;
	verifyStatus: SolidifiedVerifyStatus;
	verifyEvidence: string | null;
	verifiedAt: string | null;
	approvedByName: string | null;
	approvedAt: string | null;
	changeNote: string;
	createdAt: string;
}

/** 提交（或升级）固化脚本草案入参。 */
export interface SolidifiedScriptProposeInput {
	agentSpecId: string;
	slug: string;
	name: string;
	summary?: string;
	runnerClientId?: string;
	runtime: SolidifiedScriptRuntime;
	sourceCode: string;
	inputSchema?: Record<string, unknown>;
	outputHint?: string;
	verifyArgs?: Record<string, unknown>;
	sourceTaskId?: string | null;
	changeNote?: string;
	autoVerify?: boolean;
}

/** 回放验证入参。 */
export interface SolidifiedScriptVerifyInput {
	version?: number;
	args?: Record<string, unknown>;
	timeoutSeconds?: number;
}

/** 审批转正入参（1A 门禁）。 */
export interface SolidifiedScriptApproveInput {
	version?: number;
}

/** 回滚版本入参。 */
export interface SolidifiedScriptRollbackInput {
	targetVersion: number;
}

/** 手动/快路径执行入参。 */
export interface SolidifiedScriptRunInput {
	args?: Record<string, unknown>;
	timeoutSeconds?: number;
}

/** 固化脚本执行结果。 */
export interface SolidifiedScriptRunResult {
	ok: boolean;
	scriptId: string;
	slug: string;
	version: number;
	runnerClientId: string;
	exitCode: number | null;
	durationMs: number;
	stdout: string;
	stderr: string;
	jobId: string | null;
	errorMessage: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
	value: Record<string, unknown>,
	allowed: readonly string[],
	context: string,
): void {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) {
			throw new SolidifiedScriptProtocolError(`${context} 含未知字段 ${key}`);
		}
	}
}

function parseRequiredString(
	raw: unknown,
	field: string,
	maxLen: number,
): string {
	if (typeof raw !== "string") {
		throw new SolidifiedScriptProtocolError(`${field} 必须是字符串`);
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new SolidifiedScriptProtocolError(`${field} 不能为空`);
	}
	if (trimmed.length > maxLen) {
		throw new SolidifiedScriptProtocolError(`${field} 不能超过 ${maxLen} 字符`);
	}
	return trimmed;
}

function parseOptionalString(
	raw: unknown,
	field: string,
	maxLen: number,
): string {
	if (typeof raw !== "string") {
		throw new SolidifiedScriptProtocolError(`${field} 必须是字符串`);
	}
	const trimmed = raw.trim();
	if (trimmed.length > maxLen) {
		throw new SolidifiedScriptProtocolError(`${field} 不能超过 ${maxLen} 字符`);
	}
	return trimmed;
}

function parseSlug(raw: unknown): string {
	const slug = parseRequiredString(
		raw,
		"slug",
		SOLIDIFIED_SCRIPT_LIMITS.maxSlugLength,
	);
	if (!SOLIDIFIED_SCRIPT_LIMITS.slugPattern.test(slug) || slug.includes("__")) {
		throw new SolidifiedScriptProtocolError(
			"slug 必须以小写字母开头，仅含小写字母、数字、下划线和短横线，且不能包含 '__'",
		);
	}
	return slug;
}

function parseRuntime(raw: unknown): SolidifiedScriptRuntime {
	if (
		typeof raw !== "string" ||
		!(SOLIDIFIED_SCRIPT_RUNTIMES as readonly string[]).includes(raw)
	) {
		throw new SolidifiedScriptProtocolError(
			`runtime 必须是 ${SOLIDIFIED_SCRIPT_RUNTIMES.join(" / ")} 之一`,
		);
	}
	return raw as SolidifiedScriptRuntime;
}

function parseJsonObject(
	raw: unknown,
	field: string,
	maxBytes: number,
): Record<string, unknown> {
	if (!isPlainObject(raw)) {
		throw new SolidifiedScriptProtocolError(`${field} 必须是 JSON 对象`);
	}
	let encoded: string;
	try {
		encoded = JSON.stringify(raw);
	} catch {
		throw new SolidifiedScriptProtocolError(`${field} 必须可 JSON 序列化`);
	}
	if (new TextEncoder().encode(encoded).byteLength > maxBytes) {
		throw new SolidifiedScriptProtocolError(
			`${field} 超过 ${maxBytes} 字节上限`,
		);
	}
	return raw;
}

function parseTimeoutSeconds(raw: unknown): number {
	if (
		typeof raw !== "number" ||
		!Number.isInteger(raw) ||
		raw < 1 ||
		raw > SOLIDIFIED_SCRIPT_LIMITS.maxTimeoutSec
	) {
		throw new SolidifiedScriptProtocolError(
			`timeoutSeconds 必须是 1-${SOLIDIFIED_SCRIPT_LIMITS.maxTimeoutSec} 的整数`,
		);
	}
	return raw;
}

function parseVersionNumber(raw: unknown, field: string): number {
	if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
		throw new SolidifiedScriptProtocolError(`${field} 必须是 >= 1 的整数`);
	}
	return raw;
}

const PROPOSE_ALLOWED = [
	"agentSpecId",
	"slug",
	"name",
	"summary",
	"runnerClientId",
	"runtime",
	"sourceCode",
	"inputSchema",
	"outputHint",
	"verifyArgs",
	"sourceTaskId",
	"changeNote",
	"autoVerify",
] as const;

/** 严格解析提交固化脚本草案入参。 */
export function parseSolidifiedScriptProposeInput(
	raw: unknown,
): SolidifiedScriptProposeInput {
	if (!isPlainObject(raw)) {
		throw new SolidifiedScriptProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, PROPOSE_ALLOWED, "solidifiedScript.propose");
	if (typeof raw.sourceCode !== "string" || raw.sourceCode.trim().length === 0) {
		throw new SolidifiedScriptProtocolError("sourceCode 不能为空");
	}
	if (
		new TextEncoder().encode(raw.sourceCode).byteLength >
		SOLIDIFIED_SCRIPT_LIMITS.maxSourceBytes
	) {
		throw new SolidifiedScriptProtocolError(
			`sourceCode 超过 ${SOLIDIFIED_SCRIPT_LIMITS.maxSourceBytes} 字节上限`,
		);
	}
	const result: SolidifiedScriptProposeInput = {
		agentSpecId: parseRequiredString(raw.agentSpecId, "agentSpecId", 128),
		slug: parseSlug(raw.slug),
		name: parseRequiredString(
			raw.name,
			"name",
			SOLIDIFIED_SCRIPT_LIMITS.maxNameLength,
		),
		runtime: parseRuntime(raw.runtime),
		sourceCode: raw.sourceCode,
	};
	if (raw.summary !== undefined) {
		result.summary = parseOptionalString(
			raw.summary,
			"summary",
			SOLIDIFIED_SCRIPT_LIMITS.maxSummaryLength,
		);
	}
	if (raw.runnerClientId !== undefined) {
		result.runnerClientId = parseRequiredString(
			raw.runnerClientId,
			"runnerClientId",
			128,
		);
	}
	if (raw.inputSchema !== undefined) {
		result.inputSchema = parseJsonObject(
			raw.inputSchema,
			"inputSchema",
			SOLIDIFIED_SCRIPT_LIMITS.maxArgsJsonBytes,
		);
	}
	if (raw.outputHint !== undefined) {
		result.outputHint = parseOptionalString(
			raw.outputHint,
			"outputHint",
			SOLIDIFIED_SCRIPT_LIMITS.maxOutputHintLength,
		);
	}
	if (raw.verifyArgs !== undefined) {
		result.verifyArgs = parseJsonObject(
			raw.verifyArgs,
			"verifyArgs",
			SOLIDIFIED_SCRIPT_LIMITS.maxArgsJsonBytes,
		);
	}
	if (raw.sourceTaskId !== undefined) {
		result.sourceTaskId =
			raw.sourceTaskId === null
				? null
				: parseRequiredString(raw.sourceTaskId, "sourceTaskId", 128);
	}
	if (raw.changeNote !== undefined) {
		result.changeNote = parseOptionalString(
			raw.changeNote,
			"changeNote",
			SOLIDIFIED_SCRIPT_LIMITS.maxChangeNoteLength,
		);
	}
	if (raw.autoVerify !== undefined) {
		if (typeof raw.autoVerify !== "boolean") {
			throw new SolidifiedScriptProtocolError("autoVerify 必须是布尔值");
		}
		result.autoVerify = raw.autoVerify;
	}
	return result;
}

/** 严格解析回放验证入参。 */
export function parseSolidifiedScriptVerifyInput(
	raw: unknown,
): SolidifiedScriptVerifyInput {
	if (raw === undefined || raw === null) return {};
	if (!isPlainObject(raw)) {
		throw new SolidifiedScriptProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(
		raw,
		["version", "args", "timeoutSeconds"],
		"solidifiedScript.verify",
	);
	const result: SolidifiedScriptVerifyInput = {};
	if (raw.version !== undefined) {
		result.version = parseVersionNumber(raw.version, "version");
	}
	if (raw.args !== undefined) {
		result.args = parseJsonObject(
			raw.args,
			"args",
			SOLIDIFIED_SCRIPT_LIMITS.maxArgsJsonBytes,
		);
	}
	if (raw.timeoutSeconds !== undefined) {
		result.timeoutSeconds = parseTimeoutSeconds(raw.timeoutSeconds);
	}
	return result;
}

/** 严格解析审批转正入参。 */
export function parseSolidifiedScriptApproveInput(
	raw: unknown,
): SolidifiedScriptApproveInput {
	if (raw === undefined || raw === null) return {};
	if (!isPlainObject(raw)) {
		throw new SolidifiedScriptProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, ["version"], "solidifiedScript.approve");
	const result: SolidifiedScriptApproveInput = {};
	if (raw.version !== undefined) {
		result.version = parseVersionNumber(raw.version, "version");
	}
	return result;
}

/** 严格解析版本回滚入参。 */
export function parseSolidifiedScriptRollbackInput(
	raw: unknown,
): SolidifiedScriptRollbackInput {
	if (!isPlainObject(raw)) {
		throw new SolidifiedScriptProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, ["targetVersion"], "solidifiedScript.rollback");
	return {
		targetVersion: parseVersionNumber(raw.targetVersion, "targetVersion"),
	};
}

/** 严格解析固化脚本执行入参。 */
export function parseSolidifiedScriptRunInput(
	raw: unknown,
): SolidifiedScriptRunInput {
	if (raw === undefined || raw === null) return {};
	if (!isPlainObject(raw)) {
		throw new SolidifiedScriptProtocolError("请求体必须是对象");
	}
	rejectUnknownKeys(raw, ["args", "timeoutSeconds"], "solidifiedScript.run");
	const result: SolidifiedScriptRunInput = {};
	if (raw.args !== undefined) {
		result.args = parseJsonObject(
			raw.args,
			"args",
			SOLIDIFIED_SCRIPT_LIMITS.maxArgsJsonBytes,
		);
	}
	if (raw.timeoutSeconds !== undefined) {
		result.timeoutSeconds = parseTimeoutSeconds(raw.timeoutSeconds);
	}
	return result;
}
