# ADR-0087：VCPDeck 插件配置中心（Studio Config Center）与端侧自动发现闭环

- **状态**：Accepted
- **日期**：2026-12-25
- **关联**：[ADR-0077](./0077-vcp-memory-and-onering-bridge.md)、[ADR-0085](./0085-projectforge-local-direct-endpoint.md)、[ADR-0086](./0086-studio-core-and-dsh-plugin.md)

## 背景

在 Antigravity（`@vcpdeck/agy-plugin`）与 DeepSeek Harness（`@vcpdeck/dsh-studio`）双宿主体系落地后，新装宿主仍需手工填写默认 VCP 角色、默认用户名、Horon Remote URL/Key、Boot 策略、Jev 复筛模型、MCP 网关开关/Profile、本机 ProjectForge 开关等十余项配置，跨机复用成本高。

同时，本机 ProjectForge 回环服务虽已有 `~/.vcpdeck/projectforge/local-endpoint.json` 与 `pf:local-auth-sync`，但在跨系统用户、尚未收到 Socket 推送等边缘场景下缺少 Server 侧 `localPort` 能力上报与拉取兜底。

## 决策

1. **Server 单例配置中心（`StudioPluginConfig`）**
   - 在 `packages/server` 新增 `StudioConfigModule`，持久化全局 Studio 插件默认配置与版本号 `configVersion`。
   - `horonRemoteKey` 与 `jevApiKey` 使用 AES-256-GCM 加密存储（独立根密钥，环境变量 `VCPDECK_STUDIO_CONFIG_KEY_FILE`）。
   - `GET /api/studio-config` 对管理界面返回脱敏视图（`hasHoronRemoteKey`、`horonRemoteKeyMasked` 等）；`PUT /api/studio-config` 与 `POST /api/studio-config/push` 仅管理员可写。
2. **仅凭 `Server URL + CLI Token` 一键/自动拉取**
   - 新增 `POST /api/studio-config/pull`（已认证操作员可调）：支持传 `knownVersion` 做增量跳过；下发运行期配置，并联动 `ProjectForgeLocalAuthService.buildSyncPayload()` 附带集群统一 `pfLocalAuth` 兜底。
   - `@vcpdeck/studio-core` 提供 `saveDeckCliConnection()`、`pullStudioConfigFromServer()`、`pushStudioConfigToServer()`，供 AGY 与 DSH 共同复用。
3. **云端托管与端侧独占严格分层**
   - **云端同步**：`defaultActiveAgent`、`defaultUserName`、`accentByAgent`、`horonEnabled`、`horonRemoteUrl`、`horonRemoteKey`、`horonBootPolicy`、`jevBaseUrl`、`jevApiKey`、`jevModel`、`mcpGatewayEnabled`、`mcpGatewayProfile`、`pfLocalEnabled`。
   - **端侧独占（绝不被云端覆盖）**：本地 `dataDir`、`rules.db` 缓存、本地话题台账 `topics.json`、进行中的会话角色绑定 `sessionAgents`。
   - **覆盖保护**：环境变量优先于本地配置文件；自动拉取仅在 `server.configVersion > local.syncedConfigVersion` 或强制刷新时更新本地。
4. **ProjectForge Client `localPort` 上报**
   - `ProjectForgeCapabilityStatus` 扩展可选 `localPort?: number`，由 `@vcpdeck/client` 在 `ProjectForgeLocalServer` 启动后随能力上报；`resolveLocalEndpointUrl()` 在 `local-endpoint.json` 缺失时优先回退该 `localPort`。
