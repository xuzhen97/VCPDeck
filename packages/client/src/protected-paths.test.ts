import { describe, expect, it } from "vitest";
import { FileErrorCode } from "@vcpdeck/shared";
import { assertNotProtectedPath, isProtectedPath } from "./protected-paths.js";

describe("protected-paths", () => {
	it("拦截 Linux 根目录、系统顶层目录及 Client 受管目录", () => {
		expect(isProtectedPath("/", "linux")).toBe(true);
		expect(isProtectedPath("/etc", "linux")).toBe(true);
		expect(isProtectedPath("/etc/", "linux")).toBe(true);
		expect(isProtectedPath("/opt/vcpdeck", "linux")).toBe(true);
		expect(isProtectedPath("/var", "linux")).toBe(true);
		expect(isProtectedPath("/root", "linux")).toBe(true);

		expect(() => assertNotProtectedPath("/etc", "delete", "linux")).toThrow(
			expect.objectContaining({ code: FileErrorCode.PROTECTED_PATH }),
		);
		expect(() => assertNotProtectedPath("/opt/vcpdeck", "move", "linux")).toThrow(
			expect.objectContaining({ code: FileErrorCode.PROTECTED_PATH }),
		);
	});

	it("允许操作 Linux 受保护目录内部的具体文件与子目录", () => {
		expect(isProtectedPath("/etc/nginx/conf.d/site.conf", "linux")).toBe(false);
		expect(isProtectedPath("/home/alice/work", "linux")).toBe(false);
		expect(isProtectedPath("/var/log/app.log", "linux")).toBe(false);
		expect(isProtectedPath("/tmp/test-dir", "linux")).toBe(false);
		expect(() =>
			assertNotProtectedPath("/etc/nginx/conf.d/site.conf", "delete", "linux"),
		).not.toThrow();
	});

	it("拦截 Windows 盘符根、系统目录及 Client 受管目录", () => {
		expect(isProtectedPath("C:\\", "win32")).toBe(true);
		expect(isProtectedPath("D:\\", "win32")).toBe(true);
		expect(isProtectedPath("C:\\Windows", "win32")).toBe(true);
		expect(isProtectedPath("c:\\windows\\system32\\", "win32")).toBe(true);
		expect(isProtectedPath("C:\\ProgramData\\VCPDeck", "win32")).toBe(true);
		expect(isProtectedPath("C:\\Users", "win32")).toBe(true);

		expect(() => assertNotProtectedPath("C:\\Windows", "delete", "win32")).toThrow(
			expect.objectContaining({ code: FileErrorCode.PROTECTED_PATH }),
		);
	});

	it("允许操作 Windows 受保护目录内部的具体文件与子目录", () => {
		expect(isProtectedPath("C:\\Users\\alice\\notes.txt", "win32")).toBe(false);
		expect(isProtectedPath("D:\\projects\\app", "win32")).toBe(false);
		expect(() =>
			assertNotProtectedPath("C:\\Users\\alice\\temp", "delete", "win32"),
		).not.toThrow();
	});
});
