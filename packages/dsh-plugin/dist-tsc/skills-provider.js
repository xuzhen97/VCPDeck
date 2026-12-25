import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECTFORGE_DEVELOPMENT_PROMPT } from "@vcpdeck/shared/projectforge-local";
import { getOptionalService } from "./types.js";
const PROVIDER_NAME = "vcpdeck-dsh-studio";
const SKILL_RANK = 610;
function parseFrontmatter(raw) {
    const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
    if (!match)
        return { body: raw.trim() };
    const fields = {};
    for (const line of match[1].split(/\r?\n/u)) {
        const sep = line.indexOf(":");
        if (sep < 1)
            continue;
        const k = line.slice(0, sep).trim();
        const v = line.slice(sep + 1).trim();
        if (k && v)
            fields[k] = v;
    }
    return {
        name: fields.name,
        description: fields.description,
        body: raw.slice(match[0].length).trim(),
    };
}
/**
 * 向 DSH 注册内置 4 项技能：
 * - `vcpdeck`（含随包 `vcpdeck.cjs` 绝对路径说明，替代旧版 `vcpdeck-skill`）
 * - `horon-memory`（Horon 活概念读写规范）
 * - `horon-reflex`（Horon 膝跳反射电路规范）
 * - `projectforge-local`（本机 ProjectForge 开发指南）
 */
export function registerDshStudioSkills(ctx, options) {
    const skills = getOptionalService(ctx, "skills");
    if (!skills || typeof skills.registerProvider !== "function") {
        return () => { };
    }
    const here = dirname(fileURLToPath(import.meta.url));
    const skillsRoot = options?.skillsRoot ?? join(here, "skills");
    const vcpdeckCliPath = options?.vcpdeckCliPath ?? join(skillsRoot, "vcpdeck", "vcpdeck.cjs");
    const buildDescriptors = () => {
        const out = [];
        const vcpdeckSkill = join(skillsRoot, "vcpdeck", "SKILL.md");
        if (existsSync(vcpdeckSkill)) {
            out.push({
                name: "vcpdeck",
                description: "VCPDeck 远程机器、Job、文件/Storage、Terminal、FRP、A2A Task 与 MCP 协作 CLI 指南",
                filePath: vcpdeckSkill,
                resourceDir: join(skillsRoot, "vcpdeck"),
            });
        }
        const horonMem = join(skillsRoot, "horon-memory", "SKILL.md");
        if (existsSync(horonMem)) {
            out.push({
                name: "horon-memory",
                description: "通过 VCPDeck Studio 内嵌 horon_cli / horon 工具读写 Horon 活概念、记录事实变动与自省规范",
                filePath: horonMem,
                resourceDir: join(skillsRoot, "horon-memory"),
            });
        }
        const horonReflex = join(skillsRoot, "horon-reflex", "SKILL.md");
        if (existsSync(horonReflex)) {
            out.push({
                name: "horon-reflex",
                description: "在 VCPDeck Studio 中搭建 Horon 膝跳反射电路（sensor/logic/guard/抑制与门禁排障）指南",
                filePath: horonReflex,
                resourceDir: join(skillsRoot, "horon-reflex"),
            });
        }
        out.push({
            name: "projectforge-local",
            description: "本机直连 ProjectForge（V 工程）施工指南：pf_* 定位、整文件高效读取、原子编辑、试跑与验收",
            inlineContent: PROJECTFORGE_DEVELOPMENT_PROMPT,
        });
        return out;
    };
    const provider = {
        name: PROVIDER_NAME,
        async list(opts) {
            const list = buildDescriptors();
            const candidates = [];
            for (const item of list) {
                let desc = item.description;
                if (item.filePath) {
                    try {
                        const raw = await readFile(item.filePath, {
                            encoding: "utf8",
                            signal: opts?.signal,
                        });
                        const parsed = parseFrontmatter(raw);
                        if (parsed.description)
                            desc = parsed.description;
                    }
                    catch {
                        /* fallback to default description */
                    }
                }
                candidates.push({
                    name: item.name,
                    description: desc,
                    invocation: { modelInvocable: true, userInvocable: true },
                    source: "bundled",
                    provider: PROVIDER_NAME,
                    ...(item.resourceDir
                        ? { resourceBase: { kind: "directory", path: item.resourceDir } }
                        : {}),
                    path: item.filePath ?? `inline://${item.name}`,
                    rank: SKILL_RANK,
                    locator: item.name,
                });
            }
            return candidates;
        },
        async get(candidate, opts) {
            const key = candidate?.locator ?? candidate?.name ?? "";
            const item = buildDescriptors().find((d) => d.name === key);
            if (!item) {
                throw new Error(`vcpdeck-dsh-studio: 未知技能 ${key}`);
            }
            let body = item.inlineContent ?? "";
            let desc = item.description;
            if (item.filePath) {
                const raw = await readFile(item.filePath, {
                    encoding: "utf8",
                    signal: opts?.signal,
                });
                const parsed = parseFrontmatter(raw);
                body = parsed.body;
                if (parsed.description)
                    desc = parsed.description;
                if (item.name === "vcpdeck" && existsSync(vcpdeckCliPath)) {
                    body = `${body}\n\n## 已安装的 VCPDeck CLI\n\n\`\`\`json\n${JSON.stringify({ vcpdeckCli: { node: "node", cli: vcpdeckCliPath } }, null, 2)}\n\`\`\`\n`;
                }
            }
            return {
                name: item.name,
                description: desc,
                invocation: { modelInvocable: true, userInvocable: true },
                source: "bundled",
                provider: PROVIDER_NAME,
                ...(item.resourceDir
                    ? { resourceBase: { kind: "directory", path: item.resourceDir } }
                    : {}),
                path: item.filePath ?? `inline://${item.name}`,
                content: body,
            };
        },
    };
    const dispose = skills.registerProvider(() => provider);
    return typeof dispose === "function" ? dispose : () => { };
}
