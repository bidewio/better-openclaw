//! Network side: calendars, Bitcoin headers and Solana transactions.

use std::io::Read;
use std::time::Duration;

use crate::attestation::Attestation;
use crate::file::DetachedTimestampFile;
use crate::op::Op;
use crate::ser::Reader;
use crate::timestamp::Timestamp;
use crate::{base58, Error};

/// The public calendars the reference client uses.
pub const DEFAULT_CALENDARS: [&str; 4] = [
    "https://alice.btc.calendar.opentimestamps.org",
    "https://bob.btc.calendar.opentimestamps.org",
    "https://finney.calendar.eternitywall.com",
    "https://btc.calendar.catallaxy.com",
];
pub const DEFAULT_ESPLORA: &str = "https://blockstream.info/api";
pub const DEFAULT_SOLANA_RPC: &str = "https://api.mainnet-beta.solana.com";

const ACCEPT: &str = "application/vnd.opentimestamps.v1";
const MAX_RESPONSE: u64 = 10_000;

pub(crate) fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .user_agent(concat!("ots-anchor/", env!("CARGO_PKG_VERSION")))
        .build()
}

fn body(resp: ureq::Response) -> Result<Vec<u8>, Error> {
    let mut buf = Vec::new();
    resp.into_reader()
        .take(MAX_RESPONSE)
        .read_to_end(&mut buf)
        .map_err(|e| Error::Network(e.to_string()))?;
    Ok(buf)
}

/// Submit a digest; the calendar answers with a pending proof for it.
pub fn submit(calendar: &str, digest: &[u8]) -> Result<Timestamp, Error> {
    let url = format!("{}/digest", calendar.trim_end_matches('/'));
    let resp = agent()
        .post(&url)
        .set("Accept", ACCEPT)
        .send_bytes(digest)
        .map_err(|e| Error::Network(format!("{calendar}: {e}")))?;
    Timestamp::deserialize(&mut Reader::new(&body(resp)?), digest.to_vec())
}

/// Ask a calendar for the rest of a pending proof. `None` while it isn't anchored yet.
pub fn fetch_upgrade(calendar: &str, commitment: &[u8]) -> Result<Option<Timestamp>, Error> {
    let url = format!(
        "{}/timestamp/{}",
        calendar.trim_end_matches('/'),
        hex::encode(commitment)
    );
    match agent().get(&url).set("Accept", ACCEPT).call() {
        Ok(resp) => Ok(Some(Timestamp::deserialize(
            &mut Reader::new(&body(resp)?),
            commitment.to_vec(),
        )?)),
        Err(ureq::Error::Status(404, _)) => Ok(None),
        Err(e) => Err(Error::Network(format!("{calendar}: {e}"))),
    }
}

/// Stamp a file digest: a random nonce keeps the digest private from the calendars.
/// Succeeds when at least `min_ok` calendars answer.
pub fn stamp(
    hash_op: Op,
    digest: Vec<u8>,
    calendars: &[&str],
    min_ok: usize,
) -> Result<DetachedTimestampFile, Error> {
    let mut file = DetachedTimestampFile::from_digest(hash_op, digest)?;
    let nonce = Op::Append(rand::random::<[u8; 16]>().to_vec());
    let after_nonce = nonce.apply(&file.timestamp.msg)?;
    let tip = Op::Sha256.apply(&after_nonce)?;
    let mut tip_ts = Timestamp::new(tip.clone());
    let mut errors = Vec::new();
    let mut ok = 0;
    for c in calendars {
        match submit(c, &tip) {
            Ok(ts) => {
                tip_ts.merge(ts)?;
                ok += 1;
            }
            Err(e) => errors.push(e.to_string()),
        }
    }
    if ok < min_ok.max(1) {
        return Err(Error::Network(format!(
            "only {ok} calendar(s) answered: {}",
            errors.join("; ")
        )));
    }
    let mut nonce_ts = Timestamp::new(after_nonce);
    nonce_ts.ops.push((Op::Sha256, tip_ts));
    file.timestamp.ops.push((nonce, nonce_ts));
    Ok(file)
}

