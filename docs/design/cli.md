# CLI 与多环境配置设计

> 状态：Current｜维护责任：CLI/SDK 维护者｜最后核验：2026-12-02｜适用版本：`0.28.0` / 当前 `main`

本文描述当前 VCPDeck CLI 的职责、环境配置、安全边界和已落地命令。长期取舍见 [ADR-0017](../adr/0017-cli-multi-environment-configuration.md)；REST 与认证语义见 [`protocols.md`](../protocols.md) 和 [`design/identity-and-authentication.md`](./identity-and-authentication.md)。

## 1. 定位与边界

CLI 是操作员与 Skill 使用的命令入口，复用 `@vcpdeck/sdk` 访问 Server。当前已落地：

- 多环境注册、查看、选择与项目默认环境；
- `clients list/launchers` 在线 Client 列表与全量节点（含离线）Launcher 版本盘点；
- `self` / `self bind` / `self unbind` 本机 Client 识别与按环境显式绑定，并在业务命令与 `mcp stdio` 中支持 `self` / `@local` 别名；
- `jobs list/get/logs` Job 只读查询、增量日志事件链与失败现场（含 stdout/stderr spool 全文）；
- `jobs run/cancel` Job 执行与取消；
- `files roots/list/stat/read/read-range` 文件只读浏览（授权根探测、目录列表、元信息、文本读取与大文件分段/尾查）；
- `files write/mkdir/delete/move` 文件写操作（覆盖写、递归建目录、删除、移动，确认门由调用方负责）；
- `files download/upload` 文件传输（Storage Provider 直传链路，Server 只签名；download 校验 sha256）；
- `files share` 导出目标机文件到 Storage 并生成公开下载链接（长期有效、无需认证；数十 GB 级导出默认不限时）；
- `frp instances/mappings` FRP 状态查询与 `frp mapping create/delete` 完整映射写操作；
- `storage status` 存储后端状态只读查询；
- `terminal new/shells/list/close/attach` Terminal 生命周期管理与本地 PTY 直连；
- `mcp stdio/catalog/search/describe/call/upstreams/profiles/audit` MCP 网关 `stdio` 桥接、懒加载工具检索/调用、上游与网关包全生命周期管理及分页/筛选审计查询；
- `release list/upload/status/wait/retry/signing-status/seed-musl-pty` 发版列表查询、`universal`/双平台（含 `--scope=server-only`）上传、权威状态查询、Server/Client 终态等待、人工强制重试单台客户端补更，以及远程签名状态检查与 `musl-pty` 种子上传（ADR-0071）。

CLI 不直接控制目标机器，不持有 Server 业务状态机，也不在 Skill 中复制 HTTP。SDK 不读取 HOME、当前目录或 CLI 配置，只接受解析后的 `baseUrl` 和认证。

## 2. 配置模型

### 2.1 用户级注册表

固定路径：

```text
~/.vcpdeck/cli/config.json
```

结构版本为 `1`。示例：

```json
{
  "version": 1,
  "defaultEnvironment": "dev",
  "environments": {
    "dev": {
      "server": "http://127.0.0.1:3001",
      "auth": {
        "type": "bearer",
        "token": "vcp_token_dev_xxxxxx"
      }
    },
    "prod": {
      "server": "https://deck.example.com",
      "auth": {
        "type": "bearer",
        "token": "vcp_token_prod_xxxxxx"
      }
    }
  }
}
```

每个环境可选持久化 `"selfClientId": "<clientId>"`（通过 `vcpdeck self bind <client>` 维护，属于本机 `~/.vcpdeck/cli/config.json` 范围，严禁写入可提交 Git 的 `.vcpdeck.json`）。Bearer Token 直接存储在用户级配置中（见 [ADR-0052](../adr/0052-cli-direct-bearer-token-storage.md)）。非 Windows 下 CLI 将目录和文件权限收紧为 `0700` / `0600`，写入使用同目录临时文件加 rename。控制台和摘要输出对 Token 进行脱敏处理。

### 2.2 项目级选择器

固定文件名：

```text
.vcpdeck.json
```

唯一有效结构：

```json
{
  "version": 1,
  "environment": "dev"
}
```

项目文件是否提交 Git 由目标仓库自行决定；CLI 对已提交和未提交文件处理相同。它只能选择用户级已注册环境，不能定义 Server、认证或凭据变量。不同操作者需要在本机注册同名环境。

## 3. 环境选择与查找

业务命令按以下顺序选择环境：

1. `--env=<name>` 或 `--environment=<name>`；
2. `VCPDECK_ENVIRONMENT`；
3. 从 cwd 向上找到的最近 `.vcpdeck.json`；
4. 用户级 `defaultEnvironment`；
5. 都不存在时失败。

在 Git 仓库内查找最多到仓库根，不继承仓库外选择器。`env use --local` 优先更新最近已有选择器，否则写到 Git 根；非 Git 目录写到当前目录。

