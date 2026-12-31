# VCPToolBox 桥接与外部 Agent 接入指南（VCP Bridge）

> 状态：Current｜维护责任：项目维护者｜最后核验：2026-12-08｜适用版本：`0.37.1` / 当前 `main`

本文说明 VCPDeck 与 `VCPToolBox` 之间的双向协作架构、运行契约、配置方式，以及如何把 VCPDeck 托管的 **VCP 角色人设、长期记忆（RiverMemo / DailyNote）、元思考推理链（MetaThinking / `metaFormula`）、跨端流水（OneRing）** 与 **分布式 ProjectForge（V 工程）** 稳定接入其它外部 Agent（支持 Hook 的宿主或纯 MCP / CLI / A2A 宿主）。

长期决策依据见 [ADR-0077](../adr/0077-vcp-memory-and-onering-bridge.md) 与 [ADR-0076](../adr/0076-distributed-projectforge-control-plane.md)；跨运行时协议定义与运行事实以 [vcp-bridge.ts](../../packages/shared/src/vcp-bridge.ts)、[projectforge.ts](../../packages/shared/src/projectforge.ts)、[schema.prisma](../../packages/server/prisma/schema.prisma)、[vcp-bridge.service.ts](../../packages/server/src/vcp-bridge/vcp-bridge.service.ts) 与 [projectforge.service.ts](../../packages/server/src/projectforge/projectforge.service.ts) 为准。

---

## 1. 定位与边界

### 1.1 双视角拓扑

VCPDeck 在整套 VCP 生态里承担**控制面中枢（Single Control Plane）**角色：

```text
其它 Agent 宿主（Claude Code / Codex / OpenClaw / Cursor / Antigravity / A2A Runner / 自研 Bot）
        │
        │  仅持有 VCPDeck Bearer Token 与目标角色名（不接触 VCPToolBox 原始密钥）
        ▼
  VCPDeck Control Plane（统一托管人设、日记本绑定、CoreTags、MetaThinking 策略与开关）
    ├── MCP Gateway: POST /api/mcp/:profile & `vcpdeck mcp stdio`
    ├── REST / SDK:  /api/vcp-bridge/* (`@vcpdeck/sdk`)
    ├── CLI:         `vcpdeck vcp ...`
    └── A2A Hook:    POST /api/a2a (`SendMessage`) 首轮自动注入
        │
        ▼
  VCPToolBox 上游服务
    ├── Memory Read API: POST <vcpUrl>/v1/memory/search        （Bearer memoryToken）
    └── HumanTool API:   POST <humanToolUrl>/v1/human/tool     （Bearer humanToolToken，调用 DailyNote / OneRingBridge）
```

### 1.2 核心非目标与真实边界

1. **只桥接记忆、流水与人设副本，不重写向量库**：向量索引、物理日记文件与 OneRing 消息库的权威仍在 `VCPToolBox`；VCPDeck 仅在本地 SQLite 中持久化连接配置（密文 Token）与角色策略绑定（`VcpAgentBinding`）。
2. **人设模板为单向导入，不回写源盘**：`VcpAgentBinding.personaText`（上限 64,000 字符）可通过控制台、受控机只读扫描（`files.roots` + `files.readText`）或 CLI 单向导入存库；VCPDeck 不会修改或覆盖 VCPToolBox 源盘的 `Agent/*.txt`。
3. **不代理上游对话补全与占位符求值**：VCPToolBox `/v1/chat/completions` 中的运行时变量语法（如 `{{agent:...}}`、`{{{VCPTavern::...}}}`、`[[...]]`、`《《...》》`）由上游聊天引擎求值。导入人设时可启用 `cleanVcpPersonaText` 自动剥离这些 VCPChat 专属标记；若需保留原文占位符，则需外部 Agent 宿主自行替换求值。

---

## 2. 控制面配置：在 VCPDeck 托管连接与角色

### 2.1 数据模型与默认值

| 实体 | 关键字段与默认语义 |
| --- | --- |
| `VcpBridgeConnection`（单例 `id="default"`） | `enabled`（默认 `false`）、`vcpUrl`（默认 `http://127.0.0.1:6005`）、`humanToolUrl`（默认 `http://127.0.0.1:6007`）、独立根密钥 AES-256-GCM 加密的 `memoryToken` / `humanToolToken`、`allowPrivateHttp`（默认 `false`）、`outboundProxyId`、`defaultFrontendSource`（默认 `"VCPDeck"`）、`defaultSenderName`（默认 `"User"`）。 |
| `VcpAgentBinding`（按 `name` 唯一） | `name` / `maid`、`diaries`（最多 32 本）、`defaultK`（默认 5，上限 100）、`defaultAssociate`（默认 `false`）、`coreTags`（最多 16 个）、`metaThinkingEnabled` / `metaThinkingPool` / `metaThinkingGroup`、`personaText`（可选）、`autoDiaryEnabled`（默认 `true`）、`oneRingEnabled`（默认 `true`）、`oneRingReadLimit`（默认 10，1..50）、`autoSyncProjectForgeReport`（默认 `true`）、`autoSyncA2aTask`（默认 `false`）、`enabled`（默认 `true`）。 |

### 2.2 通过 Web 控制台配置

1. **管理员连接与角色配置**（`/settings/vcp-bridge`，仅 `admin` 可访问）：
   - 填写 `vcpUrl`、`humanToolUrl`、两个 Bearer Token（落盘后接口只返回 `hasMemoryToken` / `hasHumanToolToken` 布尔状态，永不回显明文），启用并点击「健康探针」确认 `memoryApi`、`humanTool`、`oneRingBridge` 全部为 `true`。
   - 新建或编辑角色绑定：
     - **日记本多选**：支持直接输入或点击「扫描节点目录」选择安装有 VCPToolBox 的受控 Client，枚举 `/opt/VCPToolBox/dailynote`（或自定义根目录）后多选勾选；
     - **人设导入与清洗**：支持粘贴文本、上传本地 `.txt/.md`，或从受控节点 `Agent/*.txt` 远程读取导入；默认可开启标签清洗（`cleanVcpPersonaText`）；
     - **高级召回参数**：配置 `coreTags`、`oneRingReadLimit` 以及 `MetaThinking` 开关 / `pool` / `group`。
2. **日常查看与测试**（`/vcp-memory`，普通操作员可访问）：
   - 查看指定角色 OneRing 跨端流水、展开只读人设卡片；
   - 执行 RiverMemo 语义检索（支持单次覆盖 `k`、图谱联想 `associate` 与 `元思考 V3` 开关，命中时高亮展示 `metaFormula` 推理链）；
   - 手动创建（`create`）或局部更新（`update`）DailyNote 日记。

