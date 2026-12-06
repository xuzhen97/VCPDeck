# ADR-0073：MCP 网关支持 Server 本机 `stdio` 上游

- 状态：Accepted
- 日期：2026-12-06
- 决策者：项目维护者
- 关联：[ADR-0009](./0009-trusted-operator-security-domain.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)

## 背景

[ADR-0068](./0068-mcp-server-and-lazy-gateway.md) 落地了 VCPDeck 控制面内置的 MCP Server 与懒加载 MCP Gateway，但 V1 仅支持 `builtin`、`streamable-http` 与 Legacy `sse` 三种上游，导致以标准 `mcpServers` JSON（`command` + `args` + `env`）分发的生态 MCP 服务（如 `@modelcontextprotocol/server-github`、`mcp-server-fetch` 等）必须额外借助外部桥接器转成 HTTP 才能接入网关。

同时，`ADR-0068` 已通过 `UpstreamMcpTransport`、`McpUpstream.configJson` 和 AES-256-GCM 凭据加密底座为 `stdio` 预留了增量扩展点。

## 决策

1. **在控制面 `McpUpstreamClientPool` 中新增 Server 本机 `stdio` 上游传输（`StdioUpstreamClient`）。**
   - `MCP_EXTERNAL_TRANSPORTS` 扩展为 `["streamable-http", "sse", "stdio"]`，不改变既有 `builtin`、`streamable-http`、`sse` 语义，也不改 SQLite / Prisma 表结构。
   - `McpUpstream.configJson` 存储 `{ command, args, cwd, timeoutMs, publicEnv }`；`secretCiphertext` / `secretKeyVersion` / `secretHeaderNames` 列复存加密后的 `secretEnv` 及其键名，接口投影映射至 `secretEnvNames`，永不回显明文。
   - 保持零第三方运行时依赖，仅使用 Node.js 标准库与 `@vcpdeck/shared` 严格校验器。

2. **按需懒启动、在途保护与进程树清理。**
   - 读取 `McpToolCache` 或列表/检索元数据时不启动子进程；仅在 `sync` 或 `tools/call` 时通过连接池按需 `spawn`，多请求复用同一子进程并在空闲 TTL（5 分钟）后回收。
   - 连接池跟踪条目 `inFlight` 计数，在途调用期间禁止 `evictExpired()` 提前驱逐。
   - Windows 上通过精确路径/PATHEXT 探测将 `.cmd`/`.bat` 垫片改写为 `cmd.exe /d /s /c "<quoted>"`（禁止开启 `shell: true`）；POSIX 下以 `detached: true` 启动。关闭或回收时先结束 `stdin` 等待宽限退出，超时后调用跨平台进程树清理（Windows `taskkill /T /F`，POSIX `kill(-pid, SIGTERM/SIGKILL)`），防止 `npx`/`uvx` 派生进程残留。
   - 逐行解析 `stdout` JSON-RPC 2.0 响应，跳过子进程启动期非 JSON 日志行，并限制单行 ≤ 4 MiB；截留脱敏后的 `stderr` 尾部片段用于排障回显。

3. **环境变量隔离与最小安全护栏。**
   - 子进程环境变量仅从宿主白名单（`PATH`、`HOME`/`USERPROFILE`、`TEMP`/`TMP`、代理与包管理器缓存及 Windows 系统基础变量）构造，显式屏蔽 `VCPDECK_*`、`DATABASE_URL` 等控制面机密，再叠加 `publicEnv` 与解密后的 `secretEnv`。
   - 控制面执行边界：**仅 `admin` 身份可创建、修改或删除 `stdio` 上游**（返回 `403 FORBIDDEN`）；普通已认证操作员仍可通过被授权的 Profile 调用 `stdio` 上游工具。
   - 提供服务端开关 `VCPDECK_MCP_STDIO_ENABLED`（默认开启；设为 `"false"` 时禁止创建、同步、调用及开启 `stdio` 上游，返回 `403 MCP_STDIO_DISABLED`，仍允许管理员停用或删除存量配置）。

4. **全栈消费与一键导入体验。**
   - `@vcpdeck/shared` 提供 `parseMcpServersJson` 统一解析标准 `mcpServers` JSON，默认将导入配置中的 `env` 归入加密 `secretEnv`；CLI（`--from-mcp-json` / `--secret-env-file` / `--secret-env-stdin`）与驾驶台 UI 共用同一解析契约。
   - 跨机 VCPDeck Client 机载隧道（`client-relay`）仍留作后续独立扩展，本期严格限定于 Server 本机。

## 候选方案

- **开放任意操作员配置 `stdio` 上游**：会把 Server 宿主机进程启动权暴露给非管理员操作员，扩大控制面主机暴露面，不采用。
- **使用 `shell: true` 启动 `npx`**：会引入命令注入和参数引号歧义风险，不采用；改为沿用精确 `.cmd`/`.bat` 探测与显式参数数组包装。
- **将 `process.env` 全量透传给子进程**：会导致 `VCPDECK_PSK`、`DATABASE_URL` 等机密暴露给第三方 MCP 包，不采用。

## 后果

- 个人工作台可直接粘贴生态 `mcpServers` JSON 接入 `server-github` 等海量 `stdio` MCP 工具，无需外部代理进程；结合 `lazy-meta` 模式仍保持常数级上下文 Token。
- `stdio` 上游依赖 Server 宿主机存在对应命令与运行时（如 Node.js/`npx`、`uvx`），且进程以 Server 账户权限运行，需纳入 Server 宿主机运维范围。

## 验证与退出条件

- 自动测试覆盖 Shared `stdio` 与 `mcpServers` JSON 解析、环境变量隔离与密钥脱敏、Windows `.cmd` 解析与进程树清理、Mock Node.js stdio 子进程握手/杂音跳过/`inFlight` 防误逐/崩溃自愈、非 admin 与 `VCPDECK_MCP_STDIO_ENABLED=false` 拦截、CLI `--from-mcp-json` 与前端导入流程。
- 全仓 `pnpm build`、`pnpm test`、`pnpm lint` 通过。
