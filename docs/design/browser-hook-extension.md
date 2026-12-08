# VCPDeck 浏览器 Hook 扩展设计方案（`packages/browser-bridge`）

> 状态：Current（Phase 1 + Phase 2 已实现并经 jsdom 单测验证，真机 Chrome 联调待核验）｜维护责任：项目维护者｜最后核验：2026-12-09｜适用版本：`0.37.1+`
> 长期决策依据：[ADR-0079](../adr/0079-browser-hook-extension-for-gemini-web.md)（Accepted）、[ADR-0077](../adr/0077-vcp-memory-and-onering-bridge.md)、[ADR-0075](../adr/0075-mcp-oauth2-dcr-and-google-login.md)

本文定义自研 Chrome Manifest V3 扩展 `@vcpdeck/browser-bridge` 的完整架构、数据模型、三段式生命周期状态机、Gemini Web DOM 适配契约、气泡折叠协议、安全边界与构建方式。

> **现状说明**：共享纯逻辑内核（`packages/shared/src/vcp-hook-core.ts`）与扩展 MVP（`packages/browser-bridge`）已完成实现并产出 `dist/unpacked/` 与 `dist/vcpdeck-browser-bridge.zip`；线上 `gemini.google.com` 实机 DOM 选择器回归待实际加载扩展后核验。

---

## 1. 问题与非目标

### 1.1 要解决的问题

当用户在 `https://gemini.google.com/app` 中通过「关联应用 → 自定义应用」接入 VCPDeck MCP 网关（`/api/mcp/:profile`，经 ADR-0075 OAuth 2.1 授权）后，Gemini 模型已具备原生调用 `pf_*`、`vcp_agents`、`vcp_memory_search`、`vcp_diary_write`、`vcp_onering_read`、`vcp_onering_sync` 与外部 MCP 工具的能力。

但 Gemini Web 缺少宿主生命周期 Hook，导致 Stage 0–5 协作管线存在三处确定性断层：

1. **Stage 1（冷启动断层）**：开启新对话时无法自动拉取绑定角色的 `personaText` 与最新 OneRing 流水并建立水位；
2. **Stage 2（每轮被动召回断层）**：每次发送消息前无法确定性地调用 RiverMemo 检索（含 `metaFormula` 推理链与 5 轮滑窗去重）和 OneRing 盘中增量补丁；
3. **Stage 4（轮末回写断层）**：回复收敛后无法自动抽取纯净问答对、强脱水并回写 OneRing、同步推进防回声水位。

### 1.2 明确非目标（红线）

- **不做 DOM 伪造工具调用协议**：不解析回复中的工具卡、不自动回填工具结果、不实现 SSE / Stdio MCP 客户端（工具执行 100% 交给 Gemini 原生自定义应用）。
- **不复制 GPL 代码**：从零编写，不复用 `MCP-SuperAssistant-G` 源码。
- **不做重前端框架**：扩展 UI（Popup、迷你胶囊、气泡折叠徽章）使用原生 TypeScript + Shadow DOM + CSS 变量，零 React / Tailwind 运行时开销，复用仓库既有 `esbuild`。
- **一期不适配多站点**：一期只聚焦 `https://gemini.google.com/*`，通过极简 `SiteAdapter` 接口为二期扩展（AI Studio / ChatGPT / Claude）留出边界，但不提前堆砌空适配文件。
- **不改 VCPDeck Server 协议与数据库**：直接复用既有 `/api/vcp-bridge/*` REST 端点与 `@vcpdeck/sdk`。

---

## 2. 总体架构与包结构

