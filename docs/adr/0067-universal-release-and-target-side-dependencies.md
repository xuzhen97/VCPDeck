# ADR-0067：单一 Universal 发布包、目标机依赖管理与并发发版加速

- 状态：Proposed
- 日期：2026-11-27
- 决策者：项目维护者
- 关联：[`ADR-0012`](./0012-bundled-release-artifacts.md)、[`ADR-0063`](./0063-content-addressed-release-artifacts.md)、[`ADR-0065`](./0065-istoreos-musl-procd-client.md)、[`docs/design/release-and-update.md`](../design/release-and-update.md)

## 背景

实测发现此前发版链路在体积、增量命中与端到端分发耗时上存在四个叠加问题：

1. **产物过大**：esbuild 未开启 `minify`，`server/dist/frp/` 与 `linux-x64` zip 中携带了生产代码从未使用的 `frps`/`frpc.gz`，且 `linux-x64` 打包保留了 `@libsql/linux-x64-musl` 与大量 `.d.ts`/`.js.map`。
2. **多平台重复发版与依赖冗余**：每次发版需要打包、上传并存储 `win-x64`、`linux-x64` 与可选 `linux-x64-musl` 多份包体，而 `server/dist/main.js`、`server/public/` 与 `client/dist/` 在各平台之间字节完全一致；每份全量包还携带双份 `node_modules`（Server 的 Prisma CLI 栈与 `@libsql`，Client 的 `@lydell/node-pty`）。
3. **增量命中与并发瓶颈**：`reconcileArchives` 与 Launcher 候选排序按版本而非 `size` 升序挑选 delta；CLI 直传分片、多包上传与 Server 客户端推送均为纯串行；Server `markClientState` 并发写 `Release.clientStates` JSON 存在 read-modify-write 丢失更新风险。
4. **旧 Launcher 无休眠兼容层无法一次切包**：运行中的旧 Launcher 不识别 `layout: "universal"` 与 `artifacts.*.deps`，必须在先导版本中把兼容能力随 Launcher 升级推到全集群后，才能安全切换默认包布局。

## 决策

采用**两阶段零停机收敛方案**：

### 阶段 1（`0.25.0`，先导版本：兼容层 + 纯加速 + 休眠新能力）

1. **打包瘦身与纠错**：
   - `scripts/build/bundle-apps.ts` 开启 `minify: true, keepNames: true`；
   - `scripts/build/pack-release.ts` 移除生产从未使用但随包分发的 `frps` 与冗余 `.gz` 副本来减小全量体积（Client 仍保留 `frpc` 与单份解压 ELF 注入），并在 `VARIANT_EXCLUDES` 中排除 `linux-x64` 不需要的 `linux-x64-musl` 二进制及所有 `.d.ts`/`.d.ts.map`/`.js.map`；
   - 将 `EXTERNAL_DEPS`（`@prisma/client`、`prisma`、`@libsql/client`、`@lydell/node-pty` 等）版本解析与工作区 `.pnpm` store 精确版本对齐。
2. **传输与滚动并发加速**：
   - CLI `uploadDirectArchive` 单文件分片因阿里云盘 OSS `PartNotSequential` 约束默认按序串行直传，并在上传完成前校验源文件 `size`/`mtimeMs` 防中途修改（保留 `partConcurrency` 测试/扩展参数）；`uploadRelease` 先串行上传 `musl`，再跨文件 3 路并发上传 `deltas`，最后串行上传 `fulls`；
   - Server `ReleaseOrchestrator` 在 `runClientLoop` 中启用默认并发度 `5`（可通过 `VCPDECK_RELEASE_CLIENT_CONCURRENCY` 在 `1..10` 调整）更新在线 Client；同时修复 `ReleaseService.markClientState` 的每版本 Promise 串行队列，消除并发读改写竞态；
   - `reconcileArchives` 与 Launcher `Updater` 改为按 `size` 升序（同大小按 `fromVersion` 降序）选择最小 delta 包。
3. **契约扩展与 Launcher 休眠能力**：
   - Shared 扩展 `RuntimePlatform`、`releaseFileApplies(path, artifact, platform)`、`ReleaseArtifactDeps`（`bundled` / `vendored` / `npm`）、`UpdateManifest.layout`（`"platform" | "universal"`，`RELEASE_MANIFEST_KEY_ORDER` 末尾追加 `"layout"` 保持既有清单规范化字节不变）、`LAUNCHER_FEATURES`（`["universal-layout", "deps-cache"]`）、`DEPS_INSTALL_FAILED` 及 `MachineRegister.launcherFeatures`；
   - Client 启动读取 `VCPDECK_LAUNCHER_FEATURES` 白名单上报 `launcherFeatures`，Server 经现有 `Client.capabilityDetails` JSON 持久化（零 Prisma 迁移）并投影到 `ClientInfo`；
   - Launcher 实现 `deps-cache.ts`（`vendored` 路径挂接、`npm` 模式校验 `package.json + package-lock.json` SHA-256 并以 `<appDir>/deps/` 为共享缓存、`VCPDECK_NPM_REGISTRY -> registry.npmmirror.com -> registry.npmjs.org` 降级执行 `npm ci --omit=dev --ignore-scripts --prefer-offline`、`.ready` 原子提交）、`assembleRelease(..., { filter })`、`VersionStore.removeVersion` 先解除 `node_modules` symlink/junction 再删目录、`GET /capabilities`，以及一次性命令 `materialize` / `ensure-deps`。

### 阶段 2（`0.26.0`，全集群 Launcher ≥ `0.25.0` 后激活）

待所有目标机 Launcher 升级至支持 `["universal-layout", "deps-cache"]` 后，再切换以下默认行为（阶段 1 不提前开启）：

- `pack-release` 默认 `--layout=universal`，将 `win-x64`、`linux-x64`、`linux-x64-musl` 收敛为单一 `vcpdeck-<version>-universal.zip`（含共享业务代码、Server `package.json` + `package-lock.json`、与三平台 `client/native/<platform>/node_modules` `@lydell/node-pty`）；
- Server 在目标机目标端按 `deps.mode="npm"` 安装/复用 Prisma CLI 栈与对应平台 `@libsql`，Client 保持全平台预编译 `vendored`（保留 iStoreOS musl `pty.node` 构建门禁，不在无编译链路由上编译）；
- 扩展安装器直接从 `universal` 包调用 `materialize` 完成首次物化与依赖挂接。

## 后果

### 正面

- 阶段 1 即在不改变发版拓扑与不触发旧 Launcher 不兼容的前提下显著缩小全量 zip 体积、优先命中最小 delta，并将多增量包上传与集群滚动更新并行化；
- Server `markClientState` 的原子串行化彻底消除了并发更新丢状态隐患；
- 阶段 2 切换 `universal` 单包后，单次发版只构建/上传/存储 1 份完整包（及更小 delta），跨版本相同依赖实现零网络秒级复用。

### 风险与约束

- **`@vcpdeck/shared` 浏览器约束**：Frontend 通过 Vite 引入 Shared，依赖哈希函数 `computeDepsHash` 留在 Launcher（`node:crypto`），不得进入 Shared；
- **旧 Launcher 安全拒绝**：在阶段 2 将 `universal` 上线前，必须确认全部目标机 `launcherFeatures` 包含 `["universal-layout", "deps-cache"]`；
- **Windows 目录挂接回收**：Windows 下无需管理员权限的 NTFS junction 在 `rmSync(..., { recursive: true })` 时存在穿透风险，因此 `VersionStore.removeVersion` 与 `removeExistingLinkOrDir` 必须先 `lstatSync` + `unlinkSync` 再删除目录。
