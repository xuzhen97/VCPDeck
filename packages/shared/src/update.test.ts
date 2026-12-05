import { describe, expect, it } from "vitest";
import * as update from "./update.js";
import {
	canonicalReleaseManifestJson,
	hasAllReleaseArchives,
	isCatchUpTarget,
	isReleaseArchiveAvailable,
	parseReleaseUploadComplete,
	parseReleaseUploadCreateInput,
	parseReleaseUploadPartRefresh,
	ReleaseArtifactErrorCode,
	ReleaseStatus,
	selectLatestCatchUpTarget,
	type ReleaseArchiveInfo,
	type ReleaseInfo,
} from "./update.js";

describe("Release archive 生命周期", () => {
	it("只有 available archive 可用于下载和编排", () => {
		const base = { sha256: "a".repeat(64), size: 1, fileName: "x.zip" };
		expect(
			isReleaseArchiveAvailable({ ...base, availability: "available" }),
		).toBe(true);
		expect(
			isReleaseArchiveAvailable({ ...base, availability: "deleting" }),
		).toBe(false);
		expect(
			isReleaseArchiveAvailable({
				...base,
				availability: "cleaned",
				cleanedAt: "2026-08-29T00:00:00.000Z",
				cleanupReason: "retention_policy",
			}),
		).toBe(false);
	});

	it("cleaned archive 保留审计摘要但不保留存储 key", () => {
		const cleaned: ReleaseArchiveInfo = {
			availability: "cleaned",
			sha256: "a".repeat(64),
			size: 1,
			fileName: "x.zip",
			storageSummary: { provider: "alibaba", mode: "direct" },
			cleanedAt: "2026-08-29T00:00:00.000Z",
			cleanupReason: "retention_policy",
		};
		expect(cleaned.storageSummary?.provider).toBe("alibaba");
		expect("storage" in cleaned).toBe(false);
	});
});

describe("Release 上传会话 parser", () => {
	it("严格解析创建会话输入", () => {
		expect(
			parseReleaseUploadCreateInput({
				version: "0.2.1",
				platform: "win-x64",
				sha256: "a".repeat(64),
				size: 123,
			}),
		).toEqual({
			version: "0.2.1",
			platform: "win-x64",
			sha256: "a".repeat(64),
			size: 123,
		});
		expect(() =>
			parseReleaseUploadCreateInput({
				version: "0.2.1",
				platform: "win-x64",
				sha256: "a".repeat(64),
				size: 123,
				psk: "secret",
			}),
		).toThrow("必须且只能包含");
	});

	it("严格解析刷新分片和完成输入", () => {
		expect(parseReleaseUploadPartRefresh({ partNumbers: [1, 2] })).toEqual({
			partNumbers: [1, 2],
		});
		expect(() => parseReleaseUploadPartRefresh({ partNumbers: [1, 1] })).toThrow(
			"不重复",
		);
		expect(parseReleaseUploadComplete({ uploadedBytes: 123 })).toEqual({
			uploadedBytes: 123,
		});
		expect(() => parseReleaseUploadComplete({ uploadedBytes: 0 })).toThrow(
			"uploadedBytes",
		);
	});

	it("首个 full 会话可声明 expectedFromVersions，且严格校验 x.y.z 去重与上限", () => {
		const base = {
			version: "0.2.1",
			platform: "win-x64" as const,
			sha256: "a".repeat(64),
			size: 123,
		};
		expect(
			parseReleaseUploadCreateInput({
				...base,
				expectedFromVersions: ["0.22.1", "0.22.0"],
			}),
		).toEqual({ ...base, expectedFromVersions: ["0.22.1", "0.22.0"] });
		expect(
			parseReleaseUploadCreateInput({ ...base, expectedFromVersions: [] }),
		).toEqual({ ...base, expectedFromVersions: [] });
		expect(() =>
			parseReleaseUploadCreateInput({
				...base,
				expectedFromVersions: "0.22.1",
			}),
		).toThrow("expectedFromVersions");
		expect(() =>
			parseReleaseUploadCreateInput({
				...base,
				expectedFromVersions: ["0.22"],
			}),
		).toThrow("expectedFromVersions");
		expect(() =>
			parseReleaseUploadCreateInput({
				...base,
				expectedFromVersions: ["0.22.1", "0.22.1"],
			}),
		).toThrow("expectedFromVersions");
		expect(() =>
			parseReleaseUploadCreateInput({
				...base,
				expectedFromVersions: ["1.0.0", "1.0.1", "1.0.2", "1.0.3"],
			}),
		).toThrow("expectedFromVersions");
	});

	it("解析并校验可选发版说明 notes", () => {
		const base = {
			version: "0.26.5",
			platform: "universal" as const,
			sha256: "a".repeat(64),
			size: 123,
		};
		expect(
			parseReleaseUploadCreateInput({
				...base,
				notes: "  修复某问题\n优化发版页  ",
			}),
		).toEqual({
			...base,
			notes: "修复某问题\n优化发版页",
		});
		expect(
			parseReleaseUploadCreateInput({ ...base, notes: "   " }),
		).toEqual(base);
		expect(() =>
			parseReleaseUploadCreateInput({ ...base, notes: 123 }),
		).toThrow("notes");
		expect(() =>
			parseReleaseUploadCreateInput({
				...base,
				notes: "a".repeat(update.RELEASE_NOTES_MAX_LENGTH + 1),
			}),
		).toThrow("notes");
	});
});

