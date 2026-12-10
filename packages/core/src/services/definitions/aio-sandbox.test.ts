import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack } from "../../addon-stack.js";
import { generate } from "../../generate.js";
import { buildLockfile } from "../../integrity/lockfile.js";
import { evaluatePolicy, parsePolicy } from "../../integrity/policy.js";
import type { GenerationInput } from "../../types.js";

function stack(hardened: boolean) {
	const input = {
		projectName: "aio",
		services: ["aio-sandbox"],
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
		hardened,
	} as GenerationInput;
	const result = generate(input);
	// dev-tools services land in docker-compose.tools.yml
	const compose = parse(result.files["docker-compose.tools.yml"] ?? "") as {
		services: Record<string, Record<string, unknown>>;
	};
	return { input, result, svc: compose.services["aio-sandbox"] };
}

describe("aio-sandbox", () => {
	it("gets its seccomp opt-out, shm size, a generated API key and its skill", () => {
		const { result, svc } = stack(false);
		expect(svc?.image).toContain("ghcr.io/agent-infra/sandbox:1.11.0");
		expect(svc?.security_opt).toEqual(["seccomp:unconfined"]);
		expect(svc?.shm_size).toBe("2gb");
		expect(result.files[".env"]).toMatch(/^SANDBOX_API_KEY=.{32,}$/m);
		expect(Object.keys(result.files).some((p) => p.includes("aio-sandbox/SKILL.md"))).toBe(true);
	});

	it("keeps the seccomp opt-out next to no-new-privileges when hardened", () => {
		expect(stack(true).svc?.security_opt).toEqual(["seccomp:unconfined", "no-new-privileges:true"]);
	});

	it("is reported by a policy that denies privileged services", () => {
		const { input, result } = stack(false);
		const out = evaluatePolicy(parsePolicy("{}"), buildLockfile(input, result), result.files);
		expect(JSON.stringify(out)).toContain("turns off seccomp");
	});

	it("deploys in a clawexa addon with a non-empty key", () => {
		const result = generateAddonStack({ instanceId: "i1", services: ["aio-sandbox"] } as never);
		expect(result.metadata.resolvedServices).toContain("aio-sandbox");
		expect(result.envFile).toMatch(/^SANDBOX_API_KEY=.{32,}$/m);
		expect(parse(result.composeOverride).services["aio-sandbox"].security_opt).toEqual([
			"seccomp:unconfined",
		]);
	});
});
