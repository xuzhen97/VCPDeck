import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NOTIFICATION_ERROR_CODES, type ActorContext } from "@vcpdeck/shared";
import { NotificationService } from "./notification.service.js";
import { NotificationProviderRegistry } from "./providers/notification-provider.registry.js";
import { NtfyNotificationProvider } from "./providers/ntfy.provider.js";
import { QqbotNotificationProvider } from "./providers/qqbot.provider.js";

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

function createFakePrisma() {
	const channels = new Map<string, any>();
	const logs: any[] = [];

	const prisma: any = {
		$transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => fn(prisma)),
		notificationChannel: {
			count: vi.fn(async (args?: any) => {
				const list = Array.from(channels.values());
				if (args?.where?.secretCiphertext?.not === null) {
					return list.filter((c) => c.secretCiphertext !== null).length;
				}
				return list.length;
			}),
			findMany: vi.fn(async () => Array.from(channels.values())),
			findUnique: vi.fn(async ({ where }: any) => {
				if (where.slug) {
					return Array.from(channels.values()).find((c) => c.slug === where.slug) ?? null;
				}
				return channels.get(where.id) ?? null;
			}),
			findFirst: vi.fn(async ({ where }: any) => {
				const list = Array.from(channels.values());
				if (where?.OR) {
					for (const cond of where.OR) {
						if (cond.id && channels.has(cond.id)) return channels.get(cond.id);
						if (cond.slug) {
							const hit = list.find((c) => c.slug === cond.slug);
							if (hit) return hit;
						}
					}
					return null;
				}
				if (where?.isDefault !== undefined && where?.enabled !== undefined) {
					return (
						list.find(
							(c) => c.isDefault === where.isDefault && c.enabled === where.enabled,
						) ?? null
					);
				}
				return null;
			}),
			create: vi.fn(async ({ data }: any) => {
				const now = new Date();
				const row = {
					...data,
					lastTestedAt: null,
					lastTestOk: null,
					lastTestError: null,
					createdAt: now,
					updatedAt: now,
				};
				channels.set(row.id, row);
				return row;
			}),
			update: vi.fn(async ({ where, data }: any) => {
				const existing = channels.get(where.id);
				const next = { ...existing, ...data, updatedAt: new Date() };
				channels.set(where.id, next);
				return next;
			}),
			updateMany: vi.fn(async ({ where, data }: any) => {
				let count = 0;
				for (const [id, row] of channels.entries()) {
					if (where?.isDefault !== undefined && row.isDefault !== where.isDefault) continue;
					if (where?.id?.not && id === where.id.not) continue;
					channels.set(id, { ...row, ...data });
					count++;
				}
				return { count };
			}),
			delete: vi.fn(async ({ where }: any) => {
				channels.delete(where.id);
				return { id: where.id };
			}),
		},
		notificationLog: {
			count: vi.fn(async (args?: any) => {
				return logs.filter((l) => {
					if (args?.where?.channelSlug && l.channelSlug !== args.where.channelSlug) return false;
					if (args?.where?.status && l.status !== args.where.status) return false;
					if (args?.where?.source && l.source !== args.where.source) return false;
					return true;
				}).length;
			}),
			findMany: vi.fn(async (args?: any) => {
				return logs.filter((l) => {
					if (args?.where?.channelSlug && l.channelSlug !== args.where.channelSlug) return false;
					if (args?.where?.status && l.status !== args.where.status) return false;
					if (args?.where?.source && l.source !== args.where.source) return false;
					return true;
				});
			}),
			create: vi.fn(async ({ data }: any) => {
				const row = { ...data, createdAt: new Date() };
				logs.unshift(row);
				return row;
			}),
			deleteMany: vi.fn(async () => ({ count: 0 })),
		},
	};
	return { prisma, channels, logs };
}

