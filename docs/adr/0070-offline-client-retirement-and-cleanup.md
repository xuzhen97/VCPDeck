# ADR-0070：离线 Client 退役、重连自动复活、批量 Prune 与零关联物理 Purge

- 状态：Accepted（2026-12-05，维护者确认：重连自动复活 + 批量 Prune + 零关联物理 Purge + Shared/Server/SDK/Web/CLI/MCP 全端入口）
- 日期：2026-12-05
- 决策者：项目维护者
- 关联：[ADR-0001](./0001-control-plane-and-outbound-clients.md)、[ADR-0021](./0021-frp-dashboard-confirmed-mapping-lifecycle.md)、[ADR-0022](./0022-release-artifact-and-launcher-retention.md)、[ADR-0027](./0027-system-level-client-installation-and-clean-migration.md)、[ADR-0037](./0037-server-managed-git-ssh-key-distribution.md)、[ADR-0038](./0038-git-ssh-distribution-under-shared-psk.md)、[ADR-0054](./0054-job-log-event-chain.md)、[ADR-0056](./0056-feature-registry-declared-contracts.md)、[ADR-0057](./0057-a2a-hub-and-backend-agnostic-task-model.md)、[ADR-0062](./0062-tailnet-job-network-under-existing-architecture.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)

## 背景

VCPDeck 的 `Client` 表目前是“只进不出”模型：机器注册后永久驻留数据库，离线后虽然不出现在默认 `GET /api/clients`（仅在线列表）中，但仍存在四类实际运维痛点：

1. **活跃盘点污染**：发版页的系统级部署迁移汇总（ADR-0027）、节点 Launcher 版本盘点（`vcpdeck clients launchers`）以及 MCP `list_machines` 依赖 `ClientService.listAll()`，已报废/重装的离线机器长期挂在列表里形成假告警噪音。
2. **唯一别名永久占坑**：`Client.name` 带有全局 `@unique` 约束，已退役机器永久占据别名（例如 `nas`），新机器被迫后缀化为 `nas_1`、`nas_2`。
3. **离线残余资源死锁**：`FrpService.deleteMapping()` 要求目标 Client 在线；若机器已彻底报废，其 `FrpMapping`（以及 `@@unique([frpsInstanceId, name])` 约束）、已启用的 `AgentPlacement`、未归档 `Feature` 与 `GitSshTarget` 无法从控制面收敛。
4. **不能直接物理 `DELETE Client`**：`schema.prisma` 中共有 7 张表对 `Client` 持有无 `Cascade` 的外键（`Job`、`FrpMapping`、`TerminalSession`、`AgentSession`、`AgentPlacement`、`SessionHostInstance`、`Feature`），另有 4 张弱关联或历史引用表（`GitSshTarget`、`TailnetClientOperation`、`PiClientBinding`、`File`、`Release.clientStates`）。裸删要么触发外键失败，要么破坏 Job / Task / Terminal / Release 的审计留痕（违背 ADR-0022、ADR-0041、ADR-0054）。

同时，在共享 Client PSK（ADR-0001 / ADR-0038）前提下，若被清理的机器并未卸载而只是暂时断网，之后仍可能携带相同 `clientId` 重连，控制面必须对该边界定义清晰、诚实、无隐身死角的语义。

## 决策

### 1. 引入一等公民的「退役（Retire）」生命周期（expand-only Schema）

在 `Client` 模型新增 4 个可空列与复合索引，全部可空以保证零破坏性 SQLite 迁移：

- `retiredAt DateTime?`：非 `null` 表示该 Client 已退役；所有活跃视图默认过滤 `retiredAt: null`。
- `retiredName String?`：退役瞬间保存的展示别名快照（`name ?? hostname`），供历史 `Job`、`Feature`、`Release` 回退展示。
- `retiredByName String?`：发起退役的操作者名称快照（来自 `ActorContext.displayName`）。
- `retireReason String?`：可选退役原因（最长 200 字符，禁止写入凭据）。
- 新增索引 `@@index([retiredAt, online])`。

