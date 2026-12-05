# VCPDeck 运维手册

> 状态：Current｜维护责任：运维/发布维护者｜最后核验：2026-10-12｜适用版本：`0.19.2` / 当前 `main`

## 1. 运行基线


Job 相关日志已是**带 `jobId` 的单行 JSON**：Server 通过 `recordJobLog` 一次调用同时写 stdout 与 `JobLogEvent` 表，Client 同构写本地 JSONL 并通过 `job:log` 上报相位。其余 Server/Client/Launcher 日志仍是普通 stdout/stderr，且没有指标与 tracing；生产环境必须由 Launcher/服务管理器和日志采集器接管进程输出。

按 `jobId` 还原一条 Job 链路有两种方式：`grep '"jobId":"<id>"'`（Server 与目标机日志）或 `vcpdeck jobs logs <jobId>`（事件链，含 Client 侧 `spawned/exited/local_settled` 相位）。事件保留 30 天、每 Job 上限 200 条（优先裁剪最旧的非 error 事件）。

## 2. 启停

开发环境：

```bash
pnpm dev       # Server + Frontend
pnpm dev:all   # Server + Frontend + Client（无需额外环境变量）
```

`dev:all` 不需要准备 Agent 资源：Pi Bundle 布局与对应脚本已随 ADR-0049 退役。

构建后直接运行：

```bash
pnpm --filter @vcpdeck/server start
pnpm --filter @vcpdeck/client start
```

长期环境优先由 Launcher 启动 Server/Client；也可用 PM2 等外部进程管理器守护 Launcher 本身（只托管 Launcher，不托管业务进程，见 [`deployment.md`](./deployment.md) §4.6）；停止 Launcher 前应确认没有进行中的 Release、Job 或 Terminal。

变更监管进程（Launcher 及其进程管理器，如 PM2）前必须先具备**不依赖 Server 的带外通道**（SSH、云控制台或本地救援脚本），并至少完成一次成功的只读检查（`pm2 ls`、`launcher.env` 可解析）。Server 是唯一控制通道，Launcher 又决定 Server 存活：用 VCPDeck 自身去重启 Launcher，一旦新进程未被接管就会同时失去修复通道。

### Windows Client 重启

Windows 一键安装（ADR-0027）把 Client 安装到 `C:\ProgramData\VCPDeck\Client`，由 `NT AUTHORITY\SYSTEM` 下的 `\VCPDeck\Client` 开机任务守护，**不安装、不运行 PM2**，也不依赖任何用户登录或用户私有目录。

```powershell
# 查看任务定义与上次运行结果（需已提升的管理员 PowerShell）
Get-ScheduledTask -TaskPath '\VCPDeck\' -TaskName 'Client'
Get-ScheduledTaskInfo -TaskPath '\VCPDeck\' -TaskName 'Client'
```

重启 Client 只需重启任务本身（注意 `/End` **不接受 `/F`**，只有 `/Delete` 接受）：

```powershell
schtasks.exe /End /TN "\VCPDeck\Client"
schtasks.exe /Run /TN "\VCPDeck\Client"
```

任务是 `IgnoreNew`：旧实例仍在运行时 `/Run` 只会“尝试”而**不会**新建实例，所以必须先确认已停止再启动。`/End` 在任务未运行时也会返回非零，属正常。

