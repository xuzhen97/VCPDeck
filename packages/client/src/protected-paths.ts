import { FileErrorCode } from "@vcpdeck/shared";

const POSIX_PROTECTED_EXACT = new Set([
	"/",
	"/bin",
	"/boot",
	"/dev",
	"/etc",
	"/home",
	"/lib",
	"/lib64",
	"/opt",
	"/opt/vcpdeck",
	"/proc",
	"/root",
	"/run",
	"/sbin",
	"/srv",
	"/sys",
	"/tmp",
	"/usr",
	"/var",
]);

const WINDOWS_PROTECTED_EXACT = new Set([
	"c:/windows",
	"c:/windows/system32",
	"c:/program files",
	"c:/program files (x86)",
	"c:/programdata",
	"c:/programdata/vcpdeck",
	"c:/users",
]);

/** 规范化路径用于受保护红线比对。 */
function normalizeForProtection(
	targetPath: string,
	currentPlatform: NodeJS.Platform,
): string {
	let s = targetPath.replace(/\\/g, "/");
	if (currentPlatform === "win32") {
		s = s.toLowerCase();
		// 保留盘符根 "c:/"，其余移除末尾多余斜杠
		if (/^[a-z]:\/+$/.test(s)) {
			return `${s.slice(0, 2)}/`;
		}
		return s.replace(/\/+$/, "");
	}
	if (/^\/+$/.test(s)) return "/";
	return s.replace(/\/+$/, "");
}

/**
 * 判断目标路径是否属于禁止整体删除或移走的关键系统/受管目录。
 * 注意：仅保护这些目录自身，不限制对其内部具体文件或子目录的操作。
 */
export function isProtectedPath(
	targetPath: string,
	currentPlatform: NodeJS.Platform = process.platform,
): boolean {
	const normalized = normalizeForProtection(targetPath, currentPlatform);
	if (currentPlatform === "win32") {
		if (/^[a-z]:\/$/.test(normalized)) return true;
		return WINDOWS_PROTECTED_EXACT.has(normalized);
	}
	return POSIX_PROTECTED_EXACT.has(normalized);
}

/**
 * 在执行删除或作为移动源路径前强制校验硬保护红线。
 * 命中受保护路径时抛出稳定错误码 `PROTECTED_PATH`。
 */
export function assertNotProtectedPath(
	targetPath: string,
	op: "delete" | "move",
	currentPlatform: NodeJS.Platform = process.platform,
): void {
	if (isProtectedPath(targetPath, currentPlatform)) {
		const actionLabel = op === "delete" ? "删除" : "移动";
		throw {
			code: FileErrorCode.PROTECTED_PATH,
			message: `受保护的系统或核心路径禁止${actionLabel}: ${targetPath}`,
		};
	}
}
