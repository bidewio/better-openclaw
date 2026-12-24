import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generate } from "../generate.js";
import { getAllPresets } from "../presets/registry.js";
import { getAllServices } from "../services/registry.js";
import type { GenerationInput } from "../types.js";

/** Services that can't generate without the user's own keys (validation says so). */
const NEEDS_USER_INPUT = new Set(["burnlink", "ixartz-saas", "cmsaas-starter"]);

function files(services: string[]) {
	return generate({
		projectName: "s",
		services,
		skillPacks: [],
		aiProviders: [],
		proxy: "none",
		generateSecrets: true,
		openclawVersion: "latest",
		deployTarget: "local",
	} as unknown as GenerationInput).files;
}

/**
 * Every ${NAME} left in .env must name a variable .env defines; otherwise
 * Compose substitutes "" and the service runs with an empty secret or a
 * connection URL without its password. And compose must not depend on a
 * service it doesn't contain.
 */
function problems(f: Record<string, string>): string[] {
	const env = f[".env"] ?? "";
	const defined = new Set([...env.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)=/gm)].map((m) => m[1]));
	const out: string[] = [];
	for (const [, key, value] of env.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/gm)) {
		// Redis requires its password: a URL to it without credentials is refused.
		if (/redis:\/\/redis[:/]/.test(value ?? ""))
			out.push(`${key} connects to Redis without its password`);
		for (const [, ref] of (value ?? "").matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
			if (!defined.has(ref)) out.push(`${key} → \${${ref}} is never defined`);
			else if (ref === key) out.push(`${key} → \${${ref}} names itself, so it's empty`);
		}
	}
	const svcs: Record<string, { depends_on?: string[] | Record<string, unknown> }> = {};
	for (const [p, c] of Object.entries(f)) {
		if (/^docker-compose(\.[\w-]+)?\.yml$/.test(p)) {
			Object.assign(svcs, (parse(c) as { services?: object }).services ?? {});
		}
	}
	for (const [name, s] of Object.entries(svcs)) {
		const deps = Array.isArray(s.depends_on) ? s.depends_on : Object.keys(s.depends_on ?? {});
		for (const d of deps)
			if (!svcs[d]) out.push(`${name} depends on ${d}, which isn't in the stack`);
	}
	return out;
}

describe("generated references resolve", () => {
	it.each(
		getAllServices()
			.filter((d) => !NEEDS_USER_INPUT.has(d.id))
			.map((d) => d.id),
	)("service %s", (id) => {
		expect(problems(files([id]))).toEqual([]);
	});

	it.each(getAllPresets().map((p) => [p.id, p.services] as const))("preset %s", (_id, services) => {
		expect(problems(files([...services]))).toEqual([]);
	});

	it("puts the real password into connection URLs, whatever the order", () => {
		const env = files(["chatwoot", "neo4j"])[".env"] ?? "";
		const pw = env.match(/^CHATWOOT_DB_PASSWORD=(\w+)$/m)?.[1];
		expect(pw).toMatch(/^\w{16,}$/);
		expect(env).toContain(
			`DATABASE_URL=postgresql://postgres:${pw}@chatwoot-postgres:5432/chatwoot`,
		);
		// NEO4J_PASSWORD is defined after the variable that uses it.
		const neo = env.match(/^NEO4J_PASSWORD=(\w+)$/m)?.[1];
		expect(env).toContain(`NEO4J_AUTH=neo4j/${neo}`);
	});

	it("generates a shared secret once, for every service that names it", () => {
		const env = files(["chatwoot", "chatwoot-worker"])[".env"] ?? "";
		const shared = env.match(/^CHATWOOT_SECRET_KEY_BASE=(\w+)$/m)?.[1];
		expect(shared).toMatch(/^\w{32,}$/);
		expect(env.match(/^SECRET_KEY_BASE=(.*)$/m)?.[1]).toBe(shared);
	});

	it.each(getAllPresets().map((p) => [p.id, p.services] as const))(
		"preset %s: always-on services depend only on always-on services",
		(_id, services) => {
			const f = files([...services]);
			const svcs =
				(
					parse(f["docker-compose.yml"] ?? "") as {
						services?: Record<string, { profiles?: string[]; depends_on?: object }>;
					}
				).services ?? {};
			const bad: string[] = [];
			for (const [name, s] of Object.entries(svcs)) {
				if (s.profiles?.length) continue;
				const deps = Array.isArray(s.depends_on) ? s.depends_on : Object.keys(s.depends_on ?? {});
				for (const d of deps) {
					const dep = svcs[d];
					if (!dep || dep.profiles?.length) bad.push(`${name} → ${d}`);
				}
			}
			expect(bad).toEqual([]);
		},
	);
});