```powershell
# State 应为 Ready（若仍是 Running，用下面的兵底按路径精确定位进程后再 /Run）
Get-ScheduledTask -TaskPath '\VCPDeck\' -TaskName 'Client' | Select-Object State
# 兵底：只结束本安装根下的 node 进程（不按名称批量杀，不影响其他 PM2 应用）
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.ExecutablePath -like 'C:\ProgramData\VCPDeck\Client\*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

若开机后 Client 未恢复，先看任务状态与运行结果，再看 Client 日志：

```powershell
Get-ChildItem "C:\ProgramData\VCPDeck\Client\logs" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 5
Get-Content "C:\ProgramData\VCPDeck\Client\launcher-error.log" -Tail 50 -ErrorAction SilentlyContinue
```

任务 action 使用 `C:\ProgramData\VCPDeck\Client\runtime\node` 下的私有 Node 与 `dist\main.js`，不依赖 PATH。不要删除 `C:\ProgramData\VCPDeck\client-id`（卸载会保留它供重装复用）；需要重装修复时重跑 `/releases` 页面生成的同一条安装命令（必须在已提升管理员 PowerShell 中执行）。

### Linux A2 Client 运维（systemd）

- **无人值守开机自启**：`vcpdeck-client.service` 为 `enabled` + `Restart=always`，开机由 systemd 拉起，无需用户登录/linger。验证链：`systemctl status vcpdeck-client.service`（active）→ Server 控制面 `online=true` 且版本/能力齐备。
- **迁移（M1）**：存量 PM2 安装直接重跑同一条安装命令即可（无需 `--migrate`，安装器自动探测存量 PM2 源）；已有 A2 身份且无旧 PM2 候选时按幂等修复处理，不变更身份；若 A2 与有效旧 PM2 同时存在则恢复未完成迁移，以旧身份覆盖误生成的 A2 身份并清理旧 PM2。自动探测范围包括 `/home`、`/var/home` 下用户的 `~/.vcpdeck/launcher-client`、root 的旧安装、ADR-0018 时代的固定目录 `/opt/vcpdeck/launcher-client`，以及 nvm/系统全局安装的 PM2；旧条目可自定义名称，`pm_exec_path` 指向 node、脚本在 `args` 的旧形式也支持。其他 PM2 应用（含 PM2 托管的 VCPDeck Server 与 VCP ToolBox）一律保留；探测不到、查询失败、条目歧义或名称非法时 fail closed。迁移以旧 `launcher.env` 的 `VCPDECK_SERVER` 为权威（Server 归属保留）：从公网入口执行安装命令也会沿用旧 Origin，bootstrap/配置/验收全部走它；旧 Origin 不可达时报 `LINUX_MIGRATION_SERVER_UNREACHABLE` 且不动旧安装。全部材料校验成功后才清理式迁移：核对并删除旧 VCPDeck PM2 entry → `pm2 save` → 无其他 PM2 应用时停用旧自启（否则保留）→ 删除旧 app-dir 与旧安装状态 → 启动 `vcpdeck-client.service` 并全能力验收。**失败只记录阶段状态并保留 A2 现场，可用同一命令重跑，不会 resurrect 或恢复旧 PM2**。迁移前若 `client-id` 非法、PM2 未 online、PM2 entry 指向其他目录、旧 app-dir 不是来源用户的 `.vcpdeck/launcher-client`（或 ADR-0018 固定旧目录）或有进行中 Release，安装器直接拒绝；多用户机器源不唯一时用 `--migrate-from-user=<name>`，需强制重装时用 `--migrate=false`。
- **卸载**：`uninstall-client-linux.cjs` 停服务 → 删单元/sudoers/env/opt/var（含身份）→ `daemon-reload` → 删账户 → 校验消失；`--purge` 额外删 Release 缓存与迁移状态。非 systemd 单元会被拒绝（走 PM2 卸载）。
- **root 等价风险**：该 Client 可执行任意 root 命令；Job/Terminal 操作前确认在可信运维域内（Server 仅记录控制面/Job/Session 审计，见 [`security.md`](./security.md) §4.5）。

## 3. 健康与就绪检查

| 检查 | 命令/位置 | 说明 |
| --- | --- | --- |
| HTTP 存活 | `GET /api/health` | 只证明 Nest HTTP 可响应 |
| 版本/更新状态 | `GET /api/status` | 返回 `serverVersion` 和 activeRelease |
| 登录与 DB | 登录 + `GET /api/auth/me` | 间接验证认证表和 Cookie |
| Client 在线 | `GET /api/clients` | 只列在线 Client |
| Storage | 配置页/签名上传下载小文件、公开分享抽查 | 验证 Provider、正文路径和公开分享状态 |
| FRPS | 实例 probe + Dashboard | 验证 Dashboard/连接配置 |
| Launcher | `control.json`、进程和日志 | 检查守护与本机控制通道 |
| Terminal | capability + 小型真实操作 | 浅健康不会验证这些能力 |

建议每 1–5 分钟外部探测 `/api/health`，每 5–15 分钟执行带认证的深检查；不要频繁创建真实远程 Job 作为存活探针。

## 4. 日志与敏感信息

收集：

- Server stdout/stderr；
- Client stdout/stderr；
- Launcher stdout/stderr；
- frpc/frps 日志；
- 反向代理访问/错误日志。

不得采集或输出：密码、Cookie、Bearer Token、PSK、FRP Token、Launcher Token、签名 URL、阿里云 Token、完整 command/script、敏感路径、终端正文和文件内容。

Job 日志事件只保存生命周期事实与白名单字段（`type/mode/exitCode/durationMs/…`），不保存命令、脚本、路径或输出正文；`message` ≤200 字符、`data` ≤8 键且仅扁平标量，超限载荷在入口被丢弃。不要为了"便于排错"往 `data` 里追加正文——那会同时突破脱敏边界与 agent 读取成本。

Job 路径之外仍有较自由的 `console.*`，接入集中日志前应进行一次脱敏审查。对外提供日志时先二次清洗。

## 5. 日常巡检

### 每日

- Server/Launcher 进程是否稳定，是否反复重启；
- `/api/status` 是否存在长时间 activeRelease；
- Client 在线率、最后心跳、版本和 capability；
- 磁盘空间：数据库、Storage、Release、Launcher apps；
- FRP 映射是否异常 inactive 或长期 `reconciling`（正常应在 Client 重连后数分钟内收敛为 active/inactive）；
- 最近 Job error/disconnected 是否增加；
- 是否有长期 `waiting_input/disconnected` 文件 Job、pending File 或目标目录中的 `.vcpdeck-tmp-*` 残留；
- Storage/阿里云授权是否过期或不可达。

### 每周

- 验证备份成功并抽查可读性；
- 在预发布环境查看 Release 清理预览，确认候选、Provider 状态和预计回收空间；
- 不直接手工删除 Release archive 或 Launcher 版本目录；按固定保留策略执行清理，异常时先保留现场；
- 检查长期 disconnected Job、interrupted Terminal 和 failed Client update；
- 复核 Credential、禁用身份、不再使用的 Token、过期/撤销 Session，以及是否仍有可用 admin；

### 每月或每次发布前

- 恢复演练；
- Launcher 正常更新与失败回退冒烟；
- 生产发布前完成 SQLite、Storage、Release archive 和 Launcher `apps/` 备份；先在预发布环境执行 cleanup preview，确认无误后再允许生产启动/发布触发自动清理；
- 依赖和 CVE 检查；
- PSK/Token/外部存储凭据轮换评估；
- 文档与当前环境变量、端口、目录核对。

### 5.1 Git SSH 共享密钥运维

- **启用**：无需任何手工配置。「设置 → Git 密钥」直接生成密钥（首次生成时 Server 自动在版本目录外的数据根创建受限根密钥文件 `<VCPDECK_APP_DIR | Server 工作目录>/data/git-ssh/root.key`）→ 复制公钥并在 Git 服务登记（VCPDeck 不代管仓库权限）→ 勾选目标机器保存。离线机器在重连后自动同步；「待同步」表示尚未收到 Client 确认。旧部署显式指定 `VCPDECK_GIT_SSH_KEY_FILE` 时该路径优先且只读。
- **观察**：`重复连接（已暂停下发）` 表示同一 Client ID 存在多个连接，先消除重复进程；`不支持` 表示目标机未上报兼容能力（缺 SSH、版本过旧或数据根不可写）。Windows 系统 OpenSSH 的版本串为 `OpenSSH_for_Windows_X.Y`，Client 现能识别它并在版本 >= 7.6 时使用受管配置。Server 在新选机、换钥及重连下发私钥前均核对当前注册 socket 的能力；能力恢复并重注册后自动补发，取消选机仍可发送不含私钥的清理指令。`已安装` 仅代表本地私钥副本写入成功，不代表 Git 服务授权成功，仍需确认 Client 上报的 Git SSH 能力可用，并用**未覆盖 `core.sshCommand`** 的 VCPDeck Job/Terminal 验证实际访问。
- **主机公钥变化**：Client 首次连接自动记录（TOFU）；已记录主机公钥变化时拒绝连接。核对 Git 服务真实指纹后，在目标机删除 `<VCPDECK_CLIENT_DATA_DIR>/git-ssh/known_hosts` 中对应条目再重试；**不得**改为关闭主机校验。
- **根密钥缺失、损坏或不匹配**：生成与换代一律以 `GIT_SSH_KEY_UNAVAILABLE` 拒绝，且**不会**自动重建（重建会让既有私钥永久不可读）。只能从备份恢复与该数据库**配对**的根密钥文件；若两者已同时丢失，需在 Git 服务撤销旧公钥、轮换新密钥并重新分发。
- **取消某台机器**：从选机列表移除。这只清理该机本地受管副本；要真正阻断访问，必须在 Git 服务删除旧公钥并轮换。

### 5.2 Tailnet 凭据与入网运维

- **启用加密存储（零配置）**：无需手工准备根密钥。首次导入凭据时，Server 在版本目录外的数据根自动创建受限根密钥文件 `<VCPDECK_APP_DIR | Server 工作目录>/data/tailnet/root.key`（POSIX 目录 `0700`/文件 `0600`，Windows 关闭继承并授权运行账户、SYSTEM 与 Administrators，收紧后回读校验当前账户仍可写）；并发首次创建只产生一把密钥，重启、自更新与后续导入都复用它。它不复用 Git SSH 根密钥。显式 `VCPDECK_TAILNET_KEY_FILE` 仍然支持且**优先**，但**只读**：缺失、长度不符、非规范 base64 或解密失败时不自动回退、不另建文件，凭据接口返回 `TAILNET_KEY_UNAVAILABLE`（fail closed），Server 启动与其余功能不受影响。
- **导入**：在「设置 → Tailnet 凭据」导入，或使用 `vcpdeck tailnet keys import --name <名称> --key-stdin` 从 stdin 读入，避免明文进入 argv/Shell 历史。机器详情中的 `Tailnet` 标签页只负责选择凭据并发起操作，不再提供导入与删除入口。导入时填写的 `single`/`reusable`/`unknown` 与过期时间只是**操作者声明**，Server 不会向 Tailscale 预验证有效性、次数或设备上限。
- **使用与状态**：`available` 可被一个 Job 原子预留；`reserved` 期间删除返回 409；正文只向当前注册 socket 单次交付 30 秒有效。`single` 与 `unknown` 交付后不自动回到可用；`reusable` 也只有在任务完成（`done`）后才释放；密钥已交付后发生错误、取消或结果不明一律落 `uncertain`，需人工在 Tailscale 管理端核实后按需重新导入。机器页只把可复用的凭据列为可选项：`reserved`、`spent` 与不可复用的 `uncertain` 会标注状态与下一步，其中 `uncertain` 明确要求导入新的 Auth key——`uncertain` 的正文已经下发过，一次性 key 不能保证还能用，所以 VCPDeck 不提供「再试一次」。唯一例外是导入时声明为 `reusable` 的 `uncertain`：操作者确认该 key 仍未过期且未被撤销后，可在机器页勾选确认再下发一次（ADR-0064），一次性或 `unknown` 的凭据即使确认也不复用。
- **删除**：`vcpdeck tailnet keys delete <id>` 或「设置 → Tailnet 凭据」中删除，只移除 VCPDeck 本地记录，**不会**在 Tailscale 撤销 key，也不证明设备已退网。真正的阻断必须在 Tailscale 管理端撤销 key/移除设备并复核 ACL。
- **安装与入网**：面板上的安装/入网必须由操作者显式触发，刷新或打开页面不会安装。自动安装只对 Windows x64 管理员、Ubuntu 22.04/24.04 与 Debian 12/13 x64（root 或具备免密 sudo 的专用账户）+systemd 声明支持；使用固定版本 `1.104.5` 的官方 HTTPS 构件并校验 SHA-256（Windows 另验 Authenticode）。已有 binary、unit 或 state 时返回 `TAILNET_EXISTING_CONFIG`，不覆盖、不升级、不卸载；取消、超时或安装后登录失败不会回滚已安装软件或已生效登录。Windows 安装返回 3010 时报告 `TAILNET_INSTALL_REBOOT_REQUIRED`，重启后再发起入网。
- **Linux 提权**：Client 以专用非 root 账户运行时（ADR-0023），服务启动、unit 与二进制落盘、`tailscale up` 一律经 `sudo -n` 执行；没有免密 sudo 时该步直接失败（`TAILNET_CLI_FAILED` / `TAILNET_INSTALL_FAILED`），不会降级为无权限执行或交互等待密码。
- **入网前置判定**：`tailscaled` 未运行时探测只能给出 `stopped`/`unknown`，因此流程会先按需启动服务并重新观测：观测到 `needs-login` 且无既有身份才请求密钥入网；启动后仍观测不到运行态返回 `TAILNET_CLI_FAILED`，观测到 `stopped` 或已有节点名/IP 返回 `TAILNET_EXISTING_CONFIG`。
- **观测**：`backend=running` 只表示 Tailscale 自报运行，不证明业务服务可访问、ACL 已放行或链路为 direct。离线时面板只能展示历史摘要；在线摘要超过 120 秒会提示“观测可能过期”。不要依据摘要把机器从“离线”或“不支持”状态改为可信。
- **临时文件清理失败**：Job 会报 `TAILNET_SECRET_CLEANUP_FAILED`，不要声称已清理；先隔离该机，检查 Windows `%LOCALAPPDATA%\VCPDeck\tailnet-secrets` 或 POSIX `~/.vcpdeck/tailnet-secrets` 下残留子目录并手工删除，再轮换/撤销对应 key。

## 6. 备份

备份集至少包括：

1. SQLite 数据库文件；
2. Local Storage 目录（若启用）；
3. Release 目录；
4. Server 配置与反向代理配置（秘密应使用受控秘密备份）；
5. Git SSH 根密钥文件（缺省 `<VCPDECK_APP_DIR | 工作目录>/data/git-ssh/root.key`，或显式 `VCPDECK_GIT_SSH_KEY_FILE`）——必须与 SQLite **同批次**备份且分开存放，只恢复数据库无法解密既有私钥；
6. Launcher state/current/apps（至少保留当前和上一版本）；
7. FRPS 独立配置；
8. Tailnet 根密钥文件（缺省 `<VCPDECK_APP_DIR | 工作目录>/data/tailnet/root.key`，或显式 `VCPDECK_TAILNET_KEY_FILE`）——必须与 SQLite **同批次**备份且分开存放；只恢复数据库无法解密已导入的 Tailnet 凭据；
9. Release 签名私钥与托管构建资产（`<VCPDECK_APP_DIR | 工作目录>/data/release/` 下的 `signing.key`、`musl-pty/` 与 `baselines/`，或显式 `VCPDECK_RELEASE_SIGNING_KEY_FILE`）——`signing.key` 与存量机器 Launcher 公钥配对，丢失将导致不能直接为存量集群签发新版本；
10. Auth Token 托管根密钥（缺省 `<VCPDECK_APP_DIR | 工作目录>/data/auth/token-secret.key`，或显式 `VCPDECK_AUTH_TOKEN_KEY_FILE`）——必须与 SQLite **同批次**备份且分开存放；丢失将导致已加密保存的新版 Token 无法再查看明文（不影响已有 `tokenHash` 认证）。

推荐一致性顺序：

1. 暂停写操作或停止 Server；
2. 复制 SQLite 及必要 sidecar 文件；
3. 同一备份批次复制 Storage 和 Release；SQLite 中的 Job 还可能包含 command/script、`file.writeText` 输入和 `file.readText` 结果，按文件正文同等级保护；
4. 记录应用版本、schema/migration 版本和校验和；
5. 加密并发送到独立故障域；
6. 重启并检查健康。

项目当前没有在线备份命令。不要在高写入期间直接复制 SQLite 后声称得到一致备份。

## 7. 恢复

1. 停止 Server 与 Launcher 自动拉起；
2. 保留当前故障数据副本；
3. 恢复与应用版本匹配的 SQLite、Storage、Release；
4. 恢复配置、文件权限与 Tailnet 根密钥文件（如启用）；根密钥必须与数据库匹配，否则只能重新导入凭据；
5. 启动对应 Server 版本；
6. 检查 health/status、登录、Client 列表和 Storage；
7. 启动 Client，观察重连对账；
8. 处理恢复点之后形成的重复/失联 Job；
9. 记录恢复点目标、恢复时间目标和数据差异。

恢复演练必须验证文件正文与 File 元数据一致，不能只验证数据库能打开。

## 8. 常见故障

### Server 无法首次启动或无法管理身份

- 首次启动检查 `VCPDECK_ADMIN_PASSWORD`；
- Bootstrap 只在数据库没有任何 `isAdmin=true` 记录时运行，disabled admin 也会阻止新 admin 自动创建；
- 当前最后 admin 可自禁用且没有业务 API 创建另一个 admin；锁死时先保全数据库并通过受控维护流程恢复，不删除历史 Identity 或重置整个库；
- 修改密码不撤销现有 Session/Token，Credential 泄漏需另行 revoke，必要时断开 `/app` Socket；
- 检查 `DATABASE_URL` 相对于当前工作目录的解析；
- 检查数据库目录写权限和 Prisma generate；
- 检查 3001 端口占用。

### CLI 环境错误或目标环境不符

- 先运行 `vcpdeck env current` 核对环境名、Server 和来源，再运行 `vcpdeck env check` 验证 Server、凭据和实际身份；
- 检查选择优先级：`--env`、`VCPDECK_ENVIRONMENT`、最近项目 `.vcpdeck.json`、全局默认；
- 项目配置损坏或引用已删除环境时 CLI 会 fail closed，不会回退；修正项目文件或重新注册同名环境；
- 凭据变量缺失时只补设对应环境变量，不把 Token/密码写入用户级或项目配置；
- `env remove` 不遍历项目选择器，删除前应自行确认哪些项目引用该名称；
- 高风险操作前若环境/Server 与预期不符，立即停止，不使用 `--server` 绕过后继续执行。

### Release 上传失败或未登记

- 先运行 `vcpdeck release status <version>` 查询权威状态；非幂等 legacy raw POST 网络结果不明时不要盲目重复；
- `release status` 里某台机器仍显示 `failed`、但 `clients list` 显示它已在目标版本（人工 `apply`、重装等旁路升级）：注册钩子与周期对账会把该条目改成 `done`，不需要重新发版；长时间不收敛时检查该机器是否仍在线并重新注册；
- `launcher /apply 失败: HTTP 409 {"code":"ASSEMBLE_FAILED","message":"版本尚未准备就绪"}`：Launcher 在后台组装，`/apply` 被判定为「还没就绪」。Launcher 会被冻结在安装时的构件版本、不随自更新替换，同一台机器的 Launcher 版本可能远落后于 Server/Client；这条错误几乎只出现在停在 0.23.11 的 Launcher 上（该版本只认 `ready`，`preparing` 也回 409）。0.23.15 起 Server/Client 会在 `/apply` 前轮询 `/prepare/status` 直到 `ready`，新发版不会再出现此错误；已经卡住的机器按下面顺序处理：先确认 Launcher 落后（对比 `current` 指向版本的 `launcher/dist/main.js` 与 `client/dist/main.js`，两者大小/内容不一致即为冻结），必要时手工把 `apps/<最新>/launcher/dist/main.js` 覆盖到实际运行的 launcher 入口并重启对应服务，再重发版。升级到 0.23.15 前，手工覆盖 Launcher 仍是唯一让旧 Launcher 摆脱该行为的办法；
- `服务端更新失败（<阶段>）: <原因>`：Server 自更新在某个阶段中断，括号里是断点（`通知 launcher 准备`、`等待 launcher 准备完成`、`等待运行中 Job 收敛`、`通知客户端停机`、`切换版本`）。原因中出现 `launcher … 连不上: fetch failed / ECONNRESET` 表示本机控制通道的网络层失败，不是 launcher 拒绝；控制通道在同一轮询内会先重试，仍失败才落库，重新发版即可再试。若日志显示 launcher 已经 `prepare … 总耗时` 完成而 Server 停在旧版本，可手工 `POST /apply`（端口与 token 取 `<appDir>/control.json`，头名是 `x-launcher-token`）让 launcher 直接完成切换，再重发版补齐客户端；
- 客户端更新记录里 `reason` 只剩 `fetch failed`：这是客户端连本机 Launcher 控制端口失败（连接被掐断），既不是下载失败（下载失败的文案是 `下载失败: 网络错误`），也不是 Launcher 拒绝了请求（拒绝会带 `launcher … 失败: HTTP …`）。成因是 Launcher 在 `prepare` 阶段用同步 I/O 组装版本（`execFileSync` 解压、`cpSync` 覆盖、逐文件校验与硬链接），磁盘慢时事件循环被占满十几秒，客户端每秒一次的 `/prepare/status` 轮询会撞上失效的 keep-alive 连接（`ECONNRESET`/`TypeError: fetch failed`）。0.23.19 起客户端把传输层失败当瞬时故障处理（`POST /prepare` 就地重试 3 次，轮询阶段只记原因继续等到期限），超时消息带最后一次原因，并把原始原因写进该机日志（`[update] 更新失败: …`），批量发版不会再因首轮备份/解压慢而整批失败。仍出现时按序检查：该机 Launcher 日志的 `prepare … 解压完成` 与 `总耗时` 之间是否长时间无输出（有则是同一个阻塞）、`<appDir>/control.json` 的端口与 token 是否与运行中的 Launcher 一致（Launcher 重启会换端口）、磁盘是否几乎写满；
- Alibaba 后端正常流程会先创建 `/api/releases/uploads` 会话，再由 CLI 直接 PUT Provider 分片；Server 日志和入站流量不应出现完整 zip；

- `RELEASE_DIRECT_UPLOAD_REQUIRED` 表示当前 Alibaba 后端拒绝 legacy raw 上传，必须使用 `0.2.1+` CLI，不能通过延长 Server 超时或代理中转绕过；
- `RELEASE_UPLOAD_PROVIDER_FAILED`：检查阿里云 OAuth、配额、文件夹权限和网络；响应只给安全摘要，详细外部响应不得进入普通日志；
- 403 分片 URL 由 CLI 自动经 Server 刷新；重跑相同版本/平台/SHA/大小会恢复持久化会话并换取全部新 URL；
- `RELEASE_UPLOAD_SESSION_EXPIRED`：重新运行同一命令创建新 Provider 会话；过期对象删除是尽力而为，应检查阿里云中转目录孤儿；
- `RELEASE_UPLOAD_SESSION_CONFLICT` 或 `RELEASE_ARCHIVE_EXISTS`：核对本地构件 SHA/大小，不覆盖同版本不同构件，修复后使用新版本号；
- 从旧 Server 首次升级且公网 legacy 上传超时：将构件和 CLI 用 `rsync/scp` 复制到 Server 主机，从回环地址执行一次引导；升级后恢复 Alibaba 直传。

### Client 一键安装失败

> 下列带 PM2 的条目只适用于**尚未迁移的旧安装**；当前 Windows 新安装为 SYSTEM 开机任务，故障排查见上文 §2「Windows Client 重启」。

- `CLIENT_INSTALLER_DISABLED`：回 `/releases` 启用入口；不会影响已有 Client；
- `LINUX_SUDO_AUTH_FAILED`：Linux 安装需要 root 或可完成 `sudo -v` 的用户。该门禁在安装依赖、下载构件之前执行，失败时本机无任何改动，旧用户级 PM2 安装保持原样、不会出现双实例；安装器会提示可用 root 重跑或可交互输入 sudo 密码，**不会回退到用户态安装**。需彻底清理旧用户级安装时，应在具备 sudo 权限的维护窗口执行；
- `CLIENT_INSTALLER_RELEASE_NOT_READY`：确认当前 Server 版本存在状态为 `done` 的同版本 Release；
- `CLIENT_INSTALLER_ARCHIVE_MISSING`：补齐目标平台 Release archive；
- 平台检查失败：核对 x64、受支持发行版、glibc/systemd，WSL/容器/ARM64/musl 不在范围；当前仅额外支持 Bazzite x64，不自动支持其他 Fedora Atomic 发行版；
- Bazzite 基础依赖失败：安装器只对缺失的 `curl`、`unzip`、`tar`、`xz` 或 CA 证书调用 `sudo rpm-ostree`，不应改用 `dnf install`；先执行 `rpm-ostree status` 检查 pending deployment、网络和 sudo 权限。若提示依赖将在重启后生效，手工重启 Bazzite 后重跑同一条安装命令；安装器不会自动重启。A2 安装完成后运行时位于 `/opt/vcpdeck/client/node`，由 `vcpdeck-client.service` 管理；
- Node/PM2 下载失败：Windows 或旧 Linux PM2 安装时检查目标机公网、DNS、TLS 和代理；安装器先尝试国内源再回退官方源。Windows SYSTEM 安装的 Release/安装器下载对网络异常及 HTTP 502/503/504 最多尝试三次，私有 Node 落在 `C:\ProgramData\VCPDeck\Client\runtime\node`；Linux A2 不使用 PM2，Node 运行时直接安装到 `/opt/vcpdeck/client/node`。若旧 PM2 安装错误包含 `env: “node”: 没有那个文件或目录`，说明 Server 仍在提供未把私有 Node `bin` 注入 npm 子进程 `PATH` 的旧安装器，应先更新 Server 后重跑同一固定命令。若 Node 输出的探测表达式丢失 `"x64"` 或 `"."` 引号，则是旧版 Windows PowerShell 5.1 引导脚本，同样先更新 Server；
- Windows 旧 PM2 目录清理报 `EPERM`：先更新 Server 后重跑同一固定安装命令。安装器会按已确认的 Launcher 入口路径识别旧 PM2 条目，再从该 Launcher 的 PID 建立父子进程树；删除 PM2 条目后只终止树内且 `PID + CreationDate` 仍匹配的孤儿进程，不按 `node.exe` 名称批量终止，也不影响其他 PM2 应用。进程树无法确认或 PID 已被复用时安装器拒绝迁移。若大型历史依赖树无法直接递归删除，安装器先尝试把已验证的旧 `launcher-client` 原子改名为同级 `.vcpdeck-orphan-*` 隔离目录；若目录句柄导致删除和改名均失败，只有 Server 按旧 Client ID 明确确认 `online:false` 且本机无旧 PM2 进程时才保留历史目录继续 SYSTEM 安装，在线或状态查询失败仍 fail closed，避免双实例。失败诊断位于 `C:\ProgramData\VCPDeck\Client\install-diagnostic.log`，不包含环境变量、PSK 或文件正文；
- 旧 PM2 Launcher 显示 `online`，但 120 秒后仍报 `registered:false`：检查 Launcher error log；若反复出现 `The operation was aborted due to timeout` 且系统没有 Node，说明旧 ecosystem 没有把私有 Node `bin` 注入 Launcher `PATH`，Launcher 正在尝试下载第二份运行时。更新 Server 后重跑同一固定命令；紧急恢复可将私有 Node `bin` 前置到 ecosystem 的 `env.PATH`，以 `--update-env` 重启 Launcher 并 `pm2 save`。A2 systemd 部署则检查 `systemctl status vcpdeck-client.service`、`journalctl -u vcpdeck-client.service` 和 `/etc/vcpdeck/client.env` 权限；
- Linux 安装末尾出现 `TMP_DIR: 未绑定的变量`：这是旧 bootstrap 的 EXIT trap 在函数返回后展开局部变量所致，不会删除已安装文件；更新 Server 后重跑同一固定命令完成幂等修复；
- Linux A2 安装报 `ERR_FS_EISDIR: ... /opt/vcpdeck/client/node/current`：这是 0.8.17 及更早版本从 nvm/系统 Node 目录名猜版本失败、把发行版复制进 `node/current` 所致；更新 Server 后重跑同一固定命令，安装器会递归清掉该目录并铺到 `node/<真实版本>`；
- Linux 安装报 `检测到未识别的旧 VCPDeck 安装痕迹`：说明旧安装既不在自动探测范围内，也无法作为迁移源。确认旧布局后重跑；若旧条目的 `VCPDECK_SERVER` 与本次 `--server-origin` 不一致（例如 Server 本机用 `http://127.0.0.1:3001`），需用一致地址重跑。仍无法识别时先人工停掉并清理旧 Client（保留其 `client-id` 供复用），或在确认要放弃旧安装、接受全新身份时传 `--migrate=false`；
- Linux 迁移报 `无法确认旧 PM2 状态` 或 `旧 PM2 状态`相关错误：说明该用户的 VCPDeck 应用目录存在，但 `pm2 jlist` 无法读取（PM2 不在私有目录、nvm 或系统全局位置，或输出无法解析）。安装器不会猜，也不会在“看不到其他 PM2 应用”时停用旧自启；请先人工确认 PM2 安装位置后重跑；
- PM2 同名路径冲突：运行 `pm2 describe vcpdeck-client-launcher`，不要自动覆盖指向其他 app-dir 的进程；
- Launcher online 但验收超时：运行 `pm2 logs vcpdeck-client-launcher --lines 100`，核对 `launcher.env`、Server 可达性、PSK 和 `/client` WebSocket；
- 若修改 `launcher.env` 后仍连接旧 Server，运行 `pm2 env <id>` 核对 PM2 是否缓存了旧 `VCPDECK_SERVER`。Node `--env-file` 不覆盖已存在的同名进程环境；新版一键安装器会生成 `launcher-env.cjs` preload（先清除继承的 `VCPDECK_*`，再主动读取 `launcher.env`）并在 ecosystem 中设置 `filter_env: ["VCPDECK_"]`。旧安装应更新这些文件后，以 `pm2 delete vcpdeck-client-launcher`、`pm2 start <app-dir>/ecosystem.config.cjs --only vcpdeck-client-launcher`、`pm2 save` 重建进程，确保 `launcher.env` 是 Launcher 配置权威；
- 失败会保留现场供重跑：旧 Windows 用户安装保留 `~/.vcpdeck/client-install.json`、缓存、版本目录与 PM2 现场；Windows SYSTEM 安装保留 `C:\ProgramData\VCPDeck\Client`；Linux A2 保留 `/opt/vcpdeck/client` 与 `/etc/vcpdeck/client.env`；
- `/releases` 的 Client 一键卸载命令只读取该安装状态：Windows SYSTEM 安装停用并删除 `\VCPDeck\Client` 任务、把 `client-id` 原子保留到 `C:\ProgramData\VCPDeck\client-id` 后删除运行目录；旧安装只删除对应 `vcpdeck-client-launcher`、Client 目录和约定的自启配置。两者都不删除 `client-id`（ProgramData 保留路径除外）、通用缓存、其他 PM2 应用或 Server 数据；找不到安装状态、任务 action 指向其他目录或同名 PM2 进程指向其他目录时会拒绝操作。

