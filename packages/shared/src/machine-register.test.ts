import { describe, expect, it } from "vitest";
import {
	getClientInstallationCompliance,
	parseMachineInstallation,
	parseMachineRegister,
	parsePrivilegedCapabilityStatus,
	type ClientInstallationCompliance,
	type MachineRegister,
} from "./machine-register.js";

type ComplianceFixture = Parameters<typeof getClientInstallationCompliance>[0];

/** 构造一份合法的新 Client 注册消息（含 ADR-0023 新增字段）。 */
function validRegister(overrides: Partial<MachineRegister> = {}): MachineRegister {
	const base: MachineRegister = {
		clientId: "67f965a4-e3cf-43ba-8d84-70e14cda864c",
		hostname: "xuzhen97-bazzite",
		os: "linux 6.11.0",
		cpuModel: "AMD Ryzen 7 5800X",
		totalMemMB: 32000,
		clientVersion: "0.6.15",
		capabilities: ["exec", "file.read", "file.write"],
		capabilityDetails: {
			frp: { available: true, reconcileProtocolVersion: 1 },
			privileged: {
				available: true,
				mode: "sudo-all",
				nonInteractive: true,
				runAsUser: "vcpdeck",
			},
		},
		installation: { mode: "systemd-root-equivalent" },
	};
	return { ...base, ...overrides };
}

describe("parseMachineRegister", () => {
	it("容忍并忽略已退役的 capabilityDetails.pi（0.18.2 客户端仍会上报）", () => {
		// ADR-0049 退役 Pi 后，旧 Client 仍会带上 pi 摘要；严格拒绝会让整集群注册失败。
		// 契约：接受注册、丢弃 pi 字段（不持久化、不投影），其余字段照常解析。
		const parsed = parseMachineRegister(
			validRegister({
				capabilityDetails: {
					pi: {
						available: true,
						sdkVersion: "0.86.0",
						nodeVersion: "24.16.0",
						shellKind: "path",
						sessionProtocolVersion: 4,
						configMode: "server-authoritative",
					},
					frp: { available: false, code: "FRPC_NOT_FOUND" },
				} as never,
			}),
		);
		expect(parsed.capabilityDetails).not.toHaveProperty("pi");
		expect(parsed.capabilityDetails?.frp).toEqual({
			available: false,
			code: "FRPC_NOT_FOUND",
		});
	});

	it("容忍 available:false 形状的已退役 pi 摘要", () => {
		const parsed = parseMachineRegister(
			validRegister({
				capabilityDetails: {
					pi: { available: false, code: "PI_BASH_NOT_FOUND", message: "bash 缺失" },
				} as never,
			}),
		);
		expect(parsed.capabilityDetails).not.toHaveProperty("pi");
	});

	it("接受含 privileged + installation 的新 Client 注册", () => {
		const parsed = parseMachineRegister(validRegister());
		expect(parsed.installation).toEqual({ mode: "systemd-root-equivalent" });
		expect(parsed.capabilityDetails?.privileged).toMatchObject({
			available: true,
			mode: "sudo-all",
			nonInteractive: true,
			runAsUser: "vcpdeck",
		});
	});

	it("接受不含新增字段的旧 Client 注册（缺省即未报告）", () => {
		const parsed = parseMachineRegister(
			validRegister({ capabilityDetails: { frp: { available: false, code: "FRPC_NOT_FOUND" } }, installation: undefined }),
		);
		expect(parsed.installation).toBeUndefined();
		expect(parsed.capabilityDetails?.privileged).toBeUndefined();
		expect(parsed.capabilityDetails?.frp).toEqual({ available: false, code: "FRPC_NOT_FOUND" });
	});

	it("拒绝 capabilityDetails 中的真正未知字段（保留严格边界）", () => {
		expect(() =>
			parseMachineRegister(
				validRegister({
					capabilityDetails: {
						frp: { available: false, code: "FRPC_NOT_FOUND" },
						unknown: true,
					} as unknown as MachineRegister["capabilityDetails"],
				}),
			),
		).toThrow();
	});

	it("拒绝 capabilityDetails 不是对象", () => {
		expect(() =>
						parseMachineRegister(
							validRegister({
								capabilityDetails: ["frp"] as unknown as MachineRegister["capabilityDetails"],
							}),
						),
		).toThrow();
	});

	it("拒绝 privileged 非法 mode", () => {
		expect(() =>
			parseMachineRegister(
				validRegister({
					capabilityDetails: {
						privileged: {
							available: true,
							mode: "root",
							nonInteractive: true,
							runAsUser: "vcpdeck",
						} as never,
					},
				}),
			),
		).toThrow();
	});

	it("拒绝 privileged 非布尔 nonInteractive / 缺失 runAsUser / 超长 runAsUser", () => {
		const bad = [
			{ available: true, mode: "sudo-all", nonInteractive: "yes", runAsUser: "vcpdeck" },
			{ available: true, mode: "sudo-all", nonInteractive: true },
			{ available: true, mode: "sudo-all", nonInteractive: true, runAsUser: "x".repeat(257) },
			{ available: false, mode: "unavailable" },
		];
		for (const privileged of bad) {
			expect(() =>
				parseMachineRegister({
					...validRegister(),
					capabilityDetails: { privileged: privileged as never },
				}),
			).toThrow();
		}
	});

	it("拒绝 installation 非法 mode 或非对象", () => {
		expect(() =>
			parseMachineRegister(validRegister({ installation: { mode: "pm2" } as never })),
		).toThrow();
		expect(() =>
			parseMachineRegister(validRegister({ installation: "systemd" as never })),
		).toThrow();
	});

	it("拒绝核心字段类型错误：clientId 非字符串 / totalMemMB 非数字 / capabilities 非数组", () => {
		expect(() =>
			parseMachineRegister(validRegister({ clientId: 0 as never })),
		).toThrow();
		expect(() =>
			parseMachineRegister(validRegister({ totalMemMB: "32000" as never })),
		).toThrow();
		expect(() =>
			parseMachineRegister(validRegister({ capabilities: "exec" as never })),
		).toThrow();
	});

	it("拒绝 capabilities 超长条目与超量数组", () => {
		expect(() =>
			parseMachineRegister(
				validRegister({ capabilities: ["x".repeat(65)] }),
			),
		).toThrow();
		expect(() =>
			parseMachineRegister(
				validRegister({ capabilities: Array.from({ length: 101 }, (_, i) => `cap${i}`) }),
			),
		).toThrow();
	});
});

