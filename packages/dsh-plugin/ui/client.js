// VCPDeck Agent Studio for DSH — 原生右侧栏 React 工作台面板
// 纯浏览器 ESM 模块，由 DSH window.__ModuleLoader__ 加载，直接复用宿主 React 与 --dsw-* 主题变量。
window.__ModuleLoader__.load({
	id: "@vcpdeck/dsh-studio",
	factory(require) {
		const React = require("react");
		const h = React.createElement;
		const { useState, useEffect, useCallback } = React;

		const API_BASE = "/plugins/vcpdeck-studio/api";

		async function apiFetch(path, options = {}) {
			const res = await fetch(`${API_BASE}${path}`, {
				headers: { "content-type": "application/json", ...(options.headers || {}) },
				...options,
			});
			const json = await res.json().catch(() => null);
			if (!res.ok || !json || json.ok === false) {
				throw new Error(json?.error || `HTTP ${res.status}`);
			}
			return json.data;
		}

		function installStyles() {
			if (typeof document === "undefined") return;
			const styleId = "vcpdeck-dsh-studio-styles";
			if (document.getElementById(styleId)) return;
			const el = document.createElement("style");
			el.id = styleId;
			el.textContent = `
.vds-root {
  display: flex; flex-direction: column; height: 100%; overflow: hidden;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
  font-size: 12.5px; line-height: 1.45;
}
.vds-top {
  padding: 10px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  display: flex; flex-direction: column; gap: 7px; flex-shrink: 0;
}
.vds-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.vds-brand { display: flex; align-items: center; gap: 7px; font-weight: 700; font-size: 13px; color: var(--dsw-alias-label-primary); }
.vds-logo {
  width: 22px; height: 22px; border-radius: var(--dsw-radius-sm, 6px); display: inline-flex; align-items: center; justify-content: center;
  background: var(--dsw-alias-brand-primary, #3b82f6); color: #fff; font-size: 11px; font-weight: 800;
}
.vds-btn {
  font-family: inherit; font-size: 11.5px; cursor: pointer; padding: 4px 8px; border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  transition: background 0.15s ease, border-color 0.15s ease;
}
.vds-btn:hover { background: var(--dsw-alias-interactive-bg-hover); border-color: var(--dsw-alias-brand-primary); }
.vds-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.vds-btn-primary { background: var(--dsw-alias-brand-primary, #3b82f6); border-color: var(--dsw-alias-brand-primary, #3b82f6); color: #fff; font-weight: 600; }
.vds-btn-primary:hover { opacity: 0.92; background: var(--dsw-alias-brand-primary, #3b82f6); }
.vds-btn-active {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 14%, var(--dsw-alias-bg-layer-1));
  border-color: var(--dsw-alias-state-success-primary, #22c55e);
  color: var(--dsw-alias-state-success-primary, #16a34a);
  font-weight: 600;
}
.vds-chips {
  display: flex; align-items: center; gap: 6px; overflow-x: auto; padding: 8px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base); flex-shrink: 0;
}
.vds-chip {
  display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary);
  font-size: 12px; font-weight: 600; white-space: nowrap; cursor: pointer;
}
.vds-chip:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.vds-chip.active {
  border-color: var(--dsw-alias-brand-primary, #3b82f6);
  color: var(--dsw-alias-brand-primary, #3b82f6);
  background: var(--dsw-alias-bg-layer-2);
}
.vds-chip.horon.active {
  border-color: var(--dsw-alias-state-success-primary, #22c55e);
  color: var(--dsw-alias-state-success-primary, #16a34a);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 12%, var(--dsw-alias-bg-layer-1));
}
.vds-tabs {
  display: flex; align-items: center; gap: 2px; padding: 4px 12px 0; flex-shrink: 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base); overflow-x: auto;
}
.vds-tab {
  background: transparent; border: none; border-bottom: 2px solid transparent; padding: 6px 9px;
  color: var(--dsw-alias-label-tertiary); font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
}
.vds-tab:hover { color: var(--dsw-alias-label-primary); }
.vds-tab.active { color: var(--dsw-alias-label-primary); border-bottom-color: var(--dsw-alias-brand-primary, #3b82f6); }
.vds-main { flex: 1; overflow-y: auto; padding: 10px 12px 20px; display: flex; flex-direction: column; gap: 10px; }
.vds-card {
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  border-radius: var(--dsw-radius-md, 10px); padding: 10px; display: flex; flex-direction: column; gap: 8px;
}
.vds-card-title { font-weight: 700; font-size: 12.5px; color: var(--dsw-alias-label-primary); }
.vds-muted { color: var(--dsw-alias-label-tertiary); font-size: 11.5px; }
.vds-tag {
  display: inline-block; font-size: 11px; padding: 1px 7px; border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  border: 1px solid var(--dsw-alias-border-l2);
}
.vds-tag.ok { color: var(--dsw-alias-state-success-primary, #16a34a); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #16a34a) 40%, transparent); }
.vds-tag.warn { color: var(--dsw-alias-state-warn-primary, #d97706); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 45%, transparent); }
.vds-tag.err { color: var(--dsw-alias-state-error-primary, #dc2626); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 45%, transparent); }
.vds-warn-banner {
  padding: 8px 10px; border-radius: var(--dsw-radius-sm, 8px); font-size: 11.5px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 12%, var(--dsw-alias-bg-layer-1));
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 45%, transparent);
  display: flex; flex-direction: column; gap: 4px;
}
.vds-switch-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 8px; border-radius: var(--dsw-radius-sm, 7px);
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l2);
}
.vds-switch-row label { display: flex; align-items: center; gap: 6px; cursor: pointer; font-weight: 600; font-size: 12px; color: var(--dsw-alias-label-primary); }
.vds-input {
  width: 100%; font-family: inherit; font-size: 12px; padding: 5px 8px; border-radius: var(--dsw-radius-sm, 6px);
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l2);
  outline: none; box-sizing: border-box;
}
.vds-input:focus { border-color: var(--dsw-alias-brand-primary, #3b82f6); }
.vds-pre {
  margin: 0; padding: 8px; border-radius: var(--dsw-radius-sm, 6px); max-height: 220px; overflow: auto;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l2);
  font-family: var(--dsw-font-markdown-code-font-family, ui-monospace, Consolas, monospace); font-size: 11px; white-space: pre-wrap; word-break: break-word;
}
.vds-toast {
  padding: 6px 10px; margin: 0 12px 8px; border-radius: var(--dsw-radius-sm, 7px); font-size: 11.5px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, #3b82f6) 40%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #3b82f6) 12%, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary); flex-shrink: 0;
}
.vds-toast.err {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ef4444) 50%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ef4444) 12%, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-state-error-primary, #dc2626);
}
.vds-toast.ok {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 50%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 12%, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-state-success-primary, #16a34a);
}
`;
			document.head.appendChild(el);
		}

		function StudioIcon(props) {
			const size = props?.size || 16;
			return h(
				"svg",
				{
					width: size,
					height: size,
					viewBox: "0 0 24 24",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: 2,
					strokeLinecap: "round",
					strokeLinejoin: "round",
					"aria-hidden": "true",
				},
				h("rect", { x: 3, y: 3, width: 18, height: 18, rx: 5 }),
				h("path", { d: "M8 8l4 8 4-8" }),
			);
		}

		function StudioPanel(props) {
			const sessionId = props?.sessionId || "";
			const isMainPanel = Boolean(props?.isMainPanel);
			const [state, setState] = useState(null);
			const [loading, setLoading] = useState(true);
			const [tab, setTab] = useState("topics");
			const [demoMask, setDemoMask] = useState(false);
			const [toast, setToast] = useState(null);
			const [oneRing, setOneRing] = useState([]);
			const [toolCalls, setToolCalls] = useState([]);
			const [selectedCallId, setSelectedCallId] = useState(null);
			const [busy, setBusy] = useState(false);

			// 本地话题台账交互状态
			const [showArchivedTopics, setShowArchivedTopics] = useState(false);
			const [topicSearch, setTopicSearch] = useState("");
			const [selectedTopicIds, setSelectedTopicIds] = useState(() => new Set());
			const [topicsOverride, setTopicsOverride] = useState(null);
			const [editingNoteId, setEditingNoteId] = useState(null);
			const [editingNoteText, setEditingNoteText] = useState("");

			// Horon 表单草稿
			const [horonUrl, setHoronUrl] = useState("");
			const [horonKey, setHoronKey] = useState("");
			const [horonBootPolicy, setHoronBootPolicy] = useState("skip-persona-tagged");
			const [jevUrl, setJevUrl] = useState("");
			const [jevKey, setJevKey] = useState("");
			const [jevModel, setJevModel] = useState("");

			// MCP 网关 Profile 草稿
			const [gwProfile, setGwProfile] = useState("default");

			// 极简 VCPDeck 连接引导（仅需 Server URL + CLI Token）
			const [showConnectBox, setShowConnectBox] = useState(false);
			const [connectUrl, setConnectUrl] = useState("");
			const [connectToken, setConnectToken] = useState("");

			const notify = useCallback((msg, kind = "ok") => {
				setToast({ msg, kind });
				setTimeout(() => {
					setToast((cur) => (cur && cur.msg === msg ? null : cur));
				}, 3500);
			}, []);

			const syncDraftsFromState = useCallback((data) => {
				if (data?.horon?.config) {
					setHoronUrl(data.horon.config.remoteUrl || "");
					setHoronBootPolicy(data.horon.config.bootPolicy || "skip-persona-tagged");
					setJevUrl(data.horon.config.jevBaseUrl || "");
					setJevModel(data.horon.config.jevModel || "");
				}
				if (data?.mcpBridge?.mcpGatewayProfile) {
					setGwProfile(data.mcpBridge.mcpGatewayProfile);
				}
			}, []);

			const loadAll = useCallback(
				async (skipHealth = false) => {
					setLoading(true);
					try {
						const data = await apiFetch(
							`/state${skipHealth ? "?skipHealth=1" : ""}`,
						);
						setState(data);
						setTopicsOverride(null);
						syncDraftsFromState(data);
						if (data.activeAgent) {
							apiFetch(
								`/onering?agentName=${encodeURIComponent(data.activeAgent)}&limit=15`,
							)
								.then((r) => setOneRing(r?.messages || []))
								.catch(() => setOneRing([]));
						} else {
							setOneRing([]);
						}
					} catch (err) {
						notify(`加载状态失败：${err.message}`, "err");
					} finally {
						setLoading(false);
					}
				},
				[notify, syncDraftsFromState],
			);

			const loadAudit = useCallback(async () => {
				try {
					const data = await apiFetch("/tool-calls?limit=60");
					setToolCalls(data?.records || []);
				} catch {
					/* ignore */
				}
			}, []);

			useEffect(() => {
				void loadAll(false);
			}, [loadAll]);

			useEffect(() => {
				if (tab === "tcr") void loadAudit();
			}, [tab, loadAudit]);

			const handleActivateAgent = async (agentName) => {
				setBusy(true);
				try {
					const res = await apiFetch("/activate-agent", {
						method: "POST",
						body: JSON.stringify({ agentName, sessionId, scope: "global" }),
					});
					if (res?.state) {
						setState(res.state);
						syncDraftsFromState(res.state);
					}
					notify(res?.message || "已切换模式", "ok");
					if (agentName) {
						apiFetch(
							`/onering?agentName=${encodeURIComponent(agentName)}&limit=15`,
						)
							.then((r) => setOneRing(r?.messages || []))
							.catch(() => setOneRing([]));
					} else {
						setOneRing([]);
					}
				} catch (err) {
					notify(`切换失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleSaveMcpBridge = async (patch) => {
				setBusy(true);
				try {
					const updated = await apiFetch("/mcp-bridge/config", {
						method: "POST",
						body: JSON.stringify(patch),
					});
					setState((prev) =>
						prev
							? {
									...prev,
									mcpBridge: updated,
									registeredTools: updated.registeredTools || prev.registeredTools,
								}
							: prev,
					);
					notify("已保存并实时热更新 DSH 工具列表（无需重启）", "ok");
				} catch (err) {
					notify(`保存失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleProbeMcpBridge = async () => {
				setBusy(true);
				try {
					const probed = await apiFetch("/mcp-bridge/probe", {
						method: "POST",
						body: "{}",
					});
					setState((prev) =>
						prev
							? {
									...prev,
									mcpBridge: probed,
									registeredTools: probed.registeredTools || prev.registeredTools,
								}
							: prev,
					);
					notify("已完成网关与本机 PF 实时探测", "ok");
				} catch (err) {
					notify(`探测失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleSyncVcpPlugins = async () => {
				setBusy(true);
				try {
					const res = await apiFetch("/vcp-plugins/sync", {
						method: "POST",
						body: "{}",
					});
					if (res?.mcpBridge) {
						setState((prev) =>
							prev
								? {
										...prev,
										mcpBridge: res.mcpBridge,
										registeredTools:
											res.mcpBridge.registeredTools || prev.registeredTools,
									}
								: prev,
						);
					}
					const count = res?.toolCount ?? 0;
					const added = res?.added ?? 0;
					const updated = res?.updated ?? 0;
					notify(
						`已刷新 VCP 生态插件目录：共 ${count} 个命令（新增 ${added}，更新 ${updated}）`,
						"ok",
					);
				} catch (err) {
					notify(`刷新 VCP 生态插件目录失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleRefreshVcpSkills = async () => {
				setBusy(true);
				try {
					const res = await apiFetch("/vcp-skills/refresh", {
						method: "POST",
						body: "{}",
					});
					setState((prev) => {
						if (!prev) return prev;
						if (res?.mcpBridge) {
							return {
								...prev,
								mcpBridge: res.mcpBridge,
								registeredTools:
									res.mcpBridge.registeredTools || prev.registeredTools,
							};
						}
						return {
							...prev,
							mcpBridge: prev.mcpBridge
								? {
										...prev.mcpBridge,
										cachedVcpSkillsCount:
											res?.count ?? prev.mcpBridge.cachedVcpSkillsCount ?? 0,
									}
								: prev.mcpBridge,
						};
					});
					notify(`已刷新 VCP Skills 缓存（共 ${res?.count ?? 0} 个技能）`, "ok");
				} catch (err) {
					notify(`刷新 VCP Skills 缓存失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleSaveHoron = async (extra = {}) => {
				setBusy(true);
				try {
					const snap = await apiFetch("/horon/config", {
						method: "POST",
						body: JSON.stringify({
							enabled: true,
							remoteUrl: horonUrl,
							...(horonKey.trim() ? { remoteKey: horonKey.trim() } : {}),
							bootPolicy: horonBootPolicy,
							jevBaseUrl: jevUrl,
							...(jevKey.trim() ? { jevApiKey: jevKey.trim() } : {}),
							jevModel,
							sessionId,
							...extra,
						}),
					});
					setHoronKey("");
					setJevKey("");
					setState((prev) => (prev ? { ...prev, horon: snap } : prev));
					notify("Horon 配置已保存", "ok");
				} catch (err) {
					notify(`保存 Horon 配置失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleSyncHoron = async () => {
				setBusy(true);
				try {
					const res = await apiFetch("/horon/sync", {
						method: "POST",
						body: JSON.stringify({ sessionId }),
					});
					if (res?.snapshot) {
						setState((prev) => (prev ? { ...prev, horon: res.snapshot } : prev));
					}
					notify(
						`规则库已同步（version=${String(res?.sync?.version || "").slice(0, 12)}）`,
						"ok",
					);
				} catch (err) {
					notify(`同步失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleInstallStarter = async () => {
				setBusy(true);
				try {
					const res = await apiFetch("/horon/install-starter", {
						method: "POST",
						body: JSON.stringify({ sessionId }),
					});
					if (res?.snapshot) {
						setState((prev) => (prev ? { ...prev, horon: res.snapshot } : prev));
					}
					notify("已幂等装配种子反射电路并同步规则库", "ok");
				} catch (err) {
					notify(`装配失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleConnectServer = async () => {
				if (!connectUrl.trim() || !connectToken.trim()) {
					notify("请填写 VCPDeck Server URL 和 CLI Token", "err");
					return;
				}
				setBusy(true);
				try {
					const res = await apiFetch("/connect", {
						method: "POST",
						body: JSON.stringify({
							server: connectUrl.trim(),
							token: connectToken.trim(),
						}),
					});
					if (res?.state) {
						setState(res.state);
						syncDraftsFromState(res.state);
					}
					setConnectToken("");
					setShowConnectBox(false);
					const ver = res?.sync?.configVersion ?? 0;
					notify(
						ver > 0
							? `已连接 VCPDeck 并自动拉取插件配置（v${ver}）`
							: "已保存 VCPDeck 连接（服务端配置尚未初始化）",
						"ok",
					);
				} catch (err) {
					notify(`连接或拉取失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleConfigPull = async () => {
				setBusy(true);
				try {
					const res = await apiFetch("/config-sync/pull", {
						method: "POST",
						body: JSON.stringify({ force: true }),
					});
					if (res?.state) {
						setState(res.state);
						syncDraftsFromState(res.state);
					}
					notify(
						res?.sync?.configVersion > 0
							? `已从云端拉取插件配置（v${res.sync.configVersion}）`
							: "服务端配置中心尚未初始化",
						"ok",
					);
				} catch (err) {
					notify(`拉取失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleConfigPush = async () => {
				setBusy(true);
				try {
					const res = await apiFetch("/config-sync/push", {
						method: "POST",
						body: JSON.stringify({}),
					});
					if (res?.state) {
						setState(res.state);
						syncDraftsFromState(res.state);
					}
					notify(
						`已将本机插件配置推送至云端（v${res?.updated?.configVersion ?? "?"}）`,
						"ok",
					);
				} catch (err) {
					notify(`推送失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const handleToggleAutoSync = async (nextVal) => {
				setBusy(true);
				try {
					const st = await apiFetch("/settings", {
						method: "POST",
						body: JSON.stringify({ autoSyncConfig: nextVal }),
					});
					setState(st);
					notify(nextVal ? "已开启自动拉取云端配置" : "已关闭自动拉取");
				} catch (err) {
					notify(`保存失败：${err.message}`, "err");
				} finally {
					setBusy(false);
				}
			};

			const maskText = (text) => (demoMask ? "•••（演示脱敏）" : text);
			const activeAgentObj = (state?.agents || []).find(
				(a) => a.name === state?.activeAgent,
			);

			const refreshTopics = useCallback(
				async (includeArch = showArchivedTopics, agentOverride) => {
					const ag =
						agentOverride !== undefined
							? agentOverride
							: (state?.activeAgent ?? "");
					try {
						const res = await apiFetch(
							`/topics?agentName=${encodeURIComponent(ag)}&includeArchived=${includeArch ? "1" : "0"}`,
						);
						setTopicsOverride(res?.topics || []);
					} catch (err) {
						notify(`刷新话题失败：${err.message}`, "err");
					}
				},
				[showArchivedTopics, state?.activeAgent, notify],
			);

			const patchTopic = async (id, patch) => {
				try {
					await apiFetch(`/topics/${encodeURIComponent(id)}`, {
						method: "PATCH",
						body: JSON.stringify(patch),
					});
					await refreshTopics(showArchivedTopics);
				} catch (err) {
					notify(`更新话题失败：${err.message}`, "err");
				}
			};

			const removeTopic = async (t) => {
				if (t.deleteProtected) {
					notify("已开启防误删锁（🔒），请先解锁后再删除", "err");
					return;
				}
				try {
					await apiFetch(`/topics/${encodeURIComponent(t.id)}`, {
						method: "DELETE",
					});
					notify("已删除话题记录");
					await refreshTopics(showArchivedTopics);
				} catch (err) {
					notify(`删除话题失败：${err.message}`, "err");
				}
			};

			const createManualTopic = async () => {
				const title = window.prompt("请输入要登记的话题标题：", "新话题");
				if (!title || !title.trim()) return;
				const id = sessionId || `manual-${Date.now()}`;
				const agentName = state?.activeAgent || "__horon_only__";
				try {
					await apiFetch("/topics", {
						method: "POST",
						body: JSON.stringify({
							id,
							agentName,
							title: title.trim(),
						}),
					});
					notify("已登记到本地话题台账");
					await refreshTopics(showArchivedTopics);
				} catch (err) {
					notify(`登记失败：${err.message}`, "err");
				}
			};

			const batchTopics = async (action, extra = {}) => {
				const ids = Array.from(selectedTopicIds);
				if (ids.length === 0) return;
				try {
					const res = await apiFetch("/topics/batch", {
						method: "POST",
						body: JSON.stringify({ action, ids, ...extra }),
					});
					if (action === "delete") {
						const delN = res?.deletedIds?.length ?? 0;
						const skipN = res?.skippedProtectedIds?.length ?? 0;
						setSelectedTopicIds((prev) => {
							const next = new Set(prev);
							for (const id of res?.deletedIds || []) next.delete(id);
							return next;
						});
						notify(
							skipN > 0
								? `已删除 ${delN} 条，跳过 ${skipN} 条 🔒 加锁话题`
								: `已批量删除 ${delN} 条话题`,
							delN > 0 ? "ok" : "err",
						);
					} else {
						setSelectedTopicIds(new Set());
						notify(`已批量更新 ${res?.updatedCount ?? 0} 条话题`);
					}
					await refreshTopics(showArchivedTopics);
				} catch (err) {
					notify(`批量操作失败：${err.message}`, "err");
				}
			};

			const renderTopicsTab = () => {
				const horon = state?.horon;
				const rawTopics = topicsOverride ?? state?.topics ?? [];
				const topicsList = rawTopics.filter((t) => {
					if (topicSearch.trim()) {
						const q = topicSearch.trim().toLowerCase();
						return (
							(t.title || "").toLowerCase().includes(q) ||
							(t.note || "").toLowerCase().includes(q) ||
							(t.lastUserInput || "").toLowerCase().includes(q)
						);
					}
					return true;
				});
				const selectedCount = selectedTopicIds.size;
				const allVisibleSelected =
					topicsList.length > 0 &&
					topicsList.every((t) => selectedTopicIds.has(t.id));
				return h(
					React.Fragment,
					null,
					!state?.activeAgent
						? h(
								"div",
								{ className: "vds-card" },
								h(
									"div",
									{ className: "vds-row" },
									h(
										"span",
										{ className: "vds-card-title" },
										"⚡ 仅 Horon 模式（不使用 VCP 人设）",
									),
									h(
										"button",
										{
											type: "button",
											className: "vds-btn vds-btn-primary",
											onClick: () => setTab("horon"),
										},
										"管理 Horon 电路",
									),
								),
								h(
									"div",
									{ className: "vds-muted" },
									`Horon 状态：${horon?.config?.hasRemoteKey ? "已就绪" : "未配置 Key"} · 规则版本：${
										horon?.localVersion
											? horon.localVersion.slice(0, 12)
											: "未同步"
									} · 守卫数：${horon?.guardsCount ?? 0}`,
								),
							)
						: h(
								"div",
								{ className: "vds-card" },
								h(
									"div",
									{ className: "vds-row" },
									h(
										"span",
										{ className: "vds-card-title" },
										`OneRing 近期跨端流水（${state.activeAgent}）`,
									),
									h(
										"button",
										{
											type: "button",
											className: "vds-btn",
											onClick: () => void loadAll(true),
										},
										"↻",
									),
								),
								oneRing.length === 0
									? h("div", { className: "vds-muted" }, "暂无近期 OneRing 流水")
									: oneRing.slice(-8).map((msg, idx) =>
											h(
												"div",
												{
													key: msg.id || idx,
													style: {
														padding: "6px 8px",
														borderRadius: 6,
														background: "var(--dsw-alias-bg-base)",
														border: "1px solid var(--dsw-alias-border-l2)",
													},
												},
												h(
													"div",
													{ className: "vds-muted" },
													`${msg.senderName || msg.role}@${msg.frontendSource || "VCP"} · ${msg.createdAt || ""}`,
												),
												h("div", null, maskText(String(msg.content || "").slice(0, 220))),
											),
										),
							),
					h(
						"div",
						{ className: "vds-card" },
						h(
							"div",
							{ className: "vds-row", style: { justifyContent: "space-between" } },
							h(
								"span",
								{ className: "vds-card-title" },
								`本地话题台账 (${topicsList.length})`,
							),
							h(
								"div",
								{ className: "vds-row", style: { gap: 4 } },
								h(
									"button",
									{
										type: "button",
										className: "vds-btn",
										onClick: createManualTopic,
										title: "手动登记一条话题",
									},
									"+ 登记",
								),
								h(
									"button",
									{
										type: "button",
										className: `vds-btn ${showArchivedTopics ? "vds-btn-primary" : ""}`,
										onClick: () => {
											const next = !showArchivedTopics;
											setShowArchivedTopics(next);
											void refreshTopics(next);
										},
									},
									showArchivedTopics ? "含归档" : "仅活跃",
								),
								h(
									"button",
									{
										type: "button",
										className: "vds-btn",
										onClick: () => void refreshTopics(showArchivedTopics),
										title: "刷新台账",
									},
									"↻",
								),
							),
						),
						h("input", {
							className: "vds-input",
							value: topicSearch,
							onChange: (e) => setTopicSearch(e.target.value),
							placeholder: "搜索标题、备注或首句摘要…",
						}),
						h(
							"div",
							{
								className: "vds-row",
								style: {
									gap: 4,
									padding: "5px 7px",
									borderRadius: 6,
									background: "var(--dsw-alias-bg-base)",
									border: "1px solid var(--dsw-alias-border-l2)",
								},
							},
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									style: { padding: "2px 6px", fontSize: 10.5 },
									onClick: () => {
										setSelectedTopicIds((prev) => {
											const next = new Set(prev);
											if (allVisibleSelected) {
												for (const t of topicsList) next.delete(t.id);
											} else {
												for (const t of topicsList) next.add(t.id);
											}
											return next;
										});
									},
								},
								allVisibleSelected ? "取消全选" : "全选",
							),
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									style: { padding: "2px 6px", fontSize: 10.5 },
									onClick: () => {
										const next = new Set(
											topicsList
												.filter((t) => !t.deleteProtected && !t.pinned)
												.map((t) => t.id),
										);
										setSelectedTopicIds(next);
										notify(
											next.size > 0
												? `已选中 ${next.size} 条未加锁非置顶话题`
												: "暂无可清理条目",
										);
									},
								},
								"选可清理",
							),
							selectedCount > 0
								? h(
										React.Fragment,
										null,
										h(
											"button",
											{
												type: "button",
												className: "vds-btn",
												style: { padding: "2px 6px", fontSize: 10.5 },
												onClick: () => setSelectedTopicIds(new Set()),
											},
											`清空(${selectedCount})`,
										),
										h(
											"button",
											{
												type: "button",
												className: "vds-btn",
												style: { padding: "2px 6px", fontSize: 10.5 },
												onClick: () => void batchTopics("archive"),
											},
											"归档",
										),
										h(
											"button",
											{
												type: "button",
												className: "vds-btn",
												style: {
													padding: "2px 6px",
													fontSize: 10.5,
													color: "#ef4444",
													borderColor: "#ef444466",
												},
												onClick: () => void batchTopics("delete"),
											},
											`🗑 批量删除(${selectedCount})`,
										),
									)
								: h(
										"span",
										{ className: "vds-muted", style: { fontSize: 10.5 } },
										"勾选可批量删改",
									),
						),
						topicsList.length === 0
							? h(
									"div",
									{ className: "vds-muted" },
									"暂无登记话题（开启对话后将自动登记，也可点击「+ 登记」或由 vcp_topics 记录）",
								)
							: topicsList.map((t) => {
									const isEditing = editingNoteId === t.id;
									const isChecked = selectedTopicIds.has(t.id);
									return h(
										"div",
										{
											key: t.id,
											style: {
												padding: "7px 8px",
												borderRadius: 6,
												background: isChecked
													? "var(--dsw-alias-bg-layer-2)"
													: "var(--dsw-alias-bg-base)",
												border: `1px solid ${
													isChecked
														? "var(--dsw-alias-brand-primary, #3b82f6)"
														: "var(--dsw-alias-border-l2)"
												}`,
												display: "flex",
												flexDirection: "column",
												gap: 4,
												opacity: t.archived ? 0.65 : 1,
											},
										},
										h(
											"div",
											{ className: "vds-row", style: { alignItems: "flex-start", gap: 6 } },
											h("input", {
												type: "checkbox",
												checked: isChecked,
												onChange: (e) => {
													setSelectedTopicIds((prev) => {
														const next = new Set(prev);
														if (e.target.checked) next.add(t.id);
														else next.delete(t.id);
														return next;
													});
												},
												style: { marginTop: 3, cursor: "pointer", flexShrink: 0 },
											}),
											h(
												"div",
												{ style: { fontWeight: 600, flex: 1, minWidth: 0, wordBreak: "break-word" } },
												t.pinned ? "📌 " : "",
												t.deleteProtected ? "🔒 " : "",
												maskText(t.title || "未命名话题"),
											),
										),
										h(
											"div",
											{ className: "vds-row", style: { justifyContent: "space-between", fontSize: 10.5 } },
											h(
												"span",
												{ className: "vds-muted" },
												`${t.agentName === "__horon_only__" ? "仅 Horon" : t.agentName} · ${(t.updatedAt || "").slice(5, 16).replace("T", " ")}`,
											),
											h(
												"div",
												{ className: "vds-row", style: { gap: 4 } },
												h(
													"button",
													{
														type: "button",
														className: "vds-btn",
														style: { padding: "1px 5px", fontSize: 10.5 },
														title: t.pinned ? "取消置顶" : "置顶",
														onClick: () => void patchTopic(t.id, { pinned: !t.pinned }),
													},
													t.pinned ? "取消置顶" : "置顶",
												),
												h(
													"button",
													{
														type: "button",
														className: "vds-btn",
														style: { padding: "1px 5px", fontSize: 10.5 },
														title: "编辑备注",
														onClick: () => {
															setEditingNoteId(isEditing ? null : t.id);
															setEditingNoteText(t.note || "");
														},
													},
													"备注",
												),
												h(
													"button",
													{
														type: "button",
														className: "vds-btn",
														style: { padding: "1px 5px", fontSize: 10.5 },
														title: t.deleteProtected ? "点击解锁" : "开启防误删锁",
														onClick: () =>
															void patchTopic(t.id, {
																deleteProtected: !t.deleteProtected,
															}),
													},
													t.deleteProtected ? "🔒" : "🔓",
												),
												h(
													"button",
													{
														type: "button",
														className: "vds-btn",
														style: { padding: "1px 5px", fontSize: 10.5 },
														title: t.archived ? "取消归档" : "归档",
														onClick: () => void patchTopic(t.id, { archived: !t.archived }),
													},
													t.archived ? "恢复" : "归档",
												),
												h(
													"button",
													{
														type: "button",
														className: "vds-btn",
														style: { padding: "1px 5px", fontSize: 10.5 },
														title: "删除",
														onClick: () => void removeTopic(t),
													},
													"删",
												),
											),
										),
										isEditing
											? h(
													"div",
													{ className: "vds-row", style: { gap: 4, marginTop: 2 } },
													h("input", {
														className: "vds-input",
														value: editingNoteText,
														onChange: (e) => setEditingNoteText(e.target.value),
														placeholder: "输入备注…",
														style: { flex: 1, padding: "3px 6px", fontSize: 11 },
													}),
													h(
														"button",
														{
															type: "button",
															className: "vds-btn vds-btn-primary",
															style: { padding: "2px 8px", fontSize: 11 },
															onClick: async () => {
																await patchTopic(t.id, { note: editingNoteText });
																setEditingNoteId(null);
															},
														},
														"保存",
													),
												)
											: t.note
												? h("div", { style: { fontSize: 11.5 } }, maskText(t.note))
												: null,
										t.lastUserInput
											? h(
													"div",
													{ className: "vds-muted", style: { fontSize: 10.5 } },
													maskText(t.lastUserInput.slice(0, 90)),
												)
											: null,
									);
								}),
					),
				);
			};

			const renderProfileTab = () => {
				if (!activeAgentObj) {
					return h(
						"div",
						{ className: "vds-card" },
						h("div", { className: "vds-card-title" }, "角色档案"),
						h(
							"div",
							{ className: "vds-muted" },
							"当前处于「⚡ 仅 Horon（无人设）」模式；点击上方任意角色芯片即可查看档案并激活。",
						),
					);
				}
				return h(
					"div",
					{ className: "vds-card" },
					h(
						"div",
						{ className: "vds-row" },
						h("span", { className: "vds-card-title" }, activeAgentObj.name),
						h("span", { className: "vds-tag ok" }, `maid: ${activeAgentObj.maid}`),
					),
					h(
						"div",
						{ className: "vds-row" },
						h(
							"span",
							{ className: "vds-tag" },
							`日记本：${(activeAgentObj.diaries || []).join(", ") || "无"}`,
						),
						h(
							"span",
							{ className: "vds-tag" },
							`OneRing：${activeAgentObj.oneRingEnabled ? "开" : "关"}`,
						),
						h(
							"span",
							{ className: "vds-tag" },
							`MetaThinking：${activeAgentObj.metaThinkingEnabled ? "开" : "关"}`,
						),
					),
					h(
						"pre",
						{ className: "vds-pre" },
						maskText(activeAgentObj.personaText || "（未配置人设正文）"),
					),
				);
			};

			const renderHoronTab = () => {
				const horon = state?.horon;
				const cfg = horon?.config || {};
				return h(
					React.Fragment,
					null,
					h(
						"div",
						{ className: "vds-card" },
						h(
							"div",
							{ className: "vds-row" },
							h("span", { className: "vds-card-title" }, "⚡ Horon 云端活概念与纯 TS 门禁电路"),
							h(
								"span",
								{ className: `vds-tag ${cfg.hasRemoteKey ? "ok" : "warn"}` },
								cfg.hasRemoteKey ? `已配置 (${cfg.source})` : "未配置 Key",
							),
						),
						h(
							"div",
							{ className: "vds-row" },
							h(
								"span",
								{ className: "vds-tag" },
								`node:sqlite: ${horon?.sqliteAvailable ? "可用" : "需 Node>=22.5"}`,
							),
							h(
								"span",
								{ className: "vds-tag" },
								`规则版本: ${horon?.localVersion ? horon.localVersion.slice(0, 12) : "未同步"}`,
							),
							h(
								"span",
								{ className: "vds-tag" },
								`传感器 ${horon?.sensorsCount ?? 0} · 逻辑 ${horon?.logicCount ?? 0} · 守卫 ${horon?.guardsCount ?? 0}`,
							),
						),
						h(
							"div",
							{ className: "vds-row" },
							h(
								"button",
								{
									type: "button",
									className: "vds-btn vds-btn-primary",
									disabled: busy,
									onClick: handleSyncHoron,
								},
								"↻ 同步规则库",
							),
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									disabled: busy,
									onClick: handleInstallStarter,
								},
								"⚙ 装配种子电路",
							),
						),
					),
					h(
						"div",
						{ className: "vds-card" },
						h("div", { className: "vds-card-title" }, "连接与人设主权配置"),
						h("div", { className: "vds-muted" }, "Horon Remote URL"),
						h("input", {
							className: "vds-input",
							value: horonUrl,
							onChange: (e) => setHoronUrl(e.target.value),
							placeholder: "https://horon.xuzhen97.top",
						}),
						h(
							"div",
							{ className: "vds-muted" },
							`Remote Key（当前：${cfg.hasRemoteKey ? cfg.remoteKeyMasked : "未设置"}，留空保持不变）`,
						),
						h("input", {
							className: "vds-input",
							type: "password",
							value: horonKey,
							onChange: (e) => setHoronKey(e.target.value),
							placeholder: "输入新的 HORON_REMOTE_KEY",
						}),
						h("div", { className: "vds-muted" }, "VCP 激活时 Boot 过滤策略"),
						h(
							"select",
							{
								className: "vds-input",
								value: horonBootPolicy,
								onChange: (e) => setHoronBootPolicy(e.target.value),
							},
							h("option", { value: "skip-persona-tagged" }, "跳过人设类节点（推荐）"),
							h("option", { value: "circuit-only" }, "仅保留电路规则节点"),
							h("option", { value: "full" }, "全量保留"),
						),
						h("div", { className: "vds-muted" }, "可选 Jev 复筛模型（如 perplexity/pplx-decider-v1.2）"),
						h("input", {
							className: "vds-input",
							value: jevModel,
							onChange: (e) => setJevModel(e.target.value),
						}),
						h(
							"div",
							{ className: "vds-muted" },
							`Jev API Key（当前：${cfg.hasJevApiKey ? cfg.jevApiKeyMasked : "未设置"}）`,
						),
						h("input", {
							className: "vds-input",
							type: "password",
							value: jevKey,
							onChange: (e) => setJevKey(e.target.value),
							placeholder: "留空保持当前 Jev Key",
						}),
						h(
							"button",
							{
								type: "button",
								className: "vds-btn vds-btn-primary",
								disabled: busy,
								onClick: () => void handleSaveHoron(),
							},
							"保存 Horon 配置",
						),
					),
					(horon?.guards || []).length > 0
						? h(
								"div",
								{ className: "vds-card" },
								h("div", { className: "vds-card-title" }, "当前守卫状态"),
								...(horon.guards || []).map((g) =>
									h(
										"div",
										{ key: g.id, className: "vds-row" },
										h("span", null, `${g.name} (${g.tool})`),
										h(
											"span",
											{ className: `vds-tag ${g.active ? "ok" : "warn"}` },
											g.active ? "PASS" : "BLOCKED",
										),
									),
								),
							)
						: null,
				);
			};

			const renderMcpTab = () => {
				const d = state?.mcpBridge;
				const reg = state?.registeredTools;
				if (!d) {
					return h(
						"div",
						{ className: "vds-card" },
						h("div", { className: "vds-muted" }, "尚未读取到 MCP 集成状态"),
					);
				}
				const dupMcp = [
					...(d.mcpGatewayEnabled ? d.conflicts?.duplicateGatewayServers || [] : []),
					...(d.pfLocalEnabled ? d.conflicts?.duplicatePfServers || [] : []),
				];
				const legacyPlugins = d.conflicts?.legacyPlugins || [];
				return h(
					React.Fragment,
					null,
					dupMcp.length > 0 || legacyPlugins.length > 0
						? h(
								"div",
								{ className: "vds-warn-banner" },
								h("strong", null, "⚠ 检测到 DSH 存在可替换的旧配置/旧插件"),
								dupMcp.length > 0
									? h(
											"div",
											null,
											`mcp-manager.json 重复条目：${dupMcp.join(", ")}（位于 ${d.conflicts.mcpManagerPath}）`,
										)
									: null,
								legacyPlugins.length > 0
									? h("div", null, `重复插件：${legacyPlugins.join(", ")}`)
									: null,
								h(
									"div",
									{ className: "vds-muted" },
									"确认本插件运行正常后可停用上述旧项，避免重复工具与双重 Hook 触发。",
								),
							)
						: null,
					h(
						"div",
						{ className: "vds-card" },
						h(
							"div",
							{ className: "vds-row", style: { justifyContent: "space-between" } },
							h("span", { className: "vds-card-title" }, "☁ 云端插件配置中心（仅凭 Server + CLI Token 自动配好）"),
							h(
								"span",
								{ className: "vds-tag ok" },
								`已同步 v${state?.configSync?.syncedConfigVersion ?? 0}`,
							),
						),
						h(
							"div",
							{ className: "vds-switch-row" },
							h(
								"label",
								null,
								h("input", {
									type: "checkbox",
									checked: state?.configSync?.autoSyncConfig !== false,
									disabled: busy,
									onChange: (e) => void handleToggleAutoSync(e.target.checked),
								}),
								"启动及刷新时自动从 VCPDeck Server 拉取配置更新",
							),
						),
						h(
							"div",
							{ className: "vds-row" },
							h(
								"button",
								{
									type: "button",
									className: "vds-btn vds-btn-primary",
									disabled: busy,
									onClick: () => void handleConfigPull(),
								},
								"↻ 从云端拉取",
							),
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									disabled: busy,
									onClick: () => void handleConfigPush(),
								},
								"↑ 推送本机到云端",
							),
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									disabled: busy,
									onClick: () => {
										setConnectUrl(state?.envSummary?.server || "");
										setShowConnectBox((v) => !v);
									},
								},
								showConnectBox ? "收起连接表单" : "修改 Server / Token",
							),
						),
					),
					h(
						"div",
						{ className: "vds-card" },
						h(
							"div",
							{ className: "vds-row" },
							h("span", { className: "vds-card-title" }, "内嵌 MCP 能力热插拔开关"),
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									disabled: busy,
									onClick: handleProbeMcpBridge,
								},
								busy ? "探测中…" : "↻ 探测连通",
							),
						),
						h(
							"div",
							{ className: "vds-muted" },
							`当前已注册工具：核心 ${reg?.core ?? "-"} · 网关 ${reg?.gateway ?? "-"} · PF ${reg?.pf ?? "-"}（拨动开关秒级热生效，无需重启 DSH）`,
						),
					),
					h(
						"div",
						{ className: "vds-card" },
						h(
							"div",
							{ className: "vds-row" },
							h("span", { className: "vds-card-title" }, "🌐 VCPDeck MCP 网关"),
							h(
								"span",
								{
									className: `vds-tag ${
										!d.mcpGatewayEnabled
											? ""
											: d.gatewayProbe
												? d.gatewayProbe.ok
													? "ok"
													: "err"
												: "ok"
									}`,
								},
								!d.mcpGatewayEnabled
									? "已关闭"
									: d.gatewayProbe
										? d.gatewayProbe.ok
											? `在线 · ${d.gatewayProbe.toolCount} 工具`
											: "离线/异常"
										: "已开启",
							),
						),
						h(
							"div",
							{ className: "vds-switch-row" },
							h(
								"label",
								null,
								h("input", {
									type: "checkbox",
									checked: Boolean(d.mcpGatewayEnabled),
									disabled: busy,
									onChange: (e) =>
										void handleSaveMcpBridge({
											mcpGatewayEnabled: e.target.checked,
										}),
								}),
								"启用网关工具（vd_mcp_list_catalog / vd_mcp_search_tools / vd_mcp_describe_tools / vd_mcp_call_tool）",
							),
						),
						h(
							"div",
							{ className: "vds-row" },
							h("input", {
								className: "vds-input",
								style: { flex: 1 },
								value: gwProfile,
								onChange: (e) => setGwProfile(e.target.value),
								placeholder: "default",
							}),
							h(
								"button",
								{
									type: "button",
									className: "vds-btn vds-btn-primary",
									disabled: busy,
									onClick: () =>
										void handleSaveMcpBridge({
											mcpGatewayProfile: gwProfile.trim() || "default",
										}),
								},
								"保存 Profile",
							),
						),
						d.gatewayProbe && !d.gatewayProbe.ok && d.mcpGatewayEnabled
							? h("div", { className: "vds-tag err" }, d.gatewayProbe.error)
							: null,
					),
					h(
						"div",
						{ className: "vds-card" },
						h(
							"div",
							{ className: "vds-row" },
							h("span", { className: "vds-card-title" }, "🛠 ProjectForge 本机工具 (pf_*)"),
							h(
								"span",
								{
									className: `vds-tag ${
										!d.pfLocalEnabled
											? ""
											: d.pfProbe
												? d.pfProbe.ok
													? "ok"
													: "err"
												: d.pfEndpoint?.hasToken
													? "ok"
													: "warn"
									}`,
								},
								!d.pfLocalEnabled
									? "已关闭"
									: d.pfProbe
										? d.pfProbe.ok
											? `在线 · ${d.pfToolCount} 工具`
											: "未连接"
										: d.pfEndpoint?.hasToken
											? `已开启 · ${d.pfToolCount} 工具`
											: "缺少本机 Token",
							),
						),
						h(
							"div",
							{ className: "vds-switch-row" },
							h(
								"label",
								null,
								h("input", {
									type: "checkbox",
									checked: Boolean(d.pfLocalEnabled),
									disabled: busy,
									onChange: (e) =>
										void handleSaveMcpBridge({
											pfLocalEnabled: e.target.checked,
										}),
								}),
								`启用本机直连 ProjectForge（${d.pfToolCount} 个 pf_* 工具）`,
							),
						),
						h(
							"div",
							{ className: "vds-row" },
							h("span", { className: "vds-tag" }, `端点：${d.pfEndpoint?.baseUrl || "-"}`),
							h(
								"span",
								{ className: `vds-tag ${d.pfEndpoint?.hasToken ? "ok" : "warn"}` },
								d.pfEndpoint?.hasToken ? "Token 已就绪" : "未检测到 Token",
							),
						),
						d.pfProbe && !d.pfProbe.ok && d.pfLocalEnabled
							? h("div", { className: "vds-tag err" }, d.pfProbe.error)
							: null,
					),
					h(
						"div",
						{ className: "vds-card" },
						h(
							"div",
							{ className: "vds-row" },
							h("span", { className: "vds-card-title" }, "🧩 VCP 生态插件 & SkillBridge 技能"),
							h(
								"span",
								{ className: "vds-tag" },
								`${d.cachedVcpSkillsCount ?? 0} 缓存技能`,
							),
						),
						h(
							"div",
							{ className: "vds-switch-row" },
							h(
								"label",
								null,
								h("input", {
									type: "checkbox",
									checked: d.vcpSkillsAutoExpand !== false,
									disabled: busy,
									onChange: (e) =>
										void handleSaveMcpBridge({
											vcpSkillsAutoExpand: e.target.checked,
										}),
								}),
								"每轮按语义自动展开匹配的 VCP Skill（本地初筛 + 可选 JEV 复筛）",
							),
						),
						h(
							"div",
							{ className: "vds-row" },
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									disabled: busy,
									onClick: handleSyncVcpPlugins,
								},
								"刷新 VCP 生态插件目录",
							),
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									disabled: busy,
									onClick: handleRefreshVcpSkills,
								},
								"刷新 VCP Skills 缓存",
							),
						),
					),
				);
			};

			const renderTcrTab = () =>
				h(
					"div",
					{ className: "vds-card" },
					h(
						"div",
						{ className: "vds-row" },
						h("span", { className: "vds-card-title" }, "本地脱敏调用实况"),
						h(
							"button",
							{ type: "button", className: "vds-btn", onClick: () => void loadAudit() },
							"↻ 刷新",
						),
					),
					toolCalls.length === 0
						? h("div", { className: "vds-muted" }, "暂无调用记录")
						: toolCalls.map((item) =>
								h(
									"div",
									{
										key: item.id,
										style: {
											padding: "6px 8px",
											borderRadius: 6,
											cursor: "pointer",
											background: "var(--dsw-alias-bg-base)",
											border: "1px solid var(--dsw-alias-border-l2)",
										},
										onClick: () =>
											setSelectedCallId(selectedCallId === item.id ? null : item.id),
									},
									h(
										"div",
										{ className: "vds-row" },
										h("strong", null, `${item.toolName} · ${item.command}`),
										h(
											"span",
											{ className: `vds-tag ${item.status === "success" ? "ok" : "err"}` },
											`${item.status} · ${item.durationMs}ms`,
										),
									),
									h(
										"div",
										{ className: "vds-muted" },
										`${item.agentName || "-"} · ${item.summary} · ${item.timestamp}`,
									),
									selectedCallId === item.id
										? h(
												"pre",
												{ className: "vds-pre", style: { marginTop: 6 } },
												maskText(
													JSON.stringify(
														{
															args: item.argsPreview,
															result: item.resultPreview,
															error: item.errorMessage,
														},
														null,
														2,
													),
												),
											)
										: null,
								),
							),
				);

			return h(
				"div",
				{
					className: "vds-root",
					style: isMainPanel
						? { maxWidth: 920, margin: "0 auto", width: "100%" }
						: undefined,
				},
				h(
					"div",
					{ className: "vds-top" },
					h(
						"div",
						{ className: "vds-row" },
						h(
							"div",
							{ className: "vds-brand" },
							h("span", { className: "vds-logo" }, "V"),
							h("span", null, "VCP Agents (DSH)"),
						),
						h(
							"div",
							{ className: "vds-row" },
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									onClick: () => setDemoMask((v) => !v),
								},
								demoMask ? "👁 脱敏中" : "👁 脱敏",
							),
							h(
								"button",
								{
									type: "button",
									className: `vds-btn ${!state?.activeAgent ? "vds-btn-active" : ""}`,
									disabled: busy,
									onClick: () => void handleActivateAgent(""),
								},
								"⚡ 仅 Horon",
							),
							h(
								"button",
								{
									type: "button",
									className: "vds-btn",
									disabled: loading,
									onClick: () => void loadAll(false),
								},
								loading ? "…" : "↻",
							),
						),
					),
					h(
						"div",
						{ className: "vds-row", style: { justifyContent: "space-between" } },
						h(
							"div",
							{ className: "vds-muted" },
							state?.envSummary
								? `已连 ${maskText(state.envSummary.server)} (${state.envSummary.name || "env"}) · 本机：${
										state.localClient?.client?.name || "未绑定"
									}`
								: state?.envError || "尚未连接 VCPDeck Server",
						),
						h(
							"button",
							{
								type: "button",
								className: "vds-btn",
								style: { padding: "2px 8px", fontSize: 11 },
								onClick: () => {
									if (!connectUrl && state?.envSummary?.server) {
										setConnectUrl(state.envSummary.server);
									}
									setShowConnectBox((v) => !v);
								},
							},
							state?.envSummary ? (showConnectBox ? "收起" : "连接设置") : "填写连接",
						),
					),
					showConnectBox || (!loading && !state?.envSummary)
						? h(
								"div",
								{
									className: "vds-card",
									style: { marginTop: 6, gap: 6 },
								},
								h(
									"div",
									{ className: "vds-card-title" },
									"🔗 快速接入 VCPDeck（保存后自动拉取全套插件配置）",
								),
								h("input", {
									className: "vds-input",
									value: connectUrl,
									onChange: (e) => setConnectUrl(e.target.value),
									placeholder: "Server URL（如 https://vcpdeck.example.com）",
								}),
								h("input", {
									className: "vds-input",
									type: "password",
									value: connectToken,
									onChange: (e) => setConnectToken(e.target.value),
									placeholder: "CLI Bearer Token（vcp_...）",
								}),
								h(
									"button",
									{
										type: "button",
										className: "vds-btn vds-btn-primary",
										disabled: busy,
										onClick: () => void handleConnectServer(),
									},
									busy ? "连接并拉取中…" : "保存并自动拉取配置",
								),
							)
						: null,
				),
				h(
					"div",
					{ className: "vds-chips" },
					h(
						"button",
						{
							type: "button",
							className: `vds-chip horon ${!state?.activeAgent ? "active" : ""}`,
							disabled: busy,
							onClick: () => void handleActivateAgent(""),
						},
						"⚡ 仅 Horon",
					),
					...(state?.agents || []).map((ag) =>
						h(
							"button",
							{
								key: ag.id || ag.name,
								type: "button",
								className: `vds-chip ${state?.activeAgent === ag.name ? "active" : ""}`,
								disabled: busy,
								onClick: () => void handleActivateAgent(ag.name),
							},
							ag.name,
						),
					),
				),
				h(
					"div",
					{ className: "vds-tabs" },
					[
						["topics", "话题 & OneRing"],
						["profile", "角色档案"],
						["horon", "Horon 电路"],
						["mcp", "MCP 集成"],
						["tcr", "调用实况"],
					].map(([id, label]) =>
						h(
							"button",
							{
								key: id,
								type: "button",
								className: `vds-tab ${tab === id ? "active" : ""}`,
								onClick: () => setTab(id),
							},
							label,
						),
					),
				),
				h(
					"div",
					{ className: "vds-main" },
					tab === "topics"
						? renderTopicsTab()
						: tab === "profile"
							? renderProfileTab()
							: tab === "horon"
								? renderHoronTab()
								: tab === "mcp"
									? renderMcpTab()
									: renderTcrTab(),
				),
				toast
					? h("div", { className: `vds-toast ${toast.kind}` }, toast.msg)
					: null,
			);
		}

		return {
			inject: ["slots", "sidebarRightTabs"],
			apply(ctx) {
				installStyles();
				ctx.sidebarRightTabs.register({
					id: "vcpdeck-studio",
					kind: "vcpdeck-studio",
					keepMounted: true,
					title: () => "VCP Studio",
					guide: [
						{
							id: "vcpdeck-studio",
							order: 90,
							icon: StudioIcon,
							title: () => "VCP Studio",
							description: () =>
								"统一管理 VCP 多角色人设、OneRing 跨端流水、纯 TS Horon 门禁电路、VCPDeck MCP 网关与本机 ProjectForge 热开关。",
						},
					],
				});

				ctx.slots.inject("sidebar.right.pane.tab", () =>
					ctx.slots.register(
						{
							name: "sidebar.right.pane.tab",
							key: "vcpdeck-studio",
							inject: (sessionId) => ({ sessionId }),
						},
						StudioPanel,
					),
				);

				// 左侧栏全局面板入口（即使在无会话首页也可一键打开 VCP Studio）
				ctx.slots.inject("main", () =>
					ctx.slots.register(
						{ name: "main", key: "vcpdeck-studio" },
						() => h(StudioPanel, { sessionId: "", isMainPanel: true }),
					),
				);

				ctx.slots.inject("sidebar.panellist", () =>
					ctx.slots.register(
						{
							name: "sidebar.panellist",
							id: "vcpdeck-studio",
							order: 20,
							label: () => "VCP Studio",
						},
						(owner = {}) => h(StudioIcon, { size: owner.size ?? 16 }),
					),
				);
			},
		};
	},
});
