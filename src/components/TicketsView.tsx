import type { LinkType, Ticket } from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS, TYPE_LABELS } from "../lib/types";
import { childrenOf } from "../lib/vault";

/** Onglet Tickets : fiche du ticket choisi à gauche + parents, enfants et tickets liés (cliquables). */
export function TicketsView({ ticket, tickets, onSelect, onEdit }: { ticket: Ticket | null; tickets: Ticket[]; onSelect: (id: string) => void; onEdit: (t: Ticket) => void }) {
  if (!ticket) return <div className="faint tv-empty">Clique un ticket dans la colonne de gauche.</div>;

  const byId = new Map(tickets.map((t) => [t.id, t]));
  const parents: Ticket[] = [];
  for (let p = ticket.parent ? byId.get(ticket.parent) : undefined; p && !parents.includes(p); p = p.parent ? byId.get(p.parent) : undefined) parents.unshift(p);
  const kids = childrenOf(tickets, ticket.id);
  const siblings = ticket.parent ? childrenOf(tickets, ticket.parent).filter((t) => t.id !== ticket.id) : [];
  const links: { label: string; t: Ticket }[] = [];
  for (const lt of LINK_TYPES as readonly LinkType[]) {
    for (const id of ticket.links[lt] ?? []) if (byId.has(id)) links.push({ label: LINK_LABELS[lt], t: byId.get(id)! });
    for (const o of tickets) if (o.links[lt]?.includes(ticket.id)) links.push({ label: `${LINK_LABELS[lt]} (entrant)`, t: o });
  }

  const chip = (t: Ticket, extra?: string) => (
    <button key={`${extra}${t.id}`} className={`tv-chip ${t.type}`} onClick={() => onSelect(t.id)} title={t.title}>
      <span className={`dot ${t.status}`} />
      <b>{t.id}</b> <span>{t.title}</span>
      {extra && <i>{extra}</i>}
    </button>
  );
  const section = (title: string, items: React.ReactNode[]) =>
    items.length > 0 && (
      <div className="tv-sec">
        <div className="tv-h">{title}</div>
        <div className="tv-list">{items}</div>
      </div>
    );

  return (
    <div className="tv">
      <div className="tv-kicker">
        {TYPE_LABELS[ticket.type].toUpperCase()} {ticket.id} · {STATUS_LABELS[ticket.status]}
      </div>
      <div className="tv-title">{ticket.title}</div>
      <button className="tv-edit" onClick={() => onEdit(ticket)}>✎ Modifier</button>
      {ticket.body.trim() && <pre className="tv-body">{ticket.body.trim()}</pre>}
      {section("Parents", parents.map((t) => chip(t)))}
      {section("Enfants", kids.map((t) => chip(t)))}
      {section("Même parent", siblings.map((t) => chip(t)))}
      {section("Liens", links.map((l) => chip(l.t, l.label)))}
    </div>
  );
}
