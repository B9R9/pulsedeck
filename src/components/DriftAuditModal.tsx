import { useMemo, useState } from "react";
import { Modal } from "./Modals";
import { computeDriftAuditReport } from "../lib/pulseEngine";
import { useStore } from "../lib/store";
import type { FrictionScore, ProjectSkill, PulseRitual, Ticket } from "../lib/types";
import { saveTicket } from "../lib/vault";

export function DriftAuditModal({
  feature,
  cycles,
  pulses,
  onClose,
}: {
  feature: Ticket;
  cycles: Ticket[];
  pulses: Ticket[];
  onClose: () => void;
}) {
  const { project, skills, saveSkill, saveRitual, reloadTickets, setInfo, setError } = useStore();
  const report = useMemo(
    () => computeDriftAuditReport({ feature, cycles, pulses, skills }),
    [feature, cycles, pulses, skills],
  );

  const defaultSkillId = report.skillFindings[0]?.skillId ?? skills[0]?.id ?? "";
  const [targetSkillId, setTargetSkillId] = useState<string>(defaultSkillId);
  const [lesson, setLesson] = useState<string>(() => {
    if (!report.topRetryPulses.length) return "";
    const top = report.topRetryPulses[0];
    return `## Retour Drift Audit (${feature.id})\n- Attention sur \`${top.pulseId}\` (${top.title}) : ${top.retryCount} retry(s).`;
  });
  const [promoteVerified, setPromoteVerified] = useState(true);
  const [nextFriction, setNextFriction] = useState<FrictionScore>(feature.frictionScore ?? 2);
  const [busy, setBusy] = useState(false);

  const selectedSkill = skills.find((s) => s.id === targetSkillId) ?? null;

  const capitalize = async () => {
    if (!project) return;
    setBusy(true);
    try {
      const now = new Date().toISOString();
      const today = now.slice(0, 10);

      if (selectedSkill && lesson.trim()) {
        const finding = report.skillFindings.find((f) => f.skillId === selectedSkill.id);
        const newUsage = selectedSkill.usageCount + (finding?.usageCount ?? 1);
        const newRetryRate = finding
          ? Math.round(((selectedSkill.avgRetryRate * selectedSkill.usageCount + finding.totalRetries) / Math.max(1, newUsage)) * 100) / 100
          : selectedSkill.avgRetryRate;
        const updatedSkill: ProjectSkill = {
          ...selectedSkill,
          instructionsMd: selectedSkill.instructionsMd.trim()
            ? `${selectedSkill.instructionsMd.trim()}\n\n${lesson.trim()}`
            : lesson.trim(),
          maturity: promoteVerified ? "VERIFIED" : selectedSkill.maturity,
          usageCount: newUsage,
          avgRetryRate: newRetryRate,
          updatedAt: today,
        };
        await saveSkill(updatedSkill);
      }

      if (nextFriction !== (feature.frictionScore ?? 2)) {
        await saveTicket({ ...feature, frictionScore: nextFriction });
        await reloadTickets();
      }

      const ritual: PulseRitual = {
        id: `audit-${Date.now().toString(36)}`,
        project: project.slug,
        featureId: feature.id,
        type: "DRIFT_AUDIT",
        status: "VALIDATED",
        payload: {
          totalRetries: report.totalRetries,
          totalDriftMinutes: report.totalDriftMinutes,
          circuitBreakerTripped: report.circuitBreakerTripped,
          capitalizedSkillSlug: selectedSkill?.slug ?? null,
          promotedVerified: Boolean(selectedSkill && promoteVerified),
          updatedFriction: nextFriction,
        },
        validatedAt: now,
        createdAt: now,
      };
      await saveRitual(ritual);
      setInfo(
        selectedSkill
          ? `Drift Audit capitalisé dans le skill « ${selectedSkill.slug} ».`
          : "Drift Audit enregistré.",
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Drift Audit (Chronicler) — ${feature.id} : ${feature.title}`} onClose={onClose} wide>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          <div className="card" style={{ padding: 10 }}>
            <div className="muted" style={{ fontSize: 11 }}>Retries cumulés</div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{report.totalRetries}</div>
          </div>
          <div className="card" style={{ padding: 10 }}>
            <div className="muted" style={{ fontSize: 11 }}>Dérive totale (Span)</div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>
              {report.totalDriftMinutes >= 0 ? `+${report.totalDriftMinutes}m` : `${report.totalDriftMinutes}m`}
            </div>
          </div>
          <div className="card" style={{ padding: 10 }}>
            <div className="muted" style={{ fontSize: 11 }}>Circuit Breaker</div>
            <div style={{ fontWeight: 700, fontSize: 16, color: report.circuitBreakerTripped ? "#ef4444" : undefined }}>
              {report.circuitBreakerTripped ? "Déclenché" : "Nominal"}
            </div>
          </div>
        </div>

        <div>
          <strong style={{ fontSize: 13 }}>Pulses ayant consommé le plus de retries</strong>
          {!report.topRetryPulses.length ? (
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Aucun retry enregistré sur cette Feature.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6, fontSize: 12 }}>
              {report.topRetryPulses.map((p) => (
                <div key={p.pulseId} style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>
                    <b>{p.pulseId}</b> ({p.cycleId}) — {p.title}
                  </span>
                  <span>
                    <b>{p.retryCount}</b> retry(s) {p.skillIds.length ? `· [${p.skillIds.join(", ")}]` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 220px", gap: 10 }}>
          <label className="field">
            <span>Skill cible à enrichir</span>
            <select value={targetSkillId} onChange={(e) => setTargetSkillId(e.target.value)}>
              <option value="">(Aucun — archiver seulement l'audit)</option>
              {skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.slug} ({s.maturity})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Affiner la Friction Feature</span>
            <select value={nextFriction} onChange={(e) => setNextFriction(Number(e.target.value) as FrictionScore)}>
              <option value={1}>F1 (×1.0)</option>
              <option value={2}>F2 (×1.2)</option>
              <option value={3}>F3 (×1.5)</option>
              <option value={4}>F4 (×1.9)</option>
              <option value={5}>F5 (×2.5)</option>
            </select>
          </label>
        </div>

        {selectedSkill && (
          <>
            <label className="field">
              <span>Règle / apprentissage ajouté à <code>instructionsMd</code></span>
              <textarea
                rows={4}
                value={lesson}
                placeholder="Ex: Toujours exécuter `npm run build` avant de valider le contrat…"
                onChange={(e) => setLesson(e.target.value)}
              />
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={promoteVerified}
                onChange={(e) => setPromoteVerified(e.target.checked)}
              />
              Promouvoir la maturité du Skill vers <code>VERIFIED</code> (bonus ×0.9 sur les prochains Cycles)
            </label>
          </>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>
            Fermer
          </button>
          <button type="button" className="btn btn-primary" onClick={capitalize} disabled={busy}>
            {busy ? "Capitalisation…" : "Capitaliser dans les Skills"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
