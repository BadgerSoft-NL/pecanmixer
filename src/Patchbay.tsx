// Kabels zoals qpwgraph, maar geordend: links wat levert, rechts wat
// ontvangt. Modules zijn vrij te verslepen; "Rearrange" in de kop gooit de
// versleepte plekken weg en zet alles terug in de beginindeling.
//
// Een kabel leg je door van een stip naar een stip te slepen (welke kant op
// maakt niet uit); de stip waar je boven hangt licht op als loslaten mag.
// Klikken kiest een kabel (Shift: erbij), Delete haalt hem weg. Een bestaande
// kabel pak je bij zijn ingang op en zet je ergens anders neer; laat je hem
// in het niets los, dan is hij weg. Alles kan terug met Ctrl+Z.
//
// Alle maten liggen vast, dus de plek van elke poort volgt uit de rekensom
// hieronder en niet uit het meten van de DOM. Zo lopen kabels nooit een
// frame achter op een module die versleept wordt.
//
// Spatie ingedrukt houden = handje: slepen schuift het beeld.
// Zoomen: Ctrl+scrollwiel (rond de muis) of de knoppen rechtsonder. Het
// tekenvlak wordt met een CSS-schaal verkleind; alle rekenwerk blijft in
// ongeschaalde maten, alleen muisposities gaan door de zoomfactor.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { haalKabelsWeg, legKabel, verplaatsKabel } from "./handelingen";
import type { Indeling, Module } from "./indeling";
import { IcoonTegel } from "./iconen";
import { MeterBalk } from "./Meter";
import { MidiRegel } from "./MidiMeter";

const KOP = 45; // 44 + de rand eronder
// MIDI-modules zijn breder en hoger: elke poort heeft een eigen meterregel.
const MAAT = {
  audio: { breedte: 280, rij: 28, stip: 14 },
  midi: { breedte: 340, rij: 56, stip: 17 },
  anders: { breedte: 280, rij: 28, stip: 14 },
};
const BINNEN = 4;
const RAND = 1;
const TUSSEN = 13;
// Tussen twee soorten (apps, hardware) iets meer lucht. Geen kopjes: modules
// zijn versleepbaar, dus een vast label zou al snel boven het verkeerde staan.
const NA_GROEP = 34;
const MARGE = 60;
const BOVEN = 22;
const MIN_MIDDEN = 300;

const ZOOM_MIN = 0.3;
const ZOOM_MAX = 2;
const ZOOM_SLEUTEL = "pecanmixer.patchbay.zoom";
const begrens = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

export type Plekken = Record<string, { x: number; y: number }>;

// De laatst aangeraakte module ligt bovenop.
let bovenste = 1;

/** Rijen in een module: in het midden staan in- en uitgangen naast elkaar. */
const rijen = (m: Module) => Math.max(m.poorten.length, m.ingangen?.length ?? 0);
const hoogte = (m: Module) => RAND + KOP + BINNEN + MAAT[m.soort].rij * rijen(m) + BINNEN + RAND;
const poortY = (m: Module, i: number) => RAND + KOP + BINNEN + MAAT[m.soort].rij * i + MAAT[m.soort].stip;
const breedte = (m: Module) => MAAT[m.soort].breedte;

type Trek = {
  /** De vaste kant: de poort waar de kabel aan blijft hangen. */
  van: number;
  /** Of `van` een ingang is (dan sleep je het uitgangseinde). */
  ingang: boolean;
  x: number;
  y: number;
  /** De poort waar je nu boven hangt en die past: loslaten verbindt. */
  doel: number | null;
  /** Een bestaande kabel die je verplaatst: zijn oude ingang. */
  verplaatst: { kabel: number; oudIn: number } | null;
};

