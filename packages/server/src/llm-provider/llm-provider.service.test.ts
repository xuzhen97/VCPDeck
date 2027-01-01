import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActorContext } from "@vcpdeck/shared";
import { LlmProviderService } from "./llm-provider.service.js";

const ADMIN: ActorContext = {
	identityId: "u1",
	displayName: "Admin",
	isAdmin: true,
	credentialId: null,
	sessionId: "s1",
	source: "web",
	requestId: "r1",
};

const NON_ADMIN: ActorContext = {
	...ADMIN,
	isAdmin: false,
};

describe("LlmProviderService", () => {
	let workDir: string;
	const rows = new Map<string, Record<string, unknown>>();

	function fakePrisma() {
		return {
			llmModelProfile: {
				findMany: vi.fn(async () => Array.from(rows.values())),
				count: vi.fn(async (arg?: { where?: { apiKeyCiphertext?: { not: null } } }) => {
					if (arg?.where?.apiKeyCiphertext?.not === null) {
						return Array.from(rows.values()).filter(
							(r) => r.apiKeyCiphertext !== null,
						).length;
					}
					return rows.size;
				}),
				findFirst: vi.fn(async ({ where }: { where: { OR: Array<{ id?: string; slug?: string }> } }) => {
					for (const r of rows.values()) {
						for (const cond of where.OR) {
							if ((cond.id && r.id === cond.id) || (cond.slug && r.slug === cond.slug)) {
								return r;
							}
						}
					}
					return null;
				}),
				findUnique: vi.fn(async ({ where }: { where: { slug: string } }) => {
					for (const r of rows.values()) {
						if (r.slug === where.slug) return r;
					}
					return null;
				}),
				create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
					const now = new Date();
					const row: Record<string, unknown> = {
						...data,
						lastTestedAt: null,
						lastTestOk: null,
						lastTestError: null,
						createdAt: now,
						updatedAt: now,
					};
					rows.set(String(row.id), row);
					return row;
				}),
				update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
					const cur = rows.get(where.id)!;
					const next = { ...cur, ...data, updatedAt: new Date() };
					rows.set(where.id, next);
					return next;
				}),
				delete: vi.fn(async ({ where }: { where: { id: string } }) => {
					rows.delete(where.id);
				}),
			},
			builtinAgentSpec: {
				count: vi.fn(async () => 0),
			},
		};
	}

	beforeEach(() => {
		workDir = mkdtempSync(join(tmpdir(), "vcpdeck-llm-test-"));
		rows.clear();
	});

	afterEach(() => {
		rmSync(workDir, { recursive: true, force: true });
	});

	it("加密托管 API Key 且返回脱敏视图，绝不回传明文", async () => {
		const prisma = fakePrisma();
		const service = new LlmProviderService(prisma as never, undefined, {
			cwd: workDir,
			env: {},
		});

		await expect(
			service.create(
				{
					slug: "small-flash",
					name: "Flash",
					tier: "small",
					protocol: "openai-compatible",
					baseUrl: "https://api.example.com/v1",
					model: "gemini-flash",
					apiKey: "sk-super-secret-value",
				},
				NON_ADMIN,
			),
		).rejects.toThrow();

		const info = await service.create(
			{
				slug: "small-flash",
				name: "Flash",
				tier: "small",
				protocol: "openai-compatible",
				baseUrl: "https://api.example.com/v1",
				model: "gemini-flash",
				apiKey: "sk-super-secret-value",
			},
			ADMIN,
		);
		expect(info.hasApiKey).toBe(true);
		expect(info.apiKeyMasked).toBe("sk-****");
		const stored = rows.get(info.id)!;
		expect(stored.apiKeyCiphertext).not.toContain("sk-super-secret-value");

		const runtime = await service.resolveRuntimeSpec(info.id);
		expect(runtime.apiKey).toBe("sk-super-secret-value");
	});

	it("阻断元数据 SSRF 地址并支持探活记录", async () => {
		const prisma = fakePrisma();
		const mockFetch = vi.fn(async () => ({
			ok: true,
			status: 200,
			text: async () =>
				JSON.stringify({
					choices: [{ finish_reason: "stop", message: { content: "OK" } }],
				}),
		}));
		const service = new LlmProviderService(prisma as never, undefined, {
			cwd: workDir,
			env: {},
			fetcher: mockFetch as unknown as typeof fetch,
		});

		await expect(
			service.create(
				{
					slug: "ssrf",
					name: "SSRF",
					tier: "small",
					protocol: "openai-compatible",
					baseUrl: "http://169.254.169.254/latest",
					model: "x",
				},
				ADMIN,
			),
		).rejects.toThrow();

		const info = await service.create(
			{
				slug: "local-qwen",
				name: "Local Qwen",
				tier: "local",
				protocol: "openai-compatible",
				baseUrl: "http://127.0.0.1:11434/v1",
				model: "qwen2.5:7b",
			},
			ADMIN,
		);
		const testRes = await service.testConnection(info.id, ADMIN);
		expect(testRes.ok).toBe(true);
		expect(testRes.replyPreview).toBe("OK");
	});
});
