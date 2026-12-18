//! An aggregating OpenTimestamps calendar: it accepts digests, batches them
//! into a Merkle tree, anchors the root, and serves each digest's proof.
//!
//! It speaks the calendar protocol the reference client uses (`POST /digest`,
//! `GET /timestamp/<hex>`), so `ots stamp`/`ots upgrade` and this crate's
//! client work with it unchanged. Storage is a directory:
//!
//! - `hmac.key`: 32 random bytes that make commitments this calendar's own.
//! - `journal`: commitments waiting for the next round, one hex line each.
//! - `rounds/<id>.journal` and `.receipt`: a round being anchored, and its
//!   transaction once sent, so a restart resumes instead of posting twice.
//! - `proofs/<xx>/<hex>`: each commitment's finished proof.
//!
//! Anchoring sits behind [`Anchor`]; [`crate::solana::Poster`] implements it.

use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::attestation::Attestation;
use crate::op::Op;
use crate::ser::{Reader, Writer};
use crate::timestamp::Timestamp;
use crate::Error;

/// Longest digest the calendar accepts (the reference server's limit).
pub const MAX_DIGEST: usize = 64;
const MAC_LEN: usize = 8;

/// Posts a message somewhere durable. Split in two so a calendar can write
/// down what it sent before waiting, and resume after a restart.
pub trait Anchor {
    /// Send `msg`; returns a receipt (for Solana, the transaction signature).
    fn send(&self, msg: &[u8]) -> Result<Vec<u8>, Error>;
    /// The attestation once the receipt is final; `None` if it never landed
    /// and the message should be sent again.
    fn wait(&self, receipt: &[u8]) -> Result<Option<Attestation>, Error>;
}

