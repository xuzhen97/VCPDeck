import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ActorContext, AuthTokenErrorCode } from "@vcpdeck/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthService } from "./auth.service.js";
import { AUTH_TOKEN_KEY_FILE_ENV } from "./token-secret-custody.js";

interface StoredCredential {
	id: string;
	identityId: string;
	label: string;
	tokenHash: string;
	encryptedToken: string | null;
	lastUsedAt: Date | null;
	expiresAt: Date | null;
	revokedAt: Date | null;
	createdAt: Date;
}

function createFakePrisma() {
	const store = new Map<string, StoredCredential>();
	return {
		store,
		credential: {
			create: async ({ data }: { data: Omit<StoredCredential, "lastUsedAt" | "expiresAt" | "revokedAt" | "createdAt"> & Partial<StoredCredential> }) => {
				const row: StoredCredential = {
					id: data.id,
					identityId: data.identityId,
					label: data.label,
					tokenHash: data.tokenHash,
					encryptedToken: data.encryptedToken ?? null,
					lastUsedAt: null,
					expiresAt: null,
					revokedAt: null,
					createdAt: new Date("2026-12-06T00:00:00.000Z"),
				};
				store.set(row.id, row);
				return row;
			},
			findMany: async ({ where }: { where: { identityId: string } }) =>
				[...store.values()]
					.filter((r) => r.identityId === where.identityId)
					.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
			findUnique: async ({ where }: { where: { id: string } }) =>
				store.get(where.id) ?? null,
			update: async ({
				where,
				data,
			}: {
				where: { id: string };
				data: { revokedAt?: Date };
			}) => {
				const row = store.get(where.id);
				if (!row) throw new Error("NOT_FOUND");
				if (data.revokedAt !== undefined) row.revokedAt = data.revokedAt;
				return row;
			},
		},
	};
}

const webActor = (identityId = "id-1"): ActorContext => ({
	identityId,
	displayName: "Admin",
	isAdmin: true,
	credentialId: null,
	sessionId: "sess-1",
	source: "web",
	requestId: "req-1",
});

const cliActor = (identityId = "id-1"): ActorContext => ({
	identityId,
	displayName: "Admin",
	isAdmin: true,
	credentialId: "cred-caller",
	sessionId: null,
	source: "cli",
	requestId: "req-2",
});

describe("AuthService Token 加密托管与按需查看", () => {
	let tempDir: string;
	let prevAppDir: string | undefined;
	let prevKeyFile: string | undefined;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "vcpdeck-auth-svc-"));
		prevAppDir = process.env.VCPDECK_APP_DIR;
		prevKeyFile = process.env[AUTH_TOKEN_KEY_FILE_ENV];
		process.env.VCPDECK_APP_DIR = tempDir;
		delete process.env[AUTH_TOKEN_KEY_FILE_ENV];
	});

	afterEach(async () => {
		if (prevAppDir === undefined) delete process.env.VCPDECK_APP_DIR;
		else process.env.VCPDECK_APP_DIR = prevAppDir;
		if (prevKeyFile === undefined) delete process.env[AUTH_TOKEN_KEY_FILE_ENV];
		else process.env[AUTH_TOKEN_KEY_FILE_ENV] = prevKeyFile;
		await rm(tempDir, { recursive: true, force: true });
	});

	it("新建 Token 加密保存、列表只暴露 canReveal、Web 会话可在有效与撤销后均按需查看", async () => {
		const prisma = createFakePrisma();
		const service = new AuthService(prisma as never);

		const created = await service.createToken(webActor(), "笔记本 CLI");
		expect(created.token.startsWith("vcp_")).toBe(true);

		const stored = prisma.store.get(created.id);
		expect(stored?.encryptedToken?.startsWith("v1:")).toBe(true);
		expect(stored?.encryptedToken).not.toContain(created.token);

		const listed = await service.listTokens(webActor());
		expect(listed).toEqual([
			expect.objectContaining({
				id: created.id,
				label: "笔记本 CLI",
				revokedAt: null,
				canReveal: true,
			}),
		]);
		expect("token" in listed[0]!).toBe(false);
		expect("tokenHash" in listed[0]!).toBe(false);

		const revealedActive = await service.revealToken(webActor(), created.id);
		expect(revealedActive).toEqual({
			id: created.id,
			label: "笔记本 CLI",
			token: created.token,
			revokedAt: null,
		});

		await service.revokeToken(webActor(), created.id);
		const listedRevoked = await service.listTokens(webActor());
		expect(listedRevoked[0]?.revokedAt).not.toBeNull();
		expect(listedRevoked[0]?.canReveal).toBe(true);

		const revealedRevoked = await service.revealToken(webActor(), created.id);
		expect(revealedRevoked.token).toBe(created.token);
		expect(revealedRevoked.revokedAt).not.toBeNull();
	});

	it("拒绝 Bearer Token 查看，并准确拦截历史只存哈希记录、跨身份与密钥丢失", async () => {
		const prisma = createFakePrisma();
		const service = new AuthService(prisma as never);
		const created = await service.createToken(webActor("id-1"), "Prod");

		prisma.store.set("legacy-1", {
			id: "legacy-1",
			identityId: "id-1",
			label: "Legacy",
			tokenHash: "abc",
			encryptedToken: null,
			lastUsedAt: null,
			expiresAt: null,
			revokedAt: null,
			createdAt: new Date("2026-07-01T00:00:00.000Z"),
		});

		const listed = await service.listTokens(webActor("id-1"));
		expect(listed.find((t) => t.id === "legacy-1")?.canReveal).toBe(false);

		await expect(
			service.revealToken(cliActor("id-1"), created.id),
		).rejects.toMatchObject({
			code: AuthTokenErrorCode.SESSION_REQUIRED,
			statusCode: 403,
		});

		await expect(
			service.revealToken(webActor("id-2"), created.id),
		).rejects.toMatchObject({
			code: AuthTokenErrorCode.NOT_FOUND,
			statusCode: 404,
		});

		await expect(
			service.revealToken(webActor("id-1"), "legacy-1"),
		).rejects.toMatchObject({
			code: AuthTokenErrorCode.NOT_REVEALABLE,
			statusCode: 409,
		});

		await rm(join(tempDir, "data", "auth", "token-secret.key"));
		await expect(
			service.revealToken(webActor("id-1"), created.id),
		).rejects.toMatchObject({
			code: AuthTokenErrorCode.KEY_UNAVAILABLE,
			statusCode: 503,
		});
	});
});
