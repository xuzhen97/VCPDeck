import { Injectable } from "@nestjs/common";
import {
	PROJECTFORGE_DEFAULT_TIMEOUT_MS,
	PROJECTFORGE_ERROR_CODES,
	type ProjectForgeClientRequest,
	type ProjectForgeClientResponse,
} from "@vcpdeck/shared";

export interface ProjectForgeLease {
	clientId: string;
	socketId: string;
}

interface PendingRequest extends ProjectForgeLease {
	resolve: (response: ProjectForgeClientResponse) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

export function projectForgeError(
	code: string,
	message: string,
	statusCode = 400,
): Error {
	return Object.assign(new Error(message), { code, statusCode });
}

/**
 * 分布式 ProjectForge 请求代理（ADR-0076）：
 * 将 REST / MCP / CLI 请求经 `/client` Socket.IO 发往目标 Client，以 requestId 关联响应，
 * 校验来源 socketId 防串线，连接断开时立刻失败在途请求，绝不记录请求或响应正文。
 */
@Injectable()
export class ProjectForgeBroker {
	private emitter:
		| ((socketId: string, request: ProjectForgeClientRequest) => void)
		| null = null;
	private readonly pending = new Map<string, PendingRequest>();

	/** Gateway afterInit 时绑定发射器，避免与 EventsModule 循环依赖。 */
	bindEmitter(
		fn: (socketId: string, request: ProjectForgeClientRequest) => void,
	): void {
		this.emitter = fn;
	}

	request(
		lease: ProjectForgeLease,
		request: ProjectForgeClientRequest,
		timeoutMs: number = PROJECTFORGE_DEFAULT_TIMEOUT_MS,
	): Promise<ProjectForgeClientResponse> {
		if (!this.emitter) {
			return Promise.reject(
				projectForgeError(
					PROJECTFORGE_ERROR_CODES.CLIENT_OFFLINE,
					"Client 通信网关未就绪或目标机器离线",
					503,
				),
			);
		}
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(request.requestId);
				reject(
					projectForgeError(
						PROJECTFORGE_ERROR_CODES.REQUEST_TIMEOUT,
						`目标机器在 ${timeoutMs}ms 内未响应 ProjectForge 请求`,
						504,
					),
				);
			}, timeoutMs);
			this.pending.set(request.requestId, {
				...lease,
				resolve,
				reject,
				timer,
			});
			this.emitter?.(lease.socketId, request);
		});
	}

	/** Client 回传响应：校验来源 socketId 后 resolve。 */
	resolve(socketId: string, response: ProjectForgeClientResponse): void {
		const pending = this.pending.get(response.requestId);
		if (!pending) return;
		if (pending.socketId !== socketId) return;
		clearTimeout(pending.timer);
		this.pending.delete(response.requestId);
		pending.resolve(response);
	}

	/** socket 断开：立即失败该连接的全部在途请求。 */
	disconnect(socketId: string): void {
		for (const [requestId, pending] of this.pending) {
			if (pending.socketId === socketId) {
				clearTimeout(pending.timer);
				this.pending.delete(requestId);
				pending.reject(
					projectForgeError(
						PROJECTFORGE_ERROR_CODES.CLIENT_OFFLINE,
						"目标机器在执行过程中断开连接",
						503,
					),
				);
			}
		}
	}
}
