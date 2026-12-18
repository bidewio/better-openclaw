import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generate } from "../generate.js";
import type { GenerationInput } from "../types.js";

describe("generated config mounts", () => {
	const files = generate({
		projectName: "s",
		services: ["prometheus", "grafana"],
		skillPacks: [],
		aiProviders: [],
		proxy: "none",
		generateSecrets: true,
		openclawVersion: "latest",
	} as unknown as GenerationInput).files;
	const services = Object.entries(files)
		.filter(([k]) => k.startsWith("docker-compose"))
		.reduce(
			(acc, [, v]) => Object.assign(acc, (parse(v) as { services?: object }).services ?? {}),
			{} as Record<string, { volumes?: string[] }>,
		);

	it("mounts the generated Prometheus and Grafana config, read-only, from files that exist", () => {
		const mounts = [
			...(services.prometheus?.volumes ?? []),
			...(services.grafana?.volumes ?? []),
		].filter((v) => v.startsWith("./"));
		expect(mounts).toEqual([
			"./prometheus/prometheus.yml:/etc/prometheus/prometheus.yml:ro",
			"./config/grafana/grafana.ini:/etc/grafana/grafana.ini:ro",
			"./config/grafana/provisioning:/etc/grafana/provisioning:ro",
			"./config/grafana/dashboards:/var/lib/grafana/dashboards:ro",
		]);
		for (const m of mounts) {
			const source = m.slice(2, m.indexOf(":"));
			expect(
				Object.keys(files).some((f) => f === source || f.startsWith(`${source}/`)),
				source,
			).toBe(true);
		}
	});
});