项目配置损坏、字段未知、版本不支持或引用不存在环境时立即失败，不回退到全局默认。`env current` 不要求凭据变量已经设置，只输出安全摘要；真正业务命令缺少凭据时失败。

## 4. 环境命令

推荐在 Frontend `/settings/tokens` 为 CLI 创建独立 Token，直接注册命名环境：

```text
vcpdeck env list
vcpdeck env show <name>
vcpdeck env current [--env=<name>]
vcpdeck env check [--env=<name>]
vcpdeck env add <name> --server=<url> --token=<token>
vcpdeck env add <name> --server=<url> --auth=password --username=<name> --password-env=<VAR>  # 兼容
vcpdeck env remove <name>
vcpdeck env use <name> --global|--local
```

提供 `--token` 时默认推断为 Bearer；显式 `--auth=bearer` 保持兼容。Token 是服务端 Credential，与 Identity 关联，CLI 与 SDK 可共用；个人资料修改用户名不会改变现有 Token 所代表的身份。Token 直接保存在用户级配置中，输出时默认脱敏展示。

行为：

- `list`：列出环境安全摘要，`*` 标记全局默认；
- `show`：显示单个环境的 Server、认证引用和默认状态；
- `current`：按完整优先级输出最终环境、Server、来源和凭据变量名，不访问 Server；
- `check`：按相同优先级解析凭据，通过 SDK 调用 `/api/auth/me`，显示 Token/兼容密码对应的真实用户名、显示名和 admin 状态；
- `add`：严格校验并新增环境，不覆盖同名环境；`--token-env` 是新环境推荐入口；
- `remove`：删除环境；若它是全局默认，同时清除默认；不遍历项目文件；
- `use --global`：设置用户级默认；
- `use --local`：写入项目选择器。

Server 必须是 HTTP/HTTPS origin，不允许内嵌用户名密码、query、fragment 或业务路径。环境名最长 64，只允许字母、数字、点、下划线和连字符，且以字母或数字开头。

## 5. Release 命令

推荐使用当前环境并等待完整终态：

```bash
vcpdeck release upload \
  vcpdeck-x.y.z-universal.zip \
  --notes="本次发版说明" \
  --wait --timeout=1800
```

支持 `--notes=<text>` 与 `--notes-file=<path>` 传入发版说明；均未传入时 CLI 自动尝试从当前目录 `CHANGELOG.md` 提取对应 `## [x.y.z]` 小节（缺失则留空不阻塞上传）。

已有发布与发版历史可独立查询或等待；临时环境覆盖继续使用 `--env=prod`：

```bash
vcpdeck release list [--page=<n>] [--page-size=<n>] [--env=prod] [--json]
vcpdeck release status x.y.z --env=prod [--json]
vcpdeck release wait x.y.z --env=prod --timeout=1800
vcpdeck release signing-status [--env=prod] [--json]
vcpdeck release seed-musl-pty [<dir>] [--env=prod] [--json]
vcpdeck release retry <client> --env=prod          # 省略 --version 时用当前补更目标
vcpdeck release retry <client> --version=x.y.z --json
```

`upload` 默认推荐 `universal` 包（`--scope=all|server-only`，纯服务端/前端发版可通过 `--scope=server-only` 跳过全量 Client 推送且不抬高补更目标；旧 Server 不支持时 fail closed 拒绝）。

`release retry` 是写操作：忽略退避与次数上限，但仍拒绝永久失败（`RELEASE_RETRY_NOT_ALLOWED`），执行前必须展示目标环境与机器并取得确认。机器名解析依赖在线列表，因此离线机器只能按 clientId 重试。

保留的直连兼容模式：

```bash
vcpdeck release upload ... \
  --server=https://deck.example.com \
  --username=admin
```

直连密码优先来自 `VCPDECK_ADMIN_PASSWORD`；`--password` 仍兼容但会暴露在 Shell history/进程参数中，不推荐。`--server` 不能与 `--env` 同时使用，命名环境模式也不能混入 `--username` / `--password`。

Bearer 环境直接通过 SDK Authorization 上传，是命名环境的推荐认证；Password 环境先通过 SDK 登录取得进程内 Cookie，仅为已有配置兼容。CLI 上传前显示最终环境安全摘要，并校验两个 archive 版本一致、平台互补、计算声明 SHA-256。

每个平台先向 Server 协商上传模式：Alibaba 返回持久化会话与短期分片 URL，CLI 从本地范围读取并逐片直接 PUT Provider，403 时只经 Server 刷新该分片 URL；全部发送后再次核对实际发送字节 SHA，再通知 Server 完成登记。URL 不输出、不落盘；相同已登记构件跳过，相同未完成会话刷新后继续。Local 返回 `mode=server` 并使用 legacy raw stream；旧 Server 会话端点 404 时也回退 legacy raw，仅用于引导升级。

`status` 输出 Server、Release 和 Client 状态汇总；`wait`/`upload --wait` 仅重试安全 GET，容忍 Server 重启短暂断线，并要求 Server 版本匹配、Release `done`、所有已记录 Client 均 `done`；Release/Client 失败或超时均非零退出。离线 Client 不属于本次在线明细，后续注册补更；Client 阶段期间上线的旧版本 Client 也会在阶段末尾补偿扫描处理。