describe("parsePrivilegedCapabilityStatus", () => {
	it("接受 sudo-all 与 unavailable 两种合法形态", () => {
		expect(
			parsePrivilegedCapabilityStatus({
				available: true,
				mode: "sudo-all",
				nonInteractive: true,
				runAsUser: "vcpdeck",
			}),
		).toMatchObject({ available: true, mode: "sudo-all" });
		expect(
			parsePrivilegedCapabilityStatus({
				available: false,
				mode: "unavailable",
				nonInteractive: false,
				runAsUser: "xuzhen97",
			}),
		).toMatchObject({ available: false, mode: "unavailable" });
	});

	it("拒绝未知字段", () => {
		expect(() =>
			parsePrivilegedCapabilityStatus({
				available: true,
				mode: "sudo-all",
				nonInteractive: true,
				runAsUser: "vcpdeck",
				extra: 1,
			}),
		).toThrow();
	});
});

describe("parseMachineInstallation", () => {
	it("接受 systemd-root-equivalent 并拒绝其他取值", () => {
		expect(parseMachineInstallation({ mode: "systemd-root-equivalent" })).toEqual({
			mode: "systemd-root-equivalent",
		});
		expect(() => parseMachineInstallation({ mode: "pm2" })).toThrow();
		expect(() => parseMachineInstallation({})).toThrow();
		expect(() => parseMachineInstallation(null)).toThrow();
	});

	it("接受 windows-system-task 安装模式（ADR-0027）", () => {
		expect(parseMachineInstallation({ mode: "windows-system-task" })).toEqual({
			mode: "windows-system-task",
		});
		expect(() => parseMachineInstallation({ mode: "windows-logon-task" })).toThrow();
	});
});

