import * as http from "node:http";
import * as net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createProxyFetch, openHttpConnectTunnel } from "./proxy-transport.js";

describe("proxy-transport", () => {
	const servers: Array<{ close: () => Promise<void> }> = [];

	afterEach(async () => {
		while (servers.length > 0) {
			const item = servers.pop();
			if (item) await item.close();
		}
	});

	async function startHttpTarget(): Promise<{ port: number }> {
		const srv = http.createServer((req, res) => {
			if (req.url === "/sse") {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				res.write("data: hello\n\n");
				res.end();
				return;
			}
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						method: req.method,
						path: req.url,
						body: Buffer.concat(chunks).toString("utf8"),
					}),
				);
			});
		});
		await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
		const addr = srv.address() as net.AddressInfo;
		servers.push({
			close: () => {
				srv.closeAllConnections();
				return new Promise<void>((resolve) => srv.close(() => resolve()));
			},
		});
		return { port: addr.port };
	}

	async function startMockHttpProxy(expectedAuth?: string): Promise<{
		port: number;
		hitUrls: string[];
		connectTargets: string[];
	}> {
		const hitUrls: string[] = [];
		const connectTargets: string[] = [];
		const srv = http.createServer((req, res) => {
			if (expectedAuth && req.headers["proxy-authorization"] !== expectedAuth) {
				res.writeHead(407);
				res.end("Proxy Auth Required");
				return;
			}
			hitUrls.push(req.url ?? "");
			const target = new URL(req.url ?? "");
			const fwd = http.request(
				{
					hostname: target.hostname,
					port: target.port,
					path: `${target.pathname}${target.search}`,
					method: req.method,
					headers: req.headers,
				},
				(upstream) => {
					res.writeHead(upstream.statusCode ?? 502, upstream.headers);
					upstream.pipe(res);
				},
			);
			req.pipe(fwd);
		});
		srv.on("connect", (req, clientSocket) => {
			if (expectedAuth && req.headers["proxy-authorization"] !== expectedAuth) {
				clientSocket.write("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
				clientSocket.destroy();
				return;
			}
			connectTargets.push(req.url ?? "");
			const [host, portStr] = (req.url ?? "").split(":");
			const upstream = net.connect(Number(portStr), host, () => {
				clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
				clientSocket.pipe(upstream);
				upstream.pipe(clientSocket);
			});
			upstream.on("error", () => clientSocket.destroy());
		});
		await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
		const addr = srv.address() as net.AddressInfo;
		servers.push({
			close: () => {
				srv.closeAllConnections();
				return new Promise<void>((resolve) => srv.close(() => resolve()));
			},
		});
		return { port: addr.port, hitUrls, connectTargets };
	}

	async function startMockSocks5Proxy(expected?: {
		username: string;
		password: string;
	}): Promise<{ port: number; requestedHosts: string[] }> {
		const requestedHosts: string[] = [];
		const openSockets = new Set<net.Socket>();
		const srv = net.createServer((client) => {
			openSockets.add(client);
			client.on("close", () => openSockets.delete(client));
			let step = 0;
			let upstream: net.Socket | null = null;
			const onData = (chunk: Buffer) => {
				if (step === 0) {
					expect(chunk[0]).toBe(0x05);
					if (expected) {
						client.write(Buffer.from([0x05, 0x02]));
						step = 1;
					} else {
						client.write(Buffer.from([0x05, 0x00]));
						step = 2;
					}
					return;
				}
				if (step === 1) {
					const uLen = chunk[1];
					const user = chunk.subarray(2, 2 + uLen).toString("utf8");
					const pLen = chunk[2 + uLen];
					const pass = chunk.subarray(3 + uLen, 3 + uLen + pLen).toString("utf8");
					if (user === expected?.username && pass === expected?.password) {
						client.write(Buffer.from([0x01, 0x00]));
						step = 2;
					} else {
						client.write(Buffer.from([0x01, 0x01]));
						client.destroy();
					}
					return;
				}
				if (step === 2) {
					expect(chunk[0]).toBe(0x05);
					expect(chunk[1]).toBe(0x01);
					expect(chunk[3]).toBe(0x03); // 强制远端域名解析
					const len = chunk[4];
					const host = chunk.subarray(5, 5 + len).toString("utf8");
					const port = chunk.readUInt16BE(5 + len);
					requestedHosts.push(`${host}:${port}`);
					step = 3;
					client.off("data", onData);
					upstream = net.connect({ host: "127.0.0.1", port }, () => {
						openSockets.add(upstream!);
						upstream!.on("close", () => openSockets.delete(upstream!));
						client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
						client.pipe(upstream!);
						upstream!.pipe(client);
					});
					upstream.on("error", () => client.destroy());
				}
			};
			client.on("data", onData);
		});
		await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
		const addr = srv.address() as net.AddressInfo;
		servers.push({
			close: () => {
				for (const s of openSockets) s.destroy();
				return new Promise<void>((resolve) => srv.close(() => resolve()));
			},
		});
		return { port: addr.port, requestedHosts };
	}

	it("forwards HTTP requests with Basic Auth and opens CONNECT tunnels through HTTP proxy", async () => {
		const target = await startHttpTarget();
		const expectedAuth = `Basic ${Buffer.from("alice:secret", "utf8").toString("base64")}`;
		const proxy = await startMockHttpProxy(expectedAuth);

		const spec = {
			protocol: "http" as const,
			host: "127.0.0.1",
			port: proxy.port,
			username: "alice",
			password: "secret",
			url: `http://alice:secret@127.0.0.1:${proxy.port}`,
		};
		const proxyFetch = createProxyFetch(spec);

		const res = await proxyFetch(`http://127.0.0.1:${target.port}/rpc`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ ok: true }),
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			method: "POST",
			path: "/rpc",
			body: '{"ok":true}',
		});
		expect(proxy.hitUrls).toEqual([`http://127.0.0.1:${target.port}/rpc`]);

		const tunnel = await openHttpConnectTunnel(spec, "127.0.0.1", target.port);
		tunnel.destroy();
		expect(proxy.connectTargets).toEqual([`127.0.0.1:${target.port}`]);
	});

	it("forwards requests and SSE streams via SOCKS5 ATYP=0x03 with auth", async () => {
		const target = await startHttpTarget();
		const socks = await startMockSocks5Proxy({
			username: "u1",
			password: "p1",
		});

		const proxyFetch = createProxyFetch({
			protocol: "socks5",
			host: "127.0.0.1",
			port: socks.port,
			username: "u1",
			password: "p1",
			url: `socks5h://u1:p1@127.0.0.1:${socks.port}`,
		});

		const res = await proxyFetch(`http://remote-only.invalid:${target.port}/sse`);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("data: hello\n\n");
		expect(socks.requestedHosts).toEqual([`remote-only.invalid:${target.port}`]);
	});
});
