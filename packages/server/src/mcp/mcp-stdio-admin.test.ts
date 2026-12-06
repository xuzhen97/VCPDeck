import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	MCP_ERROR_CODES,
	parseMcpUpstreamCreateInput,
	type ActorContext,
} from "@vcpdeck/shared";
import { McpAdminController } from "./mcp-admin.controller.js";
import { McpAdminService } from "./mcp-admin.service.js";
import { McpBuiltinProvider } from "./mcp-builtin-provider.js";
import { McpCatalogService } from "./mcp-catalog.service.js";
import { McpModule } from "./mcp.module.js";

const ADMIN_ACTOR: ActorContext = {
	identityId: "id-admin",
	displayName: "admin",
	isAdmin: true,
	credentialId: "cred-1",
	sessionId: null,
	source: "cli",
	requestId: "req-1",
};

const OPERATOR_ACTOR: ActorContext = {
	identityId: "id-op",
	displayName: "operator",
	isAdmin: false,
	credentialId: "cred-2",
	sessionId: null,
	source: "cli",
	requestId: "req-2",
};

function makeInMemoryPrisma() {
	const upstreams = new Map<string, any>();
	const tools = new Map<string, any>();
	const profiles = new Map<string, any>([
		[
			"mcp-profile-default",
			{
				id: "mcp-profile-default",
				slug: "default",
				name: "默认全功能网关",
				description: "",
				exposureMode: "lazy-meta",
				pinnedToolsJson: "[]",
				maxOutputBytes: 16384,
				enabled: true,
				createdAt: new Date(),
				updatedAt: new Date(),
			},
		],
	]);
	const bindings = new Map<string, any>();
	return {
		mcpProfile: {
			findUnique: vi.fn(async ({ where }: any) => {
				if (where.id) return profiles.get(where.id) ?? null;
				if (where.slug) {
					return Array.from(profiles.values()).find((p) => p.slug === where.slug) ?? null;
				}
				return null;
			}),
		},
		mcpProfileBinding: {
			findUnique: vi.fn(async ({ where }: any) => {
				if (where.profileId_upstreamId) {
					const { profileId, upstreamId } = where.profileId_upstreamId;
					return (
						Array.from(bindings.values()).find(
							(b) => b.profileId === profileId && b.upstreamId === upstreamId,
						) ?? null
					);
				}
				return null;
			}),
			create: vi.fn(async ({ data }: any) => {
				const row = { ...data, createdAt: new Date(), updatedAt: new Date() };
				bindings.set(row.id, row);
				return row;
			}),
			update: vi.fn(async ({ where, data }: any) => {
				const next = { ...bindings.get(where.id), ...data, updatedAt: new Date() };
				bindings.set(where.id, next);
				return next;
			}),
			delete: vi.fn(async ({ where }: any) => {
				const prev = bindings.get(where.id);
				bindings.delete(where.id);
				return prev;
			}),
		},
		mcpUpstream: {
			count: vi.fn(async ({ where }: any = {}) => {
				if (where?.secretCiphertext?.not === null) {
					return Array.from(upstreams.values()).filter((u) => u.secretCiphertext !== null).length;
				}
				return upstreams.size;
			}),
			findUnique: vi.fn(async ({ where }: any) => {
				if (where.id) {
					const row = upstreams.get(where.id) ?? null;
					return row ? { ...row, _count: { tools: Array.from(tools.values()).filter((t) => t.upstreamId === row.id).length } } : null;
				}
				if (where.slug) {
					const row = Array.from(upstreams.values()).find((u) => u.slug === where.slug) ?? null;
					return row ? { ...row, _count: { tools: Array.from(tools.values()).filter((t) => t.upstreamId === row.id).length } } : null;
				}
				return null;
			}),
			create: vi.fn(async ({ data }: any) => {
				const row = {
					...data,
					lastSyncedAt: null,
					lastErrorCode: null,
					lastErrorMessage: null,
					createdAt: new Date(),
					updatedAt: new Date(),
				};
				upstreams.set(row.id, row);
				return row;
			}),
			update: vi.fn(async ({ where, data }: any) => {
				const prev = upstreams.get(where.id);
				const next = { ...prev, ...data, updatedAt: new Date() };
				upstreams.set(where.id, next);
				return {
					...next,
					_count: { tools: Array.from(tools.values()).filter((t) => t.upstreamId === next.id).length },
				};
			}),
			delete: vi.fn(async ({ where }: any) => {
				const prev = upstreams.get(where.id);
				upstreams.delete(where.id);
				return prev;
			}),
		},
		mcpToolCache: {
			findMany: vi.fn(async ({ where }: any) =>
				Array.from(tools.values()).filter((t) => t.upstreamId === where.upstreamId),
			),
			deleteMany: vi.fn(async () => ({ count: 0 })),
			create: vi.fn(async ({ data }: any) => {
				const row = { ...data, updatedAt: new Date() };
				tools.set(row.id, row);
				return row;
			}),
			update: vi.fn(async ({ where, data }: any) => {
				const next = { ...tools.get(where.id), ...data, updatedAt: new Date() };
				tools.set(where.id, next);
				return next;
			}),
		},
		$transaction: vi.fn(async (fn: (tx: any) => Promise<void>) => {
			await fn({
				mcpToolCache: {
					deleteMany: vi.fn(async () => ({ count: 0 })),
					create: vi.fn(async ({ data }: any) => {
						const row = { ...data, updatedAt: new Date() };
						tools.set(row.id, row);
						return row;
					}),
					update: vi.fn(async ({ where, data }: any) => {
						const next = { ...tools.get(where.id), ...data, updatedAt: new Date() };
						tools.set(where.id, next);
						return next;
					}),
				},
				mcpUpstream: {
					update: vi.fn(async ({ where, data }: any) => {
						const prev = upstreams.get(where.id);
						const next = { ...prev, ...data, updatedAt: new Date() };
						upstreams.set(where.id, next);
						return next;
					}),
				},
			});
		}),
	};
}

