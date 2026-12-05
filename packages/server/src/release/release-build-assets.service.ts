import { Injectable } from "@nestjs/common";
import { createHash, randomBytes, sign } from "node:crypto";
import {
	lstat,
	mkdir,
	open,
	readdir,
	readFile,
	rename,
	rm,
	stat,
} from "node:fs/promises";
import { join } from "node:path";
import {
	type ActorContext,
	canonicalReleaseManifestJson,
	MUSL_PTY_MAX_BYTES,
	type MuslPtyBuildMeta,
	parseMuslPtyBuildMeta,
	parseReleaseBaselineVariant,
	parseReleaseSignableManifest,
	RELEASE_BASELINE_LIMIT_MAX,
	type ReleaseBaselineEntry,
	type ReleaseBaselineVariant,
	ReleaseSigningErrorCode,
	type ReleaseSigningKeyStatus,
	type ReleaseSignManifestResult,
} from "@vcpdeck/shared";
import {
	assertNoSymlinkAncestors,
	readReleaseSigningKey,
	resolveReleaseDataRoot,
	resolveReleaseSigningKeyPath,
	restrictManagedDirPermissions,
} from "./release-signing-key.js";

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const BASELINE_FILE_RE =
	/^vcpdeck-(\d+\.\d+\.\d+)-(universal|win-x64|linux-x64)\.manifest\.json$/;
const MAX_STORED_BASELINES_PER_VARIANT = 5;

/** Release 签名与构建资产服务业务异常（携带稳定错误码）。 */
export class ReleaseBuildAssetsError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "ReleaseBuildAssetsError";
	}
}

