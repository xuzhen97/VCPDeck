# Release 与自更新子系统设计

> 状态：Current｜维护责任：发布/运维维护者｜最后核验：2026-11-27｜适用版本：当前 `main`

本文描述当前已经落地的 Release、Server/Client 更新和 Launcher 进程守护模型。长期决策理由见 [ADR-0003](../adr/0003-separate-launcher-for-updates.md)；构件生成、首次部署和回滚操作见 [`deployment.md`](../deployment.md)；兼容要求见 [`compatibility.md`](../compatibility.md)；故障处置见 [`operations.md`](../operations.md)。

当前核心实现已经落地，Launcher smoke 已覆盖 prepare/apply、探活和失败回退；`0.6.15`（FRP 映射恢复对账与有限自愈）已通过 Alibaba 双平台直传完成 Server → Launcher → 10 台 Client 的生产发布验收，`0.6.14` 已通过 Alibaba 双平台直传完成 Server → Launcher → 7 台 Windows/Linux Client 的生产发布验收，`0.6.18` 已完成 Ubuntu 22.04 与 Bazzite x64 的 Linux A2 安装、SELinux、冷重启和无人登录自动启动验收。Debian 12、Rocky Linux 9、AlmaLinux 9、Alibaba Cloud Linux 3 以及同 Server 的真实 M1 正向迁移仍未完成，不能扩大已验证范围。后续版本仍必须重复执行发布门禁，不能以历史验收替代本次构件验证。

## 1. 目标与非目标

### 1.1 目标

- Server 统一接收、保存和编排 Server/Client Release；
- 业务进程不原地替换自身，由独立 Launcher 执行下载、切换、探活和回退；
- Server 更新成功后，再逐台更新在线 Client；
- 离线或晚到 Client 在后续注册时对齐最近目标版本；
- 更新前停止接受新 Job，并在有界时间内等待活跃 Job；
- Local 更新包由 Server 上传时复核 SHA-256；外部直传由 CLI 声明 SHA-256、Provider 固定上传大小并由 Launcher 下载后独立复核；
- Linux 与 Windows 使用各自可行的 current 指针方式。

### 1.2 当前非目标

- Launcher 自动更新；
- 灰度、分组、暂停/恢复和维护窗口；
- 多 Server 协调和共享连接路由；
- Frontend 静态资源的独立自动部署（当前随 Server 构件分发）；
- 数据库 schema 自动回滚；
- 发布者数字签名；
- 自动安装 Windows Service；Windows Client 一键安装使用 `NT AUTHORITY\SYSTEM` 开机任务（ADR-0027），Linux Client 新安装使用 A2 systemd，Server 系统服务仍由运维准备；
- 对任意历史 Server/Client 版本提供兼容承诺。

## 2. 组件与职责

| 组件 | 当前职责 |
| --- | --- |
| [`scripts/build/pack-release.ts`](../../scripts/build/pack-release.ts) | 同步 Shared/SDK/CLI/VCPDeckBridge 与运行时版本、构建 Shared/SDK/CLI/VCPDeckBridge/Server/Client/Frontend/Launcher、生成并验证 `skills/vcpdeck/vcpdeck.cjs`、重建插件商店 `dist/VCPDeckBridge.zip`、esbuild 单文件打包、组装最小外部依赖与 FRP、生成 manifest、archiver 产出 zip 并计算 SHA-256（详见 ADR-0012；Frontend 随 server 构件见 ADR-0013） |
| CLI `release upload/status/wait` | 解析命名/项目环境（ADR-0017）、参数与文件名，读取本地 archive、计算 SHA-256 和输出安全进度；Alibaba 模式按 Server 签发的分片 URL 直接 PUT 到 Provider，Local/旧 Server 引导使用 raw stream；`wait` 仅重试安全 GET，并同时验收 Server 版本、Release 与 Client 明细 |
| `ReleaseController` / `ReleaseUploadController` | Release 列表、Local raw 上传、外部直传会话创建/刷新/完成、构件下载和自动触发编排 |
| `ReleaseUploadService` / `ReleaseService` | 持久化上传会话与 Release、登记 Provider 元数据、状态转换和 Client 更新明细 |
| `ReleaseOrchestrator` | Server 更新、启动后恢复、在线 Client 逐台更新和后续补更 |
| `ServerDrain` / `JobScheduler` | 更新时关闭新 Job 派发闸门并等待活跃 Job 收敛 |
| Client update handler | Launcher prepare、拒绝新 Job、等待 executor 跟踪的活动 Job、ready/failed 上报和 apply |
| Launcher control server | 绑定 loopback，提供带随机 Token 的 `/prepare`、`/apply` |
| Launcher `Updater` | 下载、SHA-256 校验、解压、current 切换、探活和失败回退 |
| Launcher `Daemon` | 启动/停止业务进程、崩溃退避、Node 运行时、preStart 和探活策略 |
| `VersionStore` | Linux symlink 或 Windows state 文件形式的 current 指针，并提供版本目录枚举/删除 |

Launcher 是稳定的外部生命周期管理器。它随发布 zip 提供并由安装脚本首次部署到 `<app-dir>/dist/main.js`，但不随业务版本自动覆盖。Server 负责全局控制面，Client 只负责本机更新配合；任何一方都不能在没有 Launcher 的情况下可靠完成自替换和失败回退。

`/releases` 还提供默认关闭、持久化的 Client 一键安装入口（ADR-0018）和 Client 一键卸载入口。启用后，固定 Windows/Linux 命令会动态选择与运行中 Server 完全同版本且状态为 `done` 的 Release；Linux 新安装部署到 A2 systemd，Windows 新安装固定到 `C:\ProgramData\VCPDeck\Client`、准备机器级私有 Node 并注册 `\VCPDeck\Client` SYSTEM 开机任务（不安装 PM2、不申请 UAC）。入口还会展示独立于业务版本的部署合规汇总（系统级部署 / 需要人工升级及其稳定原因，含离线 Client），数据由 Server 用 Shared `getClientInstallationCompliance` 汇总。禁用只阻止新的安装请求，不影响已有 Client。Linux 卸载命令在目标机删除 A2 的 systemd、账户和固定目录；Windows 卸载停用并删除 SYSTEM 任务、把 `client-id` 原子保留到 `C:\ProgramData\VCPDeck\client-id` 后删除运行目录；未迁移的旧用户 PM2 安装仍走旧安装状态卸载分支。

## 3. 数据与状态权威

