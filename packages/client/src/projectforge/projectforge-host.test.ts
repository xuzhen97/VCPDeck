import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectForgeHost } from "./projectforge-host.js";

describe("Client ProjectForgeHost", () => {
	let tempRoot: string;
	let workspaceDir: string;
	let host: ProjectForgeHost;

	beforeEach(() => {
		tempRoot = mkdtempSync(join(tmpdir(), "vcpdeck-client-pf-"));
		workspaceDir = join(tempRoot, "repo");
		mkdirSync(workspaceDir, { recursive: true });
		host = new ProjectForgeHost({
			dbPath: join(tempRoot, "projectforge.db"),
			workspacesFile: join(tempRoot, "workspaces.json"),
		});
	});

	afterEach(async () => {
		await host.dispose();
		rmSync(tempRoot, { recursive: true, force: true });
	});

	it("reports unavailable cleanly when indexer binary is missing", () => {
		const missing = new ProjectForgeHost({
			dbPath: join(tempRoot, "missing.db"),
			binaryPath: join(tempRoot, "does-not-exist.exe"),
			workspacesFile: join(tempRoot, "ws-missing.json"),
		});
		expect(missing.probe()).toEqual({
			available: false,
			protocolVersion: 1,
			binaryFound: false,
			workspaceCount: 0,
			code: "BINARY_NOT_FOUND",
		});
	});

	it("degrades cleanly without crashing when runtime module is unavailable", async () => {
		const degraded = new ProjectForgeHost({
			dbPath: join(tempRoot, "degraded.db"),
			workspacesFile: join(tempRoot, "ws-degraded.json"),
			runtime: null,
		});
		expect(degraded.probe()).toEqual({
			available: false,
			protocolVersion: 1,
			binaryFound: false,
			workspaceCount: 0,
			code: "BINARY_NOT_FOUND",
		});
		expect(await degraded.collectFullSync()).toBeNull();
		await expect(
			degraded.invoke("ListProjects", {}, "admin"),
		).rejects.toMatchObject({ code: "PF_BINARY_NOT_FOUND" });
		await degraded.dispose();
	});
	it("persists workspaces managed via commands and forces actorName as maid", async () => {
		expect(host.probe().available).toBe(true);

		const upserted = await host.invoke(
			"UpsertWorkspace",
			{ alias: "demo", path: workspaceDir, setActive: true },
			"admin",
		);
		expect((upserted.data as { workspace: { alias: string } }).workspace.alias).toBe(
			"demo",
		);

		// 新实例加载同一 workspaces.json 自动恢复
		const reloaded = new ProjectForgeHost({
			dbPath: join(tempRoot, "projectforge.db"),
			workspacesFile: join(tempRoot, "workspaces.json"),
		});
		expect(reloaded.workspaces.list()).toHaveLength(1);
		expect(reloaded.workspaces.list()[0]?.alias).toBe("demo");

		// 即使传入伪造 maid，也应被 actorName="alice" 覆盖
		const created = await host.invoke(
			"CreateProject",
			{ name: "actor-check", workspace: "demo", maid: "forged" },
			"alice",
		);
		const project = (created.data as { details?: { project?: Record<string, unknown> } })
			.details?.project;
		expect(project?.created_by).toBe("alice");
		expect(created.syncPayload?.full).toBe(false);
		expect(created.syncPayload?.projects[0]?.name).toBe("actor-check");
	}, 30_000);
});
