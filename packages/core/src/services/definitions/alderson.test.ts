import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack } from "../../addon-stack.js";
import { generate } from "../../generate.js";
import { GenerationInputSchema } from "../../schema.js";

const stack = () =>
	generate(
		GenerationInputSchema.parse({
			projectName: "t",
			services: ["alderson", "prometheus"],
			generateSecrets: true,
		}),
	);

describe("alderson", () => {
	it("publishes no port: aldersond has no authentication", () => {
		const { files } = stack();
		const services = Object.entries(files)
			.filter(([path]) => /^docker-compose.*\.yml$/.test(path))
			.flatMap(([, yml]) => Object.entries(parse(yml).services ?? {}));
		const alderson = services.find(([id]) => id === "alderson")?.[1] as Record<string, unknown>;
		expect(alderson.image).toBe("ghcr.io/bidewio/alderson:1.0.0");
		expect(alderson.ports).toBeUndefined();
	});

	it("is scraped by Prometheus and brings its skill", () => {
		const { files } = stack();
		const paths = Object.keys(files);
		const prometheus = paths.find((p) => p.endsWith("prometheus.yml"));
		expect(files[prometheus as string]).toContain('targets: ["alderson:8080"]');
		expect(paths.some((p) => p.includes("alderson-score"))).toBe(true);
	});

	it("deploys in a clawexa addon without a proxy route", () => {
		const result = generateAddonStack({
			instanceId: "x",
			services: ["alderson"],
			generateSecrets: true,
		} as Parameters<typeof generateAddonStack>[0]);
		expect(result.metadata.skippedServices).toEqual([]);
		expect(result.composeOverride).toContain("ghcr.io/bidewio/alderson:1.0.0");
	});
});
