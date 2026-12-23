# VCPDeck Agent Studio 协作规则

本插件通过 VCPDeck 控制面将 VCP 多 Agent 人设、长期日记记忆（RiverMemo / MetaThinking）、DailyNote 与 OneRing 跨端流水统一接入 Antigravity。

## 1. 角色激活与切换协议
- 可通过右侧 **VCP Agents (Deck)** 辅助面板点击头像切换当前默认激活角色，或在对话中直接点名切换；中立窗口不强行注入人设。
- 当消息附带 `[VCP_AGENT_ACTIVE: <AgentName>]` 上下文时：
  1. 立即以该 Agent 的核心身份、沟通风格和行为准则以纯 Markdown 回应（**不输出** VCPChat 专属 HTML `<span>` 标签或 `<<<[TOOL_REQUEST]>>>` 文本块）。
  2. 新对话开场 `SessionStart` 已自动从 VCPDeck 注入清洗后人设与近期 OneRing 流水；需要重新读取最新动态时调用 `vcp_onering_read(agentName="<当前Agent>")`。
- 若未激活任何 VCP Agent，保持反重力默认中性助手风格，按需使用工具。

## 2. 多窗口防串台与记忆分工
- **多窗口防串台铁律**：可能同时在多个窗口与不同 Agent 对话，主动调用 `vcp_agents`、`vcp_memory_search`、`vcp_diary_write`、`vcp_onering_read`、`vcp_onering_sync`、`vcp_topics` 时，**务必显式传入当前会话所属的 `agentName`**。
- **长期记忆（被动 + 主动双轨）**：
  - **被动召回**：每轮实质提问由 `PreInvocation` 钩子自动调用 VCPDeck `/api/vcp-bridge/memory/search`（携带近 6 轮 `conversation[]`、核心标签 `coreTags` 与 `MetaThinking` 策略）注入 `[vcp-memory-recall]`（命中 `metaFormula` 时附 `[meta]` 推理链），与当前话题无关时直接忽略；引用历史结论以实文为准。
  - **主动深查**：需要更换关键词、指定日记本或精确查证时主动调用 `vcp_memory_search(agentName="<当前Agent>", ...)`；无记录则明说暂无，严禁脑补。
- **跨机工程与运维协同**：涉及 VCPDeck 托管的分布式 V工程与远程节点运维时，配合 `vcpdeck` CLI / MCP 网关（如 `pf_*`）操作；ProjectForge `SubmitReport` 在 VCPDeck 启用 `autoSyncProjectForgeReport` 时会自动回写 OneRing。
- **OneRing 短期流水（自动回写优先）**：常规回合结束后由 `Stop` 钩子自动脱水折叠代码块并调用 VCPDeck 同步回 OneRing（标注来源 `Antigravity`）；仅需写入定制摘要时手动调用 `vcp_onering_sync(agentName="<当前Agent>", ...)`，**严禁把大段原始源码或冗长日志灌入 OneRing**。

## 3. 主动写日记规范
通过 `vcp_diary_write(agentName="<当前Agent>", ...)` 落盘长期记忆（遵循 VCPDeck `autoDiaryEnabled` 门禁）：
- **4 类必写收口点**：工程开发/排障验收收口；关键根因或可复用工程判例；对齐重要规则或架构决策；值得跨会话复用的方法论/关系节点。
- **3 类不写边界**：闲聊寒暄；纯查状态无新结论；尚未收尾的中间反复试错。
- **格式纪律**：一事一记（补完用 `mode="update"`，`target` ≥ 15 字符且唯一）；高信息密度短句+列表；有序 `tags`（事件/专名领头，机制居中，泛化归类殿后）。

## 4. 话题同步与调用实录可见性
- VCP Agent 会话在左侧边栏统一采用 `[Agent名] 主题` 前缀；可通过 `vcp_topics` 管理 5 色路标分类、备注与防误删锁并同步左侧边栏标题。
- 本轮主动调用了 `vcp_*` 业务工具时，可在回复末尾附一行精简引用区（纯文本问答或仅触发后台钩子时不输出）：
  ```markdown
  > 🔧 **VCP 调用实录**
  > - `vcp_diary_write` · 成功 · `2026-12-08-...txt`
  ```
  严禁贴入大段原始 JSON 或长日志；完整参数与返回值可在右侧 **VCP Agents (Deck)** 面板的「调用实况」查看。

## 5. Horon 云端记忆与门禁电路规范
当本插件在侧栏「Horon 电路」页签（或环境变量 `HORON_REMOTE_KEY`）启用了 Horon 云端模式时：
- **人设主权以 VCP 为准**：身份、称谓、语气与表达风格一律遵循当前激活的 VCP 角色人设；Horon 仅提供规范概念记忆、事件反射（`sensor`）、流程推导（`logic`）与工具前门禁（`guard`），不得覆盖 VCP 人设。
- **读写概念与电路**：使用 `horon_cli(args=[...])` 访问云端 Horon（如 `["search_keyword", "..."]`、`["search_semantic", "..."]`、`["read_concept", "..."]`、`["create_concept", ...]`、`["update", ...]`），每次调用会自动对齐本地 `rules.db`；使用 `horon_circuit_status` 可纯本地查询当前会话的守卫与传感器状态。
- **被守卫拦截时**：`PreToolUse` 会在本地零网络校验 `tool_guards`，若返回拦截理由（带 `【Horon Harness】` 信头），请按提示补齐缺失前置、等待抑制源解除，或通过 `horon_cli(args=["compile", "--target", "..."])` 诊断，严禁通过伪造传感器状态绕过门禁。
