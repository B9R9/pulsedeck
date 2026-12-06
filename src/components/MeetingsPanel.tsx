import { useMemo, useState } from "react";
import {
  analyzeMeetingWithAi,
  MEETING_META,
  prepareMeetingBrief,
  type MeetingActionItem,
} from "../lib/pulseMeetings";
import { useStore } from "../lib/store";
import type { PulseRitual, PulseRitualStatus, PulseRitualType, Ticket } from "../lib/types";

const RITUAL_TYPES: PulseRitualType[] = [
  "PHASE_CALIBRATION",
  "PULSE_SHAPING",
  "PULSE_DIGEST",
  "GATE_REVIEW",
  "DRIFT_AUDIT",
];

export function MeetingsPanel({ activeFeature }: { activeFeature: Ticket | null }) {
  const { project, tickets, skills, rituals, settings, saveRitual, setInfo, setError } = useStore();

  const features = useMemo(
    () => tickets.filter((t) => t.type === "feature").sort((a, b) => a.order - b.order),
    [tickets],
  );
  const [meetingType, setMeetingType] = useState<PulseRitualType>("PULSE_DIGEST");
  const [featureId, setFeatureId] = useState<string>(activeFeature?.id ?? features[0]?.id ?? "");
  const feature = features.find((f) => f.id === featureId) ?? activeFeature ?? features[0] ?? null;

  const cycles = useMemo(
    () => (feature ? tickets.filter((t) => t.type === "cycle" && t.parent === feature.id).sort((a, b) => a.order - b.order) : []),
    [tickets, feature],
  );
  const [cycleId, setCycleId] = useState<string>(cycles[0]?.id ?? "");
  const cycle = cycles.find((c) => c.id === cycleId) ?? cycles[0] ?? null;

  const initialBrief = useMemo(
    () =>
      project
        ? prepareMeetingBrief({ type: meetingType, project, feature, cycle, tickets, skills })
        : null,
    [project, meetingType, feature, cycle, tickets, skills],
  );

  const [docText, setDocText] = useState<string>(() => initialBrief?.markdownDoc ?? "");
  const [summary, setSummary] = useState<string>(() => initialBrief?.summary ?? "");
  const [analysis, setAnalysis] = useState<string[]>(() => initialBrief?.analysis ?? []);
  const [actions, setActions] = useState<MeetingActionItem[]>(() => initialBrief?.actions ?? []);
  const [newAction, setNewAction] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const regenerate = (
    nextType: PulseRitualType = meetingType,
    nextFeature: Ticket | null = feature,
    nextCycle: Ticket | null = cycle,
  ) => {
    if (!project) return;
    const b = prepareMeetingBrief({
      type: nextType,
      project,
      feature: nextFeature,
      cycle: nextCycle,
      tickets,
      skills,
    });
    setDocText(b.markdownDoc);
    setSummary(b.summary);
    setAnalysis(b.analysis);
    setActions(b.actions);
  };

  const runAiAnalysis = async () => {
    if (!project) return;
    setAiBusy(true);
    try {
      const res = await analyzeMeetingWithAi(meetingType, docText, project, settings);
      if (res.summary) setSummary(res.summary);
      if (res.analysis.length) setAnalysis(res.analysis);
      if (res.actions.length) {
        setActions(
          res.actions.map((label, idx) => ({
            id: `ai-act-${idx}`,
            label,
            priority: idx === 0 ? "high" : "medium",
            done: false,
          })),
        );
      }
      setInfo("Analyse Chronicler (IA) générée pour le meeting.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  };

  const saveMeeting = async (status: PulseRitualStatus) => {
    if (!project) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const ritual: PulseRitual = {
        id: `meeting-${Date.now().toString(36)}`,
        project: project.slug,
        featureId: feature?.id ?? project.slug,
        cycleId: cycle?.id,
        type: meetingType,
        status,
        payload: {
          summary,
          markdownDoc: docText,
          analysis,
          actions,
        },
        validatedAt: status === "VALIDATED" ? now : undefined,
        createdAt: now,
      };
      await saveRitual(ritual);
      setInfo(`Meeting ${MEETING_META[meetingType].label} enregistré (${status}).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const loadSavedRitual = (r: PulseRitual) => {
    setMeetingType(r.type);
    if (r.featureId) setFeatureId(r.featureId);
    if (r.cycleId) setCycleId(r.cycleId);
    const p = r.payload as Record<string, unknown>;
    if (typeof p.markdownDoc === "string") setDocText(p.markdownDoc);
    if (typeof p.summary === "string") setSummary(p.summary);
    if (Array.isArray(p.analysis)) setAnalysis(p.analysis.map(String));
    if (Array.isArray(p.actions)) setActions(p.actions as MeetingActionItem[]);
  };

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(docText);
      setInfo("Documentation du meeting copiée dans le presse-papier.");
    } catch {
      setError("Impossible de copier dans le presse-papier.");
    }
  };

  const meta = MEETING_META[meetingType];

  return (
    <div style={{ border: "1px solid var(--line)", borderRadius: 8, padding: 12, display: "grid", gridTemplateColumns: "260px 1fr", gap: 14 }}>
      {/* Colonne gauche : Suivi & Historique des Meetings */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, borderRight: "1px solid var(--line)", paddingRight: 12 }}>
        <strong style={{ fontSize: 13 }}>📅 Suivi des Meetings ({rituals.length})</strong>
        <div className="muted" style={{ fontSize: 11 }}>{meta.participants}</div>
        {!rituals.length ? (
          <div className="muted" style={{ fontSize: 12 }}>Aucun meeting enregistré.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 380, overflowY: "auto" }}>
            {rituals.map((r) => {
              const p = r.payload as Record<string, unknown>;
              const rSummary =
                typeof p.summary === "string"
                  ? p.summary
                  : r.decision
                    ? `Décision : ${r.decision}`
                    : r.cycleId
                      ? `Cycle ${r.cycleId}`
                      : r.featureId;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => loadSavedRitual(r)}
                  style={{
                    textAlign: "left",
                    padding: "6px 8px",
                    borderRadius: 6,
                    border: "1px solid var(--line)",
                    background: "rgba(255,255,255,0.03)",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 600 }}>
                    <span>{MEETING_META[r.type]?.label ?? r.type}</span>
                    <span>{r.status}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{rSummary}</div>
                  <div className="muted" style={{ fontSize: 10 }}>{r.createdAt.slice(0, 16).replace("T", " ")}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Colonne droite : Préparation, Analyse, Résumé & Actions */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <select
              value={meetingType}
              onChange={(e) => {
                const nt = e.target.value as PulseRitualType;
                setMeetingType(nt);
                regenerate(nt, feature, cycle);
              }}
            >
              {RITUAL_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {MEETING_META[rt].label}
                </option>
              ))}
            </select>
            {features.length > 0 && (
              <select
                value={feature?.id ?? ""}
                onChange={(e) => {
                  const nf = features.find((f) => f.id === e.target.value) ?? null;
                  setFeatureId(e.target.value);
                  const nc = nf ? tickets.find((t) => t.type === "cycle" && t.parent === nf.id) ?? null : null;
                  setCycleId(nc?.id ?? "");
                  regenerate(meetingType, nf, nc);
                }}
              >
                {features.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.id} — {f.title}
                  </option>
                ))}
              </select>
            )}
            {cycles.length > 0 && (meetingType === "PULSE_SHAPING" || meetingType === "GATE_REVIEW") && (
              <select
                value={cycle?.id ?? ""}
                onChange={(e) => {
                  const nc = cycles.find((c) => c.id === e.target.value) ?? null;
                  setCycleId(e.target.value);
                  regenerate(meetingType, feature, nc);
                }}
              >
                {cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id} — {c.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn" onClick={() => regenerate()} title="Régénérer depuis l'état actuel du projet">
              ↻ Préparer la doc
            </button>
            <button type="button" className="btn btn-primary" onClick={runAiAnalysis} disabled={aiBusy}>
              {aiBusy ? "Analyse…" : "✨ Analyser (IA)"}
            </button>
          </div>
        </div>

        <label className="field">
          <span>Résumé du meeting</span>
          <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Synthèse en 1–2 phrases…" />
        </label>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <label className="field">
            <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Documentation préparée (Markdown)</span>
              <button type="button" className="ghost" onClick={copyMarkdown} style={{ fontSize: 11, padding: 0 }}>
                Copier
              </button>
            </span>
            <textarea rows={9} value={docText} onChange={(e) => setDocText(e.target.value)} />
          </label>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div>
              <strong style={{ fontSize: 12 }}>Analyse proposée</strong>
              <ul style={{ margin: "4px 0 0 16px", padding: 0, fontSize: 12 }}>
                {analysis.map((pt, i) => (
                  <li key={i}>{pt}</li>
                ))}
              </ul>
            </div>

            <div>
              <strong style={{ fontSize: 12 }}>Actions à mener</strong>
              <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
                {actions.map((act) => (
                  <label key={act.id} style={{ display: "flex", alignItems: "flex-start", gap: 6, fontSize: 12 }}>
                    <input
                      type="checkbox"
                      checked={act.done}
                      onChange={(e) =>
                        setActions((prev) => prev.map((x) => (x.id === act.id ? { ...x, done: e.target.checked } : x)))
                      }
                    />
                    <span style={{ textDecoration: act.done ? "line-through" : undefined }}>
                      [{act.priority.toUpperCase()}] {act.label}
                    </span>
                  </label>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                <input
                  value={newAction}
                  placeholder="Ajouter une action…"
                  onChange={(e) => setNewAction(e.target.value)}
                  style={{ flex: 1, fontSize: 12 }}
                />
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: 11, padding: "3px 8px" }}
                  onClick={() => {
                    if (!newAction.trim()) return;
                    setActions((prev) => [
                      ...prev,
                      { id: `act-${Date.now().toString(36)}`, label: newAction.trim(), priority: "medium", done: false },
                    ]);
                    setNewAction("");
                  }}
                >
                  +
                </button>
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn" onClick={() => saveMeeting("DRAFT_GENERATED")} disabled={saving}>
            Enregistrer brouillon
          </button>
          <button type="button" className="btn btn-primary" onClick={() => saveMeeting("VALIDATED")} disabled={saving}>
            {saving ? "Enregistrement…" : "Valider & Archiver le meeting"}
          </button>
        </div>
      </div>
    </div>
  );
}