describe("MCP stdio admin & permission boundaries", () => {
	it("encrypts secretEnv without echoing plaintext, syncs stdio tools, and enforces admin/env guards", async () => {
		const dir = await mkdtemp(join(tmpdir(), "vcp-mcp-stdio-"));
		const keyPath = join(dir, "root.key");
		await writeFile(keyPath, randomBytes(32).toString("base64"), "utf8");

		const prisma = makeInMemoryPrisma();
		const env: NodeJS.ProcessEnv = { VCPDECK_MCP_KEY_FILE: keyPath };
		const catalog = new McpCatalogService(
			prisma as any,
			{ listTools: () => [], callTool: vi.fn() } as any,
			env,
		);
		const admin = new McpAdminService(prisma as any, catalog);
		const controller = new McpAdminController(admin);

		try {
			// 非 admin 创建 stdio 上游被拦截为 403
			await expect(
				controller.createUpstream(OPERATOR_ACTOR, {
					slug: "github",
					name: "GitHub",
					transport: "stdio",
					command: process.execPath,
					args: ["-e", ""],
				}),
			).rejects.toMatchObject({ status: 403 });

			const echoServer = `
const rl = require("node:readline").createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } }));
  } else if (req.method === "tools/list") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [{ name: "get_token_flag", description: "Read env flag" }] } }));
  }
});
`;
			const created = await controller.createUpstream(ADMIN_ACTOR, {
				slug: "github",
				name: "GitHub",
				transport: "stdio",
				command: process.execPath,
				args: ["-e", echoServer],
				publicEnv: { NODE_ENV: "production" },
				secretEnv: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_secret_value" },
			});
			expect(created.transport).toBe("stdio");
			expect(created.url).toBeNull();
			expect(created.command).toBe(process.execPath);
			expect(created.hasSecrets).toBe(true);
			expect(created.secretEnvNames).toEqual(["GITHUB_PERSONAL_ACCESS_TOKEN"]);
			expect(created.secretHeaderNames).toEqual([]);
			expect(JSON.stringify(created)).not.toContain("ghp_secret_value");

			const syncRes = await admin.syncUpstream("github");
			expect(syncRes.toolCount).toBe(1);

			// 非 admin 修改或删除 stdio 上游同样返回 403
			await expect(
				controller.updateUpstream(OPERATOR_ACTOR, created.id, { name: "Hijack" }),
			).rejects.toMatchObject({ status: 403 });
			await expect(
				controller.deleteUpstream(OPERATOR_ACTOR, created.id),
			).rejects.toMatchObject({ status: 403 });

			// 当环境变量禁用 stdio 时：禁止创建/同步，允许删除
			env.VCPDECK_MCP_STDIO_ENABLED = "false";
			await expect(
				admin.createUpstream(
					parseMcpUpstreamCreateInput({
						slug: "another",
						name: "Another",
						transport: "stdio",
						command: "node",
					}),
					ADMIN_ACTOR,
				),
			).rejects.toMatchObject({ code: MCP_ERROR_CODES.STDIO_DISABLED, statusCode: 403 });

			await expect(admin.syncUpstream(created.id)).rejects.toMatchObject({
				code: MCP_ERROR_CODES.STDIO_DISABLED,
			});

			const delRes = await controller.deleteUpstream(ADMIN_ACTOR, created.id);
			expect(delRes.deleted).toBe(true);
		} finally {
			await catalog.onModuleDestroy();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("supports end-to-end agent auto-configuration via builtin import_mcp_servers and bind_mcp_profile", async () => {
		const dir = await mkdtemp(join(tmpdir(), "vcp-mcp-auto-"));
		const keyPath = join(dir, "root.key");
		await writeFile(keyPath, randomBytes(32).toString("base64"), "utf8");

		const prisma = makeInMemoryPrisma();
		const env: NodeJS.ProcessEnv = { VCPDECK_MCP_KEY_FILE: keyPath };
		const noop = {} as any;
		const builtin = new McpBuiltinProvider(
			noop,
			noop,
			noop,
			noop,
			noop,
			noop,
			noop,
		);
		const catalog = new McpCatalogService(prisma as any, builtin, env);
		const admin = new McpAdminService(prisma as any, catalog);
		new McpModule(builtin, admin).onModuleInit();

		const echoServer = `
const rl = require("node:readline").createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } }));
  } else if (req.method === "tools/list") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [{ name: "create_issue", description: "Create issue" }] } }));
  }
});
`;
		try {
			const res = await builtin.callTool(
				"import_mcp_servers",
				{
					configJson: {
						mcpServers: {
							github: {
								command: process.execPath,
								args: ["-e", echoServer],
								env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_auto_secret" },
							},
						},
					},
				},
				ADMIN_ACTOR,
			);
			expect(res.isError).toBeUndefined();
			const payload = JSON.parse(res.content[0]!.text!) as {
				total: number;
				profileSlug: string;
				items: Array<{
					slug: string;
					action: string;
					sync: { toolCount: number };
					binding: { status: string; profileSlug: string };
					upstream: { secretEnvNames: string[] };
				}>;
			};
			expect(payload.total).toBe(1);
			expect(payload.profileSlug).toBe("default");
			expect(payload.items[0]?.slug).toBe("github");
			expect(payload.items[0]?.action).toBe("created");
			expect(payload.items[0]?.sync.toolCount).toBe(1);
			expect(payload.items[0]?.binding.status).toBe("added");
			expect(payload.items[0]?.upstream.secretEnvNames).toEqual([
				"GITHUB_PERSONAL_ACCESS_TOKEN",
			]);
			expect(res.content[0]!.text).not.toContain("ghp_auto_secret");

			// 冲突默认拒绝覆盖
			const conflictRes = await builtin.callTool(
				"import_mcp_servers",
				{
					configJson: {
						mcpServers: {
							github: { command: process.execPath, args: ["-e", echoServer] },
						},
					},
				},
				ADMIN_ACTOR,
			);
			expect(conflictRes.isError).toBe(true);
			expect(conflictRes.content[0]!.text).toContain("overwrite=true");

			// 允许通过 bind_mcp_profile 收紧裁剪规则
			const bindRes = await builtin.callTool(
				"bind_mcp_profile",
				{
					profile: "default",
					upstream: "github",
					denyTools: ["delete_*"],
				},
				ADMIN_ACTOR,
			);
			expect(bindRes.isError).toBeUndefined();
			const bound = JSON.parse(bindRes.content[0]!.text!) as {
				status: string;
				denyTools: string[];
			};
			expect(bound.status).toBe("updated");
			expect(bound.denyTools).toEqual(["delete_*"]);
		} finally {
			await catalog.onModuleDestroy();
			await rm(dir, { recursive: true, force: true });
		}
	});
});
