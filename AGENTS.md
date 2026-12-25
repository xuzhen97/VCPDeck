# AGENTS.md

VCPDeck 是个人 AI 协作驾驶台：远程机器、Job、文件/Storage、Terminal、FRP、A2A Task、MCP 网关、ProjectForge、Release/更新。当前能力以 [`README.md`](./README.md) 为准。

## 1. 事实来源

- 运行事实以代码、`packages/shared/src/`、Prisma schema、配置读取逻辑为准；长期意图以 Accepted ADR 为准；Current 文档解释当前边界。
- 开发前先读 [`docs/index.md`](./docs/index.md) 及相关 Current 专题、ADR；三者冲突时停止猜测，报告维护者。
- 只实现已确认需求；未实现方向只进 [`docs/roadmap.md`](./docs/roadmap.md) 或 Issue。

## 2. 工作流程

1. 查明调用链与影响范围。
2. 最小、直接、可验证；先复用现有模块和 Node.js 标准库，不预建抽象层、配置层、factory、interface 或空目录。
3. 跨运行时协议变更：同步检查 Shared / Server / Client / SDK / Frontend、兼容性与测试。
4. 行为变化同步更新 Current 文档；重大长期取舍先写 ADR；用户/运维可感知变化更新 `CHANGELOG.md`。
5. 完成前跑相关 LSP、测试、构建、`git diff --check`。
6. 无关既有问题只记录并报告，不混入当前修改。
7. 计划、分析、清单、验证草稿放根目录 `.tmp/`（Git 忽略，不得被正式文档引用），完成后删除；不在 `docs/` 建一次性材料。详见 [`docs/documentation-governance.md`](./docs/documentation-governance.md)。

## 3. 架构边界

```text
packages/
  shared/    跨运行时协议、事件、枚举、DTO、parser；无内部依赖
  sdk/       类型安全 REST 客户端；只依赖 shared
  server/    NestJS 中心控制面、Socket.IO、Prisma、MCP 网关
  client/    目标机器代理：Job、Files、FRP、PTY、ProjectForge
  projectforge-runtime/  ProjectForge 引擎与原生 indexer 封装；仅供 client
  frontend/  React + Vite 驾驶台
  cli/       命令入口和 Skill 构件
  launcher/  Server/Client 守护、更新和回退
  studio-core/     跨宿主 Agent Studio 共享内核（VCP、Horon 纯 TS 引擎、MCP 网关桥接）；依赖 sdk/shared
  agy-plugin/      Antigravity 插件（MCP + Hooks）；依赖 studio-core/sdk/shared
  dsh-plugin/      DeepSeek Harness (DSH) 全功能原生 Cordis 插件；依赖 studio-core/sdk/shared
  vcp-plugin/      VCPToolBox stdio 插件；依赖 sdk/shared
  browser-bridge/  Gemini Web 浏览器 Hook 扩展（ADR-0079）；依赖 sdk/shared
```

- Frontend / SDK / CLI / 插件的业务操作一律经 Server；包间只经 Shared 契约（及 SDK）与网络协议协作，不跨包引用源码。例外：client 直接依赖 `projectforge-runtime`。
- `/client` Socket.IO 用于 Server ↔ Client；`/app` 用于 Browser Terminal。
- 需持久化、调度、取消、恢复或审计的远程操作用 Typed Job；Terminal 用专门 Session。
- PTY、frpc 等实时资源在 Client；Server 只存控制面状态与最小审计。
- 新增运行组件或数据权威变化先写 ADR；新目录/包须服务当前阶段验收。

## 4. 协议与数据

- 跨信任边界输入运行时校验；未知 type / action / event / 状态 / 字段一律拒绝，不宽松猜测。
- 协议字段、事件、枚举、错误码、capability、parser 统一维护在 `@vcpdeck/shared`。
- TypeScript：strict + NodeNext；按各包 `package.json` 的 `type` 编为 ESM 或 CJS（server/client/launcher/shared 当前为 CJS），相对导入保留 `.js` 后缀。
- 列表返回 `PaginatedResult<T>`（`data/total/page/pageSize/totalPages`）；Service 并发查列表与总数，Controller 限制 `pageSize` 1–100，SDK 用 `URLSearchParams`。参考 `packages/server/src/frp/`、`packages/sdk/src/frp.ts`。
- 错误：稳定 `code` + 合适 `statusCode` + 安全 message；不泄露 stack、密钥、签名 URL、文件内容或原始外部响应。

## 5. 安全

- 少量可信操作者单信任域：任意有效 Identity 即远程操作员，admin 仅额外管理身份。
- `/client` 用 PSK；REST 用 Cookie/Bearer，仅显式 `@Public()` 端点公开。
- 命令、脚本、输出、环境变量、路径、Job payload/result、终端与文件内容默认视为敏感，日志与错误脱敏。
- Client 只执行通过协议与 capability 校验的输入；远程命令、Terminal、Files 继承 Client OS 账户权限，不是沙箱。
- 示例和测试不执行真实破坏性命令，不用真实凭据。

## 6. 风格

- 文档、注释、`git commit` 用简体中文；标识符、协议/数据库字段、包名、枚举值用英文；导出符号写中文 JSDoc。
- 文档不复制大段 DTO 或实现；Current 文档讲语义、权威、状态、安全、故障与已知偏移。

## 7. 常用命令

```bash
pnpm install | pnpm dev | pnpm build
pnpm -r test                        # 各包单测
pnpm test                           # e2e（scripts/tests/e2e）
pnpm --filter @vcpdeck/server build
```

`pnpm lint` 经 npx 运行 Biome（配置 `biome.json`），基线 0 errors；大量 `warn` 为既定取舍，不在无关改动中清理。未能运行（如离线）须明确报告，不得声称通过。
