#!/usr/bin/env node
/**
 * 更新发布版本：同步 Shared 运行时版本、包版本、根包版本（DSH 插件分发包）
 * 与 VCPDeckBridge 元数据。由 pack-release（pnpm release）在构建前调用。
 *
 * 用法:
 *   node scripts/build/inject-version.cjs 1.2.1
 */
const fs = require("node:fs");
const path = require("node:path");

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
	console.error(
		"[inject-version] 用法: node scripts/build/inject-version.cjs <x.y.z>",
	);
	process.exit(1);
}

try {
	const packageNames = ["shared", "sdk", "cli", "vcp-plugin", "agy-plugin", "browser-bridge"];
	for (const name of packageNames) {
		const target = path.resolve(__dirname, `../../packages/${name}/package.json`);
		const manifest = JSON.parse(fs.readFileSync(target, "utf8"));
		manifest.version = version;
		if (name === "sdk") manifest.peerDependencies["@vcpdeck/shared"] = version;
		fs.writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`);
	}

	const rootManifestPath = path.resolve(__dirname, "../../package.json");
	const rootManifest = JSON.parse(fs.readFileSync(rootManifestPath, "utf8"));
	rootManifest.version = version;
	fs.writeFileSync(rootManifestPath, `${JSON.stringify(rootManifest, null, 2)}\n`);

	const pluginManifestPath = path.resolve(
		__dirname,
		"../../plugins/vcpdeck/plugin-manifest.json",
	);
	const pluginManifest = JSON.parse(fs.readFileSync(pluginManifestPath, "utf8"));
	pluginManifest.version = version;
	fs.writeFileSync(
		pluginManifestPath,
		`${JSON.stringify(pluginManifest, null, 2)}\n`,
	);

	const pluginIndexPath = path.resolve(__dirname, "../../plugins.json");
	const pluginIndex = JSON.parse(fs.readFileSync(pluginIndexPath, "utf8"));
	for (const plugin of pluginIndex.plugins ?? []) {
		if (plugin.name === "VCPDeckBridge") plugin.version = version;
	}
	fs.writeFileSync(pluginIndexPath, `${JSON.stringify(pluginIndex, null, 2)}\n`);

	const agyPluginManifestPath = path.resolve(
		__dirname,
		"../../packages/agy-plugin/plugin/plugin.json",
	);
	if (fs.existsSync(agyPluginManifestPath)) {
		const agyManifest = JSON.parse(fs.readFileSync(agyPluginManifestPath, "utf8"));
		agyManifest.version = version;
		fs.writeFileSync(
			agyPluginManifestPath,
			`${JSON.stringify(agyManifest, null, 2)}\n`,
		);
	}

	const target = path.resolve(__dirname, "../../packages/shared/src/version.ts");
	const content = `/**
 * 全局版本号（server 与 client 共用）。
 * 由 scripts/build/inject-version.cjs 注入（发版构建时）。
 */
export const VERSION = "${version}";
`;
	fs.writeFileSync(target, content);
	console.log(`[inject-version] 已同步发布版本 ${version}`);
} catch (error) {
	console.error(
		`[inject-version] 更新失败: ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exit(1);
}
