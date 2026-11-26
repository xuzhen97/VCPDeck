# VCPDeck 远程文件设计

> 状态：Current｜维护责任：Client/Server 文件模块维护者｜最后核验：2026-11-26｜适用版本：当前 `main`
>
> 事实来源：`packages/shared/src/files.ts`、`packages/shared/src/index.ts`、`packages/sdk/src/files.ts`、`packages/server/src/events/`、`packages/server/src/job/`、`packages/server/src/file/`、`packages/server/src/storage/`、`packages/client/src/fs-ops.ts`、`packages/client/src/protected-paths.ts`、`packages/client/src/fs-helper.ts`、`packages/client/src/fs-helper-client.ts`、`packages/client/src/file-handler.ts`、`packages/client/src/transfer-handler.ts`、`packages/client/src/filesystem-roots.ts`

本文说明目标机器文件系统操作、跨平台默认超管提权模型、文件 Typed Job、Client 路径与关键红线保护、正文内存脱敏、导入/导出及安全预览链路。Storage Provider、File 对象、签名能力和分片会话见 [`storage.md`](./storage.md)；字段级 REST/Socket.IO 语义见 [`../protocols.md`](../protocols.md)。

## 1. 范围与非目标

当前远程文件能力分为三类：

1. **轻量文件与分段读取操作**：通过 Job 与 Socket.IO 传输路径、结构化元数据和受限文本（含大日志尾查/分段 `file.readRange`）；
2. **文件导入/导出与安全预览**：Job 负责控制状态，文件正文经 Local Storage 中转或 Alibaba 外部直传；富媒体预览复用导出能力并经受鉴权 `GET /api/storage/preview/:key(*)` 端点内联输出；
3. **跨平台默认超管执行**：Windows（`SYSTEM`）与 iStoreOS（`root`）进程内直调文件系统；标准 Linux（`systemd-root-equivalent`）由 `vcpdeck` 主进程按需经 `sudo -n --fs-helper` 同入口特权子进程执行（[ADR-0066](../adr/0066-privileged-remote-files-and-preview.md)）。

当前不提供：

- 通用同步盘、目录递归压缩传输或文件版本控制；
- 跨 Client 原子复制/移动；
- 持久断点续传；
- 文件 Job 的进程重启恢复（`file.writeText` 排队正文在 Server 重启后以 `EPHEMERAL_CONTENT_LOST` 失败）；
- 多租户文件授权或独立于当前可信操作者模型的路径 ACL；
- 文件系统沙箱。合规节点默认拥有操作系统级超管文件能力，Client 仅对关键根目录与系统核心目录本身强制执行防误删红线。

## 2. 组件与职责

```mermaid
flowchart LR
    Browser[Frontend FilesPanel / CodeMirror / Preview] -->|SDK / REST| Server[Server]
    Server -->|脱敏元数据| DB[(SQLite)]
    Server <-->|正文 60s TTL / 32 MiB 暂存| Eph[FileEphemeralStore]
    Server -->|job:dispatch| Dispatcher[Client Dispatcher]
    Dispatcher --> FileHandler[file-handler]
    Dispatcher --> TransferHandler[transfer-handler]
    FileHandler -->|Windows SYSTEM / iStoreOS root| FsOps[fs-ops]
    FileHandler -->|Linux sudo-all| Helper[sudo -n --fs-helper]
    Helper --> FsOps
    FsOps --> FS[目标机器文件系统]
    TransferHandler -->|进程内或 helper 分块管道| FS
    TransferHandler <-->|文件正文| Storage[Storage 数据面]
    Server -->|File 元数据 / preview 15m TTL| Storage
```