## 6. Clients 命令

当前只读：

```text
vcpdeck clients list [--env=<name>] [--json]
vcpdeck clients launchers [--offline] [--attention] [--env=<name>] [--json]
```

`list` 通过 SDK 请求 `/api/clients`，输出**当前在线**Client 的安全摘要（名称、hostname、OS、在线状态、CPU/内存使用率、版本与 `LAUNCHER` 版本）。Server 侧该端点走 `listOnline()`，离线机器不在响应里，因此 `online` 恒为 `true`。在线状态与心跳由 Server 维护，CLI 不做本地推断，输出是查询时刻快照。

`launchers` 通过 `GET /api/client-installer/config` 输出包含**离线机器在内**的全量节点持久化 `launcherVersion` 与 `launcherFeatures` 盘点，以及当前 `serverLauncherVersion`；支持 `--offline` 仅看离线节点、`--attention` 筛选未上报或与 Server Launcher 版本不一致的节点、`--json` 输出 `{ serverVersion, serverLauncherVersion, launchers }`。

默认输出人类可读表格（按名称稳定排序）并附总数/在线/离线汇总与当前补更目标；落后于补更目标的机器标为 `yes`，无可用目标时标为不可判定（`—`）而不是误报落后。`--json` 跳过环境摘要，stdout 为纯 JSON `ClientInfo[]`，供 Agent 和脚本解析。空列表指当前无在线 Client，输出明确提示而非报错。逐台更新结果与失败原因用 `release status` 的逐台明细核对，或看 Frontend 发版审计页的客户端更新明细。

`--json` 返回的 `ClientInfo` 现在包含可选 `annotations`（操作者声明的公网地址与备注）；人类表格新增 `network` 列，显示 `未补充`、`未声明`、`无公网` 或地址/域名摘要。注解是操作者声明，可能过期，**不能**当作端口可达、授权或连通性保证；它也不会覆盖 Client 上报的 hostname/OS/capability。离线机器的注解仍持久化，但当前 `clients list` 只返回在线机器，因此 CLI 看不到离线记录。

本命令只支持命名环境（含 `--env` 临时覆盖），不提供 Release 那样的 `--server` 直连兼容模式。GET 幂等且无副作用，失败可直接重试。Server 端 `PATCH /api/clients/:id/name` 重命名尚未暴露为 CLI 命令。

### 6.1 本机感知与 `self` 命令（ADR-0078）

```text
vcpdeck self [--env=<name>] [--json]
vcpdeck self bind <client> [--env=<name>] [--json]
vcpdeck self unbind [--env=<name>] [--json]
```

当操作员在同一台或跨多台受控主机运行 CLI、`vcpdeck mcp stdio` 或内置网关工具时，系统按 [ADR-0078](../adr/0078-local-client-awareness.md) 的严格优先级解析「当前所在 Client」：

1. 显式覆盖：`--client` 或 `VCPDECK_SELF_CLIENT`（与其它 CLI/Agent 指令透传一致）；
2. 环境显式绑定：`~/.vcpdeck/cli/config.json` 中当前环境的 `selfClientId`；
3. 本机零密钥只读指针：系统级 `public-client.json`（Windows `C:\ProgramData\VCPDeck\public-client.json`、Linux `/etc/vcpdeck/public-client.json`，由安装/卸载脚本与 Client 维护，且校验 `serverOrigin` 兼容当前环境）→ 用户级 `~/.vcpdeck/public-client.json`；
4. 传统 Client 数据指针：`client-id` 文件（同样校验 `serverOrigin`）；
5. OS 确定性指纹匹配：计算 `sha256("vcpdeck-machine-v1:" + rawOsMachineId)` 匹配在线清单唯一记录；
6. 唯一主机名精确匹配：`hostname` 唯一命中。

当本地环境指针与多个线上记录冲突或无唯一命中时 **fail closed**（返回 `status: "ambiguous"` 或 `unresolved`，绝不猜测或跨环境混淆）。在所有接受 `<client>` 的业务命令及 `--client=` 参数中，可用 `self` / `@local` 别名自动代指当前已识别本机；`vcpdeck mcp stdio [--client=<name|id>]` 在首次 `tools/call` 时惰性解析本机并通过 `X-VCPDeck-Client-Id` 请求头透传给 Server MCP 网关（不阻塞 `initialize`/`tools/list` 握手）。

## 7. Jobs 命令

```text
vcpdeck jobs list [--client=<name|id>] [--status=<status>] [--page=<n>] [--env=<name>] [--json]
vcpdeck jobs get <jobId> [--env=<name>] [--json]
vcpdeck jobs run <client> [--cwd=<dir>] [--timeout=<seconds>] [--wait] [--wait-timeout=<seconds>] [--env=<name>] [--json] -- <command...>
vcpdeck jobs cancel <jobId> [--env=<name>] [--json]
```

