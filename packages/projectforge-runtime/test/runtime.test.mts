import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

	it("supports workspace-scoped read-only commands without creating implicit projects and enhanced query primitives", async () => {
		// 准备多文件依赖结构（不创建新工程，验证零写库）
		mkdirSync(join(workspaceDir, "modules"), { recursive: true });
		writeFileSync(
			join(workspaceDir, "modules", "helper.js"),
			[
				"export class Helper {",
				"  compute(x) { return x * 2; }",
				"  format(x) { return String(x); }",
				"}",
				"export function helperFn(v) { return v + 1; }",
			].join("\n"),
			"utf8",
		);
		writeFileSync(
			join(workspaceDir, "modules", "consumer.js"),
			[
				'import { helperFn } from "./helper.js";',
				"export function run() {",
				"  return helperFn(1) + helperFn(2) + helperFn(3);",
				"}",
			].join("\n"),
			"utf8",
		);
		writeFileSync(
			join(workspaceDir, "index.js"),
			'import { run } from "./modules/consumer.js";\nconsole.log(run());\n',
			"utf8",
		);

		const beforeProjects = await pf.gui.listProjects({ includeDeleted: true });

		// 1. 省略 projectId，仅靠激活工作区运行只读工具
		const roRead = await pf.processToolCall({
			command: "ReadCode",
			path: "modules/helper.js:1-4",
		});
		expect(textOf(roRead)).toContain("工作区只读");
		expect(textOf(roRead)).toContain("class Helper");

		const roOutline = await pf.processToolCall({
			command: "Outline",
			path: "modules/helper.js",
			depth: 1,
		});
		expect(textOf(roOutline)).toContain("depth=1 顶层视图");

		const roFind = await pf.processToolCall({
			command: "FindSymbol",
			name: "helperFn",
		});
		expect(textOf(roFind)).toContain("modules/helper.js#helperFn");

		const roRefs = await pf.processToolCall({
			command: "References",
			name: "helperFn",
			limit: 1,
		});
		expect(roRefs.details?.truncated).toBe(true);
		expect(Number(roRefs.details?.omitted)).toBeGreaterThanOrEqual(1);
		expect(textOf(roRefs)).toContain("omitted");

		// 2. pf_query 省略 projectId：验证 q.help / q.files(groupByDir) / q.search(withMeta) / q.graph(glob + toJSON)
		const roQuery = await pf.processToolCall({
			command: "Query",
			code: `
				const help = q.help();
				const dirs = await q.files("*", { groupByDir: true });
				const searchRes = await q.search("helperFn", { glob: "modules/**", withMeta: true });
				const g = await q.graph("*.js");
				const rdeps = g.rdepsOf("modules/helper.js");
				const serialized = JSON.parse(JSON.stringify(g));
				return {
					hasHelp: Boolean(help?.primitives?.graph),
					dirs,
					searchCount: searchRes.hits.length,
					searchPartial: searchRes.partial,
					scannedFiles: searchRes.scannedFiles,
					rdepsPaths: rdeps.map((e) => e.path),
					graphSummaryFiles: serialized.summary?.filesCount,
					graphEdgesCount: g.edges().length,
				};
			`,
		});
		const qVal = roQuery.details?.value as Record<string, unknown>;
		expect(qVal.hasHelp).toBe(true);
		expect(Array.isArray(qVal.dirs)).toBe(true);
		expect(qVal.searchCount).toBeGreaterThanOrEqual(2);
		expect(qVal.searchPartial).toBe(false);
		expect(qVal.rdepsPaths).toContain("modules/consumer.js");
		expect(Number(qVal.graphSummaryFiles)).toBeGreaterThanOrEqual(3);
		expect(Number(qVal.graphEdgesCount)).toBeGreaterThanOrEqual(2);

		// 3. 无 projectId 调 q.history 应明确报错提示传 projectId
		await expect(
			pf.processToolCall({
				command: "Query",
				code: "return await q.history({ limit: 5 });",
			}),
		).rejects.toThrow(/projectId/);

		// 4. 确认全程未创建任何隐式工程
		const afterProjects = await pf.gui.listProjects({ includeDeleted: true });
		expect(afterProjects).toHaveLength(beforeProjects.length);
	}, 30_000);
});
