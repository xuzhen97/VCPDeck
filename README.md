# VCPDeck

你的个人 AI 协作驾驶台。当前阶段已形成远程机器管理、命令与文件操作、交互式终端、FRP 和自更新的核心闭环。

## 项目定位

VCPDeck 是面向个人工作流的独立控制面，不是 VCPToolBox 的后台管理面板。

- **VCPDeck 当前负责**：可信操作者、远程机器、Job、文件、终端、FRP、A2A Task 和发布更新；
- **VCPToolBox 负责**：Agent 身份、知识库、RAG 和插件生态；
- **长期愿景**：在现有远程执行基础上增加 TODO、工作流、聊天和 VCPToolBox 双向集成。

愿景中的 TODO、规则引擎、聊天和 VCPToolBox 桥接尚未实现，不应视为当前系统能力。规划见 [`docs/roadmap.md`](docs/roadmap.md)。

## 当前能力

- Client 注册、心跳、能力探测、别名和断线重连；
- Typed Job、命令/脚本执行、取消和状态对账；
- 远程文件浏览、读写、导入/导出及本地/阿里云 Storage；
- 交互式远程终端，包括 PTY、快照、重连和控制权；
- FRPS 实例与 FRP 映射管理；
- A2A Task 与 ACP Host：一个 agent 可把任务委托给目标机器上的另一个 agent，支持权限往返、取消和审计；
- Remote DSH WebUI（ADR-0059）：在目标 Client 上启动/接管 `dsh web`，一键打开远程开发台；端口暴露统一走 FRP（ADR-0060）；
- Cookie/Bearer 身份认证、操作审计和 React 驾驶台；
- Release、Launcher、Server/Client 更新与失败回退基础实现；
- CLI 多环境注册与项目默认环境选择，以及双平台 Release 上传。

## 当前架构

VCPDeck 采用 Server 中心控制面：Frontend、SDK 和 CLI 只访问 Server；每台目标机器上的 Client 通过 PSK 主动建立 Socket.IO 出站连接，实际执行命令、文件、PTY 和 frpc。Server 使用 SQLite 保存控制面状态，Launcher 独立守护并更新 Server/Client。

完整架构图、通信边界和关键链路见 [`docs/architecture.md`](docs/architecture.md)。

## 当前边界

- 系统面向少量可信操作者，普通身份同样具有远程操作能力；
- TODO、工作流、聊天、规则和 VCPToolBox 双向桥接仍是规划；
- Server 当前是单控制面节点，使用 SQLite，不提供高可用多实例；
- Release/Launcher 已完成双平台 Server→多 Client 生产演练，但仍不提供灰度、暂停/恢复或 Launcher 自动更新；
- Agent 身份、知识向量检索和插件生态不属于 VCPDeck；VCPDeck 只保存 agent placement 和 A2A 任务契约，实际 ACP agent 在目标 Client 上运行。

## 项目文档

- [文档中心](docs/index.md) — 长期维护文档的统一入口
- [系统架构](docs/architecture.md) — 当前组件、通信、数据归属与关键链路
- [技术栈](docs/tech-stack.md) — 技术选型、版本与约束
- [领域模型](docs/domain-model.md) — 核心实体、状态机与不变量
- [协议说明](docs/protocols.md) — REST、Socket.IO、SSE 与兼容规则
- [兼容策略](docs/compatibility.md) — 组件版本、升级顺序与破坏性变更规则
- [部署指南](docs/deployment.md) / [运维手册](docs/operations.md) / [安全模型](docs/security.md)
- [测试策略](docs/testing.md) / [脚本用途与风险清单](scripts/README.md) / [CLI 与多环境配置](docs/design/cli.md) / [架构决策](docs/adr/README.md) / [路线图](docs/roadmap.md)
- [参与开发](CONTRIBUTING.md) / [更新日志](CHANGELOG.md)

## 从 GitHub 安装

### CLI 全局命令（目标机器只需 Node 18+ 与外网）

一条命令安装为全局 `vcpdeck`。**Linux / Git Bash**（含三次重试）：

```bash
node -e 'const u="https://raw.githubusercontent.com/xuzhen97/VCPDeck/main/scripts/install-cli.cjs";const g=()=>fetch(u).then(r=>{if(!r.ok)throw new Error("HTTP "+r.status);return r.text()});(async()=>{let t;for(let i=0;i<3;i++){try{t=await g();break}catch(e){if(i===2)throw e;await new Promise(r=>setTimeout(r,1500))}}eval(t)})().catch(e=>{console.error("安装失败:",String(e));process.exit(1)})'
```