`list` 请求 `/api/jobs` 返回分页摘要；`--client` 接受机器名称或 ID，CLI 先查机器列表解析为 `clientId`；`--status` 校验合法值（JobStatus 全集加 `active` 聚合）。人类可读表格进行中优先，其余按创建时间倒序。

`get` 输出单条详情：错误码/消息、`result`（如 exec 的 `exitCode`）、时间线与操作者，并附输出 spool 全文（无则显示“无落盘输出”）。stdout/stderr 由 Server 在 Client 实时上报时旁路落盘到 `data/job-outputs/<jobId>.log`（锚定 `VCPDECK_APP_DIR`），完整保留不封顶、无自动清理；只在详情路径读取，不进入列表。输出正文视为敏感数据，仅在显式查询时返回。

`run` 创建 exec Job（写操作）：`--` 后的命令 token 以空格连接为 command 模式 payload 交由目标机 shell 执行（Windows 下 Client 自动 chcp 65001）；复杂命令应作为 `--` 后的单一参数传入，只有多个 token 中存在空白 token、原参数边界确实会丢失时 CLI 才警告。`--timeout` 是远端进程时限，CLI 接受秒并转换为 Job 顶层毫秒值；Client executor 自主管理计时、进程树清理和 `EXEC_TIMEOUT`/`EXEC_SIGNALLED` 终态。`--wait-timeout` 是 CLI 本地等待终态时限，默认 1800 秒。目标机必须在线。`--wait` 仅重试安全 GET 并容忍 Server 重启短暂不可达；失败终态非零退出并自动带出错误摘要与输出全文。`--json` 时 stdout 只包含最终 JSON，状态、警告和暂时网络错误写入 stderr。`cancel` 提交取消：pending 立即 `cancelled`，running 返回 `cancelling`，终态用 `get` 核对。`run` 非幂等，网络结果不明时先查询权威状态。script 模式与其他 Job 类型（file.*/frp 等）未暴露。

## 8. Files 命令

```text
vcpdeck files roots <client> [--env=<name>] [--json]
vcpdeck files list <client> <path> [--root=<dir>] [--env=<name>] [--json]
vcpdeck files stat <client> <path> [--root=<dir>] [--env=<name>] [--json]
vcpdeck files read <client> <path> [--root=<dir>] [--max-bytes=<n>] [--env=<name>] [--json]
vcpdeck files read-range <client> <path> [--root=<dir>] [--offset=<n>] [--length=<n>] [--from-end] [--env=<name>] [--json]
vcpdeck files write <client> <path> [--root=<dir>] [--input=<file>] [--env=<name>] [--json]  # 覆盖写；缺省 --input 时读 stdin
vcpdeck files mkdir <client> <path> [--root=<dir>] [--env=<name>] [--json]  # 递归创建
vcpdeck files delete <client> <path> [--root=<dir>] [--recursive] [--env=<name>] [--json]  # 不可恢复
vcpdeck files move <client> <source> <destination> [--root=<dir>] [--overwrite] [--env=<name>] [--json]
vcpdeck files download <client> <remotePath> <localPath> [--root=<dir>] [--timeout=<seconds>] [--env=<name>] [--json]
vcpdeck files upload <client> <localPath> <remotePath> [--root=<dir>] [--overwrite] [--timeout=<seconds>] [--env=<name>] [--json]
vcpdeck files share <client> <path> [--root=<dir>] [--base-url=<url>] [--timeout=<seconds>] [--env=<name>] [--json]
vcpdeck files share --file-id=<fileId> [--base-url=<url>] [--env=<name>] [--json]  # 为已导出的文件补建链接
```

文件操作通过创建 `file.*` Job 并等待终态实现。`rootDir` 是授权根：显式 `--root` 优先；缺省时经 `file.roots` 探测——唯一根直接使用，多根 fail closed 要求显式指定。`list` 目录优先按名称排序并附汇总；`read` 默认上限 256KB（`--max-bytes` 可调）；`read-range` 支持大文件分段或 `--from-end` 尾查（单次上限 512 KiB，`--offset` 与 `--from-end` 互斥）；失败非零退出并带稳定错误码（`PATH_NOT_FOUND`/`PATH_CONFLICT` 等）。文件内容属敏感正文，仅在显式查询时返回。

写操作语义（由 Client 权威定义）：`write` 原子覆盖写（tmp+rename），内容来自 `--input` 或 stdin，不进命令行参数；`mkdir` 递归创建；`delete` 非递归遇非空目录报 `PATH_CONFLICT`，`--recursive` 解锁；`move` 目标存在默认拒绝，`--overwrite` 解锁。所有写操作执行前输出目标摘要（机器、授权根、路径、影响）；确认门由调用方负责，删除不可恢复且 `--recursive` 删除整个目录树必须单独强调。写操作非幂等，网络结果不明时先用只读命令核对权威状态。

