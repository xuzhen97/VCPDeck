import {
	BadRequestException,
	Body,
	Controller,
	Get,
	Header,
	Headers,
	HttpCode,
	HttpException,
	Inject,
	InternalServerErrorException,
	Param,
	PayloadTooLargeException,
	Post,
	Put,
	Query,
	Req,
	Res,
} from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import type { Response } from "express";
import {
	type ActorContext,
	MUSL_PTY_MAX_BYTES,
	parseReleaseBaselineWriteInput,
	parseReleaseSignManifestInput,
	type ReleaseBaselineEntry,
	ReleaseSigningErrorCode,
	type ReleaseSigningKeyStatus,
	type ReleaseSignManifestResult,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import {
	ReleaseBuildAssetsError,
	ReleaseBuildAssetsService,
} from "./release-build-assets.service.js";

const ERROR_STATUS: Record<string, number> = {
	[ReleaseSigningErrorCode.KEY_UNAVAILABLE]: 503,
	[ReleaseSigningErrorCode.MANIFEST_INVALID]: 400,
	[ReleaseSigningErrorCode.BUILD_ASSET_NOT_FOUND]: 404,
	[ReleaseSigningErrorCode.BUILD_ASSET_INVALID]: 400,
	[ReleaseSigningErrorCode.BASELINE_INVALID]: 400,
};

function toHttpError(error: unknown): HttpException {
	if (error instanceof HttpException) return error;
	if (error instanceof ReleaseBuildAssetsError) {
		return new HttpException(
			{ code: error.code, message: error.message },
			ERROR_STATUS[error.code] ?? 500,
		);
	}
	return new InternalServerErrorException("发布签名与资产操作失败");
}

function parseInput<T>(fn: () => T): T {
	try {
		return fn();
	} catch (error) {
		throw new BadRequestException({
			code: ReleaseSigningErrorCode.MANIFEST_INVALID,
			message: error instanceof Error ? error.message : "请求参数非法",
		});
	}
}

async function readBoundedRequestBuffer(
	req: IncomingMessage,
	maxBytes: number,
): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.length;
		if (total > maxBytes) {
			throw new PayloadTooLargeException({
				code: ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				message: `请求体超过最大限制（${maxBytes} 字节）`,
			});
		}
		chunks.push(buf);
	}
	return Buffer.concat(chunks, total);
}

/** Server 托管发布签名控制面 API（受全局 AuthGuard 保护，私钥永不离开 Server）。 */
@Controller("api/releases/signing")
export class ReleaseSigningController {
	constructor(
		@Inject(ReleaseBuildAssetsService)
		private readonly assets: ReleaseBuildAssetsService,
	) {}

	@Get("status")
	@Header("Cache-Control", "no-store")
	async status(): Promise<ReleaseSigningKeyStatus> {
		try {
			return await this.assets.getSigningKeyStatus();
		} catch (error) {
			throw toHttpError(error);
		}
	}

	@Post("manifest")
	@HttpCode(200)
	@Header("Cache-Control", "no-store")
	async signManifest(
		@Body() raw: unknown,
		@Actor() actor?: ActorContext,
	): Promise<ReleaseSignManifestResult> {
		const { manifest } = parseInput(() => parseReleaseSignManifestInput(raw));
		try {
			return await this.assets.signManifest(manifest, actor);
		} catch (error) {
			throw toHttpError(error);
		}
	}
}

/** Server 托管的跨工作环境构建辅助资产 API（`musl-pty` 与 delta 基线清单）。 */
@Controller("api/releases/build-assets")
export class ReleaseBuildAssetsController {
	constructor(
		@Inject(ReleaseBuildAssetsService)
		private readonly assets: ReleaseBuildAssetsService,
	) {}

	@Get("baselines")
	@Header("Cache-Control", "no-store")
	async listBaselines(
		@Query("variant") variant?: string,
		@Query("limit") limit?: string,
	): Promise<{ baselines: ReleaseBaselineEntry[] }> {
		try {
			const parsedLimit =
				limit === undefined || limit.trim() === "" ? 3 : Number(limit);
			const baselines = await this.assets.listBaselines(
				variant ?? "universal",
				parsedLimit,
			);
			return { baselines };
		} catch (error) {
			throw toHttpError(error);
		}
	}

	@Put("baselines/:variant/:version")
	@Header("Cache-Control", "no-store")
	async saveBaseline(
		@Param("variant") variant: string,
		@Param("version") version: string,
		@Body() raw: unknown,
		@Actor() actor?: ActorContext,
	): Promise<ReleaseBaselineEntry> {
		const { manifest } = parseInput(() => parseReleaseBaselineWriteInput(raw));
		try {
			return await this.assets.saveBaseline(version, variant, manifest, actor);
		} catch (error) {
			throw toHttpError(error);
		}
	}

	@Get("musl-pty/meta")
	@Header("Cache-Control", "no-store")
	async getMuslPtyMeta() {
		try {
			return await this.assets.getMuslPtyMeta();
		} catch (error) {
			throw toHttpError(error);
		}
	}

	@Get("musl-pty/binary")
	async downloadMuslPtyBinary(@Res() res: Response): Promise<void> {
		try {
			const { meta, content } = await this.assets.readMuslPtyBinary();
			res.setHeader("Content-Type", "application/octet-stream");
			res.setHeader("Cache-Control", "no-store");
			res.setHeader("X-Content-Sha256", meta.ptySha256);
			res.setHeader("Content-Length", String(content.length));
			res.send(content);
		} catch (error) {
			throw toHttpError(error);
		}
	}

	@Put("musl-pty")
	@Header("Cache-Control", "no-store")
	async uploadMuslPty(
		@Req() req: IncomingMessage,
		@Headers("x-vcpdeck-musl-meta") metaHeader?: string,
		@Actor() actor?: ActorContext,
	) {
		if (!metaHeader || metaHeader.trim().length === 0) {
			throw new BadRequestException({
				code: ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				message: "缺少 X-Vcpdeck-Musl-Meta 请求头",
			});
		}
		let decodedMeta: unknown;
		try {
			const jsonText = Buffer.from(metaHeader.trim(), "base64").toString("utf8");
			decodedMeta = JSON.parse(jsonText) as unknown;
		} catch {
			throw new BadRequestException({
				code: ReleaseSigningErrorCode.BUILD_ASSET_INVALID,
				message: "X-Vcpdeck-Musl-Meta 必须为合法的 Base64 JSON",
			});
		}
		try {
			const ptyBytes = await readBoundedRequestBuffer(req, MUSL_PTY_MAX_BYTES);
			return await this.assets.saveMuslPty(decodedMeta, ptyBytes, actor);
		} catch (error) {
			throw toHttpError(error);
		}
	}
}
