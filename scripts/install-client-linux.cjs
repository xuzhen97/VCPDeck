#!/usr/bin/env node
/**
 * VCPDeck Linux 系统级 Client 安装器（ADR-0023 A2 模式）。
 *
 * 与 Windows / 旧 PM2 用户态安装（install-client.cjs）不同：本安装器只在
 * root 或可 sudo 环境下运行，安装到系统目录，使用专用 vcpdeck 账户 + systemd
 * 系统服务，不依赖 PM2 / 用户私有 Node / linger / 登录自启。
 *
 * 固定布局：
 *   /opt/vcpdeck/client            应用 + 运行时（/opt 系统应用）
 *   /var/lib/vcpdeck-client        持久身份 / 状态（client-id、install-state）
 *   /var/lib/vcpdeck-client/home   vcpdeck 账户独立 HOME
 *   /etc/vcpdeck/client.env        敏感启动环境（0640 root:vcpdeck）
 *   /etc/sudoers.d/vcpdeck-client  Q2 root 等价授权（0440）
 *   /etc/systemd/system/vcpdeck-client.service  系统服务（0644）
 *
 * 阶段：preflight → account → runtime → application → configuration → sudoers
 *       → service → starting → verifying → done|failed
 *
 * 所有系统副作用经注入 adapter 执行，便于测试不触达真实 /etc、/opt、/var/lib、
 * 系统账户、sudoers 与 systemd。
 */
"use strict";

const { execFileSync, spawnSync } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const {
	chmodSync,
	chownSync,
	copyFileSync,
	cpSync,
	existsSync,
	lchownSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	renameSync,
	symlinkSync,
	writeFileSync,
} = require("node:fs");
// 本安装器只在 Linux 上运行；统一使用 POSIX 路径语义，避免在其他平台跑测试时
// 生成反斜杠路径导致固定布局（/opt、/var）校验误判。
const { basename, dirname, join } = require("node:path").posix;

// ── 固定布局常量 ──
const APP_DIR = "/opt/vcpdeck/client";
const VAR_DIR = "/var/lib/vcpdeck-client";
const HOME_DIR = "/var/lib/vcpdeck-client/home";
const ENV_FILE = "/etc/vcpdeck/client.env";
const PUBLIC_POINTER_FILE = "/etc/vcpdeck/public-client.json";
const SUDOERS_FILE = "/etc/sudoers.d/vcpdeck-client";
const UNIT_FILE = "/etc/systemd/system/vcpdeck-client.service";
const CLIENT_ID_FILE = "/var/lib/vcpdeck-client/client-id";
const STATE_FILE = "/var/lib/vcpdeck-client/install-state.json";

const SERVICE_NAME = "vcpdeck-client.service";
const PM2_NAME = "vcpdeck-client-launcher";
const HOME_SKIP_DIRS = new Set(["linux", "ha"]);
const ACCOUNT_NAME = "vcpdeck";
const ACCOUNT_SHELL = "/bin/bash";
// ADR-0018 时代的固定旧安装目录；只用于探测未识别的迁移源，不自动删除。
const LEGACY_OPT_APP_DIR = "/opt/vcpdeck/launcher-client";
// 可整体复制的 Node 发行版目录名：node-v24.16.0-linux-x64 / v24.16.0 / 24.16.0。
const NODE_DIST_DIR_PATTERN = /^(?:node-)?v?\d+\.\d+\.\d+(?:-[a-zA-Z0-9_]+)*$/;

/** 稳定错误码（跨信任边界与 UI 展示使用）。 */
const LINUX_INSTALLER_ERROR = {
	NOT_ROOT: "LINUX_NOT_ROOT",
	SUDO_AUTH_FAILED: "LINUX_SUDO_AUTH_FAILED",
	SUDO_UNAVAILABLE: "LINUX_SUDO_UNAVAILABLE",
	ACCOUNT_CONFLICT: "LINUX_ACCOUNT_CONFLICT",
	UNCLEAN_LAYOUT: "LINUX_UNCLEAN_LAYOUT",
	DISABLED: "LINUX_INSTALLER_DISABLED",
	VERIFICATION_FAILED: "LINUX_VERIFICATION_FAILED",
	ROLLBACK_FAILED: "LINUX_ROLLBACK_FAILED",
	MIGRATION_SOURCE_MISSING: "LINUX_MIGRATION_SOURCE_MISSING",
	MIGRATION_SOURCE_DENIED: "LINUX_MIGRATION_SOURCE_DENIED",
	MIGRATION_AMBIGUOUS: "LINUX_MIGRATION_AMBIGUOUS",
	MIGRATION_SERVER_UNREACHABLE: "LINUX_MIGRATION_SERVER_UNREACHABLE",
	MIGRATION_INVALID_ID: "LINUX_MIGRATION_INVALID_ID",
	MIGRATION_PM2_NOT_ONLINE: "LINUX_MIGRATION_PM2_NOT_ONLINE",
	MIGRATION_RELEASE_ACTIVE: "LINUX_MIGRATION_RELEASE_ACTIVE",
	MIGRATION_SOURCE_INVALID: "LINUX_MIGRATION_SOURCE_INVALID",
};

