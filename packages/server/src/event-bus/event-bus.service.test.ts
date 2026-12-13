import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import type { ActorContext, A2aJsonRpcResponse, DomainEventInfo } from "@vcpdeck/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../../generated/client/index.js";
import type { A2aService } from "../a2a/a2a.service.js";
import { buildEventBusBuiltinSpecs } from "../mcp/mcp-event-bus-ops.js";
import type { BuiltinOpsContext } from "../mcp/mcp-builtin-types.js";
import type { NotificationService } from "../notification/notification.service.js";
import { A2aDispatcher } from "./dispatchers/a2a.dispatcher.js";
import { NotificationDispatcher } from "./dispatchers/notification.dispatcher.js";
import { WebhookDispatcher, signWebhookBody } from "./dispatchers/webhook.dispatcher.js";
import { EventBusService } from "./event-bus.service.js";
import { EventDeliveryWorker } from "./event-delivery.worker.js";
import {
	matchAnyTopic,
	matchCondition,
	matchDomain,
	renderNotificationTemplate,
	renderPromptTemplate,
} from "./event-matcher.js";
import { EventProbesService } from "./event-probes.service.js";

const SERVER_ROOT = process.cwd();
const PRISMA_CLI = join(SERVER_ROOT, "node_modules", "prisma", "build", "index.js");
const SCHEMA_PATH = join(SERVER_ROOT, "prisma", "schema.prisma");

const ADMIN_ACTOR: ActorContext = {
	identityId: "id-admin",
	displayName: "Kerr",
	isAdmin: true,
	credentialId: "cred-admin",
	sessionId: null,
	source: "cli",
	requestId: "req-admin",
};

function toUrl(filePath: string): string {
	return `file:${filePath.replace(/\\/g, "/")}`;
}

describe("event-matcher", () => {
	it("isolates domains and supports wildcard topic matching", () => {
		expect(matchDomain("system", "system")).toBe(true);
		expect(matchDomain("system", "dev")).toBe(false);
		expect(matchDomain("*", "dev")).toBe(true);

		expect(matchAnyTopic(["client.*"], "client.offline")).toBe(true);
		expect(matchAnyTopic(["client.*"], "client.cpu.high")).toBe(false);
		expect(matchAnyTopic(["client.**"], "client.cpu.high")).toBe(true);
		expect(matchAnyTopic(["**"], "repo.update_available")).toBe(true);
	});

	it("evaluates nested JSON conditions and renders prompt templates", () => {
		const ev: DomainEventInfo = {
			id: "01TEST",
			domain: "system",
			type: "client.cpu.high",
			source: "vcpdeck:heartbeat",
			severity: "critical",
			subject: "client:wujie14",
			dedupeKey: "system:client.cpu.high:wujie14",
			idempotencyKey: null,
			correlationId: "01TEST",
			causationId: null,
			hopCount: 0,
			payload: { cpuPercent: 96, tags: ["prod", "win"], host: { name: "wujie14" } },
			actorId: null,
			occurredAt: "2026-12-10T10:00:00.000Z",
			createdAt: "2026-12-10T10:00:00.000Z",
		};

		expect(
			matchCondition(
				{
					severity: ["warn", "critical"],
					"payload.cpuPercent": { gte: 90, lt: 100 },
					"payload.host.name": { contains: "wujie" },
					"payload.missing": { exists: false },
				},
				ev,
			),
		).toBe(true);

		expect(
			matchCondition({ "payload.cpuPercent": { gt: 98 } }, ev),
		).toBe(false);

		const rendered = renderPromptTemplate(
			"Host {{event.payload.host.name}} CPU={{event.payload.cpuPercent}}% ({{event.domain}}/{{event.type}})",
			ev,
		);
		expect(rendered).toBe("Host wujie14 CPU=96% (system/client.cpu.high)");
	});

	it("supports inIgnoreCase and safe notification template engine pipes/fallbacks/#if", () => {
		const ev: DomainEventInfo = {
			id: "01LAN",
			domain: "network",
			type: "lan.device.offline",
			source: "istoreos:lan-monitor",
			severity: "info",
			subject: "mac:aa:bb:cc:dd:ee:01",
			dedupeKey: null,
			idempotencyKey: null,
			correlationId: "01LAN",
			causationId: null,
			hopCount: 0,
			payload: {
				mac: "AA:BB:CC:DD:EE:01",
				ip: "192.168.1.23",
				onlineDurationSec: 450,
			},
			actorId: null,
			occurredAt: "2026-12-12T10:05:09.000Z",
			createdAt: "2026-12-12T10:05:09.000Z",
		};

		expect(
			matchCondition(
				{ "payload.mac": { inIgnoreCase: ["aa:bb:cc:dd:ee:01"] } },
				ev,
			),
		).toBe(true);
		expect(
			matchCondition(
				{ "payload.onlineDurationSec": { inIgnoreCase: ["450"] } },
				ev,
			),
		).toBe(false);

		const maps = {
			person: { "aa:bb:cc:dd:ee:01": "时鎏" },
			action: {
				"lan.device.online": "回来了",
				"lan.device.offline": "离开了",
			},
		};

		const title = renderNotificationTemplate(
			'{{event.payload.mac | lower | map:person ?? event.payload.mac ?? "未知设备"}}{{event.type | map:action}}',
			ev,
			maps,
		);
		expect(title).toBe("时鎏离开了");

		const unknownMacTitle = renderNotificationTemplate(
			'{{event.payload.mac | lower | map:person ?? event.payload.mac ?? "未知设备"}}',
			{ ...ev, payload: { mac: "FF:EE:DD:CC:BB:AA" } },
			maps,
		);
		expect(unknownMacTitle).toBe("FF:EE:DD:CC:BB:AA");

		const body = renderNotificationTemplate(
			'时间={{event.occurredAt | time}} 时长={{event.payload.onlineDurationSec | duration}} {{#if event.payload.onlineDurationSec}}有在线记录{{else}}无记录{{/if}} {{#if event.payload.missing}}X{{else}}回退OK{{/if}}',
			ev,
			maps,
		);
		expect(body).toContain("时长=7分30秒");
		expect(body).toContain("有在线记录");
		expect(body).toContain("回退OK");
		expect(body).not.toContain("NaN");

		expect(
			renderNotificationTemplate(
				"{{event.payload.a | duration}} {{event.payload.b | duration}}",
				{ ...ev, payload: { a: 45, b: 3665 } },
			),
		).toBe("45秒 1小时1分5秒");

		expect(
			renderNotificationTemplate("{{event.occurredAt | time}} {{event.payload.bad | unknownPipe}}", {
				...ev,
				occurredAt: "not-a-date",
				payload: { bad: "x" },
			}),
		).toBe("not-a-date ");
	});
});

