# 架构决策记录（ADR）

> 维护责任：架构维护者｜最后核验：2026-11-26

ADR 记录会长期影响系统结构、数据、协议、安全或运维的决策。ADR 一经 Accepted 不修改结论；后续变化用新 ADR supersede。

## 编号与状态

文件名：`NNNN-short-title.md`，编号四位递增。

状态：

- Proposed
- Accepted
- Deprecated
- Superseded by ADR-NNNN
- Rejected

## 模板

```markdown
# ADR-NNNN：标题

- 状态：Proposed
- 日期：YYYY-MM-DD
- 决策者：
- 关联：Issue/PR/文档

## 背景

问题、约束和驱动因素。

## 决策

明确、可执行的结论。

## 候选方案

各方案及未选择原因。

## 后果

正面、负面、风险、运维和迁移影响。

## 验证与退出条件

如何验证；何时应重新评估。
```

## 何时必须写 ADR

- 新运行组件、数据库、消息队列、存储或部署模型；
- 协议版本和破坏性兼容变化；
- 身份、授权、密钥或信任边界变化；
- 数据权威或状态机变化；
- Launcher/Release/备份恢复策略变化；
- 对长期成本有明显影响的第三方依赖。

小型实现细节和可轻易撤销的局部选择不需要 ADR。

## 当前决策索引

新增决策：[ADR-0070](./0070-offline-client-retirement-and-cleanup.md)（Accepted，2026-12-05）：离线 Client 引入退役（Retire）与零关联物理 Purge：`Client` 扩展 `retiredAt/retiredName/retiredByName/retireReason` 列；CAS 退役释放全局唯一别名并可选收敛 FRP/Agent/Feature/GitSSH/悬挂运行态（历史审计一律保留）；已退役机带合法 PSK 重连自动复活；按离线天数双段式批量 Prune；REST/SDK/驾驶台/CLI/MCP 全端入口。

上一批决策：[ADR-0065](./0065-istoreos-musl-procd-client.md)（Accepted，部分实施）：iStoreOS Client 采用 musl/procd/root 与持久状态目录，新增 Client-only 平台构件；局部扩展/取代 ADR-0012、0023、0027 的适用条款，现有 Windows/systemd 行为不变。iStoreOS 24.10.8 的 0.23.20 安装、procd-root 上线、干净卸载/重装与在线验收已通过；重启/冷启动及完整交付条件仍待验。

状态为 Rejected 或 Superseded 的行，其摘要仅描述历史决策，不代表当前实施目标。ADR-0049 批准退役方向，不表示当前代码已退出专用能力。

