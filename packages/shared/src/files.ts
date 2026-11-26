/** 在线文本读写的硬字节上限（2 MiB）。 */
export const FILE_TEXT_MAX_BYTES = 2 * 1024 * 1024;

/** 大文件分段/尾查读取的单次硬上限（512 KiB）。 */
export const FILE_RANGE_MAX_BYTES = 512 * 1024;

/** 富媒体预览导出的文件大小硬上限（50 MiB）。 */
export const FILE_PREVIEW_MAX_BYTES = 50 * 1024 * 1024;

/** 路径字符串长度上限。 */
export const FILE_PATH_MAX_LENGTH = 4096;

/** Client 执行文件操作时的权限模式。 */
export type FileExecutionMode =
	| "sudo-helper"
	| "direct-root"
	| "windows-system"
	| "process";

/** Client 侧文件操作真实执行身份摘要。 */
export interface FileExecutionContext {
	elevated: boolean;
	mode: FileExecutionMode;
	runAs: string;
}

/** 跨平台常用文件快捷入口。 */
export interface FileShortcut {
	label: string;
	rootDir: string;
	path: string;
}

/** 扩展后的文件/目录条目元数据（全部新增字段向后兼容）。 */
export interface FileEntry {
	name: string;
	kind: "file" | "dir";
	size: number;
	mtime: string;
	mtimeMs?: number;
	isSymlink?: boolean;
	linkTarget?: string;
	brokenSymlink?: boolean;
	mode?: string;
	owner?: string;
	readonly?: boolean;
}

/** 分段/尾查读取请求载荷。 */
export interface FileReadRangePayload {
	rootDir: string;
	path: string;
	offset?: number;
	length?: number;
	fromEnd?: boolean;
}

/** 分段/尾查读取结果。 */
export interface FileReadRangeResult {
	content: string;
	offset: number;
	length: number;
	totalSize: number;
	hasMoreBefore: boolean;
	hasMoreAfter: boolean;
	mtimeMs: number;
	isBinary?: boolean;
	executionContext?: FileExecutionContext;
}

/** 文件导出用途。 */
export type FileExportPurpose = "download" | "preview";

const textEncoder = new TextEncoder();

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertAllowedKeys(
	obj: Record<string, unknown>,
	allowed: readonly string[],
	type: string,
): void {
	const set = new Set(allowed);
	for (const key of Object.keys(obj)) {
		if (!set.has(key)) {
			throw new Error(`${type} payload contains unknown field "${key}"`);
		}
	}
}

function requirePathString(value: unknown, field: string): string {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		value.length > FILE_PATH_MAX_LENGTH ||
		value.includes("\0")
	) {
		throw new Error(`${field} must be a valid non-empty path string`);
	}
	return value;
}

function requireBoolean(value: unknown, field: string): boolean {
	if (typeof value !== "boolean") {
		throw new Error(`${field} must be a boolean`);
	}
	return value;
}

function validateFileRefObject(value: unknown, field: string): Record<string, unknown> {
	if (!isPlainObject(value)) {
		throw new Error(`${field} must be an object`);
	}
	if (typeof value.id !== "string" || value.id.length === 0) {
		throw new Error(`${field}.id must be a non-empty string`);
	}
	if (typeof value.key !== "string") {
		throw new Error(`${field}.key must be a string`);
	}
	if (typeof value.url !== "string") {
		throw new Error(`${field}.url must be a string`);
	}
	if (value.method !== "GET" && value.method !== "PUT") {
		throw new Error(`${field}.method must be GET or PUT`);
	}
	if (typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt)) {
		throw new Error(`${field}.expiresAt must be a finite number`);
	}
	if (value.direct !== undefined && typeof value.direct !== "boolean") {
		throw new Error(`${field}.direct must be a boolean`);
	}
	return value;
}

/**
 * 严格校验并规范化文件类 Typed Job 载荷（Server 与 Client 双端共用）。
 *
 * - `stage = "request"`：校验外部调用方提交到 `POST /api/jobs` 的载荷；
 * - `stage = "dispatch"`：校验 Server 下发到 Client 的载荷（包含 `uploadRef`/`downloadRef` 等受控字段）。
 */
