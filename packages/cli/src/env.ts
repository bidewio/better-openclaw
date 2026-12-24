import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { EnvironmentManifest, EnvStep } from "@better-openclaw/core";
import { z } from "zod";
import { composeProject, projectVolumes, SNAPSHOT_IMAGE } from "./snapshots.js";

/**
 * Agent test environments: seed a stack, save its starting state, score tasks,
 * and reset to the starting state between runs.
 *
 * The baseline is an uncompressed copy of every named volume in a second
 * Docker volume (and of every writable bind-mounted directory under .boc/env),
 * so a reset is a local copy, not an archive extraction.
 */

export type EnvRunner = (
	cmd: string,
	args: string[],
	opts?: { cwd?: string; input?: string },
) => string;

export const defaultEnvRunner: EnvRunner = (cmd, args, opts) =>
	execFileSync(cmd, args, {
		cwd: opts?.cwd,
		input: opts?.input,
		encoding: "utf8",
		stdio: [opts?.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
		maxBuffer: 64 * 1024 * 1024,
	});

const BASELINE_DIR = ".boc/env";

const BaselineSchema = z.object({
	createdAt: z.string(),
	project: z.string(),
	volumes: z.array(z.object({ key: z.string(), name: z.string(), copy: z.string() })),
	/** Writable bind-mounted directories, relative to the stack. */
	paths: z.array(z.string()),
});
export type Baseline = z.infer<typeof BaselineSchema>;

/**
 * What a failed command said, without Docker Compose's own warnings (an unset
 * API key in `.env` prints one per variable on every `compose exec`).
 */
export function errorDetail(err: unknown): string {
	const raw =
		err instanceof Error && "stderr" in err
			? String((err as { stderr: unknown }).stderr)
			: String(err);
	return raw
		.split("\n")
		.filter((line) => !/level=warning msg=/.test(line))
		.join("\n")
		.trim();
}

export function readManifest(dir: string): EnvironmentManifest {
	const path = join(resolve(dir), "env", "environment.json");
	if (!existsSync(path)) {
		throw new Error(
			`No agent environment in ${dir}: generate with --environment <id> (see \`env list\`).`,
		);
	}
	return JSON.parse(readFileSync(path, "utf8")) as EnvironmentManifest;
}

/** psql inside a PostgreSQL service container, with that container's own user and database. */
const PSQL = 'exec psql -v ON_ERROR_STOP=1 -X -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"';

function runStep(dir: string, step: EnvStep, run: EnvRunner): void {
	if (step.kind === "sql") {
		const sql = readFileSync(join(resolve(dir), "env", step.file), "utf8");
		run(
			"docker",
			["compose", "exec", "-T", step.service, "sh", "-c", `${PSQL} --single-transaction`],
			{
				cwd: dir,
				input: sql,
			},
		);
		return;
	}
	run("docker", ["compose", "exec", "-T", step.service, ...step.command], {
		cwd: dir,
		...(step.stdin ? { input: readFileSync(join(resolve(dir), "env", step.stdin), "utf8") } : {}),
	});
}

export function seedEnvironment(dir: string, run: EnvRunner = defaultEnvRunner): number {
	const manifest = readManifest(dir);
	for (const [i, step] of manifest.seed.entries()) {
		try {
			runStep(dir, step, run);
		} catch (err) {
			const detail = errorDetail(err);
			throw new Error(
				`Seed step ${i + 1} (${step.kind} on ${step.service}) failed. Already seeded? Use \`env reset\` instead.\n${detail.trim()}`,
			);
		}
	}
	return manifest.seed.length;
}

/** Writable bind mounts inside the stack directory, as compose resolves them. */
export function writableBindPaths(dir: string, run: EnvRunner = defaultEnvRunner): string[] {
	const root = resolve(dir);
	const config = JSON.parse(
		run("docker", ["compose", "config", "--format", "json"], { cwd: dir }),
	) as {
		services?: Record<
			string,
			{ volumes?: { type?: string; source?: string; read_only?: boolean }[] }
		>;
	};
	const paths = new Set<string>();
	for (const svc of Object.values(config.services ?? {})) {
		for (const v of svc.volumes ?? []) {
			if (v.type !== "bind" || v.read_only || !v.source) continue;
			const rel = relative(root, v.source);
			if (!rel || rel.startsWith("..") || rel.startsWith(sep) || rel.startsWith(".boc")) continue;
			if (existsSync(join(root, rel))) paths.add(rel);
		}
	}
	return [...paths].sort();
}

function runningServices(dir: string, run: EnvRunner): string[] {
	return run("docker", ["compose", "ps", "--services", "--status", "running"], { cwd: dir })
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean);
}

/** Replace `to`'s contents with `from`'s, inside a throwaway container. */
function copyVolume(from: string, to: string, run: EnvRunner): void {
	run("docker", [
		"run",
		"--rm",
		"-v",
		`${from}:/from:ro`,
		"-v",
		`${to}:/to`,
		SNAPSHOT_IMAGE,
		"sh",
		"-c",
		"find /to -mindepth 1 -maxdepth 1 -exec rm -rf {} + && cp -a /from/. /to/",
	]);
}

