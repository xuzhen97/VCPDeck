/**
 * 受管出站代理底层隧道与兼容 `globalThis.fetch` 适配器（ADR-0074）。
 *
 * 仅使用 Node.js 标准库实现：
 * - `http` / `https` 代理：HTTPS 目标走 CONNECT 隧道 + TLS 包装；HTTP 目标走标准绝对 URI 转发；
 * - `socks5` 代理：RFC 1928 / RFC 1929 握手 + `ATYP=0x03` 远端域名解析（等价 socks5h）。
 */
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import { Readable } from "node:stream";
import * as tls from "node:tls";
import {
	PROXY_ERROR_CODES,
	redactProxyUrl,
	type OutboundProxyProtocol,
} from "@vcpdeck/shared";

/** 执行代理建连所需的最小完整参数。 */
export interface ProxyEndpointSpec {
	protocol: OutboundProxyProtocol;
	host: string;
	port: number;
	username: string | null;
	password: string | null;
	url: string;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;

function proxyTransportError(message: string, cause?: unknown): Error {
	return Object.assign(new Error(message), {
		code: PROXY_ERROR_CODES.TEST_FAILED,
		...(cause !== undefined ? { cause } : {}),
	});
}

function buildBasicAuthHeader(
	username: string | null,
	password: string | null,
): string | null {
	if (!username) return null;
	const token = Buffer.from(`${username}:${password ?? ""}`, "utf8").toString(
		"base64",
	);
	return `Basic ${token}`;
}

function connectRawProxySocket(
	proxy: ProxyEndpointSpec,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<net.Socket> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(proxyTransportError("代理建连已取消"));
			return;
		}
		let settled = false;
		const socket: net.Socket =
			proxy.protocol === "https"
				? tls.connect({
						host: proxy.host,
						port: proxy.port,
						servername: proxy.host,
					})
				: net.connect({ host: proxy.host, port: proxy.port });

		const timer = setTimeout(() => {
			cleanup();
			socket.destroy();
			reject(proxyTransportError(`连接代理超时 (${proxy.host}:${proxy.port})`));
		}, timeoutMs);
		timer.unref();

		const onAbort = () => {
			cleanup();
			socket.destroy();
			reject(proxyTransportError("代理建连已取消"));
		};
		const onError = (err: Error) => {
			cleanup();
			socket.destroy();
			reject(
				proxyTransportError(
					`连接代理失败 (${redactProxyUrl(proxy.url)}): ${err.message}`,
					err,
				),
			);
		};
		const onConnect = () => {
			cleanup();
			resolve(socket);
		};

		function cleanup() {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			socket.off("error", onError);
			socket.off(
				proxy.protocol === "https" ? "secureConnect" : "connect",
				onConnect,
			);
			signal?.removeEventListener("abort", onAbort);
		}

		socket.once("error", onError);
		socket.once(
			proxy.protocol === "https" ? "secureConnect" : "connect",
			onConnect,
		);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function readExactBytes(
	socket: net.Socket,
	count: number,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let total = 0;
		const timer = setTimeout(() => {
			cleanup();
			reject(proxyTransportError("读取代理握手响应超时"));
		}, timeoutMs);
		timer.unref();

		function cleanup() {
			clearTimeout(timer);
			socket.off("readable", onReadable);
			socket.off("error", onError);
			socket.off("close", onClose);
			signal?.removeEventListener("abort", onAbort);
		}
		function onAbort() {
			cleanup();
			reject(proxyTransportError("代理握手已取消"));
		}
		function onError(err: Error) {
			cleanup();
			reject(proxyTransportError(`代理握手读取失败: ${err.message}`, err));
		}
		function onClose() {
			cleanup();
			reject(proxyTransportError("代理连接在握手完成前关闭"));
		}
		function onReadable() {
			while (total < count) {
				const need = count - total;
				const buf = socket.read(need) as Buffer | null;
				if (!buf) break;
				chunks.push(buf);
				total += buf.length;
			}
			if (total >= count) {
				cleanup();
				resolve(Buffer.concat(chunks, total));
			}
		}

		socket.on("readable", onReadable);
		socket.once("error", onError);
		socket.once("close", onClose);
		signal?.addEventListener("abort", onAbort, { once: true });
		onReadable();
	});
}