/// Replace pending attestations with the calendars' completed proofs where they're ready.
/// Only calendars in `allowed` are contacted. Returns how many pending attestations were upgraded.
pub fn upgrade(file: &mut DetachedTimestampFile, allowed: &[&str]) -> Result<usize, Error> {
    let pending: Vec<(Vec<u8>, String)> = file
        .timestamp
        .attestations()
        .into_iter()
        .filter_map(|r| match r.attestation {
            Attestation::Pending { uri } => Some((r.msg.to_vec(), uri.clone())),
            _ => None,
        })
        .collect();
    let mut upgraded = 0;
    for (msg, uri) in pending {
        if !allowed
            .iter()
            .any(|a| a.trim_end_matches('/') == uri.trim_end_matches('/'))
        {
            continue;
        }
        if let Some(ts) = fetch_upgrade(&uri, &msg)? {
            if ts.is_complete() {
                file.timestamp.graft(ts)?;
                upgraded += 1;
            }
        }
    }
    Ok(upgraded)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Verified {
    /// Anchored in Bitcoin: the block's time is the latest the file can have existed.
    Bitcoin { height: u64, block_time: u64 },
    Solana {
        cluster: String,
        slot: u64,
        block_time: Option<u64>,
    },
}

/// Check a Bitcoin attestation: the message must be the block's merkle root.
pub fn verify_bitcoin(esplora: &str, msg: &[u8], height: u64) -> Result<Verified, Error> {
    let base = esplora.trim_end_matches('/');
    let a = agent();
    let hash = a
        .get(&format!("{base}/block-height/{height}"))
        .call()
        .map_err(|e| Error::Network(e.to_string()))?
        .into_string()
        .map_err(|e| Error::Network(e.to_string()))?;
    let block: serde_json::Value = a
        .get(&format!("{base}/block/{}", hash.trim()))
        .call()
        .map_err(|e| Error::Network(e.to_string()))?
        .into_json()
        .map_err(|e| Error::Network(e.to_string()))?;
    let root = block["merkle_root"]
        .as_str()
        .ok_or(Error::Verification("no merkle root".into()))?;
    // Esplora prints the root byte-reversed, as Bitcoin Core does.
    let mut ours = msg.to_vec();
    ours.reverse();
    if hex::encode(&ours) != root {
        return Err(Error::Verification(format!(
            "block {height} has merkle root {root}, not this proof's"
        )));
    }
    let block_time = block["timestamp"].as_u64().unwrap_or(0);
    Ok(Verified::Bitcoin { height, block_time })
}

/// Check a Solana attestation: the transaction must be finalized at that slot and
/// carry the message, hex-encoded, in a memo.
pub fn verify_solana(
    rpc: &str,
    msg: &[u8],
    cluster: &str,
    slot: u64,
    signature: &[u8],
) -> Result<Verified, Error> {
    let sig = base58::encode(signature);
    let req = serde_json::json!({
        "jsonrpc": "2.0", "id": 1, "method": "getTransaction",
        "params": [sig, {"encoding": "jsonParsed", "commitment": "finalized", "maxSupportedTransactionVersion": 0}]
    });
    let resp: serde_json::Value = agent()
        .post(rpc)
        .send_json(req)
        .map_err(|e| Error::Network(e.to_string()))?
        .into_json()
        .map_err(|e| Error::Network(e.to_string()))?;
    let tx = &resp["result"];
    if tx.is_null() {
        return Err(Error::Verification(format!(
            "transaction {sig} not found or not finalized"
        )));
    }
    if tx["slot"].as_u64() != Some(slot) {
        return Err(Error::Verification(format!(
            "transaction {sig} is not in slot {slot}"
        )));
    }
    let want = hex::encode(msg);
    let memos = tx["transaction"]["message"]["instructions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|i| i["program"] == "spl-memo")
        .filter_map(|i| i["parsed"].as_str());
    if !memos.into_iter().any(|m| m.contains(&want)) {
        return Err(Error::Verification(format!(
            "transaction {sig} has no memo with this proof's commitment"
        )));
    }
    Ok(Verified::Solana {
        cluster: cluster.to_string(),
        slot,
        block_time: tx["blockTime"].as_u64(),
    })
}
