import { Fragment, useState } from "react";
import { useStore } from "../lib/store";
import type { Ticket, TicketType } from "../lib/types";
import { STATUS_LABELS, TYPE_LABELS, isLeaf } from "../lib/types";
import { childrenOf, newTicket, pulsesUnder, saveTicket, sameKind } from "../lib/vault";

/** Types qu'on peut ajouter sous chaque type. La hiérarchie est facultative : tout peut aussi être posé à la racine. */
const CHILD_TYPES: Record<TicketType, TicketType[]> = { feature: ["cycle"], cycle: ["pulse", "bug"], pulse: [], bug: [] };
const ROOT_ORDER: TicketType[] = ["feature", "cycle", "pulse", "bug"];

/**
 * Arbre de gestion manuelle : Features › Cycles › Pulses / Fix, avec cycles, pulses et fix aussi posables seuls.
 * Créer (+), modifier (clic), réordonner (↑↓), découper avec Claude (✨), lancer (▶).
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
  const ids = new Set(tickets.map((t) => t.id));
  const roots = tickets.filter((t) => !t.parent || !ids.has(t.parent));

  const startAdd = (parent: string | null, type: TicketType) => {
    if (parent) setOpen({ ...open, [parent]: true });
    setDraft("");
    setAdding({ parent, type });
  };

  const create = async () => {
    if (!adding || !draft.trim()) return setAdding(null);
    const t = newTicket(project, tickets, adding.type, { title: draft.trim(), parent: adding.parent });
    await saveTicket(t);
    await s.reloadTickets();
    if (adding.parent) setOpen({ ...open, [adding.parent]: true });
    if (!t.parent) s.setFocus(t.id);
    setDraft("");
    setAdding(null);
    onEdit(t); // ouvre la fiche pour écrire la description
  };

  const siblingsOf = (t: Ticket) =>
    (t.parent && ids.has(t.parent) ? childrenOf(tickets, t.parent) : roots.filter((r) => r.type === t.type))
      .filter((x) => sameKind(x.type, t.type))
      .sort((a, b) => a.order - b.order);

  const move = async (t: Ticket, dir: -1 | 1) => {
    const sibs = siblingsOf(t);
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

  const addInput = (parent: string | null, depth: number) =>
    adding && adding.parent === parent ? (
      <input
        autoFocus
        className="tree-input"
        style={{ marginLeft: depth * 14 }}
        value={draft}
        placeholder={`Titre · ${TYPE_LABELS[adding.type]} (Entrée)`}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") create();
          if (e.key === "Escape") setAdding(null);
        }}
        onBlur={() => !draft.trim() && setAdding(null)}
      />
    ) : null;

  const row = (t: Ticket, depth: number, index: number, count: number) => {
    const kids = childrenOf(tickets, t.id);
    const ps = isLeaf(t) ? [] : pulsesUnder(tickets, t);
    const done = ps.filter((p) => p.status === "done").length;
    const childTypes = CHILD_TYPES[t.type];
    const canHaveKids = childTypes.length > 0;
    return (
      <>
        <div
          className={`tree-row ${t.type} ${t.status} ${t.id === focus ? "focus" : ""} ${t.id === run.current?.ticketId ? "live" : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => {
            if (!t.parent) s.setFocus(t.id);
            onEdit(t);
          }}
          title={`${TYPE_LABELS[t.type]} ${t.id} · ${t.title} — ${STATUS_LABELS[t.status]}`}
        >
          {canHaveKids ? (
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
          {ps.length > 0 && !isLeaf(t) && <span className="tree-count">{done}/{ps.length}</span>}
          <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
            <button title="Monter" disabled={index === 0} onClick={() => move(t, -1)}>↑</button>
            <button title="Descendre" disabled={index === count - 1} onClick={() => move(t, 1)}>↓</button>
            {childTypes.map((ct) => (
              <button key={ct} title={`Ajouter : ${TYPE_LABELS[ct]}`} onClick={() => startAdd(t.id, ct)}>
                {ct === "bug" ? "▲" : "+"}
              </button>
            ))}
            {canHaveKids && (
              <button
                title="Découper avec Claude (sans lancer)"
                disabled={busy}
                onClick={() => {
                  setOpen({ ...open, [t.id]: true });
                  s.plan(t);
                }}
              >
                ✨
              </button>
            )}
            <button title="Lancer" className="go" disabled={busy} onClick={() => s.launch(t, project.mode)}>
              ▶
            </button>
          </span>
        </div>
        {canHaveKids && isOpen(t.id) && (
          <>
            {kids.map((k, i) => (
              <Fragment key={k.id}>{row(k, depth + 1, i, kids.length)}</Fragment>
            ))}
            {kids.length === 0 && !(adding?.parent === t.id) && (
              <div className="tree-empty" style={{ paddingLeft: 26 + (depth + 1) * 14 }}>
                vide · + pour ajouter, ✨ pour découper
              </div>
            )}
            {addInput(t.id, depth + 1)}
          </>
        )}
      </>
    );
  };

  const sections = ROOT_ORDER.map((type) => ({ type, items: roots.filter((r) => r.type === type).sort((a, b) => a.order - b.order) }));
  return (
    <div className="tree">
      <div className="hud-title">À FAIRE</div>
      <div className="tree-new">
        {ROOT_ORDER.map((type) => (
          <button key={type} className="tree-add" title={`Nouveau : ${TYPE_LABELS[type]} (seul, sans parent)`} onClick={() => startAdd(null, type)}>
            + {TYPE_LABELS[type].toUpperCase()}
          </button>
        ))}
      </div>
      {addInput(null, 0)}
      {roots.length === 0 && !adding && <div className="faint">Rien pour l'instant. Tape une demande en bas, ou utilise les boutons +.</div>}
      {sections.map(({ type, items }) =>
        items.length === 0 ? null : (
          <Fragment key={type}>
            {type !== "feature" && <div className="tree-group">{TYPE_LABELS[type]} · sans parent</div>}
            {items.map((r, i) => (
              <Fragment key={r.id}>{row(r, 0, i, items.length)}</Fragment>
            ))}
          </Fragment>
        ),
      )}
      <div className="tree-help faint">
        Un cycle, une pulse ou un fix peut vivre seul ou sous une feature / un cycle. Clic : fiche complète. Survol : ↑↓ + ✨ ▶
      </div>
    </div>
  );
}
