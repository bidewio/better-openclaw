import { z } from "zod";
import { canonicalJson, sha256 } from "./hash.js";
import type { StackLockfile } from "./lockfile.js";

export const LEDGER_PATH = ".boc/ledger.jsonl";
export const PROVENANCE_PREDICATE_TYPE = "https://better-openclaw.dev/provenance/v1";
export const IN_TOTO_STATEMENT_TYPE = "https://in-toto.io/Statement/v1";
/** `prev` of the first ledger entry. */
export const GENESIS = "0".repeat(64);

export type StackAction = "generate" | "apply" | "add" | "remove" | "fork" | "rollback" | "update";

export interface PolicyOutcome {
	policyHash: string;
	passed: boolean;
	violations: string[];
}

export interface ProvenancePredicate {
	action: StackAction;
	stackHash: string;
	previousStackHash?: string;
	coreVersion: string;
	registryHash: string;
	services: string[];
	actor: string;
	host: string;
	timestamp: string;
	/** Free-form reference to the source of a fork or the target of a rollback. */
	ref?: string;
	policy?: PolicyOutcome;
}

/** An in-toto v1 Statement, so supply-chain tools (cosign, witness, SCITT) can read it. */
export interface ProvenanceStatement {
	_type: typeof IN_TOTO_STATEMENT_TYPE;
	subject: { name: string; digest: { sha256: string } }[];
	predicateType: typeof PROVENANCE_PREDICATE_TYPE;
	predicate: ProvenancePredicate;
}

export interface LedgerEntry {
	seq: number;
	/** Hash of the previous entry, or GENESIS. */
	prev: string;
	/** sha256 of canonical {seq, prev, statement}. */
	hash: string;
	statement: ProvenanceStatement;
	/** Detached signatures or anchors added later; not covered by `hash`. */
	attachments?: { kind: string; ref: string }[];
}

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * Shape check for a parsed ledger line. Used only to validate: the hash is taken
 * over the line as written, so unknown members are kept (passthrough).
 */
export const LedgerEntrySchema = z
	.object({
		seq: z.number().int().nonnegative(),
		prev: z.string().regex(HEX64),
		hash: z.string().regex(HEX64),
		statement: z
			.object({
				_type: z.literal(IN_TOTO_STATEMENT_TYPE),
				subject: z.array(
					z
						.object({ name: z.string(), digest: z.object({ sha256: z.string() }).passthrough() })
						.passthrough(),
				),
				predicateType: z.literal(PROVENANCE_PREDICATE_TYPE),
				predicate: z
					.object({
						action: z.string(),
						stackHash: z.string(),
						coreVersion: z.string(),
						registryHash: z.string(),
						services: z.array(z.string()),
						actor: z.string(),
						host: z.string(),
						timestamp: z.string(),
					})
					.passthrough(),
			})
			.passthrough(),
	})
	.passthrough();

export function buildProvenanceStatement(opts: {
	action: StackAction;
	lock: StackLockfile;
	previousStackHash?: string;
	actor: string;
	host: string;
	timestamp: string;
	ref?: string;
	policy?: PolicyOutcome;
}): ProvenanceStatement {
	const { lock } = opts;
	return {
		_type: IN_TOTO_STATEMENT_TYPE,
		subject: Object.entries(lock.files)
			.filter(([path]) => path === "docker-compose.yml" || path.startsWith("docker-compose."))
			.map(([name, digest]) => ({ name, digest: { sha256: digest } })),
		predicateType: PROVENANCE_PREDICATE_TYPE,
		predicate: {
			action: opts.action,
			stackHash: lock.stackHash,
			previousStackHash: opts.previousStackHash,
			coreVersion: lock.generator.coreVersion,
			registryHash: lock.registryHash,
			services: lock.services.map((s) => s.id),
			actor: opts.actor,
			host: opts.host,
			timestamp: opts.timestamp,
			ref: opts.ref,
			policy: opts.policy,
		},
	};
}

function entryHash(seq: number, prev: string, statement: ProvenanceStatement): string {
	return sha256(canonicalJson({ seq, prev, statement }));
}

/** Return the entry that follows `entries` for this statement. */
export function nextLedgerEntry(
	entries: LedgerEntry[],
	statement: ProvenanceStatement,
): LedgerEntry {
	const last = entries.at(-1);
	const seq = last ? last.seq + 1 : 0;
	const prev = last ? last.hash : GENESIS;
	return { seq, prev, hash: entryHash(seq, prev, statement), statement };
}

export interface LedgerVerification {
	ok: boolean;
	entries: number;
	/** First seq whose content or link does not match. */
	brokenAt?: number;
	reason?: string;
	head?: string;
}

/** Check every entry's hash and link. Any edit, removal or reorder breaks it. */
export function verifyLedger(entries: LedgerEntry[]): LedgerVerification {
	let prev = GENESIS;
	for (let i = 0; i < entries.length; i++) {
		const e = entries[i];
		if (!LedgerEntrySchema.safeParse(e).success || !e)
			return {
				ok: false,
				entries: entries.length,
				brokenAt: i,
				reason: "entry is not a valid ledger entry",
			};
		if (e.seq !== i)
			return { ok: false, entries: entries.length, brokenAt: i, reason: "sequence gap" };
		if (e.prev !== prev)
			return {
				ok: false,
				entries: entries.length,
				brokenAt: i,
				reason: "link to previous entry does not match",
			};
		if (entryHash(e.seq, e.prev, e.statement) !== e.hash)
			return {
				ok: false,
				entries: entries.length,
				brokenAt: i,
				reason: "entry content was modified",
			};
		prev = e.hash;
	}
	return { ok: true, entries: entries.length, head: entries.at(-1)?.hash };
}

export function parseLedger(text: string): LedgerEntry[] {
	return text
		.split("\n")
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as LedgerEntry);
}

export function serializeLedgerEntry(entry: LedgerEntry): string {
	return `${JSON.stringify(entry)}\n`;
}

/** Flatten entries for a SIEM or spreadsheet. */
export function ledgerToCsv(entries: LedgerEntry[]): string {
	const header = [
		"seq",
		"timestamp",
		"action",
		"actor",
		"host",
		"stackHash",
		"previousStackHash",
		"coreVersion",
		"services",
		"policyPassed",
		"ref",
		"entryHash",
	];
	const esc = (v: unknown) => {
		const s = v === undefined || v === null ? "" : String(v);
		return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};
	const rows = entries.map((e) => {
		const p = e.statement.predicate;
		return [
			e.seq,
			p.timestamp,
			p.action,
			p.actor,
			p.host,
			p.stackHash,
			p.previousStackHash,
			p.coreVersion,
			p.services.join(" "),
			p.policy ? p.policy.passed : "",
			p.ref,
			e.hash,
		]
			.map(esc)
			.join(",");
	});
	return `${[header.join(","), ...rows].join("\n")}\n`;
}
