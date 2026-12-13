import type { VcpDeckClient } from "@vcpdeck/sdk";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { AuthProvider } from "@/auth-context";
import { EventBusPage } from "./event-bus-page";

describe("EventBusPage", () => {
	it("renders event stream, toggles subscriptions, and replays dead deliveries", async () => {
		const user = userEvent.setup();
		const updateSubscription = vi.fn(async () => ({
			id: "sub-1",
			name: "ops-q",
			enabled: false,
			domain: "system",
			topicPatterns: ["client.*"],
			condition: {},
			cooldownSec: 60,
			consecutiveHits: 1,
			orderedBySubject: true,
			targetType: "pull_queue",
			targetConfig: { leaseSec: 60 },
			maxAttempts: 5,
			createdAt: "2026-12-10T10:00:00.000Z",
			updatedAt: "2026-12-10T10:00:00.000Z",
		}));
		const replay = vi.fn(async () => ({
			id: "del-dead",
			eventId: "01EV1",
			subscriptionId: "sub-1",
			targetType: "webhook",
			status: "pending",
			attempts: 0,
			nextRetryAt: null,
			leaseOwner: null,
			leaseExpiresAt: null,
			taskId: null,
			responseSummary: null,
			lastError: null,
			ackedAt: null,
			createdAt: "2026-12-10T10:00:00.000Z",
			updatedAt: "2026-12-10T10:00:00.000Z",
		}));

		const sdk = {
			auth: {
				me: vi.fn(async () => ({
					id: "id-admin",
					username: "admin",
					displayName: "Admin",
					isAdmin: true,
					disabledAt: null,
					createdAt: "2026-12-10T00:00:00.000Z",
				})),
			},
			eventBus: {
				listEvents: vi.fn(async () => ({
					data: [
						{
							id: "01EV1",
							domain: "system",
							type: "client.offline",
							source: "vcpdeck:client-gateway",
							severity: "warn",
							subject: "client:wujie14",
							dedupeKey: null,
							idempotencyKey: null,
							correlationId: "01EV1",
							causationId: null,
							hopCount: 0,
							payload: { clientId: "wujie14" },
							actorId: null,
							occurredAt: "2026-12-10T10:00:00.000Z",
							createdAt: "2026-12-10T10:00:00.000Z",
						},
					],
					total: 1,
					page: 1,
					pageSize: 50,
					totalPages: 1,
				})),
				listSubscriptions: vi.fn(async () => [
					{
						id: "sub-1",
						name: "ops-q",
						enabled: true,
						domain: "system",
						topicPatterns: ["client.*"],
						condition: {},
						cooldownSec: 60,
						consecutiveHits: 1,
						orderedBySubject: true,
						targetType: "pull_queue",
						targetConfig: { leaseSec: 60 },
						maxAttempts: 5,
						createdAt: "2026-12-10T10:00:00.000Z",
						updatedAt: "2026-12-10T10:00:00.000Z",
					},
				]),
				listDeliveries: vi.fn(async () => ({
					data: [
						{
							id: "del-dead",
							eventId: "01EV1",
							subscriptionId: "sub-1",
							subscriptionName: "wh-alert",
							targetType: "webhook",
							status: "dead",
							attempts: 5,
							nextRetryAt: null,
							leaseOwner: null,
							leaseExpiresAt: null,
							taskId: null,
							responseSummary: null,
							lastError: "HTTP 500",
							ackedAt: null,
							createdAt: "2026-12-10T10:00:00.000Z",
							updatedAt: "2026-12-10T10:00:00.000Z",
						},
					],
					total: 1,
					page: 1,
					pageSize: 50,
					totalPages: 1,
				})),
				publish: vi.fn(),
				createSubscription: vi.fn(),
				updateSubscription,
				deleteSubscription: vi.fn(),
				replay,
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter>
				<SdkProvider client={sdk}>
					<AuthProvider>
						<EventBusPage />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("client.offline")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: /订阅规则/ }));
		expect(await screen.findByText("ops-q")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "停用" }));
		expect(updateSubscription).toHaveBeenCalledWith("sub-1", { enabled: false });

		await user.click(screen.getByRole("button", { name: "投递与死信" }));
		expect(await screen.findByText("HTTP 500")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "重放" }));
		expect(replay).toHaveBeenCalledWith("del-dead");
	});

	it("paginates events and updates probe scope / prunes noisy events", async () => {
		const user = userEvent.setup();
		const listEvents = vi.fn(async (opts?: { page?: number; pageSize?: number }) => ({
			data: [
				{
					id: `01EV-${opts?.page ?? 1}`,
					domain: "system",
					type: "client.mem.high",
					source: "vcpdeck:heartbeat",
					severity: "warn" as const,
					subject: "client:c-noisy",
					dedupeKey: null,
					idempotencyKey: null,
					correlationId: "01EV1",
					causationId: null,
					hopCount: 0,
					payload: { memPercent: 92 },
					actorId: null,
					occurredAt: "2026-12-11T02:00:00.000Z",
					createdAt: "2026-12-11T02:00:00.000Z",
				},
			],
			total: 45,
			page: opts?.page ?? 1,
			pageSize: opts?.pageSize ?? 20,
			totalPages: 3,
		}));
		const updateProbeConfig = vi.fn(async (input: Record<string, unknown>) => ({
			enabled: true,
			clientLifecycleEnabled: true,
			cpuHighEnabled: true,
			memHighEnabled: true,
			cpuThreshold: 85,
			cpuCriticalThreshold: 95,
			memThreshold: 90,
			memCriticalThreshold: 95,
			diskHighEnabled: true,
			diskThreshold: 85,
			diskCriticalThreshold: 95,
			diskMinTotalMB: 2048,
			diskIgnoreMounts: ["/boot", "/boot/efi"],
			diskRearmCooldownSec: 3600,
			hysteresisPercent: 3,
			rearmCooldownSec: 300,
			emitRecovered: true,
			clientScope: "blacklist" as const,
			clientIds: ["c-noisy"],
			systemRetentionDays: 7,
			defaultRetentionDays: 30,
			updatedAt: "2026-12-11T02:05:00.000Z",
			...input,
		}));
		const pruneEvents = vi.fn(async () => ({ deletedCount: 45 }));
		const upsertCatalogAnnotation = vi.fn(async () => ({
			targetType: "source" as const,
			targetKey: "istoreos:lan-monitor",
			description: "路由器探针",
			updatedAt: "2026-12-11T08:00:00.000Z",
		}));

		const sdk = {
			auth: {
				me: vi.fn(async () => ({
					id: "id-admin",
					username: "admin",
					displayName: "Admin",
					isAdmin: true,
					disabledAt: null,
					createdAt: "2026-12-10T00:00:00.000Z",
				})),
			},
			clients: {
				list: vi.fn(async () => [
					{
						clientId: "c-noisy",
						name: "gs-beijing",
						hostname: "MACHENIKE-PC",
						os: "win32",
						online: true,
						capabilities: [],
						lastHeartbeatAt: "2026-12-11T02:00:00.000Z",
					},
				]),
			},
			eventBus: {
				listEvents,
				listSubscriptions: vi.fn(async () => []),
				listDeliveries: vi.fn(async () => ({
					data: [],
					total: 0,
					page: 1,
					pageSize: 20,
					totalPages: 1,
				})),
				getProbeConfig: vi.fn(async () => ({
					enabled: true,
					clientLifecycleEnabled: true,
					cpuHighEnabled: true,
					memHighEnabled: true,
					cpuThreshold: 85,
					cpuCriticalThreshold: 95,
					memThreshold: 90,
					memCriticalThreshold: 95,
					diskHighEnabled: true,
					diskThreshold: 85,
					diskCriticalThreshold: 95,
					diskMinTotalMB: 2048,
					diskIgnoreMounts: ["/boot", "/boot/efi"],
					diskRearmCooldownSec: 3600,
					hysteresisPercent: 3,
					rearmCooldownSec: 300,
					emitRecovered: true,
					clientScope: "all" as const,
					clientIds: [],
					systemRetentionDays: 7,
					defaultRetentionDays: 30,
					updatedAt: "2026-12-11T02:00:00.000Z",
				})),
				updateProbeConfig,
				pruneEvents,
				getCatalog: vi.fn(async () => ({
					generatedAt: "2026-12-11T08:00:00.000Z",
					domains: [
						{
							domain: "home",
							eventCount: 5,
							subscriptionCount: 0,
							enabledSubscriptionCount: 0,
							typeCount: 1,
							sourceCount: 1,
							types: ["lan.device.online"],
							sources: ["istoreos:lan-monitor"],
							lastEventAt: "2026-12-11T07:50:00.000Z",
							description: null,
						},
					],
					sources: [
						{
							source: "istoreos:lan-monitor",
							eventCount: 5,
							recent24hCount: 5,
							domains: ["home"],
							types: ["lan.device.online"],
							lastEventAt: "2026-12-11T07:50:00.000Z",
							description: null,
							builtin: false,
							registered: false,
						},
					],
					types: [
						{
							domain: "home",
							type: "lan.device.online",
							eventCount: 5,
							lastSeverity: "info" as const,
							sampleSubject: "mac:aa:bb",
							sources: ["istoreos:lan-monitor"],
							lastEventAt: "2026-12-11T07:50:00.000Z",
							description: null,
						},
					],
				})),
				upsertCatalogAnnotation,
				publish: vi.fn(),
				createSubscription: vi.fn(),
				updateSubscription: vi.fn(),
				deleteSubscription: vi.fn(),
				replay: vi.fn(),
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter>
				<SdkProvider client={sdk}>
					<AuthProvider>
						<EventBusPage />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		expect(await screen.findByText("client.mem.high")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: /下一页/ }));
		expect(listEvents).toHaveBeenLastCalledWith(
			expect.objectContaining({ page: 2, pageSize: 20 }),
			expect.anything(),
		);

		await user.click(screen.getByRole("button", { name: "监控配置" }));
		const scopeSelect = await screen.findByLabelText("监控机器范围策略");
		await user.selectOptions(scopeSelect, "blacklist");
		const checkbox = await screen.findByRole("checkbox", { name: /gs-beijing/ });
		await user.click(checkbox);
		await user.click(screen.getByRole("button", { name: "保存监控配置" }));
		expect(updateProbeConfig).toHaveBeenCalledWith(
			expect.objectContaining({
				clientScope: "blacklist",
				clientIds: ["c-noisy"],
				diskHighEnabled: true,
				diskThreshold: 85,
			}),
		);

		await user.click(screen.getByRole("button", { name: "清理匹配事件" }));
		expect(pruneEvents).toHaveBeenCalledWith({
			domain: "system",
			type: "client.mem.high",
			beforeDays: 0,
		});

		await user.click(screen.getByRole("button", { name: /目录与生产端/ }));
		expect(await screen.findByText("istoreos:lan-monitor")).toBeInTheDocument();
		const noteButtons = screen.getAllByRole("button", { name: "备注" });
		await user.click(noteButtons[1]);
		const noteInput = await screen.findByLabelText("目录备注内容");
		await user.type(noteInput, "路由器探针");
		await user.click(screen.getByRole("button", { name: "保存备注" }));
		expect(upsertCatalogAnnotation).toHaveBeenCalledWith({
			targetType: "source",
			targetKey: "istoreos:lan-monitor",
			description: "路由器探针",
		});

		await user.click(screen.getByRole("button", { name: "登记生产端" }));
		await user.type(
			await screen.findByLabelText("生产端标识（source）"),
			"planned:backup-job",
		);
		await user.type(
			screen.getByLabelText("用途备注（可选）"),
			"每日备份脚本",
		);
		await user.click(screen.getByRole("button", { name: "确认登记" }));
		expect(upsertCatalogAnnotation).toHaveBeenLastCalledWith({
			targetType: "source",
			targetKey: "planned:backup-job",
			description: "每日备份脚本",
			keepEmpty: true,
		});
	});

	it("supports notification target preset, dry-run preview, and subscription creation", async () => {
		const user = userEvent.setup();
		const createSubscription = vi.fn(async (input: Record<string, unknown>) => ({
			id: "sub-notif-1",
			enabled: true,
			maxAttempts: 5,
			createdAt: "2026-12-12T10:00:00.000Z",
			updatedAt: "2026-12-12T10:00:00.000Z",
			...input,
		}));
		const previewSubscription = vi.fn(async () => ({
			event: {
				id: "01EV-NET",
				domain: "network",
				type: "lan.device.online",
				source: "preview-sample",
				severity: "info",
				subject: "aa:bb:cc:dd:ee:01",
				dedupeKey: null,
				idempotencyKey: null,
				correlationId: "01EV-NET",
				causationId: null,
				hopCount: 0,
				payload: { mac: "AA:BB:CC:DD:EE:01", ip: "192.168.1.23" },
				actorId: null,
				occurredAt: "2026-12-12T10:00:00.000Z",
				createdAt: "2026-12-12T10:00:00.000Z",
			},
			domainMatched: true,
			topicMatched: true,
			conditionMatched: true,
			matched: true,
			renderedNotification: {
				channel: "ntfy-home",
				level: "info",
				title: "🏠 张三回来了",
				body: "IP：192.168.1.23",
				tags: ["house", "lan"],
				markdown: true,
				skipped: false,
			},
		}));

		const sdk = {
			auth: {
				me: vi.fn(async () => ({
					id: "id-admin",
					username: "admin",
					displayName: "Admin",
					isAdmin: true,
					disabledAt: null,
					createdAt: "2026-12-10T00:00:00.000Z",
				})),
			},
			notifications: {
				listChannels: vi.fn(async () => ({
					items: [
						{
							id: "ch-1",
							slug: "ntfy-home",
							name: "Home ntfy",
							driver: "ntfy",
							enabled: true,
							isDefault: true,
						},
					],
					total: 1,
					page: 1,
					pageSize: 100,
				})),
			},
			eventBus: {
				listEvents: vi.fn(async () => ({
					data: [],
					total: 0,
					page: 1,
					pageSize: 20,
					totalPages: 1,
				})),
				listSubscriptions: vi.fn(async () => []),
				listDeliveries: vi.fn(async () => ({
					data: [],
					total: 0,
					page: 1,
					pageSize: 20,
					totalPages: 1,
				})),
				publish: vi.fn(),
				createSubscription,
				updateSubscription: vi.fn(),
				deleteSubscription: vi.fn(),
				replay: vi.fn(),
				previewSubscription,
			},
		} as unknown as VcpDeckClient;

		render(
			<MemoryRouter>
				<SdkProvider client={sdk}>
					<AuthProvider>
						<EventBusPage />
					</AuthProvider>
				</SdkProvider>
			</MemoryRouter>,
		);

		await user.click(await screen.findByRole("button", { name: /订阅规则/ }));
		await user.click(screen.getByRole("button", { name: "新建订阅" }));
		await user.click(
			screen.getByRole("button", { name: "局域网设备上下线（MAC->人名）" }),
		);

		expect(screen.getByLabelText("目标类型")).toHaveValue("notification");
		expect(screen.getByLabelText("规则名称")).toHaveValue("lan-device-presence");
		expect(screen.getByLabelText("业务区（domain）")).toHaveValue("network");

		await user.click(screen.getByRole("button", { name: "试运行预览" }));
		expect(previewSubscription).toHaveBeenCalledWith(
			expect.objectContaining({
				domain: "network",
				targetType: "notification",
				condition: {
					"payload.mac": {
						inIgnoreCase: ["aa:bb:cc:dd:ee:01", "aa:bb:cc:dd:ee:02"],
					},
				},
			}),
		);
		expect(await screen.findByText("规则命中")).toBeInTheDocument();
		expect(screen.getByText("🏠 张三回来了")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "创建规则" }));
		expect(createSubscription).toHaveBeenCalledWith(
			expect.objectContaining({
				name: "lan-device-presence",
				domain: "network",
				cooldownSec: 300,
				cooldownScope: "subject",
				targetType: "notification",
                targetConfig: expect.objectContaining({
                    maps: expect.objectContaining({
                        person: expect.objectContaining({ "aa:bb:cc:dd:ee:01": "张三" }),
                    }),
                }),
			}),
		);
	});
});
