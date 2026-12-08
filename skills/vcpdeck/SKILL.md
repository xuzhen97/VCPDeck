---
name: vcpdeck
description: Operate VCPDeck (remote machines, launcher inventory, Jobs, files/tailing, Terminal, FRP, Storage, Tailnet, Features, Tasks/Agents, MCP gateway, Release) through its CLI. Use when the user asks to use VCPDeck from an agent host: list Client machines and online/offline launcher versions, query/diagnose/cancel Jobs, run remote commands, browse/read/tail/write/transfer files, share files via public download links, inspect FRP/Storage, manage Terminal sessions, manage Tailnet or A2A Tasks/Agents, bridge/sync/audit MCP gateway profiles, or publish/update VCPDeck. Destructive operations require explicit user confirmation.
compatibility: Requires Node.js 24+, the bundled vcpdeck.cjs CLI beside this file, and network access to the VCPDeck Server. Individual capabilities may have additional requirements; Release packaging also requires the VCPDeck repository and pnpm 10.26+.
---

# VCPDeck CLI

本 Skill 是 **VCPDeck CLI 的统一能力入口**。Skill 不实现 HTTP、认证、轮询或业务状态机，而是调用同目录下的单文件 CLI `vcpdeck.cjs`（复用 `@vcpdeck/sdk` 访问 Server 控制面）。

## 入口与事实来源

先从本 `SKILL.md` 解析同目录 `vcpdeck.cjs` 的绝对路径，记为 `<vcpdeck-cli>`。执行时**必须保持宿主当前任务/项目为工作目录，不得 `cd` 到 Skill、插件或 VCPDeck 仓库目录**，否则 CLI 无法读取当前项目的 `.vcpdeck.json`：

```bash
node "<vcpdeck-cli>" --help
node "<vcpdeck-cli>" <domain>        # 查看该命令域的完整子命令与参数
```

以实际 CLI 输出与源码为命令事实来源：Server 或 SDK 已具备某项 API 不代表 CLI 已提供命令，不得猜测命令名或用 curl/脚本伪造 CLI 能力。若开发分支缺失 `vcpdeck.cjs`，可在 VCPDeck 仓库根目录运行 `pnpm --filter @vcpdeck/cli build`。

## 能力总览

| 功能域 | CLI 子命令 | 权限分级 | 核心用途 |
| --- | --- | --- | --- |
| `env` | `list` / `show` / `current` / `check` / `add` / `remove` / `use` | 本地配置 | 多环境定义（`~/.vcpdeck/cli/config.json`）与项目默认选择（`.vcpdeck.json`） |
| `clients` | `list` / `launchers` | 只读 | 列出**当前在线** Client，或盘点**含离线机器在内**的 Launcher 版本与待关注状态 |
| `self` | `self` / `bind <client>` / `unbind` | 探测/本地配置 | 识别当前工作机器对应的 VCPDeck Client，或按环境显式绑定 `selfClientId`（业务命令支持 `self`/`@local`） |
| `jobs` | `list` / `get` / `logs` / `run` / `cancel` | 查询只读；`run`/`cancel` 写操作 | 执行远程 Shell、取消 Job、查事件链与 stdout/stderr 现场 |
| `files` | `roots` / `list` / `stat` / `read` / `read-range` / `write` / `mkdir` / `delete` / `move` / `download` / `upload` / `share` | 前五项只读；其余写操作/公开暴露 | 远程目录浏览、文本/大文件分段尾查、读写、Storage 直传、公开下载链接 |
| `frp` | `instances` / `mappings` / `mapping create\|delete` | 查询只读；`create`/`delete` 写操作 | FRP 服务端与端口映射查询及生命周期管理 |
| `storage` | `status` | 只读 | 查看当前激活的存储后端类型（`local` / `alibaba`） |
| `terminal` | `new` / `shells` / `list` / `close` / `attach` | `shells`/`list` 只读；其余写操作或交互直连 | 远端 PTY 会话生命周期与本地终端直连（`Ctrl+Q` 退出） |
| `tailnet` | `keys import\|list\|delete`、`status` / `inspect` / `ensure` | `keys list`/`status`/`inspect` 只读；其余写操作 | 受管 Tailscale 密钥登记与节点入网状态检查/装配 |
| `features` | `list` / `get` / `add` / `verify` / `update` | `list`/`get` 只读；`add`/`verify`/`update` 写操作或远程验证 | 可复用机器设施目录、调用契约与可用性验证 |
| `tasks` & `agents` | `tasks send\|get\|list\|cancel\|answer\|events`、`agents list\|create` | 查询只读；`create`/`send`/`cancel`/`answer` 写操作 | A2A v1.0 Agent 登记、任务派发、交互答复与事件流查询 |
| `mcp` | `stdio` / `catalog\|search\|describe\|call` / `upstreams list\|add\|update\|delete\|sync\|tools` / `profiles list\|create\|update\|delete\|preview` / `audit` | `list`/`tools`/`preview`/`catalog`/`search`/`describe`/`audit` 只读；`add`/`update`/`delete`/`sync`/`create`/`call` 写操作 | stdio MCP 协议桥接、CLI 直调网关工具、上游接入同步与网关包裁剪管理 |
| `proxies` | `list` / `get` / `add` / `update` / `delete` / `test` / `url` / `env` | `list`/`get`/`url`/`env` 只读（`url`/`env` 含完整凭据）；`add`/`update`/`delete`/`test` 写/探测（仅 admin） | 受管 HTTP/HTTPS/SOCKS5 出站代理池管理，以及供其他程序按 slug/id 动态读取代理 URI 与环境变量 |
| `release` | `list` / `status` / `wait` / `retry` / `upload` / `signing-status` / `seed-musl-pty` | `list`/`status`/`wait`/`signing-status` 只读；`upload`/`retry`/`seed-musl-pty` 写操作 | 发版历史查询、远程签名状态与 `musl-pty` 种子上传、`universal` / 双平台发布包上传、灰度编排与单机补更重试 |
| `completions` | `bash` / `powershell` | 本地输出 | 生成 Shell 补全脚本 |

