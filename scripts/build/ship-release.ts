/**
 * 仅凭 CLI Key 的一键打包并触发全网自更新编排（ADR-0071）：
 *   pnpm release:ship --version=x.y.z [--env=<name>] [--scope=all|server-only] [--timeout=<sec>]
 *
 * 流程：
 *   1. 校验 CHANGELOG.md 存在目标版本小节；
 *   2. 预检远程环境：确认无活跃 running/waiting_input 僵尸 Job，且远程签名密钥或本地私钥就绪；
 *   3. 执行 `pack-release` 产出 universal + delta 构件；
 *   4. 调用 `skills/vcpdeck/vcpdeck.cjs release upload ... --wait` 完成自更新与基线同步。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	createRemoteReleaseClient,
	resolveLocalPrivateKeyPem,
} from "./remote-release-context.js";

const ROOT = resolve(__dirname, "../..");

interface ShipArgs {
	version: string;
	env?: string;
	scope?: "all" | "server-only";
	timeout: string;
}

function parseShipArgs(argv: string[]): ShipArgs {
	const version = argv.find((a) => a.startsWith("--version="))?.split("=")[1];
	if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
		throw new Error(
			"用法: pnpm release:ship --version=<x.y.z> [--env=<name>] [--scope=all|server-only] [--timeout=<sec>]",
		);
	}
	const env = argv.find((a) => a.startsWith("--env="))?.slice("--env=".length);
	const scopeRaw = argv.find((a) => a.startsWith("--scope="))?.split("=")[1];
	if (scopeRaw !== undefined && scopeRaw !== "all" && scopeRaw !== "server-only") {
		throw new Error(`--scope 仅支持 all 或 server-only: ${scopeRaw}`);
	}
	const timeout =
		argv.find((a) => a.startsWith("--timeout="))?.split("=")[1] ?? "1800";
	if (!/^\d+$/.test(timeout) || Number(timeout) < 1) {
		throw new Error(`--timeout 必须为正整数: ${timeout}`);
	}
	return {
		version,
		...(env ? { env } : {}),
		...(scopeRaw ? { scope: scopeRaw } : {}),
		timeout,
	};
}

function assertChangelogSection(version: string): void {
	const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
	const escaped = version.replaceAll(".", "\\.");
	const headerRe = new RegExp(`^##\\s+\\[${escaped}\\](?:\\s|$)`, "m");
	if (!headerRe.test(changelog)) {
		throw new Error(
			`CHANGELOG.md 缺少 ## [${version}] 小节；请先将 Unreleased 切换为正式版本再发版`,
		);
	}
}

function runSubcommand(bin: string, args: string[]): void {
	if (process.platform === "win32" && (bin === "pnpm" || bin === "npx")) {
		execFileSync("cmd.exe", ["/c", bin, ...args], { cwd: ROOT, stdio: "inherit" });
		return;
	}
	execFileSync(bin, args, { cwd: ROOT, stdio: "inherit" });
}

async function main(): Promise<void> {
	const args = parseShipArgs(process.argv.slice(2));
	assertChangelogSection(args.version);

	const { sdk, remote } = await createRemoteReleaseClient({
		env: args.env,
		cwd: ROOT,
	});
	console.log(remote.environmentSummary);

	const [running, waiting] = await Promise.all([
		sdk.jobs.list({ status: "running", pageSize: 20 }),
		sdk.jobs.list({ status: "waiting_input", pageSize: 20 }),
	]);
	const blockers = [...running.data, ...waiting.data];
	if (blockers.length > 0) {
		const summary = blockers
			.map((j) => `${j.jobId}(${j.type}@${j.clientId}, ${j.status})`)
			.join(", ");
		throw new Error(
			`检测到运行中/等待输入 Job，可能阻塞 Server 自更新 drain 并作废版本号: ${summary}`,
		);
	}

	if (!resolveLocalPrivateKeyPem()) {
		const status = await remote.signingStatus();
		if (!status.configured) {
			throw new Error(
				"Server 尚未配置发布签名私钥（signing.key），且本地未提供 VCPDECK_RELEASE_PRIVATE_KEY_*",
			);
		}
		console.log(
			`[release:ship] 远程签名已就绪（fingerprint=${status.keyFingerprint?.slice(0, 12)}…）`,
		);
	}

	const releaseArgs = [
		"release",
		`--version=${args.version}`,
		...(args.env ? [`--env=${args.env}`] : []),
	];
	runSubcommand("pnpm", releaseArgs);

	const outDir = join(ROOT, "dist-release");
	const fullName = `vcpdeck-${args.version}-universal.zip`;
	if (!existsSync(join(outDir, fullName))) {
		throw new Error(`未找到打包产物: ${fullName}`);
	}
	const deltaPrefix = `vcpdeck-${args.version}-universal-delta-`;
	const deltaNames = readdirSync(outDir)
		.filter((name) => name.startsWith(deltaPrefix) && name.endsWith(".zip"))
		.sort();

	const uploadFiles = [
		...deltaNames.map((n) => `dist-release/${n}`),
		`dist-release/${fullName}`,
	];
	const cliEntry = join(ROOT, "skills/vcpdeck/vcpdeck.cjs");
	runSubcommand(process.execPath, [
		cliEntry,
		"release",
		"upload",
		...uploadFiles,
		...(args.scope ? [`--scope=${args.scope}`] : []),
		...(args.env ? [`--env=${args.env}`] : []),
		"--wait",
		`--timeout=${args.timeout}`,
	]);
}

void main();