| 信息 | 权威位置 | 说明 |
| --- | --- | --- |
| Release 元数据和阶段 | SQLite `Release` | Server 重启后恢复编排的依据；含可选发版说明 `Release.notes`（上传时传入或默认从 `CHANGELOG.md` 提取） |
| 单 Client 更新结果 | `Release.clientStates` JSON | `clientId → {state,reason?,at}`；API 读出时由服务端关联 `Client` 表（含离线机器）动态注入 `clientName` |
| Release archive | Local 后端：`VCPDECK_RELEASES_DIR`，默认 `./data/releases`；外部存储后端：Provider 对象（key 仅由 Server 内部从 `Release.archives[platform].storage` 读取） | 必须位于应用版本目录之外；外部后端上传/下载数据面直连（ADR-0019）；Release API 投影不返回 Provider key |
| 当前应用版本 | Launcher `apps/current` 或 `apps/state.json` | Linux 使用 symlink；Windows 使用 state 文件 |
| 已准备目标版本 | Launcher 进程内 `pendingVersion` | Launcher 重启后不保留 |
| 运行中的业务进程 | Launcher `Daemon` | Server 数据库不能证明进程仍健康 |
| Server/Client/VCPDeckBridge 构建版本 | `@vcpdeck/shared` 的 `VERSION` 与插件 manifest | `pnpm release --version=x.y.z` 同步并保留；提交源码、`skills/vcpdeck/vcpdeck.cjs` 和 `dist/VCPDeckBridge.zip` 后，GitHub Tag/`main` 分别成为正式版本与插件商店来源 |
| archive SHA-256 | CLI 上传声明、`Release.archives[platform].sha256`、`UpdateRequest.sha256` | 当前 manifest 内的 `sha256` 留空；Local 由 Server 上传时复核，Alibaba 直传由 Launcher 下载后复核 |
| Release archive 生命周期 | `Release.archives[platform].availability` | `available` 可下载/更新，`deleting` 停止新使用并等待清理，`cleaned` 只保留审计摘要；旧 JSON 缺失字段按 `available` 兼容读取 |
| Release 清理策略 | Server `ReleaseCleanupService` | 最近 3 个成功 Release 始终保留；成功、失败和不完整 Release 均有 30 天保底；过期上传会话在到期后再宽限 24 小时 |

业务数据、数据库、Storage 和 Release archive 必须存放在 Launcher `apps/<version>/` 之外。current 切换只改变应用构件，不迁移或恢复持久数据。

## 4. 构件与 manifest

打包脚本组装发布 archive（决策见 [ADR-0012](../adr/0012-bundled-release-artifacts.md)；阶段 1 休眠支持 `universal` 单包见 [ADR-0067](../adr/0067-universal-release-and-target-side-dependencies.md)）：

```text
manifest.json
launcher/
  dist/main.js               # Launcher esbuild 单文件（minify + keepNames）
server/
  dist/main.js               # esbuild 单文件（minify + keepNames，业务代码 + 纯 JS 依赖内联）
  generated/                 # Prisma generated client
  schema.prisma              # Prisma schema（preStart 与运行时共用）
  prisma.config.cjs          # Prisma 7 CLI 强制要求
  node_modules/              # 仅外部保留：prisma CLI 栈 + 目标平台 libsql 绑定（排除 .d.ts/.js.map 与跨平台 musl 绑定）
client/
  dist/index.js              # esbuild 单文件（主进程，minify + keepNames）
  dist/pi/worker.js          # fork worker 独立 bundle
  dist/probe-worker.js       # 能力探测 worker 独立 bundle
  dist/frp/                  # win-x64 或 linux-x64 对应平台 frpc（linux 为裸 ELF，无多余 .gz / frps）
  node_modules/              # 仅外部保留：@lydell/node-pty 对应平台预编译
```

外部保留清单与理由、esbuild 选项、staging 安装配置见 ADR-0012。

当前 manifest 的有效结构为：

```json
{
  "version": "1.2.0",
  "nodeVersion": ">=24",
  "launcherMinVersion": "0.0.0",
  "sha256": "",
  "launcher": {
    "dir": "launcher",
    "entry": "dist/main.js"
  },
  "artifacts": {
    "server": {
      "dir": "server",
      "entry": "dist/main.js",
      "preStart": "node node_modules/prisma/build/index.js db push"
    },
    "client": {
      "dir": "client",
      "entry": "dist/index.js"
    }
  }
}
```

必须注意：

- archive 的 SHA-256 在压缩完成后计算，无法可靠地自包含在同一个 archive 内；
- 当前 `manifest.sha256` 留空，实际校验值由上传参数进入 `Release.sha256`，再通过更新请求交给 Launcher；
- `launcherMinVersion` 当前固定为 `0.0.0`，Launcher 尚未执行最低版本校验；
- `preStart` 是受信任构件携带的 shell 命令，当前仅 Server 使用；以显式 node_modules 相对路径调用 prisma CLI（Launcher 不保证 PATH 含 `.bin`），Windows/Linux 行为一致；
- Launcher 首次安装从 `launcher/` 复制到 `<app-dir>/dist/main.js`，已有 Launcher 默认保留，不随业务版本自动覆盖；
- Frontend 已随 Server 构件放入 `server/public/`，由 Server 同源托管；
- `available`、`deleting`、`cleaned` 只描述 Release 正文生命周期，不删除 Release 行或 `clientStates`；

### 4.1 跨平台 archive 与打包机要求

打包统一产出 `.zip`（纯 JS 的 archiver 生成，构建机平台无关），Server 保存与 Launcher 解压都按 `.zip` 处理，先前的 tar.gz 全链路缺口已消除。

每次发版产出两份按平台分开的 zip（win-x64 / linux-x64），构建机不再决定目标平台；Server 更新流程按目标机平台选择对应包（上传两次、下载带 `platform` 参数），详见 ADR-0012。Alibaba 后端的两个 zip 由 CLI 分片直传 Provider，Server 只处理会话和登记；Local 后端继续接收 raw stream。注意 Linux 目标机的终端后端来自 @lydell/node-pty 的 glibc 预编译包，不覆盖 musl（Alpine）；iStoreOS musl 目标的 `pty.node` 必须按 §4.1 在真实 musl 环境重建，缺证据时该目标不提供终端。

自 ADR-0065 起还可选产出第三份**仅 Client 的 musl 全量包** `vcpdeck-<version>-linux-x64-musl.zip`（平台 `linux-x64-musl`）。它只含 `client/`、`launcher/`、`installers/` 与解压后的 `frpc`，不含 `frps`、任何 Windows 构件、Server 目录与 Prisma；包内注入 `client/release-target.json` 描述符（schema/平台/角色/运行时版本与 SHA-256），并同时写入签名清单的 `files`，因此描述符受签名与 hash 约束，不新增顶层签名字段。该包不产出 delta，CLI 与 Server 都拒绝 musl delta。发布齐备性仍是 `win-x64` + `linux-x64` 两份必需构件，musl 仅可选，缺失不会让 Release 停留在未完成状态。它的 `@lydell/node-pty` 必须在明确的 musl x64 构建环境用锁定源码与匹配 Node 头文件编译出 `pty.node` 与 `build-meta.json`，并由 ELF 检查拒绝 `GLIBC` 依赖；编译完成后可将两者复用保存在构建机缓存目录（默认 `~/.vcpdeck/musl-pty`，或经 `--musl-pty-dir` / `VCPDECK_MUSL_PTY_DIR` 指定），`pnpm release` 检测到缓存时自动隔离注入 musl 包并联动校验 `musl-inputs.lock.json` 与 `@lydell/node-pty` 版本（不污染 staging 中的 glibc `pty.node`，任一版本锁或 SHA-256 不匹配立即 fail-closed 报错提示重编；可用 `--no-musl-client` 显式跳过）。

