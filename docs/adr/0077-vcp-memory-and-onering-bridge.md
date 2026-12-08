# ADR-0077：VCPToolBox 记忆（RiverMemo / DailyNote）与 OneRing 控制面桥接

- 状态：Accepted
- 日期：2026-12-07
- 决策者：项目维护者
- 关联：[ADR-0001](./0001-control-plane-and-outbound-clients.md)、[ADR-0009](./0009-trusted-operator-security-domain.md)、[ADR-0057](./0057-a2a-hub-and-backend-agnostic-task-model.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[ADR-0074](./0074-managed-outbound-proxies.md)、[ADR-0076](./0076-distributed-projectforge-control-plane.md)

## 背景

VCPDeck 需要为跨机协同的 Agent 与操作员提供长期记忆（RiverMemo / DailyNote）与跨端短期流水（OneRing）能力。同时，本地桌面生态（VCPChat、Antigravity `vcp-agent-studio` 插件）已通过 `VCPToolBox`（Memory Read API 与 HumanTool 服务）维护了统一的日记文件夹、向量索引和 `OneRingBridge` 短期消息库。

若在 VCPDeck 内部重新实现一套日记向量库与短期流水表，会导致记忆与流水在 VCPChat、Antigravity 与 VCPDeck 之间分裂成两份互不连通的数据。因此需要定义 VCPDeck 控制面与 VCPToolBox 之间的轻量桥接边界。

## 决策

1. **共享底座，零重复存储：Server 侧通过 `VcpBridgeModule` 桥接 VCPToolBox。**
   - 长期记忆检索直连 `POST <vcpUrl>/v1/memory/search`（Bearer `memoryToken`），支持绑定日记本、语义召回条数 `k`、关联检索 `associate`、`coreTags`、`metaThinking` 及 `403` 自动降级与 `30s` 连续失败冷却熔断。
   - 日记写入/更新与跨端流水同步直连 `POST <humanToolUrl>/v1/human/tool`（Bearer `humanToolToken`）：
     - 长期日记调用 `DailyNote`（`create` / `update`），按 `agentName` 解析或锁定 `maid`/`folder` 归属并遵守 `autoDiaryEnabled` 策略；
     - 跨端流水调用 `OneRingBridge`（`list` / `read` / `record`），默认以 `frontendSource = "VCPDeck"` 写入共享流水。
   - 向量知识库与日记物理文件的权威仍属于 VCPToolBox，VCPDeck 不维护第二套向量索引或本地聊天流水副本。

2. **独立根密钥加密托管与严格边界防护。**
   - `VcpBridgeConnection` 存储连接地址与开关，`memoryToken` 和 `humanToolToken` 使用独立受管根密钥（`resolveManagedRootKeyPath({ subdir: "vcp-bridge", envVar: "VCP_BRIDGE_KEY_FILE" })` + AES-256-GCM）密文落盘；已有密文而根密钥缺失时 fail closed，绝不向 REST/SDK/MCP/前端明文回显 Token（仅返回布尔状态）。
   - 仅 `admin` 身份（非 `mcp-oauth`）可修改连接配置、管理 Token、执行探活与增删改 Agent 绑定角色；经认证的操作员及已获该 Profile 授权的 MCP 会话（静态 Key 与 `mcp-oauth` 对齐）均可经对应通道调用公开绑定视图查询、记忆检索、日记写入与 OneRing 读写（`mcp-oauth` 令牌仍受 `AuthGuard` 硬限在授权 `profileSlug` 的 `/api/mcp/:profile` 内，禁止直调 `/api/vcp-bridge/*` REST 与配置管理接口）。
   - **SSRF / 出口边界**：默认仅允许 `https:` 与本机回环 `http:`（`localhost` / `127.0.0.0/8` / `::1`）；内网 `http:` VCPToolBox 需管理员显式启用 `allowPrivateHttp`，链路层禁止自动跟随 HTTP 重定向并屏蔽云元数据网段（`169.254.0.0/16`、`fe80::/10`、`0.0.0.0`），并可选复用受管出站代理（ADR-0074）。

3. **与 MCP Gateway、分布式 ProjectForge 和 A2A Task 联动。**
   - `McpBuiltinProvider` 注册 `vcp_agents`、`vcp_memory_search`、`vcp_diary_write`、`vcp_onering_read`、`vcp_onering_sync` 五项内建工具，自动纳入 `lazy-meta` 懒加载目录。
   - **ProjectForge → OneRing 异步回写**：当 `ProjectForgeService.invoke` 成功执行 `SubmitReport` 时，若命中 `enabled && oneRingEnabled && autoSyncProjectForgeReport` 的 Agent 绑定，非阻塞异步向 `OneRingBridge` 追加一条精炼验收摘要（失败静默降级，绝不阻塞或影响工程操作结果）。
   - **A2A Task 启动前置人设与记忆召回（可选开启）**：新建 A2A Task 派发首轮 prompt 前，若对应 Agent 绑定配置了 `personaText`，注入 `<vcp_persona>` 角色人设副本；若开启 `autoSyncA2aTask`，在短超时预算内继续召回近期 OneRing 流水与 Top-K 记忆片段拼接至前导上下文（不篡改审计原文），桥接不可用时自动降级跳过。
   - **角色人设单向托管边界**：参考 `vcp-agent-studio` 同构模式，`VcpAgentBinding.personaText` 允许在控制面编辑、从本地文件或受控机（`file.read`）单向导入并清洗 VCPChat 标签后存库，不修改也不回写 VCPToolBox 源盘 `Agent/<name>.txt` 文件。

## 候选方案

1. **在 VCPDeck 内部自建独立 SQLite 日记表与流水表（不采纳）**：实现简单但脱离 VCPToolBox，无法与 VCPChat / Antigravity 共享已有记忆和向量检索能力，违背协作驾驶台统合多端的初衷。
2. **由某个 Client 节点代理本地访问 VCPToolBox（暂不采纳）**：VCPToolBox 作为核心记忆中枢通常随中心机或独立服务部署，经 Server 控制面统一鉴权、托管凭据与聚合联动（A2A / ProjectForge）更符合控制面收敛原则；若 VCPToolBox 仅暴露内网服务，可通过隧道/代理或同一宿主机对接。

## 后果

- **正面**：VCPDeck 与 VCPChat / Antigravity 共享 100% 一致的记忆体与短期流水，远端执行器提交的工程报告与 A2A 任务无缝融入同一条语义时间线。
- **代价与约束**：`packages/server` 增加了两个可选控制面配置表（`VcpBridgeConnection`、`VcpAgentBinding`），未配置连接时桥接功能处于未启用状态，不影响 VCPDeck 其余核心能力运行。

## 后续演化

- 在 Web 驾驶台（`packages/frontend`）补充「记忆与流水」页面与「VCP 桥接」管理员设置页（Phase 3）。
