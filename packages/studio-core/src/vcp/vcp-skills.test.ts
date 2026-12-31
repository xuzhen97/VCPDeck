import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VcpSkillDetail, VcpSkillSummary } from "@vcpdeck/shared";
import {
	matchAndExpandVcpSkills,
	scoreVcpSkillsLocally,
	syncVcpSkillsToLocalDir,
} from "./vcp-skills.js";

const SAMPLE_SKILLS: VcpSkillSummary[] = [
	{
		name: "shader-dev",
		description: "WebGL2 GLSL shader crafting and ray marching guide",
		triggers: ["shader", "glsl", "着色器"],
		category: "graphics",
		threshold: 0.35,
		hasScripts: false,
		files: ["SKILL.md", "references/raymarch.md"],
	},
	{
		name: "nb3-sprite-game",
		description: "Sprite sheet generation and atlas packing pipeline",
		triggers: ["sprite", "精灵表", "atlas"],
		category: "media",
		threshold: 0.4,
		hasScripts: true,
		files: ["SKILL.md", "scripts/generate.mjs", "references/packing.md"],
	},
];

const SAMPLE_DETAILS: Record<string, VcpSkillDetail> = {
	"shader-dev": {
		...SAMPLE_SKILLS[0],
		skillMd: "---\nname: shader-dev\ndescription: GLSL guide\n---\n# Shader Dev\nUse SDF ray marching.",
		body: "# Shader Dev\nUse SDF ray marching.",
	},
	"nb3-sprite-game": {
		...SAMPLE_SKILLS[1],
		skillMd: "---\nname: nb3-sprite-game\ndescription: Sprite guide\n---\n# Sprite Game\n" + "X".repeat(6000),
		body: "# Sprite Game\n" + "X".repeat(6000),
	},
};

function makeMockClient() {
	return {
		vcpBridge: {
			listSkills: vi.fn(async () => ({
				version: "1.0",
				etag: 'W/"etag-1"',
				generatedAt: "2026-12-31T00:00:00.000Z",
				cached: false,
				skills: SAMPLE_SKILLS,
			})),
			getSkill: vi.fn(async (name: string) => {
				const detail = SAMPLE_DETAILS[name];
				if (!detail) throw new Error("not found");
				return detail;
			}),
			readSkillFile: vi.fn(async (name: string, path: string) => ({
				name,
				path,
				size: 12,
				content: `content of ${path}`,
			})),
		},
	} as never;
}

const tempDirs: string[] = [];
function makeTmpDir(): string {
	const d = mkdtempSync(join(tmpdir(), "studio-vcp-skills-"));
	tempDirs.push(d);
	return d;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const d = tempDirs.pop()!;
		rmSync(d, { recursive: true, force: true });
	}
});

describe("vcp-skills", () => {
	it("scores explicit mentions and triggers accurately while respecting skipNames", () => {
		const res1 = scoreVcpSkillsLocally("帮我写一个 glsl 水面着色器", SAMPLE_SKILLS);
		expect(res1[0]?.skill.name).toBe("shader-dev");
		expect(res1[0]?.strongTriggerHits).toBe(2);

		// 滑窗跳过非显式点名技能
		const skipped = scoreVcpSkillsLocally("帮我写一个 glsl 水面着色器", SAMPLE_SKILLS, {
			skipNames: new Set(["shader-dev"]),
		});
		expect(skipped).toHaveLength(0);

		// 显式点名应豁免滑窗跳过
		const explicit = scoreVcpSkillsLocally("请用 shader-dev 写个水面效果", SAMPLE_SKILLS, {
			skipNames: new Set(["shader-dev"]),
		});
		expect(explicit[0]?.skill.name).toBe("shader-dev");
		expect(explicit[0]?.explicitMention).toBe(true);
	});

	it("expands matched skills with budget truncation and script routing hints", async () => {
		const dataDir = makeTmpDir();
		const client = makeMockClient();

		// 闲聊/短输入零延迟跳过
		const trivial = await matchAndExpandVcpSkills({
			prompt: "好的",
			client,
			server: "https://deck.example.com",
			dataDir,
		});
		expect(trivial.text).toBe("");

		// 强触发命中超长技能时按预算截断并附脚本路由提示
		const expanded = await matchAndExpandVcpSkills({
			prompt: "用 nb3-sprite-game 帮我做一套角色精灵表",
			client,
			server: "https://deck.example.com",
			dataDir,
			maxChars: 1200,
		});
		expect(expanded.expandedNames).toEqual(["nb3-sprite-game"]);
		expect(expanded.text).toContain("[vcp-skill-auto-expanded]");
		expect(expanded.text).toContain("vcp__*");
		expect(expanded.text).toContain("正文已按上下文预算截断");
		expect(expanded.text.length).toBeLessThan(1600);
	});

	it("uses JEV rerank for single-trigger fuzzy matches and degrades gracefully on error", async () => {
		const dataDir = makeTmpDir();
		const client = makeMockClient();
		const jevFetch = vi.fn(async () =>
			new Response(
				JSON.stringify({
					answers: {
						"shader-dev": { probabilities: { yes: 0.91, no: 0.09 } },
					},
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			),
		) as unknown as typeof fetch;

		const res = await matchAndExpandVcpSkills({
			prompt: "帮我优化这个 shader 片段代码的性能",
			client,
			server: "https://deck.example.com",
			dataDir,
			jevConfig: { baseUrl: "https://jev.example.com", apiKey: "k", model: "m", source: "env" },
			jevFetch,
		});
		expect(res.usedJev).toBe(true);
		expect(res.expandedNames).toEqual(["shader-dev"]);
		expect(res.text).toContain("Use SDF ray marching.");
	});

	it("syncs skills incrementally to local dir without touching non-managed user skills", async () => {
		const targetDir = makeTmpDir();
		// 预先放一个用户自定义技能与一个旧托管技能
		mkdirSync(join(targetDir, "my-custom-skill"), { recursive: true });
		writeFileSync(join(targetDir, "my-custom-skill", "SKILL.md"), "custom", "utf8");
		mkdirSync(join(targetDir, "vcp-stale-skill"), { recursive: true });
		writeFileSync(join(targetDir, "vcp-stale-skill", "SKILL.md"), "stale", "utf8");
		writeFileSync(
			join(targetDir, ".vcpdeck-managed.json"),
			JSON.stringify({ version: 1, updatedAt: "", managedDirs: ["vcp-stale-skill"] }),
			"utf8",
		);

		const client = makeMockClient();
		const syncRes = await syncVcpSkillsToLocalDir({ client, targetDir });

		expect(syncRes.syncedCount).toBe(2);
		expect(syncRes.removedCount).toBe(1);
		expect(existsSync(join(targetDir, "vcp-stale-skill"))).toBe(false);
		expect(existsSync(join(targetDir, "my-custom-skill", "SKILL.md"))).toBe(true);
		expect(
			readFileSync(join(targetDir, "vcp-shader-dev", "references", "raymarch.md"), "utf8"),
		).toBe("content of references/raymarch.md");
	});
});
