import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { verifyLedger } from "@better-openclaw/core";
import pc from "picocolors";
import { CLUSTERS, httpRpc, memoOf, type Rpc, readKeypair, sendMemo } from "./solana.js";
import { readLedgerEntries } from "./stack-record.js";

export const ANCHORS_DIR = ".boc/anchors";

/** Public OpenTimestamps calendars, tried in order. */
export const DEFAULT_CALENDARS = [
	"https://a.pool.opentimestamps.org",
	"https://b.pool.opentimestamps.org",
	"https://a.pool.eternitywall.com",
];

/** Magic bytes that open every detached .ots file (python-opentimestamps HEADER_MAGIC). */
const OTS_HEADER = Buffer.from([
	0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00,
	0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94,
]);
const OTS_MAJOR_VERSION = 0x01;
const OP_SHA256 = 0x08;

/**
 * A detached timestamp file: header, version, the file's hash operation and
 * digest, then the calendar's timestamp for that digest. Readable by the
 * standard `ots` client (`ots upgrade`, `ots verify`).
 */
export function detachedOts(fileDigest: Buffer, calendarTimestamp: Buffer): Buffer {
	if (fileDigest.length !== 32) throw new Error("expected a 32-byte sha256 digest");
	return Buffer.concat([
		OTS_HEADER,
		Buffer.from([OTS_MAJOR_VERSION, OP_SHA256]),
		fileDigest,
		calendarTimestamp,
	]);
}

type Fetch = (
	url: string,
	init: { method: string; headers: Record<string, string>; body: Uint8Array },
) => Promise<{
	ok: boolean;
	status: number;
	arrayBuffer(): Promise<ArrayBuffer>;
}>;

