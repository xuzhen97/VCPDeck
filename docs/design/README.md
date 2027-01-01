# 专题设计文档索引

> 维护责任：各功能模块负责人｜最后核验：2026-08-15

`docs/design/` 是长期 Current 专题设计的入口。专题记录当前已经落地的架构、数据、协议、安全、故障和已知实现偏移；代码、Shared、Prisma schema 和配置读取逻辑决定当前运行事实，Accepted ADR 解释长期决策意图。

## 当前可参考专题

| 领域 | 文档 | 使用方式 |
| --- | --- | --- |
| 身份与认证 | [`identity-and-authentication.md`](./identity-and-authentication.md) | 当前 Identity、Cookie、Bearer、Actor、admin、撤销和安全边界 |
| 远程文件 | [`remote-files.md`](./remote-files.md) | 当前文件 Typed Job、目标路径、轻量操作、导入/导出和失败边界 |
| Storage | [`storage.md`](./storage.md) | 当前 File/Provider、Local/Alibaba 数据路径、状态、安全与恢复边界 |
| FRP | [`frp.md`](./frp.md) | 当前 FrpsInstance、Mapping、Typed Job、frpc、凭据和恢复边界 |
| 远程终端 | [`remote-terminal.md`](./remote-terminal.md) | 当前 PTY、Session、attach、控制权、snapshot、重连和失败边界 |
| Release/更新 | [`release-and-update.md`](./release-and-update.md) | 当前 Release 编排、Launcher、更新、回退和故障边界 |
| CLI | [`cli.md`](./cli.md) | 当前 CLI 多环境配置、选择优先级、命令、安全和扩展边界 |
| 远程执行 | [`remote-execution.md`](./remote-execution.md) | 当前 command/script、输出、取消、安全边界与 runtime registry 迁移 |
| Job 日志 | [`job-observability.md`](./job-observability.md) | 当前 Job 事件链、`job:log` 相位、读取面、保留与脱敏边界 |
| 功能目录 | [`feature-registry.md`](./feature-registry.md) | 当前功能条目、scope、意图/证据分离、验证归属、REST/CLI/UI 与已知偏移 |
| VCPToolBox 桥接与 V 工程 | [`vcp-toolbox-bridge.md`](./vcp-toolbox-bridge.md) | VCP 人设、RiverMemo/DailyNote 记忆、元思考（`metaFormula`）、OneRing 流水桥接、分布式 ProjectForge（V 工程）与外部 Agent（Hook / MCP / CLI / A2A）接入指南 |
| 浏览器 Hook 扩展 | [`browser-hook-extension.md`](./browser-hook-extension.md) | 面向 Gemini Web 原生 MCP 的极薄 Chrome MV3 扩展（`packages/browser-bridge`，[ADR-0079](../adr/0079-browser-hook-extension-for-gemini-web.md)）：补齐 `SessionStart` / `PreInvocation` / `TurnEnd` 三段 Hook 与气泡折叠 |
| 内置特化子 Agent 与脚本固化 | [`builtin-agents-and-script-solidification.md`](./builtin-agents-and-script-solidification.md) | LLM 模型分级池、全球/单机双作用域特化子 Agent、Cron 防重入调度器、并发预算闸门与 `draft → verify → approve → active` 脚本固化闭环（[ADR-0089](../adr/0089-builtin-specialized-agents-and-script-solidification.md)） |

## 候选提案（不可作为当前运行事实）

当前没有待评估的专题提案。远程 DSH WebUI 通道（原 `remote-dsh.md`）已按 [ADR-0061](../adr/0061-retire-remote-dsh-webui.md) 退役，文档一并删除。

## 新专题模板

新文档应包含：

1. 状态、负责人、日期、适用版本；
2. 问题和非目标；
3. 架构/数据/协议；
4. 状态机与失败路径；
5. 安全、隐私和运维；
6. 兼容、迁移和回滚；
7. 测试与验收；
8. 与 ADR、Current 文档的关系。

专题落地后必须同步 Current 文档；专题过期时移入 archive 或显式标记 Superseded。
