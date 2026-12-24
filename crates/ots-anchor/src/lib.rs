//! OpenTimestamps proofs in Rust, with Solana as a second anchor next to Bitcoin.
//!
//! - [`DetachedTimestampFile`] reads and writes `.ots` files, byte for byte
//!   compatible with the reference client.
//! - [`Timestamp`] is the proof tree; [`Timestamp::attestations`] walks it.
//! - With the `client` feature, [`client`] stamps through the public calendars,
//!   upgrades pending proofs, and checks attestations against Bitcoin block
//!   headers (Esplora) and Solana transactions (JSON-RPC).
//!
//! The Solana attestation ([`attestation::SOLANA_TAG`]) is new to the format.
//! Verifiers that don't know it keep it as an unknown attestation, which the
//! format allows, so these proofs still open in other OpenTimestamps tools.

pub mod attestation;
pub mod base58;
pub mod file;
pub mod op;
pub mod ser;
pub mod timestamp;

#[cfg(feature = "client")]
pub mod client;

#[cfg(feature = "solana")]
pub mod solana;

#[cfg(feature = "calendar")]
pub mod calendar;

pub use attestation::Attestation;
pub use file::DetachedTimestampFile;
pub use op::Op;
pub use timestamp::Timestamp;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("not an OpenTimestamps proof")]
    NotOts,
    #[error("unsupported proof version {0}")]
    UnsupportedVersion(u64),
    #[error("unknown operation 0x{0:02x}")]
    UnknownOp(u8),
    #[error("proof ended early")]
    UnexpectedEof,
    #[error("malformed proof: {0}")]
    Malformed(&'static str),
    #[error("{0}")]
    Network(String),
    #[error("verification failed: {0}")]
    Verification(String),
}
