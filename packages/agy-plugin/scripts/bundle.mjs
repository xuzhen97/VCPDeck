import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const distDir = join(pkgRoot, "dist");
const bundleRoot = join(distDir, "bundle");
const bundleDist = join(bundleRoot, "dist");

mkdirSync(distDir, { recursive: true });
rmSync(bundleRoot, { recursive: true, force: true });
mkdirSync(bundleDist, { recursive: true });

const pkgJson = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8"));
const studioVersion = String(pkgJson.version || "0.45.1");
const versionDefine = {
	__VCPDECK_STUDIO_VERSION__: JSON.stringify(studioVersion),
};

// 1. 打包 Stdio MCP Server 与 6 个 Hook 为独立无外部依赖 .cjs
const targets = [
	{ in: join(pkgRoot, "dist", "mcp", "server.js"), out: join(bundleDist, "server.cjs") },
	{ in: join(pkgRoot, "dist", "hooks", "session-start-hook.js"), out: join(bundleDist, "session-start-hook.cjs") },
	{ in: join(pkgRoot, "dist", "hooks", "pre-invocation-hook.js"), out: join(bundleDist, "pre-invocation-hook.cjs") },
	{ in: join(pkgRoot, "dist", "hooks", "pre-tool-use-hook.js"), out: join(bundleDist, "pre-tool-use-hook.cjs") },
	{ in: join(pkgRoot, "dist", "hooks", "post-tool-use-hook.js"), out: join(bundleDist, "post-tool-use-hook.cjs") },
	{ in: join(pkgRoot, "dist", "hooks", "post-invocation-hook.js"), out: join(bundleDist, "post-invocation-hook.cjs") },
	{ in: join(pkgRoot, "dist", "hooks", "stop-hook.js"), out: join(bundleDist, "stop-hook.cjs") },
];

for (const t of targets) {
	esbuild.buildSync({
		entryPoints: [t.in],
		bundle: true,
		platform: "node",
		target: "node22",
		format: "cjs",
		external: ["node:sqlite"],
		define: versionDefine,
		outfile: t.out,
		banner: { js: "#!/usr/bin/env node" },
	});
}

// 2. 打包 MCP App UI 为单文件 dist/app.html
const uiBundled = esbuild.buildSync({
	entryPoints: [join(pkgRoot, "ui", "src", "app.ts")],
	bundle: true,
	format: "iife",
	platform: "browser",
	target: ["es2020"],
	define: versionDefine,
	minify: true,
	write: false,
});

const jsText = uiBundled.outputFiles[0]?.text ?? "";
const tplPath = join(pkgRoot, "ui", "index.template.html");
const template = readFileSync(tplPath, "utf8");
if (!template.includes("<!--APP_SCRIPT-->")) {
	throw new Error("ui/index.template.html missing <!--APP_SCRIPT-->");
}
const versionedTemplate = template.replace(
	/(<span class="ver-pill">)[^<]*(<\/span>)/,
	`$1${studioVersion}$2`,
);
const finalHtml = versionedTemplate.replace("<!--APP_SCRIPT-->", () => `<script>\n${jsText}\n</script>`);
writeFileSync(join(bundleDist, "app.html"), finalHtml, "utf8");
writeFileSync(join(distDir, "app.html"), finalHtml, "utf8");

// 3. 复制 plugin 清单、Hooks、Rules 与 Logo 到 bundle/
const staticDir = join(pkgRoot, "plugin");
cpSync(staticDir, bundleRoot, { recursive: true });

// 同步版本号到 bundle/plugin.json
const pluginJsonPath = join(bundleRoot, "plugin.json");
if (existsSync(pluginJsonPath)) {
	const pluginManifest = JSON.parse(readFileSync(pluginJsonPath, "utf8"));
	pluginManifest.version = studioVersion;
	writeFileSync(pluginJsonPath, `${JSON.stringify(pluginManifest, null, 2)}\n`, "utf8");
}

// 复制一份 app.html 到 dist/ 与 bundle/dist/ 供本地测试直读
copyFileSync(join(bundleDist, "app.html"), join(distDir, "app.html"));
console.log(`[agy-plugin] Bundled standalone Antigravity plugin -> ${bundleRoot}`);
