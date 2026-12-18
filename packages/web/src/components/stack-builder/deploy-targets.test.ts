import { describe, expect, it } from "vitest";
import { filesForTarget, targetCommand } from "./deploy-targets";

const files = Object.fromEntries(
	[
		"docker-compose.yml",
		"docker-compose.ai.yml",
		"docker-compose.override.yml",
		".env",
		".env.example",
		"cloud-init.yml",
		"kubernetes/install.sh",
		"kubernetes/demo/values.yaml",
		"kubernetes/demo/templates/redis.yaml",
		"terraform/README.md",
		"terraform/server/hetzner/main.tf",
		"openclaw/config/openclaw.json",
	].map((f) => [f, ""]),
);

describe("filesForTarget", () => {
	it("shows each target's own files first, shallow before deep, then the env files", () => {
		expect(filesForTarget(files, "kubernetes")).toEqual([
			"kubernetes/install.sh",
			"kubernetes/demo/values.yaml",
			"kubernetes/demo/templates/redis.yaml",
			".env",
			".env.example",
		]);
		expect(filesForTarget(files, "terraform")).toEqual([
			"cloud-init.yml",
			"terraform/README.md",
			"terraform/server/hetzner/main.tf",
			".env",
			".env.example",
		]);
		expect(filesForTarget(files, "compose")).toEqual([
			"docker-compose.ai.yml",
			"docker-compose.override.yml",
			"docker-compose.yml",
			".env",
			".env.example",
		]);
	});
});

describe("targetCommand", () => {
	const input = {
		projectName: "demo",
		services: ["redis", "postgresql"],
		skillPacks: ["researcher"],
	};

	it("matches the CLI's flags for each target", () => {
		expect(targetCommand(input, "compose")).toBe(
			"npx create-better-openclaw demo --services redis,postgresql --skills researcher --yes",
		);
		expect(targetCommand(input, "kubernetes")).toContain("--deploy kubernetes --yes");
		expect(targetCommand({ ...input, vpsProvider: "hetzner" }, "terraform")).toContain(
			"--deploy terraform --vps-provider hetzner",
		);
	});
});