function installerError(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

// ── 纯内容构造 ──

/** 生成公开只读身份指针内容（ADR-0078；绝对不含 PSK 或任何秘密）。 */
function buildPublicPointerContent({ clientId, serverOrigin }) {
	return `${JSON.stringify(
		{
			version: 1,
			clientId,
			serverOrigin,
			updatedAt: new Date().toISOString(),
		},
		null,
		2,
	)}\n`;
}

/** 生成 systemd 单元（[Service] 段与 ADR-0023 精确一致）。 */
function buildUnitContent() {
	return `[Unit]
Description=VCPDeck Client (system, root-equivalent)
After=network-online.target
Wants=network-online.target

${serviceSection()}

[Install]
WantedBy=multi-user.target
`;
}

function serviceSection() {
	return `[Service]
Type=simple
User=${ACCOUNT_NAME}
Group=${ACCOUNT_NAME}
Environment=HOME=${HOME_DIR}
EnvironmentFile=${ENV_FILE}
WorkingDirectory=${APP_DIR}
ExecStart=${APP_DIR}/node/current/bin/node ${APP_DIR}/dist/main.js
Restart=always
RestartSec=5
TimeoutStopSec=30
KillMode=mixed
UMask=0027
NoNewPrivileges=false`;
}

/**
 * 生成 sudoers 授权（Q2 root 等价）。
 *
 * 不写 `Defaults:<user> !requiretty`：较新的 sudo（1.9.x，Ubuntu 22.04+ 实测）
 * 已移除 requiretty 选项，visudo 会以 `unknown setting: 'requiretty'` 拒绝整个
 * 文件，使安装器在 sudoers 阶段以 LINUX_ACCOUNT_CONFLICT 失败。服务运行在
 * systemd 下本就没有 tty，支持矩阵内的发行版默认 requiretty 关闭，真正生效的
 * 是下面这行 NOPASSWD。
 */
function buildSudoersContent() {
	return `${ACCOUNT_NAME} ALL=(ALL:ALL) NOPASSWD: ALL\n`;
}

/** 生成敏感启动环境文件内容（仅固定 7 键；配置了宿主启动命令时为 8 键）。
 * VCPDECK_CLIENT_DATA_DIR 是 VCPDeck Pi 的稳定数据根：位于版本目录之外，
 * 不随 Release 切换/回滚移动。 */
function buildEnvContent({ serverOrigin, psk, clientId }) {
	const lines = [
		"# 由 VCPDeck Linux A2 安装器生成（敏感值请妥善保管）",
		`VCPDECK_APP_DIR=${APP_DIR}`,
		`VCPDECK_CLIENT_DATA_DIR=${VAR_DIR}`,
		"VCPDECK_ARTIFACT=client",
		`VCPDECK_SERVER=${serverOrigin}`,
		`VCPDECK_PSK=${psk}`,
		`VCPDECK_CLIENT_ID=${clientId}`,
		"VCPDECK_INSTALLATION_MODE=systemd-root-equivalent",
	];
	lines.push("");
	return lines.join("\n");
}

// ── 校验 ──

/** 规范化并校验 Server Origin；非法返回 null。 */
function validateOrigin(value) {
	if (!value) return null;
	try {
		const url = new URL(value);
		if (url.protocol !== "http:" && url.protocol !== "https:") return null;
		if (!url.hostname) return null;
		return `${url.protocol}//${url.host}`;
	} catch {
		return null;
	}
}

function normalizeOrigin(value) {
	return validateOrigin(value);
}

/** 校验 Client ID 为合法 UUID。 */
function validateClientId(value) {
	return (
		typeof value === "string" &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
	);
}

/** 允许的固定前缀（含父目录），防止安装逃逸到系统关键目录。 */
const ALLOWED_ROOTS = [
	APP_DIR,
	"/opt/vcpdeck",
	VAR_DIR,
	ENV_FILE,
	"/etc/vcpdeck",
	SUDOERS_FILE,
	"/etc/sudoers.d",
	UNIT_FILE,
	"/etc/systemd/system",
];

function isAllowedPath(path) {
	return ALLOWED_ROOTS.some(
		(root) => path === root || path.startsWith(`${root}/`),
	);
}

/**
 * 安全布局检查：目标路径若已存在，必须是 root 属主的目录（或待创建）；
 * 符号链接或他属主目录一律拒绝，防止把安装写入受感染或他人目录。
 * @param {string} path 目标绝对路径
 * @param {{exists?:boolean,type?:string,owner?:string}} info 由 adapter 探测得到的现状
 */
function assertSafeLayout(path, info = {}) {
	if (!isAllowedPath(path)) {
		throw installerError(
			LINUX_INSTALLER_ERROR.UNCLEAN_LAYOUT,
			`${path} 不在允许的固定布局内`,
		);
	}
	if (!info.exists) return; // 允许创建
	if (info.type === "symlink") {
		throw installerError(
			LINUX_INSTALLER_ERROR.UNCLEAN_LAYOUT,
			`${path} 是符号链接，拒绝安装`,
		);
	}
	if (info.type && info.type !== "dir") {
		throw installerError(
			LINUX_INSTALLER_ERROR.UNCLEAN_LAYOUT,
			`${path} 不是目录（type=${info.type}），拒绝安装`,
		);
	}
	if (info.owner && info.owner !== "root" && info.owner !== ACCOUNT_NAME) {
		throw installerError(
			LINUX_INSTALLER_ERROR.UNCLEAN_LAYOUT,
			`${path} 属主为 ${info.owner}（期望 root），拒绝安装`,
		);
	}
}

/** 账户模型检查：缺失→create；模型匹配→reuse；否则 conflict。 */
function checkAccount(existing) {
	if (!existing) return { action: "create" };
	if (
		existing.name === ACCOUNT_NAME &&
		existing.home === HOME_DIR &&
		existing.shell === ACCOUNT_SHELL &&
		existing.locked
	) {
		return { action: "reuse" };
	}
	return { action: "conflict" };
}

// ── 阶段计划（状态机） ──

/** 全新 A2 安装的固定阶段顺序。 */
function planFreshInstall(_ctx = {}) {
	return [
		{ stage: "preflight" },
		{ stage: "account" },
		{ stage: "runtime" },
		{ stage: "application" },
		{ stage: "configuration" },
		{ stage: "sudoers" },
		{ stage: "service" },
		{ stage: "starting" },
		{ stage: "verifying" },
		{ stage: "done" },
	];
}

// ── 脱敏 ──

/** 抹除输出中的敏感值（PSK 等），保留键名，避免日志泄露。 */
function redactSecrets(text, secrets = []) {
	let out = String(text ?? "");
	for (const secret of secrets) {
		if (!secret) continue;
		out = out.split(secret).join("***REDACTED***");
	}
	return out;
}

// ── 参数解析 ──

/** 解析安装器命令行参数；拒绝未知参数与非法值。 */
function parseArgs(argv) {
	const known = new Set([
		"server-origin",
		"bootstrap-node",
		"release-version",
		"archive-cache",
		"archive-sha256",
		"install-cjs",
		"migrate",
		"migrate-from-user",
		"yes",
	]);
	const result = {};
	for (const raw of argv) {
		const index = raw.indexOf("=");
		if (!raw.startsWith("--") || index < 3) {
			throw new Error(`未知参数: ${raw}`);
		}
		const key = raw.slice(2, index);
		if (!known.has(key)) throw new Error(`未知参数: ${raw}`);
		result[key] = raw.slice(index + 1);
	}
	const origin = validateOrigin(result["server-origin"]);
	if (!origin) {
		throw new Error("--server-origin 必须是带主机名的 HTTP/HTTPS Origin");
	}
	result.serverOrigin = origin;
	if (result["bootstrap-node"] && !/^[A-Za-z0-9_\-./]+$/.test(result["bootstrap-node"])) {
		throw new Error("--bootstrap-node 含非法字符");
	}
	// camelCase 别名（供调用方与测试使用）。
	result.bootstrapNode = result["bootstrap-node"];
	result.releaseVersion = result["release-version"];
	result.archiveCache = result["archive-cache"];
	result.archiveSha256 = result["archive-sha256"];
	result.installCjs = result["install-cjs"];
	if (result.releaseVersion && !/^\d+\.\d+\.\d+$/.test(result.releaseVersion)) {
		throw new Error("--release-version 格式应为 x.y.z");
	}
	if (result.archiveCache && !/^[A-Za-z0-9_.\\\\/:-]+$/.test(result.archiveCache)) {
		throw new Error("--archive-cache 含非法字符");
	}
	if (result.archiveSha256 && !/^[a-f0-9]{64}$/i.test(result.archiveSha256)) {
		throw new Error("--archive-sha256 应为 64 位十六进制");
	}
	if (result.installCjs && !/^[A-Za-z0-9_.\\\\/:-]+$/.test(result.installCjs)) {
		throw new Error("--install-cjs 含非法字符");
	}
	// 三态：true 强制迁移、false 强制全新安装、undefined 自动探测存量 PM2 源。
	result.migrate =
		result["migrate"] === undefined ? undefined : result["migrate"] === "true";
	result.migrateFromUser = result["migrate-from-user"];
	result.yes = result["yes"] === "true";
	return result;
}

// ── 原子写入 ──

/** 原子写入：先写临时文件再 rename；非 Windows 设置 mode 与属主。 */
function writeAtomic(adapter, path, content, { mode, owner, group } = {}) {
	const temp = `${path}.${process.pid}.tmp`;
	adapter.writeFile(temp, content, { mode: 0o600 });
	adapter.chmod(temp, mode ?? 0o600);
	if (owner) adapter.chown(temp, owner, group ?? owner);
	adapter.rm(path, { force: true });
	adapter.rename(temp, path);
	return path;
}

/** 确保目录树存在并应用指定的目录属主/权限。 */
function ensureDirs(adapter, paths, { mode = 0o755, owner = "root", group = owner } = {}) {
	for (const p of paths) {
		assertSafeLayout(p, adapter.statInfo(p));
		adapter.mkdirp(p, { mode, owner, group });
		adapter.chown(p, owner, group);
		adapter.chmod(p, mode);
	}
}

/** 递归应用运行时属主；真实 adapter 不跟随符号链接进入目录外路径。 */
function setTreeOwnership(adapter, path, owner, group, mode) {
	if (adapter.chownTree) adapter.chownTree(path, owner, group);
	else adapter.chown(path, owner, group);
	if (mode !== undefined) adapter.chmod(path, mode);
}

/** 将 A2 的可写运行时与持久状态交给专用账户，敏感配置仍由 root 控制。 */
function applyRuntimeOwnership(adapter) {
	setTreeOwnership(adapter, APP_DIR, ACCOUNT_NAME, ACCOUNT_NAME, 0o750);
	setTreeOwnership(adapter, VAR_DIR, ACCOUNT_NAME, ACCOUNT_NAME, 0o750);
	adapter.chmod(HOME_DIR, 0o700);
	ensureDirs(adapter, [dirname(ENV_FILE)], {
		mode: 0o750,
		owner: "root",
		group: ACCOUNT_NAME,
	});
}

/** 执行必须成功的系统命令，避免失败被吞掉后延迟到 systemd 重启循环。 */
function requireCommand(adapter, argv, label = argv[0]) {
	const result = adapter.exec(argv);
	if (result.status !== 0) {
		throw installerError(
			LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
			`${label} 执行失败: ${result.stderr || result.stdout || "未知错误"}`,
		);
	}
	return result;
}

// ── 阶段执行（经注入 adapter） ──

/**
 * 执行全新 A2 安装状态机。adapter 注入所有系统副作用。
 * 任一阶段失败：写 failed 状态并抛出稳定错误码。
 */
async function runFreshInstall({ adapter, args, psk, clientId, log = () => {} }) {
	const state = {
		version: 1,
		mode: "systemd-root-equivalent",
		serverOrigin: args.serverOrigin,
		clientId,
		stage: "preflight",
		history: [],
	};
	const saveState = (stage, _extra = {}) => {
		state.stage = stage;
		state.history.push({ stage, at: new Date().toISOString() });
		if (adapter && adapter.writeFile) {
			adapter.writeFile(
				STATE_FILE,
				redactSecrets(JSON.stringify(state, null, 2), [psk]),
				{ mode: 0o600, owner: "root" },
			);
		}
		log(`[vcpdeck-linux] 阶段: ${stage}`);
	};

	const plan = planFreshInstall({ fresh: true });
	try {
	for (const { stage } of plan) {
		state.stage = stage;
		switch (stage) {
			case "preflight": {
				// 已在上层完成 Server readiness 与 Node 校验；先校验 sudo 前提（缺失时在此处失败，不留半成品），再落盘初始状态。
				preflightSudo(adapter);
				ensureDirs(adapter, [dirname(ENV_FILE), dirname(UNIT_FILE), VAR_DIR]);
				saveState("preflight");
				break;
			}
			case "account": {
				await installAccount(adapter);
				saveState("account");
				break;
			}
			case "runtime": {
				await installRuntime(adapter, args);
				saveState("runtime");
				break;
			}
			case "application": {
				await installApplication(adapter, args);
				saveState("application");
				break;
			}
			case "configuration": {
				applyRuntimeOwnership(adapter);
				writeAtomic(
					adapter,
					ENV_FILE,
					buildEnvContent({
						serverOrigin: args.serverOrigin,
						psk,
						clientId,
					}),
					{ mode: 0o640, owner: "root", group: ACCOUNT_NAME },
				);
				writeAtomic(
					adapter,
					PUBLIC_POINTER_FILE,
					buildPublicPointerContent({ clientId, serverOrigin: args.serverOrigin }),
					{ mode: 0o644, owner: "root" },
				);
				saveState("configuration");
				break;
			}
			case "sudoers": {
				installSudoers(adapter);
				saveState("sudoers");
				break;
			}
			case "service": {
				writeAtomic(adapter, UNIT_FILE, buildUnitContent(), {
					mode: 0o644,
					owner: "root",
				});
				requireCommand(adapter, ["systemctl", "daemon-reload"], "systemctl daemon-reload");
				saveState("service");
				break;
			}
			case "starting": {
				requireCommand(adapter, ["systemctl", "enable", SERVICE_NAME], "systemctl enable");
				requireCommand(adapter, ["systemctl", "restart", SERVICE_NAME], "systemctl restart");
				const active = adapter.exec(["systemctl", "is-active", SERVICE_NAME]);
				if (active.status !== 0 || active.stdout.trim() !== "active") {
					throw installerError(
						LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
						`vcpdeck-client.service 启动失败: ${active.stderr || active.stdout || "未 active"}；用 journalctl -u ${SERVICE_NAME} -n 30 --no-pager 查看原因`,
					);
				}
				saveState("starting");
				break;
			}
			case "verifying": {
				await verifyInstalled(adapter, { psk, clientId, args });
				saveState("verifying");
				break;
			}
			case "done": {
				state.completedAt = new Date().toISOString();
				saveState("done");
				break;
			}
			default:
				throw new Error(`未知阶段: ${stage}`);
		}
	}
		return state;
	} catch (error) {
		// 失败状态必须落盘，便于重试前判断残留阶段；落盘失败不能覆盖原始错误。
		try {
			saveState("failed");
		} catch {
			// 保留原始安装错误。
		}
		throw error;
	}
}

/** 创建 / 复用 vcpdeck 账户（模型不匹配则冲突失败）。 */
async function installAccount(adapter) {
	const existing = adapter.getAccount(ACCOUNT_NAME);
	const decision = checkAccount(existing);
	if (decision.action === "conflict") {
		throw installerError(
			LINUX_INSTALLER_ERROR.ACCOUNT_CONFLICT,
			`vcpdeck 账户已存在但模型不匹配（期望 HOME=${HOME_DIR}, shell=${ACCOUNT_SHELL}, 密码锁定）`,
		);
	}
	if (decision.action === "create") {
		// 先创建账户，再设置 HOME 属主；不能在账户不存在时用用户名执行 chown。
		requireCommand(adapter, [
			"useradd",
			"--system",
			"--home-dir",
			HOME_DIR,
			"--shell",
			ACCOUNT_SHELL,
			ACCOUNT_NAME,
		], "useradd");
		requireCommand(adapter, ["passwd", "-l", ACCOUNT_NAME], "passwd -l");
	}
	// 账户可能来自一次中断的旧安装；重试时也要修复固定 HOME 的属主/权限。
	ensureDirs(adapter, [HOME_DIR], {
		mode: 0o700,
		owner: ACCOUNT_NAME,
		group: ACCOUNT_NAME,
	});
	setTreeOwnership(adapter, VAR_DIR, ACCOUNT_NAME, ACCOUNT_NAME, 0o750);
	adapter.chmod(HOME_DIR, 0o700);
	return decision;
}

/** 读取 bootstrap Node 自报版本；不可用时返回空串（不按目录名猜版本）。 */
function probeNodeVersion(adapter, bootstrapNode) {
	if (!bootstrapNode) return "";
	const probe = adapter.exec?.([bootstrapNode, "-v"]);
	const raw = String(probe?.stdout || "").trim().replace(/^v/, "");
	return /^\d+\.\d+\.\d+$/.test(raw) ? raw : "";
}

/**
 * 可整体复制的 Node 发行版目录；系统 Node（如 /usr/bin/node）没有独立发行版目录时
 * 返回 null，调用方改为只复制解析后的真实二进制，避免把 /usr 整个拷进 /opt。
 */
function nodeDistributionRoot(adapter, bootstrapNode) {
	if (!bootstrapNode) return null;
	const realBin = adapter.realpath ? adapter.realpath(bootstrapNode) : bootstrapNode;
	const root = dirname(dirname(realBin));
	return NODE_DIST_DIR_PATTERN.test(basename(root)) ? root : null;
}

/**
 * 安装 Node 运行时到 /opt 并原子切换 node/current。
 * 版本以 bootstrap Node 自报为准：nvm 的 v24.16.0、系统 /usr/bin/node 都不满足
 * node-<版本> 命名，按目录名猜版本会把运行时铺到 node/current 并破坏该符号链接。
 */
async function installRuntime(adapter, args) {
	const nodeRoot = join(APP_DIR, "node");
	ensureDirs(adapter, [nodeRoot]);
	const bootstrapNode = args.bootstrapNode;
	let version = String(args.nodeVersion || "").trim();
	if (!/^\d+\.\d+\.\d+$/.test(version)) version = probeNodeVersion(adapter, bootstrapNode);
	if (!version) {
		throw installerError(
			LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
			`无法确定 bootstrap Node 版本（${bootstrapNode || "缺失"}），拒绝安装运行时`,
		);
	}
	const target = join(nodeRoot, version);
	const targetInfo = adapter.statInfo(target);
	assertSafeLayout(target, targetInfo);
	const nodeBin = join(target, "bin", "node");
	if (!adapter.execFileSyncExists(nodeBin)) {
		// 重试安装时完整目标直接复用；上次中断留下的不完整目录才重铺。
		const distDir = nodeDistributionRoot(adapter, bootstrapNode);
		if (targetInfo.exists) adapter.rm(target, { force: true });
		if (distDir && distDir !== target) {
			adapter.copyTree(distDir, target);
		} else {
			adapter.mkdirp(join(target, "bin"), { mode: 0o755, owner: "root" });
			adapter.copyFile(adapter.realpath ? adapter.realpath(bootstrapNode) : bootstrapNode, nodeBin);
		}
	}
	if (!adapter.execFileSyncExists(nodeBin)) {
		throw installerError(
			LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
			`Node 运行时未就位于 ${nodeBin}`,
		);
	}
	adapter.symlink(version, join(nodeRoot, "current"));
	return target;
}

/** 通过低层 install.cjs 安装业务构件到固定 app-dir。 */
async function installApplication(adapter, args) {
	// 父目录同样必须显式落权限：recursive mkdir 的 mode 受 root umask 影响，
	// 若建成 0700，systemd 以服务账户切换工作目录会直接 200/CHDIR。
	ensureDirs(adapter, [dirname(APP_DIR), APP_DIR]);
	if (!args.releaseVersion || !args.archiveCache || !args.archiveSha256 || !args.installCjs) {
		throw installerError(
			LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
			"缺少已校验的 Release 版本、Client 构件或低层安装器",
		);
	}
	adapter.installClientArtifact({
		nodePath: args.bootstrapNode,
		installerPath: args.installCjs,
		zip: args.archiveCache,
		version: args.releaseVersion,
		appDir: APP_DIR,
		sha256: args.archiveSha256,
	});
}

/** 探测 PATH 中是否存在指定命令（命令名均为本文件常量，不做 shell 展开）。 */
function commandAvailable(adapter, name) {
	const probe = adapter.exec(["sh", "-c", `command -v ${name} >/dev/null 2>&1`]);
	return probe.status === 0;
}

/**
 * preflight：sudo 前提缺失时在任何落盘前 fail closed，并补齐 /etc/sudoers.d。
 *
 * 最小化镜像常不装 sudo，该目录也随包缺失；若拖到 sudoers 阶段才失败，账户、运行时
 * 与构件均已落地，且暴露的是裸 ENOENT。已存在的 /etc/sudoers.d 原样保留，不改写
 * 发行版既有的属主与权限。
 */
function preflightSudo(adapter) {
	const missing = ["sudo", "visudo"].filter((name) => !commandAvailable(adapter, name));
	if (missing.length > 0) {
		throw installerError(
			LINUX_INSTALLER_ERROR.SUDO_UNAVAILABLE,
			`未找到命令 ${missing.join("、")}：系统缺少 sudo 包，无法建立 root 等价授权。请先安装后重跑（Debian/Ubuntu: apt-get install -y sudo；RHEL 系: dnf install -y sudo）；本次未创建服务账户、未安装运行时与构件`,
		);
	}
	const sudoersDir = dirname(SUDOERS_FILE);
	const info = adapter.statInfo(sudoersDir);
	assertSafeLayout(sudoersDir, info);
	if (!info.exists) ensureDirs(adapter, [sudoersDir]);
}

/** 安装并校验 sudoers（root-only 临时文件 + visudo 校验后原子落 0440）。 */
function installSudoers(adapter) {
	const temp = adapter.mktemp();
	adapter.writeFile(temp, buildSudoersContent(), { mode: 0o440 });
	const check = adapter.exec([
		"visudo",
		"-cf",
		temp,
	]);
	if (check.status !== 0) {
		adapter.rm(temp, { force: true });
		throw installerError(
			LINUX_INSTALLER_ERROR.ACCOUNT_CONFLICT,
			`sudoers 校验失败: ${check.stderr || "未知错误"}`,
		);
	}
	adapter.chmod(temp, 0o440);
	adapter.rm(SUDOERS_FILE, { force: true });
	adapter.rename(temp, SUDOERS_FILE);
}

/** 校验服务 enabled+active、sudo 可用、Server 侧身份/版本/权限一致。 */
async function verifyInstalled(adapter, { psk, clientId, args }) {
	const status = adapter.exec(["systemctl", "is-active", SERVICE_NAME]);
	if (status.status !== 0 || status.stdout.trim() !== "active") {
		throw installerError(
			LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
			`vcpdeck-client.service 未 active；用 journalctl -u ${SERVICE_NAME} -n 30 --no-pager 查看原因`,
		);
	}
	const enabled = adapter.exec(["systemctl", "is-enabled", SERVICE_NAME]);
	if (enabled.status !== 0 || enabled.stdout.trim() !== "enabled") {
		throw installerError(
			LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
			`vcpdeck-client.service 未 enabled`,
		);
	}
	const sudo = adapter.exec(["sudo", "-u", ACCOUNT_NAME, "--", "sudo", "-n", "true"]);
	if (sudo.status !== 0) {
		throw installerError(
			LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
			`vcpdeck 非交互 sudo 不可用`,
		);
	}
	await waitForClient(adapter, { origin: args.serverOrigin, psk, clientId, version: args.releaseVersion });
}

/** 轮询 Server 安装验收端点；迁移 verify-only 阶段不要求 operational capabilities。 */
async function waitForClient(
	adapter,
	{ origin, psk, clientId, version, timeoutMs = 120_000, requireCapabilities = true },
) {
	const deadline = Date.now() + timeoutMs;
	let last = null;
	while (Date.now() < deadline) {
		try {
			last = await adapter.fetchJson(
				`${origin}/api/client-installer/clients/${encodeURIComponent(clientId)}/status`,
				{ headers: { "x-vcpdeck-psk": psk }, timeoutMs: 15_000 },
			);
			if (
				last.registered &&
				last.online &&
				last.clientVersion === version &&
				(!requireCapabilities || last.capabilitiesReported) &&
				last.installationMode === "systemd-root-equivalent" &&
				last.nonInteractiveSudo === true
			) {
				return last;
			}
		} catch (error) {
			last = { error: error.message };
		}
		await new Promise((r) => setTimeout(r, 3000));
	}
	throw installerError(
		LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
		`Client 未在时限内完成 A2 上线验收；最后状态: ${redactSecrets(JSON.stringify(last), [psk])}`,
	);
}

// ── 真实 adapter ──

function statInfo(path) {
	try {
		// 使用 lstat，必须识别固定布局上的符号链接，而不能跟随链接后再判断类型。
		const st = lstatSync(path, { throwIfNoEntry: false });
		if (!st) return { exists: false };
		let owner = "root";
		try {
			owner = st.uid === 0 ? "root" : uidToName(st.uid);
		} catch {}
		return {
			exists: true,
			type: st.isSymbolicLink()
				? "symlink"
				: st.isDirectory()
					? "dir"
					: st.isFile()
						? "file"
						: "other",
			owner,
		};
	} catch {
		return { exists: false };
	}
}

function uidToName(uid) {
	try {
		const line = execFileSync("getent", ["passwd", String(uid)], {
			encoding: "utf8",
		}).trim();
		return line.split(":")[0];
	} catch {
		return String(uid);
	}
}

function createRealAdapter() {
	return {
		readFile(path) {
			try {
				return readFileSync(path, "utf8");
			} catch (error) {
				// /etc/passwd 中的系统账号常将 home 设为 /dev/null 或 /bin/false，
				// 打开其下子路径会触发 ENOTDIR，与 ENOENT 同属路径不存在。
				if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return "";
				throw error;
			}
		},
		writeFile(path, content, { mode, owner, group } = {}) {
			writeFileSync(path, content, { mode });
			if (owner) chownSync(path, owner === "root" ? 0 : uidToId(owner), gidToId(group ?? owner));
		},
		chmod(path, mode) {
			chmodSync(path, mode);
		},
		chown(path, owner, group) {
			chownSync(path, owner === "root" ? 0 : uidToId(owner), gidToId(group ?? owner));
		},
		rm(path, { force } = {}) {
			rmSync(path, { recursive: true, force: !!force });
		},
		rename(from, to) {
			renameSync(from, to);
		},
		mkdirp(path, { mode, owner } = {}) {
			mkdirSync(path, { recursive: true, mode });
			if (owner) chownSync(path, owner === "root" ? 0 : uidToId(owner), gidToId(owner));
		},
		statInfo,
		realpath(path) {
			return realpathSync(path);
		},
		copyFile(src, dest) {
			copyFileSync(src, dest);
			chmodSync(dest, 0o755);
		},
		symlink(target, linkPath) {
			// linkPath 可能是上次失败留下的真实目录（不只是符号链接），必须递归删除，
			// 否则 rmSync 对目录返回 ERR_FS_EISDIR。
			if (statInfo(linkPath).exists) rmSync(linkPath, { recursive: true, force: true });
			symlinkSync(target, linkPath);
		},
		exec(argv, options = {}) {
			try {
				const stdout = execFileSync(argv[0], argv.slice(1), {
					encoding: "utf8",
					stdio: options.inherit ? "inherit" : ["ignore", "pipe", "pipe"],
				});
				return { status: 0, stdout: stdout || "", stderr: "" };
			} catch (e) {
				return { status: e.status ?? 1, stdout: e.stdout || "", stderr: e.stderr || String(e) };
			}
		},
		copyTree(src, dest) {
			mkdirSync(dest, { recursive: true });
			cpSync(src, dest, { recursive: true });
			try {
				chownSync(dest, 0, 0);
			} catch {}
		},
		chownTree(path, owner, group) {
			const uid = owner === "root" ? 0 : uidToId(owner);
			const gid = gidToId(group ?? owner);
			const visit = (current) => {
				const info = lstatSync(current);
				if (info.isSymbolicLink()) {
					lchownSync(current, uid, gid);
					return;
				}
				chownSync(current, uid, gid);
				if (info.isDirectory()) {
					for (const entry of readdirSync(current)) visit(join(current, entry));
				}
			};
			visit(path);
		},
		execFileSyncExists: (path) => existsSync(path),
		getAccount(name) {
			const probe = spawnSync("getent", ["passwd", name], { encoding: "utf8" });
			if (probe.status !== 0 || !probe.stdout.trim()) return null;
			const parts = probe.stdout.trim().split(":");
			const locked = adapterPasswdLocked(name);
			// /etc/passwd 字段：name:password:uid:gid:gecos:home:shell。
			return { name: parts[0], home: parts[5], shell: parts[6], locked };
		},
		installClientArtifact(opts) {
			execFileSync(opts.nodePath, [
				opts.installerPath,
				"--artifact=client",
				`--zip=${opts.zip}`,
				`--version=${opts.version}`,
				`--app-dir=${opts.appDir}`,
				`--sha256=${opts.sha256}`,
				"--no-env",
				"--force",
			], { stdio: "inherit" });
		},
		mktemp() {
			// 临时文件必须与目标同一文件系统；Bazzite 的 /etc 是独立 Btrfs 子卷，
			// 从 /tmp rename 到 /etc/sudoers.d 会触发 EXDEV。
			return `/etc/sudoers.d/.vcpdeck-sudoers-${process.pid}.tmp`;
		},
		fetchJson: (url, options = {}) => realFetchJson(url, options),
	};
}

function uidToId(name) {
	if (name === "root") return 0;
	try {
		const line = execFileSync("getent", ["passwd", name], { encoding: "utf8" }).trim();
		return Number(line.split(":")[2]);
	} catch {
		return 0;
	}
}

/** 将组名解析为数字 gid，供 chownSync 使用。 */
function gidToId(name) {
	if (typeof name === "number") return name;
	if (name === "root") return 0;
	try {
		const line = execFileSync("getent", ["group", name], { encoding: "utf8" }).trim();
		return Number(line.split(":")[2]);
	} catch {
		return 0;
	}
}

function adapterPasswdLocked(name) {
	try {
		const shadow = readFileSync("/etc/shadow", "utf8");
		const line = shadow.split("\n").find((l) => l.startsWith(`${name}:`));
		if (!line) return false;
		const field = line.split(":")[1] || "";
		return field.startsWith("!") || field === "*";
	} catch {
		return false;
	}
}

async function realFetchJson(url, options = {}) {
	const response = await fetch(url, {
		...options,
		signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
	});
	const text = await response.text();
	let body;
	try {
		body = text ? JSON.parse(text) : {};
	} catch {
		body = {};
	}
	if (!response.ok) {
		throw new Error(body.message || body.code || `${url} HTTP ${response.status}`);
	}
	return body;
}

// ── M1 迁移源发现 ──

/**
 * 发现 M1 迁移源（旧 PM2 安装）。
 * @param {{uid?:number, callerUser?:string, requestedUser?:string, candidates?:Array<object>}} opts
 * candidate: { username, clientId, clientDir, serverOrigin, pm2Process?, releaseActive?, otherApps? }
 * 普通（非 root）调用者只能迁移自己范围内的源；root 多源且未显式指定则拒绝（歧义）。
 */
function discoverMigrationSource(opts = {}) {
	const { uid = process.getuid?.() ?? 0, callerUser, requestedUser, candidates = [] } = opts;

	let pool = candidates;
	if (uid !== 0) {
		// 非 root：显式指向他人源直接拒绝；只能迁移自己（callerUser）的源。
		if (requestedUser && callerUser && requestedUser !== callerUser) {
			throw installerError(
				LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_DENIED,
				`非 root 调用者（${callerUser}）不能迁移其他用户（${requestedUser}）的源`,
			);
		}
		const scopeUser = callerUser || requestedUser;
		if (!scopeUser) {
			throw installerError(
				LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_MISSING,
				"非 root 调用者无法确定迁移源所属用户",
			);
		}
		pool = candidates.filter((c) => c.username === scopeUser);
		if (pool.length === 0) {
			throw installerError(
				LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_MISSING,
				`用户 ${scopeUser} 无可用迁移源`,
			);
		}
	} else {
		if (candidates.length === 0) {
			throw installerError(LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_MISSING, "未发现任何迁移源");
		}
		if (candidates.length > 1 && !requestedUser) {
			throw installerError(
				LINUX_INSTALLER_ERROR.MIGRATION_AMBIGUOUS,
			`发现多个迁移源: ${candidates.map((c) => c.username).join(", ")}；请用 --migrate-from-user=<name> 显式指定`,
			);
		}
		if (requestedUser) {
			pool = candidates.filter((c) => c.username === requestedUser);
			if (pool.length === 0) {
				throw installerError(
					LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_MISSING,
					`用户 ${requestedUser} 无可用迁移源`,
				);
			}
		}
	}
	return resolveMigrationSource(pool[0]);
}

/**
 * 解析本次执行是「清理式迁移」还是「全新安装」（ADR-0027）。
 * `--migrate=true` 强制迁移；`--migrate=false` 强制全新安装；未指定时自动探测存量 PM2 源，
 * 使 `/releases` 页面固定命令直接完成迁移。已有 A2 身份时一律按修复处理，绝不切换身份。
 * 探测到候选但校验不通过时 fail closed（透出具体原因）；需要强制重装时传 `--migrate=false`。
 */
function resolveInstallMode({ args, uid, callerUser, hasA2State, candidates }) {
	if (args.migrate === false) return { kind: "fresh" };
	const discover = () =>
		discoverMigrationSource({
			uid,
			callerUser,
			requestedUser: args.migrateFromUser,
			candidates: Array.isArray(candidates) ? candidates : [],
		});
	if (args.migrate === true) return { kind: "migrate", source: discover() };
	// 有效旧 PM2 与 A2 并存表示迁移未完成：优先恢复迁移并覆盖误生成的 A2 身份。
	// 仅在无旧候选时，已有 A2 才按幂等修复处理，不清理、不改身份。
	if (args.migrateFromUser || (Array.isArray(candidates) && candidates.length > 0)) {
		return { kind: "migrate", source: discover() };
	}
	if (hasA2State) return { kind: "fresh" };
	return { kind: "fresh" };
}

/**
 * 迁移时的有效 Server Origin：以旧配置为准（保留原归属），命令入口只用于取构件。
 * 同一 Server 可能同时有 loopback 与公网入口，因此不能用字串相等判定归属；
 * 旧配置无可用 Origin（或全新安装）时才用命令入口。
 */
function resolveEffectiveOrigin({ plan, args }) {
	const preserved = plan?.kind === "migrate" ? validateOrigin(plan.source?.serverOrigin) : null;
	return preserved || args.serverOrigin;
}

function resolveMigrationSource(c) {
	if (!validateClientId(c.clientId)) {
		throw installerError(LINUX_INSTALLER_ERROR.MIGRATION_INVALID_ID, `Client ID 非法: ${c.clientId}`);
	}
	if (c.pm2Error) {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
			`无法确认旧 PM2 状态，拒绝迁移：${c.pm2Error}`,
		);
	}
	if (!c.pm2Process || c.pm2Process.status !== "online") {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_PM2_NOT_ONLINE,
			`PM2 客户端进程未 online（name=${c.pm2Process?.name}, status=${c.pm2Process?.status}）`,
		);
	}
	if (!PM2_NAME_PATTERN.test(String(c.pm2Process.name || ""))) {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
			`PM2 应用名不合法，拒绝删除: ${c.pm2Process.name}`,
		);
	}
	const expectedExecPath = `${String(c.clientDir || "").replace(/\\/g, "/")}/dist/main.js`;
	const actualExecPath = String(c.pm2Process.pm_exec_path || "").replace(/\\/g, "/");
	if (!expectedExecPath || actualExecPath !== expectedExecPath) {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
			`PM2 客户端入口不属于迁移源: ${c.pm2Process.pm_exec_path || "(缺失)"}`,
		);
	}
	// 清理前所有权校验（ADR-0027）：旧 app-dir 必须是来源用户 canonical HOME 下的
	// `.vcpdeck/launcher-client`，或是 ADR-0018 时代的固定目录 /opt/vcpdeck/launcher-client；
	// 且 launcher.env 不得声明其他 artifact，否则拒绝删除。
	const sourceHome = String(c.sourceHome || dirname(dirname(c.clientDir || "/"))).replace(/\\/g, "/");
	const actualAppDir = String(c.clientDir || "").replace(/\\/g, "/");
	const allowedAppDirs = new Set([`${sourceHome}/.vcpdeck/launcher-client`, LEGACY_OPT_APP_DIR]);
	if (!actualAppDir || !allowedAppDirs.has(actualAppDir)) {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
			`旧安装目录既不是来源用户的 .vcpdeck/launcher-client，也不是 ${LEGACY_OPT_APP_DIR}: ${actualAppDir || "(缺失)"}`,
		);
	}
	if (c.artifact && c.artifact !== "client") {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
			`旧 launcher.env 声明的 artifact 不是 client: ${c.artifact}`,
		);
	}
	if (c.releaseActive) {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_RELEASE_ACTIVE,
			"存在进行中的 Release，请等待其完成后再迁移",
		);
	}
	return {
		username: c.username,
		clientId: c.clientId,
		pm2Name: c.pm2Process.name,
		sourceAppDir: c.clientDir,
		serverOrigin: c.serverOrigin,
		sourceHome: c.sourceHome || dirname(dirname(c.clientDir)),
		startupUnit: c.startupUnit || `pm2-${c.username}.service`,
		// 保留无关 PM2 应用（不删除、不迁移）。
		preserveApps: Array.isArray(c.otherApps) ? c.otherApps : [],
	};
}