describe("Release 补更目标判定", () => {
	const archive = { sha256: "a".repeat(64), size: 1, fileName: "x.zip" };

	/** 构造最小可用的 release，仅覆盖判定所需字段。 */
	function release(
		overrides: Partial<ReleaseInfo> = {},
	): ReleaseInfo {
		return {
			version: "0.19.2",
			archives: {
				"win-x64": { ...archive },
				"linux-x64": { ...archive },
			},
			status: ReleaseStatus.DONE,
			createdAt: "2026-10-12T00:00:00.000Z",
			updatedAt: "2026-10-12T00:00:00.000Z",
			clientStates: {},
			...overrides,
		};
	}

	it("双平台构件齐备且已完成的 release 可作为补更目标", () => {
		expect(isCatchUpTarget(release())).toBe(true);
		expect(
			isCatchUpTarget(release({ status: ReleaseStatus.UPDATING_CLIENTS })),
		).toBe(true);
	});

	it("缺任一平台构件或状态不可用时不是补更目标", () => {
		expect(
			isCatchUpTarget(release({ archives: { "win-x64": { ...archive } } })),
		).toBe(false);
		expect(
			isCatchUpTarget(
				release({
					archives: {
						"win-x64": {
							...archive,
							availability: "cleaned",
							cleanedAt: "2026-08-29T00:00:00.000Z",
							cleanupReason: "retention_policy",
						},
						"linux-x64": { ...archive },
					},
				}),
			),
		).toBe(false);
		expect(isCatchUpTarget(release({ status: ReleaseStatus.FAILED }))).toBe(
			false,
		);
		expect(isCatchUpTarget(release({ status: ReleaseStatus.UPLOADED }))).toBe(
			false,
		);
	});

	it("构件齐备判定不受状态影响，补更目标判定才要求状态", () => {
		const uploaded = release({ status: ReleaseStatus.UPLOADED });
		expect(hasAllReleaseArchives(uploaded)).toBe(true);
		expect(isCatchUpTarget(uploaded)).toBe(false);
		expect(
			hasAllReleaseArchives(release({ archives: { "win-x64": { ...archive } } })),
		).toBe(false);
		expect(
			hasAllReleaseArchives(
				release({
					archives: {
						universal: {
							...archive,
							fileName: "vcpdeck-0.26.0-universal.zip",
							expectedFromVersions: ["0.25.0"],
							deltas: [],
						},
					},
				}),
			),
		).toBe(false);
		expect(
			hasAllReleaseArchives(
				release({
					archives: {
						universal: {
							...archive,
							fileName: "vcpdeck-0.26.0-universal.zip",
							expectedFromVersions: ["0.25.0"],
							deltas: [
								{
									fromVersion: "0.25.0",
									sha256: "b".repeat(64),
									size: 512,
									fileName: "vcpdeck-0.26.0-universal-delta-0.25.0.zip",
								},
							],
						},
					},
				}),
			),
		).toBe(true);
	});

	it("选出最近一条补更目标，无候选时为 null", () => {
		const older = release({
			version: "0.19.1",
			createdAt: "2026-10-12T00:00:00.000Z",
		});
		const newer = release({
			version: "0.19.2",
			createdAt: "2026-10-13T00:00:00.000Z",
		});
		const serverOnly = release({
			version: "0.19.3",
			scope: "server-only",
			createdAt: "2026-10-14T00:00:00.000Z",
		});
		expect(isCatchUpTarget(serverOnly)).toBe(false);
		expect(selectLatestCatchUpTarget([older, newer, serverOnly])?.version).toBe(
			"0.19.2",
		);
		expect(selectLatestCatchUpTarget([newer, older])?.version).toBe("0.19.2");
		expect(selectLatestCatchUpTarget([serverOnly])).toBeNull();
		expect(selectLatestCatchUpTarget([])).toBeNull();
		expect(
			selectLatestCatchUpTarget([release({ status: ReleaseStatus.FAILED })]),
		).toBeNull();
	});

	it("parseReleaseScope 与 parseReleaseUploadCreateInput 严格校验 scope", () => {
		expect(update.parseReleaseScope(undefined)).toBeUndefined();
		expect(update.parseReleaseScope("all")).toBe("all");
		expect(update.parseReleaseScope("server-only")).toBe("server-only");
		expect(() => update.parseReleaseScope("client-only")).toThrow("scope");
		expect(
			update.parseReleaseUploadCreateInput({
				version: "0.28.0",
				platform: "universal",
				sha256: "a".repeat(64),
				size: 100,
				scope: "server-only",
			}),
		).toMatchObject({ scope: "server-only" });
		expect(() =>
			update.parseReleaseUploadCreateInput({
				version: "0.28.0",
				platform: "universal",
				sha256: "a".repeat(64),
				size: 100,
				scope: "invalid",
			}),
		).toThrow("scope");
	});
});

