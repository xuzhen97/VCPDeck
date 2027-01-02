import {
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Inject,
	Param,
	Patch,
	Post,
	Query,
	Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
	StorageResourceProtocolError,
	parseBatchDeleteStorageResourcesRequest,
	parseBatchUpdateStorageResourcesRequest,
	parseStorageGcPreviewOptions,
	parseStorageGcRunRequest,
	parseStorageResourceListQuery,
	parseUpdateStorageResourceRequest,
} from "@vcpdeck/shared";
import { StorageResourceService } from "./storage-resource.service.js";

function toHttp(error: unknown): HttpException {
	if (error instanceof StorageResourceProtocolError) {
		return new HttpException(
			{ code: error.code, message: error.message },
			400,
		);
	}
	const failure = error as {
		code?: string;
		message?: string;
		statusCode?: number;
	};
	if (failure.statusCode) {
		return new HttpException(
			{ code: failure.code, message: failure.message },
			failure.statusCode,
		);
	}
	return new HttpException(
		{
			code: "STORAGE_RESOURCE_FAILED",
			message: "Storage resource operation failed",
		},
		500,
	);
}

function parseQueryTags(raw: string | string[] | undefined): string[] | undefined {
	if (raw === undefined) return undefined;
	const list = Array.isArray(raw) ? raw : [raw];
	const result: string[] = [];
	for (const item of list) {
		for (const part of item.split(",")) {
			const trimmed = part.trim();
			if (trimmed) result.push(trimmed);
		}
	}
	return result;
}

/** 存储资源管理 REST 控制器；默认受全局认证保护。 */
@Controller("api/storage")
export class StorageResourceController {
	constructor(
		@Inject(StorageResourceService)
		private readonly resources: StorageResourceService,
	) {}

	/** 查询当前激活后端存储空间总览（含 Release 归档）。 */
	@Get("stats")
	async getStats() {
		try {
			return await this.resources.getStats();
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 分页筛选存储资源列表。 */
	@Get("files")
	async listFiles(@Query() rawQuery: Record<string, unknown>) {
		try {
			const query = parseStorageResourceListQuery(rawQuery);
			return await this.resources.listFiles(query);
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 流式上传文件到当前激活存储后端。 */
	@Post("files/upload")
	async uploadFile(
		@Req() req: Request,
		@Query("filename") filename: string,
		@Query("namespace") namespace?: string,
		@Query("purpose") purpose?: string,
		@Query("tags") tags?: string | string[],
		@Query("note") note?: string,
		@Query("pinned") pinned?: string,
		@Query("ttlSeconds") ttlSeconds?: string,
		@Query("clientId") clientId?: string,
		@Query("mimeType") mimeType?: string,
	) {
		try {
			let parsedTtl: number | undefined;
			if (ttlSeconds !== undefined && ttlSeconds !== "") {
				const num = Number(ttlSeconds);
				if (!Number.isInteger(num) || num < 0) {
					throw new StorageResourceProtocolError(
						"ttlSeconds must be a non-negative integer",
					);
				}
				parsedTtl = num;
			}
			let parsedPinned = false;
			if (pinned !== undefined && pinned !== "") {
				if (pinned !== "true" && pinned !== "false") {
					throw new StorageResourceProtocolError(
						"pinned must be true or false",
					);
				}
				parsedPinned = pinned === "true";
			}
			const headerMime =
				typeof req.headers["x-file-mime-type"] === "string"
					? req.headers["x-file-mime-type"]
					: typeof req.headers["content-type"] === "string" &&
							!req.headers["content-type"].startsWith(
								"application/octet-stream",
							)
						? req.headers["content-type"].split(";")[0]?.trim()
						: undefined;

			return await this.resources.uploadFile(req, {
				filename,
				namespace,
				purpose,
				tags: parseQueryTags(tags),
				note,
				pinned: parsedPinned,
				ttlSeconds: parsedTtl,
				clientId: clientId || undefined,
				mimeType: mimeType || headerMime,
			});
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 批量更新资源元数据。 */
	@Post("files/batch-update")
	async batchUpdate(@Body() body: unknown) {
		try {
			const parsed = parseBatchUpdateStorageResourcesRequest(body);
			return await this.resources.batchUpdate(parsed);
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 批量删除资源。 */
	@Post("files/batch-delete")
	async batchDelete(@Body() body: unknown) {
		try {
			const parsed = parseBatchDeleteStorageResourcesRequest(body);
			return await this.resources.batchDelete(parsed.ids, {
				force: parsed.force,
			});
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 读取单个资源详情（含关联分享摘要）。 */
	@Get("files/:id")
	async getFile(@Param("id") id: string) {
		try {
			return await this.resources.getFile(id);
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 更新资源元数据（文件名、命名空间、标签、备注、保护锁、TTL）。 */
	@Patch("files/:id")
	async updateFile(@Param("id") id: string, @Body() body: unknown) {
		try {
			const patch = parseUpdateStorageResourceRequest(body);
			return await this.resources.updateFile(id, patch);
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 删除单个资源（支持 ?force=true 同时失效关联公开分享）。 */
	@Delete("files/:id")
	async deleteFile(@Param("id") id: string, @Query("force") force?: string) {
		try {
			return await this.resources.deleteFile(id, {
				force: force === "true",
			});
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 预览过期、超时 pending 与本地对账差异。 */
	@Get("gc/preview")
	async previewGc(@Query() rawQuery: Record<string, unknown>) {
		try {
			const options = parseStorageGcPreviewOptions(rawQuery);
			return await this.resources.previewGc(options);
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 执行 GC 清理与对账。 */
	@Post("gc/run")
	async runGc(@Body() body: unknown) {
		try {
			const request = parseStorageGcRunRequest(body);
			return await this.resources.runGc(request);
		} catch (error) {
			throw toHttp(error);
		}
	}

	/** 列出当前激活后端上的 Release 发版归档占用。 */
	@Get("releases")
	async listReleaseArchives() {
		try {
			return await this.resources.listReleaseArchives();
		} catch (error) {
			throw toHttp(error);
		}
	}
}
