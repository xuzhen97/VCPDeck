/**
 * MCP 上游凭据加解密工具（Server 侧，ADR-0068）。
 *
 * 采用 AES-256-GCM，每段密文独立 12 字节 IV 与 16 字节 authTag，
 * 编码为 `base64(iv || tag || ciphertext)`；未知 keyVersion 或损坏密文一律 fail closed。
 */
import {
	createCipheriv,
	createDecipheriv,
	randomBytes,
} from "node:crypto";
import { readFile } from "node:fs/promises";
import { MCP_ERROR_CODES } from "@vcpdeck/shared";

/** 显式外部根密钥环境变量。 */
export const MCP_KEY_FILE_ENV = "VCPDECK_MCP_KEY_FILE";

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const CURRENT_KEY_VERSION = 1;

/** 构造带稳定错误码的 MCP 错误。 */
export function mcpServiceError(
	code: string,
	message: string,
	statusCode = 400,
): Error {
	return Object.assign(new Error(message), { code, statusCode });
}

export interface EncryptedMcpSecret {
	ciphertext: string;
	keyVersion: number;
}

export interface McpSecretCipher {
	encrypt(plaintext: string): EncryptedMcpSecret;
	decrypt(ciphertext: string, keyVersion: number): string;
}

function assertKey(key: Buffer): void {
	if (key.length !== KEY_BYTES) {
		throw mcpServiceError(
			MCP_ERROR_CODES.KEY_UNAVAILABLE,
			"MCP 根密钥长度非法",
			503,
		);
	}
}

/** 加密敏感凭据文本；每次随机 IV。 */
export function encryptMcpSecret(
	plaintext: string,
	key: Buffer,
): EncryptedMcpSecret {
	assertKey(key);
	const iv = randomBytes(IV_BYTES);
	const gcm = createCipheriv("aes-256-gcm", key, iv);
	const body = Buffer.concat([gcm.update(plaintext, "utf8"), gcm.final()]);
	return {
		ciphertext: Buffer.concat([iv, gcm.getAuthTag(), body]).toString("base64"),
		keyVersion: CURRENT_KEY_VERSION,
	};
}

/** 解密敏感凭据文本；版本不符或篡改均 fail closed。 */
export function decryptMcpSecret(
	ciphertext: string,
	keyVersion: number,
	key: Buffer,
): string {
	if (keyVersion !== CURRENT_KEY_VERSION) {
		throw mcpServiceError(
			MCP_ERROR_CODES.KEY_UNAVAILABLE,
			`未知的 MCP 密钥版本 ${keyVersion}`,
			503,
		);
	}
	assertKey(key);
	const raw = Buffer.from(ciphertext, "base64");
	if (raw.length <= IV_BYTES + TAG_BYTES) {
		throw mcpServiceError(
			MCP_ERROR_CODES.KEY_UNAVAILABLE,
			"MCP 密文格式非法",
			503,
		);
	}
	const iv = raw.subarray(0, IV_BYTES);
	const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
	const gcm = createDecipheriv("aes-256-gcm", key, iv, {
		authTagLength: TAG_BYTES,
	});
	gcm.setAuthTag(tag);
	try {
		return Buffer.concat([
			gcm.update(raw.subarray(IV_BYTES + TAG_BYTES)),
			gcm.final(),
		]).toString("utf8");
	} catch {
		throw mcpServiceError(
			MCP_ERROR_CODES.KEY_UNAVAILABLE,
			"MCP 密文解密失败",
			503,
		);
	}
}

/** 由 32 字节密钥构造 cipher。 */
export function mcpCipherFromKey(key: Buffer): McpSecretCipher {
	assertKey(key);
	return {
		encrypt: (plaintext) => encryptMcpSecret(plaintext, key),
		decrypt: (ciphertext, keyVersion) =>
			decryptMcpSecret(ciphertext, keyVersion, key),
	};
}

/** 从显式环境变量路径读取根密钥；缺失或无效返回 null。 */
export async function loadMcpKeyCipher(
	env: NodeJS.ProcessEnv = process.env,
	readFileImpl: (path: string) => Promise<string> = (path) =>
		readFile(path, "utf8"),
): Promise<McpSecretCipher | null> {
	const file = env[MCP_KEY_FILE_ENV];
	if (!file) return null;
	let key: Buffer;
	try {
		key = Buffer.from((await readFileImpl(file)).trim(), "base64");
	} catch {
		return null;
	}
	if (key.length !== KEY_BYTES) return null;
	return mcpCipherFromKey(key);
}
