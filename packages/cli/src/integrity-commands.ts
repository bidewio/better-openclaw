import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
	type FileDrift,
	hashFiles,
	type LedgerVerification,
	type LockfileVerification,
	ledgerToCsv,
	verifyLedger,
	verifyLockfile,
} from "@better-openclaw/core";
import pc from "picocolors";
import { readLedgerEntries, readLock } from "./stack-record.js";
import { readProjectFile } from "./writer.js";

export interface RuntimeMismatch {
	service: string;
	expected: string;
	running: string;
}

export interface VerifyReport {
	dir: string;
	ok: boolean;
	stackHash: string;
	generation: LockfileVerification;
	/** Files on disk that no longer match the lockfile. */
	diskDrift: FileDrift[];
	ledger: LedgerVerification & { headMatchesLock: boolean };
	runtime?: { checked: number; mismatches: RuntimeMismatch[]; error?: string };
}

/** Hash the lockfile's files as they are on disk now. */
function diskDrift(dir: string, expected: Record<string, string>): FileDrift[] {
	const onDisk: Record<string, string> = {};
	for (const path of Object.keys(expected)) {
		// Read even when existsSync can't see the file (a directory the gateway owns can
		// hide it); only a file that really isn't there counts as missing.
		try {
			onDisk[path] = readProjectFile(dir, path);
		} catch (err) {
			// ENOTDIR: a file now stands where a directory of the stack was.
			const code = (err as NodeJS.ErrnoException).code;
			if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
		}
	}
	const actual = hashFiles(onDisk);
	const drift: FileDrift[] = [];
	for (const path of Object.keys(expected).sort()) {
		if (!(path in actual)) drift.push({ path, status: "missing" });
		else if (actual[path] !== expected[path]) drift.push({ path, status: "changed" });
	}
	return drift;
}

/** Compare the image each running compose service uses with the lockfile. */
function runtimeCheck(
	dir: string,
	services: { id: string; image: string }[],
): NonNullable<VerifyReport["runtime"]> {
	try {
		const ids = execFileSync("docker", ["compose", "ps", "-q"], {
			cwd: dir,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		})
			.split("\n")
			.map((s) => s.trim())
			.filter(Boolean);
		if (ids.length === 0) return { checked: 0, mismatches: [] };
		const rows = execFileSync(
			"docker",
			[
				"inspect",
				"--format",
				'{{index .Config.Labels "com.docker.compose.service"}} {{.Config.Image}}',
				...ids,
			],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
		)
			.split("\n")
			.filter(Boolean);
		const expected = new Map(services.map((s) => [s.id, s.image]));
		const mismatches: RuntimeMismatch[] = [];
		for (const row of rows) {
			const [service = "", running = ""] = row.split(" ");
			const want = expected.get(service);
			if (!want || want.startsWith("build:")) continue;
			if (running !== want) mismatches.push({ service, expected: want, running });
		}
		return { checked: rows.length, mismatches };
	} catch (err) {
		return {
			checked: 0,
			mismatches: [],
			error: err instanceof Error ? err.message.split("\n")[0] : String(err),
		};
	}
}

export function buildVerifyReport(dirArg: string, opts: { runtime?: boolean }): VerifyReport {
	const dir = resolve(dirArg);
	const lock = readLock(dir);
	if (!lock) throw new Error(`No stack.lock.json in "${dir}". Generate the stack first.`);

	const generation = verifyLockfile(lock);
	const drift = diskDrift(dir, lock.files);
	const entries = readLedgerEntries(dir);
	const ledgerResult = verifyLedger(entries);
	const head = entries.at(-1);
	const ledger = {
		...ledgerResult,
		headMatchesLock: head?.statement.predicate.stackHash === lock.stackHash,
	};
	const runtime = opts.runtime ? runtimeCheck(dir, lock.services) : undefined;

	const ok =
		generation.reproducible &&
		drift.length === 0 &&
		ledger.ok &&
		ledger.headMatchesLock &&
		(!runtime || (runtime.mismatches.length === 0 && !runtime.error));

	return { dir, ok, stackHash: lock.stackHash, generation, diskDrift: drift, ledger, runtime };
}