function readHttpConnectHeader(
	socket: net.Socket,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<string> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let total = 0;
		const timer = setTimeout(() => {
			cleanup();
			reject(proxyTransportError("HTTP CONNECT 代理响应超时"));
		}, timeoutMs);
		timer.unref();

		function cleanup() {
			clearTimeout(timer);
			socket.off("data", onData);
			socket.off("error", onError);
			socket.off("close", onClose);
			signal?.removeEventListener("abort", onAbort);
		}
		function onAbort() {
			cleanup();
			reject(proxyTransportError("HTTP CONNECT 握手已取消"));
		}
		function onError(err: Error) {
			cleanup();
			reject(proxyTransportError(`HTTP CONNECT 失败: ${err.message}`, err));
		}
		function onClose() {
			cleanup();
			reject(proxyTransportError("HTTP CONNECT 握手阶段连接被关闭"));
		}
		function onData(chunk: Buffer) {
			chunks.push(chunk);
			total += chunk.length;
			if (total > 16_384) {
				cleanup();
				reject(proxyTransportError("HTTP CONNECT 响应头过大"));
				return;
			}
			const combined = Buffer.concat(chunks, total);
			const endIdx = combined.indexOf("\r\n\r\n");
			if (endIdx === -1) return;
			const headText = combined.subarray(0, endIdx).toString("latin1");
			const extra = combined.subarray(endIdx + 4);
			cleanup();
			if (extra.length > 0) socket.unshift(extra);
			resolve(headText);
		}

		socket.on("data", onData);
		socket.once("error", onError);
		socket.once("close", onClose);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** 通过 `http` / `https` 代理建立到目标主机的 CONNECT 隧道。 */
export async function openHttpConnectTunnel(
	proxy: ProxyEndpointSpec,
	targetHost: string,
	targetPort: number,
	timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
	signal?: AbortSignal,
): Promise<net.Socket> {
	const socket = await connectRawProxySocket(proxy, timeoutMs, signal);
	try {
		const authority = targetHost.includes(":")
			? `[${targetHost}]:${targetPort}`
			: `${targetHost}:${targetPort}`;
		const lines = [`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`];
		const auth = buildBasicAuthHeader(proxy.username, proxy.password);
		if (auth) lines.push(`Proxy-Authorization: ${auth}`);
		lines.push("Proxy-Connection: keep-alive", "", "");
		socket.write(lines.join("\r\n"));

		const headerText = await readHttpConnectHeader(socket, timeoutMs, signal);
		const statusLine = headerText.split("\r\n", 1)[0] ?? "";
		const match = /^HTTP\/\d\.\d\s+(\d{3})/.exec(statusLine);
		const status = match ? Number(match[1]) : 0;
		if (status < 200 || status >= 300) {
			throw proxyTransportError(
				`HTTP CONNECT 代理拒绝隧道请求: ${statusLine || "未知响应"}`,
			);
		}
		return socket;
	} catch (error) {
		socket.destroy();
		throw error;
	}
}

/** 通过 SOCKS5 代理建立到目标主机的连接（强制 `ATYP=0x03` 远端域名解析）。 */
export async function openSocks5Tunnel(
	proxy: ProxyEndpointSpec,
	targetHost: string,
	targetPort: number,
	timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
	signal?: AbortSignal,
): Promise<net.Socket> {
	const socket = await connectRawProxySocket(proxy, timeoutMs, signal);
	try {
		const hasUser = Boolean(proxy.username);
		const greeting = hasUser
			? Buffer.from([0x05, 0x02, 0x00, 0x02])
			: Buffer.from([0x05, 0x01, 0x00]);
		socket.write(greeting);

		const methodReply = await readExactBytes(socket, 2, timeoutMs, signal);
		if (methodReply[0] !== 0x05) {
			throw proxyTransportError("SOCKS5 代理版本响应非法");
		}
		const chosen = methodReply[1];
		if (chosen === 0x02) {
			if (!proxy.username) {
				throw proxyTransportError("SOCKS5 代理要求用户名密码认证");
			}
			const uBytes = Buffer.from(proxy.username, "utf8");
			const pBytes = Buffer.from(proxy.password ?? "", "utf8");
			if (uBytes.length > 255 || pBytes.length > 255) {
				throw proxyTransportError("SOCKS5 认证凭据超出长度上限");
			}
			const authReq = Buffer.concat([
				Buffer.from([0x01, uBytes.length]),
				uBytes,
				Buffer.from([pBytes.length]),
				pBytes,
			]);
			socket.write(authReq);
			const authReply = await readExactBytes(socket, 2, timeoutMs, signal);
			if (authReply[1] !== 0x00) {
				throw proxyTransportError("SOCKS5 代理用户名或密码认证失败");
			}
		} else if (chosen !== 0x00) {
			throw proxyTransportError(
				`SOCKS5 代理拒绝认证协商 (method=${chosen})`,
			);
		}

		const hostBytes = Buffer.from(targetHost, "utf8");
		if (hostBytes.length === 0 || hostBytes.length > 255) {
			throw proxyTransportError("目标域名长度超出 SOCKS5 限制");
		}
		const portBuf = Buffer.allocUnsafe(2);
		portBuf.writeUInt16BE(targetPort, 0);
		socket.write(
			Buffer.concat([
				Buffer.from([0x05, 0x01, 0x00, 0x03, hostBytes.length]),
				hostBytes,
				portBuf,
			]),
		);

		const head = await readExactBytes(socket, 4, timeoutMs, signal);
		if (head[0] !== 0x05 || head[1] !== 0x00) {
			throw proxyTransportError(`SOCKS5 CONNECT 失败 (REP=0x${head[1]?.toString(16)})`);
		}
		const atyp = head[3];
		if (atyp === 0x01) {
			await readExactBytes(socket, 6, timeoutMs, signal);
		} else if (atyp === 0x03) {
			const lenBuf = await readExactBytes(socket, 1, timeoutMs, signal);
			await readExactBytes(socket, lenBuf[0] + 2, timeoutMs, signal);
		} else if (atyp === 0x04) {
			await readExactBytes(socket, 18, timeoutMs, signal);
		} else {
			throw proxyTransportError(`SOCKS5 返回未知地址类型 ATYP=${atyp}`);
		}
		return socket;
	} catch (error) {
		socket.destroy();
		throw error;
	}
}

async function openTargetSocket(
	proxy: ProxyEndpointSpec,
	targetUrl: URL,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<net.Socket> {
	const isHttpsTarget = targetUrl.protocol === "https:";
	const targetPort = Number(targetUrl.port || (isHttpsTarget ? 443 : 80));
	const targetHost = targetUrl.hostname.replace(/^\[|\]$/g, "");
	const tunnel =
		proxy.protocol === "socks5"
			? await openSocks5Tunnel(proxy, targetHost, targetPort, timeoutMs, signal)
			: await openHttpConnectTunnel(
					proxy,
					targetHost,
					targetPort,
					timeoutMs,
					signal,
				);
	if (!isHttpsTarget) return tunnel;

	return new Promise((resolve, reject) => {
		const tlsSock = tls.connect({
			socket: tunnel,
			servername: targetHost,
		});
		const timer = setTimeout(() => {
			cleanup();
			tlsSock.destroy();
			reject(proxyTransportError(`经代理 TLS 握手超时 (${targetHost})`));
		}, timeoutMs);
		timer.unref();
		const onAbort = () => {
			cleanup();
			tlsSock.destroy();
			reject(proxyTransportError("TLS 握手已取消"));
		};
		const onError = (err: Error) => {
			cleanup();
			tlsSock.destroy();
			reject(proxyTransportError(`经代理 TLS 握手失败: ${err.message}`, err));
		};
		const onSecure = () => {
			cleanup();
			resolve(tlsSock);
		};
		function cleanup() {
			clearTimeout(timer);
			tlsSock.off("error", onError);
			tlsSock.off("secureConnect", onSecure);
			signal?.removeEventListener("abort", onAbort);
		}
		tlsSock.once("error", onError);
		tlsSock.once("secureConnect", onSecure);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function incomingHeadersToHeaders(raw: http.IncomingHttpHeaders): Headers {
	const headers = new Headers();
	for (const [k, v] of Object.entries(raw)) {
		if (v === undefined) continue;
		if (Array.isArray(v)) {
			for (const item of v) headers.append(k, item);
		} else {
			headers.set(k, v);
		}
	}
	return headers;
}

function mergeRequestHeaders(raw: HeadersInit | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!raw) return out;
	const headers = new Headers(raw);
	headers.forEach((value, key) => {
		out[key] = value;
	});
	return out;
}

async function serializeRequestBody(
	body: BodyInit | null | undefined,
): Promise<Buffer | undefined> {
	if (body === undefined || body === null) return undefined;
	if (typeof body === "string") return Buffer.from(body, "utf8");
	if (body instanceof Uint8Array) return Buffer.from(body);
	if (body instanceof ArrayBuffer) return Buffer.from(body);
	if (body instanceof URLSearchParams) return Buffer.from(body.toString(), "utf8");
	const req = new Request("http://localhost", { method: "POST", body });
	return Buffer.from(await req.arrayBuffer());
}

/** 发送单跳经代理转发的 HTTP(S) 请求（不处理重定向）。 */
async function sendSingleProxiedRequest(
	proxy: ProxyEndpointSpec,
	targetUrl: URL,
	method: string,
	headers: Record<string, string>,
	bodyBuf: Buffer | undefined,
	signal?: AbortSignal,
	timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
): Promise<Response> {
	const isPlainHttpViaHttpProxy =
		targetUrl.protocol === "http:" && proxy.protocol !== "socks5";
	const socket = isPlainHttpViaHttpProxy
		? await connectRawProxySocket(proxy, timeoutMs, signal)
		: await openTargetSocket(proxy, targetUrl, timeoutMs, signal);

	const reqHeaders: Record<string, string> = { ...headers };
	if (isPlainHttpViaHttpProxy) {
		const auth = buildBasicAuthHeader(proxy.username, proxy.password);
		if (auth && !reqHeaders["proxy-authorization"] && !reqHeaders["Proxy-Authorization"]) {
			reqHeaders["Proxy-Authorization"] = auth;
		}
	}
	if (bodyBuf && !reqHeaders["content-length"] && !reqHeaders["Content-Length"]) {
		reqHeaders["Content-Length"] = String(bodyBuf.length);
	}

	return new Promise((resolve, reject) => {
		let settled = false;
		const agent = new http.Agent({ keepAlive: false });
		(agent as unknown as { createConnection: () => net.Socket }).createConnection =
			() => socket;
		const req = http.request({
			protocol: "http:",
			host: targetUrl.hostname.replace(/^\[|\]$/g, ""),
			port: targetUrl.port || (targetUrl.protocol === "https:" ? 443 : 80),
			hostname: targetUrl.hostname.replace(/^\[|\]$/g, ""),
			method,
			path: isPlainHttpViaHttpProxy
				? targetUrl.toString()
				: `${targetUrl.pathname}${targetUrl.search}`,
			headers: {
				Host: targetUrl.host,
				...reqHeaders,
			},
			agent,
		});

		const cleanupHandlers = () => {
			signal?.removeEventListener("abort", onAbort);
			agent.destroy();
		};
		const onAbort = () => {
			if (settled) return;
			settled = true;
			cleanupHandlers();
			req.destroy(proxyTransportError("请求已取消"));
			reject(proxyTransportError("请求已取消"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });

		req.on("error", (err) => {
			if (settled) return;
			settled = true;
			cleanupHandlers();
			reject(
				proxyTransportError(
					`代理转发请求失败 (${redactProxyUrl(proxy.url)}): ${err.message}`,
					err,
				),
			);
		});

		req.on("response", (res) => {
			if (settled) return;
			settled = true;
			res.once("end", cleanupHandlers);
			res.once("close", cleanupHandlers);
			const status = res.statusCode ?? 502;
			const noBody = status === 204 || status === 304 || method === "HEAD";
			const webStream = noBody
				? null
				: (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>);
			resolve(
				new Response(webStream, {
					status,
					statusText: res.statusMessage ?? "",
					headers: incomingHeadersToHeaders(res.headers),
				}),
			);
		});

		if (bodyBuf) req.write(bodyBuf);
		req.end();
	});
}

/**
 * 构造经指定受管出站代理转发的 `fetch` 实现，供 MCP 上游客户端与 Google OAuth2 复用。
 */
export function createProxyFetch(
	proxy: ProxyEndpointSpec,
	timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
): typeof globalThis.fetch {
	return async (input, init) => {
		const req = new Request(input, init);
		const method = req.method.toUpperCase();
		let currentUrl = new URL(req.url);
		let headers = mergeRequestHeaders(init?.headers ?? req.headers);
		let bodyBuf =
			init?.body !== undefined
				? await serializeRequestBody(init.body)
				: method === "GET" || method === "HEAD"
					? undefined
					: Buffer.from(await req.arrayBuffer());
		const signal = init?.signal ?? req.signal ?? undefined;
		const redirectMode = init?.redirect ?? "follow";

		let currentMethod = method;
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			const res = await sendSingleProxiedRequest(
				proxy,
				currentUrl,
				currentMethod,
				headers,
				bodyBuf,
				signal,
				timeoutMs,
			);
			const isRedirect =
				res.status === 301 ||
				res.status === 302 ||
				res.status === 303 ||
				res.status === 307 ||
				res.status === 308;
			if (!isRedirect || redirectMode === "manual") {
				return res;
			}
			if (redirectMode === "error") {
				await res.body?.cancel().catch(() => {});
				throw proxyTransportError(`代理请求遇到重定向 (${res.status}) 且 redirect=error`);
			}
			const location = res.headers.get("location");
			if (!location) return res;
			await res.body?.cancel().catch(() => {});
			const nextUrl = new URL(location, currentUrl);
			if (nextUrl.origin !== currentUrl.origin) {
				delete headers.authorization;
				delete headers.Authorization;
			}
			if (
				res.status === 303 ||
				((res.status === 301 || res.status === 302) && currentMethod === "POST")
			) {
				currentMethod = "GET";
				bodyBuf = undefined;
			}
			currentUrl = nextUrl;
		}
		throw proxyTransportError("代理请求重定向次数过多");
	};
}