### 2.3 通过 CLI 初始化与维护

```bash
# 1. 配置连接（Token 强制从环境变量或文件读取，不直接写明文或记录到历史中）
export VCP_MEM_TOKEN="..."
export VCP_HT_TOKEN="..."
vcpdeck vcp config set --enable \
  --vcp-url="https://vcp.example.com" \
  --human-url="https://vcp.example.com" \
  --memory-token-env=VCP_MEM_TOKEN \
  --human-token-env=VCP_HT_TOKEN
vcpdeck vcp probe

# 2. 创建角色绑定并导入清洗后的人设文件
vcpdeck vcp agents create Kerr \
  --maid=Kerr \
  --diaries="Kerr的知识,公共的日常,Kerr" \
  --core-tags="VCPDeck,架构" \
  --k=6 --associate --sync-a2a \
  --persona-file=./Kerr.txt --clean-persona

# 3. 查看 / 更新角色人设与策略
vcpdeck vcp agents list
vcpdeck vcp agents get Kerr
vcpdeck vcp agents update Kerr --persona-file=./Kerr.txt --clean-persona
```

---

## 3. 外部 Agent 接入的 4 条通道

外部接入既支持在 `/settings/tokens` 签发的普通 **Bearer Token**（全通道可用），也支持经 [ADR-0075](../adr/0075-mcp-oauth2-dcr-and-google-login.md) 签发的 **MCP OAuth 2.1 令牌**（`vcp_oa_...`，与静态 Key 在授权 Profile 的 `/api/mcp/:profile` 内享有同等的 `vcp_*` 业务工具调用权限；但仍由 `AuthGuard` 与 `VcpBridgeService` 隔离在授权 Profile 内，禁止访问 `/api/vcp-bridge/*` REST 端点与连接/绑定管理配置）。

### 通道 A：MCP 网关（通用 Agent 首选）

VCPDeck 内建提供方 `builtin://vcpdeck` 注册了 5 个 VCP 工具（见 [mcp-vcp-bridge-ops.ts](../../packages/server/src/mcp/mcp-vcp-bridge-ops.ts)）：

| 工具名 | 风险级别 | 用途与关键参数 |
| --- | --- | --- |
| `vcp_agents` | `read` | 传 `agentName` 返回单个绑定的完整档案（含 `personaText`、绑定日记本与策略开关）；不传则列出所有已启用绑定。 |
| `vcp_onering_read` | `read` | 传 `agentName`（可选 `limit`，1..50；`sinceId` ≥ 0 增量过滤；`excludeSource` 排除本端来源）获取 OneRing 摘要（`memo.summary`）、`latestMessageId` 与近期跨端消息列表。 |
| `vcp_memory_search` | `read` | 传 `query` + 可选 `agentName`、`diaries`、`k`、`associate`、`coreTags`、`metaThinking`、`conversation`（近期历史消息数组，最多 12 条）；未显式覆盖时自动套用该 Agent 绑定的默认值。 |
| `vcp_diary_write` | `write` | 传 `agentName` 与 `mode="create"`（`content` + 至少 1 个 `tags` 或 `Tag:` 行）或 `mode="update"`（`target` ≥ 15 字符 + `replace`）；受 `autoDiaryEnabled` 门控。 |
| `vcp_onering_sync` | `write` | 传 `agentName` 与 `userText` / `assistantText`（至少一项非空）、`frontendSource`、`senderName`、`maxRecords`，写入精炼跨端摘要并返回 `inserted` 行 ID。 |

**两种挂载方式**：

1. **Streamable HTTP（远程直连）**：
   - Endpoint：`POST https://<vcpdeck-host>/api/mcp/<profile>`
   - Header：`Authorization: Bearer <VCPDECK_TOKEN>`
2. **Stdio 桥接（仅支持本地 stdio 的客户端，如部分桌面 Agent）**：
   ```json
   {
     "mcpServers": {
       "vcpdeck-vcp": {
         "command": "node",
         "args": [
           "/path/to/vcpdeck.cjs",
           "mcp",
           "stdio",
           "--profile=vcp-only",
           "--server=https://vcpdeck.example.com",
           "--token=<VCPDECK_TOKEN>"
         ]
       }
     }
   }
   ```
   > 推荐在 VCPDeck `/settings/mcp` 单独创建一个精简 Profile（只挂载 `vcp_*` 与必要工具），或保持默认的 `lazy-meta` 模式（仅暴露 4 个元工具，`mcp_search_tools` 按需展开 Schema），避免大量内置工具 Schema 挤占外部 Agent 的上下文窗口。

### 通道 B：REST API 与 `@vcpdeck/sdk`（适合 Hook 脚本与自研 Agent）

所有接口位于 `/api/vcp-bridge/*`（见 [vcp-bridge.controller.ts](../../packages/server/src/vcp-bridge/vcp-bridge.controller.ts) 与 [packages/sdk/src/vcp-bridge.ts](../../packages/sdk/src/vcp-bridge.ts)）：

| 方法与路径 | 权限 | 用途 |
| --- | --- | --- |
| `GET /api/vcp-bridge/config` / `PUT /api/vcp-bridge/config` | 读：已认证操作员；写：`admin` | 查看/更新连接配置 |
| `POST /api/vcp-bridge/probe` | `admin` | 探活 Memory API / HumanTool / OneRingBridge |
| `GET /api/vcp-bridge/agents` / `GET /api/vcp-bridge/agents/:idOrName` | 已认证操作员 | 查询绑定列表或单个角色档案（含 `personaText`） |
| `POST / PATCH / DELETE /api/vcp-bridge/agents*` | `admin` | 增删改角色绑定 |
| `POST /api/vcp-bridge/memory/search` | 已认证操作员 | 语义检索 RiverMemo（支持 `metaThinking` 与 `coreTags`） |
| `POST /api/vcp-bridge/diary` | 已认证操作员 | 创建或更新 DailyNote（受 `autoDiaryEnabled` 约束） |
| `GET /api/vcp-bridge/onering/:agentName?limit=10[&sinceId=0&excludeSource=...]` | 已认证操作员 | 读取 OneRing 流水、摘要与 `latestMessageId`（支持增量水位与源过滤） |
| `POST /api/vcp-bridge/onering/sync` | 已认证操作员 | 回写一条 OneRing 跨端记录并返回 `inserted` 行 ID |

### 通道 C：CLI（适合具备 Shell 能力的本地 Coding Agent）

