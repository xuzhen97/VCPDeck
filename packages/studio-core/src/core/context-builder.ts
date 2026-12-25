import {
	buildAgentContextBlock as buildSharedAgentContextBlock,
	type VcpAgentBindingInfo,
	type VcpLocalClientContextSummary,
	type VcpOneRingReadResult,
} from "@vcpdeck/shared";
import type { AgyHookInput } from "./transcript-parser.js";

/** 从标准输入读取 Hook JSON 参数，超时则安全降级为空对象。 */
export async function readHookStdin(timeoutMs = 350): Promise<AgyHookInput> {
	if (process.stdin.isTTY) return {};
	return new Promise<AgyHookInput>((resolve) => {
		let buf = "";
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			if (!buf.trim()) {
				resolve({});
				return;
			}
			try {
				const parsed = JSON.parse(buf) as unknown;
				resolve(
					parsed && typeof parsed === "object"
						? (parsed as AgyHookInput)
						: {},
				);
			} catch {
				resolve({});
			}
		};
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (chunk: string) => {
			buf += chunk;
		});
		process.stdin.on("end", finish);
		process.stdin.on("error", finish);
		const timer = setTimeout(finish, timeoutMs);
		timer.unref?.();
	});
}

/** 注入给主会话的本机 Client 摘要（ADR-0078）。 */
export type LocalClientContextSummary = VcpLocalClientContextSummary;

/** 构造注入给 Antigravity 主会话的人设与工具路由提示块（供 SessionStart 与面板切换复用）。 */
export function buildAgentContextBlock(params: {
	agent: VcpAgentBindingInfo;
	oneRingData?: VcpOneRingReadResult | null;
	localClient?: LocalClientContextSummary | null;
	userName?: string;
	mode?: "session-start" | "switch";
	includeEmptyOneRingNote?: boolean;
}): string {
	return buildSharedAgentContextBlock(params);
}
