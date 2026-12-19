import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { generate } from "../generate.js";
import { parseDotenv } from "../targets/kubernetes/interpolate.js";
import type { GenerationInput } from "../types.js";

function stack(services: string[]) {
	const files = generate({
		projectName: "s",
		services,
		skillPacks: [],
		aiProviders: [],
		proxy: "none",
		generateSecrets: true,
		openclawVersion: "latest",
		deployTarget: "local",
	} as unknown as GenerationInput).files;
	const svcs: Record<string, { volumes?: string[]; environment?: Record<string, string> }> = {};
	for (const [p, c] of Object.entries(files)) {
		if (/^docker-compose(\.[\w-]+)?\.yml$/.test(p)) {
			Object.assign(svcs, (parse(c) as { services?: object }).services ?? {});
		}
	}
	return { files, svcs, env: Object.fromEntries(parseDotenv(files[".env"] ?? "")) };
}

describe("per-service MySQL and MariaDB databases", () => {
	it("creates Mautic's and RAGFlow's users in MySQL with the passwords they log in with", () => {
		const { files, svcs, env } = stack(["mautic", "ragflow"]);
		const script = files["mysql/init-databases.sh"] ?? "";
		expect(script).toContain('create_db_and_user "mautic" "mautic" "${MAUTIC_DB_PASSWORD:?}"');
		expect(script).toContain('create_db_and_user "ragflow" "ragflow" "${MYSQL_PASSWORD:?}"');
		expect(svcs.mysql?.volumes).toContain(
			"./mysql/init-databases.sh:/docker-entrypoint-initdb.d/init-databases.sh:ro",
		);
		expect(svcs.mysql?.environment?.MAUTIC_DB_PASSWORD).toBe("${MAUTIC_DB_PASSWORD}");
		expect(env.MAUTIC_DB_PASSWORD).toMatch(/^\w{16,}$/);
	});

	it("creates Appwrite's and PhotoPrism's users in MariaDB, matching their own settings", () => {
		const { files, env, svcs } = stack(["appwrite", "photoprism"]);
		const script = files["mariadb/init-databases.sh"] ?? "";
		expect(script).toContain("mariadb --protocol=socket -uroot");
		expect(env._APP_DB_PASS).toBe(env.APPWRITE_DB_PASSWORD);
		expect(env.PHOTOPRISM_DATABASE_PASSWORD).toBe(env.PHOTOPRISM_DB_PASSWORD);
		expect(svcs.mariadb).toBeDefined(); // PhotoPrism requires it now
	});

	it("writes nothing when no service needs its own database", () => {
		const { files, svcs } = stack(["mysql"]);
		expect(files["mysql/init-databases.sh"]).toBeUndefined();
		expect(svcs.mysql?.volumes?.some((v) => v.includes("init-databases"))).toBe(false);
	});
});