#[cfg(feature = "solana")]
impl Anchor for crate::solana::Poster {
    fn send(&self, msg: &[u8]) -> Result<Vec<u8>, Error> {
        Ok(crate::solana::Poster::send(self, hex::encode(msg).as_bytes())?.to_vec())
    }
    fn wait(&self, receipt: &[u8]) -> Result<Option<Attestation>, Error> {
        let sig: [u8; 64] = receipt
            .try_into()
            .map_err(|_| Error::Malformed("receipt is not a signature"))?;
        crate::solana::Poster::wait(self, &sig)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Lookup {
    Complete(Timestamp),
    Pending,
    Unknown,
}

/// Commitments sealed together, anchored by one transaction.
#[derive(Clone, Debug)]
pub struct Round {
    pub id: String,
    pub commitments: Vec<Vec<u8>>,
}

pub struct Calendar {
    dir: PathBuf,
    uri: String,
    key: [u8; 32],
    journal: File,
    pending: HashSet<Vec<u8>>,
}

fn io(path: &Path, e: std::io::Error) -> Error {
    Error::Network(format!("{}: {e}", path.display()))
}

fn read_hex_lines(path: &Path) -> Result<Vec<Vec<u8>>, Error> {
    let text = fs::read_to_string(path).map_err(|e| io(path, e))?;
    text.lines()
        .filter(|l| !l.is_empty())
        .map(|l| hex::decode(l).map_err(|_| Error::Malformed("journal line")))
        .collect()
}

/// A proof that's just `ops` from `msg`, ending in `att`.
pub fn chain(msg: Vec<u8>, ops: &[Op], att: Attestation) -> Result<Timestamp, Error> {
    let mut ts = Timestamp::new(msg);
    match ops.split_first() {
        None => ts.attestations.push(att),
        Some((op, rest)) => {
            let next = op.apply(&ts.msg)?;
            ts.ops.push((op.clone(), chain(next, rest, att)?));
        }
    }
    Ok(ts)
}

/// The Merkle tree OpenTimestamps calendars build: neighbours are joined as
/// sha256(left || right), an odd node is carried up. Returns the root and, for
/// each leaf, the operations from the leaf to the root. One leaf is its own root.
pub fn merkle(leaves: &[Vec<u8>]) -> (Vec<u8>, Vec<Vec<Op>>) {
    let mut paths: Vec<Vec<Op>> = vec![Vec::new(); leaves.len()];
    // Each node: its message and the leaves under it.
    let mut level: Vec<(Vec<u8>, Vec<usize>)> = leaves
        .iter()
        .enumerate()
        .map(|(i, l)| (l.clone(), vec![i]))
        .collect();
    while level.len() > 1 {
        let mut next = Vec::with_capacity(level.len().div_ceil(2));
        let mut it = level.into_iter();
        while let Some((left, mut under_left)) = it.next() {
            match it.next() {
                None => next.push((left, under_left)),
                Some((right, under_right)) => {
                    for &i in &under_left {
                        paths[i].push(Op::Append(right.clone()));
                        paths[i].push(Op::Sha256);
                    }
                    for &i in &under_right {
                        paths[i].push(Op::Prepend(left.clone()));
                        paths[i].push(Op::Sha256);
                    }
                    let mut joined = left;
                    joined.extend_from_slice(&right);
                    under_left.extend(under_right);
                    next.push((Sha256::digest(&joined).to_vec(), under_left));
                }
            }
        }
        level = next;
    }
    let root = level.pop().map(|(m, _)| m).unwrap_or_default();
    (root, paths)
}

impl Calendar {
    /// Open (or create) a calendar in `dir`. `uri` is its public URL, written
    /// into pending attestations so clients know where to upgrade.
    pub fn open(dir: &Path, uri: &str) -> Result<Calendar, Error> {
        let uri = uri.trim_end_matches('/').to_string();
        if uri.is_empty()
            || !uri
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-._~:/".contains(c))
        {
            return Err(Error::Malformed(
                "calendar URL may only use letters, digits and -._~:/",
            ));
        }
        for sub in ["rounds", "proofs"] {
            fs::create_dir_all(dir.join(sub)).map_err(|e| io(dir, e))?;
        }
        let key_path = dir.join("hmac.key");
        let key: [u8; 32] = match fs::read(&key_path) {
            Ok(k) => k
                .try_into()
                .map_err(|_| Error::Malformed("hmac.key must be 32 bytes"))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let k: [u8; 32] = rand::random();
                let mut f = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&key_path)
                    .map_err(|e| io(&key_path, e))?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    f.set_permissions(fs::Permissions::from_mode(0o600))
                        .map_err(|e| io(&key_path, e))?;
                }
                f.write_all(&k).map_err(|e| io(&key_path, e))?;
                f.sync_all().map_err(|e| io(&key_path, e))?;
                k
            }
            Err(e) => return Err(io(&key_path, e)),
        };
        let journal_path = dir.join("journal");
        let journal = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&journal_path)
            .map_err(|e| io(&journal_path, e))?;
        let mut cal = Calendar {
            dir: dir.to_path_buf(),
            uri,
            key,
            journal,
            pending: HashSet::new(),
        };
        let mut pending: HashSet<Vec<u8>> = read_hex_lines(&journal_path)?.into_iter().collect();
        for round in cal.unfinished_rounds()? {
            pending.extend(round.commitments);
        }
        cal.pending = pending;
        Ok(cal)
    }

    pub fn uri(&self) -> &str {
        &self.uri
    }

    pub fn pending_count(&self) -> usize {
        self.pending.len()
    }

    /// Accept a digest. The reply proves the digest leads to a commitment
    /// this calendar will anchor: prepend the time, append a MAC, pending.
    pub fn submit(&mut self, digest: &[u8], now: u32) -> Result<Timestamp, Error> {
        if digest.is_empty() || digest.len() > MAX_DIGEST {
            return Err(Error::Malformed("digest must be 1 to 64 bytes"));
        }
        let time = Op::Prepend(now.to_be_bytes().to_vec());
        let stamped = time.apply(digest)?;
        let mut keyed = stamped.clone();
        keyed.extend_from_slice(&self.key);
        let mac = Op::Append(Sha256::digest(&keyed)[..MAC_LEN].to_vec());
        let commitment = mac.apply(&stamped)?;

        let mut line = hex::encode(&commitment);
        line.push('\n');
        let path = self.dir.join("journal");
        self.journal
            .write_all(line.as_bytes())
            .and_then(|_| self.journal.sync_data())
            .map_err(|e| io(&path, e))?;
        self.pending.insert(commitment);

        chain(
            digest.to_vec(),
            &[time, mac],
            Attestation::Pending {
                uri: self.uri.clone(),
            },
        )
    }

    fn proof_path(&self, commitment: &[u8]) -> PathBuf {
        let h = hex::encode(commitment);
        self.dir.join("proofs").join(&h[..2]).join(h)
    }

    pub fn lookup(&self, commitment: &[u8]) -> Result<Lookup, Error> {
        if commitment.is_empty() {
            return Ok(Lookup::Unknown);
        }
        let path = self.proof_path(commitment);
        match fs::read(&path) {
            Ok(bytes) => Ok(Lookup::Complete(Timestamp::deserialize(
                &mut Reader::new(&bytes),
                commitment.to_vec(),
            )?)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                Ok(if self.pending.contains(commitment) {
                    Lookup::Pending
                } else {
                    Lookup::Unknown
                })
            }
            Err(e) => Err(io(&path, e)),
        }
    }

    /// Move everything in the journal into a new round. `None` if it's empty.
    pub fn seal(&mut self, id: &str) -> Result<Option<Round>, Error> {
        let journal_path = self.dir.join("journal");
        let commitments = read_hex_lines(&journal_path)?;
        if commitments.is_empty() {
            return Ok(None);
        }
        let round_path = self.dir.join("rounds").join(format!("{id}.journal"));
        fs::rename(&journal_path, &round_path).map_err(|e| io(&round_path, e))?;
        self.journal = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&journal_path)
            .map_err(|e| io(&journal_path, e))?;
        Ok(Some(Round {
            id: id.to_string(),
            commitments,
        }))
    }

    /// Rounds sealed but not finished, oldest first (after a restart).
    pub fn unfinished_rounds(&self) -> Result<Vec<Round>, Error> {
        let dir = self.dir.join("rounds");
        let mut ids: Vec<String> = fs::read_dir(&dir)
            .map_err(|e| io(&dir, e))?
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                e.file_name()
                    .to_str()?
                    .strip_suffix(".journal")
                    .map(str::to_string)
            })
            .collect();
        ids.sort();
        ids.into_iter()
            .map(|id| {
                let commitments = read_hex_lines(&dir.join(format!("{id}.journal")))?;
                Ok(Round { id, commitments })
            })
            .collect()
    }

    fn receipt_path(&self, round: &Round) -> PathBuf {
        self.dir
            .join("rounds")
            .join(format!("{}.receipt", round.id))
    }

    pub fn receipt(&self, round: &Round) -> Option<Vec<u8>> {
        fs::read_to_string(self.receipt_path(round))
            .ok()
            .and_then(|s| hex::decode(s.trim()).ok())
    }

    pub fn save_receipt(&self, round: &Round, receipt: &[u8]) -> Result<(), Error> {
        let path = self.receipt_path(round);
        let tmp = path.with_extension("receipt.tmp");
        let mut f = File::create(&tmp).map_err(|e| io(&tmp, e))?;
        f.write_all(hex::encode(receipt).as_bytes())
            .and_then(|_| f.sync_all())
            .map_err(|e| io(&tmp, e))?;
        fs::rename(&tmp, &path).map_err(|e| io(&path, e))
    }

    /// Write every commitment's proof up to `att`, then drop the round.
    pub fn complete(&mut self, round: &Round, att: &Attestation) -> Result<(), Error> {
        let (_, paths) = merkle(&round.commitments);
        for (c, ops) in round.commitments.iter().zip(paths) {
            let ts = chain(c.clone(), &ops, att.clone())?;
            let mut w = Writer::default();
            ts.serialize(&mut w);
            let path = self.proof_path(c);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).map_err(|e| io(parent, e))?;
            }
            let tmp = path.with_extension("tmp");
            fs::write(&tmp, &w.buf).map_err(|e| io(&tmp, e))?;
            fs::rename(&tmp, &path).map_err(|e| io(&path, e))?;
        }
        for c in &round.commitments {
            self.pending.remove(c);
        }
        let _ = fs::remove_file(self.receipt_path(round));
        let journal = self
            .dir
            .join("rounds")
            .join(format!("{}.journal", round.id));
        fs::remove_file(&journal).map_err(|e| io(&journal, e))
    }
}

