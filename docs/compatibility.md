# VCPDeck 兼容性与升级策略

> 状态：Current｜维护责任：发布维护者｜最后核验：2026-11-14｜适用版本：`0.22.2` / 当前 `main`

## 1. 当前结论

VCPDeck 尚未发布稳定兼容承诺。Server、Client、Shared、SDK、CLI、Skill 与 VCPDeckBridge 在正式发布中使用同一个 `x.y.z` 版本，推荐始终整套升级。`pnpm release --version=x.y.z` 会保留该版本到 Shared 源码、相关 package manifest、Skill CLI 构件、插件 manifest 和 `dist/VCPDeckBridge.zip`；提交后再创建同版本 Git Tag。普通开发构建可能仍显示最近准备的发布版本，不能据此判断工作区提交是否已经正式发布。

## 2. 兼容维度

| 维度 | 当前机制 | 保证 |
| --- | --- | --- |
| Server ↔ Client 通用协议 | Shared 事件与 DTO；Client 上报版本/capability | 没有独立通用协议版本；同版本最安全 |
| Server ↔ Client Git SSH（受管密钥） | `GIT_SSH_PROTOCOL_VERSION=1`；Client 上报 `capabilityDetails.gitSsh`（`{ available: true, protocolVersion: 1 }`，否则 `{ available: false, code: "GIT_SSH_UNAVAILABLE" }`） | 未上报能力、协议不匹配或本机无法安全持久化 → **不下发私钥**（含 Client 先注册、后选机和换钥的路径）；恢复能力并重注册后自动补发。清理指令不含私钥，仍可下发。`installed` 仅代表本地副本落盘，不证明 Git 服务授权或实际访问成功。受管副本位于 `<VCPDECK_CLIENT_DATA_DIR>/git-ssh`，Client 升级/回滚不删除；不阻塞其它能力 |
| Server ↔ Client Terminal | `terminal.pty` capabilityDetails + Shared 严格运行时解析 | 无独立数字版本；缺能力时拒绝，seq/generation/state 变化需整套同版本发布 |
| Server ↔ Client P2P 隧道 | **已退役**（[ADR-0053](./adr/0053-retire-p2p-tunnel-and-browser-remote-desktop.md)） | 新 Server 不再提供隧道 REST、`tunnel:*` 事件或数据面。旧 Client 上报的 `capabilityDetails.p2pTunnel` 按 §5.3 白名单**接受并丢弃**，其 `tunnel:*` 事件因无 handler 被静默忽略；旧调用方访问 `/api/tunnels/*` 得到 404 |
| Server ↔ Frontend | REST/Socket.IO/SSE | Frontend 应与 Server 同一发布版本部署 |
| SDK ↔ Server | REST DTO 和错误 | SDK/Shared 可从同一 Git Tag 子目录安装；只支持与 Server 同版本的标准组合 |
| CLI/Skill | 同 Tag 的 `SKILL.md` + `vcpdeck.cjs` | 用户级 Git package 安装；升级必须显式切换 Tag；`0.2.1+` CLI 支持 Alibaba Release 分片直传 |
| CLI 配置 | 用户级/项目级 JSON `version=1`（ADR-0017） | `--token-env` 成为推荐入口但仍写入既有 Bearer 结构；0.1.0 password/Bearer 配置与 `--auth=bearer` 保持兼容；`--server` 直连保持兼容 |
| Launcher ↔ Server 控制通道 | loopback + `x-launcher-token`；`/prepare` 立即受理、`/apply` 等待 prepare 完成 | 0.23.6 起 `/apply` 在 prepare 进行中等待；先升级 Launcher 时必须用 ≥0.23.6（0.23.5 在 prepare 进行中直接回 409，旧 Server 不会重试），0.23.4 及更早 Server 的「一次 prepare 立即 apply」调用方式因此恢复可用 |
| Launcher ↔ 构件 | manifest `nodeVersion`、artifact entry、`apps/retention.json` | 新安装使用带本地版本保留能力的 Launcher；旧 Launcher 不会因业务 Release 自动升级，存量机器需执行一次性迁移脚本；`/update` 计划端点要求 Launcher ≥ `MIN_UPDATE_PLAN_LAUNCHER_VERSION`（当前 `0.23.6`），`launcherMinVersion` 在同一端点参与比较，打包脚本仍写 `0.0.0` |
| 数据库 ↔ Server | Prisma schema/migrations | 向前升级前必须备份；不承诺自动降级 |
| Node.js | release manifest 默认 `>=24` | Launcher 可选择系统或缓存 Node；Client 一键安装优先复用合格 x64 Node，否则安装用户私有 Node；开发环境也应使用 Node 24+ |
| Client 平台上报 | 注册顶层可选 `releasePlatform`（`win-x64` / `linux-x64` / `linux-x64-musl`）与 `installation.mode`、`capabilityDetails.privileged` | 新 Client 必须先有能解析这些取值的新 Server；旧 Client 缺字段按“未报告”处理，不推断 |
| Client musl 构件 | Release `archives["linux-x64-musl"]`（可选、仅 Client、只提供全量）；包内 `client/release-target.json` 描述符随签名清单的 `files` 一并被 hash 覆盖 | 缺失时 musl 目标 fail closed，绝不回退 glibc 包；双平台（`win-x64` + `linux-x64`）齐备规则不变，musl 不构成第三必需平台 |
| Launcher 私有 musl Node | 描述符锁定 Node 24 的版本/URL/SHA-256；缓存键 `<platform>/node-<version>-<sha256>` | 目标机不安装发行版 Node、不用 npm/opkg；校验失败不切换并保留旧服务 |
| FRP | 打包的 frpc/frps + Shared FRP DTO；capability `frp.reconcileProtocolVersion=1` 协商恢复对账 | 构件应成对验证；Dashboard 确认状态机、operationJobId、稳定错误码和单 Client 单 FrpsInstance 约束要求 Shared/Server/Client/SDK/CLI/Frontend 同步发布；恢复对账只在新 Client + 新 Server 组合生效，混合版本降级为“不自动恢复”而不是错误执行 |

