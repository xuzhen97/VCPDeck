# VCPDeck 安全模型与维护要求

> 状态：Current｜维护责任：安全负责人/模块维护者｜最后核验：2026-10-12｜适用版本：`0.19.2` / 当前 `main`

## 1. 安全结论

VCPDeck 是高权限远程管理系统。任意已认证业务身份目前都可以执行远程命令、操作文件、创建终端、控制 修改 Storage/FRP 并读取共享 Job 元数据。admin 只额外管理身份；系统没有细粒度 RBAC、多租户或按资源授权。

因此部署边界必须是“少量可信操作者 + 受控网络 + 专用运行账户”，不能按公网多租户 SaaS 的安全假设部署。

## 2. 资产与敏感数据

最高敏感级别：

- 用户密码、Session Cookie、Bearer Token；
- Client PSK、Launcher Token、FRPS Token；
- 阿里云 clientSecret/accessToken/refreshToken；
- Storage 签名 URL；
- Storage Share 的长期公开 URL（Token 是 bearer capability；数据库仅保存其 SHA-256 哈希）；
- 命令、脚本、环境变量、路径、终端正文、prompt/响应和文件内容；
- Release 构件、上传分片 URL及下载路径；
- Client 一键安装 bootstrap 响应和目标机 `launcher.env`；
- **Git SSH 共享私钥及其加密根密钥**（Server 侧密文 + 自动创建或显式指定的根密钥文件 + 获选 Client 的受管副本）；
- **Tailnet Auth key、其加密根密钥与 Client 受限临时凭据文件**；机器摘要中的节点名与私网地址也按敏感运维信息处理；

这些内容不得进入普通日志、遥测、截图、Agent 回复、Issue 或未经加密的备份。

## 3. 信任边界

```text
Browser / SDK / CLI ──身份认证──> Server
外部消费者 ──长期 opaque Token──> Server 公开 Storage Share
Client ──PSK──> Server /client
Server ──受管密钥下发──> Client Git SSH 运行材料
Server ──30 秒单播 Auth key──> Client 受限临时文件
Server/Client ──本机随机 Token──> Launcher
Browser/Client ──短期签名──> Storage
Client frpc ──FRPS Token──> FRPS
Server ──OAuth Token──> 外部存储
```

Server 是控制面信任中心，但仍必须把 REST body、Socket payload、外部 API 响应、文件流和 Client 状态报告视为不可信输入。

## 4. 认证与授权

### 4.1 用户身份

- 密码使用 bcrypt；Session 为服务端 opaque token（仅存 SHA-256 摘要），新建 Credential 在保留 `tokenHash` 校验链的同时经独立根密钥（`data/auth/token-secret.key`，`VCPDECK_AUTH_TOKEN_KEY_FILE` 只读覆盖）AES-256-GCM 加密托管写入 `encryptedToken`（[ADR-0072](./adr/0072-encrypted-token-custody-for-reveal.md)）；
- Cookie 为 HttpOnly、SameSite=Strict；生产必须 `Secure=true` 并使用 HTTPS；
- `GET /api/auth/tokens` 仅返回 `canReveal` 标记不直接暴露明文；按需查看端点 `POST /api/auth/tokens/:id/reveal` 仅允许本人 Web Cookie 会话调用（拒绝 Bearer Token，防单 Token 泄露拖取全量凭据）；历史升级前仅哈希记录仍不可查看；当前新 Credential 无默认过期、lastUsedAt 不更新；
- 禁用 Identity 会撤销 Session并阻止认证，但未撤销 Credential 会在重新启用后恢复有效；
- 修改密码不撤销既有 Session/Token，`/app` 既有 Socket 也不会因后续禁用/撤销被主动断开；
- 最后 admin 当前可被禁用，Bootstrap 又会把 disabled admin 计为已存在，存在管理面锁死风险；
- admin-only 范围当前包含身份管理、Server 本机 `stdio` MCP 上游配置（[ADR-0073](./adr/0073-mcp-server-local-stdio-upstreams.md)）、受管出站代理池写操作（[ADR-0074](./adr/0074-managed-outbound-proxies.md)）与 MCP OAuth 配置管理（[ADR-0075](./adr/0075-mcp-oauth2-dcr-and-google-login.md)）；
- **MCP OAuth 2.1 双轨隔离**：启用 OAuth 后，签发的 `vcp_oa_...` 访问令牌仅存储 SHA-256 摘要，并严格绑定单个 `profileSlug`——除对应 `/api/mcp/<profileSlug>` 端点外，在 `AuthGuard` 层拦截一切管理接口、其他 Profile 及 `/api/proxies/*/resolve`。`vcpdeck_oauth_gstate` 与 Google 回调签发的 `vcpdeck_session` Cookie 使用 `SameSite=Lax` 以兼容跨站回调；Google `id_token` 本地执行 RSA-SHA256 JWKS 验签并强制 `email_verified` 与管理员配置的邮箱白名单映射。认证详情见 [`design/identity-and-authentication.md`](./design/identity-and-authentication.md)。

