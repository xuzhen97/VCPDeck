import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import {
	PROJECTFORGE_ERROR_CODES,
	PROJECTFORGE_LOCAL_DEFAULT_PORT,
	PROJECTFORGE_LOCAL_ENDPOINT_VERSION,
	PROJECTFORGE_PROTOCOL_VERSION,
	ProjectForgeProtocolError,
	parseProjectForgeLocalInvokeRequest,
	type ProjectForgeLocalEndpointPointer,
	type ProjectForgeProjectsSyncPayload,
} from "@vcpdeck/shared";
import type { ProjectForgeHost } from "./projectforge-host.js";
import type { ProjectForgeLocalAuthStore } from "./projectforge-local-auth.js";

const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export const PF_LOCAL_PORT_ENV = "VCPDECK_PF_LOCAL_PORT";
export const PF_LOCAL_ENDPOINT_FILE_ENV = "VCPDECK_PF_LOCAL_ENDPOINT_FILE";

export function defaultLocalEndpointFilePath(
	env: NodeJS.ProcessEnv = process.env,
	homeDir: string = os.homedir(),
): string {
	const override = env[PF_LOCAL_ENDPOINT_FILE_ENV]?.trim();
	if (override) return path.resolve(override);
	return path.join(homeDir, ".vcpdeck", "projectforge", "local-endpoint.json");
}

function sendJson(
	res: http.ServerResponse,
	statusCode: number,
	body: unknown,
): void {
	const json = JSON.stringify(body);
	res.statusCode = statusCode;
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	res.setHeader("Cache-Control", "no-store");
	res.end(json);
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let total = 0;
		let settled = false;
		req.on("data", (chunk: Buffer) => {
			if (settled) return;
			total += chunk.length;
			if (total > MAX_REQUEST_BYTES) {
				settled = true;
				reject(
					Object.assign(new Error("请求体超过 2 MiB 上限"), {
						code: PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID,
						statusCode: 413,
					}),
				);
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (settled) return;
			settled = true;
			const text = Buffer.concat(chunks).toString("utf8").trim();
			if (!text) {
				resolve({});
				return;
			}
			try {
				resolve(JSON.parse(text));
			} catch {
				reject(
					Object.assign(new Error("请求体不是合法 JSON"), {
						code: PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID,
						statusCode: 400,
					}),
				);
			}
		});
		req.on("error", (err) => {
			if (settled) return;
			settled = true;
			reject(err);
		});
	});
}

export interface ProjectForgeLocalServerOptions {
	clientId: string;
	host: ProjectForgeHost;
	authStore: ProjectForgeLocalAuthStore;
	port?: number;
	endpointFilePath?: string;
	env?: NodeJS.ProcessEnv;
	onSyncPayload?: (payload: ProjectForgeProjectsSyncPayload) => void;
}

/**
 * 本机直连 ProjectForge 回环 HTTP 服务（ADR-0085）。
 *
 * - 仅绑定 `127.0.0.1`，拒绝任何带 `Origin` 请求头的浏览器跨域请求；
 * - 强校验集群统一 Bearer Token，与远程 Socket.IO 共享同一个 `ProjectForgeHost`；
 * - 启动后将非敏感端点信息写入 `local-endpoint.json`（绝不含 Token）。
 */
export class ProjectForgeLocalServer {
	private readonly clientId: string;
	private readonly host: ProjectForgeHost;
	private readonly authStore: ProjectForgeLocalAuthStore;
	private readonly requestedPort: number | undefined;
	private readonly explicitPort: boolean;
	private readonly endpointFilePath: string;
	private readonly onSyncPayload?: (
		payload: ProjectForgeProjectsSyncPayload,
	) => void;
	private server: http.Server | null = null;
	private boundPort: number | null = null;