| 组件 | 当前职责 |
| --- | --- |
| Frontend Files Panel | 自动选根、快捷入口、路径直达地址栏、执行身份徽章、新建文件/目录、重命名、移动、复制路径、拖拽上传、分级轻确认 |
| Frontend Viewer / Editor | CodeMirror 6 代码编辑（懒加载高亮、并发冲突提示）、Markdown 分屏预览、大日志尾查、图片/PDF/音视频预览 |
| SDK `files` & `storage` | 快速轮询退避包装轻量操作；`rootsInfo`、`readRange`、`createFile`、`preview` 导出与 `previewUrl` |
| `EventsController` | 通过 Shared `parseFileJobPayload` 对所有 `file.*` 请求载荷执行严格校验 |
| `FileEphemeralStoreService` | Server 有界内存暂存（60s TTL、32 MiB 上限），防止读写正文落入 SQLite |
| `JobService` / `JobScheduler` | capability 检查、脱敏落库、派发前内存注入正文、预览文件 15 分钟过期标记 |
| `ClientGateway` | 下发 Job；校验 `file.*` `JOB_DONE` 的 Socket 归属；错误分支推进调度；广播时剥离正文 |
| Client `fs-ops` & `protected-paths` | 路径规范化（Windows 保留原始大小写）、symlink 校验、`lstat` 元数据、二进制嗅探、普通文件校验、权限保留写入、`EXDEV` 跨设备移动与关键路径拦截 |
| Client `fs-helper` / `fs-helper-client` | Linux 非 root 节点经 `sudo -n <execPath> <argv[1]> --fs-helper` 提供 stdio NDJSON 与分块流提权，空闲 60s 自动退出，停机/更新前主动销毁 |
| `StorageController` | `GET /api/storage/preview/:key(*)` 受鉴权预览（`inline`、`nosniff`、`Range 206`、SVG/HTML CSP 沙箱） |

## 3. Job 类型与 capability

| capability | Job 类型 |
| --- | --- |
| `file.read` | `file.roots`、`file.list`、`file.stat`、`file.readText`、`file.readRange`、`file.export` |
| `file.write` | `file.writeText`、`file.mkdir`、`file.delete`、`file.move`、`file.import` |

Shared 通过 `parseFileJobPayload(type, payload, stage)` 在 Server（`request` 阶段）与 Client（`dispatch` 阶段）执行双端一致校验：拒绝 `\0` 空字节、超长路径（> 4096）、未知字段、非整数范围参数以及超出 `FILE_TEXT_MAX_BYTES`（2 MiB）/ `FILE_RANGE_MAX_BYTES`（512 KiB）的载荷。

## 4. 轻量文件与分段操作