## 3. 支持矩阵

当前维护策略：

| Server | Client | Frontend/SDK | 结论 |
| --- | --- | --- | --- |
| 同一 `x.y.z` | 同一 `x.y.z` | 同一 `x.y.z` | 支持的标准组合 |
| 新 Server | 上一版本 Client | 同版本 Frontend | 仅更新窗口临时存在；依赖 capability，必须完成补更 |
| 旧 Server | 新 Client | 任意 | 不支持主动部署；Server 更新顺序必须在 Client 之前 |
| 任意发布版本 | 未打 Tag 的工作区构建 | 任意 | 不支持 |

“支持”表示进入发布验收矩阵，不表示所有历史版本永久兼容。

Client 一键安装第一版仅支持 Windows 10/11 x64、Windows Server 2019+ x64，以及 Ubuntu 22.04+、Debian 12+、Rocky/AlmaLinux 9+、Alibaba Cloud Linux 3 和 Bazzite x64 + glibc + systemd 组合。Alibaba Cloud Linux 3（`ID=alinux` 3.x）基于 Anolis OS 8，属 RHEL 8/CentOS 8 生态（glibc 2.32、dnf），依赖包名与 RHEL 9 一致，因此按 dnf 族纳入；其 2.x 属 CentOS 7 生态（glibc 2.17），与 CentOS 7 一同拒绝。ARM64、未单列的 Alpine/musl（含其余 musl 发行版）、CentOS 7、WSL、容器和无 systemd Linux 会在下载大构件前明确拒绝；Node.js 自身支持某架构不代表 FRP、PTY 和 Release 原生依赖已支持。

