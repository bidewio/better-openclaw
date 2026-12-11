//! Commitment operations: each one turns a message into the next.

use crate::ser::{Reader, Writer, MAX_VARBYTES};
use crate::Error;
use sha1::Sha1;
use sha2::{Digest, Sha256};

/// Longest message an operation may produce (the reference client's limit).
pub const MAX_MSG_LENGTH: usize = 4096;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Op {
    Sha1,
    Ripemd160,
    Sha256,
    Keccak256,
    Append(Vec<u8>),
    Prepend(Vec<u8>),
    Reverse,
    Hexlify,
}

impl Op {
    pub fn tag(&self) -> u8 {
        match self {
            Op::Sha1 => 0x02,
            Op::Ripemd160 => 0x03,
            Op::Sha256 => 0x08,
            Op::Keccak256 => 0x67,
            Op::Append(_) => 0xf0,
            Op::Prepend(_) => 0xf1,
            Op::Reverse => 0xf2,
            Op::Hexlify => 0xf3,
        }
    }

    /// Digest length for hash operations (the length of the file digest that follows the tag in a header).
    pub fn digest_len(&self) -> Option<usize> {
        match self {
            Op::Sha1 | Op::Ripemd160 => Some(20),
            Op::Sha256 | Op::Keccak256 => Some(32),
            _ => None,
        }
    }

    pub fn from_hash_tag(tag: u8) -> Result<Op, Error> {
        match tag {
            0x02 => Ok(Op::Sha1),
            0x03 => Ok(Op::Ripemd160),
            0x08 => Ok(Op::Sha256),
            0x67 => Ok(Op::Keccak256),
            t => Err(Error::UnknownOp(t)),
        }
    }

    pub(crate) fn read_after_tag(tag: u8, r: &mut Reader) -> Result<Op, Error> {
        Ok(match tag {
            0xf0 => Op::Append(r.read_varbytes(MAX_VARBYTES)?.to_vec()),
            0xf1 => Op::Prepend(r.read_varbytes(MAX_VARBYTES)?.to_vec()),
            0xf2 => Op::Reverse,
            0xf3 => Op::Hexlify,
            t => Op::from_hash_tag(t)?,
        })
    }

    pub(crate) fn write(&self, w: &mut Writer) {
        w.byte(self.tag());
        if let Op::Append(arg) | Op::Prepend(arg) = self {
            w.varbytes(arg);
        }
    }

    pub fn apply(&self, msg: &[u8]) -> Result<Vec<u8>, Error> {
        let out = match self {
            Op::Sha1 => Sha1::digest(msg).to_vec(),
            Op::Ripemd160 => ripemd::Ripemd160::digest(msg).to_vec(),
            Op::Sha256 => Sha256::digest(msg).to_vec(),
            Op::Keccak256 => sha3::Keccak256::digest(msg).to_vec(),
            Op::Append(arg) => [msg, arg.as_slice()].concat(),
            Op::Prepend(arg) => [arg.as_slice(), msg].concat(),
            Op::Reverse => msg.iter().rev().copied().collect(),
            Op::Hexlify => hex::encode(msg).into_bytes(),
        };
        if out.len() > MAX_MSG_LENGTH {
            return Err(Error::Malformed("message too long"));
        }
        Ok(out)
    }
}

impl std::fmt::Display for Op {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Op::Sha1 => write!(f, "sha1"),
            Op::Ripemd160 => write!(f, "ripemd160"),
            Op::Sha256 => write!(f, "sha256"),
            Op::Keccak256 => write!(f, "keccak256"),
            Op::Append(a) => write!(f, "append {}", hex::encode(a)),
            Op::Prepend(a) => write!(f, "prepend {}", hex::encode(a)),
            Op::Reverse => write!(f, "reverse"),
            Op::Hexlify => write!(f, "hexlify"),
        }
    }
}
