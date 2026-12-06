import { useState } from "react";
import { Modal } from "./Modals";
import type { CycleSpan } from "../lib/pulseEngine";
import { useStore } from "../lib/store";
import type { FrictionScore, GateDecision, PulseRitual, Ticket } from "../lib/types";
import { newTicket, saveTicket } from "../lib/vault";

export function GateReviewModal({
  feature,
  cycle,
  nextCycle,
  span,
  pulses,
  onClose,
}: {
  feature: Ticket;
  cycle: Ticket;
  nextCycle?: Ticket;
  span: CycleSpan;
  pulses: Ticket[];
  onClose: () => void;
}) {
  const { project, tickets, reloadTickets, saveRitual, setInfo, setError } = useStore();
  const [decision, setDecision] = useState<GateDecision>(span.circuitBreakerTripped ? "RECALIBRATE" : "GO");
  const [patchTitle, setPatchTitle] = useState("");
  const [patchObjective, setPatchObjective] = useState("");
  const [newFriction, setNewFriction] = useState<FrictionScore>(feature.frictionScore ?? 2);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const doneCount = pulses.filter((p) => p.status === "done").length;

  const submit = async () => {
    if (!project) return;
    if (decision === "PATCH" && !patchTitle.trim()) {
      setError("Indiquez le titre du Pulse correctif (PATCH).");
      return;
    }
    setBusy(true);
    try {
      const now = new Date().toISOString();
      if (decision === "GO") {
        await saveTicket({ ...cycle, gateStatus: "APPROVED", status: "done" });
        if (nextCycle && (nextCycle.gateStatus === undefined || nextCycle.gateStatus === "PENDING")) {
          await saveTicket({ ...nextCycle, gateStatus: "IN_FLOW" });
        }
      } else if (decision === "PATCH") {
        await saveTicket({ ...cycle, gateStatus: "PATCH_REQUIRED", circuitBreakerTripped: false });
        const patchPulse = newTicket(project, tickets, "pulse", {
          title: patchTitle.trim(),
          body: patchObjective.trim() || `Correctif issu de la Gate Review de ${cycle.id}.`,
          parent: cycle.id,
        });
        patchPulse.weight = "LIGHT";
        patchPulse.executionMode = "AUTOPILOT";
        await saveTicket(patchPulse);
      } else {
        await saveTicket({ ...feature, frictionScore: newFriction });
        await saveTicket({ ...cycle, gateStatus: "SHAPING", circuitBreakerTripped: false });
      }

      const ritual: PulseRitual = {
        id: `ritual-${Date.now().toString(36)}`,
        project: project.slug,
        featureId: feature.id,
        cycleId: cycle.id,
        type: "GATE_REVIEW",
        status: "VALIDATED",
        decision,
        payload: {
          pulsesDone: doneCount,
          pulsesTotal: pulses.length,
          retriesUsed: span.retriesUsed,
          retryBudget: span.retryBudget,
          agentMinutes: span.agentMinutes,
          agentInitialMinutes: span.agentInitialMinutes,
          humanMinutes: span.humanMinutes,
          driftMinutes: span.driftMinutes,
          note: note.trim(),
        },
        validatedAt: now,
        createdAt: now,
      };
      await saveRitual(ritual);
      await reloadTickets();
      setInfo(`Gate Review ${cycle.id} validée : ${decision}.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Gate Review — ${cycle.id} : ${cycle.title}`} onClose={onClose} wide>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="muted" style={{ fontSize: 12 }}>
          Feature : <b>{feature.id}</b> — {feature.title} · Friction actuelle : <b>F{feature.frictionScore ?? 2}</b>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
          <div className="card" style={{ padding: 10 }}>
            <div className="muted" style={{ fontSize: 11 }}>Pulses validés</div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{doneCount} / {pulses.length}</div>
          </div>
          <div className="card" style={{ padding: 10 }}>
            <div className="muted" style={{ fontSize: 11 }}>Retries / Budget</div>
            <div style={{ fontWeight: 700, fontSize: 16, color: span.circuitBreakerTripped ? "var(--danger, #ef4444)" : undefined }}>
              {span.retriesUsed} / {span.retryBudget}
            </div>
          </div>
          <div className="card" style={{ padding: 10 }}>
            <div className="muted" style={{ fontSize: 11 }}>Agent Compute</div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>
              {span.agentMinutes}m <span className="muted" style={{ fontSize: 11 }}>(init {span.agentInitialMinutes}m)</span>
            </div>
          </div>
          <div className="card" style={{ padding: 10 }}>
            <div className="muted" style={{ fontSize: 11 }}>Attention Humaine</div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{span.humanMinutes}m</div>
          </div>
        </div>

        {span.driftWarning && (
          <div style={{ padding: "8px 10px", borderRadius: 6, background: "rgba(245, 158, 11, 0.14)", fontSize: 12 }}>
            ⚠ Dérive détectée : +{span.driftMinutes}m ({Math.round(span.driftRatio * 100)}%).
            {span.circuitBreakerTripped && " Circuit Breaker déclenché."}
          </div>
        )}

        <div style={{ display: "flex", gap: 8 }}>
          {(["GO", "PATCH", "RECALIBRATE"] as GateDecision[]).map((d) => (
            <button
              key={d}
              type="button"
              className={`btn ${decision === d ? "btn-primary" : ""}`}
              onClick={() => setDecision(d)}
              title={
                d === "GO"
                  ? "Valide le Cycle et débloque automatiquement le Cycle suivant."
                  : d === "PATCH"
                    ? "Crée un micro-pulse correctif ciblé avant de refermer la Gate."
                    : "Réajuste la Friction (1–5) de la Feature et renvoie le Cycle en Shaping."
              }
            >
              {d === "GO" ? "🟢 GO" : d === "PATCH" ? "🟡 PATCH" : "🔴 RECALIBRATE"}
            </button>
          ))}
        </div>

        {decision === "GO" && (
          <div className="muted" style={{ fontSize: 12 }}>
            Valide le cycle <b>{cycle.id}</b> (<code>APPROVED</code>)
            {nextCycle ? ` et ouvre automatiquement ${nextCycle.id} (${nextCycle.title}).` : "."}
          </div>
        )}

        {decision === "PATCH" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label className="field">
              <span>Titre du Pulse correctif (1 pulse ciblé)</span>
              <input
                value={patchTitle}
                placeholder="ex: Corriger la validation Zod sur /api/cycles"
                onChange={(e) => setPatchTitle(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Objectif / Détails</span>
              <textarea
                rows={2}
                value={patchObjective}
                placeholder="Préciser le défaut localisé à corriger…"
                onChange={(e) => setPatchObjective(e.target.value)}
              />
            </label>
          </div>
        )}

        {decision === "RECALIBRATE" && (
          <label className="field">
            <span>Nouvel Indice de Friction de la Feature</span>
            <select value={newFriction} onChange={(e) => setNewFriction(Number(e.target.value) as FrictionScore)}>
              <option value={1}>F1 — Déterministe (×1.0)</option>
              <option value={2}>F2 — Structurée (×1.2)</option>
              <option value={3}>F3 — Exploratoire (×1.5)</option>
              <option value={4}>F4 — Complexe (×1.9)</option>
              <option value={5}>F5 — R&D / Inconnue (×2.5)</option>
            </select>
          </label>
        )}

        <label className="field">
          <span>Note de Gate (optionnel)</span>
          <input value={note} placeholder="Preuves vérifiées, remarques…" onChange={(e) => setNote(e.target.value)} />
        </label>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? "Validation…" : `Valider (${decision})`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
