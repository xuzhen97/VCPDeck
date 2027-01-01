# ADR-0089：内置特化子 Agent 与纠错脚本固化沉淀机制

- 状态：Accepted
- 日期：2027-01-01
- 决策者：项目维护者
- 关联：[ADR-0049](./0049-retire-pi-dsh-integrations-and-focus-on-core-capabilities.md)、[ADR-0056](./0056-feature-registry-declared-contracts.md)、[ADR-0057](./0057-a2a-hub-and-backend-agnostic-task-model.md)、[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)、[ADR-0074](./0074-managed-outbound-proxies.md)、[ADR-0080](./0080-domain-event-bus.md)、[ADR-0081](./0081-notification-system.md)

## 背景

VCPDeck 已具备多机受控底座（Job/Files/Feature）、A2A 多轮任务契约（[ADR-0057](./0057-a2a-hub-and-backend-agnostic-task-model.md)）、MCP 懒加载网关（[ADR-0068](./0068-mcp-server-and-lazy-gateway.md)）与领域事件总线（[ADR-0080](./0080-domain-event-bus.md)）。然而在实际多端协作中存在两处明显断层：

1. **缺乏无外部 Agent 依赖的轻量异步子 Agent 引擎**：现有 A2A 依赖目标机预先安装并登录外部编码 Agent（`acp | cli`）。大量服务器、边缘机或低配节点不具备运行重型编码 Agent 的条件；同时，主 Agent（如 VCP 人设 Agent）若直接通过同步多轮工具调用执行长耗时运维或周期性信息流盯盘（X/B站更新等），极易遇到流式连接超时或撑爆主对话上下文。
2. **重复纠错成本高，缺乏“从探索到固化”的闭环**：当 Agent 在执行某类专项任务时经历多步排障、纠错并跑通脚本后，结果停留在一次性对话中；下次遇到相同任务仍需重新消耗大量 Token 探索，未能自动沉淀为带有版本、校验和与验证证据的确定性资产。

同时，我们明确放弃“通用前端应用商店”这一过重形态，避免将 VCPDeck 控制面复杂化为前端插件市场。

## 决策

1. **轻量级内置特化子 Agent（`adapter: "builtin"`），接入既有 A2A Task 体系**：
   - 在 VCPDeck Server 新增 **LLM 模型分级池**（`LlmModelProfile`，支持 `small | balanced | strong | local` 档位、`openai-compatible | anthropic` 协议、独立受管根密钥 AES-256-GCM 加密托管 API Key，及可选绑定 `OutboundProxy`）。
   - 新增 **特化子 Agent 规格**（`BuiltinAgentSpec`）与轻量持久化状态表（`BuiltinAgentState` KV），自动投影为 `AgentPlacement`（`adapter = "builtin"`），由 `BuiltinAgentRuntimeService` 执行异步 ReAct 循环。
   - **双作用域**：
     - `machine`：绑定指定 `targetClientId`，负责受控机长耗时巡检、排查、清理等；
     - `global`：无专属目标机绑定，配合低成本小模型、`scheduleCron` 定时调度（防重入）与 `BuiltinAgentState` 游标 KV，持续追踪外部信息动态、做语义初筛与摘要，并通过 `EventBus` / `Notification` 分级升级。
   - **异步巡查与中途纠偏（Steer）**：完全复用既有 `A2A SendMessage / GetTask / CancelTask` 契约，支持结构化进度快照、预算护栏（`maxSteps`、`maxDurationSec`、`maxToolOutputBytes`、`maxConsecutiveErrors`）、全局并发保护（默认上限 4）以及主 Agent 中途发送消息改变执行方向。

2. **不加重 VCPDeck Server（核心架构红线）**：
   - VCPDeck Server **绝不**在本机进程或容器内执行业务 Python/Node/Shell 脚本，也不在本机启动无头浏览器或缓存大体积抓取结果；
   - Server 仅运行受并发限流保护的轻量编排循环并持久化摘要与状态元数据；所有固化脚本（包括 `global` 作用域的信息流脚本）**必须**绑定并运行在用户指定的受控执行机 **Client**（`scriptRunnerClientId` / `runnerClientId`）受管目录内，不向 Client 下发 LLM API Key。

3. **纠错脚本固化沉淀闭环（`draft → verify → approve → active`）**：
   - 特化子 Agent 在探索与纠错成功后，可调用 `propose_solidified_script` 提炼脚本逻辑，生成不可变版本快照 `SolidifiedScriptVersion`（计算 `sha256`，初始状态为 `draft`）；
   - 系统自动将草案同步到目标执行机受管目录并通过 `Job (exec)` 以 **JSON stdin 传参**（严禁参数拼接入 shell 字符串）运行一次真实参数回放验证；
   - **审批门禁**：只有验证通过（`verifyStatus = passed`）的草案才允许由主 Agent（经 MCP 工具）或操作者在驾驶台显式审批转正（`status = active`）；
   - 转正后自动联动目标机的 `Feature` 目录（[ADR-0056](./0056-feature-registry-declared-contracts.md)），并自动作为该特化子 Agent 的快路径工具（`script__<slug>`）优先执行；若外部环境变化导致固化脚本失败，子 Agent 自动回退到纠错路径，修通后产出新版本重新验证审批；历史已验证版本支持随时回滚。

4. **与 ADR-0049 的边界**：
   - 本决策不复活已退役的 `AgentSession` / `AgentRun` 表或旧 Pi/DSH 耦合；所有运行时受既有 A2A Task、Job、File 与 MCP 鉴权/校验边界约束。

## 候选方案

- **通用应用商店 + 沙箱前端包**：过重，与 VCPDeck 控制面定位不符，维护成本高，否决。
- **在 Client 本机直接运行大模型推理循环**：需向远端 Client 下发 LLM API Key，无法支持 iStoreOS 等低配节点，且跨端观测割裂，否决。
- **将固化脚本直接在 VCPDeck Server 容器内执行**：会污染并加重中心控制面容器依赖（Python/浏览器等），违反 Server 轻量化原则，否决。
- **验证通过即自动转正生效（无人工/主 Agent 审批）**：存在将一次性临时脏脚本误固化为长期能力并同步至 `Feature` 的风险，采用「自动验证 + 显式审批转正 + 随时回滚」折中方案。

## 后果

- **正面**：主 Agent 可随时将长耗时任务或高频小模型盯盘下放给内置特化子 Agent，异步巡查与中途纠偏不再阻塞主会话；纠错经验沉淀为可回放、可回滚的确定性脚本资产，持续降低后续 Token 与时间开销。
- **代价与风险**：Server 新增 5 张控制面表与轻量定时调度循环；需通过并发池与预算护栏防止失控递归或无限循环；需确保固化脚本落盘与 `stdin` 传参防注入不越过既有 Client 权限边界。

## 验证与退出条件

- `shared` 契约与 `server` 单元测试全绿（覆盖密文托管、预算熔断、`steer` 纠偏、Cron 防重入、脚本验证审批门禁与回滚）；
- 真机或集成链路验证 `machine` 作用域长任务巡查、`global` 作用域定时小模型盯盘及 `propose → verify → approve → fast-path → rollback` 完整闭环。
