import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import {
	buildLockfile,
	buildProvenanceStatement,
	type GenerationInput,
	type GenerationResult,
	keepEnvValues,
	LEDGER_PATH,
	type LedgerEntry,
	LOCKFILE_NAME,
	nextLedgerEntry,
	type PolicyOutcome,
	parseLedger,
	parseLockfile,
	type StackAction,
	type StackLockfile,
	serializeLedgerEntry,
	serializeLockfile,
} from "@better-openclaw/core";
import { z } from "zod";

/** Who ran the command: BOC_ACTOR, then git user.email, then the OS user. */
export function resolveActor(): string {
	if (process.env.BOC_ACTOR) return process.env.BOC_ACTOR;
	try {
		const email = execFileSync("git", ["config", "user.email"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		if (email) return email;
	} catch {
		// git missing or no identity configured
	}
	try {
		return userInfo().username;
	} catch {
		return "unknown";
	}
}

export const REVISIONS_DIR = ".boc/revisions";

/**
 * A stored revision. The lock is checked the same way stack.lock.json is
 * (parseLockfile), so a malformed file never reaches rollback.
 */
export const RevisionSchema = z.object({
	seq: z.number().int().nonnegative(),
	lock: z.unknown().transform((value, ctx) => {
		try {
			return parseLockfile(JSON.stringify(value));
		} catch (err) {
			ctx.addIssue({ code: "custom", message: err instanceof Error ? err.message : String(err) });
			return z.NEVER;
		}
	}),
	/** Generated files at that revision, without files that hold secrets. */
	files: z.record(z.string(), z.string()),
});
export type Revision = z.output<typeof RevisionSchema>;

/**
 * Files never stored in revisions because they carry secret values: env files,
 * and deployment bundles that embed the .env (cloud-init.yml). Rollback builds
 * these again from the current .env.
 */
export function holdsSecrets(path: string): boolean {
	const name = path.split("/").pop() ?? path;
	return name === ".env" || name.startsWith(".env.") || name === "cloud-init.yml";
}

export function revisionPath(dir: string, seq: number): string {
	return join(dir, REVISIONS_DIR, `${String(seq).padStart(5, "0")}.json`);
}

export function readRevision(dir: string, seq: number): Revision | undefined {
	const path = revisionPath(dir, seq);
	if (!existsSync(path)) return undefined;
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw new Error(`Revision ${seq} is not valid JSON: ${path}`);
	}
	const parsed = RevisionSchema.safeParse(raw);
	if (!parsed.success)
		throw new Error(`Revision ${seq} is malformed: ${parsed.error.issues[0]?.message}`);
	return parsed.data;
}

export function readLock(dir: string): StackLockfile | undefined {
	const path = join(dir, LOCKFILE_NAME);
	if (!existsSync(path)) return undefined;
	return parseLockfile(readFileSync(path, "utf8"));
}

export function readLedgerEntries(dir: string): LedgerEntry[] {
	const path = join(dir, LEDGER_PATH);
	if (!existsSync(path)) return [];
	return parseLedger(readFileSync(path, "utf8"));
}

/**
 * Write stack.lock.json and append a provenance entry to .boc/ledger.jsonl.
 * Returns the new lockfile and ledger entry.
 */
export function recordStack(
	dir: string,
	input: GenerationInput,
	result: GenerationResult,
	action: StackAction,
	opts: { ref?: string; policy?: PolicyOutcome; timestamp?: string; lock?: StackLockfile } = {},
): { lock: StackLockfile; entry: LedgerEntry } {
	const previous = (() => {
		try {
			return readLock(dir);
		} catch {
			return undefined;
		}
	})();
	// Read the ledger first: if it is unreadable, fail before touching anything.
	const entries = readLedgerEntries(dir);
	const lock = opts.lock ?? buildLockfile(input, result);

	const statement = buildProvenanceStatement({
		action,
		lock,
		previousStackHash: previous?.stackHash,
		actor: resolveActor(),
		host: hostname(),
		timestamp: opts.timestamp ?? new Date().toISOString(),
		ref: opts.ref,
		policy: opts.policy,
	});
	const entry = nextLedgerEntry(entries, statement);

	// Commit order: the revision, then the lockfile, then the ledger entry that
	// points at both. A failure before the ledger append leaves no entry without
	// a revision; a stray revision file is overwritten by the next record.
	const files = Object.fromEntries(
		Object.entries(result.files).filter(([path]) => !holdsSecrets(path)),
	);
	const revPath = revisionPath(dir, entry.seq);
	mkdirSync(dirname(revPath), { recursive: true });
	writeAtomic(revPath, `${JSON.stringify({ seq: entry.seq, lock, files } satisfies Revision)}\n`);
	writeAtomic(join(dir, LOCKFILE_NAME), serializeLockfile(lock));
	const ledgerPath = join(dir, LEDGER_PATH);
	mkdirSync(dirname(ledgerPath), { recursive: true });
	appendFileSync(ledgerPath, serializeLedgerEntry(entry));
	return { lock, entry };
}

/**
 * Keep the values already in the project's .env for every key the new .env
 * also has, so regenerating a stack (add, remove, rollback) never rotates
 * secrets out from under running services and their stored data. Only `.env`
 * is changed; bundles that embed it are built from the kept values by
 * `generate(input, { keepEnv })`.
 */
export function preserveEnvValues(dir: string, files: Record<string, string>): void {
	const envPath = join(dir, ".env");
	if (!existsSync(envPath) || files[".env"] === undefined) return;
	files[".env"] = keepEnvValues(files[".env"], readFileSync(envPath, "utf8"));
}

/** Replace a file through a temporary file in the same directory. */
function writeAtomic(path: string, content: string): void {
	const tmp = `${path}.${process.pid}.tmp`;
	writeFileSync(tmp, content);
	renameSync(tmp, path);
}
