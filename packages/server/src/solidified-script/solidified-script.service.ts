/**
 * 纠错脚本固化沉淀服务（ADR-0089）。
 *
 * 严格遵循「Server 不跑业务脚本」红线：
 * - 所有固化脚本的验证（verify）与快路径运行（run）一律经受控 JobType.EXEC (mode="script", shell=false)
 *   下发到指定执行机 Client 的受管目录（`~/.vcpdeck/solidified-scripts/...`）；
 * - 执行前强制做 SHA-256 完整性校验，参数一律经 JSON stdin 传参，零命令注入；
 * - 严格执行 1A 门禁：`draft -> verify(passed) -> approve -> active`，支持不可变版本秒级回滚，
 *   并在转正时自动同步登记至目标机的 Feature 目录（ADR-0056）。
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import {
	JobStatus,
	JobType,
	SOLIDIFIED_SCRIPT_ERROR_CODES,
	SOLIDIFIED_SCRIPT_LIMITS,
	parseSolidifiedScriptApproveInput,
	parseSolidifiedScriptProposeInput,
	parseSolidifiedScriptRollbackInput,
	parseSolidifiedScriptRunInput,
	parseSolidifiedScriptVerifyInput,
	type ActorContext,
	type PaginatedResult,
	type SolidifiedScriptInfo,
	type SolidifiedScriptRunResult,
	type SolidifiedScriptRuntime,
	type SolidifiedScriptStatus,
	type SolidifiedScriptVersionInfo,
	type SolidifiedVerifyStatus,
} from "@vcpdeck/shared";
import { EventBusService } from "../event-bus/event-bus.service.js";
import { ClientGateway } from "../events/client.gateway.js";
import { FeatureService } from "../feature/feature.service.js";
import { JobService } from "../job/job.service.js";
import { mcpServiceError } from "../mcp/mcp-crypto.js";
import { PrismaService } from "../prisma/prisma.service.js";

const RESULT_MARKER = "__VCPDECK_SCRIPT_RESULT__:";
const TERMINAL_JOB_STATUSES = new Set<string>([
	JobStatus.DONE,
	JobStatus.ERROR,
	JobStatus.CANCELLED,
	JobStatus.DISCONNECTED,
]);

const RUNTIME_EXT: Record<SolidifiedScriptRuntime, string> = {
	python3: ".py",
	node: ".mjs",
	bash: ".sh",
	powershell: ".ps1",
};

/**
 * 驻留执行机侧通过 `node -e` 执行的零注入引导器。
 * argv 顺序：[agentSlug, scriptSlug, version, ext, expectedSha256, runtime, sourceB64, argsB64, timeoutMs]
 */
