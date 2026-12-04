import { describe, expect, it } from "vitest";
import { getAllFrameworks } from "../frameworks/index.js";
import { resolve } from "../resolver.js";
import type { GenerationInput } from "../types.js";
import { agentPrimaryPort, buildStackIR, expandDefaults, parseComposePort } from "./build.js";

const baseInput = (overrides: Partial<GenerationInput> = {}): GenerationInput =>
	({
		projectName: "ir-test",
		services: ["postgresql", "qdrant"],
		skillPacks: [],
		aiProviders: ["anthropic"],
		proxy: "none",
		gpu: false,
		platform: "linux/amd64",
		deployment: "local",
		deploymentType: "docker",
		generateSecrets: true,
		openclawVersion: "latest",
		...overrides,
	}) as GenerationInput;

function resolveFor(input: GenerationInput) {
	return resolve({
		services: input.services,
		skillPacks: input.skillPacks,
		aiProviders: input.aiProviders,
		primaryFramework: input.primaryFramework,
		proxy: input.proxy,
		gpu: input.gpu,
		platform: "linux/amd64",
		monitoring: false,
	});
}

describe("expandDefaults / parseComposePort", () => {
	it("expands compose default syntax", () => {
		expect(expandDefaults("${IMG:-ghcr.io/x/y:latest}")).toBe("ghcr.io/x/y:latest");
		expect(expandDefaults("${UNSET}")).toBe("");
		expect(expandDefaults("plain")).toBe("plain");
	});

	it("parses host:container ports with defaults", () => {
		expect(parseComposePort("${P:-3000}:42617")).toEqual({
			container: 42617,
			host: 3000,
			exposed: true,
		});
		expect(parseComposePort("127.0.0.1:80:8080/tcp")).toMatchObject({ container: 8080, host: 80 });
		expect(parseComposePort("9000")).toMatchObject({ container: 9000, host: undefined });
	});
});

describe("buildStackIR", () => {
	it("describes the default OpenClaw stack without compose specifics", () => {
		const input = baseInput();
		const ir = buildStackIR(resolveFor(input), input);

		expect(ir.agent?.frameworkId).toBe("openclaw");
		expect(ir.agent?.image).toBe("ghcr.io/openclaw/openclaw:latest");
		expect(agentPrimaryPort(ir)).toBe(18789);
		expect(ir.services.map((s) => s.id)).toEqual(expect.arrayContaining(["postgresql", "qdrant"]));
		expect(JSON.stringify(ir)).not.toContain("${");
	});

	it("never carries secret values", () => {
		const input = baseInput();
		const ir = buildStackIR(resolveFor(input), input);
		const allEnv = [ir.agent, ...ir.services].flatMap((x) => x?.env ?? []);
		for (const e of allEnv.filter((e) => e.secret)) expect(e.value).toBe("");
	});

	it.each(getAllFrameworks().map((fw) => fw.id))("builds an agent entry for %s", (id) => {
		const input = baseInput({ primaryFramework: id as GenerationInput["primaryFramework"] });
		const ir = buildStackIR(resolveFor(input), input);
		expect(ir.agent?.frameworkId).toBe(id);
		expect(ir.agent?.providerEnvKeys.length).toBeGreaterThanOrEqual(0);
	});

	it("turns compose CMD health checks into runnable shell commands", () => {
		const input = baseInput({ primaryFramework: "hermes" });
		const ir = buildStackIR(resolveFor(input), input);
		expect(ir.agent?.healthCheck?.command).toBe("curl -sf http://localhost:8642/health");
	});
});
