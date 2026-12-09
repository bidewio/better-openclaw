import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
	type GenerationResult,
	generate,
	getServiceById,
	type StackLockfile,
} from "@better-openclaw/core";
import pc from "picocolors";
import {
	enforcePolicy,
	findPolicyPath,
	PolicyViolationError,
	printViolations,
} from "./policy-cli.js";
import { defaultRunner, type Runner, restoreSnapshot } from "./snapshots.js";
import {
	preserveEnvValues,
	readLedgerEntries,
	readLock,
	readRevision,
	recordStack,
} from "./stack-record.js";
import { writeProject } from "./writer.js";

export interface DataRisk {
	service: string;
	from: string;
	to: string;
}

/**
 * Services that keep data in volumes and would run a different image after the
 * change. Databases migrate their files forward only, so running an older image
 * on newer data can fail or corrupt it.
 */
export function dataRisks(current: StackLockfile, target: StackLockfile): DataRisk[] {
	const now = new Map(current.services.map((s) => [s.id, s]));
	const risks: DataRisk[] = [];
	for (const t of target.services) {
		const c = now.get(t.id);
		if (!c || c.image === t.image) continue;
		const hasData = t.volumes.length > 0 || (getServiceById(t.id)?.volumes.length ?? 0) > 0;
		if (hasData) risks.push({ service: t.id, from: c.image, to: t.image });
	}
	return risks;
}

function envFilesFor(lock: StackLockfile): GenerationResult {
	// Regenerate only to get env files (and metadata) for this input; config files come from the revision.
	return generate(lock.input);
}

export async function runRollback(
	dirArg: string,
	opts: {
		to: string;
		withData?: string;
		force?: boolean;
		up?: boolean;
		json?: boolean;
		run?: Runner;
	},
): Promise<void> {
	const dir = resolve(dirArg);
	const run = opts.run ?? defaultRunner;
	const seq = Number(opts.to);
	const rev = Number.isInteger(seq) ? readRevision(dir, seq) : undefined;
	if (!rev) {
		const known = readLedgerEntries(dir).map((e) => e.seq);
		throw new Error(`No revision "${opts.to}". Known revisions: ${known.join(", ") || "none"}`);
	}
	const current = readLock(dir);
	if (current?.stackHash === rev.lock.stackHash) {
		console.log(pc.yellow(`The stack already matches revision ${seq}.`));
		return;
	}

	const risks = current ? dataRisks(current, rev.lock) : [];
	if (risks.length > 0 && !opts.withData && !opts.force) {
		console.error(pc.red("\nRolling back config alone could break these services' data:"));
		for (const r of risks) console.error(pc.red(`  - ${r.service}: ${r.from} → ${r.to}`));
		console.error(
			pc.dim(
				"\nRestore their data too with --with-data <snapshot-id> (see `snapshot list`), or pass --force to roll back config only.\n",
			),
		);
		process.exit(1);
	}

	const regenerated = envFilesFor(rev.lock);
	const files: Record<string, string> = { ...rev.files };
	for (const name of [".env", ".env.example"]) {
		const content = regenerated.files[name];
		if (content !== undefined) files[name] = content;
	}
	preserveEnvValues(dir, files);

	let policy: ReturnType<typeof enforcePolicy>;
	try {
		policy = enforcePolicy(dir, rev.lock.input, { ...regenerated, files });
	} catch (err) {
		if (err instanceof PolicyViolationError) {
			printViolations(err.outcome, { blocked: true });
			process.exit(1);
		}
		throw err;
	}

	if (opts.withData) {
		run("docker", ["compose", "down"], { cwd: dir });
		restoreSnapshot(dir, opts.withData, { run });
	}

	// Remove generated files the target revision did not have.
	for (const path of Object.keys(current?.files ?? {})) {
		if (!(path in files)) rmSync(join(dir, path), { force: true });
	}
	await writeProject(dir, files, { force: true });
	const { entry } = recordStack(dir, rev.lock.input, { ...regenerated, files }, "rollback", {
		ref: `revision ${seq}${opts.withData ? ` with data ${opts.withData}` : ""}`,
		lock: rev.lock,
		policy,
	});

	if (opts.up) run("docker", ["compose", "up", "-d"], { cwd: dir });

	if (opts.json) {
		console.log(
			JSON.stringify({ rolledBackTo: seq, stackHash: rev.lock.stackHash, ledgerSeq: entry.seq }),
		);
	} else {
		console.log(
			pc.green(`\nRolled back to revision ${seq} (stack ${rev.lock.stackHash.slice(0, 12)}).`),
		);
		if (!opts.up) console.log(pc.dim("Apply it with: docker compose up -d --remove-orphans"));
	}
}

export async function runFork(
	sourceArg: string,
	destArg: string,
	opts: {
		name?: string;
		from?: string;
		withData?: string;
		force?: boolean;
		json?: boolean;
		run?: Runner;
	},
): Promise<void> {
	const source = resolve(sourceArg);
	const dest = resolve(destArg);
	const base =
		opts.from !== undefined ? readRevision(source, Number(opts.from))?.lock : readLock(source);
	if (!base)
		throw new Error(
			`No ${opts.from !== undefined ? `revision ${opts.from}` : "stack.lock.json"} in "${source}".`,
		);

	const projectName = (opts.name ?? basename(dest)).toLowerCase().replace(/[^a-z0-9-]/g, "-");
	const input = { ...base.input, projectName };
	const result = generate(input);

	// The fork carries the source's policy.
	const sourcePolicy = findPolicyPath(source);
	let policy: ReturnType<typeof enforcePolicy>;
	try {
		policy = enforcePolicy(dest, input, result, sourcePolicy);
	} catch (err) {
		if (err instanceof PolicyViolationError) {
			printViolations(err.outcome, { blocked: true });
			process.exit(1);
		}
		throw err;
	}

	await writeProject(dest, result.files, { force: opts.force });
	if (sourcePolicy && !process.env.BOC_POLICY) {
		const target = join(dest, ".boc/policy.yml");
		mkdirSync(dirname(target), { recursive: true });
		if (!existsSync(target)) copyFileSync(sourcePolicy, target);
	}
	const { lock } = recordStack(dest, input, result, "fork", {
		ref: `${base.stackHash} from ${source}${opts.withData ? ` with data ${opts.withData}` : ""}`,
		policy,
	});

	if (opts.withData) restoreSnapshot(dest, opts.withData, { fromDir: source, run: opts.run });

	if (opts.json) {
		console.log(
			JSON.stringify({
				fork: dest,
				projectName,
				stackHash: lock.stackHash,
				source: base.stackHash,
			}),
		);
		return;
	}
	console.log(pc.green(`\nForked into ${dest} as "${projectName}".`));
	console.log(pc.dim("  New secrets and volume names; nothing is shared with the source."));
	if (input.deployment === "local" || input.deployTarget === "local") {
		console.log(
			pc.yellow(
				"  Host ports match the source. Stop the source, or change ports, before running both on one machine.",
			),
		);
	}
}