// ── 内容寻址发布构件契约（ADR-0063，控制协议 v2）──

/** 命名空间访问：集中引用新增契约导出。 */
const releaseContract = update;

describe("Release 上传会话多产物 parser", () => {
	const base = {
		version: "0.22.2",
		platform: "win-x64",
		sha256: "a".repeat(64),
		size: 123,
	};

	it("接受 artifactKind / fromVersion 可选字段且保留既有四键输入", () => {
		expect(parseReleaseUploadCreateInput(base)).toEqual(base);
		expect(
			parseReleaseUploadCreateInput({
				...base,
				artifactKind: "delta",
				fromVersion: "0.22.1",
			}),
		).toEqual({ ...base, artifactKind: "delta", fromVersion: "0.22.1" });
		expect(
			parseReleaseUploadCreateInput({
				...base,
				artifactKind: "full",
				fromVersion: "",
			}),
		).toEqual({ ...base, artifactKind: "full", fromVersion: "" });
	});

	it("拒绝非法 artifactKind、fromVersion 与未知键", () => {
		expect(() =>
			parseReleaseUploadCreateInput({ ...base, artifactKind: "other" }),
		).toThrow("artifactKind");
		expect(() =>
			parseReleaseUploadCreateInput({ ...base, fromVersion: "latest" }),
		).toThrow("fromVersion");
		expect(() =>
			parseReleaseUploadCreateInput({ ...base, fromVersion: "0.22" }),
		).toThrow("fromVersion");
		expect(() =>
			parseReleaseUploadCreateInput({ ...base, unexpected: 1 }),
		).toThrow("必须且只能包含");
	});
});

