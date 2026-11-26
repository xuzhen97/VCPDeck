import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Socket } from "socket.io-client";
import { Events } from "@vcpdeck/shared";
import { PassThrough, Readable } from "node:stream";
import { createReadStream, createWriteStream } from "node:fs";

// 统一 mock platform，让 normPath 在任意 OS 上都用 Windows 小写规则
vi.mock("node:os", () => ({
	platform: vi.fn(() => "win32"),
	homedir: vi.fn(() => "C:\\Users\\test"),
}));

const mockFsPromises = vi.hoisted(() => ({
	stat: vi.fn(),
	lstat: vi.fn(),
	readlink: vi.fn(),
	realpath: vi.fn(async (p: string) => p),
	unlink: vi.fn(),
	rename: vi.fn(),
	open: vi.fn(),
	chmod: vi.fn(),
	chown: vi.fn(),
	cp: vi.fn(),
	readdir: vi.fn(),
	readFile: vi.fn(),
	writeFile: vi.fn(),
	mkdir: vi.fn(),
	rm: vi.fn(),
	access: vi.fn(),
}));
vi.mock("node:fs/promises", () => ({
	...mockFsPromises,
	default: mockFsPromises,
}));

vi.mock("node:fs", () => ({
	createReadStream: vi.fn(() => Readable.from([Buffer.from("hello")])),
	createWriteStream: vi.fn(() => new PassThrough()),
}));

import { getActiveTransferJobIds, handleTransfer } from "./transfer-handler.js";

function mockSocket() {
	const emit = vi.fn();
	return { emit } as unknown as Socket;
}

function exportJob(uploadKey = "uuid/a.txt") {
	return {
		jobId: "job-1",
		type: "file.export",
		payload: {
			path: "a.txt",
			rootDir: "C:\\root",
			uploadRef: {
				id: "f1",
				key: uploadKey,
				url: `/api/storage/upload/${uploadKey}?expires=1&sig=abc`,
				method: "PUT" as const,
				expiresAt: 1,
			},
		},
	};
}

function doneCalls(socket: Socket) {
	return vi
		.mocked(socket.emit)
		.mock.calls.filter(([event]) => event === Events.JOB_DONE) as Array<
		[string, { result: Record<string, unknown> }]
	>;
}

function progressCalls(socket: Socket) {
	return vi
		.mocked(socket.emit)
		.mock.calls.filter(([event]) => event === Events.JOB_PROGRESS) as Array<
		[string, { jobId: string; loaded: number; total: number }]
	>;
}

function errorCalls(socket: Socket) {
	return vi
		.mocked(socket.emit)
		.mock.calls.filter(([event]) => event === Events.JOB_DONE) as Array<
		[string, { error: { code: string; message: string } }]
	>;
}

function importJob(overwrite = false, direct = false) {
	return {
		jobId: "job-1",
		type: "file.import",
		payload: {
			rootDir: "C:\\root",
			targetPath: "a.txt",
			downloadRef: {
				id: "f1",
				key: "k",
				url: direct
					? "https://download.example/x"
					: "/api/storage/download/k?expires=0&sig=abc",
				method: "GET" as const,
				expiresAt: 0,
				direct,
			},
			size: 5,
			overwrite,
		},
	};
}

