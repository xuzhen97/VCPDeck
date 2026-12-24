---
name: horon-reflex
description: 当你需要把靠自觉记不住的规矩、二次重犯的毛病或高危动作前置检查做成自动触发的 Horon 膝跳反射（sensor 提醒、logic 组合/抑制、guard 工具门禁）或排查门禁拦截原因时，阅读此说明书。
---

# Horon 膝跳反射与门禁电路指南（Antigravity MCP 版）

`plain` 节点只有你动手前想起来读才生效；习惯性失误发生时，你往往意识不到自己正在犯错。**决定一条经验写 `plain` 还是搭电路，只看一件事：下次那个时刻再来时，你会主动先查笔记吗？不会，就立刻搭成电路。**

---

## 1. 什么时候必须立刻搭电路

1. **正要承诺“下次一定注意”或用户交代“以后遇到 X 先做 Y”**：只要该时刻有外部信号（用户消息、工具调用、工具报错、自己回复语句），直接做成 `sensor` 或 `guard`。
2. **同类错误已经记过不止一次，或用户指出“说过好几遍了”**：说明纯文本笔记拦不住你，当场升级为反射电路。
3. **跨会话的长期目标或严格先后顺序**：用 `permanent` 传感器 + `AND` / `OR` / `CHAIN` 建模阶段依赖。
4. **现有提醒误报或门禁误伤**：用 `horon_cli(args=["read_hook", "<节点>"])` 检查并修正规则。

---

## 2. 四种角色与电路约束

| 角色 | 必填参数 | 可挂载 | 电位来源 |
| :--- | :--- | :--- | :--- |
| `plain` | 无 | 无 | 恒为 0 |
| `sensor` | `--lifespan turn\|session\|permanent` | `turn`/`session` 可挂 `sensor_hook` 与 `on_fire` | `turn`/`session` 由 Hook 自动点亮；`permanent` 手动 `set <id> active 0\|1` |
| `logic` | `--activation-rule "A & B"` / `"A \| B"` / `"A → B"` / `"A"` | `on_fire`、被 `inhibition` 抑制 | 拓扑实时派生（不可手动 `set active`） |
| `guard` | `--activation-rule "..."` | 必须挂 `tool_guard`；可挂 `on_fire`、被抑制 | 拓扑实时派生（`PASS` 放行 / `BLOCKED` 拦截） |

> **关键约束**：
> - `CHAIN` 必须使用 Unicode 箭头 `→`（不接受 `->`），进度按当前会话追踪。
> - **「A 发生而 B 未发生」**（如“说了记住但没调写入工具”）：`logic` 规则写单前置 `"A"`，再用 `add B inhibition <logic>` 把 `B` 接为抑制源（`UNLESS` 是只读显示语法，不能写进 `--activation-rule`）。
> - `on_fire` 动作总字节数上限 900 B（UTF-8），写法 `'{"notify": "简短行动提示"}'`。
> - 命名要求：传感器/逻辑用大白话写清具体事件或做法（如 `工具输出中出现TimeoutError`、`说了记住但没调用写入工具`）；守卫固定叫 `放行 + [具体操作]`（如 `放行强制推送远端分支`）。

---

## 3. 事件类型与 Antigravity 宿主工具名对照表

### 四类 `sensor_hook` 事件
- `user_message`（`PreInvocation`）：用户发来新消息时匹配正文，在模型回复前注入提醒。
- `model_message`（`PostInvocation`）：模型刚吐出回复文本时匹配；命中发火时触发 `force_continue` 当场拉回纠偏。
- `tool_call`（`PreToolUse`）：工具执行前匹配工具名与参数 JSON；支持可选 `--jev` 复筛。
- `tool_result`（`PostToolUse`）：工具返回后匹配工具名与错误+输出文本；提醒进入队列并在下一跳或 `Stop` 送达。

> `tool` 正则做**整串区分大小写匹配**（`fullmatch`）；`match-pattern` / `args-pattern` 对整串 JSON 或文本做**忽略大小写子串搜索**（`search`）。Windows 路径在 JSON 中为双反斜杠 `\\`，匹配路径建议用 `foo.*bar` 而非硬写反斜杠。

### Antigravity 宿主工具名与参数字段速查