已知非能力：无（本节能力已对齐 Server 文件域；Terminal 等其他域见对应章节）。传输链路：`download` 导出后经 Server 签发的短期下载令牌从 Storage 拉取并校验 sha256；`upload` 经 upload-sessions 协商后分片直传 Provider（403 仅刷新该分片 URL），完成后由 Client 从存储拉取导入。字节流不经过 Server——阿里云为 Provider 预签名 URL 直传，Local 后端经 Server 中转是无外部存储时的固有行为；签名 URL 不输出、不落盘、不进日志。传输非幂等，网络结果不明时先用只读命令核对两侧状态。`download`/`upload` 的 `--timeout` 缺省 `0` 表示不限时，只限制本地等待时长：Job 在 Server 侧照常跑完，本地超时退出不等于远端失败。等待期间每 15 秒或进度百分比变化打印一行进度。

`share` 复用同一条导出链路但不写本地磁盘：终态后经 `POST /api/storage/shares` 创建公开分享，输出按 `--base-url`（缺省取环境 `server`，须是绝对 http(s) 地址）拼出的链接与分享 ID。链接无需认证、除撤销外不到期，等于把文件内容暴露给任何拿到链接的人，属安全敏感操作，调用前必须取得用户确认。`--timeout` 与 `download`/`upload` 同语义（缺省 `0` 不限时），用于数十 GB 级导出；`--file-id` 可为已导出文件补建链接，是导出中断后的恢复路径。链接基地址是回环地址时命令会提示其不可外部访问。Local 后端下文件占用 Server 磁盘、下载流量也经 Server；Alibaba 后端由下载方直连 Provider。

## 9. 远程 Agent（已退役）

`vcpdeck pi ...` 命令与 Server Pi 命名空间已按
[ADR-0049](../adr/0049-retire-pi-dsh-integrations-and-focus-on-core-capabilities.md) 退役；
CLI 只保留基础能力命令。

## 10. Terminal 命令

```text
vcpdeck terminal new <client> [--shell=<id>] [--cols=<n>] [--rows=<n>] [--env=<name>] [--json]
vcpdeck terminal shells <client> [--env=<name>] [--json]
vcpdeck terminal list <client> [--status=<status>] [--env=<name>] [--json]
vcpdeck terminal close <client> <sessionId> [--env=<name>] [--json]
vcpdeck terminal attach <client> <sessionId> [--env=<name>]
```

终端全生命周期：`new` 创建会话（缺省选 isDefault shell，返回 sessionId 供 attach；写操作需确认门）；`shells` 探测目标机可用 Shell（pwsh/cmd/bash 等）；`list` 列出会话（sessionId/shell/status/创建者等，`--status` 为首页内本地过滤——SDK 列表为分页 API，无服务端 status 参数）；`close` 关闭会话（写操作需确认门，先取详情展示目标摘要再删除）。

重连操作权：operator 断开后 Server 保留 30 秒保护期，期间须携带 reconnectToken 重连才能恢复可输入模式，否则降级 viewer 只读。CLI 将令牌持久化在配置目录 `terminal-reconnect.json` 并于 attach 时自动回传，跨进程退出重进仍能恢复操作权；会话结束（远端 EXIT）后自动清除对应条目。

**边界**：交互式 PTY 的 TUI 直连由 `attach` 提供（/app 数据面，Bearer 握手认证，Ctrl+Q 退出，见 ADR-0020）；Frontend 浏览器终端仍走同数据面。已知非能力：CLI 不做会话审计查询。

## 11. FRP 与 Storage 命令

```text
vcpdeck frp instances [--page=<n>] [--env=<name>] [--json]
vcpdeck frp mappings [--client=<name|id>] [--page=<n>] [--env=<name>] [--json]
vcpdeck frp mapping create <client> --local-port=<port> [--type=tcp|http|https] [--local-ip=<host>] [--remote-port=<port>] [--domain=<domain>] [--name=<name>] [--instance=<id>] [--timeout=<seconds>] [--env=<name>] [--json]
vcpdeck frp mapping delete <mappingId> [--timeout=<seconds>] [--env=<name>] [--json]
vcpdeck storage status [--env=<name>] [--json]
```

只读查询：FRP 服务实例与映射状态（mappings 支持 `--client` 名称/ID 过滤）、当前激活的存储后端。分页遵循 PaginatedResult 惯例。

写操作：create 支持 TCP/HTTP/HTTPS，name 可省略；HTTP/HTTPS 要求 domain，TCP 可选 remotePort。create/delete 默认使用 30 秒 Dashboard 确认窗口，可用 `--timeout=1..300` 覆盖。CLI 只在 Client frpc 动作完成且 FRPS Dashboard 确认 proxy 出现/消失后零退出；不验证本地服务或公网可达。创建确认失败由 Server 自动回滚；回滚/删除失败保留 error 记录供查询和重试。当前若 Client 派发后完全不回报，Server 尚无 FRP Job 后台超时监控，CLI 会继续等待直到进程被用户中止；此时先用 mappings/jobs 核对，不盲目重试 create。

