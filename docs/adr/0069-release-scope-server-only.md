# ADR-0069：发版作用域（`all` / `server-only`）与控制面独立更新

- 状态：Accepted
- 日期：2026-12-02
- 决策者：项目维护者
- 关联：[ADR-0003](./0003-separate-launcher-for-updates.md)、[ADR-0012](./0012-bundled-release-artifacts.md)、[ADR-0022](./0022-release-artifact-and-launcher-retention.md)、[ADR-0051](./0051-release-client-catch-up-retry.md)、[ADR-0067](./0067-universal-release-and-target-side-dependencies.md)

## 背景

VCPDeck 长期采用单一全局 `VERSION`（`packages/shared/src/version.ts`）与单包发版编排：无论本次改动是否涉及 `packages/client`，只要触发发版，Server 自更新完成后都会无条件进入 `UPDATING_CLIENTS`，把所有 `clientVersion !== release.version` 的在线节点全部下载、解压并重启一遍。

随着在线集群稳定扩大且高频迭代集中在 Frontend、Server 控制面或 CLI/Skill（例如 `0.27.0`–`0.27.2` 连续三版均未修改 `packages/client`），这种强绑同频更新带来了三个实际问题：
1. **不必要的全集群扰动**：纯前端/纯 Server 变更也会让所有在线 Client 断连重启，放大并发下载风险与会话中断概率；
2. **补更基线虚高**：`getLatestActiveTarget()` 与 `clients list` 的 `OUTDATED` 把最新控制面版本号当成所有 Client 的追平目标；
3. **排障成本失衡**：无关陪跑的 Client 失败会直接拉高发版告警噪音。

## 决策

1. **在 Release 模型引入显式作用域 `scope: "all" | "server-only"`（默认 `"all"`）。**
   - `packages/shared/src/update.ts` 定义 `RELEASE_SCOPES = ["all", "server-only"] as const`、`ReleaseScope` 与严格解析器 `parseReleaseScope()`（拒绝未知值，跨信任边界不宽松猜测）。
   - Prisma `Release` 与 `ReleaseUploadSession` 表新增 `scope String @default("all")`；历史行及缺省字段统一按 `"all"` 解释，零破坏性迁移。
   - 同一版本的多次上传（多平台包或 delta + full）必须作用域一致；若与已落库 `Release.scope` 或同版本已有会话冲突，服务端明确拒绝（`400` / `409`）。

2. **`server-only` 发版仅更新 Server，跳过全量 Client 阶段与补更基线。**
   - `ReleaseOrchestrator.resumeAfterStartup()` 在 `UPDATING_SERVER` 探活版本一致后：
     - 若 `active.scope === "server-only"`，直接转换状态为 `DONE` 并触发自动清理，**完全跳过 `UPDATING_CLIENTS` 与 `runClientPhase()`**；
     - 否则保持既有 `UPDATING_CLIENTS → runClientPhase()` 链路不变。
   - `isCatchUpTarget(release)` 对 `release.scope === "server-only"` 返回 `false`；因此 `selectLatestCatchUpTarget()`、`ReleaseService.getLatestActiveTarget()`、离线补更钩子、周期对账以及 CLI/驾驶台的「补更目标」与 `OUTDATED` 判定自动保持锚定在最近一次 `scope === "all"` 的可用 Release 上。
   - `ReleaseOrchestrator.retryClient()` 对 `scope === "server-only"` 的 Release 返回 `RETRY_NOT_ALLOWED`，防止误将纯控制面发版强推给 Client。

3. **保持单一版本号与 `universal` 单包布局，不拆双版本号体系。**
   - `pack-release` 仍产出标准 `universal` / delta 构件（因此 `server-only` 仍可随时复用同一份包或 delta 升级 Server，且清理策略通过 `currentServerVersion` 与 `latestTargetVersion` 分别保护当前 Server 版本与最新 Client 目标版本）。
   - `pack-release` 结束时以只读 best-effort 方式比对上一 Git Tag 与 `HEAD` 的变更路径：若未触及 `packages/client/` 及非版本文件改动，则在输出中提示操作者上传时可附带 `--scope=server-only`；最终作用域仍由操作者在 `vcpdeck release upload --scope=server-only` 时显式声明，不自动静默决策。

4. **CLI、SDK 与驾驶台同步可见性。**
   - SDK（`createUploadSession` / `uploadArchive`）与 CLI（`vcpdeck release upload --scope=all|server-only`）透传并校验 `scope`；`release status` / `release wait` / `release upload` 输出明确展示作用域。
   - 驾驶台「发版」页列表与详情抽屉展示作用域标识（`仅 Server` / `全量`），对 `server-only` 版本明确说明「仅更新 Server，跳过 Client」，避免与「尚未开始」混淆。

## 候选方案

- **把 `clientVersion` 与全局 `VERSION` 拆为两套独立版本号**：需同时改造构建注入、manifest、Launcher 版本目录与回退、Client 注册协议、历史对账及 UI 展示，复杂度和双版本认知成本高，而日常高频需求本质是“控制面独立发版不打扰 Client”，用 `Release.scope` 即可无破坏解决。
- **在打包阶段根据 git diff 自动静默决定是否跳过 Client**：构建机可能在无完整 tag 历史或浅克隆下运行，且跳过 Client 属于运维发布意图，必须由发布者在上传阶段显式声明（打包阶段仅做提示）。

## 后果

- 纯前端、纯 Server 控制面或纯文档/元数据发版可通过 `--scope=server-only` 实现秒级收敛，零打扰全部在线 Client；
- 不改动任何既有 Client 或 Launcher 协议，对存量全集群零升级前提；
- Server 版本可能领先于在线 Client 版本，属正常预期；运维面板与 `clients list` 需以「Server 版本」和「Client 补更目标」区分展示。