describe("handleTransfer file.export", () => {
	beforeEach(() => {
		// 每个用例恢复流 mock，避免上一个用例的分片读取实现污染整文件哈希。
		vi.mocked(createReadStream).mockReset();
		vi.mocked(createReadStream).mockImplementation(
			() => Readable.from([Buffer.from("hello")]) as never,
		);
		// mock fetch 必须消费 body，否则上传流（webStream）不会流动，
		// sha256/进度逻辑都不会执行
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockImplementation(
					async (_url: unknown, init?: { body?: unknown }) => {
						const body = init?.body as ReadableStream<Uint8Array> | undefined;
						if (body) {
							const reader = body.getReader();
							while (true) {
								const { done } = await reader.read();
								if (done) break;
							}
						}
						return {
							ok: true,
							json: async () => ({ key: "aliyun-fileid-123", size: 5 }),
						};
					},
				),
		);
		mockFsPromises.stat.mockResolvedValue({ size: 5 });
		mockFsPromises.unlink.mockResolvedValue(undefined);
		mockFsPromises.rename.mockResolvedValue(undefined);
		vi.mocked(createWriteStream).mockImplementation(
			() => new PassThrough() as never,
		);
	});

	it("回传 Server 返回的真实存储 key（阿里云盘 fileId），而非上传签名 key", async () => {
		const socket = mockSocket();
		await handleTransfer(exportJob(), socket);

		const [event, data] = doneCalls(socket)[0]!;
		expect(event).toBe(Events.JOB_DONE);
		expect(data.result).toMatchObject({
			fileId: "f1",
			key: "aliyun-fileid-123",
			size: 5,
		});
	});

	it("传输期间登记 Job id，结束后清理（供心跳租约对账）", async () => {
		const socket = mockSocket();
		const running = handleTransfer(exportJob(), socket);
		// 登记发生在第一个 await 之前：5 秒心跳能立刻看到这条租约
		expect(getActiveTransferJobIds()).toEqual(["job-1"]);

		await running;
		expect(getActiveTransferJobIds()).toEqual([]);
	});

	it("Server 未返回 key 时回退到 uploadRef.key（本地存储后端）", async () => {
		vi.mocked(fetch).mockResolvedValue({
			ok: true,
			json: async () => ({}),
		} as never);
		const socket = mockSocket();
		await handleTransfer(exportJob(), socket);

		const [, data] = doneCalls(socket)[0]!;
		expect(data.result.key).toBe("uuid/a.txt");
	});

	it("流结束时补报精确的总进度", async () => {
		const MB = 1024 * 1024;
		const total = MB + 7;
		vi.mocked(createReadStream).mockReturnValueOnce(
			Readable.from([
				Buffer.alloc(MB, 1),
				Buffer.alloc(7, 2),
			]) as unknown as import("node:fs").ReadStream,
		);
		mockFsPromises.stat.mockResolvedValue({ size: total });
		const socket = mockSocket();

		await handleTransfer(exportJob(), socket);

		const progress = progressCalls(socket);
		expect(progress.at(-1)?.[1]).toEqual({
			jobId: "job-1",
			loaded: total,
			total,
		});
	});

	it("上传流按节流上报 JOB_PROGRESS（每 1MB 增量）", async () => {
		const MB = 1024 * 1024;
		vi.mocked(createReadStream).mockReturnValueOnce(
			Readable.from([
				Buffer.alloc(MB, 1),
				Buffer.alloc(MB, 2),
				Buffer.alloc(MB, 3),
			]) as unknown as import("node:fs").ReadStream,
		);
		mockFsPromises.stat.mockResolvedValue({ size: 3 * MB });
		const socket = mockSocket();

		await handleTransfer(exportJob(), socket);

		const progress = progressCalls(socket);
		expect(progress.length).toBeGreaterThan(0);
		const first = progress[0]![1];
		expect(first.jobId).toBe("job-1");
		expect(first.loaded).toBe(MB);
		expect(first.total).toBe(3 * MB);
		// 1MB 阈值触发，节流内至少 2 次上报（第 1、2 MB）
		expect(progress.length).toBeGreaterThanOrEqual(2);
	});

	it("直传导出按服务端分片大小读取文件", async () => {
		const uploadedSizes: number[] = [];
		const fetcher = vi
			.fn()
			.mockImplementation(async (_url: unknown, init?: { body?: BodyInit }) => {
				if (init?.body instanceof ReadableStream) {
					const reader = init.body.getReader();
					let size = 0;
					while (true) {
						const chunk = await reader.read();
						if (chunk.done) break;
						size += chunk.value.byteLength;
					}
					uploadedSizes.push(size);
				}
				const call = fetcher.mock.calls.length;
				if (call === 1) {
					return {
						ok: true,
						json: async () => ({
							fileId: "aliyun-file",
							uploadId: "up-1",
							partSize: 8,
							parts: [
								{ partNumber: 1, url: "https://oss.example/p1" },
								{ partNumber: 2, url: "https://oss.example/p2" },
							],
						}),
					};
				}
				return { ok: true, json: async () => ({ key: "aliyun-file" }) };
			});
		vi.stubGlobal("fetch", fetcher);
		mockFsPromises.stat.mockResolvedValue({ size: 13 });
		vi.mocked(createReadStream).mockImplementation(
			((_path: unknown, options?: { start?: number; end?: number }) =>
				Readable.from([
					Buffer.alloc((options?.end ?? 0) - (options?.start ?? 0) + 1),
				]) as never) as never,
		);
		const socket = mockSocket();

		await handleTransfer(
			{
				...exportJob(),
				payload: {
					...exportJob().payload,
					uploadRef: {
						...exportJob().payload.uploadRef,
						url: "",
						direct: true,
					},
				},
			},
			socket,
		);

		expect(uploadedSizes).toEqual([8, 5]);
	});

	it("uploadRef.direct 时分片直传并完成导出会话", async () => {
		const fetcher = vi
			.fn()
			// 1) 协商导出直传会话
			.mockResolvedValueOnce({
				ok: true,
				json: async () => ({
					fileId: "aliyun-file",
					uploadId: "up-1",
					partSize: 5,
					parts: [{ partNumber: 1, url: "https://oss.example/p1" }],
				}),
			})
			// 2) PUT 分片到 OSS
			.mockResolvedValueOnce({ ok: true, json: async () => ({}) })
			// 3) 完成导出会话
			.mockResolvedValueOnce({
				ok: true,
				json: async () => ({ key: "aliyun-file" }),
			});
		vi.stubGlobal("fetch", fetcher);
		const socket = mockSocket();
		const job = exportJob();
		await handleTransfer(
			{
				...job,
				payload: {
					...job.payload,
					uploadRef: { ...job.payload.uploadRef, url: "", direct: true },
				},
			},
			socket,
		);

		expect(fetcher.mock.calls[0]?.[0]).toBe(
			"http://localhost:3001/api/files/client-export-sessions",
		);
		expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-vcpdeck-psk": "vcpdeck-dev-psk",
			},
		});
		expect(fetcher.mock.calls[1]?.[0]).toBe("https://oss.example/p1");
		expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
			method: "PUT",
			duplex: "half",
		});
		expect(fetcher.mock.calls[1]?.[1]?.headers).toEqual({
			"content-length": "5",
		});
		expect(fetcher.mock.calls[2]?.[0]).toBe(
			"http://localhost:3001/api/files/client-export-sessions/job-1/complete",
		);
		expect(fetcher.mock.calls[2]?.[1]).toMatchObject({
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-vcpdeck-psk": "vcpdeck-dev-psk",
			},
		});
		expect(doneCalls(socket)[0]?.[1].result).toMatchObject({
			fileId: "f1",
			key: "aliyun-file",
			size: 5,
		});
	});

	it("导出分片 403 时用 Client PSK续期并只向新 URL重试", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce({
				ok: true,
				json: async () => ({
					fileId: "aliyun-file",
					uploadId: "up-1",
					partSize: 5,
					parts: [{ partNumber: 1, url: "https://oss.example/old" }],
				}),
			})
			.mockResolvedValueOnce({ ok: false, status: 403 })
			.mockResolvedValueOnce({
				ok: true,
				json: async () => [
					{ partNumber: 1, url: "https://oss.example/new" },
				],
			})
			.mockResolvedValueOnce({ ok: true })
			.mockResolvedValueOnce({
				ok: true,
				json: async () => ({ key: "aliyun-file" }),
			});
		vi.stubGlobal("fetch", fetcher);
		const socket = mockSocket();
		const job = exportJob();

		await handleTransfer(
			{
				...job,
				payload: {
					...job.payload,
					uploadRef: { ...job.payload.uploadRef, url: "", direct: true },
				},
			},
			socket,
		);

		expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
			"http://localhost:3001/api/files/client-export-sessions",
			"https://oss.example/old",
			"http://localhost:3001/api/files/client-export-sessions/job-1/part-urls",
			"https://oss.example/new",
			"http://localhost:3001/api/files/client-export-sessions/job-1/complete",
		]);
		expect(fetcher.mock.calls[2]?.[1]).toMatchObject({
			method: "POST",
			headers: expect.objectContaining({
				"x-vcpdeck-psk": "vcpdeck-dev-psk",
			}),
		});
		expect(fetcher.mock.calls[1]?.[1]?.headers).toEqual({
			"content-length": "5",
		});
		expect(fetcher.mock.calls[3]?.[1]?.headers).toEqual({
			"content-length": "5",
		});
		expect(doneCalls(socket)[0]?.[1].result).toMatchObject({
			key: "aliyun-file",
			size: 5,
			sha256:
				"2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
		});
	});
	it("大文件分片串行 PUT，避免并发被 OSS 以 400 拒绝", async () => {
		const partSize = 5;
		const size = 15;
		let inFlight = 0;
		let maxInFlight = 0;
		const uploadedParts: number[] = [];
		const fetcher = vi.fn(
			async (
				input: unknown,
				init?: { body?: unknown; headers?: Record<string, string> },
			) => {
				const url = String(input);
				if (url.endsWith("/client-export-sessions")) {
					return {
						ok: true,
						json: async () => ({
							fileId: "aliyun-file",
							uploadId: "up-1",
							partSize,
							parts: [
								{ partNumber: 1, url: "https://oss.example/1" },
								{ partNumber: 2, url: "https://oss.example/2" },
								{ partNumber: 3, url: "https://oss.example/3" },
							],
						}),
					};
				}
				if (url.endsWith("/complete")) {
					return { ok: true, json: async () => ({ key: "aliyun-file" }) };
				}
				inFlight += 1;
				maxInFlight = Math.max(maxInFlight, inFlight);
				if (inFlight > 1) {
					inFlight -= 1;
					return {
						ok: false,
						status: 400,
						text: async () =>
							"<Error><Code>ConcurrentUpload</Code><Message>parallel part upload is not supported</Message><RequestId>req-concurrent</RequestId></Error>",
					};
				}
				expect(init?.headers).toEqual({ "content-length": "5" });
				const body = init?.body as ReadableStream<Uint8Array>;
				const reader = body.getReader();
				while (true) {
					const { done } = await reader.read();
					if (done) break;
				}
				await new Promise((resolve) => setTimeout(resolve, 5));
				inFlight -= 1;
				uploadedParts.push(Number(new URL(url).pathname.slice(1)));
				return { ok: true };
			},
		);
		vi.stubGlobal("fetch", fetcher);
		mockFsPromises.stat.mockResolvedValue({ size });
		vi.mocked(createReadStream).mockImplementation(
			((_path: unknown, options?: { start?: number; end?: number }) => {
				if (options?.start === undefined) {
					return Readable.from([Buffer.from("hello")]);
				}
				return Readable.from([
					Buffer.alloc((options.end ?? 0) - options.start + 1, options.start),
				]);
			}) as never,
		);
		const socket = mockSocket();
		const job = exportJob();

		await handleTransfer(
			{
				...job,
				payload: {
					...job.payload,
					uploadRef: { ...job.payload.uploadRef, url: "", direct: true },
				},
			},
			socket,
		);

		expect(maxInFlight).toBe(1);
		expect(uploadedParts).toEqual([1, 2, 3]);
		expect(progressCalls(socket).at(-1)?.[1].loaded).toBe(size);
		expect(doneCalls(socket)[0]?.[1].result).toMatchObject({
			fileId: "f1",
			key: "aliyun-file",
			size,
		});
	});

	it("分片 400 时保留 OSS Code/Message/RequestId，且不重试", async () => {
		let calls = 0;
		const fetcher = vi.fn(
			async (_input: unknown, init?: { body?: unknown }) => {
				calls += 1;
				if (calls === 1) {
					return {
						ok: true,
						json: async () => ({
							fileId: "aliyun-file",
							uploadId: "up-1",
							partSize: 5,
							parts: [{ partNumber: 1, url: "https://oss.example/1" }],
						}),
					};
				}
				const body = init?.body as ReadableStream<Uint8Array> | undefined;
				if (body) {
					const reader = body.getReader();
					while (true) {
						const { done } = await reader.read();
						if (done) break;
					}
				}
				return {
					ok: false,
					status: 400,
					text: async () =>
						"<Error><Code>InvalidArgument</Code><Message>Part size mismatch</Message><RequestId>req-400</RequestId></Error>",
				};
			},
		);
		vi.stubGlobal("fetch", fetcher);
		const socket = mockSocket();
		const job = exportJob();

		await handleTransfer(
			{
				...job,
				payload: {
					...job.payload,
					uploadRef: { ...job.payload.uploadRef, url: "", direct: true },
				},
			},
			socket,
		);

		expect(fetcher).toHaveBeenCalledTimes(2);
		const error = errorCalls(socket)[0]?.[1].error;
		expect(error.code).toBe("IO_ERROR");
		expect(error.message).toContain("HTTP 400");
		expect(error.message).toContain("InvalidArgument");
		expect(error.message).toContain("Part size mismatch");
		expect(error.message).toContain("RequestId=req-400");
	});

	it("file.export 拒绝非普通文件并返回 UNSUPPORTED_FILE_TYPE", async () => {
		mockFsPromises.stat.mockResolvedValue({
			size: 0,
			isFile: () => false,
		});
		const socket = mockSocket();

		await handleTransfer(exportJob(), socket);

		expect(errorCalls(socket)[0]?.[1].error.code).toBe(
			"UNSUPPORTED_FILE_TYPE",
		);
	});

	it("file.export purpose=preview 超过 50 MiB 上限返回 SIZE_EXCEEDED", async () => {
		mockFsPromises.stat.mockResolvedValue({
			size: 51 * 1024 * 1024,
			isFile: () => true,
		});
		const socket = mockSocket();
		const job = exportJob();

		await handleTransfer(
			{ ...job, payload: { ...job.payload, purpose: "preview" } },
			socket,
		);

		expect(errorCalls(socket)[0]?.[1].error.code).toBe("SIZE_EXCEEDED");
	});
});

