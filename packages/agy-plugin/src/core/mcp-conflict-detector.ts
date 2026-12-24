import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** 全局 Antigravity `mcp_config.json` 重复配置扫描结果（只读）。 */
export interface GlobalMcpConflictReport {
	configPath: string;
	exists: boolean;
	duplicateGatewayServers: string[];
	duplicatePfServers: string[];
}

interface RawMcpServerEntry {
	url?: unknown;
	command?: unknown;
	args?: unknown;
}

/**
 * 只读扫描 Antigravity 全局 `mcp_config.json`，识别可能与 `vcpdeck-studio`
 * 内嵌能力重复的外部 `vcpdeck-default` / `vcpdeck-pf-local` 配置条目。
 */
export function detectGlobalMcpConflicts(options?: {
	configPath?: string;
	homeDir?: string;
}): GlobalMcpConflictReport {
	const home = options?.homeDir ?? homedir();
	const configPath =
		options?.configPath ?? join(home, ".gemini", "config", "mcp_config.json");

	const empty: GlobalMcpConflictReport = {
		configPath,
		exists: false,
		duplicateGatewayServers: [],
		duplicatePfServers: [],
	};
	if (!existsSync(configPath)) return empty;

	try {
		const raw = JSON.parse(readFileSync(configPath, "utf8")) as {
			mcpServers?: Record<string, RawMcpServerEntry>;
		};
		const servers =
			raw && typeof raw.mcpServers === "object" && raw.mcpServers !== null
				? raw.mcpServers
				: {};

		const duplicateGatewayServers: string[] = [];
		const duplicatePfServers: string[] = [];

		for (const [name, entry] of Object.entries(servers)) {
			if (!entry || typeof entry !== "object") continue;
			const url = typeof entry.url === "string" ? entry.url.trim() : "";
			const args = Array.isArray(entry.args)
				? entry.args.map((item) => String(item))
				: [];

			if (url && /\/api\/mcp\/[^/\s]+/i.test(url)) {
				duplicateGatewayServers.push(name);
				continue;
			}

			const hasPfArg = args.includes("pf") && args.includes("mcp");
			const mentionsVcpdeck =
				/vcpdeck/i.test(name) ||
				args.some((a) => /vcpdeck/i.test(a)) ||
				(typeof entry.command === "string" && /vcpdeck/i.test(entry.command));
			if (hasPfArg && mentionsVcpdeck) {
				duplicatePfServers.push(name);
			}
		}

		return {
			configPath,
			exists: true,
			duplicateGatewayServers,
			duplicatePfServers,
		};
	} catch {
		return { ...empty, exists: true };
	}
}
