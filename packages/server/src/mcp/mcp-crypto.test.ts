import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	decryptMcpSecret,
	encryptMcpSecret,
	loadMcpKeyCipher,
	mcpCipherFromKey,
} from "./mcp-crypto.js";
import { createMcpRootKey, readMcpRootKey } from "./mcp-root-key.js";

describe("mcp crypto and root key", () => {
	it("encrypts and decrypts secrets and fails closed on tampering or wrong version", () => {
		const key = randomBytes(32);
		const cipher = mcpCipherFromKey(key);
		const enc = encryptMcpSecret(
			JSON.stringify({ Authorization: "Bearer abc" }),
			key,
		);
		expect(enc.keyVersion).toBe(1);
		expect(cipher.decrypt(enc.ciphertext, enc.keyVersion)).toBe(
			JSON.stringify({ Authorization: "Bearer abc" }),
		);

		const tampered = `${enc.ciphertext.slice(0, -2)}AA`;
		expect(() => decryptMcpSecret(tampered, 1, key)).toThrow();
		expect(() => decryptMcpSecret(enc.ciphertext, 2, key)).toThrow();
	});

	it("loads explicit key file and rejects invalid base64 length", async () => {
		const key = randomBytes(32).toString("base64");
		const cipher = await loadMcpKeyCipher(
			{ VCPDECK_MCP_KEY_FILE: "/fake/key" },
			async () => `${key}\n`,
		);
		expect(cipher).not.toBeNull();

		const bad = await loadMcpKeyCipher(
			{ VCPDECK_MCP_KEY_FILE: "/fake/key" },
			async () => "dG9vLXNob3J0",
		);
		expect(bad).toBeNull();
	});

	it("creates root key idempotently and refuses corrupted key file", async () => {
		const dir = await mkdtemp(join(tmpdir(), "vcpdeck-mcp-key-"));
		try {
			const keyPath = join(dir, "mcp", "root.key");
			const first = await createMcpRootKey(keyPath, {
				restrict: async () => true,
			});
			const second = await createMcpRootKey(keyPath, {
				restrict: async () => true,
			});
			expect(first.equals(second)).toBe(true);
			expect((await readMcpRootKey(keyPath))?.equals(first)).toBe(true);

			await writeFile(keyPath, "corrupted-key", "utf8");
			await expect(readMcpRootKey(keyPath)).rejects.toThrow();
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
