import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { compose } from "./composer.js";
import { resolve } from "./resolver.js";
import type { ComposeOptions, ResolverOutput } from "./types.js";

const defaultOptions: ComposeOptions = {
	projectName: "test-project",
	proxy: "none",
	gpu: false,
	platform: "linux/amd64",
	deployment: "local",
	openclawVersion: "latest",
};

describe("compose", () => {
	it("generates minimal stack with just OpenClaw gateway when no companions", () => {
		const resolved = resolve({ services: [], skillPacks: [] });
		const yaml = compose(resolved, defaultOptions);
		const parsed = parse(yaml);

		// Should have the gateway service
		expect(parsed.services).toHaveProperty("openclaw-gateway");
		expect(parsed.services["openclaw-gateway"].image).toContain("ghcr.io/openclaw/openclaw");

		// Gateway should have core environment
		expect(parsed.services["openclaw-gateway"].environment.HOME).toBe("/home/node");
		expect(parsed.services["openclaw-gateway"].environment.TERM).toBe("xterm-256color");

		// Gateway uses bind-mount volumes (not named volumes in top-level volumes section)
		const gwVolumes = parsed.services["openclaw-gateway"].volumes as string[];
		expect(gwVolumes.some((v: string) => v.includes(".openclaw"))).toBe(true);

		// Should have network
		expect(parsed.networks).toHaveProperty("openclaw-network");
		expect(parsed.networks["openclaw-network"].driver).toBe("bridge");

		// Should have CLI companion service
		expect(parsed.services).toHaveProperty("openclaw-cli");

		// Gateway should have depends_on for mandatory services (convex, mission-control, tailscale)
		// Even with no user-selected services, mandatory services are always present
		expect(parsed.services).toHaveProperty("convex");
		expect(parsed.services).toHaveProperty("mission-control");

		// Gateway should have restart policy
		expect(parsed.services["openclaw-gateway"].restart).toBe("unless-stopped");
	});

	it("generates Redis companion with proper gateway depends_on", () => {
		const resolved = resolve({ services: ["redis"], skillPacks: [] });
		const yaml = compose(resolved, defaultOptions);
		const parsed = parse(yaml);

		// Should have gateway and redis services
		expect(parsed.services).toHaveProperty("openclaw-gateway");
		expect(parsed.services).toHaveProperty("redis");

		// Redis service should have correct image
		expect(parsed.services.redis.image).toBe("redis:8-alpine");

		// Gateway depends_on should include redis with service_healthy (redis has healthcheck)
		expect(parsed.services["openclaw-gateway"].depends_on).toHaveProperty("redis");
		expect(parsed.services["openclaw-gateway"].depends_on.redis.condition).toBe("service_healthy");

		// Redis should have a healthcheck
		expect(parsed.services.redis.healthcheck).toBeDefined();
		// It authenticates: Redis requires its password.
		expect(parsed.services.redis.healthcheck.test[1]).toContain("--no-auth-warning ping");
		expect(parsed.services.redis.command).toBe("redis-server --requirepass ${REDIS_PASSWORD}");

		// Redis should have restart policy
		expect(parsed.services.redis.restart).toBe("unless-stopped");

		// Redis should be on openclaw-network
		expect(parsed.services.redis.networks).toContain("openclaw-network");

		// Gateway environment should include redis-related openclawEnvVars
		expect(parsed.services["openclaw-gateway"].environment).toHaveProperty("REDIS_HOST");
		expect(parsed.services["openclaw-gateway"].environment.REDIS_HOST).toBe("redis");
	});

	it("generates parseable YAML for a multi-service stack", () => {
		const resolved = resolve({ services: ["redis", "n8n"], skillPacks: [] });
		const yaml = compose(resolved, defaultOptions);

		// Should not throw when parsing
		expect(() => parse(yaml)).not.toThrow();

		const parsed = parse(yaml);
		expect(parsed).toHaveProperty("services");
		expect(parsed).toHaveProperty("volumes");
		expect(parsed).toHaveProperty("networks");

		// Should have gateway + redis + n8n + postgresql (n8n requires postgresql)
		expect(parsed.services).toHaveProperty("openclaw-gateway");
		expect(parsed.services).toHaveProperty("redis");
		expect(parsed.services).toHaveProperty("n8n");
		expect(parsed.services).toHaveProperty("postgresql");
	});

	it("includes all service volumes in top-level volumes section", () => {
		const resolved = resolve({ services: ["redis", "n8n"], skillPacks: [] });
		const yaml = compose(resolved, defaultOptions);
		const parsed = parse(yaml);

		// Collect all volume names from all resolved services
		const serviceVolumeNames = new Set<string>();
		for (const rs of resolved.services) {
			for (const vol of rs.definition.volumes) {
				serviceVolumeNames.add(vol.name);
			}
		}

		// All service volumes must appear in top-level volumes
		for (const volName of serviceVolumeNames) {
			expect(parsed.volumes).toHaveProperty(volName);
		}

		// Gateway uses bind-mount volumes (not in top-level volumes section)
		const gwVols = parsed.services["openclaw-gateway"].volumes as string[];
		expect(gwVols.some((v: string) => v.includes(".openclaw"))).toBe(true);
	});

	it("includes GPU passthrough when gpu=true and service requires it", () => {
		const resolved = resolve({ services: ["ollama"], skillPacks: [] });

		// Modify resolved output to simulate a GPU-required service
		const gpuResolved: ResolverOutput = {
			...resolved,
			services: resolved.services.map((s) => ({
				...s,
				definition: { ...s.definition, gpuRequired: true },
			})),
		};

		const yaml = compose(gpuResolved, { ...defaultOptions, gpu: true });
		const parsed = parse(yaml);

		// Ollama service should have GPU device reservation
		const ollamaService = parsed.services.ollama;
		expect(ollamaService.deploy).toBeDefined();
		expect(ollamaService.deploy.resources.reservations.devices).toEqual([
			{
				driver: "nvidia",
				count: "all",
				capabilities: ["gpu"],
			},
		]);
	});

	it("does not include GPU passthrough when gpu=false", () => {
		const resolved = resolve({ services: ["ollama"], skillPacks: [] });

		// Even if service requires GPU, gpu option is false
		const gpuResolved: ResolverOutput = {
			...resolved,
			services: resolved.services.map((s) => ({
				...s,
				definition: { ...s.definition, gpuRequired: true },
			})),
		};

		const yaml = compose(gpuResolved, { ...defaultOptions, gpu: false });
		const parsed = parse(yaml);

		// Should NOT have deploy with GPU devices
		const ollamaService = parsed.services.ollama;
		expect(ollamaService.deploy?.resources?.reservations?.devices).toBeUndefined();
	});

	it("does not map internal-only ports to host", () => {
		const resolved = resolve({ services: ["redis"], skillPacks: [] });

		// Modify redis to have an internal-only port
		const modifiedResolved: ResolverOutput = {
			...resolved,
			services: resolved.services.map((s) => ({
				...s,
				definition: {
					...s.definition,
					ports: [
						...s.definition.ports,
						{ host: 16379, container: 16379, description: "Redis cluster bus", exposed: false },
					],
				},
			})),
		};

		const yaml = compose(modifiedResolved, defaultOptions);
		const parsed = parse(yaml);

		// Should only have the exposed port, not the internal one
		const redisPorts = parsed.services.redis.ports;
		expect(redisPorts).toHaveLength(1);
		expect(redisPorts[0]).toContain("6379");
		expect(redisPorts[0]).not.toContain("16379");
	});

	it("uses service_started condition for services without healthcheck", () => {
		const resolved = resolve({ services: ["minio"], skillPacks: [] });

		const yaml = compose(resolved, defaultOptions);
		const parsed = parse(yaml);

		// Minio may or may not have a healthcheck – the gateway depends_on
		// condition should reflect the definition accurately
		const gatewayDeps = parsed.services["openclaw-gateway"].depends_on;
		expect(gatewayDeps["openclaw-init"]).toEqual({ condition: "service_completed_successfully" });
		for (const [id, dep] of Object.entries(gatewayDeps)) {
			if (id === "openclaw-init") continue;
			const svc = resolved.services.find((s) => s.definition.id === id);
			if (svc?.definition.healthcheck) {
				expect((dep as { condition: string }).condition).toBe("service_healthy");
			} else {
				expect((dep as { condition: string }).condition).toBe("service_started");
			}
		}
	});

	it("gateway is always the first service in the output", () => {
		const resolved = resolve({ services: ["redis", "ollama"], skillPacks: [] });
		const yaml = compose(resolved, defaultOptions);
		const parsed = parse(yaml);

		// First key in services should be openclaw-gateway
		const serviceKeys = Object.keys(parsed.services);
		expect(serviceKeys[0]).toBe("openclaw-gateway");
	});

	// ── Multi-framework tests ──────────────────────────────────────────────

	it("generates zeroclaw-gateway when primaryFramework is zeroclaw", () => {
		const resolved = resolve({ services: ["redis"], skillPacks: [], primaryFramework: "zeroclaw" });
		const yaml = compose(resolved, {
			...defaultOptions,
			primaryFramework: "zeroclaw",
		});
		const parsed = parse(yaml);

		// Should have zeroclaw-gateway, NOT openclaw-gateway
		expect(parsed.services).toHaveProperty("zeroclaw-gateway");
		expect(parsed.services).not.toHaveProperty("openclaw-gateway");
		expect(parsed.services).not.toHaveProperty("openclaw-cli");

		// Network should be zeroclaw-network
		expect(parsed.networks).toHaveProperty("zeroclaw-network");
		expect(parsed.services.redis.networks).toContain("zeroclaw-network");
	});

	it("generates claude-code-gateway when primaryFramework is claude-code", () => {
		const resolved = resolve({ services: [], skillPacks: [], primaryFramework: "claude-code" });
		const yaml = compose(resolved, {
			...defaultOptions,
			primaryFramework: "claude-code",
		});
		const parsed = parse(yaml);

		expect(parsed.services).toHaveProperty("claude-code-gateway");
		expect(parsed.networks).toHaveProperty("claude-code-network");
	});

	it("does NOT include convex/mission-control in non-openclaw framework stacks", () => {
		const resolved = resolve({ services: ["redis"], skillPacks: [], primaryFramework: "copaw" });
		const yaml = compose(resolved, {
			...defaultOptions,
			primaryFramework: "copaw",
		});
		const parsed = parse(yaml);

		expect(parsed.services).not.toHaveProperty("convex");
		expect(parsed.services).not.toHaveProperty("mission-control");
		expect(parsed.services).not.toHaveProperty("tailscale");
	});

	it("adds companion framework containers", () => {
		const resolved = resolve({ services: ["redis"], skillPacks: [] });
		const yaml = compose(resolved, {
			...defaultOptions,
			companionFrameworks: ["claude-code"],
		});
		const parsed = parse(yaml);

		// Primary should still be openclaw
		expect(parsed.services).toHaveProperty("openclaw-gateway");
		// Companion should exist
		expect(parsed.services).toHaveProperty("claude-code-companion");
	});
});

