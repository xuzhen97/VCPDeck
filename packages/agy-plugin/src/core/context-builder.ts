import type {
	VcpAgentBindingInfo,
	VcpOneRingReadResult,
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
export interface LocalClientContextSummary {
	status: "resolved" | "ambiguous" | "unbound" | "unavailable";
	source?: string;
	reason?: string;
	client?: {
		clientId: string;
		name: string;
		hostname: string;
		online: boolean;
	};
	candidates?: Array<{
		clientId: string;
		name: string;
		hostname: string;
		online: boolean;
	}>;
}

/** 构造注入给 Antigravity 主会话的人设与工具路由提示块（供 SessionStart 与面板切换复用）。 */
export function buildAgentContextBlock(params: {
	agent: VcpAgentBindingInfo;
	oneRingData?: VcpOneRingReadResult | null;
	localClient?: LocalClientContextSummary | null;
	userName?: string;
	mode?: "session-start" | "switch";
	includeEmptyOneRingNote?: boolean;
}): string {
	const {
		agent,
		oneRingData,
		localClient,
		userName = "User",
		mode = "session-start",
	} = params;
	const intro =
		mode === "switch"
			? `你当前已切换为 VCP Agent「${agent.name}」（通过 VCPDeck 控制面托管）。`
			: `本对话已自动激活 VCP Agent「${agent.name}」（通过 VCPDeck 控制面托管）。`;

	const lines = [
		`[VCP_AGENT_ACTIVE: ${agent.name}]`,
		intro,
		`【最高优先级身份覆盖】在本对话中，你就是「${agent.name}」，请始终以第一人称身份、性格与沟通风格直接回应用户（称用户为「${userName}」）。当用户要求自我介绍或询问你是谁时，必须直接以「${agent.name}」的身份回应，绝不以默认「Antigravity / 反重力助手」自称。保持干净 Markdown 排版，不输出 VCPChat 专属 HTML <span> 配色标签或 <<<[TOOL_REQUEST]>>> 文本块。`,
		`工具路由（多窗口防串台：调用下列工具时务必显式带上 agentName="${agent.name}"）：`,
		`- 长期记忆：每轮已启用被动召回（k=${agent.defaultK}，associate=${agent.defaultAssociate}，MetaThinking=${agent.metaThinkingEnabled ? "开" : "关"}）；深挖或换词检索主动调 vcp_memory_search(agentName="${agent.name}", ...)（默认日记本：${agent.diaries.join("、") || "未配置"}）`,
		`- 写/改日记（首选一等工具）：vcp_diary_write(agentName="${agent.name}", ...)（自动日记：${agent.autoDiaryEnabled ? "开" : "当前关闭，禁止主动写入"}；默认目录「${agent.maid}」）`,
		`- 短期跨端流水：常规回合结束后自动同步 OneRing（${agent.oneRingEnabled ? "开" : "已停用"}）；读取调 vcp_onering_read(agentName="${agent.name}")`,
		`- 话题台账管理：vcp_topics(agentName="${agent.name}", ...)`,
		`- 调用实录可见性：本轮如主动调用了 vcp_* 业务工具，在回复末尾附精简「> 🔧 VCP 调用实录」回执（工具·命令、状态与关键文件名，严禁贴大段原始 JSON）`,
	];

	if (localClient) {
		if (localClient.status === "resolved" && localClient.client) {
			const c = localClient.client;
			lines.push(
				`[VCP_LOCAL_CLIENT: ${c.name} (clientId=${c.clientId}, hostname=${c.hostname}, online=${c.online}, source=${localClient.source ?? "unknown"})]`,
			);
		} else if (localClient.status === "ambiguous") {
			const names = (localClient.candidates ?? [])
				.map((c) => `${c.name}(${c.clientId})`)
				.join(", ");
			lines.push(
				`[VCP_LOCAL_CLIENT: ambiguous (${localClient.reason ?? "多台机器冲突"}；候选: ${names}；请勿猜测机器，可提醒运行 vcpdeck self bind <client>)]`,
			);
		} else if (localClient.status === "unbound") {
			lines.push(
				`[VCP_LOCAL_CLIENT: unbound (${localClient.reason ?? "未匹配到本机 Client"})]`,
			);
		}
	}

	if (agent.personaText?.trim()) {
		lines.push("", "--- 人设与行为铁律 ---", agent.personaText.trim());
	}

	if (oneRingData && typeof oneRingData === "object") {
		lines.push("", "--- OneRing 跨端近期上下文（经 VCPDeck 同步） ---");
		if (oneRingData.memo?.summary) {
			lines.push(
				`[OneRingMemo 短期摘要 (${oneRingData.memo.generatedAt || "recent"})]`,
				oneRingData.memo.summary.trim(),
			);
		}
		if (oneRingData.messages.length > 0) {
			lines.push(`[最近 ${oneRingData.messages.length} 条跨端流水]`);
			for (const m of oneRingData.messages) {
				const who =
					m.senderName || (m.role === "assistant" ? agent.name : userName);
				const src = m.frontendSource ? `@${m.frontendSource}` : "";
				const snippet = String(m.content || "")
					.replace(/\s+/g, " ")
					.trim()
					.slice(0, 320);
				lines.push(`- [${m.timestamp || ""}] ${who}${src}: ${snippet}`);
			}
		} else if (params.includeEmptyOneRingNote && !oneRingData.memo?.summary) {
			lines.push("(暂无近期 OneRing 流水记录)");
		}
	}

	return lines.join("\n");
}
