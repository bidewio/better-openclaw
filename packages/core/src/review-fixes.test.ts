import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack, updateAddonStack } from "./addon-stack.js";
import { missingRequiredMounts, sanitizeComposeForPaas } from "./deployers/strip-host-ports.js";
import { generate } from "./generate.js";
import { buildLockfile, parseLockfile, verifyLockfile } from "./integrity/lockfile.js";
import { evaluatePolicy, parsePolicy } from "./integrity/policy.js";
import type { GenerationInput } from "./types.js";

function input(over: Partial<GenerationInput> = {}): GenerationInput {
	return {
		projectName: "fix",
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
}

function services(files: Record<string, string>): Record<string, Record<string, unknown>> {
	const out: Record<string, Record<string, unknown>> = {};
	for (const [p, c] of Object.entries(files))
		if (/^docker-compose(\.[\w-]+)?\.yml$/.test(p))
			Object.assign(out, (parse(c) as { services?: object }).services ?? {});
	return out;
}

const envOf = (text: string, key: string) => new RegExp(`^${key}=(.*)$`, "m").exec(text)?.[1];

describe("addon stacks", () => {
	it("gives the agent skill the same key the service gets (AIO Sandbox, Jean)", () => {
		const r = generateAddonStack({ instanceId: "i1", services: ["aio-sandbox", "jean"] } as never);
		const key = envOf(r.envFile, "SANDBOX_API_KEY");
		expect(key?.length).toBeGreaterThanOrEqual(43);
		expect(envOf(r.envFile, "AIO_SANDBOX_API_KEY")).toBe(key);
		const vars = r.envVars.flatMap((g) => g.vars);
		expect(vars.find((v) => v.key === "AIO_SANDBOX_API_KEY")?.value).toBe(key);
		expect(vars.find((v) => v.key === "JEAN_TOKEN")?.value).toBe(envOf(r.envFile, "JEAN_TOKEN"));
	});

	it("dedupes agents, honours credentials, overrides and existing services' ports", () => {
		const r = generateAddonStack({
			instanceId: "i2",
			services: ["moltis", "moltis", "ironclaw"],
			credentials: { moltis: { MOLTIS_PASSWORD: "given-password" } },
			portOverrides: { moltis: { "13131": 14131 } },
			existingServices: ["supabase"],
		} as never);
		const doc = parse(r.composeOverride) as { services: Record<string, { ports?: string[] }> };
		expect(doc.services.moltis?.ports).toEqual(["14131:13131"]);
		expect(envOf(r.envFile, "MOLTIS_PASSWORD")).toBe("given-password");
		expect(r.proxyRoutes.filter((p) => p.serviceId === "moltis")).toHaveLength(1);
		expect(doc.services.ironclaw?.ports?.[0]).not.toMatch(/^3000:/);
	});

	it("adds no agents to a rejected request", () => {
		const r = generateAddonStack({ instanceId: "", services: ["pi"] } as never);
		expect(r.metadata.resolvedServices).not.toContain("pi");
	});
});

describe("generation", () => {
	it("installs the AIO catalog guide, not generic notes", () => {
		const r = generate(input({ services: ["aio-sandbox"] }));
		expect(r.files["openclaw/workspace/skills/aio-sandbox/SKILL.md"]).toContain("/v1/shell/exec");
	});

	it("passes pack settings to a non-OpenClaw gateway", () => {
		const r = generate(input({ primaryFramework: "hermes", skillPacks: ["business-messaging"] }));
		const env = services(r.files)["hermes-gateway"]?.environment as Record<string, string>;
		expect(env.OPENBSP_API_KEY).toBe("${OPENBSP_API_KEY:-}");
	});

	it("refuses Octopus on arm64 and proxy-only mode without a domain", () => {
		expect(() =>
			generate(input({ platform: "linux/arm64", companionFrameworks: ["octopus"] })),
		).toThrow(/linux\/amd64/);
		expect(() => generate(input({ proxy: "caddy", proxyOnlyPorts: true }))).toThrow(/domain/);
	});

	it("routes companions and non-OpenClaw gateways through the proxy", () => {
		const t = generate(
			input({
				proxy: "traefik",
				domain: "ex.com",
				proxyOnlyPorts: true,
				companionFrameworks: ["moltis"],
			}),
		);
		const labels = services(t.files)["moltis-companion"]?.labels as Record<string, string>;
		expect(labels["traefik.http.routers.moltiscompanion.rule"]).toBe("Host(`moltis.ex.com`)");
		const c = generate(
			input({
				proxy: "caddy",
				domain: "ex.com",
				proxyOnlyPorts: true,
				companionFrameworks: ["moltis"],
			}),
		);
		expect(c.files["caddy/Caddyfile"]).toContain("moltis.ex.com {");
		expect(services(c.files).caddy?.volumes).toContain("./caddy/Caddyfile:/etc/caddy/Caddyfile:ro");
	});
});

describe("policy and lockfile", () => {
	const policy = parsePolicy("version: 1\nnetwork:\n  allowedHostPorts: [80, 443]\n");

	it("resolves .env values, ranges and random host ports", () => {
		const r = generate(input({ services: ["redis"], proxy: "caddy", domain: "ex.com" }));
		const lock = buildLockfile(input(), r);
		const files = {
			...r.files,
			"docker-compose.yml": `${r.files["docker-compose.yml"]}`.replace(
				/services:\n/,
				'services:\n  extra:\n    image: x:1\n    ports: ["${EXTRA_BIND:-127.0.0.1}:5432:5432", "8000-8001:80-81", "9000"]\n',
			),
			".env": `${r.files[".env"]}\nEXTRA_BIND=0.0.0.0\n`,
		};
		const v = evaluatePolicy(policy, lock, files).violations.join("\n");
		expect(v).toMatch(/"extra" publishes host port 5432/);
		expect(v).toMatch(/"extra" publishes host port 8000/);
		expect(v).toMatch(/"extra" publishes host ports that cannot be checked: 9000/);
	});

	it("checks hardening in the files, not just the option", () => {
		const r = generate(input());
		const lock = buildLockfile(input(), r);
		const files = { ...r.files };
		const doc = parse(files["docker-compose.yml"] ?? "") as {
			services: Record<string, Record<string, unknown>>;
		};
		delete doc.services.redis?.cap_drop;
		files["docker-compose.yml"] = JSON.stringify(doc);
		const out = evaluatePolicy(parsePolicy("version: 1\n"), lock, files);
		expect(out.violations.join("\n")).toMatch(/"redis" is not hardened/);
	});

	it("rejects an edited service inventory", () => {
		const lock = buildLockfile(input(), generate(input()));
		const edited = {
			...lock,
			services: lock.services.map((s) =>
				s.id === "openclaw-gateway" ? { ...s, image: "evil:1" } : s,
			),
		};
		expect(verifyLockfile(edited).inventoryMatches).toBe(false);
		expect(verifyLockfile(edited).reproducible).toBe(false);
	});
});

describe("PaaS deploys", () => {
	it("inlines mounted project files and refuses Omnara without its gateway config", () => {
		const yaml =
			"services:\n  omnara:\n    image: o:1\n    volumes:\n      - ./omnara/gateway.nginx.conf:/etc/nginx/conf.d/default.conf:ro\n";
		expect(missingRequiredMounts(yaml)).toEqual(["omnara/gateway.nginx.conf"]);
		const out = parse(
			sanitizeComposeForPaas(yaml, { "omnara/gateway.nginx.conf": "server {}" }),
		) as {
			configs: Record<string, { content: string }>;
			services: { omnara: { configs: { source: string; target: string }[]; volumes?: unknown } };
		};
		expect(Object.values(out.configs)[0]?.content).toBe("server {}");
		expect(out.services.omnara.configs[0]?.target).toBe("/etc/nginx/conf.d/default.conf");
		expect(out.services.omnara.volumes).toBeUndefined();
	});
});

describe("third review", () => {
	it("keeps a companion off a service's hostname and follows the gateway port variable", () => {
		const c = generate(
			input({
				services: ["copaw"],
				companionFrameworks: ["copaw"],
				proxy: "caddy",
				domain: "ex.com",
				proxyOnlyPorts: true,
			}),
		);
		const caddy = c.files["caddy/Caddyfile"] ?? "";
		expect(caddy.match(/^copaw\.ex\.com \{/gm)?.length ?? 0).toBeLessThanOrEqual(1);
		const t = generate(input({ primaryFramework: "zeroclaw", proxy: "traefik", domain: "ex.com" }));
		const labels = services(t.files)["zeroclaw-gateway"]?.labels as Record<string, string>;
		expect(labels["traefik.http.services.gateway.loadbalancer.server.port"]).toMatch(
			/\$\{ZEROCLAW_GATEWAY_PORT/,
		);
	});

	it("escapes $ in inlined configs and never merges two files into one config", () => {
		const yaml =
			"services:\n  a:\n    image: a:1\n    volumes:\n      - ./a/b.conf:/x\n      - ./a-b.conf:/y\n";
		const out = parse(
			sanitizeComposeForPaas(yaml, { "a/b.conf": "map $http_upgrade", "a-b.conf": "two" }),
		) as { configs: Record<string, { content: string }> };
		const contents = Object.values(out.configs).map((c) => c.content);
		expect(contents).toEqual(expect.arrayContaining(["map $$http_upgrade", "two"]));
	});

	it("hashes cloud-init bundles without their embedded secrets", () => {
		const i = input({ deployTarget: "cloud-init" } as Partial<GenerationInput>);
		const a = generate(i);
		const b = generate(i, {
			keepEnv: (a.files[".env"] ?? "").replace(/^(REDIS_PASSWORD=).*/m, "$1changed"),
		});
		expect(buildLockfile(i, a).files["cloud-init.yml"]).toBe(
			buildLockfile(i, b).files["cloud-init.yml"],
		);
	});

	it("rejects a lockfile without its inventory", () => {
		expect(() => parseLockfile(JSON.stringify({ lockfileVersion: 1, stackHash: "x" }))).toThrow(
			/Invalid lockfile/,
		);
	});

	it("requires no-new-privileges on agent containers when hardened", () => {
		const r = generate(input());
		const gw = services(r.files)["openclaw-gateway"]?.security_opt as string[];
		expect(gw).toContain("no-new-privileges:true");
		const lock = buildLockfile(input(), r);
		expect(
			evaluatePolicy(parsePolicy("version: 1\n"), lock, r.files).violations.join("\n"),
		).not.toMatch(/not hardened/);
	});

	it("lets the shell's variables win over .env in port checks", () => {
		const r = generate(input({ services: ["redis"] }));
		const lock = buildLockfile(input(), r);
		const files = {
			...r.files,
			"docker-compose.yml": `${r.files["docker-compose.yml"]}`.replace(
				/services:\n/,
				'services:\n  extra:\n    image: x:1\n    ports: ["${EXTRA_BIND:-127.0.0.1}:6000:6000"]\n',
			),
			".env": `${r.files[".env"]}\nEXTRA_BIND=127.0.0.1\n`,
		};
		process.env.EXTRA_BIND = "0.0.0.0";
		try {
			const v = evaluatePolicy(
				parsePolicy("version: 1\nnetwork:\n  allowedHostPorts: [80]\n"),
				lock,
				files,
			).violations.join("\n");
			expect(v).toMatch(/"extra" publishes host port 6000/);
		} finally {
			delete process.env.EXTRA_BIND;
		}
	});

	it("gives MCP Toolbox the shared database's own user, even beside Omnara", () => {
		const r = generate(input({ services: ["omnara", "mcp-toolbox"] }));
		const env = services(r.files)["mcp-toolbox"]?.environment as Record<string, string>;
		expect(env.POSTGRES_USER).toBe("${MCP_TOOLBOX_DB_USER}");
		expect(envOf(r.files[".env"] ?? "", "MCP_TOOLBOX_DB_USER")).toBe("openclaw");
		expect(envOf(r.files[".env"] ?? "", "MCP_TOOLBOX_DATABASE")).toBe("openclaw");
	});

	it("returns agent images and mounted files from addon updates", () => {
		const first = generateAddonStack({ instanceId: "u1", services: ["redis"] } as never);
		const updated = updateAddonStack({
			instanceId: "u1",
			currentCompose: first.composeOverride,
			currentEnv: first.envFile,
			addServices: ["pi", "omnara"],
		} as never);
		expect(updated.imagesToPull).toContain("ghcr.io/bidewio/pi-agent:1.9.0");
		expect(Object.keys(updated.additionalFiles)).toContain("omnara/gateway.nginx.conf");
	});
});
