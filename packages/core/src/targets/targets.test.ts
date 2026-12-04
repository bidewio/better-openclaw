import { describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import type { StackIR } from "../ir/types.js";
import { generateSandboxTarget } from "./sandbox.js";
import { generateVpsTarget, pickSizeTier } from "./vps.js";

const ir = (overrides: Partial<StackIR> = {}): StackIR => ({
	irVersion: "1",
	projectName: "demo",
	agent: {
		frameworkId: "hermes",
		name: "Hermes Agent",
		runtime: "python",
		image: "ghcr.io/nousresearch/hermes-agent:1.2.0",
		command: "hermes serve",
		ports: [{ container: 8642, host: 8642, exposed: true }],
		env: [
			{ key: "LOG_LEVEL", value: "info", secret: false },
			{ key: "ANTHROPIC_API_KEY", value: "", secret: true },
		],
		providerEnvKeys: ["ANTHROPIC_API_KEY"],
	},
	companions: [],
	services: [],
	aiProviders: ["anthropic"],
	proxy: { type: "none" },
	resources: { estimatedMemoryMB: 3000, gpu: false },
	platform: "linux/amd64",
	...overrides,
});

describe("pickSizeTier", () => {
	it("adds OS headroom and caps at the largest tier", () => {
		expect(pickSizeTier(2000).hetzner).toBe("cpx22");
		expect(pickSizeTier(3500).hetzner).toBe("cpx32");
		expect(pickSizeTier(100_000).hetzner).toBe("cpx42");
	});
});

describe("generateVpsTarget", () => {
	it("emits every provider by default, each using cloud-init.yml", () => {
		const files = generateVpsTarget(ir());
		expect(Object.keys(files).sort()).toEqual([
			"scripts/deploy/README.md",
			"scripts/deploy/digitalocean.sh",
			"scripts/deploy/hetzner.sh",
			"scripts/deploy/linode.sh",
			"scripts/deploy/ssh.sh",
		]);
		expect(files["scripts/deploy/hetzner.sh"]).toContain("--user-data-from-file cloud-init.yml");
		expect(files["scripts/deploy/digitalocean.sh"]).toContain("--user-data-file cloud-init.yml");
		expect(files["scripts/deploy/hetzner.sh"]).toContain("SERVER_TYPE:-cpx22");
	});

	it("emits a single provider when asked", () => {
		const files = generateVpsTarget(ir(), "ssh");
		expect(Object.keys(files).sort()).toEqual([
			"scripts/deploy/README.md",
			"scripts/deploy/ssh.sh",
		]);
		expect(files["scripts/deploy/ssh.sh"]).toContain("rsync -az");
	});
});

describe("generateSandboxTarget", () => {
	it("writes launchers that never embed secret values", () => {
		const files = generateSandboxTarget(ir());
		for (const p of ["e2b", "daytona", "modal"]) {
			const py = files[`sandbox/${p}_launch.py`] ?? "";
			expect(py).toContain('"ghcr.io/nousresearch/hermes-agent:1.2.0"');
			expect(py).toContain('SECRET_KEYS = ["ANTHROPIC_API_KEY"]');
			expect(py).toContain('"LOG_LEVEL": "info"');
		}
		expect(files["sandbox/e2b_launch.py"]).toContain("get_host(PORT)");
		expect(files["sandbox/daytona_launch.py"]).toContain("get_preview_link(PORT)");
		expect(files["sandbox/modal_launch.py"]).toContain("encrypted_ports=[PORT]");
	});

	it("lists companion services that must run elsewhere", () => {
		const files = generateSandboxTarget(
			ir({
				services: [
					{
						id: "postgresql",
						name: "PostgreSQL",
						category: "database",
						image: "postgres:16",
						ports: [],
						env: [],
						volumes: [],
						dependsOn: [],
						gpuRequired: false,
						native: [],
						addedBy: "user",
					},
				],
			}),
			"modal",
		);
		expect(Object.keys(files).sort()).toEqual(["sandbox/README.md", "sandbox/modal_launch.py"]);
		expect(files["sandbox/README.md"]).toContain("PostgreSQL (`postgresql`)");
	});
});

describe("generate() with new deploy targets", () => {
	const input = {
		projectName: "target-e2e",
		services: ["redis"],
		skillPacks: [],
		aiProviders: ["anthropic" as const],
		proxy: "none" as const,
		gpu: false,
		platform: "linux/amd64" as const,
		deployment: "vps" as const,
		generateSecrets: true,
		openclawVersion: "latest",
	};

	it("vps: cloud-init + provisioning scripts + IR", () => {
		const { files } = generate({ ...input, deployTarget: "vps", vpsProvider: "hetzner" } as never);
		expect(files).toHaveProperty("cloud-init.yml");
		expect(files).toHaveProperty("scripts/deploy/hetzner.sh");
		expect(files).toHaveProperty("docker-compose.yml");
		expect(JSON.parse(files["stack.ir.json"] ?? "{}").agent.frameworkId).toBe("openclaw");
	});

	it("sandbox: launchers + IR, compose still generated", () => {
		const { files } = generate({ ...input, deployTarget: "sandbox" } as never);
		expect(files).toHaveProperty("sandbox/e2b_launch.py");
		expect(files).toHaveProperty("stack.ir.json");
		expect(files).not.toHaveProperty("cloud-init.yml");
	});

	it("local: output unchanged (no IR or target files)", () => {
		const { files } = generate(input as never);
		expect(files).not.toHaveProperty("stack.ir.json");
		expect(Object.keys(files).some((f) => f.startsWith("scripts/deploy/"))).toBe(false);
	});
});
