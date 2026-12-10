import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generate } from "../generate.js";
import type { GenerationInput } from "../types.js";
import { AUTONOMOUS_AGENTS } from "./autonomous-agents.js";

function stack(over: Partial<GenerationInput>) {
	const input = {
		projectName: "auto",
		services: ["redis"],
		skillPacks: [],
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
		hardened: true,
		...over,
	} as GenerationInput;
	const files = generate(input).files;
	const compose = parse(files["docker-compose.yml"] ?? "") as {
		services: Record<
			string,
			{
				image?: string;
				networks?: string[];
				volumes?: string[];
				environment?: Record<string, string>;
			}
		>;
		networks: Record<string, unknown>;
		volumes?: Record<string, unknown>;
	};
	return { files, compose };
}

describe("autonomous agents", () => {
	it("pins every image to an upstream release", () => {
		for (const fw of AUTONOMOUS_AGENTS) {
			const { compose } = stack(
				fw.canBePrimary ? { primaryFramework: fw.id } : { companionFrameworks: [fw.id] },
			);
			const key = fw.canBePrimary ? `${fw.id}-gateway` : `${fw.id}-companion`;
			const image = compose.services[key]?.image ?? "";
			expect(image, fw.id).toMatch(/:-[^}]+:[\w.]+\}$/);
			expect(image, fw.id).not.toContain(":latest");
		}
	});

	it("generates per-stack secrets in .env and references them from compose", () => {
		const { files, compose } = stack({ primaryFramework: "ironclaw" });
		const key = /^IRONCLAW_REBORN_SECRET_MASTER_KEY=([0-9a-f]+)$/m.exec(files[".env"] ?? "")?.[1];
		expect(key).toHaveLength(64);
		expect(
			compose.services["ironclaw-gateway"]?.environment?.IRONCLAW_REBORN_SECRET_MASTER_KEY,
		).toBe("${IRONCLAW_REBORN_SECRET_MASTER_KEY}");
	});

	it("runs companions on the primary's network with their volumes declared", () => {
		const { files, compose } = stack({ companionFrameworks: ["moltis", "pi", "hermes"] });
		for (const id of ["moltis", "pi", "hermes"]) {
			expect(compose.services[`${id}-companion`]?.networks, id).toEqual(["openclaw-network"]);
		}
		expect(Object.keys(compose.networks)).toEqual(["openclaw-network"]);
		expect(compose.volumes).toHaveProperty("moltis-data");
		expect(compose.volumes).toHaveProperty("pi-home");
		expect(compose.volumes).toHaveProperty("hermes-companion-data");
		expect(files[".env"]).toMatch(/^MOLTIS_PASSWORD=[0-9a-f]{48}$/m);
	});

	it("uses the companion's own pinned release when the primary's version is set", () => {
		const { compose } = stack({ openclawVersion: "2026.11.3", companionFrameworks: ["moltis"] });
		expect(compose.services["moltis-companion"]?.image).toContain("moltis:20261023.01");
	});
});
