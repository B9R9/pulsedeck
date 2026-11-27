import type { WorkflowState, WNode } from "../lib/workflow";

const LABEL: Record<string, string> = {
  pending: "à venir",
  running: "en cours",
  done: "terminé",
  failed: "échec",
  skipped: "sauté",
  waiting: "attend ta validation",
};

/** Chaîne du workflow /wf-* : chaque étape s'allume quand son agent travaille. */
export function WorkflowTrack({
  wf,
  notes,
  awaiting,
  validated,
}: {
  wf: WorkflowState;
  notes: Map<string, string>;
  awaiting: boolean;
  validated: boolean;
}) {
  const chip = (n: WNode) => {
    let status = n.status;
    if (n.key === "hitl" && status === "waiting") status = validated ? "done" : awaiting ? "waiting" : "done";
    const note = notes.get(n.name);
    return (
      <div key={n.key} className={`wf-node kind-${n.kind} ${status} ${n.optional ? "optional" : ""}`} title={`${n.name} — ${LABEL[status]}${note ? `\n${note}` : ""}`}>
        <span className="wf-name">{n.name}</span>
        {n.attempts > 1 && <span className="wf-badge retry">↻{n.attempts - 1}</span>}
        {n.opus && <span className="wf-badge opus">OPUS</span>}
      </div>
    );
  };
  return (
    <div className="wf-track">
      <span className="wf-title">/{wf.workflow ?? "agents"}</span>
      {wf.steps.map((step, i) => (
        <div key={i} className="wf-step">
          {i > 0 && <span className="wf-link" />}
          <div className="wf-par">{step.map(chip)}</div>
        </div>
      ))}
      {wf.extras.length > 0 && (
        <div className="wf-step extras">
          <span className="wf-sep">+</span>
          <div className="wf-par">{wf.extras.map(chip)}</div>
        </div>
      )}
    </div>
  );
}
