# VCPDeck 部署指南

> 状态：Current｜维护责任：发布/运维维护者｜最后核验：2026-10-12｜适用版本：`0.19.2` / 当前 `main`

本文描述当前可验证的部署边界。项目暂未提供容器镜像；Linux Client A2 已提供 systemd 系统级安装器，Windows Client 一键安装使用 `NT AUTHORITY\SYSTEM` 开机任务（ADR-0027），Server 系统服务仍由运维准备。发布 zip 含 Launcher，并由安装脚本自动部署。

> 首次部署的端到端演练（构建 → 解压 → 配置 → 启动 → 验证通讯）见 [`quickstart.md`](./quickstart.md)。

## 1. 部署拓扑

最小部署包含：

- 一台控制面主机：Server、SQLite、可选 Local Storage、Server Launcher；
- 每台目标机器：Client、Client Launcher、frpc/PTY 运行环境；
- 可选 FRPS 实例；
- 可选阿里云存储后端。

Frontend 构建产物随 server 构件分发并由 Server 同源托管（`server/public/`，[ADR-0013](./adr/0013-frontend-bundled-with-server.md)）：控制面主机无需单独静态托管；开发者模式仍由 Vite :5173 提供（5173 被占用时 Vite 自动改用相邻端口，终端会打印实际地址；需要固定端口就设 `VCPDECK_FRONTEND_PORT`，显式指定后撞车直接启动失败，不再自动换号）。

Client 主动连接 Server，因此目标机器无需向 Server 开放入站控制端口。

## 2. 运行要求

- pnpm workspace 开发/源码部署；
- Node.js 24+（发布 manifest 默认 `>=24`）；
- Server 需要可写的数据库、Storage 和 Release 目录；
- 交互式终端依赖 `@lydell/node-pty` 预编译后端（随包携带 win-x64/linux-x64 glibc 预编译；iStoreOS musl 目标的 `pty.node` 已在 24.10.8 真机临时 Alpine chroot 中按锁定源码编译并冒烟通过、附 build-meta 证据，但完整安装与重启尚未验收；其余 Alpine/musl 目标不提供终端）；
- FRP 能力需要匹配平台的 frpc/frps 构件（win-x64 与 linux-x64 均随包）；
- 目标机不再需要编译工具链或网络下载依赖引擎（详见 ADR-0012）。

## 3. 构建

```bash
pnpm install
pnpm build
```

开发模式：

```bash
# Server + Frontend
pnpm dev

# Server + Frontend + Client
pnpm dev:all
```

`pnpm dev:all` 无需额外环境变量；Pi Resource Bundle 布局已随 ADR-0049 退役，dev 不再需要 Agent 资源引导。

生产构件统一为 zip，每次发版产出两份按平台分开的包（详见 [ADR-0012](./adr/0012-bundled-release-artifacts.md)）：

```bash
pnpm release --version=x.y.z
```

- `dist-release/vcpdeck-x.y.z-win-x64.zip` / `vcpdeck-x.y.z-linux-x64.zip`：对应平台构件（均含 `launcher/`、`server/`、`client/`），既供手动分发，也供自动更新上传（两个平台各上传一次）；首次安装时 Launcher 放入 `<app-dir>/dist/main.js`，已有 Launcher 默认保留；
- 打包机必须提供签名私钥：`VCPDECK_RELEASE_PRIVATE_KEY_PEM`（PEM 正文）或 `VCPDECK_RELEASE_PRIVATE_KEY_PATH`（PEM 文件路径），两者都缺时 `pnpm release` 直接失败，绝不产出未签名构件；可信公钥由该私钥派生后注入 Launcher 单文件，无需手工替换，轮换顺序见 [`design/release-and-update.md`](./design/release-and-update.md) §9.1。生成密钥对（Ed25519，私钥保存在仓库外并自行备份）：`node -e "const{generateKeyPairSync}=require('node:crypto');const{privateKey}=generateKeyPairSync('ed25519');require('node:fs').writeFileSync('release-signing-key.pem',privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600})"`，随后 `openssl pkey -in release-signing-key.pem -pubout` 派生公钥并核对内嵌指纹；
- `dist/VCPDeckBridge.zip`：VCPToolBox 插件商店下载构件；`pnpm release` 会同步版本并重建，必须与源码、manifest 和 `plugins.json` 一起提交，不能按普通 `dist` 忽略；
- 业务代码为 esbuild 单文件，仅原生/引擎依赖保留为 node_modules。Linux 目标机自动更新依赖系统 `unzip` 命令（手动分发无此要求）。发布前应完成发布验收冒烟（Server 启动与 `/api/status`、Client 注册与能力上报、终端探测），不建议将工作区源码目录直接当作长期版本目录。

## 4. 配置

### 4.1 Server

> 使用 `install.cjs`（与发布 zip 平级提供于 `dist-release/`）安装时，脚本会从 zip 自动安装 Launcher 到 `<app-dir>/dist/main.js`，引导生成 `VCPDECK_PSK`、`VCPDECK_ADMIN_PASSWORD`、`DATABASE_URL`、`VCPDECK_RELEASES_DIR`（可选 `VCPDECK_PORT`，见下方 `--port`）并写入 `<app-dir>/launcher.env`（敏感值 Non-Windows 权限 600）；启动命令由脚本打印为 `node --env-file="<app-dir>/launcher.env" "<app-dir>/dist/main.js"`；下表为手铺环境变量时的完整清单。`install.cjs` 支持 `--port=<1-65535>` 覆盖 Server 监听端口（写入 `VCPDECK_PORT`；端口不是 3001 时同时写入 `VCPDECK_PROBE_URL=http://127.0.0.1:<port>/api/status`）；手铺环境变量或事后改端口时仍需自行同步 client `--server-url` 与 Server Launcher `VCPDECK_PROBE_URL`，见 quickstart §3.1。