**确认门**：create 会把目标服务暴露到 FRPS，delete 会停止映射；调用方执行前必须展示环境/Server、Client、类型、本地端点、公网端口或域名、目标实例/名称（若指定）并取得明确确认。delete 还需展示 mappingId/name 与当前公网端点。

**安全红线**：实例信息含 authToken/dashboard 密码，CLI 输出仅做安全投影（名称/服务器/Dashboard 地址/是否默认），凭据绝不进入 stdout/stderr/日志。已知非能力仅剩实例创建/探活/设默认和 Storage 后端切换等写操作。

## 12. 安全与故障边界

- 用户级配置、项目配置和所有 CLI 参数都视为不可信输入并严格解析；
- 项目选择器不能改变 Server 或凭据引用，降低不可信仓库诱导泄密风险；
- 项目仍可选择本机已注册生产环境，因此副作用命令必须展示最终 Server 并取得确认；
- 输出不得包含密码、Token、Cookie、PSK、签名 URL 或原始敏感响应；
- 非幂等 POST 网络结果不明时先查询 Server 权威状态；Release 直传可按持久化会话恢复同 SHA/大小构件，但不同构件绝不覆盖；
- `env current` 的成功只表示配置可解析，不表示 Server 可达或凭据有效；`env check` 才验证 Server、凭据和实际身份；
- 环境删除不会修复项目引用，被删除环境的项目后续明确失败。

## 13. Skill 安装与当前项目 cwd

正式版本通过用户级 Git package 安装（供 Pi Agent 使用）：

```bash
pi install git:github.com/xuzhen97/VCPDeck@v0.12.0
```

Pi 克隆整个仓库，从 `skills/vcpdeck/SKILL.md` 发现 Skill；同目录 `vcpdeck.cjs` 是随 Tag 提交的 CLI 单文件构件。所有项目共享这一份安装。升级到新 Tag 时再次执行 `pi install ...@vX.Y.Z`，固定 Tag 不会由 `pi update --extensions` 自动推进。

同一份 `skills/vcpdeck/SKILL.md` 也由 DeepSeek Harness（DSH）消费：仓库根包声明 DSH bundle（`dsh/index.mjs` + `dsh/cordis.patch.yml`），插件只向宿主技能注册表注册 `vcpdeck` 技能，不复制 CLI、SDK 或业务逻辑，也不向用户技能目录同步文件。DSH 的技能正文与 CLI 绝对路径由插件在实际安装实例内计算，因此以「同仓库、同固定版本 Tag」分发；包含该入口的版本发布前，Pi 仍是唯一可用的宿主入口。该入口只提供调用能力，不在 VCPDeck 内托管 Agent 运行时（见 [ADR-0050](../adr/0050-dsh-skill-cli-consumption.md)）。

Skill 调用 CLI 时必须保留**宿主当前任务/项目**为 cwd，不得切换到 Skill 目录、插件目录或 VCPDeck 安装仓库。这样 `D:/a` 与 `D:/b` 可以分别命中各自最近的 `.vcpdeck.json`；用户级 `~/.vcpdeck/cli/config.json`、项目选择器和各宿主的安装方式互不覆盖。命令执行环境需提供 Node.js 24+，并让 CLI 引用的凭据环境变量对该执行进程可见。

`skills/vcpdeck/SKILL.md` 通过 CLI `env current` 取得环境权威摘要，不直接读取 JSON。后续每个 CLI 业务命令都复用同一环境解析结果，并在 Skill 中新增对应功能章节。Server/SDK 已有 API 不等于 CLI 命令已落地。

## 14. SDK/Shared Git 安装

SDK 不读取 CLI 的 HOME/cwd 配置，只接受调用方提供的 `baseUrl` 与认证。Node.js 24+、pnpm 10.26+ 的目标项目可从同一个稳定 Tag 直接安装 SDK 与 Shared：

```bash
pnpm \
  --allow-build="@vcpdeck/sdk" \
  --allow-build="@vcpdeck/shared" \
  add \
  "github:xuzhen97/VCPDeck#v0.12.0&path:/packages/sdk" \
  "github:xuzhen97/VCPDeck#v0.12.0&path:/packages/shared"
```

两个包必须锁定相同 Tag；pnpm 会把 Git commit 和构建许可记录到目标项目。Git 获取阶段运行包的 `prepare` 构建 `dist`，VCPDeck 仓库不提交 SDK/Shared `dist`。目标项目可分别导入 `@vcpdeck/sdk` 与 `@vcpdeck/shared`，再自行用 esbuild 等工具打成只依赖 Node.js 的 `.mjs`。

## 15. 测试与验收

当前单元/集成测试覆盖：

