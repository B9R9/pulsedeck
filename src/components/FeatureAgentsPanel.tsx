import { useEffect, useState } from "react";
import { buildProposeCyclesPrompt, buildProposePulsesPrompt } from "../lib/ai";
import {
  buildFeatureAgentPrompt,
  FEATURE_AGENTS,
  getFeatureAgentResult,
  runFeatureAgent,
  setFeatureAgentResult,
} from "../lib/featureAgents";
import { needsPlanning, useStore } from "../lib/store";
import type { Project, Ticket } from "../lib/types";
import { isLeaf } from "../lib/types";
import { saveTicket } from "../lib/vault";

const SPLIT_ID = "split";

/** Panneau d'actions IA sur une feature, un cycle ou une pulse : découpe + agents d'analyse spécialisés. */
export function FeatureAgentsPanel({
  project,
  ticket,
  tickets,
  children,
}: {
  project: Project;
  ticket: Ticket;
  tickets: Ticket[];
  children: Ticket[];
}) {
  const { run: runner, planning, settings, plan, reloadTickets, setInfo } = useStore();
  const [selectedId, setSelectedId] = useState<string>(ticket.type === "pulse" ? FEATURE_AGENTS[0].id : SPLIT_ID);
  const [withPulses, setWithPulses] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});

  // Recharge les rapports mémorisés quand on change de feature.
  useEffect(() => {
    const loaded: Record<string, string> = {};
    for (const a of FEATURE_AGENTS) {
      const r = getFeatureAgentResult(project.slug, ticket.id, a.id);
      if (r) loaded[a.id] = r;
    }
    setResults(loaded);
    setErr(null);
  }, [project.slug, ticket.id]);

  const isCycle = ticket.type === "cycle";
  const isPulse = ticket.type === "pulse";
  const hasSplit = !isPulse;
  const parentTicket = (isCycle || isPulse) && ticket.parent ? tickets.find((t) => t.id === ticket.parent) : undefined;
  const isSplit = hasSplit && selectedId === SPLIT_ID;
  const agent = FEATURE_AGENTS.find((a) => a.id === selectedId) ?? FEATURE_AGENTS[0];
  const currentResult = !isSplit ? (results[agent.id] ?? null) : null;
  const busy = !!runner.current || !!runner.awaiting || !!planning || runningId !== null;
  const hasCycles = !isCycle && !isPulse && children.some((c) => c.type === "cycle");
  const hasPulses = isCycle && children.some(isLeaf);
  const hasSplitChildren = isCycle ? hasPulses : hasCycles;
  const canSplit = isCycle
    ? needsPlanning(tickets, ticket)
    : needsPlanning(tickets, ticket, { withPulses });
  const fullPrompt = isSplit
    ? isCycle
      ? buildProposePulsesPrompt(project, parentTicket, ticket, children, settings)
      : buildProposeCyclesPrompt(project, ticket, withPulses, settings)
    : buildFeatureAgentPrompt(agent, project, ticket, children, undefined, parentTicket, settings);

  const runAgent = async () => {
    setRunningId(agent.id);
    setErr(null);
    try {
      const out = await runFeatureAgent(agent, project, ticket, children, settings, undefined, parentTicket);
      setResults((prev) => ({ ...prev, [agent.id]: out }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningId(null);
    }
  };

  const appendToBody = async () => {
    if (!currentResult) return;
    const section = `## ${agent.icon} ${agent.label}\n\n${currentResult}`;
    const nextBody = ticket.body.trim() ? `${ticket.body.trim()}\n\n${section}` : section;
    await saveTicket({ ...ticket, body: nextBody });
    await reloadTickets();
    setInfo(`Analyse « ${agent.label} » ajoutée à la description de ${ticket.id}.`);
  };

  const copyResult = () => {
    if (!currentResult) return;
    navigator.clipboard?.writeText(currentResult).then(() => setInfo("Rapport copié.")).catch(() => {});
  };

  const clearResult = () => {
    setFeatureAgentResult(project.slug, ticket.id, agent.id, null);
    setResults((prev) => {
      const next = { ...prev };
      delete next[agent.id];
      return next;
    });
  };

  const chipStyle = (active: boolean) => ({
    border: "1px solid var(--line)",
    borderLeft: active ? "2px solid var(--accent)" : "1px solid var(--line)",
    padding: "6px 8px",
    marginBottom: 0,
  });

  return (
    <div className="tv-sec">
      <div className="tv-h">
        <span>Actions &amp; Agents sur {isCycle ? "le cycle" : isPulse ? "la pulse" : "la feature"}</span>
        <span>{isSplit ? "✨ Découpe" : `${agent.icon} ${agent.label}`}</span>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))", gap: 6, marginBottom: 8 }}>
        {hasSplit && (
          <button
            type="button"
            className={`tv-chip ${isSplit ? "on" : ""}`}
            style={chipStyle(isSplit)}
            onClick={() => {
              setSelectedId(SPLIT_ID);
              setErr(null);
            }}
            title={
              isCycle
                ? "Découper le cycle en pulses"
                : "Découper la feature en cycles (et optionnellement en pulses)"
            }
          >
            <span>✨ Découper</span>
            {(planning === ticket.id || hasSplitChildren) && (
              <span
                className={`dot ${planning === ticket.id ? "running" : "done"}`}
                style={{ marginLeft: "auto" }}
                title={
                  planning === ticket.id
                    ? "Découpe en cours"
                    : isCycle
                      ? `${children.filter(isLeaf).length} pulse(s)`
                      : `${children.filter((c) => c.type === "cycle").length} cycle(s)`
                }
              />
            )}
          </button>
        )}

        {FEATURE_AGENTS.map((a) => {
          const active = !isSplit && a.id === agent.id;
          const hasRes = !!results[a.id];
          const isRunning = runningId === a.id;
          return (
            <button
              key={a.id}
              type="button"
              className={`tv-chip ${active ? "on" : ""}`}
              style={chipStyle(active)}
              onClick={() => {
                setSelectedId(a.id);
                setErr(null);
              }}
              title={a.description}
            >
              <span>{a.icon} {a.label}</span>
              {(isRunning || hasRes) && (
                <span
                  className={`dot ${isRunning ? "running" : "done"}`}
                  style={{ marginLeft: "auto" }}
                  title={isRunning ? "Analyse en cours" : "Rapport disponible"}
                />
              )}
            </button>
          );
        })}
      </div>

      <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 8 }}>
        {isSplit
          ? isCycle
            ? "Découpe le cycle en pulses ordonnées et vérifiables."
            : "Découpe la feature en cycles (obligatoire), avec génération optionnelle des pulses."
          : agent.description}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: isSplit ? 6 : 8 }}>
        {isSplit ? (
          <button
            type="button"
            className="hud-btn primary"
            disabled={busy || !canSplit}
            onClick={() => plan(ticket, isCycle ? undefined : { withPulses })}
            title={
              canSplit
                ? isCycle
                  ? "Découper le cycle en pulses"
                  : "Découper la feature en cycles" + (withPulses ? " et pulses" : "")
                : "Déjà découpé"
            }
          >
            {planning === ticket.id
              ? "⏳ DÉCOUPE…"
              : !isCycle && hasCycles && withPulses && canSplit
                ? "✨ AJOUTER LES PULSES"
                : "✨ DÉCOUPER"}
          </button>
        ) : (
          <button
            type="button"
            className="hud-btn primary"
            disabled={busy}
            onClick={runAgent}
            title={`Lancer l'agent ${agent.label} sur ${ticket.id}`}
          >
            {runningId === agent.id ? "⏳ ANALYSE…" : currentResult ? `↻ RELANCER (${agent.label.toUpperCase()})` : `⚡ LANCER (${agent.label.toUpperCase()})`}
          </button>
        )}

        <button
          type="button"
          className="hud-btn"
          onClick={() => setShowPrompt((v) => !v)}
          title="Afficher ou masquer le prompt envoyé"
        >
          {showPrompt ? "Masquer le prompt" : "👁 Voir le prompt"}
        </button>
      </div>

      {isSplit && !isCycle && (
        <label
          className="check"
          style={{
            fontSize: 11,
            color: withPulses ? "var(--text)" : "var(--muted)",
            marginBottom: 8,
            alignItems: "center",
            cursor: busy ? "default" : "pointer",
            userSelect: "none",
          }}
        >
          <input
            type="checkbox"
            checked={withPulses}
            onChange={(e) => setWithPulses(e.target.checked)}
            disabled={busy}
            style={{ margin: 0, accentColor: "var(--accent)" }}
          />
          Générer aussi les pulses de chaque cycle
        </label>
      )}

      {showPrompt && (
        <pre className="tv-body tv-prompt" style={{ maxHeight: 220, overflow: "auto", marginBottom: 8, fontSize: 11 }}>
          {fullPrompt}
        </pre>
      )}

      {err && (
        <div className="tv-chip" style={{ display: "block", marginBottom: 8, whiteSpace: "normal", color: "var(--fail)" }}>
          ⛔ {err}
        </div>
      )}

      {isSplit ? (
        <div className="tv-none">
          {isCycle
            ? hasPulses
              ? `${children.filter(isLeaf).length} pulse(s) déjà créées.`
              : "Aucune pulse pour l'instant. Lance la découpe pour détailler le cycle."
            : hasCycles
              ? `${children.filter((c) => c.type === "cycle").length} cycle(s) déjà créés.${!canSplit && !withPulses ? " Coche « avec pulses » pour générer les pulses manquantes." : ""}`
              : "Aucun cycle pour l'instant. Lance la découpe pour structurer la feature."}
        </div>
      ) : currentResult ? (
        <>
          <pre className="tv-body" style={{ maxHeight: 320, overflow: "auto" }}>
            {currentResult}
          </pre>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            <button type="button" className="hud-btn" onClick={appendToBody} title={`Ajoute cette analyse à la fin de la description ${isCycle ? "du cycle" : isPulse ? "de la pulse" : "de la feature"}`}>
              + Ajouter à la description
            </button>
            <button type="button" className="hud-btn" onClick={copyResult}>
              📋 Copier
            </button>
            <button type="button" className="hud-btn" onClick={clearResult}>
              ✕ Effacer
            </button>
          </div>
        </>
      ) : (
        !err && (
          <div className="tv-none">
            Lance « {agent.label} » pour obtenir une analyse ancrée dans le code du projet.
          </div>
        )
      )}
    </div>
  );
}
