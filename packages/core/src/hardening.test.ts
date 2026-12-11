import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generate } from "./generate.js";
import type { GenerationInput } from "./types.js";

type Svc = { cap_drop?: string[]; cap_add?: string[]; security_opt?: string[] };

function services(ids: string[]) {
	const r = generate({
		projectName: "h",
		services: ids,
		skillPacks: [],
		aiProviders: [],
		proxy: "none",
		hardened: true,
	} as GenerationInput);
	return (parse(r.files["docker-compose.yml"] ?? "") as { services: Record<string, Svc> }).services;
}

describe("hardened compose services", () => {
	it("lets PostgreSQL's entrypoint hand its data directory to the postgres user", () => {
		const pg = services(["postgresql"]).postgresql;
		expect(pg?.cap_drop).toEqual(["ALL"]);
		expect(pg?.cap_add).toEqual(["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"]);
		expect(pg?.security_opt).toContain("no-new-privileges:true");
	});

	it("keeps capabilities for services audited as needing them, still with no-new-privileges", () => {
		const cx = services(["convex"]).convex;
		expect(cx?.cap_drop).toBeUndefined();
		expect(cx?.security_opt).toContain("no-new-privileges:true");
	});

	it("drops everything for the rest", () => {
		expect(services(["redis"]).redis?.cap_drop).toEqual(["ALL"]);
	});
});
