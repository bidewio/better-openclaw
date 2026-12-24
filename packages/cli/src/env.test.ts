import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateEnvironmentFiles, getEnvironmentById } from "@better-openclaw/core";
import { describe, expect, it } from "vitest";
import {
	checkEnvironment,
	createBaseline,
	type EnvRunner,
	errorDetail,
	resetEnvironment,
	seedEnvironment,
} from "./env.js";

function stack(id = "data-analyst") {
	const dir = mkdtempSync(join(tmpdir(), "boc-env-"));
	const env = getEnvironmentById(id);
	if (!env) throw new Error("missing");
	for (const [p, c] of Object.entries(generateEnvironmentFiles(env))) {
		mkdirSync(join(dir, p, ".."), { recursive: true });
		writeFileSync(join(dir, p), c);
	}
	mkdirSync(join(dir, "openclaw", "workspace"), { recursive: true });
	writeFileSync(join(dir, "openclaw", "workspace", "notes.md"), "before\n");
	return dir;
}

/** A fake docker: records calls and answers the queries the code makes. */
function fakeDocker(dir: string, answers: (sql: string) => string = () => "t\n") {
	const calls: { args: string[]; input?: string }[] = [];
	const run: EnvRunner = (_cmd, args, opts) => {
		calls.push({ args, input: opts?.input });
		if (args[0] === "compose" && args[1] === "config") {
			return JSON.stringify({
				name: "envtest",
				services: {
					"openclaw-gateway": {
						volumes: [
							{ type: "bind", source: join(dir, "openclaw", "workspace") },
							{ type: "bind", source: join(dir, "openclaw", "config.json"), read_only: true },
						],
					},
				},
			});
		}
		if (args[0] === "volume" && args[1] === "ls") return "envtest_postgres-data\tpostgres-data\n";
		if (args[0] === "compose" && args[1] === "ps") return "postgresql\nopenclaw-gateway\n";
		if (args[0] === "compose" && args[1] === "exec") return answers(opts?.input ?? "");
		return "";
	};
	return { run, calls };
}

describe("env commands", () => {
	it("seeds through psql in one transaction", () => {
		const dir = stack();
		const { run, calls } = fakeDocker(dir);
		expect(seedEnvironment(dir, run)).toBe(1);
		const exec = calls.find((c) => c.args[1] === "exec");
		expect(exec?.args.slice(0, 4)).toEqual(["compose", "exec", "-T", "postgresql"]);
		expect(exec?.args.at(-1)).toContain("--single-transaction");
		expect(exec?.input).toContain("CREATE TABLE shop.customers");
	});

	it("baseline copies volumes and writable directories, then restarts what was running", () => {
		const dir = stack();
		const { run, calls } = fakeDocker(dir);
		const b = createBaseline(dir, run);
		expect(b.volumes).toEqual([
			{
				key: "postgres-data",
				name: "envtest_postgres-data",
				copy: "envtest_postgres-data.baseline",
			},
		]);
		expect(b.paths).toEqual(["openclaw/workspace"]);
		const verbs = calls.map((c) => c.args.slice(0, 2).join(" "));
		expect(verbs.indexOf("compose stop")).toBeLessThan(verbs.indexOf("run --rm"));
		expect(verbs.at(-1)).toBe("compose start");
	});

	it("reset restores the baseline and waits for health", () => {
		const dir = stack();
		const { run, calls } = fakeDocker(dir);
		createBaseline(dir, run);
		writeFileSync(join(dir, "openclaw", "workspace", "notes.md"), "agent was here\n");
		calls.length = 0;
		const r = resetEnvironment(dir, { run });
		expect(readFileSync(join(dir, "openclaw", "workspace", "notes.md"), "utf8")).toBe("before\n");
		const copy = calls.find((c) => c.args[0] === "run");
		expect(copy?.args).toContain("envtest_postgres-data.baseline:/from:ro");
		expect(copy?.args).toContain("envtest_postgres-data:/to");
		expect(calls.at(-1)?.args.slice(0, 4)).toEqual(["compose", "up", "-d", "--wait"]);
		expect(r.seconds).toBeGreaterThanOrEqual(0);
	});

	it("scores tasks: a check passes only when its query returns true", () => {
		const dir = stack();
		const { run } = fakeDocker(dir, (sql) => (sql.includes("top-customer") ? "t\n" : "f\n"));
		const r = checkEnvironment(dir, [], run);
		expect(r.total).toBe(3);
		expect(r.passed).toBe(1);
		expect(r.tasks.find((t) => t.id === "top-customer")?.passed).toBe(true);
		expect(() => checkEnvironment(dir, ["nope"], run)).toThrow(/Unknown task/);
	});

	it("scores exec checks by exit status", () => {
		const dir = stack("oncall-database");
		const calls: string[][] = [];
		const run: EnvRunner = (_cmd, args) => {
			calls.push(args);
			const joined = args.join(" ");
			// The login works; the insert probe fails like the seeded incident.
			if (joined.includes("INSERT INTO ops.events")) {
				throw Object.assign(new Error("exit 1"), {
					stderr: "duplicate key value violates unique constraint",
				});
			}
			return "t\n";
		};
		const r = checkEnvironment(dir, ["app-login", "event-inserts"], run);
		expect(r.tasks.find((t) => t.id === "app-login")?.passed).toBe(true);
		const inserts = r.tasks.find((t) => t.id === "event-inserts");
		expect(inserts?.passed).toBe(false);
		expect(inserts?.checks[0]?.error).toMatch(/duplicate key/);
		// Exec checks run their own command in the service, not psql's stdin.
		expect(
			calls.some((a) => a.slice(0, 4).join(" ") === "compose exec -T postgresql" && a[4] === "sh"),
		).toBe(true);
	});

	it("refuses to reset without a baseline", () => {
		const dir = stack();
		const { run } = fakeDocker(dir);
		expect(() => resetEnvironment(dir, { run })).toThrow(/No baseline/);
	});
});

describe("errorDetail", () => {
	it("drops Docker Compose warnings and keeps what the command said", () => {
		const err = Object.assign(new Error("exit 1"), {
			stderr:
				'time="2026-12-18T18:26:09Z" level=warning msg="The \\"GROQ_API_KEY\\" variable is not set."\npsql: error: connection refused\n',
		});
		expect(errorDetail(err)).toBe("psql: error: connection refused");
		const quiet = Object.assign(new Error("exit 1"), {
			stderr: 'time="x" level=warning msg="The \\"A\\" variable is not set."\n',
		});
		expect(errorDetail(quiet)).toBe("");
	});
});
