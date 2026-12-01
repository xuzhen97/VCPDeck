# ADR-0068：VCPDeck MCP Server 与懒加载 MCP Gateway（V1）

- 状态：Accepted
- 日期：2026-12-01
- 决策者：项目维护者
- 关联：[ADR-0001](./0001-control-plane-and-outbound-clients.md)、[ADR-0002](./0002-sqlite-prisma-control-plane.md)、[ADR-0005](./0005-shared-contracts-and-communication-channels.md)、[ADR-0009](./0009-trusted-operator-security-domain.md)、[ADR-0011](./0011-server-side-opaque-authentication-and-actor-context.md)、[ADR-0037](./0037-server-managed-git-ssh-key-distribution.md)、[ADR-0054](./0054-job-log-event-chain.md)

## 背景

外部 AI 客户端、自动化编排器和其他受信任程序需要以标准化协议消费 VCPDeck 的远程机器管理、功能目录、命令执行与远程文件能力；同时维护者还运行着多个分散的第三方远程 MCP 服务，直接全部注入大模型上下文会导致严重的工具定义膨胀（数万 Token 起步）和跨端重复配置。

因此需要让 VCPDeck 在既有单信任域和控制面架构下，同时承担：
1. **对外 MCP Server**：以标准协议暴露 VCPDeck 自身能力；
2. **对内 MCP Gateway**：纳管外部 MCP 上游并按场景裁剪、打包暴露；
3. **懒加载与 Token 治理**：压缩上游工具元数据，避免常驻膨胀上下文，并兼容不支持 HTTP MCP 的旧客户端。

## 决策

1. **控制面内置 `McpModule`，不另起独立网关进程。**
   - 在 `@vcpdeck/server` 新增 `McpModule`，将 VCPDeck 自身能力视为内建不可删除上游 `builtin://vcpdeck`（直调领域 Service，不走 HTTP 环回），与外部上游共用同一套目录索引、打包视图、权限裁剪和审计链路。
   - 协议入口挂载在 `/api/mcp/:profile`（管理接口 `/api/mcp-admin/*`），复用 `/api/*` 前缀以避开 Frontend SPA 回退。

2. **复用现有 Bearer Token 认证与单信任域模型，不另立凭据体系。**
   - `/api/mcp/:profile` 直接走全局 `AuthGuard`（Bearer Token / Session Cookie，ADR-0009 / ADR-0011）；接入外部机器时沿用「设置 → Token」签发的独立可撤销 Token，不引入独立 MCP 用户表或二次权限模型。

3. **V1 协议原语聚焦 `Tools`，兼容 HTTP 与 `stdio` 两类消费端。**
   - 对外暴露标准 MCP Streamable HTTP（`2025-03-26` / 兼容 `2024-11-05`），`initialize` 仅声明 `tools` 能力；V1 不转发或聚合 `Resources` 与 `Prompts`（生态实务高度集中在 `Tools`，且自动化消费端缺少宿主/用户交互界面）。
   - 对内 V1 支持 `builtin`、`streamable-http` 与 Legacy `sse` 上游；保留 `UpstreamMcpTransport` 抽象，暂不引入 Server 本机 `stdio` 子进程池或远端 Client 机载隧道。
   - 零第三方 MCP SDK 依赖：基于 Node.js 标准库和 `@vcpdeck/shared` 严格解析器实现 JSON-RPC 2.0、SSE 解析与传输层，避免重型运行时依赖及 NestJS body-parser 流冲突，保持 Server/CLI 单文件 esbuild 产物轻量。
   - 在 `@vcpdeck/cli` 提供 `vcpdeck mcp stdio --profile <slug>` 极薄桥接命令，复用 `vcpdeck env` 配置让仅支持 `stdio` 的第三方客户端无缝接入同一网关。