**Windows PowerShell** 单行形式（JS 全单引号 + 外层双引号，避开 PS 5.1 吞内嵌双引号的问题；勿改写引号形式）：

```powershell
node -e "const u='https://raw.githubusercontent.com/xuzhen97/VCPDeck/main/scripts/install-cli.cjs';const g=()=>fetch(u).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.text()});(async()=>{let t;for(let i=0;i<3;i++){try{t=await g();break}catch(e){if(i===2)throw e;await new Promise(r=>setTimeout(r,1500))}}eval(t)})().catch(e=>{console.error('安装失败:',String(e));process.exit(1)})"
```

脚本默认从 GitHub raw 下载 `main` 分支最新单文件包（零 npm 依赖；如需锁定版本可在末尾追加 `-- --tag=<tag>`），写入 `~/.vcpdeck/bin`、生成双垫片（CMD/PowerShell 与 Git Bash）、自动配置 PATH 并自验收。开新终端后配置环境：

```bash
vcpdeck env add prod --server=https://deck.example.com --token-env=VCPDECK_PROD_TOKEN
vcpdeck env use prod --global
vcpdeck env check
```

Tab 补全：`vcpdeck completions bash` 追加到 `~/.bashrc`，或 `vcpdeck completions powershell` 追加到 `$PROFILE`。仓库开发机可用 `pnpm vcpdeck:link` 把构建产物装成全局命令。详见 [`docs/design/cli.md`](docs/design/cli.md) §16。

### 本机直连 ProjectForge（V 工程 MCP & CLI，[ADR-0085](docs/adr/0085-local-projectforge-direct-bridge.md)）

当本机已运行 `vcpdeck-client`（`>= 0.44.0`）时，Client 会在 `127.0.0.1:28765` 暴露本机回环端点，使用 Server 统一维护的集群认证 Token（`VCPDECK_PF_LOCAL_TOKEN`），**无需经过 Server 中转、断网可用**，且与远程通道共享同一 `ProjectForgeHost`（零锁冲突）。

1. **一键配置（Windows / Linux / macOS）**：
   - 若已配好 CLI 登录环境（自动从 Server 拉取集群统一 Token）：
     ```bash
     vcpdeck pf setup
     ```
   - 若不想配 CLI 登录 Server，直接离线配置：
     ```bash
     vcpdeck pf setup --local-token=<你的集群统一Token>
     ```
   `vcpdeck pf setup` 会自动合并写入 `~/.gemini/config/mcp_config.json`、通用 Skill `~/.agents/skills/projectforge-local/SKILL.md`（`agy` 与 `dsh` 共用）、全局 Rule `~/.gemini/config/rules/projectforge-local.md` 及环境变量（Windows 用户变量 / POSIX `~/.vcpdeck/pf-local.env`），并探测 `127.0.0.1:28765/health`。

2. **通用 `mcp.json` / `mcp_config.json` 示例（适用定制版 `dsh` / `agy` / 其他 MCP 宿主）**：
   即使你的 `dsh` 或其他宿主目录结构是定制的，只需在其 `mcp.json` 中加入下面这段（**只用本机 MCP 时不需要配置 CLI 登录 Server 的 Token**）：

   ```json
   {
     "mcpServers": {
       "vcpdeck-pf-local": {
         "command": "node",
         "args": [
           "<你的HOME目录>/.vcpdeck/bin/vcpdeck.cjs",
           "pf",
           "mcp"
         ],
         "env": {
           "VCPDECK_PF_LOCAL_TOKEN": "<你的集群统一Token>"
         }
       }
     }
   }
   ```

   - Linux / macOS 路径示例：`"/home/<user>/.vcpdeck/bin/vcpdeck.cjs"`；Windows 路径示例：`"C:\\Users\\<user>\\.vcpdeck\\bin\\vcpdeck.cjs"`。
   - 若 `vcpdeck` 已在 `PATH` 且当前环境已注入 `VCPDECK_PF_LOCAL_TOKEN`（或 Client 以当前普通用户运行），可简化为 `"command": "vcpdeck", "args": ["pf", "mcp"]` 并省略 `env`。
   - 宿主启动后显式传入仓库绝对路径调用 `pf_ensure_workspace({ path: "<目标仓库绝对路径>" })` 即可对齐并激活工作区；6 个只读工具（`pf_read_code` / `pf_outline` / `pf_find_symbol` / `pf_references` / `pf_query` / `pf_trace`）支持省略 `projectId` 直接按工作区只读执行（不创建隐式空壳工程），≤ 600 行核心文件建议直接一次读完避免百行碎切。

