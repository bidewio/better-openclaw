//! ots-calendar: an OpenTimestamps calendar that anchors to Solana.

use std::io::Read;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use ots_anchor::base58;
use ots_anchor::calendar::{anchor_round, Calendar, Lookup, MAX_DIGEST};
use ots_anchor::ser::Writer;
use ots_anchor::solana::{Keypair, Poster};
use tiny_http::{Header, Method, Request, Response, Server};

const USAGE: &str = "ots-calendar: an OpenTimestamps calendar anchored to Solana

Usage:
  ots-calendar --data <dir> --public-url <url> (--keypair <file> | --seed <hex>) [options]
  ots-calendar health [--url <url>]     exit 0 when the calendar answers

Options (each also read from the environment variable shown):
  --data <dir>        OTS_DATA
  --public-url <url>  OTS_PUBLIC_URL: the address clients reach, written into proofs
  --keypair <file>    OTS_KEYPAIR: a Solana CLI keypair file
  --seed <hex>        OTS_SEED: or the payer's 32-byte secret seed, as 64 hex digits
  --rpc <url>         OTS_RPC: Solana JSON-RPC endpoint (default: https://api.devnet.solana.com)
  --cluster <name>    OTS_CLUSTER: written into proofs: mainnet-beta, devnet, testnet...
                      (default: devnet)
  --listen <addr>     OTS_LISTEN: address to serve on (default: 0.0.0.0:14788)
  --interval <secs>   OTS_INTERVAL: seconds between anchoring rounds (default: 600)

The payer (solana-keygen new -o calendar.json, or any 32-byte seed) pays one
transaction fee per round; its address is logged at start and shown at /. Clients stamp with
  ots-anchor stamp <file> --calendar <public-url>";

enum Payer {
    File(PathBuf),
    Seed(String),
}

struct Config {
    data: PathBuf,
    public_url: String,
    payer: Payer,
    rpc: String,
    cluster: String,
    listen: String,
    interval: u64,
}

fn parse(args: &[String]) -> Result<Config, String> {
    // A flag, else its OTS_* variable (non-empty).
    let get = |name: &str| -> Option<String> {
        let flag = format!("--{name}");
        if let Some(i) = args.iter().position(|a| a == &flag) {
            return args.get(i + 1).cloned();
        }
        let var = format!("OTS_{}", name.to_uppercase().replace('-', "_"));
        std::env::var(var).ok().filter(|v| !v.trim().is_empty())
    };
    let need = |v: Option<String>, name: &str| {
        v.ok_or(format!(
            "--{name} (or OTS_{}) is required\n\n{USAGE}",
            name.to_uppercase().replace('-', "_")
        ))
    };
    let payer = match (get("keypair"), get("seed")) {
        (Some(file), _) => Payer::File(file.into()),
        (None, Some(seed)) => Payer::Seed(seed),
        (None, None) => {
            return Err(format!(
                "a payer is required: --keypair or --seed\n\n{USAGE}"
            ))
        }
    };
    Ok(Config {
        data: need(get("data"), "data")?.into(),
        public_url: need(get("public-url"), "public-url")?,
        payer,
        rpc: get("rpc").unwrap_or("https://api.devnet.solana.com".into()),
        cluster: get("cluster").unwrap_or("devnet".into()),
        listen: get("listen").unwrap_or("0.0.0.0:14788".into()),
        interval: get("interval")
            .map(|v| {
                v.parse()
                    .map_err(|_| "--interval takes seconds".to_string())
            })
            .transpose()?
            .unwrap_or(600),
    })
}

/// For container health checks: the slim image has no curl.
fn health(args: &[String]) -> ExitCode {
    let url = args
        .iter()
        .position(|a| a == "--url")
        .and_then(|i| args.get(i + 1).cloned())
        .unwrap_or_else(|| {
            let listen = std::env::var("OTS_LISTEN").unwrap_or("0.0.0.0:14788".into());
            let port = listen.rsplit(':').next().unwrap_or("14788").to_string();
            format!("http://127.0.0.1:{port}/")
        });
    match ureq::get(&url).timeout(Duration::from_secs(5)).call() {
        Ok(_) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{url}: {e}");
            ExitCode::FAILURE
        }
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn log(msg: &str) {
    eprintln!("{} {msg}", now());
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    if args.first().map(String::as_str) == Some("health") {
        return health(&args[1..]);
    }
    match run(args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

fn run(args: Vec<String>) -> Result<(), String> {
    let cfg = parse(&args)?;
    let payer = match &cfg.payer {
        Payer::File(path) => {
            let text =
                std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
            Keypair::from_json(&text).map_err(|e| e.to_string())?
        }
        Payer::Seed(hex_seed) => {
            let seed: [u8; 32] = hex::decode(hex_seed.trim())
                .ok()
                .and_then(|b| b.try_into().ok())
                .ok_or("the seed must be 32 bytes as 64 hex digits")?;
            Keypair::from_seed(seed)
        }
    };
    let payer_b58 = base58::encode(&payer.pubkey());
    let cal = Calendar::open(&cfg.data, &cfg.public_url).map_err(|e| e.to_string())?;
    let cal = Arc::new(Mutex::new(cal));
    let poster = Poster {
        rpc: cfg.rpc.clone(),
        cluster: cfg.cluster.clone(),
        payer,
        patience: Duration::from_secs(120),
    };

    let server = Arc::new(Server::http(&cfg.listen).map_err(|e| format!("{}: {e}", cfg.listen))?);
    log(&format!(
        "serving {} on {} (Solana {}, payer {payer_b58}, a round every {}s)",
        cfg.public_url, cfg.listen, cfg.cluster, cfg.interval
    ));

    for _ in 0..4 {
        let (server, cal) = (server.clone(), cal.clone());
        let info = format!(
            "OpenTimestamps calendar anchored to Solana {}.\nPayer: {payer_b58}\n",
            cfg.cluster
        );
        std::thread::spawn(move || {
            for req in server.incoming_requests() {
                handle(req, &cal, &info);
            }
        });
    }

    // Anchoring: finish what a restart left, then a round per interval.
    let mut next_id = 0u64;
    loop {
        let rounds = {
            let mut c = cal.lock().map_err(|_| "calendar lock poisoned")?;
            let mut rounds = c.unfinished_rounds().map_err(|e| e.to_string())?;
            if rounds.is_empty() {
                next_id = next_id.max(now());
                if let Some(r) = c
                    .seal(&format!("{next_id:012}"))
                    .map_err(|e| e.to_string())?
                {
                    rounds.push(r);
                }
                next_id += 1;
            }
            rounds
        };
        for round in rounds {
            let n = round.commitments.len();
            match anchor_round(&cal, &round, &poster, 3) {
                Ok(att) => log(&format!("round {}: {n} commitment(s), {att}", round.id)),
                // Left on disk; retried next interval.
                Err(e) => log(&format!("round {}: {e}", round.id)),
            }
        }
        std::thread::sleep(Duration::from_secs(cfg.interval));
    }
}

fn respond(req: Request, status: u16, body: Vec<u8>, binary: bool) {
    let ctype = if binary {
        "application/vnd.opentimestamps.v1"
    } else {
        "text/plain; charset=utf-8"
    };
    let resp = Response::from_data(body)
        .with_status_code(status)
        .with_header(Header::from_bytes("Content-Type", ctype).expect("header"))
        .with_header(Header::from_bytes("Access-Control-Allow-Origin", "*").expect("header"));
    let _ = req.respond(resp);
}

fn handle(mut req: Request, cal: &Mutex<Calendar>, info: &str) {
    let url = req.url().split('?').next().unwrap_or("").to_string();
    let Ok(mut cal_guard) = cal.lock() else {
        return respond(req, 500, b"calendar unavailable\n".to_vec(), false);
    };
    match (req.method(), url.as_str()) {
        (Method::Post, "/digest") => {
            let mut digest = Vec::new();
            let _ = req
                .as_reader()
                .take(MAX_DIGEST as u64 + 1)
                .read_to_end(&mut digest);
            match cal_guard.submit(&digest, now() as u32) {
                Ok(ts) => {
                    drop(cal_guard);
                    let mut w = Writer::default();
                    ts.serialize(&mut w);
                    respond(req, 200, w.buf, true);
                }
                Err(e) => {
                    drop(cal_guard);
                    respond(req, 400, format!("{e}\n").into_bytes(), false)
                }
            }
        }
        (Method::Get, path) if path.starts_with("/timestamp/") => {
            let Ok(commitment) = hex::decode(&path["/timestamp/".len()..]) else {
                drop(cal_guard);
                return respond(req, 400, b"not hex\n".to_vec(), false);
            };
            let found = cal_guard.lookup(&commitment);
            drop(cal_guard);
            match found {
                Ok(Lookup::Complete(ts)) => {
                    let mut w = Writer::default();
                    ts.serialize(&mut w);
                    respond(req, 200, w.buf, true)
                }
                Ok(Lookup::Pending) => respond(
                    req,
                    404,
                    b"Pending confirmation on Solana\n".to_vec(),
                    false,
                ),
                Ok(Lookup::Unknown) => respond(req, 404, b"Not found\n".to_vec(), false),
                Err(e) => respond(req, 500, format!("{e}\n").into_bytes(), false),
            }
        }
        (Method::Get, "/") => {
            let body = format!("{info}Pending: {}\n", cal_guard.pending_count());
            drop(cal_guard);
            respond(req, 200, body.into_bytes(), false)
        }
        _ => {
            drop(cal_guard);
            respond(req, 404, b"Not found\n".to_vec(), false)
        }
    }
}
