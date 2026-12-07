import { useMemo, useState } from "react";
import { useStore } from "../lib/store";
import type { Status, Ticket, TicketType } from "../lib/types";
import { STATUS_LABELS, TYPE_LABELS } from "../lib/types";
import { rollupStatuses, saveTicket } from "../lib/vault";
import { AutoModeToggle } from "./AutoModeToggle";

const BOARD_COLUMNS: Status[] = ["todo", "running", "testing", "done", "failed"];
const TYPE_FILTERS: (TicketType | "all")[] = ["all", "flow", "feature", "cycle", "pulse", "bug"];

const dt = (
  id: string,
  type: TicketType,
  parent: string | null,
  title: string,
  status: Status,
  order: number,
): Ticket => ({
  id,
  project: "demo",
  type,
  title,
  status,
  parent,
  order,
  links: {},
  created: "",
  body: "",
  path: "",
});

export const DEMO_TICKETS: Ticket[] = [
  dt("DEMO-F", "feature", null, "Authentification OAuth2", "running", 0),
  dt("DEMO-C1", "cycle", "DEMO-F", "Cycle 1 · Backend & tokens", "done", 0),
  dt("DEMO-C2", "cycle", "DEMO-F", "Cycle 2 · UI & sessions", "running", 1),
  dt("DEMO-P1", "pulse", "DEMO-C1", "Endpoints callback OAuth", "done", 0),
  dt("DEMO-P2", "pulse", "DEMO-C1", "Tests d'intégration JWT", "done", 1),
  dt("DEMO-P3", "pulse", "DEMO-C2", "Bouton connexion & callback", "running", 0),
  dt("DEMO-P4", "pulse", "DEMO-C2", "Revue sécurité & refresh token", "testing", 1),
  dt("DEMO-P5", "pulse", "DEMO-C2", "Gestion erreur réseau", "todo", 2),
];

/** Vue globale des tickets du projet : suivi par statut, filtres et changement rapide de statut. */
export function TicketsBoardView({
  tickets,
  demo = false,
  onToggleDemo,
  onSelectTicket,
  onEditTicket,
  onOpenMap,
  onCreateTicket,
}: {
  tickets: Ticket[];
  demo?: boolean;
  onToggleDemo?: () => void;
  onSelectTicket: (id: string) => void;
  onEditTicket: (t: Ticket) => void;
  onOpenMap: () => void;
  onCreateTicket: (type: TicketType) => void;
}) {
  const { reloadTickets } = useStore();
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TicketType | "all">("all");
  const [savingId, setSavingId] = useState<string | null>(null);

  const byId = useMemo(() => new Map(tickets.map((t) => [t.id, t])), [tickets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tickets.filter((t) => {
      if (typeFilter !== "all" && t.type !== typeFilter) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.body.toLowerCase().includes(q)
      );
    });
  }, [tickets, typeFilter, query]);

  const byStatus = useMemo(() => {
    const map: Record<Status, Ticket[]> = { todo: [], running: [], testing: [], done: [], failed: [] };
    for (const t of filtered) map[t.status]?.push(t);
    return map;
  }, [filtered]);

  const changeStatus = async (t: Ticket, status: Status) => {
    if (demo || t.status === status) return;
    setSavingId(t.id);
    try {
      const next = tickets.map((x) => (x.id === t.id ? { ...x, status } : x));
      const updated = next.find((x) => x.id === t.id)!;
      await saveTicket(updated);
      for (const p of rollupStatuses(next)) await saveTicket(p);
      await reloadTickets();
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="tb">
      <div className="tb-bar">
        <input
          className="tb-search"
          type="search"
          placeholder="Filtrer par ID, titre ou note…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="tb-filters" role="group" aria-label="Filtrer par type">
          {TYPE_FILTERS.map((k) => (
            <button
              key={k}
              className={typeFilter === k ? "on" : ""}
              onClick={() => setTypeFilter(k)}
            >
              {k === "all" ? `Tous (${tickets.length})` : TYPE_LABELS[k]}
            </button>
          ))}
        </div>
        <div className="tb-actions">
          <AutoModeToggle />
          <button onClick={() => onCreateTicket("pulse")}>+ Pulse</button>
          <button onClick={() => onCreateTicket("bug")}>+ Fix</button>
          <button onClick={onOpenMap} title="Ouvrir la carte 2D des dépendances">Carte 2D</button>
          {onToggleDemo && (
            <button
              type="button"
              className={`wf-demo-btn ${demo ? "on" : ""}`}
              onClick={onToggleDemo}
              title="Afficher des tickets de démonstration"
            >
              {demo ? "■ Quitter démo" : "▶ Démo"}
            </button>
          )}
        </div>
      </div>

      <div className="tb-cols">
        {BOARD_COLUMNS.map((st) => {
          const items = byStatus[st];
          return (
            <section key={st} className={`tb-col ${st}`}>
              <header className="tb-col-h">
                <span className={`dot ${st}`} />
                <span>{STATUS_LABELS[st]}</span>
                <b>{items.length}</b>
              </header>
              <div className="tb-col-list">
                {items.length === 0 ? (
                  <div className="tb-empty">Aucun ticket</div>
                ) : (
                  items.map((t) => {
                    const parent = t.parent ? byId.get(t.parent) : undefined;
                    const hasFailNote = t.body.includes("## Note d'échec");
                    return (
                      <article key={t.id} className={`tb-card ${t.type} ${t.status}`}>
                        <div className="tb-card-top">
                          <span className="tb-card-id">{t.id}</span>
                          <span className="tb-card-type">{TYPE_LABELS[t.type]}</span>
                          {hasFailNote && <span className="tb-card-warn" title="Une note d'échec a été ajoutée">Note échec</span>}
                        </div>
                        <button className="tb-card-title" onClick={() => onSelectTicket(t.id)} title="Ouvrir la fiche du ticket">
                          {t.title}
                        </button>
                        {parent && (
                          <div className="tb-card-parent" title={parent.title}>
                            ↳ {parent.id} · {parent.title}
                          </div>
                        )}
                        <div className="tb-card-foot">
                          <select
                            aria-label={`Statut de ${t.id}`}
                            value={t.status}
                            disabled={savingId === t.id}
                            onChange={(e) => void changeStatus(t, e.target.value as Status)}
                          >
                            {BOARD_COLUMNS.map((s) => (
                              <option key={s} value={s}>
                                {STATUS_LABELS[s]}
                              </option>
                            ))}
                          </select>
                          <button className="tb-card-edit" onClick={() => onEditTicket(t)} title="Modifier le ticket">
                            Éditer
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
