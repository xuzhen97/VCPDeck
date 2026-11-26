import { FileErrorCode } from "@vcpdeck/shared";

/** 将文件操作错误映射为稳定错误码与可读中文提示。 */
export function formatFileError(reason: unknown): {
	code: string;
	message: string;
} {
	let code = "";
	let rawMessage = "";

	if (typeof reason === "object" && reason !== null) {
		const value = reason as Record<string, unknown>;
		code =
			typeof value.errorCode === "string"
				? value.errorCode
				: typeof value.code === "string"
					? value.code
					: "";
		rawMessage =
			typeof value.errorMessage === "string"
				? value.errorMessage
				: reason instanceof Error
					? reason.message
					: "";
	} else if (typeof reason === "string") {
		rawMessage = reason;
	}

	switch (code) {
		case FileErrorCode.PROTECTED_PATH:
			return {
				code,
				message: rawMessage || "受保护的系统或核心目录禁止删除或移走",
			};
		case FileErrorCode.PERMISSION_DENIED:
			return {
				code,
				message: "权限不足，当前 Client 账户无法操作该路径",
			};
		case FileErrorCode.FILE_BUSY:
			return {
				code,
				message: "文件正被其他进程占用，请稍后重试",
			};
		case FileErrorCode.FILE_MODIFIED:
			return {
				code,
				message: "磁盘上的文件在编辑期间已被修改",
			};
		case FileErrorCode.PATH_NOT_FOUND:
			return { code, message: "目标路径不存在" };
		case FileErrorCode.PATH_NOT_ALLOWED:
			return { code, message: "路径超出允许的根目录范围" };
		case FileErrorCode.PATH_CONFLICT:
			return { code, message: "目标已存在或目录非空" };
		case FileErrorCode.SIZE_EXCEEDED:
			return { code, message: "文件体积超出在线操作上限" };
		case FileErrorCode.UNSUPPORTED_FILE_TYPE:
			return { code, message: "仅支持操作普通文件（不支持管道/设备文件）" };
		case FileErrorCode.EPHEMERAL_CONTENT_LOST:
			return {
				code,
				message: "服务端暂存正文在排队期间失效，请重新保存",
			};
		default:
			return {
				code,
				message: rawMessage || code || "文件操作失败，请重试",
			};
	}
}