export function Patchbay({
  indeling,
  soort,
  plekken,
  zetPlek,
}: {
  indeling: Indeling;
  soort: "audio" | "midi";
  plekken: Plekken;
  zetPlek: (sleutel: string, plek: { x: number; y: number }) => void;
}) {
  const vlak = useRef<HTMLDivElement>(null);
  const tekenvlak = useRef<HTMLDivElement>(null);
  const [vlakBreedte, setBreedte] = useState(1200);
  const [vlakHoogte, setHoogte] = useState(800);
  const [boven, setBoven] = useState<number | null>(null);
  const [gekozen, setGekozen] = useState<Set<number>>(new Set());
  const [trek, setTrek] = useState<Trek | null>(null);
  const [zoom, zetZoomRuw] = useState(() => begrens(Number(localStorage.getItem(ZOOM_SLEUTEL)) || 1));
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const naZoom = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    naZoom.current?.();
    naZoom.current = null;
  }, [zoom]);

  /** Zoomt naar `nieuw`, met het punt (px, py) in het venster op zijn plek. */
  const zetZoom = (nieuw: number, px?: number, py?: number) => {
    const el = vlak.current;
    const oud = zoomRef.current;
    const z = begrens(nieuw);
    if (z === oud) return;
    localStorage.setItem(ZOOM_SLEUTEL, String(z));
    zetZoomRuw(z);
    zoomRef.current = z;
    if (!el) return;
    const x = px ?? el.clientWidth / 2;
    const y = py ?? el.clientHeight / 2;
    // De lucht rondom het vlak is in schermpixels en schaalt niet mee.
    const lx = Math.round(el.clientWidth / 2);
    const ly = Math.round(el.clientHeight / 2);
    const vx = (el.scrollLeft + x - lx) / oud;
    const vy = (el.scrollTop + y - ly) / oud;
    // Na de render staat het vlak op de nieuwe maat; dan pas scrollen.
    naZoom.current = () => {
      el.scrollLeft = vx * z + lx - x;
      el.scrollTop = vy * z + ly - y;
    };
  };

  // Spatie vasthouden: het handje. Slepen schuift het beeld in plaats van
  // modules of kabels te pakken.
  const [hand, zetHand] = useState(false);
  const pan = useRef<{ x: number; y: number; l: number; t: number } | null>(null);
  const [pant, zetPant] = useState(false);
  useEffect(() => {
    const neer = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.code !== "Space" || (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName))) return;
      e.preventDefault();
      zetHand(true);
    };
    const op = (e: KeyboardEvent) => e.code === "Space" && zetHand(false);
    const weg = () => zetHand(false);
    window.addEventListener("keydown", neer);
    window.addEventListener("keyup", op);
    window.addEventListener("blur", weg);
    return () => {
      window.removeEventListener("keydown", neer);
      window.removeEventListener("keyup", op);
      window.removeEventListener("blur", weg);
    };
  }, []);

  // Ctrl+scrollwiel zoomt rond de muis. Niet passief, anders zoomt de webview mee.
  useEffect(() => {
    const el = vlak.current;
    if (!el) return;
    const wiel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zetZoom(zoomRef.current * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", wiel, { passive: false });
    return () => el.removeEventListener("wheel", wiel);
  }, []);

  useLayoutEffect(() => {
    const el = vlak.current;
    if (!el) return;
    const meet = () => {
      setBreedte(el.clientWidth);
      setHoogte(el.clientHeight);
    };
    const ro = new ResizeObserver(meet);
    ro.observe(el);
    meet();
    return () => ro.disconnect();
  }, []);

  // Gekozen kabels die niet meer bestaan, vergeten.
  const bestaand = new Set(indeling.kabels.map((k) => k.id));
  const nuGekozen = [...gekozen].filter((id) => bestaand.has(id));

  // Delete of Backspace haalt de gekozen kabels weg, Escape kiest niets.
  useEffect(() => {
    const toets = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      if ((e.key === "Delete" || e.key === "Backspace") && nuGekozen.length) {
        e.preventDefault();
        haalKabelsWeg(nuGekozen);
        setGekozen(new Set());
      } else if (e.key === "Escape") {
        setGekozen(new Set());
        setTrek(null);
      }
    };
    window.addEventListener("keydown", toets);
    return () => window.removeEventListener("keydown", toets);
  });

  // De beginindeling: twee kolommen, per soort onder elkaar.
  const begin = useMemo(() => {
    const kolom = Math.max(280, ...indeling.groepen.flatMap((g) => g.modules.map(breedte)));
    // Op de breedte bij 100%: zoomen verschuift niets.
    // Plugins (in- en uitgangen) krijgen een eigen kolom in het midden.
    const midden = indeling.groepen.some((g) => g.kant === "midden");
    const ruimte = midden ? kolom + 2 * 160 : MIN_MIDDEN;
    const rechtsX = Math.max(MARGE + kolom + ruimte, vlakBreedte - MARGE - kolom);
    const y = { links: BOVEN, rechts: BOVEN, midden: BOVEN };
    const begin: Plekken = {};
    for (const g of indeling.groepen) {
      const x = g.kant === "links" ? MARGE : g.kant === "rechts" ? rechtsX : (MARGE + rechtsX) / 2;
      for (const m of g.modules) {
        begin[m.sleutel] = { x, y: y[g.kant] };
        y[g.kant] += hoogte(m) + TUSSEN;
      }
      y[g.kant] += NA_GROEP - TUSSEN;
    }
    return begin;
  }, [indeling, vlakBreedte]);

  const modules = indeling.groepen.flatMap((g) => g.modules);
  const plek = (m: Module) => plekken[m.sleutel] ?? begin[m.sleutel];

  // Waar elke poort zijn stip heeft.
  const stippen = new Map<number, { x: number; y: number }>();
  for (const m of modules) {
    const p = plek(m);
    m.poorten.forEach((r, i) =>
      stippen.set(r.id, { x: m.kant === "rechts" ? p.x : p.x + breedte(m), y: p.y + poortY(m, i) }),
    );
    m.ingangen?.forEach((r, i) => stippen.set(r.id, { x: p.x, y: p.y + poortY(m, i) }));
  }

  // Modules mogen ook links van of boven de beginindeling staan. Het vlak
  // begint dan eerder: `oo` is zijn linkerbovenhoek in plek-maten (≤ 0).
  const oo = {
    x: Math.min(0, ...modules.map((m) => plek(m).x - MARGE)),
    y: Math.min(0, ...modules.map((m) => plek(m).y - BOVEN)),
  };
  const inhoudH = Math.max(0, ...modules.map((m) => plek(m).y + hoogte(m) + 40)) - oo.y;
  const inhoudB = Math.max(0, ...modules.map((m) => plek(m).x + breedte(m) + MARGE)) - oo.x;
  const onderkant = Math.max(vlakHoogte / zoom, inhoudH);
  const rechterkant = Math.max(vlakBreedte / zoom, inhoudB);
  // Groeit het vlak naar links of boven, dan schuift het beeld mee: wat je
  // zag, blijft staan.
  const vorigeOo = useRef(oo);
  useLayoutEffect(() => {
    const el = vlak.current;
    const v = vorigeOo.current;
    vorigeOo.current = oo;
    if (!el || (v.x === oo.x && v.y === oo.y)) return;
    el.scrollLeft += (v.x - oo.x) * zoom;
    el.scrollTop += (v.y - oo.y) * zoom;
  });
  // Rondom een half venster lucht (in schermpixels), zodat je het geheel
  // ook naar het midden kunt schuiven. Bij het openen staat het beeld op de
  // hoek van het vlak, zoals zonder die lucht.
  const luchtX = Math.round(vlakBreedte / 2);
  const luchtY = Math.round(vlakHoogte / 2);
  const opHoek = useRef(false);
  useLayoutEffect(() => {
    const el = vlak.current;
    if (!el || opHoek.current) return;
    opHoek.current = true;
    el.scrollLeft = Math.round(el.clientWidth / 2);
    el.scrollTop = Math.round(el.clientHeight / 2);
  }, [luchtX, luchtY]);
  const passend = () => {
    const el = vlak.current;
    if (!el || !inhoudB || !inhoudH) return;
    const z = begrens(Math.min(1, el.clientWidth / inhoudB, el.clientHeight / inhoudH));
    zetZoom(z);
    // Het geheel in het midden.
    requestAnimationFrame(() =>
      el.scrollTo(luchtX + (inhoudB * z - el.clientWidth) / 2, luchtY + (inhoudH * z - el.clientHeight) / 2),
    );
  };

  // Wat er bij een ingang binnenkomt: de uitgangen die erheen gaan.
  const bronnen = (poort: number) =>
    indeling.kabels.filter((k) => k.in === poort).map((k) => k.uit);

  const binnen = (e: { clientX: number; clientY: number }) => {
    const r = tekenvlak.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom + oo.x, y: (e.clientY - r.top) / zoom + oo.y };
  };
  const pad = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const d = Math.max(60, Math.abs(b.x - a.x) / 2);
    return `M${a.x} ${a.y} C ${a.x + d} ${a.y}, ${b.x - d} ${b.y}, ${b.x} ${b.y}`;
  };

  /** De poort onder de muis, als je daar mag loslaten. */
  const doelOnder = (e: { clientX: number; clientY: number }, t: Trek): number | null => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-poort]");
    if (!el) return null;
    const naar = Number(el.dataset.poort);
    if ((el.dataset.ingang === "true") === t.ingang) return null;
    if (t.verplaatst && naar === t.verplaatst.oudIn) return null;
    const [uit, ingang] = t.ingang ? [naar, t.van] : [t.van, naar];
    if (indeling.kabels.some((k) => k.uit === uit && k.in === ingang)) return null;
    return naar;
  };

  const pak = (e: React.PointerEvent, poort: number, ingang: boolean) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    tekenvlak.current!.setPointerCapture(e.pointerId);
    // Bij een ingang pak je een bestaande kabel op: de gekozen, of de enige.
    if (ingang) {
      const hier = indeling.kabels.filter((k) => k.in === poort);
      const k = hier.find((k) => gekozen.has(k.id)) ?? (hier.length === 1 ? hier[0] : undefined);
      if (k) {
        setTrek({ van: k.uit, ingang: false, ...binnen(e), doel: null, verplaatst: { kabel: k.id, oudIn: poort } });
        return;
      }
    }
    setTrek({ van: poort, ingang, ...binnen(e), doel: null, verplaatst: null });
  };

  const los = () => {
    if (!trek) return;
    setTrek(null);
    const { doel, verplaatst } = trek;
    if (verplaatst) {
      // Losgelaten op een andere ingang: verplaatsen. Ergens anders: los.
      if (doel !== null) verplaatsKabel([trek.van, verplaatst.oudIn], [trek.van, doel]);
      else haalKabelsWeg([verplaatst.kabel]);
      return;
    }
    if (doel === null) return;
    const [uit, ingang] = trek.ingang ? [doel, trek.van] : [trek.van, doel];
    legKabel(uit, ingang);
  };

  const losEinde = trek && (trek.doel !== null ? stippen.get(trek.doel)! : { x: trek.x, y: trek.y });

  return (
    <div className="patchbay-buiten">
    <div
      className={`patchbay${hand ? " hand" : ""}${pant ? " pant" : ""}`}
      ref={vlak}
      onPointerDownCapture={(e) => {
        if (!hand || e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        pan.current = { x: e.clientX, y: e.clientY, l: e.currentTarget.scrollLeft, t: e.currentTarget.scrollTop };
        zetPant(true);
      }}
      onPointerMoveCapture={(e) => {
        const p = pan.current;
        if (!p) return;
        e.stopPropagation();
        e.currentTarget.scrollLeft = p.l - (e.clientX - p.x);
        e.currentTarget.scrollTop = p.t - (e.clientY - p.y);
      }}
      onPointerUpCapture={(e) => {
        if (!pan.current) return;
        e.stopPropagation();
        pan.current = null;
        zetPant(false);
      }}
    >
      <div className="vlak-lucht" style={{ padding: `${luchtY}px ${luchtX}px` }}>
      <div className="vlak-maat" style={{ width: rechterkant * zoom, height: onderkant * zoom }}>
      <div
        className={`vlak${trek ? " trekt" : ""}`}
        ref={tekenvlak}
        style={{ height: onderkant, width: rechterkant, transform: zoom === 1 ? undefined : `scale(${zoom})` }}
        onPointerDown={(e) => {
          // Klikken op lege ruimte: niets meer gekozen.
          if (e.target === e.currentTarget || (e.target as Element).tagName === "svg") setGekozen(new Set());
        }}
        onPointerMove={(e) => {
          if (!trek) return;
          setTrek({ ...trek, ...binnen(e), doel: doelOnder(e, trek) });
        }}
        onPointerUp={los}
        onPointerCancel={() => setTrek(null)}
      >
        <svg className={`kabels ${soort}`} width={rechterkant} height={onderkant}>
          <g transform={`translate(${-oo.x} ${-oo.y})`}>
          {indeling.kabels.map((k) => {
            if (trek?.verplaatst?.kabel === k.id) return null;
            const a = stippen.get(k.uit);
            const b = stippen.get(k.in);
            if (!a || !b) return null;
            const d = pad(a, b);
            const klas = [boven === k.id && "boven", gekozen.has(k.id) && "gekozen"].filter(Boolean).join(" ");
            return (
              <g key={k.id} className={klas || undefined}>
                <path className="lijn" d={d} />
                <path
                  className="raak"
                  d={d}
                  onPointerEnter={() => setBoven(k.id)}
                  onPointerLeave={() => setBoven((b) => (b === k.id ? null : b))}
                  onClick={(e) => {
                    setGekozen((g) => {
                      if (!e.shiftKey) return g.has(k.id) && g.size === 1 ? new Set() : new Set([k.id]);
                      const n = new Set(g);
                      if (n.has(k.id)) n.delete(k.id);
                      else n.add(k.id);
                      return n;
                    });
                  }}
                >
                  <title>Click to select, Delete to disconnect</title>
                </path>
              </g>
            );
          })}
          {trek && losEinde && stippen.get(trek.van) && (
            <path
              className={`nieuw${trek.doel !== null ? " raakt" : ""}`}
              d={trek.ingang ? pad(losEinde, stippen.get(trek.van)!) : pad(stippen.get(trek.van)!, losEinde)}
            />
          )}
          </g>
        </svg>
        {modules.map((m) => (
          <ModuleKaart
            key={m.sleutel}
            m={m}
            plek={plek(m)}
            oo={oo}
            zetPlek={zetPlek}
            pak={pak}
            bronnen={bronnen}
            doel={trek?.doel ?? null}
            binnen={binnen}
          />
        ))}
      </div>
      </div>
      </div>
    </div>
      <div className="zoom" role="group" aria-label="Zoom">
        <button title="Zoom out (Ctrl+scroll)" aria-label="Zoom out" onClick={() => zetZoom(zoom / 1.2)} disabled={zoom <= ZOOM_MIN}>
          −
        </button>
        <button className="zoom-stand" title="Back to 100%" onClick={() => zetZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <button title="Zoom in (Ctrl+scroll)" aria-label="Zoom in" onClick={() => zetZoom(zoom * 1.2)} disabled={zoom >= ZOOM_MAX}>
          +
        </button>
        <button title="Fit everything in view" onClick={passend}>
          Fit
        </button>
      </div>
    </div>
  );
}

function ModuleKaart({
  m,
  plek,
  oo,
  zetPlek,
  pak,
  bronnen,
  doel,
  binnen,
}: {
  m: Module;
  plek: { x: number; y: number };
  /** Linkerbovenhoek van het vlak, in plek-maten. */
  oo: { x: number; y: number };
  zetPlek: (sleutel: string, plek: { x: number; y: number }) => void;
  pak: (e: React.PointerEvent, poort: number, ingang: boolean) => void;
  bronnen: (poort: number) => number[];
  /** De poort waar een kabel nu naartoe wil. */
  doel: number | null;
  /** Muispositie in het tekenvlak, ongeschaald. Volgt scrollen en zoom. */
  binnen: (e: { clientX: number; clientY: number }) => { x: number; y: number };
}) {
  const sleep = useRef<{ dx: number; dy: number } | null>(null);
  const [sleept, setSleept] = useState(false);
  const [laag, setLaag] = useState(1);

  return (
    <section
      className={`module${m.stil ? " stil" : ""}${sleept ? " sleept" : ""}`}
      style={{ left: plek.x - oo.x, top: plek.y - oo.y, width: breedte(m), zIndex: laag }}
      aria-label={m.titel}
    >
      <header
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = binnen(e);
          sleep.current = { dx: p.x - plek.x, dy: p.y - plek.y };
          setSleept(true);
          setLaag(++bovenste);
        }}
        onPointerMove={(e) => {
          const s = sleep.current;
          if (!s) return;
          const p = binnen(e);
          zetPlek(m.sleutel, {
            x: p.x - s.dx,
            y: p.y - s.dy,
          });
        }}
        onPointerUp={() => {
          sleep.current = null;
          setSleept(false);
        }}
      >
        <IcoonTegel icoon={m.icoon} />
        <div className="namen">
          <div className="titel">{m.titel}</div>
          <div className="onder">{m.onder}</div>
        </div>
        {m.meter.length > 0 && (
          <div className="mini-meters" aria-hidden="true">
            {m.meter.map((k, i) => (
              <MeterBalk key={i} knoop={m.knoop} kanalen={k} klein />
            ))}
          </div>
        )}
      </header>
      {m.kant === "midden" ? (
        <ul className="poorten">
          {Array.from({ length: rijen(m) }, (_, i) => {
            const i_ = m.ingangen?.[i];
            const u = m.poorten[i];
            return (
              <li key={i} className={`midden ${m.soort}`}>
                <span className="in-label">{i_?.label}</span>
                <span className="uit-label">{u?.label}</span>
                {i_ && (
                  <span
                    className={`stip in${i_.verbonden ? " vol" : ""}${doel === i_.id ? " doelwit" : ""}`}
                    data-poort={i_.id}
                    data-ingang={true}
                    onPointerDown={(e) => pak(e, i_.id, true)}
                  />
                )}
                {u && (
                  <span
                    className={`stip uit${u.verbonden ? " vol" : ""}${doel === u.id ? " doelwit" : ""}`}
                    data-poort={u.id}
                    data-ingang={false}
                    onPointerDown={(e) => pak(e, u.id, false)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
      <ul className="poorten">
          {m.poorten.map((p) => (
            <li key={p.id} className={`${m.kant} ${m.soort}`}>
              {m.soort === "midi" ? (
                <MidiRegel
                  poort={m.kant === "rechts" ? bronnen(p.id) : [p.id]}
                  label={p.label}
                  ingang={m.kant === "rechts"}
                />
              ) : (
                p.label
              )}
              <span
                className={`stip${p.verbonden ? " vol" : ""}${doel === p.id ? " doelwit" : ""}`}
                data-poort={p.id}
                data-ingang={m.kant === "rechts"}
                onPointerDown={(e) => pak(e, p.id, m.kant === "rechts")}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
