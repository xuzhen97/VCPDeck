import { describe, expect, it } from "vitest";
import { FileEphemeralStoreService } from "./file-ephemeral-store.service.js";

describe("FileEphemeralStoreService", () => {
	it("暂存并消费写入正文，支持 TTL 过期淘汰", () => {
		const store = FileEphemeralStoreService.createForTest(1000, 1024);
		try {
			store.putWriteContent("j1", "secret=1", 100);
			expect(store.takeWriteContent("j1", 500)).toBe("secret=1");
			expect(store.takeWriteContent("j1", 500)).toBeUndefined();

			store.putWriteContent("j2", "secret=2", 100);
			expect(store.takeWriteContent("j2", 1200)).toBeUndefined();
		} finally {
			store.onModuleDestroy();
		}
	});

	it("总字节数超限时优先淘汰最旧读缓存", () => {
		const store = FileEphemeralStoreService.createForTest(60_000, 10);
		try {
			store.putReadContent("r1", "123456", 100);
			store.putReadContent("r2", "abcdef", 101);
			expect(store.getReadContent("r1", 102)).toBeUndefined();
			expect(store.getReadContent("r2", 102)).toBe("abcdef");
		} finally {
			store.onModuleDestroy();
		}
	});
});
