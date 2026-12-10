import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack, isAddonAgent, updateAddonStack } from "./addon-stack.js";

describe("addon stacks with agents (clawexa)", () => {
	it("recognises agent frameworks but not services or OpenClaw", () => {
		expect(isAddonAgent("moltis")).toBe(true);
		expect(isAddonAgent("pi")).toBe(true);
		expect(isAddonAgent("openclaw")).toBe(false);
		expect(isAddonAgent("redis")).toBe(false);
		expect(isAddonAgent("codex")).toBe(false); // a service in addon stacks
	});

	it("adds agents beside services, on OpenClaw's network, never throwing", () => {
		const result = generateAddonStack({
			instanceId: "inst-1",
			services: ["qdrant", "moltis", "pi"],
			reservedPorts: [13131],
		} as never);
		const doc = parse(result.composeOverride) as {
			services: Record<string, { networks?: string[]; ports?: string[]; image?: string }>;
			volumes: Record<string, unknown>;
			networks: Record<string, { external?: boolean }>;
		};
		expect(Object.keys(doc.services)).toEqual(expect.arrayContaining(["qdrant", "moltis", "pi"]));
		expect(doc.services.moltis?.networks).toEqual(["openclaw-network"]);
		expect(doc.services.moltis?.ports).toEqual(["13132:13131"]);
		expect(doc.volumes).toHaveProperty("moltis-data");
		expect(doc.networks["openclaw-network"]?.external).toBe(true);
		expect(result.envFile).toMatch(/^MOLTIS_PASSWORD=[0-9a-f]{48}$/m);
		expect(result.metadata.generatedSecretKeys).toContain("MOLTIS_PASSWORD");
		expect(result.metadata.resolvedServices).toEqual(
			expect.arrayContaining(["qdrant", "moltis", "pi"]),
		);
		expect(result.proxyRoutes.find((r) => r.serviceId === "moltis")?.port).toBe(13131);
		expect(result.metadata.prePullImages.map((p) => p.image)).toContain(
			"ghcr.io/bidewio/pi-agent:1.9.0",
		);
	});

	it("works with agents only", () => {
		const result = generateAddonStack({ instanceId: "inst-2", services: ["ironclaw"] } as never);
		expect(result.metadata.resolvedServices).toEqual(["ironclaw"]);
		expect(result.warnings.some((w) => w.startsWith("No addon services"))).toBe(false);
	});

	it("skips Octopus on arm64", () => {
		const result = generateAddonStack({
			instanceId: "inst-3",
			services: ["octopus"],
			platform: "linux/arm64",
		} as never);
		expect(result.metadata.skippedServices[0]).toMatchObject({
			serviceId: "octopus",
			reason: "platform_unsupported",
		});
	});

	it("keeps agents and their secrets through updateAddonStack", () => {
		const first = generateAddonStack({
			instanceId: "inst-4",
			services: ["redis", "agent-zero"],
		} as never);
		const password = /^AUTH_PASSWORD=(.*)$/m.exec(first.envFile)?.[1];
		const updated = updateAddonStack({
			instanceId: "inst-4",
			currentCompose: first.composeOverride,
			currentEnv: first.envFile,
			addServices: ["qdrant"],
		} as never);
		expect(parse(updated.composeOverride).services).toHaveProperty("agent-zero");
		expect(updated.envFile).toContain(`AUTH_PASSWORD=${password}`);
	});
});
