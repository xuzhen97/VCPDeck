/**
 * 存储资源管理内建 MCP 工具（仅管理当前激活后端）。
 *
 * 将空间总览、资源检索、内联内容上传归档、元数据更新、删除（含防误删保护）
 * 与 GC 对账巡检暴露至 `builtin://vcpdeck`。
 */
import { Readable } from "node:stream";
import {
	MCP_ERROR_CODES,
	STORAGE_MEDIA_CATEGORIES,
	STORAGE_RESOURCE_ERROR_CODES,
	STORAGE_RESOURCE_LIMITS,
	StorageResourceProtocolError,
	parseStorageGcPreviewOptions,
	parseStorageGcRunRequest,
	parseStorageResourceListQuery,
	parseUpdateStorageResourceRequest,
} from "@vcpdeck/shared";
import { mcpServiceError } from "./mcp-crypto.js";
import {
	asOptionalInt,
	asOptionalString,
	asRequiredString,
	requireService,
	type BuiltinOpsContext,
	type BuiltinToolSpec,
} from "./mcp-builtin-types.js";

function mapStorageResourceError(error: unknown): never {
	if (error instanceof StorageResourceProtocolError) {
		throw mcpServiceError(
			MCP_ERROR_CODES.INVALID_TOOL_ARGS,
			`[${error.code}] ${error.message}`,
			400,
		);
	}
	const failure = error as {
		code?: string;
		message?: string;
		statusCode?: number;
	};
	if (failure.code && failure.statusCode) {
		throw mcpServiceError(
			failure.code,
			failure.message ?? "Storage resource operation failed",
			failure.statusCode,
		);
	}
	throw error;
}

function toPublicShareUrl(sharePath: string): string | null {
	const resolvedBase = asOptionalString(process.env.VCPDECK_PUBLIC_URL);
	if (!resolvedBase) return null;
	try {
		return new URL(sharePath, resolvedBase).toString();
	} catch {
		return null;
	}
}

