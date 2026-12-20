//! Xruns uit de profiler van PipeWire (`module-profiler`), zoals `pw-top` ze
//! in de kolom ERR toont. De profiler meldt per driver-ronde een blok voor de
//! driver en voor elke volger, elk met een oplopende xrun-teller per node.
//!
//! De pipewire-crate kent de profiler alleen als type, dus binden en luisteren
//! gaat hier raw, zoals in `midimeter.rs`. De profiler meet alleen zolang er
//! iemand luistert; dat kost PipeWire een beetje, maar niet de moeite waard.

use std::collections::BTreeMap;
use std::ffi::c_void;
use std::ptr;

use pipewire as pw;
use pw::spa;
use pw::spa::pod::deserialize::PodDeserializer;
use pw::spa::pod::{Pod, Value};
use pw::sys as pw_sys;

/// Xrun-teller per node-id, zoals de profiler hem het laatst meldde.
pub type Xruns = BTreeMap<u32, u32>;

/// Een gebonden profiler. Weggooien = ophouden met luisteren.
pub struct Profiler {
    proxy: *mut pw_sys::pw_proxy,
    // De hook en de data moeten blijven staan zolang de proxy leeft.
    hook: Box<spa::sys::spa_hook>,
    _data: Box<Data>,
}

struct Data {
    melding: Box<dyn FnMut(&Xruns)>,
    xruns: Xruns,
}

static EVENTS: pw_sys::pw_profiler_events = pw_sys::pw_profiler_events {
    version: pw_sys::PW_VERSION_PROFILER_EVENTS,
    profile: Some(bij_profiel),
};

/// Laadt het client-deel van `module-profiler` in de context, zodat de
/// profiler-interface te binden is (zoals `pw-top` doet). Eén keer per
/// context, vóór het verbinden met de server.
pub fn laad_module(context: &pw::context::ContextRc) -> bool {
    unsafe {
        !pw_sys::pw_context_load_module(
            context.as_raw_ptr(),
            c"libpipewire-module-profiler".as_ptr(),
            ptr::null(),
            ptr::null_mut(),
        )
        .is_null()
    }
}

impl Profiler {
    /// Bindt de profiler-global `id`. `melding` krijgt alle tellers, alleen
    /// als er een veranderd is.
    pub fn bind(
        registry: &pw::registry::RegistryRc,
        id: u32,
        melding: impl FnMut(&Xruns) + 'static,
    ) -> Option<Self> {
        unsafe {
            let proxy: *mut c_void = spa::spa_interface_call_method!(
                registry.as_raw_ptr(),
                pw_sys::pw_registry_methods,
                bind,
                id,
                pw_sys::PW_TYPE_INTERFACE_Profiler.as_ptr().cast(),
                pw_sys::PW_VERSION_PROFILER,
                0
            );
            if proxy.is_null() {
                return None;
            }
            let mut data = Box::new(Data {
                melding: Box::new(melding),
                xruns: Xruns::new(),
            });
            let mut hook: Box<spa::sys::spa_hook> = Box::new(std::mem::zeroed());
            spa::spa_interface_call_method!(
                proxy,
                pw_sys::pw_profiler_methods,
                add_listener,
                ptr::addr_of_mut!(*hook),
                &EVENTS,
                ptr::addr_of_mut!(*data).cast()
            );
            Some(Self {
                proxy: proxy.cast(),
                hook,
                _data: data,
            })
        }
    }
}

impl Drop for Profiler {
    fn drop(&mut self) {
        unsafe {
            spa::utils::hook::remove(*self.hook);
            pw_sys::pw_proxy_destroy(self.proxy);
        }
    }
}

unsafe extern "C" fn bij_profiel(data: *mut c_void, pod: *const spa::sys::spa_pod) {
    if data.is_null() || pod.is_null() {
        return;
    }
    let data = unsafe { &mut *data.cast::<Data>() };
    let pod = unsafe { Pod::from_raw(pod) };
    let Ok((_, waarde)) = PodDeserializer::deserialize_any_from(pod.as_bytes()) else {
        return;
    };
    let mut veranderd = false;
    for (id, n) in tellers(waarde) {
        if data.xruns.insert(id, n) != Some(n) {
            veranderd = true;
        }
    }
    if veranderd {
        (data.melding)(&data.xruns);
    }
}

/// (node-id, xrun-teller) uit een profiel: een Struct van Objects (zo stuurt
/// `module-profiler` ze), of één Object.
fn tellers(waarde: Value) -> Vec<(u32, u32)> {
    let objecten = match waarde {
        Value::Struct(v) => v,
        o @ Value::Object(_) => vec![o],
        _ => return Vec::new(),
    };
    let mut uit = Vec::new();
    for o in objecten {
        let Value::Object(o) = o else { continue };
        for p in o.properties {
            if p.key != spa::sys::SPA_PROFILER_driverBlock
                && p.key != spa::sys::SPA_PROFILER_followerBlock
            {
                continue;
            }
            // Struct(Int id, String naam, 4× Long, Int status, Fraction
            // latency, Int xrun_count, …). Oudere servers hebben geen teller.
            let Value::Struct(velden) = p.value else { continue };
            if let (Some(Value::Int(id)), Some(Value::Int(n))) = (velden.first(), velden.get(8)) {
                if *id >= 0 && *n >= 0 {
                    uit.push((*id as u32, *n as u32));
                }
            }
        }
    }
    uit
}

#[cfg(test)]
mod tests {
    use super::*;
    use pw::spa::pod::{Object, Property};
    use pw::spa::utils::Fraction;

    fn blok(id: i32, n: i32) -> Value {
        Value::Struct(vec![
            Value::Int(id),
            Value::String("x".into()),
            Value::Long(0),
            Value::Long(0),
            Value::Long(0),
            Value::Long(0),
            Value::Int(0),
            Value::Fraction(Fraction { num: 128, denom: 48000 }),
            Value::Int(n),
        ])
    }

    #[test]
    fn leest_driver_en_volgers() {
        let o = Value::Object(Object {
            type_: spa::sys::SPA_TYPE_OBJECT_Profiler,
            id: 0,
            properties: vec![
                Property::new(spa::sys::SPA_PROFILER_driverBlock, blok(66, 3)),
                Property::new(spa::sys::SPA_PROFILER_followerBlock, blok(272, 1)),
                Property::new(spa::sys::SPA_PROFILER_info, Value::Struct(vec![Value::Long(1)])),
            ],
        });
        assert_eq!(tellers(Value::Struct(vec![o])), vec![(66, 3), (272, 1)]);
    }
}