### 4.2 CLI 环境与凭据

- 用户级 `~/.vcpdeck/cli/config.json` 只保存 Server、兼容密码环境的用户名和凭据环境变量名，不保存密码、Bearer Token、Cookie 或 PSK；非 Windows 权限收紧为 `0600`；
- 项目 `.vcpdeck.json` 只能选择用户级环境，不能覆盖 Server 或认证，防止不可信仓库诱导 CLI 把本机秘密发送到攻击者 Server；
- 项目选择器仍可指向本机已注册的生产环境，因此 CLI/Skill 的写入、执行、发布等副作用操作必须展示最终环境、Server 和来源；确认门不是 Server 授权边界；
- 项目或用户配置损坏、字段未知、版本不支持、环境不存在时 fail closed，不静默回退到其他环境；
- 推荐在 Frontend `/settings/tokens` 按用途创建 Bearer Token；Credential 与 Identity 关联，CLI 与 SDK 可共用，个人资料修改用户名不改变 Token 身份；泄漏时撤销具体 Token；
- 密码/Token 环境变量值只进入 CLI 进程内存；`env current/list/show` 只显示变量名，`env check` 只显示 `/api/auth/me` 返回的身份摘要。环境变量并非系统凭据保险箱，同账户进程仍可能读取；
- `--password` 只作为直连兼容参数，可能进入 Shell history/进程列表；新命名环境推荐 `--token-env`。完整规则见 [`design/cli.md`](./design/cli.md) 和 ADR-0017。

### 4.3 Client

- `/client` 使用单个共享 PSK；
- 当前没有每 Client 独立证书、PSK 标识、轮换重叠窗口或 mTLS；
- PSK 泄露意味着攻击者可能伪装 Client，因此必须使用高熵随机值、限制配置权限并定期轮换；
- Server/Client 实际读取 `VCPDECK_PSK`；示例中的 `VCPDECK_CLIENT_PSK` 当前无效；
- Client 一键安装开关默认关闭。启用后，任何能访问 Server 安装入口的机器都可从 bootstrap 取得共享 PSK；命令和公开脚本本身不含 PSK，bootstrap 禁止缓存和普通日志记录；
- 禁用安装入口只拒绝后续安装请求，不轮换 PSK、不断开已有 Client，也无法撤销已经取得的 PSK。
- **Git SSH 受管密钥分发沿用上述共享 PSK**（ADR-0038）：选机、socket 绑定、重复连接标记与本地清理都只是运维机制。持有 PSK 的机器可以冒用已选 Client ID 领取私钥，因此「选定机器」不是保密或单机撤销保证；任一受信机器或 PSK 泄漏，都按**整套 Git 私钥失陷**处置（Git 服务撤销旧公钥 → 轮换新密钥并人工登记 → 只向仍受信机器分发 → 轮换 PSK）。

### 4.4 授权缺口

当前任意有效业务身份可访问所有 Client/Job/Storage/FRP/Terminal。Frontend 隐藏按钮和“确认操作”不是授权边界。若增加非完全可信用户，必须先设计资源级授权和审计，不能只增加 UI 角色。

### 4.5 提升权限 Client

