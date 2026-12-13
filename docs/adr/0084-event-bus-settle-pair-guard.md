# ADR-0084: EventBus 延迟确认窗口（settleSec）与通知配对门卫（pairGuard）

- 状态：已采纳（Accepted）
- 日期：2026-12-13
- 关联：ADR-0080（Domain Event Bus）、ADR-0082（EventBus 通知消费端）、ADR-0083（冷却作用域与夜间静默时段）

## 背景与痛点

在手机等移动设备的局域网在离家监控场景中，即使生产端已配置离线保持窗口与自适应退避，仍存在两类总线/通知层毛刺：

1. **短时抖动穿透**：设备离线后若在 1–3 分钟内恢复上线，直接下发 `offline` 通知会造成“刚报离开又报回来”的误报打扰。
2. **孤立恢复通知**：当 `offline` 事件因夜间静默（`quietHours`）、冷却窗口或延迟取消而未实际推送时，后续到来的 `online` 事件若缺乏配对状态校验，仍会发出孤立的“回来了”通知。

## 决策

### 1. 订阅级延迟确认窗口（`EventSubscription.settleSec`）
- `EventSubscription` 新增 `settleSec: Int @default(0)`（范围 `0..3600` 秒，`0` 表示不延迟）。
- 当 `settleSec > 0` 且命中事件为瞬态告警/离线类事件（`*.offline`、`*.down`、`*.high`）时，`EventBusService.publish` 创建 `EventDelivery` 时将 `nextRetryAt` 设为 `now + settleSec`。
- 若在延迟窗口到期前（`status = "pending"`, `attempts = 0`, `nextRetryAt > now`），同一 `subscriptionId` 与 `subject` 下收到对偶恢复事件（`*.online` / `*.up` / `*.recovered`）：
  - 将待执行的离线/告警 `EventDelivery` 原子收敛为 `acked`（`responseSummary = "suppressed: settled before delay elapsed"`）；
  - 本次恢复事件不触发实际派发（记录为 `suppressed: settled within window` 或跳过派发），实现“窗口内自愈即双双静默”。

### 2. 通知配对门卫（`NotificationTargetConfig.pairGuard`）
- `NotificationTargetConfig` 新增可选 `pairGuard?: boolean`（默认 `false`）。
- `EventRuleState` 新增扩展可空列 `lastNotifiedType: String?` 与 `lastNotifiedAt: DateTime?`，按 `(subscriptionId, subject:<subject>)` 记录最近一次**实际发出**（非 `suppressed:` / `skipped:`）的通知事件类型。
- 当 `pairGuard = true` 且当前事件为恢复类事件（`*.online` / `*.up` / `*.recovered`）时，仅当 `lastNotifiedType` 等于其对偶前驱事件类型（`*.offline` / `*.down` / `*.high`）才允许实际发送；否则直接静默收敛（`suppressed: pairGuard (no prior offline notification)`），彻底消除“未报离线先报上线”的孤立通知。