linux frp 裸 ELF 在打包时从 `.gz` 包装内存解压注入 zip（开发机杀毒会删除磁盘上的裸 ELF）；默认双平台全量包不再重复塞入 `frpc.gz`/`frps.gz` 与生产未使用的 `frps`。自 ADR-0067 阶段 1 起，CLI `uploadDirectArchive` 单文件分片因阿里云盘 OSS `PartNotSequential` 约束默认按序串行直传，并在结束后复核源文件大小与 mtime，整体按 `musl` → 跨文件 3 路并发 `deltas` → 串行 `fulls` 顺序上传；Server 推送在线 Client 默认并发度 `5`（`VCPDECK_RELEASE_CLIENT_CONCURRENCY` 1–10），并以每版本串行队列保护 `Release.clientStates` 写入。

自 ADR-0067 阶段 2 起，`scripts/build/pack-release.ts` 默认采用 `--layout=universal`（保留 `--layout=platform` 作为应急回退），将全部运行平台收敛为单一通用包 `vcpdeck-<version>-universal.zip`（含 `layout: "universal"`、`launcherMinVersion: "0.25.0"`、Server `package.json` + `package-lock.json` 与三平台 `client/native/<platform>/node_modules` `@lydell/node-pty`）及其 `universal` sidecar/delta（`artifacts` 变化时跳过 delta）。Shared / Server / CLI / Frontend 与安装器均支持 `universal` 构件：`ReleaseOrchestrator` 在 Server `drain()` 前通过 `GET /capabilities` 校验 `universal-layout` 能力，并为具备 `universal-layout` 的 Server/Client 优先下发 `platform=universal`（缺失能力对仅 `universal` 版本 fail-closed）；`install.cjs` 与 `install-client-procd.cjs` 遇到 `layout: "universal"` 时直接委托 `launcher/dist/main.js materialize` 完成过滤组装与目标机依赖准备。

## 5. Release 状态机

```mermaid
stateDiagram-v2
    [*] --> uploaded: 上传并登记（按平台，两平台齐备才可进入更新）
    uploaded --> updating_server: 编排开始
    updating_server --> updating_clients: 新 Server 版本匹配并恢复（scope=all）
    updating_server --> done: 新 Server 版本匹配并恢复（scope=server-only，跳过 Client）
    updating_clients --> done: 在线 Client 阶段结束
    uploaded --> failed: 启动编排失败
    updating_server --> failed: prepare/drain/apply/版本恢复失败
    updating_clients --> failed: 编排器阶段失败
    done --> [*]
    failed --> [*]
```

状态转换由 `ReleaseService.transitionStatus()` 使用当前状态条件更新，防止同一 Release 被并发推进。`done` 和 `failed` 是终态。

Client 明细状态为：

```text
pending → updating → done | failed
```

当前语义：

- Server 更新成功后才进入 Client 阶段；若 Release 显式声明 `scope=server-only`（ADR-0069），Server 探活版本一致后直接进入 `done`、跳过全部 Client 推送并拒绝 `retryClient`，同时不纳入 `isCatchUpTarget` / `OUTDATED` 补更基线；
- 在线 Client 按在线列表串行更新，每台等待重连、明确失败或超时；
- Client 阶段期间以旧版本注册的 Client 进入内存去重补更集合；每批更新完成后重新读取在线列表，并在阶段结束前补偿处理新增或遗漏的旧版本 Client；
- 单台 Client 失败不会阻止后续 Client，Release 最终仍可为 `done`；
- 失败明细保留在 `clientStates`；
- Client 更新判断使用“版本是否等于目标版本”，不是 SemVer 小于比较；版本更高但不相等的 Client 也可能被拉回目标版本；
- `failed` Client 当前不会自动无限重试；目标版本重新注册才是单台 Client 更新成功信号；
- Release 进入 `done` 不表示所有 Client 同时在线；离线 Client 和阶段期间上线的旧版本 Client 会在后续注册时，或通过当前阶段末尾的补偿扫描，按最近的 `updating_clients/done` 目标补更。

## 6. Server 更新流程

```mermaid
sequenceDiagram
    participant O as Operator/CLI
    participant S as Old Server
    participant P as Storage Provider
    participant DB as SQLite
    participant L as Server Launcher
    participant N as New Server

    O->>S: 创建 win-x64 上传会话（version/platform/sha256/size）
    S->>P: 创建固定大小的分片上传任务
    S->>DB: 持久化会话（不保存 URL）
    S-->>O: no-store 分片 URL
    O->>P: 直接 PUT win-x64 分片
    O->>S: complete(uploadedBytes)
    S->>P: 合并分片
    S->>DB: 创建 uploaded Release（含 win-x64 构件）
    O->>S: 同样直传并完成 linux-x64
    S->>DB: 补充 linux-x64 构件 → 两平台齐备，触发编排
    S->>L: POST /prepare
    L->>L: 下载、校验、解压
    S->>S: 关闭新 Job 派发并等待活跃 Job
    S->>S: 广播 server:shutdown
    S->>L: POST /apply
    L->>L: preStart → 停旧进程 → 切换 current
    L->>N: 启动新 Server
    L->>N: GET /api/status，版本必须匹配
    alt 探活成功
        N->>DB: 恢复 updating_server
        N->>DB: → updating_clients
    else 探活失败
        L->>L: 切回上一 current 并启动旧版本
        S->>DB: 恢复后将 Release 标为 failed
    end
```

关键不变量：

1. `/prepare` 立即受理并在业务进程仍运行时后台完成下载、SHA-256 校验和解压（响应不等待下载完成，避免请求方 HTTP 默认超时在下载完成前切断连接）；
2. `/prepare` 受理（下载、校验、解压转入后台）后即可进入 drain，不会在长下载期间提前停止派发；**调用方（Server 更新自身、Client 更新自己）在 `/apply` 之前轮询 `/prepare/status` 直到 `ready`**，`failed` 立即带着 Launcher 的稳定错误码失败，不白停业务进程。Launcher 端的 `/apply` 也会等待进行中的 prepare，但那只是对旧调用方的兼容兜底：Launcher 会被冻结在安装时的构件版本、不随自更新替换，把等待责任放在 Launcher 上等于让正确性取决于「安装时点」；
3. `ServerDrain` 只等待 `running/waiting_input` Job，不等待 Terminal 真实进程完全退出；
4. 新 Server 启动后，从 SQLite 中的活动 Release 恢复，而不是依赖旧进程内存；
5. `/api/status.serverVersion` 必须与目标版本完全相同，才进入 Client 阶段；
6. Launcher 回退应用版本，不回退数据库和其他持久数据。

Server/Client 在 `/apply` 返回后不再把「本进程未被接管」立即落库/上报失败：连接被 Launcher 掐断与进程存活无法可靠区分，终局以新进程重启后的版本对账与 Client 重连注册为准；明确的 Launcher HTTP 错误仍会标记失败。

