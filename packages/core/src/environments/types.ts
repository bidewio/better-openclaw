import { z } from "zod";

/**
 * Agent test environments: a stack plus seed data, tasks and checks.
 *
 * An environment is a world an agent acts in, with a known starting state
 * (seed), things to do (tasks) and a way to score the result (checks). The
 * CLI seeds it, saves a baseline, resets to that baseline between runs and
 * scores each task.
 */

/** A command run inside a service's container. SQL goes through the service's own client. */
export const EnvStepSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("sql"),
		/** Compose service that runs it (a PostgreSQL service). */
		service: z.string(),
		/** File under env/ holding the SQL. */
		file: z.string().regex(/^[a-z0-9][a-z0-9._/-]*\.sql$/),
	}),
	z.object({
		kind: z.literal("exec"),
		service: z.string(),
		/** Argument vector, run with `docker compose exec -T`. */
		command: z.array(z.string()).min(1),
		/** File under env/ fed to the command's standard input (an email, a fixture). */
		stdin: z
			.string()
			.regex(/^[a-z0-9][a-z0-9._/-]*$/)
			.optional(),
	}),
]);
export type EnvStep = z.infer<typeof EnvStepSchema>;

/**
 * How a task is scored. An `sql` check passes when its query returns exactly `t`
 * (PostgreSQL true); an `exec` check passes when its command exits 0, which tests
 * behaviour (can the app log in, does an insert work) rather than settings.
 */
export const EnvCheckSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("sql"),
		service: z.string(),
		/** A single SELECT returning one boolean. */
		query: z.string().min(1),
	}),
	z.object({
		kind: z.literal("exec"),
		service: z.string(),
		/** Argument vector, run with `docker compose exec -T`. */
		command: z.array(z.string()).min(1),
	}),
]);
export type EnvCheck = z.infer<typeof EnvCheckSchema>;

export const EnvTaskSchema = z.object({
	id: z.string().regex(/^[a-z0-9-]+$/),
	/** What the agent is asked to do, as it would be asked. */
	prompt: z.string().min(1),
	checks: z.array(EnvCheckSchema).min(1),
});
export type EnvTask = z.infer<typeof EnvTaskSchema>;

export const AgentEnvironmentSchema = z.object({
	id: z.string().regex(/^[a-z0-9-]+$/),
	name: z.string().min(1),
	description: z.string(),
	services: z.array(z.string()).min(1),
	skillPacks: z.array(z.string()).default([]),
	/** Files written under env/, by relative path. */
	files: z.record(z.string(), z.string()),
	seed: z.array(EnvStepSchema),
	tasks: z.array(EnvTaskSchema).min(1),
});
export type AgentEnvironment = z.infer<typeof AgentEnvironmentSchema>;

/** The machine-readable part of an environment, written to env/environment.json for the CLI. */
export interface EnvironmentManifest {
	id: string;
	name: string;
	seed: EnvStep[];
	tasks: EnvTask[];
}