/// Anchor one round: resume its transaction if one was sent, else send. Sends
/// again (up to `attempts` times) when a transaction never lands. The calendar
/// is locked only to read and write its files, not while waiting.
pub fn anchor_round(
    cal: &std::sync::Mutex<Calendar>,
    round: &Round,
    anchor: &dyn Anchor,
    attempts: usize,
) -> Result<Attestation, Error> {
    let (root, _) = merkle(&round.commitments);
    let lock = || {
        cal.lock()
            .map_err(|_| Error::Network("calendar lock poisoned".into()))
    };
    let mut receipt = lock()?.receipt(round);
    for _ in 0..attempts.max(1) {
        let r = match receipt.take() {
            Some(r) => r,
            None => {
                let r = anchor.send(&root)?;
                lock()?.save_receipt(round, &r)?;
                r
            }
        };
        if let Some(att) = anchor.wait(&r)? {
            lock()?.complete(round, &att)?;
            return Ok(att);
        }
    }
    Err(Error::Network(format!(
        "round {}: the anchor transaction didn't land after {attempts} attempt(s)",
        round.id
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::sync::Mutex;

    /// A chain that finalizes every message it's sent, except the first `drop` sends.
    struct FakeChain {
        sent: RefCell<Vec<Vec<u8>>>,
        drop: usize,
    }
    impl Anchor for FakeChain {
        fn send(&self, msg: &[u8]) -> Result<Vec<u8>, Error> {
            self.sent.borrow_mut().push(msg.to_vec());
            Ok(vec![self.sent.borrow().len() as u8; 64])
        }
        fn wait(&self, receipt: &[u8]) -> Result<Option<Attestation>, Error> {
            if (receipt[0] as usize) <= self.drop {
                return Ok(None);
            }
            Ok(Some(Attestation::Solana {
                cluster: "localnet".into(),
                slot: 1000 + receipt[0] as u64,
                signature: receipt.to_vec(),
            }))
        }
    }

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("ots-cal-{}", rand::random::<u64>()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    /// Follow a proof from `msg` to its Solana attestation; returns the message there.
    fn anchored_msg(ts: &Timestamp) -> Vec<u8> {
        let r = ts.attestations();
        assert_eq!(r.len(), 1);
        assert!(matches!(r[0].attestation, Attestation::Solana { .. }));
        r[0].msg.to_vec()
    }

    #[test]
    fn merkle_paths_lead_every_leaf_to_the_root() {
        for n in 1..=9 {
            let leaves: Vec<Vec<u8>> = (0..n).map(|i| vec![i as u8; 44]).collect();
            let (root, paths) = merkle(&leaves);
            for (leaf, ops) in leaves.iter().zip(&paths) {
                let mut m = leaf.clone();
                for op in ops {
                    m = op.apply(&m).unwrap();
                }
                assert_eq!(m, root, "{n} leaves");
            }
        }
        // Two leaves: the reference calendar's cat_sha256.
        let (root, _) = merkle(&[vec![1], vec![2]]);
        assert_eq!(root, Sha256::digest([1u8, 2]).to_vec());
    }

    #[test]
    fn digests_go_pending_then_complete_and_proofs_verify_end_to_end() {
        let dir = tmp();
        let cal = Mutex::new(Calendar::open(&dir, "https://cal.example/").unwrap());
        let digests: Vec<Vec<u8>> = (0..5u8).map(|i| Sha256::digest([i]).to_vec()).collect();
        let replies: Vec<Timestamp> = digests
            .iter()
            .map(|d| cal.lock().unwrap().submit(d, 1_766_000_000).unwrap())
            .collect();

        // Each reply ends pending at this calendar, at a commitment it knows.
        let commitments: Vec<Vec<u8>> = replies
            .iter()
            .map(|ts| {
                let r = ts.attestations();
                assert_eq!(
                    r[0].attestation,
                    &Attestation::Pending {
                        uri: "https://cal.example".into()
                    }
                );
                r[0].msg.to_vec()
            })
            .collect();
        for c in &commitments {
            assert_eq!(cal.lock().unwrap().lookup(c).unwrap(), Lookup::Pending);
        }
        assert_eq!(
            cal.lock().unwrap().lookup(&[9; 44]).unwrap(),
            Lookup::Unknown
        );

        let round = cal.lock().unwrap().seal("r1").unwrap().unwrap();
        assert_eq!(round.commitments, commitments);
        // Digests arriving mid-round wait for the next one.
        cal.lock()
            .unwrap()
            .submit(&[0xaa; 32], 1_766_000_001)
            .unwrap();

        let chain = FakeChain {
            sent: RefCell::new(vec![]),
            drop: 0,
        };
        anchor_round(&cal, &round, &chain, 3).unwrap();
        let (root, _) = merkle(&commitments);
        assert_eq!(*chain.sent.borrow(), vec![root.clone()]);

        // Upgrading each reply (as the client does) reaches the anchored root.
        for (mut reply, c) in replies.into_iter().zip(&commitments) {
            let Lookup::Complete(upgrade) = cal.lock().unwrap().lookup(c).unwrap() else {
                panic!("not complete")
            };
            assert_eq!(anchored_msg(&upgrade), root);
            assert!(reply.graft(upgrade).unwrap());
            assert!(reply.is_complete());
        }
        assert_eq!(cal.lock().unwrap().pending_count(), 1);
        assert!(cal.lock().unwrap().unfinished_rounds().unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_restart_resumes_the_sent_transaction_instead_of_posting_again() {
        let dir = tmp();
        let round = {
            let mut cal = Calendar::open(&dir, "https://cal.example").unwrap();
            cal.submit(&[1; 32], 1).unwrap();
            let round = cal.seal("r1").unwrap().unwrap();
            cal.save_receipt(&round, &[2; 64]).unwrap();
            round
        };
        // Reopen: the round is unfinished and its commitment still pending.
        let cal = Mutex::new(Calendar::open(&dir, "https://cal.example").unwrap());
        let rounds = cal.lock().unwrap().unfinished_rounds().unwrap();
        assert_eq!(rounds.len(), 1);
        assert_eq!(
            cal.lock().unwrap().lookup(&round.commitments[0]).unwrap(),
            Lookup::Pending
        );
        let chain = FakeChain {
            sent: RefCell::new(vec![]),
            drop: 0,
        };
        let att = anchor_round(&cal, &rounds[0], &chain, 3).unwrap();
        assert!(chain.sent.borrow().is_empty(), "resumed, not re-sent");
        assert!(matches!(att, Attestation::Solana { slot: 1002, .. }));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_transaction_that_never_lands_is_sent_again() {
        let dir = tmp();
        let cal = Mutex::new(Calendar::open(&dir, "https://cal.example").unwrap());
        cal.lock().unwrap().submit(&[1; 32], 1).unwrap();
        let round = cal.lock().unwrap().seal("r1").unwrap().unwrap();
        let chain = FakeChain {
            sent: RefCell::new(vec![]),
            drop: 1,
        };
        anchor_round(&cal, &round, &chain, 3).unwrap();
        assert_eq!(chain.sent.borrow().len(), 2);
        let chain = FakeChain {
            sent: RefCell::new(vec![]),
            drop: 9,
        };
        cal.lock().unwrap().submit(&[2; 32], 1).unwrap();
        let round = cal.lock().unwrap().seal("r2").unwrap().unwrap();
        assert!(anchor_round(&cal, &round, &chain, 2).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_bad_digests_and_urls() {
        let dir = tmp();
        let mut cal = Calendar::open(&dir, "https://cal.example").unwrap();
        assert!(cal.submit(&[], 1).is_err());
        assert!(cal.submit(&[0; 65], 1).is_err());
        assert!(Calendar::open(&dir, "https://cal.example/?x=1").is_err());
        // Nothing was accepted, so there's no round to seal.
        assert!(cal.seal("r1").unwrap().is_none());
        fs::remove_dir_all(dir).unwrap();
    }
}
