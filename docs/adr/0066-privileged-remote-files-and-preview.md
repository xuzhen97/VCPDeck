# ADR-0066：跨平台默认超管远程文件管理、特权文件 Helper 与安全预览

- 状态：Accepted（2026-11-26 维护者确认并批准实施）
- 日期：2026-11-26
- 决策者：项目维护者
- 关联：[ADR-0004](./0004-typed-job-kernel.md)、[ADR-0006](./0006-file-control-and-data-plane-separation.md)、[ADR-0009](./0009-trusted-operator-security-domain.md)、[ADR-0023](./0023-linux-system-client-and-root-equivalent-account.md)、[ADR-0027](./0027-system-level-client-installation-and-clean-migration.md)、[ADR-0065](./0065-istoreos-musl-procd-client.md)、[docs/design/remote-files.md](../design/remote-files.md)

## 背景

VCPDeck 当前在三个受支持 Client 运行形态上存在远程文件权限与交互体验的显著不对称：

1. **跨平台权限落差**：
   - Windows（[ADR-0027](./0027-system-level-client-installation-and-clean-migration.md)，`windows-system-task`）直接以 `NT AUTHORITY\SYSTEM` 运行；
   - iStoreOS（[ADR-0065](./0065-istoreos-musl-procd-client.md)，`procd-root`）直接以 `root` 运行；
   - 标准 Linux（[ADR-0023](./0023-linux-system-client-and-root-equivalent-account.md)，`systemd-root-equivalent`）主进程以专用账户 `vcpdeck` 运行，虽然 sudoers 授予了 `(ALL:ALL) NOPASSWD: ALL`，但 `packages/client/src/file-handler.ts` 与 `packages/client/src/transfer-handler.ts` 直接在 `vcpdeck` 进程内调用 Node `fs/promises`，从未通过 `sudo -n` 提权。导致管理员在浏览、编辑、删除或导入 `/root`、`/etc`、`/opt` 等目录时频繁遇到 `EACCES`，且 `file.list` 使用 `Promise.allSettled` 会静默跳过无权限条目。
2. **确认与浏览交互摩擦**：
   - 当前前端删除或覆盖文件时默认强制要求手敲完整绝对路径，日常运维操作成本极高；
   - Linux 唯一根 `/` 进入文件页后未自动选中，缺少新建文件、原地重命名、可编辑地址栏、快捷入口与拖拽上传。
3. **编辑安全、数据留痕与预览缺口**：
   - 当前 `file.readText` 与 `file.writeText` 会将完整文件正文直接持久化进 SQLite 的 `Job.result` / `Job.payload`；一旦在超管权限下编辑 `/etc` 配置或含密钥文件，敏感正文会留存于控制面数据库；
   - `file.writeText` 使用“写临时文件 + rename”覆写已有文件，在 root 权限下会冲掉原文件属主（`uid:gid`）、权限位（`mode`）并将符号链接直接替换为普通文件；
   - 编辑器仅支持 256 KiB 裸 `<textarea>`，缺少并发写冲突检测、普通文件类型校验（防读取 FIFO/设备节点挂死）、二进制嗅探、大日志尾查及图片/Markdown/PDF/音视频安全预览能力。

维护者已明确要求：文件管理默认具备跨平台超管能力，日常确认在平台内轻量完成即可，同时支持现代化的编辑与多格式预览；Linux 优先采用无需重装存量节点的方案。

## 决策

### 1. 跨平台默认超管执行模型（Linux 特权 Node Helper）

1. **Windows (`windows-system`) 与 iStoreOS (`direct-root`)**：继续在 Client 主进程内直接调用跨平台文件系统引擎，运行身份即为 `SYSTEM` 或 `root`。
2. **标准 Linux (`sudo-all` 且 `uid !== 0`)**：当 [privileged-command.ts](../../packages/client/src/privileged-command.ts) 判定需要提权且 `hasNonInteractiveSudo()` 可用时，默认经同入口特权子进程执行全部 `file.*` 与 `file.import` / `file.export` 操作：
   - 启动命令固定为 `sudo -n <process.execPath> <process.argv[1]> --fs-helper`；
   - 复用既有 esbuild 单文件打包入口（[bundle-apps.ts](../../scripts/build/bundle-apps.ts)），**不新增发布包文件**，存量 Linux 机器通过常规业务发版即可生效，无需重装或迁移安装器；
   - 父进程与 `fs-helper` 之间采用基于 `stdin`/`stdout` 的 NDJSON 控制帧与分块二进制流协议通信，**严禁拼装任何 Shell 命令**；
   - `fs-helper` 按需懒启动、空闲 60 秒自动退出，在 `stdin` 关闭时立即退出，并在 Client 优雅停机（`shutdown.ts`）与自更新 `beforeApply` 时主动销毁，防止残留孤儿 root 进程。