Windows 一键安装（ADR-0027）在 `NT AUTHORITY\SYSTEM`（SID `S-1-5-18`）下注册 `\VCPDeck\Client` 开机任务，因此 Launcher、Client、Job、Terminal 和 Files 以 **LocalSystem（root 等价）** 身份运行，**无需用户登录**；它使用 `C:\ProgramData\VCPDeck\Client` 的独立运行目录与私有 Node，不继承安装者的用户 Profile/环境，也不因此把管理员身份授予标准用户。任务 action、`launcher.env` 与 Client 根目录以 `icacls` 关闭继承并只授权 SYSTEM 与 Administrators；目录使用可继承的 `(OI)(CI)F`，否则子目录会失去全部 ACE 而拒绝所有人访问。Client 注册上报 `installation.mode=windows-system-task` 与 `capabilityDetails.privileged.mode=windows-system`；旧 Client 缺字段时只判“未报告”，控制面不得推断为低权限或已经合规。

Linux A2 新安装的 `vcpdeck` 专用账户持有 `NOPASSWD: ALL`，是 **root 等价** Client：Job、Terminal、可显式 `sudo -n` 执行任意 root 命令，不受沙箱限制，继承目标机 OS 账户的全部权限。

- **审计边界**：Server 只记录控制面、Job 输出与 Session 生命周期；**不**声称完整的主机级 root-shell 审计，也不防目标机本地篡改。需要强审计/隔离的目标机不应作为 root 等价 Client。
- **上报与展示**：Client 注册上报 `capabilityDetails.privileged`（`sudo-all`/`windows-system`/`unavailable`）与 `installation.mode`；Server 用 Shared `getClientInstallationCompliance` 统一判定，驾驶台与 CLI 显式展示系统级部署或“需要人工升级：<稳定原因>”，`jobs run`/`pi run` 执行前提示“Server 仅记录控制面/Job/Session 审计”。旧 Client 未上报时按“未报告”展示，不推断为任何能力。
- **环境隔离（E1）**：专用账户 HOME 独立，安装器不复制旧用户 `.pi`/`.ssh`/`.gitconfig`/shell 配置或个人凭据。

## 5. 输入与执行安全

- Shared 的 Terminal parse 函数是跨信任边界的强制入口；
- Job type、payload、timeout、capability 必须在 Server 和 Client 两侧校验；
- `exec` 最终继承 Client 运行账户权限，不是沙箱；command 当前使用系统 Shell，script 当前允许外部提交任意 `executable + args`；
- ADR-0010 已决定把 script 迁移到 Client 持有的 runtime ID，但该 registry 尚未实现，不能当作当前保护；
- 工作目录应来自受控 file roots/canonical path；exec 当前只校验 cwd 为非空字符串，仍可由可信调用方提交任意路径；
- Shell、PTY、frpc 和子进程启动参数应尽量使用参数数组；command 模式是显式保留的任意 Shell 入口；
- FRP 当前把 authToken/dashboardPassword 明文存入 SQLite 并通过 REST 返回，authToken 还进入 Job payload 和 Client TOML；同一 Client 单 frpc 与 Server 多实例模型不一致，详见 [`design/frp.md`](./design/frp.md)；
- 文件路径长期必须防止 traversal、symlink/junction 越界和平台路径差异；当前普通文件 Job 的 `rootDir` 未绑定 `file.roots`，`resolveSafePath()` 还会吞掉 symlink 越界异常并缺少不存在目标父链校验，Files root 目前不是完整授权边界；
- 未知事件、字段、状态和错误码应拒绝，不做宽松猜测。
- **Server 本机 `stdio` MCP 上游**：仅 `admin` 可创建/修改/删除，且可经 `VCPDECK_MCP_STDIO_ENABLED=false` 全局关闭；子进程环境变量仅继承宿主最小安全白名单并显式屏蔽 `VCPDECK_*`/`DATABASE_URL`，`secretEnv` 沿用独立根密钥 AES-256-GCM 加密并在诊断片段中脱敏，不开启 `shell: true`，空闲与关闭时清理完整进程树。
- **Git SSH 受管密钥不全局生效**：Client 只为 VCPDeck 自己创建的 Job、Terminal、子进程注入 `GIT_SSH_COMMAND`（指向受限 `ssh_config`），不修改整机或用户 SSH 配置，也不把私钥正文放进环境变量；未安装受管密钥时会移除继承来的 `GIT_SSH_COMMAND`。同账户进程仍可读取可用私钥，因此这不是同账户隔离。Server 侧的加密根密钥在首次生成时自动创建于版本目录外的数据根（受限权限），不再要求操作者手工生成文件；已有密文而根密钥缺失/损坏/错绑时拒绝生成与换代，不会静默换钥。该根密钥与 SQLite 同机，**只保护单独泄露的数据库备份/文件**，不构成整机或数据根失陷后的保密保证，两者必须配对备份。

