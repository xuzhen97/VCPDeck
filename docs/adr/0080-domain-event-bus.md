# ADR-0080：VCPDeck 统一领域事件总线（`event-bus`）

- 状态：Accepted（实施中）
- 日期：2026-12-10
- 决策者：项目维护者
- 关联：[ADR-0003](./0003-launcher-self-update.md)、[ADR-0011](./0011-server-side-opaque-authentication-and-actor-context.md)、[ADR-0057](./0057-a2a-hub-and-backend-agnostic-task-model.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)

## 背景

VCPDeck 已具备设备管理（Client 心跳/上下线）、跨机命令/文件执行（Job）、跨后端 Agent 任务编排（A2A / Task）与 MCP 网关，但尚缺乏统一的“信号感知 → 规则路由 → 业务消费”事件中枢：

1. **系统内置状态变化未形成可订阅事件**：如设备上线/离线、心跳 CPU/内存持续过载，仅落库或刷日志，无法自动唤醒下游 Agent 排查或通知外部系统。
2. **外部脚本与外部 Agent 缺乏统一信号入口**：局域网设备连通性监控脚本、仓库更新巡检 Agent、Todo 提醒系统等需要极低门槛（一条 `curl` 或一次 MCP 工具调用）发布标准化事件。
3. **消费端形态多元且需可靠投递**：部分业务需要由 VCPDeck 主动唤醒 A2A Agent 或推送 Webhook，另一部分外部常驻 Agent/Worker 需要自主 Pull 队列、显式 ACK/NACK 与超时回收；同时必须防止高频抖动（如 CPU 瞬时毛刺、网络闪断）和 Agent 互发导致的事件风暴死循环。

## 决策

### 1. 零外部中间件：基于 NestJS + 现有 SQLite（Prisma）自建

VCPDeck 坚持单进程控制面与冻结 Launcher 自更新架构（ADR-0003），当前吞吐量级为几十台设备、若干 Agent 与监控脚本（峰值 < 10 QPS）。**不引入 Redis / RabbitMQ / NATS / n8n 等外部进程**，在 `packages/server/src/event-bus/` 独立模块内实现持久化事件总线（不混入既有承接 Socket.IO 网关的 `packages/server/src/events/`）。

### 2. 业务区（`domain`）+ 分层主题（`type`），不引入物理分区

- **`domain`（业务区）**：一等字段（默认 `"default"`），用于隔离 `system` / `dev` / `todo` / `home` 等业务域。订阅规则必须绑定 `domain`（显式 `"*"` 才跨全域），避免通配符误伤不同业务域。
- **`type`（分层主题）**：点分命名（如 `client.offline`、`client.cpu.high`、`repo.update_available`、`lan.host.down`），支持单段 `*` 与跨段 `**` 通配符匹配，随用随生、无需预先注册 Topic 元数据。
- **按主体逻辑保序（`orderedBySubject`）**：不抄 Kafka 物理 Partition 与 Rebalance。订阅可开启 `orderedBySubject = true`，当同一 `subscriptionId` 下同 `subject` 仍有 `running` 或未过期的 `leased` 投递时，该 `subject` 的后续投递串行等待，不同 `subject` 保持并发。

### 3. 4 张 SQLite 核心表与统一投递状态机

1. **`DomainEvent`**：不可变事件事实表。ID 使用按时间有序的 ULID；支持可选 `idempotencyKey`（全局唯一防重复写入）、`dedupeKey`（缺省为 `${domain}:${type}:${subject ?? ""}`）、`correlationId` / `causationId` / `hopCount`。
2. **`EventSubscription`**：订阅与路由规则表。包含 `domain`、`topicPatterns`、`condition`（JSON 比较表达式）、`cooldownSec`（冷却秒数）、`consecutiveHits`（连续命中次数门槛）、`orderedBySubject`、`targetType`（`a2a_agent` | `pull_queue` | `webhook`）、`targetConfig`、`maxAttempts`。
3. **`EventDelivery`**：Push 与 Pull 统一的投递状态机表，状态流转为 `pending → running/leased → acked | failed → dead`。
   - **Push（`a2a_agent` / `webhook`）**：事件落库即时唤醒 Worker，并由 5s 定时扫表兜底指数退避重试（`5s → 30s → 2m → 10m → dead`）与过期清理。
   - **Pull（`pull_queue`）**：外部消费者调用 `pull` 原子占用记录并写入 `leaseOwner` / `leaseExpiresAt`（可见性超时默认 60s）；处理完成调 `ack`，失败调 `nack`；进程崩溃未回包时租约到期自动回收重投（At-Least-Once）。
