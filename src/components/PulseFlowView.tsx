import { useMemo, useState } from "react";
import { DriftAuditModal } from "./DriftAuditModal";
import { GateReviewModal } from "./GateReviewModal";
import { MeetingsPanel } from "./MeetingsPanel";
import { PulseAnalyticsPanel } from "./PulseAnalyticsPanel";
import { computeProjectWip, computePulseSpan, type CycleSpan } from "../lib/pulseEngine";
import { useStore } from "../lib/store";
import type { PulseRitual, Ticket } from "../lib/types";

export function PulseFlowView({
  focusFeatureId,
  onSelectFeature,
  onEditTicket,
  onOpenSkills,
  onOpenTutorial,
}: {
  focusFeatureId: string | null;
  onSelectFeature: (id: string) => void;
  onEditTicket: (t: Ticket) => void;
  onOpenSkills: () => void;
  onOpenTutorial?: () => void;
}) {
  const { project, tickets, skills, rituals, settings, saveRitual, setInfo } = useStore();
  const [showDigest, setShowDigest] = useState(true);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [showRadar, setShowRadar] = useState(false);
  const [showMeetings, setShowMeetings] = useState(false);
  const [showDriftAudit, setShowDriftAudit] = useState(false);
  const [gateTarget, setGateTarget] = useState<{
    feature: Ticket;
    cycle: Ticket;
    nextCycle?: Ticket;
    span: CycleSpan;
    pulses: Ticket[];
  } | null>(null);

  const features = useMemo(
    () => tickets.filter((t) => t.type === "feature").sort((a, b) => a.order - b.order),
    [tickets],
  );
  const activeFeature = features.find((f) => f.id === focusFeatureId) ?? features[0] ?? null;

  const wip = useMemo(
    () => (project ? computeProjectWip(project, tickets) : null),
    [project, tickets],
  );

  const featureSpans = useMemo(() => {
    return features.map((f) => {
      const cycles = tickets.filter((t) => t.type === "cycle" && t.parent === f.id).sort((a, b) => a.order - b.order);
      const cycleIds = new Set(cycles.map((c) => c.id));
      const pulses = tickets.filter((t) => (t.type === "pulse" || t.type === "bug") && t.parent && cycleIds.has(t.parent));
      return { feature: f, cycles, pulses, span: computePulseSpan({ feature: f, cycles, pulses, skills, calibration: settings.pulseCalibration }) };
    });
  }, [features, tickets, skills, settings.pulseCalibration]);

  const activeEntry = featureSpans.find((x) => x.feature.id === activeFeature?.id) ?? featureSpans[0] ?? null;

  const digestStats = useMemo(() => {
    const allPulses = tickets.filter((t) => t.type === "pulse" || t.type === "bug");
    const passedFirst = allPulses.filter((p) => p.status === "done" && (p.retryCount ?? 0) === 0);
    const passedRetry = allPulses.filter((p) => p.status === "done" && (p.retryCount ?? 0) > 0);
    const running = allPulses.filter((p) => p.status === "running" || p.status === "testing");
    const driftAlerts = featureSpans.flatMap((fs) =>
      fs.span.cycles
        .filter((c) => c.driftWarning || c.circuitBreakerTripped)
        .map((c) => ({ feature: fs.feature, cycleSpan: c })),
    );
    const pendingGates = featureSpans.flatMap((fs) =>
      fs.cycles
        .filter((c) => {
          const kids = fs.pulses.filter((p) => p.parent === c.id);
          return c.gateStatus === "GATE_READY" || (kids.length > 0 && kids.every((p) => p.status === "done") && c.gateStatus !== "APPROVED");
        })
        .map((c) => ({ feature: fs.feature, cycle: c })),
    );
    return { passedFirst, passedRetry, running, driftAlerts, pendingGates };
  }, [tickets, featureSpans]);

  const humanRadarItems = useMemo(() => {
    const items: { kind: "GATE" | "COPILOT"; feature: Ticket; cycle: Ticket; ticket: Ticket; minutes: number }[] = [];
    for (const fs of featureSpans) {
      for (const c of fs.cycles) {
        if (c.gateStatus === "APPROVED") continue;
        const cPulses = fs.pulses.filter((p) => p.parent === c.id).sort((a, b) => a.order - b.order);
        for (const p of cPulses) {
          if ((p.executionMode ?? "AUTOPILOT") === "COPILOT" && p.status !== "done") {
            items.push({ kind: "COPILOT", feature: fs.feature, cycle: c, ticket: p, minutes: 10 });
          }
        }
        items.push({
          kind: "GATE",
          feature: fs.feature,
          cycle: c,
          ticket: c,
          minutes: c.humanReviewMinutes ?? 20,
        });
      }
    }
    return items;
  }, [featureSpans]);

  const saveDigestSnapshot = async () => {
    if (!project || !activeEntry) return;
    const now = new Date().toISOString();
    const ritual: PulseRitual = {
      id: `digest-${Date.now().toString(36)}`,
      project: project.slug,
      featureId: activeEntry.feature.id,
      type: "PULSE_DIGEST",
      status: "VALIDATED",
      payload: {
        passedFirst: digestStats.passedFirst.length,
        passedRetry: digestStats.passedRetry.length,
        running: digestStats.running.length,
        driftAlerts: digestStats.driftAlerts.length,
        pendingGates: digestStats.pendingGates.length,
      },
      validatedAt: now,
      createdAt: now,
    };
    await saveRitual(ritual);
    setInfo("Snapshot Pulse Digest enregistré dans les rituels.");
  };

  if (!project) return <div className="muted" style={{ padding: 20 }}>Aucun projet sélectionné.</div>;

  const totalCycleAgent = activeEntry ? Math.max(1, activeEntry.span.cycles.reduce((s, c) => s + Math.max(10, c.agentMinutes), 0)) : 1;

  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14, overflow: "auto", height: "100%" }}>
      {/* Portfolio & WIP Header */}
      <div data-tuto="pulse-header" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>⚡ Flux PULSE</h2>
          {wip && (
            <div style={{ display: "flex", gap: 6, fontSize: 12 }}>
              <span
                title="Limite WIP Autopilot : nombre max de cycles autonomes actifs simultanément pour éviter de saturer les Gates humaines."
                style={{
                  padding: "3px 8px",
                  borderRadius: 999,
                  background: wip.autopilotOverLimit ? "rgba(239,68,68,0.18)" : "rgba(99,102,241,0.16)",
                  border: "1px solid var(--line)",
                  cursor: "help",
                }}
              >
                Autopilot WIP : <b>{wip.activeAutopilotCycles}</b>/{wip.maxParallelAutopilotCycles}
              </span>
              <span
                title="Limite WIP Co-pilot : nombre max de cycles actifs nécessitant des interventions humaines fréquentes en cours de route."
                style={{
                  padding: "3px 8px",
                  borderRadius: 999,
                  background: wip.copilotOverLimit ? "rgba(239,68,68,0.18)" : "rgba(245,158,11,0.16)",
                  border: "1px solid var(--line)",
                  cursor: "help",
                }}
              >
                Co-pilot WIP : <b>{wip.activeCopilotCycles}</b>/{wip.maxParallelCopilotCycles}
              </span>
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className={`btn ${showAnalytics ? "btn-primary" : ""}`}
            onClick={() => setShowAnalytics((v) => !v)}
            title="Plantages IA, statistiques par workflow/moteur, temps réel vs estimé et calibration des poids/frictions."
          >
            📊 Métriques & Plantages
          </button>
          <button
            data-tuto="pulse-digest-btn"
            type="button"
            className={`btn ${showDigest ? "btn-primary" : ""}`}
            onClick={() => setShowDigest((v) => !v)}
            title="Synthèse asynchrone (< 90s) : pulses réussies du 1er coup, retries, alertes Loop Drift et Gates en attente."
          >
            Pulse Digest
          </button>
          <button
            type="button"
            className={`btn ${showRadar ? "btn-primary" : ""}`}
            onClick={() => setShowRadar((v) => !v)}
            title="Filtre chronologique des prochaines Gates et actions Co-pilot nécessitant votre attention humaine."
          >
            Human Radar ({humanRadarItems.length})
          </button>
          <button
            data-tuto="pulse-meetings-btn"
            type="button"
            className={`btn ${showMeetings ? "btn-primary" : ""}`}
            onClick={() => setShowMeetings((v) => !v)}
            title="Préparer la documentation, analyser avec Chronicler (IA), suivre et résumer les 5 meetings/rituels PULSE."
          >
            📅 Meetings ({rituals.length})
          </button>
          <button
            type="button"
            className="btn"
            onClick={onOpenSkills}
            title="Bibliothèque Cognitive : gérer les Skills réutilisables injectés dans les prompts d'exécution."
          >
            Skills ({skills.length})
          </button>
          {onOpenTutorial && (
            <button type="button" className="btn" onClick={onOpenTutorial} title="Guide pas-à-pas de l'onglet PULSE">
              ? Guide
            </button>
          )}
        </div>
      </div>

      {showAnalytics && <PulseAnalyticsPanel />}

      {/* Pulse Digest (encart asynchrone < 90s) */}
      {showDigest && (
        <div style={{ border: "1px solid var(--line)", borderRadius: 8, padding: 12, background: "rgba(99,102,241,0.06)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>⚡ Pulse Digest — Synthèse asynchrone</strong>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className="muted" style={{ fontSize: 11 }}>{rituals.length} rituel(s) archivé(s)</span>
              {activeEntry && (
                <button type="button" className="btn" onClick={saveDigestSnapshot} style={{ fontSize: 11, padding: "3px 8px" }}>
                  Archiver snapshot
                </button>
              )}
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8, fontSize: 12 }}>
            <div>✅ 1er coup : <b>{digestStats.passedFirst.length}</b> · 🔄 Après retry : <b>{digestStats.passedRetry.length}</b> · ⏳ En cours : <b>{digestStats.running.length}</b></div>
            <div>
              {digestStats.driftAlerts.length ? (
                <span style={{ color: "#f59e0b" }}>⚠ {digestStats.driftAlerts.length} alerte(s) Loop Drift / CB</span>
              ) : (
                <span className="muted">✓ Aucune dérive critique</span>
              )}
            </div>
            <div>
              {digestStats.pendingGates.length ? (
                <span>🚦 {digestStats.pendingGates.length} Gate(s) prête(s) pour revue</span>
              ) : (
                <span className="muted">Aucune action humaine bloquante</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Human Radar */}
      {showRadar && (
        <div style={{ border: "1px solid rgba(245,158,11,0.4)", borderRadius: 8, padding: 12, background: "rgba(245,158,11,0.06)" }}>
          <strong style={{ fontSize: 13 }}>🧠 Human Radar — Prochaines Gates & actions Co-pilot</strong>
          {!humanRadarItems.length ? (
            <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Aucune intervention humaine en attente.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
              {humanRadarItems.slice(0, 10).map((it, idx) => (
                <div key={`${it.kind}-${it.ticket.id}-${idx}`} style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span>
                    <b style={{ color: it.kind === "GATE" ? "#f59e0b" : "#6366f1" }}>[{it.kind}]</b>{" "}
                    {it.feature.id} / {it.cycle.id} —{" "}
                    <button type="button" className="ghost" onClick={() => onEditTicket(it.ticket)} style={{ padding: 0, textDecoration: "underline" }}>
                      {it.ticket.id} {it.ticket.title}
                    </button>
                  </span>
                  <span className="muted">~{it.minutes} min</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Meetings / Rituels PULSE */}
      {showMeetings && <MeetingsPanel activeFeature={activeFeature} />}

      {/* Sélecteur de Feature + Séquenceur Dual-Track */}
      {!activeEntry ? (
        <div className="muted" style={{ fontSize: 13 }}>Créez une Feature et des Cycles pour afficher le séquenceur Dual-Track.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <select
                value={activeEntry.feature.id}
                onChange={(e) => onSelectFeature(e.target.value)}
                style={{ fontWeight: 600 }}
              >
                {features.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.id} — {f.title}
                  </option>
                ))}
              </select>
              <span
                title="Indice de Friction (F1 à F5) : multiplicateur d'incertitude appliqué au temps machine estimé (F1 ×1.0 → F5 ×2.5)."
                style={{ padding: "2px 8px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 12, cursor: "help" }}
              >
                Friction <b>F{activeEntry.span.frictionScore}</b> (×{activeEntry.span.frictionMultiplier})
              </span>
              {activeEntry.span.appetiteMaxCycles !== null && (
                <span
                  title="Appetite : budget maximum de Cycles fixé pour cette Feature. En rouge si le découpage dépasse le budget."
                  style={{
                    padding: "2px 8px",
                    borderRadius: 6,
                    border: "1px solid var(--line)",
                    fontSize: 12,
                    cursor: "help",
                    color: activeEntry.span.appetiteExceeded ? "#ef4444" : undefined,
                  }}
                >
                  Appetite : {activeEntry.cycles.length}/{activeEntry.span.appetiteMaxCycles} cycles
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 12, fontSize: 12 }}>
              <span title="Temps machine estimé (ou réel si terminé) pour les agents IA, incluant la friction, le bonus Skill VERIFIED (×0.9) et les retries.">
                🤖 Agent Compute : <b>{activeEntry.span.agentMinutes}m</b>{" "}
                <span className="muted">(init {activeEntry.span.agentInitialMinutes}m)</span>
              </span>
              <span title="Temps d'attention humaine estimé : revues aux Gates de fin de Cycle + +10 min par Pulse en mode Co-pilot.">
                🧠 Attention Humaine : <b>{activeEntry.span.humanMinutes}m</b>
              </span>
              <span title="Loop Drift : écart entre le temps Agent projeté actuel (avec retries) et la projection initiale.">
                Dérive :{" "}
                <b style={{ color: activeEntry.span.driftMinutes > 0 ? "#f59e0b" : undefined }}>
                  {activeEntry.span.driftMinutes >= 0 ? `+${activeEntry.span.driftMinutes}m` : `${activeEntry.span.driftMinutes}m`}
                </b>
              </span>
              <button
                type="button"
                className={`btn ${
                  activeEntry.span.anyCircuitBreakerTripped ||
                  (activeEntry.cycles.length > 0 && activeEntry.cycles.every((c) => c.gateStatus === "APPROVED" || c.status === "done"))
                    ? "btn-primary"
                    : ""
                }`}
                style={{ fontSize: 11, padding: "3px 8px" }}
                onClick={() => setShowDriftAudit(true)}
                title="Lancer le Drift Audit (Chronicler) et capitaliser dans les Skills"
              >
                🔍 Drift Audit
              </button>
            </div>
          </div>

          {activeEntry.cycles.length === 0 ? (
            <div className="muted" style={{ fontSize: 12 }}>Cette Feature n'a pas encore de Cycles.</div>
          ) : (
            <div data-tuto="pulse-dual-track" style={{ border: "1px solid var(--line)", borderRadius: 8, padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
              {/* Piste Haute : Agent Compute (Indigo) */}
              <div>
                <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>PISTE HAUTE — AGENT COMPUTE (PROPAGATION DYNAMIQUE)</div>
                <div style={{ display: "flex", gap: 6, alignItems: "stretch", overflowX: "auto" }}>
                  {activeEntry.cycles.map((c, idx) => {
                    const cSpan = activeEntry.span.cycles[idx];
                    const widthPct = Math.max(18, Math.round((Math.max(10, cSpan.agentMinutes) / totalCycleAgent) * 100));
                    const cPulses = activeEntry.pulses.filter((p) => p.parent === c.id);
                    const skillSlugs = Array.from(new Set(cPulses.flatMap((p) => p.skillIds ?? [])));
                    return (
                      <div
                        key={c.id}
                        style={{
                          flex: `${widthPct} 1 180px`,
                          borderRadius: 6,
                          padding: 10,
                          border: cSpan.circuitBreakerTripped
                            ? "1px solid #ef4444"
                            : cSpan.driftWarning
                              ? "1px solid #f59e0b"
                              : "1px solid rgba(99,102,241,0.5)",
                          background: "rgba(99,102,241,0.12)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 4,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => onEditTicket(c)}
                            title="Cliquer pour ouvrir et configurer ce Cycle (budget retries, statut de Gate, temps de revue)."
                            style={{ padding: 0, fontWeight: 700, fontSize: 13, textAlign: "left" }}
                          >
                            {c.id} · {c.title}
                          </button>
                          <span
                            className="muted"
                            style={{ fontSize: 11, cursor: "help" }}
                            title="Statut de la Gate du Cycle : PENDING → SHAPING → IN_FLOW → GATE_READY → APPROVED (ou PATCH_REQUIRED)."
                          >
                            {c.gateStatus ?? "PENDING"}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, display: "flex", justifyContent: "space-between", gap: 6 }}>
                          <span title="Nombre de pulses dans ce Cycle et durée Agent Compute estimée.">{cPulses.length} pulse(s) · {cSpan.agentMinutes}m</span>
                          <span
                            style={{ color: cSpan.circuitBreakerTripped ? "#ef4444" : undefined, cursor: "help" }}
                            title="Circuit Breaker (CB) : retries consommés / budget max toléré. Si dépassé, l'exécution auto s'arrête."
                          >
                            CB {cSpan.retriesUsed}/{cSpan.retryBudget}
                          </span>
                        </div>
                        {skillSlugs.length > 0 && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 2 }}>
                            {skillSlugs.map((sl) => (
                              <span key={sl} style={{ fontSize: 10, padding: "1px 5px", borderRadius: 4, background: "rgba(255,255,255,0.08)" }}>
                                {sl}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Piste Basse : Human Attention & Gates (Ambre) */}
              <div>
                <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>PISTE BASSE — HUMAN ATTENTION & CYCLE GATES</div>
                <div style={{ display: "flex", gap: 6, alignItems: "stretch", overflowX: "auto" }}>
                  {activeEntry.cycles.map((c, idx) => {
                    const cSpan = activeEntry.span.cycles[idx];
                    const nextCycle = activeEntry.cycles[idx + 1];
                    const cPulses = activeEntry.pulses.filter((p) => p.parent === c.id);
                    const widthPct = Math.max(18, Math.round((Math.max(10, cSpan.agentMinutes) / totalCycleAgent) * 100));
                    const copilotCount = cPulses.filter((p) => (p.executionMode ?? "AUTOPILOT") === "COPILOT").length;
                    return (
                      <div
                        key={`gate-${c.id}`}
                        style={{
                          flex: `${widthPct} 1 180px`,
                          borderRadius: 6,
                          padding: 8,
                          border: "1px solid rgba(245,158,11,0.45)",
                          background: "rgba(245,158,11,0.10)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <div style={{ fontSize: 11 }} title="Temps de revue humaine estimé à la Gate de fin de Cycle (+10 min par Pulse Co-pilot).">
                          <div><b>Gate {c.id}</b> · {cSpan.humanMinutes}m</div>
                          {copilotCount > 0 && <div className="muted">{copilotCount} Co-pilot</div>}
                        </div>
                        <button
                          type="button"
                          className="btn"
                          style={{ fontSize: 11, padding: "3px 8px" }}
                          title="Ouvrir la Gate Review pour inspecter les preuves et décider : GO, PATCH ou RECALIBRATE."
                          onClick={() =>
                            setGateTarget({
                              feature: activeEntry.feature,
                              cycle: c,
                              nextCycle,
                              span: cSpan,
                              pulses: cPulses,
                            })
                          }
                        >
                          🚦 Gate Review
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {gateTarget && (
        <GateReviewModal
          feature={gateTarget.feature}
          cycle={gateTarget.cycle}
          nextCycle={gateTarget.nextCycle}
          span={gateTarget.span}
          pulses={gateTarget.pulses}
          onClose={() => setGateTarget(null)}
        />
      )}
      {showDriftAudit && activeEntry && (
        <DriftAuditModal
          feature={activeEntry.feature}
          cycles={activeEntry.cycles}
          pulses={activeEntry.pulses}
          onClose={() => setShowDriftAudit(false)}
        />
      )}
    </div>
  );
}
