//! Vijf seconden xruns per node, zoals Pecan Mixer ze uit de profiler haalt
//! (de kolom ERR van `pw-top`). Schrijft niets.
//!
//! `cargo run --example xruns`

use std::collections::BTreeMap;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use pecanmixer_lib::graaf::{Graaf, Melding};

fn main() {
    let (tx, rx) = mpsc::channel();
    let _g = Graaf::start(Box::new(move |m| {
        if let Melding::Graaf(m) = m {
            let _ = tx.send(m.clone());
        }
    }));
    let einde = Instant::now() + Duration::from_secs(5);
    let mut laatste: BTreeMap<u32, (String, u32)> = BTreeMap::new();
    while let Some(over) = einde.checked_duration_since(Instant::now()) {
        let Ok(m) = rx.recv_timeout(over) else { break };
        for k in m.knopen {
            if let Some(n) = k.xruns {
                if laatste.get(&k.id).map(|(_, v)| *v) != Some(n) {
                    println!("{:>5}  {:>6}  {}", k.id, n, k.naam);
                }
                laatste.insert(k.id, (k.naam, n));
            }
        }
    }
    if laatste.is_empty() {
        println!("Geen xrun-tellers gezien: draait module-profiler?");
    }
}