export function createBaseline(dirArg: string, run: EnvRunner = defaultEnvRunner): Baseline {
	const dir = resolve(dirArg);
	const project = composeProject(dir, run);
	const volumes = projectVolumes(project, run);
	const paths = writableBindPaths(dir, run);
	const running = runningServices(dir, run);
	if (running.length) run("docker", ["compose", "stop", ...running], { cwd: dir });
	try {
		const copies = volumes.map((v) => {
			const copy = `${v.name}.baseline`;
			run("docker", [
				"volume",
				"create",
				"--label",
				`com.better-openclaw.baseline-of=${v.name}`,
				copy,
			]);
			copyVolume(v.name, copy, run);
			return { key: v.key, name: v.name, copy };
		});
		const store = join(dir, BASELINE_DIR, "baseline");
		rmSync(store, { recursive: true, force: true });
		for (const p of paths)
			cpSync(join(dir, p), join(store, p), { recursive: true, preserveTimestamps: true });
		const baseline: Baseline = {
			createdAt: new Date().toISOString(),
			project,
			volumes: copies,
			paths,
		};
		mkdirSync(join(dir, BASELINE_DIR), { recursive: true });
		writeFileSync(
			join(dir, BASELINE_DIR, "baseline.json"),
			`${JSON.stringify(baseline, null, 2)}\n`,
		);
		return baseline;
	} finally {
		if (running.length) run("docker", ["compose", "start", ...running], { cwd: dir });
	}
}

export function readBaseline(dir: string): Baseline {
	const path = join(resolve(dir), BASELINE_DIR, "baseline.json");
	if (!existsSync(path)) throw new Error("No baseline yet: run `env baseline` after seeding.");
	return BaselineSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

/** Put every volume and writable directory back to the baseline, then start what was running and wait for it. */
export function resetEnvironment(
	dirArg: string,
	opts: { run?: EnvRunner; waitTimeout?: number } = {},
): { baseline: Baseline; seconds: number } {
	const started = Date.now();
	const dir = resolve(dirArg);
	const run = opts.run ?? defaultEnvRunner;
	const baseline = readBaseline(dir);
	const project = composeProject(dir, run);
	if (project !== baseline.project) {
		throw new Error(
			`The baseline belongs to compose project "${baseline.project}", not "${project}".`,
		);
	}
	// Bring back what was running (all of it when nothing was).
	const running = runningServices(dir, run);
	run("docker", ["compose", "stop"], { cwd: dir });
	for (const v of baseline.volumes) copyVolume(v.copy, v.name, run);
	const store = join(dir, BASELINE_DIR, "baseline");
	for (const p of baseline.paths) {
		rmSync(join(dir, p), { recursive: true, force: true });
		cpSync(join(store, p), join(dir, p), { recursive: true, preserveTimestamps: true });
	}
	run(
		"docker",
		[
			"compose",
			"up",
			"-d",
			"--wait",
			"--wait-timeout",
			String(opts.waitTimeout ?? 600),
			...running,
		],
		{
			cwd: dir,
		},
	);
	return { baseline, seconds: (Date.now() - started) / 1000 };
}

export interface CheckResult {
	environment: string;
	score: number;
	passed: number;
	total: number;
	tasks: { id: string; passed: boolean; checks: { passed: boolean; error?: string }[] }[];
}

/** Score tasks: each check's query must return true, or its command exit 0. */
export function checkEnvironment(
	dir: string,
	taskIds: string[] = [],
	run: EnvRunner = defaultEnvRunner,
): CheckResult {
	const manifest = readManifest(dir);
	const unknown = taskIds.filter((id) => !manifest.tasks.some((t) => t.id === id));
	if (unknown.length) throw new Error(`Unknown task(s): ${unknown.join(", ")}`);
	const tasks = manifest.tasks.filter((t) => taskIds.length === 0 || taskIds.includes(t.id));
	const results = tasks.map((t) => {
		const checks = t.checks.map((c) => {
			try {
				if (c.kind === "exec") {
					// Passing means exiting 0; a non-zero exit throws and lands below.
					run("docker", ["compose", "exec", "-T", c.service, ...c.command], { cwd: dir });
					return { passed: true };
				}
				const out = run("docker", ["compose", "exec", "-T", c.service, "sh", "-c", `${PSQL} -tA`], {
					cwd: dir,
					input: `${c.query};\n`,
				});
				return { passed: out.trim() === "t" };
			} catch (err) {
				// An exec check that exits non-zero has simply not passed yet; only
				// say more when the command printed an error of its own.
				const msg = errorDetail(err).split("\n")[0];
				return msg ? { passed: false, error: msg } : { passed: false };
			}
		});
		return { id: t.id, passed: checks.every((c) => c.passed), checks };
	});
	const passed = results.filter((r) => r.passed).length;
	return {
		environment: manifest.id,
		score: results.length ? passed / results.length : 0,
		passed,
		total: results.length,
		tasks: results,
	};
}
