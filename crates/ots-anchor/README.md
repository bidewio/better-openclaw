# ots-anchor

OpenTimestamps proofs in Rust, with Solana as a second anchor next to Bitcoin.

- Reads and writes `.ots` files byte for byte like the reference client.
- Stamps files through the public calendars and upgrades pending proofs.
- Verifies Bitcoin attestations against block headers (any Esplora server).
- Adds a **Solana attestation**: a commitment written in a memo transaction,
  verified through any Solana JSON-RPC node. Tools that don't know it skip it
  as an unknown attestation, which the format allows, so these proofs still
  open everywhere.

Status: first milestone. Parsing, serialisation, the calendar client, Bitcoin
verification and the Solana attestation format are in. Posting to Solana, the
aggregating calendar server and the WASM and Node builds come next.

## Command line

```bash
cargo install --path .              # from this directory
ots-anchor stamp report.pdf         # writes report.pdf.ots (pending)
ots-anchor upgrade report.pdf.ots   # a few hours later: anchored in Bitcoin
ots-anchor verify report.pdf.ots    # checks the file and every attestation
ots-anchor info report.pdf.ots      # prints the proof tree
```

`verify` takes `--esplora <url>` and `--solana-rpc <url>` to use your own nodes.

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