**别名释放规则**：退役时将 `retiredName = existing.name ?? existing.hostname`，同时将 `name = null`。SQLite 的 `UNIQUE` 索引允许多个 `NULL`，因此唯一别名在退役瞬间即刻释放给新机或改名操作，无需引入虚拟前缀或重写外键。

### 2. 退役前置条件与原子 CAS 收敛

1. **禁止退役在线机器**：仅允许对 `online = false && retiredAt = null` 的机器执行退役；在线机器返回 `409 CLIENT_ONLINE`，已退役机器返回 `409 CLIENT_ALREADY_RETIRED`。
2. **原子防竞态**：退役必须在单个 Prisma 事务内通过条件更新 `updateMany({ where: { id: clientId, online: false, retiredAt: null }, ... })` 认领状态，彻底杜绝“检查离线 → 机器恰好重连 → 误退役在线机”的 TOCTOU 竞态。
3. **预览先行（Preview-before-Mutate）**：提供只读预检接口 `GET /api/clients/:clientId/retire-preview`，在操作前明确展示：
   - 是否可退役及阻断原因；
   - 活跃控制面占用（`FrpMapping`、`AgentPlacement(enabled)`、`Feature(non-retired)`、`GitSshTarget`、非终态 `Job` / `TerminalSession` / `TailnetClientOperation`）；
   - 将被完整保留的历史审计计数（`Job`、`Task`、`TerminalSession`、`File`、退役历史表）；
   - 若存在曾下发记录的 `GitSshTarget`，显式附带 ADR-0037/0038 安全提示（控制面清理不等于 Git 服务侧已吊销密钥，失陷或未卸载机器须撤钥轮换）。
4. **关联资源收敛契约**：
   - 当存在活跃控制面占用（`FrpMapping`、启用中的 `AgentPlacement`、非 `retired` 的 `Feature`、`GitSshTarget`、非终态 `Job`/`TerminalSession`/`TailnetClientOperation`）且调用方未显式传 `cleanupResources: true` 时，返回 `409 CLIENT_HAS_ACTIVE_RESOURCES`（fail closed，避免静默清空配置）。
   - 传入 `cleanupResources: true` 时，在同一事务内执行确定性收敛：
     - `FrpMapping`：删除数据库记录，释放 `[frpsInstanceId, name]` 唯一约束；明确告知不触达远端 `frpc`。
     - `AgentPlacement`：全部置 `enabled = false`（不物理删除，保护既有 `Task` 外键）。
     - `Feature`：非 `retired` 条目全部置 `status = "retired"`（保留契约审计，遵循 ADR-0056）。
     - `GitSshTarget`：删除目标行并清理进程内内存租约（若存在）。
     - `TailnetClientOperation` & 非终态 `tailnet.manage` Job：通过既有 Tailnet 结算语义将预留凭据置为 `unused`（未交付）或 `uncertain`（已交付），删除占位行。
     - 其余非终态 `Job`（`pending|running|waiting_input|disconnected`）：收敛为 `error`（`errorCode = "CLIENT_RETIRED"`，`finishedAt = now`），并在事务后 best-effort 写入 `JobLogEvent(settled)`。
     - 非终态 `TerminalSession`：收敛为 `interrupted`（`endReason = "client_retired"`，`endedAt = now`）。
     - 历史 `Job`、`Task`、`TerminalSession`、`File`、`Release.clientStates`、`AgentSession`、`SessionHostInstance` **全部原样保留**。

### 3. 退役后重连：自动复活（Auto-Revive）与手动恢复（Restore）

- **重连自动复活**：在共享 PSK 模型下，若一台已退役机器实际上并未卸载而再次成功发送 `REGISTER`，`ClientService.register()` 自动将其复活：
  - 清空 `retiredAt`、`retiredByName`、`retireReason`（保留或清空 `retiredName` 为 `null`）；
  - 优先尝试复用 `retiredName` 作为 `name`；若该别名已被新机占用，则回退到 `nextAvailableName(retiredName ?? dto.hostname)`；
  - 服务端打印明确的结构化日志 `[client] auto-revived retired client: <clientId> as <name>`，确保控制面永远如实反映存活机器，不出现“进程在跑却对控制面隐身”的运维黑盒。
