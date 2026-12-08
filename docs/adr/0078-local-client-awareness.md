# ADR-0078：工作机本机 Client 感知（Local Client Awareness）

- 状态：Accepted
- 日期：2026-12-08
- 决策者：项目维护者
- 关联：[ADR-0001](./0001-control-plane-and-outbound-clients.md)、[ADR-0017](./0017-cli-multi-environment-configuration.md)、[ADR-0023](./0023-linux-system-client-and-root-equivalent-account.md)、[ADR-0027](./0027-system-level-client-installation-and-clean-migration.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[ADR-0076](./0076-distributed-projectforge-control-plane.md)、[ADR-0077](./0077-vcp-memory-and-onering-bridge.md)

## 背景

在多机协作开发与运维场景下（同一操作者拥有多台主力机，甚至存在完全同名的工程目录路径），VCPDeck 控制面已经记录了集群中所有 Client 的身份与状态，但本地入口（`@vcpdeck/cli`、`vcpdeck mcp stdio`、`@vcpdeck/agy-plugin`、Web 驾驶台）此前缺少“感知当前所在机器对应哪一个 Client”的机制：

1. **系统级安装目录权限隔离（ADR-0023 / ADR-0027）**：Windows（`C:\ProgramData\VCPDeck\Client\client-id` 与 `launcher.env`）受 `icacls` 限制仅 `SYSTEM` / `Administrators` 可读，Linux（`/var/lib/vcpdeck-client/client-id`）归属专用 `vcpdeck` 账户，普通用户态进程（CLI、IDE 插件、MCP stdio）无法直接读取 `client-id`，且严禁为读取 `client-id` 而放宽包含 `VCPDECK_PSK` 的 `launcher.env` 权限。
2. **`hostname` 不可作为权威标识**：Server 允许管理员重命名 `Client.name`，且重名时会自动追加 `_1` 后缀；同时同一主机上可能并存系统级 Client 与本地开发态 Client，或存在已退役记录。
3. **跨机仓库配置污染**：`.vcpdeck.json` 位于代码仓库内，会随 Git 同步到多台机器，不能用于保存本机 `clientId`。
4. **浏览器与反向代理边界**：Web 前端运行在浏览器沙箱内且可能经过 FRP / Tailnet / 反代访问，不可通过 HTTP 客户端 IP 或探测 `127.0.0.1` 猜测本机身份。

因此需要建立一套**零秘密暴露、跨系统权限边界、歧义 Fail-Closed** 的本机 Client 感知体系。

## 决策

1. **分离“公开只读身份指针”与“敏感密钥（`launcher.env` / `VCPDECK_PSK`）”**。
   - `launcher.env` 与私有 `client-id` 继续保持 `SYSTEM`/`Administrators`（Windows）或 `vcpdeck` 专用权限（Linux），绝不放宽 ACL。
   - Client 注册与安装/卸载脚本在只读公开位置维护**零秘密**的 `public-client.json`（仅含 `{ version: 1, clientId, serverOrigin?, hostname, updatedAt }`，不含任何 PSK/Token）：
     - Windows：`C:\ProgramData\VCPDeck\public-client.json`（普通用户只读）；
     - Linux：`/etc/vcpdeck/public-client.json`（`0644`）；
     - 用户级/开发态兼容：`~/.vcpdeck/public-client.json` 与历史 `~/.vcpdeck/client-id`。
   - 优先校验指针文件中的 `serverOrigin` 与当前目标环境一致，防止将测试环境/生产环境的 `clientId` 混用。

2. **增加 OS 确定性指纹 `machineFingerprint` 作为存量/免重装对齐通道**。
   - 在 `@vcpdeck/shared` 的 `MachineRegister` 与 `ClientInfo` 新增可选字段 `machineFingerprint?: string`（固定 64 位小写 hex SHA-256）。
   - Client 采集本机操作系统稳定机器标识（Linux `/etc/machine-id` 或 `/var/lib/dbus/machine-id`、Windows 注册表 `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid`、macOS `IOPlatformUUID`），以固定域前缀 `vcpdeck-machine-v1:` 计算 SHA-256 后上报（不回传原始系统 GUID）。
   - Server 在 `ClientService` 中持久化（存放于 `capabilityDetails` 投影，零 Prisma 破坏性迁移）并在 `ClientInfo` 投影返回；旧 Client 缺省兼容为 `undefined`。

3. **本地解析链严格优先级与歧义 Fail-Closed**。
   - 本地工具（CLI、`agy-plugin`、`mcp stdio`）按以下优先级解析当前环境对应的本机 Client，并明确返回解析结果状态（`resolved` / `ambiguous` / `unbound`）：
     1. 显式环境变量覆盖（`VCPDECK_SELF_CLIENT`）或显式命令行 `--client`；
     2. 用户本机配置 `~/.vcpdeck/cli/config.json` 中对应环境条目下的 `selfClientId`（按环境隔离，绝不写入仓库 `.vcpdeck.json`）；
     3. 本地公开只读指针文件（系统级 `public-client.json` 优先于用户级 `~/.vcpdeck/public-client.json` / `client-id`）；
     4. 本地计算 `machineFingerprint` 并与 Server 活跃列表（`retiredAt === null`）精确比对；
     5. 兜底按 `os.hostname()` + `os` 平台前段匹配活跃列表。
   - **Fail-Closed 纪律**：第 4、5 步若命中超过 1 台活跃 Client（例如同机并存系统 Client 与 dev Client，或克隆虚拟机未重置 `machine-id`），**必须返回 `ambiguous` 并列出候选机器**，要求操作员执行 `vcpdeck self bind <client>` 显式绑定，绝不静默择一。
   - 破坏性/命令执行类 CLI（如 `files delete`、`jobs run`）仍要求显式指定 `self`/`@local` 或机器名，不因省略 `--client` 而隐式默认打到本机。

4. **全链路消费与提示面**。
   - **CLI**：新增 `vcpdeck self` / `vcpdeck self bind <client>` / `vcpdeck self unbind`，并在 `resolveClientId` 中支持 `self` 与 `@local` 别名。
   - **MCP Gateway**：`vcpdeck mcp stdio` 在转发到 `POST /api/mcp/:profile` 时附带 `X-VCPDeck-Client-Id`（仅作已认证操作员的调用方机器提示，Server 端仍校验该 `clientId` 存在且活跃，不额外授信）；Server 内建 `McpBuiltinProvider` 新增只读工具 `self_client`，并允许其它内建工具的 `client` 参数传 `self` / `@local`。
   - **`@vcpdeck/agy-plugin`**：`SessionStart` 上下文注入 `[VCP_LOCAL_CLIENT: ...]`（含机器别名、`clientId`、`hostname`、`online` 与解析状态），并在 `VCP Agents (Deck)` 侧栏面板展示当前机器徽标与快速绑定入口。
   - **Web Frontend**：采用显式、零脆弱探测的浏览器本机钉选（按登录用户与 origin 存入 `localStorage` 的「设为本机」标记），支持通过 `?self=<clientId>` 深链由 CLI / IDE 联动设置，不在 HTTPS 页面探测 `127.0.0.1` 或依据 HTTP IP 猜测。

## 候选方案

1. **放宽 `C:\ProgramData\VCPDeck\Client\` 与 `/var/lib/vcpdeck-client/` 权限（拒绝）**：`launcher.env` 含 `VCPDECK_PSK`，放宽权限违反最小权限与 ADR-0027 安全约束。
2. **仅靠 `os.hostname()` 匹配（拒绝）**：别名可改、同机多实例或重名宿主机下极易误命中，存在跨机误操作风险。
3. **把本机 `clientId` 写入 `.vcpdeck.json`（拒绝）**：`.vcpdeck.json` 属于仓库目录，会随 Git 跨机同步导致串台。
4. **Web 前端主动扫描 `127.0.0.1` 本地端口（拒绝）**：受浏览器 HTTPS Mixed Content 与 Private Network Access 策略限制，且在远程浏览器场景下语义误导。

## 后果

- **正面**：普通用户态 CLI、Antigravity Agent 与外部 MCP 客户端可在不提权、不暴露 PSK 的前提下准确感知当前工作机器；多机同名路径场景下的 Agent 错端操作风险显著降低。
- **代价与约束**：`public-client.json` 在 Client 卸载且非保留身份时需要同步清理；旧版尚未重装的 Windows/Linux 系统级 Client 若未重启更新到带 `machineFingerprint` 的版本，会暂时停留在第 5 步或依赖 `vcpdeck self bind` 一次完成绑定。

## 验证与退出条件

- `@vcpdeck/shared`、`@vcpdeck/client`、`@vcpdeck/server`、`@vcpdeck/cli`、`@vcpdeck/agy-plugin`、`@vcpdeck/frontend` 构建与单测全部通过；
- 覆盖唯一命中、`ambiguous` 多机冲突拒绝、`unbound` 提示、`serverOrigin` 不匹配隔离及 `X-VCPDeck-Client-Id` 非法值 Fail-Closed 等单测；
- 同步更新 `docs/design/cli.md`、`docs/design/vcp-toolbox-bridge.md` 与 `CHANGELOG.md`。
