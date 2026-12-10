import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generate } from "./generate.js";
import type { GenerationInput } from "./types.js";

function gen(over: Partial<GenerationInput>) {
	const input = {
		projectName: "exp",
		services: ["postgresql", "redis", "qdrant", "ollama", "uptime-kuma"],
		skillPacks: [],
		aiProviders: [],
		gsdRuntimes: [],
		notificationProviders: [],
		proxy: "caddy",
		domain: "example.com",
		gpu: false,
		platform: "linux/amd64",
		deployment: "vps",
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
	const files = generate(input).files;
	type Svc = { ports?: string[]; deploy?: { resources?: { limits?: { memory?: string } } } };
	const services: Record<string, Svc> = {};
	for (const [path, content] of Object.entries(files)) {
		if (!/^docker-compose(\.[\w-]+)?\.yml$/.test(path) || path.includes("override")) continue;
		Object.assign(services, (parse(content) as { services?: Record<string, Svc> })?.services ?? {});
	}
	return { files, services };
}

describe("port exposure", () => {
	it("binds data stores and model APIs to loopback, keeps web UIs public", () => {
		const { services } = gen({});
		expect(services.postgresql?.ports?.[0]).toMatch(
			/^\$\{POSTGRESQL_BIND_ADDRESS:-127\.0\.0\.1\}:/,
		);
		expect(services.redis?.ports?.[0]).toMatch(/^\$\{REDIS_BIND_ADDRESS:-127\.0\.0\.1\}:/);
		expect(services.ollama?.ports?.[0]).toMatch(/^\$\{OLLAMA_BIND_ADDRESS:-127\.0\.0\.1\}:/);
		expect(services["uptime-kuma"]?.ports?.[0]).not.toContain("127.0.0.1");
	});

	it("can turn loopback binding off", () => {
		const { services } = gen({ loopbackDataPorts: false });
		expect(services.postgresql?.ports?.[0]).not.toContain("BIND_ADDRESS");
	});

	it("publishes only the proxy with proxyOnlyPorts", () => {
		const { services } = gen({ proxyOnlyPorts: true });
		for (const [name, svc] of Object.entries(services)) {
			if (name === "caddy") expect(svc.ports?.length).toBeGreaterThan(0);
			else expect(svc.ports, name).toBeUndefined();
		}
	});

	it("caps the agent gateway's memory when hardened", () => {
		const { services } = gen({});
		expect(services["openclaw-gateway"]?.deploy?.resources?.limits?.memory).toBe(
			"${AGENT_GATEWAY_MEMORY_LIMIT:-4g}",
		);
	});

	it("routes the root domain to the gateway service compose defines", () => {
		const { files, services } = gen({});
		expect(services["openclaw-gateway"]).toBeDefined();
		expect(files["caddy/Caddyfile"]).toContain("reverse_proxy openclaw-gateway:18789");
		expect(files["caddy/Caddyfile"]).not.toContain("reverse_proxy openclaw:18789");
	});
});
