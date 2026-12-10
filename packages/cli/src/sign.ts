import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { canonicalJson, type LedgerEntry, verifyLedger } from "@better-openclaw/core";
import pc from "picocolors";
import { readLedgerEntries } from "./stack-record.js";

export const ATTESTATIONS_DIR = ".boc/attestations";

type Exec = (args: string[]) => string;
const cosign: Exec = (args) =>
	execFileSync("cosign", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function paths(dir: string, seq: number) {
	const base = join(dir, ATTESTATIONS_DIR, String(seq).padStart(5, "0"));
	return { statement: `${base}.statement.json`, bundle: `${base}.sigstore.json` };
}

/** The exact bytes that get signed for an entry: its hash-covered content. */
export function signedPayload(e: LedgerEntry): string {
	return canonicalJson({ seq: e.seq, prev: e.prev, hash: e.hash, statement: e.statement });
}

function requireCosign(exec: Exec): void {
	try {
		exec(["version"]);
	} catch {
		throw new Error(
			"cosign is not installed. See https://docs.sigstore.dev/cosign/system_config/installation/",
		);
	}
}

/**
 * Sign every ledger entry that has no signature yet. With --key (a file or a
 * KMS URI) signs with that key; without, uses Sigstore keyless signing, which
 * records the signature in the public Rekor transparency log.
 */
export function runSign(dirArg: string, opts: { key?: string; json?: boolean; exec?: Exec }): void {
	const dir = resolve(dirArg);
	const exec = opts.exec ?? cosign;
	requireCosign(exec);
	const entries = readLedgerEntries(dir);
	const check = verifyLedger(entries);
	if (!check.ok)
		throw new Error(
			`Ledger is broken at entry ${check.brokenAt} (${check.reason}); refusing to sign.`,
		);
	mkdirSync(join(dir, ATTESTATIONS_DIR), { recursive: true });

	const signed: number[] = [];
	for (const e of entries) {
		const p = paths(dir, e.seq);
		if (existsSync(p.bundle)) continue;
		writeFileSync(p.statement, signedPayload(e));
		exec([
			"sign-blob",
			"--yes",
			...(opts.key ? ["--key", opts.key] : []),
			"--bundle",
			p.bundle,
			p.statement,
		]);
		signed.push(e.seq);
	}
	if (opts.json) console.log(JSON.stringify({ signed, total: entries.length }));
	else
		console.log(
			pc.green(
				`Signed ${signed.length} new entr${signed.length === 1 ? "y" : "ies"} (${entries.length} in ledger).`,
			),
		);
}

export function runSignVerify(
	dirArg: string,
	opts: { key?: string; identity?: string; issuer?: string; json?: boolean; exec?: Exec },
): void {
	const dir = resolve(dirArg);
	const exec = opts.exec ?? cosign;
	requireCosign(exec);
	if (!opts.key && !(opts.identity && opts.issuer))
		throw new Error("Pass --key, or --identity and --issuer for keyless signatures.");
	const results: { seq: number; status: "valid" | "invalid" | "unsigned"; reason?: string }[] = [];
	const entries = readLedgerEntries(dir);
	// No ledger means nothing was checked: that is not a pass.
	if (entries.length === 0) {
		if (opts.json)
			console.log(JSON.stringify({ ok: false, results, reason: "no ledger entries" }, null, 2));
		else console.error(pc.red(`\nNo ledger entries in "${dir}"; nothing to verify.\n`));
		process.exit(1);
	}
	for (const e of entries) {
		const p = paths(dir, e.seq);
		if (!existsSync(p.bundle)) {
			results.push({ seq: e.seq, status: "unsigned" });
			continue;
		}
		// Re-derive the payload from the ledger so an edited statement file cannot pass.
		writeFileSync(p.statement, signedPayload(e));
		try {
			exec([
				"verify-blob",
				"--bundle",
				p.bundle,
				...(opts.key
					? ["--key", opts.key]
					: [
							"--certificate-identity",
							opts.identity ?? "",
							"--certificate-oidc-issuer",
							opts.issuer ?? "",
						]),
				p.statement,
			]);
			results.push({ seq: e.seq, status: "valid" });
		} catch (err) {
			results.push({
				seq: e.seq,
				status: "invalid",
				reason: err instanceof Error ? err.message.split("\n")[0] : String(err),
			});
		}
	}
	const ok = results.every((r) => r.status === "valid");
	if (opts.json) console.log(JSON.stringify({ ok, results }, null, 2));
	else {
		for (const r of results) {
			const mark =
				r.status === "valid"
					? pc.green("valid   ")
					: r.status === "unsigned"
						? pc.yellow("unsigned")
						: pc.red("INVALID ");
			console.log(`  ${mark} entry ${r.seq}${r.reason ? pc.dim(` ${r.reason}`) : ""}`);
		}
		console.log(
			ok
				? pc.green("\nAll entries signed and valid.\n")
				: pc.red("\nSome entries are unsigned or invalid.\n"),
		);
	}
	if (!ok) process.exit(1);
}
