import { describe, expect, it } from "vitest";
import {
	PROJECTFORGE_PROTOCOL_VERSION,
	ProjectForgeProtocolError,
	parseProjectForgeCapabilityStatus,
	parseProjectForgeClientRequest,
	parseProjectForgeClientResponse,
	parseProjectForgeInvokeInput,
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
});