/**
 * 执行 M1 迁移切换与有界回退（经注入 adapter，可测试不触达真实系统）。
 * 稳态注册（带 operational 能力）是回滚边界：此前失败自动回退旧 PM2；此后失败仅记 manual-recovery。
 */
/** 为 M1 准备 A2 目录、账户、构件、配置、sudoers 与 systemd，但不启动服务。 */
async function prepareMigrationInstall({ adapter, args, psk, clientId }) {
	preflightSudo(adapter);
	ensureDirs(adapter, [dirname(ENV_FILE), dirname(UNIT_FILE), VAR_DIR]);
	writeAtomic(adapter, CLIENT_ID_FILE, `${clientId}\n`, {
		mode: 0o600,
		owner: "root",
	});
	await installAccount(adapter);
	await installRuntime(adapter, args);
	await installApplication(adapter, args);
	applyRuntimeOwnership(adapter);
	writeAtomic(
		adapter,
		ENV_FILE,
		buildEnvContent({ serverOrigin: args.serverOrigin, psk, clientId }),
		{ mode: 0o640, owner: "root", group: ACCOUNT_NAME },
	);
	writeAtomic(
		adapter,
		PUBLIC_POINTER_FILE,
		buildPublicPointerContent({ clientId, serverOrigin: args.serverOrigin }),
		{ mode: 0o644, owner: "root" },
	);
	installSudoers(adapter);
	writeAtomic(adapter, UNIT_FILE, buildUnitContent(), {
		mode: 0o644,
		owner: "root",
	});
	requireCommand(adapter, ["systemctl", "daemon-reload"], "systemctl daemon-reload");
	requireCommand(adapter, ["systemctl", "enable", SERVICE_NAME], "systemctl enable");
}