所有写/读命令均支持 `--env=<name>` 与 `--json`（纯 JSON 走 stdout，日志走 stderr）：

```bash
vcpdeck vcp agents get Kerr --json
vcpdeck vcp onering read Kerr --limit=10 [--since-id=40 --exclude-source=Codex] --json
vcpdeck vcp memory "上次关于认证改造的结论" --agent=Kerr [--core-tags=VCPDeck --meta-pool=core --meta-group] --json
vcpdeck vcp onering sync Kerr --user="完成 XX 模块" --assistant="已通过测试并合入" --source="Codex" [--max-records=300] --json
vcpdeck vcp diary Kerr --content="今天完成了..." --tags="VCPDeck,里程碑" --title="里程碑记录" --json
```

> **CLI 边界提示**：`vcpdeck vcp memory` 已支持 `--core-tags`、`--meta-thinking` / `--no-meta-thinking`、`--meta-pool`、`--meta-group`；单次需要附带多轮 `conversation` 上下文数组时，请使用通道 A（MCP `vcp_memory_search`）或通道 B（REST/SDK `POST /api/vcp-bridge/memory/search`）。

### 通道 D：A2A Task 托管派发（由 VCPDeck 主动启动远端 Agent）

当通过 `POST /api/a2a`（`SendMessage` 创建新 Task）向受控节点派发任务时，`A2aService` 会调用 `VcpBridgeService.buildA2aStartupContext([agentId], "${intent}\n${text}")`：

1. **角色匹配**：`findEnabledBindingByCandidates` 按顺序精确匹配已启用绑定的 `name`，其次匹配 `maid`。
2. **人设注入（不依赖 `autoSyncA2aTask`）**：只要目标绑定配置了非空 `personaText`，首轮派发一律在任务 Prompt 最前面注入 `<vcp_persona agent="...">...</vcp_persona>`（截断上限 4,000 字符）。
3. **动态上下文注入（需开启 `autoSyncA2aTask`）**：当 `autoSyncA2aTask === true` 且 VCPBridge 启用时，在短超时预算内并发拉取：
   - OneRing：`readOneRing({ agentName, limit: min(8, oneRingReadLimit) })`，拼出摘要与最近 5 条跨端记录（`### OneRing 近期跨端流水`）；
   - RiverMemo：当 `diaries` 非空时 `searchMemory({ agentName, query, diaries, k: min(3, defaultK) })`，拼出检索结果（`### RiverMemo 相关记忆`），若返回体中包含非空 `data.metaFormula` 则单独抽取 `### 元思考推理链 (metaFormula)`（上限 800 字符）；
   - 合并包裹为 `<vcp_context agent="...">...</vcp_context>`（总上限 2,800 字符）附加到首次派发 Prompt 中。

> **A2A 当前边界**：
> - 仅在**新建 Task 的首轮派发**执行注入；同一 `taskId` 的后续追问（`this.dispatch.prompt`）不再重复拼接；
> - A2A Task 结束时**不会**自动回写 OneRing 或日记（目前仅 ProjectForge `SubmitReport` 命中 `autoSyncProjectForgeReport` 时触发非阻塞 OneRing 回写）；需要回写时请由运行中的 Agent 自己调 `vcp_onering_sync` / `vcp_diary_write` 或由外部调度器补记。

---

## 4. 外部 Agent 保持 VCP 人设的标准处理流程

仅仅“能调到接口”不足以让模型稳定保持人设。实践上必须区分 **Hook 强保障（确定性执行）** 与 **Rule 软约束（模型按需判断）**：

| 生命周期阶段 | 实现方式 | 执行目标与要点 |
| --- | --- | --- |
| **Stage 0：宿主身份锚定** | System Prompt / Rule（必配） | 明确告诉模型当前激活角色（如 `Kerr`），并声明：`<vcp_persona>` 或 `vcp_agents` 取回的人设文本是**第一人称行为铁律**，而非第三方资料；同时约定输出排版规范（如纯 Markdown，不输出 VCPChat 专属 HTML 标签）。 |
| **Stage 1：会话冷启动 (`SessionStart`)** | **优先 Hook**；无 Hook 则由开场 Rule 强制 | 拉取 `personaText` 与 OneRing 近期流水（`memo.summary` + 最近 N 条），直接放在上下文最前，做到“第 0 毫秒入戏 + 跨端不断片”。 |
| **Stage 2：每轮被动召回 (`PreInvocation`)** | **优先 Hook**；无 Hook 靠模型主动搜 | 从用户本轮提问提取主题词调 `vcp_memory_search`，将返回的日记片段与 `metaFormula` 推理链作为背景注入本轮上下文。 |
| **Stage 3：推理链消化与主动深查** | 规则 + `vcp_memory_search` | 当返回含 `data.metaFormula` 时，模型应先按 `metaFormula` 中的概念关联/因果路径整合零散日记片段再作答；被动命中不足时主动换词或指定日记本深查。 |
| **Stage 4：轮末短期同步 (`Stop` / `TurnEnd`)** | **优先 Hook**；无 Hook 则靠收口 Rule | 提炼本轮用户问题与最终结论，调 `vcp_onering_sync`（标明 `frontendSource`，如 `"ClaudeCode"` / `"OpenClaw"`）；严禁把大段原始源码或长日志灌入 OneRing。 |
| **Stage 5：长期日记沉淀 (`DailyNote`)** | **必须靠模型软判断** + `vcp_diary_write` | 仅当 `autoDiaryEnabled=true` 且事件完整收口（工程验收、关键根因、重要决策确立）时才写入或 `update` 更新；碎句寒暄与中间试错过程不写，防止污染向量库。 |

### 4.1 推荐架构：Hook 宿主接入模板（对齐 `vcp-agent-studio` 三段式确定性管线）

适用于支持生命周期 Hook 的框架（Claude Code Hooks、OpenClaw 插件、Antigravity / 自研 Agent Runner）。要达到与 `vcp-agent-studio` 同等可靠性，不能只做“首轮拉一下、结束写一下”，而应按 **会话隔离 + 增量水位 + 防重脱水 + 永不阻塞** 的三段式管线落地：

