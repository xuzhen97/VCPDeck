import { describe, expect, it, vi } from "vitest";
import { FILE_TEXT_MAX_BYTES } from "@vcpdeck/shared";
import { createFilesApi } from "./files.js";

describe("files API", () => {
	it("轻量操作使用快速轮询退避，新增 rootsInfo / readRange / createFile 与 preview export", async () => {
		const request = vi.fn();
		const create = vi.fn().mockResolvedValue({ jobId: "j1", status: "pending", type: "file.list" });
		const wait = vi.fn().mockResolvedValue({
			jobId: "j1",
			status: "done",
			result: {
				roots: ["/"],
				shortcuts: [{ label: "系统配置", rootDir: "/", path: "etc" }],
				executionContext: { elevated: true, mode: "sudo-helper", runAs: "root" },
			},
		});
		const files = createFilesApi({ request } as never, { create, wait } as never);

		const info = await files.rootsInfo("c1");
		expect(info.executionContext?.runAs).toBe("root");
		expect(wait).toHaveBeenCalledWith(
			"j1",
			expect.objectContaining({ delays: [80, 150, 300, 600, 1000, 2000] }),
		);

		await files.readText("c1", "/", "etc/hosts");
		expect(create).toHaveBeenLastCalledWith(
			{
				clientId: "c1",
				type: "file.readText",
				payload: { rootDir: "/", path: "etc/hosts", maxBytes: FILE_TEXT_MAX_BYTES },
			},
			undefined,
		);

		await files.createFile("c1", { rootDir: "/", path: "tmp/a.txt", content: "hi" });
		expect(create).toHaveBeenLastCalledWith(
			{
				clientId: "c1",
				type: "file.writeText",
				payload: {
					rootDir: "/",
					path: "tmp/a.txt",
					content: "hi",
					createOnly: true,
				},
			},
			undefined,
		);

		await files.readRange("c1", { rootDir: "/", path: "var/log/a.log", fromEnd: true, length: 65536 });
		expect(create).toHaveBeenLastCalledWith(
			{
				clientId: "c1",
				type: "file.readRange",
				payload: { rootDir: "/", path: "var/log/a.log", fromEnd: true, length: 65536 },
			},
			undefined,
		);

		await files.export("c1", { rootDir: "/", path: "tmp/a.png", purpose: "preview" });
		expect(wait).toHaveBeenLastCalledWith("j1", { signal: undefined });
	});
});
