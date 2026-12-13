# ADR-0083: EventBus 冷却作用域与夜间静默时段

- 状态：已采纳（Accepted）
- 日期：2026-12-13
- 关联：ADR-0080（Domain Event Bus）、ADR-0082（EventBus 通知消费端）

## 背景与痛点

以局域网设备上下线监控为例，手机（尤其是 iOS）在夜间锁屏休眠期间会周期性断开 Wi-Fi，并在收到后台推送时短暂唤醒重连，导致上游探针在短离线滞后下整晚交替发出 `lan.device.offline` 与 `lan.device.online`。除生产端通过每设备离线保持窗口（如 `lan-presence-monitor` 的 `offlineHoldSec` / `offlineMissThreshold`）消除 Wi-Fi 休眠抖动外，EventBus 在订阅与通知层仍需解决两个问题：

1. **冷却键按 `dedupeKey` 孤立计算**：`lan.device.online:<mac>` 与 `lan.device.offline:<mac>` 拥有不同 `dedupeKey`，冷却计时器互不感知，成对交替事件会轮流绕过冷却。
2. **缺少夜间静默时段**：夜间无需打扰的场景下，无法在订阅层面按本地时段自动抑制、降级或限制单次推送。

## 决策

### 1. 冷却作用域（`cooldownScope`）
- `EventSubscription` 新增 `cooldownScope: "dedupeKey" | "subject" | "subscription"`（Prisma 默认 `"dedupeKey"`，向后兼容）：
  - `dedupeKey`：沿用现有 `(subscriptionId, dedupeKey)`；
  - `subject`：使用 `subject:<event.subject || dedupeKey>`，同一实体（如同一 MAC）的上下线事件共享冷却窗口；
  - `subscription`：使用 `subscription:*`，整条订阅全局共享冷却。

### 2. 夜间静默时段（`NotificationTargetConfig.quietHours`）
- 在 `NotificationTargetConfig` 新增可选 `quietHours`：
  ```ts
  {
    enabled: boolean;
    start: string;            // "HH:mm"，如 "23:00"
    end: string;              // "HH:mm"，如 "07:30"（支持跨午夜）
    mode: "suppress" | "silent" | "once"; // suppress=跳过发送并记录摘要; silent=强制 level="info" 低打扰发送; once=静默窗内仅放行 allowTypes 且同作用域仅推 1 次
    allowTypes?: string[];    // 可选放行 topic（如 ["lan.device.offline"] 允许夜间仅报一次离线）
    timezoneOffsetMin?: number; // 可选时区偏移（分钟，如 480=UTC+8）；省略使用服务器本地时间
  }
  ```
- `NotificationDispatcher` 在 `dispatch` 与 `render` 阶段统一评估 `quietHours`，在预览面板亦可直观看到静默命中提示。

### 夜间单次离线配额（`quietHours.mode = "once"`）
- 静默窗内仅允许 `allowTypes`（如 `lan.device.offline`）触发推送，非白名单事件（如 `lan.device.online`）直接抑制（`acked` / `suppressed: quiet hours`）。
- 按当前静默窗起点 `windowStart`（支持跨午夜与 `timezoneOffsetMin`）统计 `EventDelivery` 中已真实下发的记录（`status = "acked"` 且 `responseSummary` 非 `suppressed:` 前缀），同一窗内同作用域（`subject` 或 `subscription`）仅推 1 次，超出后静默跳过。
