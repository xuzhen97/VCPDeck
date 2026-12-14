import { describe, expect, it } from "vitest";
import {
	PROJECTFORGE_LOCAL_DEFAULT_PORT,
	PROJECTFORGE_LOCAL_ENDPOINT_VERSION,
	PROJECTFORGE_PROTOCOL_VERSION,
	ProjectForgeProtocolError,
	parseProjectForgeCapabilityStatus,
	parseProjectForgeClientRequest,
	parseProjectForgeClientResponse,
	parseProjectForgeInvokeInput,
	parseProjectForgeLocalAuthSetInput,
	parseProjectForgeLocalAuthSyncPayload,
	parseProjectForgeLocalEndpointPointer,
	parseProjectForgeLocalInvokeRequest,
	parseProjectForgeProjectsSync,
	parseWorkspaceUpsertInput,
} from "./projectforge.js";

describe("shared projectforge protocol parsers", () => {
	it("parses valid capability status", () => {
		const parsed = parseProjectForgeCapabilityStatus({
			available: true,
			protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
			serviceSchemaVersion: 5,
			binaryFound: true,
			workspaceCount: 2,
		});
		expect(parsed).toEqual({
			available: true,
			protocolVersion: 1,
			serviceSchemaVersion: 5,
			binaryFound: true,
			workspaceCount: 2,
		});
	});

	it("rejects unknown fields in capability status", () => {
		expect(() =>
			parseProjectForgeCapabilityStatus({
				available: true,
				protocolVersion: 1,
				binaryFound: true,
				workspaceCount: 0,
				extra: 1,
			}),
		).toThrow(ProjectForgeProtocolError);
	});

	it("validates invoke input command allowlist and timeout", () => {
		const parsed = parseProjectForgeInvokeInput({
			command: "EditCode",
			params: { projectId: "p123", path: "src/a.ts", reason: "fix" },
			timeoutMs: 45_000,
		});
		expect(parsed.command).toBe("EditCode");
		expect(parsed.timeoutMs).toBe(45_000);

		expect(() =>
			parseProjectForgeInvokeInput({
				command: "EvilCommand",
				params: {},
			}),
		).toThrow(ProjectForgeProtocolError);

		expect(() =>
			parseProjectForgeInvokeInput({
				command: "Bash",
				params: {},
				timeoutMs: 999_999,
			}),
		).toThrow(ProjectForgeProtocolError);
	});

	it("parses workspace upsert input and rejects NUL bytes", () => {
		expect(
			parseWorkspaceUpsertInput({
				alias: "vcpdeck",
				path: "D:/VCPHub/VCPDeck",
				setActive: true,
			}),
		).toEqual({
			alias: "vcpdeck",
			path: "D:/VCPHub/VCPDeck",
			setActive: true,
		});

		expect(() =>
			parseWorkspaceUpsertInput({
				alias: "bad\0name",
				path: "/tmp",
			}),
		).toThrow(ProjectForgeProtocolError);
	});

	it("parses pf:request and pf:response round-trip", () => {
		const req = parseProjectForgeClientRequest({
			requestId: "req-1",
			protocolVersion: 1,
			command: "Outline",
			actorName: "admin",
			params: { projectId: "p1", path: "src/index.ts" },
			timeoutMs: 30_000,
		});
		expect(req.actorName).toBe("admin");

		const res = parseProjectForgeClientResponse({
			requestId: "req-1",
			ok: true,
			data: { text: "ok" },
			durationMs: 12.5,
		});
		expect(res.ok).toBe(true);
	});

	it("parses pf:projects-sync payload", () => {
		const sync = parseProjectForgeProjectsSync({
			protocolVersion: 1,
			full: true,
			projects: [
				{
					projectId: "p1a2b",
					name: "demo",
					workspaceId: "ws1",
					workspaceAlias: "repo",
					status: "active",
					deletedAt: null,
					todoDone: 2,
					todoTotal: 5,
					hasReport: false,
					latestBatchId: 4,
					latestReason: "init",
					updatedAt: "2026-12-07T07:00:00.000Z",
				},
			],
		});
		expect(sync.projects).toHaveLength(1);
		expect(sync.projects[0]?.status).toBe("active");
	});

	it("parses and validates local auth sync and set inputs", () => {
		const token = "vcp_pf_1234567890abcdef1234567890";
		const sync = parseProjectForgeLocalAuthSyncPayload({
			version: 2,
			token,
			updatedAt: "2026-12-14T09:00:00.000Z",
		});
		expect(sync).toEqual({
			version: 2,
			token,
			updatedAt: "2026-12-14T09:00:00.000Z",
		});

		expect(parseProjectForgeLocalAuthSetInput({ token })).toEqual({ token });
		expect(() =>
			parseProjectForgeLocalAuthSetInput({ token: "too-short" }),
		).toThrow(ProjectForgeProtocolError);
		expect(() =>
			parseProjectForgeLocalAuthSetInput({
				token: "vcp_pf_has whitespace 1234567890",
			}),
		).toThrow(ProjectForgeProtocolError);
		expect(() =>
			parseProjectForgeLocalAuthSyncPayload({
				version: 0,
				token,
				updatedAt: "2026-12-14T09:00:00.000Z",
			}),
		).toThrow(ProjectForgeProtocolError);
	});

	it("parses local endpoint pointer and rejects token leakage or bad host", () => {
		const pointer = parseProjectForgeLocalEndpointPointer({
			version: PROJECTFORGE_LOCAL_ENDPOINT_VERSION,
			pid: 4321,
			clientId: "win-box",
			host: "127.0.0.1",
			port: PROJECTFORGE_LOCAL_DEFAULT_PORT,
			protocolVersion: PROJECTFORGE_PROTOCOL_VERSION,
			updatedAt: "2026-12-14T09:00:00.000Z",
		});
		expect(pointer.port).toBe(28765);
		expect(() =>
			parseProjectForgeLocalEndpointPointer({
				version: 1,
				pid: 1,
				clientId: "c1",
				host: "0.0.0.0",
				port: 28765,
				protocolVersion: 1,
				updatedAt: "2026-12-14T09:00:00.000Z",
			}),
		).toThrow(ProjectForgeProtocolError);
		expect(() =>
			parseProjectForgeLocalEndpointPointer({
				version: 1,
				pid: 1,
				clientId: "c1",
				host: "127.0.0.1",
				port: 28765,
				protocolVersion: 1,
				updatedAt: "2026-12-14T09:00:00.000Z",
				token: "should-not-exist",
			}),
		).toThrow(ProjectForgeProtocolError);
	});

	it("parses local invoke request", () => {
		const req = parseProjectForgeLocalInvokeRequest({
			command: "ListWorkspaces",
		});
		expect(req).toEqual({
			command: "ListWorkspaces",
			params: {},
			actorName: "local-operator",
		});
		expect(() =>
			parseProjectForgeLocalInvokeRequest({
				command: "UnknownCmd",
			}),
		).toThrow(ProjectForgeProtocolError);
	});
});