const CLIENT_SCRIPT_RUNNER_BOOTSTRAP = `
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const [agentSlug, scriptSlug, ver, ext, expectedSha, runtime, sourceB64, argsB64, timeoutStr] = process.argv.slice(1);
const timeoutMs = Math.max(1000, Number(timeoutStr) || 60000);
const baseDir = path.join(os.homedir(), ".vcpdeck", "solidified-scripts", agentSlug, scriptSlug);
const filePath = path.join(baseDir, "v" + ver + ext);

function sha256Of(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

try {
  fs.mkdirSync(baseDir, { recursive: true });
  let needsWrite = !fs.existsSync(filePath);
  if (!needsWrite) {
    const cur = fs.readFileSync(filePath);
    if (sha256Of(cur) !== expectedSha) needsWrite = true;
  }
  if (needsWrite) {
    if (!sourceB64) {
      throw new Error("Script missing or sha256 mismatch on client");
    }
    const rawBuf = Buffer.from(sourceB64, "base64");
    if (sha256Of(rawBuf) !== expectedSha) {
      throw new Error("Provided source sha256 mismatch");
    }
    fs.writeFileSync(filePath, rawBuf, { mode: 0o700 });
  }

  const stdinBuf = argsB64 ? Buffer.from(argsB64, "base64") : Buffer.from("{}");
  const candidates =
    runtime === "python3"
      ? (process.platform === "win32" ? [["python", [filePath]], ["python3", [filePath]]] : [["python3", [filePath]], ["python", [filePath]]])
      : runtime === "node"
        ? [[process.execPath, [filePath]]]
        : runtime === "bash"
          ? [["bash", [filePath]]]
          : [[process.platform === "win32" ? "powershell.exe" : "pwsh", ["-NoProfile", "-NonInteractive", "-File", filePath]]];

  let res = null;
  for (const [cmd, cmdArgs] of candidates) {
    const attempt = spawnSync(cmd, cmdArgs, {
      cwd: baseDir,
      input: stdinBuf,
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      shell: false,
      env: { ...process.env, VCPDECK_SCRIPT_PATH: filePath, VCPDECK_SCRIPT_DIR: baseDir },
    });
    if (attempt.error && attempt.error.code === "ENOENT") {
      res = attempt;
      continue;
    }
    res = attempt;
    break;
  }

  const payload = {
    exitCode: typeof res?.status === "number" ? res.status : null,
    stdout: String(res?.stdout ?? "").slice(0, 65536),
    stderr: String(res?.stderr ?? (res?.error ? res.error.message : "")).slice(0, 16384),
    scriptPath: filePath,
  };
  process.stdout.write("\\n${RESULT_MARKER}" + JSON.stringify(payload) + "\\n");
} catch (err) {
  const payload = {
    exitCode: 1,
    stdout: "",
    stderr: err && err.message ? err.message : String(err),
    scriptPath: filePath,
  };
  process.stdout.write("\\n${RESULT_MARKER}" + JSON.stringify(payload) + "\\n");
}
`.trim();

function scriptError(code: string, message: string, statusCode = 400): Error {
	return mcpServiceError(code, message, statusCode);
}