describe("handleTransfer file.import", () => {
	beforeEach(() => {
		mockFsPromises.stat.mockClear();
		mockFsPromises.unlink.mockClear();
		mockFsPromises.rename.mockClear();
		mockFsPromises.stat.mockResolvedValue(null);
		vi.mocked(fetch).mockResolvedValue({
			ok: true,
			body: Readable.toWeb(Readable.from([Buffer.from("hello")])),
		} as never);
	});

	it("默认不覆盖已有文件并返回 PATH_CONFLICT", async () => {
		mockFsPromises.stat.mockResolvedValue({ isDirectory: () => false });
		const socket = mockSocket();

		await handleTransfer(importJob(false), socket);

		expect(errorCalls(socket)[0]?.[1].error).toEqual({
			code: "PATH_CONFLICT",
			message: "Destination exists; set overwrite=true",
		});
		expect(mockFsPromises.rename).not.toHaveBeenCalled();
	});

	it("overwrite=true 时替换已有文件并返回实际大小", async () => {
		mockFsPromises.stat.mockResolvedValue({ isDirectory: () => false });
		const socket = mockSocket();

		await handleTransfer(importJob(true), socket);

		expect(mockFsPromises.unlink).toHaveBeenCalledWith("C:/root/a.txt");
		expect(mockFsPromises.rename).toHaveBeenCalledWith(
			expect.stringContaining("a.txt.vcpdeck-tmp-"),
			"C:/root/a.txt",
		);
		expect(doneCalls(socket)[0]?.[1].result).toMatchObject({
			key: "k",
			size: 5,
		});
	});

	it("实际字节数与声明 size 不符时报 IO_ERROR 并清理临时文件", async () => {
		const socket = mockSocket();
		const job = importJob(false);
		await handleTransfer(
			{ ...job, payload: { ...job.payload, size: 999 } },
			socket,
		);

		expect(errorCalls(socket)[0]?.[1].error.code).toBe("IO_ERROR");
		expect(mockFsPromises.rename).not.toHaveBeenCalled();
		expect(mockFsPromises.unlink).toHaveBeenCalledWith(
			expect.stringContaining("a.txt.vcpdeck-tmp-"),
		);
	});

	it("downloadRef.direct 时直连外部 URL 且只校验 size", async () => {
		vi.mocked(fetch).mockClear();
		const socket = mockSocket();
		await handleTransfer(importJob(false, true), socket);

		expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
			"https://download.example/x",
		);
		expect(doneCalls(socket)[0]?.[1].result).toMatchObject({
			key: "k",
			size: 5,
		});
	});

	it("拒绝非 Server 同源的绝对下载 URL", async () => {
		vi.mocked(fetch).mockClear();
		const socket = mockSocket();
		const job = importJob(false);
		await handleTransfer(
			{
				...job,
				payload: {
					...job.payload,
					downloadRef: {
						...job.payload.downloadRef,
						url: "http://evil.example/steal",
					},
				},
			},
			socket,
		);

		expect(errorCalls(socket)[0]?.[1].error.code).toBe("IO_ERROR");
		expect(vi.mocked(fetch)).not.toHaveBeenCalled();
	});

	it("下载写入阶段补报精确进度", async () => {
		const socket = mockSocket();
		await handleTransfer(importJob(false), socket);

		expect(progressCalls(socket).at(-1)?.[1]).toEqual({
			jobId: "job-1",
			loaded: 5,
			total: 5,
		});
	});
});
