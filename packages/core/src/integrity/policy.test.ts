import { afterEach, describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import { getPresetById } from "../presets/registry.js";
import type { GenerationInput } from "../types.js";
import { buildLockfile } from "./lockfile.js";
import { evaluatePolicy, parsePolicy, qualifyImage, STRICT_POLICY_TEMPLATE } from "./policy.js";

function stack(presetId: string, over: Partial<GenerationInput> = {}) {
	const p = getPresetById(presetId);
	const input = {
		projectName: "pol",
		services: p?.services ?? [],
		skillPacks: [],
		aiProviders: [],
		gsdRuntimes: [],
		notificationProviders: [],
		proxy: "caddy",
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
	const result = generate(input);
	return { input, lock: buildLockfile(input, result), files: result.files };
}

afterEach(() => {
	delete process.env.DISABLE_ANALYTICS;
});

describe("qualifyImage", () => {
	it("adds the implied Docker Hub registry", () => {
		expect(qualifyImage("postgres:16")).toBe("docker.io/library/postgres:16");
		expect(qualifyImage("qdrant/qdrant:v1")).toBe("docker.io/qdrant/qdrant:v1");
		expect(qualifyImage("ghcr.io/a/b:1")).toBe("ghcr.io/a/b:1");
	});
});

describe("evaluatePolicy", () => {
	it("passes an empty policy", () => {
		const { lock, files } = stack("minimal");
		expect(evaluatePolicy(parsePolicy("{}"), lock, files)).toMatchObject({
			passed: true,
			violations: [],
		});
	});

	it("reports denied services, registries and host ports", () => {
		const { lock, files } = stack("researcher");
		const out = evaluatePolicy(
			parsePolicy(`
services: { deny: [redis] }
images: { allowedRegistries: ["ghcr.io/"] }
network: { allowHostPorts: false }
`),
			lock,
			files,
		);
		expect(out.passed).toBe(false);
		expect(out.violations).toContain('service "redis" is denied');
		expect(out.violations.some((x) => x.includes("not from an allowed registry"))).toBe(true);
		expect(out.violations.some((x) => x.includes("publishes host ports"))).toBe(true);
	});

	it("does not count loopback-bound data ports as published", () => {
		const { lock, files } = stack("researcher");
		const out = evaluatePolicy(
			parsePolicy("network: { allowedHostPorts: [80, 443] }"),
			lock,
			files,
		);
		expect(out.violations.some((x) => x.includes('"postgresql"'))).toBe(false);
		expect(out.violations.some((x) => x.includes('"redis"'))).toBe(false);
	});

	it("requires a proxy and hardening when told to", () => {
		const { lock, files, input } = stack("minimal", { proxy: "none", hardened: false });
		const out = evaluatePolicy(
			parsePolicy("network: { requireProxy: true }\nruntime: { requireHardened: true }"),
			lock,
			files,
			input,
		);
		expect(out.violations).toEqual(
			expect.arrayContaining([
				"the policy requires a reverse proxy, and the stack has none",
				"the policy requires hardened containers, and the stack turns hardening off",
			]),
		);
	});

	it("blocks community services when only core is allowed", () => {
		const { lock, files } = stack("minimal", { services: ["n8n", "plane"] });
		const out = evaluatePolicy(parsePolicy("services: { allowCommunity: false }"), lock, files);
		expect(out.violations.some((x) => x.includes("community tier"))).toBe(true);
	});

	it("gives a stable policy hash and parses the strict template", () => {
		const { lock, files } = stack("minimal");
		const strict = parsePolicy(STRICT_POLICY_TEMPLATE);
		expect(strict.runtime.denyDockerSocket).toBe(true);
		const a = evaluatePolicy(strict, lock, files);
		const b = evaluatePolicy(parsePolicy(STRICT_POLICY_TEMPLATE), lock, files);
		expect(a.policyHash).toBe(b.policyHash);
		expect(a.passed).toBe(false);
	});

	it("checks analytics against the environment", () => {
		const { lock, files } = stack("minimal");
		const policy = parsePolicy("telemetry: { allowAnalytics: false }");
		expect(evaluatePolicy(policy, lock, files).passed).toBe(false);
		process.env.DISABLE_ANALYTICS = "true";
		expect(evaluatePolicy(policy, lock, files).passed).toBe(true);
	});
});