```text
全局隔离前置门禁（3 个 Hook 共同遵守）
  ├─ Subagent 拦截：检测到子代理会话（parentConversationId / isSubagent）直接放行 `{}`，不注人设也不同步 OneRing
  └─ 多窗口防串台：每条会话仅通过（1）输入内 `[VCP_AGENT_ACTIVE: <Name>]` 标记 →（2）本地会话归属表 sessionId→agentName
     →（3）对话历史标记解析归属；中性未绑定会话直接放行 `{}`，绝不盲目回退全局默认角色

[Stage 1: SessionStart Hook]（单次超时期望 ≤3.5s，失败返回 `{}` 绝不阻塞）
  ├─ GET /api/vcp-bridge/agents/<AgentName>       -> 获取 personaText、diaries、coreTags、oneRingReadLimit、策略开关
  ├─ GET /api/vcp-bridge/onering/<AgentName>      -> 获取 memo.summary + 最近 N 条跨端流水
  ├─ 写会话状态：绑定 `sessionId -> agentName`，并记录水位 `lastSeenOneRingId = max(messages[].id)`
  └─ 注入首轮系统消息：
       `[VCP_AGENT_ACTIVE: <AgentName>]` + 第一人称最高优先级身份覆盖指令 + 工具路由提示 + `personaText` + 初始 OneRing

[Stage 2: UserPromptSubmit / PreInvocation Hook]（总超时看门狗 ≤7s，失败静默放行）
  ├─ 过滤无效检索：跳过 `/` 命令、模板开场白与极短敷衍输入（`<4` 字或 `ok`/`好的`/`收到`/`谢谢`）
  ├─ 防重复检索：计算 `sha256(agentName::prompt)`，与上次相同则跳过
  ├─ 并发执行两路只读拉取：
  │    1) RiverMemo 被动召回：POST /api/vcp-bridge/memory/search
  │       - body: `{ agentName, query, conversation: [...最近历史, { role: "user", content: prompt }] }`
  │       - 跳过近 5 轮已注入过的 `diary|file` 键（滑动窗口去重）
  │       - 控制注入总字符预算（如 ≤6,000 字符），并将返回的 `data.metaFormula` 格式化为 `[meta]` 链条附加
  │    2) OneRing 盘中增量补丁：GET /api/vcp-bridge/onering/<AgentName>?limit=8&sinceId=<水位>&excludeSource=<当前宿主标识>
  │       - 若 `lastSeenOneRingId <= 0`（无水位老会话）：仅记录返回的 `latestMessageId`，不倒灌历史
  │       - 否则直接消费服务端过滤后的增量 `messages`，并用 `latestMessageId` 推进本地水位
  └─ 更新 `lastRecalledInputHash`、`recentInjected`（5 轮窗口）与 `lastSeenOneRingId`，合并注入本轮系统上下文

[Stage 3: Turn 运行中（Model + MCP/Tool）]
  └─ 挂载 MCP `vcp_memory_search` + `vcp_diary_write` + `vcp_onering_read`/`vcp_onering_sync`（提示所有调用显式传 `agentName`）

[Stage 4: Stop / TurnEnd Hook]（看门狗 ≤6.5s，只在正常收敛时执行）
  ├─ 仅在干净收敛时执行（若工具调用仍在中途未完则跳过）
  ├─ 若 Transcript 刚落盘可能存在几十毫秒延迟，做短间隔重试（如 180ms × 3）读取最新一轮 User/Assistant
  ├─ 去重与防人工冲突：
  │    - 检测本轮 tool_calls 是否已手动调用过 `vcp_onering_sync`：已手动同步则跳过自动同步
  │    - 计算 `turnHash(agentName, stepIndex, userText, assistantPrefix)`，与 `lastSyncedTurnHash` 一致则跳过
  ├─ 强脱水摘要：折叠 fenced 代码块为 `[代码块已略]`、图片为 `[图片]`、规范空白并限长（如 user ≤400 字、assistant ≤600 字）
  └─ POST /api/vcp-bridge/onering/sync（`frontendSource="<宿主名>"`，`maxRecords: 300`）
       成功后记录 `lastSyncedTurnHash`，并用响应体插入消息的 ID 推进 `lastSeenOneRingId`（防止下轮回声）
```

### 4.2 降级架构：纯 Rule + MCP 客户端提示词模板（无 Hook 宿主）

适用于 Cursor 等不支持自定义生命周期 Hook 的普通 MCP 客户端，可将下面模板放入项目/全局 Rules：

```markdown
## VCP 角色协作规范（宿主无 Hook 降级版）
1. **角色身份**：本工作区默认激活 VCP 角色 `<AgentName>`。拿到角色人设后，你必须以该角色的第一人称风格与规则执行，保持纯 Markdown 输出，不输出 VCPChat 专属 HTML `<span>` 或 `<<<[TOOL_REQUEST]>>>` 标签。
2. **开场冷启动门禁**：若本会话尚未读取 `<AgentName>` 的人设与短期流水，在回答用户的第一条实质请求前，必须先依次调用：
   - `vcp_agents(agentName="<AgentName>")`（获取 `personaText` 作为行为与说话准则）
   - `vcp_onering_read(agentName="<AgentName>")`（接续 VCPChat / 其它端的最新进展）
3. **记忆与元思考（MetaThinking）**：
   - 当问题涉及历史项目、过往决策或个人偏好时，调用 `vcp_memory_search(agentName="<AgentName>", query="<提炼查询>")`；
   - 若返回包含 `metaFormula`，先依据其中归纳的关联路径串联线索，再组织答案，不孤立摘抄碎片。
4. **跨端同步与日记收口**：
   - 重要任务或阶段讨论结束时，调用 `vcp_onering_sync(agentName="<AgentName>", userText="...", assistantText="...", frontendSource="<客户端名>")` 写入精炼摘要（禁止写入大段源码、diff 或原始日志）；
   - 仅当形成明确工程成果、关键排障根因或长期规则对齐且 `autoDiaryEnabled` 允许时，调用 `vcp_diary_write` 落盘长期记忆。
```

### 4.3 与 `vcp-agent-studio` 插件的实现对齐与差异说明

为了避免外部集成时把两者当成“完全相同 API”，下表列出 VCPDeck（`0.36.4+`）与 `vcp-agent-studio` 的真实边界对照：

