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
});
