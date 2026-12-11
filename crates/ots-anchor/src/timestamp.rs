//! The proof tree: from a message, operations lead to attestations.

use crate::attestation::Attestation;
use crate::op::Op;
use crate::ser::{Reader, Writer};
use crate::Error;

const RECURSION_LIMIT: usize = 256;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Timestamp {
    /// The message this node commits to.
    pub msg: Vec<u8>,
    pub attestations: Vec<Attestation>,
    /// Each operation and the timestamp of its result, in serialised order.
    pub ops: Vec<(Op, Timestamp)>,
}

/// An attestation reached in the tree, with the message it attests to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reached<'a> {
    pub msg: &'a [u8],
    pub attestation: &'a Attestation,
    /// Operations from the root message to `msg`.
    pub path: Vec<&'a Op>,
}

impl Timestamp {
    pub fn new(msg: Vec<u8>) -> Self {
        Self {
            msg,
            attestations: Vec::new(),
            ops: Vec::new(),
        }
    }

    pub fn deserialize(r: &mut Reader, msg: Vec<u8>) -> Result<Timestamp, Error> {
        Self::read(r, msg, RECURSION_LIMIT)
    }

    fn read(r: &mut Reader, msg: Vec<u8>, limit: usize) -> Result<Timestamp, Error> {
        if limit == 0 {
            return Err(Error::Malformed("proof too deep"));
        }
        let mut ts = Timestamp::new(msg);
        let mut tag = r.read_byte()?;
        while tag == 0xff {
            let current = r.read_byte()?;
            ts.read_tag(r, current, limit)?;
            tag = r.read_byte()?;
        }
        ts.read_tag(r, tag, limit)?;
        Ok(ts)
    }

    fn read_tag(&mut self, r: &mut Reader, tag: u8, limit: usize) -> Result<(), Error> {
        if tag == 0x00 {
            self.attestations.push(Attestation::read(r)?);
        } else {
            let op = Op::read_after_tag(tag, r)?;
            let next = op.apply(&self.msg)?;
            let child = Timestamp::read(r, next, limit - 1)?;
            self.ops.push((op, child));
        }
        Ok(())
    }

    /// Serialise as the reference client does: every branch but the last behind a 0xff fork marker.
    pub fn serialize(&self, w: &mut Writer) {
        let n_att = self.attestations.len();
        let last_is_attestation = self.ops.is_empty();
        let total = n_att + self.ops.len();
        let mut i = 0;
        for a in &self.attestations {
            i += 1;
            let last = last_is_attestation && i == total;
            if !last {
                w.byte(0xff);
            }
            w.byte(0x00);
            a.write(w);
        }
        for (op, child) in &self.ops {
            i += 1;
            if i != total {
                w.byte(0xff);
            }
            op.write(w);
            child.serialize(w);
        }
    }

    /// Every attestation in the tree, depth first.
    pub fn attestations(&self) -> Vec<Reached<'_>> {
        let mut out = Vec::new();
        self.collect(&mut Vec::new(), &mut out);
        out
    }

    fn collect<'a>(&'a self, path: &mut Vec<&'a Op>, out: &mut Vec<Reached<'a>>) {
        for a in &self.attestations {
            out.push(Reached {
                msg: &self.msg,
                attestation: a,
                path: path.clone(),
            });
        }
        for (op, child) in &self.ops {
            path.push(op);
            child.collect(path, out);
            path.pop();
        }
    }

    /// True once at least one attestation is anchored in a blockchain.
    pub fn is_complete(&self) -> bool {
        self.attestations().iter().any(|r| {
            !matches!(
                r.attestation,
                Attestation::Pending { .. } | Attestation::Unknown { .. }
            )
        })
    }

    /// Fold another timestamp for the same message into this one.
    pub fn merge(&mut self, other: Timestamp) -> Result<(), Error> {
        if self.msg != other.msg {
            return Err(Error::Malformed("merging timestamps of different messages"));
        }
        for a in other.attestations {
            if !self.attestations.contains(&a) {
                self.attestations.push(a);
            }
        }
        for (op, child) in other.ops {
            match self.ops.iter_mut().find(|(o, _)| *o == op) {
                Some((_, mine)) => mine.merge(child)?,
                None => self.ops.push((op, child)),
            }
        }
        self.attestations.sort();
        self.ops.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(())
    }

    /// Attach a timestamp at the node whose message equals `at.msg` (used when upgrading pending proofs).
    pub fn graft(&mut self, at: Timestamp) -> Result<bool, Error> {
        if self.msg == at.msg {
            self.merge(at)?;
            return Ok(true);
        }
        for (_, child) in &mut self.ops {
            if child.graft(at.clone())? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Indented listing of the tree, like `ots info`.
    pub fn describe(&self) -> String {
        let mut out = String::new();
        self.describe_into(&mut out, 0);
        out
    }

    fn describe_into(&self, out: &mut String, depth: usize) {
        let pad = " ".repeat(depth * 2);
        for a in &self.attestations {
            out.push_str(&format!("{pad}verify {a}\n"));
        }
        let fork = self.ops.len() > 1;
        for (op, child) in &self.ops {
            if fork {
                out.push_str(&format!("{pad} -> {op}\n"));
                child.describe_into(out, depth + 1);
            } else {
                out.push_str(&format!("{pad}{op}\n"));
                child.describe_into(out, depth);
            }
        }
    }
}
