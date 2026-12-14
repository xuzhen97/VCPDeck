# ADR-0085：本机直连 ProjectForge 通道与 Server 统一认证凭证

- **状态**：Accepted
- **日期**：2026-12-14
- **关联**：[ADR-0076](./0076-distributed-projectforge-control-plane.md)、[ADR-0078](./0078-local-client-awareness.md)

## 背景与问题

ADR-0076 确立了分布式 ProjectForge 的控制面架构：所有 `pf_*` 操作经由 VCPDeck Server，通过 `/client` Socket.IO 转发至目标机 Client 执行。但当调用方（`vcpdeck` CLI、本机 Agent、自动化脚本）与目标 `Client` 运行在**同一台机器**时，仍强制经由 Server 中转会带来两点限制：

1. 额外网络往返与 Server 负载；
2. 当 Server 不可达、断网或仅作本机开发时，本机已安装的 `Client`（及其持有的 `projectforge_indexer`）无法被直接调用。

同时，若直接让外部进程另起一套 `@vcpdeck/projectforge-runtime` 读写 `~/.vcpdeck/projectforge/projectforge.db`，会与常驻 `Client` 持有的 `projectforge.service.lock` 产生独占锁冲突。

## 决策

1. **Client 暴露仅限本机回环的 ProjectForge HTTP 通道**：
   - `Client` 启动时在 `127.0.0.1` 监听本地 HTTP 服务（默认端口 `28765`，支持 `VCPDECK_PF_LOCAL_PORT` 覆盖；未显式指定且默认端口被占用时回退随机空闲端口 `:0`）。
   - 该端口**仅开放 ProjectForge 能力**（`/health` 与 `/pf/invoke` 复用全部 31 个 `ProjectForgeCommand`），**不**暴露 `exec`、`file.*`、`terminal.pty` 或其他控制面操作；与远程 `/client` Socket.IO 共用同一个 `ProjectForgeHost` 单例，彻底消除 `projectforge.service.lock` 争抢。
   - 本机写入操作触发 `syncPayload` 且此时已连接 Server 时，顺手通过既有 `pf:projects-sync` 同步工程摘要；离线写入在重连 Server 后自动全量对账。

2. **Server 统一维护全集群认证 Token 并自动下发缓存**：
   - Server 在控制面数据库（`ProjectForgeLocalAuthConfig`）维护一份全集群统一的 `ProjectForge Local Auth Token`（AES-256-GCM 加密存储），提供查看、自定义设置与一键轮换能力。
   - Client 在 `REGISTER` 确认后及管理员更新/轮换后，通过 `pf:local-auth-sync` 事件接收最新 Token 并原子落盘至 `~/.vcpdeck/projectforge/local-auth.json`（POSIX `0o600`），实现离线重启后依然可用。
   - 优先级：`VCPDECK_PF_LOCAL_TOKEN` 环境变量 > Server 同步缓存的 `local-auth.json`。未配置任何 Token 时，`/pf/invoke` 返回 `503 PF_LOCAL_AUTH_NOT_READY`，绝不无鉴权放行。
   - 绝不复用 `/client` Socket.IO 的 `VCPDECK_PSK`，避免本机调用凭证泄露导致集群 Client 身份伪造。

3. **纵深安全防线**：
   - 严格绑定 `127.0.0.1`，拒绝任何携带 `Origin` 请求头的浏览器跨域请求（返回 `403`），防止本地 CSRF / DNS Rebinding。
   - 非敏感发现文件 `local-endpoint.json`（`0o644`）仅记录 `{ version, pid, clientId, host, port, protocolVersion, updatedAt }`，**绝不包含任何 Token**。

4. **离线保活边界**：
   - 默认保持 Client 既有 `CONNECTION_EXIT_AFTER_MS`（5 分钟断连退出交由 Launcher 拉起）自愈行为；显式设置 `VCPDECK_PF_LOCAL_KEEP_ALIVE=1` 时允许 Client 在断连后继续驻留提供本机 ProjectForge 服务。

## 后果

- **正面**：同机调用方获得低延迟、可离线、与远程控制面零锁冲突且账本一致的 ProjectForge 能力；多机共用同一份 Server 维护的 Token，无需逐机手动分发密钥。
- **负面 / 约束**：这是对「业务操作一律经 Server」原则的明确、受限例外（仅限同机 ProjectForge）；本机直连请求不经过 Server 的 `ProjectForgeAudit` 与 MCP Profile 裁剪，权限边界由本机 OS 账户与集群 Token 共同承担。