describe("Release 清单文件条目与安全路径", () => {
	const parseFileEntry = (value: unknown): unknown =>
		(releaseContract.parseReleaseFileEntry as (v: unknown) => unknown)(value);
	const isSafePath = (value: string): boolean =>
		(releaseContract.isSafeReleaseFilePath as (v: string) => boolean)(value);

	const valid = {
		path: "server/dist/main.js",
		sha256: "a".repeat(64),
		size: 10,
		mode: 493,
	};

	it("严格解析文件条目并拒绝越界字段", () => {
		expect(parseFileEntry(valid)).toEqual(valid);
		expect(() => parseFileEntry({ ...valid, path: "../x" })).toThrow("path");
		expect(() => parseFileEntry({ ...valid, sha256: "ABC" })).toThrow("sha256");
		expect(() => parseFileEntry({ ...valid, size: -1 })).toThrow("size");
		expect(() => parseFileEntry({ ...valid, mode: 1.5 })).toThrow("mode");
		expect(() => parseFileEntry({ ...valid, extra: 1 })).toThrow(
			"必须且只能包含",
		);
	});

	it("isSafeReleaseFilePath 只接受相对 POSIX 路径", () => {
		expect(isSafePath("server/dist/main.js")).toBe(true);
		expect(isSafePath("../x")).toBe(false);
		expect(isSafePath("a/../b")).toBe(false);
		expect(isSafePath("/abs")).toBe(false);
		expect(isSafePath("C:\\x")).toBe(false);
		expect(isSafePath("C:/x")).toBe(false);
		expect(isSafePath("a\0b")).toBe(false);
		expect(isSafePath("")).toBe(false);
		expect(isSafePath("a/./b")).toBe(false);
		expect(isSafePath("a//b")).toBe(false);
		expect(isSafePath("a\\b")).toBe(false);
	});
});

describe("清单规范化与 delta 清单解析", () => {
	const canonical = (value: Record<string, unknown>): string =>
		(
			releaseContract.canonicalReleaseManifestJson as (
				v: Record<string, unknown>,
			) => string
		)(value);
	const parseDelta = (value: unknown): unknown =>
		(releaseContract.parseReleaseDeltaManifest as (v: unknown) => unknown)(
			value,
		);

	const manifest = {
		version: "0.22.2",
		protocolVersion: 2,
		kind: "delta",
		fromVersion: "0.22.1",
		files: [
			{
				path: "server/dist/main.js",
				sha256: "a".repeat(64),
				size: 1,
				mode: 493,
			},
		],
	};

	it("规范化字节与对象键序无关且键序固定", () => {
		const reordered = {
			files: manifest.files,
			fromVersion: manifest.fromVersion,
			kind: manifest.kind,
			protocolVersion: manifest.protocolVersion,
			version: manifest.version,
		};
		expect(canonical(manifest)).toBe(canonical(reordered));
		expect(canonical(manifest)).toBe(
			`{"version":"0.22.2","protocolVersion":2,"kind":"delta","fromVersion":"0.22.1","files":[{"path":"server/dist/main.js","sha256":"${"a".repeat(64)}","size":1,"mode":493}]}`,
		);
	});

	it("parseReleaseDeltaManifest 严格解析并拒绝篡改", () => {
		expect(parseDelta(manifest)).toEqual(manifest);
		expect(() => parseDelta({ ...manifest, kind: "full" })).toThrow("kind");
		expect(() => parseDelta({ ...manifest, protocolVersion: 1 })).toThrow(
			"protocolVersion",
		);
		expect(() =>
			parseDelta({
				...manifest,
				files: [{ ...manifest.files[0], path: "../x" }],
			}),
		).toThrow("path");
		expect(() => parseDelta({ ...manifest, extra: 1 })).toThrow(
			"必须且只能包含",
		);
	});
});