下载入口统一为 `GET /api/releases/:version/file?platform=`（ADR-0019）：Local 后端直接 `sendFile`；外部存储后端由 Server 持凭证换取临时直链并 **302** 到直链（目标机 `fetch` 自动跟随，字节流直连存储不占 Server 带宽）；直链短时缓存、过期重新换取，短 TTL 不暴露给目标机与协议。archive 进入 `deleting` 后下载返回清理中的稳定错误，进入 `cleaned` 后返回正文已清理错误；两种状态均不会再参与编排、安装或补更。Server 换取 Alibaba 直链遇到网络错误或 HTTP `500/502/503/504` 时最多尝试 3 次；Launcher 从该更新入口下载时，遇到建连网络错误、响应体传输流中断或 HTTP `429/500/502/503/504` 也最多尝试 3 次（每次清理残片后重新请求更新入口换取新的临时直链；本地磁盘错误不重试）。确定性 `4xx`、URL 校验、SHA-256、解压、切换和探活失败不重试，系统没有无限后台重试。Launcher `prepare` 失败按阶段返回独立稳定错误码（`DOWNLOAD_FAILED` / `SHA256_MISMATCH` / `EXTRACT_FAILED` / `DEPS_INSTALL_FAILED` / `ASSEMBLE_FAILED` 等），同时将受控滚动日志落盘到 `<appDir>/launcher.log`（1 MiB 轮转，便于无 journalctl 的 Windows 节点排障）；delta 准入仅对 Linux musl 运行时禁用，避免 Windows `<appDir>/runtime/node` 误跳过增量包。Launcher 启动子进程时注入 `VCPDECK_LAUNCHER_VERSION` 并在 `GET /capabilities` 回报自身版本；Client 注册上报后由 Server 持久化在 `Client.capabilityDetails` JSON 中（离线节点保留最后上报值），供驾驶台「发版」页和 CLI 盘点需要人工升级 Launcher 的节点。

`GET /api/releases/:version/update?platform=&launcher=` 是 ADR-0063 规划的 JSON 更新计划端点，返回 `{url, sha256, size, candidates?}`；当前 Launcher 尚未调用它，属预留入口。该端点只返回计划、绝不 302，`launcher` 必须为 `x.y.z` 且不低于 `MIN_UPDATE_PLAN_LAUNCHER_VERSION`（当前 `0.23.6`，即首个能解析 v2 清单、验签并组装增量的 Launcher）；门槛比较的是 Launcher 自身三段版本，与控制协议号 `CONTROL_PROTOCOL_VERSION` 无关，archive 内可选的 `launcherMinVersion` 再做逐段比较（打包侧当前统一写 `0.0.0`），不满足一律稳定返回 `LAUNCHER_UPGRADE_REQUIRED`；平台构件尚未齐备时返回 `RELEASE_ARTIFACTS_INCOMPLETE`。`candidates` 仅在登记了 delta 时出现，条目为 `{fromVersion, url, sha256, size}`，其 `url` 指回同一 `/file` 入口并带 `fromVersion`。Server 把同样的候选随 `UpdateRequest` 下发给 Client；Client 逐项校验后把相对 `url` 解析为完整地址并随 `/prepare` 转交 Launcher，由 Launcher 按本地 `apps/` 中实际存在的基线自择、都不存在则退回 full。Server 更新自身时同样把本机平台登记的候选随 `/prepare` 下发（此前只给全量 `url`，服务端每次都要下载整包），Launcher 的自选基线与失败降级逻辑与服务端下发给 Client 的路径完全一致。计划响应、`UpdateRequest` 与 `/prepare` 都不携带 Provider key、Token 或完整 archive。**当前没有任何代码请求 `/update`**；后续需决定接线还是删除该端点。

增量包通过同一入口的可选 `fromVersion=x.y.z` 参数下载（即更新计划中 `candidates[].url` 指向的地址）：Server 在 `Release.archives[platform].deltas[]` 中按基线版本定位构件，外部存储后端用该 delta 自己的对象 key 换取直链（与 full 包的 key 相互独立，短 TTL 缓存按对象 key 区分），Local 后端 `sendFile` 到 `vcpdeck-<version>-<platform>-delta-<fromVersion>.zip`。`fromVersion` 缺省或为空串时行为与迁移前逐字一致；非法格式返回 400，找不到对应 delta 返回稳定 404，direct 模式下 delta 缺对象 key（本次改动前上传的存量记录）返回 502 而不静默回落到 full 包——否则 Launcher 会用 delta 的 sha256 校验 full 字节而必然失败。`deltas[].providerKey` 是 Server 内部定位信息，与 `archive.storage.key` 一样在对外投影时剥离，不进入任何 API 响应。

打包侧每次发布除 full zip 外，还写同版本 sidecar 清单 `vcpdeck-<version>-<platform>.manifest.json`（与 zip 平级）；后续版本以输出目录里最近 3 个历史 sidecar 为基线求差集，产出 `vcpdeck-<version>-<platform>-delta-<fromVersion>.zip`。自 ADR-0071 起，若本地输出目录的历史基线不足 3 份，打包脚本会在非 `--offline` 模式下自动向 Server 拉取托管的历史基线（`GET /api/releases/build-assets/baselines`），且 CLI 上传全量包后会自动把新 sidecar 同步至 Server，从而摆脱对原构建机本地磁盘的绑定。变更集为空、或变更文件总量不小于全量 zip 时直接跳过，不产无收益的增量包。旧发布包的 `manifest.json` 没有 `files` 字段，不能充当 Launcher 基线，因此首个带 sidecar 的版本不会产出 delta；CLI 按文件名识别 `artifactKind` 与 `fromVersion`，同一版本每平台最多登记 3 个 delta。

delta 包内的 `delta.json` 必须携带**完整**目标清单（新版本全部路径的 `sha256/size/mode`），包体只放内容变更的文件字节。Launcher 按清单逐条组装：包内有的复制并复核哈希，包内没有的从基线版本目录硬链接后复核哈希，被删除的文件由清单中缺失表达。清单若只列变更集，组装出的目标目录就只剩变更文件（0.23.9 生产事故），切换后 `preStart` 必然失败。

当前 `preStart` 在停止旧 Server 之前执行。默认 `prisma db push` 可能与旧 Server 同时访问数据库，且其 schema 变化不会在应用回退时自动逆转；生产发布不能把该默认钩子当作安全迁移策略。

## 7. Client 更新流程

```mermaid
sequenceDiagram
    participant S as Server
    participant C as Client
    participant L as Client Launcher

    S->>C: update:request(version,url?platform=<目标机平台>,sha256,timeout)
    C->>C: draining=true，拒绝新 Job
    C->>L: POST /prepare
    L->>L: 下载、校验、解压
    C->>C: 等待 executor 跟踪的 running Job（有超时）
    C->>S: update:ready
    C->>L: POST /apply
    L->>L: 停 Client、切换、启动、稳定窗口探活
    alt 启动稳定
        C->>S: 重连并注册目标版本
        S->>S: clientStates[clientId]=done
    else 失败回退或超时
        C->>S: update:failed 或重连版本不符
        S->>S: clientStates[clientId]=failed
    end
```

Client 收到有效更新请求后先设置本地 drain，再调用 prepare，因此下载和解压期间 dispatcher 已拒绝新 Job。等待达到上限后，Client 仍会继续 ready/apply，所以它是“有界尽力等待”，不是所有任务完成的强保证。

当前 **Client** drain 查询复用 `executor.ts` 的活动 Job 集合，主要覆盖该 executor 跟踪的命令进程；它不构成对 File transfer 或 Terminal PTY 的统一运行态屏障。因此即使查询为空，也不能推断 Client 上所有远程活动都已安全收敛。

**Server** drain 则同时等待普通 Job 与 `AgentRun`：ADR-0041 之后 Agent 执行不再写 Job，只查 Job 会让发布在活跃 Agent 回合上直接切换。