### Server Launcher（PM2 托管）卡在 `online / pid N/A`

- 现象：`pm2 ls` 里 `vcpdeck-server-launcher` 状态为 `online`，但 `pid` 是 `N/A`、`uptime` 虚高不增长；业务端口（默认 3001）无监听；日志停在 `[launcher] 收到停机信号，停止被守护进程`，之后没有新的 `守护中` 行；
- 成因：`pm2 restart <app> --update-env` 让旧 Launcher 停机后新进程未被 PM2 接管，app 元数据与实际进程不一致。**该状态下 `pm2 restart` 是空操作**，不会自行恢复；
- 恢复（不动业务数据、不动 `apps/<version>` 与数据库）：

  ```bash
  export PATH=/root/.nvm/versions/node/<node-ver>/bin:$PATH
  pm2 delete vcpdeck-server-launcher
  pm2 start /opt/vcpdeck/launcher/ecosystem.config.cjs --only vcpdeck-server-launcher
  pm2 save
  ```

- 验收：`pm2 ls` 的 `pid` 是真实数字且 `↺` 计数不再增长；`ss -ltnp | grep :3001` 有监听；`curl -s http://127.0.0.1:3001/api/status` 返回版本号；日志出现新的 `守护中: server (control port …)`；
- 排查手段自身的陷阱：`pm2`/`node` 不在 `sudo` 重置后的 PATH 中，必须用绝对路径或先 `export PATH`；通过 `vcpdeck jobs run` 远程执行时参数按空格拼接，内联 `sh -c`、变量与引号容易被破坏，应把命令写成脚本文件再执行（`vcpdeck jobs run <client> --wait -- sh /tmp/<script>.sh`）。

