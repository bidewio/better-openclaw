import { describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import { getServiceById } from "../services/registry.js";
import { parseDotenv } from "../targets/kubernetes/interpolate.js";
import type { GenerationInput } from "../types.js";
import { applyEnvQuirksToDotenv } from "./env-quirks.js";

// As Compose reads .env: `${KEY}` references expanded.
const env = (content: string) => parseDotenv(content);

describe("env quirks in compose stacks", () => {
	it("gives Convex the secrets it accepts, as add-on stacks do", () => {
		const r = generate({
			projectName: "q",
			services: ["convex"],
			skillPacks: [],
			aiProviders: [],
			proxy: "none",
			generateSecrets: true,
		} as GenerationInput);
		const e = env(r.files[".env"] ?? "");
		expect(e.get("INSTANCE_SECRET")).toMatch(/^[0-9a-f]{64}$/);
		expect(e.get("CONVEX_INSTANCE_SECRET")).toBe(e.get("INSTANCE_SECRET"));
		expect(e.get("CONVEX_SELF_HOSTED_ADMIN_KEY")?.length).toBeGreaterThanOrEqual(64);
		// A generated "secret" here made Convex parse a random string as a database URL.
		expect(e.has("DATABASE_URL")).toBe(false);
		expect(r.files["docker-compose.yml"]).toContain('DISABLE_BEACON: "true"');
		// .env.example never carries generated values.
		expect(env(r.files[".env.example"] ?? "").get("INSTANCE_SECRET") ?? "").not.toMatch(
			/^[0-9a-f]{64}$/,
		);
	});

	it("changes only values, keeping comments and order", () => {
		const out = applyEnvQuirksToDotenv(
			"# c\nINSTANCE_SECRET=short\nOTHER=1\n",
			[
				{
					envQuirks: [
						{
							key: "INSTANCE_SECRET",
							issue: "min_length",
							fix: { type: "generate_hex", minBytes: 32 },
						},
					],
				} as never,
			],
			true,
		);
		const lines = out.split("\n");
		expect(lines[0]).toBe("# c");
		expect(lines[1]).toMatch(/^INSTANCE_SECRET=[0-9a-f]{64}$/);
		expect(lines[2]).toBe("OTHER=1");
	});
});

describe("hindsight", () => {
	it("keeps a generated password; the database URL interpolates it", () => {
		const out = applyEnvQuirksToDotenv(
			"HINDSIGHT_DB_PASSWORD=s3cr3t\nHINDSIGHT_API_DATABASE_URL=postgresql://hindsight:${HINDSIGHT_DB_PASSWORD}@postgresql:5432/hindsight\n",
			[getServiceById("hindsight") as NonNullable<ReturnType<typeof getServiceById>>],
			true,
		);
		expect(out).toContain("HINDSIGHT_DB_PASSWORD=s3cr3t\n");
	});
});

describe("keys that must be equal", () => {
	it("writes the later key as a reference to the earlier one, in either declaration order", () => {
		const gen = (services: string[]) =>
			generate({
				projectName: "s",
				services,
				skillPacks: [],
				aiProviders: [],
				proxy: "none",
				generateSecrets: true,
				openclawVersion: "latest",
			} as unknown as GenerationInput).files[".env"] ?? "";
		// n8n: the quirk sits on the later key.
		expect(gen(["n8n", "postgresql"])).toMatch(/^DB_POSTGRESDB_PASSWORD=\$\{N8N_DB_PASSWORD\}$/m);
		// Convex: the quirk sits on the earlier key, so the later one references it.
		const convex = gen(["convex"]);
		expect(convex).toMatch(/^INSTANCE_SECRET=[0-9a-f]{64}$/m);
		expect(convex).toMatch(/^CONVEX_INSTANCE_SECRET=\$\{INSTANCE_SECRET\}$/m);
	});
});
