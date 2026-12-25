import { describe, expect, it } from "vitest";
import { getAllServices } from "./registry.js";

// On first start the Postgres, MySQL and MariaDB images run a temporary server
// that listens on the Unix socket only, then restart. A check over the socket
// passes against it, and whatever waits for "healthy" gets connection refused.
describe("database readiness checks", () => {
	const checks = getAllServices()
		.map((s) => [s.id, s.healthcheck?.test ?? ""] as const)
		.filter(([, test]) => /\b(pg_isready|mysqladmin|mariadb-admin)\b/.test(test));

	it("covers the catalog's databases", () => {
		expect(checks.map(([id]) => id)).toEqual(
			expect.arrayContaining(["postgresql", "mysql", "mariadb", "timescaledb"]),
		);
	});

	it.each(checks)("%s is checked over TCP, not the Unix socket", (_id, test) => {
		expect(test).toMatch(/-h 127\.0\.0\.1\b/);
	});
});