| 机制维度 | `vcp-agent-studio` 插件做法 | VCPDeck 当前实现与集成建议 |
| --- | --- | --- |
| **被动召回上下文参数** | `PreInvocation` 调用 `/v1/memory/search` 时会附带最近 6 条脱敏历史 `conversation` 数组。 | VCPDeck `POST /api/vcp-bridge/memory/search` 与 MCP `vcp_memory_search` **已对齐支持**可选 `conversation` 数组（最多 12 条、`user/assistant/system`、单条 ≤4,000 字符）并直传上游。 |
| **人设前缀与工具路由提示** | 本地 `cleanVcpPersonaText` 会在人设顶部拼接 Antigravity 专属工具契约与 `> 🔧 VCP 调用实录` 规范。 | VCPDeck 的 `cleanVcpPersonaText` 只做纯 VCPChat 标记清洗，**不写死特定宿主的提示词**；各外部宿主应在 Stage 0 Rule / `SessionStart` 中按自己实际挂载的工具名自行拼接调用说明。 |
| **OneRing 增量与防回声** | Hook 持久化 `lastSeenOneRingId`，每次 `PreInvocation` 过滤 `id > lastSeenOneRingId && frontendSource !== antigravity`，`Stop` 写入后按 `inserted[].id` 推进水位。 | VCPDeck `GET /api/vcp-bridge/onering/:agentName`（及 `vcp_onering_read` / CLI）直接支持 `sinceId` 与 `excludeSource` 服务端过滤，并返回 `latestMessageId`；`POST /api/vcp-bridge/onering/sync` 直接回传 `inserted` 行 ID，Hook 仅需保存水位数字即可。 |
| **自动日记门禁** | Hook/MCP 本地读取 `registry.json` 的 `autoDiaryEnabled`。 | 由 VCPDeck Server 强制门禁：关闭时 `POST /api/vcp-bridge/diary` 与 MCP `vcp_diary_write` 一律返回 `403 VCP_AUTO_DIARY_DISABLED`。 |
| **ProjectForge 联动** | MCP 提供 `vcp_projectforge` 转发给 HumanTool。 | VCPDeck 内建全套 `pf_*` MCP 与分布式调度，且在 `SubmitReport` 成功并命中 `autoSyncProjectForgeReport` 时由 Server 自动非阻塞同步 OneRing。 |

> **Antigravity 官方参考插件（`@vcpdeck/agy-plugin` / `vcpdeck-studio`）**：仓库内置了完整对接上述 4 阶段 Hook 流程的 Antigravity 插件实现（见 [`packages/agy-plugin`](../../packages/agy-plugin/package.json)），默认复用 CLI 鉴权环境（`~/.vcpdeck/cli/config.json` / `.vcpdeck.json` / `VCPDECK_*`），提供 Stdio MCP 工具、MCP App 侧栏面板（`VCP Agents (Deck)`）、5 色话题台账、本地脱敏 `tool-calls.jsonl` 与 `SessionStart`/`PreInvocation`/`Stop` 三个非阻塞 Hook；可执行 `pnpm --filter @vcpdeck/agy-plugin build && pnpm --filter @vcpdeck/agy-plugin install:local` 一键构建并安装到 `~/.gemini/config/plugins/vcpdeck-studio`（启用时停用旧版 `vcp-agent-studio` 以防 Hook 双重触发）。
>
> **本机 Client 感知（[ADR-0078](../adr/0078-local-client-awareness.md)）**：`@vcpdeck/agy-plugin` 在 `SessionStart` 时并发探测当前所在机器对应的 VCPDeck Client（优先环境 `selfClientId`，其次零密钥 `public-client.json` / `machineFingerprint` / 唯一 hostname，歧义 fail closed）并注入 `[VCP_LOCAL_CLIENT: ...]`；侧栏面板顶部提供 `💻 本机` 状态徽标与按环境绑定/解绑入口。同时，Server 端 `builtin://vcpdeck` 网关新增只读 `self_client` 工具并支持在其它工具的 `client` 参数传入 `self`/`@local`（读取来自 `vcpdeck mcp stdio` 透传的 `X-VCPDeck-Client-Id` 请求头）。
>
> **Gemini Web 极薄浏览器 Hook 扩展（`@vcpdeck/browser-bridge`，[ADR-0079](../adr/0079-browser-hook-extension-for-gemini-web.md)）**：在 `https://gemini.google.com/app` 中通过原生自定义应用（OAuth 2.1）直连 `/api/mcp/:profile` 负责 Stage 3/5 工具调用的同时，安装仓库内置 Chrome MV3 扩展 [`packages/browser-bridge`](../../packages/browser-bridge/package.json) 补齐 Stage 1（`SessionStart`）/ Stage 2（`PreInvocation`）/ Stage 4（`TurnEnd`）三段确定性 Hook 与用户气泡定界折叠（与 `@vcpdeck/agy-plugin` 共用 `packages/shared/src/vcp-hook-core.ts`）；执行 `pnpm --filter @vcpdeck/browser-bridge build` 后在 Chrome `chrome://extensions` 加载 `packages/browser-bridge/dist/unpacked/` 即可使用（详设见 [`browser-hook-extension.md`](./browser-hook-extension.md)）。
---

## 5. 分布式 ProjectForge（V 工程）接入与运行机制

VCPDeck 将原单机运行在 Electron / VCPChat 中的 ProjectForge（V 工程）拆分为 **“控制面总控 + 受控机本地原生引擎”**（[ADR-0076](../adr/0076-distributed-projectforge-control-plane.md)），使任意外部 Agent 无需登录目标机桌面或拥有本地 Shell，即可跨多台在线机器完成 AST 级代码施工、全链路追踪、试跑与快照回退。

### 5.1 三层架构与隔离边界

```text
外部 Agent（MCP / CLI / SDK / Web）
        │  通过 `/api/mcp/:profile`、`vcpdeck mcp stdio` 或 `vcpdeck pf` 访问控制面
        ▼
  VCPDeck Server（ProjectForgeService + ProjectForgeBroker）
    ├── 轻量投影与审计：维护 `(clientId, projectId)` 投影索引（离线可见）与 `ProjectForgeAudit`（不存源码）
    ├── 强制署名防伪：剥离调用方伪造 `maid`，注入经鉴权的 `actorName`
    └── /client Socket.IO 专线（pf:request / pf:response / pf:projects-sync，不写 Job 表）
        │
        ▼
  目标机 Client（ProjectForgeHost + @vcpdeck/projectforge-runtime）
    ├── 工作区白名单：`~/.vcpdeck/projectforge/workspaces.json`（Server 统一下发治理）
    ├── 独立账本隔离：`~/.vcpdeck/projectforge/projectforge.db`（与 VCPChat 本机库物理隔离）
    └── 同一份原生二进制 `projectforge_indexer` 承担双子进程（懒启动，停机前完整 dispose）：
          ├── Sidecar 索引器（stdio JSON-lines v3）：`outline` / `findSymbols` / `facts` / 二进制解析
          └── 存储与原生编辑进程（rusqlite schema v5）：读并发池 + 单写者 + 原子文件替换与恢复
```

### 5.2 外部 Agent 接入方式（MCP 工具与 CLI）

