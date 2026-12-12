# ADR-0082：事件总线原生消息通知消费端（`notification` targetType）

- 状态：Accepted（实施中）
- 日期：2026-12-12
- 决策者：项目维护者
- 关联：[ADR-0080](./0080-domain-event-bus.md)、[ADR-0081](./0081-notification-system.md)

## 背景

VCPDeck 已具备领域事件总线（ADR-0080）与统一消息通知系统（ADR-0081）。在局域网设备监控（`home/lan.device.online|offline`）、主机上下线（`system/client.*`）等场景下，用户希望直接由事件总线消费端渲染可读消息并推送至默认或指定通知渠道，支持按 MAC 地址等字段过滤及字典映射（如 MAC 映射为人名、事件类型映射为中文动作），无需额外维护外部 Webhook 中转脚本。

## 决策

### 1. 零表结构变更接入 Push 消费端

- 在 `EVENT_TARGET_TYPES` 新增 `"notification"`，直接复用 `EventSubscription.targetType` 与 `targetConfig` JSON 列，**不新增 Prisma 表**。
- `EventBusModule` 导入 `NotificationModule`，新增 `NotificationDispatcher` 注入 `NotificationService`。
- `EventBusService.publish` 与 `EventDeliveryWorker` 将 `"notification"` 纳入 Push 投递轨，完整复用即时唤醒、并发上限、`orderedBySubject` 同主体串行保序、指数退避重试与死信队列。
- 不默认监听全域事件（防止心跳/磁盘等高频事件引发告警风暴），而是通过「原生消费端能力（省略 `channel` 自动走默认启用渠道）+ 前端一键预设模板」实现开箱即用。

### 2. `NotificationTargetConfig` 与 `inIgnoreCase` 契约

- `NotificationTargetConfig`：
  - `channel?`：目标通知渠道 ID 或 slug，省略时使用默认启用渠道。
  - `level?`：`NotificationLevel | "auto"`（默认 `"auto"`：`info->info`、`warn->warn`、`critical->urgent`）。
  - `titleTemplate?`、`bodyTemplate`（必填）、`tags?`、`clickUrlTemplate?`、`markdown?`。
  - `maps?`：内嵌局部查表字典（`Record<string, Record<string, string>>`，如 `person`、`action`）。后续如需跨订阅复用字典，可平滑扩展全局字典实体而不破坏本契约。
  - `skipIfEmptyBody?`：渲染后正文为空白时跳过发送并记为 `acked`（`skipped: empty body`）。
- 条件求值 `EventConditionOperators` 新增 `inIgnoreCase?: string[]`，用于大小写不敏感匹配（如路由器上报的大写/小写 MAC 地址）。

### 3. 零依赖安全模板引擎（`renderNotificationTemplate`）

保留现有 `renderPromptTemplate` 兼容 A2A 订阅，新增 `renderNotificationTemplate(template, event, maps)`：

- **禁止 `eval` / `new Function`**：纯词法扫描与求值，任意非法语法、未知管道或缺失字段均安全降级为空串，不阻断 Worker。
- **条件块**：`{{#if <expr>}}...{{else}}...{{/if}}`（空串/`null`/`undefined`/`false`/`0` 判假，支持单层及嵌套）。
- **回退链**：`{{ expr1 ?? expr2 ?? "字面量" }}`，从左到右取首个非 `undefined`/`null`/空串值。
- **管道**：`<path> | lower | upper | trim | map:<tableName> | duration | time | time:datetime`。
  - `map:<tableName>` 未命中返回 `undefined`，以便自然触发 `??` 回退。
  - `duration` 将秒数格式化为中文易读时长（如 `45秒`、`7分30秒`、`1小时1分5秒`）。
  - `time` / `time:datetime` 格式化为本地时间。

### 4. Dry-Run 模板试跑预览

- 新增 `POST /api/event-bus/subscriptions/preview`，支持按 `eventId`（读取真实历史事件）或内联 `sampleEvent` 执行 `domain` / `topic` / `condition` 匹配检查与通知模板渲染预览，不写库、不发送真实通知。

## 后果

- **正面**：零数据库迁移即可打通事件总线到通知中心的全链路；防抖、连击计数、退避重试与审计日志开箱即用；前端可视化字典与实时试跑降低模板配置门槛。
- **代价与约束**：字典 `maps` 目前归属单条订阅内部；若后续多条订阅需共享同一份设备通讯录，可在不破坏 `maps` 契约的前提下叠加全局字典引用。
