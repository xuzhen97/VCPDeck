import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { saveCliConfig, type ConfigPaths } from "./config.js";
import { runEventBusCommand } from "./event-bus-command.js";

const tempDirs: string[] = [];
const servers: Server[] = [];

async function fixture(port: number): Promise<{
	paths: ConfigPaths;
	processEnv: NodeJS.ProcessEnv;
}> {
	const root = await mkdtemp(join(tmpdir(), "vcpdeck-event-cli-"));
	tempDirs.push(root);
	const paths = { globalConfigPath: join(root, "config.json"), cwd: root };
	await saveCliConfig(paths.globalConfigPath, {
		version: 1,
		defaultEnvironment: "test",
		environments: {
			test: {
				server: `http://127.0.0.1:${port}`,
				auth: { type: "bearer", token: "vcp_test_token" },
			},
		},
	});
	return { paths, processEnv: {} };
}

async function listen(
	handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ port: number }> {
	const server = createServer(handler);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	if (!addr || typeof addr === "string") throw new Error("server not listening");
	return { port: addr.port };
}

afterEach(async () => {
	await Promise.all(
		servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))),
	);
	await Promise.all(
		tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
	);
});

describe("vcpdeck event CLI command", () => {
	it("emits events, manages subscriptions, and runs pull/ack/nack/replay", async () => {
		const calls: Array<{ method: string; url: string; body: unknown }> = [];
		const { port } = await listen(async (req, res) => {
			let bodyStr = "";
			for await (const chunk of req) bodyStr += chunk;
			const body = bodyStr ? JSON.parse(bodyStr) : undefined;
			calls.push({ method: req.method ?? "", url: req.url ?? "", body });
			res.setHeader("content-type", "application/json");

			if (req.method === "POST" && req.url === "/api/event-bus/events") {
				res.end(
					JSON.stringify({
						event: {
							id: "01EV1",
							domain: "dev",
							type: "repo.updated",
							source: "cli",
							severity: "info",
							subject: "vcpdeck",
							dedupeKey: null,
							idempotencyKey: null,
							correlationId: "01EV1",
							causationId: null,
							hopCount: 0,
							payload: { branch: "main" },
							actorId: null,
							occurredAt: "2026-12-10T10:00:00.000Z",
							createdAt: "2026-12-10T10:00:00.000Z",
						},
						deduplicated: false,
						matchedSubscriptions: 1,
						createdDeliveries: 1,
					}),
				);
				return;
			}
			if (req.method === "POST" && req.url === "/api/event-bus/subscriptions") {
				res.end(
					JSON.stringify({
						id: "sub-1",
						name: "dev-q",
						enabled: true,
						domain: "dev",
						topicPatterns: ["repo.*"],
						condition: {},
						cooldownSec: 0,
						consecutiveHits: 1,
						orderedBySubject: true,
						targetType: "pull_queue",
						targetConfig: { leaseSec: 30 },
						maxAttempts: 5,
						createdAt: "2026-12-10T10:00:00.000Z",
						updatedAt: "2026-12-10T10:00:00.000Z",
					}),
				);
				return;
			}
			if (req.method === "POST" && req.url === "/api/event-bus/queues/dev-q/pull") {
				res.end(
					JSON.stringify({
						queue: "dev-q",
						deliveries: [
							{
								deliveryId: "del-1",
								subscriptionId: "sub-1",
								subscriptionName: "dev-q",
								attempts: 1,
								leaseOwner: "worker-1",
								leaseExpiresAt: "2026-12-10T10:01:00.000Z",
								event: {
									id: "01EV1",
									domain: "dev",
									type: "repo.updated",
									source: "cli",
									severity: "info",
									subject: "vcpdeck",
									dedupeKey: null,
									idempotencyKey: null,
									correlationId: "01EV1",
									causationId: null,
									hopCount: 0,
									payload: {},
									actorId: null,
									occurredAt: "2026-12-10T10:00:00.000Z",
									createdAt: "2026-12-10T10:00:00.000Z",
								},
							},
						],
					}),
				);
				return;
			}
			if (
				req.method === "POST" &&
				(req.url === "/api/event-bus/deliveries/del-1/ack" ||
					req.url === "/api/event-bus/deliveries/del-1/nack" ||
					req.url === "/api/event-bus/deliveries/del-1/replay")
			) {
				const status = req.url.endsWith("/ack")
					? "acked"
					: req.url.endsWith("/nack")
						? "dead"
						: "pending";
				res.end(
					JSON.stringify({
						id: "del-1",
						eventId: "01EV1",
						subscriptionId: "sub-1",
						targetType: "pull_queue",
						status,
						attempts: 1,
						nextRetryAt: null,
						leaseOwner: null,
						leaseExpiresAt: null,
						taskId: null,
						responseSummary: null,
						lastError: null,
						ackedAt: null,
						createdAt: "2026-12-10T10:00:00.000Z",
						updatedAt: "2026-12-10T10:00:00.000Z",
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end(JSON.stringify({ message: "not found" }));
		});

		const ctx = await fixture(port);
		const logs: string[] = [];
		const log = (msg: string) => logs.push(msg);

		await runEventBusCommand(
			"emit",
			["repo.updated", "--domain=dev", "--subject=vcpdeck", '--payload={"branch":"main"}'],
			{ ...ctx, log },
		);
		expect(logs.at(-1)).toContain("01EV1");

		await runEventBusCommand(
			"sub",
			[
				"create",
				"dev-q",
				"--domain=dev",
				"--topics=repo.*",
				"--target-type=pull_queue",
				"--lease=30",
				"--ordered",
			],
			{ ...ctx, log },
		);
		expect(logs.at(-1)).toContain("dev-q");

		await runEventBusCommand("pull", ["dev-q", "--limit=5", "--consumer=worker-1"], {
			...ctx,
			log,
		});
		expect(logs.at(-1)).toContain("del-1");

		await runEventBusCommand("ack", ["del-1", "--summary=ok"], { ...ctx, log });
		expect(logs.at(-1)).toContain("status=acked");

		await runEventBusCommand("nack", ["del-1", "--error=boom", "--dead"], { ...ctx, log });
		expect(logs.at(-1)).toContain("status=dead");

		await runEventBusCommand("replay", ["del-1"], { ...ctx, log });
		expect(logs.at(-1)).toContain("status=pending");

		expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
			"POST /api/event-bus/events",
			"POST /api/event-bus/subscriptions",
			"POST /api/event-bus/queues/dev-q/pull",
			"POST /api/event-bus/deliveries/del-1/ack",
			"POST /api/event-bus/deliveries/del-1/nack",
			"POST /api/event-bus/deliveries/del-1/replay",
		]);
	});

	it("supports probe get/set and prune subcommands", async () => {
		const calls: Array<{ method: string; url: string; body: unknown }> = [];
		const { port } = await listen(async (req, res) => {
			let bodyStr = "";
			for await (const chunk of req) bodyStr += chunk;
			const body = bodyStr ? JSON.parse(bodyStr) : undefined;
			calls.push({ method: req.method ?? "", url: req.url ?? "", body });
			res.setHeader("content-type", "application/json");
			if (req.url === "/api/event-bus/probe-config") {
				res.end(
					JSON.stringify({
						enabled: true,
						clientLifecycleEnabled: true,
						cpuHighEnabled: true,
						memHighEnabled: true,
						cpuThreshold: 85,
						cpuCriticalThreshold: 95,
						memThreshold: 92,
						memCriticalThreshold: 96,
						diskHighEnabled: true,
						diskThreshold: 88,
						diskCriticalThreshold: 96,
						diskMinTotalMB: 4096,
						diskIgnoreMounts: ["/boot", "/snap"],
						diskRearmCooldownSec: 7200,
						hysteresisPercent: 3,
						rearmCooldownSec: 600,
						emitRecovered: true,
						clientScope: "blacklist",
						clientIds: ["c-noisy"],
						systemRetentionDays: 7,
						defaultRetentionDays: 30,
						updatedAt: "2026-12-11T02:00:00.000Z",
					}),
				);
				return;
			}
			if (req.url === "/api/event-bus/events/prune") {
				res.end(JSON.stringify({ deletedCount: 1777 }));
				return;
			}
			if (req.url === "/api/event-bus/catalog") {
				res.end(
					JSON.stringify({
						generatedAt: "2026-12-11T08:00:00.000Z",
						domains: [
							{
								domain: "home",
								eventCount: 12,
								subscriptionCount: 1,
								enabledSubscriptionCount: 1,
								typeCount: 2,
								sourceCount: 1,
								types: ["lan.device.online", "lan.device.offline"],
								sources: ["istoreos:lan-monitor"],
								lastEventAt: "2026-12-11T07:55:00.000Z",
								description: "家庭局域网事件",
							},
						],
						sources: [
							{
								source: "istoreos:lan-monitor",
								eventCount: 12,
								recent24hCount: 12,
								domains: ["home"],
								types: ["lan.device.online", "lan.device.offline"],
								lastEventAt: "2026-12-11T07:55:00.000Z",
								description: "iStoreOS 路由器探针",
								builtin: false,
								registered: true,
							},
						],
						types: [],
					}),
				);
				return;
			}
			if (req.url === "/api/event-bus/catalog/annotations") {
				res.end(
					JSON.stringify({
						targetType: "source",
						targetKey: "istoreos:lan-monitor",
						description: "路由器上线探针",
						updatedAt: "2026-12-11T08:00:00.000Z",
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end("{}");
		});

		const logs: string[] = [];
		const log = (m: string) => logs.push(m);
		const ctx = await fixture(port);

		await runEventBusCommand("probe", ["get"], { ...ctx, log });
		expect(logs.at(-1)).toContain("blacklist(1)");

		await runEventBusCommand(
			"probe",
			[
				"set",
				"--scope=blacklist",
				"--clients=c-noisy",
				"--mem-threshold=92",
				"--disk-threshold=88",
				"--disk-min-mb=4096",
				"--disk-ignore-mounts=/boot,/snap",
				"--disk-rearm-cooldown=7200",
				"--rearm-cooldown=600",
			],
			{ ...ctx, log },
		);
		expect(logs.at(-1)).toContain("scope=blacklist");

		await runEventBusCommand(
			"prune",
			["--domain=system", "--type=client.mem.high", "--before-days=0"],
			{ ...ctx, log },
		);
		expect(logs.at(-1)).toContain("1777");

		expect(calls[1]?.body).toEqual({
			clientScope: "blacklist",
			clientIds: ["c-noisy"],
			memThreshold: 92,
			diskThreshold: 88,
			diskMinTotalMB: 4096,
			diskIgnoreMounts: ["/boot", "/snap"],
			diskRearmCooldownSec: 7200,
			rearmCooldownSec: 600,
		});
		expect(calls[2]?.body).toEqual({
			domain: "system",
			type: "client.mem.high",
			beforeDays: 0,
		});

		await runEventBusCommand("catalog", [], { ...ctx, log });
		expect(logs.some((l) => l.includes("istoreos:lan-monitor"))).toBe(true);

		await runEventBusCommand(
			"annotate",
			["source", "istoreos:lan-monitor", "--desc=路由器上线探针", "--register"],
			{ ...ctx, log },
		);
		expect(logs.at(-1)).toContain("已更新目录备注");
		expect(calls[4]?.body).toEqual({
			targetType: "source",
			targetKey: "istoreos:lan-monitor",
			description: "路由器上线探针",
			keepEmpty: true,
		});
	});

	it("supports notification subscription creation with @maps file and sub preview", async () => {
		const calls: Array<{ method: string; url: string; body: unknown }> = [];
		const { port } = await listen(async (req, res) => {
			let bodyStr = "";
			for await (const chunk of req) bodyStr += chunk;
			const body = bodyStr ? JSON.parse(bodyStr) : undefined;
			calls.push({ method: req.method ?? "", url: req.url ?? "", body });
			res.setHeader("content-type", "application/json");

			if (req.method === "POST" && req.url === "/api/event-bus/subscriptions") {
				res.end(
					JSON.stringify({
						id: "sub-ntf-1",
						name: "lan-home-notify",
						enabled: true,
						domain: "home",
						topicPatterns: ["lan.device.*"],
						condition: { "payload.mac": { inIgnoreCase: ["FE:9D:65:EC:A5:4E"] } },
						cooldownSec: 60,
						consecutiveHits: 1,
						orderedBySubject: true,
						targetType: "notification",
						targetConfig: body.targetConfig,
						maxAttempts: 5,
						createdAt: "2026-12-12T10:00:00.000Z",
						updatedAt: "2026-12-12T10:00:00.000Z",
					}),
				);
				return;
			}

			if (req.method === "POST" && req.url === "/api/event-bus/subscriptions/preview") {
				res.end(
					JSON.stringify({
						event: {
							id: "01EV_PREVIEW",
							domain: "home",
							type: "lan.device.online",
							source: "istoreos:lan-monitor",
							severity: "info",
							subject: "mac:fe:9d:65:ec:a5:4e",
							dedupeKey: null,
							idempotencyKey: null,
							correlationId: "01EV_PREVIEW",
							causationId: null,
							hopCount: 0,
							payload: { mac: "FE:9D:65:EC:A5:4E" },
							actorId: null,
							occurredAt: "2026-12-12T10:00:00.000Z",
							createdAt: "2026-12-12T10:00:00.000Z",
						},
						domainMatched: true,
						topicMatched: true,
						conditionMatched: true,
						matched: true,
						renderedNotification: {
							channel: "(default)",
							level: "info",
							title: "家庭网络动态",
							body: "时鎏回来了",
							tags: ["home", "lan"],
							markdown: true,
							skipped: false,
						},
					}),
				);
				return;
			}

			res.statusCode = 404;
			res.end("{}");
		});

		const ctx = await fixture(port);
		const mapsPath = join(ctx.paths.cwd, "maps.json");
		await writeFile(
			mapsPath,
			JSON.stringify({
				person: { "fe:9d:65:ec:a5:4e": "时鎏" },
				action: { "lan.device.online": "回来了", "lan.device.offline": "离开了" },
			}),
			"utf8",
		);
		const logs: string[] = [];
		const log = (m: string) => logs.push(m);

		await runEventBusCommand(
			"sub",
			[
				"create",
				"lan-home-notify",
				"--domain=home",
				"--topics=lan.device.*",
				'--condition={"payload.mac":{"inIgnoreCase":["FE:9D:65:EC:A5:4E"]}}',
				"--cooldown=60",
				"--target-type=notification",
				"--level=auto",
				"--title-template=家庭网络动态",
				"--body-template={{event.payload.mac | lower | map:person}}{{event.type | map:action}}",
				`--maps=@${mapsPath}`,
				"--tags=home,lan",
				"--markdown",
				"--skip-if-empty-body",
			],
			{ ...ctx, log },
		);
		expect(logs.at(-1)).toContain("lan-home-notify");
		expect(calls[0]?.body).toMatchObject({
			name: "lan-home-notify",
			domain: "home",
			targetType: "notification",
			targetConfig: {
				level: "auto",
				titleTemplate: "家庭网络动态",
				bodyTemplate: "{{event.payload.mac | lower | map:person}}{{event.type | map:action}}",
				tags: ["home", "lan"],
				markdown: true,
				skipIfEmptyBody: true,
				maps: {
					person: { "fe:9d:65:ec:a5:4e": "时鎏" },
					action: { "lan.device.online": "回来了", "lan.device.offline": "离开了" },
				},
			},
		});

		await runEventBusCommand(
			"sub",
			[
				"preview",
				"--domain=home",
				"--topics=lan.device.*",
				"--target-type=notification",
				"--body-template={{event.payload.mac | lower | map:person}}回来了",
				'--sample-event={"domain":"home","type":"lan.device.online","payload":{"mac":"FE:9D:65:EC:A5:4E"}}',
			],
			{ ...ctx, log },
		);
		expect(logs.some((l) => l.includes("MATCHED"))).toBe(true);
		expect(logs.some((l) => l.includes("时鎏回来了"))).toBe(true);
	});

	it("passes cooldownScope and quietHours flags on sub create/update and displays quietHoursApplied in preview", async () => {
		const calls: Array<{ method: string; url: string; body: unknown }> = [];
		const { port } = await listen(async (req, res) => {
			let bodyStr = "";
			for await (const chunk of req) bodyStr += chunk;
			const body = bodyStr ? JSON.parse(bodyStr) : undefined;
			calls.push({ method: req.method ?? "", url: req.url ?? "", body });
			res.setHeader("content-type", "application/json");

			if (req.method === "POST" && req.url === "/api/event-bus/subscriptions") {
				res.end(
					JSON.stringify({
						id: "sub-qh-1",
						name: body.name,
						enabled: true,
						domain: body.domain ?? "*",
						topicPatterns: body.topicPatterns,
						condition: {},
						cooldownSec: body.cooldownSec ?? 0,
						cooldownScope: body.cooldownScope ?? "dedupeKey",
						consecutiveHits: 1,
						orderedBySubject: true,
						targetType: body.targetType,
						targetConfig: body.targetConfig,
						maxAttempts: 5,
						createdAt: "2026-12-13T00:00:00.000Z",
						updatedAt: "2026-12-13T00:00:00.000Z",
					}),
				);
				return;
			}

			if (req.method === "PATCH" && req.url === "/api/event-bus/subscriptions/sub-qh-1") {
				res.end(
					JSON.stringify({
						id: "sub-qh-1",
						name: "dundun-home-presence",
						enabled: true,
						domain: "network",
						topicPatterns: ["lan.device.*"],
						condition: {},
						cooldownSec: 300,
						cooldownScope: "subject",
						consecutiveHits: 1,
						orderedBySubject: true,
						targetType: "notification",
						targetConfig: { bodyTemplate: "x" },
						maxAttempts: 5,
						createdAt: "2026-12-13T00:00:00.000Z",
						updatedAt: "2026-12-13T00:05:00.000Z",
					}),
				);
				return;
			}

			if (req.method === "POST" && req.url === "/api/event-bus/subscriptions/preview") {
				res.end(
					JSON.stringify({
						event: {
							id: "01EV_QH",
							domain: "network",
							type: "lan.device.offline",
							source: "istoreos:lan-monitor",
							severity: "warn",
							subject: "mac:fe:9d:65:ec:a5:4e",
							dedupeKey: null,
							idempotencyKey: null,
							correlationId: "01EV_QH",
							causationId: null,
							hopCount: 0,
							payload: { mac: "FE:9D:65:EC:A5:4E" },
							actorId: null,
							occurredAt: "2026-12-13T00:00:00.000Z",
							createdAt: "2026-12-13T00:00:00.000Z",
						},
						domainMatched: true,
						topicMatched: true,
						conditionMatched: true,
						matched: true,
						renderedNotification: {
							channel: "(default)",
							level: "warn",
							title: "离线",
							body: "墩墩离开了",
							tags: [],
							markdown: false,
							skipped: false,
							quietHoursApplied: "suppressed",
						},
					}),
				);
				return;
			}

			res.statusCode = 404;
			res.end("{}");
		});

		const ctx = await fixture(port);
		const logs: string[] = [];
		const log = (m: string) => logs.push(m);

		await runEventBusCommand(
			"sub",
			[
				"create",
				"dundun-home-presence",
				"--domain=network",
				"--topics=lan.device.*",
				"--cooldown=300",
				"--cooldown-scope=subject",
				"--target-type=notification",
				"--body-template=墩墩状态变化",
				"--quiet-hours",
				"--quiet-hours-start=23:00",
				"--quiet-hours-end=07:00",
				"--quiet-hours-mode=suppress",
				"--quiet-hours-allow-types=lan.device.online",
				"--quiet-hours-tz-offset=480",
			],
			{ ...ctx, log },
		);

		expect(calls[0]?.body).toMatchObject({
			cooldownSec: 300,
			cooldownScope: "subject",
			targetConfig: {
				bodyTemplate: "墩墩状态变化",
				quietHours: {
					enabled: true,
					start: "23:00",
					end: "07:00",
					mode: "suppress",
					allowTypes: ["lan.device.online"],
					timezoneOffsetMin: 480,
				},
			},
		});

		await runEventBusCommand(
			"sub",
			["update", "sub-qh-1", "--cooldown=600", "--cooldown-scope=subscription"],
			{ ...ctx, log },
		);
		expect(calls[1]?.body).toMatchObject({ cooldownSec: 600, cooldownScope: "subscription" });

		await runEventBusCommand(
			"sub",
			[
				"preview",
				"--domain=network",
				"--topics=lan.device.*",
				"--target-type=notification",
				"--body-template=墩墩离开了",
				'--sample-event={"domain":"network","type":"lan.device.offline"}',
			],
			{ ...ctx, log },
		);
        expect(logs.some((l) => l.includes("[QUIET HOURS: suppressed]"))).toBe(true);
    });

	it("passes --settle and --pair-guard / --no-pair-guard flags on sub create and update", async () => {
		const calls: Array<{ method: string; url: string; body: unknown }> = [];
		const { port } = await listen(async (req, res) => {
			let bodyStr = "";
			for await (const chunk of req) bodyStr += chunk;
			const body = bodyStr ? JSON.parse(bodyStr) : undefined;
			calls.push({ method: req.method ?? "", url: req.url ?? "", body });
			res.setHeader("content-type", "application/json");
			if (req.method === "POST" && req.url === "/api/event-bus/subscriptions") {
				res.end(
					JSON.stringify({
						id: "sub-sg-1",
						name: body.name,
						enabled: true,
						domain: body.domain ?? "*",
						topicPatterns: body.topicPatterns,
						condition: {},
						cooldownSec: 0,
						cooldownScope: "subject",
						settleSec: body.settleSec ?? 0,
						consecutiveHits: 1,
						orderedBySubject: true,
						targetType: body.targetType,
						targetConfig: body.targetConfig,
						maxAttempts: 5,
						createdAt: "2026-12-13T00:00:00.000Z",
						updatedAt: "2026-12-13T00:00:00.000Z",
					}),
				);
				return;
			}
			if (req.method === "PATCH" && req.url === "/api/event-bus/subscriptions/sub-sg-1") {
				res.end(
					JSON.stringify({
						id: "sub-sg-1",
						name: "dundun-home-presence",
						enabled: true,
						domain: "network",
						topicPatterns: ["lan.device.*"],
						condition: {},
						cooldownSec: 0,
						cooldownScope: "subject",
						settleSec: body.settleSec ?? 0,
						consecutiveHits: 1,
						orderedBySubject: true,
						targetType: "notification",
						targetConfig: { bodyTemplate: "x", pairGuard: false },
						maxAttempts: 5,
						createdAt: "2026-12-13T00:00:00.000Z",
						updatedAt: "2026-12-13T00:05:00.000Z",
					}),
				);
				return;
			}
			res.statusCode = 404;
			res.end("{}");
		});

		const ctx = await fixture(port);
		const logs: string[] = [];
		const log = (m: string) => logs.push(m);

		await runEventBusCommand(
			"sub",
			[
				"create",
				"dundun-settle",
				"--domain=network",
				"--topics=lan.device.*",
				"--settle=180",
				"--target-type=notification",
				"--body-template=状态变化",
				"--pair-guard",
			],
			{ ...ctx, log },
		);

		expect(calls[0]?.body).toMatchObject({
			settleSec: 180,
			targetConfig: {
				bodyTemplate: "状态变化",
				pairGuard: true,
			},
		});

		await runEventBusCommand(
			"sub",
			[
				"create",
				"dundun-no-pair-guard",
				"--domain=network",
				"--topics=lan.device.*",
				"--target-type=notification",
				"--body-template=状态变化",
				"--no-pair-guard",
			],
			{ ...ctx, log },
		);

		expect(calls[1]?.body).toMatchObject({
			targetConfig: {
				bodyTemplate: "状态变化",
				pairGuard: false,
			},
		});

		await runEventBusCommand(
			"sub",
			["update", "sub-sg-1", "--settle=0"],
			{ ...ctx, log },
		);

		expect(calls[2]?.body).toMatchObject({
			settleSec: 0,
		});
	});
});