4. **双层懒加载与 Token 防爆机制。**
   - **Runtime 懒连接**：上游工具目录经同步压缩后持久化于 SQLite `McpToolCache`，平时不常驻连接；真正 `tools/call` 时按需建连并在空闲 TTL 后回收。
   - **上下文懒发现（默认 `lazy-meta`）**：Profile 支持 `lazy-meta`（默认）与 `eager` 两种模式。`lazy-meta` 在 `tools/list` 中仅暴露 4 个固定元工具（`mcp_list_catalog`、`mcp_search_tools`、`mcp_describe_tools`、`mcp_call_tool`）及可选少量 `pinnedTools`，使工具定义上下文保持在常数级且不击穿 Prompt Cache；工具数极少（≤15）的专用包可选 `eager` 直出。
   - **Schema 瘦身与输出防爆**：入缓存时去除 `$schema`、`$id`、`$comment`、`examples` 等冗长字段，规范工具名为 `slug__rawName`（≤64 字符）；单次工具输出按 Profile `maxOutputBytes`（默认 16 KB）执行 UTF-8 安全截断。

5. **打包裁剪、独立根密钥与最小脱敏审计。**
   - 通过 `McpProfile` + `McpProfileBinding` 实现上游多对多组合与 glob 级 `allowTools` / `denyTools` 裁剪（黑名单优先）。
   - 外部上游的敏感 Headers/Bearer Token 使用独立根密钥（`VCPDECK_MCP_KEY_FILE` 或 `<VCPDECK_APP_DIR|cwd>/data/mcp/root.key`）进行 AES-256-GCM 加密存储，接口只回显 Header 键名与 `hasSecrets`，不回显密文或明文值；根密钥缺失/损坏时 fail closed（`MCP_KEY_UNAVAILABLE`）。
   - `McpAuditLog` 仅记录时间、Profile、上游、工具名、操作者、状态、错误码、耗时与输出字节，不落敏感参数与输出正文（对齐 ADR-0054）。

## 候选方案

- **独立部署第三方 MCP Gateway 进程（如单独 Node 网关容器）**：无法直接注入 VCPDeck Server 内部领域服务与认证/加密底座，还要额外维护进程守护与反代路由，不采用。
- **动态修改 `tools/list` 并推送 `notifications/tools/list_changed`**：多数第三方客户端不完整支持动态列表刷新，且频繁变动工具列表会击穿大模型 Prompt Cache，V1 采用更稳妥的 `lazy-meta` + `eager` 双模式。
- **全量同时聚合 `Resources` 与 `Prompts`**：增加大量客户端兼容分叉与命名空间复杂度，收益极低，留待确有上游强依赖时按需扩展。
- **引入 `@modelcontextprotocol/sdk`**：带来额外依赖体积与 Express 原始流读取冲突风险，不采用。

## 后果

- VCPDeck Server 成为全栈唯一 MCP 控制入口与懒加载网关，与现有 REST/Socket.IO 架构天然契合。
- Prisma Schema 新增 5 张表（无破坏性改列），`prisma db push` 可平滑增量升级；Server 新增 `<appDir|cwd>/data/mcp/root.key` 持久化路径，须纳入备份范围。
- 由于沿用既有 Bearer Token 单信任域，接入的第三方机器拥有与该 Token 持有者等价的业务权限；如需面向不受信任第三方签发仅限单 Profile 的受限凭据，需另立后续扩展。

## 验证与退出条件

- 自动测试覆盖 Shared 严格解析、AES-256-GCM 加解密与 fail-closed、SSE 分片解析、Schema 瘦身与参数预校验、Mock Streamable HTTP / Legacy SSE 上游端到端调用、`lazy-meta`/`eager`/裁剪/输出截断与脱敏审计，以及 `vcpdeck mcp stdio` 协议卫生。
- 全仓 `pnpm build`、`pnpm test`、`pnpm lint` 及 Server esbuild 单文件打包均通过。
- 若后续需要 Server 本机 `stdio` 上游、跨机 VCPDeck Client 机载 MCP 隧道或按 Profile 隔离的受限 Token，将在不推翻本 ADR 数据模型与 `UpstreamMcpTransport` 抽象的基础上增量演进。