### Launcher 配置来源、dump 快照与开机自启

- `launcher.env` 由 Launcher **自己解析**（`<cwd>/launcher.env`，`cwd` 来自服务管理器的工作目录），且**同名环境变量优先**：PM2 `dump.pm2` 里保存的旧环境会覆盖文件中的新值。改动 `launcher.env` 后必须重启 Launcher 才生效；`node --env-file=` 只影响 Launcher 自身启动时的环境，不会在运行期重读文件；
- 因此每次改完 `launcher.env` 或用 `--update-env` 重启后，都要 `pm2 save` 并核对落盘时间：`ls -l /root/.pm2/dump.pm2`（长时间不更新说明 save 未生效，重启会恢复旧环境）；
- 冷启动链路是 systemd → `pm2 resurrect` → Launcher（`cwd` 与 `--env-file` 取自 dump）→ 业务 Server/Client。因此 dump 中该 app 的 `cwd` 必须是 Launcher 安装根目录，否则 Launcher 读不到 `launcher.env`，会因缺少 `VCPDECK_ARTIFACT` 拒绝启动；
- 开机自启检查：`systemctl is-enabled pm2-root` 应为 `enabled`；`is-active` 显示 `inactive` **属正常**（`resurrect` 是启动即退出的进程，PM2 守护由自身常驻）。同时核对 unit 内 `ExecStart` 引用的 node/pm2 路径存在，nvm 版本变更后需重跑 `pm2 startup systemd -u root --hp /root`。