describe("EventBusService & Dispatchers", () => {
	let dir: string;
	let prisma: PrismaClient;
	let bus: EventBusService;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "event-bus-server-"));
		const dbUrl = toUrl(join(dir, "test.db"));
		execFileSync(
			process.execPath,
			[PRISMA_CLI, "db", "push", "--schema", SCHEMA_PATH, "--url", dbUrl],
			{ cwd: SERVER_ROOT, stdio: "pipe" },
		);
		prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: dbUrl }, {}) });
		bus = new EventBusService(prisma as never);
	}, 30_000);

	afterAll(async () => {
		await prisma.$disconnect();
		if (dir) {
			try {
				rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
			} catch {
				// Windows libsql file handle fallback
			}
		}
	});

	beforeEach(async () => {
		await prisma.eventDelivery.deleteMany();
		await prisma.eventRuleState.deleteMany();
		await prisma.eventSubscription.deleteMany();
		await prisma.domainEvent.deleteMany();
		await prisma.eventProbeState.deleteMany();
		await prisma.eventProbeConfig.deleteMany();
		await prisma.eventCatalogAnnotation.deleteMany();
	});

	it("deduplicates by idempotencyKey and fans out only once", async () => {
		await bus.createSubscription({
			name: "dev-pull",
			domain: "dev",
			topicPatterns: ["repo.*"],
			targetType: "pull_queue",
			targetConfig: { leaseSec: 60 },
		});

		const first = await bus.publish(
			{
				domain: "dev",
				type: "repo.updated",
				source: "watcher",
				idempotencyKey: "idem-001",
				payload: { repo: "VCPDeck" },
			},
			ADMIN_ACTOR,
		);
		expect(first.deduplicated).toBe(false);
		expect(first.createdDeliveries).toBe(1);

		const second = await bus.publish(
			{
				domain: "dev",
				type: "repo.updated",
				source: "watcher",
				idempotencyKey: "idem-001",
				payload: { repo: "VCPDeck" },
			},
			ADMIN_ACTOR,
		);
		expect(second.deduplicated).toBe(true);
		expect(second.event.id).toBe(first.event.id);
		expect(second.createdDeliveries).toBe(0);
	});

	it("enforces cooldownSec and consecutiveHits with resetConsecutiveState on normal heartbeat", async () => {
		await bus.createSubscription({
			name: "cpu-alert",
			domain: "system",
			topicPatterns: ["client.cpu.high"],
			cooldownSec: 120,
			consecutiveHits: 3,
			targetType: "pull_queue",
			targetConfig: { leaseSec: 60 },
		});

		const probes = new EventProbesService(prisma as never, bus);
		await probes.updateProbeConfig({ rearmCooldownSec: 1 });
		const hb = (cpuPercent: number, memPercent: number, runningJobs: string[] = []) => ({
			clientId: "c1",
			cpuPercent,
			memPercent,
			disks: [],
			uptime: 100,
			runningJobs,
		});
		const base = new Date("2026-12-11T01:00:00.000Z");
		// 2 high spikes, then 1 normal heartbeat resets streak
		await probes.onHeartbeat(hb(92, 50, ["job-1"]), base);
		await probes.onHeartbeat(hb(93, 50, ["job-1"]), new Date(base.getTime() + 2_000));
		let deliveries = await bus.listDeliveries({});
		expect(deliveries.total).toBe(0);

		// Normal value resets consecutive count to 0
		await probes.onHeartbeat(hb(30, 50), new Date(base.getTime() + 4_000));

		// Need 3 consecutive high heartbeats again
		await probes.onHeartbeat(hb(91, 40), new Date(base.getTime() + 6_000));
		await probes.onHeartbeat(hb(92, 40), new Date(base.getTime() + 8_000));
		deliveries = await bus.listDeliveries({});
		expect(deliveries.total).toBe(0);

		await probes.onHeartbeat(hb(96, 40), new Date(base.getTime() + 10_000));
		deliveries = await bus.listDeliveries({});
		expect(deliveries.total).toBe(1);

		// Immediate 4th hit suppressed by subscription cooldownSec=120
		await probes.onHeartbeat(hb(97, 40), new Date(base.getTime() + 12_000));
		deliveries = await bus.listDeliveries({});
		expect(deliveries.total).toBe(1);
	});

	it("enforces orderedBySubject, Pull lease expiration reclaim, NACK dead-letter and Replay", async () => {
		await bus.createSubscription({
			name: "ordered-q",
			domain: "system",
			topicPatterns: ["client.*"],
			orderedBySubject: true,
			maxAttempts: 2,
			targetType: "pull_queue",
			targetConfig: { leaseSec: 10 },
		});

		const t0 = new Date("2026-12-10T10:00:00.000Z");
		await bus.publish(
			{ domain: "system", type: "client.offline", source: "gw", subject: "c1" },
			ADMIN_ACTOR,
			t0,
		);
		await bus.publish(
			{ domain: "system", type: "client.online", source: "gw", subject: "c1" },
			ADMIN_ACTOR,
			new Date(t0.getTime() + 1000),
		);
		await bus.publish(
			{ domain: "system", type: "client.offline", source: "gw", subject: "c2" },
			ADMIN_ACTOR,
			new Date(t0.getTime() + 2000),
		);

		// First pull: should get c1#1 and c2#1, but NOT c1#2 (orderedBySubject blocks c1)
		const pull1 = await bus.pullQueue("ordered-q", { limit: 10, leaseSec: 10 }, ADMIN_ACTOR, t0);
		expect(pull1.deliveries).toHaveLength(2);
		expect(pull1.deliveries.map((d) => `${d.event.subject}:${d.event.type}`)).toEqual([
			"c1:client.offline",
			"c2:client.offline",
		]);

		// ACK c1#1 unlocks c1#2
		await bus.ackDelivery(pull1.deliveries[0].deliveryId, { summary: "handled" }, t0);
		const pull2 = await bus.pullQueue("ordered-q", { limit: 10, leaseSec: 10 }, ADMIN_ACTOR, t0);
		expect(pull2.deliveries).toHaveLength(1);
		expect(pull2.deliveries[0].event.type).toBe("client.online");

		// Let c2#1 lease expire (t0 + 15s) -> reclaim should put it back to pending
		const tExpired = new Date(t0.getTime() + 15_000);
		const reclaimed = await bus.reclaimExpiredLeases(tExpired);
		expect(reclaimed).toBeGreaterThanOrEqual(1);

		// Pull c2#1 again (attempt 2), then NACK -> hits maxAttempts=2 -> dead
		const pull3 = await bus.pullQueue(
			"ordered-q",
			{ limit: 10, leaseSec: 10 },
			ADMIN_ACTOR,
			tExpired,
		);
		const c2Again = pull3.deliveries.find((d) => d.event.subject === "c2");
		expect(c2Again).toBeDefined();
		expect(c2Again!.attempts).toBe(2);

		const deadDelivery = await bus.nackDelivery(
			c2Again!.deliveryId,
			{ error: "downstream failed" },
			tExpired,
		);
		expect(deadDelivery.status).toBe("dead");

		// Replay dead delivery -> resets to pending, attempts=0
		const replayed = await bus.replayDelivery(deadDelivery.id);
		expect(replayed.status).toBe("pending");
		expect(replayed.attempts).toBe(0);
	});

	it("guards A2A loop via hopCount>=3 and dispatches valid event with taskId", async () => {
		const rpcMock = vi.fn<
			(req: unknown, actor: ActorContext) => Promise<A2aJsonRpcResponse>
		>(async () => ({
			jsonrpc: "2.0",
			id: "ev_1",
			result: {
				id: "task-abc",
				contextId: "eventbus:corr",
				status: { state: "submitted", timestamp: new Date().toISOString() },
			},
		}));
		const a2aDispatcher = new A2aDispatcher({ rpc: rpcMock } as unknown as A2aService);

		const baseEvent: DomainEventInfo = {
			id: "01EV",
			domain: "system",
			type: "client.offline",
			source: "gw",
			severity: "warn",
			subject: "client:wujie14",
			dedupeKey: null,
			idempotencyKey: null,
			correlationId: "corr-1",
			causationId: null,
			hopCount: 3,
			payload: { clientId: "wujie14" },
			actorId: null,
			occurredAt: new Date().toISOString(),
			createdAt: new Date().toISOString(),
		};

		const blocked = await a2aDispatcher.dispatch("del-1", "sub-a2a", baseEvent, {
			agentId: "agent-ops",
			promptTemplate: "Check {{subject}}",
		});
		expect(blocked.ok).toBe(false);
		expect(blocked.error).toContain("loop guard");
		expect(rpcMock).not.toHaveBeenCalled();

		const okRes = await a2aDispatcher.dispatch(
			"del-2",
			"sub-a2a",
			{ ...baseEvent, hopCount: 1 },
			{ agentId: "agent-ops", promptTemplate: "Check {{subject}}" },
		);
		expect(okRes.ok).toBe(true);
		expect(okRes.taskId).toBe("task-abc");
		expect(rpcMock).toHaveBeenCalledTimes(1);
	});

	it("signs Webhook requests with HMAC-SHA256 and transitions failed deliveries to dead via worker", async () => {
		let capturedHeaders: Record<string, string> = {};
		let capturedBody = "";
		const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
			capturedBody = String(init?.body ?? "");
			return new Response("server error", { status: 500 });
		}) as unknown as typeof fetch;

		const webhookDispatcher = new WebhookDispatcher(mockFetch);
		const a2aDispatcher = new A2aDispatcher(undefined);
		const worker = new EventDeliveryWorker(
			prisma as never,
			bus,
			a2aDispatcher,
			webhookDispatcher,
		);

		await bus.createSubscription({
			name: "wh-fail",
			domain: "dev",
			topicPatterns: ["build.*"],
			maxAttempts: 1,
			targetType: "webhook",
			targetConfig: {
				url: "https://example.invalid/hook",
				secret: "top-secret",
			},
		});

		await bus.publish(
			{ domain: "dev", type: "build.failed", source: "ci", payload: { id: 42 } },
			ADMIN_ACTOR,
		);

		await worker.drainPushDeliveries();

		expect(mockFetch).toHaveBeenCalledTimes(1);
		expect(capturedHeaders["X-VCPDeck-Signature"]).toBe(
			signWebhookBody("top-secret", capturedBody),
		);

		const deliveries = await bus.listDeliveries({});
		expect(deliveries.data[0].status).toBe("dead");
		expect(deliveries.data[0].lastError).toContain("HTTP 500");
	});

	it("supports emit_event / pull_events / ack_event / nack_event / list_events via built-in MCP specs", async () => {
		await bus.createSubscription({
			name: "mcp-q",
			domain: "todo",
			topicPatterns: ["task.*"],
			targetType: "pull_queue",
			targetConfig: { leaseSec: 60 },
		});

		const specs = buildEventBusBuiltinSpecs({
			eventBus: bus,
		} as unknown as BuiltinOpsContext);
		const byName = new Map(specs.map((s) => [s.rawName, s]));

		const emitted = (await byName.get("emit_event")!.handler(
			{ domain: "todo", type: "task.due", payload: { title: "ship" } },
			ADMIN_ACTOR,
		)) as { event: DomainEventInfo; createdDeliveries: number };
		expect(emitted.createdDeliveries).toBe(1);

		const listed = (await byName.get("list_events")!.handler(
			{ domain: "todo" },
			ADMIN_ACTOR,
		)) as { total: number };
		expect(listed.total).toBe(1);

		const pulled = (await byName.get("pull_events")!.handler(
			{ queue: "mcp-q", limit: 5 },
			ADMIN_ACTOR,
		)) as { deliveries: Array<{ deliveryId: string }> };
		expect(pulled.deliveries).toHaveLength(1);

		const acked = (await byName.get("ack_event")!.handler(
			{ deliveryId: pulled.deliveries[0].deliveryId, summary: "done via mcp" },
			ADMIN_ACTOR,
		)) as { status: string };
		expect(acked.status).toBe("acked");
	});

	it("suppresses repeated high-metric heartbeats via edge-trigger + hysteresis + cooldown and supports client whitelist/blacklist", async () => {
		const probes = new EventProbesService(prisma as never, bus);
		await probes.updateProbeConfig({
			cpuHighEnabled: false,
			memHighEnabled: true,
			memThreshold: 90,
			memCriticalThreshold: 95,
			hysteresisPercent: 3,
			rearmCooldownSec: 300,
			emitRecovered: true,
			clientScope: "blacklist",
			clientIds: ["ignored-node"],
		});

		const makeHb = (clientId: string, memPercent: number) => ({
			clientId,
			cpuPercent: 10,
			memPercent,
			disks: [],
			runningJobs: [],
			uptime: 100,
		});

		const t0 = new Date("2026-12-11T02:00:00.000Z");
		// 黑名单机器应直接静默跳过
		await probes.onHeartbeat(makeHb("ignored-node", 94), t0);
		expect((await bus.listEvents({ domain: "system" })).total).toBe(0);

		// 正常机器首次超标 -> 触发 1 次 client.mem.high，并携带 clientName 方便识别
		await probes.onHeartbeat(makeHb("gs-beijing", 92), t0);
		const firstEvents = await bus.listEvents({ domain: "system", type: "client.mem.high" });
		expect(firstEvents.total).toBe(1);
		expect(firstEvents.data[0].payload.clientName).toBe("gs-beijing");

		// 5 秒、30 秒后持续超标（冷却 300s 内）-> 静默抑制，不再刷屏
		await probes.onHeartbeat(makeHb("gs-beijing", 93), new Date(t0.getTime() + 5_000));
		await probes.onHeartbeat(makeHb("gs-beijing", 93), new Date(t0.getTime() + 30_000));
		expect((await bus.listEvents({ domain: "system", type: "client.mem.high" })).total).toBe(1);

		// 落入滞回带 88%（[90-3, 90)）-> 保持 firing 态，不误发恢复
		await probes.onHeartbeat(makeHb("gs-beijing", 88), new Date(t0.getTime() + 40_000));
		expect((await bus.listEvents({ domain: "system", type: "client.mem.recovered" })).total).toBe(0);

		// 回落到 85%（< 87%）-> 解除 firing 并发出 client.mem.recovered
		await probes.onHeartbeat(makeHb("gs-beijing", 85), new Date(t0.getTime() + 50_000));
		expect((await bus.listEvents({ domain: "system", type: "client.mem.recovered" })).total).toBe(1);

		// 再次越界 -> 立即重新触发
		await probes.onHeartbeat(makeHb("gs-beijing", 91), new Date(t0.getTime() + 60_000));
		expect((await bus.listEvents({ domain: "system", type: "client.mem.high" })).total).toBe(2);

		// 手动清理 system/client.mem.high 噪点事件
		const pruned = await bus.pruneEvents({ domain: "system", type: "client.mem.high" });
		expect(pruned.deletedCount).toBe(2);
		expect((await bus.listEvents({ domain: "system", type: "client.mem.high" })).total).toBe(0);
		expect((await bus.listEvents({ domain: "system", type: "client.mem.recovered" })).total).toBe(1);
	});

	it("monitors disk usage per mount independently, filters small/ignored mounts, and prunes stale mount states", async () => {
		const probes = new EventProbesService(prisma as never, bus);
		await probes.updateProbeConfig({
			cpuHighEnabled: false,
			memHighEnabled: false,
			diskHighEnabled: true,
			diskThreshold: 85,
			diskCriticalThreshold: 95,
			diskMinTotalMB: 2048,
			diskIgnoreMounts: ["/boot", "/snap"],
			diskRearmCooldownSec: 3600,
			hysteresisPercent: 3,
			emitRecovered: true,
		});

		const t0 = new Date("2026-12-11T04:00:00.000Z");
		await probes.onHeartbeat(
			{
				clientId: "disk-host",
				cpuPercent: 5,
				memPercent: 20,
				disks: [
					{ name: "/boot", totalMB: 4096, usedPercent: 95 },
					{ name: "/snap/core", totalMB: 10240, usedPercent: 99 },
					{ name: "/tiny", totalMB: 512, usedPercent: 96 },
					{ name: "/", totalMB: 51200, usedPercent: 88 },
					{ name: "/data", totalMB: 204800, usedPercent: 96 },
				],
				runningJobs: [],
				uptime: 200,
			},
			t0,
		);

		const highEvents = await bus.listEvents({
			domain: "system",
			type: "client.disk.high",
		});
		expect(highEvents.total).toBe(2);
		const byMount = new Map(
			highEvents.data.map((e) => [String(e.payload.mount), e]),
		);
		expect(byMount.get("/")?.severity).toBe("warn");
		expect(byMount.get("/")?.payload.freeMB).toBe(6144);
		expect(byMount.get("/data")?.severity).toBe("critical");

		// 10 分钟后持续超标（冷却 3600s 内）-> 不重复刷屏；/ 降至 79% (< 82%) 触发 recovered，/data 卸载清理孤儿态
		await probes.onHeartbeat(
			{
				clientId: "disk-host",
				cpuPercent: 5,
				memPercent: 20,
				disks: [{ name: "/", totalMB: 51200, usedPercent: 79 }],
				runningJobs: [],
				uptime: 800,
			},
			new Date(t0.getTime() + 600_000),
		);

		expect(
			(await bus.listEvents({ domain: "system", type: "client.disk.high" })).total,
		).toBe(2);
		const recEvents = await bus.listEvents({
			domain: "system",
			type: "client.disk.recovered",
		});
		expect(recEvents.total).toBe(1);
		expect(recEvents.data[0].payload.mount).toBe("/");

		const orphanState = await prisma.eventProbeState.findUnique({
			where: { dedupeKey: "system:client.disk.high:disk-host:/data" },
		});
		expect(orphanState).toBeNull();
	});

	it("aggregates catalog across domains/sources/types and persists optional annotations", async () => {
		const now = new Date("2026-12-11T08:00:00.000Z");
		await bus.publish({
			domain: "home",
			type: "lan.device.online",
			source: "istoreos:lan-monitor",
			severity: "info",
			subject: "mac:aa:bb:cc:dd:ee:01",
			payload: { ip: "192.168.1.10" },
			occurredAt: "2026-12-11T07:30:00.000Z",
		});
		await bus.publish({
			domain: "home",
			type: "lan.device.offline",
			source: "istoreos:lan-monitor",
			severity: "warn",
			subject: "mac:aa:bb:cc:dd:ee:01",
			payload: { ip: "192.168.1.10" },
			occurredAt: "2026-12-11T07:45:00.000Z",
		});
		await bus.createSubscription({
			name: "home-lan-watch",
			domain: "home",
			topicPatterns: ["lan.*"],
			targetType: "pull_queue",
			targetConfig: { leaseSec: 60 },
		});

		await bus.upsertCatalogAnnotation({
			targetType: "domain",
			targetKey: "home",
			description: "家庭局域网与智能家居事件域",
		});
		await bus.upsertCatalogAnnotation({
			targetType: "source",
			targetKey: "istoreos:lan-monitor",
			description: "iStoreOS 路由器局域网设备状态探针",
		});

		const catalog = await bus.getCatalog(now);
		expect(catalog.domains).toHaveLength(1);
		expect(catalog.domains[0]).toMatchObject({
			domain: "home",
			eventCount: 2,
			subscriptionCount: 1,
			enabledSubscriptionCount: 1,
			typeCount: 2,
			sourceCount: 1,
			types: ["lan.device.offline", "lan.device.online"],
			sources: ["istoreos:lan-monitor"],
			description: "家庭局域网与智能家居事件域",
		});

		// 预登记一个尚未发过事件的 source（空备注 + keepEmpty）
		await bus.upsertCatalogAnnotation({
			targetType: "source",
			targetKey: "planned:repo-watcher",
			description: "",
			keepEmpty: true,
		});

		const catalogWithPlanned = await bus.getCatalog(now);
		const bySource = new Map(catalogWithPlanned.sources.map((s) => [s.source, s]));
		expect(bySource.get("istoreos:lan-monitor")).toMatchObject({
			source: "istoreos:lan-monitor",
			eventCount: 2,
			recent24hCount: 2,
			domains: ["home"],
			description: "iStoreOS 路由器局域网设备状态探针",
			builtin: false,
			registered: true,
		});
		expect(bySource.get("vcpdeck:client-gateway")).toMatchObject({
			source: "vcpdeck:client-gateway",
			eventCount: 0,
			builtin: true,
		});
		expect(bySource.get("vcpdeck:heartbeat")).toMatchObject({
			source: "vcpdeck:heartbeat",
			eventCount: 0,
			builtin: true,
		});
		expect(bySource.get("planned:repo-watcher")).toMatchObject({
			source: "planned:repo-watcher",
			eventCount: 0,
			builtin: false,
			registered: true,
		});
		expect(catalog.types).toHaveLength(2);
	});

	it("filters LAN MAC case-insensitively, delivers notification, enforces cooldown, retries failures to dead, and supports previewSubscription", async () => {
		const sendMock = vi.fn<
			() => Promise<{
				ok: boolean;
				channelId: string;
				channelSlug: string;
				logId: string;
				errorMessage?: string;
			}>
		>(async () => ({
			ok: true,
			channelId: "ch-1",
			channelSlug: "ntfy-home",
			logId: "log-1",
		}));
		const notificationDispatcher = new NotificationDispatcher({
			send: sendMock,
		} as unknown as NotificationService);
		const busWithPreview = new EventBusService(prisma as never);
		const worker = new EventDeliveryWorker(
			prisma as never,
			busWithPreview,
			new A2aDispatcher(undefined),
			new WebhookDispatcher(),
			notificationDispatcher,
		);

		await busWithPreview.createSubscription({
			name: "lan-presence",
			domain: "network",
			topicPatterns: ["lan.device.*"],
			condition: { "payload.mac": { inIgnoreCase: ["aa:bb:cc:dd:ee:01"] } },
			cooldownSec: 30,
			maxAttempts: 2,
			targetType: "notification",
			targetConfig: {
				level: "auto",
				titleTemplate:
					"{{event.payload.mac | lower | map:person}}{{event.type | map:action}}",
				bodyTemplate:
					"IP={{event.payload.ip}}{{#if event.payload.onlineDurationSec}} 在线{{event.payload.onlineDurationSec | duration}}{{/if}}",
				maps: {
					person: { "aa:bb:cc:dd:ee:01": "时鎏" },
					action: {
						"lan.device.online": "回来了",
						"lan.device.offline": "离开了",
					},
				},
			},
		});

		const t0 = new Date("2026-12-12T10:00:00.000Z");
		// 1) Non-target MAC does not trigger
		const nonMatch = await busWithPreview.publish(
			{
				domain: "network",
				type: "lan.device.online",
				source: "istoreos:lan-monitor",
				payload: { mac: "11:22:33:44:55:66", ip: "192.168.1.99" },
			},
			ADMIN_ACTOR,
			t0,
		);
		expect(nonMatch.createdDeliveries).toBe(0);

		// 2) Target MAC in uppercase triggers notification delivery
		const matchOnline = await busWithPreview.publish(
			{
				domain: "network",
				type: "lan.device.online",
				source: "istoreos:lan-monitor",
				payload: { mac: "AA:BB:CC:DD:EE:01", ip: "192.168.1.23" },
			},
			ADMIN_ACTOR,
			t0,
		);
		expect(matchOnline.createdDeliveries).toBe(1);

		await worker.drainPushDeliveries(t0);
		expect(sendMock).toHaveBeenCalledTimes(1);
		expect(sendMock).toHaveBeenCalledWith(
			expect.objectContaining({
				title: "时鎏回来了",
				body: "IP=192.168.1.23",
				level: "info",
			}),
			{ source: "event-bus" },
		);

		// 3) Duplicate hit within cooldownSec=30s is suppressed
		const withinCooldown = await busWithPreview.publish(
			{
				domain: "network",
				type: "lan.device.online",
				source: "istoreos:lan-monitor",
				payload: { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.1.23" },
			},
			ADMIN_ACTOR,
			new Date(t0.getTime() + 10_000),
		);
		expect(withinCooldown.createdDeliveries).toBe(0);

		// 4) Dry-run preview by eventId & sampleEvent never invokes sendMock
		sendMock.mockClear();
		const previewById = await busWithPreview.previewSubscription({
			eventId: matchOnline.event.id,
			domain: "network",
			topicPatterns: ["lan.device.*"],
			condition: { "payload.mac": { inIgnoreCase: ["aa:bb:cc:dd:ee:01"] } },
			targetType: "notification",
			targetConfig: {
				titleTemplate: "{{event.payload.mac | lower | map:person}}",
				bodyTemplate: "IP={{event.payload.ip}}",
				maps: { person: { "aa:bb:cc:dd:ee:01": "时鎏" } },
			},
		});
		expect(previewById.matched).toBe(true);
		expect(previewById.renderedNotification?.title).toBe("时鎏");
		expect(sendMock).not.toHaveBeenCalled();

		const previewMiss = await busWithPreview.previewSubscription({
			sampleEvent: {
				domain: "network",
				type: "lan.device.offline",
				payload: { mac: "99:88:77:66:55:44" },
			},
			domain: "network",
			topicPatterns: ["lan.device.*"],
			condition: { "payload.mac": { inIgnoreCase: ["aa:bb:cc:dd:ee:01"] } },
			targetType: "notification",
			targetConfig: { bodyTemplate: "test" },
		});
		expect(previewMiss.matched).toBe(false);
		expect(previewMiss.conditionMatched).toBe(false);
		expect(sendMock).not.toHaveBeenCalled();

		// 5) Offline event after cooldown fails twice -> dead
		sendMock.mockResolvedValue({
			ok: false,
			channelId: "ch-1",
			channelSlug: "ntfy-home",
			logId: "log-err",
			errorMessage: "ntfy unreachable",
		});
		const tAfter = new Date(t0.getTime() + 35_000);
		const offlineEv = await busWithPreview.publish(
			{
				domain: "network",
				type: "lan.device.offline",
				source: "istoreos:lan-monitor",
				severity: "warn",
				payload: {
					mac: "aa:bb:cc:dd:ee:01",
					ip: "192.168.1.23",
					onlineDurationSec: 450,
				},
			},
			ADMIN_ACTOR,
			tAfter,
		);
		expect(offlineEv.createdDeliveries).toBe(1);

		await worker.drainPushDeliveries(tAfter);
		let dels = await busWithPreview.listDeliveries({ eventId: offlineEv.event.id });
		expect(dels.data[0].status).toBe("pending");
		expect(dels.data[0].attempts).toBe(1);
		expect(dels.data[0].nextRetryAt).not.toBeNull();

		// Advance past retry backoff
		const retryAt = new Date(new Date(dels.data[0].nextRetryAt!).getTime() + 1_000);
		await worker.drainPushDeliveries(retryAt);
		dels = await busWithPreview.listDeliveries({ eventId: offlineEv.event.id });
		expect(dels.data[0].status).toBe("dead");
		expect(dels.data[0].attempts).toBe(2);
		expect(dels.data[0].lastError).toContain("ntfy unreachable");
	});

	it("supports cooldownScope (subject/subscription) to suppress paired online/offline flip-flop", async () => {
		// cooldownScope="subject" suppresses paired online/offline flip-flop on same subject, but allows other subjects
		await bus.createSubscription({
			name: "subject-cooldown",
			domain: "network",
			topicPatterns: ["lan.device.*"],
			cooldownSec: 300,
			cooldownScope: "subject",
			targetType: "pull_queue",
			targetConfig: { leaseSec: 60 },
		});

		const t0 = new Date("2026-12-12T10:00:00.000Z");
		const r1 = await bus.publish(
			{ domain: "network", type: "lan.device.online", source: "gw", subject: "mac:aa" },
			ADMIN_ACTOR,
			t0,
		);
		expect(r1.createdDeliveries).toBe(1);

		const r2 = await bus.publish(
			{ domain: "network", type: "lan.device.offline", source: "gw", subject: "mac:aa" },
			ADMIN_ACTOR,
			new Date(t0.getTime() + 60_000),
		);
		expect(r2.createdDeliveries).toBe(0);

		const r3 = await bus.publish(
			{ domain: "network", type: "lan.device.offline", source: "gw", subject: "mac:bb" },
			ADMIN_ACTOR,
			new Date(t0.getTime() + 60_000),
		);
		expect(r3.createdDeliveries).toBe(1);
	});

	it("delays transient-prone offline via settleSec, cancels+suppresses on rapid online without bumping cooldown, and delivers after settle elapses", async () => {
		const sendMock = vi.fn<
			() => Promise<{
				ok: boolean;
				channelId: string;
				channelSlug: string;
				logId: string;
			}>
		>(async () => ({
			ok: true,
			channelId: "ch-1",
			channelSlug: "ntfy-home",
			logId: "log-settle",
		}));
		const notificationDispatcher = new NotificationDispatcher({
			send: sendMock,
		} as unknown as NotificationService);
		const worker = new EventDeliveryWorker(
			prisma as never,
			bus,
			new A2aDispatcher(undefined),
			new WebhookDispatcher(),
			notificationDispatcher,
		);

		await bus.createSubscription({
			name: "settle-watch",
			domain: "network",
			topicPatterns: ["lan.device.*"],
			cooldownSec: 300,
			cooldownScope: "subject",
			settleSec: 180,
			targetType: "notification",
			targetConfig: {
				bodyTemplate: "{{event.type}}",
				pairGuard: true,
			},
		});

		const t0 = new Date("2026-12-12T10:00:00.000Z");
		// 1) Offline enters settle delay (nextRetryAt = t0 + 180s)
		const off1 = await bus.publish(
			{ domain: "network", type: "lan.device.offline", source: "gw", subject: "mac:aa" },
			ADMIN_ACTOR,
			t0,
		);
		expect(off1.createdDeliveries).toBe(1);

		// Before settleSec elapses, worker does not dispatch it
		await worker.drainPushDeliveries(new Date(t0.getTime() + 60_000));
		expect(sendMock).not.toHaveBeenCalled();

		// 2) Online arrives within settle window -> cancels pending offline & suppresses both without bumping cooldown
		const on1 = await bus.publish(
			{ domain: "network", type: "lan.device.online", source: "gw", subject: "mac:aa" },
			ADMIN_ACTOR,
			new Date(t0.getTime() + 90_000),
		);
		expect(on1.createdDeliveries).toBe(1);
		expect(sendMock).not.toHaveBeenCalled();

		const off1Dels = await bus.listDeliveries({ eventId: off1.event.id });
		const on1Dels = await bus.listDeliveries({ eventId: on1.event.id });
		expect(off1Dels.data[0].status).toBe("acked");
		expect(off1Dels.data[0].responseSummary).toContain("suppressed: settled");
		expect(on1Dels.data[0].status).toBe("acked");
		expect(on1Dels.data[0].responseSummary).toContain("suppressed: settled");

		// Cooldown was NOT bumped by the suppressed pair, so a real offline 10s later is NOT blocked
		const off2 = await bus.publish(
			{ domain: "network", type: "lan.device.offline", source: "gw", subject: "mac:aa" },
			ADMIN_ACTOR,
			new Date(t0.getTime() + 100_000),
		);
		expect(off2.createdDeliveries).toBe(1);

		// 3) After settleSec elapses (t0 + 100s + 185s), offline delivers, then subsequent online delivers
		const tAfterSettle = new Date(t0.getTime() + 285_000);
		await worker.drainPushDeliveries(tAfterSettle);
		expect(sendMock).toHaveBeenCalledTimes(1);

		const tOnlineAfter = new Date(t0.getTime() + 700_000);
		await bus.publish(
			{ domain: "network", type: "lan.device.online", source: "gw", subject: "mac:aa" },
			ADMIN_ACTOR,
			tOnlineAfter,
		);
		await worker.drainPushDeliveries(tOnlineAfter);
		expect(sendMock).toHaveBeenCalledTimes(2);
	});

	it("enforces pairGuard: skips unpaired online when offline was never notified or suppressed by quietHours", async () => {
		const sendMock = vi.fn<
			() => Promise<{
				ok: boolean;
				channelId: string;
				channelSlug: string;
				logId: string;
			}>
		>(async () => ({
			ok: true,
			channelId: "ch-1",
			channelSlug: "ntfy-home",
			logId: "log-pg",
		}));
		const notificationDispatcher = new NotificationDispatcher({
			send: sendMock,
		} as unknown as NotificationService);
		const worker = new EventDeliveryWorker(
			prisma as never,
			bus,
			new A2aDispatcher(undefined),
			new WebhookDispatcher(),
			notificationDispatcher,
		);

		await bus.createSubscription({
			name: "pair-guard-watch",
			domain: "network",
			topicPatterns: ["lan.device.*"],
			settleSec: 0,
			targetType: "notification",
			targetConfig: {
				bodyTemplate: "{{event.type}}",
				pairGuard: true,
				quietHours: {
					enabled: true,
					start: "23:00",
					end: "07:00",
					mode: "suppress",
					timezoneOffsetMin: 480,
				},
			},
		});

		// 1) Unpaired online when no prior offline was notified -> skipped by pairGuard
		const tDay = new Date("2026-12-12T10:00:00.000Z"); // 18:00 UTC+8
		const unpairedOn = await bus.publish(
			{ domain: "network", type: "lan.device.online", source: "gw", subject: "mac:cc" },
			ADMIN_ACTOR,
			tDay,
		);
		await worker.drainPushDeliveries(tDay);
		expect(sendMock).not.toHaveBeenCalled();
		const unpairedDels = await bus.listDeliveries({ eventId: unpairedOn.event.id });
		expect(unpairedDels.data[0].status).toBe("acked");
		expect(unpairedDels.data[0].responseSummary).toContain("pairGuard");

		// 2) Offline during quietHours -> suppressed, does not set lastNotifiedType
		const tNight = new Date("2026-12-12T16:30:00.000Z"); // 00:30 UTC+8
		await bus.publish(
			{ domain: "network", type: "lan.device.offline", source: "gw", subject: "mac:cc" },
			ADMIN_ACTOR,
			tNight,
		);
		await worker.drainPushDeliveries(tNight);
		expect(sendMock).not.toHaveBeenCalled();

		// 3) Morning online -> skipped by pairGuard because night offline was suppressed
		const tMorning = new Date("2026-12-13T01:00:00.000Z"); // 09:00 UTC+8
		const morningOn = await bus.publish(
			{ domain: "network", type: "lan.device.online", source: "gw", subject: "mac:cc" },
			ADMIN_ACTOR,
			tMorning,
		);
		await worker.drainPushDeliveries(tMorning);
		expect(sendMock).not.toHaveBeenCalled();
		const morningDels = await bus.listDeliveries({ eventId: morningOn.event.id });
		expect(morningDels.data[0].status).toBe("acked");
		expect(morningDels.data[0].responseSummary).toContain("pairGuard");
	});
});