Server drain 的收敛集合是**有限集合**，不是「所有非终态行」：

- Job 只算 `running`。`waiting_input` 是「上传会话等调用方补齐字节」的业务等待，从未派发、不占 Client，也没有 Job 侧回调推进它；把它算进来会让一条被弃置的上传会话无限期拖住发布（2026-11-02 创建的一条 `file.import` 就是这样卡死了 2026-11-06 的 0.22.3 服务端更新）。
- `AgentRun` 只算 `pending` / `running` / `waiting_input`。`disconnected` 表示 Client 已离线，它不会自行收敛，由离线对账收尾，留在集合里就是永久阻塞。
- `running` Job 的正确性由**心跳租约对账**兜底：Client 每 5 秒上报的 `runningJobs` 就是租约，Server 在周期扫描里对「心跳新鲜、但租约里没有的 `running` Job」按 `JOB_ORPHANED` 收尾并让出并发槽。传输 Job（`file.export` / `file.import`）只有在 Client 版本 ≥ 0.22.4（开始在心跳里登记传输）后才纳入对账，否则会把正在跑的长传输误判为孤儿。
- drain 超时的错误带现场：最多 5 条 `running` Job 的 `id(type@clientId, 已运行 N 分钟)`，排障不必先翻库。

Client 更新会停止整个 Client 进程：

- 未完成的普通子进程可能被终止；
- PTY 不能由 Server 恢复，重连后应收敛为 `interrupted`；
- Server 中存在元数据不代表 Client 运行态仍可恢复。

Client Launcher 的健康判定是新 Client 进程连续存活约 3 秒，不验证其已成功注册 Server 或完成能力探测。Server 以目标版本重连注册作为该 Client 更新的最终成功信号。

### 7.1 连接自愈与看门狗（2026-10-12 事故后新增）

`socket.io` 对**服务端主动断开**（`io server disconnect`）**不会自动重连**：只有客户端才能重新 `connect()`。旧实现只在 `disconnect` 里打日志，于是一旦被服务端断开，进程还活着但 socket 永久死亡，**服务端之后修好也不会自愈**（2026-10-12 全集群长期不可用的直接原因）。当前契约：

- `disconnect` 按 reason 处理：`io server disconnect` → 带指数退避（1s→最大 30s）显式 `socket.connect()`；其余 reason（如 `transport close`）交给 `socket.io` 既有重连；
- “静默假死”看门狗：从最后一次成功 `connect` 起算，连续 **5 分钟**未能连上（含 `connect_error` 从未连上）则主动 `exit(1)`，交给 Launcher 既有的崩溃拉起重试；重新连上即撤销看门狗；
- 被反复踢掉时会不断按退避重试而**不退出**（每次 `connect` 会重置看门狗），因此服务端恢复后客户端能自行恢复。

仍需注意的非对称性：Launcher 对 **client 构件**的健康判定仍是“进程连续存活约 3 秒”，它不感知业务连通性（对 **server 构件**才是 HTTP `/api/status` + 版本比对）；因此“进程活着但连不上”的兜底依赖客户端自觉退出，Launcher 独立探活尚未实现。

### 7.2 补更重试与周期对账

原先的补更语义有两个缺陷：一台客户端一旦被标记 `failed` 就被两处判断（`triggerCatchUp` 与客户端更新循环的 `outdated` 过滤）永久排除；且补更**只由「客户端重连注册」触发**，因此一台失败后持续在线、不再重连的客户端永远不会被重试（重启 Server 也无效，启动恢复只处理进行中的 Release）。该组合会造成机器永久掉队且无任何提示。

当前契约（详见 [ADR-0051](../adr/0051-release-client-catch-up-retry.md)）：

- **失败分级**：`ReleaseClientEntry` 增加可选 `kind`（`transient` / `permanent`）与 `attempts`。类别由写入失败的代码路径指定，**不解析 `reason` 文案**：平台不受支持或构件缺失为 `permanent`；等待重连注册超时、注册版本不符与客户端上报失败为 `transient`。
- **单一判据**：`canRetryClientUpdate` 是唯一重试判据，两处触发点共用。`permanent` 一律不重试；`transient` 按递增退避（15 分钟 → 1 小时 → 6 小时）重试，**最多 3 次**；耗尽后停止自动重试并转为需人工处理，不自动升级为错误终局。每次重试都是一次完整构件下载，次数上限同时约束带宽与磁盘开销。
- **尝试次数语义**：失败递增；重试进行中（`updating`）保留，**不得重置**（否则上限永远无法达到）；成功（`done`）清除类别与次数。
- **第二驱动力**：`ReleaseCatchUpService` 周期性（默认 5 分钟）对当前补更目标重跑客户端阶段，与注册钩子共用 `runClientPhase` 互斥入口，**不并发开启第二条更新循环**。对账自身异常只记日志，不影响 Server 主流程。
- **人工兜底**：`POST /api/releases/:version/clients/:clientId/retry`（CLI：`release retry <client>`）忽略退避与次数上限，但仍拒绝 `permanent`，并仍记录尝试次数。
- **存量兼容**：缺 `kind` 视为 `transient`、缺 `attempts` 视为 0，因此历史失败记录会在退避满足后重新可重试；已通过校验的当前版本客户端因版本已达标而提前返回，不会产生构件下载。字段为可选，无需数据库迁移。

## 8. Launcher 模型

### 8.1 目录和 current

```text
<VCPDECK_APP_DIR>/
├── control.json
├── node/
├── deps/                          # ADR-0067 内容寻址依赖缓存（命中经 symlink/junction 挂接；含 .npm-cache/）
└── apps/
    ├── current -> <version>       # 非 Windows
    ├── state.json                 # Windows: {"current":"<version>"}
    ├── <current-version>/
    └── <previous-version>/
```

Launcher 首次启动前必须已经存在可启动的 current 版本。通用 `install.cjs` 会从 zip 准备 Launcher 和初始业务版本；Linux Client A2 安装器在其上配置系统级 `vcpdeck-client.service`，Windows Client 安装器继续使用 PM2 和当前用户最高权限登录计划任务，通用 Server 安装仍不自动安装 systemd 或 Windows Service。

Launcher 使用 `retention.json` 记录已确认健康切换成功的版本。每台机器保留 current、除 current 外最近 2 个成功历史版本，以及 prepare/apply 目标和 previous；启动后会在稳定窗口后补扫旧版本目录。缺少或损坏 `retention.json` 时暂停自动删除，不猜测未知 legacy 目录；单个目录删除失败不阻止其他候选继续处理。失败回退只有在上一版本目录仍存在且可启动时才有效。

### 8.2 本地控制通道

Launcher 启动时：

1. 在 `127.0.0.1` 随机端口监听；
2. 生成随机 Token；
3. 写入 `{port,token,pid}` 到 `control.json`；
4. 将端口和 Token 通过环境变量传给被守护进程。

业务进程调用：