| 变量 | 当前默认/要求 | 说明 |
| --- | --- | --- |
| `VCPDECK_ADMIN_USERNAME` | `admin` | 首个管理员用户名 |
| `VCPDECK_ADMIN_PASSWORD` | 首次启动必填 | 仅无 admin 时用于 bootstrap；不得保留示例密码 |
| `VCPDECK_FRONTEND_ORIGIN` | `http://localhost:5173` | CORS 和 `/app` Origin |
| `VCPDECK_FRONTEND_PORT` | `5173` | 开发模式前端 Vite 端口，仅开发使用。设置后 Vite 严格占用该端口（撞车直接启动失败，不再静默换号），并同步推导上面 `VCPDECK_FRONTEND_ORIGIN` 与下面 `VCPDECK_CORS_ORIGIN` 的默认值；两个 Origin 变量显式设置时仍以显式值为准 |
| `VCPDECK_SESSION_TTL_SECONDS` | `604800` | 浏览器会话 TTL |
| `VCPDECK_COOKIE_SECURE` | 未设时为 `true` | HTTP 开发环境需显式 `false`；生产必须 HTTPS + true |
| `DATABASE_URL` | `file:./prisma/dev.db` | SQLite URL；相对路径依赖 Server 工作目录 |
| `VCPDECK_RELEASES_DIR` | `./data/releases`（install 引导默认 `<app-dir>/releases`） | **Local 后端**的发布构件目录；必须为**版本目录外绝对路径**，否则自更新切换版本后目录漂移、构件丢失。配置外部存储后端（OSS/网盘）后，发布包转存 Provider，此目录不再承载新构件 |
| `VCPDECK_PSK` | `vcpdeck-dev-psk` | `/client` PSK，生产必须随机替换 |
| `VCPDECK_GIT_SSH_KEY_FILE` | 未设 = Server 自行创建并管理根密钥 | Git SSH 共享私钥的加密根密钥（文件内容为 base64 的 32 字节）。**缺省无需配置**：首次在「设置 → Git 密钥」点击生成时，Server 自动在版本目录外的数据根创建受限文件 `<VCPDECK_APP_DIR | Server 工作目录>/data/git-ssh/root.key`（POSIX 目录 `0700`/文件 `0600`；Windows 关闭继承并授权运行账户、SYSTEM 与 Administrators），重启与自更新后复用，并发首次创建只产生一把密钥。仍可显式指定路径兼容旧部署（如 `/etc/vcpdeck/git-ssh.key`，`0640 root:serverUser`），显式路径**优先且只读**，不可读时直接 fail closed，**不自动回退也不另建**。必须与其它受管密钥**分开**；密钥缺失/损坏/与既有密文不匹配时生成与分发 fail closed（`GIT_SSH_KEY_UNAVAILABLE`），**绝不静默换钥**，否则既有私钥将永久无法解密。该文件必须与 SQLite 配对备份。Client 侧不保存根密钥，只在 `<VCPDECK_CLIENT_DATA_DIR>/git-ssh` 保存受管私钥副本 |
| `VCPDECK_CORS_ORIGIN` | `http://localhost:5173` | 引擎级可信 Origin 白名单之一（与 `VCPDECK_FRONTEND_ORIGIN` 并列）；socket.io CORS 只在引擎层生效，`/app` 与 `/client` 共用同一判定 |
| `VCPDECK_PORT` | `3001` | Server 监听端口（1–65535 整数）；改端口时必须同步配置 Client `VCPDECK_SERVER` 与 Server Launcher `VCPDECK_PROBE_URL` |
| `PUBLIC_SHARE_BASE_URL` | 空（回退 `SERVER_URL`） | VCPDeckBridge 公开分享链接基地址；只接受 HTTP(S)，`ShareFile` 可用单次 `baseUrl` 覆盖，反向代理部署时应配置为外部公开地址 |
| `MCP_PROFILE` | `default` | VCPDeckBridge 默认连接的 MCP 网关 Profile Slug（可通过单次命令 `profile` 参数覆盖） |
| `VCPDECK_MCP_STDIO_ENABLED` | 未设时默认开启（`false` 时禁用） | 控制是否允许 Server 本机拉起 `stdio` MCP 上游子进程；设为 `false` 时拒绝新建、同步、调用及开启 `stdio` 上游 |

**已知配置不一致：** 根目录和 `packages/server/.env.example` 目前写的是 `VCPDECK_CLIENT_PSK`，但 Server 与 Client 实际代码都读取 `VCPDECK_PSK`；`VCPDECK_CLIENT_PSK_FILE` 当前也未实现。部署必须设置 `VCPDECK_PSK`，不要依赖示例中的旧变量。

Server 默认监听 `3001`，可用 `VCPDECK_PORT` 覆盖。改端口时三处必须同步（默认均为 3001）：Client 的 `VCPDECK_SERVER`、CLI 环境注册的 Server origin（或兼容 `--server`）、Server Launcher 的 `VCPDECK_PROBE_URL`（用 `install.cjs --port` 安装时由脚本自动写入）；浏览器驾驶台随之访问 `http://<host>:<port>/`。

### 4.2 CLI 多环境配置

CLI 用户级环境注册表位于 `~/.vcpdeck/cli/config.json`，项目默认环境选择器为从当前目录向上查找的最近 `.vcpdeck.json`。项目文件只能保存环境名，不能保存 Server 或凭据；完整命令、优先级和故障边界见 [`design/cli.md`](./design/cli.md) 与 ADR-0017。

先在 Frontend `/settings/tokens` 创建专用 CLI Token，将明文只保存到本机 `VCPDECK_DEV_TOKEN` 环境变量，再注册环境：

```bash
node packages/cli/dist/index.js env add dev \
  --server=http://127.0.0.1:3001 \
  --token-env=VCPDECK_DEV_TOKEN
node packages/cli/dist/index.js env use dev --global
node packages/cli/dist/index.js env use dev --local   # 写入最近项目/Git 根 .vcpdeck.json
node packages/cli/dist/index.js env current
node packages/cli/dist/index.js env check
```

Token 是与 Identity 关联的服务端 Credential，CLI 与 SDK 可共用；修改个人用户名不会使 Token 失效。Token/兼容密码的真实值只放在相应环境变量。用户级配置应限制读取并纳入本机配置备份，不得提交 Git；项目 `.vcpdeck.json` 不含秘密，可按项目需要提交。

### 4.3 Client

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `VCPDECK_SERVER` | `http://localhost:3001` | Server 基址，不含 `/client` |
| `VCPDECK_PSK` | `vcpdeck-dev-psk` | 必须与 Server 一致 |
| `VCPDECK_CLIENT_ID` | 自动生成 | 可选固定 ID；默认保存在 `~/.vcpdeck/client-id` |
| `VCPDECK_FRPC_PATH` | 随构件探测 | 自定义 frpc 路径 |
| `VCPDECK_FRPC_WORK_DIR` | Client 默认目录 | frpc 配置/运行目录 |

Client 使用运行账户的权限执行命令、文件与 PTY。应为其创建权限受控的专用账户，不能仅依赖 UI 确认。

### 4.4 Launcher

| 变量 | 默认/要求 | 说明 |
| --- | --- | --- |
| `VCPDECK_APP_DIR` | Server：`~/.vcpdeck/launcher`；Client：`~/.vcpdeck/launcher-client` | Launcher 状态、Node 缓存和 apps 目录；同机 Server/Client 使用不同默认目录 |
| `VCPDECK_ARTIFACT` | 必填 | `server` 或 `client` |
| `VCPDECK_PROBE_URL` | `http://127.0.0.1:3001/api/status` | Server 探活地址 |

Launcher 首次启动要求 `apps/current` 已指向可用初始版本。发布 zip 同时包含 `launcher/`、`server/`、`client/`；快速安装/卸载脚本（`install.cjs` / `uninstall.cjs`）与 zip 平级于 `dist-release/` 目录，仓库内为 `scripts/`，见 [`quickstart.md`](./quickstart.md) §3.1–3.2。安装后 Launcher 位于 `<app-dir>/dist/main.js`；通用安装脚本默认使用 Server `~/.vcpdeck/launcher`、Client `~/.vcpdeck/launcher-client`，显式 `--app-dir` 时可覆盖。Client 还可从 `/releases` 启用一键安装：Linux 新安装由 A2 systemd 部署，Windows 由平台引导脚本补齐 Node.js、PM2 和登录自启；Server 系统服务仍由运维准备。

公开安装/卸载/升级脚本继续保留在 `scripts/` 根目录，兼容 GitHub raw 单文件 URL 与发布资产布局；内部 build/dev/tests 分类不改变其公开路径。逐项依赖、副作用及 systemd helper 尚未完整 CLI 接线的边界见 [脚本清单](../scripts/README.md)。安装/卸载会改系统目录、服务、权限或数据，应先核对目标与备份，不能当只读探测运行。

### 4.5 FRPS 迁移配置

当数据库中不存在 FRPS 实例时，Server 可从下列变量迁移默认实例：

- `FRP_PUBLIC_HOST`
- `FRPS_BIND_PORT`
- `FRPS_TOKEN`
- `FRP_DASHBOARD_SCHEME/HOST/PORT/USER/PASSWORD`
- `FRP_PORT_RANGE_START/END`

迁移后以数据库配置为准。不要长期同时维护两份不同配置。当前缺省迁移会使用 `test-frp-token` 和 Dashboard `admin/admin` 等开发默认，生产首次启动必须显式覆盖并在 API 中 probe 验证。

FRPS Token 和 Dashboard 密码当前明文存入 SQLite、通过实例 REST 返回，并写入 Job payload 和 Client `frpc-combined.toml`。相关数据库、备份、Client 工作目录和页面访问都必须限制。Server 虽可保存多个实例，但同一 Client 当前只有一个 frpc runtime；不要为同一 Client 创建跨多个 FrpsInstance 的活动映射。完整边界见 [`design/frp.md`](./design/frp.md)。