### Client PM2 进程丢失（旧安装）

> 仅适用于尚未迁移的 Windows/Linux 旧 PM2 安装；Windows SYSTEM 安装请改用任务与 ProgramData 日志排查。

- 现象：`pm2 list` 为空且 `pm2 describe vcpdeck-client-launcher` 不存在，但 `~/.pm2/dump.pm2` 存在——PM2 守护被清空而恢复快照仍在；
- 恢复：`pm2 resurrect` 后 `pm2 list` 确认进程回 online，再到驾驶台或 `vcpdeck clients list` 核对在线；
- 起不来时 `pm2 logs vcpdeck-client-launcher --lines 100` 核对 `launcher.env`、Server 可达性与 PSK；
- 自启单元/计划任务也被删时，Linux 重跑 `pm2 startup` 按提示注册 systemd；旧 Windows 安装重跑一键安装固定命令重建登录触发任务；
- 全程不得动 `client-id`（Linux 旧安装为 `~/.vcpdeck/client-id`，Windows SYSTEM 安装为 `C:\ProgramData\VCPDeck\client-id`），否则会以新身份注册成新机器。

### Client 无法连接

- 核对 `VCPDECK_SERVER` 和网络/DNS/TLS；
- 核对双方实际使用的 `VCPDECK_PSK`；
- 注意示例中的 `VCPDECK_CLIENT_PSK` 当前不生效；
- 查看 `/client` handshake 和 CORS/反向代理 WebSocket；
- 保留 `~/.vcpdeck/client-id`，避免误注册成新机器。

