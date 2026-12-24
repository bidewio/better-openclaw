import { describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import { getAllPresets } from "../presets/registry.js";
import type { GenerationInput } from "../types.js";

function gen(over: Partial<GenerationInput> = {}) {
	const p = getAllPresets().find((x) => x.id === "minimal");
	return generate({
		projectName: "demo",
		services: p?.services ?? [],
		skillPacks: p?.skillPacks ?? [],
		aiProviders: [],
		proxy: "caddy",
		domain: "example.com",
		generateSecrets: true,
		openclawVersion: "latest",
		deployTarget: "terraform",
		...over,
	} as unknown as GenerationInput).files;
}

const resolveFrom = (dir: string, rel: string) => {
	const parts = dir.split("/");
	for (const seg of rel.split("/")) {
		if (seg === "..") parts.pop();
		else parts.push(seg);
	}
	return parts.join("/");
};

describe("Terraform target", () => {
	it("emits a server module per provider and a cluster module where there's managed Kubernetes", () => {
		const files = gen();
		for (const p of ["hetzner", "digitalocean", "linode"]) {
			for (const f of ["versions.tf", "variables.tf", "main.tf", "outputs.tf"]) {
				expect(files[`terraform/server/${p}/${f}`], `${p}/${f}`).toBeDefined();
			}
		}
		expect(files["terraform/cluster/digitalocean/main.tf"]).toContain(
			"digitalocean_kubernetes_cluster",
		);
		expect(files["terraform/cluster/linode/main.tf"]).toContain("linode_lke_cluster");
		// LKE hands out its kubeconfig base64-encoded.
		expect(files["terraform/cluster/linode/main.tf"]).toContain(
			"base64decode(linode_lke_cluster.stack.kubeconfig)",
		);
		expect(Object.keys(files).some((f) => f.startsWith("terraform/cluster/hetzner/"))).toBe(false);
		expect(files["terraform/README.md"]).toContain("Linode Kubernetes Engine");
		expect(files["terraform/README.md"]).toContain("tofu apply");
		expect(files["terraform/.gitignore"]).toMatch(/\*\.tfstate/);
	});

	it("points at files that exist in the stack", () => {
		const files = gen();
		const server = files["terraform/server/hetzner/main.tf"] ?? "";
		const userData = server.match(/file\("\$\{path\.module\}\/([^"]+)"\)/)?.[1] ?? "";
		expect(files[resolveFrom("terraform/server/hetzner", userData)]).toBeDefined();
		for (const p of ["digitalocean", "linode"]) {
			const cluster = files[`terraform/cluster/${p}/main.tf`] ?? "";
			const installer = cluster.match(/bash \$\{path\.module\}\/(\S+install\.sh)/)?.[1] ?? "";
			expect(resolveFrom(`terraform/cluster/${p}`, installer), p).toBe("kubernetes/install.sh");
		}
		expect(files["kubernetes/install.sh"]).toBeDefined();
	});

	it("opens the proxy's ports, or the agent's when there's no proxy", () => {
		expect(gen()["terraform/server/hetzner/main.tf"]).toMatch(/port\s+= "443"/);
		const bare =
			gen({ proxy: "none", domain: undefined })["terraform/server/hetzner/main.tf"] ?? "";
		expect(bare).toMatch(/port\s+= "18789"/);
		expect(bare).not.toMatch(/port\s+= "443"/);
	});

	it("emits only the chosen provider", () => {
		const files = gen({ vpsProvider: "linode" });
		expect(Object.keys(files).filter((f) => f.startsWith("terraform/server/"))).toEqual(
			expect.arrayContaining(["terraform/server/linode/main.tf"]),
		);
		expect(files["terraform/server/hetzner/main.tf"]).toBeUndefined();
		expect(files["terraform/cluster/linode/main.tf"]).toBeDefined();
		expect(files["terraform/cluster/digitalocean/main.tf"]).toBeUndefined();
	});

	it("says Hetzner has no managed cluster when it's the only provider", () => {
		const files = gen({ vpsProvider: "hetzner" });
		expect(Object.keys(files).some((f) => f.startsWith("terraform/cluster/"))).toBe(false);
		expect(files["terraform/README.md"]).toContain("Hetzner has no managed Kubernetes");
	});

	it("keeps secrets and tokens out of the modules", () => {
		const files = gen();
		const secrets = (files[".env"] ?? "")
			.split("\n")
			.map((l) => l.slice(l.indexOf("=") + 1))
			.filter((v) => /^[0-9a-f]{32,}$/.test(v));
		expect(secrets.length).toBeGreaterThan(0);
		for (const [path, content] of Object.entries(files)) {
			if (!path.startsWith("terraform/")) continue;
			for (const s of secrets) expect(content, path).not.toContain(s);
			expect(content, path).not.toMatch(/variable "(hcloud_|do_|linode_)?token"/);
		}
	});

	it("leaves the cluster out when a service must run on the host", () => {
		const files = gen({ openclawInstallMethod: "direct" } as Partial<GenerationInput>);
		expect(files["terraform/server/hetzner/main.tf"]).toBeDefined();
		expect(files["terraform/cluster/digitalocean/main.tf"]).toBeUndefined();
		expect(files["kubernetes/install.sh"]).toBeUndefined();
	});

	it("refuses ssh, which Terraform can't create", () => {
		expect(() => gen({ vpsProvider: "ssh" })).toThrow(/existing machine/);
	});
});
