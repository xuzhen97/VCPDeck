# ADR-0074：受管出站代理池与外部读取复用

- 状态：Accepted
- 日期：2026-12-06
- 决策者：项目维护者
- 关联：[ADR-0009](./0009-trusted-operator-security-domain.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[ADR-0073](./0073-mcp-server-local-stdio-upstreams.md)、[ADR-0075](./0075-mcp-oauth2-dcr-and-google-login.md)

## 背景

在境内网络环境运行 VCPDeck 控制面时，外部远程 MCP 上游、本机 `stdio` 子进程以及需要访问海外身份提供方（如 Google OAuth2）的出站链路往往需要通过代理访问外网；而国内 SaaS 服务（如 `flomo`、`siyuan`）及本机内部通信必须直连，不能使用进程级全局 `HTTPS_PROXY` / `NODE_USE_ENV_PROXY=1` 一刀切。

同时，运维人员不希望通过修改宿主环境变量并重启 Server 来切换代理，而是希望在控制台以功能配置方式维护多条命名代理、随时测试与切换；并且宿主机或授权客户端上的其他程序与脚本也需要从 VCPDeck 统一读取、复用同一份代理配置。

## 决策

1. **新增受管出站代理池（`OutboundProxy` 表与 `/settings/proxies`）。**
   - 协议支持 `http`、`https` 与 `socks5`。其中 `socks5` 在建连与导出 URL 时固定采用远端域名解析语义（协议层面对应 RFC 1928 `ATYP=0x03 DOMAINNAME`，导出 URL 统一为 `socks5h://`），避免本地 DNS 污染。
   - 保持零新增第三方运行时依赖：Server 侧基于 Node.js 标准库 `node:http`、`node:https`、`node:net`、`node:tls` 实现 HTTP CONNECT（含 TLS 封装的 `https` 代理与 `Proxy-Authorization`）及 RFC 1928 / RFC 1929 SOCKS5 隧道，并暴露兼容 `globalThis.fetch` 的 `createProxyFetch()`，支持 JSON 响应、SSE 流式读取与 `AbortSignal`。
   - 代理凭据（可选 `password`）使用版本目录外独立根密钥 `<VCPDECK_APP_DIR|cwd>/data/proxy/root.key`（支持只读覆盖 `VCPDECK_PROXY_KEY_FILE`）执行 AES-256-GCM 加密托管；根密钥缺失或损坏时 fail closed（`PROXY_KEY_UNAVAILABLE`）。

2. **全端读写权限与防泄密边界。**
   - 仅 `admin` 身份可创建、修改、删除及执行代理连通性测试（`POST /api/proxies/:idOrSlug/test`）；删除仍被 MCP 上游或 OAuth 配置引用的代理时返回 `409 PROXY_IN_USE` 阻止误删。
   - `GET /api/proxies` 与 `GET /api/proxies/:idOrSlug` 永远只返回脱敏摘要（`hasPassword` 等），不回显明文密码或代理 URL 中的凭据。
   - 新增显式解析接口 `POST /api/proxies/:idOrSlug/resolve`（响应头 `Cache-Control: no-store`），返回可直接消费的代理 URL（含账密）与 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` 映射，供外部程序与 `vcpdeck proxies url/env` 复用。
   - 沿用 [ADR-0009](./0009-trusted-operator-security-domain.md) 单信任域约定，允许已认证操作员的 Web Cookie 与静态 `vcp_...` Bearer Token 调用 `resolve`；**明确拒绝**受限的 MCP OAuth Token（`vcp_oa_...`）调用，且不在 MCP 内建工具响应中吐出明文密码。

3. **MCP 全链路按需选择代理。**
   - `McpUpstream` 新增可空 `proxyId` 外键（`onDelete: Restrict`）：远程 `streamable-http` / `sse` 上游通过 `proxyUrl` 驱动 `createProxyFetch`（纳入连接池配置摘要，变更代理即时重建）；本机 `stdio` 上游在构造白名单环境时注入 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` 并在诊断日志与 `stderr` 片段中对代理凭据做脱敏；Google OAuth2 登录同样可独立绑定 `googleProxyId`。
   - 代理被修改或停用时，自动失效依赖它的 MCP 上游连接池条目。

## 候选方案

- **通过环境变量全局 `HTTPS_PROXY` + `NODE_USE_ENV_PROXY=1`**：影响 Alibaba 直传、本地 Launcher 通道与境内 MCP 上游，且变更必须重启进程，不采用。
- **在 `GET /api/proxies` 列表接口直接返回明文代理 URL**：会导致普通浏览或列表页抓取暴露凭据，不采用；改为列表脱敏 + 显式 `no-store` `POST /resolve` + 禁止 `mcp-oauth` 令牌访问。
- **引入第三方 `proxy-agent` / `socks` 依赖**：会增加打包体积并绕开项目“优先使用 Node.js 标准库”的工程约定，暂不采用。

## 后果

- 控制台可热切换每条 MCP 链路直连或走特定代理，其他程序可通过 SDK / CLI / REST 直接复用同一份集中托管的代理配置。
- `createProxyFetch()` 目前面向 HTTP/1.1 隧道连接封装，已充分覆盖 MCP JSON-RPC、SSE 与 Google OAuth2 请求。

## 验证与退出条件

- 启动本地 Mock HTTP（无认证与 Basic Auth）、HTTPS 与 SOCKS5（含 RFC 1929 账密与 `ATYP=0x03` 域名校验）代理服务器，端到端验证 `createProxyFetch()` JSON/SSE 往返及 `AbortSignal` 取消；
- 验证 `ProxyService` 加密托管、引用删除拦截、停用拒绝、MCP 连接池重建与 `stdio` 子进程环境变量注入及脱敏；
- 验证 `POST /api/proxies/:idOrSlug/resolve` 拒绝 `vcp_oa_...` OAuth Token 且响应头含 `Cache-Control: no-store`。
