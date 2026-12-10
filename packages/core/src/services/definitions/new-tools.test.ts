import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack } from "../../addon-stack.js";
import { generate } from "../../generate.js";
import type { GenerationInput } from "../../types.js";

function stack(services: string[], skillPacks: string[] = []) {
	const files = generate({
		projectName: "tools",
		services,
		skillPacks,
		aiProviders: [],
		gsdRuntimes: [],
		notificationProviders: [],
		proxy: "none",
		gpu: false,
		platform: "linux/amd64",
		deployment: "local",
		deploymentType: "docker",
		generateSecrets: true,
		openclawVersion: "latest",
		monitoring: false,
		openclawImage: "official",
		openclawInstallMethod: "docker",
		deployTarget: "local",
		hardened: false,
	} as GenerationInput).files;
	const svcs: Record<string, Record<string, unknown>> = {};
	for (const [p, c] of Object.entries(files))
		if (/^docker-compose(\.[\w-]+)?\.yml$/.test(p))
			Object.assign(svcs, (parse(c) as { services?: object }).services ?? {});
	return { files, svcs };
}

describe("Playwright MCP, MCP Toolbox and Sculta", () => {
	it("pin images, wire MCP endpoints and install their skills", () => {
		const { files, svcs } = stack(["playwright-mcp", "mcp-toolbox", "sculta"]);
		expect(svcs["playwright-mcp"]?.image).toBe("mcr.microsoft.com/playwright/mcp:v0.0.86");
		expect(svcs["mcp-toolbox"]?.image).toBe(
			"us-central1-docker.pkg.dev/database-toolbox/toolbox/toolbox:1.19.0",
		);
		expect(svcs.sculta?.image).toBe("ghcr.io/bidewio/sculta-server:0.4.6");
		// The toolbox needs the stack's PostgreSQL.
		expect(svcs.postgresql).toBeDefined();
		const env = svcs["mcp-toolbox"]?.environment as Record<string, string>;
		expect(env.POSTGRES_PASSWORD).toBe("${POSTGRES_PASSWORD}");
		for (const skill of ["playwright-mcp", "mcp-toolbox", "sculta-3d"])
			expect(files[`openclaw/workspace/skills/${skill}/SKILL.md`]).toMatch(/http:\/\//);
		// Internal only: no host ports for these three.
		for (const id of ["playwright-mcp", "mcp-toolbox", "sculta"])
			expect(svcs[id]?.ports).toBeUndefined();
	});

	it("lists Google and design packs in the external installer", () => {
		const script = stack(["redis"]).files["openclaw/workspace/skills/install-external.sh"] ?? "";
		expect(script).toContain("googleworkspace/cli");
		expect(script).toContain("google/skills");
		expect(script).toContain("pbakaus/impeccable");
	});

	it("deploy in a clawexa addon", () => {
		const r = generateAddonStack({
			instanceId: "t1",
			services: ["playwright-mcp", "sculta"],
		} as never);
		expect(r.metadata.resolvedServices).toEqual(
			expect.arrayContaining(["playwright-mcp", "sculta"]),
		);
	});
});
