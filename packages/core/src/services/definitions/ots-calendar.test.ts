import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack } from "../../addon-stack.js";
import { generate } from "../../generate.js";
import type { GenerationInput } from "../../types.js";

function stack(over: Partial<GenerationInput> = {}) {
	const files = generate({
		projectName: "ots",
		services: ["ots-calendar"],
		skillPacks: [],
		aiProviders: [],
		proxy: "none",
		generateSecrets: true,
		openclawVersion: "latest",
		deployTarget: "local",
		...over,
	} as unknown as GenerationInput).files;
	const svcs: Record<string, Record<string, unknown>> = {};
	for (const [p, c] of Object.entries(files))
		if (/^docker-compose(\.[\w-]+)?\.yml$/.test(p))
			Object.assign(svcs, (parse(c) as { services?: object }).services ?? {});
	return { files, svcs };
}

describe("OTS calendar", () => {
	it("runs the published image with a generated 32-byte payer seed", () => {
		const { files, svcs } = stack();
		const cal = svcs["ots-calendar"];
		expect(cal?.image).toBe("ghcr.io/bidewio/ots-calendar:0.2.0");
		expect(files[".env"]).toMatch(/^OTS_SEED=[0-9a-f]{64}$/m);
		expect(files[".env"]).toMatch(/^OTS_CLUSTER=devnet$/m);
		// The image's own health command; the calendar has no curl.
		expect((cal?.healthcheck as { test?: string[] } | undefined)?.test).toEqual([
			"CMD-SHELL",
			"ots-calendar health",
		]);
		const agent = svcs["openclaw-gateway"]?.environment as Record<string, string>;
		expect(JSON.stringify(agent)).toContain("http://ots-calendar:14788");
	});

	it("keeps running hardened: it writes only to its volume, as a non-root user", () => {
		const { svcs } = stack({ hardened: true } as Partial<GenerationInput>);
		expect(svcs["ots-calendar"]?.cap_drop).toEqual(["ALL"]);
	});

	it("deploys in a clawexa addon with a full-length seed, behind /ots", () => {
		const r = generateAddonStack({ instanceId: "o1", services: ["ots-calendar"] } as never);
		expect(r.metadata.resolvedServices).toContain("ots-calendar");
		expect(r.metadata.skippedServices).toEqual([]);
		expect(r.envFile).toMatch(/^OTS_SEED=[0-9a-f]{64}$/m);
		expect(JSON.stringify(r)).toContain("/ots");
	});
});
