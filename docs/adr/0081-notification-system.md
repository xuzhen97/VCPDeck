# ADR-0081：VCPDeck 统一消息通知系统（`notification`）

- 状态：Accepted（V1 实施中）
- 日期：2026-12-12
- 决策者：项目维护者
- 关联：[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[ADR-0074](./0074-managed-outbound-proxies.md)、[ADR-0080](./0080-domain-event-bus.md)

## 背景

VCPDeck 已具备设备管理、长耗时任务、A2A Agent 编排与 MCP 网关，但缺乏统一的用户触达通道：当 Agent 完成任务、运维脚本触发告警或需要人工介入时，无法通过统一接口向手机或即时通讯软件推送消息。用户需要一套抽象良好、可扩展多渠道（后续支持钉钉机器人、微信等）的通知系统，并在 V1 优先落地配置与支持最轻量的 `ntfy` 渠道。

## 决策

### 1. 统一消息模型与 Provider/Adapter 分层抽象

在 `packages/server/src/notification/` 构建独立模块，与 `event-bus` 解耦：

- **上层统一契约（`@vcpdeck/shared`）**：REST、MCP、SDK 与 CLI 只面对统一的 `SendNotificationInput`（`channel?`, `title?`, `body`, `level`, `tags?`, `clickUrl?`, `markdown?`, `extras?`），不感知底层渠道协议差异。
- **Provider 适配器接口（`NotificationProvider`）与注册表（`NotificationProviderRegistry`）**：
  - 每个渠道实现 `kind`、`meta`（显示名、描述、配置字段说明）、`validateConfig`、`validateSecret`、`maskConfig`、`send`。
  - V1 仅注册 `"ntfy"` Provider；后续新增 `"dingtalk"`、`"wecom"` 等渠道时只需新增适配器并注册，无需修改数据库表结构、REST 控制器、SDK/CLI 骨架或前端日志视图。

### 2. V1 `ntfy` 适配器实现边界

- 支持公网 `https://ntfy.sh` 与自建 `ntfy` 服务；鉴权支持 `none`、`bearer`（Token）与 `basic`（用户名 + 密码）。
- **强制采用 ntfy JSON Publish API**（`POST {serverUrl}`，JSON body 携带 `topic`/`title`/`message`/`priority`/`tags`/`click`/`markdown`），避免将中文标题放入 HTTP Header 触发 Node `fetch` 的 ByteString 非 ASCII 编码异常。
- 统一 `level`（`info | warn | error | urgent`）自动映射为 ntfy `priority`（`3 | 4 | 5 | 5`），支持渠道默认优先级/标签与单次 `extras` 覆盖。
- 异常与超时的错误摘要必须脱敏替换敏感 Token/密码。

### 3. 存储、独立根密钥加密与出站代理复用

- **SQLite 两张核心表（Prisma）**：
  - `NotificationChannel`：`id`、`slug`（唯一短标识）、`name`、`description`、`kind`、`enabled`、`isDefault`、`configJson`、`secretCiphertext`/`secretKeyVersion`、可选 `proxyId`（外键关联 `OutboundProxy`，`onDelete: Restrict`）及最近测试状态（`lastTestedAt`/`lastTestOk`/`lastTestError`）。
  - `NotificationLog`：轻量发送审计记录（`channelId` `SetNull` 保留历史、`channelSlug`、`channelKind`、`source`、`title`、`level`、`status`、`providerMessageId`、`statusCode`、`errorMessage`、`latencyMs`），保留默认 30 天。
- **独立根密钥加密托管**：复用 `resolveManagedRootKeyPath({ subdir: "notification", envVar: "VCPDECK_NOTIFICATION_KEY_FILE" })`（落盘 `data/notification/root.key`）与 AES-256-GCM 密文加解密（`mcpCipherFromKey`）；存在历史密文但根密钥缺失或损坏时 **fail closed**（503）。
- **出站代理复用**：通过 `ProxyService.createFetcherForProxy(proxyId)` 注入受管代理 `fetch`，并同步将 `NotificationChannel` 纳入 `ProxyService` 引用计数，禁止删除仍被通知渠道绑定的代理。

### 4. 权限模型与全栈入口

- **鉴权复用**：全部 `/api/notifications/*` 端点复用全局 `AuthGuard`（Cookie / CLI Bearer Token / MCP）。
- **权限分层**：渠道创建、修改、删除与测试需要管理员权限（`actor.isAdmin`），与受管出站代理保持一致；列出脱敏渠道、发送通知与查询发送日志对所有已认证身份与内置 MCP 工具开放，且任何接口绝不返回明文凭据。
- **全栈触达**：
  - REST API：`/api/notifications/{kinds,channels,channels/:idOrSlug/test,send,logs}`
  - 内建 MCP 工具：`list_notification_channels`、`send_notification`
  - SDK & CLI：`VcpDeckClient.notifications`、`vcpdeck notify <send|channel|logs>`
  - Web 控制台：挂入设置二级导航 `/settings/notifications`（`NotificationsPanel`）

### 5. V1 显式非目标（与 `event-bus` 隔离）

- **V1 不与 `event-bus`（ADR-0080）联动**：本次施工不修改 `packages/server/src/event-bus/*`，不在 `EventSubscription.targetType` 中新增 `"notification"`。
- 事件总线自动触发通知（如机器离线/CPU 过载自动推送到默认或指定通知渠道）作为 **V2 阶段扩展**，届时只需在 `event-bus` 新增 `NotificationDispatcher` 注入 `NotificationService` 即可。

## 后果

- **正面**：无外部进程依赖，凭据与代理复用既有成熟基础设施；渠道抽象清晰，未来扩展钉钉/微信零表结构变更；全端（Web UI / CLI / SDK / MCP）开箱即用。
- **代价与约束**：V1 聚焦单次即时触达与审计，不包含异步重试队列与事件总线自动路由（留待 V2）。