- 严格配置 parser 与未知字段/明文秘密拒绝；
- flag、环境变量、项目、全局默认优先级；
- 最近父目录、Git 根和 `--local` 写入位置；
- 项目损坏/未知环境 fail closed；
- 缺失凭据和直连冲突；
- 配置原子写入及 POSIX `0600`；
- `env add/list/show/current/check/use/remove`；
- `env check` 使用 Bearer 调用真实本地 HTTP Server 并显示 Token 身份，且不输出 Token；
- 命名 Bearer 环境通过真实本地 HTTP Server 上传两个平台构件；
- `release status/wait` 覆盖 Server 重启暂时不可达、成功终态、Release failed、Client failed 和超时；
- `release retry` 覆盖机器名解析为 clientId、省略版本时取补更目标、无目标时明确失败，以及永久失败被拒时透出稳定错误码；
- `release status` 逐台明细覆盖机器名解析、失败类别与尝试次数展示；`clients list` 覆盖落后标记的 yes/no 与「无补更目标时不可判定」；
- `clients list` 覆盖未知子命令/选项拒绝、别名冲突、Bearer 环境请求 `/api/clients` 且不泄露 Token、人类可读表格排序与汇总、`--json` 纯 JSON 输出和空列表提示；
- Server 端 output spool 覆盖流式追加、未知 Job 忽略、spool 读取 null 语义和 `jobs/:id/output` 端点；
- `jobs list/get` 覆盖用法/非法参数拒绝、名称解析为 clientId、分页表格排序、失败现场展示（错误摘要 + 输出全文）、`--json` 输出和未匹配机器报错；
- `jobs run/cancel` 覆盖 `--` 分隔符解析、payload 形状（command 模式/cwd/timeout）、创建摘要、`--wait` 成功与失败（失败自动带出现场）、取消状态展示和 `--json` 输出；
- `files roots/list/stat/read` 覆盖四子命令、授权根探测与多根 fail closed、稳定错误码转译、排序汇总和 `--json` 输出；
- `files write/mkdir/delete/move` 覆盖 payload 形状（content 来自 --input/递归/覆盖语义）、成功摘要、失败错误码转译和用法校验；
- `files download/upload` 覆盖导出+签名 URL 拉取+sha256 校验、sha 不一致删除半成品、分片直传与导入终态等待；
- `files share` 覆盖导出后建分享、`--base-url` 覆盖链接基地址、`--file-id` 补建链接（不创建 Job）、`--json` 单一对象输出和 `--timeout`/混用参数/非绝对基地址拒绝。
- `pi models/sessions/new/run/abort` 覆盖 cwdRef 推导、多根 fail closed、运行循环（prompt→轮询→回复提取）、既有会话 open 复用、扩展输入报错和中止；
- `frp/storage` 覆盖实例/映射表格与过滤、凭据字段脱敏、TCP/HTTP/HTTPS create、完整 Job 等待、delete、timeout、JSON 和后端状态输出；
- `terminal shells/list/close` 覆盖 shell 探测、会话列表 `--status` 本地过滤和关闭流程（先取详情再删除）；
- `completions bash/powershell` 覆盖命令树与环境名嵌入、配置缺失降级、未知类型拒绝和用法输出；
- `event emit/list/get/sub/deliveries/pull/ack/nack/replay`（[ADR-0080](../adr/0080-domain-event-bus.md)、[ADR-0082](../adr/0082-event-bus-notification-consumer.md)）覆盖领域事件发布、订阅规则 CRUD/启停、Pull 队列拉取、ACK/NACK 与死信重放，复用意图一致的 CLI Key / Bearer 环境鉴权与 `--json` 输出。其中 `vcpdeck event sub create --target notification` 支持 `--channel`、`--level`、`--title-template`、`--body-template`、`--maps`（内联 JSON 或 `@path` 文件）、`--tags`、`--click-url-template`、`--markdown`、`--skip-if-empty-body`；`vcpdeck event sub preview [--event-id <id> | --sample-event <json>]` 支持本地试跑匹配与模板渲染预览。

补更相关命令的可见性与人工兜底：

- `release status <version>` 在既有汇总后追加**逐台明细**（机器名、状态、失败类别、尝试次数、失败原因），使掉队机器可被发现；机器名解析失败时回退为 clientId。
- `clients list` 增加补更目标与是否落后的标记。目标版本由 CLI 通过既有 Release 列表接口取 Shared 的 `selectLatestCatchUpTarget` 判定，**不复制规则、不新增查询接口**；无可用目标时标记为不可判定而不是误报落后。`--json` 输出仍为纯 `ClientInfo[]`，不注入额外字段。
- `release retry <client> [--version=<version>]` 人工强制重试补更，省略版本时使用当前补更目标；服务端拒绝永久失败时返回稳定错误码 `RELEASE_RETRY_NOT_ALLOWED`。属写操作：执行前应展示目标环境与机器并取得确认。补更重试语义见 [`release-and-update.md`](./release-and-update.md) §7.2 与 [ADR-0051](../adr/0051-release-client-catch-up-retry.md)。

DSH 技能注册入口的隔离测试位于 `dsh/index.test.mjs`，由根命令 `pnpm test:dsh` 运行；它不在 `pnpm -r test` 覆盖范围内（根包不是工作区成员），需在改动该入口或包分发声明时单独执行。包结构另有 `npm pack --dry-run` 与隔离 `pnpm add` 验证；真实 DSH profile 的加载验收按 [ADR-0050](../adr/0050-dsh-skill-cli-consumption.md) 单独授权执行。

