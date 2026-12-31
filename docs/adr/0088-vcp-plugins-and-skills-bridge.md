# ADR-0088：VCP 生态插件（`vcp` 虚拟上游）与 SkillBridge 技能控制面桥接

- 状态：Accepted
- 日期：2026-12-31
- 决策者：项目维护者
- 关联：[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[ADR-0077](./0077-vcp-memory-and-onering-bridge.md)、[ADR-0086](./0086-studio-core-and-dsh-plugin.md)

## 背景

VCPDeck 已通过 VCPBridge（ADR-0077）打通 VCPToolBox 的记忆（RiverMemo）、日记（DailyNote）与跨端流水（OneRing），并通过 `@vcpdeck/studio-core` 同时驱动 Antigravity（`@vcpdeck/agy-plugin`）与 DeepSeek Harness（`@vcpdeck/dsh-plugin`）。

然而，外部宿主仍无法在单一控制面下安全、低 Token 成本地：
1. 调用 VCPToolBox 生态中的本地与分布式插件（如 `AnySearch`、`NanoBananaGen2`、`ComfyUIGen`、`FlowWorkAction` 等）；
2. 消费 VCPToolBox `SkillBridge` 管理的技能包（`SKILL.md` + `references/` + `templates/`），并复刻 VCPChat 风格的按轮语义自动展开体验。

## 决策

1. **新增受管虚拟 MCP 上游 `vcp`（`transport: "vcp-human"`）**：
   - 固定标识 `id = "mcp-upstream-vcp"`、`slug = "vcp"`；与 `builtin` 同属受管传输类型（`isManagedMcpTransport`），禁止外部创建、删除或改写传输/凭据，仅允许调整显示名、说明、开关与同步目录。
   - 不变更 Prisma schema（复用既有 `McpUpstream` / `McpToolCache` 表）。
   - `VcpBridgeService` 拉取上游 HumanToolBox V2 `GET /v1/human/catalog`（支持 `ETag / 304`），单命令非注入插件映射为 `rawName = PluginName`，多命令或注入路由映射为 `rawName = PluginName__cmdId`；自动跳过已由 `builtin://vcpdeck` 专管封装的 `DailyNote` 与 `OneRingBridge`。
   - 调用统一走 `POST /v1/human/tool` 且附带 `X-VCP-Envelope: normalized`：自动回填 `routeKey = routeValue`、按需补齐 `maid`、媒体类插件超时放宽至 `240_000` ms（上限 `300_000` ms），保留 `https://` 媒体直链并拦截超过 `4 KiB` 的裸 `data:*;base64,*` 以防上下文溢出。
   - 当 VCPBridge 启用且 `vcp` 上游首次同步出工具时，自动绑定到 `default` Profile，借助既有 `lazy-meta` 四元工具零常驻 Token 负担地暴露给 AGY、DSH、CLI 及所有外部 MCP 客户端。

2. **SkillBridge 只读桥接（消费 + 按轮自动展开，暂不做写入管理）**：
   - VCPToolBox `localHumanTool` 新增 3 个只读端点：`GET /v1/human/skills`（含 `ETag / 304`）、`GET /v1/human/skills/:name`、`GET /v1/human/skills/:name/file?path=...`（统一扫描 `Plugin/SkillBridge/SKILL` 与 `SKILLBRIDGE_EXTRA_ROOTS`，严格防路径穿越与二进制大文件读取）。
   - VCPDeck Server 暴露 `/api/vcp-bridge/skills*` REST/SDK 接口，并在 `builtin://vcpdeck` 与 AGY/DSH 常驻工具中暴露 `vcp_skills_list` 与 `vcp_skill_read`；上游未升级返回 404 时识别为 `VCP_SKILLS_UNSUPPORTED` 优雅降级。
   - **宿主原生化（①）**：DSH 通过动态异步 `skills-provider`（`vcpdeck-vcp-skills`）实时发现与读取；AGY 通过 `vcp_skill_read` 即时读取 + 侧栏一键增量镜像同步至本地技能目录（带托管清单，不误删用户自定义技能）。
   - **按轮语义自动展开（②）**：在 `@vcpdeck/studio-core` 实现 `matchAndExpandVcpSkills()`（毫秒级本地初筛 + 可选复用 Horon JEV 并发复筛 + 单轮最多 1–2 项且 `≤ 4,500` 字符预算 + 5 轮滑窗去重），并发挂入 AGY `PreInvocation` 与 DSH `agent/pre-step`，由 `StudioSettings.vcpSkillsAutoExpand`（默认 `true`）独立控制。

## 候选方案

- **在各插件各自直连 VCPToolBox HumanTool**：会导致密钥散落、审计割裂与重复实现，违背 VCPDeck 单一控制面原则，否决。
- **封装单个黑盒 `vcp_plugin_call(name, args)` 工具**：模型缺乏结构化参数 Schema，调用易出错且无法复用 Profile 白/黑名单与风险级管控，否决。
- **会话启动时全量注入所有 `SKILL.md`**：20+ 技能正文将严重挤占上下文并破坏 KV Cache，否决。

## 后果

- **正面**：AGY、DSH、CLI 与所有外部 MCP 宿主一次打通全量 VCP 生态插件与 `SkillBridge` 技能；零数据库迁移；老版 VCPToolBox 向下兼容降级。
- **风险与缓解**：媒体插件长耗时可能触发 HTTP 断连 → VCPToolBox `localHumanTool` 将 `requestTimeout` 放宽至 `300_000` ms，VCPDeck 按分类分级超时；裸 base64 媒体膨胀上下文 → 统一裁剪 `> 4 KiB` inline data URI 并优先透传云端 HTTPS 直链。

## 验证与退出条件

- VCPToolBox `humanSkillsCatalog.test.js` 与 VCPDeck 全量分包单测、`pnpm build`、`pnpm lint`、`git diff --check` 通过；
- 真机验证 AGY / DSH 经网关调用 VCP 生态插件，以及 Skills 原生发现与按轮自动展开链路。
