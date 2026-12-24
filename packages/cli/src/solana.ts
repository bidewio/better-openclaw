import { createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** SPL Memo program (v2). */
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

export const CLUSTERS: Record<string, string> = {
	devnet: "https://api.devnet.solana.com",
	testnet: "https://api.testnet.solana.com",
	"mainnet-beta": "https://api.mainnet-beta.solana.com",
	localnet: "http://127.0.0.1:8899",
};

// ── base58 (Bitcoin alphabet, as Solana uses) ───────────────────────────────

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Encode(bytes: Uint8Array): string {
	let n = 0n;
	for (const b of bytes) n = (n << 8n) | BigInt(b);
	let out = "";
	while (n > 0n) {
		out = ALPHABET[Number(n % 58n)] + out;
		n /= 58n;
	}
	for (const b of bytes) {
		if (b !== 0) break;
		out = `1${out}`;
	}
	return out;
}

export function base58Decode(text: string): Uint8Array {
	let n = 0n;
	for (const c of text) {
		const i = ALPHABET.indexOf(c);
		if (i < 0) throw new Error(`Invalid base58 character "${c}"`);
		n = n * 58n + BigInt(i);
	}
	const bytes: number[] = [];
	while (n > 0n) {
		bytes.unshift(Number(n & 0xffn));
		n >>= 8n;
	}
	for (const c of text) {
		if (c !== "1") break;
		bytes.unshift(0);
	}
	return Uint8Array.from(bytes);
}

// ── keys ────────────────────────────────────────────────────────────────────

export interface Keypair {
	publicKey: Uint8Array;
	secretSeed: Uint8Array;
}

/** Read a Solana CLI keypair file: a JSON array of 64 bytes (seed then public key). */
export function readKeypair(path = join(homedir(), ".config/solana/id.json")): Keypair {
	if (!existsSync(path))
		throw new Error(`No Solana keypair at ${path}. Create one with solana-keygen new.`);
	const bytes = Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]);
	if (bytes.length !== 64) throw new Error(`${path} is not a 64-byte Solana keypair`);
	return { secretSeed: bytes.slice(0, 32), publicKey: bytes.slice(32) };
}

// Ed25519 keys in DER, so node:crypto can sign with a raw 32-byte seed.
const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function ed25519Sign(message: Uint8Array, seed: Uint8Array): Uint8Array {
	const key = createPrivateKey({
		key: Buffer.concat([PKCS8_PREFIX, seed]),
		format: "der",
		type: "pkcs8",
	});
	return edSign(null, message, key);
}

export function ed25519Verify(
	message: Uint8Array,
	signature: Uint8Array,
	publicKey: Uint8Array,
): boolean {
	const key = createPublicKey({
		key: Buffer.concat([SPKI_PREFIX, publicKey]),
		format: "der",
		type: "spki",
	});
	return edVerify(null, message, key, signature);
}

export function publicKeyOfSeed(seed: Uint8Array): Uint8Array {
	const key = createPrivateKey({
		key: Buffer.concat([PKCS8_PREFIX, seed]),
		format: "der",
		type: "pkcs8",
	});
	const der = createPublicKey(key).export({ format: "der", type: "spki" });
	return Uint8Array.from(der.subarray(SPKI_PREFIX.length));
}

// ── transaction ─────────────────────────────────────────────────────────────

function compactU16(n: number): number[] {
	const out: number[] = [];
	let v = n;
	for (;;) {
		const byte = v & 0x7f;
		v >>= 7;
		if (v === 0) {
			out.push(byte);
			return out;
		}
		out.push(byte | 0x80);
	}
}

/**
 * The legacy message for one memo instruction paid and signed by `payer`:
 * header, account keys [payer, memo program], recent blockhash, instruction.
 */
export function memoMessage(payer: Uint8Array, recentBlockhash: string, memo: string): Uint8Array {
	const program = base58Decode(MEMO_PROGRAM_ID);
	const blockhash = base58Decode(recentBlockhash);
	if (payer.length !== 32 || program.length !== 32 || blockhash.length !== 32)
		throw new Error("Solana keys and blockhashes are 32 bytes");
	const data = Buffer.from(memo, "utf8");
	return Uint8Array.from([
		1, // required signatures
		0, // read-only signed accounts
		1, // read-only unsigned accounts (the memo program)
		...compactU16(2),
		...payer,
		...program,
		...blockhash,
		...compactU16(1), // one instruction
		1, // program id index
		...compactU16(1),
		0, // the payer signs the memo, so the memo names who anchored it
		...compactU16(data.length),
		...data,
	]);
}