### Job 长期 pending

- Client 是否在线且支持 capability；
- 同 Client 是否已有 3 个通用 running Job；
- Server 是否处于 Release drain；
- 前序 Job 终局是否触发下一次调度；
- 不要直接改 DB 状态，先保留现场并查明调度链路。

### Job 显示 disconnected

- 这是非终态；检查 Client 是否仍运行并等待自动重连；
- 重连后观察 status report 对账；
- 若 Client 进程已丢失本地任务，按安全错误结束，不伪造成功；
- 取消请求可能需要重连后才能应用。

### Tailnet 安装、入网或凭据失败

- `TAILNET_CLI_MISSING`：目标机未安装且本次 `installIfMissing=false`；确认平台与权限后显式勾选安装，或先手工安装官方 Tailscale。
- `TAILNET_UNSUPPORTED_PLATFORM`：不在 Windows x64 管理员、Ubuntu 22.04/24.04、Debian 12/13 x64（root 或免密 sudo 账户）+systemd 矩阵内。只读观测仍可用；不要用普通 `exec` 绕过自动安装限制。
- `TAILNET_EXISTING_CONFIG`：发现已有 binary、unit、state 或已有身份，也可能是在启动服务并重新观测后仍看到 `stopped`/已有节点名。先人工核对现状；若确需接管，应由操作者按 Tailscale 官方流程处理，不能删除 state 后重试。
- `TAILNET_OPERATION_BUSY` / `TAILNET_KEY_BUSY`：同一机器已有管理 Job，或该凭据当前不可预留（已被其它 Job 预留、已消耗、或状态 `uncertain`）。按服务端文案区分：`spent` 不能靠重试恢复，必须在 Tailscale 管理端核实后导入新的 Auth key；`uncertain` 的例外是导入时声明为 `reusable` 的凭据——确认该 key 仍未过期且未被撤销后，可在机器页勾选确认再下发一次（ADR-0064），`single`/`unknown` 不受此例外覆盖。等待现有 Job 终态；不要手工清 `reservedJobId`。机器页不会把不可复用的非 `available` 凭据列为可选项，所以这条错误多来自 CLI/SDK 直接调用、未勾选确认，或列表恰好过期的瞬间。
- `TAILNET_SECRET_TIMEOUT` / `TAILNET_SECRET_DENIED`：Client 未在窗口内拿到正文或当前 socket/能力不匹配。客户端只会看到超时，原因在服务端：0.23.18 起每次拒绝都会留一行脱敏日志 `[ws] tailnet secret request rejected: job=… code=… message=…`（不含正文），按其中的 `code`/`message` 回到本表对应条目定位；典型例子是 `TAILNET_KEY_BUSY` 的「凭据已交付，不重复下发」——0.23.17 及更早版本的 `issuedAt` 残留缺陷会让凭据在交付过一次之后再也发不出去（即便 Job 当时就失败），现场同样表现为本超时，升级到修复版本后重新发起即可。检查客户端版本、注册状态与 Job 归属，重新发起；不要改走明文参数。
- `TAILNET_SECRET_EXPIRED` / `TAILNET_SECRET_MISMATCH`：正文已过期或与 `jobId`/`requestId` 不匹配，已被消费方拒绝；重新发起 Job，不复用旧响应。
- `TAILNET_KEY_UNAVAILABLE`：先看错误文案区分来源。「Tailnet 密钥服务不可用」是 Server 内部装配异常（`JobService` 没拿到 `TailnetKeyService`，0.23.11 及更早版本的 `JobModule` 未导入 `TailnetModule`），与密钥文件无关，升级到修复版本即可；「Tailnet 根密钥不可用」才是根密钥不可读或与库中密文不匹配（显式路径缺失，或受管文件损坏/错绑）。Server **不会**因该错误重建文件——先恢复配对根密钥再重启；若确无备份且库中已有凭据，只能在 Tailscale 撤销旧 key 后清空凭据记录并重新导入。
- `TAILNET_JOIN_FAILED` / `TAILNET_PROBE_TIMEOUT` / `TAILNET_CLI_FAILED`：查看安全错误码与阶段，先确认 `tailscaled` 服务、系统时间和出网；`TAILNET_CLI_FAILED` 也可能表示以非 root 账户运行时缺少免密 sudo（`sudo -n true` 失败），或服务启动后仍无法观测。不要把原始 stdout/stderr 或 key 贴进工单。
- `TAILNET_INSTALL_FAILED` / `TAILNET_INSTALL_REBOOT_REQUIRED`：安装失败或需重启；保留 Job 记录和系统日志，按固定版本材料重新评估，不降级为手工执行用户提供的二进制。
- 取消只终止后续步骤，**不会**自动卸载、退网或撤销已发生的更改。