describe("parsePrivilegedCapabilityStatus windows-system", () => {
	it("接受合规的 SYSTEM 身份摘要", () => {
		expect(
			parsePrivilegedCapabilityStatus({
				available: true,
				mode: "windows-system",
				nonInteractive: true,
				runAsUser: "SYSTEM",
			}),
		).toEqual({
			available: true,
			mode: "windows-system",
			nonInteractive: true,
			runAsUser: "SYSTEM",
		});
	});

	it("拒绝 windows-system 声明不可用或交互执行", () => {
		expect(() =>
			parsePrivilegedCapabilityStatus({
				available: false,
				mode: "windows-system",
				nonInteractive: false,
				runAsUser: "SYSTEM",
			}),
		).toThrow(/windows-system/);
		expect(() =>
			parsePrivilegedCapabilityStatus({
				available: true,
				mode: "windows-system",
				nonInteractive: false,
				runAsUser: "SYSTEM",
			}),
		).toThrow(/windows-system/);
	});
});

describe("getClientInstallationCompliance（ADR-0027 合规矩阵）", () => {
	const client = (
		os: string,
		mode: "systemd-root-equivalent" | "windows-system-task" | "legacy-pm2" | undefined,
		privileged: { available: boolean; mode: "sudo-all" | "windows-system" | "unavailable"; nonInteractive: boolean; runAsUser: string } | undefined,
	): ComplianceFixture => ({
		os,
		installation: mode === undefined ? undefined : { mode },
		capabilityDetails: privileged === undefined ? undefined : { privileged },
	});

	type CompliancePriv = { available: boolean; mode: "sudo-all" | "windows-system" | "unavailable"; nonInteractive: boolean; runAsUser: string };
	const sudoAll: CompliancePriv = { available: true, mode: "sudo-all", nonInteractive: true, runAsUser: "vcpdeck" };
	const winSystem: CompliancePriv = { available: true, mode: "windows-system", nonInteractive: true, runAsUser: "SYSTEM" };

	const cases: [
		string,
		ComplianceFixture,
		boolean,
		ClientInstallationCompliance["reason"],
	][] = [
		["Windows 系统任务 + SYSTEM 合规", client("win32 10.0", "windows-system-task", winSystem), true, null],
		["Linux systemd + sudo-all 合规", client("linux 6.8", "systemd-root-equivalent", sudoAll), true, null],
		["旧 PM2 模式", client("win32 10.0", "legacy-pm2", undefined), false, "legacy-pm2"],
		["安装模式未报告", client("linux 6.8", undefined, undefined), false, "installation-unreported"],
		["特权漂移为 unavailable", client("linux 6.8", "systemd-root-equivalent", { available: false, mode: "unavailable", nonInteractive: false, runAsUser: "vcpdeck" }), false, "privilege-noncompliant"],
		["平台与模式冲突", client("win32 10.0", "systemd-root-equivalent", sudoAll), false, "platform-mode-mismatch"],
		["系统模式但特权未报告", client("linux 6.8", "systemd-root-equivalent", undefined), false, "privilege-noncompliant"],
		["未知平台不合规", client("darwin 24.0", "windows-system-task", winSystem), false, "platform-unsupported"],
		["sudo-all 但非交互探测失败", client("linux 6.8", "systemd-root-equivalent", { available: true, mode: "sudo-all", nonInteractive: false, runAsUser: "vcpdeck" }), false, "privilege-noncompliant"],
	];

	for (const [label, fixture, compliant, reason] of cases) {
		it(`${label} → ${reason ?? "compliant"}`, () => {
			const result = getClientInstallationCompliance(fixture);
			expect(result).toEqual({ compliant, reason });
		});
	}

	it("旧 Client 缺字段时不抛错，仅判未报告", () => {
		const result = getClientInstallationCompliance({ os: "win32 10.0" });
		expect(result).toEqual({ compliant: false, reason: "installation-unreported" });
	});
});

