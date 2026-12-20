//! Proef van de doorgeefluiken: vier seconden met lussen (zoals de app), dan
//! `LussenWeg` zoals Quit, en weg. Na afloop horen de JACK-bronnen weer
//! direct verbonden te zijn. Verandert links!
//!
//! `cargo run --example lus`

use std::time::Duration;

use pecanmixer_lib::graaf::{Graaf, Opdracht};

fn main() {
    let g = Graaf::met_lussen(Box::new(|_| {}));
    std::thread::sleep(Duration::from_secs(4));
    g.doe(Opdracht::LussenWeg);
    std::thread::sleep(Duration::from_millis(300));
}
