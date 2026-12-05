# ADR-0072：访问 Token 的服务端加密托管与按需查看（修订 ADR-0011）

- 状态：Accepted
- 日期：2026-12-06
- 决策者：项目维护者
- 关联：[ADR-0011](./0011-server-side-opaque-authentication-and-actor-context.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[`docs/design/identity-and-authentication.md`](../design/identity-and-authentication.md)、[`docs/security.md`](../security.md)

## 背景

[ADR-0011](./0011-server-side-opaque-authentication-and-actor-context.md) 决定访问 Token（`Credential`）仅在创建时返回一次明文，SQLite 只保存不可逆的 SHA-256 摘要（`tokenHash`）。但随着 VCPDeck CLI、MCP 网关与多工作环境发版（[ADR-0071](./0071-server-managed-release-signing-and-build-assets.md)）的日常高频使用，维护者在切换新设备或重新配置 IDE/CLI 时需要频繁在控制台查看和复制既有 Token，而不是每次丢失都重新创建并替换旧标签。

直接改为在 SQLite 中保存 Token 明文列会导致数据库备份泄露即暴露全部长期凭据，因此需要在保留 `tokenHash` 认证链路的前提下，引入与 `data/mcp/root.key` 一致的独立根密钥加密托管与显式查看边界。

## 决策

1. **修订 ADR-0011 决策 3，引入可空加密托管列与独立根密钥。**
   - `Credential` 的认证校验与索引仍然只使用 `tokenHash`（SHA-256），opaque token 格式（`vcp_<64hex>`）保持不变。
   - `Credential` 新增可空列 `encryptedToken String?`（expand-only 迁移）。新建 Token 在写库时使用 AES-256-GCM（12 字节随机 IV + 16 字节 authTag，编码为 `v1:<base64>`）加密保存，SQLite 中不落明文。
   - 加密根密钥默认保存在版本目录外的数据根 `<VCPDECK_APP_DIR|cwd>/data/auth/token-secret.key`（POSIX `0700`/`0600`，Windows `icacls` 仅保留 `SYSTEM`/`Administrators`/当前服务账号），支持显式 `VCPDECK_AUTH_TOKEN_KEY_FILE` 只读优先；路径严禁经过符号链接或 Windows junction，严禁落入 `apps/` 目录。
   - 首次新建 Token 时若未配置显式只读路径且默认根密钥不存在，则原子生成 32 字节密码学随机根密钥；已有文件损坏、权限收紧失败或已有密文但根密钥缺失时一律 fail closed（`503 AUTH_TOKEN_KEY_UNAVAILABLE`）。

2. **历史兼容性与已撤销 Token 策略。**
   - 本决策落地前已创建的存量 `Credential` 记录 `encryptedToken = NULL`，因 `tokenHash` 不可逆，仍然不支持查看（列表返回 `canReveal: false`）。
   - 本决策落地后新建的 Token 在被撤销（`revokedAt` 非空）后**保留** `encryptedToken`，仍然允许本人按需查看和复制以供核对或审计，但其认证能力在 `revokedAt` 写入瞬间即失效。

3. **列表脱敏 + 显式按需查看 + 仅限 Web 登录会话。**
   - `GET /api/auth/tokens` 保持只返回元数据，新增 `canReveal: boolean`（等于 `encryptedToken !== null`），绝不返回 `tokenHash`、密文或明文。
   - 新增 `POST /api/auth/tokens/:id/reveal`（响应带 `Cache-Control: no-store`）：仅在校验 `cred.identityId === actor.identityId` 且 **`actor.source === "web"`**（即浏览器 Cookie 登录会话）时解密返回明文。
   - 通过 Bearer Token 调用 `/reveal` 一律拒绝（`403 AUTH_SESSION_REQUIRED`），避免单一 CLI/MCP Token 泄露后被用来拖取同一 Identity 名下的全部其他 Token。

## 候选方案

- **SQLite 直接存储明文列**：实现最简单，但 `server.db` 及备份文件一旦泄露会直接暴露全部长期可用 Bearer Token，违反凭据与数据分层隔离原则，不采用。
- **允许同 Identity 的 Bearer Token 调用 `/reveal`**：方便自动化读取其他 Token，但会放大单凭证泄露半径（一把低权重环境 Token 可换取全部高敏环境 Token），不采用。
- **撤销时清空 `encryptedToken`**：安全冗余略高，但维护者明确需要撤销后仍能核对复制历史记录标签与密钥值；且 `revokedAt` 已阻断认证，保留密文的风险可控。

## 后果

- 新增运维密钥资产 `<VCPDECK_APP_DIR|cwd>/data/auth/token-secret.key`，需纳入 [`docs/operations.md`](../operations.md) 备份清单（丢失该密钥将导致既有加密 Token 无法解密，但不影响既有 `tokenHash` 认证）。
- `@vcpdeck/shared`、`@vcpdeck/sdk`、Server `AuthModule` 与 Frontend `TokensPanel` 同步扩展，旧版仅存哈希的历史 Token 在前端给出明确不可查看提示，不影响既有登录、创建与撤销语义。

## 验证与退出条件

- 自动测试覆盖：`token-secret.key` 原子创建/损坏/符号链接/禁入 `apps/` fail closed；AES-256-GCM 加解密篡改拦截；Web Cookie 成功查看有效与已撤销 Token；Bearer Token 调用 `/reveal` 返回 `403 AUTH_SESSION_REQUIRED`；历史 `encryptedToken = null` 返回 `409 AUTH_TOKEN_NOT_REVEALABLE`；跨 Identity 访问返回 `404`；Frontend「查看 / 隐藏 / 复制」及不可查看提示交互测试。
- 全仓构建、单元/组件测试、`pnpm lint` 与 `git diff --check` 通过。