describe("parseMachineRegister 退役的 p2pTunnel 能力（ADR-0053）", () => {
	// compatibility.md §5.3：退役入站字段必须“接受并丢弃”，
	// 不能让仍在旧版本的 Client 因未知键被整条注册拒绝（0.19.0 事故教训）。
	it("旧 Client 上报 p2pTunnel 时仍能注册，且该摘要不投影", () => {
		// 旧 Client 的载荷形状已不在类型中声明，故按原始对象构造。
		const parsed = parseMachineRegister(
			validRegister({
				capabilityDetails: {
					frp: { available: true, reconcileProtocolVersion: 1 },
					p2pTunnel: { available: true, protocolVersion: 1 },
				} as never,
			}),
		);
		expect(parsed.clientId).toBe("67f965a4-e3cf-43ba-8d84-70e14cda864c");
		expect(parsed.capabilityDetails?.frp).toMatchObject({ available: true });
		expect(parsed.capabilityDetails).not.toHaveProperty("p2pTunnel");
	});

	it("旧 Client 上报 native 后端缺失的摘要同样被接受并丢弃", () => {
		const parsed = parseMachineRegister(
			validRegister({
				capabilityDetails: {
					p2pTunnel: {
						available: false,
						protocolVersion: 1,
						code: "P2P_NATIVE_BACKEND_UNAVAILABLE",
					},
				} as never,
			}),
		);
		expect(parsed.capabilityDetails).not.toHaveProperty("p2pTunnel");
	});

	it("真正未知的能力键仍严格拒绝", () => {
		expect(() =>
			parseMachineRegister(
				validRegister({
					capabilityDetails: { tunnelV2: { available: true } } as never,
				}),
			),
		).toThrow(/未知字段/);
	});
});

describe("parseMachineRegister gitSsh 能力（ADR-0037/0038）", () => {
	it("接受新 Client 上报的 gitSsh v1 能力", () => {
		const parsed = parseMachineRegister(
			validRegister({
				capabilityDetails: {
					frp: { available: true, reconcileProtocolVersion: 1 },
					gitSsh: { available: true, protocolVersion: 1 },
				},
			}),
		);
		expect(parsed.capabilityDetails?.gitSsh).toEqual({
			available: true,
			protocolVersion: 1,
		});
	});

	it("接受能力不可用的 gitSsh 摘要", () => {
		const parsed = parseMachineRegister(
			validRegister({
				capabilityDetails: {
					gitSsh: { available: false, code: "GIT_SSH_UNAVAILABLE" },
				},
			}),
		);
		expect(parsed.capabilityDetails?.gitSsh).toEqual({
			available: false,
			code: "GIT_SSH_UNAVAILABLE",
		});
	});

	it("未知协议版本、未知失败码与未知字段均拒绝", () => {
		expect(() =>
			parseMachineRegister(
				validRegister({
					capabilityDetails: {
						gitSsh: { available: true, protocolVersion: 2 } as never,
					},
				}),
			),
		).toThrow(/gitSsh/);
		expect(() =>
			parseMachineRegister(
				validRegister({
					capabilityDetails: {
						gitSsh: { available: false, code: "NOPE" } as never,
					},
				}),
			),
		).toThrow(/gitSsh/);
		expect(() =>
			parseMachineRegister(
				validRegister({
					capabilityDetails: {
						gitSsh: { available: true, protocolVersion: 1, extra: 1 } as never,
					},
				}),
			),
		).toThrow(/未知字段/);
	});

	it("旧 Client 缺省 gitSsh 时保持 undefined（未报告）", () => {
		const parsed = parseMachineRegister(
			validRegister({
				capabilityDetails: { frp: { available: false, code: "FRPC_NOT_FOUND" } },
			}),
		);
		expect(parsed.capabilityDetails?.gitSsh).toBeUndefined();
	});
});

