import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const distDir = join(pkgRoot, "dist");
const bundleRoot = join(distDir, "bundle");

if (!existsSync(join(bundleRoot, "plugin.json"))) {
	throw new Error("请先运行 `pnpm --filter @vcpdeck/agy-plugin build` 生成 dist/bundle/");
}

const pkgJson = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8"));
const version = String(pkgJson.version || "0.0.0");

function collectFiles(rootDir, currentDir = rootDir, out = []) {
	for (const entry of readdirSync(currentDir)) {
		const full = join(currentDir, entry);
		const st = statSync(full);
		if (st.isDirectory()) {
			collectFiles(rootDir, full, out);
		} else if (st.isFile()) {
			const rel = relative(rootDir, full).replace(/\\/g, "/");
			out.push({
				path: rel,
				b64: readFileSync(full).toString("base64"),
			});
		}
	}
	return out;
}

const files = collectFiles(bundleRoot).sort((a, b) => a.path.localeCompare(b.path));
const payloadB64 = gzipSync(Buffer.from(JSON.stringify(files), "utf8"), { level: 9 }).toString("base64");

// 1. 生成零依赖单文件自解压安装器：node install-vcpdeck-studio-v<ver>.mjs
const selfExtractorName = `install-vcpdeck-studio-v${version}.mjs`;
const selfExtractorPath = join(distDir, selfExtractorName);
const selfExtractorCode = `#!/usr/bin/env node
/**
 * VCPDeck Agent Studio (vcpdeck-studio v${version}) 跨平台单文件一键安装器
 * 用法：node ${selfExtractorName} [--dir <目标插件目录>]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const VERSION = ${JSON.stringify(version)};
const PAYLOAD_B64 = ${JSON.stringify(payloadB64)};

function parseTargetDir() {
\tconst idx = process.argv.indexOf("--dir");
\tif (idx >= 0 && process.argv[idx + 1]) {
\t\treturn resolve(process.argv[idx + 1]);
\t}
\tif (process.env.VCPDECK_STUDIO_INSTALL_DIR?.trim()) {
\t\treturn resolve(process.env.VCPDECK_STUDIO_INSTALL_DIR.trim());
\t}
\treturn join(homedir(), ".gemini", "config", "plugins", "vcpdeck-studio");
}

function checkNodeVersion() {
\tconst [major, minor] = process.versions.node.split(".").map((n) => Number(n));
\tif (major < 22 || (major === 22 && minor < 5)) {
\t\tconsole.warn(
\t\t\t\`[警告] 当前 Node.js 版本为 v\${process.versions.node}，内嵌 Horon 本地门禁需要 Node.js >= 22.5（内置 node:sqlite）。VCP 基础功能仍可工作，但建议升级 Node.js。\`,
\t\t);
\t}
}

function checkConflicts(targetDir) {
\tconst geminiConfigDir = join(homedir(), ".gemini", "config");
\tconst legacyPluginDir = join(geminiConfigDir, "plugins", "vcp-agent-studio");
\tif (existsSync(legacyPluginDir) && resolve(legacyPluginDir) !== resolve(targetDir)) {
\t\tconsole.warn(\`[提示] 检测到旧版插件目录：\${legacyPluginDir}，请在 Antigravity 插件页停用旧版 vcp-agent-studio 以防 Hook 双重触发。\`);
\t}
\tconst globalHooksPath = join(geminiConfigDir, "hooks.json");
\tif (existsSync(globalHooksPath)) {
\t\ttry {
\t\t\tconst raw = readFileSync(globalHooksPath, "utf8").trim();
\t\t\tif (raw && raw !== "{}" && /horon|vcp/i.test(raw)) {
\t\t\t\tconsole.warn(\`[提示] 检测到全局 \${globalHooksPath} 中可能残留旧版 Horon/VCP hooks，请检查清理以免双触发。\`);
\t\t\t}
\t\t} catch {
\t\t\t/* ignore */
\t\t}
\t}
}

const targetDir = parseTargetDir();
checkNodeVersion();

const files = JSON.parse(gunzipSync(Buffer.from(PAYLOAD_B64, "base64")).toString("utf8"));
mkdirSync(targetDir, { recursive: true });
for (const f of files) {
\tconst outPath = join(targetDir, ...f.path.split("/"));
\tmkdirSync(dirname(outPath), { recursive: true });
\twriteFileSync(outPath, Buffer.from(f.b64, "base64"));
}

console.log(\`[vcpdeck-studio] 已成功安装 v\${VERSION}（共 \${files.length} 个文件）-> \${targetDir}\`);
checkConflicts(targetDir);
console.log("");
console.log("后续步骤：");
console.log("  1. 打开 Antigravity -> Plugins（自定义插件），启用 vcpdeck-studio；");
console.log("  2. 重启 Antigravity 使 Hooks 与 MCP Server 生效；");
console.log("  3. 在右侧 VCP Agents (Deck) 侧栏 ->「Horon 电路」页签填入 Remote Key 并点击「↻ 同步规则库」。");
`;

