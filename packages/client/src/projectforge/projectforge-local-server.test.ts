import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROJECTFORGE_ERROR_CODES } from "@vcpdeck/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectForgeHost } from "./projectforge-host.js";
import { ProjectForgeLocalAuthStore } from "./projectforge-local-auth.js";
import { ProjectForgeLocalServer } from "./projectforge-local-server.js";

describe("ProjectForgeLocalAuthStore & ProjectForgeLocalServer", () => {
	const cleanups: Array<() => Promise<void> | void> = [];

	afterEach(async () => {
		while (cleanups.length > 0) {
			const fn = cleanups.pop();
			await fn?.();
		}
	});

	it("persists synced token and prefers env override", () => {
		const dir = mkdtempSync(join(tmpdir(), "vcp-pf-auth-"));
		cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
		const authFile = join(dir, "local-auth.json");

		const store = new ProjectForgeLocalAuthStore({ filePath: authFile, env: {} });
		expect(store.verifyAuthorizationHeader("Bearer anything")).toEqual({
			ok: false,
			reason: "not_configured",
		});

		const syncedToken = "vcp_pf_cluster_token_synced_123456";
		store.applySyncedPayload({
			version: 2,
			token: syncedToken,
			updatedAt: "2026-12-14T09:00:00.000Z",
		});

		// 新实例离线启动也能加载磁盘缓存
		const reloaded = new ProjectForgeLocalAuthStore({
			filePath: authFile,
			env: {},
		});
		expect(reloaded.verifyAuthorizationHeader(`Bearer ${syncedToken}`)).toEqual({
			ok: true,
			source: "synced",
			version: 2,
		});
		expect(reloaded.verifyAuthorizationHeader("Bearer wrong-token")).toEqual({
			ok: false,
			reason: "unauthorized",
		});

		const envToken = "vcp_pf_env_override_token_987654";
		const withEnv = new ProjectForgeLocalAuthStore({
			filePath: authFile,
			env: { VCPDECK_PF_LOCAL_TOKEN: envToken },
		});
		expect(withEnv.verifyAuthorizationHeader(`Bearer ${envToken}`)).toEqual({
			ok: true,
			source: "env",
			version: 0,
		});
		expect(withEnv.verifyAuthorizationHeader(`Bearer ${syncedToken}`)).toEqual({
			ok: false,
			reason: "unauthorized",
		});
	});

	it("serves /health and /pf/invoke over 127.0.0.1 with Origin & Bearer guards", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vcp-pf-srv-"));
		cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
		const authFile = join(dir, "local-auth.json");
		const endpointFile = join(dir, "local-endpoint.json");

		const authStore = new ProjectForgeLocalAuthStore({
			filePath: authFile,
			env: {},
		});
		const invokeMock = vi.fn(async (command: string, params: unknown) => ({
			data: { echoed: command, params },
			syncPayload: {
				protocolVersion: 1 as const,
				full: false,
				projects: [],
			},
		}));
		const fakeHost = {
			probe: () => ({
				available: true,
				protocolVersion: 1,
				binaryFound: true,
				workspaceCount: 1,
			}),
			invoke: invokeMock,
		} as unknown as ProjectForgeHost;
		const onSyncPayload = vi.fn();

		const server = new ProjectForgeLocalServer({
			clientId: "win-local",
			host: fakeHost,
			authStore,
			port: 0,
			endpointFilePath: endpointFile,
			onSyncPayload,
		});
		cleanups.push(() => server.stop());
		const port = await server.start();

		// 发现文件存在且不含 Token
		const pointer = JSON.parse(readFileSync(endpointFile, "utf8")) as Record<
			string,
			unknown
		>;
		expect(pointer.port).toBe(port);
		expect(pointer.host).toBe("127.0.0.1");
		expect(pointer.token).toBeUndefined();

		const base = `http://127.0.0.1:${port}`;

		// 带 Origin 的浏览器跨域请求必须 403
		const originRes = await fetch(`${base}/health`, {
			headers: { Origin: "http://evil.example" },
		});
		expect(originRes.status).toBe(403);

		// 尚未同步 Token 时返回 503 PF_LOCAL_AUTH_NOT_READY
		const notReadyRes = await fetch(`${base}/health`, {
			headers: { Authorization: "Bearer vcp_pf_123456789012345678901234" },
		});
		expect(notReadyRes.status).toBe(503);
		const notReadyBody = (await notReadyRes.json()) as {
			error: { code: string };
		};
		expect(notReadyBody.error.code).toBe(
			PROJECTFORGE_ERROR_CODES.LOCAL_AUTH_NOT_READY,
		);

		// 同步集群 Token 后无需重启即刻生效
		const token1 = "vcp_pf_cluster_token_v1_abcdefg";
		authStore.applySyncedPayload({
			version: 1,
			token: token1,
			updatedAt: "2026-12-14T09:00:00.000Z",
		});

		const unauthRes = await fetch(`${base}/health`, {
			headers: { Authorization: "Bearer wrong" },
		});
		expect(unauthRes.status).toBe(401);

		const healthRes = await fetch(`${base}/health`, {
			headers: { Authorization: `Bearer ${token1}` },
		});
		expect(healthRes.status).toBe(200);
		const healthJson = (await healthRes.json()) as {
			ok: boolean;
			clientId: string;
			authVersion: number;
		};
		expect(healthJson.ok).toBe(true);
		expect(healthJson.clientId).toBe("win-local");
		expect(healthJson.authVersion).toBe(1);

		const invokeRes = await fetch(`${base}/pf/invoke`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${token1}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				command: "ListWorkspaces",
				params: {},
				actorName: "alice",
			}),
		});
		expect(invokeRes.status).toBe(200);
		const invokeJson = (await invokeRes.json()) as {
			ok: boolean;
			data: { echoed: string };
		};
		expect(invokeJson.ok).toBe(true);
		expect(invokeJson.data.echoed).toBe("ListWorkspaces");
		expect(invokeMock).toHaveBeenCalledWith("ListWorkspaces", {}, "alice");
		expect(onSyncPayload).toHaveBeenCalledTimes(1);

		// 轮换 Token 后旧 Token 立即失效，新 Token 立即生效
		const token2 = "vcp_pf_cluster_token_v2_hijklmn";
		authStore.applySyncedPayload({
			version: 2,
			token: token2,
			updatedAt: "2026-12-14T09:05:00.000Z",
		});
		const oldTokenRes = await fetch(`${base}/health`, {
			headers: { Authorization: `Bearer ${token1}` },
		});
		expect(oldTokenRes.status).toBe(401);
		const newTokenRes = await fetch(`${base}/health`, {
			headers: { Authorization: `Bearer ${token2}` },
		});
		expect(newTokenRes.status).toBe(200);

		await server.stop();
		expect(existsSync(endpointFile)).toBe(false);
	});
});