/**
 * 执行 M1 清理式迁移（经注入 adapter，可测试不触达真实系统）。
 * 完整材料就绪后停止旧 PM2 Client、只删除 VCPDeck entry 与旧现场，再启动 A2 稳态服务；
 * 失败只记录阶段状态并保留 A2 现场，绝不 resurrect 或恢复旧 PM2（ADR-0023/ADR-0027）。
 */
async function runMigrationCutover({
	adapter,
	source,
	args,
	psk,
	clientId,
	log = () => {},
	failAtSteady = false,
}) {
	const r = adapter;
	const record = (name) => r.record?.(name);
	const exec = (argv, label) => {
		const result = r.exec(argv);
		if (result.status !== 0) {
			throw installerError(LINUX_INSTALLER_ERROR.VERIFICATION_FAILED, `${label} 执行失败`);
		}
		return result;
	};
	const startupUnit = source.startupUnit || `pm2-${source.username}.service`;
	const preserveApps = Array.isArray(source.preserveApps) ? source.preserveApps : [];
	const oldAppDir = source.sourceAppDir;
	const oldStatePath = `${source.sourceHome}/.vcpdeck/client-install.json`;
	let oldClientStopped = false;
	log(`[vcpdeck-linux] 迁移源用户=${source.username}；保留无关 PM2 应用: ${preserveApps.join(", ") || "(无)"}`);

	record("prepare-system-install");
	if (typeof r.installClientArtifact === "function") {
		await prepareMigrationInstall({ adapter: r, args, psk, clientId });
	}

	try {
		record("record-old");
		// 旧条目的 PM2 名称不固定，必须按探测到的名称删除。
		const oldClient = runAsUser(r, source.username, pm2Command(`delete ${source.pm2Name}`));
		if (oldClient?.status !== 0) {
			throw installerError(
				LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
				`删除旧 VCPDeck PM2 进程失败（${source.pm2Name}）`,
			);
		}
		oldClientStopped = true;
		record("stop-old-client");
		// 保留其他 PM2 应用：只 save，不 kill PM2 daemon。
		// save 失败会把已删除的 VCPDeck entry 留在旧 dump，重启时 pm2 resurrect 会把它拉回来。
		const saved = runAsUser(r, source.username, PM2_SAVE_COMMAND);
		if (saved?.status !== 0) {
			throw installerError(
				LINUX_INSTALLER_ERROR.VERIFICATION_FAILED,
				"保留剩余 PM2 应用失败（pm2 save）",
			);
		}
		record("save-remaining-pm2");
		// 无其他 PM2 应用时旧自启已无作用；有其他应用时保留旧 startup unit。
		if (preserveApps.length === 0) {
			exec(["systemctl", "disable", startupUnit], "禁用旧自启");
		}
		record("remove-old-startup-if-unused");
		// 参数数组删除，不经 shell 拼接；路径来自已确认的迁移源。
		exec(["rm", "-rf", oldAppDir], "删除旧 app-dir");
		record("remove-old-app-dir");
		exec(["rm", "-f", oldStatePath], "删除旧安装状态");
		record("remove-old-install-state");

		exec(["systemctl", "restart", SERVICE_NAME], "启动稳态服务");
		record("start-new-steady");
		record("wait-new-full");
		const status = await waitForClient(r, {
			origin: args.serverOrigin,
			psk,
			clientId,
			version: args.releaseVersion,
			requireCapabilities: true,
		});
		const steadyOk =
			!failAtSteady &&
			status.registered &&
			status.online &&
			status.clientVersion === args.releaseVersion &&
			status.capabilitiesReported &&
			status.installationMode === "systemd-root-equivalent" &&
			status.nonInteractiveSudo === true;
		if (!steadyOk) {
			return failClosed(log, record, clientId, "稳态全能力验收未通过");
		}

		record("mark-done");
		log("[vcpdeck-linux] M1 迁移完成");
		return { outcome: "done", clientId };
	} catch (error) {
		// 旧 Client 已删除时不能留下空窗：记录阶段状态并保留 A2 现场供同一命令重跑，不恢复旧 PM2。
		if (!oldClientStopped) throw error;
		return failClosed(log, record, clientId, error.message);
	}
}