1. **MCP 网关接入（首选，内置 `lazy-meta` 省 Token）**：
   - 协议层的 **31 个命令**（见 [projectforge.ts](../../packages/shared/src/projectforge.ts)）在 [mcp-projectforge-ops.ts](../../packages/server/src/mcp/mcp-projectforge-ops.ts) 中收敛为 **7 个高内聚工具**挂载于 `builtin://vcpdeck`；结合 `lazy-meta` 默认仅暴露 4 个元工具（`mcp_list_catalog` / `mcp_search_tools` / `mcp_describe_tools` / `mcp_call_tool`），按需展开 Schema，避免开局膨胀模型上下文；也可在 `/settings/mcp` 按 Profile 单独裁剪只读（如仅放行 `pf_inspect`）或可写权限。

| MCP 工具 | 风险 | 覆盖能力与底层命令 |
| --- | --- | --- |
| `pf_clients` | `read` | 列出全集群机器的 ProjectForge 可用状态、二进制就绪情况、工作区数量与投影工程数 |
| `pf_workspaces` | `write` | 管理指定机器的工作区白名单：`list` / `upsert` / `remove` / `set_active`（仅 Client 本地持久化，无需拉起 Rust 引擎） |
| `pf_projects` | `write` | 跨机索引查询：`ListIndex`（默认，查 Server 投影表，含离线机器历史状态）；单机全生命周期：`CreateProject` / `ListProjects` / `SearchProjects` / `GetProject` / `UpdateTodos` / `SubmitReport` / `DeleteProjects` / `RestoreProjects` / `PurgeProjects` |
| `pf_inspect` | `read` | 只读代码定位与全链路分析：`ReadCode` / `Outline` / `FindSymbol` / `References` / `Trace` / `Query` |
| `pf_edit` | `write` | 原子编辑与代码搬运：`EditCode` / `ResolveEdit` / `CreateFile` / `RemoveFile` / `MoveFile` / `MoveCode` / `CopyCode` |
| `pf_history` | `write` | 施工履历与回退：`SearchHistory` / `GetNodeDiff` / `Rollback` |
| `pf_run` | `write` | 工程根下原位试跑导出函数/单测（`EvalSymbol`）或执行非交互脚本（`Bash`，超时上限 `180000` ms） |

2. **CLI 接入（适合本地终端或脚本编排）**：
   - 支持 `vcpdeck pf clients`、`vcpdeck pf workspaces list|add|remove <client>`、`vcpdeck pf projects`、`vcpdeck pf audits`、`vcpdeck pf invoke <client> <command> [--params=<json> | --params-file=<path>]`（详见 [cli.md](./cli.md)），支持 `--json` 纯 JSON 输出及 `self` / `@local` 本机别名（[ADR-0078](../adr/0078-local-client-awareness.md)）。

### 5.3 核心底层机制（省 Token、高命中与安全回退）

1. **Tree-sitter + 几何拱形双引擎解析（[lang.rs](../../packages/projectforge-runtime/native/src/lang.rs)、[symbols.rs](../../packages/projectforge-runtime/native/src/symbols.rs)、[geo.rs](../../packages/projectforge-runtime/native/src/geo.rs)）**：
   - **Tree-sitter 主路径**：支持 JS / TS / TSX / Python / Rust / C / C++ / Go / Java / C# / Lua / Vue SFC（`sfc.rs` 原位剥壳保留真实行列）12 种语言，提取 `start..=end` 并向上吸收紧邻注释与装饰器得到 `full_start`。
   - **几何拱形引擎（`geo.rs`）**：脱离 grammar，单趟字节流扫描每行「缩进深度账 + 括号/冒号账」并输出 `Green` / `Yellow` / `Red` 三档置信度，覆盖 `.sh` / `.ps1` / `.wgsl` / `.zig` / `.svelte` 等无 grammar 语言，并在文件存在语法破损（`has_error`）时补救块边界。
   - **先骨架后高效读取**：Agent 先用 `Outline` / `FindSymbol` 拿轻量骨架；随后对 ≤ 600 行核心文件直接用 `ReadCode` 一次读完（或通过 `paths` 批量打包），仅 > 600 行大文件按符号或大段读取，避免整仓盲读与百行碎切。
2. **跨语言 Facts + Electron 全链路图谱（[facts/mod.rs](../../packages/projectforge-runtime/native/src/facts/mod.rs)、[linkGraph.js](../../packages/projectforge-runtime/src/engine/linkGraph.js)）**：
   - Rust `facts` 在解析阶段同步提取导入导出、IPC 注册/调用/推送、`exposeInMainWorld`、`bridgeAliases`、HTML `<script>` 加载顺序及 `binary/`（ELF / PE / WASM / 香农熵）事实；Node 侧在隔离子进程中读取 `preloads/core/registry.js` API 声明后装配模块 / 页面 / IPC / 全局四张图，使 `Trace` 可直通前后端全链路依赖。
3. **四级证据链编辑 + 歧义票据 + 漂移重锚（[edit.rs](../../packages/projectforge-runtime/native/src/edit.rs)、[elision.rs](../../packages/projectforge-runtime/native/src/elision.rs)）**：
   - `Target` 匹配按证据强度分为 **`Exact`（逐字节）→ `Elision`（`...` / `…` / `⋮` 省略块）→ `Token`（按行词法）→ `Structure`（符号结构）** 四级；仅 `Exact` 且无歧义时可直接自动落盘，其余层级或存在多处匹配时**拒绝盲改**，返回带 `scope`、起止行号与 `expectedHash` 的候选票据，由 `ResolveEdit` 显式 `pick` 提交。
   - `Replace` / `Delete` 支持附带 `expect` 锚点在 `drift` 行预算（默认 20，上限 200）内抗偏移重定位；`Symbol` / `Insert(symbol:...)` 支持整符号块替换或插拔。
4. **“只拦新错”语法门禁 + 崩溃可恢复账本 + 原位试跑**：
   - **语法门禁**（[edit_pipeline.rs](../../packages/projectforge-runtime/native/src/edit_pipeline.rs)）：落盘前对比编辑前后 Tree-sitter 的 `(kind_id, is_missing, 片段字节)` 错误签名，只拦截本次新增的语法错误，不误杀既有历史错误。
   - **原子账本与回退**（[storage_schema.sql](../../packages/projectforge-runtime/native/src/storage_schema.sql)、[commit_coordinator.rs](../../packages/projectforge-runtime/native/src/commit_coordinator.rs)）：前后内容按 SHA-256 存入 `blobs`，结合 `batches`、`nodes` 与持久化 `file_commit_intents` 支持崩溃恢复、节点级 `GetNodeDiff` 与带外部冲突预检的 `Rollback`。
   - **原位试跑**（[evalSymbol.js](../../packages/projectforge-runtime/src/engine/evalSymbol.js)）：`EvalSymbol` 可在隔离子进程中直接试跑 `.js/.mjs/.cjs/.py` 导出函数或 `.rs` 现有测试，无需在仓库写入临时测试脚本。

