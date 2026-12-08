import { cpSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const bundleRoot = join(pkgRoot, "dist", "bundle");

if (!existsSync(join(bundleRoot, "plugin.json"))) {
	throw new Error("请先运行 `pnpm --filter @vcpdeck/agy-plugin build` 生成 dist/bundle/");
}

const targetDir =
	process.env.VCPDECK_STUDIO_INSTALL_DIR?.trim() ||
	join(homedir(), ".gemini", "config", "plugins", "vcpdeck-studio");

mkdirSync(targetDir, { recursive: true });
cpSync(bundleRoot, targetDir, { recursive: true, force: true });
console.log(`[agy-plugin] Installed vcpdeck-studio plugin -> ${targetDir}`);
console.log("[agy-plugin] 提示：请在 Antigravity 自定义插件页启用 vcpdeck-studio（并停用旧版 vcp-agent-studio 以防 Hook 双重触发）。");