describe("控制协议常量与稳定错误码", () => {
	it("CONTROL_PROTOCOL_VERSION 为 2 且全部错误码自映射", () => {
		expect(releaseContract.CONTROL_PROTOCOL_VERSION).toBe(2);
		const codes = releaseContract.ReleaseArtifactErrorCode as Record<
			string,
			string
		>;
		expect(Object.keys(codes)).toHaveLength(11);
		for (const key of [
			"LAUNCHER_UPGRADE_REQUIRED",
			"MANIFEST_SIGNATURE_INVALID",
			"MANIFEST_PATH_UNSAFE",
			"FILE_HASH_MISMATCH",
			"DELTA_BASELINE_UNAVAILABLE",
			"ASSEMBLE_FAILED",
			"RELEASE_ARTIFACTS_INCOMPLETE",
			"DEPS_INSTALL_FAILED",
			"DOWNLOAD_FAILED",
			"SHA256_MISMATCH",
			"EXTRACT_FAILED",
		]) {
			expect(codes[key]).toBe(key);
		}
	});
});

describe("齐备判据覆盖声明的 delta 基线（ADR-0063:28 / ADR-0051 连带）", () => {
	const archive = { sha256: "a".repeat(64), size: 1, fileName: "x.zip" };
	const delta = {
		fromVersion: "0.22.1",
		sha256: "b".repeat(64),
		size: 2,
		fileName: "d.zip",
	};

	function release(overrides: Partial<ReleaseInfo> = {}): ReleaseInfo {
		return {
			version: "0.22.2",
			archives: {
				"win-x64": { ...archive },
				"linux-x64": { ...archive },
			},
			status: ReleaseStatus.DONE,
			createdAt: "2026-11-11T00:00:00.000Z",
			updatedAt: "2026-11-11T00:00:00.000Z",
			clientStates: {},
			...overrides,
		};
	}

	const declared = (extra: Record<string, unknown>): ReleaseArchiveInfo =>
		({
			...archive,
			expectedFromVersions: ["0.22.1"],
			...extra,
		}) as ReleaseArchiveInfo;

	it("声明了 delta 基线但缺 deltas 时判为不齐备，并连带 isCatchUpTarget", () => {
		const r = release({
			archives: { "win-x64": declared({}), "linux-x64": declared({}) },
		});
		expect(hasAllReleaseArchives(r)).toBe(false);
		expect(isCatchUpTarget(r)).toBe(false);
	});

	it("deltas 覆盖 expectedFromVersions 后判为齐备", () => {
		const r = release({
			archives: {
				"win-x64": declared({ deltas: [delta] }),
				"linux-x64": declared({ deltas: [delta] }),
			},
		});
		expect(hasAllReleaseArchives(r)).toBe(true);
		expect(isCatchUpTarget(r)).toBe(true);
	});

	it("存量 Release 缺 expectedFromVersions 时双平台齐备即通过", () => {
		expect(hasAllReleaseArchives(release())).toBe(true);
	});
});