### 5.4 典型 AI 施工工作流示例（含 OneRing 联动）

以跨机修复指定工作区代码为例，外部 Agent 推荐按以下闭环协作：

1. **立项规划**：调用 `pf_workspaces` 确认目标工作区 → `pf_projects(CreateProject)` 创建工程拿到 `projectId` 并建立 Todo 清单；
2. **精准侦察**：通过 `pf_inspect` 执行 `Outline` / `FindSymbol` / `References` / `Trace` 定位符号区间与调用链 → `ReadCode` 切片读取目标代码与哈希；
3. **原子编辑与消歧**：调用 `pf_edit(EditCode)`（按 `symbol`、`expect` 锚点或 `...` 省略块修改）；若返回歧义候选，再调用 `ResolveEdit` 传入 `pick` 与 `expectedHash` 确认落盘；
4. **验证与回退兜底**：调用 `pf_run`（`EvalSymbol` 单函数试跑或 `Bash` 跑编译/单测）；若改偏，调用 `pf_history(GetNodeDiff / Rollback)` 精准退回对应节点；
5. **验收与跨端同步**：调用 `pf_projects(UpdateTodos)` 勾选全部完成项 → `SubmitReport` 提交验收报告将工程推进至 `review`；当该 Agent 绑定启用 `autoSyncProjectForgeReport`（默认开启）时，Server 自动非阻塞调用 `vcpBridge.onProjectForgeReportSubmitted` 将工程交付摘要同步回写至 OneRing（随后由维护者核验并标记 `accepted`）。

### 5.5 已知边界与平台降级

- **原生二进制缺失时优雅降级**：若目标平台缺少对应架构的 `projectforge_indexer`（例如 `iStoreOS` `linux-x64-musl` 仅分发纯 JS 壳），`ProjectForgeHost.probe()` 如实上报 `available: false, code: "BINARY_NOT_FOUND"`；Server 侧 `pf_*` 调用会返回 `PF_BINARY_NOT_FOUND`，但 Client 的 `exec` / `file.*` / `terminal.pty` 等能力继续正常在线运行。
- **沙盒与试跑范围**：`EvalSymbol` 当前支持 `.js/.mjs/.cjs`、`.py` 与 `.rs`（既有测试），暂不直接执行需要额外编译器的 `.ts` 符号；`Bash` 与文件编辑均继承目标 Client OS 账户权限（非沙箱），受工作区白名单与 `180,000` ms 协议超时约束。

### 5.6 外部项目 `AGENTS.md` 写作样板（可直接复用）

若希望外部 Coding Agent（Antigravity、Claude Code、Codex、Cursor 等）在日常开发中**稳定启用本机感知、V 工程 AST 施工链路与 VCP 记忆回写**，而不是退回传统盲搜/整文件硬改，可直接将下面模板放进工作区根目录 `AGENTS.md`（或全局规则中，按宿主实际挂载的工具前缀调整命名）：

```markdown
# AI 工程协作规范（VCPDeck + 分布式 ProjectForge）

## 1. 目标机器确认（防跨机错位）
- 涉及文件操作、命令执行或 V 工程施工前，先通过 `pf_clients` / `self_client`（CLI 可用 `vcpdeck self --json`）确认目标受控机；多机存在同名目录时禁止凭经验猜测，本机可直接传 `self` / `@local`。
- 若目标机 `projectforge.available === false`（如 `BINARY_NOT_FOUND`），不要强行重试 `pf_*`，改用受控机常规 `file.*` / `exec` 工具并向用户说明边界。

## 2. 分布式 V 工程（ProjectForge）施工纪律
1. **立项与 Todo 驱动**：多文件改造或正式需求交付前，先调用 `pf_workspaces` 核对工作区白名单，再用 `pf_projects(ListIndex / CreateProject)` 绑定或创建工程并维护 Todo；每完成一步及时 `UpdateTodos`（传 `done: [seq]` / `doing: [seq]`）。
2. **先骨架后高效读取（禁止百行碎切）**：定位代码优先使用 `pf_inspect`：先 `Outline` / `FindSymbol` / `References` / `Trace` 锁定符号边界与全链路依赖；随后对 ≤ 600 行或需通读的核心文件直接一次读完（`ReadCode` 不传 `lines`），严禁把几百行文件拆成 80–150 行连续翻页；仅 > 600 行大文件按行号/符号大段读取，多文件优先传 `paths` 一次打包。
3. **原子编辑与消歧（防盲改）**：优先使用 `pf_edit(EditCode)`（支持 `symbol` 定位、`expect`+`drift` 防行号漂移及 `...` 省略号块）；若返回多候选歧义票据，禁止盲目重写，核对 `scope` 与行号后通过 `ResolveEdit` 传 `pick` + `expectedHash` 确认提交；每次变更尽量填写简洁 `reason`。
4. **原位试跑与节点级回退**：单函数/既有测试验证优先 `pf_run(EvalSymbol)`；完整构建与测试使用 `Bash`（单步超时上限 `180_000` ms，长耗时后台任务用日志落盘 + 轮询，勿用超长 `sleep`）；若改偏需撤销，优先 `pf_history(GetNodeDiff / Rollback)` 按节点回退。
5. **验收门禁**：全部验证通过后调用 `SubmitReport` 将工程推进至 `review`；**未经用户明确确认验收通过，不得擅自标记为 `accepted`**。

## 3. VCP 记忆与 OneRing 协同（如接入 VCP Bridge）
- **防串台**：同时开启多个 Agent 会话时，主动调用 `vcp_agents` / `vcp_memory_search` / `vcp_diary_write` / `vcp_onering_read` / `vcp_onering_sync` 必须显式传入 `agentName`。
- **日记收敛**：仅在工程验收收口、关键根因判例或重要架构决策确立后调用 `vcp_diary_write` 落盘；闲聊寒暄与未收敛的中间试错不入库。
- **流水脱水**：启用 `autoSyncProjectForgeReport` 时，`SubmitReport` 会自动同步摘要回 OneRing；手动调用 `vcp_onering_sync` 只写精炼结论，禁止灌入大段源码或长日志。
```