4. **`EventRuleState`**：按 `(subscriptionId, dedupeKey)` O(1) 维护连续命中次数（`consecutive`）与上次触发时间（`lastTriggeredAt`），避免全表扫描。
5. **`EventProbeConfig` & `EventProbeState`**：单例探针配置表与持久化边沿状态表。支持总开关、上下线/CPU/内存/磁盘独立开关、动态警告/严重双阈值、小容量分区过滤（`diskMinTotalMB`）与挂载点排除（`diskIgnoreMounts`）、滞回恢复缓冲（`hysteresisPercent`）、重报冷却（`rearmCooldownSec` / `diskRearmCooldownSec`）、按机监控范围（`clientScope = all | whitelist | blacklist` + `clientIds`）以及 `system` 监控域（默认 7 天）与常规业务域（默认 30 天）分档 TTL。
6. **`EventCatalogAnnotation`**：可选目录备注表（`targetType = domain | source | type`），在不强制预先注册的前提下，支持结合 `DomainEvent`、`EventSubscription` 与内置系统探针清单（`vcpdeck:client-gateway`、`vcpdeck:heartbeat`）三合一聚合业务区、生产端与主题目录，并支持空备注预登记建档与附加说明文案。

### 4. 防抖、防环与安全边界

- **鉴权复用**：全部 `/api/event-bus/*` 端点复用全局 `AuthGuard`（CLI Key `Authorization: Bearer <token>` / Web Cookie），不另建独立 Ingest Token 体系。
- **A2A 防环熔断**：`A2aDispatcher` 唤醒 Agent 时透传 `correlationId` 与 `hopCount + 1`；当入站事件 `hopCount >= 3` 时事件照常落库审计，但拒绝再次扇出到 `a2a_agent` 订阅。
- **探针边沿抑制与按机/分区过滤**：内置 `EventProbesService` 支持按机白名单/黑名单过滤，并对磁盘指标按 `(clientId, mount)` 独立追踪边沿态（自动清理已卸载分区的孤儿状态）；持续超标期间采用**边沿触发（Edge-Triggered）+ 滞回恢复（Hysteresis）+ 冷却重报抑制**，首次越过阈值进入 `firing` 态，冷却窗口内不再重复写库，回落至 `threshold - hysteresisPercent` 以下后解除 `firing` 并发出 `*.recovered` 恢复事件且重置连击计数。
- **Webhook 保护**：支持 `HMAC-SHA256` 签名头（`X-VCPDeck-Signature: sha256=<hex>`）、单请求超时上限（默认 10s）与并发度限制（上限 5）。
- **体积治理**：Worker 按 `systemRetentionDays`（默认 7 天）与 `defaultRetentionDays`（默认 30 天）定期清理过期 `DomainEvent`（级联删除 `EventDelivery`），同时提供 `POST /api/event-bus/events/prune` 按条件手动清理噪点。

### 5. 全入口接入

- **REST API**：`/api/event-bus/events`、`/api/event-bus/subscriptions`、`/api/event-bus/queues/:name/pull`、`/api/event-bus/deliveries/:id/{ack,nack,replay}`。
- **MCP 内置工具**：`emit_event`、`list_events`、`pull_events`、`ack_event`、`nack_event`。
- **SDK & CLI**：`@vcpdeck/sdk` 封装对应客户端方法，`@vcpdeck/cli` 提供 `vcpdeck event <emit|list|sub|pull|ack|nack|replay>`。
- **Web 实时控制台**：经现有 `/app` Socket.IO 广播 `eventbus:event`，前端提供按 `domain` 筛选的事件流、订阅规则管理与死信重放界面。

## 候选方案

1. **引入 Redis + BullMQ / NATS JetStream（拒绝）**：需额外运维与守护独立进程，破坏单体热备与 Launcher 自更新体验；且核心难点在于防抖、连击、规则条件与 A2A 防环等业务语义，外部 MQ 无法替写。
2. **引入 n8n / Windmill 外部编排器（拒绝）**：账号、鉴权、Agent 注册表与 VCPDeck 割裂，增加双向胶水与运维负担。
3. **仅用内存 `EventEmitter`（拒绝）**：进程重启或自更新期间事件与重试状态全部丢失，且无法支撑 Pull 队列与死信审计。

## 后果

- **正面**：零新增外部进程，与现有 `Client` / `Task` / `A2A` / `MCP` 同库同鉴权；内置探针、外部脚本、外部 Agent 全部收敛到统一模型。
- **代价与约束**：SQLite 写并发受单机 I/O 限制，不面向千级以上 QPS 高频日志流；若未来出现极高频指标流，应在采集侧聚合后再按业务事件上报。