3. **常用直连命令**：
   - `vcpdeck pf local-token [--reveal | set <token> | rotate | health]`
   - `vcpdeck pf invoke --local ListWorkspaces` / `vcpdeck pf invoke local Outline --params '{"projectId":"...","path":"..."}'`

### Pi Skill

Node.js 24+ 环境中按稳定 Tag 用户级安装：

```bash
pi install git:github.com/xuzhen97/VCPDeck@v0.22.0
```

Pi 会克隆整个仓库并发现 `skills/vcpdeck/SKILL.md`；同目录 `vcpdeck.cjs` 已随 Tag 提交，无需在安装机编译。升级或回滚需显式切换 Tag，例如：

```bash
pi install git:github.com/xuzhen97/VCPDeck@v0.22.0
```

Skill 与 CLI 用户级只安装一份，但执行时保留当前项目 cwd，因此每个项目都可以用自己的 `.vcpdeck.json` 选择用户级已注册环境。

CLI 推荐先在 Frontend `/settings/tokens` 创建专用 Token，再将 Token 保存在本机环境变量并注册命名环境：

```bash
node "<vcpdeck-cli>" env add prod \
  --server=https://deck.example.com \
  --token-env=VCPDECK_PROD_TOKEN
node "<vcpdeck-cli>" env use prod --global
node "<vcpdeck-cli>" env check
```

上节已用 `install-cli.cjs` 或 `pnpm vcpdeck:link` 安装全局命令时，直接以 `vcpdeck` 代替 `node "<vcpdeck-cli>"`。

`env check` 会通过 SDK 显示 Token 对应的实际身份，但不会输出 Token。修改个人用户名不会使 Token 环境失效；用户名/密码模式仅保留兼容。

### DeepSeek Harness 插件

DeepSeek Harness（DSH）可以通过本仓库的 DSH bundle 插件加载同一个 `vcpdeck` 技能，并调用同一份随包 CLI。该入口随源码提供，**尚未在真实 DSH profile 中完成加载与业务验收**，正式可用性以 [ADR-0050](docs/adr/0050-dsh-skill-cli-consumption.md) 的验证与退出条件为准。它只提供技能入口：业务操作仍然经 CLI → SDK → Server → Client，不在 VCPDeck 内托管任何 Agent 运行时。

安装使用 DSH 官方的插件管理能力，指向本仓库的**固定版本 Tag**（具体语法以当前 DSH 版本的官方插件管理接口为准）。`v0.19.2` 及更早的 Tag **不包含**该插件入口，需在包含它的版本发布后再安装。

使用要点：

- 命令执行环境需提供 Node.js 24+，并让 `VCPDECK_*` 凭据环境变量对执行进程可见；环境注册与 `env check` 用法与上文 CLI 一致；
- 调用 CLI 时保持 DSH 当前任务/项目为工作目录，否则项目级 `.vcpdeck.json` 不生效；
- 技能与 CLI 路径由插件在实际安装实例内计算，不依赖 PATH 或全局同名命令；
- 安装或升级插件后可能需要重启或新开会话，才能在会话技能菜单中看到它。

### SDK 与 Shared

Node.js 24+、pnpm 10.26+ 的项目可从同一 Tag 安装 SDK 和协议类型：

```bash
pnpm \
  --allow-build="@vcpdeck/sdk" \
  --allow-build="@vcpdeck/shared" \
  add \
  "github:xuzhen97/VCPDeck#v0.19.2&path:/packages/sdk" \
  "github:xuzhen97/VCPDeck#v0.19.2&path:/packages/shared"
```

两个包必须使用同一 Tag。pnpm 会在 Git 获取阶段构建未提交的 `dist`，并把实际 commit 与构建许可记录到目标项目。SDK 不读取 CLI 环境配置；调用方显式提供 Server 和认证：

```ts
import { VcpDeckClient } from "@vcpdeck/sdk";
import { JobStatus, type JobInfo } from "@vcpdeck/shared";

const client = new VcpDeckClient({
  baseUrl: process.env.VCPDECK_SERVER!,
  auth: { type: "bearer", token: process.env.VCPDECK_TOKEN! },
});

const jobs = await client.jobs.list({ status: JobStatus.RUNNING });
```

