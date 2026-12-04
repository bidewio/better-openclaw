import { describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import type { StackIR } from "../ir/types.js";
import { generateSandboxTarget, getSandboxProviders } from "./sandbox/index.js";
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
	it("registers eleven providers covering image, VM and harness kinds", () => {
		const providers = getSandboxProviders();
		expect(providers.map((p) => p.id)).toEqual([
			"e2b",
			"novita",
			"daytona",
			"modal",
			"vercel",
			"koyeb",
			"beam",
			"tensorlake",
			"northflank",
			"boat",
			"agent37",
		]);
		expect(new Set(providers.map((p) => p.kind))).toEqual(new Set(["image", "vm", "harness"]));
	});

	it("python launchers carry the image and env but never secret values", () => {
		const files = generateSandboxTarget(ir());
		for (const p of [
			"e2b",
			"novita",
			"daytona",
			"modal",
			"vercel",
			"koyeb",
			"beam",
			"tensorlake",
		]) {
			const py = files[`sandbox/${p}_launch.py`] ?? "";
			expect(py, p).toContain('"ghcr.io/nousresearch/hermes-agent:1.2.0"');
			expect(py, p).toContain('SECRET_KEYS = ["ANTHROPIC_API_KEY"]');
			expect(py, p).toContain('"LOG_LEVEL": "info"');
		}
		expect(files["sandbox/e2b_launch.py"]).toContain("get_host(PORT)");
		expect(files["sandbox/novita_launch.py"]).toContain('"E2B_DOMAIN", "sandbox.novita.ai"');
		expect(files["sandbox/novita/e2b.Dockerfile"]).toBe(
			"FROM ghcr.io/nousresearch/hermes-agent:1.2.0\n",
		);
		expect(files["sandbox/daytona_launch.py"]).toContain("get_preview_link(PORT)");
		expect(files["sandbox/modal_launch.py"]).toContain("encrypted_ports=[PORT]");
		expect(files["sandbox/vercel_launch.py"]).toContain("ports=[PORT]");
		expect(files["sandbox/koyeb_launch.py"]).toContain("expose_port(PORT)");
		expect(files["sandbox/beam_launch.py"]).toContain("Image(base_image=IMAGE)");
		expect(files["sandbox/tensorlake_launch.py"]).toContain(
			"import_sandbox_image(IMAGE, registered_name=NAME)",
		);
		expect(files["sandbox/tensorlake_launch.py"]).toContain("sandbox.tensorlake.ai");
		const nf = files["sandbox/northflank_launch.mjs"] ?? "";
		expect(nf).toContain('"ghcr.io/nousresearch/hermes-agent:1.2.0"');
		expect(nf).toContain('internalPort: PORT, public: true, protocol: "HTTP"');
		expect(nf).toContain('["ANTHROPIC_API_KEY"]');
		expect(nf).not.toMatch(/sk-|ANTHROPIC_API_KEY":/);
	});

	it("boat runs the whole stack with docker compose in a VM", () => {
		const files = generateSandboxTarget(ir(), "boat");
		const sh = files["sandbox/boat_launch.sh"] ?? "";
		expect(sh).toContain("boat scp --recursive .");
		expect(sh).toContain("docker compose up -d");
		expect(sh).toContain('boat host "$ID" "$PORT" --public');
		expect(sh).toContain('--type "$TYPE"');
	});

	it("agent37 uses the managed harness template when one exists", () => {
		const hermes = generateSandboxTarget(ir(), "agent37")["sandbox/agent37_launch.sh"] ?? "";
		expect(hermes).toContain("agent37-hermes");
		expect(hermes).not.toContain("/v1/templates");

		const custom =
			generateSandboxTarget(
				ir({ agent: { ...(ir().agent as NonNullable<StackIR["agent"]>), frameworkId: "nanobot" } }),
				"agent37",
			)["sandbox/agent37_launch.sh"] ?? "";
		expect(custom).toContain('"$API/v1/templates"');
		expect(custom).toContain("default_port: $p");
	});

	it("README lists companion services and the platforms not generated yet", () => {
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
		expect(files["sandbox/README.md"]).toContain("Cloudflare Sandbox:");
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