- **手动恢复（Restore）**：提供 `POST /api/clients/:clientId/restore`，仅对 `retiredAt != null` 生效：恢复回离线状态（`online = false, retiredAt = null`），并按上述相同规则重新分配唯一别名。
- 复活/恢复均**不自动重新启用**此前被禁用的 `AgentPlacement`、已 `retired` 的 `Feature` 或已删除的 `FrpMapping` / `GitSshTarget`，防止旧配置意外复活生效。

### 4. 按离线天数批量清理（Prune）

参照 `ReleaseCleanupService` 的预览-执行双段式范式：

- **离线时长判定**：以 `lastSeenAt = lastHeartbeatAt ?? connectedAt ?? createdAt` 为准，筛选 `online = false && retiredAt = null && lastSeenAt <= now - offlineDays * 86400_000`。
- **参数边界**：`offlineDays` 为 `1..3650` 的正整数；默认不支持 0 天以免误伤刚断线重连的机器。
- **双接口**：
  - `POST /api/clients/prune/preview`（只读，返回候选机器列表、每台最后心跳/离线天数、受影响资源摘要、是否需要 `cleanupResources`）；
  - `POST /api/clients/prune/run`（接受 `{ offlineDays, cleanupResources?, reason?, clientIds? }`，可选 `clientIds` 锁定预览集合；单进程并发互斥；逐机调用原子退役事务，部分因并发上线或活跃资源跳过时返回逐机明细 `retired / skipped / failed`，不中途崩溃）。
- **无隐式后台定时删除**：本 ADR 不启用自动定时退役，避免长期关机但仍保留的冷备机被静默清理；全部清理必须由操作者（Web / CLI / MCP）显式触发。

### 5. 零关联物理清除（Purge）

针对“测试安装后立即卸载/废弃、没有任何历史审计负担”的已退役记录，提供受控物理删除 `DELETE /api/clients/:clientId`：

- **前置门禁（全部必须满足，否则 fail closed 返回 `409`）**：
  1. 目标记录必须已退役（`retiredAt != null`）且不在线（`online = false`）——强制走“先退役 → 再物理清除”两段式防误删。
  2. 在单事务内统计全部历史引用表计数必须全部为 `0`：`Job`、`TerminalSession`、`AgentPlacement`、`Feature`、`FrpMapping`、`File`、`AgentSession`、`SessionHostInstance`、`GitSshTarget`、`TailnetClientOperation`、`PiClientBinding`。
- 只要任一审计或业务表存在引用，即返回 `409 CLIENT_PURGE_BLOCKED` 并附带阻塞引用明细（`blockingCounts`），不允许强删或级联抹除历史审计。
- 仅当全部引用为 `0` 时，在事务内执行 `DELETE` 物理移除 `Client` 行。

### 6. 活跃视图隔离、历史显示名与全端契约

1. **默认向后兼容**：
   - `GET /api/clients` 不带参数时行为完全不变（仅返回 `online = true && retiredAt = null`）。
   - 新增严格校验的查询参数 `?status=online|offline|all|retired`（默认 `online`；非法值返回 `400 INVALID_CLIENT_STATUS`）。
   - `ClientService.listAll()` 语义收敛为“全部活跃（未退役）Client（含在线与离线）”，使发版页迁移汇总、Launcher 盘点、CLI `launchers` 与 MCP `list_machines` 自动过滤已退役机。新增 `listByStatus(status)` 支持显式查询 `retired`。
2. **历史显示名无缝回退**：
   - `JobService`、`FeatureService`、`ReleaseService.attachClientNames()` 在映射 `clientName` 时统一使用 `client.name ?? client.retiredName ?? client.hostname`，确保退役后历史记录依然可读。
3. **`ClientInfo` 扩展（expand-only）**：
   - 新增可选字段：`retiredAt?: string | null`、`retiredName?: string | null`、`retiredByName?: string | null`、`retireReason?: string | null`、`connectedAt?: string | null`。仅在退役或有值时投影，不破坏旧消费者。
