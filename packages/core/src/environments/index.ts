import { dataAnalystEnvironment } from "./data-analyst.js";
import { oncallDatabaseEnvironment } from "./oncall-database.js";
import { supportInboxEnvironment } from "./support-inbox.js";
import {
	type AgentEnvironment,
	AgentEnvironmentSchema,
	type EnvironmentManifest,
} from "./types.js";

export type { AgentEnvironment, EnvCheck, EnvironmentManifest, EnvStep, EnvTask } from "./types.js";
export { AgentEnvironmentSchema } from "./types.js";

const ENVIRONMENTS: AgentEnvironment[] = [
	dataAnalystEnvironment,
	oncallDatabaseEnvironment,
	supportInboxEnvironment,
].map((e) => AgentEnvironmentSchema.parse(e));

export function getAllEnvironments(): AgentEnvironment[] {
	return [...ENVIRONMENTS];
}

export function getEnvironmentById(id: string): AgentEnvironment | undefined {
	return ENVIRONMENTS.find((e) => e.id === id);
}

/** Files an environment adds to a stack, all under env/. */
export function generateEnvironmentFiles(env: AgentEnvironment): Record<string, string> {
	const manifest: EnvironmentManifest = {
		id: env.id,
		name: env.name,
		seed: env.seed,
		tasks: env.tasks,
	};
	const files: Record<string, string> = {};
	for (const [path, content] of Object.entries(env.files)) files[`env/${path}`] = content;
	files["env/environment.json"] = `${JSON.stringify(manifest, null, 2)}\n`;
	files["env/README.md"] = [
		`# ${env.name} environment`,
		"",
		env.description,
		"",
		"## Run it",
		"",
		"```bash",
		"docker compose up -d --wait",
		"npx create-better-openclaw env seed       # load the seed data (once)",
		"npx create-better-openclaw env baseline   # save the starting state",
		"# … give the agent a task …",
		"npx create-better-openclaw env check      # score every task",
		"npx create-better-openclaw env reset      # back to the baseline for the next run",
		"```",
		"",
		"## Tasks",
		"",
		...env.tasks.flatMap((t) => [`### ${t.id}`, "", t.prompt, ""]),
	].join("\n");
	return files;
}
