import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	type GenerationInput,
	type GenerationResult,
	generate,
	getAllServices,
	type PolicyOutcome,
	type StackAction,
	type StackLockfile,
} from "@better-openclaw/core";
import { enforcePolicy, PolicyViolationError, printViolations } from "./policy-cli.js";
import { readLock, recordStack } from "./stack-record.js";
import { writeProject } from "./writer.js";

/** Defaults used for stacks generated before lockfiles existed. */
function legacyInput(dir: string, services: string[]): GenerationInput {
	return {
		projectName: dir === "." ? "my-openclaw-stack" : (dir.split("/").filter(Boolean).pop() ?? dir),
		services,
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
}

/**
 * The input that produced the stack in `dir`: the lockfile's when there is one,
 * otherwise services detected in docker-compose.yml with default options.
 */
export function currentStack(dir: string): {
	input: GenerationInput;
	serviceIds: string[];
	lock?: StackLockfile;
} {
	const lock = readLock(dir);
	if (lock) return { input: lock.input, serviceIds: lock.services.map((s) => s.id), lock };

	const composePath = join(dir, "docker-compose.yml");
	if (!existsSync(composePath)) {
		throw new Error(`No stack.lock.json or docker-compose.yml found in "${dir}".`);
	}
	const compose = readFileSync(composePath, "utf-8");
	const serviceIds = getAllServices()
		.filter(
			(svc) => compose.includes(`${svc.id}:`) || compose.includes(`container_name: ${svc.id}`),
		)
		.map((svc) => svc.id);
	return { input: legacyInput(dir, serviceIds), serviceIds };
}

/**
 * Generate from `input`, keep the secrets already in `dir`, write the files and
 * record the change in the lockfile and ledger.
 */
/** The project's .env, if it has one. */
export function currentEnv(dir: string): string | undefined {
	const path = join(dir, ".env");
	return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

export async function regenerate(
	dir: string,
	input: GenerationInput,
	action: StackAction,
	opts: { ref?: string; policy?: PolicyOutcome } = {},
): Promise<{ result: GenerationResult; lock: StackLockfile }> {
	// Keep the current .env values; bundles that embed the .env are built from them.
	const result = generate(input, { keepEnv: currentEnv(dir) });
	let policy = opts.policy;
	try {
		policy = enforcePolicy(dir, input, result) ?? policy;
	} catch (err) {
		if (err instanceof PolicyViolationError) {
			printViolations(err.outcome, { blocked: true });
			process.exit(1);
		}
		throw err;
	}
	await writeProject(dir, result.files, { force: true });
	const { lock } = recordStack(dir, input, result, action, { ...opts, policy });
	return { result, lock };
}
