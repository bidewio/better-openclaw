//! Detached `.ots` files: a header, the hash of the stamped file, and its proof.

use crate::op::Op;
use crate::ser::{Reader, Writer};
use crate::timestamp::Timestamp;
use crate::Error;

pub const MAGIC: &[u8] = b"\x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94";
pub const MAJOR_VERSION: u64 = 1;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DetachedTimestampFile {
    /// Hash operation used on the file (normally SHA-256).
    pub hash_op: Op,
    pub timestamp: Timestamp,
}

impl DetachedTimestampFile {
    pub fn from_digest(hash_op: Op, digest: Vec<u8>) -> Result<Self, Error> {
        if hash_op.digest_len() != Some(digest.len()) {
            return Err(Error::Malformed("digest length doesn't match the hash"));
        }
        Ok(Self {
            hash_op,
            timestamp: Timestamp::new(digest),
        })
    }

    /// The digest of the stamped file.
    pub fn digest(&self) -> &[u8] {
        &self.timestamp.msg
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, Error> {
        let mut r = Reader::new(bytes);
        if r.read_bytes(MAGIC.len()).ok() != Some(MAGIC) {
            return Err(Error::NotOts);
        }
        let version = r.read_varuint()?;
        if version != MAJOR_VERSION {
            return Err(Error::UnsupportedVersion(version));
        }
        let hash_op = Op::from_hash_tag(r.read_byte()?)?;
        let len = hash_op.digest_len().expect("hash op");
        let digest = r.read_bytes(len)?.to_vec();
        let timestamp = Timestamp::deserialize(&mut r, digest)?;
        if !r.is_empty() {
            return Err(Error::Malformed("trailing bytes after the proof"));
        }
        Ok(Self { hash_op, timestamp })
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        let mut w = Writer::default();
        w.bytes(MAGIC);
        w.varuint(MAJOR_VERSION);
        w.byte(self.hash_op.tag());
        w.bytes(&self.timestamp.msg);
        self.timestamp.serialize(&mut w);
        w.buf
    }

    /// Whether this proof is for `content`.
    pub fn matches(&self, content: &[u8]) -> Result<bool, Error> {
        Ok(self.hash_op.apply(content)? == self.timestamp.msg)
    }
}
