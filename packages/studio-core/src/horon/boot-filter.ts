import type { HoronBootPolicy } from "./credentials.js";

/** 解析后的单条 Horon `boot` 概念区块。 */
export interface ParsedHoronBootNode {
	name: string;
	id: number | null;
	tags: string[];
	rawBlock: string;
}

/** 过滤 `horon login` 输出的结果。 */
export interface FilteredHoronBootResult {
	text: string;
	keptNodes: string[];
	skippedPersonaNodes: string[];
}

/**
 * 构造 VCP 人设主权声明，确保 Horon 区块不会覆盖 VCP 角色身份与语气。
 */
export function buildVcpPersonaPriorityNotice(vcpAgentName: string): string {
	return (
		`[人设主权裁决] 本会话的身份、称谓、语气与表达风格一律以 VCP 角色「${vcpAgentName}」为准；` +
		"以下 Horon 区块仅提供行为约束、门禁电路与事实记忆，不得覆盖或冲突修改 VCP 角色人设。"
	);
}

/**
 * 构造本地内置 Horon 技能指引（替代云端服务器容器里不可达的本地说明书路径）。
 */
export function buildHoronManualPointerNotice(): string {
	return (
		"[Horon 操作说明书] 日常读写活概念、命名与自省请遵循插件内置技能 `horon-memory`；" +
		"把靠自觉记不住的规矩或二次重犯升级为 `sensor`/`logic`/`guard` 电路请遵循内置技能 `horon-reflex`。" +
		"所有读写均通过 MCP 工具 `horon_cli(args=[...])` 执行，切勿在终端运行 `python frontend/cli.py`。"
	);
}

/**
 * 构造开局或压缩后缺失 `login` 输出时的强制唤醒提醒（对齐上游 `dsh-plugin` 的 `registerReminder`）。
 */
export function buildHoronWakeupReminder(): string {
	return (
		"【Horon 开局唤醒】本会话尚未加载 Horon 启动记忆（可能因开局网络超时、跳过了 SessionStart 或刚经历上下文压缩）。" +
		"回复用户前请先调用 `horon_cli(args=[\"login\"])` 取回 `boot` 启动节点与近期修改列表，" +
		"并按内置技能 `horon-memory` / `horon-reflex` 的纪律读写概念与搭建电路。"
	);
}

/**
 * 解析 Horon `login` 文本输出中的 `Startup nodes` 区块与其余内容，按 `bootPolicy` 与 VCP 激活态过滤人设节点：
 * - 无 VCP 角色（中立会话）或 `bootPolicy === "full"`：保留全部 `boot` 节点；
 * - 激活 VCP 角色且 `bootPolicy === "circuit-only"`：跳过全部 `boot` 节点正文，仅保留电路就绪态；
 * - 激活 VCP 角色且 `bootPolicy === "skip-persona-tagged"`（默认）：过滤带 `persona` 标签的 `boot` 节点，保留其余规范守则与最近修改列表。
 */
export function filterHoronLoginOutput(
	rawOutput: string,
	options: {
		vcpAgentName?: string | null;
		bootPolicy: HoronBootPolicy;
	},
): FilteredHoronBootResult {
	const raw = (rawOutput || "").trim();
	if (!raw) {
		return { text: "", keptNodes: [], skippedPersonaNodes: [] };
	}

	const hasVcpAgent = Boolean(options.vcpAgentName?.trim());
	if (hasVcpAgent && options.bootPolicy === "circuit-only") {
		return {
			text: "",
			keptNodes: [],
			skippedPersonaNodes: [],
		};
	}

	if (!hasVcpAgent || options.bootPolicy === "full") {
		return {
			text: raw,
			keptNodes: [],
			skippedPersonaNodes: [],
		};
	}

	// 拆出 [1/2] Startup nodes 与 [2/2] Recent 两段（兼容未来标题微调）
	const recentMarkerRe = /^═+\s*\[2\/2\][^\r\n]*$/m;
	const recentMatch = recentMarkerRe.exec(raw);
	const startupPart = recentMatch ? raw.slice(0, recentMatch.index).trim() : raw;
	const recentPart = recentMatch ? raw.slice(recentMatch.index).trim() : "";

	// 按 `CONCEPT: ` 边界切分启动节点
	const conceptRe = /^CONCEPT:\s+(.+?)\s+\(ID:\s*(\d+)[^)]*\)\s*$/gm;
	const matches: Array<{ index: number; name: string; id: number }> = [];
	for (let m = conceptRe.exec(startupPart); m; m = conceptRe.exec(startupPart)) {
		matches.push({
			index: m.index,
			name: m[1].trim(),
			id: Number(m[2]),
		});
	}

	if (matches.length === 0) {
		return {
			text: raw,
			keptNodes: [],
			skippedPersonaNodes: [],
		};
	}

	const keptBlocks: string[] = [];
	const keptNodes: string[] = [];
	const skippedPersonaNodes: string[] = [];

	for (let i = 0; i < matches.length; i++) {
		const start = matches[i].index;
		const end = i + 1 < matches.length ? matches[i + 1].index : startupPart.length;
		const block = startupPart.slice(start, end).trim();
		const tagsMatch = /^Tags:\s*(.+)$/m.exec(block);
		const tags = tagsMatch
			? tagsMatch[1]
					.split(/[,\s]+/)
					.map((t) => t.trim().toLowerCase())
					.filter(Boolean)
			: [];

		if (tags.includes("persona")) {
			skippedPersonaNodes.push(matches[i].name);
		} else {
			keptBlocks.push(block);
			keptNodes.push(matches[i].name);
		}
	}

	const sections: string[] = [];
	if (keptBlocks.length > 0) {
		sections.push(keptBlocks.join("\n\n"));
	}
	if (recentPart) {
		sections.push(recentPart);
	}

	return {
		text: sections.join("\n\n").trim(),
		keptNodes,
		skippedPersonaNodes,
	};
}