> 尚未对齐 CLI 的能力：FRP 实例写入、Storage 后端切换、Client 重命名/注解写入等，遇需求应明确告知尚未落地。

## 环境、安全与通用规则

1. **先核对环境**：解析优先级为 `--env` → `VCPDECK_ENVIRONMENT` → 最近 `.vcpdeck.json` → 全局默认。执行业务操作前先跑 `env current` 与 `env check` 核对目标 Server 与 Token 身份；配置缺失或指向不符时立即停止，不用 `--server` 绕过。
   新增环境推荐在 Frontend `/settings/tokens` 创建专用 Bearer Token 后执行：
   `node "<vcpdeck-cli>" env add <name> --server=<url> --token=<token>` 与 `env use <name> --global`。
2. **写操作确认门（强制）**：所有改变远端状态、执行命令、触发更新、登记/派发任务或公开分享的写操作，执行前**必须向用户展示目标环境、目标机器、完整操作对象/命令与预期影响并取得明确同意**。只读查询意图绝不升级为写操作；批量写操作逐项确认。
3. **敏感信息红线**：Token、密码、Cookie、PSK、签名 URL、Tailnet authKey、`frp instances` 凭据字段、命令文本与文件内容/stdout/stderr 均属敏感数据——默认脱敏或只报安全摘要，不把明文秘密写入命令行参数、日志或长期存储；原样展示大段文件/输出前需先征得用户同意。
4. **Windows / Shell 兼容性**：
   - 盘符授权根统一用正斜杠（`--root=D:/`），避免 `D:\` 末尾反斜杠转义引号；
   - Windows Git Bash/MSYS 直接运行 `vcpdeck.cjs` 时在命令前加 `MSYS_NO_PATHCONV=1`（全局 `vcpdeck` 垫片已处理）；
   - `jobs run` 的复杂远端命令应作为 `--` 后的单一参数传入（如 `-- 'sudo -n true; echo $?'`），防止多 token 重组丢失边界。
5. **输出解析与非幂等保护**：需要结构化解析时加 `--json`（stdout 仅输出纯 JSON，状态/提示走 stderr，**不要 `2>&1` 合并解析**）。只读 GET 失败可直接重试；`run/write/upload/create/send/release upload` 等非幂等写操作网络结果不明时，先查权威状态再决定下一步。

## 各功能域关键语义与注意事项

### Clients 与 Jobs
- `clients list` 仅返回**当前在线**机器，离线或未注册机器不会出现在结果中，不能因“列表无此机”推断从未注册或排查离线原因；其中 `LAUNCHER` 列展示在线节点实时上报的 Launcher 版本，`annotations` 仅为操作者声明，不代表端口可达。
- 需要盘点**包含离线机器在内**的 Launcher 版本时，使用 `clients launchers [--offline] [--attention] [--json]`：读取 `GET /api/client-installer/config`，返回 `serverLauncherVersion` 与全部已注册节点最后上报并持久化保留的 `launcherVersion` / `launcherFeatures`（`--attention` 筛选未上报或与当前 Server Launcher 不一致的节点）。
- 感知当前所在机器：运行 `node "<vcpdeck-cli>" self --json`（显式固定 `self bind <client>` / `self unbind`）；遇到多指纹或同名歧义时 fail closed，所有需要 `<client>` 的业务命令及 `--client` 均可用 `self` / `@local` 别名自动代指已识别本机。
- 诊断链路：`jobs list` → `jobs logs <jobId>`（按 `seq` 增量拉取，含 Server 与 Client 相位，但**不含命令/输出正文**；灰度期旧 Client 可能无 `spawned`）→ `jobs get <jobId>`（取完整 stdout/stderr spool）。推荐执行时加 `jobs run <client> --wait`，失败会自动带出诊断输出。
- `jobs cancel` 对运行中任务返回 `cancelling`，需再用 `jobs get` 核对终态；`--timeout`（远端超时）与 `--wait-timeout`（本地等待）单位均为秒。

### Files、传输与公开分享
- **授权根与权限**：缺省 `--root` 时唯一根自动使用、多根 fail closed。Linux（`systemd-root-equivalent`）通过特权 `--fs-helper`、Windows 通过 `SYSTEM`、iStoreOS 通过 `root` 执行文件操作（非沙箱）；`/`、系统顶层目录本身与 Client 受管目录（`/opt/vcpdeck`、`C:\ProgramData\VCPDeck`）受硬保护，禁止 `delete`/`move`（返回 `PROTECTED_PATH`）。
- **读写语义**：`read` 仅用于文本（默认上限 256 KiB，`--max-bytes` 可调）；大日志文件尾部秒开或分段读取使用 `read-range [--offset=<n>] [--length=<n>] [--from-end]`（单次上限 512 KiB；`--offset` 与 `--from-end` 互斥）；`write` 通过 `--input=<file>` 或 stdin 传入内容；`delete --recursive` 不可恢复；`move` 默认拒绝覆盖（`--overwrite` 解锁）。
- **直传与分享**：`download`/`upload`/`share` 经 Storage Provider 分片直传，默认 `--timeout=0`（不限时，大文件保持默认）；本地超时只结束 CLI 等待，远端 Job 仍会继续。`share` 不落本地盘，创建**长期有效、无需认证**的公开下载链接（确认时必须说明文件名、大小与公开风险）；中断后可用 `files share --file-id=<fileId>` 补建；若默认解析出 `localhost`/`127.0.0.1`，需用 `--base-url=<http(s)://...>` 指定可达域名。仍有 `active` 分享的文件无法删除（`FILE_HAS_ACTIVE_SHARES`）。