describe("注册时的 RDS 存活上报", () => {
	const base = {
		clientId: "c1",
		hostname: "host",
		os: "win32",
		cpuModel: "cpu",
		totalMemMB: 1024,
		clientVersion: "0.21.0",
		capabilities: ["remote-dev"],
	};

	it("缺省表示旧 Client 未上报", () => {
		expect(parseMachineRegister(base).remoteDevSessions).toBeUndefined();
	});

	it("空数组表示明确没有存活会话", () => {
		expect(
			parseMachineRegister({ ...base, remoteDevSessions: [] }).remoteDevSessions,
		).toEqual([]);
	});

	it("解析存活会话并用例字段校验", () => {
		const parsed = parseMachineRegister({
			...base,
			remoteDevSessions: [{ sessionId: "rds_1", generationId: "gen-1" }],
		});
		expect(parsed.remoteDevSessions).toEqual([
			{ sessionId: "rds_1", generationId: "gen-1" },
		]);
		expect(() =>
			parseMachineRegister({
				...base,
				remoteDevSessions: [{ sessionId: "rds_1", generationId: "gen-1", x: 1 }],
			}),
		).toThrow();
	});
});

describe("注册时的 Tailnet 摘要（ADR-0062）", () => {
	const base = {
		clientId: "c1",
		hostname: "host",
		os: "win32",
		cpuModel: "cpu",
		totalMemMB: 1024,
		clientVersion: "0.24.0",
		capabilities: ["exec", "tailnet.manage"],
	};
	const snapshot = {
		installed: "yes",
		version: "1.104.5",
		service: "running",
		backend: "running",
		nodeName: "node.example.ts.net",
		ipv4: ["100.64.0.1"],
		ipv6: [],
		observedAt: "2026-11-11T00:00:00.000Z",
		errorCode: null,
	};

	it("缺省表示旧 Client 未上报，不推断能力", () => {
		const parsed = parseMachineRegister(base);
		expect(parsed.tailnet).toBeUndefined();
		expect(parsed.capabilityDetails?.tailnet).toBeUndefined();
	});

	it("解析版本化能力与完整摘要", () => {
		const parsed = parseMachineRegister({
			...base,
			capabilityDetails: { tailnet: { protocolVersion: 1 } },
			tailnet: snapshot,
		});
		expect(parsed.capabilityDetails?.tailnet).toEqual({ protocolVersion: 1 });
		expect(parsed.tailnet?.backend).toBe("running");
	});

	it("拒绝夹带 Peer 的摘要与未知能力字段", () => {
		expect(() =>
			parseMachineRegister({
				...base,
				tailnet: { ...snapshot, peer: { HostName: "must-not-upload" } },
			}),
		).toThrow();
		expect(() =>
			parseMachineRegister({
				...base,
				capabilityDetails: { tailnet: { protocolVersion: 1, installed: true } },
			}),
		).toThrow();
	});
});

