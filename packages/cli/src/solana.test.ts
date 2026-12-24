import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type GenerationInput, generate, getPresetById } from "@better-openclaw/core";
import { describe, expect, it } from "vitest";
import { runAnchorSolana, runAnchorVerify, solanaMemoFor } from "./anchor.js";
import {
	base58Decode,
	base58Encode,
	ed25519Sign,
	ed25519Verify,
	MEMO_PROGRAM_ID,
	memoMessage,
	publicKeyOfSeed,
	type Rpc,
	sendMemo,
} from "./solana.js";
import { recordStack } from "./stack-record.js";

const hex = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));
// RFC 8032, Ed25519 test 1
const SEED = hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
const PUB = hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
const SIG_EMPTY =
	"e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b";
const BLOCKHASH = base58Encode(new Uint8Array(32).fill(7));

describe("base58", () => {
	it("round-trips and keeps leading zeros", () => {
		expect(base58Decode("11111111111111111111111111111111")).toEqual(new Uint8Array(32));
		expect(base58Decode(MEMO_PROGRAM_ID)).toHaveLength(32);
		expect(base58Encode(base58Decode(MEMO_PROGRAM_ID))).toBe(MEMO_PROGRAM_ID);
		expect(base58Encode(Uint8Array.from([0, 0, 1]))).toBe("112");
	});
});

describe("ed25519", () => {
	it("matches the RFC 8032 vector", () => {
		expect(Buffer.from(publicKeyOfSeed(SEED)).toString("hex")).toBe(
			Buffer.from(PUB).toString("hex"),
		);
		expect(Buffer.from(ed25519Sign(new Uint8Array(0), SEED)).toString("hex")).toBe(SIG_EMPTY);
		expect(ed25519Verify(new Uint8Array(0), hex(SIG_EMPTY), PUB)).toBe(true);
	});
});

describe("memo transaction", () => {
	it("lays out a one-signer legacy message with the memo program", () => {
		const msg = memoMessage(PUB, BLOCKHASH, "hello");
		expect([...msg.subarray(0, 4)]).toEqual([1, 0, 1, 2]);
		expect(msg.subarray(4, 36)).toEqual(PUB);
		expect(msg.subarray(36, 68)).toEqual(base58Decode(MEMO_PROGRAM_ID));
		expect(Buffer.from(msg.subarray(-5)).toString()).toBe("hello");
	});

	it("sends a signed transaction and waits for confirmation", async () => {
		const calls: { method: string; params: unknown[] }[] = [];
		let polls = 0;
		const rpc: Rpc = async (method, params) => {
			calls.push({ method, params });
			if (method === "getLatestBlockhash") return { value: { blockhash: BLOCKHASH } };
			if (method === "sendTransaction") return "sig";
			if (method === "getSignatureStatuses")
				return {
					value: [++polls < 2 ? null : { slot: 42, confirmationStatus: "confirmed", err: null }],
				};
			throw new Error(method);
		};
		const out = await sendMemo(rpc, { publicKey: PUB, secretSeed: SEED }, "memo-text", {
			pollMs: 1,
		});
		expect(out.slot).toBe(42);
		// The blockhash and the preflight check must read the same chain state.
		const param = (m: string, i: number) => calls.find((c) => c.method === m)?.params[i];
		expect(param("getLatestBlockhash", 0)).toMatchObject({ commitment: "confirmed" });
		expect(param("sendTransaction", 1)).toMatchObject({ preflightCommitment: "confirmed" });
		const wire = Buffer.from(
			String(calls.find((c) => c.method === "sendTransaction")?.params[0]),
			"base64",
		);
		expect(wire[0]).toBe(1);
		const sig = wire.subarray(1, 65);
		const message = wire.subarray(65);
		expect(ed25519Verify(message, sig, PUB)).toBe(true);
		expect(base58Encode(sig)).toBe(out.signature);
		expect(message.toString()).toContain("memo-text");
	});
});

describe("anchor --solana", () => {
	it("records the anchor and verifies it against the memo", async () => {
		process.env.BOC_ACTOR = "t@x";
		const dir = mkdtempSync(join(tmpdir(), "boc-sol-"));
		const p = getPresetById("minimal");
		const input = {
			projectName: "s",
			services: p?.services ?? [],
			skillPacks: [],
			aiProviders: [],
			gsdRuntimes: [],
			notificationProviders: [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			deployment: "local",
			deploymentType: "docker",
			generateSecrets: true,
			openclawVersion: "latest",
			monitoring: false,
			openclawImage: "official",
			openclawInstallMethod: "docker",
			deployTarget: "local",
			hardened: true,
		} as GenerationInput;
		const { entry } = recordStack(dir, input, generate(input), "generate");
		const keypair = join(dir, "id.json");
		writeFileSync(keypair, JSON.stringify([...SEED, ...PUB]));

		let sentMemo = "";
		const rpc: Rpc = async (method, params) => {
			if (method === "getLatestBlockhash") return { value: { blockhash: BLOCKHASH } };
			if (method === "sendTransaction") {
				sentMemo = Buffer.from(String(params[0]), "base64").subarray(65).toString("utf8");
				return "sig";
			}
			if (method === "getSignatureStatuses")
				return { value: [{ slot: 7, confirmationStatus: "finalized", err: null }] };
			if (method === "getTransaction")
				return {
					slot: 7,
					blockTime: 1_800_000_000,
					meta: {
						logMessages: [`Program log: Memo (len 99): "${solanaMemoFor(entry.seq, entry.hash)}"`],
					},
				};
			throw new Error(method);
		};
		await runAnchorSolana(dir, { keypair, cluster: "localnet", json: true, rpcImpl: rpc });
		expect(sentMemo).toContain(entry.hash);
		expect(readdirSync(join(dir, ".boc/anchors"))).toContain("00000.localnet.solana.json");
		await runAnchorVerify(dir, { json: true, rpcImpl: rpc });

		// Another cluster is another anchor: a new transaction, a separate record.
		sentMemo = "";
		await runAnchorSolana(dir, { keypair, cluster: "devnet", json: true, rpcImpl: rpc });
		expect(sentMemo).toContain(entry.hash);
		expect(readdirSync(join(dir, ".boc/anchors"))).toContain("00000.devnet.solana.json");
		// The same cluster again sends nothing.
		sentMemo = "";
		await runAnchorSolana(dir, { keypair, cluster: "devnet", json: true, rpcImpl: rpc });
		expect(sentMemo).toBe("");
	});
});
