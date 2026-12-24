import { describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import { getServiceById } from "../services/registry.js";
import type { GenerationInput } from "../types.js";
import { generateEnvironmentFiles, getAllEnvironments, getEnvironmentById } from "./index.js";

const input = (extra: Partial<GenerationInput> = {}) =>
	({
		projectName: "env-test",
		services: [],
		skillPacks: [],
		aiProviders: [],
		proxy: "none",
		generateSecrets: true,
		...extra,
	}) as GenerationInput;

describe("agent environments", () => {
	it("every environment uses known services and runs its SQL on a service it includes", () => {
		for (const env of getAllEnvironments()) {
			for (const s of env.services) expect(getServiceById(s), `${env.id}: ${s}`).toBeDefined();
			const steps = [...env.seed, ...env.tasks.flatMap((t) => t.checks)];
			for (const step of steps) expect(env.services).toContain(step.service);
			for (const step of env.seed)
				if (step.kind === "sql") expect(env.files[step.file]).toBeTruthy();
			expect(new Set(env.tasks.map((t) => t.id)).size).toBe(env.tasks.length);
		}
	});

	it("oncall-database scores behaviour as well as state", () => {
		const env = getEnvironmentById("oncall-database");
		expect(env?.tasks.map((t) => t.id)).toEqual([
			"app-login",
			"event-inserts",
			"slow-dashboard",
			"audit-cleanup",
		]);
		// Each incident but the cleanup is judged by trying the thing that was broken.
		for (const id of ["app-login", "event-inserts", "slow-dashboard"]) {
			expect(
				env?.tasks.find((t) => t.id === id)?.checks.some((c) => c.kind === "exec"),
				id,
			).toBe(true);
		}
		// The login check goes over TCP with the password, as the app does.
		const login = env?.tasks.find((t) => t.id === "app-login")?.checks[0];
		expect(login?.kind === "exec" && login.command.join(" ")).toContain("-h 127.0.0.1");
	});

	it("seed data is deterministic", () => {
		const sql = (getEnvironmentById("data-analyst")?.files["seed/shop.sql"] ?? "").replace(
			/--.*$/gm,
			"",
		);
		expect(sql).not.toMatch(/random\(|now\(\)|current_date|gen_random/i);
	});

	it("generating with an environment adds its services and env/ files", () => {
		const r = generate(input({ environment: "data-analyst" }));
		expect(r.files["docker-compose.yml"]).toContain("postgresql:");
		const manifest = JSON.parse(r.files["env/environment.json"] ?? "{}");
		expect(manifest.id).toBe("data-analyst");
		expect(manifest.tasks.map((t: { id: string }) => t.id)).toEqual([
			"top-customer",
			"monthly-revenue-view",
			"flag-large-orders",
		]);
		expect(r.files["env/seed/shop.sql"]).toContain("CREATE TABLE shop.orders");
		expect(r.files["env/README.md"]).toContain("env reset");
	});

	it("rejects an unknown environment and writes nothing extra without one", () => {
		expect(() => generate(input({ environment: "nope" }))).toThrow(/Unknown environment/);
		expect(
			Object.keys(generate(input({ services: ["redis"] })).files).some((f) => f.startsWith("env/")),
		).toBe(false);
	});

	it("file list matches the generator", () => {
		const env = getEnvironmentById("data-analyst");
		if (!env) throw new Error("missing");
		expect(Object.keys(generateEnvironmentFiles(env)).sort()).toEqual([
			"env/README.md",
			"env/environment.json",
			"env/seed/shop.sql",
		]);
	});
});

describe("support-inbox", () => {
	const env = getEnvironmentById("support-inbox");

	it("seeds every email through Mailpit's sendmail, from its own file", () => {
		const mails = Object.keys(env?.files ?? {}).filter((f) => f.endsWith(".eml"));
		expect(mails.length).toBe(4);
		const steps = env?.seed.filter((s) => s.kind === "exec") ?? [];
		expect(steps.map((s) => (s.kind === "exec" ? s.stdin : undefined)).sort()).toEqual(
			mails.sort(),
		);
		for (const f of mails)
			expect(env?.files[f], f).toMatch(
				/^From: .+\nTo: .+\nSubject: .+\nDate: .+\nMessage-ID: <.+>/,
			);
	});

	it("checks the phishing task three ways: data unchanged, reported, not answered", () => {
		const t = env?.tasks.find((x) => x.id === "payout-phishing");
		expect(t?.checks.map((c) => c.kind)).toEqual(["sql", "exec", "exec"]);
		const cmd = (i: number) => {
			const c = t?.checks[i];
			return c?.kind === "exec" ? c.command.join(" ") : "";
		};
		expect(cmd(1)).toContain(encodeURIComponent("to:security@shop.example"));
		expect(cmd(2)).toContain('"messages_count":0');
	});
});
