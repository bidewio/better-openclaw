import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generate } from "../generate.js";
import type { GenerationInput } from "../types.js";

describe("SearXNG settings", () => {
	const gen = (services: string[], generateSecrets = true) =>
		generate({
			projectName: "s",
			services,
			skillPacks: [],
			aiProviders: [],
			proxy: "none",
			generateSecrets,
			openclawVersion: "latest",
		} as unknown as GenerationInput).files;

	it("mounts settings that turn the JSON API on, with the secret in .env", () => {
		const files = gen(["searxng"]);
		expect(files["searxng/settings.yml"]).toMatch(/formats:\n\s+- html\n\s+- json/);
		const svc = (
			parse(files["docker-compose.yml"] ?? "") as {
				services: Record<string, { volumes: string[]; environment: Record<string, string> }>;
			}
		).services.searxng;
		expect(svc?.volumes).toContain("./searxng/settings.yml:/etc/searxng-boc/settings.yml:ro");
		expect(svc?.environment.SEARXNG_SETTINGS_PATH).toBe("/etc/searxng-boc/settings.yml");
		expect(files[".env"]).toMatch(/^SEARXNG_SECRET=[0-9a-f]{64}$/m);
		expect(files[".env.example"]).toMatch(/^SEARXNG_SECRET=$/m);
		expect(files["searxng/settings.yml"]).not.toMatch(/secret_key:/);
	});

	it("leaves stacks without SearXNG alone", () => {
		const files = gen(["redis"]);
		expect(files["searxng/settings.yml"]).toBeUndefined();
		expect(files[".env"]).not.toMatch(/SEARXNG_SECRET/);
	});
});