function safeJsonParseObject(raw: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
		return {};
	} catch {
		return {};
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface SolidifiedScriptRow {
	id: string;
	agentSpecId: string;
	slug: string;
	name: string;
	summary: string;
	runnerClientId: string;
	runtime: string;
	status: string;
	activeVersion: number | null;
	latestVersion: number;
	featureId: string | null;
	createdAt: Date;
	updatedAt: Date;
	agentSpec?: { slug: string } | null;
	versions?: SolidifiedScriptVersionRow[];
}

export interface SolidifiedScriptVersionRow {
	id: string;
	scriptId: string;
	version: number;
	sourceCode: string;
	sha256: string;
	inputSchemaJson: string;
	outputHint: string;
	verifyArgsJson: string;
	sourceTaskId: string | null;
	verifyStatus: string;
	verifyEvidence: string | null;
	verifiedAt: Date | null;
	approvedByName: string | null;
	approvedAt: Date | null;
	changeNote: string;
	createdAt: Date;
}

function toVersionInfo(
	row: SolidifiedScriptVersionRow,
): SolidifiedScriptVersionInfo {
	return {
		id: row.id,
		scriptId: row.scriptId,
		version: row.version,
		sourceCode: row.sourceCode,
		sha256: row.sha256,
		inputSchema: safeJsonParseObject(row.inputSchemaJson),
		outputHint: row.outputHint,
		verifyArgs: safeJsonParseObject(row.verifyArgsJson),
		sourceTaskId: row.sourceTaskId,
		verifyStatus: row.verifyStatus as SolidifiedVerifyStatus,
		verifyEvidence: row.verifyEvidence,
		verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
		approvedByName: row.approvedByName,
		approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
		changeNote: row.changeNote,
		createdAt: row.createdAt.toISOString(),
	};
}

function toScriptInfo(row: SolidifiedScriptRow): SolidifiedScriptInfo {
	const latest = row.versions?.[0] ? toVersionInfo(row.versions[0]) : null;
	return {
		id: row.id,
		agentSpecId: row.agentSpecId,
		...(row.agentSpec?.slug ? { agentSlug: row.agentSpec.slug } : {}),
		slug: row.slug,
		name: row.name,
		summary: row.summary,
		runnerClientId: row.runnerClientId,
		runtime: row.runtime as SolidifiedScriptRuntime,
		status: row.status as SolidifiedScriptStatus,
		activeVersion: row.activeVersion,
		latestVersion: row.latestVersion,
		featureId: row.featureId,
		...(latest ? { latestVersionInfo: latest } : {}),
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

@Injectable()
export class SolidifiedScriptService {
	constructor(
		@Inject(PrismaService) private readonly prisma: PrismaService,
		@Inject(JobService) private readonly jobs: JobService,
		@Inject(ClientGateway) private readonly gateway: ClientGateway,
		@Optional() @Inject(FeatureService) private readonly features?: FeatureService,
		@Optional() @Inject(EventBusService) private readonly eventBus?: EventBusService,
	) {}

	private assertOperatorWrite(actor?: ActorContext): void {
		if (actor && actor.source === "mcp-oauth") {
			throw scriptError(
				"FORBIDDEN",
				"mcp-oauth 令牌无权修改或审批固化脚本",
				403,
			);
		}
	}

	private async resolveScriptRow(id: string): Promise<SolidifiedScriptRow> {
		const row = await this.prisma.solidifiedScript.findUnique({
			where: { id },
			include: {
				agentSpec: { select: { slug: true } },
				versions: { orderBy: { version: "desc" }, take: 1 },
			},
		});
		if (!row) {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.NOT_FOUND,
				`固化脚本不存在: ${id}`,
				404,
			);
		}
		return row as SolidifiedScriptRow;
	}

	private async resolveVersionRow(
		scriptId: string,
		version: number,
	): Promise<SolidifiedScriptVersionRow> {
		const row = await this.prisma.solidifiedScriptVersion.findUnique({
			where: { scriptId_version: { scriptId, version } },
		});
		if (!row) {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.VERSION_NOT_FOUND,
				`脚本 ${scriptId} 的版本 v${version} 不存在`,
				404,
			);
		}
		return row as SolidifiedScriptVersionRow;
	}

	/** 分页列出固化脚本。 */
	async list(
		filter: {
			agentSpecId?: string;
			status?: SolidifiedScriptStatus;
			runnerClientId?: string;
		} = {},
		page = 1,
		pageSize = 20,
	): Promise<PaginatedResult<SolidifiedScriptInfo>> {
		const where = {
			...(filter.agentSpecId ? { agentSpecId: filter.agentSpecId } : {}),
			...(filter.status ? { status: filter.status } : {}),
			...(filter.runnerClientId
				? { runnerClientId: filter.runnerClientId }
				: {}),
		};
		const [rows, total] = await Promise.all([
			this.prisma.solidifiedScript.findMany({
				where,
				include: {
					agentSpec: { select: { slug: true } },
					versions: { orderBy: { version: "desc" }, take: 1 },
				},
				orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
				skip: (page - 1) * pageSize,
				take: pageSize,
			}),
			this.prisma.solidifiedScript.count({ where }),
		]);
		return {
			data: rows.map((row) => toScriptInfo(row as SolidifiedScriptRow)),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize)),
		};
	}

	/** 读取脚本详情（含全部版本历史）。 */
	async get(id: string): Promise<{
		script: SolidifiedScriptInfo;
		versions: SolidifiedScriptVersionInfo[];
	}> {
		const script = await this.resolveScriptRow(id);
		const versions = await this.prisma.solidifiedScriptVersion.findMany({
			where: { scriptId: script.id },
			orderBy: { version: "desc" },
		});
		return {
			script: toScriptInfo(script),
			versions: versions.map((v) =>
				toVersionInfo(v as SolidifiedScriptVersionRow),
			),
		};
	}

	/** 列出某个特化子 Agent 下所有已审批生效的固化脚本（供快路径直接注入）。 */
	async listActiveForAgent(agentSpecId: string): Promise<
		Array<{
			script: SolidifiedScriptInfo;
			version: SolidifiedScriptVersionInfo;
		}>
	> {
		const scripts = await this.prisma.solidifiedScript.findMany({
			where: {
				agentSpecId,
				status: "active",
				activeVersion: { not: null },
			},
			include: {
				agentSpec: { select: { slug: true } },
			},
			orderBy: { slug: "asc" },
		});
		const out: Array<{
			script: SolidifiedScriptInfo;
			version: SolidifiedScriptVersionInfo;
		}> = [];
		for (const s of scripts) {
			if (s.activeVersion === null) continue;
			const ver = await this.prisma.solidifiedScriptVersion.findUnique({
				where: {
					scriptId_version: { scriptId: s.id, version: s.activeVersion },
				},
			});
			if (!ver) continue;
			out.push({
				script: toScriptInfo(s as SolidifiedScriptRow),
				version: toVersionInfo(ver as SolidifiedScriptVersionRow),
			});
		}
		return out;
	}

	/** 提交或迭代固化脚本草案（默认为 draft，可选自动在目标执行机回放验证）。 */
	async proposeDraft(
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<{
		script: SolidifiedScriptInfo;
		version: SolidifiedScriptVersionInfo;
	}> {
		this.assertOperatorWrite(actor);
		const input = parseSolidifiedScriptProposeInput(rawInput);

		const spec = await this.prisma.builtinAgentSpec.findFirst({
			where: {
				OR: [{ id: input.agentSpecId }, { slug: input.agentSpecId }],
			},
		});
		if (!spec) {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.AGENT_NOT_FOUND,
				`未找到归属的特化子 Agent: ${input.agentSpecId}`,
				404,
			);
		}

		const runnerClientId =
			input.runnerClientId ?? spec.scriptRunnerClientId ?? spec.targetClientId;
		if (!runnerClientId) {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.INVALID_INPUT,
				"未指定执行宿主机 runnerClientId，且该特化 Agent 未配置 scriptRunnerClientId / targetClientId（禁止在 Server 本机执行脚本）",
				400,
			);
		}
		const client = await this.prisma.client.findUnique({
			where: { id: runnerClientId },
			select: { id: true, retiredAt: true },
		});
		if (!client || client.retiredAt) {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.CLIENT_UNKNOWN,
				`执行宿主机 Client 不存在或已退役: ${runnerClientId}`,
				404,
			);
		}

		const sha256 = createHash("sha256")
			.update(input.sourceCode, "utf8")
			.digest("hex");
		const existing = await this.prisma.solidifiedScript.findUnique({
			where: {
				agentSpecId_slug: { agentSpecId: spec.id, slug: input.slug },
			},
		});

		const { scriptRow, versionRow } = await this.prisma.$transaction(
			async (tx) => {
				if (!existing) {
					const scriptId = `ss_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
					const createdScript = await tx.solidifiedScript.create({
						data: {
							id: scriptId,
							agentSpecId: spec.id,
							slug: input.slug,
							name: input.name,
							summary: input.summary ?? "",
							runnerClientId,
							runtime: input.runtime,
							status: "draft",
							activeVersion: null,
							latestVersion: 1,
						},
						include: { agentSpec: { select: { slug: true } } },
					});
					const createdVer = await tx.solidifiedScriptVersion.create({
						data: {
							id: `sv_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
							scriptId,
							version: 1,
							sourceCode: input.sourceCode,
							sha256,
							inputSchemaJson: JSON.stringify(input.inputSchema ?? {}),
							outputHint: input.outputHint ?? "",
							verifyArgsJson: JSON.stringify(input.verifyArgs ?? {}),
							sourceTaskId: input.sourceTaskId ?? null,
							verifyStatus: "unverified",
							changeNote: input.changeNote ?? "初始草案",
						},
					});
					return { scriptRow: createdScript, versionRow: createdVer };
				}

				const nextVer = existing.latestVersion + 1;
				const updatedScript = await tx.solidifiedScript.update({
					where: { id: existing.id },
					data: {
						name: input.name,
						summary: input.summary ?? existing.summary,
						runnerClientId,
						runtime: input.runtime,
						latestVersion: nextVer,
					},
					include: { agentSpec: { select: { slug: true } } },
				});
				const createdVer = await tx.solidifiedScriptVersion.create({
					data: {
						id: `sv_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
						scriptId: existing.id,
						version: nextVer,
						sourceCode: input.sourceCode,
						sha256,
						inputSchemaJson: JSON.stringify(input.inputSchema ?? {}),
						outputHint: input.outputHint ?? "",
						verifyArgsJson: JSON.stringify(input.verifyArgs ?? {}),
						sourceTaskId: input.sourceTaskId ?? null,
						verifyStatus: "unverified",
						changeNote: input.changeNote ?? `迭代版本 v${nextVer}`,
					},
				});
				return { scriptRow: updatedScript, versionRow: createdVer };
			},
		);

		let finalVer = toVersionInfo(versionRow as SolidifiedScriptVersionRow);
		if (input.autoVerify !== false) {
			try {
				finalVer = await this.verifyVersion(
					scriptRow.id,
					{ version: versionRow.version, args: input.verifyArgs },
					actor,
				);
			} catch {
				// 离线或临时超时时保留草案待人工/稍后回放验证
				finalVer = toVersionInfo(
					await this.resolveVersionRow(scriptRow.id, versionRow.version),
				);
			}
		}

		return {
			script: toScriptInfo(scriptRow as SolidifiedScriptRow),
			version: finalVer,
		};
	}

	/** 在指定执行机上回放验证某个脚本版本。 */
	async verifyVersion(
		scriptId: string,
		rawInput: unknown = {},
		actor?: ActorContext,
	): Promise<SolidifiedScriptVersionInfo> {
		this.assertOperatorWrite(actor);
		const input = parseSolidifiedScriptVerifyInput(rawInput);
		const script = await this.resolveScriptRow(scriptId);
		const targetVersion = input.version ?? script.latestVersion;
		const verRow = await this.resolveVersionRow(script.id, targetVersion);
		const args = input.args ?? safeJsonParseObject(verRow.verifyArgsJson);
		const timeoutSeconds =
			input.timeoutSeconds ?? SOLIDIFIED_SCRIPT_LIMITS.defaultTimeoutSec;

		const runResult = await this.dispatchClientRunner(
			script,
			verRow,
			args,
			timeoutSeconds,
			actor,
		);

		const verifyStatus: SolidifiedVerifyStatus = runResult.ok
			? "passed"
			: "failed";
		const evidenceRaw = runResult.ok
			? `exit=0 (${runResult.durationMs}ms)\n${runResult.stdout}`
			: `exit=${runResult.exitCode ?? "err"} (${runResult.durationMs}ms)\n${runResult.errorMessage ?? ""}\n${runResult.stderr}`;
		const verifyEvidence = evidenceRaw.slice(
			0,
			SOLIDIFIED_SCRIPT_LIMITS.maxEvidenceLength,
		);

		const updated = await this.prisma.solidifiedScriptVersion.update({
			where: { id: verRow.id },
			data: {
				verifyStatus,
				verifyEvidence,
				verifiedAt: new Date(),
			},
		});

		if (verifyStatus === "passed" && this.eventBus) {
			await this.eventBus
				.publish(
					{
						domain: "builtin-agent",
						type: "solidified_script.draft_ready",
						source: "solidified-script",
						severity: "info",
						subject: `${script.agentSpec?.slug ?? script.agentSpecId}:${script.slug}@v${targetVersion}`,
						payload: {
							scriptId: script.id,
							slug: script.slug,
							name: script.name,
							version: targetVersion,
							runnerClientId: script.runnerClientId,
							runtime: script.runtime,
						},
					},
					actor,
				)
				.catch(() => undefined);
		}

		return toVersionInfo(updated as SolidifiedScriptVersionRow);
	}

	/** 审批转正（1A 核心门禁）：仅已验证通过版本可转正，并同步到目标机 Feature 目录。 */
	async approveVersion(
		scriptId: string,
		rawInput: unknown = {},
		actor?: ActorContext,
	): Promise<SolidifiedScriptInfo> {
		this.assertOperatorWrite(actor);
		const input = parseSolidifiedScriptApproveInput(rawInput);
		const script = await this.resolveScriptRow(scriptId);
		const targetVersion = input.version ?? script.latestVersion;
		const verRow = await this.resolveVersionRow(script.id, targetVersion);

		if (verRow.verifyStatus !== "passed") {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.VERIFY_REQUIRED,
				`脚本 ${script.slug} v${targetVersion} 尚未通过回放验证（当前状态: ${verRow.verifyStatus}），禁止直接转正`,
				409,
			);
		}

		const featureId = await this.syncFeatureForScript(script, verRow, actor);
		const now = new Date();
		const updated = await this.prisma.$transaction(async (tx) => {
			await tx.solidifiedScriptVersion.update({
				where: { id: verRow.id },
				data: {
					approvedByName: actor?.displayName ?? "operator",
					approvedAt: now,
				},
			});
			return tx.solidifiedScript.update({
				where: { id: script.id },
				data: {
					status: "active",
					activeVersion: targetVersion,
					...(featureId ? { featureId } : {}),
				},
				include: {
					agentSpec: { select: { slug: true } },
					versions: { orderBy: { version: "desc" }, take: 1 },
				},
			});
		});

		return toScriptInfo(updated as SolidifiedScriptRow);
	}

	/** 回滚到历史已验证版本。 */
	async rollbackVersion(
		scriptId: string,
		rawInput: unknown,
		actor?: ActorContext,
	): Promise<SolidifiedScriptInfo> {
		this.assertOperatorWrite(actor);
		const input = parseSolidifiedScriptRollbackInput(rawInput);
		const script = await this.resolveScriptRow(scriptId);
		const verRow = await this.resolveVersionRow(script.id, input.targetVersion);
		if (verRow.verifyStatus !== "passed") {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.VERIFY_REQUIRED,
				`目标历史版本 v${input.targetVersion} 未通过验证，无法回滚`,
				409,
			);
		}
		const featureId = await this.syncFeatureForScript(script, verRow, actor);
		const updated = await this.prisma.solidifiedScript.update({
			where: { id: script.id },
			data: {
				status: "active",
				activeVersion: input.targetVersion,
				...(featureId ? { featureId } : {}),
			},
			include: {
				agentSpec: { select: { slug: true } },
				versions: { orderBy: { version: "desc" }, take: 1 },
			},
		});
		return toScriptInfo(updated as SolidifiedScriptRow);
	}

	/** 停用固化脚本（同时将关联 Feature 退役）。 */
	async deprecate(
		scriptId: string,
		actor?: ActorContext,
	): Promise<SolidifiedScriptInfo> {
		this.assertOperatorWrite(actor);
		const script = await this.resolveScriptRow(scriptId);
		if (script.featureId && this.features) {
			await this.features
				.update(script.featureId, { status: "retired" })
				.catch(() => undefined);
		}
		const updated = await this.prisma.solidifiedScript.update({
			where: { id: script.id },
			data: { status: "deprecated" },
			include: {
				agentSpec: { select: { slug: true } },
				versions: { orderBy: { version: "desc" }, take: 1 },
			},
		});
		return toScriptInfo(updated as SolidifiedScriptRow);
	}

	/** 在指定执行机上运行当前已生效版本的固化脚本（快路径执行）。 */
	async executeActive(
		scriptId: string,
		rawInput: unknown = {},
		actor?: ActorContext,
	): Promise<SolidifiedScriptRunResult> {
		const input = parseSolidifiedScriptRunInput(rawInput);
		const script = await this.resolveScriptRow(scriptId);
		if (script.status !== "active" || script.activeVersion === null) {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.NOT_ACTIVE,
				`固化脚本 ${script.slug} 尚未审批转正，无法作为快路径执行`,
				409,
			);
		}
		const verRow = await this.resolveVersionRow(script.id, script.activeVersion);
		const timeoutSeconds =
			input.timeoutSeconds ?? SOLIDIFIED_SCRIPT_LIMITS.defaultTimeoutSec;
		return this.dispatchClientRunner(
			script,
			verRow,
			input.args ?? {},
			timeoutSeconds,
			actor,
		);
	}

	private async syncFeatureForScript(
		script: SolidifiedScriptRow,
		verRow: SolidifiedScriptVersionRow,
		actor?: ActorContext,
	): Promise<string | null> {
		if (!this.features) return script.featureId;
		const agentSlug = script.agentSpec?.slug ?? script.agentSpecId;
		const featureSlug = `script-${agentSlug}-${script.slug}`.slice(0, 63);
		const ext =
			RUNTIME_EXT[script.runtime as SolidifiedScriptRuntime] ?? ".txt";
		const scriptRelPath = `~/.vcpdeck/solidified-scripts/${agentSlug}/${script.slug}/v${verRow.version}${ext}`;
		const invokeCmd = `echo '{}' | ${script.runtime} ${scriptRelPath}`;

		try {
			if (script.featureId) {
				await this.features.update(script.featureId, {
					name: `${script.name} (v${verRow.version})`,
					summary: script.summary || `固化脚本 ${script.slug}`,
					invoke: {
						kind: "command",
						command: invokeCmd,
						timeoutSeconds: SOLIDIFIED_SCRIPT_LIMITS.defaultTimeoutSec,
					},
					verify: {
						kind: "command",
						command: invokeCmd,
						timeoutSeconds: SOLIDIFIED_SCRIPT_LIMITS.defaultTimeoutSec,
					},
					output: verRow.outputHint,
					notes: `由内置特化子 Agent「${agentSlug}」沉淀（版本 v${verRow.version} · sha256:${verRow.sha256.slice(0, 12)}）`,
				});
				await this.features.reportVerification(script.featureId, {
					ok: true,
					via: "agent",
					evidence:
						verRow.verifyEvidence?.slice(0, 1500) ??
						`solidified-script v${verRow.version} verified`,
				});
				return script.featureId;
			}

			const created = await this.features.create(
				{
					clientId: script.runnerClientId,
					slug: featureSlug,
					name: `${script.name} (v${verRow.version})`,
					summary: script.summary || `固化脚本 ${script.slug}`,
					scope: "machine",
					invoke: {
						kind: "command",
						command: invokeCmd,
						timeoutSeconds: SOLIDIFIED_SCRIPT_LIMITS.defaultTimeoutSec,
					},
					verify: {
						kind: "command",
						command: invokeCmd,
						timeoutSeconds: SOLIDIFIED_SCRIPT_LIMITS.defaultTimeoutSec,
					},
					inputs: [],
					output: verRow.outputHint,
					notes: `由内置特化子 Agent「${agentSlug}」沉淀（版本 v${verRow.version} · sha256:${verRow.sha256.slice(0, 12)}）`,
					sourceJobId: null,
					verification: {
						ok: true,
						via: "agent",
						evidence:
							verRow.verifyEvidence?.slice(0, 1500) ??
							`solidified-script v${verRow.version} verified`,
					},
				},
				actor ?? null,
			);
			return created.id;
		} catch {
			return script.featureId;
		}
	}

	private async dispatchClientRunner(
		script: SolidifiedScriptRow,
		verRow: SolidifiedScriptVersionRow,
		argsObj: Record<string, unknown>,
		timeoutSeconds: number,
		actor?: ActorContext,
	): Promise<SolidifiedScriptRunResult> {
		const start = Date.now();
		const client = await this.prisma.client.findUnique({
			where: { id: script.runnerClientId },
			select: { id: true, online: true },
		});
		if (!client?.online) {
			throw scriptError(
				SOLIDIFIED_SCRIPT_ERROR_CODES.CLIENT_OFFLINE,
				`执行宿主机 ${script.runnerClientId} 当前离线，无法运行固化脚本`,
				409,
			);
		}

		const agentSlug = script.agentSpec?.slug ?? script.agentSpecId;
		const ext =
			RUNTIME_EXT[script.runtime as SolidifiedScriptRuntime] ?? ".txt";
		const sourceB64 = Buffer.from(verRow.sourceCode, "utf8").toString("base64");
		const argsB64 = Buffer.from(JSON.stringify(argsObj), "utf8").toString(
			"base64",
		);
		const timeoutMs = timeoutSeconds * 1000;

		const systemActor: ActorContext = actor ?? {
			identityId: "system-solidified-script",
			displayName: "SolidifiedScript",
			isAdmin: false,
			credentialId: null,
			sessionId: null,
			source: "cli",
			requestId: `script_${script.id}_${verRow.version}`,
		};

		const { result, dispatch } = await this.jobs.create(
			{
				clientId: script.runnerClientId,
				type: JobType.EXEC,
				payload: {
					mode: "script",
					executable: "node",
					args: [
						"-e",
						CLIENT_SCRIPT_RUNNER_BOOTSTRAP,
						agentSlug,
						script.slug,
						String(verRow.version),
						ext,
						verRow.sha256,
						script.runtime,
						sourceB64,
						argsB64,
						String(timeoutMs),
					],
					script: `solidified-script:${script.slug}@v${verRow.version}`,
				},
				timeout: timeoutMs + 15_000,
			},
			systemActor,
		);
		if (dispatch) {
			this.gateway.sendDispatch(dispatch);
		}

		const deadline = Date.now() + timeoutMs + 20_000;
		let delay = 150;
		let jobInfo = await this.jobs.findById(result.jobId);
		while (Date.now() < deadline) {
			if (jobInfo && TERMINAL_JOB_STATUSES.has(jobInfo.status)) break;
			await sleep(delay);
			jobInfo = await this.jobs.findById(result.jobId);
			delay = Math.min(500, delay + 100);
		}

		const durationMs = Date.now() - start;
		if (!jobInfo || !TERMINAL_JOB_STATUSES.has(jobInfo.status)) {
			return {
				ok: false,
				scriptId: script.id,
				slug: script.slug,
				version: verRow.version,
				runnerClientId: script.runnerClientId,
				exitCode: null,
				durationMs,
				stdout: "",
				stderr: "",
				jobId: result.jobId,
				errorMessage: "执行等待超时",
			};
		}

		const jobResult = (jobInfo.result ?? {}) as {
			stdout?: string;
			stderr?: string;
			exitCode?: number | null;
		};
		const rawStdout = String(jobResult.stdout ?? "");
		const markerIdx = rawStdout.lastIndexOf(RESULT_MARKER);
		if (markerIdx !== -1) {
			const jsonText = rawStdout
				.slice(markerIdx + RESULT_MARKER.length)
				.trim()
				.split(/\r?\n/)[0]!;
			try {
				const parsed = JSON.parse(jsonText) as {
					exitCode: number | null;
					stdout: string;
					stderr: string;
				};
				const ok =
					jobInfo.status === JobStatus.DONE && parsed.exitCode === 0;
				return {
					ok,
					scriptId: script.id,
					slug: script.slug,
					version: verRow.version,
					runnerClientId: script.runnerClientId,
					exitCode: parsed.exitCode,
					durationMs,
					stdout: parsed.stdout ?? "",
					stderr: parsed.stderr ?? "",
					jobId: result.jobId,
					errorMessage: ok
						? null
						: jobInfo.errorMessage ??
							(parsed.stderr ? parsed.stderr.slice(0, 300) : `退出码 ${parsed.exitCode}`),
				};
			} catch {
				// 回退到原始 Job 输出
			}
		}

		const ok =
			jobInfo.status === JobStatus.DONE && (jobResult.exitCode ?? 0) === 0;
		return {
			ok,
			scriptId: script.id,
			slug: script.slug,
			version: verRow.version,
			runnerClientId: script.runnerClientId,
			exitCode: jobResult.exitCode ?? null,
			durationMs,
			stdout: rawStdout,
			stderr: String(jobResult.stderr ?? ""),
			jobId: result.jobId,
			errorMessage: ok
				? null
				: jobInfo.errorMessage ?? `Job 状态 ${jobInfo.status}`,
		};
	}
}
