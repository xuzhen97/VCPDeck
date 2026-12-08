import type { VcpAgentBindingInfo } from "@vcpdeck/shared";
import {
	type BridgeRequest,
	type BridgeRpcResult,
	type BrowserBridgeSettings,
	normalizeServerOrigin,
} from "../protocol.js";

function sendRpc<K extends BridgeRequest["type"]>(
	req: Extract<BridgeRequest, { type: K }>,
): Promise<BridgeRpcResult<K>> {
	return chrome.runtime.sendMessage<BridgeRpcResult<K>>(req);
}

function el<T extends HTMLElement>(id: string): T {
	const node = document.getElementById(id);
	if (!node) throw new Error(`Popup 缺少元素 #${id}`);
	return node as T;
}

const form = el<HTMLFormElement>("configForm");
const enabledInput = el<HTMLInputElement>("enabled");
const serverOriginInput = el<HTMLInputElement>("serverOrigin");
const bearerTokenInput = el<HTMLInputElement>("bearerToken");
const toggleTokenBtn = el<HTMLButtonElement>("toggleToken");
const testBtn = el<HTMLButtonElement>("testBtn");
const saveBtn = el<HTMLButtonElement>("saveBtn");
const defaultAgentSelect = el<HTMLSelectElement>("defaultAgentName");
const personaModeSelect = el<HTMLSelectElement>("personaMode");
const autoBindNewChatInput = el<HTMLInputElement>("autoBindNewChat");
const foldContextInput = el<HTMLInputElement>("foldContextInBubbles");
const autoSyncOneRingInput = el<HTMLInputElement>("autoSyncOneRing");
const frontendSourceInput = el<HTMLInputElement>("frontendSource");
const senderNameInput = el<HTMLInputElement>("senderName");
const preSendTimeoutInput = el<HTMLInputElement>("preSendTimeoutMs");
const sessionStartTimeoutInput = el<HTMLInputElement>("sessionStartTimeoutMs");
const maxRecallCharsInput = el<HTMLInputElement>("maxRecallChars");
const banner = el<HTMLElement>("banner");
const statusText = el<HTMLElement>("statusText");
const permText = el<HTMLElement>("permText");

function showBanner(kind: "ok" | "warn" | "err", message: string): void {
	banner.className = `banner ${kind}`;
	banner.textContent = message;
}

function hideBanner(): void {
	banner.className = "banner hidden";
	banner.textContent = "";
}

function populateAgents(agents: VcpAgentBindingInfo[], selected: string): void {
	defaultAgentSelect.innerHTML = "";
	const emptyOpt = document.createElement("option");
	emptyOpt.value = "";
	emptyOpt.textContent = "（不预选 · 保持中性）";
	defaultAgentSelect.appendChild(emptyOpt);

	for (const a of agents) {
		const opt = document.createElement("option");
		opt.value = a.name;
		opt.textContent = `${a.name} · ${a.diaries.length} 本日记${a.oneRingEnabled ? " · OneRing" : ""}`;
		defaultAgentSelect.appendChild(opt);
	}
	if (selected && !agents.some((a) => a.name === selected)) {
		const custom = document.createElement("option");
		custom.value = selected;
		custom.textContent = `${selected}（已保存）`;
		defaultAgentSelect.appendChild(custom);
	}
	defaultAgentSelect.value = selected;
}

async function ensureOriginPermission(origin: string): Promise<boolean> {
	const pattern = `${origin}/*`;
	const has = await chrome.permissions.contains({ origins: [pattern] });
	if (has) {
		permText.textContent = "单域权限 ✓";
		return true;
	}
	const granted = await chrome.permissions.request({ origins: [pattern] });
	permText.textContent = granted ? "单域权限 ✓" : "未授权目标域";
	return granted;
}

async function refreshPermissionBadge(origin: string): Promise<void> {
	if (!origin) {
		permText.textContent = "";
		return;
	}
	try {
		const has = await chrome.permissions.contains({ origins: [`${origin}/*`] });
		permText.textContent = has ? "单域权限 ✓" : "待授权域名";
	} catch {
		permText.textContent = "";
	}
}

function collectPatch(): Partial<BrowserBridgeSettings> {
	const origin = normalizeServerOrigin(serverOriginInput.value);
	return {
		serverOrigin: origin,
		bearerToken: bearerTokenInput.value.trim(),
		enabled: enabledInput.checked,
		defaultAgentName: defaultAgentSelect.value.trim(),
		autoBindNewChat: autoBindNewChatInput.checked,
		personaMode:
			personaModeSelect.value === "gem-managed" ? "gem-managed" : "inject-once",
		frontendSource: frontendSourceInput.value.trim() || "GeminiWeb",
		senderName: senderNameInput.value.trim(),
		preSendTimeoutMs: Number(preSendTimeoutInput.value) || 3500,
		sessionStartTimeoutMs: Number(sessionStartTimeoutInput.value) || 4500,
		maxRecallChars: Number(maxRecallCharsInput.value) || 3500,
		foldContextInBubbles: foldContextInput.checked,
		autoSyncOneRing: autoSyncOneRingInput.checked,
	};
}