export function parseFileJobPayload(
	type: string,
	raw: unknown,
	stage: "request" | "dispatch" = "request",
): Record<string, unknown> {
	if (!isPlainObject(raw)) {
		throw new Error(`${type} payload must be an object`);
	}

	switch (type) {
		case "file.roots": {
			assertAllowedKeys(raw, [], type);
			return {};
		}
		case "file.list":
		case "file.stat":
		case "file.mkdir": {
			assertAllowedKeys(raw, ["rootDir", "path"], type);
			return {
				rootDir: requirePathString(raw.rootDir, "rootDir"),
				path: requirePathString(raw.path, "path"),
			};
		}
		case "file.readText": {
			assertAllowedKeys(raw, ["rootDir", "path", "maxBytes"], type);
			const normalized: Record<string, unknown> = {
				rootDir: requirePathString(raw.rootDir, "rootDir"),
				path: requirePathString(raw.path, "path"),
			};
			if (raw.maxBytes !== undefined) {
				if (
					typeof raw.maxBytes !== "number" ||
					!Number.isInteger(raw.maxBytes) ||
					raw.maxBytes < 1 ||
					raw.maxBytes > FILE_TEXT_MAX_BYTES
				) {
					throw new Error(
						`maxBytes must be an integer between 1 and ${FILE_TEXT_MAX_BYTES}`,
					);
				}
				normalized.maxBytes = raw.maxBytes;
			}
			return normalized;
		}
		case "file.readRange": {
			assertAllowedKeys(
				raw,
				["rootDir", "path", "offset", "length", "fromEnd"],
				type,
			);
			const normalized: Record<string, unknown> = {
				rootDir: requirePathString(raw.rootDir, "rootDir"),
				path: requirePathString(raw.path, "path"),
			};
			if (raw.offset !== undefined) {
				if (
					typeof raw.offset !== "number" ||
					!Number.isInteger(raw.offset) ||
					raw.offset < 0
				) {
					throw new Error("offset must be a non-negative integer");
				}
				normalized.offset = raw.offset;
			}
			if (raw.length !== undefined) {
				if (
					typeof raw.length !== "number" ||
					!Number.isInteger(raw.length) ||
					raw.length < 1 ||
					raw.length > FILE_RANGE_MAX_BYTES
				) {
					throw new Error(
						`length must be an integer between 1 and ${FILE_RANGE_MAX_BYTES}`,
					);
				}
				normalized.length = raw.length;
			}
			if (raw.fromEnd !== undefined) {
				normalized.fromEnd = requireBoolean(raw.fromEnd, "fromEnd");
			}
			return normalized;
		}
		case "file.writeText": {
			assertAllowedKeys(
				raw,
				[
					"rootDir",
					"path",
					"content",
					"expectedMtimeMs",
					"force",
					"createOnly",
				],
				type,
			);
			if (typeof raw.content !== "string") {
				throw new Error("content must be a string");
			}
			const byteLength = textEncoder.encode(raw.content).byteLength;
			if (byteLength > FILE_TEXT_MAX_BYTES) {
				throw new Error(
					`content exceeds maximum allowed size (${FILE_TEXT_MAX_BYTES} bytes)`,
				);
			}
			const normalized: Record<string, unknown> = {
				rootDir: requirePathString(raw.rootDir, "rootDir"),
				path: requirePathString(raw.path, "path"),
				content: raw.content,
			};
			if (raw.expectedMtimeMs !== undefined) {
				if (
					typeof raw.expectedMtimeMs !== "number" ||
					!Number.isFinite(raw.expectedMtimeMs) ||
					raw.expectedMtimeMs < 0
				) {
					throw new Error("expectedMtimeMs must be a non-negative number");
				}
				normalized.expectedMtimeMs = raw.expectedMtimeMs;
			}
			if (raw.force !== undefined) {
				normalized.force = requireBoolean(raw.force, "force");
			}
			if (raw.createOnly !== undefined) {
				normalized.createOnly = requireBoolean(raw.createOnly, "createOnly");
			}
			return normalized;
		}
		case "file.delete": {
			assertAllowedKeys(raw, ["rootDir", "path", "recursive"], type);
			const normalized: Record<string, unknown> = {
				rootDir: requirePathString(raw.rootDir, "rootDir"),
				path: requirePathString(raw.path, "path"),
			};
			if (raw.recursive !== undefined) {
				normalized.recursive = requireBoolean(raw.recursive, "recursive");
			}
			return normalized;
		}
		case "file.move": {
			assertAllowedKeys(
				raw,
				["rootDir", "source", "destination", "overwrite"],
				type,
			);
			const normalized: Record<string, unknown> = {
				rootDir: requirePathString(raw.rootDir, "rootDir"),
				source: requirePathString(raw.source, "source"),
				destination: requirePathString(raw.destination, "destination"),
			};
			if (raw.overwrite !== undefined) {
				normalized.overwrite = requireBoolean(raw.overwrite, "overwrite");
			}
			return normalized;
		}
		case "file.export": {
			const allowed =
				stage === "dispatch"
					? ["rootDir", "path", "purpose", "uploadRef"]
					: ["rootDir", "path", "purpose"];
			assertAllowedKeys(raw, allowed, type);
			const normalized: Record<string, unknown> = {
				rootDir: requirePathString(raw.rootDir, "rootDir"),
				path: requirePathString(raw.path, "path"),
			};
			if (raw.purpose !== undefined) {
				if (raw.purpose !== "download" && raw.purpose !== "preview") {
					throw new Error("purpose must be download or preview");
				}
				normalized.purpose = raw.purpose;
			}
			if (stage === "dispatch") {
				normalized.uploadRef = validateFileRefObject(raw.uploadRef, "uploadRef");
			}
			return normalized;
		}
		case "file.import": {
			const allowed =
				stage === "dispatch"
					? [
							"rootDir",
							"targetPath",
							"fileId",
							"overwrite",
							"downloadRef",
							"size",
							"storageKind",
						]
					: ["rootDir", "targetPath", "fileId", "overwrite"];
			assertAllowedKeys(raw, allowed, type);
			const normalized: Record<string, unknown> = {
				rootDir: requirePathString(raw.rootDir, "rootDir"),
				targetPath: requirePathString(raw.targetPath, "targetPath"),
			};
			if (stage === "request") {
				normalized.fileId = requirePathString(raw.fileId, "fileId");
			} else if (raw.fileId !== undefined) {
				normalized.fileId = requirePathString(raw.fileId, "fileId");
			}
			if (raw.overwrite !== undefined) {
				normalized.overwrite = requireBoolean(raw.overwrite, "overwrite");
			}
			if (stage === "dispatch") {
				normalized.downloadRef = validateFileRefObject(
					raw.downloadRef,
					"downloadRef",
				);
				if (
					typeof raw.size !== "number" ||
					!Number.isInteger(raw.size) ||
					raw.size < 0
				) {
					throw new Error("size must be a non-negative integer");
				}
				normalized.size = raw.size;
				if (raw.storageKind !== undefined) {
					if (typeof raw.storageKind !== "string") {
						throw new Error("storageKind must be a string");
					}
					normalized.storageKind = raw.storageKind;
				}
			}
			return normalized;
		}
		default:
			throw new Error(`Unknown file job type: ${type}`);
	}
}