describe("native services on bare metal", () => {
	it("rewrites hostnames only in host position", async () => {
		const { rewriteNativeHost } = await import("./composer.js");
		const ids = ["redis", "postgresql"];
		expect(rewriteNativeHost("postgresql", ids)).toBe("host.docker.internal");
		expect(rewriteNativeHost("redis://:pw@redis:6379/0", ids)).toBe(
			"redis://:pw@host.docker.internal:6379/0",
		);
		expect(rewriteNativeHost("postgresql://u:p@postgresql:5432/db", ids)).toBe(
			"postgresql://u:p@host.docker.internal:5432/db",
		);
		expect(rewriteNativeHost("http://redis-commander:8081", ids)).toBe(
			"http://redis-commander:8081",
		);
		expect(rewriteNativeHost("redis", ["postgresql"])).toBe("redis");
	});

	it("points Docker services at a native PostgreSQL", async () => {
		const { generate } = await import("./generate.js");
		const { parse } = await import("yaml");
		const { files } = generate({
			projectName: "bm",
			services: ["n8n"],
			skillPacks: [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			deployment: "local",
			deploymentType: "bare-metal",
			generateSecrets: true,
			openclawVersion: "latest",
		} as never);
		const all = Object.entries(files)
			.filter(
				([f]) => /^docker-compose(\.[a-z]+)?\.yml$/.test(f) && f !== "docker-compose.override.yml",
			)
			.flatMap(([, c]) =>
				Object.entries(
					(parse(c) as { services: Record<string, Record<string, unknown>> }).services,
				),
			);
		const services = Object.fromEntries(all);
		expect(services.postgresql).toBeUndefined();
		expect(services["postgres-setup"]).toBeUndefined();
		const n8n = services.n8n as { environment: Record<string, string>; extra_hosts: string[] };
		expect(n8n.environment.DB_POSTGRESDB_HOST).toBe("host.docker.internal");
		expect(n8n.extra_hosts).toContain("host.docker.internal:host-gateway");
		expect(files["native/install-linux.sh"]).toContain("PostgreSQL");
	});
});
