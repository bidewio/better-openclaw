# ots-anchor

OpenTimestamps proofs in Rust, with Solana as a second anchor next to Bitcoin.

- Reads and writes `.ots` files byte for byte like the reference client.
- Stamps files through the public calendars and upgrades pending proofs.
- Verifies Bitcoin attestations against block headers (any Esplora server).
- Adds a **Solana attestation**: a commitment written in a memo transaction,
  verified through any Solana JSON-RPC node. Tools that don't know it skip it
  as an unknown attestation, which the format allows, so these proofs still
  open everywhere.

- Runs an **OpenTimestamps calendar anchored to Solana** (`ots-calendar`):
  it batches digests into a Merkle tree and posts each round's root in one
  memo transaction.

Status: second milestone. Parsing, serialisation, the calendar client, Bitcoin
verification, the Solana attestation, posting to Solana and the calendar
server are in. The WASM and Node builds come next.

## Command line

```bash
cargo install --path .              # from this directory
ots-anchor stamp report.pdf         # writes report.pdf.ots (pending)
ots-anchor upgrade report.pdf.ots   # a few hours later: anchored in Bitcoin
                                    # (add --calendar <url> to trust your own calendar)
ots-anchor verify report.pdf.ots    # checks the file and every attestation
ots-anchor info report.pdf.ots      # prints the proof tree
```

`verify` takes `--esplora <url>` and `--solana-rpc <url>` to use your own nodes.

## Calendar server

```bash
cargo install --path . --features calendar
solana-keygen new -o calendar.json            # pays one fee per round
ots-calendar --data ./cal --public-url https://ots.example.com \
  --keypair calendar.json --rpc https://api.mainnet-beta.solana.com --cluster mainnet-beta
```

It speaks the calendar protocol the reference client uses, so any
OpenTimestamps client can stamp with it:

- `POST /digest` takes a digest (up to 64 bytes) and answers with a pending
  proof: the time prepended, an HMAC appended, and a pending attestation
  naming `--public-url`.
- `GET /timestamp/<hex>` answers with the rest of the proof once its round is
  anchored, or 404 while it's pending.

Every `--interval` seconds (default 600) the waiting commitments are sealed
into a round, joined in a Merkle tree the way the Bitcoin calendars do it, and
the root is posted, hex-encoded, in an SPL Memo transaction. Once that
transaction is finalized, each commitment's proof ends in a Solana
attestation. A round's journal and transaction signature are kept on disk, so
a restart waits for the transaction it already sent instead of posting again;
one that never lands is sent again with a fresh blockhash.

Defaults point at devnet. The transaction is built without the Solana SDK;
its bytes are pinned by a test vector from the reference implementation, and
CI runs the whole flow against `solana-test-validator`.

## Library

```rust
use ots_anchor::{Attestation, DetachedTimestampFile};

let proof = DetachedTimestampFile::from_bytes(&std::fs::read("report.pdf.ots")?)?;
assert!(proof.matches(&std::fs::read("report.pdf")?)?);
for r in proof.timestamp.attestations() {
    match r.attestation {
        Attestation::Bitcoin { height } => println!("Bitcoin block {height}"),
        Attestation::Solana { slot, .. } => println!("Solana slot {slot}"),
        other => println!("{other}"),
    }
}
```

Without default features (`default-features = false`) the crate has no
network code and no I/O, for embedded and WASM use.

## The Solana attestation

| Field | Encoding |
| --- | --- |
| Tag | `e6d578b526422549`: the first 8 bytes of SHA-256("opentimestamps solana attestation v1") |
| Cluster | varbytes, UTF-8 (`mainnet-beta`, `devnet`) |
| Slot | varuint |
| Signature | varbytes, the 64-byte transaction signature |

The attested message, hex-encoded, must appear in an SPL Memo instruction of
that transaction, finalized at that slot.

## License

MIT or Apache-2.0, at your option.
