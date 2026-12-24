//! Posting commitments to Solana: a memo transaction carrying the message,
//! hex-encoded, which is what [`Attestation::Solana`] points at.
//!
//! Transactions are built by hand (legacy format, one memo instruction), so
//! the crate needs no Solana SDK. The layout is pinned by a test vector from
//! the reference implementation.

use std::time::{Duration, Instant};

use ed25519_dalek::{Signer, SigningKey};

use crate::attestation::Attestation;
use crate::{base58, Error};

/// SPL Memo v2. Memos without accounts need no signer beyond the fee payer.
pub const MEMO_PROGRAM: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

/// A fee payer, read from a Solana CLI keypair file (a JSON array of 64 bytes:
/// the secret key, then the public key).
pub struct Keypair {
    signing: SigningKey,
}

impl Keypair {
    pub fn from_json(text: &str) -> Result<Keypair, Error> {
        let bytes: Vec<u8> = serde_json::from_str(text)
            .map_err(|_| Error::Malformed("keypair file is not a JSON array of bytes"))?;
        if bytes.len() != 64 {
            return Err(Error::Malformed("keypair must be 64 bytes"));
        }
        let secret: [u8; 32] = bytes[..32].try_into().expect("32 bytes");
        let signing = SigningKey::from_bytes(&secret);
        if signing.verifying_key().to_bytes()[..] != bytes[32..] {
            return Err(Error::Malformed(
                "keypair's public half doesn't match its secret",
            ));
        }
        Ok(Keypair { signing })
    }

    pub fn from_seed(seed: [u8; 32]) -> Keypair {
        Keypair {
            signing: SigningKey::from_bytes(&seed),
        }
    }

    pub fn pubkey(&self) -> [u8; 32] {
        self.signing.verifying_key().to_bytes()
    }
}

/// Solana's compact-u16 length prefix.
fn compact_len(out: &mut Vec<u8>, mut n: usize) {
    loop {
        let mut b = (n & 0x7f) as u8;
        n >>= 7;
        if n == 0 {
            out.push(b);
            return;
        }
        b |= 0x80;
        out.push(b);
    }
}

/// A signed legacy transaction with one memo instruction; returns the wire
/// bytes and the signature (which is also the transaction id).
pub fn memo_transaction(payer: &Keypair, blockhash: &[u8; 32], memo: &[u8]) -> (Vec<u8>, [u8; 64]) {
    let program = base58::decode(MEMO_PROGRAM).expect("memo program id");
    let mut msg = Vec::with_capacity(140 + memo.len());
    // One signer (the payer, writable), no read-only signers, one read-only
    // unsigned account (the memo program).
    msg.extend_from_slice(&[1, 0, 1]);
    compact_len(&mut msg, 2);
    msg.extend_from_slice(&payer.pubkey());
    msg.extend_from_slice(&program);
    msg.extend_from_slice(blockhash);
    compact_len(&mut msg, 1);
    msg.push(1); // program id index
    compact_len(&mut msg, 0); // no accounts
    compact_len(&mut msg, memo.len());
    msg.extend_from_slice(memo);

    let sig = payer.signing.sign(&msg).to_bytes();
    let mut tx = Vec::with_capacity(1 + 64 + msg.len());
    compact_len(&mut tx, 1);
    tx.extend_from_slice(&sig);
    tx.extend_from_slice(&msg);
    (tx, sig)
}

/// A JSON-RPC endpoint, and the cluster name written into attestations.
pub struct Poster {
    pub rpc: String,
    pub cluster: String,
    pub payer: Keypair,
    /// How long to wait for finalization before sending again with a new blockhash.
    pub patience: Duration,
}

impl Poster {
    fn call(&self, method: &str, params: serde_json::Value) -> Result<serde_json::Value, Error> {
        let req =
            serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
        let resp: serde_json::Value = crate::client::agent()
            .post(&self.rpc)
            .send_json(req)
            .map_err(|e| Error::Network(format!("{method}: {e}")))?
            .into_json()
            .map_err(|e| Error::Network(format!("{method}: {e}")))?;
        if let Some(err) = resp.get("error") {
            return Err(Error::Network(format!("{method}: {err}")));
        }
        Ok(resp["result"].clone())
    }

    fn latest_blockhash(&self) -> Result<[u8; 32], Error> {
        let r = self.call(
            "getLatestBlockhash",
            serde_json::json!([{"commitment": "finalized"}]),
        )?;
        let s = r["value"]["blockhash"]
            .as_str()
            .ok_or(Error::Network("getLatestBlockhash: no blockhash".into()))?;
        base58::decode(s)
            .and_then(|b| b.try_into().ok())
            .ok_or(Error::Network("getLatestBlockhash: bad blockhash".into()))
    }

