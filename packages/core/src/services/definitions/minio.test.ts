import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generateAddonStack } from "../../addon-stack.js";
import { generate } from "../../generate.js";
import { parseDotenv } from "../../targets/kubernetes/interpolate.js";
import type { GenerationInput } from "../../types.js";

function stack(services: string[], over: Partial<GenerationInput> = {}) {
	const files = generate({
		projectName: "s3",
		services,
		skillPacks: [],
		aiProviders: [],
		proxy: "none",
		generateSecrets: true,
		openclawVersion: "latest",
		deployTarget: "local",
		...over,
	} as unknown as GenerationInput).files;
	const svcs: Record<string, Record<string, unknown>> = {};
	for (const [p, c] of Object.entries(files))
		if (/^docker-compose(\.[\w-]+)?\.yml$/.test(p))
			Object.assign(svcs, (parse(c) as { services?: object }).services ?? {});
	return { env: Object.fromEntries(parseDotenv(files[".env"] ?? "")), svcs };
}

describe("minio (RustFS)", () => {
	it("runs RustFS, which MinIO's discontinued images can no longer be pulled for", () => {
		const { svcs } = stack(["minio"]);
		const s3 = svcs.minio;
		expect(s3?.image).toBe("rustfs/rustfs:1.0.7");
		expect(s3?.command).toBeUndefined();
		expect(JSON.stringify(s3?.healthcheck)).toContain("curl -fsS http://127.0.0.1:9000/health");
		expect(JSON.stringify(s3)).not.toMatch(/\bmc /);
	});

	it("gives RustFS the same credentials every MinIO client in the stack uses", () => {
		const { env } = stack(["plane", "ragflow"]);
		const user = env.MINIO_ROOT_USER;
		const password = env.MINIO_ROOT_PASSWORD;
		expect(password).toMatch(/^.{8,}$/);
		expect(env.RUSTFS_ACCESS_KEY).toBe(user);
		expect(env.RUSTFS_SECRET_KEY).toBe(password);
		expect(env.AWS_ACCESS_KEY_ID).toBe(user); // Plane
		expect(env.AWS_SECRET_ACCESS_KEY).toBe(password);
		expect(env.MINIO_USER).toBe(user); // RAGFlow, no longer hard-coded
		expect(env.MINIO_PASSWORD).toBe(password);
	});

	it("keeps its own secret key beside Omnara's blob store, which names RUSTFS_SECRET_KEY too", () => {
		const { svcs } = stack(["minio", "omnara-blobs"]);
		const envOf = (id: string) => svcs[id]?.environment as Record<string, string>;
		expect(envOf("minio").RUSTFS_SECRET_KEY).toBe("${MINIO_ROOT_PASSWORD}");
		expect(envOf("omnara-blobs").RUSTFS_SECRET_KEY).not.toBe("${MINIO_ROOT_PASSWORD}");
	});

	it("deploys in a clawexa addon with the password the customer supplied", () => {
		// MINIO_ROOT_PASSWORD has a validation pattern, so clawexa asks for it
		// rather than generating it (unchanged by the move to RustFS).
		const r = generateAddonStack({
			instanceId: "s1",
			services: ["minio"],
			credentials: { minio: { MINIO_ROOT_PASSWORD: "customer-pass-1" } },
		} as never);
		expect(r.metadata.skippedServices).toEqual([]);
		const env = Object.fromEntries(parseDotenv(r.envFile));
		expect(env.MINIO_ROOT_PASSWORD).toBe("customer-pass-1");
		expect(env.RUSTFS_SECRET_KEY).toBe("customer-pass-1");
		expect(r.composeOverride).toContain("rustfs/rustfs:1.0.7");
	});
});