3. **非合规或旧节点诚实降级**：不具备 `sudo-all` / `direct-root` / `windows-system` 的节点（如旧 PM2 安装或 `sudo -n` 失效节点）自动降级为当前进程权限执行，并在协议结果与 UI 中如实投影 `executionContext`（`elevated`、`mode`、`runAs`），绝不伪装超管。

### 2. Client 端硬保护红线与平台内分级轻确认

1. **Client 端不可绕过硬保护红线**：对 `file.delete` 与 `file.move`（作为源路径）强制执行关键路径保护，命中时拒绝执行并返回稳定错误码 `PROTECTED_PATH`。受保护目标包括：
   - 任意文件系统根本身（`/`、`A:\`–`Z:\`）；
   - 操作系统顶层核心目录本身：Linux `/bin`、`/boot`、`/dev`、`/etc`、`/home`、`/lib`、`/lib64`、`/opt`、`/proc`、`/root`、`/run`、`/sbin`、`/srv`、`/sys`、`/tmp`、`/usr`、`/var`；Windows `C:\Windows`、`C:\Windows\System32`、`C:\Program Files`、`C:\Program Files (x86)`、`C:\ProgramData`、`C:\Users`；
   - Client 自身受管目录本身：`/opt/vcpdeck`、`C:\ProgramData\VCPDeck`。
   - **明确允许**对上述受保护目录内部的具体文件与非核心子目录（如 `/etc/nginx/conf.d/site.conf`、`C:\Users\alice\temp`）自由执行读取、编辑、移动和删除。
2. **平台内分级轻确认**：
   - 日常文件与普通目录的删除、移动覆盖改为一键确认弹窗（`ConfirmTargetDialog mode="confirm"`），明确展示完整目标路径、目录递归提示与当前超管执行身份徽章，点击一次即可执行，不再强制手敲完整路径；
   - 顶层一级目录删除展示红色高危警示与勾选确认框（仍免手敲路径）。

### 3. 文件正文不持久化进 SQLite

1. **`file.writeText`**：Server 接收请求后将待写入 `content` 存入有界内存暂存服务（总内存上限 32 MiB、单条 TTL 60 秒），SQLite `Job.payload` 仅持久化脱敏摘要（`rootDir`、`path`、`contentBytes`、`contentSha256`、`expectedMtimeMs`、`force`、`createOnly`）。调度器在派发前取出内存正文注入 `JOB_DISPATCH`；若 Server 在 `pending` 排队期间重启导致内存正文丢失，调度器直接将该 Job 终结为 `error`（`EPHEMERAL_CONTENT_LOST`）并推进后续队列。
2. **`file.readText` 与 `file.readRange`**：Client 上报 `JOB_DONE` 后，Server 将返回正文写入同一有界内存缓存供详情查询消费（列表接口 `GET /api/jobs` 永不返回正文），SQLite `Job.result` 只持久化不含正文的元数据摘要（`size`、`mtimeMs`、`isBinary`、`lineEnding`、`executionContext` 等）。

### 4. 编辑元数据保留、并发写保护与大文件/富媒体预览

1. **读取安全与大日志尾查**：
   - 读取与导出前必须校验目标为普通文件（`st.isFile()`），拒绝 FIFO 管道、Socket、字符/块设备节点（返回 `UNSUPPORTED_FILE_TYPE`），防止 Client 进程阻塞挂死；
   - 在线文本读写硬上限提升至 2 MiB（`FILE_TEXT_MAX_BYTES = 2 * 1024 * 1024`），读取前 8 KiB 进行空字节二进制嗅探；
   - 新增 `file.readRange` Job（单次上限 512 KiB），支持 `fromEnd` 尾部读取与按偏移分页，用于大日志文件秒开尾查与分段浏览，并保证 UTF-8 多字节字符边界对齐。
2. **编辑元数据保留与并发保护**：
   - `file.writeText` 支持 `createOnly: true`（新建文件防误覆）与 `expectedMtimeMs`（乐观并发检查，磁盘已变更且未设置 `force: true` 时返回 `FILE_MODIFIED`）；
   - 覆写已有文件前先 `lstat`：普通文件复制原 `mode`、`uid`、`gid` 到临时文件后原子替换，并保留原换行风格（`CRLF` / `LF`）；符号链接默认解析真实目标写入，保留符号链接本身。
3. **跨平台元数据与跨分区移动**：
   - `file.list` 改用 `lstat` 获取完整条目元数据，保留失效符号链接（`brokenSymlink: true`），返回 Unix `mode`/`owner` 或 Windows `readonly` 与 `linkTarget`；
   - 修复 Windows 路径处理丢失原始大小写的问题；
   - `file.move` 捕获跨设备/跨盘错误 `EXDEV` 后自动降级为复制 + 校验 + 删除源路径。
4. **受鉴权富媒体安全预览**：
   - 图片、PDF、音视频预览（单文件上限 50 MiB）复用 `file.export`（新增 `purpose: "preview"`），Server 自动将对应 `File` 记录标记为 `purpose: "preview"` 并设置 15 分钟 `expiresAt`，由 `FileCleanupService` 定期回收；
   - `StorageController` 新增受 Cookie/Bearer 鉴权的 `GET /api/storage/preview/:key(*)` 端点（不加 `@Public()`）：Local 后端按白名单推断 MIME，返回 `Content-Disposition: inline`、`X-Content-Type-Options: nosniff`、`Cache-Control: private, no-store` 并支持 HTTP `Range 206`；对 `image/svg+xml` 与 `text/html` 强制附加 `Content-Security-Policy: sandbox; default-src 'none'` 防止同源 XSS；Alibaba 后端沿用 302 临时直连。

### 5. 双端严格校验与兼容性

1. `@vcpdeck/shared` 统一定义并导出 `parseFileJobPayload`，由 Server（`EventsController`）与 Client（`file-handler`）双端共享校验，拒绝 `\0` 字节、超长路径、非法类型与未知字段。
2. 所有新增 DTO 字段与 Job 类型均采用可选/增量设计，新 Server 兼容旧 Client，新 Client 兼容旧 Server。
3. 同步补齐 `ClientGateway` 对 `file.*` `JOB_DONE` 的 Socket `clientId` 归属校验，并修复非 exec 错误分支丢弃 `markDone()` 返回的下一条 `dispatch` 的既有缺陷。

## 候选方案

1. **将 Linux systemd 服务直接改为以 `root` 运行**：可省去 `fs-helper` 进程间通信，但会推翻 [ADR-0023](./0023-linux-system-client-and-root-equivalent-account.md) 建立的专用账户隔离与最小默认进程身份，且要求所有存量 Linux 机器人工重跑安装命令迁移，故不采用。
2. **在 Client 中拼装 `sudo -n rm/cat/mv/chmod` Shell 命令**：面对空格、换行、引号、`-` 开头文件名时极易引发命令解析错误或注入风险，且无法实现跨发行版一致的元数据保留与二进制流式导出导入，拒绝采用。
3. **继续保留全路径手敲删除确认与正文落 SQLite**：无法满足运维效率要求，且超管模式下敏感配置文件正文落库风险过高，予以废弃。

## 后果

### 正面

- Windows、标准 Linux 与 iStoreOS 获得一致的默认超管远程文件管理能力，存量 Linux 机器无需重装即可通过常规发版获得提权；
- 消除“删除文件必敲全路径”的日常操作摩擦，同时保留 Client 端关键系统路径不可绕过保护；
- 敏感文件内容不再持久化进入 SQLite，降低数据库泄露面与存储膨胀；
- 保留文件属主、权限与符号链接语义，避免管理员修改系统配置后引发服务权限故障；
- 提供现代化的代码编辑、大日志尾查与受沙箱保护的富媒体预览体验。

### 负面与风险

- Linux `fs-helper` 持有完整 root 文件读写能力，沿用 [ADR-0009](./0009-trusted-operator-security-domain.md) 与 [ADR-0023](./0023-linux-system-client-and-root-equivalent-account.md) 的可信操作者单信任域与主机级审计边界；
- 正文改为有界内存暂存后，若 Server 在 `file.writeText` 处于 `pending` 期间重启，对应写入任务会明确失败（`EPHEMERAL_CONTENT_LOST`）需重新提交；已完成的 `file.readText` 刷新详情超过 60 秒 TTL 后需重新触发读取；
- 富媒体预览在 15 分钟 TTL 内会短暂占用当前 Storage Provider 空间；
- Frontend 引入 CodeMirror 6 及其语言包，需通过动态懒加载控制主包体积。

## 验证与退出条件

1. Shared、Client、Server、SDK、Frontend 单元测试覆盖：严格 parser、`protected-paths` 跨平台拦截、`fs-ops` 元数据/符号链接/并发冲突/`EXDEV` 移动、`fs-helper` 真实子进程 RPC 与停机回收、Server 正文脱敏不落库与 TTL 淘汰、预览端点鉴权与 CSP 沙箱头、Gateway 归属校验与错误调度恢复、前端编辑器/大日志尾查/富媒体预览/分级确认；
2. 全量构建与门禁通过：`pnpm build`、`pnpm -r test`、`pnpm lint`、`git diff --check`；
3. 真机实测验证 Linux（`systemd-root-equivalent`）、Windows（`windows-system-task`）与 iStoreOS（`procd-root`）的文件浏览、编辑属主保留、大日志尾查、富媒体预览与 `fs-helper` 空闲回收；
4. 若未来引入多租户路径 ACL、细粒度审批流，或取消 Linux `sudo-all` 模型，应创建新 ADR 重新评估本决策。
