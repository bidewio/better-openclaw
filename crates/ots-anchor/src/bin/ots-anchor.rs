use std::path::{Path, PathBuf};
use std::process::ExitCode;

use ots_anchor::client::{self, Verified, DEFAULT_CALENDARS, DEFAULT_ESPLORA, DEFAULT_SOLANA_RPC};
use ots_anchor::{Attestation, DetachedTimestampFile, Op};

const USAGE: &str = "ots-anchor: OpenTimestamps proofs, anchored to Bitcoin and Solana

Usage:
  ots-anchor stamp <file>... [--calendar <url>]... [--min <n>]
  ots-anchor upgrade <file.ots>... [--calendar <url>]...
  ots-anchor verify <file.ots> [--file <path>] [--esplora <url>] [--solana-rpc <url>]
  ots-anchor info <file.ots>";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("stamp") => cmd_stamp(&args[1..]),
        Some("upgrade") => cmd_upgrade(&args[1..]),
        Some("verify") => cmd_verify(&args[1..]),
        Some("info") => cmd_info(&args[1..]),
        _ => Err(USAGE.to_string()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

type Flags = Vec<(String, String)>;

/// Positional arguments and `--flag value` pairs.
fn split(args: &[String]) -> Result<(Vec<String>, Flags), String> {
    let mut pos = Vec::new();
    let mut flags = Vec::new();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if let Some(name) = a.strip_prefix("--") {
            let v = it.next().ok_or(format!("--{name} needs a value"))?;
            flags.push((name.to_string(), v.clone()));
        } else {
            pos.push(a.clone());
        }
    }
    Ok((pos, flags))
}

fn flag<'a>(flags: &'a [(String, String)], name: &str) -> Option<&'a str> {
    flags
        .iter()
        .rev()
        .find(|(n, _)| n == name)
        .map(|(_, v)| v.as_str())
}

fn read_ots(path: &Path) -> Result<DetachedTimestampFile, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    DetachedTimestampFile::from_bytes(&bytes).map_err(|e| format!("{}: {e}", path.display()))
}

fn cmd_stamp(args: &[String]) -> Result<(), String> {
    let (files, flags) = split(args)?;
    if files.is_empty() {
        return Err(USAGE.to_string());
    }
    let custom: Vec<&str> = flags
        .iter()
        .filter(|(n, _)| n == "calendar")
        .map(|(_, v)| v.as_str())
        .collect();
    let calendars: Vec<&str> = if custom.is_empty() {
        DEFAULT_CALENDARS.to_vec()
    } else {
        custom
    };
    let min = flag(&flags, "min")
        .map(str::parse)
        .transpose()
        .map_err(|_| "--min must be a number")?
        .unwrap_or(2);
    for f in files {
        let content = std::fs::read(&f).map_err(|e| format!("{f}: {e}"))?;
        let digest = Op::Sha256.apply(&content).map_err(|e| e.to_string())?;
        let proof = client::stamp(Op::Sha256, digest, &calendars, min.min(calendars.len()))
            .map_err(|e| format!("{f}: {e}"))?;
        let out = PathBuf::from(format!("{f}.ots"));
        std::fs::write(&out, proof.to_bytes()).map_err(|e| format!("{}: {e}", out.display()))?;
        println!(
            "{}: submitted to {} calendar(s); run `ots-anchor upgrade` later (minutes on a Solana calendar, hours on Bitcoin ones)",
            out.display(),
            calendars.len()
        );
    }
    Ok(())
}

fn cmd_upgrade(args: &[String]) -> Result<(), String> {
    let (files, flags) = split(args)?;
    // The public calendars, plus any the user trusts by name (a self-hosted
    // ots-calendar). Pending attestations naming other URLs are left alone.
    let mut allowed: Vec<&str> = DEFAULT_CALENDARS.to_vec();
    allowed.extend(
        flags
            .iter()
            .filter(|(n, _)| n == "calendar")
            .map(|(_, v)| v.as_str()),
    );
    for f in files {
        let path = PathBuf::from(&f);
        let mut proof = read_ots(&path)?;
        let n = client::upgrade(&mut proof, &allowed).map_err(|e| format!("{f}: {e}"))?;
        if n > 0 {
            std::fs::write(&path, proof.to_bytes()).map_err(|e| format!("{f}: {e}"))?;
            println!("{f}: upgraded {n} pending attestation(s)");
        } else if proof.timestamp.is_complete() {
            println!("{f}: already complete");
        } else {
            println!("{f}: still pending; try again later");
        }
    }
    Ok(())
}

fn cmd_verify(args: &[String]) -> Result<(), String> {
    let (pos, flags) = split(args)?;
    let ots = pos.first().ok_or(USAGE)?;
    let proof = read_ots(Path::new(ots))?;
    let target = flag(&flags, "file")
        .map(str::to_string)
        .or_else(|| ots.strip_suffix(".ots").map(str::to_string));
    if let Some(t) = target {
        if let Ok(content) = std::fs::read(&t) {
            if !proof.matches(&content).map_err(|e| e.to_string())? {
                return Err(format!("{t} does not match this proof"));
            }
        }
    }
    let esplora = flag(&flags, "esplora").unwrap_or(DEFAULT_ESPLORA);
    let rpc = flag(&flags, "solana-rpc").unwrap_or(DEFAULT_SOLANA_RPC);
    let mut good = 0;
    for r in proof.timestamp.attestations() {
        let res = match r.attestation {
            Attestation::Bitcoin { height } => client::verify_bitcoin(esplora, r.msg, *height),
            Attestation::Solana {
                cluster,
                slot,
                signature,
            } => client::verify_solana(rpc, r.msg, cluster, *slot, signature),
            other => {
                println!("skip: {other}");
                continue;
            }
        };
        match res {
            Ok(Verified::Bitcoin { height, block_time }) => {
                good += 1;
                println!("ok: Bitcoin block {height} (unix time {block_time})");
            }
            Ok(Verified::Solana {
                cluster,
                slot,
                block_time,
            }) => {
                good += 1;
                println!(
                    "ok: Solana {cluster} slot {slot} (unix time {})",
                    block_time.map_or("unknown".into(), |t| t.to_string())
                );
            }
            Err(e) => println!("failed: {} ({e})", r.attestation),
        }
    }
    if good == 0 {
        return Err("no attestation verified".into());
    }
    Ok(())
}

fn cmd_info(args: &[String]) -> Result<(), String> {
    let (pos, _) = split(args)?;
    let proof = read_ots(Path::new(pos.first().ok_or(USAGE)?))?;
    println!(
        "File {} hash: {}",
        proof.hash_op,
        hex::encode(proof.digest())
    );
    print!("{}", proof.timestamp.describe());
    Ok(())
}
