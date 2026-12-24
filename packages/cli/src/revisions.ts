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
import {
	composeProject,
	defaultRunner,
	type Runner,
	readSnapshot,
	restoreSnapshot,
	uncoveredVolumes,
} from "./snapshots.js";
import { currentEnv } from "./stack-ops.js";
import { readLedgerEntries, readLock, readRevision, recordStack } from "./stack-record.js";
import { withOpenClawAccess, writeProject } from "./writer.js";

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
export function dataRisks(
	current: StackLockfile,
	target: StackLockfile,
	/** Earlier locks, newest first: the image that last ran a service no longer in `current`. */
	history: StackLockfile[] = [],
): DataRisk[] {
	const now = new Map(current.services.map((s) => [s.id, s]));
	const risks: DataRisk[] = [];
	for (const t of target.services) {
		const last =
			now.get(t.id) ?? history.map((l) => l.services.find((s) => s.id === t.id)).find(Boolean);
		if (!last || last.image === t.image) continue;
		const hasData = t.volumes.length > 0 || (getServiceById(t.id)?.volumes.length ?? 0) > 0;
		if (hasData) risks.push({ service: t.id, from: last.image, to: t.image });
	}
	return risks;
}

/** Compose volume keys a service uses in a lock ("name:path" entries). */
function volumeKeys(lock: StackLockfile, serviceId: string): string[] {
	const svc = lock.services.find((s) => s.id === serviceId);
	return (svc?.volumes ?? [])
		.map((v) => v.split(":")[0] ?? "")
		.filter((name) => name && !/^[.$/~]/.test(name));
}

/** Locks of every stored revision, newest first. */
function lockHistory(dir: string): StackLockfile[] {
	const out: StackLockfile[] = [];
	for (const e of readLedgerEntries(dir).reverse()) {
		try {
			const rev = readRevision(dir, e.seq);
			if (rev) out.push(rev.lock);
		} catch {
			// a malformed revision adds no history
		}
	}
	return out;
}

function envFilesFor(lock: StackLockfile, dir: string): GenerationResult {
	// Regenerate for env files, metadata and secret-bearing bundles, built from the current
	// .env values; the other config files come from the revision.
	return generate(lock.input, { keepEnv: currentEnv(dir) });
}

/**
 * Delete the generated files the target revision doesn't have. Under openclaw/ they
 * may belong to the gateway: borrowed for the delete, then handed back.
 */