### 4.6 使用 PM2 托管 Launcher（可选）

除 Linux Client A2 systemd 部署外，项目不提供通用 Server systemd/Windows Service 安装器。手工部署时可用 PM2 等外部进程管理器守护 **Launcher** 进程；业务进程（Server/Client）仍由 Launcher 拉起、切换与回退，不要把业务进程交给 PM2。

基本约束：

- **只托管 Launcher**。若把 `apps/<version>/server/dist/main.js` 或 `client/dist/index.js` 交给 PM2，自更新时 Launcher 会主动停止业务进程再启动新版本，PM2 会将其误判为崩溃并强行拉起，破坏版本切换与失败回退；
- 使用 **fork 模式、单一实例**：Server 是单控制面节点（默认 3001 端口，可用 `VCPDECK_PORT`/`--port` 覆盖，仍不支持多实例/cluster）；
- 与安装时相同的运行账户和 `--app-dir`，保证 `launcher.env` / `control.json` / `apps/` 的读写权限一致。
- **`launcher.env` 由 Launcher 自己解析，且同名变量优先**：改动文件后需重启 Launcher 并执行 `pm2 save` 同步快照，否则下次重启恢复的是 `dump.pm2` 里的旧环境；`pm2 restart --update-env` 在 app 状态不一致时可能不生效，恢复步骤与自启检查见 [`operations.md`](./operations.md) §8。

`ecosystem.config.cjs` 示例（路径替换为实际绝对路径；Windows 用 `C:/...`，Linux 用 `/opt/vcpdeck/...`）：

```js
module.exports = {
  apps: [
    {
      name: "vcpdeck-server-launcher",
      script: "C:/vcpdeck/launcher/dist/main.js",
      interpreter: "node",
      node_args: "--env-file=C:/vcpdeck/launcher/launcher.env",
      cwd: "C:/vcpdeck/launcher",
      autorestart: true,
      restart_delay: 2000,
      kill_timeout: 15000,
    },
    {
      name: "vcpdeck-client-launcher",
      script: "C:/vcpdeck/launcher-client/dist/main.js",
      interpreter: "node",
      node_args: "--env-file=C:/vcpdeck/launcher-client/launcher.env",
      cwd: "C:/vcpdeck/launcher-client",
      autorestart: true,
      restart_delay: 2000,
      kill_timeout: 15000,
    },
  ],
};
```

```bash
pm2 start ecosystem.config.cjs
pm2 save            # 保存进程列表，重启机器后按保存列表拉起
pm2 logs vcpdeck-server-launcher --lines 100
```

Linux（Bash）路径版本：把示例中的 `C:/vcpdeck/launcher` 换成 `/opt/vcpdeck/launcher` 即可；`pm2 startup` 会生成 systemd 自启脚本。

开机自启：手工部署的 Launcher 可在 Linux 运行 `pm2 startup` 并按提示执行输出的命令。Linux Client 一键安装的新部署使用 A2 `vcpdeck-client.service`，不使用 PM2/linger/登录脚本；旧 Linux 安装迁移前仍按旧 PM2 规则处理。Windows Client 一键安装不使用 PM2，而是在 `NT AUTHORITY\SYSTEM`（SID `S-1-5-18`）下注册 `\VCPDeck\Client` 开机任务（BootTrigger，15 秒延迟、`RunLevel=HighestAvailable`、注册时指定 `SYSTEM`、无执行时限、失败重启 1 分钟×999、`IgnoreNew`），因此**无需任何用户登录**即可保持 Client 在线；任务直接执行 `C:\ProgramData\VCPDeck\Client` 下的私有 Node 与 Launcher。该任务不注入环境变量（等价于 Linux 单元的 `EnvironmentFile=`），Launcher 启动时会自行读取安装根下的 `launcher.env`，并把它传给被守护的 Client 子进程。

注意事项：

- PM2 收集的 stdout/stderr 同样受 [`operations.md`](./operations.md) §4 的敏感信息规则约束；
- 更新进行中**不要**重启 Launcher：进行中的 prepare/`pendingVersion` 存在 Launcher 内存，重启即丢失，`/apply` 会报“尚未 prepare”，Release 失败后需发布新版本重试；日常非更新窗口重启无影响，Launcher 会按 current 重新拉起业务进程并重写 `control.json`（新随机端口/Token 对业务进程透明）；
- `kill_timeout` 只作用于 Launcher 本身；业务进程的停止由 Launcher 自己的 SIGTERM→10s→SIGKILL 流程负责；
- Windows 下 Client 的一键安装不安装、不运行 PM2：守护由 `\VCPDeck\Client` SYSTEM 开机任务承担，业务版本切换仍由 Launcher 负责；若新 PowerShell 找不到 Node，按 [`operations.md`](./operations.md) §2 的 ProgramData 私有 Node 路径说明操作。

### 4.7 从 `/releases` 一键安装 Client

任意已登录操作者可在发版页启用或禁用入口。入口默认关闭，状态保存在 SQLite；启用后页面按当前 Origin 显示固定 Windows PowerShell 和 Linux Bash 命令。命令每次动态选择与 Server 版本完全一致、状态为 `done` 且含对应平台 archive 的 Release。

Linux 新安装器会校验 root/可用 sudo、下载并校验 Release 与 Client archive，部署到 `/opt/vcpdeck/client`，创建锁定密码的 `vcpdeck` 专用账户、`/etc/vcpdeck/client.env`、sudoers 和 `vcpdeck-client.service`，然后等待 Server 确认在线/版本/能力；Windows 安装必须从**已提升的管理员 PowerShell** 执行（脚本不会申请 UAC，未提升立即失败），固定安装到 `C:\ProgramData\VCPDeck\Client` 并复用其中已就绪的机器级私有 Node；重复安装会先结束既有 `\VCPDeck\Client` 任务，释放当前版本目录并重新加载恢复后的身份与环境（下载成功时也直接落到该目录，不写用户 Profile），Git 为可选工具（缺少时尝试 `winget install --id Git.Git --exact --scope machine --silent`，失败只警告不阻断），最后注册并启动 `\VCPDeck\Client` SYSTEM 开机任务，再向 Server 验收 `windows-system-task` 与 Windows SYSTEM 特权。存量安装（Windows 旧用户 PM2/登录任务、Linux 旧用户 PM2）均在生产并校验全部材料后**清理式迁移**：只删除能证明属于 VCPDeck 的 PM2 entry、旧自启与旧运行目录；Windows 会复用旧安装实际使用的全局 PM2 CLI，并对查询、删除和保存结果 fail closed；保留 `client-id`、Server Origin 与显示名称，无关 PM2 应用与个人文件不动。若已有配置指向其他 Server 则拒绝。Bazzite 依赖分层若提示重启，必须先重启系统，再重跑同一命令。

支持范围：Windows 10/11 x64、Windows Server 2019+ x64；Ubuntu 22.04+、Debian 12+、Rocky/AlmaLinux 9+、Alibaba Cloud Linux 3 和 Bazzite x64 + glibc + systemd（Alibaba Cloud Linux 3 为 Anolis OS 8/RHEL 8 生态、glibc 2.32，按 dnf 族处理；2.x 属 CentOS 7 生态，不支持）。iStoreOS 24.10 x64 走独立的 musl + procd 入口（见 §4.9），不经过本节的通用安装器；它仍受本节之外的前置条件约束，且实机安装已在 24.10.8 通过，重启与冷启动尚未验收。不支持 ARM64、Alpine/musl、CentOS 7、WSL、容器、无 systemd 的普通 Linux 及其他未经逐项验收的 Fedora Atomic 发行版。Node 与 PM2 下载优先国内镜像，失败回退官方源（Windows SYSTEM 安装不使用 PM2）。

