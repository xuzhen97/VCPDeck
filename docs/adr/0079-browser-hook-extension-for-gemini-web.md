# ADR-0079：面向 Gemini Web 原生 MCP 的极薄浏览器 Hook 扩展（`packages/browser-bridge`）

- 状态：Accepted（已实现，真机 Chrome 实测待验收）
- 日期：2026-12-09
- 决策者：项目维护者
- 关联：[ADR-0011](./0011-server-side-opaque-authentication-and-actor-context.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[ADR-0075](./0075-mcp-oauth2-dcr-and-google-login.md)、[ADR-0077](./0077-vcp-memory-and-onering-bridge.md)、[ADR-0078](./0078-local-client-awareness.md)

## 背景

VCPDeck 已通过 [ADR-0075](./0075-mcp-oauth2-dcr-and-google-login.md)（MCP OAuth 2.1 / DCR）与 [ADR-0077](./0077-vcp-memory-and-onering-bridge.md)（VCPToolBox 记忆与 OneRing 桥接）打通了 Gemini 网页版（「关联应用 → 自定义应用」）原生直连 `/api/mcp/:profile` 的工具调用能力，并且 `mcp-oauth` 令牌已与静态 Bearer Key 对齐放行 `vcp_agents` / `vcp_memory_search` / `vcp_diary_write` / `vcp_onering_read` / `vcp_onering_sync` 五项业务工具。

然而，Gemini Web（`https://gemini.google.com/app`）作为闭源 Web SPA，与 Antigravity / Claude Code 等具备原生生命周期 Hook 的宿主存在本质缺口：

1. **无确定性宿主生命周期钩子**：Gemini Web 既无 `SessionStart`、也无 `PreInvocation`（消息发送前）与 `Stop / TurnEnd`（回复收敛后）回调；Gems 仅提供静态系统提示词，无法实现动态记忆召回、跨端 OneRing 增量拉取与回合末脱水回写。
2. **纯 Rule 软约束容易漂移**：若完全依赖模型自觉调用 `vcp_agents` / `vcp_memory_search` / `vcp_onering_sync`，长对话中经常遗漏召回、重复同步或向 OneRing 灌入未脱水源码。
3. **社区 DOM 工具桥过重且存在 GPL 传染与脆弱耦合**：类似 `MCP-SuperAssistant-G` 的方案为“伪造 tool-use 协议”维护了整套回复抓卡、SSE 代理、并发合批与重试状态机（约数万行且为 GPL-3.0）。在 Gemini 已原生支持自定义 MCP 应用的前提下，这部分重逻辑完全冗余。

因此，需要以**极薄、零 GPL 传染、与 `@vcpdeck/agy-plugin` 共享纯逻辑内核**的方式，引入专用 Chrome Manifest V3 浏览器扩展，仅补齐 Gemini Web 缺失的三段确定性 Hook 与视觉折叠层。

## 决策

1. **双轨分工架构：原生 MCP 管工具执行，自研扩展只管生命周期 Hook。**
   - **原生通道（不介入）**：Gemini 自定义应用经 OAuth 2.1（`vcp_oa_...`）直连 VCPDeck `/api/mcp/:profile`，负责 Stage 3（`vcp_memory_search` 主动深查、`pf_*` 工程施工）与 Stage 5（模型软判断调用 `vcp_diary_write`）。浏览器扩展**绝不实现** DOM 伪造工具卡、SSE/Stdio MCP 客户端或工具自动回填循环。
   - **扩展通道（只补三段 Hook + UI）**：在 monorepo 中新建独立包 `packages/browser-bridge`（Chrome MV3，采用纯 TypeScript + `esbuild` 零重框架打包），仅补齐：
     - **Stage 1（`SessionStart`）**：新会话首条消息发送前拦截，拉取目标角色 `personaText`（可选：已用 Gem 固定人设时可关）与 OneRing 近期流水，初始化本地水位 `lastSeenOneRingId`；
     - **Stage 2（`PreInvocation`）**：捕获阶段拦截用户发送动作（Click / Enter），按会话归属绑定拉取 RiverMemo 被动召回（含 `metaFormula` 推理链与 5 轮滑窗去重）+ OneRing 增量补丁，以定界标记块注入消息后放行原生发送；
     - **Stage 4（`TurnEnd`）**：监听回复生成收敛（Stop 控件消失 + DOM 稳定防抖），剥离注入标记提取纯净末轮 `userText` / `assistantText`，经强脱水后写入 `POST /api/vcp-bridge/onering/sync` 并推进水位。

2. **凭证隔离与双端零拷贝共享内核。**
   - **后台 Service Worker 独占密钥**：VCPDeck `serverOrigin` 与静态 Bearer Token（`vcp_...`）仅保存在扩展私有的 `chrome.storage.local`（不进 `chrome.storage.sync`，绝不写入页面 `localStorage` 或注入页面脚本上下文）。所有对 `/api/vcp-bridge/*` 的 HTTP 调用均由 Service Worker 通过 `@vcpdeck/sdk`（零 `node:` 依赖）发出；按需通过 Chrome `optional_host_permissions` 申请目标 `serverOrigin` 权限，避免滥要 `<all_urls>`。
   - **抽离纯逻辑内核到 `@vcpdeck/shared`（`vcp-hook-core.ts`）**：将 `packages/agy-plugin/src/core/` 中宿主无关的纯函数——`isTrivialShortInput`、`summarizeForOneRing`、`clampText`、`formatRecallOutput`（5 轮滑窗去重 + 字符预算 + `[meta]` 格式化）、`buildAgentContextBlock`（宿主参数化）、标记块包裹/剥离及 FNV/WebCrypto 摘要接口——抽入 `@vcpdeck/shared`，由 `@vcpdeck/agy-plugin` 与 `@vcpdeck/browser-bridge` 共同消费，消除双端逻辑漂移。

3. **上下文注入边界标记与气泡自动折叠（防视觉污染与防回声炸弹）。**
   - 由于 Gemini Web 无独立 `system` 通道，扩展采用确定性定界协议将注入上下文与用户输入隔离：
     ```text
     [VCP_BRIDGE_CTX_START v=1 agent=<Name> kind=<session|recall>]
     ...
     [/VCP_BRIDGE_CTX_END]

     <用户真实提问原文>
     ```
   - **渲染折叠**：Content Script 的 `MutationObserver` 将历史与当前用户气泡中的定界块折叠为单行只读徽章（展示角色名、命中条数、点击展开原文），不破坏 Gemini 原生编辑与复制。
   - **回声免疫**：`TurnEnd` 同步读取用户输入时、以及构造下轮 `memory/search` 的 `conversation[]` 时，**强制正则剥离全部 `[VCP_BRIDGE_CTX_START]...[/VCP_BRIDGE_CTX_END]` 块**，彻底杜绝召回内容二次写入 OneRing 或污染向量检索。

4. **多会话防串台、历史页防重放与 Fail-Open 永不阻塞铁律。**
   - **会话强隔离**：按 `location.pathname` 提取会话 ID（如 `/app/<convId>`；新建未落库页 `/app` 使用临时 draft 态并在首次 URL 变为 `/app/<convId>` 时绑定迁移），维护 `convId -> { agentName, sessionInitialized, lastSeenOneRingId, recentInjected, lastRecalledHash, lastSyncedTurnHash, paused }`。**未绑定的中性会话直接放行，绝不盲目套用全局默认角色**（可由用户显式设为“新建会话自动绑定默认角色”，已有老会话默认保持中性）。
   - **历史页基线锁**：进入既有 `/app/<convId>` 页面时记录初始 DOM 气泡基线（`baselineTurnCount` + 末条摘要哈希），仅在观测到**本标签页内发生的真实发送 → 生成中 → 收敛**完整状态迁移后才触发 `TurnEnd`，刷新页面或切换历史会话绝不误同步旧消息。
   - **严格 Fail-Open**：`Pre-Send` 拦截总超时硬看门狗 **3,500ms**（`SessionStart` 首轮放宽至 **4,500ms**），支持按 `Esc` 立即跳过直发；任何网络异常、超时、403、熔断（30s 冷却）或 DOM 选择器失效时**必须静默放行原用户消息**，绝不卡死输入或吞掉用户草稿。
   - **SiteAdapter 最小触点解耦**：将 Gemini DOM 选择器（输入框、发送按钮、停止按钮、气泡列表、会话 ID 解析）封装在独立 `adapters/gemini.ts`（首期仅适配 `gemini.google.com`，不引入多站冗余），便于 Google 前端改版时单文件热修与二期扩展 AI Studio / ChatGPT / Claude。

5. **不耦合 VCPDeck Release 管线，独立零传染构建与分发。**
   - 全部代码从零编写（MIT/仓库自有协议），严禁复制任何 GPL 扩展源码。
   - `packages/browser-bridge` 保持 `private: true`，通过 `pnpm --filter @vcpdeck/browser-bridge build` 产出可直接「加载已解压扩展」的 `dist/unpacked/` 目录及 `dist/vcpdeck-browser-bridge.zip`；**不纳入** Server/Client 通用自更新包 `universal.zip`（避免膨胀服务端与嵌入式节点构件）。

## 候选方案

1. **直接 Fork `MCP-SuperAssistant-G` 并叠加 VCP Hook（拒绝）**：
   - 上游为 GPL-3.0-or-later，合入或复用其代码会带来开源协议传染；
   - 其核心代码围绕 DOM 伪造工具调用与本地 SSE 代理构建，与 Gemini 原生自定义 MCP 应用定位重叠且维护成本极高。
2. **仅靠 Gem 系统提示词 + 原生 MCP 工具（降级可用，不作为目标态）**：
   - 无需浏览器扩展，但缺失确定性 `PreInvocation` 被动召回与 `TurnEnd` 自动脱水回写，跨端连续性与 OneRing 纪律全凭模型自觉，无法对齐 `@vcpdeck/agy-plugin` 体验。
3. **在 Chrome 扩展内使用 OAuth 2.1 令牌访问 `/api/vcp-bridge/*`（拒绝）**：
   - [ADR-0075](./0075-mcp-oauth2-dcr-and-google-login.md) 明确将 `vcp_oa_` 令牌死锁在 `/api/mcp/:profile` 端点内，禁止直调其他控制面 REST 接口；扩展后台使用独立签发、可随时在 `/settings/tokens` 单独吊销的静态 Bearer Token，既无需放宽 OAuth 路由边界，又能直接复用 `@vcpdeck/sdk` 全部 VCPBridge REST 方法。
4. **改用 Chrome Native Messaging 复用本地 `~/.vcpdeck/cli/config.json`（暂不采用）**：
   - 需要额外注册操作系统 Native Messaging Host 清单与注册表项，安装链路过重；一期直接由扩展 Popup 配置 `serverOrigin + Bearer Token`（支持一键从 VCPDeck Web 控制台深链/JSON 粘贴导入），跨 Windows / macOS / Linux 零原生依赖。

## 后果

- **正面**：
  - Gemini Web 获得与 Antigravity `@vcpdeck/agy-plugin` 对齐的 Stage 0–5 完整 VCP 记忆与 OneRing 跨端体验，同时工具调用继续由 Google 原生 MCP 承载，稳定性远高于 DOM 工具桥。
  - 抽离 `@vcpdeck/shared` 的 `vcp-hook-core.ts` 后，Antigravity 与浏览器扩展共享同一套召回格式化、滑窗去重与脱水算法。
  - 零 Server 协议变更、零 Prisma 迁移、零 GPL 污染、零 Release 构件膨胀。
- **代价与约束**：
  - 扩展仍依赖 Gemini Web 的 4 类 DOM 锚点（编辑器、发送/停止按钮、用户与模型气泡），当 Google 前端改版时需要更新 `adapters/gemini.ts` 选择器；但因为 Fail-Open 与独立适配层设计，失效仅降级为普通对话，不会阻断发送或破坏原生 MCP 工具调用。
  - Gemini 历史记录云端实际保存的 user 文本会包含 `[VCP_BRIDGE_CTX_START]...[/VCP_BRIDGE_CTX_END]` 纯文本片段（在未装扩展的手机端/其他浏览器查看时会原样可见）；一期通过严格控制字符预算（`PreInvocation` 默认 ≤ 3,500 字符、可配置与 Gem 配合省略重复人设）控制视觉影响。
  - 首期不做多站点适配、不做本地 Client 本机指纹探测（浏览器沙盒边界见 [ADR-0078](./0078-local-client-awareness.md)）及不做云端配置同步。

## 验证与退出条件

- **进入实施前置条件**：维护者审阅并确认本 ADR 与配套专题设计稿 [`docs/design/browser-hook-extension.md`](../design/browser-hook-extension.md) 中的分期范围、定界标记格式与 Gemini 气泡折叠交互。
- **验收标准（实施阶段）**：
  - `@vcpdeck/shared` 纯函数单测覆盖定界标记包裹/剥离、5 轮滑窗去重、OneRing 脱水与回归 `@vcpdeck/agy-plugin` 现有测试全绿；
  - `packages/browser-bridge` 状态机与 Gemini DOM 适配器在 `jsdom` / Mock DOM 单测下覆盖：首次发送拦截、超时 Fail-Open、Esc 跳过、防双发 bypass 锁、历史页不误同步、气泡折叠、OneRing 水位推进防回声；
  - 真机 Chrome 加载 `dist/unpacked/` 在 `https://gemini.google.com/app` 完成端到端验证（连接测试 → 绑定角色 → 首轮人设/流水注入 → 后续被动召回与徽章折叠 → 回复结束同步 OneRing → 手动沉淀日记 → 断网 Fail-Open）。
- **退出/重估条件**：若未来 Gemini Web 原生提供官方会话级 Hook API（`SessionStart` / `PrePrompt` / `TurnEnd`），本扩展可无痛卸载并退回纯服务端/原生配置，不留存任何不可迁移数据。