> 参考实装示例：本仓库内置 Antigravity 插件规则见 [`packages/agy-plugin/plugin/rules/AGENTS.md`](../../packages/agy-plugin/plugin/rules/AGENTS.md)。

---

## 6. 失败路径、安全与兼容性

### 6.1 安全与网络边界

1. **SSRF 与出口隔离**：默认仅允许 `https:` 与本机回环 `http:`（`localhost` / `127.0.0.0/8` / `::1`）；内网明文 `http:` 须管理员显式设置 `allowPrivateHttp: true`；链路层禁用 HTTP 自动重定向并拦截 `169.254.0.0/16`、`fe80::/10`、`0.0.0.0`（报错 `VCP_SSRF_BLOCKED`）；如需代理经 `outboundProxyId` 绑定受管出站代理（ADR-0074）。
2. **密钥与敏感内容保护**：`memoryToken` 与 `humanToolToken` 加密存储，缺少根密钥时 fail closed（`VCP_KEY_UNAVAILABLE`）；上游错误响应与超时只返回安全摘要，不回显请求头或完整 Token。
3. **策略硬门禁**：绑定关闭日记写入（`autoDiaryEnabled=false`）时 `vcp_diary_write` 与 `POST /api/vcp-bridge/diary` 返回 HTTP `403`（`VCP_AUTO_DIARY_DISABLED`）；关闭 OneRing 时读写返回 HTTP `403`（`VCP_DISABLED`）。

### 6.2 降级机制与常见错误码

| 场景 / 错误码 | 触发条件与行为 | 处理建议 |
| --- | --- | --- |
| `metaThinking` 403 自动降级 | 上游对包含 `metaThinking` 参数的 `/v1/memory/search` 返回 `403` | 服务端自动去掉 `metaThinking` 字段重查一次，成功时返回 `metaThinkingFallback: true`；排查上游 `MEMORY_READ_GRANTS` 是否允许元思考。 |
| `VCP_COOLDOWN_ACTIVE`（503） | Memory API 连续达到 5xx 失败阈值 | 触发 `30s` 熔断冷却防止雪崩，等待冷却结束后恢复，或检查 VCPToolBox 存活状态。 |
| `VCP_ADMIN_REQUIRED`（403） | 非管理员调用配置、Token、探活或绑定增删改接口 | 改用管理员账号操作，业务运行时只需调用查询/记忆/流水/日记接口。 |
| `VCP_AGENT_NOT_FOUND`（404） | `agentName` 或 ID 未匹配到已启用绑定 | 先用 `vcp_agents` 或 `GET /api/vcp-bridge/agents` 核对精确 `name` 或 `maid`。 |
| `VCP_UPSTREAM_FAILED`（502 / 403） | VCPToolBox 拒绝 Token、日记不在授权范围或超时 | 在 VCPDeck 执行 `vcp probe` 确认三项探活状态，核对日记本名称与上游 `MEMORY_READ_GRANTS` 权限。 |

---

## 7. VCP 生态插件与 SkillBridge 技能桥接（ADR-0088）

1. **受管虚拟 MCP 上游 `vcp`（`transport: "vcp-human"`）**：
   - 控制面启动时幂等注册 `mcp-upstream-vcp`（slug `vcp`）并自动绑定到 `default` Profile，对接 VCPToolBox `GET /v1/human/catalog`（ETag 304 缓存）与 `POST /v1/human/tool`（`X-VCP-Envelope: normalized`）；
   - 自动跳过已由 `builtin://vcpdeck` 专管封装的 `DailyNote` / `OneRingBridge`；多命令插件按 `PluginName__cmdId` 展开并自动回填 `routeKey` 与 `maid`；媒体类插件超时放宽至 `240_000` ms，且拦截超过 `4 KiB` 的内联 base64 `data:` URI 防止上下文溢出；
   - AGY（`mcp_search_tools` / `mcp_call_tool`）、DSH（`vd_mcp_*`）、CLI（`vcpdeck vcp plugins list|call`）与外部 MCP 客户端均通过 `lazy-meta` 按需发现与调用，零常驻 Token 膨胀。
2. **SkillBridge 只读技能消费与按轮自动展开**：
   - 代理上游 `/v1/human/skills*` 只读接口（老版上游 404 时识别为 `VCP_SKILLS_UNSUPPORTED` 优雅降级），暴露 `/api/vcp-bridge/skills*` REST/SDK、`vcpdeck vcp skills list|read` CLI 及 `vcp_skills_list` / `vcp_skill_read` 只读工具；
   - **DSH（`@vcpdeck/dsh-studio`）**：在 `vcpdeck-dsh-studio` `skills-provider` 内动态合并远端 `SkillBridge` 技能实现零落盘原生发现；
   - **AGY（`@vcpdeck/agy-plugin`）**：支持通过 `vcp_skill_read` 即时按需读取，并在侧栏「MCP 集成」页签一键增量同步至本地 `skills/vcp-*` 目录（`.vcpdeck-managed.json` 隔离托管，绝不误删用户自定义技能）；
   - **按轮语义自动展开**：`@vcpdeck/studio-core` 的 `matchAndExpandVcpSkills()` 并发挂入 AGY `PreInvocation` 与 DSH `agent/pre-step`，执行本地初筛（`< 2ms`）+ 可选复用 Horon JEV 并发复筛 + 5 轮滑窗去重（显式点名豁免）+ `4,500` 字符预算截断，由 `StudioSettings.vcpSkillsAutoExpand` 独立开关控制。

---

## 8. 关联文档

- VCP 生态插件与 SkillBridge 桥接决策：[ADR-0088：VCP 生态插件与 SkillBridge 技能控制面桥接](../adr/0088-vcp-plugins-and-skills-bridge.md)

- 分布式 V 工程决策：[ADR-0076：分布式 ProjectForge 托管与控制面总控路由](../adr/0076-distributed-projectforge-control-plane.md)
- 本机感知决策：[ADR-0078：全链路本机 Client 感知](../adr/0078-local-client-awareness.md)
- 记忆与流水桥接决策：[ADR-0077：VCPToolBox 记忆（RiverMemo / DailyNote）与 OneRing 控制面桥接](../adr/0077-vcp-memory-and-onering-bridge.md)
- 多端 CLI 规范：[CLI 设计规范](./cli.md)
- MCP 网关决策：[ADR-0068](../adr/0068-mcp-server-and-lazy-gateway.md)
- A2A 任务模型：[ADR-0057](../adr/0057-a2a-hub-and-backend-agnostic-task-model.md)