Bazzite 缺少 `curl`、`unzip`、`tar`、`xz` 或系统 CA 证书时，安装器只对实际缺少的固定 RPM 请求 sudo，并优先执行 `rpm-ostree install -y --apply-live`。实时应用未能使依赖可用时，会创建下一次启动使用的 deployment，提示手工重启并重跑同一条安装命令，然后安全退出；安装器不会自动重启。A2 安装把 Node.js 运行时放在 `/opt/vcpdeck/client/node`，不写入 Bazzite 基础镜像，也不使用 PM2。Bazzite 的 package layering 可能延长或阻塞系统更新，使用前应确认可接受该运维影响。

启用入口意味着任何能访问 Server 的机器都可取得共享 PSK；禁用只阻止新安装，不影响或撤销已有 Client。完整信任边界见 ADR-0018 和 [`security.md`](./security.md)。

### 4.8 Linux A2 系统级 Client 部署（systemd）

Linux **全新安装** 走 A2 系统级部署（ADR-0023），与 Windows 的 `windows-system-task`/SYSTEM 开机任务模型不同，也不同于旧版 Linux 用户私有 PM2 安装：

- **权限前提**：安装必须 root 或可用 sudo；无法取得权限直接 `LINUX_SUDO_AUTH_FAILED` 失败关闭，**无 PM2/用户服务/linger/cron 回退**。该门禁在安装依赖、下载构件之前执行：失败时本机不发生任何改动，旧用户级 PM2 安装保持不变，也不会出现双实例；安装器会直接提示需要 root 或可完成 `sudo -v` 的用户（可交互输入密码）。系统须自带 `sudo` 与 `visudo`（最小化镜像常缺）：preflight 在创建账户、安装运行时与构件之前校验，缺失时以 `LINUX_SUDO_UNAVAILABLE` 失败并给出 apt/dnf 安装命令；`/etc/sudoers.d` 缺失时按 `0755 root:root` 补建，已存在则原样保留（不改写发行版既有权限）。`/opt/vcpdeck` 父目录由安装器显式落成 `0755 root:root`：recursive mkdir 的 mode 受 root umask 影响，若建成 `0700`，systemd 以 `vcpdeck` 身份切换 `WorkingDirectory` 会失败并报 `status=200/CHDIR`（journal 为 `Changing to the requested working directory failed: Permission denied`）；`/opt/vcpdeck/client` 本身仍由 configuration 阶段交回 `vcpdeck:vcpdeck 0750`。
- **布局**（均在版本目录之外）：
  - `/opt/vcpdeck/client`：系统应用 + 各版本 `apps/<version>/`（Launcher 保留在版本目录内供未来升级）；
  - `/var/lib/vcpdeck-client`：持久身份 `client-id`、迁移状态与运行时状态；
  - `/var/lib/vcpdeck-client/home`：专用账户 HOME（独立，不复制旧用户 `.pi`/`.ssh`/`.gitconfig`/shell 配置）；
  - `/etc/vcpdeck/client.env`：敏感环境（含 PSK，权限 `0640 root:vcpdeck`）；
  - `/etc/sudoers.d/vcpdeck-client`：`vcpdeck ALL=(ALL:ALL) NOPASSWD: ALL`；
  - `/etc/systemd/system/vcpdeck-client.service`：systemd 单元，`User=vcpdeck`、`Restart=always`，开机自启。
- **专用账户**：`vcpdeck`，锁定密码、`/bin/bash`、独立 HOME；安装器不创建任何直接登录凭据。该账户是 **root 等价** Client：Job、Terminal、可显式 `sudo -n` 调用任意 root 命令。
- **Launcher 边界**：systemd 只守护稳定 Launcher；Launcher 继续负责业务版本切换与回退。Launcher 自升级用受限 transient `systemd-run`（脱 Client cgroup、`Timeout`、`KillMode=process`、无 `PrivateNetwork`/`NewerCredentials`），单元内不直接替换自身可执行文件。
- **M1 迁移**：存量 PM2 安装无需额外参数：不带 `--migrate` 时安装器会**自动探测**存量 PM2 源并改走清理式迁移（与 Windows 行为一致，页面固定命令即可）；已有 A2 身份且无旧 PM2 候选时按幂等修复处理，不变更身份；若 A2 与有效旧 PM2 同时存在则视为未完成迁移，优先恢复清理式迁移并以旧身份覆盖误生成的 A2 身份。自动探测范围包括 `/home`、`/var/home` 下用户的 `~/.vcpdeck/launcher-client`、root 的旧安装、ADR-0018 时代的固定目录 `/opt/vcpdeck/launcher-client`，以及 nvm/系统全局安装的 PM2；旧条目可以自定义名称，`pm_exec_path` 指向 node、脚本放在 `args` 的旧形式也支持。其他 PM2 应用（含 PM2 托管的 VCPDeck Server 与 VCP ToolBox）一律保留；探测不到、查询失败、条目歧义或名称非法时 fail closed。迁移以旧 `launcher.env` 的 `VCPDECK_SERVER` 为权威并保留该 Origin：loopback 与公网入口指向同一 Server 时，从任一入口执行都能直接升级，bootstrap、写入的 ENV 与验收均走旧 Origin；旧 Origin 不可达时报 `LINUX_MIGRATION_SERVER_UNREACHABLE` 且不动旧安装。多源歧义或有源但校验不通过时 fail closed（透出稳定原因），需要强制重装时传 `--migrate=false`（也可显式 `--migrate=true` / `--migrate-from-user=<name>`）。迁移保留 `client-id`、Server Origin 与显示名称，保留无关 PM2 应用；全部材料校验成功后才清理旧 VCPDeck PM2 entry、旧自启与旧运行目录，再启动 A2 稳态服务并全能力验收。失败只记录阶段状态并保留 A2 现场，可用同一命令重跑；**不会 resurrect 或恢复旧 PM2**（ADR-0027）。
- **卸载**：`uninstall-client-linux.cjs` 停服务 → 删单元/sudoers/env/opt/var（含身份）→ `daemon-reload` → 删账户 → 校验消失；`--purge` 额外删 Release 缓存与迁移状态。

### 4.9 iStoreOS 24.10 x64（musl + procd）

iStoreOS 24.10 x64 不使用 §4.7/§4.8 的通用安装器（它要求 glibc + systemd），而走 ADR-0065 的 procd 路径。目标验收机为 iStoreOS 24.10.8 x64（Linux 6.6.144）。**已完成本地实现、单元测试与注入式安装器测试，并在 24.10.8 真机通过平台门禁、musl PTY 编译/冒烟与完整安装（官方 bootstrap、0.23.20、procd-root 在线验收）；重启、冷启动与固件升级后的行为尚未验收，不得对外承诺“已验证可用”。**

前置条件（平台、root 与工具缺失会在下载大构件前失败；持久路径、空间与所有权由安装器在落盘前校验，此时构件已下载，失败不写入任何持久目录）：

- `x86_64`、`/etc/os-release` 为 `ID=istoreos` 且 `VERSION_ID=24.10.x`、musl loader 存在、`/proc/1/comm` 为 `procd`；否则 `PROCD_PLATFORM_UNSUPPORTED`。
- 以 root 执行（`geteuid()` 为 0），否则 `PROCD_ROOT_REQUIRED`。
- 发行版自带 `node`（≥ 20，iStoreOS 24.10 自带）、`curl` 与 `sha256sum` 必须可用；缺任一项在下载大构件前报 `PROCD_TOOL_MISSING`。bootstrap 与低层安装器全程使用系统 Node（≥ 20）做引导、校验与解压，业务与 Launcher 则使用锁定的私有 musl Node 24，不替换系统 Node。
- `/opt/vcpdeck/client`、`/opt/vcpdeck/state`、`/etc/vcpdeck` 所在文件系统为 `overlay`/`ext4`/`f2fs`/`btrfs`/`xfs`、不是符号链接，可用空间分别 ≥ 220 MB / 32 MB / 1 MB；tmpfs、未知文件系统或符号链接路径直接 `PROCD_UNSAFE_LAYOUT`。
- 目标与每一级已存在祖先都必须属于 root，且不可 group/world 可写；目标为 `overlay` 时要求其 `upperdir` 落在持久介质（不能是 tmpfs 或 overlay 自身），否则同样 `PROCD_UNSAFE_LAYOUT`。

