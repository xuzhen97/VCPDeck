import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const pf = require("../src/index.js") as typeof import("../src/index.js");

function textOf(res: import("../src/index.js").ProjectForgeToolResult): string {
	return (res.content || [])
		.filter((p) => p.type === "text" && typeof p.text === "string")
		.map((p) => p.text)
		.join("\n");
}

describe("@vcpdeck/projectforge-runtime end-to-end", () => {
	let tempDir: string;
	let workspaceDir: string;
	let dbPath: string;
	let projectId: string;

	beforeAll(() => {
		tempDir = mkdtempSync(join(tmpdir(), "vcpdeck-pf-rt-"));
		workspaceDir = join(tempDir, "repo");
		dbPath = join(tempDir, "projectforge.db");
		mkdirSync(workspaceDir, { recursive: true });
	});

	afterAll(async () => {
		await pf.cleanup();
		rmSync(tempDir, { recursive: true, force: true });
	});

	it("probes bundled win32-x64 indexer binary and runs full lifecycle", async () => {
		const probe = pf.probeBinary();
		expect(probe.binaryFound).toBe(true);

		pf.initialize({
			dbPath,
			config: { BASH_ENABLED: true, AST_INDEX_ENABLED: true },
			workspaceService: {
				list: () => [
					{ id: "ws_1", alias: "demo", path: workspaceDir, enabled: true },
				],
				getActiveWorkspaceId: () => "ws_1",
			},
		});

		const created = await pf.processToolCall({
			command: "CreateProject",
			name: "demo-project",
			workspace: "demo",
			todos: "init\nedit\nverify",
			maid: "Kerr",
		});
		const createdProject = created.details?.project as Record<string, unknown> | undefined;
		projectId = String(createdProject?.id);
		expect(projectId).toMatch(/^p[a-z0-9]+/);
		expect(textOf(created)).toContain("demo-project");

		const createdFile = await pf.processToolCall({
			command: "CreateFile",
			projectId,
			path: "src/math.js",
			content: "export function add(a, b) {\n  return a + b;\n}\n",
			reason: "create initial math module",
			maid: "Kerr",
		});
		expect(textOf(createdFile)).toContain("src/math.js");

		const outline = await pf.processToolCall({
			command: "Outline",
			projectId,
			path: "src/math.js",
		});
		expect(textOf(outline)).toContain("add");

		const found = await pf.processToolCall({
			command: "FindSymbol",
			projectId,
			name: "add",
		});
		expect(textOf(found)).toContain("src/math.js#add");

		const edited = await pf.processToolCall({
			command: "EditCode",
			projectId,
			path: "src/math.js#add",
			reason: "convert arguments to Number",
			content: "export function add(a, b) {\n  return Number(a) + Number(b);\n}",
			maid: "Kerr",
		});
		expect(textOf(edited)).toContain("src/math.js");
		expect(readFileSync(join(workspaceDir, "src/math.js"), "utf8")).toContain("Number(a)");

		const summaryList = await pf.gui.listProjects({ includeDeleted: true });
		expect(summaryList).toHaveLength(1);
		expect(summaryList[0]).toMatchObject({
			id: projectId,
			name: "demo-project",
			status: "active",
			todo_done: 0,
			todo_total: 3,
		});

		const bashRes = await pf.processToolCall({
			command: "Bash",
			projectId,
			script: "echo pf-bash-ok",
		});
		expect(textOf(bashRes)).toContain("pf-bash-ok");

		const rolled = await pf.processToolCall({
			command: "Rollback",
			projectId,
			batch: "last",
			reason: "revert last edit",
			maid: "Kerr",
		});
		expect(textOf(rolled)).toContain("回退");
		expect(readFileSync(join(workspaceDir, "src/math.js"), "utf8")).toContain("return a + b;");
	}, 30_000);
});
