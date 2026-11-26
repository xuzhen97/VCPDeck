import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { FileErrorCode } from "@vcpdeck/shared";
import { FsHelperClient } from "./fs-helper-client.js";

const HELPER_BOOTSTRAP = resolve(__dirname, "../dist/index.js");

describe("FsHelperClient 真实子进程 IPC", () => {
	let rootDir: string;

	beforeEach(() => {
		rootDir = mkdtempSync(join(tmpdir(), "vcpdeck-helper-test-"));
	});

	afterEach(() => {
		rmSync(rootDir, { recursive: true, force: true });
	});

	it("支持 NDJSON RPC 读写、硬红线拦截、分块读写及优雅停机", async () => {
		// 使用 tsx/node 直接加载 src/index.ts 或编译后的 dist；Vitest 环境下用 vite-node/tsx 可能不在 PATH，
		// 改用 node --import 或内联加载编译产物前先走 esbuild/tsx? 检查 dist 是否可用：
		// 为使单测零前置构建依赖，通过 node -e 引导或直接检测 dist/index.js：
		// 这里用 node --experimental-strip-types (Node 24 原生支持 TS!) 运行最小引导调用 runFsHelperMain。
		const helperEntry = resolve(__dirname, "./fs-helper.ts");
		const tsxCli = resolve(__dirname, "../../../node_modules/tsx/dist/cli.mjs");
		const runnerScript = join(rootDir, "run-helper.ts");
		writeFileSync(
			runnerScript,
			`import { runFsHelperMain } from ${JSON.stringify(helperEntry)};\nvoid runFsHelperMain();\n`,
		);

		const client = new FsHelperClient({
			spawnSpec: () => ({
				command: process.execPath,
				args: [tsxCli, runnerScript, "--fs-helper"],
			}),
			requestTimeoutMs: 10_000,
		});

		try {
			const ping = await client.call<{
				executionContext: { mode: string; runAs: string };
			}>("ping");
			expect(["sudo-helper", "process", "windows-system"]).toContain(
				ping.executionContext.mode,
			);
			expect(ping.executionContext.runAs.length).toBeGreaterThan(0);

			await client.call("writeText", {
				rootDir,
				path: "config.json",
				content: '{"ok":true}',
				createOnly: true,
			});

			const readRes = await client.call<{ content: string }>("readText", {
				rootDir,
				path: "config.json",
			});
			expect(readRes.content).toBe('{"ok":true}');

			// 流式 importBegin / importChunk / importCommit
			const { sessionId } = await client.call<{ sessionId: string }>(
				"importBegin",
				{ rootDir, targetPath: "stream.bin" },
			);
			await client.call("importChunk", {
				sessionId,
				dataBase64: Buffer.from("hello-").toString("base64"),
			});
			await client.call("importChunk", {
				sessionId,
				dataBase64: Buffer.from("world").toString("base64"),
			});
			await client.call("importCommit", {
				sessionId,
				rootDir,
				targetPath: "stream.bin",
				expectedSize: 11,
				overwrite: false,
			});
			expect(readFileSync(join(rootDir, "stream.bin"), "utf8")).toBe(
				"hello-world",
			);

			// 流式 exportStat / readChunk
			const st = await client.call<{ size: number }>("exportStat", {
				rootDir,
				path: "stream.bin",
			});
			expect(st.size).toBe(11);
			const chunk = await client.call<{ dataBase64: string; bytesRead: number }>(
				"readChunk",
				{ rootDir, path: "stream.bin", offset: 6, length: 5 },
			);
			expect(Buffer.from(chunk.dataBase64, "base64").toString("utf8")).toBe(
				"world",
			);

			// 关键路径硬保护红线（按宿主平台选择核心系统目录，绝不真实删除）
			const protectedTarget =
				process.platform === "win32"
					? { rootDir: "C:\\", path: "Windows" }
					: { rootDir: "/", path: "etc" };
			await expect(
				client.call("delete", {
					...protectedTarget,
					recursive: true,
				}),
			).rejects.toMatchObject({ code: FileErrorCode.PROTECTED_PATH });
		} finally {
			await client.shutdown();
		}
		void HELPER_BOOTSTRAP;
	});
});
