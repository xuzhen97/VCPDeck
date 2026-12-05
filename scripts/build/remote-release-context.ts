/**
 * 发布打包侧的签名器与远程构建资产桥接（ADR-0071）。
 *
 * 优先级：
 * 1. 若本机显式提供 VCPDECK_RELEASE_PRIVATE_KEY_PEM / VCPDECK_RELEASE_PRIVATE_KEY_PATH，
 *    直接使用本地 Ed25519 私钥签名（离线/应急通道）；
 * 2. 否则自动复用 CLI 的环境与 Bearer Token（`--env` → `VCPDECK_ENVIRONMENT` → `.vcpdeck.json` → 全局默认），
 *    向 VCPDeck Server 请求公钥、远程清单签名，并按需同步受锁 `musl-pty` 与增量基线清单。
 */
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	type MuslPtyBuildMeta,
	parseMuslPtyBuildMeta,
	parseReleaseSignableManifest,
	type ReleaseBaselineEntry,
	type ReleaseBaselineVariant,
	type ReleaseSigningKeyStatus,
	type ReleaseSignManifestResult,
} from "@vcpdeck/shared";
import {
	formatEnvironmentSummary,
	resolveEnvironment,
} from "../../packages/cli/src/environment.js";
import { VcpDeckClient } from "../../packages/sdk/src/client.js";
import { derivePublicKeyPem, signManifest } from "./release-manifest.js";

/** 发布清单签名器抽象（本地私钥或 Server 远程签发）。 */
export interface ReleaseManifestSigner {
	readonly source: "local-env" | "remote-server";
	readonly publicKeyPem: string;
	readonly keyFingerprint?: string;
	signManifest(manifest: Record<string, unknown>): Promise<string>;
}

/** 打包侧访问 Server 的最小抽象客户端（测试可注入假实现）。 */
export interface RemoteReleaseClient {
	readonly environmentSummary: string;
	signingStatus(): Promise<ReleaseSigningKeyStatus>;
	signManifest(manifest: Record<string, unknown>): Promise<ReleaseSignManifestResult>;
	getMuslPtyMeta(): Promise<MuslPtyBuildMeta>;
	downloadMuslPtyBinary(): Promise<{ bytes: Uint8Array; sha256?: string }>;
	listBaselines(
		variant: ReleaseBaselineVariant,
		limit?: number,
	): Promise<{ baselines: ReleaseBaselineEntry[] }>;
}

const SIDECAR_RE =
	/^vcpdeck-(\d+\.\d+\.\d+)-(universal|win-x64|linux-x64)\.manifest\.json$/;