**iStoreOS 例外（ADR-0065）**：iStoreOS 24.10 x64 走独立的 musl + procd 安装路径，不经过上面的通用 glibc 安装器。支持边界严格限定为该发行版与 `linux-x64-musl` 目标：Alpine 等其它 musl 发行版、ARM64、非 procd init、`/opt` 落在 tmpfs 或未知文件系统的机器仍在下载大构件前拒绝。该路径已完成本地实现、单元测试与注入式安装器测试，并在目标验收机 iStoreOS 24.10.8 x64（Linux 6.6.144）通过平台门禁、musl PTY 编译/冒烟与完整安装（官方 bootstrap、0.23.20、procd-root 在线验收）；重启、冷启动与固件升级后的行为尚未验收，不得对外承诺“已验证可用”。首台 24.10.8 实测：musl 构件 6,702,008 bytes，完整 `linux-x64` 构件 102,855,218 bytes（约为其 6.5%）；安装后 `/opt/vcpdeck/client` 236,548 KiB，其中私有 Node 运行时 218,264 KiB、业务 apps 18,000 KiB；Launcher/Client 空闲 RSS 约 63/86 MiB。该数据是单机单次测量，不是所有设备或场景的容量承诺。

**Tailnet 自动安装/入网矩阵独立且更窄**：仅 Windows 10/11 与 Windows Server 2016+ x64（需管理员）、Ubuntu 22.04/24.04 与 Debian 12/13 x64（需 root、systemd、TUN）。其它平台仍可只读探测，但未安装时拒绝自动安装，也不会降级为普通 Job 手工执行。上述组合**尚未完成 Windows/Linux 真机安装与入网验收**，当前只经过单元测试、注入式安装器测试和自动验证。

**Windows SYSTEM 安装额外前提**：安装命令必须在**已提升的管理员 PowerShell** 中执行（同时要求 Administrators 成员与 high-integrity 令牌）；bootstrap 使用 `WindowsPrincipal.IsInRole(Administrator)` 区分 UAC 过滤令牌，低层安装器再通过 `whoami /groups` 独立复核完整性，未提升立即失败且不申请 UAC。固定安装到 `C:\ProgramData\VCPDeck\Client`，由 `NT AUTHORITY\SYSTEM` 下的 `\VCPDeck\Client` 开机任务守护，不依赖用户登录、不使用 PM2。

**Linux A2 额外前提**：全新安装要求 root 或可用 sudo（安装器 `sudo -v` 验证），无法取得权限直接 `LINUX_SUDO_AUTH_FAILED` 失败关闭，不回退 PM2/用户服务；安装后的 `vcpdeck` 账户是 root 等价 Client（见 [`security.md`](./security.md) §4.5）。

**系统级部署契约（ADR-0027）**：Client 注册上报 `installation.mode` 与 `capabilityDetails.privileged`。合规组合为 `windows-system-task` + `windows-system`（Windows）、`systemd-root-equivalent` + `sudo-all`（glibc + systemd Linux）以及 `procd-root` + `direct-root`（iStoreOS 24.10 x64 musl + procd）。`direct-root` 只接受 `{ available: true, mode: "direct-root", nonInteractive: true, runAsUser: "root" }`，表示 Client 本身以 root 运行、**不是沙箱**；它不冒充 `sudo-all`，也不会把 `nonInteractiveSudo` 置真。显式上报 `releasePlatform="linux-x64-musl"` 时还必须同时满足 `installation.mode="procd-root"`，否则稳定原因 `platform-mode-mismatch`；缺字段仍按未报告处理。旧 Client 缺字段、`legacy-pm2`、平台与模式不匹配、特权模式/可用性不满足都只记“未报告”或稳定不合规原因，**不猜测、不推断为合规**；`Shared` 的 `getClientInstallationCompliance` 是唯一判定入口。该判定**独立于业务 Release 版本**：`clientVersion` 已是最新仍可能提示“需要人工升级”。存量迁移不在 Server 上批量下发，需在目标机手动执行对应平台的安装命令。

