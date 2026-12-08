import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parsePublicClientPointer } from "@vcpdeck/shared";
import {
	computeMachineFingerprint,
	parseMacPlatformUuid,
	parseWindowsMachineGuid,
	resolvePublicPointerPath,
	syncPublicClientPointer,
} from "./local-identity.js";

describe("local-identity", () => {
	let tempRoot = "";

	beforeEach(() => {
		tempRoot = mkdtempSync(join(tmpdir(), "vcpdeck-local-id-"));
	});

	afterEach(() => {
		rmSync(tempRoot, { recursive: true, force: true });
	});

	it("解析 Windows MachineGuid 与 macOS IOPlatformUUID", () => {
		const regOut = [
			"",
			"HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography",
			"    MachineGuid    REG_SZ    1234ABCD-5678-4000-8000-AABBCCDDEEFF",
			"",
		].join("\r\n");
		expect(parseWindowsMachineGuid(regOut)).toBe(
			"1234abcd-5678-4000-8000-aabbccddeeff",
		);

		const ioregOut = `    |   "IOPlatformUUID" = "A1B2C3D4-E5F6-4789-9012-3456789ABCDE"`;
		expect(parseMacPlatformUuid(ioregOut)).toBe(
			"a1b2c3d4-e5f6-4789-9012-3456789abcde",
		);
	});

	it("为 Linux machine-id 计算稳定带域前缀的 SHA-256 指纹", () => {
		const fp = computeMachineFingerprint({
			platform: "linux",
			readFileSync: () => "deadbeef00112233445566778899aabb\n",
		});
		expect(fp).toMatch(/^[a-f0-9]{64}$/);
		const fp2 = computeMachineFingerprint({
			platform: "linux",
			readFileSync: () => "DEADBEEF00112233445566778899AABB",
		});
		expect(fp2).toBe(fp);
	});

	it("按安装模式选择公开指针路径且绝不写入 PSK", () => {
		expect(
			resolvePublicPointerPath({
				platform: "win32",
				env: { VCPDECK_INSTALLATION_MODE: "windows-system-task" },
				homeDir: "C:\\Users\\dev",
			}),
		).toBe("C:\\ProgramData\\VCPDeck\\public-client.json");
		expect(
			resolvePublicPointerPath({
				platform: "linux",
				env: { VCPDECK_INSTALLATION_MODE: "systemd-root-equivalent" },
				homeDir: "/home/dev",
			}),
		).toBe("/etc/vcpdeck/public-client.json");
		expect(
			resolvePublicPointerPath({
				platform: "linux",
				env: {},
				homeDir: "/home/dev",
				isRootUid: false,
			}),
		).toBe(join("/home/dev", ".vcpdeck", "public-client.json"));

		const outPath = join(tempRoot, "public-client.json");
		const written = syncPublicClientPointer({
			clientId: "c-123",
			serverOrigin: "https://deck.example.com/some/path",
			hostname: "wujie14",
			pointerPath: outPath,
		});
		expect(written).toBe(outPath);
		const raw = readFileSync(outPath, "utf8");
		expect(raw).not.toContain("PSK");
		expect(parsePublicClientPointer(JSON.parse(raw))).toMatchObject({
			version: 1,
			clientId: "c-123",
			serverOrigin: "https://deck.example.com",
			hostname: "wujie14",
		});
	});
});
