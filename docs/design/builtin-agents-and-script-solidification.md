# 内置特化子 Agent、模型分级池与纠错脚本固化

- **状态**：Current
- **适用版本**：`0.47.0` 及以上（含 `0.47.1` `reasoningEffort` 与 `0.47.2` 驾驶台编辑/删除支持）
- **决策依据**：[ADR-0089](../adr/0089-builtin-specialized-agents-and-script-solidification.md)
- **维护责任**：核心控制面与 Agent 编排负责人
- **最后核验**：2027-01-02

---

## 1. 问题与非目标

### 1.1 解决的问题

1. **主 Agent 派活给轻量专项工人**：让上层主 Agent（如 VCP / Antigravity / DSH）可以把长耗时排障、机器专项巡检或跨网定时盯盘任务委托给 VCPDeck 内置的特化子 Agent（`adapter: "builtin"`），统一走 A2A Task 观测、中途纠偏（Steer）与异步结果回收。
2. **Server 轻量化红线**：盯盘、抓取、脚本执行绝不在控制面 Server 本机运行，必须严格卸载到指定执行机 Client。
3. **经验固化沉淀**：避免小模型每次从零试错浪费 token 与耗时；一旦某段逻辑纠错跑通，通过受控流程沉淀为可复用的固化脚本（`script__<slug>`），并同步至 `Feature` 目录。

### 1.2 非目标

- 不建设通用沙箱容器市场或第三方应用商店；
- 不在 Server 本机执行任何用户/Agent 业务脚本；
- 不在 Client 侧保存明文 LLM API Key。

---

## 2. 总体架构与「调度池」协同关系

```mermaid
flowchart LR
  Scheduler["BuiltinAgentSchedulerService (30s Cron 轮询 / 防重入)"] -->|命中分钟桶| A2A["A2A Task 队列 (adapter=builtin)"]
  Manual["主 Agent / 驾驶台手动触发"] --> A2A
  A2A --> Runtime["BuiltinAgentRuntimeService (全局并发池 + 预算熔断)"]
  Runtime -->|主模型| PoolMain["LlmModelProfile: small / local"]
  Runtime -->|连错自动升档| PoolFallback["LlmModelProfile: balanced / strong"]
  Runtime -->|script__slug + SHA-256 校验| Client["指定执行机 Client (JobType.EXEC mode=script)"]
  Runtime <-->|游标去重 KV| State["BuiltinAgentState"]
  Runtime -->|异常升级 / 主动汇报| Notify["NotificationService + EventBus"]
```

### 2.1 三层“池化”职责分工

| 层次 | 载体 | 核心职责与约束 |
| --- | --- | --- |
| **算力供给与容灾池** | `LlmProviderModule`（`LlmModelProfile`） | 按 `small / balanced / strong / local` 分级托管推理端点；支持 `openai-compatible` 与 `anthropic` 协议、出站代理绑定与可选思考级别 `reasoningEffort`（`none / minimal / low / medium / high / xhigh`）。API Key 使用独立根密钥（`data/llm-provider/root.key`）AES-256-GCM 加密落盘，绝不下发 Client。 |
| **全局并发与预算闸门** | `BuiltinAgentRuntimeService` | 所有内置特化子 Agent 共享 Server 侧全局并发上限（默认 `4`）；单个任务受 `budget`（`maxSteps`、`maxDurationSec`、`maxToolOutputBytes`、`maxConsecutiveErrors`）约束，并在连续出错达到阈值时自动切换至 `fallbackModelProfileId`。 |
| **定时触发与防重入总线** | `BuiltinAgentSchedulerService` + `A2aService` | 调度器每 30 秒按 Server 本地时区匹配 5 段 Cron 表达式；同一分钟桶仅触发一次，若对应 Agent 仍有 `submitted / working / input-required` 在途任务则跳过本轮，防任务堆积。所有触发最终统一投影为 A2A Task。 |

---

## 3. 核心设计边界

### 3.1 双作用域模型（`machine` vs `global`）

- **`machine`（机器专项）**：必须绑定 `targetClientId`，默认可访问该机器的受控命令、文本读取与 `Feature` 目录；A2A 投射为绑定机器的 Placement。
- **`global`（全局盯盘）**：`targetClientId = null`，适合跨站信息流、仓库上游监控、多源动态摘要等无特定目标机归属的任务；推荐配置 `scriptRunnerClientId` 指定网络可达且稳定的 Client 承担固化脚本执行。

