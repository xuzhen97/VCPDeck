import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROXY_ERROR_CODES, type ActorContext } from "@vcpdeck/shared";
import { ProxyService } from "./proxy.service.js";

const ADMIN: ActorContext = {
	identityId: "id-admin",
	displayName: "admin",
	isAdmin: true,
	credentialId: null,
	sessionId: "sess-1",
	source: "web",
	requestId: "req-1",
};

const OPERATOR: ActorContext = {
	identityId: "id-op",
	displayName: "operator",
	isAdmin: false,
	credentialId: "cred-1",
	sessionId: null,
	source: "cli",
	requestId: "req-2",
};

const OAUTH_ACTOR: ActorContext = {
	identityId: "id-op",
	displayName: "operator",
	isAdmin: true,
	credentialId: null,
	sessionId: null,
	source: "mcp-oauth",
	oauthProfileSlug: "per",
	requestId: "req-3",
};

function createFakePrisma() {
	const rows = new Map<string, any>();
	const refs = new Map<string, { mcpUpstreams: number; mcpOAuthConfigs: number }>();

	return {
		_refs: refs,
		outboundProxy: {
			count: vi.fn(async (args?: any) => {
				const items = Array.from(rows.values());
				if (args?.where?.passwordCiphertext?.not === null) {
					return items.filter((r) => r.passwordCiphertext !== null).length;
				}
				return items.length;
			}),
			findMany: vi.fn(async () =>
				Array.from(rows.values()).map((r) => ({
					...r,
					_count: refs.get(r.id) ?? { mcpUpstreams: 0, mcpOAuthConfigs: 0 },
				})),
			),
			findUnique: vi.fn(async ({ where }: any) => {
				if (where.slug) {
					return Array.from(rows.values()).find((r) => r.slug === where.slug) ?? null;
				}
				return rows.get(where.id) ?? null;
			}),
			findFirst: vi.fn(async ({ where }: any) => {
				for (const cond of where.OR ?? []) {
					if (cond.id && rows.has(cond.id)) {
						const r = rows.get(cond.id);
						return { ...r, _count: refs.get(r.id) ?? { mcpUpstreams: 0, mcpOAuthConfigs: 0 } };
					}
					if (cond.slug) {
						const r = Array.from(rows.values()).find((x) => x.slug === cond.slug);
						if (r) {
							return { ...r, _count: refs.get(r.id) ?? { mcpUpstreams: 0, mcpOAuthConfigs: 0 } };
						}
					}
				}
				return null;
			}),
			create: vi.fn(async ({ data }: any) => {
				const now = new Date();
				const row = {
					...data,
					lastTestedAt: null,
					lastTestOk: null,
					lastTestLatencyMs: null,
					lastTestError: null,
					createdAt: now,
					updatedAt: now,
				};
				rows.set(row.id, row);
				return { ...row, _count: { mcpUpstreams: 0, mcpOAuthConfigs: 0 } };
			}),
			update: vi.fn(async ({ where, data }: any) => {
				const existing = rows.get(where.id);
				const next = { ...existing, ...data, updatedAt: new Date() };
				rows.set(where.id, next);
				return { ...next, _count: refs.get(next.id) ?? { mcpUpstreams: 0, mcpOAuthConfigs: 0 } };
			}),
			delete: vi.fn(async ({ where }: any) => {
				rows.delete(where.id);
				return {};
			}),
		},
	};
}

describe("ProxyService", () => {
	const dirs: string[] = [];

	afterEach(() => {
		while (dirs.length > 0) {
			const d = dirs.pop();
			if (d) rmSync(d, { recursive: true, force: true });
		}
	});

	function createTempDir() {
		const d = mkdtempSync(join(tmpdir(), "vcpdeck-proxy-test-"));
		dirs.push(d);
		return d;
	}

	it("encrypts password at rest, masks list/get, and allows operator resolve while blocking mcp-oauth", async () => {
		const appDir = createTempDir();
		const prisma = createFakePrisma();
		const service = new ProxyService(prisma as never, {
			env: { VCPDECK_APP_DIR: appDir },
			cwd: appDir,
		});

		const created = await service.create(
			{
				slug: "hk",
				name: "香港出口",
				protocol: "socks5",
				host: "127.0.0.1",
				port: 7890,
				username: "user",
				password: "super-secret-password",
			},
			ADMIN,
		);
		expect(created.hasPassword).toBe(true);
		expect((created as unknown as Record<string, unknown>).password).toBeUndefined();

		const listed = await service.list(1, 20);
		expect(listed.total).toBe(1);
		expect(listed.data[0].hasPassword).toBe(true);

		const resolved = await service.resolveForExternal("hk", OPERATOR);
		expect(resolved.url).toBe("socks5h://user:super-secret-password@127.0.0.1:7890");
		expect(resolved.env.HTTPS_PROXY).toBe(resolved.url);

		await expect(service.resolveForExternal("hk", OAUTH_ACTOR)).rejects.toMatchObject({
			code: PROXY_ERROR_CODES.ADMIN_REQUIRED,
			statusCode: 403,
		});
	});

	it("enforces admin permissions, reference deletion protection, invalidation, and secret redaction on test", async () => {
		const appDir = createTempDir();
		const prisma = createFakePrisma();
		const fakeFetch = vi.fn(async () => {
			throw new Error("dial http://u:p@ss@127.0.0.1:7890 failed");
		});
		const service = new ProxyService(prisma as never, {
			env: { VCPDECK_APP_DIR: appDir },
			cwd: appDir,
			fetchFactory: () => fakeFetch as unknown as typeof globalThis.fetch,
		});
		const invalidated: string[] = [];
		service.registerInvalidator((id) => {
			invalidated.push(id);
		});

		await expect(
			service.create(
				{ slug: "p1", name: "P1", protocol: "http", host: "127.0.0.1", port: 8080 },
				OPERATOR,
			),
		).rejects.toMatchObject({ code: PROXY_ERROR_CODES.ADMIN_REQUIRED, statusCode: 403 });

		const created = await service.create(
			{
				slug: "p1",
				name: "P1",
				protocol: "http",
				host: "127.0.0.1",
				port: 8080,
				username: "u",
				password: "p@ss",
			},
			ADMIN,
		);

		const testRes = await service.test("p1", {}, ADMIN);
		expect(testRes.ok).toBe(false);
		expect(testRes.errorMessage).not.toContain("p@ss");
		expect(testRes.errorMessage).toContain("***");

		prisma._refs.set(created.id, { mcpUpstreams: 1, mcpOAuthConfigs: 0 });
		await expect(service.delete("p1", ADMIN)).rejects.toMatchObject({
			code: PROXY_ERROR_CODES.IN_USE,
			statusCode: 409,
		});

		await service.update("p1", { enabled: false }, ADMIN);
		expect(invalidated).toEqual([created.id]);
		await expect(service.resolveForExternal("p1", ADMIN)).rejects.toMatchObject({
			code: PROXY_ERROR_CODES.DISABLED,
			statusCode: 409,
		});

		prisma._refs.set(created.id, { mcpUpstreams: 0, mcpOAuthConfigs: 0 });
		expect(await service.delete("p1", ADMIN)).toEqual({ deleted: true });
	});
});