安装：发版页的 iStoreOS 命令以 root 执行 `install-client-procd-bootstrap.sh`；bootstrap 先取 preflight，按其中 `procdAssets` 的 SHA-256 逐个校验 `client-procd-layout.cjs`、`client-procd-lifecycle.cjs`、`procd-archive.cjs`、`vcpdeck-client.procd`，再按 `lowLevelInstallerSha256` 校验低层 `install-client-procd.cjs`（这些模块会以 root 执行，不得只靠同源 TLS），在下载大构件前完成平台预检，再取目标 Release 的 `linux-x64-musl` 全量包（按 bootstrap 响应中的 SHA-256 校验），解出 `client/release-target.json` 作为运行时锁定描述（当前锁定官方 nodejs.org 的 Linux x64 musl 归档，版本与 SHA-256 固定），并用其中的 SHA-256 校验 Node musl 归档，由安装器预置到 `launcher/runtime/linux-x64-musl/node-<version>-<sha256>`。bootstrap 不执行 `opkg install`，不输出 URL、PSK 或凭据；业务与 Launcher 都使用这份锁定的私有 musl Node 24，不使用发行版自带的 Node 20。

布局（全部在版本目录之外，见 §5）：

- `/opt/vcpdeck/client/launcher/`：业务版本目录 `apps/<version>`（`apps/current` 指向当前版本）、稳定 Launcher 入口 `dist/main.js`、与 Launcher 缓存同布局的 musl Node `runtime/linux-x64-musl/node-<version>-<sha256>`（`node/current` 作为服务入口）、以及 0600 的 `launcher.env`（`VCPDECK_SERVER`/`VCPDECK_PSK`/`VCPDECK_ARTIFACT`/安装模式）；
- `/opt/vcpdeck/state/`：`home/`（服务 HOME，身份在 `home/.vcpdeck/client-id`）、`owned-process.json`（实例所有权台账）及其它运行数据；
- `/etc/vcpdeck/`：配置；
- `/etc/init.d/vcpdeck-client`：procd 服务定义（`START=95`、`respawn 3600 5 0`、`term_timeout 15`），由安装器渲染绝对路径后落盘；`VCPDECK_INSTALLATION_MODE=procd-root` 使 Client 如实上报 `procd-root`。

运维命令：

```bash
/etc/init.d/vcpdeck-client status|start|stop|restart
```

停机阶梯固定为 Client 释放受管资源 8s < Launcher 强杀 10s < procd `term_timeout` 15s。Launcher 启动前用 bootId + PID + startTime + UID 台账复证旧 Client；四元组仍一致时先回收该进程再启动；账本文件存在但无法解析、或回收失败时拒绝启动（`OWNED_PROCESS_ALIVE`），不按进程名 `pkill`。账本缺失视为没有遗留实例；服务停止但账本不可读时同样不允许继续启动。

更新与回滚：musl Client 只收全量包；Launcher 切换前重新校验签名、包内容与 `client/release-target.json`，校验失败或私有运行时版本/架构/libc 不符时拒绝目标并保留旧服务。稳定 Launcher 自身用 `upgrade-launcher-procd.cjs --staging <dir>` 升级：只备份并替换 `launcher/dist`（`package.json` 存在时一并替换），保留 `apps/`、`node/`、`runtime/` 与 0600 `launcher.env`；失败自动恢复旧 `dist`。回滚业务版本用 `uninstall-client-procd.cjs` + 重装，或等待 Launcher 自动回退。

卸载：

```bash
node uninstall-client-procd.cjs --uninstall
node uninstall-client-procd.cjs --uninstall --purge --confirm-purge
```

默认只删服务定义与 `/opt/vcpdeck/client`，**保留身份、`/opt/vcpdeck/state` 与 `/etc/vcpdeck`**；`--purge` 才删状态与配置（必须同时给 `--confirm-purge`）。安装是幂等的：已安装且服务定义、`apps/current` 与 `launcher.env` 均匹配、服务正在运行且私有运行时可用时，只做 enable 与在线验收，不重建身份或 PSK；PSK/Server/客户端 ID 变化或服务未运行会重写 `launcher.env`，按停服 → 切 `apps/current` → 启动顺序重装，并由安装器等待 Server 确认同身份上线（`registered`、`online`、版本、能力上报与 `installationMode=procd-root`），120s 内未完成报 `PROCD_VERIFICATION_FAILED`。同时存在 systemd 单元或 PM2 残留时拒绝操作（`PROCD_UNINSTALL_MIXED`）。

固件升级、刷机与恢复出厂是否保留 `/opt` 与 `/etc` 尚未验证；升级前应备份 `/opt/vcpdeck/state` 与 `/etc/vcpdeck`，并准备重装命令。

## 5. 持久化目录

至少持久化：

- SQLite 文件及其同目录数据库文件；
- `data/storage`（使用 Local Provider 时；相对 baseDir 自动锚定到 `<VCPDECK_APP_DIR>/data/storage`，见 ADR-0014）；
- Storage Share 元数据位于 SQLite；公开分享 Token 明文和完整 share URL不进入数据库；
- `data/job-outputs`（Job stdout/stderr spool；相对路径同样锚定 `<VCPDECK_APP_DIR>`，完整保留不封顶、无自动清理，可能含敏感输出，备份与访问权限应与 Storage 同级对待）；
- `data/releases` 或 `VCPDECK_RELEASES_DIR`；Release 清理只删除归档正文，不删除 Release 审计行和 `clientStates`；
- Launcher `VCPDECK_APP_DIR`；其中 `apps/retention.json` 记录成功切换历史，状态损坏时 Launcher 会暂停本地旧版本自动删除；
- Client 身份：Windows/旧版 Linux 在 `~/.vcpdeck/client-id`；**Linux A2** 在 `/var/lib/vcpdeck-client/client-id`（迁移时从旧目录保留）；Linux A2 专用账户 HOME 在 `/var/lib/vcpdeck-client/home`；
- **iStoreOS procd**：身份、服务 HOME 与运行台账在 `/opt/vcpdeck/state`，配置在 `/etc/vcpdeck`；卸载默认保留两者，`--purge` 才删除；`/opt/vcpdeck/client` 是可重建的应用目录，不存身份；
- **VCPDeck 数据根**（`VCPDECK_CLIENT_DATA_DIR`，由安装器写入 Client env）：Windows SYSTEM 为 `C:\ProgramData\VCPDeck\Client\data`，Linux A2 为 `/var/lib/vcpdeck-client`，通用部署回退 `<VCPDECK_APP_DIR>/data`；其下 `pi/` 保存 agentDir、`sessions/<namespace>/`、cache、tmp、diagnostics 与 `install-secret`。**它必须位于版本目录之外**，Release 切换与回滚不会移动或删除它；
- **Git SSH 共享私钥密文**（Server SQLite）与根密钥文件（缺省为 `<VCPDECK_APP_DIR | 工作目录>/data/git-ssh/root.key`，或 `VCPDECK_GIT_SSH_KEY_FILE` 指定的路径）——两者必须**同批次**备份且分开存放、不得与密文放在同一介质：只恢复数据库而缺少对应根密钥无法解密既有私钥。零配置启用不等于无需备份；Client 侧受管副本（`<VCPDECK_CLIENT_DATA_DIR>/git-ssh`）不需要备份，丢失后重新分发即可；
- **受管出站代理与 MCP 凭据根密钥**：`<VCPDECK_APP_DIR | 工作目录>/data/proxy/root.key`（可由 `VCPDECK_PROXY_KEY_FILE` 只读指定）与 `<VCPDECK_APP_DIR | 工作目录>/data/mcp/root.key`（可由 `VCPDECK_MCP_KEY_FILE` 只读指定），用于加密代理密码、MCP 上游敏感 Header/`secretEnv` 及 Google OAuth Client Secret；同样必须与 SQLite 同批次备份。代理与 OAuth / Google 参数全部通过 Web UI、CLI 或 MCP 管理工具持久化入库，无需设置 `HTTP_PROXY` 等宿主机环境变量；
- frpc 工作目录（需要恢复映射运行信息时）。

