# ADR-0076：分布式 ProjectForge 托管与控制面总控路由

- 状态：Accepted
- 日期：2026-12-07
- 决策者：项目维护者
- 关联：[ADR-0001](./0001-control-plane-and-outbound-clients.md)、[ADR-0005](./0005-shared-contracts-and-communication-channels.md)、[ADR-0009](./0009-trusted-operator-security-domain.md)、[ADR-0067](./0067-universal-release-and-target-side-dependencies.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)

## 背景

VCPChat 内置的 ProjectForge（V 工程）提供 AST 符号定位（`Outline`/`FindSymbol`/`References`/`Trace`）、基于原始快照的原子编辑与歧义票据、自动语法校验、每步快照账本与节点级 `Diff`/`Rollback`、Todo 进度与验收报告能力。这些能力与 VCPDeck 既有的无状态 OS 级远程文件运维（`file.*`）处于完全不同的抽象层，两者不冲突也不存在替代关系。

原版 ProjectForge 运行在单机 Electron / VCPChat 插件进程中，只能管理单机目录。结合 VCPDeck 的控制面与远程节点拓扑，目标架构是：**Server 作为统一总控面，各台 Client 本地托管独立的 ProjectForge 运行时与工程账本，使同一名操作员或 Agent 能通过单一控制面跨多台机器统筹代码施工与历史追溯。**

## 决策

1. **职责边界：大脑总控在 Server，引擎与工程账本在 Client。**
   - 每台目标机 Client 本地运行独立的 `@vcpdeck/projectforge-runtime`（剥离 Electron/VCPChat 耦合后的 Node 门面、精简 `fileKit` 与 `projectforge_indexer` Rust schema v5 服务二进制）。
   - Client 侧 SQLite 账本默认落盘于 `~/.vcpdeck/projectforge/projectforge.db`（支持 `VCPDECK_PF_DB_PATH` 覆盖），与 VCPChat 自身的 `AppData/ProjectForge/projectforge.db` 严格物理隔离，避免 `projectforge.service.lock` 与独占连接冲突。
   - 权威源码文件、blob 快照与节点历史留在各自 Client；Server 不复制或集中持有各机源码与历史快照。

2. **零配置接入与单信任域治理（沿用 ADR-0009）。**
   - 遵循 VCPDeck 既有安全模型：机器通过 PSK 加入集群后即纳入 Server 控制面统一治理。目标机无需手工修改本地开关即可提供完整 ProjectForge 能力（包含工作区管理、`Bash`、`EvalSymbol`、`PurgeProjects` 等全套命令）；针对特定 Agent 或会话的能力裁剪统一在 Server 的 MCP Profile 层面实施。
   - 目标机工作区白名单持久化于 `~/.vcpdeck/projectforge/workspaces.json`（兼容可选 `VCPDECK_PF_WORKSPACES` 初始种子），支持通过 Server 控制面统一增删、启停与切换，重启 Client 自动保留。
   - Server 对每条转发命令强制注入经服务端认证后的操作者署名 `actorName`（覆盖调用方传入的任意 `maid`），确保审计账本署名可信。

3. **通道选择：复用 `/client` Socket.IO 请求-响应专线 + 轻量控制面投影。**
   - 参考 `TerminalRequestBroker`，新增 `pf:request` 与 `pf:response` 事件进行点对点 RPC 转发，避免高频 AST 检索（`Outline`/`FindSymbol`/`ReadCode`/`Query`）写入 `Job` 表造成数据库膨胀与调度开销。
   - 新增 `pf:projects-sync`（Client → Server）轻量摘要同步事件，由 Server 持久化到 `ProjectForgeProjectIndex` 表（以 `(clientId, projectId)` 为复合唯一键，避免多机随机 4 位 `pXXXX` 撞号），同时在 `ProjectForgeAudit` 记录最小操作审计（绝不落盘源码正文）。
   - **离线可见性**：全集群工程列表直接查询 Server 投影表，不扇出等待所有机器响应；当某台机器离线时，Server 仍保留其工程进度与状态摘要，仅在实际施工/查看源码时提示目标机离线。

4. **懒启动、生命周期与跨平台二进制约束。**
   - Client 注册阶段仅轻量探测 `projectforge_indexer` 二进制与工作区配置并上报 `capabilityDetails.projectforge`；Rust 原生进程仅在收到首个 `pf:request` 时懒启动，在 Client 优雅退出或更新 drain 前完整 `dispose()` 释放文件锁。
   - `projectforge_indexer` 是 schema v5 的硬依赖（无 JS DB 回退）；缺失对应平台二进制的机器如实上报 `available: false, code: "BINARY_NOT_FOUND"`，不影响其余 `exec`/`file.*`/`terminal.pty` 能力运行。Phase 1 随仓库提供 `win32-x64` 运行时与跨平台 Rust 源码构建脚本，Linux 等平台按对应环境编译并随 Universal Release 分发。

## 候选方案

- **在 Server 集中运行 ProjectForge 并通过 `file.*` 拉取远程文件**：每次检索/索引需跨网络同步整仓文件，延迟不可接受且破坏事务一致性，不采用。
- **把每次 AST 查询封装成持久化 `Job`**：大量只读查询会污染 `Job`/`JobLogEvent` 表并引入队列延迟，不采用；仅在需异步长任务编排时由调用方配合 A2A/Job 使用。
- **不维护 Server 端工程摘要投影**：机器一关机或断网，总控界面就无法看到历史施工进度，且跨机列表必须并发轮询全集群，不采用。

## 后果

- **正面**：单一控制面（REST / SDK / CLI / 内建 MCP Gateway `/api/mcp/:profile`）即可跨多台在线机器完成工程化编程，与既有 `file.*`、`terminal.pty`、`A2A` 形成互补闭环。
- **负面与运维成本**：Client 发布包体积会增加约数 MB 原生二进制；非 `win32-x64` 目标机（如 Linux/macOS）需在对应构建机编译 `projectforge_indexer` 后打入发布包，否则该机器上的 V 工程能力不可用。

## 验证与退出条件

- Shared 严格校验器单测覆盖全部 `ProjectForgeCommand`、能力上报与同步载荷；
- `@vcpdeck/projectforge-runtime` 与 `@vcpdeck/client` 真实运行临时 `projectforge.db` + 原生 `projectforge_indexer.exe`，验证工作区持久化、完整建工程/AST/编辑/Diff/回退/`Bash`/`PurgeProjects` 闭环及停机释放进程锁；
- `@vcpdeck/server` 验证 `ProjectForgeBroker` 超时/断线清理、`actorName` 强制注入、多机同 `projectId` 投影隔离、离线投影保留与 `McpBuiltinProvider` 调用链；
- 全仓 `pnpm build`、`pnpm -r test`、`pnpm lint`、`git diff --check` 与 GitNexus `detect-changes` 全部通过。
