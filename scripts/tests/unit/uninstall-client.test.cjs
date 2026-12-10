const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
	existsSync,
	mkdtempSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
	rmSync,
} = require("node:fs");
const { homedir, tmpdir } = require("node:os");
const { join } = require("node:path");
const uninstall = require("../../uninstall-client.cjs");

function tempDir(prefix) {
	return mkdtempSync(join(tmpdir(), prefix));
}

function state(dir, overrides = {}) {
	const { artifact = "client", ...stateOverrides } = overrides;
	writeFileSync(
		join(dir, "launcher.env"),
		`VCPDECK_APP_DIR=${dir}\nVCPDECK_ARTIFACT=${artifact}\n`,
	);
	return {
		version: 1,
		appDir: dir,
		startup: "not-configured",
		...stateOverrides,
	};
}

test("卸载只删除指向目标 appDir 的固定 PM2 Launcher，并保留其他进程", () => {
	const dir = tempDir("vcpdeck-uninstall-");
	try {
		mkdirSync(join(dir, "dist"), { recursive: true });
		writeFileSync(join(dir, "dist", "main.js"), "launcher");
		const calls = [];
		const pm2 = { command: "pm2", argsPrefix: [] };
		const runner = (_currentPm2, args, _options = {}) => {
			calls.push(args);
			if (args[0] === "jlist") {
				return JSON.stringify(
					calls.filter((entry) => entry[0] === "delete").length
						? [{ name: "other-app", pm2_env: { pm_exec_path: "/other/app.js" } }]
						: [
								{
									name: "vcpdeck-client-launcher",
									pm2_env: { pm_exec_path: join(dir, "dist", "main.js") },
								},
								{ name: "other-app", pm2_env: { pm_exec_path: "/other/app.js" } },
							],
				);
			}
			return "";
		};
		const result = uninstall.uninstallClient(state(dir), {
			pm2,
			runPm2: runner,
			isWin: false,
		});
		assert.equal(result.removed, true);
		assert.equal(existsSync(dir), false);
		assert.deepEqual(calls, [
			["jlist"],
			["delete", "vcpdeck-client-launcher"],
			["save"],
			["jlist"],
		]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("同名 PM2 进程指向其他目录时拒绝卸载", () => {
	const dir = tempDir("vcpdeck-uninstall-conflict-");
	try {
		assert.throws(
			() =>
				uninstall.uninstallClient(state(dir), {
					pm2: { command: "pm2", argsPrefix: [] },
					runPm2: (_pm2, args) =>
						args[0] === "jlist"
							? JSON.stringify([
									{
										name: "vcpdeck-client-launcher",
										pm2_env: { pm_exec_path: "/other/app/dist/main.js" },
									},
								])
							: "",
					isWin: false,
				}),
			/PM2 中已存在同名进程但路径不同/,
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("Linux 自启通过 sudo 调用 PM2 unstartup", () => {
	const calls = [];
	const result = uninstall.removeStartup({
		appDir: "/home/user/.vcpdeck/launcher-client",
		startup: `pm2-${require("node:os").userInfo().username}.service`,
		isWin: false,
		pm2: { command: "node", argsPrefix: ["/tools/pm2"] },
		exec: (command, args) => calls.push([command, args]),
	});
	assert.equal(result, "removed");
	assert.deepEqual(calls, [
		[
			"sudo",
			[
				"node",
				"/tools/pm2",
				"unstartup",
				"systemd",
				"-u",
				require("node:os").userInfo().username,
				"--hp",
				require("node:os").homedir(),
			],
		],
	]);
});

test("Windows 自启任务只删除指向目标 Client 的新旧任务", () => {
	const appDir = tempDir("vcpdeck-uninstall-task-");
	try {
		for (const xml of [
			`<Exec><Command>${join(appDir, "pm2-resurrect.cmd")}</Command></Exec>`,
			`<Exec><Command>C:\\node.exe</Command><Arguments>--require=\"${join(appDir, "startup-probe.cjs")}\"</Arguments><WorkingDirectory>${appDir}</WorkingDirectory></Exec>`,
		]) {
			const calls = [];
			const result = uninstall.removeWindowsStartupTask(
				appDir,
				(command, args) => calls.push([command, args]),
				() => xml,
			);
			assert.equal(result, "removed");
			assert.deepEqual(calls, [
				["schtasks.exe", ["/Delete", "/TN", "VCPDeck PM2 Startup", "/F"]],
			]);
		}
		assert.throws(
			() =>
				uninstall.removeWindowsStartupTask(
					appDir,
					() => {},
					() => "<WorkingDirectory>C:\\other</WorkingDirectory>",
				),
			/指向其他命令/,
		);
		// 读不到定义且任务真实存在时 fail closed，避免静默留下指向旧目录的自启任务。
		assert.throws(
			() =>
				uninstall.removeWindowsStartupTask(
					appDir,
					() => {},
					() => null,
					() => ({ status: 0 }),
				),
			/无法读取/,
		);
		assert.equal(
			uninstall.removeWindowsStartupTask(
				appDir,
				() => {},
				() => null,
				() => ({ status: 1 }),
			),
			"not-found",
		);
	} finally {
		rmSync(appDir, { recursive: true, force: true });
	}
});

test("Windows 计划任务 XML 经 UTF-8 base64 回传，不受控制台代码页影响", () => {
	const xml = `<Task><Actions><Exec><Command>"C:\\Users\\20338\\.vcpdeck\\launcher-client\\pm2-resurrect.cmd"</Command></Exec></Actions></Task>`;
	const calls = [];
	const decoded = uninstall.readWindowsTaskXml("VCPDeck PM2 Startup", (command, args) => {
		calls.push([command, args]);
		return {
			status: 0,
			stdout: Buffer.from(xml, "utf8").toString("base64") + "\r\n",
		};
	});
	assert.equal(decoded, xml);
	assert.match(calls[0][0], /powershell\.exe$/i);
	assert.match(calls[0][1].join(" "), /Export-ScheduledTask -TaskName 'VCPDeck PM2 Startup'/);
	assert.equal(
		uninstall.readWindowsTaskXml("VCPDeck PM2 Startup", () => ({ status: 1, stdout: "" })),
		null,
	);
});

test("非 Client 安装目录拒绝卸载", () => {
	const dir = tempDir("vcpdeck-uninstall-not-client-");
	try {
		assert.throws(
			() =>
				uninstall.uninstallClient(state(dir, { artifact: "server" }), {
					pm2: { command: "pm2", argsPrefix: [] },
				}),
			/不是 Client 安装目录/,
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("状态和 appDir 无效时拒绝删除危险路径", () => {
	const home = homedir();
	assert.throws(
		() => uninstall.validateState({ version: 1, appDir: home }),
		/危险|appDir/,
	);
	assert.throws(
		() => uninstall.validateState({ version: 1, appDir: "" }),
		/appDir/,
	);
	assert.throws(
		() =>
			uninstall.validateState({
				version: 1,
				appDir: join(home, ".vcpdeck"),
			}),
		/危险/,
	);
});

test("公开卸载脚本不携带 Server Origin、PSK 或固定用户路径", () => {
	const source = readFileSync(join(__dirname, "../..", "uninstall-client.cjs"), "utf8");
	assert.doesNotMatch(source, /VCPDECK_PSK|api\/client-installer|VCPDECK_SERVER/);
	assert.doesNotMatch(source, /C:\\\\Users\\\\/);
});

test("Windows 系统级卸载（非 dryRun）真实创建目录并保留 client-id", () => {
	const root = tempDir("vcpdeck-sys-uninstall-");
	const appDir = join(root, "Client");
	const clientId = "11111111-2222-3333-4444-555555555555";
	try {
		mkdirSync(appDir, { recursive: true });
		writeFileSync(
			join(appDir, "launcher.env"),
			`VCPDECK_APP_DIR=${appDir}\nVCPDECK_ARTIFACT=client\n`,
		);
		writeFileSync(
			join(appDir, "install-state.json"),
			JSON.stringify({ version: 1, appDir, clientId }),
		);
		const removed = [];
		const icaclsCalls = [];
		const result = uninstall.uninstallSystemClient({
			dryRun: false,
			systemRoot: root,
			readJson: (p) => JSON.parse(readFileSync(p, "utf8")),
			readEnv: (p) => uninstall.readEnv(p),
			spawn: () => ({ status: 0 }),
			icacls: (p) => icaclsCalls.push(p),
			rm: (p) => removed.push(p),
			writeFile: () => {
				throw new Error("非 dryRun 不应走 adapter.writeFile");
			},
		});
		const preservedPath = join(root, "client-id");
		assert.equal(result.removed, true);
		assert.equal(result.clientIdPreservedAt, preservedPath);
		assert.equal(readFileSync(preservedPath, "utf8"), clientId);
		assert.deepEqual(icaclsCalls, [preservedPath]);
		assert.deepEqual(removed, [appDir, join(root, "public-client.json")]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