### 远程 Agent 升级顺序（已退役）

Pi 专用协议与能力摘要已按 [ADR-0049](./adr/0049-retire-pi-dsh-integrations-and-focus-on-core-capabilities.md)
退役，不再存在 Pi 协议版本协商、RuntimeSpec 门控或隔离边界回退要求。基础能力的升级顺序仍按上节执行
（Server 先行、Client 受控补更）；旧 Pi Client 的专用字段按 §5.3 白名单**接受并丢弃**，
不得因此拒绝整条注册。

### P2P 隧道升级顺序（已退役）

P2P 隧道与浏览器远程桌面已按 [ADR-0053](./adr/0053-retire-p2p-tunnel-and-browser-remote-desktop.md)
退役，不再存在隧道协议版本协商。新 Server 对旧 Client 的 `capabilityDetails.p2pTunnel` 同样按 §5.3
容忍并丢弃；旧 Frontend 访问已删除的 `/api/tunnels/*` 与 `tunnel:*` 事件应自行失败，不保证可用。


## 4. 升级顺序

标准自动升级顺序：

1. 上传完整 Release；
2. Server 停止新 Job 派发并等待活跃 Job 收敛；
3. Server Launcher 更新 Server，探活失败自动回退；
4. 新 Server 从 Release 状态恢复；
5. 在线 Client 逐台更新；
6. 离线 Client 后续注册，或在当前 Client 阶段期间上线时补更；
7. Frontend 随 server 构件同版本分发（`server/public/` 同源托管，[ADR-0013](./adr/0013-frontend-bundled-with-server.md)）；跨源单独托管时需与目标 Server 版本同步发布并刷新缓存。

Release 下载的瞬时网络失败只做有界恢复：Server 换取 Alibaba 直链遇到网络错误或 HTTP `500/502/503/504` 最多尝试 3 次；Launcher 从 Server 更新入口下载遇到网络错误或 HTTP `502/503/504` 最多尝试 3 次，并在每次尝试重新请求入口。确定性 `4xx`、URL 校验、SHA-256、解压、切换和探活失败不重试，也不改变失败 Client 不自动无限重试的语义。

**iStoreOS musl 目标的更新约束**：Server 先于 Client 升级；musl Client 只接受全量包，发布侧不产出也不接受 `linux-x64-musl` 增量包，因此该机器每次更新都按全量下载。更新前 Launcher 必须重新校验目标包的签名/完整性与 `client/release-target.json`（平台、角色、运行时版本与 SHA-256）；校验不通过时拒绝切换并保留旧服务。私有运行时启动失败（版本、架构或 libc 不符）属于**目标拒绝**，不得回落到系统 Node、glibc 构件或另一种安装模式；人工修复后重发或重装唯一入口仍是 procd bootstrap。

不要先手工部署新 Client 再保留旧 Server。

## 5. 兼容变更分类

### 5.1 通常兼容