### FRP、Storage 与 Terminal
- **FRP**：`reconciling` 表示 Client 重连后正在自动恢复映射（正常数分钟内收敛；期间 `create`/`delete` 会返回 `409 FRP_RECONCILE_BUSY`，待收敛后再试）；`active` 不代表公网必然可达。`create`/`delete` 默认使用 30 秒 FRPS Dashboard 二次确认窗口（`--timeout=1..300`）。
- **Terminal**：`attach` 走 `/app` 双向桥接远端 PTY，**仅支持 Bearer 环境**，安全退出用 `Ctrl+Q`；`attach` 后的按键直接作用在目标机真实终端。

### Tailnet（ADR-0062）
- 仅支持官方 Tailscale；`tailnet keys import --key-stdin` 强制从受限本地文件重定向读取，拒绝 TTY 或明文参数；`keys delete` 只删本地记录，不撤销或退出远端节点。
- `tailnet status` 只读缓存摘要；`inspect` 触发只读探测；`ensure` 默认不自动安装且拒绝复用不确定复用策略的密钥，按需显式传 `--install-if-missing` 与 `--allow-uncertain-reuse`。

### Features 与 Tasks / Agents
- **Features**：在目标机实现新能力前先查 `features list --json`（跨机通用能力用 `--scope=generic`），命中直接复用。`active` 只能由成功的 `features verify` 产生，不可手写；复用前需看 `freshness`（14 天阈值：`fresh`/`stale`/`never`），`stale` 应先 `verify`；`machine` 作用域绑定特定机器，不可换机替代。
- **Agents / Tasks（A2A v1.0）**：`agents create` 仅在 Server 登记受控 placement，目标机需预先安装对应 agent 命令；`tasks send` 派发任务，支持 `tasks events` 增量查流与 `tasks answer` 回复交互式请求。