describe("可选 musl 构件与旧双平台齐备规则（ADR-0065）", () => {
	const archive = { sha256: "a".repeat(64), size: 1, fileName: "x.zip" };
	const makeRelease = (archives: ReleaseInfo["archives"]): ReleaseInfo => ({
		version: "0.24.0",
		archives,
		status: ReleaseStatus.DONE,
		createdAt: "2026-11-14T00:00:00.000Z",
		updatedAt: "2026-11-14T00:00:00.000Z",
		clientStates: {},
	});

	it("上传会话 parser 接受 musl 平台，仍拒绝拼错值", () => {
		expect(
			parseReleaseUploadCreateInput({
				version: "0.24.0",
				platform: "linux-x64-musl",
				sha256: "a".repeat(64),
				size: 1,
			}).platform,
		).toBe("linux-x64-musl");
		expect(() =>
			parseReleaseUploadCreateInput({
				version: "0.24.0",
				platform: "linux-arm64-musl",
				sha256: "a".repeat(64),
				size: 1,
			}),
		).toThrow();
	});

	it("musl 是可选附加：缺 musl 仍齐备，只有 musl 不齐备", () => {
		expect(
			hasAllReleaseArchives(
				makeRelease({ "win-x64": { ...archive }, "linux-x64": { ...archive } }),
			),
		).toBe(true);
		expect(
			hasAllReleaseArchives(
				makeRelease({
					"win-x64": { ...archive },
					"linux-x64": { ...archive },
					"linux-x64-musl": { ...archive },
				}),
			),
		).toBe(true);
		expect(
			hasAllReleaseArchives(makeRelease({ "linux-x64-musl": { ...archive } })),
		).toBe(false);
	});

	it("musl 上传会话拒绝增量与基线列表，只接受全量", () => {
		const base = {
			version: "0.24.0",
			platform: "linux-x64-musl" as const,
			sha256: "a".repeat(64),
			size: 1,
		};
		expect(() =>
			parseReleaseUploadCreateInput({ ...base, artifactKind: "delta" }),
		).toThrow(/只接受完整构件/);
		expect(() =>
			parseReleaseUploadCreateInput({ ...base, fromVersion: "0.23.0" }),
		).toThrow(/只接受完整构件/);
		expect(() =>
			parseReleaseUploadCreateInput({
				...base,
				expectedFromVersions: ["0.23.0"],
			}),
		).toThrow(/只接受完整构件/);
		expect(
			parseReleaseUploadCreateInput({ ...base, artifactKind: "full" })
				.artifactKind,
		).toBe("full");
	});
});

describe("目标机依赖描述与 Launcher 特性解析（ADR-0067）", () => {
	it("parseReleaseArtifactDeps 严格校验三种依赖模式", () => {
		expect(update.parseReleaseArtifactDeps({ mode: "bundled" })).toEqual({
			mode: "bundled",
		});
		expect(
			update.parseReleaseArtifactDeps({
				mode: "vendored",
				dir: "native/win-x64/node_modules",
			}),
		).toEqual({
			mode: "vendored",
			dir: "native/win-x64/node_modules",
		});
		expect(
			update.parseReleaseArtifactDeps({
				mode: "npm",
				packageJson: "package.json",
				lockfile: "package-lock.json",
				hash: "a".repeat(64),
				verifyEntries: ["prisma/build/index.js"],
			}),
		).toEqual({
			mode: "npm",
			packageJson: "package.json",
			lockfile: "package-lock.json",
			hash: "a".repeat(64),
			verifyEntries: ["prisma/build/index.js"],
		});
		expect(() =>
			update.parseReleaseArtifactDeps({ mode: "bundled", extra: 1 }),
		).toThrow();
		expect(() =>
			update.parseReleaseArtifactDeps({ mode: "vendored", dir: "../bad" }),
		).toThrow();
		expect(() =>
			update.parseReleaseArtifactDeps({
				mode: "npm",
				packageJson: "package.json",
				lockfile: "package-lock.json",
				hash: "bad",
				verifyEntries: ["a"],
			}),
		).toThrow();
		expect(() =>
			update.parseReleaseArtifactDeps({
				mode: "npm",
				packageJson: "package.json",
				lockfile: "package-lock.json",
				hash: "a".repeat(64),
				verifyEntries: [],
			}),
		).toThrow();
	});

	it("canonicalReleaseManifestJson 在无 layout 时保持既有字节，含 layout 时稳定参与规范化", () => {
		const legacy = {
			version: "0.24.1",
			artifacts: { server: { dir: "server", entry: "dist/main.js" } },
			sha256: "",
		};
		const universal = { ...legacy, layout: "universal" };
		expect(canonicalReleaseManifestJson(legacy)).not.toContain("layout");
		expect(canonicalReleaseManifestJson(universal)).toContain(
			'"layout":"universal"',
		);
	});

	it("parseLauncherFeatures 白名单去重并拒绝未知特性", () => {
		expect(
			update.parseLauncherFeatures([
				"universal-layout",
				"deps-cache",
				"universal-layout",
			]),
		).toEqual(["universal-layout", "deps-cache"]);
		expect(() => update.parseLauncherFeatures("universal-layout")).toThrow();
		expect(() => update.parseLauncherFeatures(["unknown-feature"])).toThrow();
		expect(ReleaseArtifactErrorCode.DEPS_INSTALL_FAILED).toBe(
			"DEPS_INSTALL_FAILED",
		);
	});
});