async function loadInitial(): Promise<void> {
	const res = await sendRpc({ type: "vcp:get-popup-config" });
	if (!res.ok) {
		showBanner("err", `加载配置失败: ${res.error}`);
		return;
	}
	const { settings, agents, cooldownRemainingMs, lastError } = res.data;
	enabledInput.checked = settings.enabled;
	serverOriginInput.value = settings.serverOrigin;
	bearerTokenInput.value = settings.bearerToken;
	populateAgents(agents, settings.defaultAgentName);
	personaModeSelect.value = settings.personaMode;
	autoBindNewChatInput.checked = settings.autoBindNewChat;
	foldContextInput.checked = settings.foldContextInBubbles;
	autoSyncOneRingInput.checked = settings.autoSyncOneRing;
	frontendSourceInput.value = settings.frontendSource;
	senderNameInput.value = settings.senderName;
	preSendTimeoutInput.value = String(settings.preSendTimeoutMs);
	sessionStartTimeoutInput.value = String(settings.sessionStartTimeoutMs);
	maxRecallCharsInput.value = String(settings.maxRecallChars);

	if (settings.serverOrigin && settings.bearerToken) {
		statusText.textContent =
			cooldownRemainingMs > 0
				? `熔断冷却中 (${Math.ceil(cooldownRemainingMs / 1000)}s)`
				: `已配置 · ${agents.length} 个角色`;
	} else {
		statusText.textContent = "未配置 Server / Token";
	}
	if (lastError) {
		showBanner("warn", `最近异常 (${lastError.code}): ${lastError.message}`);
	}
	await refreshPermissionBadge(settings.serverOrigin);
}

toggleTokenBtn.addEventListener("click", () => {
	bearerTokenInput.type =
		bearerTokenInput.type === "password" ? "text" : "password";
});

testBtn.addEventListener("click", async () => {
	hideBanner();
	let origin: string;
	try {
		origin = normalizeServerOrigin(serverOriginInput.value);
	} catch (err) {
		showBanner("err", err instanceof Error ? err.message : String(err));
		return;
	}
	const token = bearerTokenInput.value.trim();
	if (!origin || !token) {
		showBanner("warn", "请先填写 Server Origin 与 Bearer Token");
		return;
	}
	testBtn.disabled = true;
	try {
		const granted = await ensureOriginPermission(origin);
		if (!granted) {
			showBanner("warn", `未授予 ${origin} 访问权限，已取消连通测试`);
			return;
		}
		statusText.textContent = "正在连接 VCPDeck...";
		const res = await sendRpc({
			type: "vcp:test-connection",
			serverOrigin: origin,
			bearerToken: token,
		});
		if (!res.ok) {
			showBanner("err", res.error);
			statusText.textContent = "连接失败";
			return;
		}
		if (!res.data.ok) {
			showBanner("err", res.data.error || "连接失败");
			statusText.textContent = "连接失败";
			return;
		}
		if (res.data.agents) {
			populateAgents(res.data.agents, defaultAgentSelect.value);
		}
		showBanner(
			"ok",
			`连通成功！已拉取 ${res.data.agentCount ?? 0} 个已启用 VCP 角色。`,
		);
		statusText.textContent = `连通正常 · ${res.data.agentCount ?? 0} 个角色`;
	} finally {
		testBtn.disabled = false;
	}
});

async function saveCurrent(requestPermission: boolean): Promise<void> {
	hideBanner();
	let patch: Partial<BrowserBridgeSettings>;
	try {
		patch = collectPatch();
	} catch (err) {
		showBanner("err", err instanceof Error ? err.message : String(err));
		return;
	}
	saveBtn.disabled = true;
	try {
		if (requestPermission && patch.serverOrigin) {
			const granted = await ensureOriginPermission(patch.serverOrigin);
			if (!granted) {
				showBanner(
					"warn",
					"配置已准备但未授予域名权限，Service Worker 将无法请求该 Server",
				);
			}
		}
		const res = await sendRpc({ type: "vcp:save-settings", patch });
		if (!res.ok) {
			showBanner("err", `保存失败: ${res.error}`);
			return;
		}
		populateAgents(res.data.agents, patch.defaultAgentName || "");
		showBanner("ok", "配置已保存至本机 chrome.storage.local");
		statusText.textContent = res.data.settingsSummary.configured
			? `已保存 · ${res.data.agents.length} 个角色`
			: "已保存（未配置凭据）";
	} finally {
		saveBtn.disabled = false;
	}
}

form.addEventListener("submit", (event) => {
	event.preventDefault();
	void saveCurrent(true);
});

// 策略项改动即时落盘，避免用户忘点保存
for (const control of [
	enabledInput,
	defaultAgentSelect,
	personaModeSelect,
	autoBindNewChatInput,
	foldContextInput,
	autoSyncOneRingInput,
]) {
	control.addEventListener("change", () => {
		void saveCurrent(false);
	});
}

void loadInitial();