- REST 响应新增可选字段；
- Release `clientStates[clientId]` 的可选 `kind` 与 `attempts` 字段（补更失败分级与尝试次数）。旧记录缺失时按 `transient` 与 0 读取，因此历史失败记录会重新可重试；旧 Server 忽略这两个字段即可，新 Server 写入不影响旧消费者解析；
- 新增 `POST /api/releases/:version/clients/:clientId/retry`（人工重试补更）与稳定错误码 `RELEASE_CLIENT_NOT_FOUND`、`RELEASE_RETRY_NOT_ALLOWED`；旧 CLI 不会调用该端点，旧 Server 对其返回 404；
- Release `archives[platform]` 的可选 `storage` 字段（外部存储直连信息；缺失即 Local，新旧记录互读）；
- Release archive 的可选 `availability` 字段（旧记录缺失时按 `available` 读取）；新记录可为 `available`、`deleting` 或 `cleaned`，下载/编排/安装消费者会对清理态 fail closed；
- `0.2.1+` 新增独立 Release 上传会话 API；新 CLI 对旧 Server 的 404 会回退 legacy raw，引导升级兼容；
- Client 新增 capability；
- Tailnet 的 `/api/tailnet` REST、`tailnet.manage` Job、`tailnet:*` 事件、`TailnetCredential`/`TailnetClientOperation` 表与 nullable `Client.tailnetSnapshot` 均为增量；旧 Client 不声明 `tailnet.manage` 即按“不支持”处理；旧 Server 不认识新能力字段与新端点，必须先升级 Server 再升级 Client，不能把新 Client 指向旧 Server；
- Socket payload 新增接收方明确忽略的可选字段；
- 新增独立 API、Job 类型或事件且旧端不会收到；
- 新增数据库表或 nullable/default 字段。
- Client 新增可选 `annotations`（操作者声明；Server 持有、注册不覆盖）；`GET /api/clients` 为其新增可选字段，数据库新增带默认值的 `annotations` 列。旧 Server 缺省时 CLI/UI 按“未补充”处理，旧 Client 不感知；不提升协议版本。
- Release 新增可选 `notes`（`Release` / `ReleaseUploadSession` nullable 列与 `ReleaseInfo.notes`）以及 `ReleaseClientEntry.clientName`（服务端查询 `Client` 表动态注入，不落盘 `clientStates`）；新 CLI 对旧 Server 上传会话 400 严格校验会自动剥离 `notes` 重试，保持向后兼容。
- Client 退役/收尾生命周期（[ADR-0070](./adr/0070-offline-client-retirement-and-cleanup.md)）：`Client` 新增 4 个 nullable 退役列与索引（纯增量）、`ClientInfo` 新增可选 `retiredAt/retiredName/retiredByName/retireReason`；`GET /api/clients` 新增可选 query `status`（缺省 `online` 保持历史行为，旧消费者零感知）；新增 lifecycle REST 端点（retire-preview/retire/restore/prune/purge）与 MCP 工具，旧 Server 对未知路由返回 404。已退役机重新注册自动复活属 Server 端行为语义，Client/Launcher 协议无变化；历史显示名回退 `name → retiredName → hostname` 由服务端投影完成。

### 5.2 需要迁移和双端发布

- 改变字段语义、默认值或状态转换；
- 修改认证方式、Cookie、opaque token/摘要、ActorContext、公开端点、签名算法、文件 root ID 或路径规则；
- 改变 Job dispatcher、文件 payload/result、Terminal 对账语义；
- 改变 Terminal snapshot/output seq、generation、Session 状态、attachment/token 或限制常量；
- 将 exec script 从 `executable + args` 迁移到 runtime ID；
- 数据库字段改名、非空约束或数据回填；
- Release manifest、上传会话或 Launcher 控制协议变化；
- 改变 FrpsInstance secret DTO、默认实例、端口池、mapping 状态/删除语义或 Client 单/多 frpc runtime。
- 新增 `capabilityDetails.tailnet` 与注册顶层 `tailnet` 摘要：旧 Server 的严格 parser 会拒绝未知的 `capabilityDetails` 字段，因此该变更**必须 Server 先行**，不得先部署新 Client；新 Server 兼容旧 Client 的缺省值；
- 新增注册顶层 `releasePlatform`、`installation.mode="procd-root"`、`privileged.mode="direct-root"` 与 Release `archives["linux-x64-musl"]`：旧 Server 不认识这些取值，同样必须 **Server 先行**；新 Server 对旧 Client 的缺字段保持“未报告”语义，不推断平台或特权模式；

### 5.3 破坏性变化

