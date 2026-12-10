import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack } from "../../addon-stack.js";
import { generate } from "../../generate.js";
import type { GenerationInput } from "../../types.js";

function stack(services: string[], skillPacks: string[] = []) {
	const files = generate({
		projectName: "ou",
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

describe("openuse relay", () => {
	it("runs our pinned image with a generated owner key and installs its skill", () => {
		const { files, svcs } = stack(["openuse"]);
		expect(svcs.openuse?.image).toBe("ghcr.io/bidewio/openuse-relay:0.1.0");
		expect(files[".env"]).toMatch(/^OPEN_USE_OWNER_KEY=.{43,}$/m);
		expect(files[".env"]).toMatch(/^OPENUSE_AGENT_KEY=$/m);
		expect(files["openclaw/workspace/skills/openuse/SKILL.md"]).toContain(
			"http://openuse:7171/mcp",
		);
	});

	it("deploys in a clawexa addon with a non-empty owner key", () => {
		const r = generateAddonStack({ instanceId: "o1", services: ["openuse"] } as never);
		expect(r.metadata.resolvedServices).toContain("openuse");
		expect(r.envFile).toMatch(/^OPEN_USE_OWNER_KEY=.{43,}$/m);
	});
});

describe("cloud-sandboxes pack (ComputeSDK)", () => {
	it("installs the skill and passes COMPUTE_API_KEY to the agent only when selected", () => {
		const on = stack(["redis"], ["cloud-sandboxes"]);
		expect(on.files["openclaw/workspace/skills/computesdk/SKILL.md"]).toContain(
			"platform.computesdk.com",
		);
		expect(on.files[".env"]).toMatch(/^COMPUTE_API_KEY=$/m);
		const env = on.svcs["openclaw-gateway"]?.environment as Record<string, string>;
		expect(env.COMPUTE_API_KEY).toBe("${COMPUTE_API_KEY:-}");
		expect(stack(["redis"]).files[".env"]).not.toContain("COMPUTE_API_KEY");
	});
});
