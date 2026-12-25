import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const repoRoot = resolve(pkgRoot, "..", "..");
const distDir = join(pkgRoot, "dist");

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

// 1. 打包 DSH Cordis 后端为单文件 ESM dist/index.mjs（注入 createRequire 兼容 CJS 依赖里的 node:* require）
esbuild.buildSync({
	entryPoints: [join(pkgRoot, "dist-tsc", "index.js")],
	bundle: true,
	platform: "node",
	target: "node22",
	format: "esm",
	external: ["node:sqlite", "@deepseek-ai/schemastery"],
	banner: {
		js: 'import { createRequire as __vcpdeckCreateRequire } from "node:module"; const require = __vcpdeckCreateRequire(import.meta.url);',
	},
	outfile: join(distDir, "index.mjs"),
});

// 2. 校验并复制 DSH 浏览器客户端 dist/client.js
const clientSrc = join(pkgRoot, "ui", "client.js");
const clientCode = readFileSync(clientSrc, "utf8");
// 编译期语法自检，杜绝明显语法错误
new Function(clientCode);
writeFileSync(join(distDir, "client.js"), clientCode, "utf8");

// 3. 复制 cordis.patch.yml
copyFileSync(
	join(pkgRoot, "plugin", "cordis.patch.yml"),
	join(distDir, "cordis.patch.yml"),
);

// 4. 打包随包技能文件（vcpdeck / horon-memory / horon-reflex）
const skillsOut = join(distDir, "skills");
mkdirSync(skillsOut, { recursive: true });

const vcpdeckSkillSrc = join(repoRoot, "skills", "vcpdeck");
if (existsSync(vcpdeckSkillSrc)) {
	cpSync(vcpdeckSkillSrc, join(skillsOut, "vcpdeck"), { recursive: true });
}
const agySkillsSrc = join(repoRoot, "packages", "agy-plugin", "plugin", "skills");
for (const name of ["horon-memory", "horon-reflex"]) {
	const src = join(agySkillsSrc, name);
	if (existsSync(src)) {
		cpSync(src, join(skillsOut, name), { recursive: true });
	}
}

console.log(`[dsh-plugin] Bundled standalone DSH Cordis plugin -> ${distDir}`);