| 请求 | 语义 |
| --- | --- |
| `GET /capabilities` | 返回本机 Launcher 声明支持的特性白名单（例如 `{"features":["universal-layout","deps-cache"]}`），供运维与控制面确认切换条件 |
| `POST /prepare` | 立即受理并后台下载、SHA-256 校验、解压指定版本，完成后记录内存 `pendingVersion`；响应不等待下载完成，避免请求方 fetch 默认 300s 等待响应头超时 |
| `POST /apply` | 先等待进行中的 prepare 完成，再对 pending 版本执行 preStart、停止、切换、启动、探活和回退 |

两者都要求 `x-launcher-token`。`control.json` 是本机高敏感能力文件，应只允许 Launcher 和同一运行账户读取。Launcher 重启后 `pendingVersion` 丢失，必须重新 prepare。

`/apply` 在 prepare 仍在进行时等待其完成，只有 prepare 尚未受理或已经失败才返回 409。因此「旧 Server 只发一次 `/prepare`、读到 200 就立即 `/apply`」仍可完成切换；0.23.5 曾在 prepare 进行中直接回 409，0.23.6 起恢复本语义。0.23.11 的签名发布重写又把放行条件收紧成只认 `ready`（`ASSEMBLE_FAILED` 固定码），0.23.12 通过 `7cf7872` 再次恢复；这两次反复正说明「等 prepare 完成」这件事不能交给 Launcher 单方面决定。

轮询 `/prepare/status` 自 0.23.15 起是调用方的必备步骤，不是可选优化：`/prepare` 受理后立刻把状态置为 `preparing`，下载/验签/组装在后台进行、完成后才变 `ready`，而 `/apply` 是否放行取决于这一状态（0.23.11 只认 `ready`，0.23.6–0.23.10 与 0.23.12+ 另接受 `preparing` 并等待后台任务）。只发一次 `/prepare` 就紧跟 `/apply` 的调用方在 0.23.11 上几乎必然撞到 `preparing`，得到 409 `{"code":"ASSEMBLE_FAILED","message":"版本尚未准备就绪"}`——「正在组装」被呈现成「组装失败」。Launcher 不随自更新替换，机器上可能长期停着旧 Launcher，把等待留给它等于让正确性取决于安装时点；gcp01 的 launcher 停在 0.23.11，就是这样连续三个版本自更新失败。调用方先等 `ready`（`idle`/`preparing` 都只代表尚未就绪）后，新旧 Launcher 都只需回答「现在就绪了吗」。

控制通道自身也可能抖：`fetch` 在回环上失败时只抛 `TypeError: fetch failed`，真实 errno 在 `cause` 链里，而一次瞬时断连不该让整个发布失败。因此调用方把「连不上」与「Launcher 明确拒绝」分开处理：

- 幂等 `GET /prepare/status` 单次失败先就地重试三次（间隔 200ms）；
- 仍连不上时继续按轮询间隔重试，直到准备期限用完才失败，而不是就地中止；
- 明确返回的 HTTP 非 2xx（例如旧 Launcher 没有该路由、鉴权失败）立即失败，不当成网络抖动；
- `POST /prepare` 与 `POST /apply` 不自动重发——`/apply` 一旦生效就重复执行切换；
- 失败落库的消息带上是哪一步断的（`服务端更新失败（通知 launcher 准备 / 等待 launcher 准备完成 / 等待运行中 Job 收敛 / 通知客户端停机 / 切换版本）: 原因`），并保留 `cause` 链里的 errno，例如 `launcher /prepare/status 连不上: fetch failed / ECONNRESET`。

Client 更新自己时（0.23.19 起）用同一套区分，但重试位置不同：`POST /prepare` 是幂等的（Launcher 对已准备版本直接短路），所以传输层失败就地重试三次（间隔 100ms×次数），用尽才失败；`waitForPrepared` 的轮询本身是重试，遇传输层失败只记下最后一次原因继续等到期限，超时消息带尾缀（`launcher 准备超时（600000ms）: fetch failed / ECONNRESET`）；Launcher 明确返回的 HTTP/协议错误仍然立即失败。每次调用都重读 `control.json`，因为 Launcher 重启会换端口与 Token。这条链路必须容错的直接原因是 Launcher 的 `prepare` 会把事件循环占满：解压（`execFileSync`）、`cpSync` 覆盖、逐文件 hash 校验与硬链接都是同步 I/O，慢盘机器实测阻塞 18s（gcp01 `解压完成 0.2s` → `总耗时 47.1s`），远超 Node 默认 5s 的 keep-alive 窗口，复用连接被 launcher 作废后客户端只能拿到 `fetch failed`/`ECONNRESET`。0.23.17 与 0.23.18 首轮各有 9 台因此整批失败，而补更时因 `isPrepared()` 短路不再阻塞而秒成功。Launcher 侧的根因（组装期间既不响应也不报告进度）仍待解决，记录在 [`../roadmap.md`](../roadmap.md) 第 20 条。

### 8.3 Node 运行时

启动版本时 Launcher 按 manifest `nodeVersion`：

1. 优先复用当前正在运行 Launcher 且满足约束的 Node，通过 `process.execPath` 取得绝对路径，不依赖 `PATH` 再探测自身；
2. 当前运行时不满足时，尝试使用 `PATH` 中满足约束的系统 Node；
3. 否则选择 Launcher 缓存中满足约束的最高版本；
4. 否则从 Node 发行索引选择并下载满足约束的最高版本。

当前约束解析只支持类似 `>=24` 的主版本下限，不是完整 SemVer range 实现。下载的 Node archive 当前没有独立发布者签名校验。复用当前运行时只在其版本满足 manifest 约束时发生；旧 Launcher 运行时不会绕过约束启动新业务版本。

**musl 目标（iStoreOS）不走上述顺序**：版本目录内的 `client/release-target.json` 描述符给出锁定的 Node 24 musl 构件（版本、URL、SHA-256；当前为官方 nodejs.org 的 Linux x64 musl 归档）。Launcher 先查缓存 `<app-dir>/runtime/<platform>/node-<version>-<sha256>/`；命中也要重新执行并校验 `process.version`、`process.arch` 与 `glibcVersionRuntime` 为空，校验失败时删除坏缓存并重新下载一次（仍失败才拒绝）。未命中时下载 → 校验 SHA-256 → 解压到临时目录（归档自带顶层目录时剥掉一层）→ 执行校验 → 原子 rename 入缓存。任何一步失败都是目标拒绝，不回退系统 Node、glibc 构件或另一种安装模式。稳定 Launcher 自己的运行时仍在 `launcher/node/current`，业务更新不会替换它。`runtime/<platform>/node-<version>-<sha256>` 缓存目前没有自动回收（本地清理只覆盖 `apps/<version>`），需要人工删除不再被任何 `apps/<version>/client/release-target.json` 引用的目录。

### 8.4 守护、回退与本地版本清理

- 业务进程异常退出后按指数退避重启，连续超过上限则等待人工处理或新版本；
- Server 通过公开 `/api/status` 探活并校验版本；
- Client 通过短稳定窗口判断是否秒退；
- 新版本探活失败时切回 previous current 并重新启动；
- 如果没有 previous current，只能报告失败；
- 回退不还原数据库、Storage、Release 状态或外部副作用；
- Launcher 健康切换成功后原子记录成功历史并尝试清理不受保护的 `apps/<version>/`；本地清理失败只记录安全摘要，不影响已健康运行的版本；
- Server 与 Launcher 各自清理自己的权威边界：Server 不远程删除目标机器版本目录，Launcher 不删除 Server Release archive。

