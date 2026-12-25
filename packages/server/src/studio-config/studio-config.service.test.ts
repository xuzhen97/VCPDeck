import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { STUDIO_CONFIG_ERROR_CODES, type ActorContext } from "@vcpdeck/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "../../generated/client/index.js";
import { ProjectForgeLocalAuthService } from "../projectforge/projectforge-local-auth.service.js";
import { StudioConfigService } from "./studio-config.service.js";

const SERVER_ROOT = process.cwd();
const PRISMA_CLI = join(
	SERVER_ROOT,
	"node_modules",
	"prisma",
	"build",
	"index.js",
);
const SCHEMA_PATH = join(SERVER_ROOT, "prisma", "schema.prisma");

const ADMIN_ACTOR: ActorContext = {
	identityId: "id-admin",
	displayName: "Kerr",
	isAdmin: true,
	credentialId: "cred-admin",
	sessionId: null,
	source: "cli",
	requestId: "req-admin",
};

const OPERATOR_ACTOR: ActorContext = {
	identityId: "id-op",
	displayName: "alice",
	isAdmin: false,
	credentialId: "cred-op",
	sessionId: null,
	source: "cli",
	requestId: "req-op",
};

const MCP_OAUTH_ACTOR: ActorContext = {
	identityId: "id-admin",
	displayName: "Kerr",
	isAdmin: true,
	credentialId: null,
	sessionId: null,
	source: "mcp-oauth",
	oauthProfileSlug: "vcpdeck",
	requestId: "req-oauth",
};

function toUrl(filePath: string): string {
	return `file:${filePath.replace(/\\/g, "/")}`;
}

describe("StudioConfigService", () => {
	let dir: string;
	let prisma: PrismaClient;
	let env: NodeJS.ProcessEnv;
	let pfAuth: ProjectForgeLocalAuthService;
	let service: StudioConfigService;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "vcp-studio-config-"));
		const dbUrl = toUrl(join(dir, "test.db"));
		execFileSync(
			process.execPath,
			[PRISMA_CLI, "db", "push", "--schema", SCHEMA_PATH, "--url", dbUrl],
			{ cwd: SERVER_ROOT, stdio: "pipe" },
		);
		prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: dbUrl }, {}) });
		env = {
			...process.env,
			VCPDECK_STUDIO_CONFIG_KEY_FILE: join(dir, "studio-config.key"),
			VCPDECK_PF_LOCAL_KEY_FILE: join(dir, "pf-local.key"),
		};
		pfAuth = new ProjectForgeLocalAuthService(prisma as never, env, dir);
		service = new StudioConfigService(prisma as never, pfAuth, env, dir);
	});

	beforeEach(async () => {
		await prisma.studioPluginConfig.deleteMany();
		await prisma.projectForgeLocalAuthConfig.deleteMany();
	});

	afterAll(async () => {
		await prisma.$disconnect();
		if (dir) {
			try {
				rmSync(dir, {
					recursive: true,
					force: true,
					maxRetries: 5,
					retryDelay: 100,
				});
			} catch {
				// Windows 临时目录清理兜底
			}
		}
	});

	it("管理员保存加密密钥后对管理面脱敏，并向操作员 pull 下发运行配置与 PF Token 兜底", async () => {
		const initial = await service.getConfig(ADMIN_ACTOR);
		expect(initial.configVersion).toBe(0);
		expect(initial.hasHoronRemoteKey).toBe(false);

		const saved = await service.updateConfig(
			{
				defaultActiveAgent: "yinyue",
				defaultUserName: "主人",
				accentByAgent: { yinyue: "#8b5cf6" },
				horonEnabled: true,
				horonRemoteUrl: "https://horon.example.com/",
				horonRemoteKey: "horon_secret_key_1234567890",
				horonBootPolicy: "circuit-only",
				jevBaseUrl: "https://jev.example.com/v1",
				jevApiKey: "sk-jev-secret-abcdefg",
				jevModel: "perplexity/pplx-decider-v1.2",
				mcpGatewayEnabled: true,
				mcpGatewayProfile: "work-main",
				pfLocalEnabled: true,
			},
			ADMIN_ACTOR,
		);

		expect(saved.configVersion).toBe(1);
		expect(saved.hasHoronRemoteKey).toBe(true);
		expect(saved.horonRemoteKeyMasked).toContain("****");
		expect(saved.horonRemoteKeyMasked).not.toContain("1234567890");
		expect(saved.hasJevApiKey).toBe(true);
		expect(saved.jevApiKeyMasked).not.toContain("abcdefg");
		expect(saved.pfLocalAuthReady).toBe(true);
		expect(saved.updatedBy).toBe("Kerr");

		// 普通操作员可 pull 完整运行配置及集群统一 pfLocalAuth
		const pulled = await service.pullConfig({}, OPERATOR_ACTOR);
		expect(pulled.upToDate).toBe(false);
		expect(pulled.configVersion).toBe(1);
		expect(pulled.config?.defaultActiveAgent).toBe("yinyue");
		expect(pulled.config?.defaultUserName).toBe("主人");
		expect(pulled.config?.horonRemoteKey).toBe("horon_secret_key_1234567890");
		expect(pulled.config?.jevApiKey).toBe("sk-jev-secret-abcdefg");
		expect(pulled.config?.mcpGatewayProfile).toBe("work-main");
		expect(pulled.config?.pfLocalAuth?.token).toMatch(/^vcp_pf_/);

		// 相同版本可增量跳过
		const skipped = await service.pullConfig(
			{ knownVersion: 1 },
			OPERATOR_ACTOR,
		);
		expect(skipped.upToDate).toBe(true);
		expect(skipped.config).toBeNull();
	});

	it("支持清空密钥并递增版本号，同时拒绝非管理员修改与 mcp-oauth 访问", async () => {
		await expect(
			service.updateConfig({ defaultUserName: "hack" }, OPERATOR_ACTOR),
		).rejects.toMatchObject({ code: STUDIO_CONFIG_ERROR_CODES.FORBIDDEN });

		await expect(
			service.pullConfig({}, MCP_OAUTH_ACTOR),
		).rejects.toMatchObject({ code: STUDIO_CONFIG_ERROR_CODES.FORBIDDEN });

		await service.updateConfig(
			{
				horonRemoteKey: "horon_key_v1_999999",
				jevApiKey: "jev_key_v1_999999",
			},
			ADMIN_ACTOR,
		);

		const cleared = await service.updateConfig(
			{ clearHoronRemoteKey: true },
			ADMIN_ACTOR,
		);
		expect(cleared.configVersion).toBe(2);
		expect(cleared.hasHoronRemoteKey).toBe(false);
		expect(cleared.hasJevApiKey).toBe(true);
	});
});
