# ADR-0086：共享 Agent Studio 内核（`@vcpdeck/studio-core`）与全功能 DSH 原生插件（`@vcpdeck/dsh-studio`）

- 状态：Accepted
- 日期：2026-12-25

## 背景

`@vcpdeck/agy-plugin`（`vcpdeck-studio`）已在 Antigravity 宿主上完整跑通 **VCP（人设主权、RiverMemo/MetaThinking 记忆、DailyNote、OneRing 跨端流水、话题台账）× Horon（纯 TS + Node 内置 `node:sqlite` 活概念与本地门禁电路）× VCPDeck MCP 网关与本机 ProjectForge 工具** 的一体化架构。

在 DSH（DeepSeek Harness）宿主上，目前仍分散维护 4 个独立组件：
1. 旧版 `vcpdeck` DSH 技能插件（仅暴露 `vcpdeck` CLI 技能）；
2. 上游 Python 版 `horon-harness` 插件（需维护 `uv` + Python 3.12 虚拟环境，且与 VCP 人设主权无联动）；
3. `mcp-manager.json` 中手动硬编码静态 URL 与 Bearer Token 的 `vcpdeck-default`；
4. `mcp-manager.json` 中手动硬编码 `VCPDECK_PF_LOCAL_TOKEN` 的 `vcpdeck-pf-local`。

若直接复制 `packages/agy-plugin` 改造成 DSH 插件，后续任何新功能、Horon 门禁优化或桥接改动都将导致双端代码分叉。

## 决策

1. **新增平台无关共享内核包 `packages/studio-core`（`@vcpdeck/studio-core`）**：
   - 收敛 VCPDeck 环境解析、本机 Client 解析、本地设置与话题/审计存储、人设上下文构建、对话转录解析、纯 TS Horon 引擎（`rules-db` / `evaluator` / `compiler` / `boot-filter` / `jev-client` / `remote-client` / `credentials` / `login-cache` / `starter-circuits`）、VCPDeck MCP 网关 Streamable HTTP 桥接（`VcpDeckGatewayBridge`）与多宿主冲突检测器；
   - 仅依赖 `@vcpdeck/sdk`、`@vcpdeck/shared`（含 `@vcpdeck/shared/projectforge-local`）与 Node.js 标准库（含内置 `node:sqlite`）。
2. **新增 DSH 原生全功能插件包 `packages/dsh-plugin`（`@vcpdeck/dsh-studio`）**：
   - 作为标准 DSH Cordis 插件（`exports: { ".", "./client", "./package.json" }` + `dsh.bundle.patch`），原生接入：
     - `ctx.tools.register` 动态热插拔（`vcp_*`、`horon_*`、`mcp_*` 网关、`pf_*` 本机 ProjectForge）；
     - Cordis 生命周期事件（`agent/created`、`agent/pre-step`、`tools/pre-execute`、`tools/post-execute`、`session/event`、`agent/turn-stopping`、`agent/disposed`）；
     - `ctx.skills.registerProvider` 内置 `vcpdeck`、`horon-memory`、`horon-reflex`、`projectforge-local` 技能；
     - `/plugins/vcpdeck-studio/api` HTTP API 与 `sidebar.right.pane.tab` 原生 React 侧栏面板及 `plugins.row.config` 设置卡；
   - 保留根目录轻量 `dsh/index.mjs`（`vcpdeck-skill`）向后兼容纯 CLI 技能用户。
3. **数据归属与跨宿主共享边界**：
   - **凭据共享**：VCPDeck CLI 环境（`~/.vcpdeck/cli/config.json`）与本机 ProjectForge 端点/Token（`~/.vcpdeck/projectforge/local-*.json`）跨宿主共享；DSH 侧 Horon 密钥优先读 DSH `credentials` 服务与环境变量，缺失时可只读兜底继承 `~/.vcpdeck/agy-studio/horon-config.json` 免重填；
   - **运行状态隔离**：激活角色、MCP 开关、本地话题台账、Horon 本地 `rules.db` 与调用实况按宿主隔离落盘（Antigravity 用 `~/.vcpdeck/agy-studio`，DSH 用 `~/.vcpdeck/dsh-studio`），避免多宿主并行工作时互串角色状态。

## 影响

- `@vcpdeck/agy-plugin` 瘦身为 Antigravity 宿主薄壳，依赖 `@vcpdeck/studio-core`，全部 53 项既有单测保持兼容；
- `@vcpdeck/dsh-studio` 验收上线后可替代 DSH 现有 `horon-harness`、旧版 `vcpdeck` 技能插件及 `mcp-manager.json` 中的 `vcpdeck-default` 与 `vcpdeck-pf-local`；
- 后续所有 VCP、Horon、MCP 网关与 PF 演进在 `@vcpdeck/studio-core` 单点维护，Antigravity 与 DSH 双端同步收益。