- **`0.22.0` 起：Remote Dev Session（RDS）整体退役**（ADR-0060）。删除 `RemoteDevSession` / `RemoteDevPort` / `RemoteDevAuditEvent` / `RemoteDevEvent` 四张表、`rds:*` 事件与 `/api/remote-dev/*` 端点、SDK `remoteDev`、CLI `forward` 子命令与前端三个页面。升级会**丢表**，`prisma db push` 必须显式带 `--accept-data-loss`，回滚只能从备份恢复；依赖 `vcpdeck forward` 的脚本改用 `vcpdeck frp`。兼容处理：`register.remoteDevSessions` 与 `capabilityDetails.remoteDev` 仍被解析但不再上报/消费，旧 Client 照常注册；旧 Client 发来的 `rds:*` 事件因未注册而被 Socket.IO 忽略，不会断连。
- 删除或重命名事件/字段/错误码；
- 更改 Job type 对应 payload；
- 更改终态含义；
- 更换数据库 provider 或不可逆 schema；
- 要求新 Launcher 才能启动构件。

破坏性变化必须：新增 ADR、提升相应协议版本、提供升级路径、更新 CHANGELOG，并验证旧版本得到明确拒绝而不是错误执行。

**退役字段必须“容忍并忽略”，不能“未知即抛错”。** 严格 parser 对已删除字段直接报错，会让**仍在旧版本的客户端整条注册/请求失败**：2026-10-12 的 0.19.0 事故正是如此 —— `parseMachineRegister` 把已退役的 `capabilityDetails.pi` 当未知键抛错，全部 0.18.2 客户端“连上即被踢”，集群整体掉线。退役一个入站字段属于 5.3 破坏性变化，必须：

- 把该键加入显式的“已退役、接受并丢弃”白名单（不持久化、不投影），而不是靠“未知即拒绝”；
- 该白名单至少保留一个发布周期，等集群全部升级后再单独决策收紧；
- 在发布门禁里用**上一版本真实客户端载荷**验证仍能得到 ack（见 §8）。

ADR-0010 已决定 exec script 迁移到 Client runtime registry。当前 Shared/Frontend/Server/Client 仍使用 `executable + args`；实施时必须先部署能声明 `exec.script.<runtime>` 的 Client，再切换调用方，并为旧 payload 设置有限兼容窗口。不得只凭应用版本猜测支持情况。

远程文件当前仍由调用方提交 `rootDir`，且 Shared `FileTransferResult.sha256` 与 Alibaba/当前 import 的实际结果存在偏移。迁移到 Client 认证 root ID、严格文件 parser、统一取消/对账或调整摘要字段时，必须作为 Server/Client/SDK/Frontend 双端协议变更发布；旧 Client 应按 capability/协议明确拒绝，不能把新 root ID 当作普通路径传给旧 handler。

Terminal 当前没有独立协议版本，且 snapshotSeq/网络 output seq、generation 对账和持久状态同步存在实现偏移。修复这些语义、升级 node-pty/xterm 或改变 strict parser 时，必须同步发布 Shared、Client、Server、Frontend 和 SDK；不能让新 Server 用新的 seq/generation 假设解释旧 Client。

认证当前使用服务端 opaque Session/Credential。Cookie/token/Actor 变化必须同时评估现有 Session 和 Credential 的失效/迁移、Frontend/SDK/CLI、`/app` handshake 和回滚；不能在无明确迁移时改为 JWT 或新摘要语义。

FRP 当前 Server 可保存多实例，但 Client 只有单 frpc runtime，Server 已强制同一 Client 的映射使用同一 FrpsInstance。改为每实例独立 frpc、取消 Dashboard 完成门或更改 mapping 状态/删除收敛仍属于需要新 ADR、数据迁移、整套发布和真实 FRPS E2E 的破坏性变更。

FRP 恢复对账通过 capability `frp.reconcileProtocolVersion=1` 协商：新 Server + 旧 Client（不声明该 capability）不会触发自动恢复，行为保持“断线置 inactive、人工处理”；新 Client + 旧 Server 的 `frp:state` 上报被忽略，旧 Server 不读取 Client 残留 frpc TOML、不派发 `frp.reconcile` Job。标准组合仍是整套同版本发布；单独升级 Client 或 Server 不改变 FRP 操作语义，只改变是否有自动恢复。

