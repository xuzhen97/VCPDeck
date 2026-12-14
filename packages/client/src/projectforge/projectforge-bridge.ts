import type { Socket } from "socket.io-client";
import {
	Events,
	PROJECTFORGE_ERROR_CODES,
	parseProjectForgeClientRequest,
	type ProjectForgeClientResponse,
	type ProjectForgeProjectsSyncPayload,
} from "@vcpdeck/shared";
import type { ProjectForgeHost } from "./projectforge-host.js";
import type { ProjectForgeLocalAuthStore } from "./projectforge-local-auth.js";

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const INITIAL_SYNC_DELAY_MS = 1_500;

export interface ProjectForgeSocketBridge {
	markRegistered: () => void;
	markDisconnected: () => void;
	emitSync: (payload: ProjectForgeProjectsSyncPayload) => void;
	dispose: () => void;
}

/**
 * 绑定 Client 侧 ProjectForge Socket.IO 通道（ADR-0076 / ADR-0085）：
 * - 接收 Server `pf:request` → 调度本机 `ProjectForgeHost` → 回传 `pf:response`；
 * - 接收 Server `pf:local-auth-sync` → 更新本机集群统一认证凭证；
 * - 注册确认后异步推一次全量工程摘要 `pf:projects-sync`，变更命令后自动增量同步。
 */
export function attachProjectForgeBridge(
	socket: Socket,
	host: ProjectForgeHost,
	localAuthStore?: ProjectForgeLocalAuthStore,
): ProjectForgeSocketBridge {
	let registered = false;
	let disposed = false;
	let initialSyncTimer: ReturnType<typeof setTimeout> | null = null;

	const clearSyncTimer = (): void => {
		if (initialSyncTimer) {
			clearTimeout(initialSyncTimer);
			initialSyncTimer = null;
		}
	};

	const emitSync = (payload: unknown): void => {
		if (disposed || !registered || !socket.connected || !payload) return;
		socket.emit(Events.PF_PROJECTS_SYNC, payload);
	};

	const onRequest = async (raw: unknown): Promise<void> => {
		if (disposed) return;
		let req: ReturnType<typeof parseProjectForgeClientRequest>;
		try {
			req = parseProjectForgeClientRequest(raw);
		} catch (error) {
			const fallbackId =
				typeof raw === "object" &&
				raw !== null &&
				typeof (raw as { requestId?: unknown }).requestId === "string"
					? (raw as { requestId: string }).requestId
					: "";
			if (!fallbackId) return;
			const invalidResp: ProjectForgeClientResponse = {
				requestId: fallbackId,
				ok: false,
				error: {
					code: PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID,
					message: error instanceof Error ? error.message : "非法 pf:request",
					statusCode: 400,
				},
				durationMs: 0,
			};
			socket.emit(Events.PF_RESPONSE, invalidResp);
			return;
		}

		const startedAt = Date.now();
		try {
			const outcome = await host.invoke(req.command, req.params, req.actorName);
			const response: ProjectForgeClientResponse = {
				requestId: req.requestId,
				ok: true,
				data: outcome.data,
				durationMs: Date.now() - startedAt,
			};
			const serializedBytes = Buffer.byteLength(
				JSON.stringify(response),
				"utf8",
			);
			if (serializedBytes > MAX_RESPONSE_BYTES) {
				socket.emit(Events.PF_RESPONSE, {
					requestId: req.requestId,
					ok: false,
					error: {
						code: PROJECTFORGE_ERROR_CODES.RESPONSE_TOO_LARGE,
						message: `响应体积 (${Math.round(serializedBytes / 1024)} KiB) 超过 ${Math.round(MAX_RESPONSE_BYTES / 1024)} KiB 上限，请缩小查询或读取范围`,
						statusCode: 413,
					},
					durationMs: Date.now() - startedAt,
				} satisfies ProjectForgeClientResponse);
				return;
			}
			socket.emit(Events.PF_RESPONSE, response);
			if (outcome.syncPayload) {
				emitSync(outcome.syncPayload);
			}
		} catch (error) {
			const errObj = error as { code?: unknown; message?: unknown; statusCode?: unknown };
			const code =
				typeof errObj?.code === "string" && errObj.code.length > 0
					? errObj.code
					: PROJECTFORGE_ERROR_CODES.COMMAND_FAILED;
			const message =
				error instanceof Error
					? error.message.slice(0, 1800)
					: "ProjectForge 执行失败";
			const statusCode =
				typeof errObj?.statusCode === "number" ? errObj.statusCode : 400;
			socket.emit(Events.PF_RESPONSE, {
				requestId: req.requestId,
				ok: false,
				error: { code, message, statusCode },
				durationMs: Date.now() - startedAt,
			} satisfies ProjectForgeClientResponse);
		}
	};

	socket.on(Events.PF_REQUEST, (raw: unknown) => {
		void onRequest(raw);
	});
	socket.on(Events.PF_LOCAL_AUTH_SYNC, (raw: unknown) => {
		if (disposed || !localAuthStore) return;
		try {
			localAuthStore.applySyncedPayload(raw);
		} catch (error) {
			console.warn(
				`[projectforge-local] 忽略无效 pf:local-auth-sync: ${(error as Error).message}`,
			);
		}
	});

	return {
		markRegistered() {
			if (disposed) return;
			registered = true;
			clearSyncTimer();
			if (!host.hasExistingDatabase()) return;
			initialSyncTimer = setTimeout(() => {
				initialSyncTimer = null;
				void host
					.collectFullSync()
					.then((payload) => emitSync(payload))
					.catch(() => undefined);
			}, INITIAL_SYNC_DELAY_MS);
			(initialSyncTimer as { unref?: () => void }).unref?.();
		},
		markDisconnected() {
			registered = false;
			clearSyncTimer();
		},
		emitSync(payload: ProjectForgeProjectsSyncPayload) {
			emitSync(payload);
		},
		dispose() {
			disposed = true;
			registered = false;
			clearSyncTimer();
			socket.off(Events.PF_REQUEST);
			socket.off(Events.PF_LOCAL_AUTH_SYNC);
		},
	};
}