	constructor(options: ProjectForgeLocalServerOptions) {
		const env = options.env ?? process.env;
		this.clientId = options.clientId;
		this.host = options.host;
		this.authStore = options.authStore;
		this.onSyncPayload = options.onSyncPayload;
		this.endpointFilePath =
			options.endpointFilePath ?? defaultLocalEndpointFilePath(env);

		if (options.port !== undefined) {
			this.requestedPort = options.port;
			this.explicitPort = true;
		} else {
			const envPort = env[PF_LOCAL_PORT_ENV]?.trim();
			if (envPort) {
				const parsed = Number.parseInt(envPort, 10);
				if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
					this.requestedPort = parsed;
					this.explicitPort = true;
				} else {
					this.requestedPort = PROJECTFORGE_LOCAL_DEFAULT_PORT;
					this.explicitPort = false;
				}
			} else {
				this.requestedPort = PROJECTFORGE_LOCAL_DEFAULT_PORT;
				this.explicitPort = false;
			}
		}
	}

	get port(): number | null {
		return this.boundPort;
	}

	private createHttpServer(): http.Server {
		return http.createServer((req, res) => {
			void this.handleRequest(req, res);
		});
	}

	private listenOnPort(port: number): Promise<number> {
		return new Promise((resolve, reject) => {
			const server = this.createHttpServer();
			const onError = (err: Error) => {
				server.close();
				reject(err);
			};
			server.once("error", onError);
			server.listen(port, "127.0.0.1", () => {
				server.off("error", onError);
				const addr = server.address();
				if (!addr || typeof addr === "string") {
					server.close();
					reject(new Error("无法获取回环监听端口"));
					return;
				}
				this.server = server;
				this.boundPort = addr.port;
				resolve(addr.port);
			});
		});
	}

	async start(): Promise<number> {
		if (this.server && this.boundPort !== null) return this.boundPort;
		const targetPort = this.requestedPort ?? PROJECTFORGE_LOCAL_DEFAULT_PORT;
		let port: number;
		try {
			port = await this.listenOnPort(targetPort);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException)?.code;
			if (!this.explicitPort && code === "EADDRINUSE" && targetPort !== 0) {
				console.warn(
					`[projectforge-local] 默认端口 127.0.0.1:${targetPort} 已被占用，回退随机回环端口`,
				);
				port = await this.listenOnPort(0);
			} else {
				throw error;
			}
		}
		this.writeEndpointPointer(port);
		return port;
	}

	async stop(): Promise<void> {
		this.removeEndpointPointer();
		const server = this.server;
		this.server = null;
		this.boundPort = null;
		if (!server) return;
		await new Promise<void>((resolve) => {
			server.close(() => resolve());
		});
	}

	private writeEndpointPointer(port: number): void {
		try {
			const pointer: ProjectForgeLocalEndpointPointer = {
				version: PROJECTFORGE_LOCAL_ENDPOINT_VERSION,
				pid: process.pid,
				clientId: this.clientId,
				host: "127.0.0.1",
				port,
				protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
				updatedAt: new Date().toISOString(),
			};
			const dir = path.dirname(this.endpointFilePath);
			fs.mkdirSync(dir, { recursive: true });
			const tmp = `${this.endpointFilePath}.tmp-${process.pid}-${Date.now()}`;
			fs.writeFileSync(tmp, `${JSON.stringify(pointer, null, 2)}\n`, {
				encoding: "utf8",
				mode: 0o644,
			});
			fs.renameSync(tmp, this.endpointFilePath);
		} catch (error) {
			console.warn(
				`[projectforge-local] 写入 local-endpoint.json 失败: ${(error as Error).message}`,
			);
		}
	}

	private removeEndpointPointer(): void {
		try {
			if (fs.existsSync(this.endpointFilePath)) {
				fs.unlinkSync(this.endpointFilePath);
			}
		} catch {
			// 停机清理失败不阻断退出
		}
	}

	private async handleRequest(
		req: http.IncomingMessage,
		res: http.ServerResponse,
	): Promise<void> {
		if (req.headers.origin !== undefined) {
			sendJson(res, 403, {
				ok: false,
				error: {
					code: PROJECTFORGE_ERROR_CODES.UNAUTHORIZED,
					message: "禁止携带 Origin 的浏览器跨域访问本机 ProjectForge 端点",
				},
			});
			return;
		}

		const urlPath = (req.url || "/").split("?")[0];
		const auth = this.authStore.verifyAuthorizationHeader(
			req.headers.authorization,
		);
		if (!auth.ok) {
			if (auth.reason === "not_configured") {
				sendJson(res, 503, {
					ok: false,
					error: {
						code: PROJECTFORGE_ERROR_CODES.LOCAL_AUTH_NOT_READY,
						message:
							"本机 ProjectForge 认证 Token 尚未就绪：请先连接一次 VCPDeck Server 或配置 VCPDECK_PF_LOCAL_TOKEN",
					},
				});
				return;
			}
			sendJson(res, 401, {
				ok: false,
				error: {
					code: PROJECTFORGE_ERROR_CODES.UNAUTHORIZED,
					message: "Bearer Token 缺失或无效",
				},
			});
			return;
		}

		if (req.method === "GET" && urlPath === "/health") {
			const effective = this.authStore.getEffectiveAuth();
			sendJson(res, 200, {
				ok: true,
				clientId: this.clientId,
				protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
				port: this.boundPort,
				authConfigured: Boolean(effective),
				authSource: effective?.source ?? null,
				authVersion: effective?.version ?? null,
				projectforge: this.host.probe(),
			});
			return;
		}

		if (req.method === "POST" && urlPath === "/pf/invoke") {
			const startedAt = Date.now();
			try {
				const rawBody = await readJsonBody(req);
				const parsed = parseProjectForgeLocalInvokeRequest(rawBody);
				const outcome = await this.host.invoke(
					parsed.command,
					parsed.params,
					parsed.actorName,
				);
				const payload = {
					ok: true,
					data: outcome.data,
					durationMs: Date.now() - startedAt,
				};
				const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
				if (bytes > MAX_RESPONSE_BYTES) {
					sendJson(res, 413, {
						ok: false,
						error: {
							code: PROJECTFORGE_ERROR_CODES.RESPONSE_TOO_LARGE,
							message: `响应体积 (${Math.round(bytes / 1024)} KiB) 超过上限，请缩小查询或读取范围`,
						},
						durationMs: Date.now() - startedAt,
					});
					return;
				}
				sendJson(res, 200, payload);
				if (outcome.syncPayload) {
					this.onSyncPayload?.(outcome.syncPayload);
				}
			} catch (error) {
				if (error instanceof ProjectForgeProtocolError) {
					sendJson(res, 400, {
						ok: false,
						error: {
							code: PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID,
							message: error.message,
						},
						durationMs: Date.now() - startedAt,
					});
					return;
				}
				const errObj = error as {
					code?: unknown;
					message?: unknown;
					statusCode?: unknown;
				};
				const statusCode =
					typeof errObj?.statusCode === "number" &&
					errObj.statusCode >= 400 &&
					errObj.statusCode <= 599
						? errObj.statusCode
						: 400;
				sendJson(res, statusCode, {
					ok: false,
					error: {
						code:
							typeof errObj?.code === "string" && errObj.code.length > 0
								? errObj.code
								: PROJECTFORGE_ERROR_CODES.COMMAND_FAILED,
						message:
							error instanceof Error
								? error.message.slice(0, 1800)
								: "ProjectForge 执行失败",
					},
					durationMs: Date.now() - startedAt,
				});
			}
			return;
		}

		sendJson(res, 404, {
			ok: false,
			error: {
				code: PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID,
				message: `未知路由: ${req.method ?? "GET"} ${urlPath}`,
			},
		});
	}
}