/** 失败收敛：记录阶段状态、保留 A2 现场，不 resurrect 旧 PM2。 */
function failClosed(log, record, clientId, reason) {
	record("mark-failed");
	log(`[vcpdeck-linux] 迁移失败，保留 A2 现场并可用同一命令重跑: ${reason}`);
	return { outcome: "failed", clientId };
}

// ── 权限门禁 ──

/** 确认运行环境为 root 或可 sudo；返回提权执行器。失败时本机尚未发生任何改动。 */
function requirePrivileged({ uid = process.getuid?.() } = {}) {
	if (uid === 0) return { elevated: false, exec: (argv, o) => execSyncReal(argv, o) };
	const probe = spawnSync("sudo", ["-v"], { stdio: "ignore" });
	if (probe.status !== 0) {
		throw installerError(
			LINUX_INSTALLER_ERROR.SUDO_AUTH_FAILED,
			"sudo 认证失败；升级为系统级部署需要 root 或可完成 sudo 认证的用户（需要时可交互输入密码），当前未改动任何既有安装，也不回退到用户态安装",
		);
	}
	return { elevated: true, exec: (argv, o) => execSyncReal(["sudo", ...argv], o) };
}

function execSyncReal(argv, options = {}) {
	try {
		const out = execFileSync(argv[0], argv.slice(1), {
			encoding: "utf8",
			stdio: options.inherit ? "inherit" : ["ignore", "pipe", "pipe"],
		});
		return { status: 0, stdout: out || "", stderr: "" };
	} catch (e) {
		return { status: e.status ?? 1, stdout: e.stdout || "", stderr: e.stderr || String(e) };
	}
}