持久数据必须位于版本目录之外，否则 Launcher 切换版本会造成数据丢失。

## 6. 数据库初始化与迁移

开发启动脚本执行：

```text
prisma generate
prisma db push
```

不带 `--accept-data-loss`：新增列/表等增量变更直接同步，会丢数据的变更会让 `db push` 直接失败，必须由操作者显式决定，避免开发/升级路径静默销毁数据。该方式仍然便于开发，但不适合作为生产迁移策略。生产部署应：

1. 停止写入或进入维护窗口；
2. 备份数据库和 Storage；
3. 审查 Prisma schema 差异与 migration；
4. 执行受控迁移；
5. 启动新 Server 并检查 `/api/status`；
6. 验证关键查询和 Job 创建；
7. 再进入 Client 更新阶段。

### 6.1 Agent 会话模型迁移（已退役）

Pi 会话模型与 v4 协议迁移已按 [ADR-0049](./adr/0049-retire-pi-dsh-integrations-and-focus-on-core-capabilities.md)
退役：启动、安装与升级流程都不再执行 Agent 迁移，历史 Agent／Pi 表与数据保留不动。

### 6.2 破坏性 schema 变更（删表／删列）

`prisma db push` 不带 `--accept-data-loss`，遇到删表或删列会**直接失败并拒绝启动**——包括 Launcher 的 preStart 阶段。这是有意的保护，**不要改启动脚本绕过它**。

含此类变更的版本，升级或本地启动前必须由操作者显式同步一次：

```bash
# 在 Server 主机执行（发布包内为 server 目录）
cd packages/server   # 发布构件中为 server/
npx prisma db push --accept-data-loss
```

执行后再走正常升级流程。若已错过（Server 起不来、日志出现 `Use the --accept-data-loss flag to ignore the data loss warnings`），同样执行上述命令后重启 Server 即可。

已知需要该步骤的版本：

- **ADR-0053 之后的版本（含 0.19.x 的本次退役）**：`DROP TABLE "TunnelConfig"`。该表只存 STUN/TURN URL 与 realm，不含可复用业务数据。


## 7. Frontend 托管

发布包的 server 构件已内置 Frontend 构建产物（`server/public/`），Server 启动时用 express.static 同源托管并回退 SPA 路由到 `index.html`（`/api`、`/client`、`/app` 前缀不参与回退），访问 `http://<host>:3001/` 即为驾驶台（[ADR-0013](./adr/0013-frontend-bundled-with-server.md)）。无需反向代理即可使用；浏览器终端的 `/app` Socket.IO 由 Server 同源 CORS 放行。

开发模式仍由 Vite 提供：

```bash
pnpm --filter @vcpdeck/frontend build
```

跨源部署（不随包或单独托管）时，Server 静态托管不生效，需自备静态 SPA 托管并配置未知路由回退到 `index.html`。反向代理至少应转发：

- `/api/*` → Server `3001`；公开 Storage Share 路径中的 Token 必须在访问日志中脱敏
- `/socket.io/*` → Server `3001`，启用 WebSocket upgrade

SSE 需要关闭不必要的代理缓冲并允许长连接。若跨 Origin，必须同步设置 `VCPDECK_FRONTEND_ORIGIN`，且 Cookie Secure 需要 HTTPS。

示意配置：

```nginx
location /api/ {
  proxy_pass http://127.0.0.1:3001;
  proxy_http_version 1.1;
  proxy_buffering off;
}
location /socket.io/ {
  proxy_pass http://127.0.0.1:3001;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
}
location / {
  try_files $uri /index.html;
}
```

## 8. 首次部署步骤

1. 准备专用运行账户和持久目录；
2. 生成强随机 `VCPDECK_PSK` 和管理员密码；
3. 配置数据库绝对路径、Release 和 Storage 目录；
4. 构建并启动 Server；
5. 检查 `GET /api/health` 和 `GET /api/status`；
6. 登录并立即确认/更新管理员凭据；当前无法通过业务 API 创建第二个 admin，且最后 admin 可被禁用后锁死管理面，应保护 bootstrap admin 并避免自禁用；
7. 验证 `GET /` 返回驾驶台首页（随包 Frontend 同源托管）；
8. 在目标机器配置 `VCPDECK_SERVER`、相同 PSK 后启动 Client；
9. 检查 Client 在线、能力、Job、文件和终端；
10. 如使用 FRP，创建并 probe FRPS 实例后再建映射；
11. 配置备份、日志采集和定期恢复演练。

## 9. 升级与回滚（利用自更新机制）

自更新机制与实现边界见 [`design/release-and-update.md`](./design/release-and-update.md)，兼容规则见 [`compatibility.md`](./compatibility.md)。本节是日常发版的操作流程。

### 9.1 发布前准备

1. 按 [`operations.md`](./operations.md) §6 备份 SQLite、Storage 与 Release 目录；数据库 schema 变化不能由回退自动逆转，备份必须与当前应用版本对应；
2. 确认 `VCPDECK_RELEASES_DIR` 为版本目录外**绝对路径**（`install.cjs` 引导默认如此）；Local Storage 相对 `baseDir` 已锚定到 `VCPDECK_APP_DIR`，若曾在旧版本目录内写过 storage 文件，先按 [ADR-0014](./adr/0014-storage-basedir-anchor.md) 搬迁；
3. 确认目标 Linux 机器已安装 `unzip`（自动更新解压依赖）；
4. 确认版本号从未用过：同一版本重复上传会被拒绝（`RELEASE_DUPLICATE_VERSION`），且失败后不能“重试同一版本”，只能发布新版本号；
5. 若启用 VCPDeckBridge 公开分享，配置插件 `PUBLIC_SHARE_BASE_URL` 为反向代理对外 HTTP(S) 地址；未配置时仅回退插件的 `SERVER_URL`，不能依赖转发头自动猜测；`ShareFile`/`DownloadFile` 对大文件采用约 240 秒软等待，超时返回导出 Job ID，稍后以 `ShareFile jobId=...` 补建链接即可，不要重复导出；
6. 反向代理必须对 `/api/public/storage-shares/<token>` 的访问日志脱敏，并允许公开端点的无认证请求；
7. 若发布依赖新 Launcher（`launcherMinVersion` 当前不强制），先按 §9.8 串行升级全部 Client Launcher，再单独升级 Server Launcher；每台完成 SHA-256、守护进程、控制端口和业务版本核验后才能继续；本次版本保留能力不通过业务 Release 自动远程升级旧 Launcher；
8. 若本版本的 Prisma schema 含**破坏性变更**（删表／删列），先在 Server 主机按 §6.2 执行一次 `npx prisma db push --accept-data-loss`；否则 Launcher preStart 会直接失败，新版本起不来。

### 9.2 构建并上传

```bash
pnpm release --version=x.y.z
```

产出 `dist-release/vcpdeck-x.y.z-win-x64.zip` / `vcpdeck-x.y.z-linux-x64.zip`，并打印各自的 sha256（打包前须在构建机导出 `VCPDECK_RELEASE_PRIVATE_KEY_PEM` 或 `VCPDECK_RELEASE_PRIVATE_KEY_PATH`，缺失即终止）；同时重建必须提交的插件商店构件 `dist/VCPDeckBridge.zip`。推荐统一使用 CLI：Alibaba 后端会协商分片并把构件直接 PUT 到 Provider，Server 只处理认证、会话和登记；Local 后端由 CLI 自动选择 Server raw stream。