## 6. 数据最小化

- Job payload 可能包含敏感 command、script、executable、args、cwd、文件路径和 `file.writeText` 正文；最终 stdout/stderr 及 `file.readText` 正文当前进入 Job result 和数据库备份，列表、详情、日志与保留策略必须按敏感数据处理；
- Server 不持久化终端正文、快照、输入和 reconnect token；
- TerminalAudit 仅记录生命周期；
- 错误 message 不得包含 stack、文件内容、Token、签名 URL或原始外部 API 响应；
- Release 和更新日志只记录版本、状态和安全失败摘要。

## 7. 文件与 Storage

- 签名 URL 必须绑定动作、key 和过期时间；
- Local 代理上传校验实际大小和 SHA-256；Alibaba 直传只校验声明字节数和 Provider 完成状态；Client import 当前只校验下载字节数，不计算或比较 SHA-256；
- 外部直传凭据应最小权限、短时有效；
- Local Provider 使用随机 signSecret，并在缺失时持久化到 Storage 配置；该字段必须按密钥保护，轮换会使旧 URL 失效；
- Storage Provider 配置可能含 OAuth Token，API 只能返回安全摘要；
- Provider 切换不自动迁移/删除旧数据，应避免产生失控副本；
- Storage Share 默认长期有效，撤销后公开读取返回 410；有效分享锁定 File，必须先撤销再删除；Token 只在创建响应返回一次，泄露后只能撤销；
- 公开分享管理响应不含 Token、sharePath、Storage key 或 Provider URL；公开错误不透传 File ID、Provider 错误或签名 URL；
- 公开分享对图片和普通文件统一返回不可缓存 302；Alibaba 等外部 Provider 的正文不经过 Server，Local 正文仍由 Server Storage 数据端点提供；
- 图片 MIME、`Content-Disposition`、缓存和内联行为由 Provider 响应决定，外部 Provider 响应不由 VCPDeck 注入 SVG CSP 或 `nosniff`；调用方不得假设分享一定内联展示，浏览器也不得执行不可信上传内容；
- running 文件 Job 的 cancel/timeout 当前不会可靠中止 fs、HTTP 或分片操作，断线终局也没有持久补报；结果不明时不得自动重试写、移、删或 import；
- 文件 Job payload 和 Gateway progress/done/cancelled 仍缺严格双端 parser 与当前 Socket/Job Client 再绑定校验。

## 8. 终端

终端是长生命周期交互资源，正文与快照不进入 Server 数据库；终端会话元数据、attachment/operator lease 与
生命周期审计由 Server 保存。真实 PTY、scrollback 与快照在 Client（见 [ADR-0007](./adr/0007-client-owned-interactive-runtime.md)
的 Terminal 部分）。

> Pi／DSH 专用集成已按 [ADR-0049](./adr/0049-retire-pi-dsh-integrations-and-focus-on-core-capabilities.md)
> 退役：不再有 Pi 凭据、Bundle、RuntimeSpec 或 Extension 威胁面，相关小节与凭据表项已移除。

## 9. Release 与供应链

Release 采用「Ed25519 签名清单 + 逐文件 SHA-256 + 解压路径预检」保护更新包完整性与来源（旧无签名包仅作过渡兼容，见 [ADR-0063](./adr/0063-content-addressed-release-artifacts.md)）。自 [ADR-0071](./adr/0071-server-managed-release-signing-and-build-assets.md) 起，Ed25519 发布签名私钥、受锁 `musl-pty` 与最近基线清单由 Server 数据根（`<VCPDECK_APP_DIR|cwd>/data/release/`）托管，受认证 CLI Bearer Token 保护；私钥永不出 Server，缺失或损坏一律 fail closed。