## 9. 完整性、安全和信任边界

构件安全模型分两条路径，取决于包内是否带签名：

- **新格式（带 `manifest.json.sig`／`delta.json.sig`）**：Launcher 先验签、再对包内条目做路径预检、再逐文件核对 `sha256/size/mode`；任一失败稳定返回 `MANIFEST_SIGNATURE_INVALID`／`MANIFEST_PATH_UNSAFE`／`FILE_HASH_MISMATCH`，不降级重试；
- **旧格式（无签名文件）**：沿用“可信操作者 + SHA-256”直通，仅迁移期兼容，停用需按 ADR-0063 由后续 ADR 宣布。

共同边界：

- Release 上传受全局身份认证保护，但当前没有额外 admin-only 检查；
- 构件下载和 `/api/status` 是公开端点；
- Local raw 上传由 Server 重新计算 SHA-256；
- Alibaba 直传时 Server 不接收正文：Provider 创建任务固定大小，CLI 完成字节数必须匹配会话，Launcher 下载后重新计算 SHA-256；
- SHA-256 只证明内容一致，不证明发布者身份；来源认证现在由清单签名提供，其前提是“内置公钥确实属于预期发布者”，信任根随 Launcher 构件一起分发；
- Launcher 控制通道依赖 loopback 和随机 Token；
- 更新 URL 只接受带主机名的 HTTP/HTTPS；
- archive、manifest 和 `preStart` 都属于高信任输入；单文件路径、`..`、绝对路径与符号链接逃逸已在解压后预检，但 archive 仍须由可信发布者产出；
- Token、Cookie、签名 URL、完整 archive 内容和 preStart 输出不得进入普通日志。

签名只覆盖清单（含 `files` 的 sha256/size/mode 列表），不覆盖 archive 字节本身；字节完整性仍由 SHA-256 保证。因此**不能把自动更新描述为对完全不可信发布链路具有来源认证**：签名信任根与 Launcher 自更新通道仍是最高价值目标，需要单独审查。

### 9.1 签名密钥、远程签发与内置公钥

- **双轨签名源（ADR-0071）**：
  - 若打包机显式设置了 `VCPDECK_RELEASE_PRIVATE_KEY_PEM` 或 `VCPDECK_RELEASE_PRIVATE_KEY_PATH`，优先使用本地 Ed25519 私钥签名（兼容离线与应急切钥）；
  - 否则打包侧默认复用 CLI 环境与 Bearer Token（`--env` / `VCPDECK_ENVIRONMENT` / `.vcpdeck.json` / `~/.vcpdeck/cli/config.json`），从 Server 数据根 `<VCPDECK_APP_DIR|cwd>/data/release/signing.key`（或显式 `VCPDECK_RELEASE_SIGNING_KEY_FILE`）托管私钥获取派生公钥与清单签名（`GET /api/releases/signing/status`、`POST /api/releases/signing/manifest`）。私钥永不离开 Server，缺失或损坏一律 fail closed，**绝不产出未签名发布包**；
  - `universal` 布局所需的 `musl-pty` 预编译缓存与最近 3 版增量基线清单同样托管于 `<dataRoot>/release/`，打包侧缺失本地缓存时凭 CLI Token 自动拉取并执行 `musl-inputs.lock.json` 与 SHA-256 严格复核（`--offline` 禁止任何网络调用）。
- 打包流程从私钥（或远程预检返回）取得 SPKI 公钥，经 esbuild `define` 注入 Launcher 单文件 `packages/launcher/src/trusted-key.ts`，包内**只含公钥**；签名与信任根同源，不需要手工替换公钥。
- Launcher 运行时可用 `VCPDECK_RELEASE_PUBLIC_KEY_PEM` 覆盖内置公钥，用于轮换演练与临时排查；优先级为运行时覆盖 → 打包注入 → 内置占位值。
- 未注入也未覆盖时使用内置占位公钥，真包验签必然失败：这是失败关闭（fail-closed），不是绕过。
- 密钥轮换：新公钥随 Launcher 发布内置，旧 Launcher 只能验旧钥，因此必须**先升级 Launcher、再用新钥签业务版本**；双钥并存尚未实现（见 roadmap）。私钥属高价值凭据，不得进入仓库、构件或日志。

## 10. 数据库与回滚

Launcher 的回退单位是应用版本目录，不是整个系统状态。涉及数据库变化时必须遵守：

- 发布前备份 SQLite、Storage 和 Release archive；
- 不能把开发用 `prisma db push`（不带 `--accept-data-loss`，会丢数据的变更直接失败）当作生产迁移方案；
- schema 变化采用 expand → migrate → contract，使旧 Server 在回退窗口内仍能读取；
- preStart 成功但新 Server 探活失败时，数据库变化仍然存在；
- 若旧 Server 已不能读取新 schema，必须恢复与旧应用匹配的数据备份，而不是只切 current；
- 回滚后核对 Job、Release、File 和外部 Provider 状态，避免把窗口内副作用重复执行。

## 11. Release archive 与 Launcher 版本保留

Server 启动时、每次 Release 完成后以及每日定时兜底会按固定策略执行清理；同一 Server 进程内清理互斥。`GET /api/releases/cleanup/preview` 只返回候选版本、平台、预计空间和过期上传会话数量，`POST /api/releases/cleanup/run` 重新计算并执行同一策略，页面不能指定版本或绕过保护集合。

Server 清理流程先通过原始 `archives` JSON 的 CAS 将 archive 标为 `deleting`，再删除 Local 文件或当前 Storage Provider 对象，确认删除或对象已不存在后写入 `cleaned`。archive 登记了增量构件时，先逐个删除各 delta 的 Provider 对象（缺对象 key 的存量记录按本地 delta 包路径删除），全部成功后才删除全量正文，避免留下无法回收的增量对象。删除失败会恢复为 `available` 并保留可重试状态；Server 重启后会恢复遗留 `deleting`。`cleaned` 仍保留文件名、SHA-256、大小、平台和清理时间等审计字段，但不保留 Provider key，Release 行和 `clientStates` 不删除。

未完成直传会话在 `expiresAt` 后再宽限 24 小时，清理时先删除 Provider 临时对象，再删除会话元数据；Provider 操作失败时保留会话。`provider_completed` 会话不会按 pending 过期规则删除，只有其对应 archive 已清理后才会删除完成会话元数据。

Launcher 的本地清理在清理不再保留的 `apps/<version>/` 前会先对 `server/node_modules` 与 `client/node_modules` 检查并解除 symlink/Windows NTFS junction（防止递归删除穿透 `<app-dir>/deps/` 共享缓存），并在保留版本统计完毕后回收未被任何保留版本引用的 `<app-dir>/deps/` 条目以及超过 24 小时的 `.staging-*` 残留（保留 `.npm-cache`）；`retention.json` 状态损坏时自动清理停用，运维应保留目录并人工修复/恢复状态；不得用猜测的历史顺序批量删除。

musl 目标的本地清理目前只清理 `apps/<version>`：不得触碰稳定 Launcher 的 `launcher/node/current` 指针，也不得删除仍被某个 `apps/<version>/client/release-target.json` 引用的 `runtime/<platform>/node-<version>-<sha256>`。运行时缓存的自动回收尚未实现，需人工按上述引用关系清理；清理失败不得影响已健康运行的版本。