### 5.4 Release 上传兼容窗口

- `0.2.1+` Server + Alibaba：必须走创建/刷新/完成会话，旧 raw 入口在读取正文前返回 `RELEASE_DIRECT_UPLOAD_REQUIRED`；旧 CLI 不能向该组合发布；
- `0.2.1+` CLI + 旧 Server：创建会话端点返回 404 时回退 legacy raw，仅用于从旧版本引导升级；
- Local 后端：新旧 CLI 均可使用 raw stream，新 CLI 会先协商得到 `mode=server`；
- 首次引导若公网 raw 上传受旧 Server 请求时限影响，应从 Server 本机/近端执行，不修改已发布 Tag、不复用失败版本号。

## 6. 数据库兼容

- 升级前备份 SQLite 及 Storage/Release 数据；
- 生产升级应审查 Prisma migration 或 preStart 行为；
- Tailnet 新增 `TailnetCredential`、`TailnetClientOperation` 两表与 nullable `Client.tailnetSnapshot`，属纯增量、无回填；开发启动的 `db push` 可直接应用，旧 Server 回退会忽略这些表/列，但**根密钥文件必须与数据库配对备份**，否则凭据不可解密；
- ADR-0070 新增 `Client.retiredAt / retiredName / retiredByName / retireReason` 四个 nullable 列与 `@@index([retiredAt, online])`，属纯增量（迁移 `20261205000000_client_retirement`）；旧 Server 回退可忽略这些列——已退役机器（`name=null`）在旧版本按旧回退语义以 hostname 显示；
- 开发/启动脚本使用 `prisma db push`（不带 `--accept-data-loss`）：纯增量变更直接生效，会丢数据的变更直接失败而不静默放行；该方式仍只适合开发，不是生产迁移保证；
- Launcher 回退应用版本不自动回退数据库 schema；涉及不可向后兼容迁移时，必须采用 expand/migrate/contract 多阶段方案；
- 回滚前确认旧 Server 能读取已升级 schema，否则应从备份恢复整个数据集。
- **`0.22.0` 是首次有意的删表升级**（ADR-0060 退役 RDS）：升级命令必须带 `--accept-data-loss`，四张 RDS 表的存量数据不可保留；旧版本 Server 回退后无法读到这些表，跨该版本回退只能整库恢复。

删表版本的线上升级流程（0.22.0 实测）：构件 preStart 固定为不带 --accept-data-loss 的 db push，因此**必须先手工迁移再上传**，否则切换版本前失败并回滚。步骤是：备份 server.db → 用目标版本的 schema（packages/server/prisma/schema.prisma，把 generator output 改到临时目录以免覆盖运行中应用的 client）执行 db push --accept-data-loss --schema=<tmp> --url=<DATABASE_URL> → 用 sqlite_master 确认目标表已删、业务表仍在 → 再 cpdeck release upload --wait。Prisma 7 的 db push 已无 --skip-generate；远程执行要用绝对 node 路径。

## 7. Launcher 兼容缺口

manifest 已声明 `launcherMinVersion`，打包脚本仍写入 `0.0.0`；版本校验只在 `GET /api/releases/:version/update` 上生效（Launcher 三段版本 ≥ `MIN_UPDATE_PLAN_LAUNCHER_VERSION`，且 archive 声明了更高的 `launcherMinVersion` 时逐段比较），旧 `/file` 下载入口不做校验，因此对仍走 `/file` 的旧 Launcher 不构成强制。Launcher 随发布 zip 提供，首次安装后位于 `<app-dir>/dist/main.js`；已有 Launcher 默认保留，不随业务版本自动覆盖。新安装的 Launcher 会在稳定启动后维护 `apps/retention.json` 并清理不受保护的本地旧版本；旧 Launcher 没有该能力。在存量 Launcher 迁移完成前：

