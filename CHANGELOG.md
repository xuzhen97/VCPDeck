# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本采用[语义化版本](https://semver.org/lang/zh-CN/)。日期 `YYYY-MM-DD`。

## [Unreleased]

## [0.48.1] - 2027-01-02

### Added

- `@vcpdeck/shared`、`@vcpdeck/server`、`@vcpdeck/sdk`、`@vcpdeck/frontend`（[`storage-resources-page.tsx`](packages/frontend/src/pages/storage-resources-page.tsx)、[`storage-resource.controller.ts`](packages/server/src/storage/storage-resource.controller.ts)、[`storage-share.controller.ts`](packages/server/src/storage/storage-share.controller.ts)、[`release-cleanup.controller.ts`](packages/server/src/release/release-cleanup.controller.ts)）：
  - **存储资源管理全页签分页、检索与批量操作升级**：
    - 后端与 SDK 新增 `POST /api/storage/files/batch-update`、`POST /api/storage/shares/batch-revoke`、`POST /api/storage/shares/purge-inactive` 与 `POST /api/releases/cleanup/versions`（按版本手动瘦身，硬保护运行中/最新补更目标版本）；
    - 驾驶台 `/storage` 全 4 个页签（资源库 / 公开分享 / 发版归档 / 回收与对账）标配完整分页栏（`20/50/100` 条/页、首页/末页、页码按钮与跳页直达）；
    - **资源库**：新增三态全选本页（跨页保留）、锁定筛选及**批量锁定 / 批量解锁 / 批量编辑元数据 / 批量删除**工具条；
    - **公开分享**：支持关键词搜索、排序、文件大小/命名空间透出、原文件安全预览/下载/重签新链、全选批量撤销以及一键清理历史已撤销/失效记录；
    - **发版归档**：展示硬保护锁标签、支持版本搜索/保护状态筛选/按体积排序、全选可清理版本与**批量按版本清理包体**（保留审计记录）；
    - **回收与对账（GC）**：支持按类别分页查看候选明细，并支持精准勾选指定磁盘孤儿文件清理。

## [0.48.0] - 2027-01-02

### Added

- `@vcpdeck/shared`、`@vcpdeck/server`、`@vcpdeck/sdk`、`@vcpdeck/cli`、`@vcpdeck/frontend`（[`storage-resources.ts`](packages/shared/src/storage-resources.ts)、[`storage-resource.service.ts`](packages/server/src/storage/storage-resource.service.ts)、[`mcp-storage-ops.ts`](packages/server/src/mcp/mcp-storage-ops.ts)、[`storage-resources-page.tsx`](packages/frontend/src/pages/storage-resources-page.tsx)）：
  - **VCPDeck 存储资源管理**：仅管理当前激活存储后端（`local` / `alibaba`），扩展 `File` 元数据（`namespace` / `tags` / `note` / `pinned` / `updatedAt`），提供空间总览（含普通资产与 Release 发版归档统计及非当前后端历史条数提示）、多维检索、流式手动上传（含 `sha256` 重复提示）、`pinned` 保护锁与 `?force=true` 分享联动删除、过期/超时 `pending` 与 Local 磁盘孤儿/DB 幽灵 GC 对账；
  - **全端打通**：Server 暴露 `/api/storage/stats|files|gc|releases`；`builtin://vcpdeck` MCP 上游新增 6 个存储资源管理工具（内建总数 `101` → `107`）；SDK 与 CLI 扩展 `vcpdeck storage stats|list|upload|download|update|delete|gc`；驾驶台恢复一级导航独立页「存储」（`/storage`），提供列表/网格双视图、内联预览、公开分享台账、发版归档占用与 GC 巡检（原 `/settings/storage` 保留底层后端配置与授权）。

## [0.47.2] - 2027-01-01

### Added

- `@vcpdeck/frontend`（[`builtin-agents-tab.tsx`](packages/frontend/src/pages/builtin-agents-tab.tsx)）：驾驶台「Agent 任务 → 特化子 Agent」卡片新增「编辑」与「删除」操作，支持在线修改名称、简介、主/升档模型、脚本宿主机、专项 Prompt、工具策略与 Cron 调度。

## [0.47.1] - 2027-01-01

### Added

- `@vcpdeck/shared`、`@vcpdeck/server`、`@vcpdeck/sdk`、`@vcpdeck/frontend`（[`llm-provider.ts`](packages/shared/src/llm-provider.ts)、[`llm-client.ts`](packages/server/src/llm-provider/llm-client.ts)、[`llm-providers-panel.tsx`](packages/frontend/src/pages/llm-providers-panel.tsx)）：模型分级池新增可选思考级别 `reasoningEffort`（`none / minimal / low / medium / high / xhigh`），OpenAI 兼容接口透传 `reasoning_effort`，Anthropic 接口映射为 `thinking`，内置特化子 Agent 推理与在线探活均自动继承，并在「设置 → 模型分级池」支持配置与展示。

## [0.47.0] - 2027-01-01

### Added

- `@vcpdeck/shared`、`@vcpdeck/server`、`@vcpdeck/sdk`、`@vcpdeck/frontend`（[ADR-0089](docs/adr/0089-builtin-specialized-agents-and-script-solidification.md)）：
  - **LLM 模型分级池（`LlmProviderModule`）**：支持 `small / balanced / strong / local` 四档位与 `openai-compatible / anthropic` 协议，API Key 使用独立受管根密钥（`data/llm-provider/root.key`）AES-256-GCM 加密托管并支持绑定 `OutboundProxy` 与在线探活；
  - **内置特化子 Agent（`BuiltinAgentModule`）**：接入既有 A2A Task 体系（`adapter: "builtin"`），支持 `machine`（绑定目标机）与 `global`（无机器绑定，配便宜小模型 + 5 段 Cron 定时防重入盯盘 + `BuiltinAgentState` 持久化游标 KV）双作用域；Server 侧轻量 ReAct 循环具备全局并发上限、步数/耗时/连错熔断、失败升档切换、结构化进度快照与中途纠偏（Steer）及 `EventBus` / 通知联动；
  - **纠错脚本固化沉淀闭环（`SolidifiedScriptModule`）**：严格遵守「Server 不跑业务脚本」红线，固化脚本通过受控 `JobType.EXEC (mode="script", shell=false)` 落地到指定执行机 Client 受管目录并强制 SHA-256 校验、JSON stdin 传参；遵守 `draft → verify → approve → active` 审批门禁（1A），转正时自动同步目标机 `Feature` 目录并注入特化子 Agent 快路径工具（`script__<slug>`），支持不可变历史版本回滚；
  - **全端入口**：`builtin://vcpdeck` MCP 上游新增 14 个模型池/特化子 Agent/固化脚本管理与执行工具（内建总数 `87` → `101`）；SDK 新增 `llmProviders`、`builtinAgents`、`solidifiedScripts`；驾驶台新增「设置 → 模型分级池」及「Agent 任务」页「特化子 Agent」「脚本沉淀」页签与中途纠偏输入。

## [0.46.4] - 2026-12-31

### Added

- `@vcpdeck/shared`、`@vcpdeck/sdk`、`@vcpdeck/server`、`@vcpdeck/studio-core`、`@vcpdeck/agy-plugin`、`@vcpdeck/dsh-studio`、`@vcpdeck/cli`、`@vcpdeck/frontend`（[ADR-0088](docs/adr/0088-vcp-plugins-and-skills-bridge.md)）：
  - **VCP 生态插件接入**：在 MCP 网关新增受管虚拟上游 `vcp`（`transport: "vcp-human"`，零数据库迁移），经 `VcpBridgeService` 对接 VCPToolBox HumanToolBox V2 `GET /v1/human/catalog`（ETag 304 缓存、自动跳过专管插件 `DailyNote`/`OneRingBridge`）与 `POST /v1/human/tool`（`X-VCP-Envelope: normalized`、路由键自动注入、`maid` 自动补齐、媒体类分级超时及 `> 4 KiB` 裸 base64 防爆拦截），并通过 `lazy-meta` 零常驻 Token 负担暴露给 AGY、DSH、CLI 及所有外部 MCP 宿主；
  - **SkillBridge 技能支持**：新增 `/api/vcp-bridge/skills*` REST/SDK 代理与 `vcp_skills_list` / `vcp_skill_read` 只读工具；DSH 通过动态远程 `skills-provider`（`vcpdeck-vcp-skills`）实现原生发现；AGY 支持侧栏一键增量镜像同步到本地 `skills/` 目录（托管清单隔离不误删用户技能）；`@vcpdeck/studio-core` 实现复刻 `SkillBridge` 的两阶段按轮语义自动展开（本地初筛 + 可选 JEV 并发复筛 + 5 轮滑窗去重 + 4,500 字符预算），并发挂入 AGY `PreInvocation` 与 DSH `agent/pre-step`；CLI 新增 `vcpdeck vcp plugins list|call` 与 `vcpdeck vcp skills list|read`。

### Fixed

- `@vcpdeck/shared`（[`vcp-bridge.ts`](packages/shared/src/vcp-bridge.ts)）：为 `validateVcpBridgeUrl` 新增可选 `preserveQuery` 选项，修复 `VcpBridgeService.fetchJson` 发起带 query 参数的请求（如 `/v1/human/skills/:name/file?path=...`）时查询串被意外剥离的问题。

## [0.46.3] - 2026-12-27

### Changed

- `@vcpdeck/frontend`（[`utils.ts`](packages/frontend/src/lib/utils.ts)、[`machine-network-panel.tsx`](packages/frontend/src/pages/machine-network-panel.tsx)、[`machine-annotations-panel.tsx`](packages/frontend/src/pages/machine-annotations-panel.tsx)、[`machine-tailnet-panel.tsx`](packages/frontend/src/pages/machine-tailnet-panel.tsx)）：将机器工作区「映射」（FRP）提取回独立一级 Tab，「网络」Tab 改为全宽上下堆叠展示「公网地址（操作者声明）」与「Tailnet」；为公网地址和 Tailnet 卡片新增语义化状态芯片、等宽地址胶囊与一键复制按钮，将 Tailnet 观测重构为 4 列自适应网格（未安装 Tailscale 时精简展示）并优化宽屏下凭据与管理操作的水平排布。

## [0.46.2] - 2026-12-27

### Changed

- `@vcpdeck/frontend`（[`machine-workspace.tsx`](packages/frontend/src/pages/machine-workspace.tsx)、[`machine-network-panel.tsx`](packages/frontend/src/pages/machine-network-panel.tsx)、[`machine-annotations-panel.tsx`](packages/frontend/src/pages/machine-annotations-panel.tsx)）：将机器工作区的「映射」与「Tailnet」一级 Tab 及原「公网与注解」中的公网地址声明统一整合为「网络」Tab（旧 `/frp`、`/tailnet` 子路径自动重定向到 `/network`），「概览」底部保留独立的「备注」卡片与系统信息栏轻量网络速览入口，并补齐离线机器视图下持久化注解与公网声明的展示。

## [0.46.1] - 2026-12-27

### Added

- `@vcpdeck/shared`、`@vcpdeck/server`、`@vcpdeck/cli`、`@vcpdeck/frontend`（[`notification.ts`](packages/shared/src/notification.ts)、[`qqbot.provider.ts`](packages/server/src/notification/providers/qqbot.provider.ts)、[`notify-command.ts`](packages/cli/src/notify-command.ts)、[`notifications-panel.tsx`](packages/frontend/src/pages/notifications-panel.tsx)）：统一消息通知系统新增腾讯官方 QQBot 群主动推送渠道（`kind = "qqbot"`），支持配置 `appId`、`appSecret`（独立根密钥 AES-256-GCM 加密托管）与多群 `groupOpenIds`（单群/多群发统一支持，可选 `extras.groupOpenIds` 覆盖与正式/沙箱环境切换），内置 `bots.qq.com/app/getAppAccessToken` 缓存与 401 自动续期、40034105 开关指引及凭据脱敏；CLI `vcpdeck notify channel add|update|list`、驾驶台「设置 → 消息通知」面板与事件总线原生消费端同步适配。

## [0.46.0] - 2026-12-25

### Added

- `@vcpdeck/shared`、`@vcpdeck/server`、`@vcpdeck/sdk`、`@vcpdeck/frontend`、`@vcpdeck/client`、`@vcpdeck/studio-core`、`@vcpdeck/agy-plugin`、`@vcpdeck/dsh-studio`（[ADR-0087](docs/adr/0087-studio-config-center.md)、[`studio-config.ts`](packages/shared/src/studio-config.ts)、[`studio-config.service.ts`](packages/server/src/studio-config/studio-config.service.ts)、[`studio-config-panel.tsx`](packages/frontend/src/pages/studio-config-panel.tsx)、[`studio-config-sync.ts`](packages/studio-core/src/core/studio-config-sync.ts)）：新增 VCPDeck Server 插件统一配置中心（`StudioPluginConfig` 单例加密托管默认角色/用户名、Horon Remote/Boot/Jev 与 MCP/PF 开关）；驾驶台新增「设置 → 插件配置」管理页；AGY 与 DSH 插件新增极简「Server URL + CLI Token」连接向导与版本增量自动拉取/推送同步（端侧仅凭两项即可全自动完成配置，绝不覆盖本地话题台账与会话绑定）；同步打通 `@vcpdeck/client` ProjectForge `localPort` 能力上报及 `pull` 接口下发集群统一 `pfLocalToken` 兜底，完善跨用户与冷启动场景下的本机 `pf_*` 自动发现。

- `@vcpdeck/studio-core`、`@vcpdeck/dsh-studio`（[ADR-0086](docs/adr/0086-studio-core-and-dsh-plugin.md)、[`packages/studio-core/`](packages/studio-core/)、[`packages/dsh-plugin/`](packages/dsh-plugin/)）：抽离跨宿主共享内核 `@vcpdeck/studio-core`（VCP 人设/记忆/OneRing/话题存储、纯 TS `node:sqlite` Horon 门禁与电路编译器、VCPDeck MCP 网关桥接与 AGY/DSH 冲突检测），让 `@vcpdeck/agy-plugin` 瘦身复用；新增 DSH 全功能原生 Cordis 插件 `@vcpdeck/dsh-studio`，一站式集成 VCP 多角色人设主权、RiverMemo/MetaThinking 被动召回与 OneRing 自动脱水、纯 TS Horon 门禁与 `agent.steer` 续跑（零 Python/uv 依赖，支持从 DSH `credentials` 或 AGY 目录只读兜底继承 Horon Key）、VCPDeck MCP 网关与本机 31 个 `pf_*` 工具毫秒级热插拔开关、4 项内置技能（`vcpdeck` / `horon-memory` / `horon-reflex` / `projectforge-local`）以及 DSH 右侧栏原生 React 5 页签工作台面板，可平滑替代 DSH 原先分散的 `horon-harness`、旧 `vcpdeck` 技能插件与 `mcp-manager.json` 中的 `vcpdeck-default` / `vcpdeck-pf-local`。
- `@vcpdeck/shared`、`@vcpdeck/cli`、`@vcpdeck/agy-plugin`（[`projectforge-local-mcp.ts`](packages/shared/src/projectforge-local-mcp.ts)、[`gateway-bridge.ts`](packages/agy-plugin/src/mcp/gateway-bridge.ts)、[`mcp-conflict-detector.ts`](packages/agy-plugin/src/core/mcp-conflict-detector.ts)、[`server.ts`](packages/agy-plugin/src/mcp/server.ts)、[`app.ts`](packages/agy-plugin/ui/src/app.ts)）：将 VCPDeck MCP 网关（`/api/mcp/<profile>`）与本机 ProjectForge（`pf_*`）工具统一集成进 `vcpdeck-studio` 插件，自动复用 `~/.vcpdeck/cli/config.json` 与本机 PF 回环端点/Token，无需在全局 `mcp_config.json` 单独维护静态 URL、Token 或 `vcpdeck.cjs` 路径；将本机 PF 工具定义与客户端下沉至 `@vcpdeck/shared/projectforge-local` 由 `cli` 与 `agy-plugin` 共享；两项能力均默认开启，可在右侧「VCP Agents (Deck) → MCP 集成」页签独立开关、切换网关 Profile、在线探测并检测全局 `mcp_config.json` 重复配置，切换开关时自动发送 `notifications/tools/list_changed` 通知宿主刷新工具表。
- `@vcpdeck/agy-plugin`（`0.45.1`，[`src/horon/`](packages/agy-plugin/src/horon/)、[`pre-tool-use-hook.ts`](packages/agy-plugin/src/hooks/pre-tool-use-hook.ts)、[`post-tool-use-hook.ts`](packages/agy-plugin/src/hooks/post-tool-use-hook.ts)、[`post-invocation-hook.ts`](packages/agy-plugin/src/hooks/post-invocation-hook.ts)、[`server.ts`](packages/agy-plugin/src/mcp/server.ts)、[`app.ts`](packages/agy-plugin/ui/src/app.ts)）：以纯 TypeScript + Node 内置 `node:sqlite`（方案 A，零 Python 依赖）内嵌 Horon 云端约束与门禁电路，实现与上游 Python `rule_sync.py` 逐字节对齐的 `rules.db` WAL 原子同步、7 天过期会话清理与审计回传、Kahn 拓扑求值器（`AND`/`OR`/`CHAIN`/`UNLESS`）、零副作用事务隔离本地逆推编译器（`compile --target --assume` / `reset`）、可选 `askJev` 语义复筛（含 `PreToolUse` `tool_call` 与 `jev_check` 审计、失败降级）、`call_mcp_tool` 及 Eager 双段插件工具名跨宿主 `mcp__<server>__<tool>` 归一化、完整 6 个生命周期钩子（含 `SessionStart` 三级开局唤醒、`source=compact/clear` 会话复位与本地 `login` 热缓存、`PreInvocation` 首次缺失补救提醒、`PostInvocation` `force_continue` 防旧话回翻、`Stop` 排空通知），常驻 MCP Server 透传 Antigravity `_meta["antigravity.google/conversation_id"]` 对齐会话归属、按会话登记角色隔离 `login` 人设主权并附注 `read_concept` 本地实时电位，侧栏「Horon 电路」页签支持一键幂等装配「说了记住但没调用写入工具」种子反射电路（含 `--jev` 抗转述复筛），角色条首位常驻「⚡ 仅 Horon（无人设）」高亮芯片并与顶栏按钮联动，可一键停用 VCP 人设全量使用 Horon；同步随包内置 MCP 版双技能（[`horon-memory`](packages/agy-plugin/plugin/skills/horon-memory/SKILL.md)、[`horon-reflex`](packages/agy-plugin/plugin/skills/horon-reflex/SKILL.md)）与双脑互补协作规则（[`plugin/rules/AGENTS.md`](packages/agy-plugin/plugin/rules/AGENTS.md)）。

### Fixed

- `@vcpdeck/browser-bridge`（[`gemini.ts`](packages/browser-bridge/src/content/adapters/gemini.ts)、[`gemini-adapter.test.ts`](packages/browser-bridge/test/gemini-adapter.test.ts)）：修复 Gemini Web 左侧边栏展开且会话标题包含「发送」/ `Send` / `Submit` 时，无作用域的发送按钮选择器误命中 `<gem-nav-list-item>` 内「更多选项」菜单按钮（`data-test-id="actions-menu-button"` / `aria-haspopup="menu"`），导致召回后弹出菜单而无法发送消息的问题；改为优先在编辑器所属输入区容器内查找，并显式排除侧边栏导航容器与菜单触发按钮。
- `@vcpdeck/cli`（[`projectforge-local-mcp.ts`](packages/cli/src/projectforge-local-mcp.ts)、[`projectforge-setup.ts`](packages/cli/src/projectforge-setup.ts)）：修复 ProjectForge 规则与 MCP 描述过度强调“按行切片”导致宿主（agy / DSH 等）将几百行文件拆成 80–150 行连续翻页的问题，改为明确 ≤ 600 行整文件一次读取、多文件优先 `paths` 打包；同时拆分 `alignWorkspaceByPath` 消除只读工具传 `workspacePath` 时多余的 `ListProjects` 往返。

## [0.45.0] - 2026-12-17

### Changed

- **ProjectForge 只读免隐式立项与查询原语优化**：
  - `@vcpdeck/projectforge-runtime`（[`nativeService.js`](packages/projectforge-runtime/src/engine/nativeService.js)）：6 个只读命令（`ReadCode` / `Outline` / `FindSymbol` / `References` / `Trace` / `Query`）新增 `readScopeOf` 支持省略 `projectId` 直接基于工作区（`workspace` / `workspacePath` / 当前激活工作区）只读执行，不再隐式创建空壳工程污染 V 工程列表；无 `projectId` 时调用依赖工程账本的 `q.history` / `q.diff` 会明确报错提示传入 `projectId`；
  - `@vcpdeck/cli`（[`projectforge-local-mcp.ts`](packages/cli/src/projectforge-local-mcp.ts)、[`projectforge-setup.ts`](packages/cli/src/projectforge-setup.ts)）：移除 `resolveReadOnlyProjectArgs` 自动调 `CreateProject` 的兜底逻辑，改为直接透传工作区作用域；修正内置 Prompt 与 Skill 中 `q.graph()` 错配示例并补齐 `pf_query` 原语速查签名；
  - `@vcpdeck/projectforge-runtime`（[`queryPrimitives.js`](packages/projectforge-runtime/src/engine/queryPrimitives.js)、[`queryWorker.cjs`](packages/projectforge-runtime/src/engine/queryWorker.cjs)、[`references.js`](packages/projectforge-runtime/src/engine/references.js)）：统一 `q.graph(glob)` 无 `/` 模式的子目录匹配语义并新增 `{ glob, includeExternal }`、`edges()`、`summary()` 与可序列化 `toJSON()`；`q.search` 支持 `maxBytes` / `timeoutMs` / `withMeta`（返回 `partial` / `scannedFiles` / `budgetReason` 防假阴性）；`q.files` 支持 `{ limit, groupByDir }`；新增 `q.help()` 原语自省；`Outline` 明确区分顶层与总符号数；`References` 补充 `omitted` 截断计数与收窄提示；
  - `@vcpdeck/frontend`（[`projectforge-page.tsx`](packages/frontend/src/pages/projectforge-page.tsx)）：跨机 V 工程管理页新增单条删除与勾选批量删除能力（支持「全选当前页已验收」与确认弹窗，仅允许删除在线机器上状态为已验收 `accepted` 的工程，并按节点合并调用 `DeleteProjects`）。

### Fixed

- `@vcpdeck/cli`（[`projectforge-local-mcp.ts`](packages/cli/src/projectforge-local-mcp.ts)、[`projectforge-setup.ts`](packages/cli/src/projectforge-setup.ts)）：调整 `vcpdeck-pf-local` MCP 指令、开发指南与 `projectforge-local` Skill/Rule 模板，区分参数契约与宿主调用入口，兼容按需/延迟加载宿主（如 agy 的 `call_mcp_tool`、DSH 开启 `on-demand MCP tools` 时的 `mcp_execute_tool`），避免代理直调被隐藏的 `pf_*` 工具名导致拦截报错。

## [0.44.0] - 2026-12-14

### Changed

- **本机直连 ProjectForge MCP 契约对齐上游 `VCPChat/mcpbridge`**：
  - `@vcpdeck/cli`（[`projectforge-local-mcp.ts`](packages/cli/src/projectforge-local-mcp.ts)、[`projectforge-setup.ts`](packages/cli/src/projectforge-setup.ts)）将原 8 个聚合 `pf_local_*` 工具全面拆分为 31 个独立强类型 `pf_*` 工具（28 个与上游 `VCPChat/mcpbridge/tools.cjs` 1:1 对齐的命令工具 + `pf_ensure_workspace` / `pf_health` / `pf_manage_workspaces`），补全完整 JSON Schema、`annotations`、客户端语义校验及 MCP `prompts/resources`（`projectforge_development` / `projectforge://instructions/development`）；
  - `pf_ensure_workspace` 强制要求显式传入目标仓库绝对路径 `path`，避免 MCP 子进程 `cwd` 误落宿主状态目录；6 个只读分析工具（`pf_read_code` / `pf_outline` / `pf_find_symbol` / `pf_references` / `pf_query` / `pf_trace`）支持省略 `projectId`（或传 `workspacePath`）自动复用/兜底默认工程，方便纯逻辑梳理，写操作仍严格要求显式 `projectId`；同步更新 `projectforge-local` Skill 与 Rule 模板。

### Added

- **本机直连 ProjectForge 通道与 Server 统一认证凭证（[ADR-0085](docs/adr/0085-local-projectforge-direct-bridge.md)）**：
  - `@vcpdeck/shared`（[`index.ts`](packages/shared/src/index.ts)、[`projectforge.ts`](packages/shared/src/projectforge.ts)）新增 `PF_LOCAL_AUTH_SYNC` 事件、`PROJECTFORGE_LOCAL_DEFAULT_PORT`（`28765`）、`PF_UNAUTHORIZED`/`PF_LOCAL_AUTH_NOT_READY` 错误码及严格校验 parser；
  - `@vcpdeck/server`（[`schema.prisma`](packages/server/prisma/schema.prisma)、[`projectforge-local-auth.service.ts`](packages/server/src/projectforge/projectforge-local-auth.service.ts)、[`projectforge.controller.ts`](packages/server/src/projectforge/projectforge.controller.ts)、[`client.gateway.ts`](packages/server/src/events/client.gateway.ts)）新增单例 `ProjectForgeLocalAuthConfig`（AES-256-GCM 加密托管全集群统一 Token），提供查看/自定义/轮换 REST 接口并在 Client 注册与更新时自动广播推送；
  - `@vcpdeck/client`（[`projectforge-local-auth.ts`](packages/client/src/projectforge/projectforge-local-auth.ts)、[`projectforge-local-server.ts`](packages/client/src/projectforge/projectforge-local-server.ts)、[`projectforge-bridge.ts`](packages/client/src/projectforge/projectforge-bridge.ts)、[`index.ts`](packages/client/src/index.ts)）新增 `127.0.0.1:28765` 本机回环 HTTP 端点（拒绝 `Origin` 跨域、校验统一 Bearer Token、与远程通道共享单 `ProjectForgeHost`、本地写操作自动对账并支持 `VCPDECK_PF_LOCAL_KEEP_ALIVE=1` 离线驻留）；
  - `@vcpdeck/sdk`（[`projectforge.ts`](packages/sdk/src/projectforge.ts)）、`@vcpdeck/cli`（[`projectforge-local-client.ts`](packages/cli/src/projectforge-local-client.ts)、[`projectforge-command.ts`](packages/cli/src/projectforge-command.ts)）与 `@vcpdeck/frontend`（[`projectforge-page.tsx`](packages/frontend/src/pages/projectforge-page.tsx)）新增 `vcpdeck pf invoke --local` / `local` 直连、`vcpdeck pf local-token` 及前端统一凭证管理卡片。

## [0.43.0] - 2026-12-13

### Added

- **领域事件总线延迟静默窗口与通知配对守卫（[ADR-0084](docs/adr/0084-event-bus-settle-pair-guard.md)）**：
  - `@vcpdeck/shared`（[`event-bus.ts`](packages/shared/src/event-bus.ts)）新增 `EVENT_BUS_LIMITS.SETTLE_SEC_MAX`（3600）、订阅 `settleSec` 契约与 `NotificationTargetConfig.pairGuard`；
  - `@vcpdeck/server`（[`schema.prisma`](packages/server/prisma/schema.prisma)、[`event-bus.service.ts`](packages/server/src/event-bus/event-bus.service.ts)、[`event-delivery.worker.ts`](packages/server/src/event-bus/event-delivery.worker.ts)、[`notification.dispatcher.ts`](packages/server/src/event-bus/dispatchers/notification.dispatcher.ts)）支持对 `.offline` / `.down` / `.high` 延迟 `settleSec` 投递，窗口内收到成对恢复事件时原子取消并双抑制且不消耗冷却；开启 `pairGuard` 时跳过无前置真实离线通知的孤立恢复推送；
  - `@vcpdeck/cli`（[`event-bus-command.ts`](packages/cli/src/event-bus-command.ts)）与 `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）新增 `--settle`、`--pair-guard` / `--no-pair-guard` 及局域网设备预设默认 `settleSec: 180` + `pairGuard: true`。

## [0.42.0] - 2026-12-13

### Added

- **领域事件总线主轴防抖与通知静默时段（[ADR-0083](docs/adr/0083-event-bus-debounce-quiet-hours.md)）**：
  - `@vcpdeck/shared`（[`event-bus.ts`](packages/shared/src/event-bus.ts)）新增 `EventCooldownScope`（`"dedupeKey" | "subject" | "subscription"`）、`EventQuietHoursMode`（`"suppress" | "silent" | "once"`）、`NotificationQuietHoursConfig`（`enabled` / `start` / `end` / `mode` / `allowTypes` / `timezoneOffsetMin`）与 `PreviewNotificationRenderResult.quietHoursApplied`；
  - `@vcpdeck/server`（[`schema.prisma`](packages/server/prisma/schema.prisma)、[`event-bus.service.ts`](packages/server/src/event-bus/event-bus.service.ts)、[`notification.dispatcher.ts`](packages/server/src/event-bus/dispatchers/notification.dispatcher.ts)）为 `EventSubscription` 增量扩展 `cooldownScope`（默认 `"dedupeKey"`，Zero Schema Breaking Change）；实现按 `subject` 主轴合并冷却，并在 `NotificationDispatcher` 支持跨午夜 `HH:mm` 静默窗口（`suppress` / `silent` 降级 `info` / `once` 窗内单次配额）、`allowTypes` 白名单与 `timezoneOffsetMin`；
  - `@vcpdeck/cli`（[`event-bus-command.ts`](packages/cli/src/event-bus-command.ts)）新增 `--cooldown-scope` 与 `--quiet-hours*`（含 `once` 模式与 `--quiet-hours-tz-offset`）参数及预览静默标记展示；
  - `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）在订阅表单与「局域网设备上下线（MAC->人名）」预设中集成主轴冷却与静默时段配置。

## [0.41.0] - 2026-12-12

### Added

