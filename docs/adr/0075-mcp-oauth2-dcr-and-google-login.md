# ADR-0075：MCP 网关支持标准 OAuth 2.1 / DCR 与可选 Google OAuth2 登录

- 状态：Accepted
- 日期：2026-12-06
- 决策者：项目维护者
- 关联：[ADR-0011](./0011-server-side-opaque-authentication-and-actor-context.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[ADR-0074](./0074-managed-outbound-proxies.md)

## 背景

[ADR-0068](./0068-mcp-server-and-lazy-gateway.md) 上线的 `/api/mcp/:profile` 端点目前仅支持静态 Bearer Token（`vcp_...`）与 Web Cookie。在连接 Gemini 网页版（「连接到 MCP 服务器」）、Gemini CLI 等遵循 **MCP Authorization 规范** 的客户端时，客户端会在无凭据探测 `/api/mcp/:profile` 收到裸 `401` 后直接拒连，要求服务端具备标准 OAuth 2.1 发现、PKCE 授权流及动态客户端注册（DCR）或静态 Client 凭据能力。

同时，运维需求明确要求：
1. 必须 **100% 保持现有 Web Cookie、`vcp_...` Bearer Token、`VCPDeckBridge`、`vcpdeck mcp stdio` 与现有脚本无感知兼容**；
2. 授权阶段既要支持 VCPDeck 本地账号密码，也要允许按需启用 **Google OAuth2 登录**（且 Google 出站调用能通过 [ADR-0074](./0074-managed-outbound-proxies.md) 受管代理池出海）。

## 决策

1. **VCPDeck 自建 MCP OAuth 2.1 Authorization Server（+ RFC 7591 DCR），双轨并存不替代旧鉴权。**
   - 仅当数据库 `McpOAuthConfig.enabled === true` 且未认证请求命中 `/api/mcp/:profile` 时，在 `401` 响应附带 `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/api/mcp/<profile>"`（RFC 9728）；其余全部控制面 API 仍保持原有裸 `401 AUTH_REQUIRED` 行为。
   - 已携带 Web Cookie 或静态 `vcp_...` Bearer Token 访问 `/api/mcp/:profile` 的既有客户端直接通过 `AuthGuard`，与之前完全一致。
   - 暴露 `@Public()` 标准元数据与 OAuth 2.1 端点（同时放行 [frontend-static.ts](file:///c:/VCPHub/VCPDeck/packages/server/src/static/frontend-static.ts) 中的 `/.well-known/` 免受 SPA HTML 回退吞噬）：
     - `GET /.well-known/oauth-protected-resource` 与 `GET /.well-known/oauth-protected-resource/api/mcp/:profile`（RFC 9728）
     - `GET /.well-known/oauth-authorization-server`（RFC 8414）
     - `POST /api/mcp/oauth/register`（RFC 7591 DCR：校验 `redirect_uris` 仅允许 `https://` 或本机回环 `http://localhost` / `http://127.0.0.1`）
     - `GET /api/mcp/oauth/authorize`（跳转独立授权确认页 `/oauth/authorize?tx=...`）与授权决策接口
     - `POST /api/mcp/oauth/token`（支持 `authorization_code` 强制 `PKCE S256`、`resource` 一致性校验与一次性 `code` 作废；支持 `refresh_token` 轮换）
     - `POST /api/mcp/oauth/revoke`（RFC 7009）

2. **MCP OAuth 令牌独立前缀与最小作用域隔离。**
   - OAuth 颁发的 Access Token（前缀 `vcp_oa_`）与 Refresh Token（前缀 `vcp_or_`）在 SQLite 仅保存 SHA-256 摘要，并绑定授权时的 `profileSlug`（RFC 8707 `resource`）。
   - `AuthGuard` 对 `vcp_oa_` 令牌做独立分支鉴权，输出 `ActorContext`（`source: "mcp-oauth"`、`oauthProfileSlug`），且**硬性限定只能访问 `/api/mcp/<oauthProfileSlug>`**，拒绝访问跨 Profile 网关及所有其他控制面接口（`/api/clients`、`/api/jobs`、`/api/proxies/*/resolve` 等）。

3. **Google OAuth2 作为授权页可选身份验证器（IdP），不接管本地登录与下游令牌格式。**
   - 控制台在「MCP 网关 → OAuth 认证」内配置 `McpOAuthConfig`（`enabled`、`publicOrigin`、`allowDynamicRegistration`、`googleEnabled`、`googleClientId`、AES-256-GCM 加密的 `googleClientSecretCiphertext`、邮箱→`Identity` 映射白名单 `googleAllowedEmailsJson` 及可选 `googleProxyId`），零环境变量依赖。
   - 若启用 Google 登录，Server 通过 `ProxyService` 选定代理（或直连）向 `https://oauth2.googleapis.com/token` 换票，并使用 `node:crypto` 拉取并校验 Google JWKS 公钥与 `id_token`（严格验证 `iss`、`aud === googleClientId`、`exp`、`nonce`、`email_verified === true` 与白名单邮箱），校验通过后签发受控会话继续完成 `/oauth/authorize` 确认，最终仍由 VCPDeck 颁发 `vcp_oa_` 令牌给 Gemini。
   - 当未配置 Google 或 Google 网络不可达时，授权页本地账号密码登录与已有 `vcp_...` Bearer Token 通道均不受影响。

## 候选方案

- **直接把 `https://accounts.google.com` 配为 RFC 9728 `authorization_servers`**：Google 不支持 RFC 7591 DCR、对 MCP `resource` 参数兼容差、且 Google opaque access token 每次调用都依赖远端 `tokeninfo` 联网校验并难以原生绑定 VCPDeck `Profile`/权限撤销，不采用。
- **在原有 `Credential` 表复用 `vcp_...` 前缀存放 OAuth 令牌**：会让外部 AI 客户端获得控制面全权 REST 访问权限，扩大安全暴露面，不采用。

## 后果

- Gemini 网页版等标准 OAuth MCP 客户端可直接完成无感发现、动态注册与带过期/可撤销控制的授权接入，而无需下发长期高权限静态 Token。
- 管理员可在网页端一键启停 OAuth、配置 Google 登录与出站代理并随时吊销已颁发令牌。

## 验证与退出条件

- 自动测试覆盖 `/.well-known/*` 不被 SPA 拦截、未认证 `/api/mcp/:profile` 返回 RFC 9728 `WWW-Authenticate`（普通 `/api/*` 不受影响）、DCR 重定向校验、PKCE `S256` 换票与 `Refresh Token` 轮换、`vcp_oa_` 跨 Profile 与跨 REST API 拦截、原 `vcp_...` / Cookie 回归不变，以及本地 Mock Google OAuth2（含代理隧道 + RSA `id_token` 验签与邮箱白名单拦截）。
