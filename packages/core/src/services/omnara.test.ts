import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack } from "../addon-stack.js";
import { generate } from "../generate.js";
import type { GenerationInput } from "../types.js";

type Svc = {
	image?: string;
	restart?: string;
	depends_on?: Record<string, { condition: string }>;
	volumes?: string[];
	environment?: Record<string, string>;
	entrypoint?: string;
};

function omnaraStack() {
	const input = {
		projectName: "om",
		services: ["omnara"],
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
		hardened: true,
	} as GenerationInput;
	const files = generate(input).files;
	const services: Record<string, Svc> = {};
	for (const [path, content] of Object.entries(files)) {
		if (!/^docker-compose(\.[\w-]+)?\.yml$/.test(path) || path.includes("override")) continue;
		Object.assign(services, (parse(content) as { services?: Record<string, Svc> })?.services ?? {});
	}
	return { files, services };
}

describe("omnara", () => {
	const { files, services } = omnaraStack();

	it("brings in every component, pinned to one release", () => {
		for (const id of [
			"omnara",
			"omnara-api",
			"omnara-worker",
			"omnara-maintenance",
			"omnara-web",
			"omnara-migrate",
		]) {
			expect(services[id]?.image, id).toMatch(
				/^ghcr\.io\/omnara-ai\/omnara-[a-z]+:v\d+\.\d+\.\d+$/,
			);
		}
		expect(services["omnara-postgres"]?.image).toBe("postgres:18-alpine");
	});

	it("runs migrations and bucket setup once, and makes the app wait for them", () => {
		expect(services["omnara-migrate"]?.restart).toBe("no");
		expect(services["omnara-blobs-init"]?.restart).toBe("no");
		expect(services["omnara-api"]?.depends_on).toMatchObject({
			"omnara-migrate": { condition: "service_completed_successfully" },
			"omnara-blobs-init": { condition: "service_completed_successfully" },
			"omnara-valkey": { condition: "service_healthy" },
		});
		expect(services["omnara-migrate"]?.depends_on?.["omnara-postgres"]?.condition).toBe(
			"service_healthy",
		);
	});

	it("writes the gateway config and mounts it", () => {
		expect(files["omnara/gateway.nginx.conf"]).toContain("http://omnara-api:8080");
		expect(files["omnara/gateway.nginx.conf"]).toContain("http://omnara-web:8080");
		expect(services.omnara?.volumes).toContain(
			"./omnara/gateway.nginx.conf:/etc/nginx/conf.d/default.conf:ro",
		);
	});

	it("generates secrets in the formats Omnara validates", () => {
		const env = files[".env"] ?? "";
		const ring = /^OMNARA_SECRET_ENCRYPTION_KEYS='(.*)'$/m.exec(env)?.[1] ?? "";
		const parsed = JSON.parse(ring) as Record<string, string>;
		expect(Buffer.from(parsed.k1 ?? "", "base64")).toHaveLength(32);
		const signing = /^OMNARA_SKILL_DOWNLOAD_SIGNING_KEY=(.*)$/m.exec(env)?.[1] ?? "";
		expect(Buffer.from(signing, "base64")).toHaveLength(32);
		expect(env).toMatch(/^OMNARA_DB_PASSWORD=[0-9a-f]{48}$/m);
		expect(services["omnara-api"]?.environment?.OMNARA_DATABASE_URL).toContain(
			"${OMNARA_DB_PASSWORD}",
		);
	});

	it("ships the gateway config with clawexa addon stacks", () => {
		const result = generateAddonStack({ instanceId: "x1", services: ["omnara"] } as never);
		expect(result.metadata.skippedServices.map((s) => s.serviceId)).not.toContain("omnara");
		expect(result.additionalFiles["omnara/gateway.nginx.conf"]).toContain("omnara-api:8080");
		expect(result.composeOverride).toContain("service_completed_successfully");
	});
});