#### 方式一：CLI（推荐命名环境；第二个平台齐备即自动开始更新）

```bash
# 首次配置，凭据值在本机环境变量 VCPDECK_PROD_TOKEN 中
node packages/cli/dist/index.js env add prod \
  --server=https://<server>:3001 \
  --token-env=VCPDECK_PROD_TOKEN
node packages/cli/dist/index.js env use prod --global

# 后续可使用全局/项目默认，或显式 --env=prod
node packages/cli/dist/index.js release upload \
  dist-release/vcpdeck-x.y.z-win-x64.zip \
  dist-release/vcpdeck-x.y.z-linux-x64.zip \
  --env=prod --wait --timeout=1800
```

已有自动化仍可使用 `--server=<url> --username=<name>` 直连，并由 `VCPDECK_ADMIN_PASSWORD` 提供密码；不推荐把 `--password` 写入命令行。

Alibaba 直传会话把版本、平台、SHA-256、大小、Provider file/upload id 和过期时间持久化；URL 只驻留 CLI 内存。网络失败时重新执行同一命令：相同会话会刷新全部 URL，相同已登记构件会跳过，不同构件拒绝覆盖。Local 后端和不支持会话 API 的旧 Server仍使用 raw stream。

> raw `curl --data-binary` 只适用于 Local 后端或从旧 Server 首次升级时的引导。`0.2.1+` 的 Alibaba 后端会在读取正文前返回 `RELEASE_DIRECT_UPLOAD_REQUIRED`，不得通过延长超时或代理中转绕过直传要求。

从 `0.1.2` 等旧 Server 首次升级到支持直传的版本时，如果公网 legacy 上传超过 Server 接收时限：先用 `rsync/scp` 将两个 zip 和 CLI 构件复制到 Server 主机，再从 `http://127.0.0.1:<port>` 运行同一 `release upload --wait` 命令。该近端 raw 上传只用于一次性引导；升级后后续 Alibaba Release 必须直传。

两个平台构件齐备后编排自动开始，无需其他触发。

#### 方式二：通过 VCPDeck Job / MCP `run_command` 远程驱动自更新约定

若不从本机直接执行，而是通过 `vcpdeck jobs run` 或 MCP `vcpdeck__run_command` 在远端构建机触发发版，须遵守以下防自锁与权限隔离约定：

1. **禁止在 Job 内同步执行 `pnpm release:ship` 或 `release upload --wait`**：`ship-release` 会将当前这条 `run_command` Job 判为 `running` 阻塞者直接中止；即使跳过预检，同步 `--wait` 也会令 `ServerDrain` 等待该 Job 结束而死锁。
2. **拆成三段非阻塞执行**：① 确认无其它活跃 Job 且 `release signing-status` 就绪后，运行 `pnpm release --version=x.y.z`（仅构建并做远程签名，不触发停机）；② 运行 `release upload ... [--scope=server-only]` **且不加 `--wait`**，上传完成即退出 Job 释放 `ServerDrain`；③ 从外部（本机 CLI `release status` / `release wait` 或 MCP `get_release_status`）轮询直至终态 `done`。
3. **Windows `SYSTEM` 构建机隔离**：若目标 Windows Client 以 `NT AUTHORITY\SYSTEM` 运行，Windows 内核会拒绝 `SYSTEM` 穿越普通用户创建的 `pnpm` NTFS junction（`untrusted mount point`），且默认 `%USERPROFILE%` 下无交互用户 CLI 配置。优先使用 Linux 构建机或交互用户会话；若必须在 Windows `SYSTEM` 会话内打包，请在 `SYSTEM` 持有的独立临时克隆目录执行 `CI=true pnpm install --frozen-lockfile` 后打包上传。

### 9.3 自动编排过程

1. `uploaded → updating_server`：Server 通知本机 Launcher prepare（后台下载、SHA-256 校验、解压）；
2. Server 关闭新 Job 派发并等待活跃 Job 收敛，向 Client 广播即将重启；
3. Launcher 执行 preStart（`prisma db push`）→ 停止旧 Server → 切换 current → 启动新 Server → 探活版本一致；探活失败自动切回上一版本；
4. 新 Server 从 SQLite 恢复编排 → `updating_clients`：按每台在线 Client 注册的 OS 选择对应平台包，逐台下发更新；
5. Client Launcher 完成同样流程后以新版本重连注册；单台失败不影响后续机器，明细进入 `clientStates`；
6. 全部在线 Client 处理完 → `done`。离线 Client 不阻塞完成，后续注册时自动补更（该 Release 中已标记 failed 的 Client 除外）。

Windows 大包下载+解压可能耗时数分钟，`/api/status` 短时间仍显示旧版本属正常，不要误判失败。

### 9.4 监控进度

推荐直接用 CLI 查询或等待，它会同时核对 Server 版本、Release 状态和逐台 Client 明细；Server 重启期间只重试安全 GET，不重复上传：

```bash
node packages/cli/dist/index.js release status x.y.z --env=prod
node packages/cli/dist/index.js release wait x.y.z --env=prod --timeout=1800
```

需人工排障时仍可在 Frontend“发版”页面查看完整明细，或使用已认证 REST 查询。`/api/status` 公开端点只显示 Server 版本与活动 Release，`activeRelease=null` 单独不能证明 Client 全部成功。

### 9.5 完成核对

- `release wait` 以零退出码结束；
- Server 版本等于目标版本；Release `status=done`，`clientStates` 中全部为 `done`（有 failed 时 CLI 非零退出）；
- `/api/clients` 中所有在线机器的 `clientVersion` 等于目标版本；
- 下发一个最小 exec Job 验证 Server→Client 链路仍正常。

### 9.6 失败处置与重试

- Release `failed`：查 `errorMessage` 定位阶段（prepare 下载/校验、drain 超时、launcher 回退等），修复后**发布新版本号**重新触发，不支持对同一版本重试；
- Alibaba 直传在全部分片到达 100% 后若 Provider 合并瞬时失败，Release 会保留为 `uploaded` 且不触发更新；用相同 SHA/大小的构件重跑原上传命令可恢复持久会话。Provider 对已存在分片返回 HTTP 409 时 CLI 继续执行本地全文件 SHA-256 与 Provider 合并确认，只有两个平台均成功登记后才开始更新；
- 单台 Client `failed`（`clientStates` 里有 reason）：修复该机器后，发布新版本会重新覆盖它；`done` 的 Release 不会自动重试已 failed 的 Client；
- Server drain 超时后派发闸门不会自动解除：核对活跃 Job，通常重启 Server 恢复派发；
- 新 Server 探活失败时 Launcher 已自动回退上一版本，Release 会被恢复编排标记为 failed（“版本不符”）；
- Release archive 进入 `deleting` 时下载、编排和一键安装会 fail closed，进入 `cleaned` 后只可查看审计信息，不能继续使用正文。

### 9.7 手动回滚

Launcher 的自动回退只覆盖“新版本探活失败”。需要人工回滚时：

1. 停止 Server Launcher（确认没有进行中的 Release/Job/Terminal）；
2. 备份当前数据库与日志；
3. 将 current 指回上一版本：Windows 写 `apps/state.json` 的 `current`，Linux 重建 `apps/current` 软链；或直接用上一版本发布包重新执行 `install.cjs --artifact=server --force`；
4. 若 schema 已变化且旧 Server 无法读取，恢复与旧版本匹配的数据库备份（Launcher 回退不回退数据库）；
5. 启动后核对 `/api/status`、登录、Client 列表与 Job。

### 9.8 Launcher 升级（仅需要时）

