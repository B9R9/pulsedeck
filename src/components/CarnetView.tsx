import { useState } from "react";
import type { NotebookEntry } from "../lib/notebook";

// Carnet du run : bandeau de conclusion, tableau compact des étapes (note dépliable),
// décisions et prompts (traces humaines). Repli sur la liste brute pour un carnet sans tableau.

const TIME = /^\d\d:\d\d/;
const FAIL = /❌|⛔/;

interface Step {
  id: string;
  label: string;
  results: string[];
  time: string;
  note: string;
}

function stepOf(c: string[]): { id: string; label: string } {
  const m = c[1].match(/^(.*?)\s*\(([a-z0-9_]+)\)$/);
  return m ? { id: m[2], label: m[1] } : { id: c[1], label: c[1] };
}

const icon = (r: string) => r.split(" ")[0] || r;

export function CarnetView({ entries }: { entries: NotebookEntry[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const rows = entries.flatMap((e) => (e.cells ? [e.cells] : []));
  const journal = rows.filter((c) => c.length === 4 && TIME.test(c[0]));
  const decisions = rows.filter((c) => c.length === 3 && TIME.test(c[0]));
  const brief = (k: string) => rows.find((c) => c.length === 2 && c[0] === k)?.[1];
  const metric = (k: string) => rows.find((c) => c.length === 3 && c[0] === k)?.[1];

  if (!journal.length && !decisions.length && !brief("État"))
    return (
      <>
        {entries.map((e) => (
          <CarnetRow key={e.n} e={e} />
        ))}
      </>
    );

  const steps: Step[] = [];
  for (const c of journal) {
    const { id, label } = stepOf(c);
    let s = steps.find((x) => x.id === id);
    if (!s) steps.push((s = { id, label, results: [], time: c[0], note: "" }));
    s.results.push(icon(c[2]));
    s.time = c[0];
    if (c[3]) s.note = c[3];
  }
  const failed = steps.filter((s) => FAIL.test(s.results[s.results.length - 1]));
  const ok = steps.filter((s) => s.results[s.results.length - 1] === "✅").length;
  const verdict = failed.length ? "bloqué" : (brief("État") ?? "en cours");
  const tone = failed.length ? "bad" : /livré/.test(verdict) ? "good" : "";
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  return (
    <>
      <div className={`carnet-summary ${tone}`}>
        <b>{failed.length ? `${failed.length} étape(s) en échec : ${failed.map((s) => s.label).join(", ")}` : verdict}</b>
        <div className="carnet-sub">
          {ok}/{steps.length} étapes OK
          {metric("Durée totale") ? ` · ${metric("Durée totale")}` : ""}
          {metric("Réussite du premier coup") ? ` · 1er coup ${metric("Réussite du premier coup")}` : ""}
        </div>
        {brief("Livraison") && <div className="carnet-sub">{brief("Livraison")}</div>}
      </div>

      {steps.length > 0 && (
        <table className="carnet-table">
          <tbody>
            {steps.map((s) => {
              const last = s.results[s.results.length - 1];
              const shown = FAIL.test(last) || open.has(s.id);
              return [
                <tr key={s.id} onClick={() => s.note && toggle(s.id)} className={s.note ? "click" : ""}>
                  <td className="res">{s.results.join("")}</td>
                  <td className="lbl">{s.label}</td>
                  <td className="faint t">{s.time.slice(0, 5)}</td>
                </tr>,
                shown && s.note && (
                  <tr key={`${s.id}-n`} className="note">
                    <td colSpan={3}>{s.note}</td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      )}

      {decisions.length > 0 && (
        <>
          <div className="carnet-entry heading">Décisions et prompts</div>
          {decisions.map((c, i) => (
            <div key={i} className="carnet-entry">
              <span className="carnet-node">{c[1]}</span>
              <span className="faint">{c[0].slice(0, 5)} </span>
              <span>{c[2]}</span>
            </div>
          ))}
        </>
      )}
    </>
  );
}

function CarnetRow({ e }: { e: NotebookEntry }) {
  const c = e.cells;
  if (c && c.length >= 2)
    return (
      <div className="carnet-entry">
        <div><span className="faint">{c[0]}</span> <b>{c[1]}</b></div>
        {c[2] && <div className="carnet-sub">{c[2]}</div>}
      </div>
    );
  return (
    <div className={`carnet-entry ${e.heading ? "heading" : ""}`}>
      {e.node && !e.heading && <span className="carnet-node">{e.node}</span>}
      <span>{e.text}</span>
    </div>
  );
}