export function runVerify(dir: string, opts: { runtime?: boolean; json?: boolean }): void {
	let report: VerifyReport;
	try {
		report = buildVerifyReport(dir, opts);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		if (opts.json) console.log(JSON.stringify({ ok: false, error: message }));
		else console.error(pc.red(message));
		process.exit(1);
	}

	if (opts.json) {
		console.log(JSON.stringify(report, null, 2));
		if (!report.ok) process.exit(1);
		return;
	}

	const mark = (ok: boolean) => (ok ? pc.green("pass") : pc.red("FAIL"));
	const g = report.generation;
	console.log(pc.bold(`\nVerifying ${report.dir}`));
	console.log(pc.dim(`  stack ${report.stackHash}\n`));

	console.log(`  ${mark(g.reproducible)}  Same input gives the same stack`);
	if (!g.reproducible) {
		if (!g.coreVersionMatches || !g.registryMatches) {
			console.log(
				pc.yellow(
					"        Generated with a different better-openclaw version or service registry; this shows what an upgrade would change.",
				),
			);
		}
		for (const d of g.drift) console.log(pc.dim(`        ${d.status}: ${d.path}`));
	}

	console.log(`  ${mark(report.diskDrift.length === 0)}  Files on disk match the lockfile`);
	for (const d of report.diskDrift) console.log(pc.dim(`        ${d.status}: ${d.path}`));

	const l = report.ledger;
	console.log(
		`  ${mark(l.ok && l.headMatchesLock)}  Ledger intact (${l.entries} entries)${
			l.ok && !l.headMatchesLock ? pc.yellow(" — last entry is for a different stack") : ""
		}`,
	);
	if (!l.ok) console.log(pc.dim(`        entry ${l.brokenAt}: ${l.reason}`));

	if (report.runtime) {
		const r = report.runtime;
		if (r.error) console.log(`  ${pc.red("FAIL")}  Running containers: ${r.error}`);
		else {
			console.log(
				`  ${mark(r.mismatches.length === 0)}  Running containers use the locked images (${r.checked} checked)`,
			);
			for (const m of r.mismatches)
				console.log(pc.dim(`        ${m.service}: running ${m.running}, locked ${m.expected}`));
		}
	}

	console.log(report.ok ? pc.green("\nVerified.\n") : pc.red("\nVerification failed.\n"));
	if (!report.ok) process.exit(1);
}

export function runHistory(dirArg: string, opts: { json?: boolean }): void {
	const entries = readLedgerEntries(resolve(dirArg));
	if (opts.json) {
		console.log(JSON.stringify(entries, null, 2));
		return;
	}
	if (entries.length === 0) {
		console.log(pc.yellow("No history yet. The ledger starts with the next generate."));
		return;
	}
	const check = verifyLedger(entries);
	for (const e of entries) {
		const p = e.statement.predicate;
		const policy = p.policy ? (p.policy.passed ? " policy:pass" : " policy:FAIL") : "";
		console.log(
			`${pc.dim(String(e.seq).padStart(3))}  ${p.timestamp}  ${pc.cyan(p.action.padEnd(8))} ${p.stackHash.slice(0, 12)}  ${p.actor}${p.ref ? pc.dim(` (${p.ref})`) : ""}${policy}`,
		);
	}
	if (!check.ok) console.log(pc.red(`\nLedger broken at entry ${check.brokenAt}: ${check.reason}`));
}

export function runAuditExport(
	dirArg: string,
	opts: { format?: string; output?: string; json?: boolean },
): void {
	const entries = readLedgerEntries(resolve(dirArg));
	const format = opts.format === "csv" ? "csv" : "json";
	const body =
		format === "csv"
			? ledgerToCsv(entries)
			: `${JSON.stringify({ ledger: verifyLedger(entries), entries }, null, 2)}\n`;
	if (opts.output) {
		writeFileSync(opts.output, body);
		if (!opts.json) console.log(pc.green(`Wrote ${entries.length} entries to ${opts.output}`));
		else console.log(JSON.stringify({ output: opts.output, entries: entries.length, format }));
	} else {
		process.stdout.write(body);
	}
}