### 2.1 双轨协同拓扑

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Chrome 浏览器（gemini.google.com/app）                │
│                                                                         │
│  ┌────────────────────────────────────┐   原生 Custom App (OAuth 2.1)   │
│  │  Gemini Web 原生 SPA               │ ◄──────────────────────────────►│──► VCPDeck Server
│  │  - 对话渲染 / 发送 / 流式输出        │    /api/mcp/:profile           │    MCP Gateway
│  │  - 原生调用 vcp_* / pf_* / 外部MCP  │    (Bearer vcp_oa_...)         │    (Stage 3 & 5)
│  └───────────────▲────────────────────┘                                 │
│                  │ DOM 极薄触点（4 类选择器 + Capture 拦截 + Shadow UI）  │
│  ┌───────────────▼────────────────────┐                                 │
│  │  Content Script (isolated world)   │                                 │
│  │  - GeminiAdapter (DOM 读写/观测)    │                                 │
│  │  - PreSendController (Stage 1+2)   │                                 │
│  │  - TurnEndObserver (Stage 4)       │                                 │
│  │  - ContextFoldRenderer (气泡折叠)   │                                 │
│  │  - FloatingPill (迷你胶囊/快捷抽屉) │                                 │
│  └───────────────▲────────────────────┘                                 │
│                  │ chrome.runtime.sendMessage (类型化 RPC，绝不传密钥)    │
│  ┌───────────────▼────────────────────┐                                 │
│  │  MV3 Service Worker (background)   │   REST (@vcpdeck/sdk)           │
│  │  - 独占 serverOrigin + Bearer Key  │ ───────────────────────────────►│──► VCPDeck Server
│  │  - 代理 /api/vcp-bridge/* 调用      │    /api/vcp-bridge/*           │    VcpBridgeModule
│  │  - 30s 熔断冷却 + 会话状态持久化     │    (Bearer vcp_...)            │    (Stage 1,2,4)
│  └───────────────▲────────────────────┘                                 │
│                  │                                                      │
│  ┌───────────────▼────────────────────┐                                 │
│  │  Popup / Options (配置与连通测试)   │                                 │
│  └────────────────────────────────────┘                                 │
└─────────────────────────────────────────────────────────────────────────┘
```

### 2.2 公共内核抽离（`@vcpdeck/shared`）

检查现状：`@vcpdeck/shared` 与 `@vcpdeck/sdk` 均已做到**零 `node:` 依赖**，可直接打进浏览器包。但 `packages/agy-plugin/src/core/` 中以下纯逻辑目前与 `node:fs` / `node:crypto` 混在一起：

| 迁移到 `packages/shared/src/vcp-hook-core.ts` 的纯能力 | 原位置 | 说明 |
| --- | --- | --- |
| `clampText`、`isTrivialShortInput`、`summarizeForOneRing` | `agy-plugin/src/core/transcript-parser.ts` | 零运行时依赖，双端共用 |
| `formatRecallOutput`（5 轮滑窗去重 + 字符预算 + `[meta]`） | `agy-plugin/src/hooks/pre-invocation-hook.ts` | 抽为纯函数，统一召回文本格式 |
| `buildAgentContextBlock` | `agy-plugin/src/core/context-builder.ts` | 增加 `hostLabel` / `omitPersona` / `extraRules` 参数，适配 Antigravity 与 Gemini Web（配合 Gem 时可跳过重复人设） |
| `wrapVcpContextBlock` / `stripVcpContextBlocks` / `parseVcpContextBlocks` | 新增 | 定界标记块编码、解码与防回声剥离 |
| `fnv1aHex`（或同步轻量摘要） | 新增 | 浏览器与 Node 均同步可用，用于输入/回合去重哈希，避免在 Content Script 同步路径等待异步 `crypto.subtle` |

`@vcpdeck/agy-plugin` 保留其既有导出签名，内部改为直接 `re-export` 或委托给 `@vcpdeck/shared`，保证现有单测 100% 兼容。

### 2.3 目标目录结构（`packages/browser-bridge`）

```text
packages/browser-bridge/
├── package.json                    # @vcpdeck/browser-bridge (private: true)
├── tsconfig.json
├── vitest.config.ts
├── scripts/
│   └── build.mjs                   # esbuild 打包 background / content / popup + 生成 manifest.json + zip
├── static/
│   ├── manifest.template.json      # MV3 清单模板（版本号自动同步 package.json）
│   ├── icons/                      # 16 / 48 / 128 PNG 图标
│   ├── popup.html
│   └── popup.css
├── src/
│   ├── protocol.ts                 # Content <-> Background 强类型消息协议与校验
│   ├── storage.ts                  # chrome.storage.local 封装（配置、角色缓存、会话状态 LRU）
│   ├── background/
│   │   ├── index.ts                # Service Worker 入口、权限校验、RPC 路由
│   │   └── bridge-client.ts        # 复用 @vcpdeck/sdk + 30s 冷却熔断 + 超时控制
│   ├── content/
│   │   ├── index.ts                # 生命周期装配、URL 变化监听、清理
│   │   ├── adapters/
│   │   │   ├── types.ts            # SiteAdapter 最小接口定义
│   │   │   └── gemini.ts           # Gemini Web DOM 适配器（唯一站点耦合层）
│   │   ├── pre-send.ts             # Stage 1 + 2：捕获拦截、超时看门狗、Esc 跳过、bypass 放行
│   │   ├── turn-end.ts             # Stage 4：流式生成观测、稳定防抖、去重、OneRing 回写
│   │   ├── context-folder.ts       # 气泡定界块识别与 Shadow/原生安全折叠徽章
│   │   └── floating-pill.ts        # 右下/顶角极简胶囊（选角色 / 暂停 / 状态灯 / 手动记日记）
│   └── popup/
│       └── index.ts                # 配置 Server Origin、Bearer Token、权限申请、连通测试、默认策略
└── test/
    ├── pre-send.test.ts            # 拦截、Fail-Open、Esc、防双发、首轮/次轮状态迁移
    ├── turn-end.test.ts            # 历史页防重放、剥离防回声、脱水同步、水位推进
    ├── context-folder.test.ts      # 气泡折叠、展开、重复扫描幂等
    └── gemini-adapter.test.ts      # jsdom 选择器容错与降级测试
```

---

## 3. 数据模型与协议

### 3.1 本地持久化模型（`chrome.storage.local`）

所有数据按作用域分为 3 个键，仅存在本机 `chrome.storage.local`（不进入 `sync`）：

```ts
/** 1. 扩展全局配置（key: "vcpdeck.bridge.settings.v1"） */
export interface BrowserBridgeSettings {
  serverOrigin: string;              // 规范化后的 origin，如 "https://vcpdeck.example.com"
  bearerToken: string;               // VCPDeck 静态 Bearer Token（仅 Service Worker 读取）
  enabled: boolean;                  // 总开关（默认 true）
  defaultAgentName: string;          // 可选：新建会话时默认预绑定的角色名（空表示默认中性）
  autoBindNewChat: boolean;          // 新建会话 /app 是否自动绑定 defaultAgentName（默认 false，保守防串台）
  personaMode: "inject-once" | "gem-managed"; // inject-once: 首轮注入 personaText；gem-managed: 假定已由 Gemini Gem 固定人设，仅注入 OneRing 与记忆
  frontendSource: string;            // 写入 OneRing 的来源标识，默认 "GeminiWeb"
  senderName: string;                // 可选覆盖署名，默认留空走服务端
  preSendTimeoutMs: number;          // PreInvocation 放行硬看门狗，默认 3500（范围 1500..8000）
  sessionStartTimeoutMs: number;     // SessionStart 首轮看门狗，默认 4500（范围 2000..10000）
  maxRecallChars: number;            // 单轮召回字符预算，默认 3500（范围 1000..8000）
  foldContextInBubbles: boolean;     // 是否自动折叠用户气泡中的定界上下文块（默认 true）
  autoSyncOneRing: boolean;          // TurnEnd 是否自动同步 OneRing（默认 true）
}

