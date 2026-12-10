import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack } from "../../addon-stack.js";
import { generate } from "../../generate.js";
import type { GenerationInput } from "../../types.js";

function stack(services: string[], skillPacks: string[] = []) {
	const input = {
		projectName: "adds",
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
	} as GenerationInput;
	const files = generate(input).files;
	const services_: Record<string, Record<string, unknown>> = {};
	for (const [path, content] of Object.entries(files)) {
		if (!/^docker-compose(\.[\w-]+)?\.yml$/.test(path)) continue;
		Object.assign(services_, (parse(content) as { services?: object })?.services ?? {});
	}
	return { files, services: services_ };
}

describe("business-messaging pack (OpenBSP)", () => {
	it("installs its skill and passes its settings to the agent", () => {
		const { files, services } = stack(["redis"], ["business-messaging"]);
		expect(files["openclaw/workspace/skills/openbsp-messaging/SKILL.md"]).toContain("OPENBSP_URL");
		expect(files[".env"]).toMatch(/^OPENBSP_URL=https:\/\/.+supabase\.co$/m);
		expect(files[".env"]).toMatch(/^OPENBSP_API_KEY=$/m);
		const env = services["openclaw-gateway"]?.environment as Record<string, string>;
		expect(env.OPENBSP_API_KEY).toBe("${OPENBSP_API_KEY:-}");
	});

	it("adds nothing when the pack is not selected", () => {
		const { files } = stack(["redis"]);
		expect(files[".env"]).not.toContain("OPENBSP");
		expect(files["openclaw/workspace/skills/openbsp-messaging/SKILL.md"]).toBeUndefined();
	});
});

describe("trailbase and jean", () => {
	it("pin images and generate Jean's token", () => {
		const { files, services } = stack(["trailbase", "jean"]);
		expect(services.trailbase?.image).toBe("trailbase/trailbase:0.37.4");
		expect(services.jean?.image).toBe("ghcr.io/coollabsio/jean-server:v1.1.0");
		expect(files[".env"]).toMatch(/^JEAN_TOKEN=.{32,}$/m);
	});

	it("deploy in a clawexa addon", () => {
		const result = generateAddonStack({
			instanceId: "i2",
			services: ["trailbase", "jean"],
		} as never);
		expect(result.metadata.resolvedServices).toEqual(expect.arrayContaining(["trailbase", "jean"]));
		expect(result.envFile).toMatch(/^JEAN_TOKEN=.{32,}$/m);
	});
});