### MCP 网关（ADR-0068 / ADR-0073 / ADR-0074 / ADR-0075）
- `mcp stdio [--profile=<slug>] [--client=<name|id>] [--env=<name> | --server=<url> --token=<token>]`：把标准输入/输出的 NDJSON MCP 消息桥接到 Server `/api/mcp/<profile>`（首次 `tools/call` 时惰性解析本机并透传 `X-VCPDeck-Client-Id` 给 `self_client` 及 `self`/`@local`）；仅限配置为第三方 MCP 客户端入口，**不要由 Agent 在普通问答中直接当作命令行工具调用**（否则会阻塞等待 stdin）。
- **直调网关能力**：支持通过 `mcp catalog [--profile=<slug>]` → `mcp search <query>` → `mcp describe <tool...>` → `mcp call <tool> [--args-json=<json> | --args-file=<path> | --args-stdin]` 直接检索并调用已挂在网关内的工具（默认 `--profile=default`）；调用写操作工具仍须先取得用户确认。
- **管理上游与网关包**：
  - `mcp upstreams list|tools|add|update|delete|sync`：支持按 `id` 或 `slug` 寻址，支持 `streamable-http`、`sse` 与 Server 本机 `stdio`（仅管理员可写），并支持通过 `--proxy=<slug|id|none>` 为单个上游可选绑定受管出站代理；传入敏感认证 Header 或环境变量时**必须**用 `--secret-headers-file=<path>` / `--secret-headers-stdin` / `--secret-env-file=<path>` / `--secret-env-stdin`（从受限本地文件重定向，拒绝 TTY），禁止写入命令行参数；
  - `stdio` 快捷导入：`mcp upstreams add --from-mcp-json=<path> [--server-key=<name>] [--sync]` 可直接解析标准 `mcpServers` JSON 文件并自动加密其中的 `env`；手工配置支持 `--transport=stdio --command=<cmd> [--arg=<arg>]... [--cwd=<dir>] [--public-env=<K=V>]...`；
  - `mcp profiles list|preview|create|update|delete`：支持 `--bind=<upstream[:allow1,allow2][:deny1,deny2]>` 或 `--bindings-file=<path>` 组合与裁剪工具，写操作前需确认；
  - `mcp audit [--profile=<slug>] [--upstream=<slug>] [--status=ok|error|denied] [--page=<n>] [--page-size=<n>] [--json]`：只读分页/条件筛选调用元数据审计，展示分页汇总、上游、操作者与失败 `errorCode`。
- **纯 MCP 网关自助配置（无本地 Shell 的 Agent）**：`builtin://vcpdeck` 已提供 `list_mcp_upstreams`、`list_outbound_proxies`、`import_mcp_servers`（一键导入 `mcpServers` JSON、加密 `env`、同步目录并默认挂载至 `default`）、`upsert_mcp_upstream`（支持 `proxyId`）、`sync_mcp_upstream`、`delete_mcp_upstream`、`bind_mcp_profile`（写操作需管理员身份与用户确认）。

### 受管出站代理池（ADR-0074）
- 支持 `http`、`https`、`socks5`（统一按 `socks5h` 远端解析 DNS），在 Console `/settings/proxies` 或 CLI `proxies add|update|delete|test`（仅 admin）动态增删改测，不依赖宿主机环境变量。
- **外部程序复用代理**：其它本机工具或脚本（含 Agent 自身在受控任务中按需取用代理）可通过 `proxies url <idOrSlug>`（输出单一 URI）或 `proxies env <idOrSlug> [--shell=bash|powershell|json]` 获取包含凭据的 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`；属于敏感凭据读取，严禁把返回链接粘贴进日志或提交到仓库。

### Release 与自更新（ADR-0067 `universal` 默认布局 + ADR-0071 远程签名与资产）
1. **打包**（在 VCPDeck 仓库根目录）：`pnpm release --version=x.y.z [--env=<name>]`。默认自动凭当前 CLI Key 从 Server 远程签名并同步缺失的 `musl-pty` / 历史基线缓存（也可显式设 `VCPDECK_RELEASE_PRIVATE_KEY_PATH` / `PEM` + `--offline` 走纯本地签名）。默认产出单一通用包 `dist-release/vcpdeck-x.y.z-universal.zip`（约 19 MB）与同基线增量包 `vcpdeck-x.y.z-universal-delta-<from>.zip`（约 3 MB；`--layout=platform` 仅作应急回退）。可用 `release signing-status` 检查服务端私钥状态，或用 `release seed-musl-pty` 一次性上传本地 `musl-pty` 缓存；亦可使用 `pnpm release:ship --version=x.y.z [--env=<name>] [--scope=all|server-only]` 在预检无僵尸 Job 后一键打包上传。
2. **准备发版说明与上传前确认**：
   - 先结合本次发版范围内的提交记录（`git log`）与 `CHANGELOG.md` 归纳完整发版说明（覆盖实际改动内容，避免文档遗漏），通过 `--notes=<说明>`（或 `--notes-file=<path>`）传给 `release upload`；未显式传参时 CLI 会自动从当前目录 `CHANGELOG.md` 提取对应 `## [x.y.z]` 小节作为兜底。
   - 确认版本 `x.y.z` 未使用、已备份数据库与 Storage、目标机 Launcher 正常且无活动 Release，并向用户复述目标 Server、版本、发版说明与待传构件路径。