/** 2. 会话隔离状态表（key: "vcpdeck.bridge.sessions.v1"，LRU 上限 200 条） */
export interface BrowserSessionState {
  conversationId: string;            // 来自 /app/<convId>
  agentName: string;                 // 绑定角色名；空字符串表示显式解绑/中性
  sessionInitialized: boolean;       // 是否已完成首轮 SessionStart 注入
  lastSeenOneRingId: number;         // OneRing 增量水位（<=0 表示尚未建水位，禁止倒灌）
  recentInjected: Array<{            // 5 轮滑窗去重表，对齐 agy-plugin
    turn: number;
    keys: string[];                  // `${diary}|${file}`
  }>;
  turnSeq: number;                   // 本会话本地递增轮次
  lastRecalledInputHash: string;     // 防连续相同输入重复召回
  lastSyncedTurnHash: string;        // 防刷新/重复收敛二次写入 OneRing
  paused: boolean;                   // 单会话临时暂停开关
  updatedAt: number;                 // epoch ms（用于 LRU 淘汰）
}

/** 3. 角色清单热缓存 + 熔断状态（key: "vcpdeck.bridge.runtime.v1"） */
export interface BrowserBridgeRuntimeCache {
  agents: VcpAgentBindingInfo[];     // 最近拉取的已启用绑定列表（供胶囊下拉零延迟展示）
  agentsFetchedAt: number;
  cooldownUntil: number;             // 连续上游失败后的 30s 冷却截止时间
  consecutiveFailures: number;
  lastError?: { at: number; code: string; message: string };
}
```

### 3.2 定界上下文协议（Context Envelope Protocol）

为解决 Gemini Web 无 `system` 通道导致的视觉污染与记忆回声问题，定义严格的单行头尾定界语法：

```text
[VCP_BRIDGE_CTX_START v=1 agent=Kerr kind=session recall=0 onering=6]
[VCP_AGENT_ACTIVE: Kerr]
...（人设/OneRing/RiverMemo/metaFormula 内容）...
[/VCP_BRIDGE_CTX_END]