export function buildStorageBuiltinSpecs(
	ctx: BuiltinOpsContext,
): BuiltinToolSpec[] {
	return [
		{
			rawName: "storage_stats",
			riskLevel: "read",
			description:
				"查看当前激活存储后端的空间总览（含普通文件与 Release 归档占用、按命名空间/用途/媒体分类分布及非当前后端历史记录提示）。",
			inputSchema: { type: "object", properties: {} },
			handler: async () => {
				const resources = requireService(
					ctx.storageResources,
					"StorageResourceService",
				);
				return resources.getStats();
			},
		},
		{
			rawName: "storage_list_files",
			riskLevel: "read",
			description:
				"分页检索当前激活存储后端的文件资源列表（支持关键词、namespace、purpose、tag、媒体分类、状态与 pinned 筛选）。",
			inputSchema: {
				type: "object",
				properties: {
					q: { type: "string", description: "文件名或备注关键字" },
					namespace: { type: "string", description: "命名空间过滤" },
					purpose: { type: "string", description: "用途过滤（manual/job/agent 等）" },
					tag: { type: "string", description: "标签精确过滤" },
					category: {
						type: "string",
						enum: [...STORAGE_MEDIA_CATEGORIES],
						description: "媒体分类过滤",
					},
					status: {
						type: "string",
						enum: ["pending", "completed", "failed"],
						description: "文件状态过滤",
					},
					pinned: { type: "boolean", description: "仅看锁定或未锁定资源" },
					expired: { type: "boolean", description: "仅看已过期或未过期资源" },
					sortBy: {
						type: "string",
						enum: ["createdAt", "size", "filename"],
						description: "排序字段（默认 createdAt）",
					},
					sortOrder: {
						type: "string",
						enum: ["asc", "desc"],
						description: "排序方向（默认 desc）",
					},
					page: { type: "integer", description: "页码（默认 1）" },
					pageSize: { type: "integer", description: "每页条数（1–100，默认 20）" },
				},
			},
			handler: async (args) => {
				const resources = requireService(
					ctx.storageResources,
					"StorageResourceService",
				);
				try {
					const query = parseStorageResourceListQuery({
						...(args.q !== undefined ? { q: args.q } : {}),
						...(args.namespace !== undefined ? { namespace: args.namespace } : {}),
						...(args.purpose !== undefined ? { purpose: args.purpose } : {}),
						...(args.tag !== undefined ? { tag: args.tag } : {}),
						...(args.category !== undefined ? { category: args.category } : {}),
						...(args.status !== undefined ? { status: args.status } : {}),
						...(args.pinned !== undefined ? { pinned: args.pinned } : {}),
						...(args.expired !== undefined ? { expired: args.expired } : {}),
						...(args.sortBy !== undefined ? { sortBy: args.sortBy } : {}),
						...(args.sortOrder !== undefined ? { sortOrder: args.sortOrder } : {}),
						...(args.page !== undefined ? { page: args.page } : {}),
						...(args.pageSize !== undefined ? { pageSize: args.pageSize } : {}),
					});
					return await resources.listFiles(query);
				} catch (error) {
					mapStorageResourceError(error);
				}
			},
		},
		{
			rawName: "storage_upload_content",
			riskLevel: "write",
			description:
				"将文本或 Base64 内容（上限 10 MB）上传归档到当前激活存储后端，可选附带命名空间、标签、备注、TTL 与公开分享链接。",
			inputSchema: {
				type: "object",
				required: ["filename", "content"],
				properties: {
					filename: { type: "string", description: "保存文件名（含扩展名）" },
					content: { type: "string", description: "文件内容（UTF-8 文本或 Base64）" },
					encoding: {
						type: "string",
						enum: ["utf8", "base64"],
						description: "内容编码（默认 utf8）",
					},
					mimeType: { type: "string", description: "可选 MIME 类型" },
					namespace: { type: "string", description: "逻辑命名空间（默认 default）" },
					purpose: { type: "string", description: "用途标记（默认 agent）" },
					tags: {
						type: "array",
						items: { type: "string" },
						description: "可选标签列表",
					},
					note: { type: "string", description: "可选备注" },
					pinned: { type: "boolean", description: "是否开启保护锁（防误删/GC）" },
					ttlSeconds: { type: "integer", description: "可选过期秒数（不传则长期保留）" },
					createShare: {
						type: "boolean",
						description: "上传完成后是否同时创建公开分享链接",
					},
				},
			},
			handler: async (args, actor) => {
				const resources = requireService(
					ctx.storageResources,
					"StorageResourceService",
				);
				const filename = asRequiredString(args.filename, "filename");
				if (typeof args.content !== "string") {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_TOOL_ARGS,
						"content 必须是字符串",
						400,
					);
				}
				const encoding = asOptionalString(args.encoding) ?? "utf8";
				if (encoding !== "utf8" && encoding !== "base64") {
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_TOOL_ARGS,
						"encoding 必须是 utf8 或 base64",
						400,
					);
				}
				const buffer = Buffer.from(args.content, encoding);
				if (buffer.byteLength > STORAGE_RESOURCE_LIMITS.maxMcpInlineBytes) {
					throw mcpServiceError(
						STORAGE_RESOURCE_ERROR_CODES.UPLOAD_TOO_LARGE,
						`内联上传超过上限（${STORAGE_RESOURCE_LIMITS.maxMcpInlineBytes} 字节）`,
						413,
					);
				}
				const tags = Array.isArray(args.tags)
					? args.tags.filter((t): t is string => typeof t === "string")
					: undefined;
				const ttlSeconds =
					typeof args.ttlSeconds === "number" && Number.isInteger(args.ttlSeconds) && args.ttlSeconds > 0
						? args.ttlSeconds
						: undefined;

				try {
					const uploaded = await resources.uploadFile(Readable.from([buffer]), {
						filename,
						mimeType: asOptionalString(args.mimeType),
						namespace: asOptionalString(args.namespace),
						purpose: asOptionalString(args.purpose) ?? "agent",
						tags,
						note: typeof args.note === "string" ? args.note : undefined,
						pinned: args.pinned === true,
						ttlSeconds,
					});

					let share: Record<string, unknown> | null = null;
					if (args.createShare === true && ctx.storageShares) {
						const createdShare = await ctx.storageShares.create(
							{ fileId: uploaded.item.id },
							actor,
						);
						share = {
							id: createdShare.id,
							sharePath: createdShare.sharePath,
							shareUrl: toPublicShareUrl(createdShare.sharePath),
						};
					}

					return { ...uploaded, share };
				} catch (error) {
					mapStorageResourceError(error);
				}
			},
		},
		{
			rawName: "storage_update_file",
			riskLevel: "write",
			description:
				"更新存储资源的元数据（显示文件名、命名空间、标签、备注、pinned 保护锁或过期时间）。",
			inputSchema: {
				type: "object",
				required: ["fileId"],
				properties: {
					fileId: { type: "string", description: "文件 ID" },
					filename: { type: "string", description: "新文件名" },
					namespace: { type: "string", description: "新命名空间" },
					tags: {
						type: "array",
						items: { type: "string" },
						description: "新标签数组（全量覆盖）",
					},
					note: { type: ["string", "null"], description: "新备注（null 清空）" },
					pinned: { type: "boolean", description: "保护锁开关" },
					expiresAt: {
						type: ["string", "null"],
						description: "ISO 过期时间（null 设为永久保留）",
					},
				},
			},
			handler: async (args) => {
				const resources = requireService(
					ctx.storageResources,
					"StorageResourceService",
				);
				const fileId = asRequiredString(args.fileId, "fileId");
				try {
					const patch = parseUpdateStorageResourceRequest({
						...(args.filename !== undefined ? { filename: args.filename } : {}),
						...(args.namespace !== undefined ? { namespace: args.namespace } : {}),
						...(args.tags !== undefined ? { tags: args.tags } : {}),
						...(args.note !== undefined ? { note: args.note } : {}),
						...(args.pinned !== undefined ? { pinned: args.pinned } : {}),
						...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
					});
					return await resources.updateFile(fileId, patch);
				} catch (error) {
					mapStorageResourceError(error);
				}
			},
		},
		{
			rawName: "storage_delete_file",
			riskLevel: "write",
			description:
				"删除指定存储资源（默认拦截 pinned 与存在有效公开分享的文件；传 force=true 可同时失效关联分享）。",
			inputSchema: {
				type: "object",
				required: ["fileId"],
				properties: {
					fileId: { type: "string", description: "文件 ID" },
					force: {
						type: "boolean",
						description: "是否强制同时失效关联的活跃公开分享（默认 false）",
					},
				},
			},
			handler: async (args) => {
				const resources = requireService(
					ctx.storageResources,
					"StorageResourceService",
				);
				const fileId = asRequiredString(args.fileId, "fileId");
				try {
					return await resources.deleteFile(fileId, {
						force: args.force === true,
					});
				} catch (error) {
					mapStorageResourceError(error);
				}
			},
		},
		{
			rawName: "storage_gc",
			riskLevel: "write",
			description:
				"存储垃圾回收与本地对账：mode=preview 扫描过期文件、超时 pending、DB 幽灵与本地磁盘孤儿；mode=run 按开关执行清理。",
			inputSchema: {
				type: "object",
				properties: {
					mode: {
						type: "string",
						enum: ["preview", "run"],
						description: "执行模式（默认 preview）",
					},
					stalePendingHours: {
						type: "integer",
						description: "认定 pending 僵尸记录的小时数（默认 24）",
					},
					includeLocalScan: {
						type: "boolean",
						description: "preview 模式下是否扫描本地目录差异（默认 true）",
					},
					cleanExpired: { type: "boolean", description: "run 模式：清理过期文件" },
					cleanStalePending: { type: "boolean", description: "run 模式：清理超时 pending" },
					cleanDbGhosts: { type: "boolean", description: "run 模式：清理 DB 幽灵（仅 local）" },
					cleanDiskOrphans: { type: "boolean", description: "run 模式：清理磁盘孤儿（仅 local）" },
					orphanKeys: {
						type: "array",
						items: { type: "string" },
						description: "可选：仅清理指定孤儿文件 key",
					},
				},
			},
			handler: async (args) => {
				const resources = requireService(
					ctx.storageResources,
					"StorageResourceService",
				);
				const mode = asOptionalString(args.mode) ?? "preview";
				try {
					if (mode === "preview") {
						const opts = parseStorageGcPreviewOptions({
							...(args.stalePendingHours !== undefined
								? { stalePendingHours: args.stalePendingHours }
								: {}),
							...(args.includeLocalScan !== undefined
								? { includeLocalScan: args.includeLocalScan }
								: {}),
						});
						return await resources.previewGc(opts);
					}
					if (mode === "run") {
						const req = parseStorageGcRunRequest({
							...(args.cleanExpired !== undefined ? { cleanExpired: args.cleanExpired } : {}),
							...(args.cleanStalePending !== undefined
								? { cleanStalePending: args.cleanStalePending }
								: {}),
							...(args.cleanDbGhosts !== undefined ? { cleanDbGhosts: args.cleanDbGhosts } : {}),
							...(args.cleanDiskOrphans !== undefined
								? { cleanDiskOrphans: args.cleanDiskOrphans }
								: {}),
							...(args.stalePendingHours !== undefined
								? { stalePendingHours: asOptionalInt(args.stalePendingHours, 24, 1, 720) }
								: {}),
							...(args.orphanKeys !== undefined ? { orphanKeys: args.orphanKeys } : {}),
						});
						return await resources.runGc(req);
					}
					throw mcpServiceError(
						MCP_ERROR_CODES.INVALID_TOOL_ARGS,
						"mode 必须是 preview 或 run",
						400,
					);
				} catch (error) {
					mapStorageResourceError(error);
				}
			},
		},
	];
}