function compareSemver(a: string, b: string): number {
	const pa = a.split(".").map(Number);
	const pb = b.split(".").map(Number);
	for (let i = 0; i < 3; i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

/** 从环境变量或私钥文件路径读取本地 Ed25519 私钥；均未设置返回 null。 */
export function resolveLocalPrivateKeyPem(
	env: NodeJS.ProcessEnv = process.env,
): string | null {
	const pem = env.VCPDECK_RELEASE_PRIVATE_KEY_PEM;
	if (pem && pem.trim().length > 0) return pem;
	const keyPath = env.VCPDECK_RELEASE_PRIVATE_KEY_PATH;
	if (keyPath && keyPath.trim().length > 0) {
		return readFileSync(keyPath.trim(), "utf8");
	}
	return null;
}

/** 根据 CLI 环境解析并认证 SDK 客户端，同时返回精简的远程发布客户端视图。 */
export async function createRemoteReleaseClient(
	options: {
		env?: string;
		cwd?: string;
		processEnv?: NodeJS.ProcessEnv;
	} = {},
): Promise<{
	sdk: VcpDeckClient;
	remote: RemoteReleaseClient;
	environmentName: string | null;
}> {
	const home = options.processEnv?.USERPROFILE || options.processEnv?.HOME || homedir();
	const resolved = await resolveEnvironment({
		environment: options.env,
		paths: {
			cwd: options.cwd ?? process.cwd(),
			globalConfigPath: join(home, ".vcpdeck", "cli", "config.json"),
		},
		processEnv: options.processEnv,
	});
	if (!resolved.credentials) {
		throw new Error("CLI 环境未配置认证凭据");
	}
	let sdk: VcpDeckClient;
	if (resolved.credentials.type === "bearer") {
		sdk = new VcpDeckClient({
			baseUrl: resolved.server,
			auth: { type: "bearer", token: resolved.credentials.token },
		});
	} else {
		const loginClient = new VcpDeckClient({
			baseUrl: resolved.server,
			auth: { type: "cookie" },
		});
		const { cookie } = await loginClient.auth.loginSession({
			username: resolved.credentials.username,
			password: resolved.credentials.password,
		});
		sdk = new VcpDeckClient({
			baseUrl: resolved.server,
			auth: { type: "cookie", cookie },
		});
	}
	const summary = formatEnvironmentSummary(resolved);
	return {
		sdk,
		environmentName: resolved.name,
		remote: {
			environmentSummary: summary,
			signingStatus: () => sdk.releases.signingStatus(),
			signManifest: (manifest) => sdk.releases.signManifest(manifest),
			getMuslPtyMeta: () => sdk.releases.getMuslPtyMeta(),
			downloadMuslPtyBinary: () => sdk.releases.downloadMuslPtyBinary(),
			listBaselines: (variant, limit) => sdk.releases.listBaselines(variant, limit),
		},
	};
}

/**
 * 解析发布清单签名器：
 * - 若显式设置了本地私钥环境变量，直接本地签名；
 * - 否则在非离线模式下连接 Server 获取派生公钥并使用远程签名端点。
 */
export async function resolveReleaseSigner(
	options: {
		env?: string;
		offline?: boolean;
		cwd?: string;
		processEnv?: NodeJS.ProcessEnv;
		remoteClient?: RemoteReleaseClient;
	} = {},
): Promise<ReleaseManifestSigner> {
	const localPem = resolveLocalPrivateKeyPem(options.processEnv);
	if (localPem) {
		const publicKeyPem = derivePublicKeyPem(localPem);
		return {
			source: "local-env",
			publicKeyPem,
			signManifest: async (manifest) => signManifest(manifest, localPem),
		};
	}
	if (options.offline) {
		throw new Error(
			"离线模式（--offline）缺少本地发布签名私钥：请设置 VCPDECK_RELEASE_PRIVATE_KEY_PEM 或 VCPDECK_RELEASE_PRIVATE_KEY_PATH",
		);
	}
	const client =
		options.remoteClient ??
		(await createRemoteReleaseClient({
			env: options.env,
			cwd: options.cwd,
			processEnv: options.processEnv,
		})).remote;

	const status = await client.signingStatus();
	if (!status.configured || !status.publicKeyPem) {
		throw new Error(
			"目标 Server 尚未配置发布签名私钥（signing.key），无法执行远程签名；请先在 Server data/release/signing.key 导入私钥或本地设置 VCPDECK_RELEASE_PRIVATE_KEY_*",
		);
	}
	const publicKeyPem = status.publicKeyPem;
	return {
		source: "remote-server",
		publicKeyPem,
		keyFingerprint: status.keyFingerprint ?? undefined,
		signManifest: async (manifest) => {
			const result = await client.signManifest(manifest);
			if (result.publicKeyPem !== publicKeyPem) {
				throw new Error("远程签名返回的公钥与启动预检不一致，拒绝继续打包");
			}
			return result.signature;
		},
	};
}

/**
 * 确保本地存在并通过锁文件校验的 `musl-pty` 缓存；
 * 缺失或校验不匹配时，在非离线模式下从 Server 自动拉取并原子落盘后复核。
 */
export async function ensureLocalMuslPtyCache(options: {
	cacheDir: string;
	expectedLock: { runtime: { version: string; sha256: string } };
	expectedNodePtyVersion?: string;
	verifyCache: (dir: string) => void;
	offline?: boolean;
	remoteClient?: RemoteReleaseClient;
}): Promise<void> {
	try {
		options.verifyCache(options.cacheDir);
		return;
	} catch (localError) {
		if (options.offline || !options.remoteClient) {
			throw localError;
		}
	}

	const rawMeta = await options.remoteClient.getMuslPtyMeta();
	const meta = parseMuslPtyBuildMeta(rawMeta);
	if (
		meta.runtime.version !== options.expectedLock.runtime.version ||
		meta.runtime.sha256.toLowerCase() !==
			options.expectedLock.runtime.sha256.toLowerCase()
	) {
		throw new Error(
			`远程 musl-pty 运行时锁不匹配（远程 ${meta.runtime.version}，本地锁 ${options.expectedLock.runtime.version}）`,
		);
	}
	if (options.expectedNodePtyVersion) {
		const expectedSource = `node-pty@${options.expectedNodePtyVersion}`;
		if (meta.source !== expectedSource) {
			throw new Error(
				`远程 musl-pty 来源 (${meta.source}) 与当前依赖 (${expectedSource}) 不一致`,
			);
		}
	}

	const { bytes } = await options.remoteClient.downloadMuslPtyBinary();
	const buf = Buffer.from(bytes);
	const actualSha = createHash("sha256").update(buf).digest("hex");
	if (actualSha !== meta.ptySha256) {
		throw new Error("下载的远程 musl-pty SHA-256 与元数据不一致");
	}

	mkdirSync(options.cacheDir, { recursive: true });
	const tmpPty = join(options.cacheDir, ".pty.node.tmp");
	const tmpMeta = join(options.cacheDir, ".build-meta.json.tmp");
	try {
		writeFileSync(tmpPty, buf);
		writeFileSync(tmpMeta, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
		renameSync(tmpPty, join(options.cacheDir, "pty.node"));
		renameSync(tmpMeta, join(options.cacheDir, "build-meta.json"));
	} finally {
		rmSync(tmpPty, { force: true });
		rmSync(tmpMeta, { force: true });
	}
	options.verifyCache(options.cacheDir);
}

/**
 * 若本地 `outputDir` 对 `(version, variant)` 的可用历史 sidecar 少于 `limit`（默认 3），
 * 从 Server 拉取缺失的最近历史基线清单写入本地 `outputDir`，保证新工作机也能产出 delta 包。
 */
export async function syncRemoteBaselines(options: {
	outputDir: string;
	version: string;
	variant: ReleaseBaselineVariant;
	limit?: number;
	offline?: boolean;
	remoteClient?: RemoteReleaseClient;
}): Promise<string[]> {
	const limit = options.limit ?? 3;
	mkdirSync(options.outputDir, { recursive: true });
	const localFiles = new Set(readdirSync(options.outputDir));
	const existingBaselines = [...localFiles].filter((name) => {
		const m = SIDECAR_RE.exec(name);
		return m && m[2] === options.variant && compareSemver(m[1], options.version) < 0;
	});
	if (
		existingBaselines.length >= limit ||
		options.offline ||
		!options.remoteClient
	) {
		return [];
	}

	const { baselines } = await options.remoteClient.listBaselines(
		options.variant,
		limit,
	);
	const written: string[] = [];
	for (const entry of baselines) {
		if (
			entry.variant !== options.variant ||
			compareSemver(entry.version, options.version) >= 0
		) {
			continue;
		}
		const filename = `vcpdeck-${entry.version}-${options.variant}.manifest.json`;
		if (localFiles.has(filename)) continue;
		const validated = parseReleaseSignableManifest(entry.manifest);
		writeFileSync(
			join(options.outputDir, filename),
			`${JSON.stringify(validated, null, 2)}\n`,
			"utf8",
		);
		localFiles.add(filename);
		written.push(filename);
	}
	return written;
}
