import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import { generateSkillFiles } from "../generators/skills.js";
import { resolve } from "../resolver.js";
import { getAllServices } from "../services/registry.js";
import { SKILL_BODIES } from "./catalog.generated.js";
import { getAllManifestSkills } from "./skill-manifest.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

describe("skill catalog", () => {
	it("is in sync with skills/ (run `pnpm skills:sync` after editing a skill)", () => {
		const rootManifest = readFileSync(join(repoRoot, "skills/manifest.json"), "utf8");
		expect(readFileSync(join(__dirname, "manifest.json"), "utf8")).toBe(rootManifest);
		for (const skill of getAllManifestSkills()) {
			const onDisk = readFileSync(join(repoRoot, "skills", skill.path), "utf8");
			expect(SKILL_BODIES[skill.id], skill.id).toBe(onDisk);
		}
	});

	it("every entry has a SKILL.md and only references real services", () => {
		const serviceIds = new Set(getAllServices().map((s) => s.id));
		for (const skill of getAllManifestSkills()) {
			expect(existsSync(join(repoRoot, "skills", skill.path)), skill.path).toBe(true);
			for (const id of skill.services)
				expect(serviceIds.has(id), `${skill.id} -> ${id}`).toBe(true);
		}
	});

	it("has unique ids and frontmatter names matching ids", () => {
		const ids = getAllManifestSkills().map((s) => s.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const id of ids) expect(SKILL_BODIES[id], id).toMatch(new RegExp(`^---\\nname: ${id}\\n`));
	});
});

describe("catalog skills in generated stacks", () => {
	const base = {
		skillPacks: [],
		proxy: "none" as const,
		gpu: false,
		platform: "linux/amd64" as const,
		deployment: "local" as const,
		generateSecrets: true,
		openclawVersion: "latest",
	};

	it("installs catalog skills whose services are all in the stack", () => {
		const { files } = generate({
			...base,
			projectName: "cat",
			services: ["postgresql", "searxng", "browserless"],
		} as never);
		const pg = files["openclaw/workspace/skills/postgresql-query/SKILL.md"] ?? "";
		expect(pg).toContain("postgresql");
		expect(pg).not.toMatch(/\{\{/);
		expect(files).toHaveProperty("openclaw/workspace/skills/deep-research/SKILL.md");
		expect(files["openclaw/workspace/skills/deep-research/SKILL.md"]).toContain(
			"http://searxng:8080/search",
		);
	});

	it("never auto-installs general skills or skills whose services are missing", () => {
		const { files } = generate({ ...base, projectName: "cat", services: ["searxng"] } as never);
		expect(files).not.toHaveProperty("openclaw/workspace/skills/skill-audit/SKILL.md");
		expect(files).not.toHaveProperty("openclaw/workspace/skills/deep-research/SKILL.md");
	});

	it("leaves addon-stack output unchanged unless asked", () => {
		const resolved = resolve({
			services: ["postgresql"],
			skillPacks: [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			monitoring: false,
		});
		expect(Object.keys(generateSkillFiles(resolved))).not.toContain(
			"openclaw/workspace/skills/postgresql-query/SKILL.md",
		);
	});
});