async function submit(
	digest: Buffer,
	calendars: string[],
	fetchImpl: Fetch,
): Promise<{ calendar: string; timestamp: Buffer }> {
	const errors: string[] = [];
	for (const calendar of calendars) {
		try {
			const res = await fetchImpl(`${calendar.replace(/\/$/, "")}/digest`, {
				method: "POST",
				headers: { Accept: "application/vnd.opentimestamps.v1", "User-Agent": "better-openclaw" },
				body: new Uint8Array(digest),
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			return { calendar, timestamp: Buffer.from(await res.arrayBuffer()) };
		} catch (err) {
			errors.push(`${calendar}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	throw new Error(`No calendar accepted the timestamp:\n  ${errors.join("\n  ")}`);
}

/**
 * Timestamp a ledger entry with OpenTimestamps. Writes `.boc/anchors/<seq>.txt`
 * holding the entry hash, and `<seq>.txt.ots`, a pending proof that Bitcoin
 * confirms within hours. Anchoring the newest entry covers every entry before
 * it, because each entry contains its predecessor's hash.
 */
export async function runAnchor(
	dirArg: string,
	opts: { seq?: string; calendar?: string[]; json?: boolean; fetch?: Fetch },
): Promise<void> {
	const dir = resolve(dirArg);
	const entries = readLedgerEntries(dir);
	const check = verifyLedger(entries);
	if (!check.ok)
		throw new Error(
			`Ledger is broken at entry ${check.brokenAt} (${check.reason}); refusing to anchor.`,
		);
	const entry =
		opts.seq !== undefined ? entries.find((e) => e.seq === Number(opts.seq)) : entries.at(-1);
	if (!entry)
		throw new Error(
			opts.seq !== undefined ? `No ledger entry ${opts.seq}` : "The ledger is empty.",
		);

	const base = join(dir, ANCHORS_DIR, String(entry.seq).padStart(5, "0"));
	const textPath = `${base}.txt`;
	const otsPath = `${textPath}.ots`;
	if (existsSync(otsPath)) {
		if (opts.json) console.log(JSON.stringify({ seq: entry.seq, ots: otsPath, existing: true }));
		else console.log(pc.yellow(`Entry ${entry.seq} is already anchored: ${otsPath}`));
		return;
	}

	const text = `${entry.hash}\n`;
	const digest = createHash("sha256").update(text).digest();
	const { calendar, timestamp } = await submit(
		digest,
		opts.calendar?.length ? opts.calendar : DEFAULT_CALENDARS,
		opts.fetch ?? (globalThis.fetch as unknown as Fetch),
	);
	mkdirSync(join(dir, ANCHORS_DIR), { recursive: true });
	writeFileSync(textPath, text);
	writeFileSync(otsPath, detachedOts(digest, timestamp));

	if (opts.json)
		console.log(JSON.stringify({ seq: entry.seq, entryHash: entry.hash, calendar, ots: otsPath }));
	else {
		console.log(pc.green(`Anchored ledger entry ${entry.seq} via ${calendar}.`));
		console.log(pc.dim(`  ${otsPath}`));
		console.log(
			pc.dim(
				"  The proof is pending until a Bitcoin block includes it (usually a few hours). Then run:",
			),
		);
		console.log(pc.dim(`    ots upgrade ${otsPath} && ots verify ${otsPath}`));
	}
}

export function listAnchors(dirArg: string): { seq: number; ots: string }[] {
	const dir = join(resolve(dirArg), ANCHORS_DIR);
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((f) => f.endsWith(".txt.ots"))
		.map((f) => ({ seq: Number(f.slice(0, 5)), ots: join(dir, f) }));
}

// ── Solana ──────────────────────────────────────────────────────────────────

export interface SolanaAnchor {
	seq: number;
	entryHash: string;
	cluster: string;
	signature: string;
	slot?: number;
	memo: string;
	payer: string;
}

export function solanaMemoFor(seq: number, entryHash: string): string {
	return `better-openclaw ledger ${seq} ${entryHash}`;
}

function resolveRpc(opts: { cluster?: string; rpc?: string }): { cluster: string; url: string } {
	const cluster = opts.cluster ?? "devnet";
	const url = opts.rpc ?? CLUSTERS[cluster];
	if (!url)
		throw new Error(
			`Unknown cluster "${cluster}". Use devnet, testnet, mainnet-beta or localnet, or pass --rpc.`,
		);
	return { cluster, url };
}

/**
 * Record a ledger entry's hash in a Solana memo transaction. Final in seconds;
 * costs the base fee (5,000 lamports per signature) from the keypair's account.
 */
export async function runAnchorSolana(
	dirArg: string,
	opts: {
		seq?: string;
		cluster?: string;
		rpc?: string;
		keypair?: string;
		json?: boolean;
		rpcImpl?: Rpc;
	},
): Promise<void> {
	const dir = resolve(dirArg);
	const entries = readLedgerEntries(dir);
	const check = verifyLedger(entries);
	if (!check.ok)
		throw new Error(
			`Ledger is broken at entry ${check.brokenAt} (${check.reason}); refusing to anchor.`,
		);
	const entry =
		opts.seq !== undefined ? entries.find((e) => e.seq === Number(opts.seq)) : entries.at(-1);
	if (!entry)
		throw new Error(
			opts.seq !== undefined ? `No ledger entry ${opts.seq}` : "The ledger is empty.",
		);

	const { cluster, url } = resolveRpc(opts);
	const rpc = opts.rpcImpl ?? httpRpc(url);
	const keypair = readKeypair(opts.keypair);
	const memo = solanaMemoFor(entry.seq, entry.hash);
	const { signature, slot } = await sendMemo(rpc, keypair, memo);

	const record: SolanaAnchor = {
		seq: entry.seq,
		entryHash: entry.hash,
		cluster,
		signature,
		slot,
		memo,
		payer: (await import("./solana.js")).base58Encode(keypair.publicKey),
	};
	mkdirSync(join(dir, ANCHORS_DIR), { recursive: true });
	const path = join(dir, ANCHORS_DIR, `${String(entry.seq).padStart(5, "0")}.solana.json`);
	writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);

	if (opts.json) console.log(JSON.stringify(record));
	else {
		console.log(
			pc.green(`Anchored ledger entry ${entry.seq} on Solana ${cluster} in slot ${slot ?? "?"}.`),
		);
		console.log(pc.dim(`  signature ${signature}`));
		console.log(pc.dim(`  ${path}`));
	}
}

/**
 * Check every Solana anchor: the transaction exists on its cluster, its memo
 * names the entry hash, and the ledger still holds that hash. OpenTimestamps
 * proofs are listed with the command that checks them.
 */
export async function runAnchorVerify(
	dirArg: string,
	opts: { rpc?: string; json?: boolean; rpcImpl?: Rpc },
): Promise<void> {
	const dir = resolve(dirArg);
	const entries = readLedgerEntries(dir);
	const byHash = new Map(entries.map((e) => [e.hash, e.seq]));
	const root = join(dir, ANCHORS_DIR);
	const results: {
		seq: number;
		kind: string;
		status: "valid" | "invalid" | "pending";
		detail: string;
	}[] = [];
	if (existsSync(root)) {
		for (const f of readdirSync(root).sort()) {
			if (f.endsWith(".solana.json")) {
				const a = JSON.parse(readFileSync(join(root, f), "utf8")) as SolanaAnchor;
				const rpc = opts.rpcImpl ?? httpRpc(opts.rpc ?? CLUSTERS[a.cluster] ?? "");
				try {
					const tx = await memoOf(rpc, a.signature);
					const memoOk = tx.memo === solanaMemoFor(a.seq, a.entryHash);
					const ledgerOk = byHash.get(a.entryHash) === a.seq;
					results.push({
						seq: a.seq,
						kind: "solana",
						status: memoOk && ledgerOk ? "valid" : "invalid",
						detail: !tx.memo
							? `transaction ${a.signature} not found on ${a.cluster}`
							: !memoOk
								? "memo does not match the entry"
								: !ledgerOk
									? "the ledger no longer holds this entry"
									: `slot ${tx.slot}${tx.blockTime ? `, ${new Date(tx.blockTime * 1000).toISOString()}` : ""}`,
					});
				} catch (err) {
					results.push({
						seq: a.seq,
						kind: "solana",
						status: "invalid",
						detail: err instanceof Error ? err.message : String(err),
					});
				}
			} else if (f.endsWith(".txt.ots")) {
				results.push({
					seq: Number(f.slice(0, 5)),
					kind: "opentimestamps",
					status: "pending",
					detail: `check with: ots verify ${join(root, f)}`,
				});
			}
		}
	}
	const ok = results.every((r) => r.status !== "invalid");
	if (opts.json) console.log(JSON.stringify({ ok, results }, null, 2));
	else if (results.length === 0) console.log(pc.yellow("No anchors yet."));
	else {
		for (const r of results) {
			const mark =
				r.status === "valid"
					? pc.green("valid  ")
					: r.status === "pending"
						? pc.yellow("ots    ")
						: pc.red("INVALID");
			console.log(`  ${mark} entry ${r.seq} (${r.kind}) ${pc.dim(r.detail)}`);
		}
	}
	if (!ok) process.exit(1);
}