Alibaba Release 上传的数据面直接连接 Provider：Server 只签发/刷新短期单文件分片 URL并持久化会话元数据，不接收正文。URL 响应必须 `no-store`，不得进入数据库、Release、日志、错误或测试快照；CLI 不持有 Provider OAuth 长期凭据。Provider 创建任务固定大小，CLI 对实际发送字节二次计算 SHA-256，Launcher 下载后再次复核；Server 不读取直传正文，不能声称独立计算了直传内容哈希。

生产要求：

- 上传与远程签名控制面只允许可信身份和受控网络；
- 发布构建机、依赖锁文件、`musl-inputs.lock.json` 和构件目录受保护；
- SHA-256 通过独立可信渠道记录；
- Launcher 控制接口只绑定 127.0.0.1，`control.json` 权限限制为运行账户，公钥随 Launcher 构建注入；
- 依赖新 Launcher 的版本先人工升级并验证。

## 10. 网络安全

- 公网部署必须使用 HTTPS/WSS；
- 反向代理限制 Local/旧 Server legacy raw 请求体、超时和上传大小；Alibaba Release 正常上传只有小型 JSON 控制请求，构件正文不经过 Server；
- `/api/releases/:version/file`、`/api/status` 和签名 Storage 端点虽公开，仍应由网络 ACL、速率限制和审计保护；
- Server 当前没有内建速率限制、登录锁定、CSRF Token 或独立 Cookie 写请求 Origin Guard；SameSite=Strict 与精确 CORS 只降低部分风险；
- CORS 只允许明确 Frontend Origin，不能使用宽泛 Origin；
- FRPS Dashboard 不暴露到公网，凭据必须轮换；
- Launcher 端口不得通过代理或防火墙暴露。
- **Tailnet 是操作系统级第三方网络，不是 VCPDeck 数据面。** VCPDeck 控制通道仍必须使用 HTTPS/WSS，Tailnet 可达性不能替代认证、授权、TLS 校验或业务 ACL；本功能不自动修改目标机防火墙、DNS、路由、Exit Node 或子网路由。`backend=running` 与摘要中的地址只表示本机观测，不证明任意来源可达或物理直连。

## 11. 密钥生命周期

