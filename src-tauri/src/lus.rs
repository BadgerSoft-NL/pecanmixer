//! Een doorgeefluik met volume voor een bron die zelf geen volume heeft: een
//! JACK-client via pipewire-jack. PipeWire geeft die geen Props, dus de
//! fader heeft niets om aan te draaien.
//!
//! Per bron laadt Pecan Mixer `module-loopback` in zijn eigen context: een
//! verborgen ingang (`pecanmixer-meter-lus-…`, buiten de momentopname) en een
//! gewone `Stream/Output/Audio` met de naam van de bron. De eerste twee
//! uitgangen van de bron gaan naar de ingang, hun oude links gaan weg, en de
//! stream is voortaan de strip: volume, mute en routes zoals elke app.
//! WirePlumber zet de stream op de standaard-uitgang.
//!
//! De lus leeft zo lang als Pecan Mixer. Bij Quit legt Pecan Mixer eerst de
//! bron weer direct naar waar de lus heen ging (`Opdracht::LussenWeg`); alleen
//! na een crash is de bron stil tot Pecan Mixer weer start.

use std::ffi::CString;
use std::ptr;

use pipewire as pw;
use pw::sys as pw_sys;

use crate::meter::VOORVOEGSEL;

pub struct Lus {
    module: *mut pw_sys::pw_impl_module,
    /// Node-id van de bron.
    pub bron: u32,
    /// `node.name` van de verborgen ingang.
    pub in_naam: String,
    /// `node.name` van de stream met volume.
    pub uit_naam: String,
    /// Kanalen die erdoor gaan: 1 of 2.
    pub kanalen: usize,
    /// De links van de bron naar de ingang. Zonder linger: ze verdwijnen met
    /// de proxy, en dus met de lus.
    pub links: Vec<pw::link::Link>,
    /// Links gelegd en de oude weggehaald.
    pub klaar: bool,
}

impl Lus {
    /// `naam` en `titel` zijn de `node.name` en de zichtbare naam van de bron.
    pub fn maak(context: &pw::context::ContextRc, bron: u32, naam: &str, titel: &str, kanalen: usize) -> Option<Self> {
        let pid = std::process::id();
        let in_naam = format!("{VOORVOEGSEL}lus-{pid}-{bron}");
        let uit_naam = format!("pecanmixer-lus-{pid}-{bron}");
        let schoon = |s: &str| s.replace(['"', '\\'], "'");
        let positie = if kanalen == 1 { "[ MONO ]" } else { "[ FL FR ]" };
        let args = format!(
            r#"{{
                node.description = "{titel}"
                audio.channels = {kanalen}
                audio.position = {positie}
                capture.props = {{
                    node.name = "{in_naam}"
                    media.class = "Stream/Input/Audio"
                    node.autoconnect = false
                    node.dont-reconnect = true
                }}
                playback.props = {{
                    node.name = "{uit_naam}"
                    media.class = "Stream/Output/Audio"
                    application.name = "{titel}"
                    media.name = "{titel}"
                    pecanmixer.lus.bron = "{naam}"
                }}
            }}"#,
            titel = schoon(titel),
            naam = schoon(naam),
        );
        let module_naam = c"libpipewire-module-loopback";
        let args = CString::new(args).ok()?;
        // SAFETY: de context leeft; de module hoort voortaan bij ons.
        let module = unsafe {
            pw_sys::pw_context_load_module(context.as_raw_ptr(), module_naam.as_ptr(), args.as_ptr(), ptr::null_mut())
        };
        if module.is_null() {
            eprintln!("pecanmixer: loopback voor {naam} niet geladen");
            return None;
        }
        Some(Self { module, bron, in_naam, uit_naam, kanalen, links: Vec::new(), klaar: false })
    }

    /// De poortnamen van de ingang, in kanaalvolgorde.
    pub fn ingangen(&self) -> &'static [&'static str] {
        if self.kanalen == 1 { &["input_MONO"] } else { &["input_FL", "input_FR"] }
    }
}

impl Drop for Lus {
    fn drop(&mut self) {
        self.links.clear();
        // SAFETY: we laadden hem zelf en gooien hem één keer weg.
        unsafe { pw_sys::pw_impl_module_destroy(self.module) };
    }
}