## 12. 故障与恢复边界

| 故障 | 当前结果 | 恢复方式 |
| --- | --- | --- |
| Launcher/control.json 不存在或 Token 无效 | prepare/apply 失败，Release 进入 failed 或 Client 上报 failed | 恢复 Launcher 与文件权限后重新发布/补更 |
| 下载或 SHA-256 校验失败 | 不切换 current | 核对 archive、Release.sha256、网络和磁盘 |
| 解压失败 | 目标版本可能留下不完整目录 | 删除不完整版本目录后重新 prepare |
| 目标版本目录已存在 | 仅当 manifest 可解析、版本号匹配且当前 artifact 的业务入口存在时，`prepare` 才跳过下载和校验；不完整目录会先清理再准备 | 仅含 Launcher payload 的目录会重新下载、校验和解压；完整目录继续幂等跳过 |
| preStart 失败 | 不进入 current 切换，旧进程通常仍运行 | 修复迁移/权限；核对是否已有部分 DB 副作用 |
| Server drain 超时 | Release 标为 failed；drain 抛错路径自动解除闸门、编排器失败路径显式 `release()`，Job 派发随即恢复 | 无需重启；错误信息已列出阻塞的 `running` Job（`id(type@clientId, 已运行 N 分钟)`），确认后 `jobs cancel` 再重发；drain 同时等待 `AgentRun`，见 [ADR-0041](../adr/0041-agent-session-run-and-audit-separation.md) |
| 新 Server 探活失败 | Launcher 尝试回退 previous current | 确认旧 Server 与当前 DB 兼容 |
| Client drain 超时 | 继续 apply，未完成运行态可能被终止 | 重连后对账 Job/Terminal，不伪造成功 |
| Client 重连版本不符 | Client 标记 failed | 检查 Launcher 日志和 previous 回退原因 |
| Client 离线 | 不阻塞 Release done | 后续注册时补更 |
| Client 被服务端主动断开（`io server disconnect`） | 客户端带指数退避显式重连（`socket.io` 不会自动重连）；持续被踢则不断重试而不退出 | 无需人工；服务器恢复后自动重连（见 §7.1） |
| Client 进程存活但长时间连不上（网络中断/Server 不可达） | 连续 5 分钟未能连上则 `exit(1)`，由 Launcher 崩溃拉起重试 | 已自动恢复；反复失败则检查网络与 Server 可达性 |
| 上传时已有活动 Release | 新上传记录可能停留 `uploaded` | 等活动 Release 完成后人工核对并重新触发/重新发布 |
| 重复版本上传 | 当前文件移动发生在 DB 重复检查前，存在覆盖既有 archive 的风险 | 不复用版本号；核对 archive SHA 和 Release 记录 |
| 非 Windows archive | 扩展名和解压器可能不匹配 | 当前不要声称支持；先修复格式协议并做真实演练 |
| musl 描述符缺失、角色/平台不符或包内含 Server 构件 | 目标拒绝，旧服务继续运行 | 重新上传完整 musl 全量包；不得手工塞入 glibc Node 或 Server 构件 |
| 私有 musl 运行时下载/校验/执行失败（版本、架构、libc） | 目标拒绝，不切换，也不回退系统 Node | 核对锁文件、网络与缓存后重发；必要时用 procd bootstrap 重装 |
| procd 旧实例所有权无法证明 | 拒绝启动第二个实例（`PROCD_OWNER_ALIVE`/`PROCD_OWNER_UNPROVEN`） | 核对台账与 `/proc` 后人工处理；不得按进程名 `pkill` |
| 应用回退但 DB 已升级 | 旧应用可能无法启动或错误读写 | 恢复兼容备份或部署兼容版本 |

故障恢复必须以 SQLite Release 状态、Launcher current、实际进程版本和 archive SHA 四者共同核对，不能只看单一日志或 HTTP 成功响应。

## 13. 测试与发布门禁

最低覆盖：

- Shared update 类型和事件；
- Release 状态合法/非法转换和并发条件更新；
- Local 上传 SHA 不匹配、Alibaba 直传会话持久化/分片刷新/大小/安全错误、重复版本、构件缺失和认证；
- Launcher `/prepare`、`/apply`、Token、解压和 URL 校验；
- Linux symlink 与 Windows state 指针切换；
- system/cache/download Node 选择；
- Server drain、恢复编排和版本不符回退；
- Client drain、超时、拒绝新 Job、ready/failed 和重连；
- 多 Client 串行、单机失败继续和离线补更；
- archive 路径穿越、异常 manifest 和危险 preStart；
- 数据库升级后应用回退；
- Windows/Linux 真实构件从上传到 Server/Client 更新的全链路演练；
- musl 归档只含 Client 角色内容、描述符受签名覆盖、musl 目标只接受全量、缺少 musl 不改变双平台齐备判定；
- procd 安装/幂等重装/卸载/稳定 Launcher 升级的注入式顺序测试，以及 `client/release-target.json` 的严格解析；
- iStoreOS 重启与冷启动（ADR-0065 Task 11；musl PTY 与实机安装已在 24.10.8 通过，重启/冷启动待验）。

详细命令和发布验收见 [`testing.md`](../testing.md)。当前 [`scripts/tests/e2e/smoke-launcher.cjs`](../../scripts/tests/e2e/smoke-launcher.cjs) 只证明 Launcher 局部流程，不替代真实 Server/Client 和数据库升级演练。

## 14. 扩展规则与已知缺口

以下变化会改变长期边界，应先评估 ADR、兼容和迁移：

- Launcher 自更新或控制协议破坏性变化；
- 多 Server、高可用 Release 编排；
- 灰度、分组或人工审批；
- 将其他独立 Frontend 构件纳入统一 Release（当前 Frontend 已随 Server 构件分发）；
- 更换 archive 格式或 manifest 版本；
- 签名密钥轮换与双钥并存；
- 自动数据库迁移/回滚；
- 允许 N-1 Client 长期兼容。

当前优先缺口：

1. 完成跨平台 archive 与 Launcher 随包分发的真实演练；
2. 用真实历史版本跑一遍打包产 delta 的端到端演练（`pnpm release` 现已写 sidecar 并产出最近 3 个基线的 delta，尚无真实发布验证）；
3. 决定 `/update` 计划端点的去向（接线给 Launcher 或删除），并同步 ADR-0063；
4. 建立 systemd/Windows Service 安装流程；
5. 完成 Server drain 失败后的闸门恢复(超时抛错路径自动解除,编排器失败路径显式 release());
6. 防止重复版本覆盖 archive，并处理活动 Release 期间的新上传；
7. 完成 Server 重启窗口 Job 对账和跨平台全链路 Release E2E；
8. 建立可回退的生产数据库迁移流程；
9. 签名密钥轮换与双钥并存；
10. iStoreOS 24.10 x64 的 musl + procd 路径已本地实现，24.10.8 真机安装已通过；重启/冷启动与固件升级后的行为尚未验收。

未实现事项统一进入 [`roadmap.md`](../roadmap.md) 或 Issue；本文只在其影响当前安全使用方式时保留已知缺口。
