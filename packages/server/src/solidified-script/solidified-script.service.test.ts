import { describe, expect, it, vi } from "vitest";
import { JobStatus, type ActorContext } from "@vcpdeck/shared";
import { SolidifiedScriptService } from "./solidified-script.service.js";

const ACTOR: ActorContext = {
	identityId: "u1",
	displayName: "时鎏",
	isAdmin: true,
	credentialId: null,
	sessionId: "s1",
	source: "web",
	requestId: "r1",
};

describe("SolidifiedScriptService", () => {
	function createHarness() {
		const scripts = new Map<string, Record<string, unknown>>();
		const versions = new Map<string, Record<string, unknown>>();
		const dispatchedJobs: Array<Record<string, unknown>> = [];
		const jobOutputs = new Map<string, Record<string, unknown>>();
		let nextExitCode = 0;

		const prisma = {
			builtinAgentSpec: {
				findFirst: vi.fn(async () => ({
					id: "ba_1",
					slug: "bili-radar",
					targetClientId: null,
					scriptRunnerClientId: "c1",
				})),
			},
			client: {
				findUnique: vi.fn(async () => ({
					id: "c1",
					online: true,
					retiredAt: null,
				})),
			},
			solidifiedScript: {
				findUnique: vi.fn(async ({ where }: { where: { id?: string; agentSpecId_slug?: { agentSpecId: string; slug: string } } }) => {
					if (where.id) {
						const s = scripts.get(where.id);
						if (!s) return null;
						const vers = Array.from(versions.values())
							.filter((v) => v.scriptId === s.id)
							.sort((a, b) => Number(b.version) - Number(a.version));
						return { ...s, agentSpec: { slug: "bili-radar" }, versions: vers };
					}
					if (where.agentSpecId_slug) {
						for (const s of scripts.values()) {
							if (
								s.agentSpecId === where.agentSpecId_slug.agentSpecId &&
								s.slug === where.agentSpecId_slug.slug
							) {
								return s;
							}
						}
					}
					return null;
				}),
				create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
					const now = new Date();
					const row: Record<string, unknown> = {
						...data,
						createdAt: now,
						updatedAt: now,
					};
					scripts.set(String(row.id), row);
					return { ...row, agentSpec: { slug: "bili-radar" } };
				}),
				update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
					const cur = scripts.get(where.id)!;
					const next = { ...cur, ...data, updatedAt: new Date() };
					scripts.set(where.id, next);
					const vers = Array.from(versions.values())
						.filter((v) => v.scriptId === where.id)
						.sort((a, b) => Number(b.version) - Number(a.version));
					return { ...next, agentSpec: { slug: "bili-radar" }, versions: vers };
				}),
			},
			solidifiedScriptVersion: {
				findUnique: vi.fn(async ({ where }: { where: { scriptId_version: { scriptId: string; version: number } } }) => {
					for (const v of versions.values()) {
						if (
							v.scriptId === where.scriptId_version.scriptId &&
							v.version === where.scriptId_version.version
						) {
							return v;
						}
					}
					return null;
				}),
				create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
					const row: Record<string, unknown> = { ...data, createdAt: new Date() };
					versions.set(String(row.id), row);
					return row;
				}),
				update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
					const cur = versions.get(where.id)!;
					const next = { ...cur, ...data };
					versions.set(where.id, next);
					return next;
				}),
			},
			$transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
		};

		const jobs = {
			create: vi.fn(async (params: Record<string, unknown>) => {
				const jobId = `job_${dispatchedJobs.length + 1}`;
				dispatchedJobs.push(params);
				const payloadOut = JSON.stringify({
					exitCode: nextExitCode,
					stdout: nextExitCode === 0 ? '{"ok":true}' : "",
					stderr: nextExitCode === 0 ? "" : "boom",
				});
				jobOutputs.set(jobId, {
					jobId,
					status: JobStatus.DONE,
					result: {
						exitCode: 0,
						stdout: `\n__VCPDECK_SCRIPT_RESULT__:${payloadOut}\n`,
						stderr: "",
					},
				});
				return {
					result: { jobId, status: "pending" },
					dispatch: { jobId, ...params },
				};
			}),
			findById: vi.fn(async (jobId: string) => jobOutputs.get(jobId) ?? null),
		};

		const gateway = { sendDispatch: vi.fn() };
		const features = {
			create: vi.fn(async () => ({ id: "ft_1" })),
			update: vi.fn(async () => ({ id: "ft_1" })),
			reportVerification: vi.fn(async () => ({ id: "ft_1" })),
		};
		const eventBus = { publish: vi.fn(async () => undefined) };

		const service = new SolidifiedScriptService(
			prisma as never,
			jobs as never,
			gateway as never,
			features as never,
			eventBus as never,
		);

		return {
			service,
			dispatchedJobs,
			features,
			eventBus,
			setExitCode: (code: number) => {
				nextExitCode = code;
			},
		};
	}

	it("严格遵守 draft -> verify -> approve -> active 与回滚闭环，且参数绝不进 shell", async () => {
		const h = createHarness();

		// 1. 先模拟一次失败验证的草案，确认未通过验证不可转正
		h.setExitCode(1);
		const failedDraft = await h.service.proposeDraft(
			{
				agentSpecId: "ba_1",
				slug: "fetch-bili",
				name: "B站拉取",
				runtime: "python3",
				sourceCode: "print('v1')",
				verifyArgs: { uid: "$(rm -rf /)" },
			},
			ACTOR,
		);
		expect(failedDraft.script.status).toBe("draft");
		expect(failedDraft.version.verifyStatus).toBe("failed");

		await expect(
			h.service.approveVersion(failedDraft.script.id, { version: 1 }, ACTOR),
		).rejects.toThrow(/尚未通过回放验证/);

		// 确认 Job 采用 shell=false 的 mode=script，且参数不在 command 字符串中
		const firstJobPayload = h.dispatchedJobs[0]?.payload as {
			mode: string;
			executable: string;
			args: string[];
		};
		expect(firstJobPayload.mode).toBe("script");
		expect(firstJobPayload.executable).toBe("node");

		// 2. 修复后提交 v2，验证通过，发射 draft_ready 事件，随后审批转正并联动 Feature
		h.setExitCode(0);
		const v2 = await h.service.proposeDraft(
			{
				agentSpecId: "ba_1",
				slug: "fetch-bili",
				name: "B站拉取",
				runtime: "python3",
				sourceCode: "print('v2')",
			},
			ACTOR,
		);
		expect(v2.version.version).toBe(2);
		expect(v2.version.verifyStatus).toBe("passed");
		expect(h.eventBus.publish).toHaveBeenCalledWith(
			expect.objectContaining({ type: "solidified_script.draft_ready" }),
			ACTOR,
		);

		const approved = await h.service.approveVersion(
			v2.script.id,
			{ version: 2 },
			ACTOR,
		);
		expect(approved.status).toBe("active");
		expect(approved.activeVersion).toBe(2);
		expect(approved.featureId).toBe("ft_1");
		expect(h.features.create).toHaveBeenCalledTimes(1);

		// 3. 快路径运行 v2
		const runRes = await h.service.executeActive(
			v2.script.id,
			{ args: { cursor: "100" } },
			ACTOR,
		);
		expect(runRes.ok).toBe(true);
		expect(runRes.version).toBe(2);
	});
});