- Launcher 协议或目录结构不得做隐式破坏性变更；
- 如必须升级 Launcher，应先使用明确的 Launcher 升级流程替换 `<app-dir>/dist/main.js`，再发布依赖它的业务构件；目标 Launcher 必须 ≥ 0.23.6：0.23.5 的 `/apply` 在 prepare 进行中直接回 409，而旧 Server 只发一次 `/prepare` 就立即 `/apply`，该组合必然失败；存量迁移可使用随 Client Release 分发的 `upgrade-launcher.cjs`，通过 `--app-dir`、`--source` 和 `--pm2-name` 显式指定目标，不建立长期自动升级状态机；
- iStoreOS procd 部署的稳定 Launcher 位于 `/opt/vcpdeck/client/launcher/`，业务版本**不会**自动替换它；升级只能用 `upgrade-launcher-procd.cjs --staging <dir>`（校验目标 → 停服务 → 原子替换 `dist/` → 启动并验收，任一步失败回滚旧 `dist`），且不触碰业务 `apps` 指针、`/opt/vcpdeck/state` 身份与自动更新状态；
- 发布说明必须写明最低 Launcher 要求和人工步骤；
- 不得声称系统已对旧 `/file` 路径强制最低 Launcher 版本；
- 发布脚本当前统一生成 `.zip`；Server/Launcher 按 `.zip` 保存和解压，Linux 目标机需要 `unzip`；Launcher 本地清理状态损坏时必须停用自动删除并人工恢复，不能按目录时间猜测历史。

## 8. 发布兼容门禁

每次 Release 至少验证：

- Shared、Server、Client、Frontend、SDK、CLI 全量构建，Skill `vcpdeck.cjs --help` 冒烟；
- 在仓库外用 pnpm 10.26+ 从同一 Git Tag 安装 SDK/Shared，验证 JavaScript 导入、TypeScript 类型和目标项目单文件打包；
- Server 与同版本真实 Client 的注册、Job、文件 parser/root/导入导出/取消和重连；
- **跨版本注册矩阵**：用**上一个已发布版本的真实客户端载荷**（不是同版本）对新 Server 发起注册，必须得到 ack；新增或退役 `capabilityDetails` 字段、capability 字符串、注册字段时必测（2026-10-12 事故即此门禁缺失）；
- Terminal capability、真实 PTY、snapshot/seq、控制权和重连；
- 数据库从上一支持版本升级；
- **Tailnet 升级顺序**：先部署新 Server，再更新 Client；用更新前 Client（无 `tailnet` 字段）注册新 Server 必须成功，且只能视为“不支持 Tailnet”；禁止旧 Server + 新 Client 组合，旧 Server 会因未知 `capabilityDetails.tailnet` 拒绝注册；
- Launcher 正常更新和失败回退（含瞬时下载失败的最多三次有界重试）；
- Release archive `available/deleting/cleaned` 消费分流、Server 清理 CAS/Provider 恢复、上传会话宽限和 Launcher `retention.json` 损坏保护；
- Frontend 与新 Server 的 REST/Socket.IO/SSE；
- 离线 Client 补更；
- CHANGELOG 包含兼容性、迁移和回滚限制；
- 预发布环境先执行 cleanup preview，确认候选和 Provider 状态后再在生产启动/发布。

## 9. 建议的后续增强

`CONTROL_PROTOCOL_VERSION` 已引入（当前为 2）：`/api/releases/:version/update` 按 Launcher 三段版本与最低版本常量校验，Launcher 对 `manifest.json`／`delta.json` 的 `protocolVersion` 严格按该值解析，缺省旧格式包继续直通。仍需明确至少支持 N-1 Client 的窗口，或明确只支持同版本；窗口定义前维持“整套同版本部署”的保守策略。Launcher 的可信公钥在打包时由签名私钥派生并内置；手工拼装、未经注入的 Launcher 会在真包验签时失败（失败关闭）。因此密钥轮换必须先升级 Launcher，再用新钥签业务版本。