function compareSemverDesc(a: string, b: string): number {
	const pa = a.split(".").map(Number);
	const pb = b.split(".").map(Number);
	for (let i = 0; i < 3; i++) {
		const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

async function writeAtomicFile(
	targetPath: string,
	data: Buffer | string,
	mode = 0o644,
): Promise<void> {
	const dir = join(targetPath, "..");
	await assertNoSymlinkAncestors(dir);
	await mkdir(dir, { recursive: true });
	const dirInfo = await lstat(dir);
	if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
		throw new ReleaseBuildAssetsError(
			ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
			"目标托管目录不合法",
		);
	}
	const tempPath = `${targetPath}.${randomBytes(6).toString("hex")}.tmp`;
	let handle: Awaited<ReturnType<typeof open>> | null = null;
	try {
		handle = await open(tempPath, "wx", mode);
		if (typeof data === "string") {
			await handle.writeFile(data, "utf8");
		} else {
			await handle.writeFile(data);
		}
		await handle.sync();
		await handle.close();
		handle = null;
		await rename(tempPath, targetPath);
	} finally {
		await handle?.close().catch(() => {});
		await rm(tempPath, { force: true }).catch(() => {});
	}
}

/**
 * Server 托管的发布签名密钥、`musl-pty` 缓存与 delta 基线清单服务（ADR-0071）。
 * 全部状态落在 `<VCPDECK_APP_DIR|cwd>/data/release/`，不依赖 Prisma 迁移。
 */
@Injectable()
export class ReleaseBuildAssetsService {
	private readonly dataRoot: string;
	private readonly signingKeyPath: string;

	constructor() {
		this.dataRoot = resolveReleaseDataRoot();
		this.signingKeyPath = resolveReleaseSigningKeyPath();
	}

	/** 仅用于测试：将托管数据根与签名私钥路径定向到独立临时目录。 */
	static createForTest(
		dataRoot: string,
		signingKeyPath: string = join(dataRoot, "signing.key"),
	): ReleaseBuildAssetsService {
		const instance = Object.create(
			ReleaseBuildAssetsService.prototype,
		) as ReleaseBuildAssetsService;
		(instance as unknown as { dataRoot: string }).dataRoot = dataRoot;
		(instance as unknown as { signingKeyPath: string }).signingKeyPath =
			signingKeyPath;
		return instance;
	}

	private get muslDir(): string {
		return join(this.dataRoot, "musl-pty");
	}

	private get baselinesDir(): string {
		return join(this.dataRoot, "baselines");
	}

	/** 查询当前 Server 发布签名密钥状态（绝不返回私钥或路径）。 */
	async getSigningKeyStatus(): Promise<ReleaseSigningKeyStatus> {
		try {
			const loaded = await readReleaseSigningKey(this.signingKeyPath);
			if (!loaded) {
				return {
					configured: false,
					keyFingerprint: null,
					publicKeyPem: null,
				};
			}
			return {
				configured: true,
				keyFingerprint: loaded.keyFingerprint,
				publicKeyPem: loaded.publicKeyPem,
			};
		} catch (error) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.KEY_UNAVAILABLE,
				error instanceof Error ? error.message : "发布签名私钥不可用",
			);
		}
	}

	/** 使用 Server 托管的 Ed25519 私钥对合法清单规范化字节签名。 */
	async signManifest(
		rawManifest: unknown,
		actor?: ActorContext,
	): Promise<ReleaseSignManifestResult> {
		let manifest: Record<string, unknown>;
		try {
			manifest = parseReleaseSignableManifest(rawManifest);
		} catch (error) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.MANIFEST_INVALID,
				error instanceof Error ? error.message : "清单格式非法",
			);
		}

		let loaded;
		try {
			loaded = await readReleaseSigningKey(this.signingKeyPath);
		} catch (error) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.KEY_UNAVAILABLE,
				error instanceof Error ? error.message : "发布签名私钥不可用",
			);
		}
		if (!loaded) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.KEY_UNAVAILABLE,
				"发布签名私钥未配置",
			);
		}

		const canonical = canonicalReleaseManifestJson(manifest);
		const signature = sign(
			null,
			Buffer.from(canonical, "utf8"),
			loaded.privateKeyPem,
		).toString("base64");

		const kind = String(manifest.kind ?? "full");
		const fileCount = Array.isArray(manifest.files) ? manifest.files.length : 0;
		console.log(
			`[release-signing] signed manifest version=${String(manifest.version)} kind=${kind} files=${fileCount} fingerprint=${loaded.keyFingerprint.slice(0, 12)} actor=${actor?.displayName ?? "unknown"}`,
		);

		return {
			signature,
			publicKeyPem: loaded.publicKeyPem,
			keyFingerprint: loaded.keyFingerprint,
		};
	}

	/** 读取受管 `musl-pty` 元数据，并核对磁盘二进制完整无损。 */
	async getMuslPtyMeta(): Promise<MuslPtyBuildMeta> {
		const { meta } = await this.readVerifiedMuslPty();
		return meta;
	}

	/** 读取受管 `musl-pty` 元数据与校验后的二进制字节。 */
	async readMuslPtyBinary(): Promise<{
		meta: MuslPtyBuildMeta;
		content: Buffer;
	}> {
		return this.readVerifiedMuslPty();
	}

	private async readVerifiedMuslPty(): Promise<{
		meta: MuslPtyBuildMeta;
		content: Buffer;
	}> {
		const metaPath = join(this.muslDir, "build-meta.json");
		const ptyPath = join(this.muslDir, "pty.node");
		await assertNoSymlinkAncestors(this.muslDir);

		const [metaInfo, ptyInfo] = await Promise.all([
			lstat(metaPath).catch(() => null),
			lstat(ptyPath).catch(() => null),
		]);
		if (metaInfo === null || ptyInfo === null) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BUILD_ASSET_NOT_FOUND,
				"Server 尚未托管 musl-pty 构建资产",
			);
		}
		if (
			metaInfo.isSymbolicLink() ||
			!metaInfo.isFile() ||
			ptyInfo.isSymbolicLink() ||
			!ptyInfo.isFile()
		) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				"托管 musl-pty 文件类型非法",
			);
		}
		if (ptyInfo.size === 0 || ptyInfo.size > MUSL_PTY_MAX_BYTES) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				"托管 musl-pty 体积超出限制",
			);
		}

		let meta: MuslPtyBuildMeta;
		try {
			const rawMeta = JSON.parse(await readFile(metaPath, "utf8")) as unknown;
			meta = parseMuslPtyBuildMeta(rawMeta);
		} catch (error) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				error instanceof Error ? error.message : "托管 build-meta.json 非法",
			);
		}

		const content = await readFile(ptyPath);
		const actualSha = createHash("sha256").update(content).digest("hex");
		if (actualSha !== meta.ptySha256) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				"托管 musl-pty SHA-256 校验失败",
			);
		}
		return { meta, content };
	}

	/** 校验并原子保存 `musl-pty` 二进制与来源元数据。 */
	async saveMuslPty(
		rawMeta: unknown,
		ptyBytes: Buffer,
		actor?: ActorContext,
	): Promise<MuslPtyBuildMeta> {
		let meta: MuslPtyBuildMeta;
		try {
			meta = parseMuslPtyBuildMeta(rawMeta);
		} catch (error) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				error instanceof Error ? error.message : "build-meta 非法",
			);
		}
		if (ptyBytes.length === 0 || ptyBytes.length > MUSL_PTY_MAX_BYTES) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				`pty.node 体积必须在 1–${MUSL_PTY_MAX_BYTES} 字节之间`,
			);
		}
		const actualSha = createHash("sha256").update(ptyBytes).digest("hex");
		if (actualSha !== meta.ptySha256) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				"pty.node 内容 SHA-256 与 build-meta.ptySha256 不一致",
			);
		}

		await assertNoSymlinkAncestors(this.dataRoot);
		await mkdir(this.muslDir, { recursive: true });
		await restrictManagedDirPermissions(this.dataRoot);

		await writeAtomicFile(join(this.muslDir, "pty.node"), ptyBytes, 0o755);
		await writeAtomicFile(
			join(this.muslDir, "build-meta.json"),
			`${JSON.stringify(meta, null, 2)}\n`,
			0o644,
		);
		console.log(
			`[release-assets] saved musl-pty runtime=${meta.runtime.version} abi=${meta.node.abi} sha256=${actualSha.slice(0, 12)} actor=${actor?.displayName ?? "unknown"}`,
		);
		return meta;
	}

	/** 保存指定版本与变体的 sidecar 基线清单，并自动裁剪旧版本。 */
	async saveBaseline(
		version: string,
		rawVariant: unknown,
		rawManifest: unknown,
		actor?: ActorContext,
	): Promise<ReleaseBaselineEntry> {
		if (!VERSION_RE.test(version)) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BASELINE_INVALID,
				"版本号格式应为 x.y.z",
			);
		}
		let variant: ReleaseBaselineVariant;
		let manifest: Record<string, unknown>;
		try {
			variant = parseReleaseBaselineVariant(rawVariant);
			manifest = parseReleaseSignableManifest(rawManifest);
		} catch (error) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BASELINE_INVALID,
				error instanceof Error ? error.message : "基线清单非法",
			);
		}
		if (manifest.version !== version) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BASELINE_INVALID,
				"清单 version 与路径参数不一致",
			);
		}
		if (manifest.kind === "delta") {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BASELINE_INVALID,
				"增量清单不能作为历史基线存储",
			);
		}

		await assertNoSymlinkAncestors(this.dataRoot);
		await mkdir(this.baselinesDir, { recursive: true });
		const filePath = join(
			this.baselinesDir,
			`vcpdeck-${version}-${variant}.manifest.json`,
		);
		await writeAtomicFile(filePath, `${JSON.stringify(manifest, null, 2)}\n`, 0o644);
		await this.pruneBaselines(variant);

		const fileStat = await stat(filePath);
		console.log(
			`[release-assets] saved baseline version=${version} variant=${variant} actor=${actor?.displayName ?? "unknown"}`,
		);
		return {
			version,
			variant,
			manifest,
			updatedAt: fileStat.mtime.toISOString(),
		};
	}

	/** 按语义版本降序返回指定变体最近 `limit` 份基线清单。 */
	async listBaselines(
		rawVariant: unknown,
		rawLimit: unknown = 3,
	): Promise<ReleaseBaselineEntry[]> {
		let variant: ReleaseBaselineVariant;
		try {
			variant = parseReleaseBaselineVariant(rawVariant);
		} catch (error) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BASELINE_INVALID,
				error instanceof Error ? error.message : "variant 非法",
			);
		}
		const limit =
			rawLimit === undefined || rawLimit === ""
				? 3
				: Number(rawLimit);
		if (
			!Number.isInteger(limit) ||
			limit < 1 ||
			limit > RELEASE_BASELINE_LIMIT_MAX
		) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BASELINE_INVALID,
				`limit 必须为 1–${RELEASE_BASELINE_LIMIT_MAX} 整数`,
			);
		}

		const exists = await lstat(this.baselinesDir).catch(() => null);
		if (!exists) return [];
		if (exists.isSymbolicLink() || !exists.isDirectory()) {
			throw new ReleaseBuildAssetsError(
				ReleaseSigningErrorCode.BASELINE_INVALID,
				"托管基线目录不合法",
			);
		}

		const names = await readdir(this.baselinesDir);
		const matched = names
			.map((name) => {
				const m = BASELINE_FILE_RE.exec(name);
				if (!m || m[2] !== variant) return null;
				return { name, version: m[1] };
			})
			.filter((x): x is { name: string; version: string } => x !== null)
			.sort((a, b) => compareSemverDesc(a.version, b.version))
			.slice(0, limit);

		const entries: ReleaseBaselineEntry[] = [];
		for (const item of matched) {
			const fullPath = join(this.baselinesDir, item.name);
			const info = await lstat(fullPath).catch(() => null);
			if (!info || info.isSymbolicLink() || !info.isFile()) continue;
			try {
				const parsed = JSON.parse(await readFile(fullPath, "utf8")) as unknown;
				const manifest = parseReleaseSignableManifest(parsed);
				entries.push({
					version: item.version,
					variant,
					manifest,
					updatedAt: info.mtime.toISOString(),
				});
			} catch {
				// 跳过损坏的历史基线，不阻断正常基线读取
			}
		}
		return entries;
	}

	private async pruneBaselines(variant: ReleaseBaselineVariant): Promise<void> {
		const names = await readdir(this.baselinesDir).catch(() => []);
		const matched = names
			.map((name) => {
				const m = BASELINE_FILE_RE.exec(name);
				if (!m || m[2] !== variant) return null;
				return { name, version: m[1] };
			})
			.filter((x): x is { name: string; version: string } => x !== null)
			.sort((a, b) => compareSemverDesc(a.version, b.version));

		for (const stale of matched.slice(MAX_STORED_BASELINES_PER_VARIANT)) {
			await rm(join(this.baselinesDir, stale.name), { force: true }).catch(
				() => {},
			);
		}
	}
}
