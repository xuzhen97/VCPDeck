/**
 * launcher 入口：加载配置并启动守护进程。
 * 部署后冻结，不参与业务构件自动更新。详见 docs/design/release-and-update.md。
 */
import { join } from "node:path";
import { homedir } from "node:os";
import {
	Daemon,
	ensureVersionDeps,
	loadConfigFromEnv,
	loadLauncherEnvFile,
	materializeStagingVersion,
} from "./daemon.js";

function parseOption(argv: string[], name: string): string | undefined {
	const prefix = `--${name}=`;
	const found = argv.find((a) => a.startsWith(prefix));
	return found ? found.slice(prefix.length) : undefined;
}

function resolveCliTarget(argv: string[]): {
	appDir: string;
	artifact: "server" | "client";
} {
	loadLauncherEnvFile();
	const appDir =
		parseOption(argv, "app-dir") ??
		process.env.VCPDECK_APP_DIR ??
		join(homedir(), ".vcpdeck", "launcher");
	const artifact =
		parseOption(argv, "artifact") ?? process.env.VCPDECK_ARTIFACT;
	if (artifact !== "server" && artifact !== "client") {
		throw new Error("必须指定 --artifact=server|client 或设置 VCPDECK_ARTIFACT");
	}
	return { appDir, artifact };
}

async function main(): Promise<void> {
	const cmd = process.argv[2];
	const rest = process.argv.slice(3);
	if (cmd === "materialize") {
		const { appDir, artifact } = resolveCliTarget(rest);
		const stagingDir = parseOption(rest, "staging");
		const version = parseOption(rest, "version");
		if (!stagingDir || !version) {
			throw new Error("materialize 必须提供 --staging=<dir> 与 --version=<x.y.z>");
		}
		await materializeStagingVersion({ appDir, artifact, stagingDir, version });
		return;
	}
	if (cmd === "ensure-deps") {
		const { appDir, artifact } = resolveCliTarget(rest);
		const version = parseOption(rest, "version");
		if (!version) {
			throw new Error("ensure-deps 必须提供 --version=<x.y.z>");
		}
		await ensureVersionDeps({ appDir, artifact, version });
		return;
	}

	let config;
	try {
		config = loadConfigFromEnv();
	} catch (e) {
		console.error(
			`[launcher] 配置错误: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	}
	const daemon = new Daemon(config);
	try {
		await daemon.start();
	} catch (e) {
		console.error(
			`[launcher] 启动失败: ${e instanceof Error ? e.message : String(e)}`,
		);
		process.exit(1);
	}
}

void main().catch((e) => {
	console.error(
		`[launcher] 执行失败: ${e instanceof Error ? e.message : String(e)}`,
	);
	process.exit(1);
});
