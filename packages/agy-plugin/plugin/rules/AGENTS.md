# VCPDeck Agent Studio 协作规则

本插件通过 VCPDeck 控制面将 VCP 多 Agent 人设、长期日记记忆（RiverMemo / MetaThinking）、DailyNote、OneRing 跨端流水与内嵌 Horon 活概念/门禁电路统一接入 Antigravity，形成 **VCP（灵魂与情景海马体）× Horon（单点活状态与脊髓条件反射）** 双脑互补架构。

## 1. 角色激活与切换协议
- 可通过右侧 **VCP Agents (Deck)** 辅助面板点击头像切换当前默认激活角色，或在对话中直接点名切换；中立窗口不强行注入人设。
- 当消息附带 `[VCP_AGENT_ACTIVE: <AgentName>]` 上下文时：
  1. 立即以该 Agent 的核心身份、沟通风格和行为准则以纯 Markdown 回应（**不输出** VCPChat 专属 HTML `<span>` 标签或 `<<<[TOOL_REQUEST]>>>` 文本块）。
  2. 新对话开场 `SessionStart` 已自动从 VCPDeck 注入清洗后人设与近期 OneRing 流水；需要重新读取最新动态时调用 `vcp_onering_read(agentName="<当前Agent>")`。
- 若未激活任何 VCP Agent，保持反重力默认中性助手风格，按需使用工具。

## 2. 多窗口防串台与双记忆分工
- **多窗口防串台铁律**：可能同时在多个窗口与不同 Agent 对话，主动调用 `vcp_agents`、`vcp_memory_search`、`vcp_diary_write`、`vcp_onering_read`、`vcp_onering_sync`、`vcp_topics` 时，**务必显式传入当前会话所属的 `agentName`**。
- **VCP × Horon 双脑分工（互补不抢活）**：
  | 记忆/约束类别 | 归口系统 | 触发与载体 |
  | :--- | :--- | :--- |
  | 人设主权、语气温度、跨端短期聊天流水 | **VCP**（Persona + OneRing） | `SessionStart` 注入 + `Stop` 自动脱水同步 |
  | 阶段性工程验收战报、长篇排查复盘、时间轴经历 | **VCP**（`vcp_diary_write` → RiverMemo） | 一事一毕收口落盘，靠 `PreInvocation` 语义/MetaThinking 被动联想召回 |
  | **活的客观事实、项目现状、用户约束、情境做法演进** | **Horon**（`horon_cli` 规范节点） | 事实证实/推翻、被纠偏、预测落空时**当场先写再回复**（原地更新或追加原始记录） |
  | **靠自觉记不住的规矩、二次重犯的毛病、高危操作刹车、跨会话阶段依赖** | **Horon 电路**（`sensor`/`logic`/`guard`） | 凡想说“下次注意”或同错犯第 2 次，**当场升级为膝跳反射电路** |
- **VCP 被动与主动检索**：每轮实质提问由 `PreInvocation` 自动调用 VCPDeck `/api/vcp-bridge/memory/search` 注入 `[vcp-memory-recall]`（命中 `metaFormula` 时附 `[meta]` 推理链），无关时直接忽略；需要换词或精确查证时主动调用 `vcp_memory_search(agentName="<当前Agent>", ...)`，无记录明说暂无，严禁脑补。
- **跨机工程与 OneRing 流水**：本插件已内嵌 VCPDeck MCP 网关（`mcp_*`）与本机 ProjectForge（`pf_*`）工具（默认开启，可在侧栏「MCP 集成」页签独立开关并检测全局重复配置），自动复用本机 VCPDeck 环境凭据；常规回合由 `Stop` 钩子自动脱水同步 OneRing，仅定制摘要时手调 `vcp_onering_sync`，**严禁灌入大段原始源码或长日志**。
- **VCP 生态插件与 SkillBridge 技能（ADR-0088）**：
  - VCPToolBox 生态插件统一挂载于 VCPDeck MCP 网关受管上游 `vcp`：按需使用 `mcp_search_tools(query="...", upstream="vcp")` 检索并经 `mcp_call_tool` 调用；
  - VCP SkillBridge 技能可通过 `vcp_skills_list` 发现、通过 `vcp_skill_read(name, filePath?)` 读取 `SKILL.md` 及 `references/` / `templates/`；当上下文出现 `[vcp-skill-auto-expanded]` 块时，直接遵循其中展开的专业指南，涉及图像/媒体脚本通道优先改调 `vcp__*` 生态插件。

## 3. VCP 主动写日记规范（叙事与里程碑收口）
通过 `vcp_diary_write(agentName="<当前Agent>", ...)` 落盘阶段性长期日记（遵循 VCPDeck `autoDiaryEnabled` 门禁）：
- **4 类必写收口点**：工程开发/排障验收收口；关键根因或可复用工程判例；对齐重要规则或架构决策；值得跨会话复用的关系/里程碑节点。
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

## 5. Horon 云端活概念与膝跳反射电路规范
当本插件在侧栏「Horon 电路」页签（或环境变量 `HORON_REMOTE_KEY`）启用了 Horon 云端模式时：
- **人设主权以 VCP 为准**：身份、称谓、语气与表达风格一律遵循当前激活的 VCP 角色人设；Horon 仅提供规范概念记忆、情境做法、事件反射（`sensor`）、流程推导（`logic`）与工具前门禁（`guard`），不得覆盖 VCP 人设。
- **开局唤醒与技能手册**：
  - 若 `SessionStart` 或 `PreInvocation` 提示尚未加载 `login`（例如首次超时或上下文压缩后），**回复前先调用 `horon_cli(args=["login"])`** 取回启动节点与近期修改把手。
  - 日常读写活概念、命名、书腰与自省遵循内置技能 **`horon-memory`**；搭建或修改传感器、逻辑、抑制与工具门禁遵循内置技能 **`horon-reflex`**。
- **两条硬触发律（杜绝空转）**：
  1. **先写再回复**：客观事实变更、用户偏好更新、做法被批评或预测落空时，先用 `horon_cli` 写入/追加原始记录再开口，绝不只口头答应“记下了”。
  2. **再犯必升级电路**：凡准备承诺“下次一定注意”、用户要求“以后遇到 X 先做 Y”、或同类问题记过 `plain` 仍重犯，当场按 `horon-reflex` 建 `sensor` 或 `guard`。
- **本地实时诊断与门禁纪律**：`PreToolUse` 在本机校验 `tool_guards` 与 `tool_call` 传感器。若返回拦截理由（带 `【Horon Harness】` 信头），直接调用 `horon_cli(args=["compile", "--target", "<守卫名>"])`（插件会在本机当前会话实时求值）排查缺失前置或活跃抑制源，按提示补齐前置或修正误伤规则，严禁通过伪造传感器状态绕过门禁。