目标项目可自行用 esbuild 等工具将脚本打成只依赖 Node.js 的 `.mjs`。

## 本地开发与测试

### 环境要求

- Node.js 24+
- pnpm 10.26+
- Git

交互式终端依赖 `node-pty` 能在当前平台正常安装。完整运行条件见 [`docs/deployment.md`](docs/deployment.md)。

### 初始化依赖

```bash
pnpm install
```

FRP 相关测试需要本机的 `frpc` 和 `frps` 二进制。下载当前平台版本：

```bash
pnpm download:frp
```

下载完成后，二进制位于：

- Client：`packages/client/dist/frp/<platform>/frpc[.exe]`
- Server：`packages/server/dist/frp/<platform>/frps[.exe]`

### 启动项目

先复制 Server 配置：

```bash
# macOS / Linux
cp packages/server/.env.example packages/server/.env

# Windows PowerShell
Copy-Item packages/server/.env.example packages/server/.env
```

首次启动必须设置 `VCPDECK_ADMIN_PASSWORD`。示例中的 `admin / test123` 只用于本机开发，使用前应改成自己的密码；数据库已有管理员后，修改该变量不会重置现有密码。

当前示例文件仍使用尚未被代码读取的旧变量 `VCPDECK_CLIENT_PSK`。Server 和 Client 实际都读取 `VCPDECK_PSK`，因此请在 `packages/server/.env` 中增加或改为：

```dotenv
VCPDECK_ADMIN_USERNAME=admin
VCPDECK_ADMIN_PASSWORD=<local-development-password>
VCPDECK_PSK=<same-high-entropy-psk-on-server-and-client>
```

运行远程 Client 时，必须通过进程环境向 Client 提供相同的 `VCPDECK_PSK`；Client 不会读取 `packages/server/.env`。默认开发 PSK 仅可用于本机验证。

常用启动方式：

```bash
# 只启动 Server 和 Frontend
pnpm dev

# 启动 Server、Frontend 和本机 Client
pnpm dev:all
```

使用自定义 PSK 启动 `dev:all` 的示例：

```bash
# macOS / Linux
VCPDECK_PSK='<same-psk>' pnpm dev:all

# Windows PowerShell
$env:VCPDECK_PSK='<same-psk>'
pnpm dev:all
```

访问前端：<http://localhost:5173>。Server API 默认监听 <http://localhost:3001>。

5173 已被别的程序占用时，Vite 会自动改用相邻端口，请以终端打印的地址为准；若需要固定端口，设置 `VCPDECK_FRONTEND_PORT`（例如 `5180`），此时 Vite 严格占用该端口、被占用直接启动失败，Server 的默认可信 Origin 也会同步推导到该端口。

正式发布并完成 Server 自更新后，可在驾驶台 `/releases` 启用 Client 一键安装，复制 Windows PowerShell 或 Linux Bash 固定命令。Linux 新安装使用 A2 systemd 系统级部署；Windows 新安装固定到 `C:\ProgramData\VCPDeck\Client`，由 `NT AUTHORITY\SYSTEM` 开机任务守护，需在已提升管理员 PowerShell 中执行（不申请 UAC）。安装器会等待 Client 以当前 Server 版本完成能力上报；发版页还会汇总「需要人工升级」的机器（原因与业务版本无关）。当前支持 Windows 10/11、Server 2019+ x64，以及 Ubuntu 22.04+、Debian 12+、Rocky/AlmaLinux 9+、Alibaba Cloud Linux 3 和 Bazzite x64 + glibc + systemd；入口默认关闭，安全边界见 [`docs/security.md`](docs/security.md)。

### 启动本地 FRPS 测试实例

[本地启动脚本](scripts/dev/start-test-frps.cjs) 会生成临时 `frps.toml`，**启动真实 frps 进程（不是 mock）**，供本地 Server/Client 集成联调。默认参数如下：

| 配置 | 默认值 |
| --- | --- |
| FRPS bind port | `17000` |
| Dashboard | <http://127.0.0.1:17500> |
| Dashboard 登录 | `admin / admin` |
| Token | `test-frp-token` |
| 临时目录 | `.tmp/test-frps/` |

在单独的终端运行：

```bash
pnpm download:frp
node scripts/dev/start-test-frps.cjs --clean
```

保持该终端运行，停止时按 `Ctrl+C`。`--clean` 会在退出时删除临时配置和日志。需要自定义端口或 Token 时：

