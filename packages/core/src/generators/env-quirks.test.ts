import { describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import { getServiceById } from "../services/registry.js";
import type { GenerationInput } from "../types.js";
import { applyEnvQuirksToDotenv } from "./env-quirks.js";

const env = (content: string) =>
	new Map(
		content
			.split("\n")
			.map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/))
			.filter((m): m is RegExpMatchArray => !!m)
			.map((m) => [m[1] ?? "", m[2] ?? ""]),
	);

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