/** A signed transaction, wire format: signatures then message. */
export function signedTransaction(
	message: Uint8Array,
	seed: Uint8Array,
): { wire: Uint8Array; signature: string } {
	const sig = ed25519Sign(message, seed);
	return {
		wire: Uint8Array.from([...compactU16(1), ...sig, ...message]),
		signature: base58Encode(sig),
	};
}

// ── RPC ─────────────────────────────────────────────────────────────────────

/** `signal` lets a caller abort a request whose time budget ran out. */
export type Rpc = (method: string, params: unknown[], signal?: AbortSignal) => Promise<unknown>;

export function httpRpc(url: string, fetchImpl: typeof fetch = fetch): Rpc {
	let id = 0;
	return async (method, params, signal) => {
		const res = await fetchImpl(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
			signal,
		});
		if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
		const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
		if (body.error)
			throw new Error(`${method}: ${body.error.message ?? JSON.stringify(body.error)}`);
		return body.result;
	};
}

/** Send a memo and wait until the cluster confirms it. */
export async function sendMemo(
	rpc: Rpc,
	keypair: Keypair,
	memo: string,
	opts: {
		timeoutMs?: number;
		pollMs?: number;
		/** Called once the transaction is sent, before confirmation, so the signature can be saved. */
		onSubmitted?: (signature: string) => void;
	} = {},
): Promise<{ signature: string; slot?: number }> {
	const latest = (await rpc("getLatestBlockhash", [{ commitment: "confirmed" }])) as {
		value: { blockhash: string };
	};
	const message = memoMessage(keypair.publicKey, latest.value.blockhash, memo);
	const { wire, signature } = signedTransaction(message, keypair.secretSeed);
	await rpc("sendTransaction", [
		Buffer.from(wire).toString("base64"),
		// Preflight checks against finalized state by default, which is ~13s behind
		// the confirmed blockhash above: "Blockhash not found".
		{ encoding: "base64", preflightCommitment: "confirmed" },
	]);
	opts.onSubmitted?.(signature);

	const confirmed = await waitForConfirmation(rpc, signature, opts);
	if (confirmed) return confirmed;
	throw new Error(
		`Transaction ${signature} was not confirmed in time; check it later with anchor verify.`,
	);
}

/**
 * Poll until the signature is confirmed or the deadline passes. Every request
 * gets only the time left, and is aborted when it runs out.
 */
export async function waitForConfirmation(
	rpc: Rpc,
	signature: string,
	opts: { timeoutMs?: number; pollMs?: number } = {},
): Promise<{ signature: string; slot?: number } | undefined> {
	const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
	while (Date.now() < deadline) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
		let status: { value: ({ slot: number; confirmationStatus?: string; err: unknown } | null)[] };
		try {
			status = (await Promise.race([
				rpc("getSignatureStatuses", [[signature]], controller.signal),
				new Promise((_, reject) =>
					controller.signal.addEventListener("abort", () => reject(new Error("timed out"))),
				),
			])) as typeof status;
		} catch (err) {
			if (controller.signal.aborted) return undefined;
			throw err;
		} finally {
			clearTimeout(timer);
		}
		const s = status.value[0];
		if (s?.err) throw new Error(`Transaction ${signature} failed: ${JSON.stringify(s.err)}`);
		if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized"))
			return { signature, slot: s.slot };
		const wait = Math.min(opts.pollMs ?? 1000, Math.max(0, deadline - Date.now()));
		await new Promise((r) => setTimeout(r, wait));
	}
	return undefined;
}

/** Fetch a transaction and return its memo text, or undefined if it has none. */
export async function memoOf(
	rpc: Rpc,
	signature: string,
): Promise<{ memo?: string; slot?: number; blockTime?: number }> {
	const tx = (await rpc("getTransaction", [
		signature,
		{ encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 },
	])) as {
		slot: number;
		blockTime?: number;
		meta?: { err?: unknown; logMessages?: string[] };
	} | null;
	// A failed transaction can still log its memo; it anchors nothing.
	if (!tx || tx.meta?.err) return {};
	// The memo program logs: `Program log: Memo (len N): "<text>"`
	const line = tx.meta?.logMessages?.find((l) => l.includes("Memo (len"));
	const memo = line ? /Memo \(len \d+\): "(.*)"$/.exec(line)?.[1] : undefined;
	return { memo, slot: tx.slot, blockTime: tx.blockTime };
}
