import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { verifyLedger } from "@better-openclaw/core";
import pc from "picocolors";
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