    /// Send a transaction; returns its signature.
    pub fn send(&self, memo: &[u8]) -> Result<[u8; 64], Error> {
        let blockhash = self.latest_blockhash()?;
        let (tx, sig) = memo_transaction(&self.payer, &blockhash, memo);
        use base64::Engine;
        let encoded = base64::engine::general_purpose::STANDARD.encode(&tx);
        self.call(
            "sendTransaction",
            serde_json::json!([encoded, {"encoding": "base64", "preflightCommitment": "confirmed"}]),
        )?;
        Ok(sig)
    }

    /// The slot a transaction was finalized in, `None` while it isn't (or isn't known).
    pub fn finalized_slot(&self, sig: &[u8; 64]) -> Result<Option<u64>, Error> {
        let r = self.call(
            "getSignatureStatuses",
            serde_json::json!([[base58::encode(sig)], {"searchTransactionHistory": true}]),
        )?;
        let status = &r["value"][0];
        if status.is_null() {
            return Ok(None);
        }
        if !status["err"].is_null() {
            return Err(Error::Network(format!(
                "transaction {} failed: {}",
                base58::encode(sig),
                status["err"]
            )));
        }
        if status["confirmationStatus"] == "finalized" {
            return Ok(status["slot"].as_u64());
        }
        Ok(None)
    }

    /// Wait for a sent transaction to finalize; `None` if it didn't within `patience`.
    pub fn wait(&self, sig: &[u8; 64]) -> Result<Option<Attestation>, Error> {
        let start = Instant::now();
        while start.elapsed() < self.patience {
            if let Some(slot) = self.finalized_slot(sig)? {
                return Ok(Some(Attestation::Solana {
                    cluster: self.cluster.clone(),
                    slot,
                    signature: sig.to_vec(),
                }));
            }
            std::thread::sleep(Duration::from_secs(2));
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Built with solders (the Solana SDK's Python binding): Keypair.from_seed(1..=32),
    // blockhash [7; 32], one Memo v2 instruction with no accounts.
    const VECTOR_TX: &str = "01f47f6cde4ff51430293000112bf9f729d8ce9d3506dc74d9dd25237d3e0d3f46fecd9e5f20bc073b524267ce5b70b815a96df017841546fc1b1e2fb0b070f00d0100010279b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664054a535a992921064d24e87160da387c7c35b5ddbc92bb81e41fa8404105448d07070707070707070707070707070707070707070707070707070707070707070101004038663433343334363634386636623936646638396464613930316335313736623130613664383339363164643363316163383862353962326463333237616134";
    const VECTOR_MEMO: &str = "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4";

    fn seed() -> [u8; 32] {
        core::array::from_fn(|i| i as u8 + 1)
    }

    #[test]
    fn memo_transaction_matches_the_reference_bytes() {
        let kp = Keypair::from_seed(seed());
        assert_eq!(
            base58::encode(&kp.pubkey()),
            "9C6hybhQ6Aycep9jaUnP6uL9ZYvDjUp1aSkFWPUFJtpj"
        );
        let (tx, sig) = memo_transaction(&kp, &[7; 32], VECTOR_MEMO.as_bytes());
        assert_eq!(hex::encode(&tx), VECTOR_TX);
        assert_eq!(
            base58::encode(&sig),
            "5tXDfsHUC9NTT78hMnytaHiQNe2gihAPZ6jABC2jnCjWpELj915SsbqWvn4j5QF4UqzZvgS2Svt5U3y3QTQGxaLt"
        );
    }

    #[test]
    fn reads_solana_cli_keypair_files() {
        let kp = Keypair::from_seed(seed());
        let mut bytes = seed().to_vec();
        bytes.extend_from_slice(&kp.pubkey());
        let json = serde_json::to_string(&bytes).unwrap();
        assert_eq!(Keypair::from_json(&json).unwrap().pubkey(), kp.pubkey());
        bytes[40] ^= 1;
        let bad = serde_json::to_string(&bytes).unwrap();
        assert!(Keypair::from_json(&bad).is_err());
        assert!(Keypair::from_json("[1,2,3]").is_err());
    }

    #[test]
    fn compact_lengths() {
        for (n, want) in [
            (0usize, vec![0u8]),
            (0x7f, vec![0x7f]),
            (0x80, vec![0x80, 0x01]),
            (0x3fff, vec![0xff, 0x7f]),
            (0x4000, vec![0x80, 0x80, 0x01]),
        ] {
            let mut out = Vec::new();
            compact_len(&mut out, n);
            assert_eq!(out, want, "{n}");
        }
    }
}