- **领域事件总线原生通知消费端与模板预览（[ADR-0082](docs/adr/0082-event-bus-notification-consumer.md)）**：
  - `@vcpdeck/shared`（[`event-bus.ts`](packages/shared/src/event-bus.ts)）新增 `targetType="notification"`、`NotificationTargetConfig`、`inIgnoreCase` 大小写无关条件操作符、`PreviewSubscriptionInput` / `PreviewSubscriptionResult` 及严格校验 parser（零 Prisma schema 变更）；
  - `@vcpdeck/server`（[`event-matcher.ts`](packages/server/src/event-bus/event-matcher.ts)、[`notification.dispatcher.ts`](packages/server/src/event-bus/dispatchers/notification.dispatcher.ts)、[`event-bus.service.ts`](packages/server/src/event-bus/event-bus.service.ts)、[`event-bus.controller.ts`](packages/server/src/event-bus/event-bus.controller.ts)、[`event-delivery.worker.ts`](packages/server/src/event-bus/event-delivery.worker.ts)）新增零依赖无 `eval` 模板引擎（`??` 回退链、`lower`/`upper`/`trim`/`map:<tableName>`/`duration`/`time`/`time:datetime` 管道与 `{{#if}}...{{else}}...{{/if}}` 条件块）、`NotificationDispatcher`（自动映射 `level="auto"` 与 `skipIfEmptyBody` 跳过，留痕 `source="event-bus"` 并复用退避重试/冷却防抖/死信队列）及 `POST /api/event-bus/subscriptions/preview` Dry-Run 预览接口；
  - `@vcpdeck/sdk`（[`event-bus.ts`](packages/sdk/src/event-bus.ts)）与 `@vcpdeck/cli`（[`event-bus-command.ts`](packages/cli/src/event-bus-command.ts)）新增 `previewSubscription`、`vcpdeck event sub create --target notification` 与 `vcpdeck event sub preview`；
  - `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）新增消息通知目标配置表单、可视化 `maps` 字典编辑器、一键预设模板（含「局域网设备上下线（MAC->人名）」）与真实事件实时预览面板。

## [0.40.0] - 2026-12-12

### Added

- **统一消息通知系统 V1（`ntfy` 渠道、Provider 分层抽象与全栈入口，[ADR-0081](docs/adr/0081-notification-system.md)）**：
  - `@vcpdeck/shared`（[`notification.ts`](packages/shared/src/notification.ts)）新增渠道/消息/日志契约、错误码、限额常量与严格校验解析器，预留多渠道扩展位；
  - `@vcpdeck/server`（[`schema.prisma`](packages/server/prisma/schema.prisma)、[`notification/`](packages/server/src/notification/)、[`proxy.service.ts`](packages/server/src/proxy/proxy.service.ts)）新增 `NotificationChannel` / `NotificationLog` 表、`NotificationProviderRegistry` + `NtfyNotificationProvider`（强制 JSON Publish API，避免非 ASCII 标题触发 Node `fetch` ByteString 异常）、独立根密钥 `data/notification/root.key` AES-256-GCM 凭据加密（fail-closed 503）、`ProxyService` 引用计数与出站代理注入、`/api/notifications/*` REST 端点及 30 天日志惰性清理；
  - `@vcpdeck/server`（[`mcp-notification-ops.ts`](packages/server/src/mcp/mcp-notification-ops.ts)）新增内建 MCP 工具 `list_notification_channels` 与 `send_notification`（内置工具总数 `83` → `85`）；
  - `@vcpdeck/sdk`（[`notifications.ts`](packages/sdk/src/notifications.ts)）挂载 `VcpDeckClient.notifications`；
  - `@vcpdeck/cli`（[`notify-command.ts`](packages/cli/src/notify-command.ts)）新增 `vcpdeck notify`（别名 `notification`）命令域，支持 `send`、`kinds`、`channel list|get|add|update|delete|test`、`logs` 与 `--json`；
  - `@vcpdeck/frontend`（[`navigation.ts`](packages/frontend/src/app/navigation.ts)、[`settings-page.tsx`](packages/frontend/src/pages/settings-page.tsx)、[`notifications-panel.tsx`](packages/frontend/src/pages/notifications-panel.tsx)）新增 `/settings/notifications` 设置面板，支持渠道管理、一键测试推送、手动发送弹窗与审计日志筛选分页。

### Fixed

- **修复事件总线 `WebhookDispatcher` NestJS 依赖注入元数据错误**：
  - `@vcpdeck/server`（[`webhook.dispatcher.ts`](packages/server/src/event-bus/dispatchers/webhook.dispatcher.ts)）为构造函数 `fetchImpl` 补充 `@Optional() @Inject("VCPDECK_WEBHOOK_FETCH")`，避免 `tsc` 生成 `Object` 元数据导致 `dist/main.js` 启动报 `Nest can't resolve dependencies of the WebhookDispatcher`。
## [0.39.7] - 2026-12-12

### Fixed

- **修复 Client 断线重连后 Tailnet 密钥请求被拒绝（`TAILNET_SECRET_DENIED`）**：
  - `@vcpdeck/client`（[`index.ts`](packages/client/src/index.ts)）在 `Events.REGISTER` 的 `ack` 回调中同步恢复 `setTailnetSecretBridge(tailnetBridge)`，解决此前 `disconnect` 将模块级 `secretBridge` 置空后重连仅恢复内部 `registered` 状态、导致后续 `tailnet.manage` 入网请求持续报错 `TAILNET_SECRET_DENIED` 的问题。

## [0.39.6] - 2026-12-11

### Fixed

- **系统探针与事件流优先显示修改后的机器展示别名**：
  - `@vcpdeck/server`（[`event-probes.service.ts`](packages/server/src/event-bus/event-probes.service.ts)）修复 `resolveClientName` 优先级，发布 `client.online`、`client.offline`、`client.cpu.*`、`client.mem.*`、`client.disk.*` 时优先读取数据库 `Client.name`（控制台修改的展示名），未设置时再回退原始 `hostname`；
  - `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）事件流卡片头部实时映射 `Client.name` 展示别名，历史与实时事件均同步显示最新机器名称。

## [0.39.5] - 2026-12-11

### Added

- **事件总线生产端三合一台账与预登记**：
  - `@vcpdeck/shared`（[`event-bus.ts`](packages/shared/src/event-bus.ts)）与 `@vcpdeck/server`（[`event-bus.service.ts`](packages/server/src/event-bus/event-bus.service.ts)）在 `EventSourceSummary` 新增 `builtin` 与 `registered` 标识，支持 `keepEmpty` 空备注预登记占位；`GET /api/event-bus/catalog` 自动合并内置探针（`vcpdeck:client-gateway`、`vcpdeck:heartbeat`）、已预登记生产端与历史上报事实，历史事件清理后内置与预登记节点不再消失；
  - `@vcpdeck/cli`（`vcpdeck event annotate --register` / `catalog`）与 `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）同步支持「登记生产端」表单、内建/已登记/待上报状态徽标及移除预登记操作。

## [0.39.4] - 2026-12-11

### Added

- **事件总线目录盘点（`domains` / `sources` / `types`）与控制台联动筛选**：
  - `@vcpdeck/shared` 与 `@vcpdeck/server`（[`schema.prisma`](packages/server/prisma/schema.prisma)、[`event-bus.service.ts`](packages/server/src/event-bus/event-bus.service.ts)、[`event-bus.controller.ts`](packages/server/src/event-bus/event-bus.controller.ts)）新增 `EventCatalogAnnotation` 表、`GET /api/event-bus/catalog` 实时聚合接口与 `PUT /api/event-bus/catalog/annotations` 备注管理接口；
  - `@vcpdeck/sdk` 与 `@vcpdeck/cli` 新增 `vcpdeck event catalog` 与 `vcpdeck event annotate` 子命令；
  - `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）顶部筛选栏新增业务区与主题带计数联动下拉选择器，新增「目录与生产端」Tab 展示业务区矩阵与生产端台账（支持编辑备注、跳转筛选与一键预设新建订阅）。

## [0.39.3] - 2026-12-11

### Added

- **系统探针磁盘空间监控（`client.disk.high` / `client.disk.recovered`）**：
  - `@vcpdeck/shared`（[`event-bus.ts`](packages/shared/src/event-bus.ts)）与 `@vcpdeck/server`（[`schema.prisma`](packages/server/prisma/schema.prisma)、[`event-probes.service.ts`](packages/server/src/event-bus/event-probes.service.ts)）新增 `diskHighEnabled`、`diskThreshold`、`diskCriticalThreshold`、`diskMinTotalMB`、`diskIgnoreMounts`、`diskRearmCooldownSec` 配置，支持按 `(clientId, mount)` 独立追踪边沿状态、过滤小分区与排除挂载点（默认 `/boot`、`/boot/efi`）并自动清理已卸载分区的孤儿探针状态；
  - `@vcpdeck/cli` 与 `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）同步提供 `vcpdeck event probe set --disk-*` 参数与控制台磁盘探针配置项，事件流卡片头部高亮展示 `mount` 挂载点徽标。

## [0.39.2] - 2026-12-11

### Added

- **系统探针事件携带机器别名（`clientName`）**：
  - `@vcpdeck/server`（[`event-probes.service.ts`](packages/server/src/event-bus/event-probes.service.ts)）在发布 `client.online`、`client.offline`、`client.cpu.high` / `recovered`、`client.mem.high` / `recovered` 时自动解析 `Client.name` / `hostname` 并写入 `payload.clientName`；
  - `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）事件流卡片头部直接渲染 `clientName` 高亮徽标，无需人肉对照 `clientId` UUID。

## [0.39.1] - 2026-12-11

### Added

- **领域事件总线监控探针治理与前端真分页**：
  - `@vcpdeck/shared`（[`event-bus.ts`](packages/shared/src/event-bus.ts)）新增 `EventProbeConfig`、`UpdateEventProbeConfigInput`、`PruneEventsInput`、`PruneEventsResult` 与严格校验 parser；
  - `@vcpdeck/server`（[`schema.prisma`](packages/server/prisma/schema.prisma)、[`event-probes.service.ts`](packages/server/src/event-bus/event-probes.service.ts)、[`event-bus.service.ts`](packages/server/src/event-bus/event-bus.service.ts)、[`event-bus.controller.ts`](packages/server/src/event-bus/event-bus.controller.ts)）新增 `EventProbeConfig` 与 `EventProbeState` 表、按机白名单/黑名单范围策略（`all` / `whitelist` / `blacklist`）、边沿触发 + 滞回恢复 + 冷却抑制（避免持续超标每 5 秒刷屏）、`system`（7 天）/业务域（30 天）分档 TTL 及 `GET/PATCH /api/event-bus/probe-config`、`POST /api/event-bus/events/prune`；
  - `@vcpdeck/sdk` 与 `@vcpdeck/cli` 新增 `vcpdeck event probe [get|set]` 与 `vcpdeck event prune`；
  - `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）补全事件流与投递明细真实分页（页码/每页条数/翻页后新事件提示条），并新增「监控配置」可视化按机勾选白/黑名单与一键清理历史噪点面板。

## [0.39.0] - 2026-12-11
### Added

- **统一领域事件总线（[ADR-0080](docs/adr/0080-domain-event-bus.md)）**：
  - `@vcpdeck/shared`（[`event-bus.ts`](packages/shared/src/event-bus.ts)、[`index.ts`](packages/shared/src/index.ts)）新增 `DomainEvent` / `EventSubscription` / `EventDelivery` / Pull / ACK / NACK / Replay 契约、严格校验 parser 与 `Events.EVENTBUS_EVENT`（`eventbus:event`）常量；
  - `@vcpdeck/server`（[`schema.prisma`](packages/server/prisma/schema.prisma)、`packages/server/src/event-bus/`）新增 `DomainEvent`、`EventSubscription`、`EventDelivery`、`EventRuleState` 四张 SQLite 持久表、零依赖单调 ULID 生成器、`domain` 隔离 + 分层主题通配符 + JSON 条件求值器、`EventBusService`（幂等键防重、冷却防抖、连击计数与 Pull/ACK/NACK/Replay 事务）、`EventDeliveryWorker`（即时唤醒、5s 退避重试/死信/租约回收、`orderedBySubject` 同主体串行保序与 TTL 清理）、`A2aDispatcher`（`hopCount >= 3` 防环熔断）、`WebhookDispatcher`（超时 + HMAC-SHA256 签名）及 `EventProbesService` 内置系统探针（Client 上下线与心跳 CPU/内存阈值检测及正常值连击归零）；
  - `AppGateway` 绑定 `/app` 命名空间 `eventbus:event` 实时广播；`EventBusController` 暴露 `/api/event-bus/*`（复用全局 `AuthGuard` / CLI Key）；`builtin://vcpdeck` 新增 `emit_event`、`pull_events`、`ack_event`、`nack_event`、`list_events` 五个内置 MCP 工具（内置总数 `78` → `83`）；
  - `@vcpdeck/sdk`（[`event-bus.ts`](packages/sdk/src/event-bus.ts)）与 `@vcpdeck/cli`（[`event-bus-command.ts`](packages/cli/src/event-bus-command.ts)）新增 `client.eventBus` 与 `vcpdeck event emit/list/get/sub/deliveries/pull/ack/nack/replay`；
  - `@vcpdeck/frontend`（[`event-bus-page.tsx`](packages/frontend/src/pages/event-bus-page.tsx)）新增「事件总线」一级导航与 `/event-bus` 控制台（按业务区筛选的实时事件流、快速发布事件、订阅规则 CRUD/启停、投递明细与死信一键重放），并补齐服务端、CLI 与前端单元测试。

## [0.38.0] - 2026-12-09

### Added

- **Gemini Web 三段 Hook 浏览器扩展 `@vcpdeck/browser-bridge`（[ADR-0079](docs/adr/0079-browser-hook-extension-for-gemini-web.md)）**：
  - 新增 [`packages/browser-bridge`](packages/browser-bridge/package.json)（Chrome MV3 + TypeScript + esbuild，见 [`browser-hook-extension.md`](docs/design/browser-hook-extension.md)），构建产出可直接「加载已解压」的 `dist/unpacked` 与分发用 `dist/vcpdeck-browser-bridge.zip`，**不纳入 universal Release 构件**；
  - Stage 1/2 [`PreSendController`](packages/browser-bridge/src/content/pre-send.ts)：拦截发送点击 / Enter（`Shift+Enter` 与 IME `isComposing` / `keyCode229` 一律放行），防双发，3.5 秒（首轮 4.5 秒）Fail-Open 看门狗，注入失败回退原草稿，`Esc` 或胶囊按钮可中止本次注入；
  - 上下文以 `[VCP_BRIDGE_CTX_START]…[/VCP_BRIDGE_CTX_END]` 定界块注入，[`ContextFoldRenderer`](packages/browser-bridge/src/content/context-folder.ts) 折叠为单行徽章（`data-vcp-folded` 幂等），[`FloatingPill`](packages/browser-bridge/src/content/floating-pill.ts) 以 Shadow DOM 胶囊展示灰 / 绿 / 黄 / 红与脉冲状态；
  - Stage 4 [`TurnEndObserver`](packages/browser-bridge/src/content/turn-end.ts)：历史页基线锁防重放、1200ms 稳定防抖跨越原生 MCP 工具多步停顿、剥离定界块防回声、脱水回写 OneRing 并推进 `lastSeenOneRingId`；
  - `/app → /app/<convId>` 会话迁移（250ms 轮询 + 15 秒窗口）同步绑定与水位，会话记录 200 条 LRU；
  - Service Worker 独占静态 Bearer，content script 不接触令牌；Popup 校验 Server Origin 并按域申请 `optional_host_permissions`。

### Changed

- **提取跨宿主 Hook 纯内核 [`packages/shared/src/vcp-hook-core.ts`](packages/shared/src/vcp-hook-core.ts)**：
  - 零 `node:` 依赖，同一份实现可运行于 Chrome MV3 Service Worker 与 Node；
  - 提供 `fnv1aHex`、`clampText`、`isTrivialShortInput`、`summarizeForOneRing`、5 轮滑窗去重、`computeNextOneRingWatermark` / `formatOneRingDelta` 水位式增量推送；
  - [`@vcpdeck/agy-plugin`](packages/agy-plugin/package.json) 的 [`context-builder`](packages/agy-plugin/src/core/context-builder.ts) / [`transcript-parser`](packages/agy-plugin/src/core/transcript-parser.ts) / [`pre-invocation-hook`](packages/agy-plugin/src/hooks/pre-invocation-hook.ts) 改为委托该内核，导出签名不变，单测零回归。

### Fixed

- **放行 MCP OAuth2 令牌调用 VCP Bridge 业务工具**：
  - 移除 [`VcpBridgeService`](packages/server/src/vcp-bridge/vcp-bridge.service.ts) 六个业务方法（`listAgents` / `getAgent` / `searchMemory` / `writeDiary` / `readOneRing` / `recordOneRing`）上的 `assertNotOAuthRestricted`，使 Gemini 自定义应用经 `/api/mcp/:profile` 使用 OAuth2 令牌调用 `vcp_*` 与静态 Bearer 同权；
  - `getConfig` 读取限制与全部管理/配置接口的 `requireAdmin` 门禁保持不变；[`McpCatalogService.invokeResolvedTool`](packages/server/src/mcp/mcp-catalog.service.ts) 补 `oauthProfileSlug` 透传。
## [0.37.1] - 2026-12-08

### Fixed

- **修复 `linux-x64-musl`（iStoreOS 等节点）升级后启动崩溃回退**：
  - `@vcpdeck/client` [`ProjectForgeHost`](packages/client/src/projectforge/projectforge-host.ts) 在 `@vcpdeck/projectforge-runtime` 缺失或无对应平台原生二进制时改为优雅降级（`probe()` 上报 `available: false` / `BINARY_NOT_FOUND`），不再在启动阶段中断整个 Client 进程；
  - 打包脚本 [`stageUniversalClient`](scripts/build/pack-release.ts) 为 `linux-x64-musl` 补齐纯 JS 版 `@vcpdeck/projectforge-runtime` 壳且跳过不兼容的 glibc 原生二进制，并补充单元测试。

## [0.37.0] - 2026-12-08

### Added

- **全链路本机操作端感知与零密钥身份指针（[ADR-0078](docs/adr/0078-local-client-awareness.md)）**：
  - `@vcpdeck/shared`（[`local-client.ts`](packages/shared/src/local-client.ts)、[`machine-register.ts`](packages/shared/src/machine-register.ts)）新增公开只读指针解析、`machineFingerprint` 校验及 `matchLocalClient` 严格优先级匹配（显式覆盖 → 环境 `selfClientId` → 系统/用户 `public-client.json` → `client-id` → 指纹 → 唯一主机名，多命中 fail closed）；
  - `@vcpdeck/client`（[`local-identity.ts`](packages/client/src/local-identity.ts)）与 Windows/Linux 安装卸载脚本采集确定性 `machineFingerprint` 并同步零密钥 `public-client.json`，不放宽含 PSK 的 `client.env`/`launcher.env` 权限；`@vcpdeck/server`（[`client.service.ts`](packages/server/src/client/client.service.ts)）持久化并投影 `machineFingerprint`；
  - `@vcpdeck/sdk`、`@vcpdeck/cli`（[`self-client.ts`](packages/cli/src/self-client.ts)、[`self-command.ts`](packages/cli/src/self-command.ts)）新增 `vcpdeck self [bind|unbind]`、按环境隔离的 `selfClientId` 与全命令 `self`/`@local` 别名；
  - `mcp stdio` 与 Server 内置 MCP 网关（[`mcp-protocol.controller.ts`](packages/server/src/mcp/mcp-protocol.controller.ts)、[`mcp-builtin-provider.ts`](packages/server/src/mcp/mcp-builtin-provider.ts)）支持首次调用惰性解析并透传 `X-VCPDeck-Client-Id`，`builtin://vcpdeck` 新增只读 `self_client` 工具（内置工具数 `77` → `78`）与 `self`/`@local` 参数代指；
  - `@vcpdeck/agy-plugin` 在 `SessionStart` 注入 `[VCP_LOCAL_CLIENT: ...]`，侧栏 `VCP Agents (Deck)` 面板支持查看与绑定/解绑当前本机；Web 前端（[`machines-page.tsx`](packages/frontend/src/pages/machines-page.tsx)、[`console-shell.tsx`](packages/frontend/src/app/console-shell.tsx)）支持浏览器级 `设为本机` 置顶排序、顶栏本机徽章与 `?self=` 深链同步；更新 [`cli.md`](docs/design/cli.md)、[`vcp-toolbox-bridge.md`](docs/design/vcp-toolbox-bridge.md) 与 [`architecture.md`](docs/architecture.md)。

- **新增 Antigravity 原生插件 `@vcpdeck/agy-plugin`（`vcpdeck-studio`，[`packages/agy-plugin`](packages/agy-plugin/package.json)）**：
  - 复用 `vcpdeck` CLI 默认环境与 Bearer/Env 凭据配置（[`env-client.ts`](packages/agy-plugin/src/core/env-client.ts)），无需重复配置 VCPToolBox 上游密钥；
  - 新增 Stdio MCP Server 与 MCP App 侧栏面板 `VCP Agents (Deck)`（[`server.ts`](packages/agy-plugin/src/mcp/server.ts)、[`app.ts`](packages/agy-plugin/ui/src/app.ts)），提供 `vcp_open_agents_panel`、`vcp_agents`、`vcp_memory_search`、`vcp_diary_write`、`vcp_onering_read`、`vcp_onering_sync`、`vcp_topics` 与 UI 只读/切换/话题整理/脱敏调用实况面板；
  - 新增 `SessionStart`、`PreInvocation`、`Stop` 三个非阻塞生命周期 Hook（`packages/agy-plugin/src/hooks/`），实现 SWR 角色人设注入、多窗口严格会话归属隔离、5 轮滑窗 `skipKeys` 记忆去重与 `metaFormula` 注入、OneRing 水位增量读取与防回声脱水回写，以及左栏 `[Agent名]` 前缀同步；
  - 支持 `pnpm --filter @vcpdeck/agy-plugin build`（`esbuild` 独立打包至 `dist/bundle/`）、`install:local` 本地安装与 [`inject-version.cjs`](scripts/build/inject-version.cjs) 版本同步；更新 [`vcp-toolbox-bridge.md`](docs/design/vcp-toolbox-bridge.md) 接入参考说明。

### Fixed

- **V工程面板点击刷新同步**：修复 V工程全局与机器工作台面板点击刷新后未同步右侧工程详情的缺陷。

## [0.36.4] - 2026-12-08

### Added

- **对齐 `vcp-agent-studio` 外部宿主 Hook 链路能力与专题接入文档**：
  - `VcpMemorySearchInput` / `VcpBridgeService.searchMemory` / MCP `vcp_memory_search`（[`vcp-bridge.ts`](packages/shared/src/vcp-bridge.ts)、[`vcp-bridge.service.ts`](packages/server/src/vcp-bridge/vcp-bridge.service.ts)、[`mcp-vcp-bridge-ops.ts`](packages/server/src/mcp/mcp-vcp-bridge-ops.ts)）新增可选多轮上下文数组 `conversation`（最多 12 条、`user`/`assistant`/`system`、单条 ≤ 4,000 字）并透传上游 `/v1/memory/search`；
  - `GET /api/vcp-bridge/onering/:agentName`、MCP `vcp_onering_read`、`@vcpdeck/sdk` 与 CLI `vcp onering read` 支持 `sinceId` 增量水位过滤、`excludeSource` 去自回声过滤，并在响应中返回全量最高 `latestMessageId`；`recordOneRing` 返回 `inserted` 行 ID 数组；
  - CLI [`vcp-bridge-command.ts`](packages/cli/src/vcp-bridge-command.ts) 补齐 `memory` 的 `--core-tags` / `--meta-thinking` / `--meta-pool` / `--meta-group`、`agents create|update` 的 `--meta-*` / `--onering-limit` 与 `onering sync` 的 `--max-records`；
  - 新增设计专题与外部 Agent 接入指南 [`docs/design/vcp-toolbox-bridge.md`](docs/design/vcp-toolbox-bridge.md)，并更新 [`docs/design/README.md`](docs/design/README.md) 与 [`docs/index.md`](docs/index.md)。

## [0.36.3] - 2026-12-08

### Added

- **元思考 V3 星池（`metaThinking` / `metaFormula`）与核心幽灵锚（`coreTags`）Web/A2A 全链路补齐**：
  - 设置弹窗（[`vcp-bridge-settings-panel.tsx`](packages/frontend/src/pages/vcp-bridge-settings-panel.tsx)）开放 `coreTags`、`metaThinkingEnabled`、`metaThinkingPool`、`metaThinkingGroup` 与 `oneRingReadLimit` 配置并在角色卡片直观展示；
  - 记忆检索页面（[`vcp-memory-page.tsx`](packages/frontend/src/pages/vcp-memory-page.tsx)）增加单次检索 `元思考 V3` 开关，并单独高亮渲染上游返回的 `metaFormula` 推理链公式；
  - `VcpBridgeService.buildA2aStartupContext`（[`vcp-bridge.service.ts`](packages/server/src/vcp-bridge/vcp-bridge.service.ts)）在 A2A 启动召回中显式提取并注入 `metaFormula` 推理链区块。

## [0.36.2] - 2026-12-08

### Changed

- **VCP Agent 绑定日记本改为多选勾选界面（对齐 `vcp-agent-studio`）**：
  - [`vcp-bridge-settings-panel.tsx`](packages/frontend/src/pages/vcp-bridge-settings-panel.tsx) 将逗号输入改为「扫描受控节点 `dailynote` 目录 + 关键字过滤 + 复选框网格 + 手动追加自定义日记本」，并同步展示目标目录下可选的 `Agent/*.txt` 人设快捷点选标签。

## [0.36.1] - 2026-12-08

### Added

- **VCP Agent 角色人设提示词托管与导入（对齐 `vcp-agent-studio` 单向模式）**：
  - `VcpAgentBinding` 新增可空 `personaText` 字段（[@vcpdeck/shared](packages/shared/src/vcp-bridge.ts)、Prisma schema），并在 `@vcpdeck/shared` 提供 `cleanVcpPersonaText` 清洗 VCPChat 专属占位区与标签；
  - Web 设置页「VCP 桥接」（[`vcp-bridge-settings-panel.tsx`](packages/frontend/src/pages/vcp-bridge-settings-panel.tsx)）与「记忆与流水」（[`vcp-memory-page.tsx`](packages/frontend/src/pages/vcp-memory-page.tsx)）支持人设编辑、本地文件导入、从在线受控节点（`file.read`）单向读取导入、一键清洗与查看，均不回写 VCPToolBox 源文件；
  - `VcpBridgeService.buildA2aStartupContext` 在目标 Agent 配置了 `personaText` 时自动前置注入 `<vcp_persona>`；`builtin://vcpdeck` 新增只读 `vcp_agents`（内建工具总数 `76` → `77`），CLI 新增 `vcpdeck vcp agents get|update` 及 `--persona*` 选项。

## [0.36.0] - 2026-12-07

### Added

- **Web 驾驶台 Phase 3：分布式 V工程施工台与 VCP 大脑界面**：
  - 一级导航新增「V工程」（`/projectforge`，[`projectforge-page.tsx`](packages/frontend/src/pages/projectforge-page.tsx)）与「记忆与流水」（`/vcp-memory`，[`vcp-memory-page.tsx`](packages/frontend/src/pages/vcp-memory-page.tsx)），展示跨机工程投影（含离线节点只读摘要）、控制面审计、OneRing 跨端流水、RiverMemo 语义检索及 DailyNote 快捷记录。
  - 机器工作台新增「V工程」Tab（`/machines/:clientId/projectforge`，[`machine-projectforge-panel.tsx`](packages/frontend/src/pages/machine-projectforge-panel.tsx)）：集成工作区白名单治理、新建工程、Todo 看板推进、开发脉络 Timeline、历史检索（`SearchHistory`）、Unified Diff 视图与预演/执行回退（`Rollback`）以及验收报告提交（`SubmitReport`）。
  - 设置二级导航新增「VCP 桥接」（`/settings/vcp-bridge`，[`vcp-bridge-settings-panel.tsx`](packages/frontend/src/pages/vcp-bridge-settings-panel.tsx)，仅 `admin`）：支持加密凭据配置、出站代理绑定、一键探活及 VCP Agent 角色同步策略管理。
- **VCPToolBox 记忆（RiverMemo / DailyNote）与 OneRing 跨端流水桥接 Phase 2（[ADR-0077](docs/adr/0077-vcp-memory-and-onering-bridge.md)）**：
  - `@vcpdeck/shared` 新增 [`packages/shared/src/vcp-bridge.ts`](packages/shared/src/vcp-bridge.ts) 契约、URL 安全校验（HTTPS/回环 HTTP 默认放行，`allowPrivateHttp` 显式开启且拦截保留元数据地址）与全套参数严格解析器。
  - `@vcpdeck/server` 新增 `VcpBridgeConnection`、`VcpAgentBinding` 表及 `VcpBridgeModule`：独立受管根密钥（`data/vcp-bridge/root.key`）AES-256-GCM 加密托管 `memoryToken`/`humanToolToken`（永不回显明文），对接 VCPToolBox `/v1/memory/search`（含 403 `metaThinking` 自动降级与 30s 失败冷却熔断）与 `/v1/human/tool`（`DailyNote` `create`/`update`、`OneRingBridge` `list`/`read`/`record`）。
  - 完成多模块联动：在 `builtin://vcpdeck` 新增 4 个内建 MCP 工具（`vcp_memory_search` / `vcp_diary_write` / `vcp_onering_read` / `vcp_onering_sync`，内建工具总数 `72` → `76`）；ProjectForge `SubmitReport` 成功后按 Agent 策略异步非阻塞回写 OneRing（`frontendSource="VCPDeck"`）；A2A `SendMessage` 创建新任务前支持按开关自动召回 OneRing 近期流水与 Top-K 记忆片段。
  - 配套 `@vcpdeck/sdk` `sdk.vcpBridge` 与 CLI `vcpdeck vcp config|probe|agents|memory|diary|onering`。
- **分布式 ProjectForge（V 工程）控制面与多机托管 Phase 1（[ADR-0076](docs/adr/0076-distributed-projectforge-control-plane.md)）**：
  - 新增 [`packages/projectforge-runtime`](packages/projectforge-runtime/package.json)（内置 Rust 索引器源码 [`native/Cargo.toml`](packages/projectforge-runtime/native/Cargo.toml)、`win32-x64/projectforge_indexer.exe` 及跨平台构建脚本 `pnpm build:pf-indexer`），剥离 Electron/VCPChat 耦合并在无 `eslint`/`stylelint` 环境内置 `node --check` 零依赖 JS/ESM 语法审查降级。
  - `@vcpdeck/shared` 新增 `pf:request`、`pf:response`、`pf:projects-sync` 事件、`projectforge` 能力探测契约与全部命令严格解析器；Client 接入集群零本地手工配置开箱托管独立 `~/.vcpdeck/projectforge/projectforge.db` 与 `~/.vcpdeck/projectforge/workspaces.json`，并在自更新/停机前自动释放原生进程锁。
  - `@vcpdeck/server` 新增 `ProjectForgeModule`（`ProjectForgeBroker` 专线转发 + 强制注入登录者 `actorName` + 轻量跨机工程投影表 `ProjectForgeProjectIndex` 以 `(clientId, projectId)` 复合定位实现毫秒级聚合与离线只读可见 + `ProjectForgeAudit` 最小审计），暴露 `/api/projectforge/*` 与 `/api/clients/:clientId/projectforge/*` REST 接口，并在 `builtin://vcpdeck` 新增 7 个内建 MCP 工具（`pf_clients` / `pf_workspaces` / `pf_projects` / `pf_inspect` / `pf_edit` / `pf_history` / `pf_run`，内建工具总数 `65` → `72`）。
  - 配套 `@vcpdeck/sdk` `sdk.projectforge`、CLI `vcpdeck pf clients|workspaces|projects|audits|invoke` 与 Release 构建链路分发。

## [0.35.0] - 2026-12-06

### Added

- **受管出站代理池与外部程序复用能力（[ADR-0074](docs/adr/0074-managed-outbound-proxies.md)）**：
  - 新增数据库模型 `OutboundProxy` 与共享契约（[`packages/shared/src/proxy.ts`](packages/shared/src/proxy.ts)），支持 `http`、`https`、`socks5`（按 `socks5h` 强制代理侧远端 DNS 解析 `ATYP=0x03`），零新增运行时依赖；代理密码使用独立根密钥 `<VCPDECK_APP_DIR|cwd>/data/proxy/root.key`（`VCPDECK_PROXY_KEY_FILE` 只读覆盖）AES-256-GCM 加密存储且默认脱敏。
  - 新增 `/api/proxies/*`（CRUD、连通性测试、引用计数删除保护 `PROXY_IN_USE`）与 `POST /api/proxies/:idOrSlug/resolve`（`Cache-Control: no-store`，仅放行有效 `web`/`cli` 操作者、拒绝 `mcp-oauth` 令牌），配套 `@vcpdeck/sdk` `sdk.proxies`、CLI `vcpdeck proxies list|get|add|update|delete|test|url|env` 及控制台 `/settings/proxies` 管理面板。
- **全量 MCP 上游可选绑定出站代理（M2）**：
  - `McpUpstream` 新增可选 `proxyId`（`onDelete: Restrict`）：远程 `streamable-http`/`sse` 上游通过 `createProxyFetch` 建立 CONNECT/SOCKS5 隧道，`stdio` 子进程按需注入 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` 并脱敏报错日志；受管代理更新或停用自动触发 `invalidateByProxyId` 清理连接池缓存；`builtin://vcpdeck` 新增只读 `list_outbound_proxies`（内建工具总数 `64` → `65`）并在 `upsert_mcp_upstream` 支持 `proxyId`；CLI `mcp upstreams add/update` 新增 `--proxy`，驾驶台「上游服务」支持选择出站代理。
- **MCP 网关标准 OAuth 2.1 / DCR 认证服务器与可选 Google OAuth2 登录（[ADR-0075](docs/adr/0075-mcp-oauth2-dcr-and-google-login.md)）**：
  - 与原有 Web Cookie（`vcpdeck_session`）与静态 `vcp_...` Bearer Token 完全双轨并行、零破坏性变更；`AuthGuard` 仅在 OAuth 开启且未认证请求 `/api/mcp/:profile` 时附加 RFC 9728 `WWW-Authenticate`，签发的 `vcp_oa_...` 严格绑定单个 `profileSlug`。
  - 实现 `/.well-known/oauth-protected-resource`、`/.well-known/oauth-authorization-server`（已绕过静态资源 SPA fallback）、RFC 7591 DCR `/api/mcp/oauth/register`、PKCE `S256` `/authorize` 与 `/token`（含 Refresh Token 轮换与 RFC 7009 `/revoke`）、独立授权同意页 `/oauth/authorize`，以及「MCP 网关 → OAuth 认证」管理后台（支持启停、客户端/令牌吊销、可选 Google OAuth2 登录 + `googleProxyId` 代理绑定 + `node:crypto` 本地 JWKS RSA-SHA256 验签与邮箱白名单映射）。

## [0.34.0] - 2026-12-06

### Added

- **MCP 网关支持 Server 本机 `stdio` 子进程上游（[ADR-0073](docs/adr/0073-mcp-server-local-stdio-upstreams.md)）**：
  - `@vcpdeck/shared` 新增 `"stdio"` 传输、`command`/`args`/`cwd`/`publicEnv`/`secretEnv` 严格校验，以及标准 `mcpServers` JSON 解析器 `parseMcpServersJson`（默认将 `env` 归为加密凭据）。
  - `@vcpdeck/server` 新增 `StdioUpstreamClient` 与跨平台启动/清理原语（`mcp-stdio-launcher.ts`）：按需懒启动子进程、5 分钟空闲回收与 `inFlight` 在途保护、Windows `.cmd`/`.bat` 安全包装（不用 `shell: true`）、POSIX/Win32 进程树清理、白名单环境变量隔离（屏蔽 `VCPDECK_*`/`DATABASE_URL`）、`stdout` 非 JSON 杂音容错与 `stderr` 密钥脱敏；仅 `admin` 可配置 `stdio` 上游，并受 `VCPDECK_MCP_STDIO_ENABLED` 总开关控制。
  - `@vcpdeck/cli` 新增 `vcpdeck mcp upstreams add/update` 的 `--command`、`--arg`、`--cwd`、`--public-env`、`--secret-env-file`、`--secret-env-stdin` 及 `--from-mcp-json` 一键导入；驾驶台「MCP 网关 → 上游服务」新增 `本地子进程（Stdio）` 表单与「粘贴 `mcpServers` JSON 一键导入」面板。
- **内建 MCP 网关自助配置工具（`builtin://vcpdeck` `58` → `64` 工具）**：
  - 新增 `list_mcp_upstreams`、`import_mcp_servers`、`upsert_mcp_upstream`、`sync_mcp_upstream`、`delete_mcp_upstream`、`bind_mcp_profile`，通过 `McpModule.onModuleInit` 注入 `McpAdminService` 避免循环依赖；管理员 Agent 可直接通过 MCP 工具完成标准 `mcpServers` JSON 导入、加密入库、同步目录并默认绑定 `default` Profile，在 `lazy-meta` 下无需重启客户端即可于下一跳检索并调用新工具；同步更新 `skills/vcpdeck/SKILL.md`。

## [0.33.0] - 2026-12-06

### Changed

- **MCP 上游与网关包 `slug` 支持单下划线 `_`**：放宽 [`packages/shared/src/mcp.ts`](packages/shared/src/mcp.ts) 中的 MCP `slug` 校验规则（允许小写字母开头及小写字母、数字、单下划线 `_`、短横线 `-`，最长 32 位；禁止保留冲突的连续双下划线 `__`），支持如 `nocturne_memory` 作为 MCP 上游工具前缀与 Profile 路由标识。

## [0.32.0] - 2026-12-06

### Added

- **访问 Token 服务端加密托管与按需查看复制（[ADR-0072](docs/adr/0072-encrypted-token-custody-for-reveal.md)）**：
  - `Credential` 新增可空 `encryptedToken` 列（expand-only 迁移）；新建 Token 使用版本目录外独立根密钥 `<VCPDECK_APP_DIR|cwd>/data/auth/token-secret.key`（支持 `VCPDECK_AUTH_TOKEN_KEY_FILE` 只读覆盖）做 AES-256-GCM 加密保存，SQLite 不落明文，历史仅哈希记录不受影响且安全标示为不可查看。
  - 列表 `GET /api/auth/tokens` 返回 `canReveal` 标记（已撤销 Token 保留密文，仍允许核对查看）；新增显式查看端点 `POST /api/auth/tokens/:id/reveal`（仅限本人 Web Cookie 会话调用，拒绝 Bearer Token 以防单凭据泄露扩大半径）。
  - 控制台 `/settings/tokens` 新增创建弹窗「复制 Token」按钮，以及列表中「查看 / 隐藏 / 复制 Token」操作，对历史仅哈希记录给出明确不可查看提示。

## [0.31.0] - 2026-12-06

### Added

- **仅凭 CLI Key 跨工作环境打包与自更新（[ADR-0071](docs/adr/0071-server-managed-release-signing-and-build-assets.md)）**：
  - Server 数据根 `<VCPDECK_APP_DIR|cwd>/data/release/` 新增托管 Ed25519 发布签名私钥（`signing.key`，支持 `VCPDECK_RELEASE_SIGNING_KEY_FILE` 只读覆盖，严格校验符号链接与权限，绝不外泄）、受锁 `musl-pty` 缓存与最近 5 版 sidecar 基线清单；同步将 Express JSON 请求体上限放宽至 2 MiB。
  - 新增受全局 `AuthGuard` 保护的控制面端点：`GET /api/releases/signing/status`、`POST /api/releases/signing/manifest`、`GET|PUT /api/releases/build-assets/baselines*`、`GET /api/releases/build-assets/musl-pty/{meta,binary}` 与 `PUT /api/releases/build-assets/musl-pty`；SDK 补齐对应方法（含二进制下载 `requestBinary`）。
  - CLI 新增 `vcpdeck release signing-status` 与 `vcpdeck release seed-musl-pty [<dir>]`，并在 `release upload` 完成后自动将本地 sidecar 基线同步至 Server（兼容旧 Server 温和跳过）。
  - 打包管线（`pnpm release --version=x.y.z [--env=<name>] [--offline]`）支持在未设本地 `VCPDECK_RELEASE_PRIVATE_KEY_*` 时自动通过 CLI 环境凭据走远程清单签名，并按需自动同步本地 `~/.vcpdeck/musl-pty`（含完整锁与 SHA-256 校验）与最近 3 版历史基线；新增 `pnpm release:ship` 预检并编排一键自更新（拦截运行中僵尸 Job 与未就绪签名状态）。

## [0.30.0] - 2026-12-05

### Added

- **离线 Client 退役、批量清理与零关联物理清除（[ADR-0070](docs/adr/0070-offline-client-retirement-and-cleanup.md)）**：
  - `Client` 新增可空 `retiredAt`/`retiredName`/`retiredByName`/`retireReason` 列与 `@@index([retiredAt, online])`（expand-only 迁移，升级零破坏）；退役瞬间以 `name = null` 释放全局唯一别名（SQLite UNIQUE 允许多个 NULL），`retiredName` 保留退役前别名快照。
  - REST/SDK：`GET /api/clients?status=online|offline|all|retired`（缺省 `online` 保持历史行为）、`GET /api/clients/:clientId/retire-preview`、`POST .../retire | restore`、`DELETE /api/clients/:clientId`、`POST /api/clients/prune/preview | prune/run`；稳定错误码 `CLIENT_ONLINE` / `CLIENT_ALREADY_RETIRED` / `CLIENT_NOT_RETIRED` / `CLIENT_HAS_ACTIVE_RESOURCES` / `CLIENT_PURGE_BLOCKED` / `CLIENT_PRUNE_BUSY`。
  - Server：单机退役为单事务 CAS（仅 `online=false && retiredAt=null`），可选 `cleanupResources=true` 时同事务清理 FRP 映射、Git SSH 目标、Tailnet 在途操作并结算保留凭据、禁用 AgentPlacement、归档 Feature（`retired`）、悬挂 Job 收敛 `error/CLIENT_RETIRED` 与非终态终端会话 `interrupted`；历史审计表一律保留，Job / Feature / Release 显示名回退 `name → retiredName → hostname`，退役成功后回收 Git SSH 进程内租约防幽灵下发。
  - 已退役机携合法 PSK 重新注册自动复活（复用或重取唯一别名）；批量 Prune 双段式（preview 锁定候选 + run 单进程互斥、逐机 retired/skipped/failed 明细）；物理 Purge 仅在 11 张历史引用表全 0 时允许，否则 409 附阻塞明细。
  - 驾驶台：机器页新增在线/离线/已退役视图、单机退役预检确认弹窗与批量清理弹窗；发版页 Launcher 盘点离线行快捷清理；已退役档案卡提供恢复与双击确认的物理清除。
  - CLI：`vcpdeck clients list --all|--offline|--retired`、`clients retire [--dry-run] [--cleanup-resources] [--reason=…] [--yes]`、`clients restore`、`clients prune --offline-days=<1-3650>`、`clients purge [--yes]`；Bash/PowerShell 补全同步。
  - MCP：`list_machines` 新增 `includeRetired`；新增 `preview_retire_machine`（read）与 `retire_machine` / `restore_machine` / `prune_offline_machines`（默认 dryRun）/ `purge_retired_machine`（write）。

## [0.29.0] - 2026-12-02

### Added

- **内建 MCP Provider（`builtin://vcpdeck`）扩展至全量控制面（`13` → `53` 工具）**：
  - 按需拆分 [mcp-builtin-types.ts](packages/server/src/mcp/mcp-builtin-types.ts)、[mcp-builtin-ops.ts](packages/server/src/mcp/mcp-builtin-ops.ts) 并打通 `McpModule` 对各领域模块装配；在既有 13 项工具基础上补齐离线/全量 Launcher 盘点（`list_client_launchers` 及 `list_machines` 的 `launcherVersion`/`launcherFeatures` 字段）、`list_jobs`/`get_job_output`、大文件分段与公开分享（`stat_file`/`read_file_range`/`make_directory`/`delete_file`/`move_file`/`share_file`/`list_shares`/`revoke_share`）、FRP 实例（脱敏剥离 `authToken`/`dashboardUser`/`dashboardPassword`）与映射增删、Storage 状态、Features 注册/更新/验证上报、A2A Agents & Tasks 全生命周期、Tailnet（状态/探测/装配/凭据列表，不含明文私钥导入）、Terminal 非交互生命周期、Release 查询/重试及 MCP Profile/审计只读观测。
  - 在默认 `lazy-meta` 模式下网关列表仍只暴露 4 个元工具，常驻上下文 Token 零膨胀；Server 启动时自动同步刷新 `McpToolCache`。
- **`VCPDeckBridge` VCP 插件重构为懒加载 MCP 网关入口（`packages/vcp-plugin`）**：
  - [plugin-manifest.json](plugins/vcpdeck/plugin-manifest.json) 收敛为 4 个元命令（`McpListCatalog`、`McpSearchTools`、`McpDescribeTools`、`McpCallTool`），支持扁平字符串参数（逗号分隔/JSON 数组或对象字符串）与 `MCP_PROFILE` 默认 Profile 覆盖，使不原生支持 MCP 的 VCPToolBox 能以极小上下文调用 VCPDeck 全量控制面与网关挂载的全部外部 MCP 上游；`dispatcher.ts` 同时保留对全部 25 个历史直连命令的向后兼容路由。同步重建并更新 [VCPDeckBridge.zip](dist/VCPDeckBridge.zip) 与 [plugins.json](plugins.json)。
- **补齐 `@vcpdeck/cli` 与 `SKILL.md` 最新控制面命令**：
  - 新增 `vcpdeck clients launchers [--offline] [--attention] [--json]`（离线与待关注节点 Launcher 盘点）、`vcpdeck files read-range [--offset=<n>] [--length=<n>] [--from-end]`、`vcpdeck release list` 与 `vcpdeck release status <version> --json`；增强 `vcpdeck mcp audit` 分页汇总、空列表提示与 `upstream`/`actor`/`error` 列展示；同步补齐主帮助与 Bash/PowerShell 补全树、`skills/vcpdeck/SKILL.md`、`skills/vcpdeck/vcpdeck.cjs` 与 `docs/design/cli.md`。

### Fixed

- **Linux 安装器跳过非目录占位 `home` 并容忍 `ENOTDIR`**：`scripts/install-client-linux.cjs` 的 `findLegacyClientTraces` 与 `createRealAdapter.readFile` 对 `/dev/null`、`/bin/false` 等非目录账号 `home` 跳过或按空处理，避免触发 `ENOTDIR`。

## [0.28.0] - 2026-12-02

### Added

- **发版作用域 `scope: all | server-only`（[ADR-0069](docs/adr/0069-release-scope-server-only.md)）**：
  - `Release` / `ReleaseUploadSession` 新增 `scope` 字段（默认 `all`）；纯 Frontend/Server 发版可通过 `vcpdeck release upload --scope=server-only` 显式声明仅更新 Server：Server 探活版本一致后直接进入 `done` 并跳过全量 Client 推送，拒绝 `retryClient`，且 `isCatchUpTarget` 排除 `server-only` 使离线补更与 `OUTDATED` 保持锚定在最近一次 `all` 版本。
  - CLI 对不支持 `--scope=server-only` 的旧 Server fail closed 拒绝（不静默降级为全量）；`pack-release` 在未检测到 Client/Launcher/Shared 变更时提示可选 `--scope=server-only`；驾驶台发版列表与详情抽屉同步展示「仅 Server」标识与跳过说明。
- **节点 Launcher 版本上报与离线持久化追踪**：
  - Launcher 启动子进程时新增注入 `VCPDECK_LAUNCHER_VERSION`，同时 `GET /capabilities` 返回 `{ version, features }`；Client 注册时严格校验并上报 `launcherVersion`，Server 通过 `Client.capabilityDetails` JSON 持久化保留（零数据库迁移，节点离线后仍保留最后上报版本）。
  - `GET /api/client-installer/config` 新增 `serverLauncherVersion` 与全量节点 `launchers` 清单（含离线机器）；驾驶台「发版」页新增「节点 Launcher 版本（含离线）」盘点卡（支持全部 / 仅离线 / 待关注筛选），CLI `vcpdeck clients list` 新增 `LAUNCHER` 列。

### Fixed

- **修复 Launcher 准备与下载链路 3 项稳定性/排障缺陷**：
  - 拆分 `prepare` 阶段稳定错误码（新增 `DOWNLOAD_FAILED`、`SHA256_MISMATCH`、`EXTRACT_FAILED`），不再把下载/校验/解压/依赖失败一概掩码成 `ASSEMBLE_FAILED`；同时新增 `<appDir>/launcher.log` 1 MiB 滚动日志，补齐 Windows 计划任务无持久化标准输出的排障盲区。
  - 修复 `shouldAcceptDelta` 仅以 `<appDir>/runtime` 存在即禁用增量的误判（Windows 安装器也会创建 `runtime/node`），改为仅对 Linux musl 运行时禁用 delta，让 Windows 节点正常使用约 3 MB 增量包。
  - 将 `downloadWithRetry` 的响应体 `pipeline` 传流纳入最多 3 次重试范围（传输流中断或 HTTP `429/500/502/503/504` 自动清理残片并重试；本地磁盘错误仍不重试），并将单次尝试超时收敛至 5 分钟。

## [0.27.2] - 2026-12-02

### Added

- **MCP 网关调用审计分页与条件筛选（Frontend）**：`AuditSection` 对接服务端 `/api/mcp-admin/audit-logs` 分页与筛选参数，支持每页条数切换（`20` / `50` / `100`）、首页/上一页/下一页/末页翻页、总页数与总条数展示，以及按 Profile slug、上游 slug 与调用状态（`ok` / `error` / `denied`）筛选和失败错误码回显。

## [0.27.1] - 2026-12-02

### Added

- **补齐 `vcpdeck mcp` CLI 全套管理与调用命令（SDK/CLI/Skill）**：
  - `@vcpdeck/sdk` 新增 `client.mcp.rpc` / `client.mcp.callRpc`，直接对接 `/api/mcp/:profile`。
  - `@vcpdeck/cli` 新增网关消费命令 `mcp catalog | search | describe | call`、上游管理命令 `mcp upstreams add | update | delete | tools`（敏感 Headers 仅经 `--secret-headers-file` 或非 TTY `--secret-headers-stdin` 传入）、网关包管理命令 `mcp profiles create | update | delete | preview`（支持 `--bind=upstream[:allow][:deny]` 与 `--bindings-file`）及审计查询 `mcp audit`；同步更新 `helpText`、Shell 补全、`skills/vcpdeck/SKILL.md` 与单文件 `skills/vcpdeck/vcpdeck.cjs`。

## [0.27.0] - 2026-12-01

### Added

- **MCP Server 与懒加载 MCP Gateway（[ADR-0068](docs/adr/0068-mcp-server-and-lazy-gateway.md)）**：
  - **对外 MCP 协议面与懒加载**：Server 新增 `McpModule` 与 `/api/mcp/:profile`（Streamable HTTP），复用「设置 → Token」的现有 Bearer Token 认证；默认 `lazy-meta` 模式仅暴露 4 个元工具（`mcp_list_catalog` / `mcp_search_tools` / `mcp_describe_tools` / `mcp_call_tool`）与可选置顶高频工具，结合 Schema 瘦身压缩与 UTF-8 输出截断大幅节省上下文 Token，同时保留 `eager` 全量直出模式。
  - **内建工具与远程上游聚合**：开箱内置 `builtin://vcpdeck` 上游（13 个高内聚工具覆盖机器、功能目录、命令执行+状态/日志/取消、远程文件与 FRP/Task 查询）及默认 `default` Profile；支持接入外部 `streamable-http` 与 Legacy `sse` 上游，敏感认证 Header 使用独立根密钥（`VCPDECK_MCP_KEY_FILE` 或 `<appDir|cwd>/data/mcp/root.key`）AES-256-GCM 加密存储并永不回显，`McpAuditLog` 仅记录最小调用元数据。
  - **CLI stdio 桥接与驾驶台管理**：`@vcpdeck/sdk` 新增 `client.mcp`；`@vcpdeck/cli` 新增 `vcpdeck mcp stdio`（兼容仅支持 `stdio` 的第三方客户端）及 `vcpdeck mcp upstreams/profiles` 运维命令（同步更新 `SKILL.md`、Shell 补全与 `skills/vcpdeck/vcpdeck.cjs`）；驾驶台新增「MCP 网关」一级导航页面，支持上游测连同步、Profile 组合裁剪、Token 节省估算、一键复制 Streamable HTTP / stdio 接入配置及审计查看。

## [0.26.5] - 2026-11-27

### Added

- **发版说明与发版详情客户端名称跳转**：
  - 数据库 `Release` / `ReleaseUploadSession` 新增可空 `notes` 字段，支持在 `vcpdeck release upload` 时通过 `--notes` / `--notes-file` 传入本次发版说明（缺省时自动从 `CHANGELOG.md` 对应版本小节提取），并在发版页面列表与详情抽屉中只读展示。
  - 服务端查询 `Release` 列表与详情时关联 `Client` 表（含离线机器）动态注入 `clientStates[clientId].clientName`；前端发版详情「客户端更新明细」改为展示 Client 名称并支持点击跳转到 `/machines/:clientId/overview`。

## [0.26.4] - 2026-11-27

### Fixed

- **识别阿里云盘回收站文件的 `OperationNotSupport` 为幂等已删除**：文件已在阿里云盘系统回收站时 `/adrive/v1.0/openFile/delete` 返回 HTTP `400` + `code=OperationNotSupport`（`file in system recycle bin is not supported`）；`AlibabaStorageProvider.delete()` 现将其视作已删除并放行 `cleaned`，解决 `0.18.0`–`0.18.2` 重复清理失败的问题（`0.26.3` 实机日志定位）。

## [0.26.3] - 2026-11-27

### Fixed

- **修复历史 Release 存储清理卡死与无 `storage` 本地构件误判 `Provider 不可用`**：
  - `AlibabaStorageProvider` 新增 `isAlibabaObjectNotFound`，将阿里云盘 OpenAPI 返回的 HTTP `400` + `NotFound.File` / `NotFound.FileId`（无空格驼峰错误码）识别为对象不存在：`delete()` 幂等视作已删除，避免 `0.18.x` 等网盘对象已失效的历史 Release 反复清理失败并回滚为 `available`；`download()` 同步映射为 `StorageObjectNotFoundError`。
  - `computeReleaseCleanupPlan` 与 `ReleaseCleanupService.recoverDeleting` 不再把无 `archive.storage` 元数据的早期 Local 构件与当前激活 `StorageProvider`（如 `alibaba`）强绑定，统一走服务端本地目录清理并在文件缺失时计入 `alreadyMissing`。
  - `ReleaseCleanupService` 清理失败与自动清理异常项补充脱敏日志摘要（仅记录错误名、HTTP 状态和 error code）；前端 `ReleaseCleanupCard` 在存在失败项或 `Provider 不可用` 时切换告警样式并展开问题明细。

## [0.26.2] - 2026-11-27

### Fixed

- **Client 跳过非 Linux 的 `process.report.getReport()` 并缓存 Linux libc 判定**：修复 Windows 客户端每次重连在已有外网 Socket 句柄上同步调用 `process.report.getReport()`、触发 libuv 反向 DNS 查询同步冻死事件循环约 9.5–19 秒、进而踩中 Server 10 秒 `upgradeTimeout` 与 `engine.io-client` `upgrading=true` 死锁（表现为 45 秒 `ping timeout` + 26 秒重连死循环）的问题。

## [0.26.1] - 2026-11-27

### Fixed

- **Client 重连看门狗与 SSH 探测超时加固**：`attachConnectionRecovery` 改为仅在收到 `REGISTER` ack 后才撤销 5 分钟看门狗（避免「连上但未注册」心跳超时循环不断重置看门狗导致静默假死）；`readSshVersion` 与 `onConnected()` 注册前探测统一增加 3 秒硬超时，防止 `ssh -V` 或外部探针阻塞 `REGISTER` 发送。

## [0.26.0] - 2026-11-27

### Changed

- **默认启用 Universal 单一通用发布包（[ADR-0067](docs/adr/0067-universal-release-and-target-side-dependencies.md) 阶段 2）**：
  - `scripts/build/pack-release.ts` 默认 `--layout=universal`（保留 `--layout=platform` 应急回退），产出单一 `vcpdeck-<version>-universal.zip`、sidecar 清单及同基线 `universal` delta（`artifacts` 元数据变化时自动跳过 delta）；Server 仅随包分发 `package.json` + `package-lock.json` 并断言双平台 `@libsql` `integrity`，Client 内置三平台 `native/<platform>/node_modules` `@lydell/node-pty` 与 `musl` 描述文件。
  - Shared/Server/CLI/Frontend 全面支持 `universal` 构件：`hasAllReleaseArchives` 接受 `universal` 或传统双平台齐备；`ReleaseOrchestrator` 在 Server `drain()` 前通过 `GET /capabilities` 校验 `universal-layout` 能力，并为具备 `universal-layout` 的 Server/Client 优先下发 `platform=universal`（缺失能力对仅 `universal` 版本 fail-closed）；`ClientInstallerService` 支持从 `universal` 构件提供三平台一键安装；CLI `vcpdeck release upload` 支持 `1 universal full + ≤3 universal delta` 并禁止与分平台包混传。
  - `scripts/install.cjs` 与 `scripts/install-client-procd.cjs` 遇到 `layout: "universal"` 时直接委托 `launcher/dist/main.js materialize` 完成过滤组装与目标机依赖准备。

## [0.25.0] - 2026-11-27

### Added

- **发版提速、能力上报与 Universal 单包休眠兼容层（[ADR-0067](docs/adr/0067-universal-release-and-target-side-dependencies.md) 阶段 1）**：
  - **Shared 协议扩展**：新增 `RuntimePlatform`、`releaseFileApplies`、`ReleaseArtifactDeps`（`bundled`/`vendored`/`npm`）、`UpdateManifest.layout`（在 `RELEASE_MANIFEST_KEY_ORDER` 末尾追加 `"layout"`，不影响存量清单签名规范化字节）、`LAUNCHER_FEATURES`（`["universal-layout", "deps-cache"]`）、`DEPS_INSTALL_FAILED` 错误码以及 `MachineRegister.launcherFeatures` / `ClientInfo.launcherFeatures`。
  - **Launcher 休眠能力与控制面暴露**：新增 `deps-cache.ts`（实现 `vendored` 平台目录挂接与 `npm` 模式 `<appDir>/deps/` 内容寻址缓存、`npm ci --omit=dev --ignore-scripts --prefer-offline` 多源降级重试、`.ready` 原子落盘与 24 小时超时 staging 清理）；`Updater` 与 `assembleRelease` 支持 `universal` 按角色与平台过滤组装、`removeVersion` 先解除 `node_modules` junction/symlink 再删目录；控制通道新增 `GET /capabilities`；Daemon 将支持特性通过 `VCPDECK_LAUNCHER_FEATURES` 注入 Client 进程并随注册上报 Server（持久化在 `Client.capabilityDetails` JSON，无需数据库迁移）。

### Changed

- **打包瘦身与版本对齐**：`scripts/build/bundle-apps.ts` 对 Server/Client/Launcher 启用 `minify: true, keepNames: true`；`scripts/build/pack-release.ts` 移除生产从未使用但随包分发的 `frps` 与 `linux-x64` zip 内冗余 `.gz` 副本（Client 仍保留 `frpc`），在 `VARIANT_EXCLUDES` 中排除跨平台 `linux-x64-musl` 绑定与 `.d.ts`/`.d.ts.map`/`.js.map`，并将外部依赖精确锁定到工作区 `.pnpm` store 实际版本。
- **增量优先级与并发上传/推包**：`reconcileArchives` 与 Launcher `Updater` 改为按 `size` 升序（其次 `fromVersion` 降序）挑选最小增量包；CLI `uploadDirectArchive` 单文件分片因阿里云盘 OSS `PartNotSequential` 约束默认按序串行直传并在完成后核验源文件大小与 mtime；`uploadRelease` 按 `musl` → 跨文件 3 路并发 `deltas` → 串行 `fulls` 执行；Server `ReleaseOrchestrator` 默认以 `5` 并发更新在线 Client（支持 `VCPDECK_RELEASE_CLIENT_CONCURRENCY` 1–10 配置）。

### Fixed

- **并发更新 `Release.clientStates` 竞态修复**：`ReleaseService.markClientState` 增加按版本号串行的进程内 Promise 队列，修复多 Client 并发回写 `clientStates` JSON 时的读改写互相覆盖问题。

## [0.24.1] - 2026-11-27

### Added

- **musl Client 构件支持本机预编译 PTY 缓存免重编自动打包**：`scripts/build/pack-release.ts` 新增对 `~/.vcpdeck/musl-pty`（以及 `--musl-pty-dir` / `VCPDECK_MUSL_PTY_DIR`）本地已验证 `pty.node` + `build-meta.json` 缓存的自动检测与内存隔离注入，打包 musl 包时不改动 staging 中的 glibc `pty.node`，并联动校验 `musl-inputs.lock.json` 与 `@lydell/node-pty` 版本（不匹配即 fail-closed 拒绝），支持 `--no-musl-client` 显式跳过。

## [0.24.0] - 2026-11-27

### Added

- **跨平台默认超管远程文件管理与现代化编辑预览（[ADR-0066](docs/adr/0066-privileged-remote-files-and-preview.md)）**：
  - **Linux 默认特权文件 Helper**：标准 Linux（`systemd-root-equivalent`，`vcpdeck` 账户）在具备免密 sudo 时自动通过同入口子进程 `sudo -n <node> <entry> --fs-helper` 执行全部 `file.*` 与 `file.import`/`file.export` 操作，采用 stdio NDJSON 控制帧与 256 KiB 分块二进制流通信，零 Shell 拼装、空闲 60 秒自动退出，并在停机与自更新前主动销毁；存量 Linux 机器通过常规发版即可生效，无需重装迁移。Windows（`SYSTEM`）与 iStoreOS（`root`）保持进程内直调，非合规节点诚实降级并展示真实运行身份。
  - **关键路径硬保护红线与平台分级轻确认**：Client 对 `file.delete` 与 `file.move`（源路径）强制拦截根目录、系统顶层目录本身及 Client 受管目录（`/opt/vcpdeck`、`C:\ProgramData\VCPDeck`）并返回 `PROTECTED_PATH`，同时允许自由操作其内部子文件与子目录；前端日常删除/覆盖改为一键确认弹窗（`mode="confirm"`）并内联展示稳定中文错误，顶层一级目录删除提供红色警示勾选框。
  - **编辑安全与正文脱敏**：`file.writeText` / `file.readText` / `file.readRange` 正文改由 Server 有界内存（`FileEphemeralStoreService`，60s TTL / 32 MiB 上限）暂存，不再持久化进 SQLite；读取校验普通文件并支持 2 MiB 在线编辑、前 8 KiB 二进制嗅探、符号链接与权限/属主（`mode`/`uid`/`gid`）保留、`createOnly` 新建保护、`expectedMtimeMs` 并发写冲突检测（`FILE_MODIFIED`）以及 `EXDEV` 跨分区/跨盘移动。
  - **大日志尾查、CodeMirror 6 与受鉴权富媒体预览**：新增 `file.readRange` 支持大日志文件尾部秒开与向前翻页；前端接入 CodeMirror 6（按扩展名懒加载高亮）、Markdown 源码/分屏/预览切换、自动选根、快捷入口、可编辑直达地址栏、新建文件、原地重命名、复制路径、拖拽上传与隐藏文件开关；图片/PDF/音视频复用 15 分钟过期的 `preview` 导出与受鉴权 `GET /api/storage/preview/:key(*)` 端点（`inline`、`nosniff`、`Range 206` 与 SVG/HTML CSP 沙箱）。

### Fixed

- **远程文件协议与调度加固**：补齐 Shared `parseFileJobPayload` 双端严格校验，修复 `resolveSafePath` 吞掉符号链接越界异常及 Windows 路径大小写丢失问题，`file.list` 改用 `lstat` 不再丢失失效符号链接；修复 `ClientGateway.handleJobDone` 未校对 `file.*` 报告 Socket 归属以及非 exec 错误分支丢弃下一条排队 `dispatch` 的缺陷；SDK 轻量文件操作启用快速轮询退避。

## [0.23.5 - 0.23.20] - 2026-11-14

### Added

- **iStoreOS 24.10 x64 的 musl + procd Client（[ADR-0065](docs/adr/0065-istoreos-musl-procd-client.md)）**：新增可选 `linux-x64-musl` Client 构件（仅 Client、只提供全量，包内 `client/release-target.json` 描述符受签名清单的 `files` 覆盖），Client 用真实 EUID 与 libc 事实上报 `procd-root` / `direct-root` / `linux-x64-musl`，Server 存储并在机器页与 CLI 标注“procd · 直接 root（整机权限，非沙箱）”，不合规组合仍只给稳定原因而不推断。Launcher 按锁定的 Node 24 musl 构件维护私有运行时（安装器预置到 `runtime/<platform>/node-<version>-<sha256>`，缓存键含版本与 SHA-256，命中也要重跑并验证版本/架构/无 glibc，坏缓存会删除后重取一次），当前锁定官方 nodejs.org 的 `linux-x64-musl` Node 24 归档（版本与 SHA-256 固定）；musl `pty.node` 已在 iStoreOS 24.10.8 的临时 Alpine chroot 中按锁定上游源码编译、静态链接 libstdc++/libgcc，并通过真实 spawn/IO/resize/exit 冒烟。并新增 procd 服务定义、`client-procd-layout.cjs`、`client-procd-lifecycle.cjs`、`procd-archive.cjs`、`install-client-procd.cjs`、`install-client-procd-bootstrap.sh`、`uninstall-client-procd.cjs` 与 `upgrade-launcher-procd.cjs`，发版页在第三平台就绪时直接给出 iStoreOS 安装命令。安装以 Server 确认同身份上线（`registered`/`online`/版本/能力上报/`installationMode=procd-root`）为成功条件；Launcher 启动前用 bootId+PID+启动时间+UID 台账复证旧 Client，四元组成立先回收，账本存在但不可解析时拒绝启动（fail-closed）。`installation.mode=procd-root` 的 Client 以 root 运行，不是沙箱。**该路径已完成本地实现、单元/注入式测试，并在 24.10.8 真机通过平台门禁、musl PTY 编译/冒烟与完整安装（官方 bootstrap → procd-root 上线 → 在线验收，版本 0.23.20）；重启、冷启动与固件升级后的行为尚未验收。**

- **Tailnet 管理最小集成（[ADR-0062](docs/adr/0062-tailnet-job-network-under-existing-architecture.md)）**：新增凭据导入/分页列表/删除、机器专用 `TailnetStatus` 与 `tailnet.manage` Typed Job（`inspect`/`ensure`），不改变现有 Job、Files、Storage、Terminal、FRP 数据面。Auth key 以 AES-256-GCM 密文存库，正文仅在当前注册 socket 上经 30 秒 TTL、单次 `requestId` 单播交付；Client 写入受限临时文件并在各终止路径清理。提供 `/api/tailnet`、SDK `client.tailnet`、CLI `vcpdeck tailnet keys|status|inspect|ensure`、设置中的全局 `Tailnet 凭据` 页和机器工作区独立 `Tailnet` 标签页（凭据统一在设置页导入/删除，机器页只选择凭据并执行操作）；自动安装仅限 Windows x64 管理员与 Ubuntu 22.04/24.04、Debian 12/13 x64（root 或免密 sudo 账户）+systemd，使用固定 `1.104.5` 官方构件并校验 SHA-256（Windows 另验 Authenticode），已有安装/身份时安全失败。

- **Release 增量包可下载**：`GET /api/releases/:version/file` 支持可选 `fromVersion=x.y.z`，Launcher 可按基线版本取对应增量包。Server 在 `Release.archives[platform].deltas[]` 中记录每个 delta 的外部存储对象 key，direct 后端据此换取直链、Local 后端直出 `vcpdeck-<version>-<platform>-delta-<fromVersion>.zip`；不带该参数时行为与之前完全一致。`providerKey` 与既有的 `archive.storage.key` 一样只留在 Server 内部，不进入任何 API 响应。

- **发布清单签名与 Launcher 协议门槛**：打包管线用 Ed25519 对 full 的 `manifest.json` 与 delta 的 `delta.json` 签名（包内 `<清单>.sig`），Launcher `prepare` 先验签、再对包内条目做路径预检并按清单逐文件校验 hash/size/mode，未变文件从本地历史版本目录硬链接复用，任一步失败删除半成品并降级 full；缺签名的旧格式包仍直通，迁移期兼容。新增 `GET /api/releases/:version/update?platform=&launcher=` 更新计划端点与 `CONTROL_PROTOCOL_VERSION`（当前为 2）门槛，低于门槛返回 `LAUNCHER_UPGRADE_REQUIRED`，不再给旧 Launcher 可执行跳转。打包侧从签名私钥派生可信公钥并注入 Launcher 单文件（包内只含公钥）；私钥经 `VCPDECK_RELEASE_PRIVATE_KEY_PEM`／`VCPDECK_RELEASE_PRIVATE_KEY_PATH` 读取，缺失即打包失败。运维侧不再需要手工替换公钥，只有轮换演练时才用 `VCPDECK_RELEASE_PUBLIC_KEY_PEM` 覆盖。

- **打包产出增量包**：`pnpm release` 在产出 full zip 的同时写同版本 sidecar 清单 `vcpdeck-<version>-<platform>.manifest.json`，并以输出目录里最近 3 个历史 sidecar 为基线求差集，产出 `vcpdeck-<version>-<platform>-delta-<fromVersion>.zip`（含 `delta.json` 与签名）。变更集为空或变更文件总量不小于全量 zip 时跳过。旧发布包的 `manifest.json` 没有 `files` 字段，不能充当基线，所以首个带 sidecar 的版本不会产出 delta。

### Changed

- **musl 目标必须 Server 先行，且缺少构件时失败关闭**：注册新增可选顶层 `releasePlatform`、`installation.mode="procd-root"` 与 `privileged.mode="direct-root"`，旧 Server 的严格 parser 不认识这些取值，不得先部署新 Client；Release 新增可选 `archives["linux-x64-musl"]`，上传、投影与按机下发都按真实平台选择，musl Client 拿不到 musl 全量包时永久失败，绝不改发 glibc 包。`linux-x64-musl` 不作为第三必需平台，`win-x64` + `linux-x64` 齐备规则与旧平台行为不变；musl 不产出也不接受增量包。

- **Tailnet 需要 Server 先行升级**：Client 新增 `tailnet.manage` capability、`capabilityDetails.tailnet` 与可选注册摘要；旧 Server 的严格 parser 会拒绝这些新字段，因此不得先部署新 Client。新 Server 兼容旧 Client 的缺省值（按“不支持 Tailnet”处理）。数据库新增 `TailnetCredential`、`TailnetClientOperation` 两表与 nullable `Client.tailnetSnapshot` 列，属纯增量；Tailnet 根密钥缺省由 Server 在首次导入时自动创建于版本目录外的数据根（显式 `VCPDECK_TAILNET_KEY_FILE` 仍优先且只读），必须与 SQLite 配对备份。
- **Tailnet 自动安装仅限受支持平台**：自动安装仅限 Windows x64 管理员与 Ubuntu 22.04/24.04、Debian 12/13 x64（root 或免密 sudo 账户）+systemd，使用固定 `1.104.5` 官方构件并校验 SHA-256（Windows 另验 Authenticode），已有安装/身份时安全失败。真机入网已在 Linux 上验证，安装器仍只有单元与注入式验证。

### Fixed

- **iStoreOS procd 安装不再假设 PSK 是 64 位十六进制**：Server 的 `/client` PSK 由 `VCPDECK_PSK` 决定，实际值可能只是普通口令；旧安装器与引导脚本只接受 `/^[a-f0-9]{64}$/i`，导致官方 bootstrap 在平台预检通过后立刻报 `PROCD_PSK_INVALID`、无法安装。现在两者都只拒绝空串、含空白/控制字符或超过 512 字节的值，仍不打印凭据。
- **procd 服务不再丢失 HOME 与安装模式**：procd 的 `procd_set_param env` 每次调用都会覆盖前一次，旧模板分别设置 `HOME`、`VCPDECK_INSTALLATION_MODE`、`VCPDECK_APP_DIR`，实机只剩最后一项；Client 的 HOME 变成 `/`，不生成持久 `client-id`，安装最终以 `PROCD_VERIFICATION_FAILED` 超时。现在模板用单行同时设置三项，安装器预先创建 `state/home`，并把“服务定义包含该单行”作为幂等匹配条件。
- **iStoreOS procd 卸载/升级不再被 init 脚本误判卡住**：`uninstall-client-procd.cjs` 与 `upgrade-launcher-procd.cjs` 曾用 `execFileSync("/bin/sh", [SERVICE_FILE, action])` 调用 init 脚本；OpenWrt `rc.common` 依赖 shebang，经 `/bin/sh` 执行时 `status()` 未定义、退出码恒 0，停止后仍被判成“服务在运行”，卸载会报 `PROCD_STOP_UNCONVERGED`。现在直接执行 init 脚本，卸载在 stop 后轮询最多 20 秒等待 procd 收敛，避免停止与账本更新之间的时间差。
- **Linux 自动安装按官方 unit 落盘，`tailscaled` 不再必然启动失败**：官方 tarball 的 `tailscaled.service` 写死 `ExecStart=/usr/sbin/tailscaled`（`ExecStopPost` 同）并引用 `EnvironmentFile=/etc/default/tailscaled`（无 `-` 前缀），而安装器此前把两个二进制一律放进 `/usr/local/bin`、也从未落盘 defaults——前者让 systemd 报 `203/EXEC`，后者让服务因环境文件缺失直接拒绝启动，任一都会使 `systemctl enable --now tailscaled` 失败并报 `TAILNET_INSTALL_FAILED`（Linux 上必现，与此前 Windows 的「装好读不到」是两个独立缺陷）。现在守护进程按 unit 中 `ExecStart` 解析出的绝对路径落盘，并从材料里的 `tailscaled.defaults` 写入 `/etc/default/tailscaled`；落盘目标统一由 `linuxInstallPlan` 生成，单测断言路径与 unit 的 `ExecStart`/`ExecStopPost` 一致，材料缺 defaults 时直接报「安装包缺少 tailscaled.defaults」。
- **Tailnet 自动安装成功后不再误报安装失败**：安装器成功后只更新系统 PATH（Windows 落在注册表），而已经运行的 Client 进程仍持有启动时的环境快照，探测用裸名 `tailscale` 调用 CLI 会一直 `ENOENT`，被判成「未安装」；`ensure` 于是每次都重新下载并安装约 41 MB 构件，复检仍然失败并报 `TAILNET_INSTALL_FAILED`（真机现场：MSI 日志已是 `Installation success or error status: 0`，服务在跑、CLI `1.104.5` 可用，实际只差 `NeedsLogin`）。现在探测先按 PATH 用裸名，仅 `ENOENT` 时回退到各平台已知安装位置（Windows `%ProgramFiles%\Tailscale\tailscale.exe`，Linux `/usr/local/bin`、`/usr/bin`）重试一次，PATH 优先的既有行为不变，非 `ENOENT` 的失败（超时、非 0 退出、输出超限）仍原样返回；同一进程内的 `tailscale up` 入网命令也改用解析出的绝对路径，避免装完却卡在 `TAILNET_JOIN_FAILED`。
- **客户端更新不再因 Launcher 控制通道瞬时失败放弃**：Launcher 的 `prepare` 用同步 I/O 组装版本（`execFileSync` 解压、`cpSync` 覆盖、逐文件校验与硬链接），慢盘上事件循环被占满十几秒，同进程的控制端口在这段时间完全无法响应；客户端每秒一次的 `/prepare/status` 轮询撞上失效的 keep-alive 连接，拿到 `TypeError: fetch failed`（真实 errno 藏在 `cause` 链里），而原来的实现把第一次传输错误当终态抛出，整次更新失败。0.23.17 与 0.23.18 首轮各 9 台失败（几乎同一批 Windows 与云 VM）即此，补更因 `isPrepared()` 短路不再阻塞而秒成功。现在 `POST /prepare` 对传输层失败就地重试 3 次，`waitForPrepared` 轮询阶段遇传输层失败只记录原因并继续等到期限，Launcher 明确返回的 HTTP/协议错误仍立即失败；失败消息带断点与 errno（如 `launcher /prepare 连不上: fetch failed / ECONNRESET`），并把原始原因同时写进该机日志（`[update] 更新失败: …`），不再只靠 Server 上的一行 `reason` 追查。传输层错误展开逻辑从 `packages/server/src/release/launcher-client.ts` 提到 `@vcpdeck/shared` 的 `describeTransportError`，Server 与 Client 共用。
- **Tailnet 凭据一次交付后仍能再下发**：`issuedAt` 只表示「本次预留已交付」，但 `settle()` 从不清理它，而 `issue()` 一律拒绝带 `issuedAt` 的凭据（「凭据已交付，不重复下发」）。于是一枚 `reusable` 凭据只要交付过一次——哪怕下游 `tailscale up` 当场就失败——后续任何 Job（包括 ADR-0064 的「确认后复用」）都会在交付阶段被拒；`client.gateway` 的拒绝分支又完全静默，客户端只看到 30 秒 `TAILNET_SECRET_TIMEOUT`，凭据落 `uncertain`，现场看起来像密钥格式或根密钥出问题。现在 `reserve()` 把凭据置为 `reserved` 时同时清空 `issuedAt`：新预留就是新的交付窗口，历史残留值也会被自动覆盖，不需要数据迁移；`settle` 语义不变。另外 `client.gateway` 的密钥请求拒绝分支补一行脱敏打点（`job=… code=… message=…`，不含正文），客户端行为不变（仍然只看到超时、不会变成探测接口），但服务端日志能指出卡在哪一道校验。
- **Tailnet 状态不确定的凭据可在确认后重试一次（[ADR-0064](docs/adr/0064-tailnet-explicit-uncertain-credential-reuse.md)）**：凭据交付后结果不明会落 `uncertain`，此后既不能预留也不能复用——这对一次性 Auth key 是必需的，但对导入时声明为 `reusable` 的凭据过于保守：正文多半仍在有效期内，而操作者除了重新导入一枚 key 别无他法。现在 `ensure` 载荷接受可选布尔 `allowUncertainReuse`（缺省不带该字段，请求与 0.23.16 及更早逐字相同；未知字段与非布尔值仍拒绝），预留条件放宽为「`available`，或 `uncertain` 且 `declaredReuse = reusable` 且未被预留」，仍然只做 `uncertain → reserved` 这一次迁移，不新增「自动回到可用」或自动重试。机器页对这类凭据给出默认不勾选的确认复选框，并写明前提——该 key 未过期且未被 Tailscale 撤销；一次性或未声明复用性的凭据即使确认也仍以 `TAILNET_KEY_BUSY` 拒绝，文案直接说明「导入时未声明为可复用，不能重试」；CLI 对应 `--allow-uncertain-reuse`。
- **服务端自更新不再被控制通道抖动打断**：发布时 Server 通过本机 `control.json` 调用 Launcher，回环上的 `fetch` 偶发 `TypeError: fetch failed`（真实 errno 藏在 `cause` 链里）。过去一次失败就让整个发布落库为 `failed`，而消息只剩 `服务端更新失败: fetch failed`，既看不出断在哪一步，也无从判断要不要重试。现在幂等的 `GET /prepare/status` 单次失败先就地重试三次，仍连不上则继续按轮询间隔重试到准备期限；明确返回的 HTTP 错误仍然立即失败；`POST /prepare` 与 `POST /apply` 不自动重发（`/apply` 已生效时会重复切换）。失败消息同时带上断点与 errno，例如 `服务端更新失败（等待 launcher 准备完成）: launcher /prepare/status 连不上: fetch failed / ECONNRESET`。
- **Tailnet 不再把用不了的凭据摆成可选项**：凭据交付出错、取消或结果不明会落 `uncertain`，此后既不能被预留也不能复用；但机器页的下拉一直把它当普通凭据列出，选中后点「加入 Tailnet」只得到服务端 409 `TAILNET_KEY_BUSY`，界面仅显示一个错误码，看上去像「凭据坏了却没人说为什么」。现在机器页只把可复用的凭据列为可选项，其余状态在列表里标注原因与下一步（`uncertain` 明确要求导入新的 Auth key——它的正文已经下发过，一次性 key 不能保证还能用，所以默认不提供「再试一次」；`reusable` 的例外见上一条）；没有可用凭据时给出显式提示；操作失败后重新拉取凭据列表，界面不会停在旧状态。服务端 `TAILNET_KEY_BUSY` 的文案同时改为按实际状态说明（已被预留／已消耗／状态不确定），CLI 与 SDK 调用方能直接读到原因。

- **自更新不再把「正在组装」误判为「组装失败」**：`/prepare` 只是「受理」——Launcher 受理后立刻把状态置为 `preparing`，在后台下载/验签/组装，然后才回 200。`/apply` 的放行条件取决于这一状态：0.23.11 的 Launcher（签名发布重写版）只认 `ready`，否则回 409 `{"code":"ASSEMBLE_FAILED","message":"版本尚未准备就绪"}`；调用方读到 `/prepare` 的 200 就立刻 `/apply`，而组装要几十秒，于是几乎必然撞上 `preparing` 被拒——「正在组装」被报成「组装失败」。0.23.12 起 Launcher 恢复「`preparing` 时等后台任务」，但 Launcher 会被冻结在安装时的构件版本、不随自更新替换，能否通过仍取决于「安装时点」：gcp01 的 launcher 停在 0.23.11，连续三个版本自更新失败，最后只能手工覆盖 launcher 才恢复。现在 Server 更新自身与 Client 更新自己都先轮询 `/prepare/status` 直到 `ready` 再 `/apply`（`idle`/`preparing` 都只代表尚未就绪，继续等），`failed` 立即带 Launcher 的稳定错误码失败、不再白停业务进程；Launcher 端的兼容等待保留，旧调用方行为不变。
- **发版记录会自愈**：客户端靠人工 `apply`、重装或其他旁路升到目标版本后，`release status` 里那条 `failed` 原本不再重算——更新循环只处理版本落后的机器，失败条目会永久留在记录里，让人误以为机器没升级。现在注册钩子会按客户端上报的版本对账该版本的发版记录（也覆盖历史版本行），周期对账再覆盖当前补更目标：版本已对上而条目仍是 `failed` 时就地改成 `done`。失败次数与永久失败类别仍按原规则用于「落后机器」的重试判定。
- **Tailnet 入网在 Linux 专用非 root 账户下不再必然失败**：Client 以 `vcpdeck` 账户运行时，`systemctl start tailscaled`、`tailscale up` 与安装期的 unit/二进制落盘都没有提权，`tailscale up` 被本地 API 以 `Access denied: checkprefs access denied` 拒绝，任务以 `TAILNET_JOIN_FAILED` 结束；已安装但服务停用的机器更早就会被 `TAILNET_EXISTING_CONFIG` 拒绝——服务停止时探测只能给出 `stopped`/`unknown`，原判定顺序让「先启动服务再重新观测」的分支实际不可达。现在这些需要 root 的命令统一经 `sudo -n` 执行（ADR-0023 的免密 sudo，无 sudo 时立即失败而非交互等密码），安装前置权限判定接受免密 sudo 账户，并把「按需启动服务 → 重新观测 → 再判定」移到拒绝之前：启动后观测到 `needs-login` 才请求密钥入网，启动失败或启动后仍观测不到运行态返回 `TAILNET_CLI_FAILED`，观测到 `stopped` 或已有节点名/IP 仍返回 `TAILNET_EXISTING_CONFIG`。

- **Tailnet「加入」不再一律报 `TAILNET_KEY_UNAVAILABLE`**：`JobModule` 此前没有导入 `TailnetModule`，而 `JobService` 用 `@Optional() @Inject(TailnetKeyService)` 接收密钥服务，缺失依赖被 Nest 静默解析成 `undefined`，于是 `createTailnetJob` 在创建 Job 之前就抛 `TAILNET_KEY_UNAVAILABLE`（503，文案为「Tailnet 密钥服务不可用」）。表现为根密钥与凭据都正常、凭据仍显示「可用」，但机器页的 Tailnet 操作全部失败，库里也不会留下 Job 或 `TailnetClientOperation` 记录。现在 `JobModule` 导入 `TailnetModule`，并补模块装配回归测试锁住这条依赖。

- **Tailnet 凭据导入不再要求手工准备根密钥**：此前必须在 Server 启动前配置 `VCPDECK_TAILNET_KEY_FILE`，否则「设置 → Tailnet 凭据」的导入一律以 `TAILNET_KEY_UNAVAILABLE` 失败，而界面只提示“请检查密钥格式与服务端根密钥配置”，无法区分是密钥格式还是根密钥问题。现在首次导入时 Server 在版本目录外的数据根自动创建受限根密钥（`<VCPDECK_APP_DIR | Server 工作目录>/data/tailnet/root.key`，POSIX `0700`/`0600`，Windows 收紧 ACL 并回读校验），并发首次创建只产生一把密钥，后续导入与重启复用；显式 `VCPDECK_TAILNET_KEY_FILE` 仍然优先且只读，缺失时不回退也不另建。库中已有密文而根密钥缺失、损坏或错绑时仍然 fail closed，不重建、不静默换钥。凭据页改为按稳定 `code` 分别提示根密钥不可用、输入格式不合法与凭据被占用。

- **增量组装降级前记录原因**：Launcher 在候选 delta 组装失败、改走全量包之前，输出稳定错误码与基线／目标版本，避免静默降级无法定位。
- **增量包清单改为完整目标清单**：`delta.json` 的 `files` 现列出新版本全部文件（包体仍只含变更字节），修复 Launcher 组装出的目标目录只剩变更文件、切换后 `preStart` 失败（0.23.9 事故）。

- **服务端自更新改用增量包**：编排器更新自身时只下发全量 `url`，即使发布记录里登记了 delta，服务端每次仍下载整包（0.23.7 实测 98.0MB，而同批客户端走增量只取 3.0MB）。现在服务端同样把本机平台的候选随 `/prepare` 交给 Launcher，自选基线与组装失败降级全量的逻辑不变。

- **`/update` 计划端点不再把真实 Launcher 判为过低**：门槛原先拿 Launcher 主版本号与 `CONTROL_PROTOCOL_VERSION`（2）比较，任何 `0.23.x` Launcher 都会被 `403 LAUNCHER_UPGRADE_REQUIRED` 拒绝。改为与独立常量 `MIN_UPDATE_PLAN_LAUNCHER_VERSION`（`0.23.6`）逐段比较，archive 内的 `launcherMinVersion` 比较顺序不变；该端点仍无消费方，属预留入口。

- **跨版本 CLI 上传不再误退 legacy raw**：旧 Server 的直传会话路由只接受 `version/platform/sha256/size` 四字段体，对带增量字段的请求回 400；CLI 原先据此退回 raw 上传，而 Alibaba 后端的旧 Server 会以 `RELEASE_DIRECT_UPLOAD_REQUIRED` 拒绝 raw 体。现在改为按四字段重开直传会话，只有路由缺失（404）才回落到 legacy raw；增量构件在旧 Server 上仍跳过。

- **CLI 的 `files`/`terminal`/`frp`/`tailnet` 命令不再忽略 `--env`**：`resolveClientId` 此前在未拿到客户端时自行按默认环境新建一个，`--env`/`--environment` 的选择结果被丢弃；指向非默认环境的机器操作会回落到默认 Server 并报 `Network request failed`。现在要求调用方传入已按选项解析的客户端，23 处调用点补齐，并加回归测试（默认环境不可达、`--env` 指向可用环境）。

- **旧 Server 的自更新不再卡在 apply 阶段**：Launcher 的 `/apply` 此前要求 prepare 已完成，否则直接回 409 `ASSEMBLE_FAILED`；而 0.23.4 及更早 Server 只发一次 `/prepare` 就立即 `/apply`，因此「先升级 Launcher、再发布业务版本」的迁移顺序必然失败。现在 `/apply` 在 prepare 进行中等待其完成，只有 prepare 尚未受理或已失败才回 409，并把 prepare 的稳定错误码透出。已用 0.23.4 Server + 0.23.6 Launcher 完成一次真实自更新演练（0.23.4 → 0.23.6）。

- **CLI 上传到旧 Server 不再用增量包覆盖全量包**：旧 Server 只有一个「版本 + 平台」构件位，`release upload` 的增量构件此前会在 legacy 兜底里按全量语义上传，覆盖同平台的全量包。现在识别出目标 Server 不支持增量会话时跳过该增量包并打印原因。

- **安装脚本为非默认端口自动写入探活地址**：`install.cjs --port=<n>` 此前只写 `VCPDECK_PORT`，Server Launcher 仍按默认 3001 探活和下载，更新包下载会打到错误端口。现在端口不是 3001 时同时写入 `VCPDECK_PROBE_URL=http://127.0.0.1:<port>/api/status`。

- **增量构件不再在清理后成为孤儿对象**：清理任务此前只删除全量包的 Provider 对象或本地 zip，archive 上登记的增量构件正文仍留在外部存储或 `data/releases`，长期占用空间且无从回收。现在逐个删除 delta 的 Provider 对象（存量记录缺对象 key 时按本地 delta 包路径删除），全部成功后再删除全量正文；任一失败恢复 `available` 重试，不留下半删除的全量包。

- **更新候选增量包不再被 Client 丢弃**：`update:request` 携带的 `candidates` 此前没有转交本机 Launcher，增量包在真实更新链路里从不会被请求，只有 Launcher 单测覆盖。现在 Client 逐项校验候选字段、把相对下载地址解析为完整 URL 后随 `/prepare` 传递；候选不合法时直接上报 `update:failed`，不进入停机流程。

- **增量包下载不再误取全量包**：此前 `/file` 只按平台定位一个 zip 路径与一个 Provider key，即便带 `fromVersion` 也会返回 full 包，Launcher 随后用 delta 的 sha256 校验 full 字节必然失败。现在按基线精确定位；`fromVersion` 非法返回 400、无对应 delta 返回稳定 404，direct 模式下本次改动前上传的存量 Release 缺 delta 对象 key 时明确返回 502 并提示重传，不静默回落到 full 包。

## [0.23.4] - 2026-11-11

### Fixed

- **Linux 安装器不再写入已被 sudo 移除的 `requiretty`，Ubuntu 22.04+ 不再卡在 sudoers 阶段**：`buildSudoersContent` 原来输出 `Defaults:vcpdeck !requiretty` 加 `vcpdeck ALL=(ALL:ALL) NOPASSWD: ALL`，而较新的 sudo（1.9.x，Ubuntu 22.04+ 实测）已移除 `requiretty` 选项，`visudo -c` 报 `syntax error: unknown setting: 'requiretty'` 并拒绝整个文件，安装走到 `sudoers` 阶段后以 `LINUX_ACCOUNT_CONFLICT` 失败（2026-11-11 在 Ubuntu VM 上实测，属支持矩阵内必现）。现在只写 `vcpdeck ALL=(ALL:ALL) NOPASSWD: ALL`：服务运行在 systemd 下本就没有 tty，支持矩阵内发行版默认 `requiretty` 关闭，真正生效的是 NOPASSWD 一行。

- **Linux A2 Client 服务不再因 `/opt/vcpdeck` 父目录权限起不来（`200/CHDIR`）**：`installApplication` 原来只对 `/opt/vcpdeck/client` 调 `ensureDirs`，父目录 `/opt/vcpdeck` 是 `mkdirSync(..., { recursive: true })` 顺带创建的，mode 完全由 root umask 决定；umask 为 `0077` 时建成 `0700 root:root`，systemd 以 `vcpdeck` 身份切换 `WorkingDirectory` 时没有 `o+x`，服务反复重启并报 `status=200/CHDIR`。安装器此前只把它转译成一句 `vcpdeck-client.service 启动失败: Error: Command failed: systemctl is-active ...`，journal 里真正的原因 `Changing to the requested working directory failed: Permission denied` 完全看不到（2026-11-10 在 hermes-wb 实测）。现在 `installApplication` 显式先把 `/opt/vcpdeck` 落成 `0755 root:root` 再落 `APP_DIR`（`/opt/vcpdeck/client` 仍由 configuration 阶段交回 `vcpdeck:vcpdeck 0750`）；`starting` 与 `verifyInstalled` 的失败消息附带 `journalctl -u vcpdeck-client.service -n 30 --no-pager` 指引。

## [0.23.3] - 2026-11-10

### Fixed

- **Linux 安装器不再在缺 sudo 包的最小化镜像上跑到半程才失败**：`install-client-linux.cjs` 的 preflight 阶段新增 `sudo`/`visudo` 存在性校验并补齐 `/etc/sudoers.d`。该目录由 sudo 包提供、安装器此前从不创建，在没装 sudo 的系统上会一直跑到 `configuration` 阶段才报裸 `ENOENT: ... open '/etc/sudoers.d/.vcpdeck-sudoers-<pid>.tmp'`，而此时服务账户、运行时与 100MB 级构件均已落地，重装代价高且错误信息无从下手。现在缺命令时立即以 `LINUX_SUDO_UNAVAILABLE` 失败并给出 apt/dnf 安装命令（不创建账户、不安装运行时与构件），清理式迁移的准备阶段同样前置校验；目录缺失时按 `0755 root:root` 补建，已存在则原样保留，不改写发行版既有的 `/etc/sudoers.d` 权限。

## [0.23.2] - 2026-11-09

### Fixed

- **大文件直传分片改为串行**：`transfer-handler` 原来用 3 个 worker 并发 PUT 阿里云盘分片。Provider 要求单文件分片串行上传，第 3 片（`partNumber=3`）会被 HTTP 400 拒绝，表现为大文件导出/分享进度停在 64 MiB（第 1 个 64 MiB 分片完成）后失败。现在按 `partNumber` 顺序逐片上传，并显式发送 `Content-Length` 避免 chunked；仅 403 刷新分片 URL，400 等其它 4xx 立即失败并保留 OSS `Code`/`Message`/`RequestId`，不再用同一 URL 空转重试。

## [0.23.1] - 2026-11-09

### Added

- **VCPDeckBridge 补齐公开分享命令面**：新增 `ShareFile`、`ListShares`、`RevokeShare`。`ShareFile` 支持 `fileId` 直接复用已导出文件、`jobId` 续作已完成的 `file.export` Job，以及单次 `baseUrl` 覆盖 `PUBLIC_SHARE_BASE_URL`；`DownloadFile` 保留为兼容别名。大文件导出改为约 240 秒软等待：超时返回导出 Job ID 并提示用 `ShareFile jobId=...` 补建链接，不再让整次工具调用撞上 300 秒 stdio 上限后既无结果也无从续作。
- **DSH 技能目录显式命中公开分享**：`skills/vcpdeck/SKILL.md` 的 frontmatter `description` 增加 “share files via public download links”，使用 DSH 时不必先加载正文就能把「分享文件」路由到该技能。

### Fixed

- **VCPDeckBridge 清单与配置示例纠正**：移除 `DownloadFile` 描述中已不存在的「图片会额外在对话中直接预览」（该注入早已移除），并把 `config.env.example` 的 `REQUEST_TIMEOUT_MS` 默认值注释由 30000 改为与代码/清单一致的 300000。
- **非法分享基地址不再留下孤儿分享**：`ShareFile` / `DownloadFile` 现在先校验 `baseUrl` / `PUBLIC_SHARE_BASE_URL`，再创建导出 Job 或分享记录；此前非法地址会在分享已创建后才抛错。

## [0.23.0] - 2026-11-08

### Added

- **Linux 一键安装支持 Alibaba Cloud Linux 3（`alinux` 3.x）**：此前 `install-client-bootstrap.sh` 的平台门禁只认 `rocky:9*` / `almalinux:9*`，在阿里云 ECS 上直接报「不支持的 Linux: alinux 3」。Alibaba Cloud Linux 3 基于 Anolis OS 8，属 RHEL 8/CentOS 8 生态（glibc 2.32、dnf），满足 Node.js 24 的 glibc ≥ 2.28 要求，依赖包名（`libatomic`、`xz`、`unzip`）与 RHEL 9 一致，因此现按 dnf 族纳入支持；`alinux 2`（CentOS 7 生态，glibc 2.17）继续拒绝。仍不从 `ID_LIKE` 自动放宽（见 ADR-0018），单测新增 `alinux` / `alinux2` fixture 覆盖纳入与拒绝两条路径。随本版本发布后，`/releases` 页下发的固定安装命令即包含该支持（此前下发的是 Server 内旧脚本副本）。
- **开发前端端口可显式指定**（`VCPDECK_FRONTEND_PORT`，默认仍 `5173`）：此前前端端口只能靠 Vite 默认值 `5173`，被别的程序占用时 Vite 会静默换到 `5174`，页面地址与文档默认值、以及 Server 的默认可信 Origin 一起漂移。现在设了该变量就严格占用（撞车直接启动失败，不静默换号），且 Server 侧 `VCPDECK_FRONTEND_ORIGIN` / `VCPDECK_CORS_ORIGIN` 的默认值同步按该端口推导；两个 Origin 变量显式设置时仍以显式值为准。未设置时行为不变（仍自动换相邻端口，开发请求走 Vite 代理、与 Server 同源，不受影响）。

### Fixed

- **僵尸 Job 不再卡死服务端自更新（Release 卡在 `updating_server`）**：`ServerDrain` 原来把 `waiting_input` 的 Job 和 `disconnected` 的 `AgentRun` 也算进收敛集合。前者是「上传会话等调用方补字节」的业务等待，从未派发、不占 Client，一条被弃置的上传会话就能无限期拖住发布；后者表示 Client 已离线，不会自行收敛。现在收敛集合只等 `running` Job 与 `pending`/`running`/`waiting_input` 的 `AgentRun`（2026-11-06 生产事故：0.22.3 服务端更新被 2026-10-25 的 exec 与 2026-11-02 的 `file.import` 两条僵尸卡住，10 分钟超时后会 `markFailed` 并作废版本号）。同时补上僵尸 Job 的根治手段：Client 每 5 秒心跳里的 `runningJobs` 现在是租约，Server 定期把「心跳新鲜、但租约里已不存在的 `running` Job」按 `JOB_ORPHANED` 收尾并让出并发槽；传输 Job 只对 ≥ 0.22.4 的 Client 生效，避免把正在跑的长传输误判为孤儿。drain 超时错误也带上现场（最多 5 条 `id(type@clientId, 已运行 N 分钟)`），不必再人工翻库定位。

## [0.22.3] - 2026-11-06

### Breaking Changes

- **退役远程 DSH WebUI 通道**（[ADR-0061](docs/adr/0061-retire-remote-dsh-webui.md)）：侧栏「开发」模块、全局 `/develop` 页与机器「开发」tab 一并删除；`Client` 的 `dshWebUrl`/`dshWebState`/`dshWebMode`/`dshWebPort`/`dshWebFrpMappingId` 五列随迁移 `20261029000000_client_drop_dsh_web` 丢弃（升级需 `prisma db push --accept-data-loss`）；`/api/clients/:clientId/dsh-web` 系列端点、Shared 的 `dsh-web` 契约与 `dshweb:command`/`dshweb:result` 事件、SDK 的 `setDshWebUrl`/`startDshWeb`/`stopDshWeb`/`detachDshWeb`、Client 的 `dsh-web` capability 与 `dsh-web-host`、以及 `plugins/dsh-vcpdeck`（`@vcpdeck/dsh-panel`）全部移除。不提供替代品：跨机人工开发直接连目标机使用 DSH，暴露端口用已有 FRP 映射。ACP 侧的 `agentId=dsh` 与 A2A Task 不受影响。

### Added

- **CLI 新增 `vcpdeck files share`：把某台 Client 上的文件变成一条公开下载链接**。此前"把 A 机上的文件交给 B 机"只能 `files download` 到本机再 `files upload`，或手工调 `POST /api/storage/shares`。现在一条命令完成导出 + 建分享：`files share <client> <path>` 创建 `file.export` Job，终态后经 `POST /api/storage/shares` 建公开分享，输出无需认证、除撤销外不到期的链接（按 `--base-url` 拼接，缺省取环境 `server`；解析出回环地址时会显式提示该链接不可外部访问）。大文件友好：`--timeout` 缺省 `0` 表示不限时（原 120 秒默认值会误杀数十 GB 级导出），导出期间每 15 秒或百分比变化打印进度；中断（Ctrl-C）不影响远端，之后可用 `files share --file-id=<fileId>` 为已导出的文件补建链接而不重传。字节全程流式、不落本地磁盘；Alibaba 后端由下载方直连 Provider，Local 后端占用 Server 磁盘且下载流量经 Server。链接等于对外暴露文件内容，`docs/design/cli.md` 与 `skills/vcpdeck/SKILL.md` 已把该命令归入需先取得用户确认的一类。

### Fixed

- **`files download` / `files upload` 不再对数十 GB 传输误报超时**：等待 Job 终态的上限此前硬编码 `120` 秒（`DEFAULT_WAIT_TIMEOUT_SECONDS`），30 GB 级导出/导入必然超过该值，CLI 会当场报失败——而 Job 其实还在 Server 侧继续跑完，文件最终是好的。现在两个命令都支持 `--timeout=<seconds>`，缺省 `0` 表示不限时，且只限制本地等待时长；等待期间每 15 秒或进度百分比变化打印一行进度（`导出进度` / `导入进度`）。只读文件命令的 120 秒等待上限保持不变。顺带修掉一处参数校验顺序问题：非法 `--timeout` 现在在创建 Job/传输字节之前就报错，不会留下一个没人等着的远端任务。

## [0.22.2] - 2026-10-21

### Fixed

- **明文 HTTP 部署下「Agent 任务」页不再整页失败**：`/agent-tasks` 用 A2A `ListTasks` 拉数据，而 SDK 生成 JSON-RPC `id` 时直接调 `crypto.randomUUID()`。该 API 只在安全上下文（HTTPS / localhost）存在，`http://<IP>:3001` 这类线上明文部署里它是 `undefined`，请求还没发出就抛 `TypeError`，页面只显示「无法加载 Agent 任务」。SDK 现在退回 `crypto.getRandomValues` 按 v4 规则拼装 UUID（与前端既有 `utils.randomUUID` 同策略），列表、详情、事件时间线与取消四条链路一并恢复。本地已用 `http://<LAN IP>:3099`（非安全上下文）复现并验证修复。

## [0.22.1] - 2026-10-21

### Fixed

- **FRP 映射作业不再永久停在 `running`**：2026-10-20 线上留下两条 `frp.create` / `frp.delete` Job（`b225f930…`、`7577b478…`）挂了 9 小时——Client 回了 `JOB_DONE`，但 Server 等 FRPS Dashboard 二次确认超时后生成的回滚链没有收尾，父 Job 一直在等。现在两层兜底：新增 `frp_confirm` 服务端事件记录二次确认结局（`confirmed`/`shouldExist`/超时秒数与真实错误码），排障时能直接区分「Client 没回」与「Dashboard 没确认」；`FrpReconciliationService` 的超时扫描扩展到这两类 Job，超过各自 `timeout` 后判为 `FRP_OPERATION_TIMEOUT`、让出映射的 `operationJobId`，并连带终结回滚链的父 Job。这类残留会让 `ServerDrain` 等满 10 分钟后放弃，下一次发布因此失败。

## [0.22.0] - 2026-10-20

### Breaking Changes

- **退役 Remote Dev Session**（[ADR-0060](docs/adr/0060-retire-rds-consolidate-a2a.md)）：删除 `RemoteDevSession` / `RemoteDevPort` / `RemoteDevAuditEvent` / `RemoteDevEvent` 四张表（升级需 `prisma db push --accept-data-loss`，存量会话与审计随之丢弃）、`packages/server/src/remote-dev/`、Shared 会话契约、Client 的 RDS runtime/bridge/tunnel、前端三个页面、SDK `remoteDev` 与 CLI `forward`，共减约 5000 行。agent 任务统一收敛到 A2A Task（`vcpdeck tasks` / SDK / JSON-RPC 三入口）；人工开发由远程 DSH 承担（ADR-0059）。`register.remoteDevSessions` 与 `capabilityDetails.remoteDev` 在解析层保留以兼容旧 Client，但不再上报与消费；`TerminalSession.parentRemoteDevSessionId` 删除。
- **临时端口隧道不再重建**：端口暴露统一走 FRP（临时调试建映射、用完删除），不再养第二套隧道；依赖 `vcpdeck forward` 的脚本改走 `vcpdeck frp`。

### Added

- **A2A Task 与 ACP 后端无关任务模型**（[ADR-0057](docs/adr/0057-a2a-hub-and-backend-agnostic-task-model.md)）：新增 `AgentPlacement`、`Task`、`TaskTurn`、`TaskAttempt`、`TaskEvent`、`TaskArtifact`；Task 与 Job/Terminal/AgentSession 分离，`taskId` 不是 `jobId`。对外提供 A2A v1.0 JSON-RPC 子集：`SendMessage`、`GetTask`、`ListTasks`、`CancelTask`，以及 `GET /api/a2a/agent-card`。ACP 权限决策通过声明的 `https://vcpdeck.dev/a2a/extensions/acp-permission/v1` 扩展承载，未知扩展拒绝。`TaskTurn` 只持久化轮次短摘要 + SHA-256，不保存完整 prompt/reply；审计事件数据上限 8 KiB，并支持路径约束/必需产物偏差检查。SDK 新增 `tasks`/`agents`（含 `agents.create`），CLI 新增 `tasks send/get/list/cancel/answer/events` 与 `agents list/create`。
- **A2A 可发现性与上下文完整**：`agent-card.skills` 为每个启用的 placement 生成 `agent:<agentId>` 目录条目（描述里写明派活要填的 `metadata.agentId`；只暴露 agentId/adapter，不含 clientId/command/cwd），调用方不再需要猜 agent 名；`GetTask.history` 的 user 回合用 `summary`（前 200 字）回填，多轮上下文不再缺人那一半。
- **A2A 结果回传**：`TaskTurn` 新增 `content` 列，agent 输出正文在任务收尾时落库（同一 `messageId` 的流式增量先内存累积，64KB 截断），并写一条 `agent-reply` artifact（`text/plain`，带 sha256/size）；`GetTask` 现在返回 `history`（inbound=user、outbound=agent，按 `historyLength` 取最近 N 条）。此前正文被丢弃，调用方只能看到 `chars` 统计——「agent 调 agent」缺的最后一公里。操作者 prompt 仍只存摘要 + hash，不扩大敏感面。
- **「Agent 任务」页（A2A 可见化）**：侧栏新增 `/agent-tasks`，列出 agent 之间的委托任务（状态、目标 agent、意图、产物数、更新时间），抽屉内可看 `GetTask` 的 history 双向回放、artifact 元数据与事件时间线。此前 A2A 只在库里和 CLI 可见，页面上没有任何痕迹；该页与「任务」页的 Typed Job 明确区分（Job 是可控作业，Task 是 agent 委托），只读不派活；运行中的任务可在详情里取消（二次确认后发 `CancelTask`，终态任务不显示按钮）。
- **远程 DSH 归属分离（managed / external）**：登记地址即视为「实例由目标机自己管」（新增 `Client.dshWebMode`），此时 `POST .../dsh-web/start` 返回 409 `DSH_WEB_EXTERNAL_MANAGED` 而**不会再在 systemd 常驻服务旁边起第二个实例、覆盖已登记入口**；`POST .../stop` 等价于解除登记，另有 `DELETE /api/clients/:clientId/dsh-web` 显式解除，全程不向 Client 发任何命令。入口表单复用机器注解里已维护的 `annotations.publicAddress` 预填并提示来源，避免重复录入外网地址。
- **远程 DSH 一键生命周期**：`POST /api/clients/:clientId/dsh-web/start` 由 Server 分配端口、命令 Client 代起 `dsh web`（loopback）、自动建 FRP TCP 映射并拼出带 token 的 `dshWebUrl`；`POST .../stop` 停进程、删映射、清地址；Client 新增 `dsh-web` 能力与 `dshweb:command`/`dshweb:result` 通道。Client 断开时通道标 `failed` 并清空地址；建映射失败会回滚进程，不留"没人能访问的 dsh web"。缺 frps 时返回 `DSH_WEB_FRP_UNAVAILABLE` 并提示先配置，不静默降级。前端机器页新增「一键启动 / 停止并清理 / 打开」，地址默认打码。
  - 清理可靠性：Client 重启会丢子进程句柄，因此停止改为「先杀句柄、再按端口兜底」（Windows `netstat -ano` + `taskkill /T /F`），并轮询确认端口释放，仍占用则报 `DSH_WEB_STOP_INCOMPLETE` 而不是假装成功；Client 离线时保留 `dshWebPort`/`dshWebFrpMappingId` 供重连后清理，且离线不调 `deleteMapping`（否则留下永远 `deleting` 的记录）；FRP 映射建/删后必须把 `dispatch` 下发到 Client，否则映射只存在于数据库、端口不可达。
- **DSH 插件 `@vcpdeck/dsh-panel`**：在 DSH 侧栏注册 `sidebar.panellist` 图标与 `main` 面板，列出 VCPDeck 机器及其在线状态；对已登记 `dshWebUrl` 的机器一键打开完整 DSH。Host 半在本机服务端代发 `GET /api/clients`（带 API token），浏览器半只访问同源 `/api/vcpdeck/clients`，因此不涉及跨站 Cookie/CORS，token 也不进浏览器。面板默认打码展示地址，仅点击时使用。
- **远程 DSH 地址登记**（[ADR-0059](docs/adr/0059-remote-dsh-webui-channel.md)）：`Client` 新增可空列 `dshWebUrl`（`prisma db push` 直接加列），操作者可用 `PUT /api/clients/:clientId/dsh-web` 登记/清除目标机 DSH WebUI 入口，SDK 对应 `clients.setDshWebUrl`。只登记不探测：地址经 FRP/内网暴露，Server 不验证可达性、不参与授权；只接受 http/https 且拒绝内嵌凭据，空串与 null 均表示清除。该地址可能带一次性 token，故只经 API 按需下发，不写日志与审计正文。
- **Client ACP Host**：Client 新增 `acp` capability，按 `AgentPlacement` 的受控 `command/args/cwd` 启动 ACP agent，桥接 `session/new`、`prompt`、`cancel`、`permission` 与 `session/update`；Server 只经 `/client` 的 `task:command`/`task:command-result` 与 `task:event` 控制，不下发任意 shell。Client 真正离线（无存活 socket）时，未完成 Task 收敛为 `failed/TASK_CLIENT_DISCONNECTED`。
- **Windows 上 ACP agent 的启动解析**：Client 启动 ACP agent 时按 `PATH`/`PATHEXT` 解析 placement 的 `command`；`.cmd`/`.bat` 垫片（CLI agent 在 Windows 上的常见分发形态，如 `dsh`）经 `cmd.exe /d /s /c` 包装后启动，`.exe`/`.com` 与裸命令名解析结果直接执行。此前 `spawn` 不带 shell，`spawn("dsh")` 报 `ENOENT`、显式 `.cmd` 路径报 `EINVAL`，操作者只能自己写 `cmd.exe` 包装；非 Windows 平台行为不变。
- **菜单重组：开发 = 远程 DSH**：新增跨机器开发落地页 `/develop`（一屏看各机器 DSH 状态，一键启动/打开/停止），机器详情页新增「开发」tab；机器卡片只保留高频入口（概览/执行/文件/终端/开发），映射/任务记录/功能走全局页。**「自动化」模块随 RDS 退役一并删除**，agent 任务改由「Agent 任务」页查看。

### Fixed

- **FRP 失败原因不再被掩盖**：`FRP_PORT_OUT_OF_RANGE` / `FRP_PORT_CONFLICT` / `FRP_INSTANCE_NOT_FOUND` / `FRP_INSTANCE_CONFLICT` 进入稳定错误码表。端口超出实例 `portRange`、同一 Client 用第二个实例等失败此前退化成笼统 `500 FRP 操作失败`，现在返回 400 并带真实原因。
- **probe 区分在线隧道与 FRPS 历史残留**：`proxies.online` / `proxies.offline` 新增。frps 会长期保留已断开 frpc 的统计条目（`conf` 为空、端口已释放），此前被计入「Proxy 共 N 个」，容易被误读成幽灵映射；页面改为「在线 Proxy N 个 · 历史残留 M 条」。
- **删除最后一条映射时清空 frpc 配置**：`frpc-combined.toml` 不再残留已删 proxy 块（每次 `startFrpc` 会按 registry 重写，本不会复活，但人工跑 frpc 或排障时易误判）。
- **Linux 停止清理不再依赖 lsof**：端口兜底改为读 `/proc/net/tcp{,6}` 定位监听 inode、扫 `/proc/*/fd` 反查 PID（零依赖，精简发行版可用），仅在 `/proc` 不可读时退回 `lsof`；并按 `/proc/<pid>/cmdline` 校验确实含 `--profile` + `web` 才杀，避免端口被复用时误伤别的进程。

## [0.21.0] - 2026-10-18

### Added

- **功能目录**（[ADR-0056](docs/adr/0056-feature-registry-declared-contracts.md)）：新增 `Feature` 表与 `/api/features` 域，把「装在某台 Client 上、可被验证的设施」及其调用契约（`invoke` / `verify` / `inputs` / `output`）持久化。条目由操作者/Agent 声明，Client 不上报、注册不覆盖；用 `scope`（`generic`/`machine`）区分「可换机器复用」与「只对这台机器有语义」，不建模网络可达性（那是 FRP 与注解的事）。`status` 是意图（`draft`/`active`/`retired`），`lastVerified*` 是证据：**`active` 只能由一次成功验证产生**，手写 `active` 返回 400，验证失败自动降级 `draft`。验证由调用方（CLI/Agent）执行——`command` 型走 exec Job、`http` 型直连，Server 只记账，不做后台探测也不代抓 URL。
- **CLI `vcpdeck features list/get/add/verify/update`**：`add` 默认内联验证一次，跑通即 `active`，失败仍落库为 `draft` 并带证据非零退出；`get`/`verify` 在 slug 命中多台机器且未指定 `--client` 时 fail closed；`--inputs-file` 承接参数表。
- **机器「功能」Tab 与侧栏「功能」页**：列表展示作用域、状态、证据年龄（14 天阈值）与提供机器，抽屉展示契约全文与证据；常驻提示「`active` 只代表声明」。UI 只做浏览与维护，不提供验证按钮（浏览器受 CORS 限制、Server 代抓 URL 会形成 SSRF 面），改为给出可复制的验证命令。
- **机器操作者注解**（[ADR-0055](docs/adr/0055-client-operator-annotations.md)）：Client 新增 Server 持有的 `annotations`，记录操作者补充的公网地址（IPv4/IPv6/域名）与备注；注册、心跳和重连不会覆盖，Client 不能写入。新增 `PUT /api/clients/:clientId/annotations`（全量替换，空对象清除），`GET /api/clients` 响应新增可选 `annotations`，机器详情页可编辑，`clients list --json` 可直接读取，人类表格新增 `network` 列。注解是说明性事实，未自动验证，不参与授权，也不构成连通性保证；本版本只新增带默认值的列，升级不需要 `--accept-data-loss`。

## [0.20.1] - 2026-10-18

### Added

- **Job 日志事件链**（[ADR-0054](docs/adr/0054-job-log-event-chain.md)）：新增 `JobLogEvent` 表与 `GET /api/jobs/:jobId/logs`，每个 Job 一条以 `jobId` 关联的有序事件链（`created → dispatched → output_first → settled`，以及取消、断线、对账、孤儿收敛）；Server 的 Job 运行日志改为带 `jobId` 的单行 JSONL，并与事件出自同一写入点，`grep '"jobId":"<id>"'` 即可还原链路。事件不保存命令、路径或输出正文，每 Job 上限 200 条（优先裁剪最旧的非 error 事件）、保留 30 天。
- **客户端相位上报 `job:log`**：新版本 Client 额外上报 `received/spawned/exited/local_settled/cancel_received/kill_failed/drain_timeout`，Server 校验 `jobId` 归属并限流后落库。旧 Client 不报相位时链路仍完整；新 Client 对旧 Server 发送该事件会被静默忽略，**不提升协议版本**。
- **`vcpdeck jobs logs <jobId>`**：按 `seq` 升序读取事件链，支持 `--since`（增量游标）、`--limit`、`--level`、`--json`；Job 详情页新增只读「日志事件」时间线。排查顺序变为 `jobs list --status=error` → `jobs logs <jobId>` → `jobs get <jobId>`。
- **取消者进入持久化审计**：`jobs cancel` 此前丢弃操作者，现在写入 `cancel_requested` 事件（操作者、来源、原状态、请求 id），可回答“谁取消的、有没有生效”。
- **升级与回退行为（本版为增量 schema）**：只新增 `JobLogEvent` 表，升级时由 Launcher preStart 的 `prisma db push` 自动建表，**不需要** `--accept-data-loss` 或人工预执行；自动回退不还原数据库，旧版本忽略该表仍可正常启动；手工降级到不含该表的版本时，若表中已有事件，`db push` 会因数据损失保护**拒绝执行并保留数据**（空表则会被静默删除，无数据损失）。

## [0.20.0] - 2026-10-17

### Changed

- **旧 Client 注册保持兼容**：`capabilityDetails.p2pTunnel` 进入「已退役、接受并丢弃」白名单，仍在旧版本的 Client 不会被整条注册拒绝；其 `tunnel:*` 事件因新 Server 无 handler 被静默忽略，`/api/tunnels/*` 返回 404。见 `docs/compatibility.md` §5.3。
- **升级前置步骤（破坏性 schema 变更）**：本版本删除 `TunnelConfig` 表，而启动脚本使用**不带** `--accept-data-loss` 的 `prisma db push`（有意保护，不静默丢数据）。现有部署升级前必须先在 Server 主机执行一次 `npx prisma db push --accept-data-loss`，否则 Server 启动与 Launcher preStart 都会直接失败。步骤与判定见 `docs/deployment.md` §6.2 与 §9.1 第 8 条。
- **脚本分类与运行边界**：内部脚本迁至 `scripts/build`、`scripts/dev`、`scripts/tests/{unit,e2e,manual,helpers}`，公开安装/卸载/Launcher 升级脚本继续保留根路径，兼容 raw URL 和发布资产；既有 pnpm 命令名保持不变，新增 `pnpm test:scripts` 仅运行 Node/TSX 离线回归，Shell 与真实环境验证单列。新增 [脚本逐项清单](scripts/README.md)，同步 Current 文档路径与风险说明。
- **保留真实本地 FRPS 联调入口**：通过 `node scripts/dev/start-test-frps.cjs` 启动真实 frps，补齐下载/启动示例、实际环境变量名、明文测试 Token 与 Dashboard 本地网络限制。

### Removed

- **退役 P2P 隧道与浏览器远程桌面**（[ADR-0053](docs/adr/0053-retire-p2p-tunnel-and-browser-remote-desktop.md)）：删除机器工作区的「隧道」「远程桌面」Tab、Frontend 的 WebRTC 数据面／noVNC 集成／UltraVNC `SetSW` 扩展、Shared 的隧道协议与 `Events.TUNNEL_*`、Server 的 `TunnelModule`（Session／Config／Controller）与两处 Gateway 信令、Client 的 `node-datachannel` 与桥接、SDK 的 `tunnels` 域。网络暴露统一由 FRP 映射承担；需要图形界面时由操作者自行部署 VNC/RDP 并经 FRP 暴露，不在 VCPDeck 界面与审计范围内。
- **删除「设置 → 网络」与 coturn 部署面**：`/settings/network`（STUN/TURN URL 与 realm）随隧道退役移除；`scripts/install-coturn.sh`、其 Shell 单测、Release 分发与 `VCPDECK_TURN_SECRET_FILE` 读取一并删除，coturn 不再作为部署组件。`TunnelConfig` 表通过迁移删除。
- **依赖精简**：Client 移除 `node-datachannel` 及 Windows/Linux x64 预编译包，Frontend 移除 `@novnc/novnc`；发布外部保留清单与平台裁剪规则同步收紧。
- 删除依赖过时 WS/PSK 操作员模型的旧日志入口、缺认证且会切换默认实例的旧 FRPS 实例探测脚本，以及非源码增量缓存；不将现有 Service 测试宣称为已删除 HTTP/E2E 的完整替代。本次分类不代表已修复保留脚本的开发库删除、进程终止或云服务副作用。

## [0.19.4] - 2026-10-15

### Added

- **CLI 支持直接存储 Bearer Token**：用户级 `~/.vcpdeck/cli/config.json` 支持直接存储 `token` 字符串，彻底消除对 `tokenEnv` 宿主环境变量中转的依赖，解决跨会话和子进程环境变量丢失导致的调用失败；新增 `vcpdeck env add <name> --server=<url> --token=<token>`；在环境摘要和列表中对 Token 进行脱敏展示（保留前缀 + `...****`）；项目级选择器保持不存凭据的纯净隔离。决策见 [ADR-0052](docs/adr/0052-cli-direct-bearer-token-storage.md)。
- **客户端补更不再永久掉队**：补更失败改为分级处理（`transient` / `permanent`，类别由写入失败的代码路径决定，不解析文案），瞬时失败按递增退避（15 分钟 → 1 小时 → 6 小时）有限重试、最多 3 次，耗尽后转人工；新增**周期对账**（默认 5 分钟）作为「客户端重连注册」之外的第二驱动力，使失败后持续在线、不再重连的机器也能自愈；新增人工兜底 `release retry <client>`（`POST /api/releases/:version/clients/:clientId/retry`），忽略退避与上限但仍拒绝永久失败。决策见 [ADR-0051](docs/adr/0051-release-client-catch-up-retry.md)，语义见 [`release-and-update.md`](docs/design/release-and-update.md) §7.2。
- **掉队机器可见**：`release status <version>` 追加逐台明细（机器名、状态、失败类别、尝试次数、原因）；`clients list` 增加补更目标与是否落后的标记（无可用目标时标记为不可判定，不误报）。
- **DeepSeek Harness 插件入口**：仓库根包新增 DSH bundle（`dsh/index.mjs`、`dsh/cordis.patch.yml`），向宿主技能注册表注册 `vcpdeck` 技能并给出实际安装实例内的随包 CLI 绝对路径。Pi 与 DSH 共用同一份 `skills/vcpdeck/SKILL.md`，业务链路仍是 CLI → SDK → Server → Client，不新增运行组件、原生工具或界面，也不恢复已退役的 Agent 托管体系。根包版本改由 `scripts/inject-version.cjs` 随发版参数同步，使插件构件与 Tag 版本一致。**该入口需在包含它的版本发布后才能按 Tag 安装；`v0.19.2` 不含此入口。当前仅完成包结构、打包与隔离安装验证，尚未在真实 DSH profile 中完成加载与业务验收**（见 [ADR-0050](docs/adr/0050-dsh-skill-cli-consumption.md)）。

### Fixed

- **DSH 插件技能被调用即崩溃**（`Cannot read properties of undefined (reading 'userInvocable')`）：插件 `get()` 返回的技能 definition 未携带 `invocation` 字段，而宿主对该字段的缺失是静默放行，错误直到用户显式调用 `/vcpdeck`、宿主无保护地读取 `skill.invocation.userInvocable` 时才暴露。现已改为与官方 `@deepseek-ai/dsh-skill-office` 一致：candidate 与 definition 由同一构造函数派生，definition 保留全部摘要字段；新增回归用例锁定该不变量。
- **Windows 卸载必然失败**：`scripts/uninstall-client.cjs` 调 `schtasks.exe /End` 时多传了 `/F`（`/End` 不支持 `/F`，只有 `/Delete` 支持），schtasks 以"无效参数"非零退出，随后 `Query` 判定任务仍存在 → 抛错"无法停止计划任务，拒绝继续卸载"。现已去掉 `/F`，并让测试 mock 忠实模拟该非零退出（此前 mock 对任何 `/End` 都返回 0，掩盖了缺陷）。**该修复需下次发版才会进入 Server 提供的安装/卸载资产。**
- **运维文档错误命令**：`docs/operations.md` §2 的 Windows Client 重启命令同样带了 `/F`（该行自 v0.18.2 起就存在）。已修正，并补充"任务是 `IgnoreNew`，必须先确认 State 为 `Ready` 再 `/Run`"以及按安装路径精确结束进程的兜底命令。

## [0.19.2] - 2026-10-12

### Fixed（客户端自愈与注册加固）

- **客户端连接自愈**（2026-10-12 事故根因）：`socket.io` 对**服务端主动断开**（`io server disconnect`）不会自动重连，旧客户端只在 `disconnect` 里打日志，于是"进程还活着但 socket 永久死亡、服务端修好也不自愈"。现在：服务端主动断开时按指数退避显式重连；连续 5 分钟未能连上（含 `connect_error` 从未连上）则主动退出，交给 Launcher 既有的崩溃拉起重试；重新连上即撤销看门狗；被反复踢时不断重试而不退出。
- **注册重试**：未拿到注册成功确认（服务端拒绝、或 ack 回调收到 `{ok:false}`）时按退避重发 REGISTER；同时修正"把 `{ok:false}` 当作注册成功"的隐患。
- **服务端加固**：注册载荷非法时**不再断开连接**（PSK 已在握手阶段把守），只回稳定错误码 `REGISTER_INVALID` 并保留连接。配合客户端注册重试，**载荷不被接受的客户端会在服务端修复/升级后自动恢复**，不再需要人工重启每台机器。错误 PSK 仍然 fail closed 断开。
- 文档：[`compatibility.md`](./docs/compatibility.md) 新增"退役字段必须容忍并忽略"规则与**跨版本注册矩阵**发布门禁；[`release-and-update.md`](./docs/design/release-and-update.md) 新增 §7.1 连接自愈契约与故障恢复表项；[`operations.md`](./docs/operations.md) 新增"客户端在线列表为空"的排障与恢复路径（含一键重装）。

## [0.19.1] - 2026-10-12

### Fixed（修复 0.19.0 的注册兼容性缺陷）

- **修复旧客户端无法注册（0.19.0 上线后全集群掉线）**：`parseMachineRegister` 原本对 `capabilityDetails` 的未知键一律抛错，而 0.18.2 客户端仍会带上已退役的 `pi` 摘要，导致旧客户端“连上即被踢、永不注册”（服务端回 `invalid register`）。现改为**容忍并丢弃已退役键**（`pi`），真正未知的键仍严格拒绝。
- 新增回归测试：Shared 解析器（`available:true`／`available:false` 两种 `pi` 形状，且断言不持久化）+ Server Gateway 级“0.18.2 形状注册必须成功”。
- 新增跨版本验证：用 0.18.2 客户端真实的注册载荷生成器产出载荷，对 0.19.0 构件复现拒绝、对 0.19.1 构件得到 ack（该矩阵此前缺失，已补入门禁）。

> 0.19.0 的 Server 已部署到生产但**未能完成客户端更新**：退役 Pi 时把 `pi` 当作“未知字段”拒绝，使仍在 0.18.2 的客户端无法重新注册（已上线客户端也一并掉线）。生产恢复后按“同一版本号不得复用”改用 0.19.1。

## [0.19.0] - 2026-10-12

### Removed（破坏性）

- **退役全部 Pi／DSH 专用集成**（[ADR-0049](./docs/adr/0049-retire-pi-dsh-integrations-and-focus-on-core-capabilities.md)）：删除 Agent 聊天、会话与 Run 编排、历史导入与投影、模型／凭据／Profile、工具策略与扩展交互、内嵌 Pi SDK／Worker、Pi Bundle 与资源校验，以及 DSH 专用接入与反向代理；新增的会话宿主（`packages/session-host` 与 Client／Server 接线）一并退役。
- **页面同步精简**：移除 Agent 模块（对话／Profile／Provider／Client 运行时）、机器详情中的 Agent 入口与旧 `/pi/*` 重定向；`/agent/*` 与 `/pi/*` 走既有兜底路由，不再提供聊天或专用配置入口。
- **调用面退出**：Shared 契约中的 Pi 事件、能力摘要与 Agent Job 类型，Server 的 Pi／session-host 模块与端点，SDK 的 `pi`／`sessionHost` 域，CLI 的 `pi` 命令与补全，以及 VCPDeckBridge 的专用动作全部移除；Agent 专用 Job 类型不再接受新建（返回 `INVALID_JOB_TYPE`）。
- **发行与开发布局退出专用构件**：Release 不再打包 Pi SDK、Photon、Pi Resource Bundle 与会话宿主，`preStart`／安装器／dev 入口不再执行 Agent 迁移或 Pi 资源引导；移除 `@earendil-works/pi-*`、Photon 等依赖。

### Changed

- 服务启动不再要求 Agent 迁移就绪：`main.ts`、Server `start`／`dev`、安装器与隔离测试库都只做基础 `prisma db push`；历史迁移脚本与 SQL 保留，供需要时人工执行。

### 说明（升级与数据边界）

- **数据非破坏性**：不清空已有 Agent／Pi／session-host 表，不重写或删除历史迁移，不卸载或修改目标机器上用户自行安装的 Pi／DSH；物理清理需要独立的备份与清理设计。
- **升级要求**：整套同版本部署，Server 先行、Client 受控补更。旧 Pi Client 注册时其专用字段会被严格拒绝，不承诺无缝兼容；升级说明需按停机步骤正常退出旧进程。
- 保留基础能力不变：机器、Typed Job、文件、Terminal（PTY）、FRP、Storage、Git SSH、P2P 隧道、身份认证、Launcher／Release 与通用 CLI／SDK。


### Added

- **Pi 扩展改为按官方标准复用社区包**（[ADR-0042](./docs/adr/0042-standard-pi-community-extensions.md)）：Client Release 的 Pi Resource Bundle 除自有工具策略扩展外，还固定交付标准社区扩展 `community.pi-simplify@0.2.3`（MIT），提供 `/simplify` 命令（审查最近改动并应用简化）。扩展源码原样复用官方 Pi 扩展 API，资源选择集中在 `scripts/pi-extension-sources.ts`，dev 与 release 共用同一 builder，公共资源的 ID/版本/路径/sha256 逐字节一致。新增 `pnpm test:pi-resources` 门禁。

### 说明

- 新资源**不会自动为存量 Pi Profile 启用**：需在 Profile 中显式勾选；未启用时行为不变。
- Bundle 只包含扩展资源；Skills、Prompt 模板与主题仍不随包加载。
- 扩展在网页中的能力仍受既有边界约束（不支持任意 TUI、Session 替换与 Runtime reload）；`/simplify` 会读取项目 git diff 并触发一次 Agent 工作，因此在 `supervised` 模式下其工具调用同样需要逐次批准。
- 扩展的构建期来源（自有源码 / vendor 进仓库的第三方源码 / 已固定版本的标准包）与各自受信程度见 [`docs/design/remote-pi-control-plane.md`](./docs/archive/design/remote-pi-control-plane.md) §12.1；vendor 第三方源码时许可原文随 Bundle 复制。

## [0.18.2] - 2026-10-10

**重新发布 0.18.x 的内容，并修复导致 0.18.1 发版失败的构件行尾漂移。**

> 0.18.0（drain 等待 Job 收敛超时）与 0.18.1（preStart 迁移摘要不符）两次发版均失败、**从未部署**（生产保持 0.17.1，客户端未被触碰）。按「同一版本号不得复用」改用 0.18.2。

### Breaking

- **Azure Provider 改名**：上游 1.0.3 将 `azure-openai-responses` 重命名为 `azure`。存量 Pi Profile 若引用旧名，升级后该模型会落入不可用集合（`unavailableModels`），需在 Profile 中重新选择 Provider。其余能力与数据均向后兼容（无协议变更、无 schema 迁移）。

### 变更

- **Pi SDK `0.86.0` → `1.1.0`**（`pi-coding-agent`、`pi-agent-core`、`pi-ai` 同步；`packages/client` 与 `packages/frontend` 均为精确版本）。已核验构建期自检断言的 SDK 导出、`AgentSession` 方法面与 `ResourceLoader` 选项面在 1.1.0 上均存在；`noExtensions: true` 仍会排除 0.99 起新增的内建扩展（`mcp`/`codemode`/`tool-search`/`llama.cpp`），工具面不会被意外放大。
- **会话 `context_edit` 条目显式处理**：会话读取器只呈现原始历史（ADR-0031 定位），现为显式分支，不再依赖 `default` 兜底。
- **事件边界锁定**：`agent_settled.aborted`（1.1.0 新增）不进入 VCPDeck 投影协议；新增的 `agent_before_settle` 与带边界字段的 `turn_end` 按既有兜底语义处理。
- **测试夹具**：纯图片 Prompt 用例改用 8×8 真实尺寸 PNG（1.1.0 对 1×1 退化图会判为无法缩放）；新增 SDK 版本防漂移守卫。

### 修复

- **发布态图片链路静默失败**：1.1.0 起 SDK 的图片处理改走 Photon WASM 管线，而 Client 发布时把 SDK 打成单文件；`@silvia-odwyer/photon-node` 一旦被内联，其 wasm 定位失效，**所有图片会被静默替换成省略提示**（无错误码、无审计）。现将该包同时加入 SDK 单文件打包的 `external` 与 `EXTERNAL_DEPS.client`，并在 `verifyPiSdkBundle()` 增加构建期断言（发布构建即拦截），另加回归门禁 `scripts/pi-image-pipeline.test.ts`（含内联对照组，防止门禁退化为永真）。
- **分离子进程持有 Job 管道导致 Job 永久 `running`**：脚本用 `Start-Process` 分离出的长驻子进程（redis/java/vite 等）会继承 Job 的 stdout/stderr 管道并长期持有，于是脚本几秒就退出、Job 却永远不结算 —— 占住该 Client 的并发槽，且让发布 drain 永远等不到收敛（0.18.0 发版失败的直接原因）。现以 `exit`（进程本体退出）为准 + 1s 有限输出排空窗口，`close` 先到则仍立即结算。
- **孤儿 Job 在服务端无收敛路径**：客户端回答 `JOB_CANCEL_FAILED`（Job not found）时，服务端只把它转发给浏览器、不用来终结 Job，于是这类 Job 在 API 上也无出路。现按 `error` + `JOB_ORPHANED` 收尾，并复用 `onFinished` 推进该 Client 的待派发队列。
- **发布构件迁移 SQL 行尾漂移导致 `preStart` 拒绝执行**：构件把 `migration.sql` 原样拷成 `agent-session-migration.sql`，而迁移脚本按 `sha256(SQL)` 与库里 `AgentMigration.sqlDigest` 比对（记账值对应 LF）；在 `core.autocrlf=true` 的机器上工作区副本是 CRLF，摘要不匹配 → `preStart` 判定「库与部署不一致」并拒绝，发版失败（0.18.1 的直接原因）。现拷贝时显式归一行尾为 LF，并加构建期断言；已核验构件内 SQL 的 sha256 与生产记账完全一致。

## [0.17.1] - 2026-10-09

**重新发布 0.17.0 的内容，并修复导致其服务端自更新失败的原因。**

0.17.0 的双平台构件上传成功，但服务端自更新在 preStart 阶段失败并标记 `failed`，生产 Server 保持在 0.16.4、从未部署（失败发生在停止旧 Server 之前，无停机，也未触及数据库）。按「同一版本号不得复用」的发布规则改用 0.17.1 重新发布，变更内容见下一条目。

### 修复

- **发布构件的 Agent 迁移 preStart 无法执行（0.17.0 发版失败的直接原因）**：发布构件把 `prisma/` 摊平到构件根（`agent-session-migration.cjs` 与 `agent-session-migration.sql` 同在 `server/`），而脚本以 `__dirname/..` 作为 `@libsql/client` 的解析基准——源码布局下恰好是 `packages/server`，构件下却指向 `apps/<version>/node_modules`，而依赖实际在 `server/node_modules`，于是 preStart 以 `MODULE_NOT_FOUND` 失败。同一处还隐藏两个同类布局假设：迁移 SQL 与 `prisma.config.cjs` 的定位，以及 `main.ts` 启动断言自行拼接的 SQL 路径（即使 preStart 侥幸通过，Server 也会因找不到 SQL 而 fail closed）。
- 现在脚本**从自身所在目录**解析依赖，并把「迁移 SQL 在哪」「prisma.config.cjs 在哪」收敛为模块内按候选路径解析的单一实现，同时兼容源码布局与发布构件布局；`main.ts` 改用同一解析器，不再重复一份路径知识；SQL 定位失败时报出已查找路径，不再是裸 ENOENT。
- 新增回归用例覆盖**发布构件布局**（在仓库外用 junction 指向真实 `node_modules`，旧实现会立即 `MODULE_NOT_FOUND`）与两种布局的 SQL 定位，补上「只测过开发布局」的盲区。

## [0.17.0] - 2026-10-09

### 变更

- **Agent 会话、每轮执行与会话操作审计不再复用 Job（[ADR-0041](./docs/adr/0041-agent-session-run-and-audit-separation.md)）**：新增 `AgentSession`、`AgentRun`、`AgentAuditEvent` 三个独立实体，取代原 `agent.session` Job 承载的会话所有权、当前 Run 与人工完成语义。
  - **不再有「完成」动作**：会话是长期入口，只有「归档 / 恢复」；归档只整理入口，不结算当前 Run、不删除远端对话，新 Prompt 会自动恢复会话。
  - **每轮自动结算**：每次 Prompt 创建独立 `AgentRun`，由权威执行报告结算为 `succeeded` / `failed` / `aborted`（带安全错误码），终态不再重新激活。某轮失败不再让整个会话变成「错误态死胡同」，可直接继续下一轮。
  - **审计与 Job 分离**：「Agent」页新增执行历史与会话操作审计（分页、只读、无正文）。已覆盖会话创建、导入、重命名、归档、恢复、删除（区分「已请求 / 成功 / 失败」）与执行模式变更；导入逐条结果新增可选 `sessionId`，Server 据此登记会话并记导入审计（旧 Client 缺省该字段时照常导入，只是不登记）；Server 只保存会话所有权、控制态、Run 摘要（发起者/执行时间/状态/安全错误码）与会话操作审计，仍**不**持久化 prompt、回复、thinking、图片正文、扩展输入、工具参数或工具输出，本次也不引入逐工具审计。
  - **普通 Job 页面不再出现 Agent**：Job 列表、统计、取消与 drain 等通用控制不再包含 Agent；`ServerDrain` 同时等待普通 Job 与 `AgentRun` 收敛，避免发布在活跃 Agent 回合上直接切换。
  - **协议升级 `PI_SESSION_PROTOCOL_VERSION = 4`**：请求、事件与会话状态报文移除 `jobId`；原 `complete` 端点保留安全拒绝（不静默映射为成功或归档）。v4 与旧协议双向不兼容，Server/Client 必须整套升级。
  - **迁移与回退**：Server 启动前执行显式 Agent migration，旧模型仍存在活跃回合或未确认删除预约时直接阻塞（不伪造终态）。升级前必须停收新 Prompt、按旧协议结算或安全终止活跃 Run，并备份数据库与 Storage。该迁移是 **expand-only**（只新增表与字段，不删除/改名/收紧既有字段），因此**回退只需切回旧 binary**，旧版本可继续读写同一数据库，无需恢复备份；回退代价是新模型产生的 Run/审计在旧控制面不可见，且旧版本会重新看到迁移时刻意保留的 `agent.session` Job 行（不要用旧版本执行 `prisma db push`）。操作步骤见 [deployment](./docs/deployment.md) 第 6.1 节。

## [0.16.4] - 2026-10-08

### 修复

- **frp.reconcile Job 不再永久 running（生产孤儿 539da971）**：该 system Job 的唯一终态出口是 Client 结果回报（`handleLocalResult`），但其内部有多个守卫静默 `return` 不结算；`finishCycle` 与停机清理（`onModuleDestroy`）也只删周期不结算在途 Job；DB 里的 `timeout` 字段更是写了没有任何代码消费。任何一环时序错开（发版停机窗口恰逢 Client 重连触发 reconcile 即可），Job 就成为永久 running 的孤儿——占用运行统计、且会挡下一次发布的 drain 等待。现在加**三层防御**：① 后台扫描兑底（每 60s 结算所有 running 超过 `timeout` 预算的 reconcile Job，唯一能覆盖所有静默路径的层）；② `onModuleDestroy` 停机清账（结算在途 Job，避免重启后孤儿化）；③ `finishCycle` 防御性结算（从「调用方保证已终局」的隐式约定变为显式保证，幂等）。生产存量孤儿已结算修正（映射早已确认 active，仅账面）。新增兑底扫描测试组并做 RED 验证。

## [0.16.3] - 2026-10-07

### 修复

- **发布失败后 Server 不再永久拒绝派发 Job(2026-10-07 生产事故)**:`ServerDrain.drain()` 超时后原先只抛错、**不解除内存闸门**,而 `JobScheduler.tryDispatch` 据此拒绝派发、编排器失败路径又只 `markFailed` 从不重启 Server —— 一次失败的发布就让 Server 进入只有重启才能恢复的降级态,所有新 Job 静默卡在 `pending`。现在 drain 的**任何失败出口**(超时、DB 查询异常)都会在 `finally` 中恢复派发;编排器在 drain 成功后的后续步骤(`broadcastShutdown`/`applyUpdate`)失败时也会显式 `release()` —— 进程不死则闸门常在,闸门必须随失败一起解除。成功路径语义不变:闸门保持到 `applyUpdate` 接管前,停止窗口内仍拒绝新 Job。新增回归用例锁定超时/异常/编排器失败三条路径与「成功后保持闸门」不变量。

## [0.16.2] - 2026-10-07

### 修复

- **Pi 会话处于运行错误态时，输入框不再是无出口的死胡同**：错误态下输入框被禁用，但「标记完成」入口原先只存在于右栏「运行详情」的「状态」分区；而 agent 对话布局下右栏被**强制隐藏**（`agentChatLayout ? "hidden" : …`），用户必须先点「详情」打开抽屉才能脱困，界面看起来像坏了。现在错误态会在**输入框上方直接渲染提示与「标记完成」按钮**（仅在会话属主时渲染，观察者仍看不到），占位文案同步改为指向该入口。行为不变：仍走同一个 `completeSession`（有活跃 run 时先中止再收敛，并清除 `errorCode`/`errorMessage`）。

## [0.16.1] - 2026-10-07

**重新发布：[0.16.0] 的构件内容与本版完全相同，未做任何代码改动。**

0.16.0 的双平台构件上传成功，但服务端自更新在 drain（排空运行中 Job）阶段超时失败并标记 `failed`，生产 Server 保持在 0.15.1、从未部署。失败原因与本次改动无关：目标环境存在一条 2026-10-03 创建、状态永久停在 `running` 的 `agent.session` Job（即下述「扩展命令跑完后项目锁泄漏」的产物），drain 因它永不收敛。按「同一版本号不得复用」的发布规则改用 0.16.1 重新发布，变更与修复内容见下一条目。

> 运维提示：`ServerDrain.drain()` 超时后只抛错、不解除内存闸门（`server-drain.ts`），而 `JobScheduler.tryDispatch` 会据此拒绝派发（`job.scheduler.ts`），因此该次失败会使 Server 进入「拒绝新 Job」的降级状态，直至进程重启；该缺陷不在本版修复范围内，另行跟踪。

## [0.16.0] - 2026-10-07

### 变更

- **Pi 工具执行语义改为两模式（ADR-0039）**：删除逐工具三桶（`allow/confirm/deny`）与 Approval/Auto/YOLO 三模式，改为 `supervised`（含读取工具在内每次调用需人工批准）与 `automatic`（直接执行当前 Runtime 实际注册的工具）。同一 `bash` 既能查询也能破坏，按工具名分类无法提供等价安全保障；扩展工具接入也不再需要逐工具配置。协议版本升级：RuntimeSpec v5、SessionJob v3、host bridge v3、`vcp.tool-policy` resource v3。存量 Profile **不静默扩权**：旧 `yolo` 迁为 `automatic`，旧 `approval`/`auto` 置为待确认状态，须由操作者在 Profile 页经专用端点显式确认（带版本 CAS，冲突返回 409）；活跃 Run 内不热切换。
- **受信 Pi 扩展的网页交互（ADR-0040）**：网页可发现并调用当前会话实际注册的扩展斜杠命令（仅投影调用名与描述，不回显本地来源路径，不含 Skills/Prompt 模板）；未知命令明确拒绝、绝不退化为普通 Prompt；命令与 Prompt 同样由 Server 接纳 Run，复用项目互斥与结算链路。通知与持续文本状态接入网页：status/widget/title 按会话保存有界快照（超限拒绝而非静默截断），重连时拉取最新快照，晚到的旧状态不会覆盖新状态；扩展编辑填充仅由用户显式应用或忽略，UI 不自动发送；扩展文本以纯文本展示，不执行 HTML/脚本或终端控制序列。

### 修复

- **扩展命令跑完后项目锁不再泄漏（`Project has an active turn`）**：Client 的 supervisor 只为 `agent.prompt` 建立活动回合，`agent.command` 的 `activeRun` 恒为 `null`，导致它的终态分支整段被跳过、结算回退用的 `terminalCwd` 永不写入。Server 30 秒宽限期后的结算查询不带 `cwdRef`、只能按 `jobId`+`runId` 回退定位，于是拿到 `PI_SESSION_NOT_FOUND`；该失败被静默吞掉（`if (!response.ok) return`），Job 停在 `running`，而项目锁是 Server 进程内存态，**只有重启才清**。表现即：执行过一条扩展命令后，同项目后续任何操作（**包括新建会话**）全部撞 `PI_PROJECT_BUSY`。现在命令与 Prompt 共用同一套运行建立/结清动作集，新增回归用例锁定「无 `cwdRef` 的结算查询仍能定位」。

- **Git SSH 分发状态在 Client 重连后不再卡在「待同步」**：`REGISTER` 处理原先先下发 install、后回注册 ack，而 Client 的 Git SSH 桥只处理 ack 之后的指令（fail closed），导致每次重连后的首次 install 被静默丢弃、回执永不产生——能力从不可用恢复、换代或断线收敛后，目标会永久停在 `pending`（密钥实际在盘且已生效，仅状态不收敛）。现在先回 ack 再下发，状态可正常收敛到 `installed`；新增回归用例锁定命令收发顺序。

## [0.15.1] - 2026-10-02

### 修复

- **Windows 系统 OpenSSH 被误报为 Git SSH 不可用**：Client 版本探测现在识别 `OpenSSH_for_Windows_X.Y`（仍要求 >= 7.6 才允许 `accept-new`）；此前只有系统 OpenSSH、没有完整 Git for Windows 安装的机器即使受管私钥已落盘，也不会生成 `ssh_config` 或为 Job/Terminal/Pi 注入 `GIT_SSH_COMMAND`。修复后需更新并重新注册 Client 才会上报可用能力；Git 服务是否接受公钥仍须独立验收。
- **能力不可用仍能获发私钥并显示「已安装」**：Server 现在在新选机、换钥、断线收敛等所有 install 下发路径核对**当前 socket 的已注册 Git SSH 能力及协议版本**；未上报或不可用时不下发私钥并标记 `unsupported`，能力恢复并重注册后自动补发；清理指令不含私钥，仍允许下发。管理面遇旧状态「已安装」但 Client 上报能力不可用时，优先显示能力不可用；能力变化随轮询刷新，不重置操作者的选机草稿。

## [0.15.0] - 2026-10-01

### 变更

- **Git SSH 根密钥改为零配置自动生成（[ADR-0037](./docs/adr/0037-server-managed-git-ssh-key-distribution.md)）**：此前必须手工生成 base64 的 32 字节根密钥文件并配置 `VCPDECK_GIT_SSH_KEY_FILE`，否则「设置 → Git 密钥」的生成会直接以 `GIT_SSH_KEY_UNAVAILABLE` fail closed。现在首次生成时 Server 自动在**版本目录外**的数据根创建受限根密钥文件（`<VCPDECK_APP_DIR | Server 工作目录>/data/git-ssh/root.key`；POSIX 目录 `0700`/文件 `0600`，Windows 关闭继承并授权运行账户、SYSTEM 与 Administrators，收紧后回读校验当前账户仍可写），并发首次创建只产生一把密钥，重启与自更新后复用。显式 `VCPDECK_GIT_SSH_KEY_FILE` 仍然支持且**优先**，但只读，不可读时不自动回退也不另建。
- **根密钥故障不再可能静默换钥**：已有密钥记录而根密钥文件缺失、损坏或与既有密文不匹配时，生成与换代一律以 `GIT_SSH_KEY_UNAVAILABLE` 拒绝，且不重建文件、不新增数据库行；只恢复数据库而缺少对应根密钥无法解密既有私钥，因此两者必须**配对备份**。管理面错误只返回固定安全文案，不回显数据目录路径或原始 IO 异常。

### 安全

- **AES-256-GCM 解密显式限定 128 位认证标签**：`createDecipheriv` 现在传入 `authTagLength: 16`，与既有的 16 字节标签存储布局一致（对合法密文行为不变），避免退化为接受短标签并消除 Node DEP0182 弃用告警。

## [0.14.0] - 2026-09-30

### 新增

- **Git SSH 共享密钥集中分发（[ADR-0037](./docs/adr/0037-server-managed-git-ssh-key-distribution.md) / [ADR-0038](./docs/adr/0038-git-ssh-distribution-under-shared-psk.md)）**：Server 生成一组 Git SSH 密钥对并以 AES-256-GCM 加密保存，操作者把公钥在 Git 服务登记**一次**，即可向选定 Client 一键分发；Client 在 VCPDeck 数据根（`<VCPDECK_CLIENT_DATA_DIR>/git-ssh`，跨 Release 保留）安装受限副本，并只让 VCPDeck 启动的 Job、Terminal、Pi 及其子进程使用该系统密钥（不改整机或用户 `~/.ssh`）。主机公钥使用 `accept-new`：首次连接自动记录，已记录主机公钥变化时拒绝连接。控制台入口为「设置 → Git 密钥」（`GET/POST/PUT /api/git-ssh*`）与 SDK `gitSsh`。

### 变更

- **Git SSH 分发在共享 PSK 下仅以 Client ID 作运维目标（ADR-0038）**：选机只控制正常运维分发，**不构成每机身份认证**：持有共享 PSK 的机器可以自报已选 Client ID 取得私钥。取消选机只清理本地受管副本，**不代表 Git 服务已撤销访问**；可靠排除需要在 Git 服务移除旧公钥、轮换新密钥并只向仍受信机器重新分发。Service 端不提供任何读取私钥的入口。
- **新增 Server 环境变量 `VCPDECK_GIT_SSH_KEY_FILE`**：Git SSH 私钥的加密根密钥（base64 的 32 字节），必须位于 Server 进程外的受限文件（与 Pi 凭据根密钥分离）。缺失或非法时密钥生成与分发 fail closed，Server 启动与其它能力不受影响。

### 修复

- **Windows 上非 SYSTEM 运行的 Client 无法安装受管 Git SSH 密钥**：受管目录的 ACL 原先只授权 SYSTEM 与 Administrators，收紧瞬间就把运行账户挡在目录外，导致安装必然以 `GIT_SSH_INSTALL_FAILED` 失败（dev、PM2 用户态、手工启动等非 SYSTEM 方式均受影响），且被锁死的目录连清理与升级都会 `EPERM`。现在同时授权当前运行账户（账户名无法安全解析时不猜测，交由可写性回读 fail closed），并在收紧后回读校验当前账户仍可写。生产的一键安装仍以 SYSTEM 计划任务运行，行为不变。
- **受管私钥的落盘窗口**：原先先写私钥再收紧目录 ACL，私钥在窗口内继承父目录默认 ACL。现改为先收紧目录再落盘密钥，收紧失败时不留下任何密钥字节；版本指针仍最后提交，半成品不会被当成可用密钥。
- **重连后已安装的机器被误判为安装失败**：Server 在每次 Client 重连、重复保存分发范围时都会重发 install（用于自愈本地副本被删的机器），而 Client 对同版本安装有意拒绝，导致密钥完好的机器每次重连后变成「失败」且不自愈。Client 现在对「同版本且本地副本在位」幂等成功，更旧版本仍拒绝（防滚转不变）；副本缺失时仍重写以保留自愈能力。
- **服务端丢弃 Client 上报的 `capabilityDetails.gitSsh`**：`ClientInfo.capabilityDetails` 的读路径类型漏声明该字段，严格投影因此把已上报的能力静默丢弃，控制台无法反映机器的 Git SSH 支持情况。已补齐类型与投影分支；分发状态投影现在也会校验持久化值，未知状态不再输出契约外值。
- **Git SSH 面板不自动刷新**：分发是异步的（Client 回执、离线重连后补发），不刷新时安装失败会被长期「待同步」掩盖。现在每 3 秒轮询一次状态（不重置操作者正在进行的选机、不覆盖已有错误）。
- **SDK `gitSsh.get()` 在无密钥时返回 `undefined` 而非声明的 `null`**：现已在 SDK 侧归一化，使运行时值与类型声明一致。

## [0.13.2] - 2026-09-29

### 修复

- **Pi 活动回合启动期间不再误报空闲**：Worker 接纳 run 后，wrapper 创建、附件准备或 SDK 尚未置 `prompting` 的窗口里，`agent.state` 曾返回 `idle`（无 `runId` 的 CLI 查询直接读取磁盘，带当前 `runId` 的查询则读取尚未启动的 wrapper）。这可让 CLI 提前返回空回复，也可让 Server 在打开会话时将仍在运行的 Job 错误结算为 `idle`，允许前端发送下一条，随后被 Client 正确持有的项目锁以 `PI_PROJECT_BUSY` 拒绝。现在活动 run 的状态查询立即报告非空闲；历史/不匹配 run 的隔离不变。0.13.1 的终态锁回收修复没有消除此启动窗口问题。

## [0.13.1] - 2026-09-29

### 修复

- **Pi 项目锁终态处理与陈旧锁回收（`PI_PROJECT_BUSY`）**：客户端 supervisor 过去只在收到 `agent_settled`/`prompt_error` 且 jobId+runId 匹配时释放项目锁；现与 Worker/Server 对齐，将 `prompt_done` 也作为终态，并在拒绝新 prompt 前向 Worker 核实持锁 run 是否已经结束。**这只修正终态/陈旧锁路径，不保证消除所有第二条发送被拒的情况**：0.13.1 部署后的复测仍复现 `PI_PROJECT_BUSY`；后续排查发现活动 run 在启动窗口的 `agent.state` 可能误报 `idle`，见「未发布」修复。

## [0.13.0] - 2026-09-29

### 修复

- **Pi 不再因目标机器环境差异被永久禁用（[ADR-0036](./docs/adr/0036-pi-sdk-single-file-and-shell-capability.md)）**：带实时扫描的目标机上每个文件首次打开约 19.6ms，而 Release 的 Pi SDK 是真 `node_modules`（约 2,400 个 ESM 文件），冷加载达 47.8s，稳定超出探测上限，机器被记为 `PI_CLIENT_UNSUPPORTED` 且绑定后无法恢复。现在 Pi SDK 以**单文件产物**发布（`define PI_BUNDLED_NODE=true`，自带 package.json；扩展与插件运行时 `import` Pi SDK / `typebox` 解析到内存模块，不依赖目标机 node_modules），探测只付一次文件打开，实测 0.36–0.5s。
- **缺 Git Bash 不再等于不能用 Pi**：Windows 上 Pi 的 `powershell` 与 `bash` 是并列内置工具，此前缺 bash 会整机禁用（实测影响 2 台机器）。现在 shell 缺失只影响 `shellKind` 与会话工具集合：Windows 默认可用 PowerShell，检测到 Git Bash 才额外提供 `bash`；shell 由 VCPDeck 自己做绝对路径解析（补上 `%ProgramFiles(x86)%\Git` 与 `%SystemRoot%\System32\WindowsPowerShell\v1.0`），启动时前置到进程 PATH 并把 bash 路径注入 Pi 内存 settings，不再依赖被裁剪的 PATH。
- **Pi 探测失败不再粘滞，且保留真实原因**：worker 失败结果不进入进程内缓存（此前一次抖动会持续到进程重启）；子进程崩溃、启动失败与超时现在是三个不同消息（此前崩溃伪装成超时）；Server 不再把 Client 上报的 `PI_NODE_UNSUPPORTED` / `PI_BASH_NOT_FOUND` / `PI_RUNTIME_UNAVAILABLE` 统一覆盖成 `PI_CLIENT_UNSUPPORTED`，`/agent/runtime` 页面也会显示对应中文说明。

## [0.12.0] - 2026-09-28

### Breaking

- **Pi Session Job 协议升到 v2 并要求 Run 携带执行模式（[ADR-0034](./docs/adr/0034-pi-session-execution-mode-override.md)）**：`PI_SESSION_JOB_PROTOCOL_VERSION` 由 1 升到 2。`agent.prompt` 现在必须携带合法 `executionMode`（`approval | auto | yolo`）且拒绝未知 payload 字段；Session Job 快照新增 `executionModeOverride`（会话覆盖值，空表示跟随 Profile）与 `effectiveExecutionMode`。仍停留在 v1 的 Client 不理解这些字段，必须与 Server 同步升级，不得静默回退到 Profile 模式。

### 变更

- **Agent 对话可直接粘贴图片，并支持纯图片消息（[ADR-0035](./docs/adr/0035-pi-image-only-prompt.md)）**：输入框内 Ctrl+V 粘贴图片与「添加图片」共用同一上传通道，草稿带缩略图、上传/失败状态与移除入口；**文本为空时只发图片**，界面不会偷偷补一句提示词。服务端在创建 Run 之前校验图片引用（同一 Client、`pi_prompt`、已完成、未过期且 sha256/大小/MIME 与库内一致，客户端提交的下载链接一律废弃换成即时签发的临时凭证），空文本无图、上传中、失败、过期或超限都会被拒绝且不产生孤立 Run。同名图片各自独立，切换会话后晚到的上传结果不会写入新会话草稿。线格式与协议版本不变：同代旧 Client 遇到纯图片请求会以 `PI_PROTOCOL_INVALID` 明确拒绝，Server/Client 同步升级后该能力才可用。
- **Agent 对话页面重新排版**：左栏改为不套卡片的平整项目/会话导航（添项目、新建任务、置顶、移除、删除会话、添加图片、发送全部改为图标按钮，保留悬停提示与无障碍名称）；中栏去掉重复边框，新增一条会话标题栏与居中的空态，消息列限制最大宽度；模型/思考等级/执行模式从输入框上方那条设置栏收进 composer 底部操作行，YOLO 风险提示仍在选中时可见。全局导航与机器工作区的会话树、重命名/删除与 Owner 限制不变。

- **本地 dev 自动生成 Pi 凭据根密钥（`pnpm dev` / `pnpm dev:all`）**：Pi Provider 凭据的根密钥此前必须手工生成文件并配 `VCPDECK_PI_CREDENTIAL_KEY_FILE`，否则保存 Provider 直接以 `PI_CONFIG_UNAVAILABLE` fail closed，无法做 Agent 对话的本地集成测试。现在两个 dev 入口会先跑 `scripts/ensure-dev-pi-credential-key.cjs`：未配置时在 `.tmp/dev-secrets/pi-credential.key` 生成 base64 的 32 字节密钥（POSIX 0600）并写入 git-ignored 的 `packages/server/.env`（缺该文件时先从 `.env.example` 复制）。**已有密钥一律复用、绝不覆盖**；`.env` 指向其它路径时只告警不猜不改；显式环境变量优先。生产仍必须提供 Server 进程外的密钥文件，安全校验未放松。

- **`/agent/chat` 改为「机器 → 多项目 → 会话 → 宽屏聊天」**：左栏为当前浏览器按机器隔离的最近项目索引（可折叠/展开、置顶、移除，仅改本地列表，不删除远程目录或会话），项目行可直接新建任务并立即打开空会话；展开项目按「今天 / 最近 7 天 / 更早」加载该项目的会话并按修改时间倒序，删除会话需确认；切换项目/会话/机器会清理旧草稿、附件与订阅以避免串上下文。
- **会话级执行模式覆盖**：会话参数控件整合模型、思考等级与执行模式，菜单显示服务端确认的覆盖值与有效模式，「跟随 Profile」表示清除本会话覆盖；Owner 可在会话空闲时切换，运行中、断线或状态不可确认时一律拒绝；YOLO 显示跳过 Tool Policy 的风险提示。选择结果跨刷新保留，Profile 默认变更只影响未覆盖会话。
- **输入区与布局**：Agent 对话的对话区占主要宽度，运行状态、队列与标识仍通过「详情」按需查看；窄屏左右内容继续由抽屉进入。机器工作区 `/machines/:id` 的 Pi 入口保持原有会话树、重命名/删除与 Owner 限制不变。
- **左侧导航改为 Drill-down 层级**：一级全局导航与模块二级导航在侧栏**原位互斥**（不再并排），层级完全由 URL 派生；一级状态不显示「返回全局导航」，进入模块后才出现，窄屏横向导航以同一入口为首项。
- **`Pi` 更名为 `Agent` 并上移到「概览」之下**，机器详情的 `Pi` tab 与独立的 `Pi` 配置页合并为该模块的「对话 / Profile / Provider / Client 运行时」四项；机器卡片保留「Agent 对话」快捷入口。对话需先选择机器（离线或 Pi 能力不可用的机器不可选并标出原因），选择结果写入 URL，刷新与深链可保持。
- **「存储」并入「设置」模块**，成为其二级项（`/settings/storage`）。
- 旧链接 `/pi/*`、`/storage`、`/machines/:id/pi` 自动重定向到对应新位置；`/settings/tokens` 等既有路径不变。

### 文档

- **纯图片 Prompt、粘贴上传与 Agent 布局落进 Current 文档**：新增 [ADR-0035](./docs/adr/0035-pi-image-only-prompt.md)，`docs/design/remote-pi-control-plane.md` 新增 §14.3（纯图片组合校验、服务端权威引用、SDK 验证与 fail-closed 语义）并更新 §14.2 的布局说明，`docs/protocols.md` 与 `docs/compatibility.md` 同步图片组合规则与混合版本行为。

- **会话级执行模式覆盖与 Agent Chat 布局落进 Current 文档**：新增 [ADR-0034](./docs/adr/0034-pi-session-execution-mode-override.md)，`docs/design/remote-pi-control-plane.md` 增加 §14.2（覆盖值权威、Owner/空闲门槛、Run 固化、Client wrapper 换代），`docs/compatibility.md` 与 `docs/protocols.md` 同步 Session Job 协议 v2。

- **运维手册补充监管进程与配置来源规程**（`docs/operations.md`）：PM2 托管 Launcher 卡在 `online / pid N/A` 的成因与恢复（`pm2 delete` + `start`，该状态下 `pm2 restart` 是空操作）、`launcher.env` 与 PM2 快照的环境变量优先级与 `pm2 save` 落盘核对、开机自启单元检查（`is-active=inactive` 属正常）；`deployment.md` §4.6 同步补充约束，§2 增加「变更监管进程前必须具备带外通道并完成只读检查」的前置规则。

## [0.11.1] - 2026-09-25

### 修复

- **明文 HTTP 部署下 Pi 面板发送消息无响应**：`crypto.randomUUID` 只在安全上下文（HTTPS / localhost）可用，此前发送路径直接调用它，在 `http://<ip>:3001` 下抛 `TypeError: crypto.randomUUID is not a function`，消息发不出去。现统一走 `@/lib/utils` 的 `randomUUID()`，缺失时退回 `getRandomValues` 按 UUID v4 规则拼装。
- **明文 HTTP 部署下复制按钮失效**：`navigator.clipboard` 同样只在安全上下文可用，FRP 映射公网地址与 Client 安装命令的复制按钮在 IP 访问时直接抛错。现统一走 `@/lib/clipboard` 的 `copyText()`，缺失时退回隐藏 textarea + `execCommand("copy")`（失败仍抛出，不假装复制成功）。远程桌面的“发送本地剪贴板”在不可读取时改为明确提示需 HTTPS 或 localhost 手动粘贴。

## [0.11.0] - 2026-09-24

### Breaking

- **Pi 工具执行模式（Profile 级 Approval / Auto / YOLO，ADR-0033）**：Profile 新增 `toolExecutionMode`。`approval`（升级前行为，也是数据库迁移与 API 缺省值）下 `confirm` 工具每次调用仍需人工批准；`auto` 下 `confirm` 直接执行，但 `deny` 与未配置工具仍被拒绝；`yolo` 跳过 Tool Policy 三桶判定，仅限当前 Runtime 已实际注册/加载的工具，且不加载未启用的 Bundle 资源、不绕过 Runtime 或 OS 权限。管理界面新增工具执行模式选择（新建 Profile 默认“自动执行”，YOLO 需显式选择并带风险提示），切模式不会改写策略三桶。
- **RuntimeSpec 协议升到 v4，且只下发 v4**：`PiRuntimeSpecV4` 强制携带 `toolExecutionMode`。上报 `runtimeSpecProtocolVersion < 4` 的 Client **不下发任何 Spec**（Pi 明确不可用，含仍停留在 v3 的 Client），需升级 Client 后恢复。
- **Tool Policy host bridge 与 `vcp.tool-policy` 资源升到 v2**：bridge 额外传递执行模式，Bundle 扩展按新的三模式决策矩阵执行；bridge 缺失、版本不符、模式缺失或非法时仍阻塞全部工具调用（`PI_POLICY_UNAVAILABLE`）。Bundle manifest 协议仍为 v1。
- **回退限制**：回退到只支持 v3 的 Server/Client 后，行为回到“`confirm` 每次审批”，无法保留 Auto/YOLO。

- **远程 Pi 的配置、凭据与模型策略改为 Server 权威，Client 不再读取目标机器用户 Pi**：Server 新增 Pi Profile / Provider 凭据（AES-256-GCM 密文 + `VCPDECK_PI_CREDENTIAL_KEY_FILE` 根密钥）/ Client→Profile 绑定与 `PiRuntimeSpecV1` 下发（`PI_RUNTIME_SPEC` / `PI_RUNTIME_ACK`）；Client 使用 VCPDeck 专属数据根（`VCPDECK_CLIENT_DATA_DIR`）与显式 SessionDir，`agentDir`、settings（纯内存）与凭据（内存注入）均不再来自 `~/.pi`。
- **项目本地 Pi 资源一律不加载**：移除项目信任交互与 `ProjectTrustStore` 使用；`.pi/extensions`、项目 settings、`.agents/skills` 不进入 VCPDeck 会话。
- **Pi SDK 升级到 `0.86.0`**（`@earendil-works/pi-agent-core`、`@earendil-works/pi-coding-agent`），版本事实改为运行时 `VERSION` 导出。
- **部署顺序要求 Server 先行**：新 Client 的 `PI_STATE` 会携带 `runtimeRevision` / `configState`，旧 Server 的严格 parser 会拒绝；跨隔离边界回退旧 Client 前必须禁用该 Client 的 Pi。
- **Pi 不可用语义变化**：不再因「本机无已认证模型」禁用，改为 `PI_CONFIG_UNAVAILABLE` / `PI_CREDENTIAL_UNAVAILABLE` / `PI_RUNTIME_SPEC_INCOMPATIBLE`；未就绪时拒绝需要 Worker 的动作且不回退本机 Pi。
- **Pi 模型元数据的权威改为 Client 运行时的 Pi 内置目录**：Provider 模型条目新增 `metadataSource`（`catalog` / `explicit`）。`catalog` 模型由 Client 用自身 SDK 目录按 `providerId + modelId` 解析真实上下文窗口、最大输出、成本、`compat`、`thinkingLevelMap` 与 `promptCache`；历史上写入的 `128000/8192/0` 占位元数据不再使用，它会直接篡改 Pi 的上下文压缩阈值与成本统计。自定义端点必须提供显式元数据与 Base URL，并在界面上标注为未确认。

- **Pi 工具策略默认拒绝**：Profile 新增 `allow`/`confirm`/`deny` 三桶（互斥）。`allow ∪ confirm` 作为 SDK 原生工具白名单下发，`deny` 同时进入排除面；**未出现在任何桶的工具不可用**。因此未配置策略的历史 Profile 在补齐基线前 Pi 实际不可用（有意 fail closed）。
- **`confirm` 的执行依赖随 Bundle 发布的策略扩展**：启用 `confirm` 的 Profile 必须同时启用 Bundle 资源 `vcp.tool-policy`，否则保存被拒绝（与执行模式无关；策略三桶须在切回 Approval 时立即生效）。

### Added

- **Pi 思考过程现在可见（实时流式 + 历史按需）**：
  - **实时**：`thinking_progress` 的 delta 本来就在流（单次 ≤ 16 KiB），现在当前回合的思考块**默认展开并随 delta 实时追加**（不再先要求点一次「展开思考」）；收到 `thinking_end` 后折叠为「已思考 N 秒」摘要，结算后保留（不再瞬间消失），用户随时可再展开。
  - **历史**：先前展开历史消息里的思考块只会看到红字「思考内容不可用」——历史投影只带 deferred 占位、正文不随分页下发，而 pi-web 渲染层默认去请求它自己的本地接口（VCPDeck 里不存在该路径）。现在由 Pi UI Adapter 注入取数实现，展开时经 `session.entryContent` 按需取回一次（与历史图片同一寻址/惰性模式，带缓存、失败不落缓存）；未注入或失败时仍旧显示不可用提示，**不伪造内容**。
  - **边界**：thinking 正文不落盘到 Server、不进 Job payload/result、不进日志与审计；实时正文只留在本轮内存状态里。vendored 渲染层的此次改动以 `scripts/port-pi-web-render.mjs` 的声明式补丁规则实现（重跑可重现、锚点缺失即失败），已在 ADR-0032 记为例外条款。

- **远程桌面新增显示源切换（UltraVNC `SetSW`）**：工具条提供「切换到下一屏」，向同一条 P2P DataChannel 写入 6 字节 RFB 客户端消息 `[10, 0, 0, 0, 0, 0]`，由目标机 VNC 服务端切换真实捕获源。实现只使用公开的 `RTCDataChannel.send`，不触碰 noVNC 私有字段；通道未 open 或会话已断开时不发送。
  - **使用前须知**：该状态属 winvnc **服务端共享**，一次切换会影响**其他正在查看同一台机器的会话**（已在面板上就地明示）。实测依据：在一条连接上切换会推送给所有已连客户端，新建连接也直接看到切换后的状态。
  - 同时由于同尺寸多屏无法区分是哪一块，本版**只提供循环式「下一屏」，不提供按屏幕编号选择**。

- **修复 Windows dev 崩溃（退出码 3221226505 / 0xC0000409）**：前端 `dev` 脚本改为 `node --no-maglev ./node_modules/vite/bin/vite.js`，规避 V8 Maglev JIT 在 Windows 11 build 26200（Node 24）上的已知原生栈溢出崩溃（Node issue #62260）；`--no-maglev` 仅影响 JIT 层级，dev 性能无感。
- **真实集成与浏览器实测修复集**（`pnpm test` + `pnpm dev:all` + Playwright 全链路实测发现）：① 修复 Server 两处启动级 DI 缺陷（`PiCredentialService`/`PiProviderService` 的测试注入参数缺 `@Optional()`，Nest bootstrap 直接失败，单测盲区）；② 修复机器级 `session.import.*` 在 Client supervisor 无路由（`resolveKey` 抛出 → 400 `PI_PROTOCOL_INVALID`），新增合成机器 entry 转发 + 非 Error 抛出不再丢失 message；③ 导入列表响应上限与 run 批量上限拆分（列表 `MAX_IMPORT_LIST_SESSIONS=2000`，真实 921 源不再 502；run 保持 ≤50）；④ **修复每次 Prompt 必失败**（凭据 lease 的 `ModelRuntime` 包络被当本体传给 SDK，`modelRuntime.refresh is not a function` → 新增包装解包 + wiring 测试强制真实 SDK 契约）；⑤ 前端 `prompt_error` 事件此前落入 default 分支导致永远卡"运行中"，现收敛为 idle + 错误展示；⑥ 扩展 UI 请求 `extensionId` 空串违反严格协议致 `agent/open` 400 无法打开会话，改用 `vcp.host-bridge` 并加 `parsePiAgentState` 契约测试，`openSession` 失败改为落 `state.error` 不外抛；⑦ 导入对话框列表 key 改用 `sourceLabel`（同名 `session.jsonl` 多目录会撞 key）。端到端实测：prompt → tool-policy 审批对话框 → 批准 → bash 执行 → 终答含原始输出，控制台零错误。
- **Pi 会话时间轴渲染升级为 pi-web 渲染层（Plan 3 / 阶段 F，ADR-0032）**：`examples/pi-web` 的消息渲染层原样拷入 `packages/frontend/src/pi-web/`（消息、Markdown/GFM/数学公式、代码 diff 与 apply-patch 预览、工具调用与结果卡、thinking 折叠、图片预览、ANSI 文本），上游 `.test.mjs` 与 MIT LICENSE 随行（`scripts/port-pi-web-render.mjs` 可重跑同步）。经 Pi UI Adapter（`pi-render-adapter.ts`）把 Shared DTO 投影为渲染模型 —— 换渲染器不改变 REST/SSE/Owner/Run 与 Session Job 语义（移植子树零协议 import 有门禁）；消息体外包 `PiRenderBoundary` 降级护栏，渲染异常回落原纯文本渲染，不阻断会话。Composer、会话列表与连接管理保持不变。新增依赖含 mermaid、KaTeX、react-syntax-highlighter（**bundle 显著增大为既定取舍**，懒加载后续再做）；图片占位因 DTO 无字节退化为标注文本（已知限制）。
- **旧会话显式导入（设计 §21.3 / ADR-0031）**：Pi 会话侧栏新增「导入旧会话」入口 —— 只读列出本机用户原生 Pi 会话的元数据摘要（不读正文、不改源、不跟随符号链接）→ 逐条显式预览（80 字符截断，带隐私提示）→ 勾选 + 二次确认 → 单向复制进 VCPDeck Session root（按同名文件幂等、副本可解析校验失败即清理）。新增三个 Pi action（`session.import.list/preview/run`，`sourceName` 只接受纯文件名防路径逃逸）、三条 REST 路由与三个 SDK 方法；Server 严格解析 Client 响应（不合法按 502、未就绪按 400）。零污染门禁扩展覆盖该链路。
- **Pi Resource Bundle 随 Client Release 发布**：`<app-dir>/apps/<version>/pi-resources/` 内含 `manifest.json`（`protocolVersion`/`bundleVersion`/`piSdkVersion` + 逐资源 `sha256`）与 VCPDeck 自有扩展。Client 从自身模块位置定位、严格解析并逐资源校验（拒绝绝对路径、`..` 与符号链接逃逸），校验失败**不上报 Bundle 能力且不加载任何资源**；Client 在 REGISTER 上报 `capabilityDetails.pi.bundle`（仅版本事实与资源 ID），Server 只引用 resource ID 并仅向兼容 Bundle 的 Client 下发 Spec。
- **Pi 工具策略与审批**：Bundle 资源 `vcp.tool-policy` 拦截 `tool_call` 执行 deny/allow，`confirm` 复用既有 Extension UI 审批链路**每次调用**审批；拒绝、取消与 30 分钟超时一律判定为拒绝并返回稳定错误码（`PI_TOOL_POLICY_DENIED` / `PI_TOOL_POLICY_REJECTED`），会话继续。策略经进程内 host bridge 传递，**不落盘、不进环境变量**（`bash` 派生子进程会继承环境变量）；桥接缺失或版本不符时阻塞所有工具调用（`PI_POLICY_UNAVAILABLE`）。本阶段不持久化审批审计。
- **Pi Provider 一次接入**：管理界面只填 名称 / 协议 / Base URL / API Key，`Runtime Provider ID` 由名称派生（高级可改）；「拉取模型」列出远程 `/models` 的候选模型（可按 ID/名称搜索，滚动容器内展示），**只有勾选的模型**才进入 Provider 目录并保存，未勾选的不配置也不落库；元数据编辑器按需展开，默认不平铺。Provider + 模型 + 凭据在同一事务内创建，不再需要先建 Provider 再单独建凭据。凭据列表保留指纹展示与撤销。
- **Pi 模型发现双路径**：`POST /api/pi/providers/discover-models` 对未持久化的目标做只读发现（API Key 只用于该次请求，不入库、不入响应、不入日志），`POST /api/pi/providers/:id/discover-models` 复用已保存 Provider 的加密凭据；两者返回建议元数据来源与 SDK 版本，依据 Client 注册时上报的内置 Provider ID 列表。
- **Google 协议模型发现**：`google-generative-ai` 现在解析 `models/<id>` 形式的目录与 `displayName`（此前直接报「尚未实现」）。
- Pi Profile / Credential / Client 绑定的 REST API、SDK 与「Pi」独立管理入口；凭据响应只含安全元数据，明文永不回显。
- **Pi Profile 的 Provider 关系改为凭据驱动**：默认 Provider 只能从 Profile 已关联的有效凭据中选择；未关联凭据时禁止保存 Profile。
- `PiRuntimeSpecV1` 严格 parser 与就绪门控（`PI_READ_ACTIONS` / `PI_WORKER_ACTIONS` 划分）、revision 换代（活跃 Run drain 后重建 Worker）。
- native Pi 零污染门禁测试：预置用户 `~/.pi` 后全流程递归清单与内容 hash 保持 0 created / 0 modified / 0 deleted。

### Fixed

- **Pi 时间线：思考块与 Process Details 的位置错误**：实时思考块原本渲染在所有回合组之前（时间线顶部的一次全局渲染），空闲后还会永久残留、跨轮甚至跨会话保留；首条 user 消息之前的非 user 消息会被开成孤立组，让 `Process Details` 渲染到提问气泡**上方**。现在实时思考块位于本轮回合内部（提问气泡之后、Process Details 之前）并在流式期间默认展开；前置残段并入随后的第一个回合；结算后保留「已思考 N 秒」摘要。

- **Pi 模型下拉为空（配置了模型也显示「暂无可用模型」）**：Client 的 `models.list` 返回模型数组，Server 控制器却按 `{ models: [...] }` 包壳取值，得到 `undefined` → 接口 200 空响应、前端静默拿到空列表。改为直通返回并补契约测试（同时修 Pi 运行时状态里 `providers` 恒为 `[]`：`setDesired` 会清空摘要，登记顺序颠倒）。
- **选择盘符根（项目根的 `relativePath` 为空串）时所有 Pi 请求 400**：共享严格解析器要求 `cwdRef.relativePath` 非空，而前端项目根/盘符根一贯用空串表示、Client 侧解析也支持空串（等价 root 自身）。现在允许空串并补测试。

- **机器 Pi 工作台右栏适配**：运行详情栏改为 ≥1280px（`xl`）显示、≥1536px（`2xl`）加宽，窄于 1280px 时收进「详情」抽屉，避免中窄屏下固定 280px 侧栏把对话区压到 180–460px；模型下拉在无可用模型时显示占位文案「（暂无可用模型）」并回显当前模型，不再是一个空白输入框。

- **裸跑 `pnpm dev:all` 即可让 Pi 就绪**：新增 `scripts/ensure-dev-app-layout.cjs`（在 `.tmp/devapp/apps` 建到 `packages` 的链接）与 `scripts/dev-client.cjs`（以该目录作为 `VCPDECK_APP_DIR` 启动 Client），dev Client 的 `dev` 脚本接入两者。此前 dev 必须手工设置 `VCPDECK_APP_DIR` 并自建布局，否则 Client 上报不了 Bundle、需要资源的 Profile 一律未就绪；显式设置 `VCPDECK_APP_DIR` / `VCPDECK_CLIENT_DATA_DIR` 时仍以调用方为准，发布安装布局不受影响。

- **Pi Client 运行时绑定「无响应」**：Profile 绑定成功后若目标 Client 未上报已校验的 Pi Resource Bundle（例如未按发布布局启动的 dev Client），Server 现在登记 `PI_BUNDLE_UNAVAILABLE` 并在 `/pi/runtime` 明确显示「目标机缺少所需资源 Bundle」；凭据集合不覆盖 Profile 时同理登记 `PI_CREDENTIAL_UNAVAILABLE`，不再只显示「未就绪（等待 Server 下发配置）」。
- **重复 Client 连接不再让 Pi 卡死、也不再让 Client 从列表消失**：同一 clientId 存在多个连接（残留 Client 进程等）时，后注册者接管注册表；其断开时绑定切给存活连接、恢复该连接自身能力并重新下发，同时保持该 Client 在线（不再被同 ID 的幽灵连接置为离线导致界面无可用 Client）；只在最后一个连接断开时置离线并清空登记；切换时输出重复连接告警日志。

- **不兼容 Client 的 Pi 状态不再被覆盖成「等待下发配置」**：协议版本不足的 Client 现在既不收到 Spec 也不登记 desired，保留注册时写入的 incompatible 原因，便于定位。
- **绑定 Profile 后 RuntimeSpec 下发必然失败**：Server 的 `getRuntimeSnapshot()` 按表行 id 解析 `runtimeProviderId`，导致已落库的 Client→Profile 绑定在下发时抛 `Provider "…" 不存在`，界面只显示「绑定更新失败」（绑定已写入，下发未生效）。现在按 `runtimeProviderId` 解析，缺 Provider / Provider 未就绪时仍然 fail closed。
- **Pi 保存失败时只显示通用文案，掩盖真实原因**：Provider / Profile / Client 运行时三处把服务端精确原因替换为通用提示（例如根密钥未配置被显示成「请检查协议、端点与 API Key」）。现在带稳定 `code` 的服务端脱敏 `message` 直接展示，仅网络错误回退中文兜底；同时修正 Provider 表单失败也清空 API Key、Profile 面板静默丢弃未配置模型行两个行为缺陷。
- **`.env.example` 未记录 `VCPDECK_PI_CREDENTIAL_KEY_FILE`**：新环境无法发现该配置，首次保存 Provider 会以 `PI_CONFIG_UNAVAILABLE` fail closed。示例文件现在给出变量用途与密钥生成命令（不含真实密钥）。

## [0.10.5] - 2026-09-20

### Fixed

- **Windows 旧目录被未知目录句柄锁定时，递归删除与同卷改名都会失败（`EPERM` → `EBUSY`）**：安装器现在以 Server 的旧 Client ID 在线状态作为最终安全门槛。仅当本机无旧 PM2 进程且 Server 明确返回 `online:false` 时，才保留锁定的历史目录、删除旧安装状态权威并继续 SYSTEM 安装；旧 Client 在线或状态查询失败时仍 fail closed，避免同一 Client ID 启动双实例。不额外终止未知进程，也不删除锁定目录内容。

## [0.10.4] - 2026-09-20

### Fixed

- **Windows 旧 Client 已无 PM2/相关进程且 ACL 正常时，大型历史 `node_modules` 仍可能让 Node `rmSync` 折叠为根目录 `EPERM`**：已验证的旧 `launcher-client` 若无法直接递归删除，安装器现在将它原子改名为同级唯一 tombstone 并继续 SYSTEM 安装，使新安装不再依赖历史缓存即时清空。隔离只作用于通过 Client ID、Server Origin 和用户 `.vcpdeck` 路径校验的单一旧目录；改名也失败时仍 fail closed 并写诊断，不终止额外进程、不删除其他目录。诊断 ACL 查询改为根目录级，避免大型依赖树触发 `icacls` 输出 `ENOBUFS`。

## [0.10.3] - 2026-09-20

### Fixed

- **Windows Client 迁移删除旧目录失败时只显示裸 `EPERM`，无法定位真实占用者**：删除失败现在保留原始异常，同时将完整诊断写入 `C:\ProgramData\VCPDeck\Client\install-diagnostic.log` 并在控制台打印路径。日志包含完整 stack、迁移阶段、逐 PID `taskkill` 结果、清理后仍引用旧路径的进程、目录属性与 ACL，以及旧 PM2/SYSTEM 计划任务状态；不记录环境变量、PSK 或文件正文。诊断采集自身失败也不会覆盖原始安装错误。

## [0.10.2] - 2026-09-20

### Fixed

- **Windows 旧 PM2 Launcher 删除后孤儿 Client 仍锁定目录并报 `EPERM`**：迁移现在从已通过入口路径校验的 PM2 Launcher PID 出发，使用 Windows CIM 建立精确父子进程树，并以 `PID + CreationDate` 防止 PID 复用；删除 PM2 条目后只终止这棵树中仍为同一实例的进程。无关 `node.exe`、其他 PM2 应用和树外进程不会被终止；进程树无法确认或身份发生变化时 fail closed。
- **Alibaba Release 直传在 Provider 合并瞬时失败后无法恢复**：所有分片已上传但完成合并失败时，重跑 CLI 会复用持久会话；Provider 对已存在分片返回 HTTP 409 现在视为幂等冲突，CLI 继续计算本地全文件 SHA-256 并调用 Provider 完成合并。只有 Provider 确认完整分片且 Server 成功登记两个平台构件后才触发更新。

## [0.10.1] - 2026-09-20

### Fixed

- **Windows 旧 PM2 Client 使用自定义进程名时迁移删除目录报 `EPERM`**：迁移现在按已确认的 Launcher 入口路径识别旧 PM2 条目（兼容 `pm_exec_path` 直接指向 Launcher，或 Node 作为入口、Launcher 位于 `args`），并按实际进程名删除；不再只认固定 `vcpdeck-client-launcher`，避免旧进程仍占用 `~/.vcpdeck/launcher-client`。
- **Client 一键安装下载 Release 遇到瞬时 `fetch failed` 直接中止**：Release 与安装器下载现在对网络异常及 HTTP 502/503/504 最多尝试三次，并覆盖响应正文中途断流；仍保留 SHA-256 完整性校验。

## [0.10.0] - 2026-09-19

### Changed

- **远程桌面移除伪「左半/右半」显示器裁剪，并修复鼠标偏移**：旧实现的区域裁剪是在 noVNC 挂载点外层用 CSS 放大 + 反向平移实现，而 noVNC 用 `absX(x) = x / display.scale` 换算指针坐标、其 `display.scale` 只由**容器尺寸**决定，完全感知不到这层变换，导致指针坐标被二次缩放、误差随离原点距离线性增长（表现为「鼠标偏移过大」）。现已删除该裁剪层与整个 `screen-view.ts`，画面与输入重新处于同一坐标系，服务端送什么就原样展示。真正的按显示器切换需 VNC 服务端侧支持（如 UltraVNC 的 `SetSW`），属后续独立决策。
- **远程桌面不再提供「远端分辨率跟随」，永不发送 `SetDesktopSize`**：查看行为一律不得改变目标机显示设置（在物理 Windows 桌面上该指令等同于改物理屏幕分辨率）。`resizeSession` 在会话层硬编码为 `false` 且不再对外暴露开关。
- **远程桌面新增不影响远端的本地缩放**：提供「适应 / 1:1 / 125% / 150% / 175% / 200%」与逐档加减，倍率通过放大 noVNC 容器（`autoscale` 随容器尺寸变化）+ 外层滚动实现，只用 noVNC 公开能力，坐标保持正确。
- **远程桌面工具栏移出画面，并拆分「最大化」与「全屏」**：状态芯片与全部控件不再悬浮在画面上遮挡远程内容；页面内「最大化」用 fixed overlay（不进入浏览器全屏），「全屏」以「工具栏 + 画面」工作区为目标，因此全屏后控件仍可见可点，`Esc` 可退出。

## [0.9.3] - 2026-09-19

### Changed

- **远程桌面 Tab 可用性改造（不再需要自研协议、数据面无改动）**：保留 noVNC 作为 RFB 协议引擎，重做面板 UX 层。默认**只读**并可显式切换为可操作；画布高度自适应容器并提供「适配 / 1:1 / 滚动」三种查看模式（**完整显示优先、永不裁剪内容**）；默认打开 `resizeSession`（远端分辨率跟随窗口，可关）；新增画质档（低/中/高）与压缩档；新增剪贴板双向与 Ctrl+Alt+Del；新增「全部 / 左半 / 右半」区域裁剪（按显示器查看的降级实现，**不重连**）；连上后的断开不再静默，改为给出原因并按 1/2/4/8/15 秒退避自动重连（上限 5 次，用户主动断开/认证失败/端口拒绝不重试）；连续全黑时提示「未检测到活动显示输出」。抓屏引擎固定在目标机交互会话内的 VNC 服务端，见 ADR-0028。

### Fixed

- **coturn 一键安装脚本产出的 TURN 配置无法被 coturn 采纳，所有 TURN 中继分配恒返回 401**：`static-auth-secret-file` 在 coturn 4.6.x 中不存在（只有 `--static-auth-secret`），写进 `/etc/turnserver.conf` 会被判为 `Bad configuration format`，coturn 启动时拿不到 shared secret；同时 `generate_secret()` 直接调用 `base64`（默认每 76 列换行），88 字符 secret 被写成两行，使 coturn 与 Server 的 HMAC key 不一致。现在配置只保留 `use-auth-secret=yes`，secret 改由 systemd drop-in 在启动时以 `--static-auth-secret="$(cat /etc/vcpdeck/turn-secret)"` 注入（保持单一来源，避免轮换漂移）；`ensure_secret()` 会把历史多行 secret 归一为单行。生产已实测：coturn 4.6.1 `ALLOCATE` 成功并返回 relay 端口，浏览器强制 relay 时拿到 `typ relay` 候选并连接成功（面板显示「TURN 中继」）。

- **客户端原生 WebRTC 后端向 TURN 上报的用户名被截断，导致客户端自身拿不到 relay 候选**：`node-datachannel/polyfill` 会把凭据拼成 `turn:<username>:<credential>@host:port` 的 URL，而 coturn REST 的用户名本身含冒号（`<expiry>:<sessionId>`），libdatachannel 解析 userinfo 时在第一个冒号处切开 → 上报的用户名只剩时间戳 → `MESSAGE-INTEGRITY` 校验失败（401）。现改为自行构造原生 `PeerConnection`（结构化 `hostname/port/username/password/relayType`，凭据不经过 URL）再以 `peerConnection` 注入 polyfill，保留原有 WebRTC 形状 API 与事件转发。实测客户端侧 relay 候选由 0 个恢复为 1 个，目标机处于对称 NAT 后、需要双侧中继的场景不再降级失败。

## [0.9.2] - 2026-09-19

### Fixed

- **远程桌面连上约 15 秒后必定自动断开（0.9.1 回归）**：`openBrowserTunnel` 原先用 `channel.onopen` / `channel.onerror` **属性**等待通道打开；0.9.1 为修复 RFB banner 丢失把 noVNC 的挂载提前到 open 之前，而 noVNC 的 `Websock.attach()` 会直接覆写这两个属性，导致隧道的 open promise 永不兑现，`DEFAULT_OPEN_TIMEOUT_MS`（15s）误触发并 `finalizeTransport()` 拆掉通道（表现为「能看到画面，约 15 秒后静默回到未连接」）。改为 `addEventListener("open"/"error")` 与消费者共存，并补回归测试（模拟消费者覆写属性后隧道仍能感知 open）。

## [0.9.1] - 2026-09-19

### Fixed

- **明文 HTTP 入口下远程桌面报 `noVNC requires a secure context (TLS). Expect crashes!`**：noVNC 1.7 在 RFB 构造时硬性检查 `window.isSecureContext`。浏览器只在 HTTPS 或 `localhost` 下提供 `crypto.subtle` 与 WebCodecs，因此经 `http://<IP>:3001` 访问驾驶台时，未加密的 VNC 密码认证与常规解码仍可用，但加密认证（VeNCrypt / RA2）、H.264 解码与剪贴板同步会异常。远程桌面 Tab 现在会在非安全上下文下显示明确提示（不阻断连接）；根治方式是改用 HTTPS 或 localhost 入口，与 [`deployment.md`](./docs/deployment.md) 中生产必须 HTTPS + `VCPDECK_COOKIE_SECURE=true` 的要求一致。
- **远程桌面连接一直停在「连接中…」+ 黑屏（RFB banner 被丢弃）**：面板原先在 `openBrowserTunnel` 解析（此时 DataChannel 已 open）之后才 `await import("@novnc/novnc")` 并构造 `RFB`；而目标 VNC 服务端在 TCP 一连上就立即发送 RFB banner（实测通道 open 后 1ms 到达），noVNC 挂载约晚 53ms，首帧被丢弃且无法重放，握手永远停在等待版本串。现在 `openBrowserTunnel` 新增 `onChannel` 回调，在通道 **open 之前**把 channel 交给面板挂载 noVNC（noVNC 的 `Websock.attach` 支持尚未 open 的通道），并在远程桌面面板挂载时经 `preloadRfb()` 预热 noVNC 模块，把加载延迟移出连接关键路径。

## [0.9.0] - 2026-09-18

### Added

- **机器「远程桌面」Tab（noVNC over 既有 P2P 隧道）**：通过已验收的 Browser↔Client WebRTC DataChannel 回环到目标机 `127.0.0.1:5900`，用 noVNC 的 `RFB` 直接接收已打开的 `RTCDataChannel` 渲染 VNC 画面（支持 P2P 直连 / TURN 中继路径显示、只读模式、凭据弹窗）。纯前端能力：Shared / Server / Client / SDK 无协议改动；VNC 服务端由运维经既有 Job/exec 在目标机自行安装并仅监听 `127.0.0.1`（VCPDeck 不托管 VNC 生命周期）。详见 [`docs/design/p2p-tunnel.md`](./docs/design/p2p-tunnel.md) 与 ADR-0026。

## [0.8.20] - 2026-09-17

### Fixed

- **迁移把命令入口 URL 当成 Server 归属校验，导致同一 Server 的 loopback 与公网入口互相冲突**：旧安装的 `launcher.env` 常写 `http://127.0.0.1:3001`（Server 本机），而从公网入口执行安装命令时会报 `LINUX_MIGRATION_SERVER_MISMATCH`，使存量安装无法直接升级。迁移现在以旧配置的 Server Origin 为权威：从任一入口执行都保留原归属，bootstrap（PSK）、写入的 ENV 与全能力验收全部走该 Origin；旧 Origin 不可达时报 `LINUX_MIGRATION_SERVER_UNREACHABLE` 并在触碰旧安装前停止。ADR-0027 第 7 条的“Server 一致性”同步明确为“不得换 Server + 旧 Origin 可达”，与第 8 条“保留 Server Origin”一致。
- **PSK 获取顺序**：bootstrap 从 `main()` 开头移到迁移源判定之后，避免在未知归属时先取凭据。

### Docs

- 更新 Current 文档与 README/CLI 文档中钉住版本的引用：`适用版本` 标注与 `@v0.8.17`/`#v0.8.17` 安装示例全部同步到 `0.8.20`；重新生成并提交随版本号注入的 CLI/Skill/插件构件。

## [0.8.19] - 2026-09-17

### Fixed

- **Linux 旧安装形式不同时无法迁移**：旧 Linux 安装的账户、目录与 PM2 形式都可能不同——以 root 运行、应用目录是 ADR-0018 时代的固定 `/opt/vcpdeck/launcher-client`、PM2 由 nvm/系统全局安装、PM2 应用名被改成自定义名（如 `vcp-admin`），或 `pm_exec_path` 指向 node 而脚本放在 `args` 里。安装器现在扫描 root 的旧安装、接受上述固定旧目录、从私有/nvm/系统全局位置定位 PM2，并按 Launcher 入口脚本（而非固定应用名）匹配迁移目标，按探测到的名称删除旧条目；其余 PM2 应用（含 PM2 托管的 VCPDeck Server 与 VCP ToolBox）一律保留，因此不再误停 `pm2-root.service`。
- **PM2 查询失败被当成“没有旧安装”**：`pm2 jlist` 失败或输出无法解析时此前当成空结果，会在 `pm2 save` 后误判“无其他 PM2 应用”而停用旧自启，或在迁移时静默跳过旧身份。现在查询失败、输出非法、条目歧义、应用名不合法一律 fail closed；`pm2 save` 失败也视为迁移失败（否则旧 dump 会在重启时 resurrect 已删除的 VCPDeck Client）。

## [0.8.18] - 2026-09-17

### Fixed

- **Linux A2 安装报 `ERR_FS_EISDIR: /opt/vcpdeck/client/node/current` 并留下错误目录**：Node 版本此前从 bootstrap Node 的目录名猜测，只兼容 `node-v24.16.0-linux-x64` 形式；nvm 的 `~/.nvm/versions/node/v24.16.0` 和系统 `/usr/bin/node` 都解析不出，于是回退成版本名 `current`，把整个发行版复制进 `/opt/vcpdeck/client/node/current`，随后覆盖 `node/current` 符号链接时对真实目录执行非递归 `rmSync` 失败。现在版本由 bootstrap Node `-v` 自报，无法确定时 fail closed；`node/current` 覆盖改为递归删除，同一命令可直接重跑修复。
- **系统 Node 可能被整体复制到 `/opt`**：bootstrap 复用系统 Node（如 `/usr/bin/node`）时，发行版目录会被推断为 `/usr`，安装器会尝试把整个 `/usr` 复制进 `/opt`。现在仅当目录名确认为 Node 发行版时才整体复制，否则只复制解析后的真实 `node` 二进制。
- **未识别的旧安装在跑时静默新建第二身份**：旧安装落在自动探测范围外（如 root 账户 + `/opt/vcpdeck/launcher-client`、`~/.nvm` 全局 PM2）时，安装器会走全新安装并创建新 `client-id`，与仍在运行的旧 Client 形成同机双实例。现在检测到这类痕迹会 fail closed 并列出具体路径，需人工处理或显式传 `--migrate=false` 才新建身份。

## [0.8.17] - 2026-09-17

### Fixed

- **Linux 迁移未完成后永久保留双 Client 身份**：一旦早期尝试创建了合法 A2 `client-id`，安装器就优先按 fresh 修复，即使旧 PM2 Client 仍在线也不会再迁移，导致同一主机同时出现旧记录（如 `my7900xtx`）和新 hostname 记录（如 `xuzhen97-bazzite`）。现在默认模式检测到有效旧 PM2 候选时优先恢复清理式迁移，覆盖误生成的 A2 身份；仅在无旧候选时才幂等修复现有 A2。迁移源系统扫描失败也改为 fail closed，不再静默降级为 fresh 新身份。

## [0.8.16] - 2026-09-17

### Fixed

- **Windows 旧 PM2 Client 迁移误用不存在的私有 PM2 CLI**：SYSTEM 安装器此前固定调用 `~/.vcpdeck/tools/pm2/...`，但旧安装可能使用 NVM/全局 `pm2.cmd`；`jlist/delete/save` 的非零退出又未校验，导致安装器误以为已停旧 Client，随后删除仍被占用的 `~/.vcpdeck/launcher-client` 并报 `EPERM`。现在复用已验证的全局 PM2 JS 入口，PM2 查询/删除/保存任一失败均 fail closed，旧目录删除等待 Windows 进程句柄释放；保留无关 PM2 应用，仅在无其他应用时删除旧启动任务。

## [0.8.15] - 2026-09-16

### Fixed

- **Windows 同版本重装覆盖正在运行的 Client 目录时报 `EPERM`**：现有 SYSTEM Client 的工作目录位于 `apps/<当前版本>/client`，安装器此前未停止 `\VCPDeck\Client` 任务就递归删除当前版本目录；Windows 会拒绝删除被运行进程占用的目录。现在铺设发布物前先结束既有 SYSTEM 任务，删除目录使用 Node 原生 10 秒有界重试，随后重新注册并启动任务；同时确保恢复后的 `client-id` 与 `launcher.env` 不会被 `MultipleInstances=IgnoreNew` 的旧实例继续占用。

## [0.8.14] - 2026-09-16

### Fixed

- **SYSTEM 安装永远复用旧的缓存 `~/.vcpdeck/cache/install.cjs`**：该构件文件名固定且只判断“文件存在”，首次下载后再也不更新；旧版本 `parseArgs` 会静默丢弃裸标志，于是 `--force`、`--no-env` 失效并报“目标版本目录已存在”（同版本重装时必现）。现在 Release zip 与低层安装器都按 SHA-256 校验缓存内容，不一致即重新下载（与用户级安装路径语义一致）。

## [0.8.13] - 2026-09-16

### Fixed

- **别名被旧记录占用时安装等到 120 秒超时并误报失败**：Windows 安装已在任务注册后真实上线，但最后的 `PUT .../name` 因旧离线记录仍占用同名而返回 409；该错误被验收循环当作瞬时失败重试，直到超时。现在别名冲突只输出可操作警告（当前显示名 + 重命名旧记录或复用其 client-id 的处理方式），不再阻断安装。
- **重装忽略 ADR-0027 保留的机器身份**：系统级卸载会把 `client-id` 保留到 `C:\ProgramData\VCPDeck\client-id`，但重装只读旧 PM2 安装的 id，旧 PM2 现场已被清理时会重新生成 UUID，产生重复身份并与旧别名冲突。现在安装根 `client-id` 缺失时先复用保留路径中的合法 id（非法值不采用，仍生成新 id）。

## [0.8.12] - 2026-09-16

### Fixed

- **Windows SYSTEM 安装缺少“铺设发布物”步骤**：`runWindowsInstall` 只下载了低层 `install.cjs` 却从未执行，导致 `C:\ProgramData\VCPDeck\Client` 下没有 `dist/main.js` 与 `apps/<版本>/client`；任务启动即失败，最终只表现为“Client 未在超时内上线”。现在布局阶段先调用低层安装器铺设发布物（`--artifact=client --no-env --force`），并在注册任务前 fail closed 校验 `dist/main.js` 与 `apps/<版本>/client/dist/index.js` 存在。
- **SYSTEM 任务不注入环境变量，而 Launcher 只读 `process.env`**：任务无 `EnvironmentFile` 等价物，Launcher 启动时因 `VCPDECK_ARTIFACT` 缺失直接退出。现在 Launcher 在加载配置前自行读取安装根（`VCPDECK_APP_DIR` 或工作目录）下的 `launcher.env`，仅补齐缺失键，已有的同名环境变量优先（PM2/手动启动不受影响），并随 `process.env` 传给被守护的 Client 子进程。

## [0.8.11] - 2026-09-16

### Fixed

- **Windows 续装把既有 `client-id` 的 `EPERM` 归因于 ACL，实际缺少只读属性处理**：Node 在 Windows 上写入带只读属性的文件会直接报 `EPERM`（与空 DACL 同为 `EPERM`，难以区分）。现在安装器在读取/写入 `client-id`、`launcher.env`、`install-state.json` 前先清除只读属性，并逐对象重建这两个文件的访问权，不再依赖现场是否健康；已在本地分别复现“只读文件”与“空 DACL”两条 `EPERM` 路径并验证修复。

## [0.8.10] - 2026-09-16

### Fixed

- **Windows 安装器在读取 `client-id` 之后才重建安装根 ACL**：0.8.7 之前写入的不可继承 ACE 会让既有子对象（`client-id`、`launcher.env` 等）失去全部 ACE，导致续装时报 `EPERM: operation not permitted, open 'C:\ProgramData\VCPDeck\Client\client-id'`，且永远走不到修复。现在先对安装根写入可继承的 `(OI)(CI)F`，由内核将权限传播到既有子对象，再执行身份读取；已用本地现场验证被清空的 `client-id` 能立即恢复继承读写权限。

## [0.8.9] - 2026-09-16

### Fixed

- **Windows bootstrap 依赖 `Get-FileHash`，在 PSModulePath 被 PowerShell 7 模块覆盖的机器上无法识别**：这些机器上 Windows PowerShell 5.1 会加载到不含该 cmdlet 的 `Microsoft.PowerShell.Utility`，导致 Node.js 与安装器校验失败，而错误被 `catch` 吞掉后只报“无法准备 Node.js 24+ x64”。现在改为直接用 .NET 计算 SHA-256，并在两个源都失败时输出真实的最后一次异常。
- **Windows bootstrap 的 Node 下载改为直接解压到 `runtime\node`**：移除“解压到临时目录再 `Move-Item`”的步骤，避免失效目录或目标目录已存在导致的失败；解压后立即验证 `node.exe` 可执行。
- **ACL 自愈阶段的 `takeown`/`icacls` 原生 stderr 会中断安装**：在 `Stop` 偏好下原生命令 stderr 会变成终止错误，现在修复阶段改用 `Continue`，仅以最终可写性判定成败。

## [0.8.8] - 2026-09-16

### Fixed

- **Windows 安装根对目录使用了不可继承的 ACL**：`icacls` 的 `/grant:r *S-1-5-18:F` 不带 `(OI)(CI)`，设置后子目录（如 `runtime\node`）会丢失全部 ACE 变成空 DACL，导致即使提升的管理员也被拒绝访问，后续安装报 `Access to the path ... is denied`。现在目录使用可继承的 `(OI)(CI)F`，并在 bootstrap 复用/下载 Node 前探测可写性，必要时按 `takeown` + `icacls /T /C` 自愈已损坏现场。

## [0.8.7] - 2026-09-16

### Fixed

- **Windows SYSTEM 计划任务 XML 不符合 Task Scheduler schema**：修复 BootTrigger 中非法的 `StartWhenAvailable`、非法的 `TimeTrigger` 延迟写法、`RestartOnFailure` 的 `Attempts` 字段、缺失的 `version="1.2"` 和错误的 UTF-16 声明；并删除 XML 中不被 schema 接受的 `LogonType=ServiceAccount`，改为注册时显式传 `/RU SYSTEM`，保持开机前登录、最高权限运行。

## [0.8.6] - 2026-09-16

### Fixed

- **Windows SYSTEM 安装器使用了错误的 `icacls` 参数格式**：原实现把 SDDL ACE 直接传给 `/grant`，导致 `launcher.env` ACL 设置失败并阻止计划任务注册。现改用 `*S-1-5-18:F` 与 `*S-1-5-32-544:F` 的 `icacls` SID:权限格式；安装器和系统级卸载器同步修复，并增加回归测试。

## [0.8.5] - 2026-09-16

### Fixed

- **Windows bootstrap 仍把机器 PATH 的 Node 传给 SYSTEM 安装器**：即使私有 Node 尚未就绪，bootstrap 原先也会回退到 `Get-Command node`，把 `C:\Program Files\nodejs\node.exe` 传给只允许 ProgramData 私有 runtime 的低层安装器，随后被正确拒绝为“路径无效”。现已删除 PATH fallback；Windows SYSTEM 安装只复用或下载 `C:\ProgramData\VCPDeck\Client\runtime\node` 下的 Node。

## [0.8.4] - 2026-09-16

### Fixed

- **Windows SYSTEM 安装器错误假设私有 Node 路径为固定 `node.exe`**：bootstrap 实际准备的 Node 位于 `C:\ProgramData\VCPDeck\Client\runtime\node\node-<version>\node.exe`，低层安装器却只检查根目录路径，导致管理员安装在 Node 下载完成后仍报“ProgramData 私有 Node.js 未就绪”。现改用 bootstrap 传入的真实私有 Node 路径，并限制该路径必须位于 ProgramData runtime 目录内；失败诊断改为提示 SYSTEM 任务和安装现场。

## [0.8.3] - 2026-09-16

### Fixed

- **已提升的管理员 PowerShell 被 Windows 一键安装/卸载脚本误判为未提升**：bootstrap 原先错误地从 `WindowsIdentity.Groups` 查找 Mandatory Label SID；该集合不包含令牌完整性 SID，导致窗口已显示“管理员”仍被拒绝。现改用 `WindowsPrincipal.IsInRole(Administrator)` 区分 UAC 过滤令牌，低层 Node 安装器继续通过 `whoami /groups` 独立复核 Administrators 成员与 high-integrity 令牌。

## [0.8.2] - 2026-09-16

### Fixed

- **A2 fresh install 在 configuration 阶段崩溃**：Linux A2 安装器 `configuration` 阶段的 `writeAtomic` 调用漏传 `ENV_FILE` 参数，导致 `fs.writeFileSync` 收到 options 对象并抛出 `ERR_INVALID_ARG_TYPE`，fresh install 在所有依赖/构件准备完成后崩溃。该问题由 Vagrant Ubuntu 22.04 VM 端到端验证抓取，并新增针对性回归测试。

## [0.8.1] - 2026-09-16

### Fixed

- **Windows 一键安装命令兼容 PowerShell 5.1 UTF-8 BOM**：动态执行 `/api/client-installer/scripts/win-x64` 和卸载脚本前移除脚本首个 BOM，避免 `param` 被解析为 `﻿param` 导致 `-ServerOrigin` 参数未绑定。

## [0.8.0] - 2026-09-16

### Added

- **Windows Client 系统级安装（ADR-0027）**：一键安装改为 `NT AUTHORITY\SYSTEM` 下的 `\VCPDeck\Client` 开机任务，固定安装到 `C:\ProgramData\VCPDeck\Client` 并使用机器级私有 Node，**无需用户登录**即保持在线，不再安装或运行 PM2。安装必须在已提升的管理员 PowerShell 中执行，脚本不申请 UAC；Git 为可选工具（缺失时尝试机器级 `winget`，失败只警告）。
- **部署合规提示与人工升级汇总**：机器卡片按 Shared `getClientInstallationCompliance` 显示「系统级部署」或「需要人工升级：<稳定原因>」；发版页新增合规摘要与待升级机器列表（含离线 Client）。该判定独立于业务版本，`clientVersion` 已是最新仍可能提示迁移。
- **Linux 清理式迁移与幂等续装**：存量 PM2 安装无需额外参数，安装器自动探测并改走清理式迁移（与 Windows 一致，页面固定命令即可），保留 `client-id`、Server Origin 与显示名称；迁移在全部材料校验成功后只删除可证明属于 VCPDeck 的 entry、旧自启与旧运行目录，启动 A2 稳态服务并全能力验收。失败只记录阶段状态并保留 A2 现场，可用同一命令重跑；需要强制重装时传 `--migrate=false`。

### Changed

- **迁移失败语义变更**：Windows 与 Linux 迁移不再回滚或 `resurrect` 旧 PM2；身份（`client-id`）、Server Origin 与显示名称保留。Windows 卸载会把 `client-id` 原子保留到 `C:\ProgramData\VCPDeck\client-id` 后再删除运行目录。
- **Client 上报**：新增 `installation.mode=windows-system-task` 与 `capabilityDetails.privileged.mode=windows-system`；旧 Client 缺字段仍按「未报告」处理。

### Migration

- 存量 Windows PM2/登录任务与 Linux PM2 安装需**在每台目标机重跑一次**对应平台的一键安装命令完成迁移（直接复制 `/releases` 页面命令即可，无需额外参数）；Server 不批量下发。迁移会中断该机 Client 一段时间，建议在维护窗口执行。
- Linux 迁移仍需 root 或可完成 `sudo -v` 的普通用户（ADR-0023/ADR-0027，无用户态回退）；无 sudo 时安装器会在安装依赖与下载构件前以 `LINUX_SUDO_AUTH_FAILED` 失败关闭，并明确提示需要 root/可交互 sudo、本机既有安装未被改动、不会回退到用户态安装。
- **发布门禁**：真实 Windows（含无人登录开机）与 Linux 冷启动验收尚未在发布环境执行，完成前不得在 CHANGELOG 中标记为已验收。

## [0.7.1] - 2026-09-15

### Fixed
- 修复 Server 在 Client REST 能力投影中遗漏 `p2pTunnel`，导致 Web 将已上报 `tunnel.p2p` v1 的 Client 误判为不支持 P2P 隧道的问题。

## [0.7.0] - 2026-09-15

### Added
- **P2P 回环隧道（ADR-0026）**：机器工作区新增「隧道」Tab，对目标 Client 本机 `127.0.0.1:<port>` 的 HTTP 服务发起浏览器直连探测，展示状态行、正文与 `direct`/`relay` 路径；设置页新增「网络」页配置 STUN/TURN URL 与 realm（TURN 密钥仅由 `VCPDECK_TURN_SECRET_FILE` 提供，不在 Web 采集）。
- **coturn 一键安装脚本** `scripts/install-coturn.sh`：支持 Debian/Ubuntu 与 CentOS/RHEL/Rocky/AlmaLinux，自动探测公网/内网 IP、生成权限受控 secret 文件并启用 systemd coturn；随发布包分发。
- **node-datachannel 离线装配**：发布包内置 `node-datachannel` 与 Windows/Linux x64 预编译 native 包（win/linux zip 各自平台裁剪），目标机无需 node-gyp 或联网。

## [0.6.30] - 2026-09-11

### Fixed

- **Windows 自启动任务 UAC 提权使用绝对路径 PowerShell 并捕获真实错误日志**：`registerStartupTask` 改用绝对路径 `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe` 调用 `Start-Process -FilePath`，避免环境变量缺少 `WindowsPowerShell` 目录导致启动失败；提权子进程错误直接落盘并在失败时原样透出，杜绝黑盒。

## [0.6.29] - 2026-09-11

### Fixed

- **Windows 重复安装不再误报“任务已存在但指向其他安装目录”**：`schtasks /XML` 会在 XML 声明 `encoding="UTF-16"` 的同时按控制台代码页输出单字节文本，安装器与卸载器却按 `utf16le` 解码，导致任务路径全是乱码、任何已存在的 `VCPDeck PM2 Startup` 任务都被判为冲突，无法修复历史 Limited / 异常引号 / 电池限制任务。现改为 PowerShell `Export-ScheduledTask` 并以 base64 回传 UTF-8，彻底脱离代码页依赖；卸载器读不到任务定义时先探存在性，任务仍在则拒绝静默跳过。

## [0.6.28] - 2026-09-11

### Fixed

- **Windows Client 登录自启动与最高权限闭环（ADR-0025）**：
  - Windows 一键安装改为由本机 Administrators 成员执行，通过一次 UAC 注册以该用户 SID 登录触发、`RunLevel=Highest`、`InteractiveToken` 的计划任务，后续登录恢复不再弹 UAC。
  - 自启动 Action 直接执行安装器 Node.js 绝对路径调用 PM2 `resurrect`（附带高完整性启动探针），移除 Task Scheduler 对 `.cmd` 路径的引号歧义。
  - 任务设置显式启用电池供电允许启动/继续运行、`StartWhenAvailable` 与 10 秒登录延迟，消除笔记本电池模式与启动期未就绪导致的自启丢失。
  - 重复安装与卸载全面收敛：自动检测并修复历史 Limited、异常引号、错误账户/目录与电池限制任务；安全停止未提升的单应用 PM2 daemon 并由最高权限任务恢复；安装结束必须真实执行任务并验收高完整性令牌，失败 fail closed，不再误报假成功。

## [0.6.27] - 2026-09-05

### Fixed

- VCPDeckBridge 插件移除 `DownloadFile` 工具回执中的非标准 `image_url` Content Block 注入，统一返回纯文本 Markdown 下载链接，避免因非 Base64 HTTP 链接触发上游 LLM 网关 Schema 校验失败报错。

## [0.6.26] - 2026-09-05

### Changed

- 公开 Storage Share 对图片和普通文件统一 302 到当前 Provider 的短期下载 URL；Alibaba 等外部存储由调用方直连，避免图片正文占用 VCPDeck Server 带宽，Local 仍使用 Server 本地 Storage 数据面。

## [0.6.25] - 2026-09-05

### Changed

- 发布流程同步 VCPDeckBridge 版本并重新生成 `dist/VCPDeckBridge.zip`；该商店构件必须与源码和 manifest 一起提交，避免 VCPToolBox 继续下载旧命令清单。

## [0.6.24] - 2026-09-04

### Added

- 新增通用公开 Storage Share：认证操作者可创建、查询和撤销长期下载链接；公开读取不需要登录，Token 仅保存哈希且只在创建时返回。
- VCPDeckBridge 新增 `DownloadFile`：导出远程文件并返回公开 Markdown 下载链接；白名单图片额外返回 `image_url` 预览。
- 有效公开分享为 File 保留锁，显式删除和到期清理会阻止删除；Provider 明确确认对象永久缺失时分享返回 410 并失效。
- 对齐 VCPToolBox 平铺 stdin 参数和 `invocationCommands[].command` manifest 契约，VCPDeckBridge 提供 22 个命令。

### Changed

- 统一 Server、Client、Shared、SDK、CLI 与 VCPDeckBridge 发布版本为 `0.6.24`；VCPDeckBridge stdio timeout 为 300000ms。

### Security

- 公开图片由 Server 代理并固定 MIME；SVG 使用 sandbox CSP。公开链接是 bearer capability，泄露后需撤销分享；反向代理和访问日志必须脱敏分享 Token。

## [0.6.22] - 2026-09-04

### Fixed

- 对齐 VCPToolBox 平铺 stdin 参数：`dispatchCommand` 同时支持 `{ command, params }` 和 `{ command, ...flat }`；`RunShellJob` 改用 `shellCommand` 字段，避免重复 `command` 覆盖动作名。
- VCPToolBox manifest 改用 `invocationCommands[].command` 和完整 `<<<[TOOL_REQUEST]>>>` 示例，防止模型将 Shell 内容写入动作字段。

### Added

- 新增 `pnpm test:vcp-plugin`：真实 VCPToolBox `ToolCallParser` 解析 + 隔离 Server/Client/FRPS 全量 21 动作 E2E。

## [0.6.21] - 2026-09-03

### Fixed

- 修复 `VCPDeckBridge` 插件标准输出未嵌套 `result: { content: [...] }` 导致 VCPToolBox 框架解包后丢失响应正文（仅剩 `MaidName` 与 `timestamp` 元数据）的问题。

## [0.6.20] - 2026-09-03

### Fixed

- 修复 `VCPDeckBridge` 插件清单中 `entryPoint.command` 定义缺失目标执行脚本导致 Node.js 触发 REPL 语法解析异常的问题（规范为 `node index.cjs`）。

## [0.6.19] - 2026-09-03

### Added

- 新增 VCP 插件生态桥接包 `@vcpdeck/vcp-plugin` 与 `plugins/vcpdeck/`：基于 `synchronous` + `stdio` 协议，提供 21 项远程运维管理工具（机器巡检、Shell Job 与日志诊断、全量文件操作、FRP 穿透状态与版本查询）。
- 支持单文件自包含分发（`plugins/vcpdeck/index.cjs`），支持机器名与 ID 智能解析、文件授权根自动探测，供 VCP 插件商店通过 GitHub URL 直接拉取即装即用。

## [0.6.18] - 2026-09-03

### Added

- Linux Client 全新安装改为 A2 系统级部署（systemd，ADR-0023）：`/opt/vcpdeck/client` 系统应用 + `/var/lib/vcpdeck-client` 身份/状态 + `/etc/vcpdeck/client.env`（0640）+ `vcpdeck` 专用账户 + `vcpdeck-client.service`；安装要求 root/可用 sudo，否则 `LINUX_SUDO_AUTH_FAILED` 失败关闭，无 PM2/用户服务回退。
- Linux A2 专用账户为 root 等价 Client（`sudo -n` 可执行任意 root 命令）；Client 注册上报 `capabilityDetails.privileged` 与顶层 `installation` 摘要（旧 Client 缺省表示“未报告”，不推断）。
- Frontend 机器卡片与 CLI `clients list` 展示 root 等价特权（root 等价 / 不可用 / 未报告）与安装模式（系统级部署 / 旧版 PM2 / 未报告）；CLI `jobs run` 与 `pi run` 对 root 等价目标机在执行前打印风险提示（Server 仅记录控制面/Job/Session 审计）。
- Linux A2 存量 PM2 迁移（`--migrate`，保留 `client-id` 与无关 PM2 应用）：verify-only 两阶段验证 → 原子切稳态；稳态全能力注册为回滚边界，之前失败自动恢复旧 PM2，之后记 `manual-recovery-required`；卸载 `uninstall-client-linux.cjs` 支持 `--purge`。

### Changed

- Linux 全新安装不再依赖用户私有 PM2/linger/登录自启；systemd 只守护稳定 Launcher，Launcher 自升级改用受限 transient `systemd-run`（脱 Client cgroup）。Windows 安装行为保持不变。

## [0.6.17] - 2026-09-02

### Fixed

- 兼容阿里云盘 `dl1-v6.aliyundrive.cloud` 下载域名证书过期：改用 `cn-beijing-data.aliyundrive.net`，保留签名参数并继续执行 TLS 校验。

## [0.6.15] - 2026-09-01

### Added

- FRP 映射恢复对账：Client 重连（或首次连接）后 Server 按 SQLite 期望集合做三方比较（SQLite × Client 快照 × FRPS Dashboard），自动派发内部 `frp.reconcile` Job 重建 frpc 并恢复映射；通过 capability `frp.reconcileProtocolVersion=1` 协商，新 Server + 旧 Client 不自动恢复、新 Client + 旧 Server 不读取残留配置，标准组合仍为同版本发布。
- FRP 映射新增 `reconciling` 状态与 5s/30s 有限重试槽位：Client 在线时重连即收敛；重试耗尽回 `inactive + FRP_RECONCILE_FAILED`；Server 重启后遗留 `reconciling` 由启动恢复归位 `inactive`。
- frpc 进程崩溃 Client 侧有限自愈：立即/5s/30s 三次重启，耗尽置 `failed` 并回报安全状态；Client PID 保持不变，无需 PM2 重启。

### Changed

- FRP 恢复周期进行中的 create/delete 返回 409 `FRP_RECONCILE_BUSY`（可有限重试）；映射断线置 inactive 的语义保持不变。
- FRP Job 与 `frp:state` 上报采用 Shared 严格 parser 与安全投影：Job 结果、ack 与事件不携带 FRPS Token、TOML 或 frpc stdout/stderr；FRPS Dashboard 二次确认只认 online 状态，offline 残留条目不再误判为已恢复。

## [0.6.14] - 2026-08-30

### Added

- Release archive 与 Launcher 本地版本清理：Server 按最近 3 个成功 Release + 30 天保底策略清理 Local/Provider 正文和过期上传会话，`/releases` 页面支持预览与确认执行；Release 审计行和 `clientStates` 保留不删。
- Release archive 新增 `available`、`deleting`、`cleaned` 生命周期展示与安全分流；清理失败可恢复，Provider 不可用时不会猜测删除。
- 新安装 Launcher 记录 `retention.json`，保留 current、最近 2 个成功历史版本、previous 和 prepare/apply 目标；新增一次性升级脚本的 `--app-dir`、`--source`、`--pm2-name` 参数，支持迁移同机 Server Launcher。

### Changed

- Launcher 启动后在稳定窗口执行本地版本补扫；保留状态损坏时暂停自动删除，存量 Launcher 不通过业务 Release 自动升级。

### Fixed

- 修复无系统 Node.js 的 Linux Client 上 PM2 虽能启动 Launcher，但 Launcher 环境仍找不到私有 `node`、继而尝试从官方源下载第二份运行时并循环超时的问题；生成的 ecosystem 现在只持久化前置私有 Node `bin` 的安全 `PATH`，不写入其他安装器环境变量；Launcher 自身也会优先复用满足 manifest 约束的 `process.execPath`，不再依赖 `PATH` 重新发现当前运行时。

## [0.6.13] - 2026-08-29

### Fixed

- 修复 Linux Client 首次安装在系统没有 Node.js 时，私有 npm 安装 PM2 的子进程无法通过 `PATH` 找到私有 `node`、最终误报所有 registry 失败的问题。
- 修复 Linux bootstrap 的退出清理 trap 在 `main` 返回后引用已离开作用域的临时目录变量，导致 `set -u` 报 `TMP_DIR: 未绑定的变量` 的问题。

## [0.6.12] - 2026-08-29

### Added

- Client 一键安装器新增 Bazzite x86_64 支持：缺少基础命令时自动使用 `rpm-ostree` 补齐固定系统依赖，并支持实时应用或重启后续装。

### Fixed

- 发布打包链路统一将 Linux Shell 安装资产规范化为 LF，修复 Windows CRLF 导致 Bash 将 `pipefail` 识别为无效选项的问题。

### Changed

- Bazzite 的系统依赖只在实际缺失时分层安装；无法实时应用时安装器提示重启但不会自动重启，Node.js 与 PM2 仍使用用户私有目录。

## [0.6.11] - 2026-08-28

### Fixed

- 修复 Alibaba 导出直传完成时上报错误 fileId 的问题：Client 直接上传分支此前把 Provider 对象 ID 当作 `fileId` 上报，Server 以该值更新 File 记录时找不到记录（P2025）导致确认中断；现与本地路径一致，上报 File 记录 ID，真实对象 ID 由 `key` 字段承载。

## [0.6.10] - 2026-08-28

### Fixed

- 修复 Alibaba 导出直传不提供 SHA-256 的问题：Client 在上传完成后顺序读源文件计算摘要并随 Job 结果上报，Server 回填 `File.sha256`，`files download` 的完整性校验恢复正常（此前 Alibaba 导出文件下载在 SHA-256 校验阶段报“期望 undefined”失败）。

## [0.6.9] - 2026-08-28

### Fixed

- 修复 Alibaba 导出分片直传在认证修复后暴露的缺陷：分片 PUT 使用流式 body 但未声明 `duplex: "half"`，导致 Node fetch 在 Provider 上传阶段拒绝请求（`RequestInit: duplex option is required`）。

## [0.6.8] - 2026-08-28

### Added

- `/releases` 新增 Client 一键卸载命令：Windows PowerShell 和 Linux Bash 均可复制执行；仅清理本机 Client、PM2 Launcher、自启配置和安装目录，保留 Client ID、缓存、其他 PM2 应用及 Server 数据。

### Fixed

- 修复 Alibaba Storage 模式下 Client 文件导出会话缺少共享 PSK导致 `files download` 在 `file.export` 阶段返回 HTTP 401的问题；新增 Client 专用 export 控制路径并接通分片 URL 403续期，PSK仅发送到 Server 控制端点。

## [0.6.7] - 2026-08-28

### Fixed

- 修复 Launcher 将仅含 `launcher/dist/main.js` 的预升级目录误判为完整版本的问题：现在必须验证 manifest、版本号和当前业务入口，不完整目录会在重新下载前清理；失败的 `0.6.6` 不复用。

## [0.6.6] - 2026-08-27

### Fixed

- Release 更新下载对 Alibaba 直链换取和 Server 更新入口的瞬时网络失败增加最多三次有界重试，降低 Client 因临时直链失败而更新失败的概率；确定性错误和失败 Client 仍不会自动无限重试。

## [0.6.5] - 2026-08-27

### Changed

- Frontend 更新 VCPDeck 品牌标志，并将同一 SVG 用作浏览器 favicon。

### Fixed

- Server 新增 Client 心跳超时扫描：超过 30 秒未收到心跳的机器会自动标记离线，并执行与 Socket 断线相同的 Job、FRP、Pi 和 Terminal 清理，避免机器失联后长期显示在线。
- 修复 Release 更新期间重新上线的旧版本 Client 被遗漏的问题：Server 现在会在当前 Client 更新循环结束前补偿扫描并继续补更，已失败 Client 不会无限自动重试。
- Client 一键安装生成的 PM2 ecosystem 现在过滤安装器进程继承的 `VCPDECK_*`，并通过 `launcher-env.cjs` preload 在启动时清除缓存值、主动加载 `launcher.env`，避免 PM2 缓存旧 `VCPDECK_SERVER` 后覆盖文件配置。

## [0.6.4] - 2026-08-26

### Changed

- Exec Job 现在明确区分正常非零退出、`EXEC_TIMEOUT` 与 `EXEC_SIGNALLED`；timeout/取消会终止完整进程树并保留已捕获输出，不再把无退出码的信号终止伪造成 `exitCode: 1`。
- Job 详情、CLI 与 Frontend 统一展示 Job 顶层远端 timeout；exec 基础设施错误完成后继续派发队列中的下一项。
- 远程命令执行文档、协议说明和 CLI Skill 同步更新 timeout、信号终止与进程树清理语义。

## [0.6.3] - 2026-08-25

### Added

- Windows 一键安装器（install-client.cjs）：开机自启注册在非管理员权限被拒时自动弹 UAC 提权补注册（自包含 EncodedCommand payload，任务名/参数不变；取消或失败降级并打印可直接执行的 schtasks 命令），普通权限安装不再需要二次操作。

### Changed

- CLI `jobs run --json --wait` 的 stdout 现在只包含最终 JSON，等待状态、命令边界警告和暂时网络错误统一写入 stderr；复杂 shell 命令推荐作为 `--` 后的单一参数，安全单 token 不再产生误报警告。
- CLI 的 Git Bash/MSYS shell 垫片默认禁用参数路径转换，避免 `/root/...` 等远端路径在启动 Windows `node.exe` 前被改写。

### Fixed

- 修复 `jobs run --timeout=<seconds>` 未转换单位、把秒数直接作为 Node.js 毫秒 timeout 下发，导致远端命令可能在几十毫秒后被提前终止的问题。

## [0.6.2] - 2026-08-24

### Added

- 新增 `scripts/upgrade-launcher.cjs` 一键升级 Launcher：材料取自本机已解压版本的 launcher payload，停守护→备份覆盖→重启→验证在线，失败自动还原、sha256 一致幂等跳过；随发版 zip 分发于 `client/installer/`，可经 `vcpdeck jobs run` 远程执行（deployment.md §9.8）。

### Changed

- Launcher 在 Windows 解压 zip 优先使用系统 bsdtar（`System32 ar.exe` 流式解压，较 PowerShell Expand-Archive 快数倍），失败自动兜底 Expand-Archive 并输出实际使用的解压器；Launcher prepare 新增下载（含体积）/校验/解压分项与总耗时日志。

## [0.6.1] - 2026-08-24

### Added

- CLI 新增 `vcpdeck frp mapping create/delete`：覆盖 TCP/HTTP/HTTPS、可选自动名称、实例/端口/域名与 1–300 秒确认时限；命令等待 Client frpc 动作和 FRPS Dashboard 双重确认后才成功，`--json` 输出稳定结果。
- FRP 映射新增 `provisioning/deleting/error` 收敛状态、同实例 proxy name 唯一约束和 `operationJobId`；创建确认失败自动回滚，删除确认成功后才移除控制面记录。

### Fixed

- 修复 FRP 创建在 `spawn(frpc)` 后立即误报 active、删除先删数据库导致孤儿 proxy 和内部 Job 无法终结的问题；Client 启动/重启失败会恢复内存 registry 与旧 frpc 配置，Dashboard 故障按未确认收敛而不让 Job 永久卡住。
- CLI 修复 `terminal attach` 重连后沦为只读的问题：Server 对 operator 断开设计有 30 秒重连保护期，期间须携带 reconnectToken 才能恢复可输入模式——CLI 此前未保存也未回传该令牌，导致退出后 30 秒内重连只能拿到 viewer（画面正常但键盘无效）。现令牌持久化于配置目录并在 attach 时自动回传。

## [0.5.0] - 2026-08-23

### Added

- CLI 新增 `vcpdeck terminal new <client> [--shell=<id>] [--cols=<n>] [--rows=<n>]`：创建终端会话（缺省选默认 Shell），输出 sessionId 与 attach 连接命令——纯命令行完成建会话到 TUI 直连全流程，无需经 Frontend。
- CLI 新增 `vcpdeck completions bash|powershell`：生成 Shell 补全脚本——覆盖顶层命令、各域子命令、常用 flag 与生成时嵌入的已配置环境名（`--env=` 候选，零网络请求）；环境增删后重新生成。
- 新增 `pnpm vcpdeck:link`（scripts/link-cli.cjs）：将 CLI 安装为全局 `vcpdeck` 命令——向 Node 可执行目录写入 CMD/PowerShell 与 Git Bash 两个垫片，不经 npm/pnpm link、不触碰 pnpm store；支持 `--target=`/`--dir=` 定制。
- 新增远程一键安装脚本 `scripts/install-cli.cjs`：仅有 Node 18+ 的联网机器可用单条 `node -e 'fetch(…).then(eval)' -- --tag=<版本>` 从 GitHub raw 下载随 tag 提交的单文件 CLI 包并生成垫片、自动配置 PATH、自验收；Windows/POSIX 双端。

### Fixed

- 安装器内建三次重试与 jsDelivr 镜像回退，网络错误与 404 分类提示（此前单次失败即中止且提示误导）。

### Documentation

- README「从 GitHub 安装」补充 CLI 全局命令安装与 Tab 补全；design/cli.md 新增 §16 全局安装与 Shell 补全、修正 §10 终端边界与 §15 过时清单；operations.md 新增「Client PM2 进程丢失」处置。

## [0.4.0] - 2026-08-23

### Fixed

- CLI 修复 `terminal` 命令组未接入分发入口的问题：shells/list/close/attach 已实现并有单测，但入口未路由导致实际二进制报“未知命令”，现已在 `vcpdeck --help` 与分发中接入。
- CLI 修复 `files download` 在本地存储后端下的签名下载地址为相对路径导致请求失败的问题：现按环境 Server 地址拼接（外部 Provider 绝对直链不受影响）。

### Added

- CLI 新增 `vcpdeck terminal attach`：本地终端 raw mode 直连远端 PTY（经 /app 数据面与 Bearer 握手认证），TUI 体感与 SSH 一致，Ctrl+Q 退出；决策见 ADR-0020。
- CLI 新增 `vcpdeck pi attach`：交互式对话 REPL 驱动远端 Pi 子任务——每行提示词下发、等待完成后取回助手回复、循环继续；支持 /abort、/state 内建命令与 /exit 退出。
- CLI 新增 `vcpdeck terminal shells/list/close`：Shell 探测与会话生命周期管理（关闭为写操作需确认门）；交互式 PTY 输入输出保留在 Frontend（Socket.IO），CLI 仅管理生命周期。
- CLI 新增 `vcpdeck pi models/sessions/new/run/abort`：在目标机驱动 Pi Agent 执行子任务——prompt 提交后轮询 agent.state 至 idle，从会话上下文提取最后一条助手文本回复；缺省自动创建新会话，`--session` 复用既有会话；扩展输入等待时明确报错（需到 Frontend 处理）。写操作需最强确认门。
- CLI 新增 `vcpdeck frp instances/mappings` 与 `vcpdeck storage status`（只读）：FRP 服务实例/映射状态查询（凭据字段安全投影，token/密码绝不进入输出）与存储后端状态；映射支持 `--client` 名称/ID 过滤。
- 新增 CLI 能力端到端测试脚本 `scripts/test-cli-capabilities.cjs`（`pnpm test:cli`）：真实 Server + Client 上驱动 CLI 构建产物逐域验证（clients/jobs 失败闭环/files 全周期与直传往返/frp/storage/terminal/pi/错误路径），临时物全部隔离在 `.tmp/cli-e2e/`；AI Agent 会话运行需以操作者同意文本设置 `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`。

## [0.3.0] - 2026-08-22

### Fixed

- 修复 Launcher 自动下载 Node 运行时后 spawn ENOENT 的死循环：官方压缩包解压后的顶层目录（`node-v<version>-<plat>-<arch>`）未归一化为缓存标准布局 `node-<version>`，导致返回的路径永远不存在，目标机在系统无合格 Node 时反复崩溃重启、无法上线；现解压后归一化目录并校验二进制存在，缓存扫描跳过二进制缺失的损坏条目。

### Added

- 引入 Biome 作为仓库 lint 门禁：`pnpm lint` 覆盖 `packages/*/src` 与 `scripts`（仅 linter，不含格式化）；错误级诊断阻塞，存量风格/测试类噪音规则降级为 warning 并记录为技术债。修复全部存量错误（可选链不安全用法、void 返回、pi-panel hook 顺序缺陷、a11y 基础项）。
- CLI 新增 `vcpdeck files download/upload`（写操作，需确认门）：文件传输走 Storage Provider 直传链路——download 导出后经短期签名 URL 拉取并校验 sha256（不一致删除本地半成品）；upload 经 upload-sessions 协商后分片直传 Provider（403 仅刷新该分片 URL），由 Client 从存储拉取导入；字节流不经过 Server。
- CLI 新增 `vcpdeck files write/mkdir/delete/move`（写操作，需确认门）：覆盖写（原子 tmp+rename，内容来自 `--input` 或 stdin 不进 argv）、递归建目录、删除（不可恢复，非空目录需 `--recursive`）、移动重命名（目标存在默认拒绝，`--overwrite` 解锁）；失败带稳定错误码。Skill 确认门扩展到文件域（删除/覆盖影响单独强调）。
- CLI 新增 `vcpdeck files roots/list/stat/read`（只读）：授权根探测（多根 fail closed）、目录列表、元信息与文本读取（默认上限 256KB），失败带稳定错误码；`--json` 输出纯 JSON 供 Agent 解析。文件传输后续必须复用 Storage Provider 直传链路，不经 Server 中转。
- CLI 新增 `vcpdeck jobs run/cancel`（写操作）：在指定机器上执行 shell 命令（exec command 模式，`--` 分隔符保护命令 token），`--wait` 轮询终态且失败时自动带出错误摘要与完整 stdout/stderr 现场（非零退出）；取消请求返回 Server 权威状态。同步在 vcpdeck Skill 中确立写操作确认门（展示环境/机器/命令/影响并取得用户明确确认）。参数解析器支持 `--` 分隔符。
- Job 失败根因闭环：Server 在 Client 实时上报 stdout/stderr 时旁路落盘到 `data/job-outputs/<jobId>.log`（完整保留不封顶、无自动清理），新增只读端点 `GET /api/jobs/:id/output`；SDK 新增 `jobs.output()`。
- CLI 新增 `vcpdeck jobs list/get`（只读）：分页查询 Job、按机器名/ID 与状态过滤，`get` 展示错误摘要与完整失败现场输出；`--json` 输出纯 JSON 供 Agent 解析。同步更新 vcpdeck Skill（含失败诊断流程）与 CLI/部署文档。

## [0.2.5] - 2026-08-21

### Fixed

- 修复 Client 一键安装在 Windows 上无法安装 PM2 的问题：安装器此前优先直接 spawn `npm.cmd`，Node 18.20+ 因 CVE-2024-27980 防护返回 EINVAL 且无任何输出，导致四个 registry 尝试全部静默失败；现改为用 `node + npm-cli.js` 执行 npm，全局 `pm2.cmd` 也解析为 `node + bin/pm2` 执行，并把进程启动错误纳入失败摘要。

## [0.2.4] - 2026-08-21

### Fixed

- 修复 Client 一键安装的 Windows 引导脚本通过 `node -e` 传递探测表达式时，Windows PowerShell 5.1 删除 JavaScript 内嵌引号，导致已满足要求的 Node.js 24+ x64 被误判为不可用并反复下载的问题。

## [0.2.3] - 2026-08-21

### Fixed

- Launcher 在 Windows 上拉起 Client 时未设置 `windowsHide`，导致 Client 控制台以可见黑窗出现（用户关闭窗口会杀死 Client 并被再次拉起、再弹新窗）；现已隐藏，并同步覆盖更新解压（powershell/tar/unzip）、frpc 守护与 Job 命令执行等子进程。
- Client 一键安装生成的 PM2 ecosystem 增加 `windowsHide`，Launcher 自身不再可能弹出控制台。

## [0.2.2] - 2026-08-21

### Fixed

- Client 一键安装：PM2 安装失败时每个 registry 尝试一次重试，并把真实 npm/网络错误透出到错误摘要，不再只报“国内与官方 registry 均无法安装 PM2”。
- Client 一键安装：先等待 Client 上线验收，再配置开机自启；非管理员无法创建根目录计划任务时，安装不再整体失败，而只降级为“未配置自启”的明确警告（安装仍成功），以管理员身份重跑可补齐自启。

## [0.2.1] - 2026-08-21

### Fixed

- 修复启用阿里云存储后 Release 构件仍先完整上传到 Server、再由 Server 转存，导致大构件受 Node.js HTTP 请求接收时限影响且占用 Server 带宽与临时磁盘的问题。
- CLI 现在先创建持久化 Release 上传会话，再把 zip 分片直接 PUT 到阿里云盘；分片 URL 失效时经 Server 刷新，完成后由 Server 合并、登记 Release 并触发既有自更新编排。

### Security

- 阿里云后端强制使用 Release 直传会话，旧 raw 上传入口在读取构件正文前拒绝；预签名 URL 仅通过 `no-store` 响应返回，不写入数据库、日志或错误。
- Provider 原始错误归一化为稳定安全摘要；CLI 日志只显示平台、SHA-256 前缀和百分比，不输出预签名 URL 或凭据。

### Migration

- 新增持久化 `ReleaseUploadSession`，保存版本、平台、声明 SHA-256/大小、Provider file/upload id、分片大小、操作者与有效期，不保存预签名 URL。
- Local Storage 继续使用 Server raw stream 上传；从不支持直传协议的旧 Server 首次升级仍可使用 legacy 引导，升级后 Alibaba Release 上传必须直连。

## [0.2.0] - 2026-08-21

### Added

- `/releases` 新增默认关闭、持久化的 Client 一键安装入口，为 Windows x64 和 Linux x64/glibc/systemd 提供固定命令；自动准备 Node.js、Client、Launcher、PM2、自启并等待 Server 验收。
- SDK 新增 `clientInstaller` API；发布构件的 Server 目录携带 PowerShell/Bash 引导和统一 Node.js 安装器。

### Security

- 一键安装命令与公开脚本不包含 PSK；启用入口后 bootstrap 会向任何可访问 Server 的机器返回现有共享 PSK，禁用只关闭后续安装，不撤销已有 Client 或已泄露凭据。

### Migration

- 新增默认 `enabled=false` 的 `ClientInstallerConfig` 单例配置。升级后需在 `/releases` 显式启用；已有 Client 和自更新不受影响。

## [0.1.2] - 2026-08-20

### Added

- CLI 新增 `release status <version>`、`release wait <version>` 和 `release upload ... --wait`，同时核对 Server 版本、Release 状态与逐台 Client 明细。

### Fixed

- 修复发布上传后只能依赖 `/api/status.activeRelease` 或浏览器人工核对、无法区分 Client 失败的问题；Release failed、Client failed、终态不一致和超时现在均返回非零退出。
- 等待 Server 重启时只重试安全 GET，并使用显式 `AbortController` 清理请求超时，避免临时轮询脚本在 Windows 退出时触发 libuv 句柄断言。

## [0.1.1] - 2026-08-20

### Added

- CLI 新增只读 `env check`：复用 SDK 请求 `/api/auth/me`，验证 Server、凭据和 Token 对应身份，输出不包含 Token。

### Changed

- 新命名环境改为 Token-first：在 Frontend `/settings/tokens` 创建专用 Token 后，`env add --token-env=<VAR>` 自动使用 Bearer；CLI 与 SDK 可共用该 Token，个人资料修改用户名不影响身份。`--auth=bearer` 和既有 password 环境保持兼容。
- Pi Skill、CLI Help 与运维文档不再把 bootstrap 管理员密码作为生产 CLI 首选凭据。

### Fixed

- 修复 CLI 默认引导使用用户名/密码，导致 `/settings/profile` 修改用户名后环境持续返回 401 的问题。

## [0.1.0] - 2026-08-20

首个对外版本：Server 控制中心 + Client 出站代理的远程驾驶台闭环，含命令/脚本、文件、FRP、终端、Pi 会话、身份认证、自更新、React 驾驶台与 SDK。

### Added

- 支持从同一 Git Tag 以 pnpm 10.26+ 安装 `@vcpdeck/sdk` / `@vcpdeck/shared` 子目录，安装期生成未提交的 `dist` 与类型声明。
- Pi Skill 可通过 `pi install git:github.com/xuzhen97/VCPDeck@vX.Y.Z` 用户级安装；`vcpdeck.cjs` 随 Tag 提交并支持不同项目 cwd 的 `.vcpdeck.json` 环境选择。
- CLI 多环境配置（ADR-0017）：`env add/list/show/current/use/remove` 管理 `~/.vcpdeck/cli/config.json`，按 `--env` → `VCPDECK_ENVIRONMENT` → 项目配置 → 全局默认解析，凭据只保存环境变量名。
- SDK 新增 Cookie 登录会话与 Release 流式上传；`release upload` 校验两平台构件版本一致且互补。
- 发布构件接入 Storage Provider 直连分发（ADR-0016）：zip 转存外部存储（阿里云盘等），下载统一走 `GET /api/releases/:version/file` 并 302 到临时直链，目标机直连存储不占 Server 带宽；Local 后端行为不变。
- Server 端口可用 `VCPDECK_PORT` 覆盖（默认 3001，非法值启动即退出）；`install.cjs --port` 安装时写入。
- 新增 `scripts/install.cjs` / `uninstall.cjs` 一键安装卸载：TTY 引导或 `--psk` / `--admin-password` / `--server-url` / `--client-id` 显式传参，写入 `<app-dir>/launcher.env`（权限 600）；支持 `--db-url` 建库、多版本卸载与 current 重定向。
- 新增 `docs/quickstart.md` 端到端快速开始手册及长期文档体系（架构/协议/部署/运维/安全/ADR 等）。
- 阿里云盘真环境一键集成测试 `scripts/test-release-alibaba.cjs`：打包、安装、上传、自更新全链路自动验收。

### Changed

- `pnpm release --version=x.y.z` 同步 SDK、Shared、CLI 和运行时版本，冻结校验 lockfile，构建并冒烟验证 Skill CLI；Git commit/Tag/push 仍由维护者确认。
- 发布包改为 esbuild 单文件打包，按平台产出 win-x64 / linux-x64 两份 zip，体积约 513MB → 120–130MB；根 `package.json` 新增 `pnpm release --version=<x.y.z>` 一键打包。
- 发布 zip 内嵌 launcher/server/client 三构件，install/uninstall 脚本与 zip 平级提供，安装时自动放置 Launcher。
- Frontend 打进 server 构件由 Server 同源托管，访问 `http://<host>:3001/` 即驾驶台，无需单独静态托管。
- 更新协议按平台归档（archives JSON），两平台上传齐备才触发更新，客户端按目标机平台选包。
- Client 终端依赖 `node-pty` → `@lydell/node-pty`（预编译随包分发；已知限制：无 musl/Alpine 预编译）。
- Server preStart 改为显式路径调用随包 prisma CLI；Launcher 解压支持 Linux zip 与 Windows bsdtar。

### Fixed

- 修复自更新误判：`/prepare` 改为立即受理后台下载，`/apply` 后以新进程重启对账为准；下载超时 5 → 15 分钟；Server 重启窗口内旧版本重连自动重发更新。
- 修复 `--app-dir` 安装时自更新控制通道连错路径，以及 Local Storage 相对路径随版本目录漂移（改为锚定 `VCPDECK_APP_DIR`）。
- 修复 Windows 发布打包：bsdtar `--force-local` 不兼容、安全软件误删 frp 裸 ELF（改从 `.gz` 内存注入 zip）、发布包混入测试产物与多余平台绑定。

### Security

- 明确 Client PSK 实际配置变量为 `VCPDECK_PSK`（`VCPDECK_CLIENT_PSK` 尚未被代码读取）。

### Migration

0.1.0 是首个版本，无既有部署升级路径。首装凭据与 `DATABASE_URL` 由 `install.cjs` 引导写入 `launcher.env`；`VCPDECK_APP_DIR` 决定控制通道与存储锚点；改端口用 `VCPDECK_PORT`。当前生产路径仍含 `db push --accept-data-loss`，仅适用个人/测试环境。卸载用 `uninstall.cjs`；自更新失败可手动回切 `current` 指针。