| 能力 | Antigravity 工具名（`--tool`） | 参数 JSON 关键字段 | 备注 |
| :--- | :--- | :--- | :--- |
| 执行终端命令 | `run_command` | `CommandLine` | 查具体命令如 `git push`、`rm ` |
| 编辑 / 写文件 | `edit_file\|write_file` | `Path`、`Target`、`Replacement`、`Content` | 拦截或提醒改特定文件 |
| 读文件 | `read_file` | `Path` | 记录“本会话已读某规范”（`session` sensor） |
| 网页搜索 | `search_web` | `query`、`domain` | — |
| Lazy MCP 工具（如 `horon_cli`、`vcp_diary_write`） | `mcp__vcpdeck-studio__horon_cli` 或 `call_mcp_tool` | `Arguments`、`ToolName`、`ServerName` | 插件已自动把 `call_mcp_tool` 与 `mcp_<server>_<tool>` 归一化为跨宿主标准名 `mcp__<server>__<tool>`，按标准名写可跨宿主通用 |

- 仅针对 Antigravity 内置工具（如 `run_command`、`edit_file`）写的规则，推荐加 `--adapter antigravity`。
- 针对 MCP 工具按 `mcp__<server>__<tool>` 写的规则，可省略 `--adapter` 跨宿主复用。

---

## 4. Jev 语义复筛使用边界

挂了 `--jev "<是非题>"`（可重复传多题）的传感器，先用正则初筛，命中后再由 Jev 按意思复核（概率 ≥ `--jev-threshold`，默认 `0.5` 才点火；未配 Key 或超时自动降级按正则点火）：
- **擅长**：内容与事实检测（有没有泄露真名/密钥、是不是真的用户授权、是不是真的在承诺记住而不是转述/讨论代码）。
- **不擅长**：模糊语气/情商揣测。
- **出题纪律**：写清谁对谁说、要判定什么、明确排除转述/否定/提问；必须配收窄正则，禁用 `".*"` 全量轰炸。

---

## 5. 被守卫拦截时的处理与本地诊断

1. **先诊断，严禁造假**：直接调用 `horon_cli(args=["compile", "--target", "<守卫名>"])`（可加 `"--assume", "<传感器名>"` 推演假设点亮后是否导通）。插件会自动在本机 `rules.db` 当前会话上跑零副作用的 `SAVEPOINT` 逆推，输出完整依赖树。
2. **缺前置补前置**：先做完缺失步骤（例如先读规范、先跑测试、先请用户确认）。
3. **规则误伤或过时**：调用 `horon_cli(args=["read_hook", "<节点ID>"])` 核对规则并用 `set` 修正。
4. **严禁绕过**：绝不允许把未发生的事实强行 `set active 1` 来糊弄门禁。

---

## 6. 搭建电路常用命令（`horon_cli`）

推荐用 `args: ["batch"]` + `batchText` 一次原子搭完：

```json
{
  "args": ["batch"],
  "batchText": "create_concept \"工具输出出现TimeoutError\" --role sensor --lifespan turn --content \"命令或工具返回 TimeoutError 时点亮。\"\nset \"工具输出出现TimeoutError\" sensor_hook tool_result --match-pattern \"TimeoutError\"\nset \"工具输出出现TimeoutError\" on_fire '{\"notify\": \"检测到 TimeoutError，请检查网络或超时配置，不要盲目重试。\"}'"
}
```

搭建「先读规范再改文件」的守卫示例：

```json
{
  "args": ["batch"],
  "batchText": "create_concept \"本会话已阅读目标规范\" --role sensor --lifespan session --content \"本会话调用 read_file 读取目标规范后点亮。\"\nset \"本会话已阅读目标规范\" sensor_hook tool_call --tool \"read_file\" --match-pattern \"AGENTS\\.md\" --adapter antigravity\ncreate_concept \"放行修改核心协议文件\" --role guard --activation-rule \"本会话已阅读目标规范\" --content \"修改核心协议前必须先读规范。\"\nset \"放行修改核心协议文件\" tool_guard \"edit_file|write_file\" --args-pattern \"packages/shared\" --adapter antigravity"
}
```

其他常用电路命令：
- 添加/解除抑制：`["add", "<抑制源>", "inhibition", "<目标>"]` / `["delete", "<抑制源>", "inhibition", "<目标>"]`
- 查看完整 Hook/Guard/on_fire：`["read_hook", "<节点>"]`
- 逆向诊断与推演：`["compile", "--target", "<目标>", "--assume", "<传感器1>"]`
- 离线/调试重置本会话临时电位：`["reset"]`