| ADR | 状态 | 决策 |
| --- | --- | --- |
| [0001](./0001-control-plane-and-outbound-clients.md) | Accepted | Server 中心控制面，Client 主动出站连接 |
| [0002](./0002-sqlite-prisma-control-plane.md) | Accepted | 当前控制面使用 SQLite + Prisma |
| [0003](./0003-separate-launcher-for-updates.md) | Accepted | 使用独立 Launcher 守护和回退业务进程 |
| [0004](./0004-typed-job-kernel.md) | Accepted（Pi Session 复用 Job 条款由 ADR-0041 替代） | Typed Job 作为可持久化远程操作内核 |
| [0005](./0005-shared-contracts-and-communication-channels.md) | Accepted | Shared 统一治理协议并按职责划分通信通道 |
| [0006](./0006-file-control-and-data-plane-separation.md) | Accepted | 文件传输的控制面与数据面分离 |
| [0007](./0007-client-owned-interactive-runtime.md) | Accepted（Pi 条款由 ADR-0049 退役；Terminal 保留） | 远程交互运行态驻留 Client，Server 最小持久化 |
| [0008](./0008-pi-session-job-and-run-lifecycle.md) | Superseded by ADR-0041 | 历史方案：Pi Session 使用稳定 Session Job 与独立 Run 身份 |
| [0009](./0009-trusted-operator-security-domain.md) | Accepted | 当前采用可信操作者单信任域 |
| [0010](./0010-client-owned-script-runtime-registry.md) | Accepted | 脚本执行迁移到 Client 持有的受控运行时注册表 |
| [0011](./0011-server-side-opaque-authentication-and-actor-context.md) | Accepted | 使用服务端 opaque Session/Credential 与可信 ActorContext |
| [0015](./0015-launcher-distributed-with-release.md) | Accepted | Launcher 随发布包分发，安装到 app-dir 外部稳定路径，不随业务版本覆盖 |
| [0016](./0016-release-archive-storage-provider.md) | Superseded by ADR-0019 | 历史方案：外部存储下载直连，但上传由 Server 转存 |
| [0017](./0017-cli-multi-environment-configuration.md) | Accepted | CLI 使用用户级环境注册表，项目配置只选择环境；严格优先级与 fail-closed 解析 |
| [0018](./0018-public-client-installer-and-pm2-supervision.md) | Accepted（Linux 部分由 ADR-0023、Windows PM2 部分由 ADR-0027 取代） | 提供公开可控的 Client 一键安装入口；系统级部署见后续决策 |
| [0019](./0019-direct-release-upload-to-external-storage.md) | Accepted | 外部 Storage Provider 的 Release 上传与下载数据面均直连，Server 只控制权限、会话、元数据和编排 |
| [0020](./0020-cli-dataplane-namespace.md) | Accepted（Pi 调用范围由 ADR-0049 退役；Terminal 保留） | CLI 复用 `/app` 数据面命名空间接入终端与 Pi 交互 |
| [0021](./0021-frp-dashboard-confirmed-mapping-lifecycle.md) | Accepted | FRP 映射以 Client 动作和 FRPS Dashboard 双重确认收敛 |
| [0022](./0022-release-artifact-and-launcher-retention.md) | Accepted | Release 审计与归档正文分离生命周期，Server 与 Launcher 按各自权威独立清理 |
| [0023](./0023-linux-system-client-and-root-equivalent-account.md) | Accepted（旧 PM2 回退迁移策略由 ADR-0027 取代；iStoreOS 例外见 ADR-0065） | Linux Client 使用 systemd 系统部署与 root 等价专用账户 |
| [0024](./0024-public-storage-share-capabilities.md) | Accepted | 使用长期 opaque capability 提供公开 Storage 分享，并以有效分享保护底层 File |
| [0025](./0025-windows-client-highest-privilege-logon-task.md) | Superseded by ADR-0027 | 历史方案：Windows Client 使用当前用户、PM2 与最高权限登录任务 |
| [0026](./0026-browser-client-webrtc-tcp-tunnel.md) | Superseded by ADR-0053 | 浏览器与 Client 使用 WebRTC 通用 TCP 隧道，ICE 直连优先并以 coturn 中继兜底 |
| [0027](./0027-system-level-client-installation-and-clean-migration.md) | Accepted（iStoreOS 扩展见 ADR-0065） | Windows 使用 SYSTEM 开机任务、Linux 保持 systemd/sudo-all；旧 PM2 保留身份后清理式迁移，并提示不合规 Client 人工升级 |
| [0028](./0028-windows-desktop-capture-engine-in-session-vnc.md) | Superseded by ADR-0053 | Windows 桌面查看复用交互会话内的 VNC 服务端作为抓屏引擎，不自建会话内捕获组件 |
| [0029](./0029-server-managed-isolated-pi-runtime.md) | Rejected（方向由 ADR-0048 否决） | Server 统一管理 Pi 配置/凭据/策略，Client 使用与用户原生 Pi 隔离的 VCPDeck Runtime，受信资源随 Client Release 发布 |
| [0030](./0030-pi-resource-bundle-and-tool-policy.md) | Rejected（方向由 ADR-0048 否决） | Pi Bundle 位于版本目录并由 Client 逐资源校验；工具策略默认拒绝、审批超时即拒绝；策略经进程内桥接传递，不落盘不进环境变量 |
| [0031](./0031-native-pi-session-explicit-import.md) | Rejected（ADR-0049） | 用户原生 Pi Session 的显式导入是唯一允许接触用户 Pi 的路径：只读、单向、只操作副本，源根不可覆盖，预览正文受限不落盘 |
| [0032](./0032-pi-web-renderer-vendoring.md) | Rejected（ADR-0049） | Pi Web 消息渲染层原样拷入 `packages/frontend/src/pi-web/`（vendored，MIT 随行）；Shared DTO 与渲染模型只经 Pi UI Adapter 翻译，移植子树零协议 import，上游手动 cherry-pick |
| [0033](./0033-pi-tool-approval-mode.md) | Superseded by ADR-0034 | Tool Policy 与 Execution Mode 分层：Approval 逐次审批、Auto 受策略自动执行、YOLO 跳过 Tool Policy 但只信任当前 Runtime 已加载工具；RuntimeSpec v4 / bridge v2 |
| [0034](./0034-pi-session-execution-mode-override.md) | Superseded by ADR-0049 | Server 保存 Session 覆盖，未覆盖跟随 Profile；Owner 空闲修改、每个 Run 固化模式且 Client fail closed；原三模式语义见历史正文 |
| [0035](./0035-pi-image-only-prompt.md) | Superseded by ADR-0049 | Pi Prompt 允许空文本仅当携带有效图片；Server 在接纳 Run 前校验，Client 再验证；不自动补词 |
| [0036](./0036-pi-sdk-single-file-and-shell-capability.md) | Superseded by ADR-0049（基础 shell 实现保留） | Pi SDK 以单文件产物发布（依赖 SDK 嵌入模块分支，扩展/插件运行时导入不依赖 node_modules）；Bash 不再作整机门禁，shell 由 VCPDeck 绝对路径解析并注入；探测失败不缓存且保留真实原因码 |
| [0037](./0037-server-managed-git-ssh-key-distribution.md) | Accepted（Pi 消费路径由 ADR-0049 退役；Job／Terminal 保留；分发身份门槛仍由 ADR-0038 取代） | Server 加密保存共享 Git SSH 私钥并向选定 Client 分发；Job/Terminal/Pi 使用受管密钥，TOFU 校验主机；可靠单机排除须 Git 服务撤钥及轮换 |
| [0038](./0038-git-ssh-distribution-under-shared-psk.md) | Accepted | 共享 PSK 下选定 Client ID 仅为运维分发范围，不构成每机身份认证；泄漏按整套 Git 密钥失陷处置 |
| [0039](./0039-pi-two-mode-execution.md) | Superseded by ADR-0049 | 删除逐工具三桶，采用 supervised/automatic；保留 Session 覆盖与 Run 固化，旧受限配置显式确认迁移 |
| [0040](./0040-pi-extension-web-interaction.md) | Superseded by ADR-0049 | 受信扩展命令复用 Owner/Run 控制；网页提供有限 UI 与 Client 内存状态恢复，不支持任意 TUI、Session 替换或 Runtime reload |
| [0041](./0041-agent-session-run-and-audit-separation.md) | Superseded by ADR-0049（不恢复 Pi Session Job） | Agent Session、Run 摘要与会话操作审计独立于 Job；移除会话完成语义，保留最小审计与精确 Run 对账 |
| [0042](./0042-standard-pi-community-extensions.md) | Superseded by ADR-0048 | 以官方 Pi 扩展 API 与包声明为标准，社区扩展及依赖锁定版本随 Client Release 统一交付；dev/release 共用构建输入，保留资源门控与有限网页兼容边界 |
| [0043](./0043-project-local-pi-resources-unconditional-trust.md) | Superseded by ADR-0049 | 项目本地 Pi 资源（`.pi/`、`.mcp.json`、skills、prompts、context 文件）无条件生效，不引入 policy/审批；全局 `~/.pi` 仍零占用；允许读机器全局 MCP 配置作为显式例外 |
| [0044](./0044-pi-bundle-tree-delivery-and-verification.md) | Superseded by ADR-0048 | Bundle 资源升级为单文件/目录树判别联合，以确定性 `treeSha256`（含 mode、不跟随符号链接）覆盖目录全部内容；协议升 v2；构建期剔除宿主模块并按平台裁剪原生 |
| [0045](./0045-central-pi-and-native-agent-environments.md) | Superseded by ADR-0049 | 中央 Pi 为可选操作者，目标机 Pi/DSH 使用自身原生环境（非用户个人配置）；Client 退出 SDK/Bundle 管理，人和 Agent 共用原生 TUI/Web，替代路径验收后退役旧体系并保留历史 |
| [0046](./0046-independent-session-host-and-client-restart-survival.md) | Superseded by ADR-0049 | 通用会话宿主独立持有工作进程与 PTY，**接入层断开不中断工作**（页面关闭/Server 断线/Socket 重连）；Client 重启或更新中断工作可以接受，但必须如实上报中断并提供会话接续路径，不得伪装仍在运行 |
| [0047](./0047-dsh-web-access-via-authenticated-reverse-proxy.md) | Superseded by ADR-0049 | DSH 保持 loopback-only，由宿主内受认证反向代理（含 WebSocket upgrade）统一对外；不关闭 DSH 自身 Host/Origin 与 Cookie 校验，双层认证互不替代 |
| [0048](./0048-client-slimming-and-pi-feature-surface-on-server.md) | Superseded by ADR-0049 | **Client 瘦身**：Pi 功能面的权威在 Server；Client 退为通用能力底座（不内嵌 Pi SDK、不交付 Bundle）；目标机 Pi/DSH 由环境自带，Client 只按 Server 下发的明确命令启动/接入/停止；交互进程与 DSH 反代仍驻目标机；Server 通用能力对外开放给外置 Agent（沿用 CLI/插件面）；先可用、再切换、最后删除 Client 侧实现 |
| [0049](./0049-retire-pi-dsh-integrations-and-focus-on-core-capabilities.md) | Accepted（2026-10-12，尚未实施） | 退出 Pi／DSH 专用集成与新增 session-host；同步精简页面，保留基础能力与通用 CLI／SDK；不迁移或重建 Agent 体系，不默认销毁历史数据或卸载外部程序 |
| [0050](./0050-dsh-skill-cli-consumption.md) | Accepted（2026-10-13，尚未实施） | DSH 通过同仓库、同 Tag 的轻量 bundle 注册共用 Skill，复用预构建 CLI 消费基础能力；不恢复 Agent 托管体系 |
| [0051](./0051-release-client-catch-up-retry.md) | Accepted（2026-10-14，尚未实施） | 客户端补更失败分级（瞬时／永久），Server 为唯一重试所有者并按递增退避有限重试；新增周期对账作为第二驱动力，与注册钩子共用互斥入口；人工重试兜底并补齐 CLI 可见性 |
| [0052](./0052-cli-direct-bearer-token-storage.md) | Accepted | 修订 ADR-0017 第 2 条，允许在受权限保护的用户级 config.json 中直接存储 Bearer Token，废除环境变量间接引用，并在输出中默认脱敏 |
| [0053](./0053-retire-p2p-tunnel-and-browser-remote-desktop.md) | Accepted | 退役 P2P 隧道与浏览器远程桌面（含 coturn 与「网络」设置），删除 `TunnelConfig` 存储；网络暴露统一走 FRP，退役入站字段按兼容规则容忍并丢弃 |
| [0054](./0054-job-log-event-chain.md) | Accepted | Job 诊断采用可持久化事件链（`JobLogEvent` 表，每 Job 200 条上限、30 天 TTL）；新增 `job:log` 相位事件并校验归属与限流；Job 日志统一为带 jobId 的 JSONL 并与事件同点双写；只做 Job 维度读取，不做跨 Job 检索与输出体积治理 |
| [0055](./0055-client-operator-annotations.md) | Accepted | Client 新增 Server 持有的操作者注解（公网地址声明 + 备注），与 Client 上报事实分离，注册不得覆盖；仅作说明性元数据，不参与授权，也不构成连通性保证 |
| [0056](./0056-feature-registry-declared-contracts.md) | Accepted | 新增 Server 持有的「功能条目」：绑定 host Client，用 `scope`（generic/machine）表达能否换机器；`status` 是意图、验证结果是证据，`active` 只能由成功验证产生；验证由调用方执行、Server 只记账，不代理执行、不后台探测、不建模网络可达性 |
| [0057](./0057-a2a-hub-and-backend-agnostic-task-model.md) | Accepted | 以 A2A v1.0 作为跨 agent 任务契约；Task 独立于 Job 与 attempt，支持多轮 Turn；ACP 为多轮执行主路径、CLI/Job 兜底；Server 持有 placement Registry、Task/Audit 事件链与偏差检查，不默认镜像正文 |
| [0058](./0058-remote-dev-session.md) | Superseded by 0060 | Remote Dev Session 作为跨机人机会话域，独立于 A2A Task/Job/Terminal；复用 ACP Host、PTY、Files，新增 session 级认证隧道与 TCP forward，HTTP preview 仅作便利路径；Server 只存元数据/轻量审计，不存正文 |
| [0059](./0059-remote-dsh-webui-channel.md) | Superseded by ADR-0061 | 远程 DSH WebUI 作为跨机开发台：以 FRP 暴露目标机 `dsh web`（`--public-url` + `--trusted-host` 为硬约束、仅私网可达）并经 DSH 插件做机器目录与入口，`dshWebUrl` 登记表提供链接；VCPDeck 反代 `/dsh/<clientId>/` 降为 v2 升级路径；RDS 已于 0060 退役，agent 任务改由 A2A 承担 |
| [0060](./0060-retire-rds-consolidate-a2a.md) | Accepted | 退役 Remote Dev Session：删四张表与全套代码，agent 任务统一到 A2A Task（CLI/SDK/JSON-RPC 三入口）；会话级临时隧道一并移除且不再重建，端口暴露统一走 FRP；旧 Client 的 RDS 上报字段保留解析 |
| [0061](./0061-retire-remote-dsh-webui.md) | Accepted | 退役远程 DSH WebUI 通道：删 Shared 契约、Server `dsh-web` 服务与端点、Client 宿主与 `dsh-web` capability、SDK 4 个方法、前端 `/develop` 页与机器「开发」tab、`plugins/dsh-vcpdeck` 插件，以及 `Client` 的 5 个 `dshWeb*` 列；不提供替代品，跨机人工开发回到直接连目标机 + 已有 FRP；ACP 的 `agentId=dsh` 不受影响 |
| [0062](./0062-tailnet-job-network-under-existing-architecture.md) | Accepted（已实现，真机安装/入网待验收） | 沿用现有架构管理官方 Tailnet：手动导入 Auth key、Windows/Linux 检测并按需安装、密钥受控交付与独立网络摘要；指定 Job 显式访问私网，不替换既有通信链路、不增加全局选路 |
| [0062](./0063-content-addressed-release-artifacts.md) | Proposed | 发布构件采用内容寻址增量与逐文件完整性清单：full zip 保持旧格式，同一管线额外产出 ≤3 个 delta 包与清单签名；Launcher 用本地历史版本目录硬链接复用未变文件、逐文件校验后组装，失败降级 full；旧 Launcher 忽略新字段继续走 full，过旧版本明确拒绝；不修改 ADR-0012／0019 的结论，仅扩展其构件与完整性契约；上传侧增量留阶段二 |
| [0064](./0064-tailnet-explicit-uncertain-credential-reuse.md) | Accepted | Tailnet `uncertain` 凭据在操作者逐次显式确认后允许重试：仅限 `declaredReuse=reusable`；确认字段 `allowUncertainReuse` 进入 Shared 解析器并拒绝非布尔值；状态机只扩一条 `uncertain → reserved` 条件边，不新增自动回 `available` 的路径；审计落在 Job 载荷与凭据的 `reservedJobId`/`issuedAt` |
| [0066](./0066-privileged-remote-files-and-preview.md) | Accepted | 跨平台默认超管远程文件管理：Linux 非 root 节点经同入口 `sudo -n --fs-helper` stdio 帧协议提权（Windows/iStoreOS 进程内直调）；Client 端关键路径硬保护红线 + 平台分级轻确认；读写正文内存暂存不落 SQLite；编辑保留属主权限与并发写保护；新增大日志 Range 尾查与受鉴权富媒体安全预览 |
| [0067](./0067-universal-release-and-target-side-dependencies.md) | Proposed | 两阶段收敛单一 `universal` 发布包与目标机依赖缓存：阶段 1（`0.25.0`）先交付 esbuild minify、移除未用 `frps`/重复 `.gz`/多余 `.d.ts`/`.js.map`/跨平台 `@libsql` 绑定、CLI 跨文件 3 路增量并发上传（单文件分片因阿里云盘 `PartNotSequential` 按序直传）与多 Client 并发推送（`markClientState` 每版本串行锁防竞态）、按最小 `size` 选 delta，并在 Launcher/Client 休眠接入 `universal-layout`、`deps-cache` 与 `launcherFeatures` 能力上报；阶段 2（全集群 Launcher 就绪后）切换默认 `--layout=universal` 单包与 Server `npm ci` 共享缓存 |
| [0068](./0068-mcp-server-and-lazy-gateway.md) | Accepted | VCPDeck 内置 `McpModule` 同时作为 MCP Server（`/api/mcp/:profile` Streamable HTTP）与懒加载 MCP Gateway（V1 聚焦 `Tools`、先接入 `builtin`/`streamable-http`/`sse`）：复用既有 Bearer Token 单信任域与独立 AES-256-GCM 根密钥，默认 `lazy-meta` 4 元工具 + Schema 瘦身 + 输出防爆，并提供 `vcpdeck mcp stdio` 桥接旧客户端 |
| [0069](./0069-release-scope-server-only.md) | Accepted | Release 新增显式作用域 `scope: "all" | "server-only"`（默认 `all`）：`server-only` 发版在 Server 自更新完成后直接进入 `done`、跳过全部 Client 推送并拒绝 `retryClient`；`isCatchUpTarget` 排除 `server-only`，使离线补更与 `OUTDATED` 保持锚定在最近一次 `all` Release，零破坏既有 Client/Launcher 协议 |
| [0070](./0070-offline-client-retirement-and-cleanup.md) | Accepted | Client 退役/收尾生命周期：expand-only 新增 4 个退役列与复合索引；CAS 退役（仅离线机）释放唯一别名并事务收敛活跃占用（`cleanupResources` 显式门，历史审计保留）；已退役机重连自动复活、可 `restore`；按离线天数双段式批量 Prune（单进程互斥）；11 张历史引用表全 0 才允许物理 Purge；`GET /api/clients?status=` 过滤与 retire/restore/prune/purge 全端入口（REST/SDK/Web/CLI/MCP） |
| [0071](./0071-server-managed-release-signing-and-build-assets.md) | Accepted | Server 数据根托管发布签名私钥（`signing.key`）、受锁 `musl-pty` 缓存与最近 3 版增量基线清单；受 CLI Key 保护的远程签名与构建资产同步接口，保留本地私钥离线兜底，存量 Launcher 零升级无缝衔接 |
| [0072](./0072-encrypted-token-custody-for-reveal.md) | Accepted | 修订 ADR-0011：访问 Token 使用独立根密钥（`data/auth/token-secret.key`）AES-256-GCM 加密托管 `Credential.encryptedToken`；列表仅返回 `canReveal`，仅本人 Web 登录会话可经 `POST /api/auth/tokens/:id/reveal` 按需查看与复制（已撤销记录保留密文，历史仅哈希记录不可查看） |
| [0073](./0073-mcp-server-local-stdio-upstreams.md) | Accepted | 增量扩展 ADR-0068 支持 Server 本机 `stdio` MCP 上游与内建自助配置：零改表复用 `configJson` 与 AES-256-GCM 凭据加密，按需懒启动 + `inFlight` 保护 + 进程树清理，最小安全白名单环境变量隔离，仅 `admin` 可配置且受 `VCPDECK_MCP_STDIO_ENABLED` 控制 |
| [0074](./0074-managed-outbound-proxies.md) | Accepted | 受管出站代理池与外部读取复用：支持 `http`/`https`/`socks5`（远端域名解析 `socks5h`），纯 Node 标准库实现并独立根密钥加密密码；列表默认脱敏 + `no-store` `POST /resolve` 供外部程序/CLI/SDK 复用（拒绝 `mcp-oauth` 令牌）；整个 MCP 链路（远程上游、`stdio`、Google OAuth2）可选绑定代理 |
| [0075](./0075-mcp-oauth2-dcr-and-google-login.md) | Accepted | MCP 网关支持标准 OAuth 2.1 / DCR 与可选 Google OAuth2 登录：RFC 9728/8414/7591/8707 + PKCE `S256`，仅在 `/api/mcp/:profile` 返回 OAuth 质询；`vcp_oa_` 受限令牌与 Cookie/`vcp_` 双轨隔离；授权页支持本地账密与可选经受管代理的 Google 登录 |
| [0076](./0076-distributed-projectforge-control-plane.md) | Accepted | 分布式 ProjectForge 托管与控制面总控路由：Client 零配置开箱托管独立 ProjectForge 运行时与 `~/.vcpdeck/projectforge/projectforge.db`，Server 总控鉴权、强注署名、`/client` 专线 `pf:request`/`pf:response` 转发、轻量跨机工程投影 `ProjectForgeProjectIndex`（`(clientId, projectId)` 复合定位）与最小审计，经 REST/SDK/CLI/MCP 统一暴露 |
| [0077](./0077-vcp-memory-and-onering-bridge.md) | Accepted | VCPToolBox 记忆与 OneRing 控制面桥接：Server 侧 `VcpBridgeModule` 经独立根密钥 AES-256-GCM 托管凭据对接 `/v1/memory/search` 与 HumanTool（`DailyNote` / `OneRingBridge`），暴露 MCP 工具并实现 ProjectForge `SubmitReport` 异步回写 OneRing 与 A2A Task 启动记忆/流水召回 |
| [0078](./0078-local-client-awareness.md) | Accepted | 工作机本机 Client 感知：分离零秘密 `public-client.json` 与受锁 `launcher.env`，Client 采集 OS `machineFingerprint`（SHA-256）上报并由 Server 投影，CLI/MCP/agy-plugin 按严格优先级解析并支持 `self`/`@local`（多命中 Fail-Closed），Frontend 提供浏览器级「设为本机」标记 |
| [0079](./0079-browser-hook-extension-for-gemini-web.md) | Accepted | 面向 Gemini Web 原生 MCP 的极薄浏览器 Hook 扩展（`packages/browser-bridge`）：与 Gemini 自定义应用双轨分工，仅补齐 `SessionStart` / `PreInvocation` / `TurnEnd` 三段确定性生命周期 Hook 与气泡定界折叠；抽纯共享内核到 `@vcpdeck/shared`，Service Worker 独占静态 Bearer（按需单域权限），严格多会话防串台、历史页防重放与 Fail-Open，零 GPL 传染且不入 Release 通用包 |
| [0085](./0085-local-projectforge-direct-bridge.md) | Accepted | 本机直连 ProjectForge 通道与 Server 统一认证凭证：Client 暴露仅限 `127.0.0.1:28765` 的 ProjectForge 回环 HTTP 服务（共享单 `ProjectForgeHost` 零锁冲突、拒绝 `Origin` 跨域、离线写入重连自动同步）；Server 加密托管全集群统一 Token 并通过 `pf:local-auth-sync` 下发至全部在线 Client 缓存 |
| [0086](./0086-studio-core-and-dsh-plugin.md) | Accepted | 抽离跨宿主共享内核 `@vcpdeck/studio-core`（VCP 人设/记忆/OneRing、纯 TS `node:sqlite` Horon 引擎、MCP 网关桥接与多宿主冲突检测）供 AGY/DSH 共用；新增 DSH 原生全功能 Cordis 插件 `@vcpdeck/dsh-studio`（热插拔工具、全生命周期钩子、4 技能提供者、右侧栏 React 5 页签面板），按宿主隔离运行态并共享底层凭据，可替代 DSH 旧 `horon-harness`、旧 `vcpdeck` 插件及两条外部 MCP |
| [0087](./0087-studio-config-center.md) | Accepted | VCPDeck Server 新增插件配置中心（`StudioPluginConfig` 单例加密存储、版本增量同步、`POST /api/studio-config/pull` 仅凭 `Server URL + CLI Token` 一键配置全端）与本机 ProjectForge `localPort` 上报及集群 Token 兜底闭环 |
| [0089](./0089-builtin-specialized-agents-and-script-solidification.md) | Accepted | 新增内置特化子 Agent（`adapter=builtin`，双作用域 + 分级 LLM 模型池 + Cron 定时盯盘 + 轻量状态 KV + 预算护栏与中途 Steer）及纠错脚本固化沉淀闭环（Client 受管执行、`draft → verify → approve → active`、不可变版本回滚与 Feature 联动） |
