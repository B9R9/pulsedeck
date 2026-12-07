import { useMemo, useState } from "react";
import { api } from "../lib/api";
import {
  computeProximityFromGraph,
  extractMentionedPaths,
  resolveTicketProximity,
  upsertProximityInBody,
  type CodeGraphJson,
  type ProximityLevel,
} from "../lib/proximity";
import type { Project, Ticket } from "../lib/types";
import { projectCwd, saveTicket } from "../lib/vault";

interface Props {
  project?: Project | null;
  ticket: Ticket;
  tickets: Ticket[];
}

const LEVELS: { key: ProximityLevel; badge: string; label: string }[] = [
  { key: "p1", badge: "P1", label: "Direct · à modifier" },
  { key: "create", badge: "+", label: "À créer" },
  { key: "p2", badge: "P2", label: "Impact · contrats / appelants" },
  { key: "p3", badge: "P3", label: "Périphérie · contexte / tests" },
];

export function ProximityPanel({ project, ticket, tickets }: Props) {
  const { scope, inheritedFromCount } = useMemo(() => resolveTicketProximity(ticket, tickets), [ticket, tickets]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const computeFromGraph = async () => {
    if (!project) return;
    setBusy(true);
    setMsg(null);
    try {
      const graphPath = `${projectCwd(project)}/.pulsesdeck/code-graph.json`;
      const raw = await api.readAbs(graphPath, 2_000_000);
      if (!raw) {
        setMsg("Graphe absent (.pulsesdeck/code-graph.json). Lance `npm run code:graph` dans le dépôt.");
        return;
      }
      const graph = JSON.parse(raw) as CodeGraphJson;
      const seeds = new Set<string>([
        ...(scope?.p1.map((x) => x.path) ?? []),
        ...(ticket.promptContract?.contextFiles ?? []),
        ...extractMentionedPaths(`${ticket.title}\n${ticket.body}`),
      ]);
      if (seeds.size === 0) {
        setMsg("Aucun chemin de fichier détecté dans le ticket pour amorcer P1 (ex: src/lib/vault.ts).");
        return;
      }
      const nextScope = computeProximityFromGraph(graph, Array.from(seeds), 2);
      const nextBody = upsertProximityInBody(ticket.body, nextScope);
      await saveTicket({ ...ticket, body: nextBody });
      setMsg(`Proximité mise à jour (${nextScope.p1.length} P1, ${nextScope.p2.length} P2, ${nextScope.p3.length} P3).`);
    } catch (e) {
      setMsg(`Erreur graphe : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const totalFiles = scope ? scope.p1.length + scope.p2.length + scope.p3.length + scope.create.length : 0;

  return (
    <div className="tv-sec">
      <div className="tv-h">
        <span>
          Proximité & Fichiers concernés
          {inheritedFromCount > 0 ? ` · agrégé (${inheritedFromCount} sous-ticket${inheritedFromCount > 1 ? "s" : ""})` : ""}
        </span>
        <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {totalFiles > 0 && <span>{totalFiles}</span>}
          {project && (
            <button
              className="tv-prox-btn"
              onClick={computeFromGraph}
              disabled={busy}
              title="Calcule P1/P2/P3/P4 depuis .pulsesdeck/code-graph.json à partir des fichiers mentionnés dans ce ticket"
            >
              {busy ? "…" : "↺ Graphe"}
            </button>
          )}
        </span>
      </div>

      {msg && <div className="tv-prox-msg">{msg}</div>}

      {!scope ? (
        <div className="tv-none">
          Aucune section « Périmètre & Proximité ». Mentionne un fichier (ex. <code>src/...</code>) puis clique sur « ↺ Graphe », ou découpe via <code>/wf-feat</code> / <code>/wf-cycle</code>.
        </div>
      ) : (
        <div className="tv-prox-list">
          {LEVELS.map(({ key, badge, label }) => {
            const items = scope[key];
            if (!items.length) return null;
            return (
              <div key={key} className="tv-prox-group">
                <div className="tv-prox-group-h">
                  <span className={`tv-prox-badge ${key}`}>{badge}</span>
                  <span>{label}</span>
                  <i>{items.length}</i>
                </div>
                {items.map((item) => (
                  <div key={`${key}:${item.path}`} className="tv-prox-row">
                    <code>{item.path}</code>
                    {item.note && <span>{item.note}</span>}
                  </div>
                ))}
              </div>
            );
          })}
          {scope.p4Note && (
            <div className="tv-prox-p4">
              <span className="tv-prox-badge p4">P4</span>
              <span>Hors périmètre : {scope.p4Note}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
