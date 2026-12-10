import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import {
	buildLockfile,
	buildProvenanceStatement,
	type GenerationInput,
	type GenerationResult,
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

export interface Revision {
	seq: number;
	lock: StackLockfile;
	/** Generated files at that revision, without env files (they hold secrets). */
	files: Record<string, string>;
}

function isEnvFile(path: string): boolean {
	const name = path.split("/").pop() ?? path;
	return name === ".env" || name.startsWith(".env.");
}

export function revisionPath(dir: string, seq: number): string {
	return join(dir, REVISIONS_DIR, `${String(seq).padStart(5, "0")}.json`);
}

export function readRevision(dir: string, seq: number): Revision | undefined {
	const path = revisionPath(dir, seq);
	if (!existsSync(path)) return undefined;
	return JSON.parse(readFileSync(path, "utf8")) as Revision;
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
	// Read the ledger first: if it is unreadable, fail before touching the lockfile.
	const entries = readLedgerEntries(dir);
	const lock = opts.lock ?? buildLockfile(input, result);
	writeFileSync(join(dir, LOCKFILE_NAME), serializeLockfile(lock));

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
	const ledgerPath = join(dir, LEDGER_PATH);
	mkdirSync(dirname(ledgerPath), { recursive: true });
	appendFileSync(ledgerPath, serializeLedgerEntry(entry));

	// Keep this revision's files so rollback works even after a better-openclaw upgrade.
	const files = Object.fromEntries(
		Object.entries(result.files).filter(([path]) => !isEnvFile(path)),
	);
	const revPath = revisionPath(dir, entry.seq);
	mkdirSync(dirname(revPath), { recursive: true });
	writeFileSync(revPath, `${JSON.stringify({ seq: entry.seq, lock, files } satisfies Revision)}\n`);
	return { lock, entry };
}

/** Values the generator owns: always take the new ones (they track the stack's compose files). */
const GENERATOR_OWNED_ENV = new Set(["COMPOSE_FILE", "COMPOSE_PROFILES"]);

/**
 * Keep the values already in the project's .env for every key the new .env
 * also has, so regenerating a stack (add, remove, rollback) never rotates
 * secrets out from under running services and their stored data.
 */
export function preserveEnvValues(dir: string, files: Record<string, string>): void {
	const envPath = join(dir, ".env");
	if (!existsSync(envPath) || files[".env"] === undefined) return;
	const existing = new Map<string, string>();
	for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
		const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
		if (m?.[1] !== undefined) existing.set(m[1], m[2] ?? "");
	}
	const kept = (key: string | undefined) =>
		key !== undefined && existing.has(key) && !GENERATOR_OWNED_ENV.has(key);
	// Fresh values replaced by kept ones, so bundles that embed the .env can follow.
	const swapped = new Map<string, string>();
	files[".env"] = files[".env"]
		.split("\n")
		.map((line) => {
			const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
			if (!m?.[1] || !kept(m[1])) return line;
			if (m[2] !== existing.get(m[1]))
				swapped.set(`${m[1]}=${m[2]}`, `${m[1]}=${existing.get(m[1])}`);
			return `${m[1]}=${existing.get(m[1])}`;
		})
		.join("\n");
	if (swapped.size === 0) return;
	// Deployment bundles (cloud-init.yml) embed the .env generated with them, indented.
	for (const [path, content] of Object.entries(files)) {
		if (path === ".env" || !content.includes("=")) continue;
		files[path] = content
			.split("\n")
			.map((line) => {
				const m = /^(\s*)(\S.*)$/.exec(line);
				const to = m?.[2] !== undefined ? swapped.get(m[2]) : undefined;
				return to === undefined ? line : `${m?.[1] ?? ""}${to}`;
			})
			.join("\n");
	}
}
