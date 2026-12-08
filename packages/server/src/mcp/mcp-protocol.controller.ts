/**
 * MCP Streamable HTTP 协议控制器（`/api/mcp/:profile`，ADR-0068）。
 *
 * 复用全局 AuthGuard（Bearer Token / Cookie）；路由位于 `/api/*` 前缀下，
 * 自动避开 Frontend SPA fallback。
 */
import {
	Body,
	Controller,
	Delete,
	Get,
	Headers,
	HttpException,
	Inject,
	Post,
	Param,
	Req,
	Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
	LOCAL_CLIENT_HEADER,
	McpProtocolError,
	parseMcpJsonRpcRequest,
	type ActorContext,
	type McpJsonRpcRequest,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { McpGatewayService } from "./mcp-gateway.service.js";

function extractRpcId(body: unknown): string | number | null {
	if (typeof body !== "object" || body === null) return null;
	const id = (body as { id?: unknown }).id;
	return typeof id === "string" || typeof id === "number" ? id : null;
}

@Controller("api/mcp")
export class McpProtocolController {
	constructor(
		@Inject(McpGatewayService) private readonly gateway: McpGatewayService,
	) {}

	@Post(":profile")
	async handlePost(
		@Param("profile") profile: string,
		@Body() body: unknown,
		@Headers("mcp-session-id") sessionId: string | undefined,
		@Headers(LOCAL_CLIENT_HEADER) rawLocalClientId: string | undefined,
		@Actor() actor: ActorContext,
		@Req() req: Request,
		@Res() res: Response,
	): Promise<void> {
		let request: McpJsonRpcRequest;
		try {
			request = parseMcpJsonRpcRequest(body);
		} catch (error) {
			if (error instanceof McpProtocolError) {
				res.status(400).json({
					jsonrpc: "2.0",
					id: extractRpcId(body),
					error: { code: error.rpcCode, message: error.message },
				});
				return;
			}
			throw error;
		}

		const abortCtrl = new AbortController();
		const onClose = () => abortCtrl.abort();
		req.on("close", onClose);

		const localClientId =
			typeof rawLocalClientId === "string" &&
			rawLocalClientId.trim().length > 0 &&
			rawLocalClientId.trim().length <= 128
				? rawLocalClientId.trim()
				: undefined;

		try {
			const outcome = await this.gateway.handleRpc(
				profile,
				request,
				actor,
				sessionId,
				abortCtrl.signal,
				localClientId,
			);
			if (outcome.sessionId) {
				res.setHeader("Mcp-Session-Id", outcome.sessionId);
			}
			if (outcome.protocolVersion) {
				res.setHeader("MCP-Protocol-Version", outcome.protocolVersion);
			}
			res.setHeader("Cache-Control", "no-cache");
			res.setHeader("X-Accel-Buffering", "no");

			if (outcome.statusCode === 202 || !outcome.body) {
				res.status(202).end();
				return;
			}
			res.status(outcome.statusCode).json(outcome.body);
		} catch (error) {
			const failure = error as {
				code?: string;
				statusCode?: number;
				message?: string;
			};
			if (failure.statusCode === 404) {
				throw new HttpException(
					{
						code: failure.code ?? "MCP_PROFILE_NOT_FOUND",
						message: failure.message ?? "MCP Profile 不存在",
					},
					404,
				);
			}
			res.status(500).json({
				jsonrpc: "2.0",
				id: request.id ?? null,
				error: {
					code: -32603,
					message: failure.message ?? "Internal MCP error",
				},
			});
		} finally {
			req.off("close", onClose);
		}
	}

	/** Streamable HTTP 规范允许纯请求-响应端点以 405 表明暂不提供独立 GET SSE 推送流。 */
	@Get(":profile")
	handleGet(@Res() res: Response): void {
		res.setHeader("Allow", "POST, DELETE");
		res.status(405).json({
			code: "METHOD_NOT_ALLOWED",
			message: "GET SSE stream is not enabled on this endpoint; use POST",
		});
	}

	@Delete(":profile")
	handleDelete(
		@Headers("mcp-session-id") sessionId: string | undefined,
		@Res() res: Response,
	): void {
		if (sessionId) {
			this.gateway.deleteSession(sessionId);
		}
		res.status(204).end();
	}
}
