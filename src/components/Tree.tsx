import { Fragment, useState } from "react";
import { useStore } from "../lib/store";
import type { Ticket, TicketType } from "../lib/types";
import { STATUS_LABELS } from "../lib/types";
import { childrenOf, newTicket, pulsesUnder, saveTicket } from "../lib/vault";

/**
 * Arbre de gestion manuelle : Features › Cycles › Pulses.
 * Créer (+), modifier (clic), réordonner (↑↓), découper avec Claude (✨), lancer (▶).
 * La suppression, le statut et les liens se règlent dans la fiche du ticket.
 */
export function Tree({ focus, onEdit }: { focus: string | null; onEdit: (t: Ticket) => void }) {
  const s = useStore();
  const { project, tickets, run, planning } = s;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState<{ parent: string | null; type: TicketType } | null>(null);
  const [draft, setDraft] = useState("");
  if (!project) return null;

  const busy = !!run.current || !!run.awaiting || !!planning;
  const isOpen = (id: string) => open[id] ?? (id === focus || tickets.some((t) => t.parent === id && t.id === run.current?.ticketId));
  const toggle = (id: string) => setOpen({ ...open, [id]: !isOpen(id) });

  const create = async () => {
    if (!adding || !draft.trim()) return setAdding(null);
    const t = newTicket(project, tickets, adding.type, { title: draft.trim(), parent: adding.parent });
    await saveTicket(t);
    await s.reloadTickets();
    if (adding.parent) setOpen({ ...open, [adding.parent]: true });
    if (t.type === "feature") s.setFocus(t.id);
    setDraft("");
    setAdding(null);
    onEdit(t); // ouvre la fiche pour écrire la description
  };

  const move = async (t: Ticket, dir: -1 | 1) => {
    const sibs = t.parent ? childrenOf(tickets, t.parent) : tickets.filter((x) => x.type === "feature").sort((a, b) => a.order - b.order);
    const i = sibs.findIndex((x) => x.id === t.id);
    if (!sibs[i + dir]) return;
    sibs.splice(i, 1);
    sibs.splice(i + dir, 0, t);
    for (const [k, x] of sibs.entries()) {
      if (x.order !== k + 1) {
        x.order = k + 1;
        await saveTicket(x);
      }
    }
    await s.reloadTickets();
  };

  const AddInput = ({ type, parent, depth }: { type: TicketType; parent: string | null; depth: number }) =>
    adding && adding.parent === parent && adding.type === type ? (
      <input
        autoFocus
        className="tree-input"
        style={{ marginLeft: depth * 14 }}
        value={draft}
        placeholder={`Titre ${type === "feature" ? "de la feature" : type === "cycle" ? "du cycle" : "de la pulse"} (Entrée)`}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") create();
          if (e.key === "Escape") setAdding(null);
        }}
        onBlur={() => !draft.trim() && setAdding(null)}
      />
    ) : null;

  const Row = ({ t, depth, index, count }: { t: Ticket; depth: number; index: number; count: number }) => {
    const kids = childrenOf(tickets, t.id);
    const ps = t.type === "pulse" ? [] : pulsesUnder(tickets, t);
    const done = ps.filter((p) => p.status === "done").length;
    const childType: TicketType | null = t.type === "feature" ? "cycle" : t.type === "cycle" ? "pulse" : null;
    return (
      <>
        <div
          className={`tree-row ${t.type} ${t.status} ${t.id === focus ? "focus" : ""} ${t.id === run.current?.ticketId ? "live" : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => {
            if (t.type === "feature") s.setFocus(t.id);
            onEdit(t);
          }}
          title={`${t.id} · ${t.title} — ${STATUS_LABELS[t.status]}`}
        >
          {childType ? (
            <button
              className="tree-caret"
              onClick={(e) => {
                e.stopPropagation();
                toggle(t.id);
              }}
            >
              {isOpen(t.id) ? "▾" : "▸"}
            </button>
          ) : (
            <span className="tree-caret" />
          )}
          <span className={`dot ${t.status}`} />
          <span className="tree-title">{t.title}</span>
          {ps.length > 0 && <span className="tree-count">{done}/{ps.length}</span>}
          <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
            <button title="Monter" disabled={index === 0} onClick={() => move(t, -1)}>↑</button>
            <button title="Descendre" disabled={index === count - 1} onClick={() => move(t, 1)}>↓</button>
            {childType && (
              <button
                title={`Ajouter ${childType === "cycle" ? "un cycle" : "une pulse"}`}
                onClick={() => {
                  setOpen({ ...open, [t.id]: true });
                  setDraft("");
                  setAdding({ parent: t.id, type: childType });
                }}
              >
                +
              </button>
            )}
            {childType && (
              <button title="Découper avec Claude (sans lancer)" disabled={busy} onClick={() => {
                  setOpen({ ...open, [t.id]: true });
                  s.plan(t);
                }}>
                ✨
              </button>
            )}
            <button title="Lancer" className="go" disabled={busy} onClick={() => s.launch(t, project.mode)}>
              ▶
            </button>
          </span>
        </div>
        {childType && isOpen(t.id) && (
          <>
            {kids.map((k, i) => (
              <Fragment key={k.id}>{Row({ t: k, depth: depth + 1, index: i, count: kids.length })}</Fragment>
            ))}
            {kids.length === 0 && !(adding?.parent === t.id) && (
              <div className="tree-empty" style={{ paddingLeft: 26 + (depth + 1) * 14 }}>
                vide · + pour ajouter, ✨ pour découper
              </div>
            )}
            {AddInput({ type: childType, parent: t.id, depth: depth + 1 })}
          </>
        )}
      </>
    );
  };

  const features = tickets.filter((t) => t.type === "feature").sort((a, b) => a.order - b.order);
  return (
    <div className="tree">
      <div className="hud-title">
        FEATURES
        <span className="spacer" />
        <button
          className="tree-add"
          onClick={() => {
            setDraft("");
            setAdding({ parent: null, type: "feature" });
          }}
        >
          + FEATURE
        </button>
      </div>
      {AddInput({ type: "feature", parent: null, depth: 0 })}
      {features.length === 0 && !adding && <div className="faint">Aucune feature. Tape une demande en bas, ou + FEATURE.</div>}
      {features.map((f, i) => (
        <Fragment key={f.id}>{Row({ t: f, depth: 0, index: i, count: features.length })}</Fragment>
      ))}
      <div className="tree-help faint">Clic : ouvrir la fiche (titre, description, statut, liens, suppression). Survol : ↑↓ + ✨ ▶</div>
    </div>
  );
}