describe("iStoreOS musl/procd 契约（ADR-0065）", () => {
	it("解析 procd-root 安装模式，拒绝额外字段", () => {
		expect(parseMachineInstallation({ mode: "procd-root" })).toEqual({
			mode: "procd-root",
		});
		expect(() =>
			parseMachineInstallation({ mode: "procd-root", extra: 1 }),
		).toThrow();
	});

	it("direct-root 仅接受可用、非交互且 runAsUser=root 的四字段形状", () => {
		expect(
			parsePrivilegedCapabilityStatus({
				available: true,
				mode: "direct-root",
				nonInteractive: true,
				runAsUser: "root",
			}),
		).toEqual({
			available: true,
			mode: "direct-root",
			nonInteractive: true,
			runAsUser: "root",
		});
		for (const invalid of [
			{ available: false, mode: "direct-root", nonInteractive: true, runAsUser: "root" },
			{ available: true, mode: "direct-root", nonInteractive: false, runAsUser: "root" },
			{ available: true, mode: "direct-root", nonInteractive: true, runAsUser: "vcpdeck" },
			{ available: true, mode: "direct-root", nonInteractive: true, runAsUser: "root", extra: true },
		]) {
			expect(() => parsePrivilegedCapabilityStatus(invalid)).toThrow();
		}
	});

	it("注册消息可选上报 releasePlatform，未知平台仍拒绝", () => {
		const parsed = parseMachineRegister(
			validRegister({ releasePlatform: "linux-x64-musl" }),
		);
		expect(parsed.releasePlatform).toBe("linux-x64-musl");
		expect(parseMachineRegister(validRegister()).releasePlatform).toBeUndefined();
		expect(() =>
			parseMachineRegister(
				validRegister({ releasePlatform: "linux-arm64" as never }),
			),
		).toThrow();
	});

	it("注册消息可选上报 launcherFeatures 与 launcherVersion，缺省兼容旧端且拒绝非法值", () => {
		const parsed = parseMachineRegister(
			validRegister({
				launcherFeatures: ["universal-layout", "deps-cache"],
				launcherVersion: "0.28.0",
			}),
		);
		expect(parsed.launcherFeatures).toEqual(["universal-layout", "deps-cache"]);
		expect(parsed.launcherVersion).toBe("0.28.0");
		expect(parseMachineRegister(validRegister()).launcherFeatures).toBeUndefined();
		expect(parseMachineRegister(validRegister()).launcherVersion).toBeUndefined();
		expect(() =>
			parseMachineRegister(
				validRegister({ launcherFeatures: ["not-in-whitelist"] as never }),
			),
		).toThrow();
		expect(() =>
			parseMachineRegister(
				validRegister({ launcherVersion: "v0.28.0" as never }),
			),
		).toThrow();
	});

	it("procd-root + direct-root 合规；musl 声明必须搭配 Linux 与 procd", () => {
		const directRoot = {
			available: true,
			mode: "direct-root",
			nonInteractive: true,
			runAsUser: "root",
		} as const;
		expect(
			getClientInstallationCompliance({
				os: "linux 6.6.144",
				installation: { mode: "procd-root" },
				capabilityDetails: { privileged: directRoot },
				releasePlatform: "linux-x64-musl",
			}),
		).toEqual({ compliant: true, reason: null });
		expect(
			getClientInstallationCompliance({
				os: "linux 6.6.144",
				installation: { mode: "systemd-root-equivalent" },
				capabilityDetails: { privileged: directRoot },
				releasePlatform: "linux-x64-musl",
			}),
		).toEqual({ compliant: false, reason: "platform-mode-mismatch" });
		expect(
			getClientInstallationCompliance({
				os: "win32 10.0",
				installation: { mode: "windows-system-task" },
				capabilityDetails: {
					privileged: {
						available: true,
						mode: "windows-system",
						nonInteractive: true,
					},
				},
				releasePlatform: "linux-x64-musl",
			}),
		).toEqual({ compliant: false, reason: "platform-mode-mismatch" });
	});

	it("注册消息可选上报 machineFingerprint，非法格式拒绝（ADR-0078）", () => {
		const fp = "a".repeat(64);
		const parsed = parseMachineRegister(
			validRegister({ machineFingerprint: fp }),
		);
		expect(parsed.machineFingerprint).toBe(fp);
		expect(parseMachineRegister(validRegister()).machineFingerprint).toBeUndefined();
		expect(() =>
			parseMachineRegister(
				validRegister({ machineFingerprint: "not-sha256" }),
			),
		).toThrow(/machineFingerprint/);
		expect(() =>
			parseMachineRegister(
				validRegister({ machineFingerprint: "A".repeat(64) }),
			),
		).toThrow(/machineFingerprint/);
	});
});