帮我排查一下昨晚那个 OAuth2 403 的原因
```

**不变量约束**：
1. 标记头使用 `[VCP_BRIDGE_CTX_START ...]` 与 `[/VCP_BRIDGE_CTX_END]`，**不使用 HTML 标签**（避免被 Gemini Markdown/纯文本渲染器转义或吞掉）。
2. 若用户输入原文中已存在 `[VCP_BRIDGE_CTX_START`（例如用户手工粘贴），先剥离旧块再注入，绝不嵌套双层头。
3. `stripVcpContextBlocks(text)` 在以下两处**无条件强制执行**：
   - `TurnEnd` 抽取 `userText` 准备调用 `recordOneRing` 前；
   - `PreInvocation` 从页面历史气泡采集最近 `conversation[]`（最多 6 条）送往 `searchMemory` 前。

### 3.3 Content ↔ Service Worker 消息协议（`src/protocol.ts`）

Content Script **绝不接触 `bearerToken`**，所有控制面调用经 `chrome.runtime.sendMessage` 发往 Service Worker：

| `type` | 方向 | 载荷 | 返回 |
| --- | --- | --- | --- |
| `vcp:get-status` | Content/Popup → SW | `{ conversationId?: string }` | `{ configured, enabled, cooldownRemainingMs, agents, session, settingsSummary }`（不含明文 Token） |
| `vcp:bind-session` | Content → SW | `{ conversationId, agentName, resetWatermark?: boolean }` | `{ session }` |
| `vcp:migrate-draft-session` | Content → SW | `{ fromDraftId, toConversationId }` | `{ session }` |
| `vcp:prepare-send` | Content → SW | `{ conversationId, draftId?, rawUserText, recentConversation }` | `{ action: "inject" \| "passthrough", wrappedText?, meta?: { kind, recallCount, oneRingDelta, hasMetaFormula, agentName, durationMs }, warning? }` |
| `vcp:turn-ended` | Content → SW | `{ conversationId, userText, assistantText, turnIndex }` | `{ synced: boolean, skippedReason?, latestMessageId? }` |
| `vcp:write-diary` | Content → SW | `{ agentName, mode, title?, content?, tags?, target?, replace? }` | `VcpDiaryWriteResult` |
| `vcp:test-connection` | Popup → SW | `{ serverOrigin, bearerToken }` | `{ ok, agentCount?, error? }` |

---

## 4. 状态机与失败路径

### 4.1 Pre-Send 拦截状态机（Stage 1 + Stage 2）

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Intercepted: Capture 捕获原生 Click(Send) 或 Enter(非Shift/非IME)
    Intercepted --> BypassDispatch: 扩展关闭 / 会话未绑定 / 暂停 / 文本为空 / bypass锁生效
    Intercepted --> Preparing: 已绑定 Agent 且需 Hook\n(preventDefault + 轻提示条 + 绑 Esc 跳过)
    Preparing --> AbortedByUser: 用户按 Esc
    Preparing --> TimedOut: 看门狗到期 (3.5s / 首轮 4.5s)
    Preparing --> FailedOpen: SW 返回错误 / 熔断冷却中 / 网络异常
    Preparing --> ReadyToInject: SW 返回 action=inject & wrappedText
    ReadyToInject --> BypassDispatch: 写入编辑器并校验落盘成功
    ReadyToInject --> FailedOpen: 编辑器写入失败（恢复原草稿）
    AbortedByUser --> BypassDispatch: 保留原草稿放行
    TimedOut --> BypassDispatch: 保留原草稿放行
    FailedOpen --> BypassDispatch: 保留原草稿放行 + 胶囊黄灯提示
    BypassDispatch --> WaitingResponse: 置一次性 bypass 令牌 → 触发原生 Send → 释放锁
    WaitingResponse --> Idle: 交由 TurnEndObserver 接管
```

**关键竞态与边界防护**：
1. **IME 组合输入保护**：监听 `keydown` 时，必须忽略 `event.isComposing || event.keyCode === 229` 及 `Shift+Enter` 换行，绝不误截中文输入法选词回车。
2. **防双发与自激死循环**：
   - `Preparing` 期间若用户连按 Enter / 连点 Send，直接静默吞掉重复事件（`stopImmediatePropagation`），直到当前请求结算或 `Esc` 取消；
   - 放行时设置一次性短期令牌（`bypassUntil = Date.now() + 500` 且单次消耗即清零），再调用 `adapter.triggerNativeSend()`；
   - 写入前保存 `originalDraft`，若注入后发现编辑器文本未生效，立即回退 `originalDraft` 并直发，**绝不吞字**。
3. **新会话 `/app` → `/app/<convId>` URL 迁移**：
   - 在 `/app`（尚无 `convId`）开启新对话并选定角色 `Kerr` 时，状态暂存在内存 `draftId`；
   - `BypassDispatch` 后监听 `history.pushState` / `popstate` / 定时轮询（最长 15s），一旦 URL 变成 `/app/<convId>`，立即触发 `vcp:migrate-draft-session` 将刚建立的 `agentName` 与 `lastSeenOneRingId` 原子迁入正式 `convId`，确保本轮结束时 `TurnEnd` 能准确找到归属角色。
4. **敷衍短词与重复输入跳过**：
   - 首轮（`!sessionInitialized`）即使输入短句也执行 `SessionStart`（拉人设 + 初始 OneRing + 建水位）；
   - 非首轮若 `isTrivialShortInput(cleanUserText)` 为真或 `fnv1aHex(agentName + "::" + cleanUserText) === lastRecalledInputHash`，跳过 `searchMemory`，但仍可快速检查轻量 OneRing 增量（或在冷却中直接 `passthrough`）。

### 4.2 TurnEnd 观测状态机（Stage 4）

```mermaid
stateDiagram-v2
    [*] --> BaselineLocked: 进入页面 / 切换会话\n记录 baselineTurnCount 与末条哈希
    BaselineLocked --> Generating: 仅当本页观测到真实发送事件\n且检测到 Stop 按钮出现或新模型气泡生成
    Generating --> Settling: Stop 按钮消失 & 发送按钮恢复可用
    Settling --> Generating: 800ms 防抖窗口内模型气泡文本继续增长\n（覆盖原生 MCP 工具多步调用停顿！）
    Settling --> Syncing: 800ms 稳定无变化 & 非空正文
    Syncing --> BaselineLocked: 剥离定界块 → 强脱水(user<=400, assistant<=600)\n→ POST /onering/sync → 推进 lastSeenOneRingId & lastSyncedTurnHash
    Generating --> BaselineLocked: 切换会话 URL / 用户手动点停止且无有效回复 / 超时 5min
```

**为什么 800ms 防抖与“生成态回归”极其重要**：
- Gemini 调用原生自定义 MCP 工具（例如 `pf_inspect`、`vcp_memory_search`）时，模型会在「思考 → 调工具 → 等待工具返回 → 继续输出」之间产生短暂停顿。
- 因此 `Settling` 必须同时满足：
  1. 页面无“停止生成”按钮且无活跃 MCP 工具运行指示器；
  2. 末条模型气泡 `textContent` 在连续 **1,200ms** 内长度与内容零变化（配置可调，覆盖工具调用间隙）；
  3. 仅提取回复正文节点（排除思维链折叠区与工具调用卡片 UI 文本，见第 5 节 DOM 契约）。
- 若回复后本轮气泡里出现模型已手动调用 `vcp_onering_sync` 的工具卡（可选启发式识别）或 `turnHash === lastSyncedTurnHash`，跳过自动回写避免重复。

### 4.3 失败与降级矩阵

| 故障场景 | 行为 | 用户可见提示 |
| --- | --- | --- |
| 扩展未配置 Server / Token | 完全旁路，不拦截发送 | 胶囊灰点「未配置」 |
| VCPDeck Server 5xx / 断网 / 超时 | 看门狗到期立即 Fail-Open 放行原消息；连续 3 次失败触发 30s 冷却 | 胶囊黄灯「VCP 离线（直发）」 |
| Token 失效（401） | 立即放行原消息，暂停自动重试并提示重新配置 | 胶囊红点「Token 失效」 |
| `oneRingEnabled=false`（403） | 跳过 OneRing 读写，仅保留记忆召回 | 静默降级，详情面板显示状态 |
| `autoDiaryEnabled=false`（403） | 手动沉淀日记按钮置灰或弹明确原因 | 面板内提示服务端已禁日记 |
| Google 改版导致选择器失效 | `adapter.isReady()` 返回 `false`，自动降级为旁路模式不截断输入 | 胶囊黄灯「页面结构变更，已旁路」 |

---

## 5. Gemini Web DOM 适配契约（`adapters/gemini.ts`）

所有站点相关逻辑严格封装在 `SiteAdapter` 接口内，隔离 Google 前端变动面：

```ts
export interface SiteAdapter {
  readonly id: "gemini";
  matchUrl(url: URL): boolean;
  getConversationId(url: URL): string | null;

  /** 最小 4 类 DOM 锚点 */
  getEditor(): HTMLElement | null;
  getEditorText(): string;
  setEditorText(text: string): boolean;          // 支持 Quill/contenteditable，并派发 input 事件激活原生发送按钮
  matchesSendButton(target: EventTarget | null): boolean;
  triggerNativeSend(): boolean;
  isGenerating(): boolean;                       // 检测 Stop 按钮或流式状态属性

  /** 气泡读取与折叠挂载点 */
  listUserTurns(): Array<{ id: string; root: HTMLElement; textEl: HTMLElement; rawText: string }>;
  listModelTurns(): Array<{ id: string; root: HTMLElement; textEl: HTMLElement; cleanText: string }>;
  getFloatingAnchor(): HTMLElement | null;
}
```

**关键实现约束**：
1. **多候选选择器回退表（Fallback Chain）**：每类锚点按「语义 ARIA 属性 / 自定义元素标签（如 `rich-textarea`、`user-query`、`model-response`）→ `data-test-id` → 结构相对位置」顺序探测，绝不依赖混淆哈希类名（如 `.gds-xxx-123`）。
2. **编辑器写入可靠性**：写入 `contenteditable` 后必须触发 `InputEvent("input", { bubbles: true })` 并等待 1 帧微任务确认 Send 按钮处于非 `disabled` 状态再点击；失败立即回退原文本。
3. **气泡折叠不破坏原文本节点**：折叠渲染采用 **非破坏性包裹**（隐藏原始包含 `[VCP_BRIDGE_CTX_START]...[/VCP_BRIDGE_CTX_END]` 的前缀区间或把渲染文本分为「薄荷绿折叠徽章 + 纯净用户提问节点」），并打 `data-vcp-folded="<hash>"` 幂等标记，避免 `MutationObserver` 反复重绘死循环。

---

## 6. 安全、隐私与权限最小化

1. **Manifest V3 最小权限清单**：
   - `permissions`: 仅 `["storage"]`（不需要 `tabs`、不需要 `scripting`、不需要 `webRequest`、不需要 `cookies`）。
   - `host_permissions`: 仅 `["https://gemini.google.com/*"]`。
   - `optional_host_permissions`: `["https://*/*", "http://127.0.0.1/*", "http://localhost/*"]` —— 用户在 Popup 输入自己的 VCPDeck Server Origin 并点击「连接测试」时，才通过 `chrome.permissions.request({ origins: [`${origin}/*`] })` 精准申请**单个目标域名**的访问权限。
2. **凭据隔离边界**：
   - `bearerToken` 仅在 Popup 保存、Service Worker 读取并放入 `Authorization: Bearer` 头；**永不经 `sendMessage` 下发给 Content Script**，永不写入页面 DOM / `localStorage` / `console.log`。
   - 建议用户在 VCPDeck `/settings/tokens` 为浏览器扩展签发独立命名的 Token（如 `gemini-browser-bridge`），随时可单点吊销而不影响 CLI 或 Antigravity。
3. **与 OAuth 2.1 双轨零冲突**：
   - Gemini 自定义应用继续走 OAuth 2.1（`vcp_oa_...`）访问 `/api/mcp/:profile`；
   - 浏览器扩展走静态 Bearer（`vcp_...`）访问 `/api/vcp-bridge/*`；
   - 两者完全正交，互不干扰。
4. **隐私与防泄露**：
   - 默认不启用 `autoBindNewChat`（已有老会话或无关私密对话不会自动把用户输入发往 VCPDeck 检索）；
   - 仅当用户显式在当前会话选择绑定某个 VCP Agent（或主动开启“新建会话自动绑定”）时才激活 Hook。

---

## 7. 构建、兼容与回滚

- **独立构建**：`packages/browser-bridge` 纳入 `pnpm-workspace.yaml`（位于 `packages/*`），`private: true`。
  - `pnpm --filter @vcpdeck/browser-bridge build` → 产出 `dist/unpacked/`（Chrome `chrome://extensions` 开启开发者模式直接「加载已解压的扩展程序」）与 `dist/vcpdeck-browser-bridge.zip`；
  - `pnpm --filter @vcpdeck/browser-bridge test` → `vitest run`（`jsdom` 环境跑通状态机、折叠器、适配器单测）。
- **零侵入 Release**：`scripts/build/pack-release.ts` 不打包 `packages/browser-bridge`，不影响 Server / Client / Launcher 任何升级链路。
- **零风险回滚**：浏览器扩展随时可在 Chrome 扩展栏一键禁用或移除，已同步到 OneRing 的历史摘要和已绑定的自定义应用不受影响。

---

## 8. 分期施工蓝图（V 工程拆分建议）

为控制每阶段改动面清晰可验收，建议将实施拆为 **3 个递进阶段**（可在下一轮直接按阶段立项施工）：

| 阶段 | 范围与核心交付 | 验收门禁 | 预计体量 |
| --- | --- | --- | --- |
| **Phase 1：共享内核抽纯** | 在 `packages/shared/src/vcp-hook-core.ts` 抽离纯函数（脱水、滑窗去重、`formatRecallOutput`、`buildAgentContextBlock`、定界标记包裹/剥离、同步哈希）；改造 `@vcpdeck/agy-plugin` 复用 | `shared` + `agy-plugin` 全部单测与 `tsc` / `pnpm lint` 全绿，零行为回归 | ~350 行 |
| **Phase 2：扩展 MVP 闭环** | 搭建 `packages/browser-bridge`：MV3 清单 + Popup 配置/单域权限申请/连通测试 + Service Worker（`@vcpdeck/sdk` + 30s 熔断）+ `GeminiAdapter` + `PreSendController`（Stage 1+2）+ `TurnEndObserver`（Stage 4）+ `ContextFoldRenderer`（气泡折叠）+ `FloatingPill`（切角色/暂停/状态灯） | `vitest`（jsdom 状态机/折叠/防双发/历史页锁单测全绿）+ `esbuild` 产出 `dist/unpacked/` + 真机 Chrome 实测 Gemini Web 全链路 | ~1,100 行 |
| **Phase 3：增强体验（按需）** | 胶囊抽屉增加「手动沉淀 DailyNote 日记 / 预览本次召回详情与 `metaFormula` / 一键查看近期 OneRing」；支持从 VCPDeck Web 控制台一键复制扩展配置包；评估是否扩展 AI Studio 适配器 | 端到端手动验收 + 同步更新 `docs/design/vcp-toolbox-bridge.md` 与 `docs/architecture.md` | ~450 行 |

---

## 9. 与 ADR 及 Current 文档的关系

- 架构决策源：[ADR-0079：面向 Gemini Web 原生 MCP 的极薄浏览器 Hook 扩展](../adr/0079-browser-hook-extension-for-gemini-web.md)（Proposed）
- 关联既有规范：
  - [VCPToolBox 桥接与外部 Agent 接入指南](./vcp-toolbox-bridge.md)（本扩展作为第 5 类外部接入参考实现，在 Phase 2 落地后补充章节）
  - [ADR-0075：MCP OAuth 2.1 / DCR](../adr/0075-mcp-oauth2-dcr-and-google-login.md)（原生 Custom App 鉴权通道）
  - [ADR-0077：VCPToolBox 记忆与 OneRing 桥接](../adr/0077-vcp-memory-and-onering-bridge.md)（服务端 REST 与业务能力底座）