/** 稳定读取 client-id（/var/lib 下；缺失则生成）。 */
function ensureClientId(adapter) {
	const existing = adapter.readFile(CLIENT_ID_FILE, "utf8");
	if (existing && validateClientId(existing.trim())) return existing.trim();
	const id = randomUUID();
	adapter.writeFile(CLIENT_ID_FILE, id, { mode: 0o600, owner: "root" });
	return id;
}

/**
 * 发现存量 PM2 迁移源（真实系统扫描）：枚举登录用户家目录下的 `.vcpdeck/launcher-client`，
 * 读取 client-id、Server Origin 与 PM2 进程状态，构造候选源列表（异常安全，返回 []）。
 * 仅用于 `--migrate` 分支（M1）。
 */
/**
 * 读取本机 passwd 中的用户与其 canonical HOME（不经 shell 拼接用户名）。
 * 扫描失败必须抛出：异常被吞成“无候选”会让安装器静默创建第二个身份。
 */
function scanUserHomes(adapter) {
	const result = adapter.exec?.(["getent", "passwd"]);
	if (result?.status !== 0) {
		throw new Error(result?.stderr?.trim() || `getent passwd 退出码 ${result?.status ?? "未知"}`);
	}
	return (result?.stdout || "")
		.split("\n")
		.map((line) => line.trim().split(":"))
		.filter((parts) => parts.length >= 7)
		.filter((parts) => /^\//.test(parts[5]))
		.filter((parts) => !HOME_SKIP_DIRS.has(parts[0]))
		.map((parts) => ({ username: parts[0], home: parts[5] }));
}

function collectMigrationSources(adapter) {
	try {
		// 迁移源包括 /home、/var/home 下的用户安装，以及 root 的旧安装（云主机常见
		// 以 root 跑 PM2）；canonical home 可避免 Bazzite 的 /home 与 /var/home 重复候选。
		const homes = scanUserHomes(adapter).filter(
			({ home }) => home === "/root" || /^\/(?:home|var\/home)\//.test(home),
		);
		const candidates = [];
		const legacyInfo = adapter.statInfo(LEGACY_OPT_APP_DIR);
		for (const { username, home } of homes) {
			// ADR-0018 时代的固定旧安装目录：按属主归属到对应用户，避免多用户重复候选。
			const appDirs = [`${home}/.vcpdeck/launcher-client`];
			if (legacyInfo?.exists && legacyInfo.owner === username) appDirs.push(LEGACY_OPT_APP_DIR);
			for (const appDir of appDirs) {
				const appInfo = adapter.statInfo(appDir);
				if (!appInfo || !appInfo.exists) continue;
				// PM2 查询失败必须把原因带在候选上：静默当成“没有旧安装”会新建第二身份。
				let pm2List = null;
				let pm2Error = null;
				try {
					pm2List = readPm2List(adapter, username);
				} catch (error) {
					pm2Error = error instanceof Error ? error.message : String(error);
				}
				const pm2Process = pm2List ? pickLegacyClientProcess(pm2List, appDir) : null;
				candidates.push({
					username,
					clientId: readClientIdFromDir(adapter, appDir, home),
					clientDir: appDir,
					sourceHome: home,
					serverOrigin: readOriginFromEnv(adapter, appDir),
					artifact: readArtifactFromEnv(adapter, appDir),
					pm2Process,
					pm2Error,
					otherApps: pm2List ? otherPm2AppNames(pm2List, pm2Process?.name) : [],
					releaseActive: readReleaseActive(adapter, appDir),
					startupUnit: `pm2-${username}.service`,
				});
			}
		}
		return candidates;
	} catch (error) {
		// 已带稳定错误码的拒绝（如多条目歧义）必须原样透出，不能被盖成“扫描失败”。
		if (error?.code) throw error;
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
			`扫描迁移源失败，拒绝创建新身份：${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

/**
 * 探测未被识别为迁移源的旧 VCPDeck 安装痕迹（只读，不删除）。
 * @returns {string[]} 命中说明；空数组表示未发现旧安装。
 */
function findLegacyClientTraces(adapter) {
	const traces = [];
	const seenHomes = new Set();
	for (const { home } of scanUserHomes(adapter)) {
		if (seenHomes.has(home)) continue;
		seenHomes.add(home);
		// 系统服务账号的 home 常为 /dev/null、/bin/false 等非目录占位路径，直接跳过。
		const homeInfo = adapter.statInfo(home);
		if (homeInfo?.exists && homeInfo.type && homeInfo.type !== "dir" && homeInfo.type !== "symlink") {
			continue;
		}
		const identity = join(home, ".vcpdeck", "client-id");
		try {
			if (validateClientId(String(adapter.readFile?.(identity) || "").trim())) {
				traces.push(`旧身份文件 ${identity}`);
			}
		} catch (error) {
			if (!error || (error.code !== "ENOENT" && error.code !== "ENOTDIR")) throw error;
		}
		const legacyAppDir = join(home, ".vcpdeck", "launcher-client");
		if (adapter.statInfo(legacyAppDir)?.exists) traces.push(`旧安装目录 ${legacyAppDir}`);
	}
	if (adapter.statInfo(LEGACY_OPT_APP_DIR)?.exists) {
		traces.push(`旧安装目录 ${LEGACY_OPT_APP_DIR}`);
	}
	return traces;
}

/** 从应用目录或旧身份路径读取 client-id（不存在/非法返回 null）。 */
function readClientIdFromDir(adapter, appDir, home = "") {
	try {
		const candidates = [
			`${appDir}/client-id`,
			`${dirname(appDir)}/client-id`,
			// 旧版安装器的权威路径是 ~/.vcpdeck/client-id，而不是 launcher-client 下；
			// ADR-0018 时代的 /opt/vcpdeck/launcher-client 布局只能从这里读到身份。
			home ? `${home}/.vcpdeck/client-id` : null,
		].filter(Boolean);
		for (const path of candidates) {
			const raw = adapter.readFile?.(path);
			const id = typeof raw === "string" ? raw.trim() : "";
			if (validateClientId(id)) return id;
		}
		return null;
	} catch {
		return null;
	}
}

/** 从应用目录 Launcher 环境读取 Server Origin（不存在返回 null）。 */
function readOriginFromEnv(adapter, appDir) {
	try {
		const raw = adapter.readFile?.(`${appDir}/launcher.env`);
		if (typeof raw !== "string") return null;
		const match = raw.match(/^VCPDECK_SERVER=(\S+)/m);
		return match ? validateOrigin(match[1]) || match[1] : null;
	} catch {
		return null;
	}
}

/** 从应用目录 Launcher 环境读取 VCPDECK_ARTIFACT（不存在返回 null）。 */
function readArtifactFromEnv(adapter, appDir) {
	try {
		const raw = adapter.readFile?.(`${appDir}/launcher.env`);
		if (typeof raw !== "string") return null;
		const match = raw.match(/^VCPDECK_ARTIFACT=(\S+)/m);
		return match ? match[1] : null;
	} catch {
		return null;
	}
}

/** 以指定用户执行固定的 PM2 查询命令；不拼接不可信 shell 片段。 */
function runAsUser(adapter, username, command) {
	return adapter.exec?.(["su", "-", username, "-c", command]);
}

// 旧的 PM2 应用名可被自定义（如 vcp-admin），但必须是我们能把入 shell 命令的普通 token。
const PM2_NAME_PATTERN = /^[A-Za-z0-9._@-]+$/;

/**
 * 以目标用户身份查找 Node 与 PM2 的 shell 片段。
 * 优先 VCPDeck 私有安装；否则找用户 nvm 或系统全局安装（旧 Linux 安装常用
 * `~/.nvm` 全局 PM2）。不用 `command -v pm2` 的 shim：其 shebang 依赖非交互
 * PATH 里的 node，而迁移流程不控制该 PATH。
 * 私有 Node 只用固定层级 glob，避免依赖 GNU find 的 `-executable`（该判定在
 * MSYS/非 Linux 环境与 Linux 不一致，不能作为迁移前置条件）。
 */
const PM2_RESOLVE_SNIPPET =
	'node=""; pm2=""; ' +
	'if [ -f "$HOME/.vcpdeck/tools/pm2/node_modules/pm2/bin/pm2" ]; then ' +
	'pm2="$HOME/.vcpdeck/tools/pm2/node_modules/pm2/bin/pm2"; ' +
	'for n in "$HOME/.vcpdeck/runtime/node"/*/bin/node "$HOME/.vcpdeck/runtime/node"/bin/node; do ' +
	'[ -x "$n" ] || continue; ' +
	'node="$n"; break; ' +
	'done; ' +
	'else ' +
	'for c in "$HOME/.nvm/versions/node"/*/lib/node_modules/pm2/bin/pm2 /usr/local/lib/node_modules/pm2/bin/pm2 /usr/lib/node_modules/pm2/bin/pm2; do ' +
	'[ -f "$c" ] || continue; ' +
	'n="${c%/lib/node_modules/pm2/bin/pm2}/bin/node"; ' +
	'[ -x "$n" ] || continue; ' +
	'node="$n"; pm2="$c"; break; ' +
	'done; ' +
	'fi; ';
const pm2Command = (pm2Args) =>
	`${PM2_RESOLVE_SNIPPET}[ -n "$node" ] && [ -n "$pm2" ] && "$node" "$pm2" ${pm2Args}`;
const PM2_JLIST_COMMAND = pm2Command("jlist");
const PM2_SAVE_COMMAND = pm2Command("save");

/** 读取指定用户的 PM2 进程列表；查询失败必须抛错，不得被当成“没有旧安装”。 */
function readPm2List(adapter, username) {
	const res = runAsUser(adapter, username, PM2_JLIST_COMMAND);
	if (res?.status !== 0) {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
			`无法读取用户 ${username} 的 PM2 进程列表，拒绝迁移：${String(res?.stderr || "").trim() || `退出码 ${res?.status}`}`,
		);
	}
	try {
		const list = JSON.parse(res.stdout || "[]");
		if (!Array.isArray(list)) throw new Error("jlist 不是数组");
		return list;
	} catch (error) {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
			`用户 ${username} 的 PM2 进程列表无法解析，拒绝迁移：${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

/** 旧 PM2 条目实际执行的 Launcher 脚本（兼容 pm_exec_path=node、脚本在 args 的旧写法）。 */
function pm2EntryScript(proc) {
	const env = proc?.pm2_env || {};
	const exec = String(env.pm_exec_path || "");
	if (exec.endsWith(".js")) return exec;
	const rawArgs = Array.isArray(env.args) ? env.args : String(env.args || "").split(/\s+/);
	return rawArgs.map((arg) => String(arg)).find((arg) => arg.endsWith(".js")) || exec;
}

/**
 * 从 PM2 列表挑选迁移目标条目。
 * 旧安装的名称与启动形式都不固定（`vcpdeck-client-launcher`、`vcp-admin`，或
 * pm_exec_path 指向 node 而脚本在 args），因此按名称或 Launcher 脚本路径匹配；
 * 多个匹配一律 fail closed。
 */
function pickLegacyClientProcess(list, clientDir) {
	const expected = `${String(clientDir || "").replace(/\\/g, "/")}/dist/main.js`;
	const matches = list.filter(
		(p) =>
			p &&
			(p.name === PM2_NAME || String(pm2EntryScript(p)).replace(/\\/g, "/") === expected),
	);
	if (matches.length === 0) return null;
	if (matches.length > 1) {
		throw installerError(
			LINUX_INSTALLER_ERROR.MIGRATION_AMBIGUOUS,
			`PM2 中存在多个 VCPDeck Client 条目: ${matches.map((p) => p.name).join(", ")}`,
		);
	}
	const proc = matches[0];
	const status = proc.pm2_env && proc.pm2_env.status === "online" ? "online" : "stopped";
	return { name: proc.name, status, pm_exec_path: pm2EntryScript(proc) };
}

/** 列出除待迁移条目外仍需保留的 PM2 应用名（决定是否停用旧自启）。 */
function otherPm2AppNames(list, excludeName) {
	return list.map((p) => p && p.name).filter((n) => n && n !== excludeName);
}

/** 判断应用目录是否有进行中的 Release（存在 release 标记文件）。 */
function readReleaseActive(adapter, appDir) {
	try {
		const info = adapter.statInfo(`${appDir}/release-in-progress`);
		return Boolean(info && info.exists);
	} catch {
		return false;
	}
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const { elevated } = requirePrivileged();
	const adapter = createRealAdapter();
	const commandOrigin = args.serverOrigin;
	let psk = "";
	const log = (msg) => console.log(redactSecrets(msg, [psk]));
	try {
		const uid = process.getuid?.() ?? 0;
		const candidates = collectMigrationSources(adapter);
		const hasA2State = validateClientId(
			String(adapter.readFile(CLIENT_ID_FILE, "utf8") || "").trim(),
		);
		const plan = resolveInstallMode({
			args,
			uid,
			callerUser: process.env.SUDO_USER,
			hasA2State,
			candidates,
		});
		// 迁移保留原归属：Server 以旧配置为准，命令入口只用于取本次构件。
		args.serverOrigin = resolveEffectiveOrigin({ plan, args });
		if (args.serverOrigin !== commandOrigin) {
			log(`[vcpdeck-linux] 迁移保留旧 Server: ${args.serverOrigin}（命令入口 ${commandOrigin}）`);
		}
		// 旧 Server 不可达时不执行任何破坏性动作（构件已下载，现场未动）。
		psk = await bootstrapSecret(args).catch((error) => {
			const detail = `${args.serverOrigin} 获取安装凭据失败（${error instanceof Error ? error.message : String(error)}）`;
			if (plan.kind !== "migrate") {
				throw installerError(LINUX_INSTALLER_ERROR.VERIFICATION_FAILED, detail);
			}
			throw installerError(
				LINUX_INSTALLER_ERROR.MIGRATION_SERVER_UNREACHABLE,
				`迁移源 ${detail}；旧安装未改动。如需放弃旧身份改为全新安装，请传 --migrate=false`,
			);
		});
		if (plan.kind === "fresh" && args.migrate !== false) {
			// 护栏：旧安装正在跑（或在旧布局里），但未能识别为可迁移源时不得静默新建身份，
			// 否则会出现在线双 Client（如 root + /opt/vcpdeck 旧布局）。
			const traces = findLegacyClientTraces(adapter);
			if (traces.length > 0) {
				throw installerError(
					LINUX_INSTALLER_ERROR.MIGRATION_SOURCE_INVALID,
					`检测到未识别的旧 VCPDeck 安装痕迹（${traces.join("；")}），拒绝以新身份安装，避免与在跑的旧 Client 形成同机双实例；请先人工处理旧安装，确认要新建身份时传 --migrate=false`,
				);
			}
		}
		if (plan.kind === "migrate") {
			const source = plan.source;
			log(
				`[vcpdeck-linux] 检测到迁移源用户=${source.username}，改走清理式迁移（已有 A2 现场时不会切换身份）`,
			);
			const result = await runMigrationCutover({
				adapter,
				source,
				args: { ...args },
				psk,
				clientId: source.clientId,
				log,
			});
			console.log(`\n[vcpdeck-linux] 迁移${result.outcome === "done" ? "完成" : "失败（已保留 A2 现场，可用同一命令重跑）"}`);
		} else {
			// 全新安装才创建持久 client-id；迁移必须从旧现场读取并保留原 ID。
			assertSafeLayout(VAR_DIR, adapter.statInfo(VAR_DIR));
			adapter.mkdirp(VAR_DIR, { mode: 0o755, owner: "root" });
			const clientId = ensureClientId(adapter);
			const state = await runFreshInstall({ adapter, args: { ...args }, psk, clientId, log });
			console.log(`\n[vcpdeck-linux] 安装成功（${state.mode}）`);
		}
	} catch (error) {
		console.error(`\n[vcpdeck-linux] 安装失败 [${error.code || "UNKNOWN"}]: ${redactSecrets(error.message, [psk])}`);
		process.exitCode = 1;
	}
	void elevated;
}

async function bootstrapSecret(args) {
	// 通过 Server bootstrap 获取 PSK（提升权限后再取，避免泄露到普通用户环境）。
	const response = await fetch(`${args.serverOrigin}/api/client-installer/bootstrap`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ platform: "linux-x64" }),
		signal: AbortSignal.timeout(60_000),
	});
	const body = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.message || `bootstrap HTTP ${response.status}`);
	if (!body.psk) throw new Error("bootstrap 未返回 PSK");
	return body.psk;
}

