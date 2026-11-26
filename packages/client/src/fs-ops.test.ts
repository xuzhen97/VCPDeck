import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	chmodSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
	mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FileErrorCode } from "@vcpdeck/shared";
import {
	deleteFile,
	listFiles,
	moveFile,
	readRangeFile,
	readTextFile,
	resolveSafePath,
	writeTextFile,
} from "./fs-ops.js";

describe("fs-ops (真实临时目录集成测试)", () => {
	let rootDir: string;

	beforeEach(() => {
		rootDir = mkdtempSync(join(tmpdir(), "vcpdeck-fs-ops-"));
	});

	afterEach(() => {
		rmSync(rootDir, { recursive: true, force: true });
	});

	it("resolveSafePath 拒绝符号链接越界逃逸，不吞掉异常", async () => {
		const outside = mkdtempSync(join(tmpdir(), "vcpdeck-outside-"));
		writeFileSync(join(outside, "secret.txt"), "top-secret");
		try {
			let linkCreated = false;
			try {
				symlinkSync(
					join(outside, "secret.txt"),
					join(rootDir, "escape.txt"),
					"file",
				);
				linkCreated = true;
			} catch {
				// Windows 非管理员若无 symlink 权限则跳过 symlink 创建用例
			}
			if (linkCreated) {
				await expect(resolveSafePath(rootDir, "escape.txt")).rejects.toMatchObject({
					code: FileErrorCode.PATH_NOT_ALLOWED,
				});
			}
		} finally {
			rmSync(outside, { recursive: true, force: true });
		}
	});

	it("resolveSafePath 在 allowRoot=false 时拒绝直接操作根路径自身", async () => {
		await expect(
			resolveSafePath(rootDir, ".", { allowRoot: false }),
		).rejects.toMatchObject({
			code: FileErrorCode.PATH_NOT_ALLOWED,
		});
	});

	it("listFiles 使用 lstat 保留失效符号链接与元数据", async () => {
		writeFileSync(join(rootDir, "hello.txt"), "world");
		let brokenCreated = false;
		try {
			symlinkSync(join(rootDir, "missing-target"), join(rootDir, "broken-link"));
			brokenCreated = true;
		} catch {
			// Windows 无权限时跳过
		}

		const res = await listFiles(rootDir, ".");
		const hello = res.entries.find((e) => e.name === "hello.txt");
		expect(hello).toMatchObject({
			name: "hello.txt",
			kind: "file",
			size: 5,
		});
		expect(typeof hello?.mtimeMs).toBe("number");

		if (brokenCreated) {
			const broken = res.entries.find((e) => e.name === "broken-link");
			expect(broken).toMatchObject({
				name: "broken-link",
				isSymlink: true,
				brokenSymlink: true,
			});
		}
	});

	it("readTextFile 识别二进制文件与换行风格", async () => {
		writeFileSync(join(rootDir, "dos.txt"), "a\r\nb\r\n");
		writeFileSync(join(rootDir, "image.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

		const txt = await readTextFile(rootDir, "dos.txt");
		expect(txt.isBinary).toBe(false);
		expect(txt.lineEnding).toBe("crlf");
		expect(txt.content).toBe("a\r\nb\r\n");

		const bin = await readTextFile(rootDir, "image.png");
		expect(bin.isBinary).toBe(true);
		expect(bin.content).toBe("");
		expect(bin.mimeGuess).toBe("image/png");
	});

	it("readRangeFile 支持尾部读取与 UTF-8 边界对齐", async () => {
		const content = "前导内容\n" + "line-0123456789\n".repeat(100) + "末尾中文记录";
		writeFileSync(join(rootDir, "app.log"), content, "utf8");

		const tail = await readRangeFile(rootDir, "app.log", {
			fromEnd: true,
			length: 64,
		});
		expect(tail.hasMoreBefore).toBe(true);
		expect(tail.hasMoreAfter).toBe(false);
		expect(tail.content).toContain("末尾中文记录");
		expect(tail.content).not.toContain("\uFFFD");

		const prev = await readRangeFile(rootDir, "app.log", {
			offset: 0,
			length: 32,
		});
		expect(prev.offset).toBe(0);
		expect(prev.hasMoreAfter).toBe(true);
		expect(prev.content).toContain("前导内容");
	});

	it("writeTextFile 支持 createOnly、并发 mtime 冲突保护并保留权限", async () => {
		await writeTextFile(rootDir, "new.conf", {
			content: "k=1\n",
			createOnly: true,
		});
		await expect(
			writeTextFile(rootDir, "new.conf", {
				content: "k=2\n",
				createOnly: true,
			}),
		).rejects.toMatchObject({ code: FileErrorCode.PATH_CONFLICT });

		const initial = await readTextFile(rootDir, "new.conf");
		if (process.platform !== "win32") {
			chmodSync(join(rootDir, "new.conf"), 0o600);
		}
		// 模拟磁盘已被其他进程修改
		await new Promise((r) => setTimeout(r, 15));
		writeFileSync(join(rootDir, "new.conf"), "k=external\n");

		await expect(
			writeTextFile(rootDir, "new.conf", {
				content: "k=mine\n",
				expectedMtimeMs: initial.mtimeMs,
			}),
		).rejects.toMatchObject({ code: FileErrorCode.FILE_MODIFIED });

		await writeTextFile(rootDir, "new.conf", {
			content: "k=forced\n",
			expectedMtimeMs: initial.mtimeMs,
			force: true,
		});
		expect(readFileSync(join(rootDir, "new.conf"), "utf8")).toBe("k=forced\n");
		if (process.platform !== "win32") {
			expect(statSync(join(rootDir, "new.conf")).mode & 0o777).toBe(0o600);
		}
	});

	it("moveFile 与 deleteFile 支持常规重命名与目录递归删除", async () => {
		mkdirSync(join(rootDir, "dir-a"));
		writeFileSync(join(rootDir, "dir-a", "a.txt"), "1");
		await moveFile(rootDir, "dir-a", "dir-b", false);
		expect(readFileSync(join(rootDir, "dir-b", "a.txt"), "utf8")).toBe("1");

		await expect(deleteFile(rootDir, "dir-b", false)).rejects.toMatchObject({
			code: FileErrorCode.PATH_CONFLICT,
		});
		await deleteFile(rootDir, "dir-b", true);
		const listed = await listFiles(rootDir, ".");
		expect(listed.entries).toEqual([]);
	});
});