```bash
node scripts/dev/start-test-frps.cjs \
  --port=17000 \
  --dashboard-port=17500 \
  --token=test-frp-token \
  --clean
```

也可以使用环境变量覆盖默认值：`FRPS_BIN`、`PORT`、`DASHBOARD_PORT`、`TOKEN`。这些是启动脚本的变量，不要与下文 Server 的 `FRPS_*` 配置混淆。

此实例仅用于隔离、可信的本地网络：Dashboard 当前绑定 `0.0.0.0` 且使用固定 `admin/admin` 测试凭据，Token 会明文写入临时配置并输出到控制台，不能暴露到公网。请改用专用测试 Token，并同步下文 Server 配置。`--bg` 只忽略子进程输出，不是可靠后台守护。

要让 VCPDeck Server 使用这台 FRPS，在 `packages/server/.env` 中补充：

```dotenv
FRP_PUBLIC_HOST=127.0.0.1
FRPS_BIND_PORT=17000
FRPS_TOKEN=test-frp-token
FRP_DASHBOARD_HOST=127.0.0.1
FRP_DASHBOARD_PORT=17500
FRP_DASHBOARD_USER=admin
FRP_DASHBOARD_PASSWORD=admin
FRP_PORT_RANGE_START=20000
FRP_PORT_RANGE_END=21000
```

然后在另一个终端启动项目：

```bash
pnpm dev:all
```

首次启动或数据库中还没有 FRPS 实例时，Server 会从这些环境变量迁移默认实例。之后可以在前端的 FRP 页面中创建实例、执行健康检查和管理映射。FRPS Dashboard 可用于确认代理是否已注册。

旧实例探测脚本因缺少当前认证且会切换默认实例而删除；现有 Service 测试不等于完整 HTTP/E2E 替代。当前验证边界与各脚本副作用见 [脚本清单](scripts/README.md)。

### 运行项目测试

#### 各包单元测试

运行 Shared、Server、Client、SDK、Frontend 和 Launcher 中声明的 Vitest 测试：

```bash
pnpm -r test
```

也可以按包运行：

```bash
pnpm --filter @vcpdeck/shared test
pnpm --filter @vcpdeck/server test
pnpm --filter @vcpdeck/client test
pnpm --filter @vcpdeck/sdk test
pnpm --filter @vcpdeck/frontend test
pnpm --filter @vcpdeck/launcher test
```

#### 脚本级离线回归

```bash
pnpm test:scripts
```

该命令只运行 Node/TSX 离线回归，不包含 Shell、真实 FRP、云盘或 PTY 验证；可能使用临时文件、子进程和 loopback 服务。Shell 单列命令与逐项边界见 [脚本清单](scripts/README.md)。

#### 项目端到端集成测试

根目录的 `pnpm test` 会自动启动临时 Server 和 mock/真实 Client，覆盖认证、任务、文件传输等核心链路；测试结束后会清理进程和隔离的临时数据库：

```bash
pnpm test
```

该脚本会占用 `3001` 端口，并在开始时强制停止占用该端口的现有进程。不要在开发 Server 正在运行时执行。测试数据库位于系统临时目录，不会重建 `packages/server/prisma/dev.db`。

#### FRP 全链路集成测试

`pnpm test:frp` 是**手工、破坏性真环境入口**：会启动随机端口的 FRPS、Server 和真实 Client，验证 TCP/HTTP 映射等场景。当前脚本使用开发数据库，并删除全部 `frpMappings`，还会强制停止 `3001` 及测试 FRPS 相关端口的进程。**只在已备份、可丢弃的专用测试环境运行，不要在日常开发库或生产机运行**；自动清理不等于数据无损：

```bash
pnpm build
pnpm test:frp
```

该测试需要先执行 `pnpm download:frp`。如果输出 `SKIP`，表示 FRP 二进制缺失，此次没有真正执行 FRP 测试，不应视为全链路测试通过。

#### Lint 与构建检查

```bash
pnpm lint
pnpm build
```

`pnpm build` 会构建所有 workspace 包；Client 构建时如果缺少 `frpc`，会尝试自动下载当前平台版本。更完整的测试矩阵、Launcher 冒烟和发布验收要求见 [`docs/testing.md`](docs/testing.md)。

## 路线图

TODO、工作流、VCPToolBox 桥接、Client 自主 Agent、主动巡检和移动端等方向统一维护在 [`docs/roadmap.md`](docs/roadmap.md)，不在 README 中重复声明为当前能力或交付承诺。