export async function removeDroppedFiles(
	dir: string,
	current: string[],
	target: Record<string, string>,
): Promise<void> {
	await withOpenClawAccess(dir, () => {
		for (const path of current) {
			if (!(path in target)) rmSync(join(dir, path), { force: true });
		}
	});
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
	// A matching lock only means the config needs no rewrite; requested data and startup still happen.
	const configMatches = current?.stackHash === rev.lock.stackHash;

	const risks = current ? dataRisks(current, rev.lock, lockHistory(dir)) : [];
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

	// Check the snapshot before anything is stopped: it exists, is complete, and covers the risks.
	if (opts.withData) {
		const snapshot = readSnapshot(dir, opts.withData);
		const missing = risks.flatMap((r) =>
			uncoveredVolumes(snapshot, volumeKeys(rev.lock, r.service)),
		);
		if (missing.length > 0 && !opts.force) {
			console.error(
				pc.red(
					`\nSnapshot "${opts.withData}" has no copy of ${missing.join(", ")}, which the rollback changes. Choose a snapshot that does, or pass --force.\n`,
				),
			);
			process.exit(1);
		}
		if (snapshot.stackHash && snapshot.stackHash !== rev.lock.stackHash && !opts.force) {
			console.error(
				pc.red(
					`\nSnapshot "${opts.withData}" was taken from a different stack revision than ${seq}. Pass --force to restore it anyway.\n`,
				),
			);
			process.exit(1);
		}
	}

	const regenerated = envFilesFor(rev.lock, dir);
	const files: Record<string, string> = { ...rev.files };
	// Env files and secret-bearing bundles are not stored in revisions; take them from the regeneration.
	for (const [name, content] of Object.entries(regenerated.files)) {
		if (!(name in files) && (name.startsWith(".env") || name === "cloud-init.yml"))
			files[name] = content;
	}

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

	let ledgerSeq: number | undefined;
	if (!configMatches) {
		// Remove generated files the target revision did not have.
		await removeDroppedFiles(dir, Object.keys(current?.files ?? {}), files);
		await writeProject(dir, files, { force: true });
		const { entry } = recordStack(dir, rev.lock.input, { ...regenerated, files }, "rollback", {
			ref: `revision ${seq}${opts.withData ? ` with data ${opts.withData}` : ""}`,
			lock: rev.lock,
			policy,
		});
		ledgerSeq = entry.seq;
	} else if (opts.withData) {
		// Config already matches, but the data was replaced: that is still a rollback to record.
		const { entry } = recordStack(dir, rev.lock.input, { ...regenerated, files }, "rollback", {
			ref: `revision ${seq} data only, from ${opts.withData}`,
			lock: rev.lock,
			policy,
		});
		ledgerSeq = entry.seq;
	} else if (!opts.up) {
		console.log(pc.yellow(`The stack already matches revision ${seq}.`));
		return;
	}

	if (opts.up) run("docker", ["compose", "up", "-d"], { cwd: dir });

	if (opts.json) {
		console.log(JSON.stringify({ rolledBackTo: seq, stackHash: rev.lock.stackHash, ledgerSeq }));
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

	// The fork carries the source's policy, and must also satisfy one the destination already has.
	const sourcePolicy = findPolicyPath(source);
	const destPolicy = process.env.BOC_POLICY ? undefined : findPolicyPath(dest);
	let policy: ReturnType<typeof enforcePolicy>;
	try {
		policy = enforcePolicy(dest, input, result, sourcePolicy);
		if (destPolicy && destPolicy !== sourcePolicy)
			policy = enforcePolicy(dest, input, result, destPolicy) ?? policy;
	} catch (err) {
		if (err instanceof PolicyViolationError) {
			printViolations(err.outcome, { blocked: true });
			process.exit(1);
		}
		throw err;
	}

	if (opts.withData) {
		// Check the snapshot first, so a failed fork leaves nothing written.
		readSnapshot(source, opts.withData);
		// Data goes into the fork's own volumes: refuse when both resolve to one Compose project.
		const run = opts.run ?? defaultRunner;
		const sourceProject = composeProject(source, run);
		const destProject = composeProjectNameFor(dest, result.files);
		if (sourceProject === destProject)
			throw new Error(
				`The fork would use the source's Compose project "${sourceProject}" and its volumes. Fork into a directory with another name, or set COMPOSE_PROJECT_NAME for one of them.`,
			);
	}

	await writeProject(dest, result.files, { force: opts.force });
	if (sourcePolicy && !process.env.BOC_POLICY) {
		const target = join(dest, ".boc/policy.yml");
		mkdirSync(dirname(target), { recursive: true });
		if (!existsSync(target)) copyFileSync(sourcePolicy, target);
	}

	// Restore before recording, so the history claims a data fork only once it happened.
	if (opts.withData) restoreSnapshot(dest, opts.withData, { fromDir: source, run: opts.run });
	const { lock } = recordStack(dest, input, result, "fork", {
		ref: `${base.stackHash} from ${source}${opts.withData ? ` with data ${opts.withData}` : ""}`,
		policy,
	});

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

/**
 * The Compose project name a directory will run as, without Docker:
 * COMPOSE_PROJECT_NAME in the environment, else a top-level `name:` in its
 * compose file, else COMPOSE_PROJECT_NAME in its .env, else the directory name
 * normalised as Compose does.
 */
export function composeProjectNameFor(dir: string, files: Record<string, string>): string {
	// Compose gives the environment variable precedence over everything else.
	const fromShell = process.env.COMPOSE_PROJECT_NAME;
	if (fromShell) return fromShell.toLowerCase();
	const named = /^name:\s*["']?([^"'\s]+)/m.exec(files["docker-compose.yml"] ?? "")?.[1];
	if (named) return named;
	const env = /^COMPOSE_PROJECT_NAME=["']?([^"'\s]+)/m.exec(files[".env"] ?? "")?.[1];
	if (env) return env.toLowerCase();
	return basename(dir)
		.toLowerCase()
		.replace(/[^a-z0-9_-]/g, "");
}