4. **全端覆盖**：
   - **Shared**：新增 `packages/shared/src/client-lifecycle.ts`（状态枚举、错误码、DTO 类型、严格 parser）并从 `index.ts` 导出。
   - **SDK**：`clients.list(optionsOrSignal?)`、`retirePreview`、`retire`、`restore`、`prunePreview`、`pruneRun`、`purge`。
   - **Frontend**：机器页增加「在线 / 离线 / 已退役」状态切换、离线清理与批量清理弹窗、已退役恢复与零关联物理清除按钮；发版页 Launcher 盘点与迁移汇总的离线行提供快捷退役入口。
   - **CLI**：扩展 `vcpdeck clients` 支持 `list [--all|--offline|--retired]`、`retire`、`restore`、`prune`、`purge`，同步更新 `completions`。
   - **MCP**：`list_machines` 增加 `includeRetired?: boolean`；新增 `preview_retire_machine`、`retire_machine`、`restore_machine`、`prune_offline_machines`、`purge_retired_machine`。

## 候选方案

1. **直接对 `Client` 做物理删除 + 全表 `ON DELETE CASCADE`**：
   - 否决原因：直接摧毁 `Job`、`JobLogEvent`、`Task`、`TerminalAuditEvent` 等控制面审计记录，违反 ADR-0022/0041/0054；且 SQLite 修改既有外键约束需重建 7 张核心表，迁移风险过高。
2. **退役后默认拒绝重连（黑名单模式）**：
   - 否决原因：在共享 PSK（ADR-0038）下拒连并不构成真实安全吊销（改掉 `~/.vcpdeck/client-id` 即可绕过），反而会导致未卸载的机器在后台持续重连报错且在驾驶台隐身，增加运维误判。若未来引入单机独立证书/凭证（per-client identity），再由新 ADR 讨论吊销语义。
3. **只做单机退役，不做批量 Prune 和物理 Purge**：
   - 否决原因：在频繁创建/销毁临时云主机或测试节点的场景下，逐台清理成本高；测试装机即弃的零关联空记录也确实存在物理移除诉求，通过严格“零引用门禁”即可在不损伤审计的前提下满足洁癖清理。

## 后果

### 正面
- 离线僵尸机可一键退出活跃盘点与发版告警，唯一别名即时释放；
- 离线报废机的残余 FRP 映射、AgentPlacement、Feature、GitSshTarget、悬挂 Job/Terminal 有了唯一、原子、事务安全的收敛入口；
- 历史审计零破坏，且零关联废机仍支持干净的物理清除；
- 全端（REST / SDK / Web / CLI / MCP）共享同一套 Shared 契约与预检-确认模型，旧版 Client 与旧版调用方零破坏兼容。

### 负面与边界
- 已退役但有历史审计的 `Client` 行仍留在 SQLite 中（占用极小，单行约数 KB），长期若需全库归档清理需独立设计；
- 退役并清理 `FrpMapping` / `GitSshTarget` 仅收敛控制面状态，无法触达已离线机器本地进程或文件；UI 与 CLI 必须明确提示该边界；
- 重连自动复活不会恢复已被退役清理的 FRP / AgentPlacement / Feature 配置，符合安全保守原则，但操作者需知悉需按需重新启用。

## 验证与退出条件

1. 单元测试覆盖：单机退役预检/执行/拒绝在线/活跃资源 fail closed/11 表收敛/并发 CAS 竞态/重连自动复活与别名冲突/手动恢复/批量 Prune 预览与部分跳过/零关联物理 Purge 放行与阻塞。
2. 历史查询回归验证：`Job`、`Feature`、`Release` 在目标 Client 退役后仍正确展示 `retiredName`，不退化为裸 ID 或报错。
3. 全端测试与构建验证：`pnpm build`、`pnpm -r test`、`git diff --check`、`GitNexus detect_changes()` 全部通过。
4. 若未来 VCPDeck 从共享 PSK 演进为 per-client 独立身份凭据，应另立 ADR 评估真正的“凭据吊销 + 拒绝重连”能力。