| Job | 当前实现 | 重要边界 |
| --- | --- | --- |
| `file.roots` | Windows 探测 `A:\`–`Z:\`；Linux/macOS 返回 `/` 或回退 home；附带 `shortcuts` 与 `executionContext` | 如实投影当前运行身份与是否提权，不伪装权限 |
| `file.list` | `readdir` + 并发 `lstat`（符号链接追加 `stat`/`readlink`） | 保留失效符号链接（`brokenSymlink`）；附带 Unix `mode`/`owner` 或 Windows `readonly`；无权限系统文件跳过 |
| `file.stat` | `lstat` + 符号链接目标探测 | 返回完整元数据与执行上下文 |
| `file.readText` | 校验 `isFile()` 后按 2 MiB 上限读取，抽检前 8 KiB 空字节嗅探二进制 | 拒绝 FIFO/设备节点（`UNSUPPORTED_FILE_TYPE`）；二进制返回 `isBinary: true` 与 `mimeGuess` |
| `file.readRange` | 按偏移或 `fromEnd: true` 读取最多 512 KiB，裁剪首尾残余 UTF-8 多字节 | 只读，供大日志文件尾查与向上翻页 |
| `file.writeText` | 支持 `createOnly` 与 `expectedMtimeMs` 并发冲突检查；写同目录临时文件后复制原 `mode`/`uid`/`gid` 再 `rename` | 符号链接写入真实目标并保留链接本身；正文通过内存暂存，不进入 SQLite |
| `file.mkdir` | `mkdir(..., { recursive: true })` | 禁止作用于 `rootDir` 本身 |
| `file.delete` | 经 `assertNotProtectedPath` 后执行 `rm(..., { recursive, force: true })` | 非空目录需 `recursive=true`；受保护路径返回 `PROTECTED_PATH` |
| `file.move` | 经 `assertNotProtectedPath(source)` 后执行 `rename`；`EXDEV` 自动降级为 `cp` + `rm` | 支持跨挂载点与跨盘符移动 |

## 5. 路径边界与硬保护红线

### 5.1 路径校验

`resolveSafePath(rootDir, userPath, { allowRoot })` 执行：

1. Windows 下比较时忽略大小写，但返回值**保留原始大小写**；
2. 校验词法前缀，拒绝 `..` 与跨盘逃逸；`allowRoot = false` 时禁止直接对 `rootDir` 本身执行写/删/移；
3. 对已存在目标执行 `realpath()` 并将越界判断放在 `try` 块之外，不再吞掉 symlink 越界异常；
4. 对尚不存在的写入目标（`ENOENT`），沿父链向上寻找最近已存在祖先执行 `realpath()` 防父目录符号链接绕过。

### 5.2 关键路径硬保护红线（`protected-paths.ts`）

对 `file.delete` 与 `file.move`（作为源路径）强制拦截以下目录**自身**（返回 `PROTECTED_PATH`）：

- 任意文件系统根：`/`、`A:\`–`Z:\`；
- Linux 顶层系统目录：`/bin`、`/boot`、`/dev`、`/etc`、`/home`、`/lib`、`/lib64`、`/opt`、`/proc`、`/root`、`/run`、`/sbin`、`/srv`、`/sys`、`/tmp`、`/usr`、`/var`、`/opt/vcpdeck`；
- Windows 顶层系统目录：`C:\Windows`、`C:\Windows\System32`、`C:\Program Files`、`C:\Program Files (x86)`、`C:\ProgramData`、`C:\ProgramData\VCPDeck`、`C:\Users`。

上述目录内部的具体文件与非核心子目录允许正常编辑、移动和删除。

## 6. 跨平台超管 Helper（Linux）

- 标准 Linux（`vcpdeck` 账户，`uid !== 0`）且 `hasNonInteractiveSudo()` 可用时，`file-handler` 与 `transfer-handler` 自动通过 `FsHelperClient` 启动 `sudo -n <process.execPath> <process.argv[1]> --fs-helper`；
- Helper 启动时跳过 `register.ts` 的 `CLIENT_ID` 初始化，避免在 `/root` 下生成额外身份文件；
- 所有控制与数据交互经 `stdin`/`stdout` NDJSON 帧（含 256 KiB 分块流读写）完成，零 Shell 拼装；
- 空闲 60 秒自动退出，在 `stdin` 关闭、Client 优雅停机（`shutdown.ts`）及自更新 `beforeApply` 时主动销毁。

## 7. 文件导入、导出与安全预览

- **导出（Client → Storage）**：支持进程内 `createReadStream` 与 Linux helper `exportStat` + `readChunk` 两种路径；均校验 `isFile()`。当 `purpose === "preview"` 时限制体积 `<= 50 MiB`，Server 自动将对应 `File` 记录设为 `purpose: "preview"`、15 分钟后过期并由 `FileCleanupService` 回收。
- **预览端点**：`GET /api/storage/preview/:key(*)` 要求用户 Cookie/Bearer 认证（非 `@Public()`）；Local 后端返回允许清单 MIME、`Content-Disposition: inline`、`X-Content-Type-Options: nosniff`、`Cache-Control: private, no-store`、支持 HTTP `Range 206`；对 `image/svg+xml` 与 `text/html` 强制附加 `Content-Security-Policy: sandbox; default-src 'none'`。
- **导入（Storage → Client）**：支持进程内写入与 Linux helper `importBegin`/`importChunk`/`importCommit` 原子落盘，校验实际写入字节数并在异常时 `importAbort` 清理临时文件。

## 8. 数据留痕与完整性

| 路径 | Job/SQLite 留痕 | 正文与完整性保证 |
| --- | --- | --- |
| `readText` / `readRange` | 仅持久化路径、大小、mtimeMs、isBinary、分页信息；**不含正文** | 正文暂存 Server `FileEphemeralStoreService`（60s TTL / 32 MiB 上限），仅 `GET /api/jobs/:id` 详情拼回 |
| `writeText` | 仅持久化路径、`contentBytes`、`contentSha256` 及锁参数；**不含正文** | 待派发正文暂存内存，Server 重启丢失则以 `EPHEMERAL_CONTENT_LOST` 收敛 |
| Local export | 路径、FileRef 元数据和结果；正文不进 Job JSON | Client 与 Local Provider 均计算 SHA-256 |
| Alibaba export | 路径、会话引用、大小和 Provider key | 字节数与 Provider complete 收敛；Client 上传后计算并上报 SHA-256 |
| Local/Alibaba import | 目标路径、FileRef、期望大小和结果 | Client 校验实际字节数等于 `expectedSize`（暂未统一校验 SHA-256） |

## 9. 生命周期、取消与断线

- 轻量文件操作通过 `getActiveFileJobIds()`、大文件传输通过 `getActiveTransferJobIds()` 并入 Client 5 秒心跳，防止长耗时操作被心跳租约误杀；
- `ClientGateway.handleJobDone` 对 `file.*` 结果强制核对 `client.data.clientId === owner`，且错误终态分支已修复为继续触发 `scheduler` 下一条排队派发；
- running 中的文件流与 helper 调用目前仍缺统一的 Job 级 `AbortController` 取消链路，已登记为后续演进项。

## 10. 错误与协议安全

Shared 定义稳定错误码：`PATH_NOT_FOUND`、`PATH_NOT_ALLOWED`、`PATH_CONFLICT`、`IO_ERROR`、`SIZE_EXCEEDED`、`SHA256_MISMATCH`、`PROTECTED_PATH`、`PERMISSION_DENIED`、`FILE_BUSY`、`FILE_MODIFIED`、`BINARY_FILE`、`UNSUPPORTED_FILE_TYPE`、`ELEVATION_UNAVAILABLE`、`EPHEMERAL_CONTENT_LOST`。

## 11. 当前剩余偏移

1. `rootDir` 仍允许调用方传入并校验边界，未绑定为不可伪造的后端 root ID；
2. import 尚未统一校验下载流 SHA-256，`SHA256_MISMATCH` 仍未在 import 路径启用；
3. running 文件传输 Job 取消与 timeout 尚缺统一 `AbortController` 中止 HTTP 流；
4. 文件 Job 未完整进入断线重连 `STATUS_REPORT` 终局补报；
5. Windows 文件读写与跨磁盘覆盖尚不具备跨进程文件锁或事务级原子替换保证。

## 12. 相关决策与文档

- [`ADR-0004`](../adr/0004-typed-job-kernel.md) — 文件操作复用 Typed Job 的决策；
- [`ADR-0006`](../adr/0006-file-control-and-data-plane-separation.md) — 文件控制面与正文数据面分离；
- [`ADR-0023`](../adr/0023-linux-system-client-and-root-equivalent-account.md) / [`ADR-0027`](../adr/0027-system-level-client-installation-and-clean-migration.md) / [`ADR-0065`](../adr/0065-istoreos-musl-procd-client.md) — 跨平台系统级运行身份；
- [`ADR-0066`](../adr/0066-privileged-remote-files-and-preview.md) — 跨平台默认超管远程文件管理、特权文件 Helper 与安全预览；
- [`storage.md`](./storage.md) — File、Provider、签名能力和传输会话；
- [`../security.md`](../security.md) — 可信操作者、敏感数据和已知风险。