| 密钥 | 存储 | 轮换要求 |
| --- | --- | --- |
| 管理员密码 | 人员秘密管理器；DB 为 bcrypt | 人员变更/怀疑泄露立即轮换 |
| Bearer Token | 客户端秘密存储；DB 为摘要 | 每用途一个 Token，定期撤销 |
| Client PSK | Server/所有 Client 秘密配置 | 高熵；泄露时协调停机轮换 |
| Launcher Token | `control.json` | Launcher 每次启动随机生成 |
| FRPS Token / Dashboard 密码 | Server DB、Job payload、Client TOML/FRPS 配置 | 当前明文；受控轮换并重建映射连接 |
| Storage/OAuth Token | Storage config | 最小权限；撤销后验证状态 |
| Local signSecret | `StorageBackendConfig.config` | 自动生成后持久化；疑似泄露时轮换，旧 URL 随即失效 |
| Git SSH 共享私钥（密文） | Server DB（AES-256-GCM，`keyVersion` 分开记录）；获选 Client 的 `<VCPDECK_CLIENT_DATA_DIR>/git-ssh/id_ed25519`（POSIX 0600；Windows 用 `icacls` 关闭继承并授权 SYSTEM、Administrators **与当前运行账户**，收紧后回读校验当前账户仍可写——Client 未必以 SYSTEM 运行，漏授权会把运行账户挡在目录外导致安装必然失败） | 轮换需在 Git 服务删除旧公钥并登记新公钥，再重新分发；本地清理不等于 Git 服务已撤销 |
| Git SSH 根密钥 | 缺省由 Server 在版本目录外的数据根自动创建（`<VCPDECK_APP_DIR | 工作目录>/data/git-ssh/root.key`；POSIX 目录 `0700`/文件 `0600`，Windows ACL 授权运行账户、SYSTEM 与 Administrators）；显式 `VCPDECK_GIT_SSH_KEY_FILE`（与其它受管密钥分离）优先且只读 | 不进 DB/REST/Web/日志；缺失/损坏/错绑时生成与换代 fail closed（Server 启动与其他能力不受影响）；**必须与 SQLite 配对备份**，只恢复数据库无法解密既有私钥；绝不因文件缺失而重建 |
| Tailnet Auth key（密文） | Server DB（AES-256-GCM，`keyVersion` 分开记录）；Client 仅经当前注册 socket 的 30 秒单播拿到正文，写入权限受限的临时目录并在 Job 各终止路径清理 | 导入声明 `single`/`reusable`/`unknown` 与使用事实分离；同一 Job 只交付一次，`single`/`unknown` 交付后不自动重用，结果不明落 `uncertain`；删除本地记录**不撤销**提供方 key，也不证明设备退网 |
| Tailnet 根密钥 | 缺省由 Server 在首次导入时创建于版本目录外的数据根（`<VCPDECK_APP_DIR | 工作目录>/data/tailnet/root.key`；POSIX 目录 `0700`/文件 `0600`，Windows ACL 授权运行账户、SYSTEM 与 Administrators）；显式 `VCPDECK_TAILNET_KEY_FILE` 优先且只读；不复用 Git SSH 根密钥，不进 DB/REST/Web/日志 | 缺失/非法/解密失败统一 `TAILNET_KEY_UNAVAILABLE` 并 fail closed；**必须与 SQLite 配对备份**；已有密文时不重建、不静默换钥；轮换需重新导入或重加密既有凭据 |
| Release 签名私钥 | 托管于 Server 数据根 `<VCPDECK_APP_DIR | 工作目录>/data/release/signing.key`（POSIX 目录 `0700`/文件 `0600`，Windows ACL 授权运行账户、SYSTEM 与 Administrators）；显式 `VCPDECK_RELEASE_SIGNING_KEY_FILE` 优先且只读；不进 DB/REST/Web/日志 | 缺失/损坏/非 Ed25519 统一 `RELEASE_SIGNING_KEY_UNAVAILABLE` 并 fail closed，**绝不静默重建**；轮换必须先发版升级目标机 Launcher 内置公钥再切私钥 |
| 出站代理根密钥与密码密文 | 根密钥托管 `<VCPDECK_APP_DIR | 工作目录>/data/proxy/root.key`（`VCPDECK_PROXY_KEY_FILE` 只读覆盖）；代理密码经 AES-256-GCM 存 `OutboundProxy`；仅 `POST /api/proxies/:idOrSlug/resolve`（`web`/`cli` 操作者）与内部代理通道按需解密，`stdio` 报错日志与连接测试错误自动脱敏凭据 | 根密钥与 SQLite **必须同批次备份**；缺失或损坏时加密/解密 fail closed；严禁 `mcp-oauth` (`vcp_oa_...`) 调用 `resolve` |
| MCP 上游 / Google OAuth 根密钥与密文 | 根密钥托管 `<VCPDECK_APP_DIR | 工作目录>/data/mcp/root.key`（`VCPDECK_MCP_KEY_FILE` 只读覆盖）；加密存储上游敏感 Header、`stdio` `secretEnv` 与 `McpOAuthConfig.googleClientSecret` | 根密钥与 SQLite 同批次备份；OAuth Access/Refresh Token 仅存 SHA-256 摘要，支持管理后台逐条吊销与 Refresh 轮换 |

PSK 当前不支持双密钥平滑轮换。轮换应安排维护窗口：停止 Client → 更新 Server PSK并重启 → 更新各 Client → 验证注册。

## 12. 安全测试门禁

