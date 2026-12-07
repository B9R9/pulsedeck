import { useEffect, useMemo, useState } from "react";
import { clearAiEvents, loadAiEvents, type AiCallEvent } from "../lib/aiTelemetry";
import {
  computeWeightAndFrictionStats,
  computeWorkflowAndEngineStats,
  FRICTION_MULTIPLIER,
  PULSE_WEIGHT_MINUTES,
  suggestWeightCalibration,
} from "../lib/pulseEngine";
import { useStore } from "../lib/store";
import type { FrictionScore, PulseCalibration, PulseWeight } from "../lib/types";
import { workflowState } from "../lib/workflow";
import { useSessions } from "./Sessions";

export function PulseAnalyticsPanel() {
  const { project, tickets, settings, setSettings, setInfo } = useStore();
  const sessions = useSessions();
  const [aiEvents, setAiEvents] = useState<AiCallEvent[]>([]);

  useEffect(() => {
    if (!project) return;
    let alive = true;
    loadAiEvents(project).then((evs) => {
      if (alive) setAiEvents(evs);
    });
    return () => {
      alive = false;
    };
  }, [project, tickets.length]);

  const cal = settings.pulseCalibration;

  const { weights, frictions } = useMemo(
    () => computeWeightAndFrictionStats(tickets, cal),
    [tickets, cal],
  );

  const { workflows, engines } = useMemo(
    () =>
      computeWorkflowAndEngineStats(tickets, sessions, aiEvents, (session, wf) => {
        const st = workflowState(session, wf);
        if (!st) return [];
        return [...st.steps.flat(), ...st.extras].map((n) => ({ step: n.name, status: n.status }));
      }),
    [tickets, sessions, aiEvents],
  );

  const recentErrors = useMemo(() => aiEvents.filter((e) => !e.ok).slice(0, 15), [aiEvents]);

  const updateWeight = (w: PulseWeight, val: number) => {
    const clean = Math.max(1, Math.min(240, Math.round(val)));
    const next: PulseCalibration = {
      ...cal,
      weights: { ...cal?.weights, [w]: clean },
    };
    setSettings({ ...settings, pulseCalibration: next });
  };

  const updateFriction = (f: FrictionScore, val: number) => {
    const clean = Math.max(0.5, Math.min(5, Math.round(val * 10) / 10));
    const next: PulseCalibration = {
      ...cal,
      frictions: { ...cal?.frictions, [f]: clean },
    };
    setSettings({ ...settings, pulseCalibration: next });
  };

  const recalibrateFromActual = () => {
    const suggested = suggestWeightCalibration(tickets, cal);
    setSettings({
      ...settings,
      pulseCalibration: { ...cal, weights: suggested },
    });
    setInfo("Poids recalibrés d'après les durées réelles enregistrées.");
  };

  const resetCalibration = () => {
    setSettings({ ...settings, pulseCalibration: undefined });
    setInfo("Calibration réinitialisée aux valeurs par défaut.");
  };

  const handleClearEvents = async () => {
    if (!project) return;
    await clearAiEvents(project);
    setAiEvents([]);
    setInfo("Journal des appels IA vidé.");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 1. Plantages & Moteurs IA */}
      <div className="tv-sec" style={{ padding: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
          <b style={{ fontSize: 13 }}>🤖 Appels & Plantages IA par Moteur ({aiEvents.length} événements)</b>
          {aiEvents.length > 0 && (
            <button type="button" className="btn" onClick={handleClearEvents} style={{ fontSize: 11, padding: "3px 8px" }}>
              Vider le journal
            </button>
          )}
        </div>
        {engines.length === 0 ? (
          <div style={{ fontSize: 12, opacity: 0.7 }}>
            Aucun appel IA enregistré pour ce projet pour l'instant (découpes, suggestions, agents d'analyse).
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, marginBottom: recentErrors.length ? 10 : 0 }}>
            {engines.map((e) => {
              const rate = e.totalCalls ? Math.round((e.successCount / e.totalCalls) * 100) : 100;
              const errList = Object.entries(e.errorsByType)
                .map(([k, v]) => `${k}: ${v}`)
                .join(", ");
              return (
                <div key={e.engine} style={{ padding: 8, border: "1px solid rgba(255,255,255,0.1)", borderRadius: 6, fontSize: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600 }}>
                    <span>{e.engine.toUpperCase()}</span>
                    <span style={{ color: e.errorCount > 0 ? "#f87171" : "#34d399" }}>{rate}% OK</span>
                  </div>
                  <div style={{ opacity: 0.8, marginTop: 4, fontSize: 11 }}>
                    {e.totalCalls} appels · {e.errorCount} échec(s) · moy. {e.avgDurationMs ? `${(e.avgDurationMs / 1000).toFixed(1)}s` : "—"}
                  </div>
                  {errList && <div style={{ color: "#fca5a5", fontSize: 11, marginTop: 2 }}>{errList}</div>}
                </div>
              );
            })}
          </div>
        )}
        {recentErrors.length > 0 && (
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.85 }}>Derniers plantages :</div>
            {recentErrors.map((ev) => (
              <div
                key={ev.id}
                style={{
                  fontSize: 11,
                  padding: "5px 8px",
                  borderRadius: 4,
                  background: "rgba(239,68,68,0.08)",
                  border: "1px solid rgba(239,68,68,0.28)",
                }}
              >
                <b>[{ev.engine}]</b> {ev.action}
                {ev.ticketId ? ` (${ev.ticketId})` : ""} · <code>{ev.errorType ?? "unknown"}</code> ·{" "}
                {(ev.durationMs / 1000).toFixed(1)}s ·{" "}
                <span style={{ opacity: 0.8 }}>{ev.errorMessage}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Workflows & Étapes en erreur */}
      <div className="tv-sec" style={{ padding: 12 }}>
        <b style={{ fontSize: 13, display: "block", marginBottom: 8 }}>⚙ Réalisation par Workflow & Étapes en échec</b>
        {workflows.length === 0 ? (
          <div style={{ fontSize: 12, opacity: 0.7 }}>Aucune donnée workflow disponible.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", opacity: 0.7, borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                  <th style={{ padding: "4px 6px" }}>Workflow</th>
                  <th style={{ padding: "4px 6px" }}>Tickets</th>
                  <th style={{ padding: "4px 6px" }}>Terminés</th>
                  <th style={{ padding: "4px 6px" }}>Échecs</th>
                  <th style={{ padding: "4px 6px" }}>Durée moy.</th>
                  <th style={{ padding: "4px 6px" }}>Retries moy.</th>
                  <th style={{ padding: "4px 6px" }}>Sessions (err)</th>
                  <th style={{ padding: "4px 6px" }}>Étapes en échec</th>
                </tr>
              </thead>
              <tbody>
                {workflows.map((w) => (
                  <tr key={w.workflow} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                    <td style={{ padding: "5px 6px", fontFamily: "var(--mono)" }}>{w.workflow}</td>
                    <td style={{ padding: "5px 6px" }}>{w.ticketCount}</td>
                    <td style={{ padding: "5px 6px", color: "#34d399" }}>{w.doneCount}</td>
                    <td style={{ padding: "5px 6px", color: w.failedCount > 0 ? "#f87171" : undefined }}>{w.failedCount}</td>
                    <td style={{ padding: "5px 6px" }}>{w.avgActualMin !== null ? `${w.avgActualMin}m` : "—"}</td>
                    <td style={{ padding: "5px 6px" }}>{w.avgRetries}</td>
                    <td style={{ padding: "5px 6px" }}>
                      {w.sessionCount} ({w.sessionErrorCount})
                    </td>
                    <td style={{ padding: "5px 6px", fontSize: 11, color: "#fca5a5" }}>
                      {w.failingSteps.length ? w.failingSteps.map((s) => `${s.step} (${s.count})`).join(", ") : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3. Temps réel vs estimé + Calibration des poids */}
      <div className="tv-sec" style={{ padding: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <b style={{ fontSize: 13 }}>⏱ Temps réel vs estimé & Calibration des Poids</b>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn btn-primary" onClick={recalibrateFromActual} style={{ fontSize: 11, padding: "3px 8px" }}>
              Recalibrer d'après le réel
            </button>
            <button type="button" className="btn" onClick={resetCalibration} style={{ fontSize: 11, padding: "3px 8px" }}>
              Réinitialiser
            </button>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
          {weights.map((w) => (
            <div key={w.weight} style={{ padding: 8, border: "1px solid rgba(255,255,255,0.1)", borderRadius: 6, fontSize: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <b>{w.weight}</b>
                <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11 }}>
                  Réf (min)
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={w.estimatedMin}
                    onChange={(e) => updateWeight(w.weight, Number(e.target.value) || PULSE_WEIGHT_MINUTES[w.weight])}
                    style={{ width: 58, padding: "2px 6px", fontSize: 11 }}
                  />
                </label>
              </div>
              <div style={{ fontSize: 11, opacity: 0.85, marginTop: 6 }}>
                Réel moy : <b>{w.avgActualMin !== null ? `${w.avgActualMin}m` : "—"}</b> ({w.timedCount} mesurées)
              </div>
              <div style={{ fontSize: 11, opacity: 0.75 }}>
                {w.doneCount}/{w.count} terminées · {w.avgRetries} retries/pulse · {w.failedCount} échec(s)
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 4. Corrélation Friction <-> Bugs & Retries + Multiplicateurs */}
      <div className="tv-sec" style={{ padding: 12 }}>
        <b style={{ fontSize: 13, display: "block", marginBottom: 8 }}>🔥 Impact de la Friction (F1–F5) sur Durées, Retries & Bugs</b>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ textAlign: "left", opacity: 0.7, borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                <th style={{ padding: "4px 6px" }}>Friction</th>
                <th style={{ padding: "4px 6px" }}>Multiplicateur</th>
                <th style={{ padding: "4px 6px" }}>Pulses/Fix</th>
                <th style={{ padding: "4px 6px" }}>Estimé moy.</th>
                <th style={{ padding: "4px 6px" }}>Réel moy.</th>
                <th style={{ padding: "4px 6px" }}>Retries</th>
                <th style={{ padding: "4px 6px" }}>Bugs (Fix)</th>
                <th style={{ padding: "4px 6px" }}>Circuit Breakers</th>
              </tr>
            </thead>
            <tbody>
              {frictions.map((f) => (
                <tr key={f.friction} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                  <td style={{ padding: "5px 6px", fontWeight: 600 }}>F{f.friction}</td>
                  <td style={{ padding: "5px 6px" }}>
                    <input
                      type="number"
                      step={0.1}
                      min={0.5}
                      max={5}
                      value={f.multiplier}
                      onChange={(e) => updateFriction(f.friction, Number(e.target.value) || FRICTION_MULTIPLIER[f.friction])}
                      style={{ width: 58, padding: "2px 6px", fontSize: 11 }}
                    />
                    ×
                  </td>
                  <td style={{ padding: "5px 6px" }}>{f.pulseCount}</td>
                  <td style={{ padding: "5px 6px" }}>{f.avgEstimatedMin !== null ? `${f.avgEstimatedMin}m` : "—"}</td>
                  <td style={{ padding: "5px 6px" }}>{f.avgActualMin !== null ? `${f.avgActualMin}m` : "—"}</td>
                  <td style={{ padding: "5px 6px" }}>{f.retriesTotal}</td>
                  <td style={{ padding: "5px 6px", color: f.bugsCount > 0 ? "#fbbf24" : undefined }}>{f.bugsCount}</td>
                  <td style={{ padding: "5px 6px", color: f.cbTrippedCount > 0 ? "#f87171" : undefined }}>{f.cbTrippedCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
