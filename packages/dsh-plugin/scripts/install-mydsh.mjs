import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const distDir = join(pkgRoot, "dist");

if (!existsSync(join(distDir, "index.mjs"))) {
	throw new Error("请先运行 `pnpm --filter @vcpdeck/dsh-studio build` 生成 dist/");
}

const mydshRoot = process.env.MYDSH_ROOT?.trim() || "D:\\mydsh";
const targetDir = join(mydshRoot, "plugins", "vcpdeck-studio");
mkdirSync(targetDir, { recursive: true });

const pkg = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8"));
const runtimePkg = {
	name: pkg.name,
	version: pkg.version,
	private: true,
	description: pkg.description,
	keywords: pkg.keywords,
	type: "module",
	main: "./dist/index.mjs",
	exports: pkg.exports,
	files: pkg.files,
	dsh: pkg.dsh,
};

writeFileSync(
	join(targetDir, "package.json"),
	`${JSON.stringify(runtimePkg, null, 2)}\n`,
	"utf8",
);
cpSync(distDir, join(targetDir, "dist"), { recursive: true, force: true });

console.log(`[dsh-plugin] Installed @vcpdeck/dsh-studio -> ${targetDir}`);
console.log(
	"[dsh-plugin] 提示：请在 DSH profile 中加载该插件，验收通过后再停用旧 horon-harness、旧 vcpdeck 及 mcp-manager.json 中的 vcpdeck-default / vcpdeck-pf-local。",
);