### 远程文件 Job 结果不明

- 先区分轻量文件 Job、Browser 上传阶段、Client import 和 Client export；
- running 文件 Job 的取消/timeout 当前不会可靠中止 fs、HTTP 或分片操作，Socket 断线后操作也可能继续；
- Client 重连 status report 当前不保证包含文件 handler/transfer，`disconnected` 可能无法自动收敛；
- 若文件 Job 显示 running 但 Client 没有活动证据，检查其前一个 Job 是否刚进入 error；当前 error 分支可能已推进 scheduler 状态却没有真正发送下一条 dispatch；
- write/move/delete/import 不要盲目重试，先核对目标路径、`.vcpdeck-tmp-*`、Job、File 和 Provider 对象；
- import 当前只验证字节数，不验证 SHA-256；Alibaba export 也没有 Local 同等级的 SHA-256；
- `rootDir` 当前未绑定认证 root，处理疑似越界时先隔离 Client 并保全路径和 Job 元数据，不继续执行破坏性操作；
- Alibaba export 分片 URL 过期返回 403 时，Client 通过 `client-export-sessions/:jobId/part-urls` 续期指定分片；连续失败则导出失败并重新创建会话；
- 详细实现偏移和恢复边界见 [`design/remote-files.md`](./design/remote-files.md)。

### Terminal 无输出、长期 starting 或要求重同步

- 检查 `terminal.pty` capability、node-pty、Client 在线状态和 `/app` WebSocket 认证/代理；
- 不要只看 SQLite `active/detached/expiresAt` 判断 PTY；当前这些字段不是完整实时镜像；
- 重新 attach 获取 snapshot；慢消费者会触发 resync，但持续 resync 也可能来自 snapshot/output seq 偏移或 Server 上游 gap；
- Browser 在线但 Client 断线时，Server 当前不一定立即广播 Terminal 断线，input/snapshot 可能经超时才暴露失败；
- 长期 `starting` 可能是创建 request timeout；同时核对 Client 是否实际存在孤儿 PTY，不要直接重复创建；
- 创建后从未 attach 的 Session 当前可能没有启动 Client 30 分钟 TTL；重新 attach 后再次最后离开也可能因 Server detach 标记未复位而不重启 TTL；核对目标机 Shell 进程；
- Client 本地 expired 不会主动上报 Server，DB 可能保持非终态并在后续对账时变为 interrupted；
- Server 重启后旧 reconnect token 不保证恢复 operator，重新 attach 并确认控制权；
- Client 重启后 PTY 应标记 interrupted，不能由 Server 恢复或伪造进程；
- 关闭/过期后的进程树清理是尽力而为，检查 daemonized/脱离 PTY 的残留进程；
- 详细恢复边界见 [`design/remote-terminal.md`](./design/remote-terminal.md)。

### 远程 Agent（已退役）

Pi／DSH 专用集成已按 [ADR-0049](./adr/0049-retire-pi-dsh-integrations-and-focus-on-core-capabilities.md)
退役，不再存在“Pi 不可用”这一类故障面。历史会话数据保留在目标机器与历史表中，但不再提供
业务入口；如需备份，应在目标机器侧单独进行。

### Storage 分享与下载失效

- 公开分享地址是长期 bearer capability，丢失或泄露时不能从列表恢复 Token；泄露后立即撤销对应分享并按需创建新分享；
- `GET /api/public/storage-shares/<token>` 不需要 Cookie/Bearer；未知 Token 应为 404，撤销/底层确认失效应为 410，Provider 切换或临时故障应为 503/502 且不自动失效；
- active 分享会阻止 File 显式删除和到期清理；先调用认证的 `DELETE /api/storage/shares/:id` 撤销，再删除 File；File 删除后分享审计保留但状态为 invalid；
- 反向代理访问日志必须脱敏公开路径 Token，不记录 Provider URL、Storage key 或原始外部错误；
- 图片和普通文件都应先返回 302：Alibaba 等外部 Provider 的 Location 指向外部存储，正文不经过 Server；Local 的 Location 指向 Server 签名下载端点。图片能否内联及其 MIME、安全头由 Provider 响应决定。

- 签名或外部临时 URL 是否过期，过期时重新签发；
- `StorageBackendConfig.config` 中的 Local signSecret 是否丢失、被覆盖或轮换；
- Provider 是否已切换，旧对象是否仍在原后端；
- File 元数据和正文是否一致；
- 检查磁盘空间、权限和外部存储授权；公开分享若仅因 Provider 切换暂时不可用，不要撤销，切回原 Provider 后重试。

- `file.export` 以 `Export session failed: HTTP 401` 立即失败时，核对 Server/Client 的 `VCPDECK_PSK` 是否一致，并确认两端均已升级到包含 `client-export-sessions*` 认证的版本；不得把 PSK 写入日志或工单。

### Release 卡住或失败

- 查看 Release status/clientStates；
- 检查活跃 Job 是否阻塞 10 分钟 drain；
- 检查 Launcher `control.json`、Token、下载和解压权限；
- 核对构件 SHA-256、Node 约束和 `/api/status` 版本；
- Launcher 回退后确认数据库仍兼容旧 Server；
- Server drain 超时会令 Release 失败，但当前派发闸门不会自动解除；核对活跃 Job 后通常需要重启 Server 恢复派发；
- Launcher 仅在目标版本的 manifest、版本号和当前 artifact 业务入口均完整时跳过 prepare；仅含 Launcher payload 或其他不完整目录会先清理，再重新下载、校验和解压；
- Windows x64 与 Linux x64 zip 已完成 Server→多 Client 生产发布验收；其他平台或 archive 格式仍不得在唯一生产环境首次尝试。

### FRP 映射不可达或状态不一致