writeFileSync(selfExtractorPath, selfExtractorCode, { encoding: "utf8", mode: 0o755 });

// 2. 组装带双击入口的通用 .zip 分发包：vcpdeck-studio-v<ver>.zip
const stageDir = join(distDir, "installer-stage");
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });
cpSync(bundleRoot, join(stageDir, "plugin"), { recursive: true });

writeFileSync(
	join(stageDir, "install.cmd"),
	[
		"@echo off",
		"chcp 65001 >nul",
		"echo [vcpdeck-studio] 正在安装 VCPDeck Agent Studio 插件...",
		'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"',
		"if errorlevel 1 (",
		"  echo.",
		"  echo [错误] 安装失败，请查看上方提示。",
		"  pause",
		"  exit /b 1",
		")",
		"echo.",
		"pause",
	].join("\r\n") + "\r\n",
	"utf8",
);

writeFileSync(
	join(stageDir, "install.ps1"),
	[
		"$ErrorActionPreference = 'Stop'",
		"$src = Join-Path $PSScriptRoot 'plugin'",
		"$dst = if ($env:VCPDECK_STUDIO_INSTALL_DIR) { $env:VCPDECK_STUDIO_INSTALL_DIR.Trim() } else { Join-Path $HOME '.gemini\\config\\plugins\\vcpdeck-studio' }",
		"if (-not (Test-Path (Join-Path $src 'plugin.json'))) { throw '找不到 plugin/plugin.json，请先完整解压压缩包。' }",
		"New-Item -ItemType Directory -Force -Path $dst | Out-Null",
		"Copy-Item -Path (Join-Path $src '*') -Destination $dst -Recurse -Force",
		"Write-Host \"[vcpdeck-studio] 已成功安装 v" + version + " -> $dst\" -ForegroundColor Green",
		"try {",
		"  $nv = (node -v).TrimStart('v').Split('.')",
		"  if ([int]$nv[0] -lt 22 -or ([int]$nv[0] -eq 22 -and [int]$nv[1] -lt 5)) {",
		"    Write-Warning \"当前 Node.js 为 v$($nv -join '.')，内嵌 Horon 门禁建议升级至 Node.js >= 22.5。\"",
		"  }",
		"} catch {",
		"  Write-Warning '未检测到 node 命令，请确保已安装 Node.js >= 22.5 并加入 PATH。'",
		"}",
		"Write-Host '请在 Antigravity 自定义插件页启用 vcpdeck-studio 并重启 Antigravity。'",
	].join("\r\n") + "\r\n",
	"utf8",
);

writeFileSync(
	join(stageDir, "install.sh"),
	[
		"#!/usr/bin/env sh",
		"set -eu",
		'SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
		'TARGET_DIR="${VCPDECK_STUDIO_INSTALL_DIR:-$HOME/.gemini/config/plugins/vcpdeck-studio}"',
		'mkdir -p "$TARGET_DIR"',
		'cp -R "$SCRIPT_DIR/plugin/." "$TARGET_DIR/"',
		`echo "[vcpdeck-studio] 已成功安装 v${version} -> $TARGET_DIR"`,
		'echo "请在 Antigravity 自定义插件页启用 vcpdeck-studio 并重启 Antigravity。"',
	].join("\n") + "\n",
	{ encoding: "utf8", mode: 0o755 },
);

const zipName = `vcpdeck-studio-v${version}.zip`;
const zipPath = join(distDir, zipName);
rmSync(zipPath, { force: true });

if (process.platform === "win32") {
	execFileSync(
		"powershell",
		[
			"-NoProfile",
			"-Command",
			`Compress-Archive -Path '${stageDir}\\*' -DestinationPath '${zipPath}' -Force`,
		],
		{ stdio: "inherit" },
	);
} else {
	execFileSync("zip", ["-rq", zipPath, "."], { cwd: stageDir, stdio: "inherit" });
}
rmSync(stageDir, { recursive: true, force: true });

const mjsKb = (statSync(selfExtractorPath).size / 1024).toFixed(1);
const zipKb = (statSync(zipPath).size / 1024).toFixed(1);
console.log(`[agy-plugin] 单文件安装器 -> ${selfExtractorPath} (${mjsKb} KB)`);
console.log(`[agy-plugin] 通用 ZIP 包  -> ${zipPath} (${zipKb} KB)`);
