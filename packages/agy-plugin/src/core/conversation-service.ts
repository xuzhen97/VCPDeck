/** Antigravity 本地 ConversationService Connect-RPC 轻量客户端（左栏标题与标签同步）。 */

export interface ConversationServiceAuth {
	available: boolean;
	addr: string;
	csrf: string;
}

export interface AntigravityConversationRecord {
	id?: string;
	metadata?: {
		tags?: unknown[];
		createTime?: string;
		parentConversationId?: string;
		rootConversationId?: string;
	};
	annotations?: {
		title?: string;
		tags?: unknown[];
		pinned?: boolean;
		starred?: boolean;
		archived?: boolean;
	};
	state?: {
		summary?: string;
		runState?: string;
		updateTime?: string;
	};
}

/** 读取当前环境中 Antigravity LanguageServer 局部连接凭据。 */
export function getConversationServiceAuth(
	processEnv: NodeJS.ProcessEnv = process.env,
): ConversationServiceAuth {
	const addr = (processEnv.ANTIGRAVITY_LS_ADDRESS || "").trim();
	const csrf = (processEnv.ANTIGRAVITY_CSRF_TOKEN || "").trim();
	return { available: Boolean(addr && csrf), addr, csrf };
}

/** 调用 Antigravity LanguageServer `ConversationService` RPC，超时或不可用返回 null。 */
export async function callConversationService<T = Record<string, unknown>>(
	method: string,
	body: Record<string, unknown> = {},
	options: { timeoutMs?: number; processEnv?: NodeJS.ProcessEnv } = {},
): Promise<T | null> {
	const { available, addr, csrf } = getConversationServiceAuth(
		options.processEnv,
	);
	if (!available) return null;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 1500);
	timer.unref?.();
	try {
		const res = await fetch(
			`http://${addr}/product.v1.ConversationService/${method}`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Connect-Protocol-Version": "1",
					"x-antigravity-csrf-token": csrf,
				},
				body: JSON.stringify(body),
				signal: controller.signal,
			},
		);
		if (!res.ok) return null;
		return (await res.json()) as T;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

/** 读取单个会话元数据（失败返回 null）。 */
export async function getConversationMeta(
	conversationId: string,
	timeoutMs = 800,
): Promise<AntigravityConversationRecord | null> {
	if (!conversationId) return null;
	return callConversationService<AntigravityConversationRecord>(
		"GetConversation",
		{ conversationId },
		{ timeoutMs },
	);
}

/** 更新会话左栏标题与标签（尽力而为，非阻塞）。 */
export async function updateConversationAnnotations(
	conversationId: string,
	annotations: Record<string, unknown>,
	timeoutMs = 1500,
): Promise<AntigravityConversationRecord | null> {
	if (!conversationId) return null;
	return callConversationService<AntigravityConversationRecord>(
		"UpdateConversation",
		{ conversationId, annotations },
		{ timeoutMs },
	);
}

/** 计算角色标签名 `vcp-agent:<name>`。 */
export function agentTopicTag(agentName: string): string {
	return `vcp-agent:${agentName.trim()}`;
}

/** 判断会话元数据是否属于指定 VCP Agent。 */
export function isConversationOwnedByAgent(
	conv: AntigravityConversationRecord | null,
	agentName: string,
): boolean {
	if (!conv || !agentName) return false;
	const tag = agentTopicTag(agentName);
	const metaTags = Array.isArray(conv.metadata?.tags) ? conv.metadata.tags : [];
	const annTags = Array.isArray(conv.annotations?.tags)
		? conv.annotations.tags
		: [];
	if (metaTags.includes(tag) || annTags.includes(tag)) return true;
	const title = String(conv.annotations?.title || "").trim();
	return title.startsWith(`[${agentName}]`);
}