### 3.2 纠错脚本固化闭环（`draft → verify → approve → active`）

1. **提议草案（`draft`）**：子 Agent 在 ReAct 中跑通稳定逻辑后调用 `propose_solidified_script`（或由操作者/主 Agent 经 MCP/REST 提交）。
2. **受控回放验证（`verify`）**：Server 不执行脚本，而是下发 `JobType.EXEC (mode="script", shell=false)` 到 `runnerClientId`，由 Client 引导器将源码落盘至受管目录 `~/.vcpdeck/solidified-scripts/<agentSlug>/<scriptSlug>/v<ver><ext>`、校验 SHA-256 并以 JSON `stdin` 传参执行。
3. **审批门禁（`approve`）**：仅 `verifyStatus === "passed"` 的版本允许审批转正为 `active`；转正时同步创建/更新对应机器的 `Feature` 条目（`ft_*`），并向所属子 Agent 注入快路径工具 `script__<slug>`。
4. **不可变版本与回滚**：每次迭代生成递增的不可变 `SolidifiedScriptVersion`；线上异常时可秒级回滚至任意已验证历史版本，或一键 `deprecate` 下线。

### 3.3 状态游标与通知必达纪律

- `BuiltinAgentState` 为每个子 Agent 提供持久化 KV（如 `last_notified_sha_<Repo>`）。
- 推荐工作流：**拉取脚本 → 读取基线 → 比对变化 → 发送通知 → 仅在通知发送成功后写入新游标**；若某次拉取或通知投递失败，不推进游标，配合多窗口兜底 Cron（如 `0 7,8 * * *`）即可在下个窗口自动补推且不重复刷屏。

---

## 4. 状态机与失败路径

### 4.1 固化脚本状态机

- `draft` →（验证通过 + 人工/主 Agent 审批）→ `active`
- `active` →（提交新版本验证并审批）→ `active`（切换 `activeVersion`）或 `rollback` 回退历史版本
- `draft | active` → `deprecate` → `deprecated`

### 4.2 常见失败路径与兜底

| 故障场景 | 处理机制 |
| --- | --- |
| 主模型所在机器离线、冷启超时或连续报错 | 达到连续错误阈值后，Runtime 自动切换至 `fallbackModelProfileId`（如云端 `balanced` 模型）续跑当前轮。 |
| 固化脚本访问外部站点偶发超时 / 5xx | 建议在固化脚本内实现指数退避重试与单目标隔离容错；执行前仍经 Client SHA-256 校验，防文件被篡改。 |
| 执行宿主机缺乏全局 `node` PATH | 固化脚本引导器默认通过 `executable: "node"` 启动，需确保执行机 `PATH` 可解析 `node`（或软链 Client 内置 Node 运行时至 `/usr/local/bin/node`）。 |
| 任务超步数、超时或完全失败 | 触发预算熔断，Task 置为失败态并依 `escalationPolicy` 推送 `EventBus` 事件与通知渠道告警。 |

---

## 5. 安全、隐私与运维

- **密钥隔离**：模型池 API Key 与出站代理凭据仅存服务端加密库，Client 与前端仅见脱敏掩码（`sk-****`）。
- **零命令注入**：固化脚本参数统一通过 `stdin` JSON 传递，`shell: false` 禁止 Shell 拼接注入。
- **权限分离**：模型分级池增删改限 `admin`；特化子 Agent 与固化脚本审批需有效操作者身份并全量落盘审计日志。
- **全端入口**：
  - WebUI：「设置 → 模型分级池」、「Agent 任务 → 特化子 Agent / 脚本沉淀」（支持新建、编辑、停启用、删除、KV 查看与中途纠偏）；
  - MCP `builtin://vcpdeck`：提供 14 个模型池 / 特化子 Agent / 固化脚本工具；
  - SDK：`sdk.llmProviders`、`sdk.builtinAgents`、`sdk.solidifiedScripts`。

---

## 6. 关联文档

- 长期决策记录：[ADR-0089：内置特化子 Agent、模型分级池与纠错脚本固化](../adr/0089-builtin-specialized-agents-and-script-solidification.md)
- 领域模型与状态机：[domain-model.md](../domain-model.md)
- 协议与 REST 接口：[protocols.md](../protocols.md)
- 远程执行边界：[remote-execution.md](./remote-execution.md)
