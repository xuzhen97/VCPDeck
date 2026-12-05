# ADR-0071：Server 托管发布签名私钥与构建辅助资产

- 状态：Accepted（2026-12-05，维护者批准实施规划）
- 日期：2026-12-05
- 决策者：项目维护者
- 关联：[ADR-0006](./0006-file-control-and-data-plane-separation.md)（数据面边界）、[ADR-0012](./0012-bundled-release-artifacts.md)（发布包组装）、[ADR-0019](./0019-direct-release-upload-to-external-storage.md)（直传上传）、[ADR-0037](./0037-server-managed-git-ssh-key-distribution.md)（Server 数据根密钥托管模式）、[ADR-0063](./0063-content-addressed-release-artifacts.md)（内容寻址增量与 Ed25519 签名，本 ADR 修订其第 3 条私钥持有方）、[ADR-0065](./0065-musl-client-and-procd-installation.md)（`musl-pty` 锁文件与凭证）、[ADR-0067](./0067-universal-release-and-target-side-dependencies.md)（`universal` 默认布局）

## 背景

[ADR-0063](./0063-content-addressed-release-artifacts.md) 与 [ADR-0067](./0067-universal-release-and-target-side-dependencies.md) 落地后，VCPDeck 每次发布与自更新在任意工作环境上存在三项仅保存在原打包机本地目录的依赖：

1. **Ed25519 发布签名私钥**：`pack-release.ts` 强制要求本地 `VCPDECK_RELEASE_PRIVATE_KEY_PEM` 或 `VCPDECK_RELEASE_PRIVATE_KEY_PATH`，缺失即报错中止。
2. **受锁 `musl-pty` 预编译缓存**：`universal` 布局打包强制要求本地存在 `~/.vcpdeck/musl-pty`（含 `pty.node` 与 `build-meta.json`），新环境无法自行构造。
3. **历史版本 sidecar 清单**：`dist-release/vcpdeck-*-universal.manifest.json`（不入 Git）仅存于原构建机，新环境缺少基线只能退化为每次上传并下发完整包，无法生成 ~3 MB 增量包。

结果是维护者更换电脑或切换工作环境时，必须手工搬运私钥文件、预编译二进制和历史清单，无法做到「只要配有 CLI Bearer Token 即可随时打包并触发全网自更新」。

## 决策

### 1. Server 数据根托管私钥与构建辅助资产

在 Server 版本目录之外的持久化数据根 `<VCPDECK_APP_DIR|cwd>/data/release/`（与 `data/git-ssh/`、`data/mcp/` 同构，禁止落入 `apps/` 版本目录内）统一托管三类资产：

1. **Ed25519 签名私钥**（`signing.key`，可用只读环境变量 `VCPDECK_RELEASE_SIGNING_KEY_FILE` 覆盖）：
   - 采用与 `git-ssh-root-key.ts` 相同的安全守卫：拒绝路径经由符号链接、POSIX 目录 `0700` / 文件 `0600`、Windows `icacls` 仅授权当前运行账户、`SYSTEM` 与 `Administrators`；
   - 严格校验为 Ed25519 私钥，并派生 SPKI 公钥与 SHA-256 指纹；
   - **缺失不静默自动重建**，未就绪或损坏一律 fail closed（`RELEASE_SIGNING_KEY_UNAVAILABLE`），防止意外换钥导致存量机器 Launcher 验签断裂；错误消息绝不回显路径或私钥内容；
   - **私钥永不通过任何 API 或日志离开 Server**。
2. **`musl-pty` 缓存**（`musl-pty/{pty.node,build-meta.json}`）：
   - 写入与读取均严格校验 `build-meta.json` 结构与 `sha256(pty.node) === build-meta.ptySha256`，单文件体积上限 10 MiB。
3. **最近版本 sidecar 基线清单**（`baselines/vcpdeck-<version>-<variant>.manifest.json`）：
   - 保留最近最多 5 个版本，按语义版本降序向构建侧提供最近 3 个基线清单（与 `pack-release` 增量窗口对齐），且每份清单均经过严格结构与安全路径校验。