- probe FRPS 实例和 Dashboard；probe ok 不检查目标 local service 和完整代理链；
- 核对 serverAddr/port/token，确认未使用 `test-frp-token` 或 admin/admin；
- 检查 Client frpc 进程、stderr、`frpc-combined.toml` 权限和本地服务；
- 同一 Client 当前只有单个 frpc/lastFrpsInfo，不要跨多个 FrpsInstance 创建活动映射；
- 核对 remotePort/customDomain、防火墙和 DNS；不同实例的端口当前也按全局 DB 集合占用；
- `active` 表示 Client 本地 frpc 动作完成且 FRPS Dashboard 已确认 proxy 注册；它仍不证明本地服务、公网、DNS 或 TLS 可达；
- frpc 进程崩溃由 Client 侧有限自愈（立即/5s/30s 三次）覆盖，Client 重启后进程 PID 不变；重试耗尽会置 `failed` 且 mapping 回 `inactive + FRP_RECONCILE_FAILED`，需要人工检查 frpc/frps 后触发恢复（重启 Client 或删除重建）；
- Client 断线会令映射状态 inactive，但控制连接和 FRP 是独立链路，frpc 可能仍工作；Client 重连后 Server 自动 reconcile 把期望集合恢复回 active（需 FRPS Dashboard 可达且确认通过）；
- mapping 长期 `reconciling`：确认 Client 在线（在线应在下一次上报或 5s/30s 槽位内收敛）；Client 离线则等重连；Server 刚重启时遗留 reconciling 已由启动恢复归位 inactive；
- FRPS/Dashboard 不可达时重试耗尽统一表现为 `inactive + FRP_RECONCILE_FAILED`，不能仅凭该状态区分 frps 故障与凭据故障；恢复 FRPS 后重启 Client 或等待重连触发 reconcile；
- 删除后仍可达时在 FRPS Dashboard 查孤儿 proxy；Server 当前先删 DB 再清理 Client；Client 快照中的孤儿映射（Server 已删除但 FRPS 仍注册）会保留并上报，不自动导入/删除；
- 自动恢复只覆盖控制通道在线的场景；Client 的 PM2/Launcher 进程丢失或机器离线仍需按本节“Client PM2 进程丢失/无法连接”独立恢复，不依赖 FRP reconcile；
- 详细边界见 [`design/frp.md`](./design/frp.md)。

## 10. Release 与容量清理

### 9.1 固定策略和入口

Server 会在启动时、每次 Release 完成后以及每日 24 小时兜底扫描时，按固定策略清理 Release archive 正文和上传会话。策略不可配置、不能指定版本、不能强制删除：

- 最近 3 个成功 Release 始终保留；成功 Release 至少保留 30 天；
- `failed` 和不完整 `uploaded` Release 至少保留 30 天；
- 未完成直传会话在 `expiresAt` 后再宽限 24 小时；`provider_completed` 不按 pending 会话过期规则删除；
- 当前 Server、活动 Release 和最新有效安装/补更目标受保护；Release 行、SHA-256、文件名、大小和 `clientStates` 长期保留；
- Launcher 在每台机器独立保留 current、最近 2 个成功历史版本、previous 及 prepare/apply 目标，不由 Server 远程清理。

Frontend `/releases` 的“存储清理”卡片只提供固定策略 preview 和确认后的 run。等价认证 REST 接口为：

```text
GET  /api/releases/cleanup/preview
POST /api/releases/cleanup/run
```

Preview 只读，不会 claim 或删除对象；run 会重新计算候选并执行，不能使用旧预览强行删除。清理进行中再次 run 返回 `RELEASE_CLEANUP_BUSY`（HTTP 409），等待当前任务结束后重新 preview。

### 9.2 archive 状态、Provider 和恢复

Release archive 状态为：

- `available`：正文可下载，可参与编排、安装和补更；
- `deleting`：已被清理任务 claim，停止新的下载/目标选择；Server 重启后会继续处理；
- `cleaned`：正文已删除或确认不存在，只能查看审计字段，不能下载、编排或安装。

清理先以 CAS 将 archive 置为 `deleting`，再删除 Local 文件或当前 Provider 对象，最后写入 `cleaned`。删除失败恢复为 `available`，结果中的 `retryable` 和安全 issue code 用于后续重试。遗留 `deleting` 会在下一次启动/定时/手动 run 中恢复；不要直接修改数据库 JSON。无 `storage` 元数据的早期 Local 构件直接按本地磁盘清理，不因当前切换为外部 Provider 而被阻塞；外部 Provider 后端不匹配、授权失效或不可达时标记 `provider_unavailable`，不会猜测 key、切换后端删除或伪造 `cleaned`；恢复原 Provider 配置后重新 run。

上传会话清理严格先删 Provider 临时对象，再删数据库会话。Provider 删除失败时保留会话和可重试现场；已完成会话只有对应 archive 已 `cleaned` 后才删除元数据。清理结果、日志和工单不得包含 Provider key、签名 URL、Token 或外部原始响应。

Launcher 的 `apps/retention.json` 损坏时会停用本机自动删除；保留所有版本目录并人工恢复可信状态，不按目录时间或猜测顺序批量删除。Launcher 清理失败只影响空间回收，不影响已健康运行的 current 或自动回退。

### 9.3 其他容量对象

File 到期对象仍由现有每 10 分钟任务处理。Release 清理不负责：

- Job 历史；
- Terminal 审计和长期 `starting/interrupted` 会话记录；
- Launcher Node 缓存；
- 日志；
- 目标机器上的 `.vcpdeck-tmp-*` 残留；
- Storage Share 默认长期有效，需定期检查 active 分享；撤销后再删除对应 File，不能绕过 FileService 删除受保护对象。

删除前先做元数据/正文一致性检查和备份；清理目标机器临时文件前还要确认没有仍在运行但 Server 已失联的 import/write Job。

## 11. 事件响应

### 11.1 Git SSH 私钥泄漏/失陷

任一持有共享 PSK 的机器失陷、PSK 泄漏或私钥疑似泄漏，一律按**整套 Git 私钥失陷**处置：① 在 Git 服务删除该公钥；② 控制台生成新密钥并人工登记新公钥；③ 只向仍受信的机器重新分发；④ 安排维护窗口轮换 PSK；⑤ 核对 Job、TerminalAudit 与 Git 服务访问记录。**本地清理确认不能替代以上步骤**。

### 11.2 Tailnet Auth key 或设备疑似失陷

发现未知设备、疑似 key 泄漏、共享 PSK 被冒用或 Client 主机失陷时：① 在 Tailscale 管理端立即撤销相关 Auth key、移除未知设备并复核 ACL/路由；② 若共享 PSK 可能已泄漏，按维护窗口轮换并重连所有 Client；③ 在 VCPDeck 删除对应凭据记录仅作为清理，**不能替代**提供方侧撤销；④ 检查 Tailnet 管理 Job、`tailnet:secret-request/response` 审计与临时目录残留；⑤ 对曾落盘的受限临时凭据目录执行手工清理并确认权限；⑥ 复核该机上的业务访问日志与其它凭据。

发生安全或数据事件时：

1. 隔离网络或停止相关 Client/Server；
2. 保留日志、数据库和 Launcher 状态副本；
3. 撤销 Session/Credential，轮换 PSK、FRP、Storage/OAuth 凭据；
4. 检查 Job、TerminalAudit、Release 和代理日志；
5. 从可信构件恢复；
6. 验证所有 Client 版本和身份；
7. 编写事后报告和 ADR/修复计划。

不要在证据保全前执行大规模清理或覆盖式重装。