describe("远程签名与构建资产契约（ADR-0071）", () => {
	const validUniversal = {
		version: "0.30.0",
		layout: "universal",
		nodeVersion: ">=24",
		launcherMinVersion: "0.25.0",
		sha256: "",
		launcher: { dir: "launcher", entry: "dist/main.js" },
		artifacts: {
			server: {
				dir: "server",
				entry: "dist/main.js",
				preStart: "node node_modules/prisma/build/index.js db push",
				deps: { mode: "bundled" },
			},
			client: {
				dir: "client",
				entry: "dist/index.js",
				deps: { mode: "vendored", dir: "native/{platform}/node_modules" },
			},
		},
		protocolVersion: 2,
		files: [
			{
				path: "server/dist/main.js",
				sha256: "a".repeat(64),
				size: 128,
				mode: 0o644,
			},
		],
	};

	const validMeta = {
		schema: 1,
		platform: "linux-x64-musl",
		role: "client",
		runtime: { version: "24.22.3", sha256: "b".repeat(64) },
		node: { version: "24.22.3", abi: "137" },
		compiler: "g++ (Alpine 14.2.0) 14.2.0",
		source: "node-pty@1.2.0-beta.15",
		ptySha256: "c".repeat(64),
	};

	it("parseReleaseSignManifestInput 接受合法 universal 与 delta 清单并拒绝未知字段或越界路径", () => {
		expect(
			update.parseReleaseSignManifestInput({ manifest: validUniversal }).manifest
				.version,
		).toBe("0.30.0");
		expect(
			update.parseReleaseSignManifestInput({
				manifest: {
					version: "0.30.0",
					protocolVersion: 2,
					kind: "delta",
					fromVersion: "0.29.0",
					files: validUniversal.files,
				},
			}).manifest.kind,
		).toBe("delta");

		expect(() =>
			update.parseReleaseSignManifestInput({
				manifest: validUniversal,
				extra: true,
			}),
		).toThrow();
		expect(() =>
			update.parseReleaseSignManifestInput({
				manifest: { ...validUniversal, extraKey: 1 },
			}),
		).toThrow("未知字段");
		expect(() =>
			update.parseReleaseSignManifestInput({
				manifest: { ...validUniversal, protocolVersion: 1 },
			}),
		).toThrow("protocolVersion");
		expect(() =>
			update.parseReleaseSignManifestInput({
				manifest: {
					...validUniversal,
					files: [{ ...validUniversal.files[0], path: "../evil" }],
				},
			}),
		).toThrow("path");
		expect(() =>
			update.parseReleaseSignManifestInput({
				manifest: {
					version: "0.30.0",
					protocolVersion: 2,
					kind: "delta",
					files: validUniversal.files,
				},
			}),
		).toThrow("fromVersion");
	});

	it("parseMuslPtyBuildMeta 与 parseReleaseBaselineVariant 严格校验字段", () => {
		expect(update.parseMuslPtyBuildMeta(validMeta)).toEqual(validMeta);
		expect(() =>
			update.parseMuslPtyBuildMeta({ ...validMeta, platform: "linux-x64" }),
		).toThrow("linux-x64-musl");
		expect(() =>
			update.parseMuslPtyBuildMeta({ ...validMeta, ptySha256: "bad" }),
		).toThrow("ptySha256");
		expect(() =>
			update.parseMuslPtyBuildMeta({ ...validMeta, extra: 1 }),
		).toThrow("必须且只能包含");

		expect(update.parseReleaseBaselineVariant("universal")).toBe("universal");
		expect(() => update.parseReleaseBaselineVariant("darwin-arm64")).toThrow(
			"variant",
		);
	});
});