### 2. 受 CLI Key 保护的远程签名与资产端点（零数据库迁移）

新增两组受全局 `AuthGuard`（Cookie / CLI Bearer Token）保护、独立前缀（避开 `:version/*` 通配冲突）的控制面端点：

- `GET /api/releases/signing/status`：返回 `{ configured, keyFingerprint, publicKeyPem }`（`Cache-Control: no-store`）。
- `POST /api/releases/signing/manifest`：校验入参为合法 `manifest`（`protocolVersion === 2`、安全相对路径、合法 SHA-256），仅对 `canonicalReleaseManifestJson(manifest)` 计算 Ed25519 签名并返回 `{ signature, publicKeyPem, keyFingerprint }`，同时记录操作者与指纹审计日志。
- `GET /api/releases/build-assets/baselines` / `PUT /api/releases/build-assets/baselines/:variant/:version`：同步与读取增量基线清单。
- `GET /api/releases/build-assets/musl-pty/meta` / `GET .../binary` / `PUT .../musl-pty`：上传与下载受锁 `musl-pty` 预编译资产。

### 3. 打包侧双轨兼容与本地缓存自动补齐

- `pnpm release --version=x.y.z [--env=<name>] [--offline]`：
  - 若显式提供 `VCPDECK_RELEASE_PRIVATE_KEY_PEM` 或 `VCPDECK_RELEASE_PRIVATE_KEY_PATH`，仍走**本地私钥签名**（兼容离线构建与应急切换）；
  - 否则默认复用 CLI 的环境解析规则（`--env` → `VCPDECK_ENVIRONMENT` → `.vcpdeck.json` → `~/.vcpdeck/cli/config.json` 全局默认），向 Server 获取 `publicKeyPem` 注入 Launcher 单文件，并把 full / delta 清单提交至 `POST /api/releases/signing/manifest` 取回签名；
  - 构建阶段按需通过 CLI Token 自动补齐本地 `~/.vcpdeck/musl-pty`（仍执行完整的 `musl-inputs.lock.json` 与 SHA-256 校验）与 `dist-release/` 历史基线清单；
  - `vcpdeck release upload` 成功上传全量包后，自动把同版本 sidecar 清单同步写入 Server（旧版 Server 返回 404 时温和跳过）。

## 安全与兼容性边界

- **信任边界修订**：本 ADR 修订 [ADR-0063](./0063-content-addressed-release-artifacts.md) 第 3 条，将签名私钥从「构建机离线持有」修订为「Server 托管签发、有效 CLI Key 远程调用签名」。在 VCPDeck 单信任域模型（[AGENTS.md](../../AGENTS.md) §6：有效认证身份本即可执行特权远程命令与发布上传）下，信任收敛后不引入越权放大；同时继续完整保留 Ed25519 清单验签、逐文件 SHA-256 与路径穿越预检，外部 Storage（如阿里云盘）被篡改仍会被目标机 Launcher 拦截。
- **存量机器零升级成本**：将原有 `release-signing-key.pem` 一次性迁入线上 Server `<appDir>/data/release/signing.key` 后，派生公钥与全网存量 Launcher 内置公钥完全一致，无需逐台更换或过渡升级。
- **不做的部分**：不把私钥写入 SQLite 或环境变量备份；不取消 `musl-pty` 的运行时锁与 SHA-256 校验；不在 Server 上代为执行源码编译。

## 验证与退出条件

1. Shared / Server / SDK / CLI / `scripts/build` 单测覆盖新增 parser、密钥文件安全守卫、签名与 Launcher 互验、`musl-pty` 与 baseline 校验及远程签名器回退逻辑；
2. 无本地 `VCPDECK_RELEASE_PRIVATE_KEY_*`、清空临时缓存的模拟环境可仅凭 Bearer Token 完成全套签名、缓存拉取与增量清单验证；
3. 线上迁入私钥与 `seed-musl-pty` 后，在无本地私钥条件下完成一次真实发版自更新并全网通过验签。
