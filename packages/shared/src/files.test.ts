import { describe, expect, it } from "vitest";
import {
	FILE_RANGE_MAX_BYTES,
	FILE_TEXT_MAX_BYTES,
	parseFileJobPayload,
} from "./files.js";

describe("parseFileJobPayload", () => {
	it("接受合法的 file.roots 与基础文件载荷", () => {
		expect(parseFileJobPayload("file.roots", {})).toEqual({});
		expect(
			parseFileJobPayload("file.list", { rootDir: "/", path: "etc" }),
		).toEqual({ rootDir: "/", path: "etc" });
		expect(
			parseFileJobPayload("file.readText", {
				rootDir: "/",
				path: "etc/hosts",
				maxBytes: 1024,
			}),
		).toEqual({ rootDir: "/", path: "etc/hosts", maxBytes: 1024 });
		expect(
			parseFileJobPayload("file.readRange", {
				rootDir: "/",
				path: "var/log/syslog",
				offset: 0,
				length: 4096,
				fromEnd: true,
			}),
		).toEqual({
			rootDir: "/",
			path: "var/log/syslog",
			offset: 0,
			length: 4096,
			fromEnd: true,
		});
		expect(
			parseFileJobPayload("file.writeText", {
				rootDir: "/",
				path: "etc/test.conf",
				content: "ok=1\n",
				expectedMtimeMs: 12345,
				force: false,
				createOnly: true,
			}),
		).toEqual({
			rootDir: "/",
			path: "etc/test.conf",
			content: "ok=1\n",
			expectedMtimeMs: 12345,
			force: false,
			createOnly: true,
		});
	});

	it("拒绝未知字段、空字节与非法路径", () => {
		expect(() => parseFileJobPayload("file.roots", { extra: 1 })).toThrow(
			/unknown field/i,
		);
		expect(() =>
			parseFileJobPayload("file.list", { rootDir: "/", path: "a\0b" }),
		).toThrow(/valid non-empty path/);
		expect(() =>
			parseFileJobPayload("file.delete", { rootDir: "", path: "tmp" }),
		).toThrow(/rootDir/);
		expect(() =>
			parseFileJobPayload("file.move", {
				rootDir: "/",
				source: "a",
				destination: "b",
				overwrite: "yes",
			}),
		).toThrow(/boolean/);
	});

	it("校验读写大小硬上限", () => {
		expect(() =>
			parseFileJobPayload("file.readText", {
				rootDir: "/",
				path: "a",
				maxBytes: FILE_TEXT_MAX_BYTES + 1,
			}),
		).toThrow(/maxBytes/);
		expect(() =>
			parseFileJobPayload("file.readRange", {
				rootDir: "/",
				path: "a",
				length: FILE_RANGE_MAX_BYTES + 1,
			}),
		).toThrow(/length/);
		expect(() =>
			parseFileJobPayload("file.writeText", {
				rootDir: "/",
				path: "a",
				content: "a".repeat(FILE_TEXT_MAX_BYTES + 1),
			}),
		).toThrow(/exceeds maximum/);
	});

	it("区分 file.export/import 的 request 与 dispatch 阶段字段", () => {
		expect(() =>
			parseFileJobPayload(
				"file.export",
				{
					rootDir: "/",
					path: "a.png",
					purpose: "preview",
					uploadRef: {
						id: "f1",
						key: "k1",
						url: "/api/storage/upload/k1",
						method: "PUT",
						expiresAt: 1,
					},
				},
				"request",
			),
		).toThrow(/unknown field/);

		expect(
			parseFileJobPayload(
				"file.export",
				{
					rootDir: "/",
					path: "a.png",
					purpose: "preview",
					uploadRef: {
						id: "f1",
						key: "k1",
						url: "/api/storage/upload/k1",
						method: "PUT",
						expiresAt: 1,
					},
				},
				"dispatch",
			),
		).toMatchObject({ path: "a.png", purpose: "preview" });

		expect(
			parseFileJobPayload(
				"file.import",
				{
					rootDir: "D:\\",
					targetPath: "a.txt",
					fileId: "f1",
					overwrite: true,
					storageKind: "local",
					size: 5,
					downloadRef: {
						id: "f1",
						key: "k",
						url: "/api/storage/download/k",
						method: "GET",
						expiresAt: 0,
					},
				},
				"dispatch",
			),
		).toMatchObject({ targetPath: "a.txt", size: 5 });
	});
});
