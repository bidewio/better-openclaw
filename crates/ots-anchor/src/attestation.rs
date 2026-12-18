//! Attestations: claims that a message existed at some time.

use crate::ser::{Reader, Writer, MAX_VARBYTES};
use crate::Error;

pub const PENDING_TAG: [u8; 8] = [0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e];
pub const BITCOIN_TAG: [u8; 8] = [0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01];
pub const LITECOIN_TAG: [u8; 8] = [0x06, 0x86, 0x9a, 0x0d, 0x73, 0xd7, 0x1b, 0x45];
/// First 8 bytes of SHA-256("opentimestamps solana attestation v1").
/// Verifiers that don't know it keep it as an unknown attestation, as the format intends.
pub const SOLANA_TAG: [u8; 8] = [0xe6, 0xd5, 0x78, 0xb5, 0x26, 0x42, 0x25, 0x49];

const MAX_URI_LENGTH: usize = 1000;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Attestation {
    /// Not anchored yet: ask this calendar for the rest of the proof later.
    Pending {
        uri: String,
    },
    /// The message is the merkle root of the Bitcoin block at this height.
    Bitcoin {
        height: u64,
    },
    Litecoin {
        height: u64,
    },
    /// The message was written in the memo of this Solana transaction.
    Solana {
        cluster: String,
        slot: u64,
        signature: Vec<u8>,
    },
    Unknown {
        tag: [u8; 8],
        payload: Vec<u8>,
    },
}

impl Attestation {
    pub fn tag(&self) -> [u8; 8] {
        match self {
            Attestation::Pending { .. } => PENDING_TAG,
            Attestation::Bitcoin { .. } => BITCOIN_TAG,
            Attestation::Litecoin { .. } => LITECOIN_TAG,
            Attestation::Solana { .. } => SOLANA_TAG,
            Attestation::Unknown { tag, .. } => *tag,
        }
    }

    pub(crate) fn read(r: &mut Reader) -> Result<Attestation, Error> {
        let tag: [u8; 8] = r.read_bytes(8)?.try_into().expect("8 bytes");
        let payload = r.read_varbytes(MAX_VARBYTES)?;
        let mut p = Reader::new(payload);
        let att = match tag {
            PENDING_TAG => {
                let uri = p.read_varbytes(MAX_URI_LENGTH)?;
                let uri = std::str::from_utf8(uri).map_err(|_| Error::Malformed("calendar uri"))?;
                if !uri
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-._~:/".contains(c))
                {
                    return Err(Error::Malformed("calendar uri characters"));
                }
                Attestation::Pending {
                    uri: uri.to_string(),
                }
            }
            BITCOIN_TAG => Attestation::Bitcoin {
                height: p.read_varuint()?,
            },
            LITECOIN_TAG => Attestation::Litecoin {
                height: p.read_varuint()?,
            },
            SOLANA_TAG => {
                let cluster = p.read_varbytes(64)?;
                let cluster =
                    String::from_utf8(cluster.to_vec()).map_err(|_| Error::Malformed("cluster"))?;
                let slot = p.read_varuint()?;
                let signature = p.read_varbytes(64)?.to_vec();
                Attestation::Solana {
                    cluster,
                    slot,
                    signature,
                }
            }
            _ => {
                return Ok(Attestation::Unknown {
                    tag,
                    payload: payload.to_vec(),
                })
            }
        };
        if !p.is_empty() {
            return Err(Error::Malformed("trailing bytes in attestation"));
        }
        Ok(att)
    }

    pub(crate) fn write(&self, w: &mut Writer) {
        w.bytes(&self.tag());
        let mut p = Writer::default();
        match self {
            Attestation::Pending { uri } => p.varbytes(uri.as_bytes()),
            Attestation::Bitcoin { height } | Attestation::Litecoin { height } => {
                p.varuint(*height)
            }
            Attestation::Solana {
                cluster,
                slot,
                signature,
            } => {
                p.varbytes(cluster.as_bytes());
                p.varuint(*slot);
                p.varbytes(signature);
            }
            Attestation::Unknown { payload, .. } => p.bytes(payload),
        }
        w.varbytes(&p.buf);
    }
}

impl std::fmt::Display for Attestation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Attestation::Pending { uri } => write!(f, "pending at {uri}"),
            Attestation::Bitcoin { height } => write!(f, "Bitcoin block {height}"),
            Attestation::Litecoin { height } => write!(f, "Litecoin block {height}"),
            Attestation::Solana {
                cluster,
                slot,
                signature,
            } => {
                write!(
                    f,
                    "Solana {cluster} slot {slot}, transaction {}",
                    crate::base58::encode(signature)
                )
            }
            Attestation::Unknown { tag, .. } => {
                write!(f, "unknown attestation {}", hex::encode(tag))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn solana_tag_is_derived_as_documented() {
        let h = Sha256::digest(b"opentimestamps solana attestation v1");
        assert_eq!(&h[..8], &SOLANA_TAG);
    }

    #[test]
    fn solana_round_trip() {
        let a = Attestation::Solana {
            cluster: "devnet".into(),
            slot: 123_456_789,
            signature: vec![7; 64],
        };
        let mut w = Writer::default();
        a.write(&mut w);
        assert_eq!(Attestation::read(&mut Reader::new(&w.buf)).unwrap(), a);
    }
}
