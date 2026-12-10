import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
	buildLockfile,
	diffFileHashes,
	evaluatePolicy,
	type GenerationInput,
	type GenerationResult,
	hashFiles,
	POLICY_FILE_NAMES,
	type PolicyOutcome,
	parseLockfile,
	parsePolicy,
	STRICT_POLICY_TEMPLATE,
	type StackPolicy,
	verifyLockfile,
} from "@better-openclaw/core";
import pc from "picocolors";

/** Where the policy comes from: --policy, then BOC_POLICY, then the project's .boc/policy.yml. */
export function findPolicyPath(dir: string, explicit?: string): string | undefined {
	if (explicit) return resolve(explicit);
	if (process.env.BOC_POLICY) return resolve(process.env.BOC_POLICY);
	for (const name of POLICY_FILE_NAMES) {
		const p = join(dir, name);
		if (existsSync(p)) return p;
	}
	return undefined;
}

export function loadPolicy(dir: string, explicit?: string): StackPolicy | undefined {
	const path = findPolicyPath(dir, explicit);
	if (!path) return undefined;
	if (!existsSync(path)) throw new Error(`Policy file not found: ${path}`);
	return parsePolicy(readFileSync(path, "utf8"));
}

export class PolicyViolationError extends Error {
	constructor(readonly outcome: PolicyOutcome) {
		super(`Policy check failed with ${outcome.violations.length} violation(s)`);
		this.name = "PolicyViolationError";
	}
}

/**
 * Evaluate the policy that applies to `dir` against a generation. Returns
 * undefined when no policy applies. Throws PolicyViolationError on a violation,
 * before anything is written.
 */
export function enforcePolicy(
	dir: string,
	input: GenerationInput,
	result: GenerationResult,
	explicit?: string,
): PolicyOutcome | undefined {
	const policy = loadPolicy(dir, explicit);
	if (!policy) return undefined;
	const outcome = evaluatePolicy(policy, buildLockfile(input, result), result.files, input);
	if (!outcome.passed) throw new PolicyViolationError(outcome);
	return outcome;
}

export function printViolations(outcome: PolicyOutcome, opts: { blocked?: boolean } = {}): void {
	console.error(pc.red(`\nPolicy check failed (${outcome.violations.length}):`));
	for (const v of outcome.violations) console.error(pc.red(`  - ${v}`));
	if (opts.blocked)
		console.error(
			pc.dim("\nNothing was written. Change the selection or the policy, then retry.\n"),
		);
}

export function runPolicyInit(dirArg: string, opts: { force?: boolean }): void {
	const path = join(resolve(dirArg), ".boc/policy.yml");
	if (existsSync(path) && !opts.force) {
		console.error(pc.yellow(`${path} already exists. Use --force to replace it.`));
		process.exit(1);
	}
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, STRICT_POLICY_TEMPLATE);
	console.log(pc.green(`Wrote a strict starting policy to ${path}`));
}

export function runPolicyCheck(dirArg: string, opts: { policy?: string; json?: boolean }): void {
	const dir = resolve(dirArg);
	const policy = loadPolicy(dir, opts.policy);
	if (!policy) {
		console.error(pc.yellow("No policy found (--policy, BOC_POLICY or .boc/policy.yml)."));
		process.exit(1);
	}
	const lockPath = join(dir, "stack.lock.json");
	if (!existsSync(lockPath)) {
		console.error(pc.red(`No stack.lock.json in "${dir}".`));
		process.exit(1);
	}
	let lock: ReturnType<typeof parseLockfile>;
	try {
		lock = parseLockfile(readFileSync(lockPath, "utf8"));
	} catch (err) {
		console.error(
			pc.red(`stack.lock.json is not valid: ${err instanceof Error ? err.message : err}`),
		);
		process.exit(1);
	}
	const files: Record<string, string> = {};
	for (const path of Object.keys(lock.files)) {
		const full = join(dir, path);
		if (existsSync(full)) files[path] = readFileSync(full, "utf8");
	}
	// The recorded inventory is what the policy reads: it must be what the input generates.
	const verification = verifyLockfile(lock);
	if (!verification.inventoryMatches) {
		console.error(
			pc.red(
				"stack.lock.json's service inventory doesn't match its input; regenerate or run verify.",
			),
		);
		process.exit(1);
	}
	const outcome = evaluatePolicy(policy, lock, files);
	// The lockfile describes the stack only if the files on disk are still the ones it recorded.
	const drift = diffFileHashes(lock.files, hashFiles(files)).filter((d) => d.status !== "added");
	for (const d of drift)
		outcome.violations.push(
			`${d.path} is ${d.status === "missing" ? "missing" : "changed since the lockfile was written"}; run verify, or regenerate`,
		);
	outcome.passed = outcome.violations.length === 0;
	if (opts.json) console.log(JSON.stringify(outcome, null, 2));
	else if (outcome.passed) console.log(pc.green(`Policy "${policy.name ?? "unnamed"}" passed.`));
	else printViolations(outcome);
	if (!outcome.passed) process.exit(1);
}

/**
 * Copy an explicitly given policy into the project, so later add, remove,
 * rollback and fork keep enforcing it. An existing project policy wins.
 */
export function adoptPolicy(dir: string, explicit?: string): void {
	if (!explicit) return;
	if (POLICY_FILE_NAMES.some((name) => existsSync(join(dir, name)))) return;
	const target = join(dir, ".boc/policy.yml");
	mkdirSync(dirname(target), { recursive: true });
	copyFileSync(resolve(explicit), target);
}
