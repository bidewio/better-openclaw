//! Proofs from the reference client's examples
//! (github.com/opentimestamps/opentimestamps-client, `examples/`).

use ots_anchor::{Attestation, DetachedTimestampFile, Op, Timestamp};

fn load(name: &str) -> (Vec<u8>, DetachedTimestampFile, Vec<u8>) {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/vectors/");
    let bytes = std::fs::read(format!("{dir}{name}.ots")).unwrap();
    let content = std::fs::read(format!("{dir}{name}")).unwrap();
    let proof = DetachedTimestampFile::from_bytes(&bytes).unwrap();
    (bytes, proof, content)
}

#[test]
fn every_example_round_trips_byte_for_byte() {
    for name in [
        "hello-world.txt",
        "two-calendars.txt",
        "incomplete.txt",
        "merkle1.txt",
    ] {
        let (bytes, proof, content) = load(name);
        assert_eq!(proof.to_bytes(), bytes, "{name}");
        assert!(proof.matches(&content).unwrap(), "{name}");
        assert_eq!(proof.hash_op, Op::Sha256, "{name}");
    }
}

#[test]
fn hello_world_is_anchored_in_bitcoin_block_358391() {
    let (_, proof, _) = load("hello-world.txt");
    let heights: Vec<u64> = proof
        .timestamp
        .attestations()
        .iter()
        .filter_map(|r| match r.attestation {
            Attestation::Bitcoin { height } => Some(*height),
            _ => None,
        })
        .collect();
    assert_eq!(heights, vec![358391]);
    assert!(proof.timestamp.is_complete());
}

#[test]
fn incomplete_proof_is_pending_at_a_calendar() {
    let (_, proof, _) = load("incomplete.txt");
    assert!(!proof.timestamp.is_complete());
    let pending: Vec<String> = proof
        .timestamp
        .attestations()
        .iter()
        .filter_map(|r| match r.attestation {
            Attestation::Pending { uri } => Some(uri.clone()),
            _ => None,
        })
        .collect();
    assert_eq!(pending.len(), 1);
    assert!(pending[0].starts_with("https://"));
}

#[test]
fn two_calendars_fork_into_two_pending_branches() {
    let (_, proof, _) = load("two-calendars.txt");
    assert_eq!(proof.timestamp.attestations().len(), 2);
}

#[test]
fn every_attested_message_follows_from_its_path() {
    for name in [
        "hello-world.txt",
        "two-calendars.txt",
        "incomplete.txt",
        "merkle1.txt",
    ] {
        let (_, proof, _) = load(name);
        for r in proof.timestamp.attestations() {
            let mut msg = proof.digest().to_vec();
            for op in &r.path {
                msg = op.apply(&msg).unwrap();
            }
            assert_eq!(msg, r.msg, "{name}");
        }
    }
}

#[test]
fn info_lists_the_tree() {
    let (_, proof, _) = load("hello-world.txt");
    let text = proof.timestamp.describe();
    assert!(text.contains("verify Bitcoin block 358391"), "{text}");
}

#[test]
fn a_solana_attestation_survives_a_round_trip_and_merges() {
    let digest = Op::Sha256.apply(b"agent stack ledger head").unwrap();
    let mut proof = DetachedTimestampFile::from_digest(Op::Sha256, digest.clone()).unwrap();
    let mut other = Timestamp::new(digest);
    other.attestations.push(Attestation::Solana {
        cluster: "devnet".into(),
        slot: 42,
        signature: vec![9; 64],
    });
    proof.timestamp.merge(other).unwrap();
    let back = DetachedTimestampFile::from_bytes(&proof.to_bytes()).unwrap();
    assert_eq!(back, proof);
    assert!(back.timestamp.is_complete());
}

#[test]
fn rejects_truncated_and_foreign_files() {
    let (bytes, _, _) = load("hello-world.txt");
    assert!(DetachedTimestampFile::from_bytes(&bytes[..bytes.len() - 3]).is_err());
    assert!(DetachedTimestampFile::from_bytes(b"not a proof").is_err());
}

/// Needs the network: run with `cargo test -- --ignored` (CI does).
#[cfg(feature = "client")]
#[test]
#[ignore]
fn hello_world_verifies_against_a_real_bitcoin_header() {
    let (_, proof, _) = load("hello-world.txt");
    let r = proof
        .timestamp
        .attestations()
        .into_iter()
        .find(|r| matches!(r.attestation, Attestation::Bitcoin { .. }))
        .unwrap();
    let v = ots_anchor::client::verify_bitcoin(ots_anchor::client::DEFAULT_ESPLORA, r.msg, 358391)
        .unwrap();
    assert!(matches!(
        v,
        ots_anchor::client::Verified::Bitcoin { height: 358391, .. }
    ));
}