Launcher 随发布包分发但**不随业务版本自动更新**（[ADR-0015](./adr/0015-launcher-distributed-with-release.md)）。

#### 一键升级（推荐，PM2 托管部署）

业务版本更新完成后，目标机 `apps/<V>/client/installer/upgrade-launcher.cjs` 已随包就位（材料零下载，直接取本机已解压版本的 launcher payload）。从操作机一条远程 Job 完成 Client Launcher 迁移：

```bash
node "<vcpdeck-cli>" jobs run <client> --wait -- \
  node "<client-app>/apps/<V>/client/installer/upgrade-launcher.cjs" \
  --app-dir="<client-app>" \
  --source="<client-app>/apps/<V>/launcher/dist/main.js" \
  --pm2-name="<client-launcher-pm2-name>"
```

同机 Server Launcher 迁移使用同一份脚本和同一套备份/替换/重启/失败还原流程；在 Server 主机执行时，将 `--app-dir` 改为 Server Launcher 目录、`--source` 指向同机已解压 Release 的 `launcher/dist/main.js`，并将 `--pm2-name` 改为 Server Launcher 的 PM2 名称（例如 `vcpdeck-server-launcher`）：

```bash
node "<client-app>/apps/<V>/client/installer/upgrade-launcher.cjs" \
  --app-dir="<server-launcher-app-dir>" \
  --source="<client-app>/apps/<V>/launcher/dist/main.js" \
  --pm2-name="<server-launcher-pm2-name>"
```

脚本行为：停 PM2 守护 → 备份并覆盖 `<app-dir>/dist/main.js` → 按显式 `--pm2-name` 重启（重启失败才回退 `startOrRestart ecosystem.config.cjs`，兼容无该文件的旧版/手动安装）→ 校验在线；失败自动还原备份并重启旧版；已安装 sha256 与目标一致时幂等跳过。建议先用 `--dry-run` 核对源文件、目标 app-dir 和 PM2 名。首次引入该脚本前目标机上尚无此文件，可先用 `files upload` 上传一次。默认 `<app-dir>` 为 `~/.vcpdeck/launcher-client`；脚本从自身位置自动推导 app-dir，也可 `--app-dir=` 显式指定。PM2 名称只接受安全标识符，默认 `vcpdeck-client-launcher`；同机 Server Launcher 使用同一脚本时必须显式传入 Server 的 app-dir、源文件和 PM2 名。

#### systemd / 计划任务部署（当前生产形态）

生产 Client 目前由 systemd（Linux）或计划任务（Windows）托管，上面的 PM2 流程不适用；`scripts/upgrade-launcher-systemd.cjs` 目前是可复用库而非独立 CLI，按下列顺序手工执行（0.23.4 → 0.23.6 已在 17 台机器上验证）：

Linux（`<app-dir>` 为 `/opt/vcpdeck/client`，服务名 `vcpdeck-client`）：

1. 上传新 Launcher 到 `/tmp/vcpdeck-launcher-<V>.js`，用 `sha256sum` 核对；
2. `sudo cp -a <app-dir>/dist/main.js <app-dir>/dist/main.js.<旧版本>.bak`；
3. `sudo install -o vcpdeck -g vcpdeck -m 0640 /tmp/vcpdeck-launcher-<V>.js <app-dir>/dist/main.js.next`；
4. 写回滚脚本：`mv <app-dir>/dist/main.js.next <app-dir>/dist/main.js` → `systemctl restart vcpdeck-client.service` → 等待探活（读 `control.json` 的 pid 做 `kill -0`）→ 失败则 `cp -a` 还原并重启；
5. `sudo systemd-run --unit=vcpdeck-launcher-upgrade --collect --property=KillMode=process --property=TimeoutStartSec=300 /bin/sh <回滚脚本>`；必须脱开 Job 的 cgroup，否则重启服务会连带杀掉执行者；
6. 验收：`dist/main.js` 的 sha256、`systemctl is-active vcpdeck-client`、`control.json` 的新 pid、`vcpdeck clients list` 是否 online。

Windows（`<app-dir>` 为 `C:\ProgramData\VCPDeck\Client`，任务名 `\VCPDeck\Client`）：

1. `files upload` 上传新 Launcher 到 `Windows\Temp\vcpdeck-launcher-<V>.js`（需 `--root="C:\"` + 相对路径）；
2. 上传一个 cmd：备份 `dist\main.js` → 覆盖 → `schtasks /end /tn "\VCPDeck\Client"` → `timeout /t 3` → `schtasks /run /tn "\VCPDeck\Client"` → 自删；
3. `schtasks /create /tn "\VCPDeck\UpgradeLauncher" /tr "C:\Windows\Temp\upgrade-vcpdeck.cmd" /sc once /st 23:59 /ru SYSTEM /rl HIGHEST /f`，再 `schtasks /run /tn "\VCPDeck\UpgradeLauncher"`；
4. 验收同上，随后删除一次性任务与临时文件。

注意：

- 新版 Launcher 不接受 `--version-check`；用运行参数做“预校验”会真的再起一个 Launcher 并覆盖 `control.json`。只做文件 sha256 校验与重启后探活。
- `files upload` 在旧 Server 上用 `--root` + 相对路径可用，但 CLI 收尾可能打印 `Cannot read properties of undefined (reading 'slice')` 伪错误，需另行 `sha256sum` 核对。
- 目标 Launcher 必须 ≥ 0.23.6 才兼容“一次 prepare 立即 apply”的旧 Server，见 [compatibility.md](./compatibility.md)。

#### 手动升级（回退方案）

仅当无法使用一键脚本时：在各主机停止当前 Launcher 后，用新包内的 `launcher/dist/main.js` 替换 `<app-dir>/dist/main.js` 并重启；同机 Server/Client 分别替换各自 app-dir。

关键限制：

- 依赖新 Launcher 的业务发布前，先串行升级并核验全部 Client Launcher，再单独升级 Server Launcher；业务 Release 编排仍是 Server 先更新、Client 后更新；
- Launcher 负责应用版本回退，但不会自动回退数据库；
- 发布前必须备份；
- Frontend 随 Server 构件同版本分发，无需单独部署对齐；自定义跨源托管时需与 Server 同版本部署；
- 当前 `launcherMinVersion` 尚未强制，依赖新 Launcher 的版本必须先人工升级 Launcher；旧 Launcher 不会通过业务 Release 自动获得本地版本清理能力。

### 9.9 Release archive 与 Launcher 本地版本清理

Server 启动时、Release 完成后和每日定时任务会按固定策略清理 Release 正文；也可在 `/releases` 页面预览并执行，或调用认证接口 `GET /api/releases/cleanup/preview`、`POST /api/releases/cleanup/run`。策略不可配置也不能指定版本：最近 3 个成功 Release 始终保留，成功/失败/不完整 Release 均至少保留 30 天；过期直传会话在到期后再宽限 24 小时。当前 Server、活动 Release 和最新有效安装/补更目标始终保护。

清理只删除 Local 文件、当前 Provider 对象和符合条件的上传会话正文，不删除 Release 行、SHA-256、大小、文件名或 `clientStates`。执行前会把 archive 标为 `deleting`；删除失败恢复为可重试状态，Server 重启会继续处理遗留状态。Provider 后端不匹配或凭据不可用时不会猜测删除，预览/结果会标记 `provider_unavailable`。

Launcher 独立保留本机 `apps/`：current、最近 2 个成功历史版本、previous 和 prepare/apply 目标受保护；`retention.json` 缺失时只建立当前版本基线，损坏时暂停自动删除。该机制不清理 Node 缓存、Server Release archive 或其他机器上的目录。

## 10. 当前非目标

项目当前不提供：Kubernetes/容器生产模板、高可用 Server、多实例共享 SQLite、自动 TLS、自动系统服务安装、集中日志/指标后端。采用这些部署方式前应新增 ADR 和相应运行测试。
