// Xruns in de kopbalk: hoeveel er zijn bijgekomen sinds Pecan Mixer de node
// zag (of sinds je op de teller klikte). De tellers zelf lopen op in
// PipeWire, per node; hier telt alleen het verschil met het begin.

import { useEffect, useRef, useState } from "react";
import type { Graaf, Knoop } from "./api";

/** Zo lang licht de teller op na een nieuwe xrun. */
const NAGLOEI_MS = 2000;

const naamVan = (k: Knoop) => k.beschrijving ?? k.bijnaam ?? k.app ?? k.naam;

export function Xruns({ graaf }: { graaf: Graaf }) {
  // Stand per node-id toen we hem voor het eerst zagen, of bij de reset.
  const basis = useRef(new Map<number, number>());
  const [, setReset] = useState(0);
  const [vers, setVers] = useState(false);
  const vorige = useRef(0);

  const per: { naam: string; n: number }[] = [];
  for (const k of graaf.knopen) {
    if (k.xruns == null) continue;
    if (!basis.current.has(k.id)) basis.current.set(k.id, k.xruns);
    const n = k.xruns - basis.current.get(k.id)!;
    if (n > 0) per.push({ naam: naamVan(k), n });
  }
  per.sort((a, b) => b.n - a.n);
  const totaal = per.reduce((s, p) => s + p.n, 0);

  useEffect(() => {
    const meer = totaal > vorige.current;
    vorige.current = totaal;
    if (!meer) return;
    setVers(true);
    const t = setTimeout(() => setVers(false), NAGLOEI_MS);
    return () => clearTimeout(t);
  }, [totaal]);

  const reset = () => {
    for (const k of graaf.knopen) if (k.xruns != null) basis.current.set(k.id, k.xruns);
    vorige.current = 0;
    setVers(false);
    setReset((r) => r + 1);
  };

  const titel = [
    "Xruns (buffer under- and overruns) since Pecan Mixer started. Click to reset.",
    ...per.map((p) => `${p.naam}: ${p.n}`),
  ].join("\n");

  return (
    <button
      className={`xruns${totaal ? " ja" : ""}${vers ? " vers" : ""}`}
      title={titel}
      onClick={reset}
    >
      <span className="lamp" />
      {totaal} {totaal === 1 ? "xrun" : "xruns"}
    </button>
  );
}