3. **上传与等待终态**：
   ```bash
   node "<vcpdeck-cli>" release upload \
     <repo>/dist-release/vcpdeck-x.y.z-universal.zip \
     [<repo>/dist-release/vcpdeck-x.y.z-universal-delta-*.zip ...] \
     [--scope=all|server-only] \
     --notes="<本次发版说明>" \
     --wait --timeout=1800
   ```
   - 也兼容传入传统双平台全量包（`<win-x64.zip> <linux-x64.zip>`）；禁止 `universal` 与分平台包混传。
   - 若本次发版未修改 Client 代码（纯 Frontend/Server 控制面变更），可显式传 `--scope=server-only`（ADR-0069）：Server 自更新完成后直接进入 `done`，跳过全量 Client 推送且不拉高 Client 补更目标（旧 Server 不支持时 fail closed 拒绝，不会静默降级为全量）。
   - 构件齐备后 Server 自动依次执行：`Server 自更新探活 → 并发更新在线 Client（server-only 跳过） → 周期对账/补更`。离线 Client 不阻塞 `done`，上线后按最近一次 `scope=all` 的目标自动补更。
4. **查询、失败与重试**：`release list [--page=<n>] [--page-size=<n>] [--json]` 可查看发版历史、作用域与说明摘要；`release status x.y.z [--json]` 查看逐台明细与原因。瞬时失败（重连超时/版本不符/客户端上报失败）按 `15m → 1h → 6h` 自动重试最多 3 次；永久失败（平台不支持或构件缺失）不重试。自动重试耗尽或需立即触发时，经用户确认后执行 `release retry <client>`（离线机器传 `clientId`）。自更新不含 CLI 自身，Launcher 升级另走独立流程。
5. **通过 VCPDeck Job / MCP `run_command` 远程触发自更新约定（防死锁与权限隔离）**：
   - **禁止在 `jobs run` 或 MCP `run_command` 内直接执行 `pnpm release:ship` 或 `release upload --wait`**：`ship-release` 会将当前正在执行的 `run_command` Job 自身判为运行中阻塞者并中止；即便绕过前置校验，同步 `--wait` 也会让 `ServerDrain` 等待当前 Job 收敛而发生自死锁。
   - **标准三段式远程流程**（经用户确认后执行）：① 先在构建机跑 `pnpm release --version=x.y.z`（仅构建、同步基线与远程签名，不触发停机）；② 再执行 `node "<vcpdeck-cli>" release upload ... [--scope=server-only] --notes="..."` **不加 `--wait`**，让远端 Job 在上传完成后立即退出以便 `ServerDrain` 放行；③ 由外部宿主通过 `release status x.y.z` 或 MCP `get_release_status` 轮询至终态 `done`（`updating_server` 期间 Server 会短暂重启）。
   - **Windows `SYSTEM` 服务账户边界**：Windows Client 若运行在 `NT AUTHORITY\SYSTEM`，既无法在默认 `%USERPROFILE%` 下读取交互用户的 `~/.vcpdeck/cli/config.json`，也会被内核拦截穿越普通用户创建的 `pnpm` NTFS junction（报 `untrusted mount point`）。请优先选用同账户构建环境或 Linux 构建机；若必须在 Windows `SYSTEM` 会话打包，应在 `SYSTEM` 自建临时隔离目录克隆仓库并执行 `CI=true pnpm install --frozen-lockfile`，避免污染原仓库 `node_modules`。