if (require.main === module) {
	main().catch((error) => {
		console.error(`[vcpdeck-linux] 失败: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	});
}

module.exports = {
	APP_DIR,
	VAR_DIR,
	HOME_DIR,
	ENV_FILE,
	PUBLIC_POINTER_FILE,
	SUDOERS_FILE,
	UNIT_FILE,
	CLIENT_ID_FILE,
	STATE_FILE,
	SERVICE_NAME,
	ACCOUNT_NAME,
	ACCOUNT_SHELL,
	LINUX_INSTALLER_ERROR,
	parseArgs,
	validateOrigin,
	normalizeOrigin,
	validateClientId,
	buildUnitContent,
	buildSudoersContent,
	buildEnvContent,
	planFreshInstall,
	redactSecrets,
	assertSafeLayout,
	checkAccount,
	installAccount,
	installApplication,
	commandAvailable,
	preflightSudo,
	writeAtomic,
	runFreshInstall,
	discoverMigrationSource,
	collectMigrationSources,
	scanUserHomes,
	findLegacyClientTraces,
	PM2_RESOLVE_SNIPPET,
	pm2EntryScript,
	pickLegacyClientProcess,
	otherPm2AppNames,
	resolveInstallMode,
	resolveEffectiveOrigin,
	runMigrationCutover,
	installRuntime,
	ensureClientId,
	requirePrivileged,
	createRealAdapter,
};