describe("NotificationService", () => {
	const tempDirs: string[] = [];

	afterEach(() => {
		for (const dir of tempDirs.splice(0)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("encrypts secrets with dedicated root key, rejects non-admin mutations, and toggles default atomically", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vcp-notif-"));
		tempDirs.push(dir);
		const { prisma } = createFakePrisma();
		const proxies = {
			findByIdOrSlug: vi.fn(),
			createFetcherForProxy: vi.fn(),
		} as any;
		const registry = new NotificationProviderRegistry([new NtfyNotificationProvider()]);
		const fetcher = vi.fn(async () =>
			new Response(JSON.stringify({ id: "msg-1" }), { status: 200 }),
		);

		const service = new NotificationService(prisma, proxies, registry, {
			cwd: dir,
			env: {},
			fetcher,
		});

		await expect(
			service.createChannel(
				{
					slug: "ntfy-op",
					name: "forbidden",
					kind: "ntfy",
					config: { serverUrl: "https://ntfy.sh", topic: "t", authType: "none" },
				},
				OPERATOR,
			),
		).rejects.toMatchObject({ code: NOTIFICATION_ERROR_CODES.ADMIN_REQUIRED });

		const ch1 = await service.createChannel(
			{
				slug: "ntfy-primary",
				name: "主通道",
				kind: "ntfy",
				isDefault: true,
				config: { serverUrl: "https://ntfy.sh", topic: "ops", authType: "bearer" },
				secret: { token: "tk_123456" },
			},
			ADMIN,
		);
		expect(ch1.hasSecret).toBe(true);
		expect(ch1.isDefault).toBe(true);
		expect(JSON.stringify(ch1)).not.toContain("tk_123456");

		// slug conflict
		await expect(
			service.createChannel(
				{
					slug: "ntfy-primary",
					name: "duplicate",
					kind: "ntfy",
					config: { serverUrl: "https://ntfy.sh", topic: "ops", authType: "none" },
				},
				ADMIN,
			),
		).rejects.toMatchObject({ code: NOTIFICATION_ERROR_CODES.SLUG_CONFLICT });

		const ch2 = await service.createChannel(
			{
				slug: "ntfy-backup",
				name: "备用通道",
				kind: "ntfy",
				isDefault: true,
				config: { serverUrl: "https://ntfy.sh", topic: "backup", authType: "none" },
			},
			ADMIN,
		);
		expect(ch2.isDefault).toBe(true);
		const ch1After = await service.getChannel("ntfy-primary");
		expect(ch1After.isDefault).toBe(false);

		// operator can send via default channel
		const sendRes = await service.send(
			{ title: "测试", body: "hello" },
			{ source: "cli", actor: OPERATOR },
		);
		expect(sendRes.ok).toBe(true);
		expect(sendRes.channelSlug).toBe("ntfy-backup");

		const logsRes = await service.listLogs({ source: "cli" });
		expect(logsRes.total).toBe(1);
		expect(logsRes.items[0]?.status).toBe("sent");
	});

	it("fails closed (503) when ciphertext exists but root key is missing", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vcp-notif-missing-"));
		tempDirs.push(dir);
		const { prisma } = createFakePrisma();
		const proxies = { findByIdOrSlug: vi.fn(), createFetcherForProxy: vi.fn() } as any;
		const registry = new NotificationProviderRegistry([new NtfyNotificationProvider()]);
		const service = new NotificationService(prisma, proxies, registry, {
			cwd: dir,
			env: {},
		});

		await service.createChannel(
			{
				slug: "ntfy-sec",
				name: "加密通道",
				kind: "ntfy",
				config: { serverUrl: "https://ntfy.sh", topic: "sec", authType: "bearer" },
				secret: { token: "tk_abc" },
			},
			ADMIN,
		);

		// simulate missing root key in a fresh dir with same prisma state
		const missingDir = mkdtempSync(join(tmpdir(), "vcp-notif-empty-"));
		tempDirs.push(missingDir);
		const brokenService = new NotificationService(prisma, proxies, registry, {
			cwd: missingDir,
			env: {},
		});

		await expect(
			brokenService.send({ channel: "ntfy-sec", body: "hi" }, { source: "api", actor: ADMIN }),
		).rejects.toMatchObject({
			code: NOTIFICATION_ERROR_CODES.KEY_UNAVAILABLE,
			statusCode: 503,
		});
	});

	it("injects bound proxy fetcher on send", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vcp-notif-proxy-"));
		tempDirs.push(dir);
		const { prisma } = createFakePrisma();
		const proxyFetcher = vi.fn(async () =>
			new Response(JSON.stringify({ id: "msg-proxy" }), { status: 200 }),
		);
		const proxies = {
			assertBindableProxy: vi.fn(async () => ({
				id: "px-1",
				slug: "hk_socks",
				name: "香港节点",
				enabled: true,
			})),
			createFetcherForProxy: vi.fn(async () => ({ fetcher: proxyFetcher })),
		} as any;
		const registry = new NotificationProviderRegistry([new NtfyNotificationProvider()]);
		const service = new NotificationService(prisma, proxies, registry, {
			cwd: dir,
			env: {},
		});
		await service.createChannel(
			{
				slug: "ntfy-proxied",
				name: "代理通道",
				kind: "ntfy",
				proxyId: "px-1",
				config: { serverUrl: "https://ntfy.sh", topic: "ops", authType: "none" },
			},
			ADMIN,
		);

		const res = await service.testChannel("ntfy-proxied", {}, ADMIN);
		expect(res.ok).toBe(true);
		expect(proxies.createFetcherForProxy).toHaveBeenCalledWith("px-1");
		expect(proxyFetcher).toHaveBeenCalledTimes(1);
	});

	it("manages, encrypts, updates, and delivers multi-group qqbot channels", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vcp-notif-qqbot-"));
		tempDirs.push(dir);
		const { prisma } = createFakePrisma();
		const proxies = { findByIdOrSlug: vi.fn(), createFetcherForProxy: vi.fn() } as any;
		const registry = new NotificationProviderRegistry([
			new NtfyNotificationProvider(),
			new QqbotNotificationProvider(),
		]);
		const fetcher = vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.endsWith("/app/getAppAccessToken")) {
				return new Response(
					JSON.stringify({ access_token: "qq_tok_live", expires_in: 7200 }),
					{ status: 200 },
				);
			}
			return new Response(JSON.stringify({ id: "qq-msg-1" }), { status: 200 });
		});

		const service = new NotificationService(prisma, proxies, registry, {
			cwd: dir,
			env: {},
			fetcher: fetcher as unknown as typeof fetch,
		});

		const created = await service.createChannel(
			{
				slug: "qq-yinyue",
				name: "银月群推送",
				kind: "qqbot",
				config: {
					appId: "1906812435",
					groupOpenIds: ["GROUP_1", "GROUP_2"],
				},
				secret: { appSecret: "qq_secret_initial" },
			},
			ADMIN,
		);
		expect(created.kind).toBe("qqbot");
		expect(created.hasSecret).toBe(true);
		expect(JSON.stringify(created)).not.toContain("qq_secret_initial");

		// 更新群列表但省略 secret，应保留原加密凭据
		const updated = await service.updateChannel(
			"qq-yinyue",
			{
				config: {
					appId: "1906812435",
					groupOpenIds: ["GROUP_1", "GROUP_2", "GROUP_3"],
				},
			},
			ADMIN,
		);
		expect(updated.hasSecret).toBe(true);
		expect(updated.config).toEqual({
			appId: "1906812435",
			groupOpenIds: ["GROUP_1", "GROUP_2", "GROUP_3"],
		});

		const sendRes = await service.send(
			{ channel: "qq-yinyue", title: "发版通知", body: "构建已完成" },
			{ source: "api", actor: OPERATOR },
		);
		expect(sendRes.ok).toBe(true);
		expect(sendRes.channelKind).toBe("qqbot");
		expect(sendRes.providerMessageId).toBe("qq-msg-1,qq-msg-1,qq-msg-1");
		expect(fetcher).toHaveBeenCalledTimes(4);
	});
});