- 未认证/非 admin/禁用身份、最后 admin、自禁用和管理面恢复；
- Storage Share Token 格式、哈希持久化、管理面脱敏、公开 404/410/503、撤销、File 删除锁、Provider 永久缺失与临时故障分类；
- Session/Credential 撤销、过期、重新启用、密码修改、既有 `/app` Socket、strict parser 和登录限速；
- PSK 错误连接；
- Tailnet Auth key 不回显/不进 Job、日志、SSE 或错误文本，跨 socket 与错误 `jobId`/`requestId` 拒绝，TTL 过期、一次性交付、临时文件权限与清理、并发预留/结算和旧 Client 拒绝；
- FRP secret 脱敏、默认凭据、同 Client 多实例拒绝/隔离、端口、frpc 退出、Client 重启和删除孤儿；
- 路径 traversal、认证 root、symlink/junction、不存在目标父链和跨 root；
- exec 双端 parser、runtime capability、script/output/cwd 大小与路径边界、进程树取消；
- Terminal parser、operator/viewer/token、snapshot/output 同序列、上游 gap、UTF-8 上限、持续输入速率、generation、TTL/过期上报、真实 PTY 和进程树；
- 文件 Job 双端 parser、Socket/Job 归属、文本大小、覆盖、临时文件清理、取消、断线和 import SHA-256；
- 签名 URL 过期、篡改、动作混用；
- Release SHA-256 篡改与 zip 路径穿越；
- 日志中无密钥、命令正文和签名 URL；
- 依赖漏洞、secret scanning 和构件来源检查；
- 受管出站代理池：HTTP CONNECT 与 SOCKS5（`ATYP=0x03`）协议级隧道、引用删除保护、密码密文与报错脱敏、`resolve` 禁止 `mcp-oauth`；
- MCP OAuth 2.1 / Google 登录：`AuthGuard` 仅在 `/api/mcp/:profile` 输出 `WWW-Authenticate`、既有 Cookie 与 `vcp_...` 零回归、`vcp_oa_` 跨 Profile/后台越权拦截、PKCE S256、Refresh 轮换、Google `id_token` RSA-SHA256 验签与邮箱白名单。

## 13. 已知风险清单

1. 无细粒度授权，所有业务身份都是远程操作员；
2. 共享 Client PSK，无每机身份和双密钥轮换；
3. Release 无数字签名；
4. REST 错误格式尚未完全统一；
5. 无内建速率限制、登录锁定和完整安全审计；
6. 示例 PSK 变量名与实现不一致；
7. 开发启动使用 `db push`（不带 `--accept-data-loss`，会丢数据的变更会直接失败），生产升级仍无独立迁移流程；
8. 日志尚未全面结构化和自动脱敏；
9. exec script 当前允许 arbitrary executable/args，缺少 runtime capability、大小上限、cwd root 校验和进程树取消；
10. 远程文件 rootDir/symlink 边界不完整，文本内容可无硬上限进入 Job/SQLite，import 无 SHA-256，文件 Job 取消和断线补报不可靠；
11. 通用 Job progress/done/cancelled 未在 Gateway handler 内再次验证当前 Socket 与 Job 的 Client 归属；
12. Terminal snapshot/output 序列、上游 gap、UTF-8 snapshot 上限、输入速率、generation、SQLite 实时状态和 TTL/过期上报仍有可靠性偏移；
13. 认证业务普通 Error 可能返回 500，且缺登录限速、严格 parser、Credential 过期/lastUsed、既有 Socket 失效和最后 admin 防锁死；
14. FRPS 凭据明文存库/返回/进入 Job 与 Client TOML，同一 Client 多实例不可靠，删除/重启/进程退出缺可靠收敛。
15. **共享 PSK 下，能注册为某 `clientId` 的连接可接管该机器的 Tailnet 管理 Job，并收到一次性 Auth key。** 当前 socket/Job 归属校验只保证“发给当前连接”，不构成每机密码学身份；高权限或已失陷主机也能直接读取本机 Tailscale 状态，不能把 VCPDeck 的密钥保护当作主机隔离。
16. **Tailnet Auth key 的提供方有效性、复用次数、设备上限与撤销状态无法在导入时验证。** `declaredReuse`/`declaredExpiresAt` 只是操作者声明；结果不明只能保守落 `uncertain`，删除 VCPDeck 记录不等于 Tailscale 侧已撤销。

这些风险应进入 roadmap/Issue，并在暴露范围扩大前优先处理。远程文件详细事实见 [`design/remote-files.md`](./design/remote-files.md)，Terminal 见 [`design/remote-terminal.md`](./design/remote-terminal.md)。

## 14. 安全事件响应

隔离 → 保全证据 → 撤销 Session/Token → 轮换 PSK/FRP/Storage 凭据 → 核对 Job/TerminalAudit/Release/代理日志 → 从可信构件和备份恢复 → 验证所有 Client → 形成事后报告和修复 ADR。