当前已知非能力：系统凭据存储、共享环境目录、交互式密码输入、Job 输出自动清理、exec script 模式，以及 FRP 实例写操作、Storage 后端切换、Client rename。

## 16. 全局安装与 Shell 补全

```bash
pnpm vcpdeck:link                              # 默认指向仓库构建产物 packages/cli/dist/index.js
node scripts/dev/link-cli.cjs --target=<file>     # 改指其他入口（如 Skill 内 vcpdeck.cjs 单文件包）
```

向 Node 可执行文件所在目录写入两个垫片：`vcpdeck.cmd`（CMD/PowerShell）与无扩展名 `vcpdeck`（Git Bash/MSYS）；不经 npm/pnpm link，不触碰 pnpm store，入口文件更新即时生效。Git Bash/MSYS 垫片在启动 Windows `node.exe` 前设置 `MSYS2_ARG_CONV_EXCL='*'` 和 `MSYS_NO_PATHCONV=1`，防止 `/root/...` 等远端 POSIX 路径被宿主转换。直接执行 `node <vcpdeck.cjs>` 不经过该垫片，调用方仍需显式设置 `MSYS_NO_PATHCONV=1`。卸载即删除两个垫片。

环境切换用既有命令：`vcpdeck env use <name> --global|--local`，`vcpdeck env current` 核对。

Tab 补全：`vcpdeck completions bash` 输出追加到 `~/.bashrc` 后 source（或开新终端）；`vcpdeck completions powershell` 追加到 `$PROFILE`。补全覆盖顶层命令、各域子命令、常用 flag 与生成时嵌入的已配置环境名（`--env=` 候选，零网络请求）；环境增删后需重新生成。

其它机器远程一键安装（目标机器只需 Node 18+ 与外网）。**Linux / Git Bash**（单命令，含三次重试与正确退出码）：

```bash
node -e 'const u="https://raw.githubusercontent.com/xuzhen97/VCPDeck/main/scripts/install-cli.cjs";const g=()=>fetch(u).then(r=>{if(!r.ok)throw new Error("HTTP "+r.status);return r.text()});(async()=>{let t;for(let i=0;i<3;i++){try{t=await g();break}catch(e){if(i===2)throw e;await new Promise(r=>setTimeout(r,1500))}}eval(t)})().catch(e=>{console.error("安装失败:",String(e));process.exit(1)})' -- --tag=v0.8.17
```

**Windows PowerShell** 单行形式（JS 全单引号 + 外层双引号，避开 PS 5.1 吞内嵌双引号的问题；两种 shell 的命令均含三次重试与正确退出码，勿混用/改写引号形式）：

```powershell
node -e "const u='https://raw.githubusercontent.com/xuzhen97/VCPDeck/main/scripts/install-cli.cjs';const g=()=>fetch(u).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.text()});(async()=>{let t;for(let i=0;i<3;i++){try{t=await g();break}catch(e){if(i===2)throw e;await new Promise(r=>setTimeout(r,1500))}}eval(t)})().catch(e=>{console.error('安装失败:',String(e));process.exit(1)})" -- --tag=v0.8.17
```

脚本从 GitHub raw 下载随 tag 提交的单文件 CLI 包（skills/vcpdeck/vcpdeck.cjs，esbuild 打包零 npm 依赖）到 `~/.vcpdeck/bin`，生成双垫片并自动配置 PATH（Windows 写用户 PATH；POSIX 追加 ~/.bashrc），最后自验收 `--version`。推荐固定 `--tag=<版本>`；私有仓库 raw 需凭据，可改用 git clone 后 `node scripts/dev/link-cli.cjs --target=skills/vcpdeck/vcpdeck.cjs`。

## 统一消息通知命令域（`vcpdeck notify` / `notification`）

- `vcpdeck notify kinds [--json]` — 查看已注册通知渠道类型及支持特性；
- `vcpdeck notify send --body=<text> [--title=<text>] [--channel=<slug|id>] [--level=info|warn|error|urgent] [--tags=a,b] [--click=<url>] [--markdown] [--json]` — 通过指定或默认启用渠道发送通知；
- `vcpdeck notify channel list|get|add|update|delete|test` — 管理通知渠道（支持 `--slug`、`--name`、`--kind=ntfy|qqbot`；`ntfy` 支持 `--server-url`、`--topic`、`--auth=none|bearer|basic`、`--username`、`--token`、`--password`、`--priority=1..5`、`--tags`；`qqbot` 支持 `--app-id`、`--app-secret`、`--group-open-ids=<id1,id2>`、`--sandbox|--no-sandbox`；通用支持 `--timeout`、`--proxy`、`--default` 等）；
- `vcpdeck notify logs [--channel=<slug|id>] [--status=sent|failed] [--source=<src>] [--page=<n>] [--page-size=<n>] [--json]` — 查询发送审计日志。
