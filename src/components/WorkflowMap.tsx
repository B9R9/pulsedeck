import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Ticket } from "../lib/types";
import { STATUS_LABELS } from "../lib/types";
import { computeCycleWaves, workflowBranches, type NodeStatus, type WorkflowState, type WNode } from "../lib/workflow";

const STATUS_LABEL: Record<NodeStatus, string> = {
  pending: "À venir",
  running: "En cours",
  done: "Terminé",
  failed: "Échec",
  skipped: "Sauté",
  waiting: "Validation",
};

interface RetryArc {
  key: string;
  fromY: number;
  toY: number;
  fromX: number;
  toX: number;
  lane: number;
  active: boolean;
  failed: boolean;
  label: string;
}

function StatusGlyph({ status }: { status: NodeStatus }) {
  switch (status) {
    case "running":
      return (
        <svg className="wf-glyph spin" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="18 10" />
          <circle cx="8" cy="8" r="2" fill="currentColor" />
        </svg>
      );
    case "done":
      return (
        <svg className="wf-glyph" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8.3 6.6 11.3 12.6 4.8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "failed":
      return (
        <svg className="wf-glyph" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case "waiting":
      return (
        <svg className="wf-glyph pulse" viewBox="0 0 16 16" aria-hidden="true">
          <polygon points="8,2 14,8 8,14 2,8" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="8" cy="8" r="1.8" fill="currentColor" />
        </svg>
      );
    default:
      return (
        <svg className="wf-glyph" viewBox="0 0 16 16" aria-hidden="true">
          <polygon points="8,2.5 13,5.3 13,10.7 8,13.5 3,10.7 3,5.3" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
  }
}

function Conduit({ state, extra = false }: { state: NodeStatus; extra?: boolean }) {
  return (
    <div className={`wf-conduit ${state} ${extra ? "extra" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 22 32" preserveAspectRatio="none">
        <line className="wf-conduit-track" x1="11" y1="0" x2="11" y2="24" />
        <line className="wf-conduit-flow" x1="11" y1="0" x2="11" y2="24" />
        <polygon className="wf-conduit-head" points="6.5,22 11,31 15.5,22" />
      </svg>
    </div>
  );
}

/** Carte complète du workflow /wf-* et de ses agents dans la zone centrale. */
export function WorkflowMap({
  wf,
  notes,
  awaiting,
  validated,
  current,
  tickets = [],
  maxParallel = 2,
  onOpenTicket,
}: {
  wf: WorkflowState | null;
  notes: Map<string, string>;
  awaiting: boolean;
  validated: boolean;
  current: Ticket | null;
  tickets?: Ticket[];
  maxParallel?: number;
  onOpenTicket?: (t: Ticket) => void;
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [retryArcs, setRetryArcs] = useState<RetryArc[]>([]);
  const [svgSize, setSvgSize] = useState({ w: 0, h: 0 });
  const flowRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const activeWf = wf;
  const activeNotes = notes;
  const branches = workflowBranches(activeWf?.workflow ?? null);

  const resolveStatus = (n: WNode): NodeStatus => {
    if (n.key === "hitl" && n.status === "waiting") {
      return validated ? "done" : awaiting ? "waiting" : "done";
    }
    return n.status;
  };

  const allNodes = activeWf ? [...activeWf.steps.flat(), ...activeWf.extras] : [];
  const doneCount = allNodes.filter((n) => resolveStatus(n) === "done").length;
  const runningCount = allNodes.filter((n) => resolveStatus(n) === "running").length;
  const pct = allNodes.length ? Math.round((doneCount / allNodes.length) * 100) : 0;

  const stepState = (step: WNode[]): NodeStatus => {
    const statuses = step.map(resolveStatus);
    if (statuses.includes("running")) return "running";
    if (statuses.includes("failed")) return "failed";
    if (statuses.includes("waiting")) return "waiting";
    if (statuses.every((s) => s === "done" || s === "skipped")) return "done";
    return "pending";
  };

  // Auto-centre verticalement la rangée active quand un agent actif apparaît.
  useEffect(() => {
    const el = flowRef.current?.querySelector<HTMLElement>(".wf-map-col.is-running, .wf-map-col.is-waiting");
    el?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
  }, [activeWf?.workflow, runningCount]);

  // Calcule les arcs SVG de retry sur le flanc gauche du graphe vertical.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeWf) {
      setRetryArcs([]);
      return;
    }

    const compute = () => {
      const cRect = canvas.getBoundingClientRect();
      const arcs: RetryArc[] = [];
      let lane = 0;

      for (const r of branches.retries) {
        const fromEl = canvas.querySelector<HTMLElement>(`[data-wf-key="${r.from}"]`);
        const toEl = canvas.querySelector<HTMLElement>(`[data-wf-key="${r.to}"]`);
        if (!fromEl || !toEl) continue;

        const fRect = fromEl.getBoundingClientRect();
        const tRect = toEl.getBoundingClientRect();
        const fromNode = allNodes.find((n) => n.key === r.from);
        const toNode = allNodes.find((n) => n.key === r.to);
        const fStatus = fromNode ? resolveStatus(fromNode) : "pending";
        const tStatus = toNode ? resolveStatus(toNode) : "pending";
        const active = (fromNode?.attempts ?? 0) > 1 || fStatus === "failed" || (tNodeHasRetry(toNode) && tStatus === "running");

        arcs.push({
          key: `${r.from}->${r.to}`,
          fromY: fRect.top - cRect.top + fRect.height / 2,
          toY: tRect.top - cRect.top + tRect.height / 2,
          fromX: fRect.left - cRect.left,
          toX: tRect.left - cRect.left,
          lane: lane++,
          active,
          failed: fStatus === "failed",
          label: `↺ ${r.to}`,
        });
      }

      setSvgSize({ w: canvas.scrollWidth, h: canvas.scrollHeight });
      setRetryArcs(arcs);
    };

    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [activeWf?.workflow, allNodes.map((n) => `${n.key}:${n.status}:${n.attempts}`).join("|")]);

  const selectedNode = selectedKey ? allNodes.find((n) => n.key === selectedKey) ?? null : null;
  const selectedStatus = selectedNode ? resolveStatus(selectedNode) : null;
  const selectedNote = selectedNode ? activeNotes.get(selectedNode.name) : undefined;

  const renderNode = (n: WNode, isExtra = false) => {
    const status = resolveStatus(n);
    const note = activeNotes.get(n.name);
    const selected = selectedKey === n.key;
    const retryOut = branches.retries.find((r) => r.from === n.key);
    return (
      <button
        type="button"
        key={n.key}
        data-wf-key={n.key}
        onClick={() => setSelectedKey((prev) => (prev === n.key ? null : n.key))}
        className={`wf-map-node kind-${n.kind} ${status} ${n.optional ? "optional" : ""} ${isExtra ? "extra" : ""} ${selected ? "selected" : ""}`}
        title={`${n.name} — ${STATUS_LABEL[status] ?? status}${note ? `\n${note}` : ""}`}
      >
        <span className="wf-node-scan" aria-hidden="true" />
        <div className="wf-map-node-head">
          <span className={`wf-map-dot ${status}`}>
            <StatusGlyph status={status} />
          </span>
          <span className="wf-map-name">{n.name}</span>
          {n.attempts > 1 && <span className="wf-badge retry">↻{n.attempts - 1}</span>}
          {n.opus && <span className="wf-badge opus">OPUS</span>}
          {n.optional && <span className="wf-map-opt">opt</span>}
          <span className={`wf-kind ${n.kind}`}>{n.kind === "script" ? "script" : n.kind === "human" ? "humain" : "agent"}</span>
        </div>
        <div className="wf-map-meta">
          <span className="wf-map-status">{STATUS_LABEL[status] ?? status}</span>
          {retryOut && (
            <span className={`wf-map-retry-tag ${n.attempts > 1 || status === "failed" ? "hot" : ""}`} title={`Si échec : retry vers ${retryOut.to}`}>
              ↺ {retryOut.to}
            </span>
          )}
          {isExtra && <span className="wf-map-tag-extra">spawn</span>}
        </div>
        {note && <div className="wf-map-note">{note}</div>}
      </button>
    );
  };

  const hasSteps = !!activeWf && activeWf.steps.length + activeWf.extras.length > 0;
  const activeCycle = useMemo(() => {
    if (!current) return null;
    if (current.type === "cycle") return current;
    if (current.parent) return tickets.find((t) => t.id === current.parent && t.type === "cycle") ?? null;
    return null;
  }, [current, tickets]);
  const cycleWaves = useMemo(() => {
    if (!activeCycle) return [];
    const kids = tickets.filter((t) => t.parent === activeCycle.id);
    return computeCycleWaves(activeCycle, kids, maxParallel);
  }, [activeCycle, tickets, maxParallel]);

  return (
    <div className={`wf-map ${runningCount > 0 ? "has-running" : ""}`}>
      <div className="wf-map-backdrop" aria-hidden="true" />

      <div className="wf-map-head">
        <span className="wf-map-badge">
          <span className="wf-badge-hex" aria-hidden="true">⬡</span>
          /{activeWf?.workflow ?? "workflow"}
        </span>

        {current && <span className="wf-map-ticket">{current.id} — {current.title}</span>}

        {hasSteps && (
          <div className="wf-map-telemetry">
            {runningCount > 0 && (
              <span className="wf-map-live">
                <i /> {runningCount} actif{runningCount > 1 ? "s" : ""}
              </span>
            )}
            <div className="wf-map-meter" title={`${doneCount} / ${allNodes.length} agents terminés (${pct}%)`}>
              <div className="wf-map-meter-bar">
                <div className="wf-map-meter-fill" style={{ width: `${pct}%` }} />
              </div>
              <span className="wf-map-progress">
                {doneCount}/{allNodes.length} · {pct}%
              </span>
            </div>
          </div>
        )}
      </div>

      {hasSteps ? (
        <div className="wf-map-flow" ref={flowRef}>
          {cycleWaves.length > 0 && (
            <div className="wf-waves-board" aria-label="Vagues parallèles du cycle">
              <div className="wf-waves-head">
                <span>⚡ VAGUES DU CYCLE {activeCycle?.id}</span>
                <span className="faint">
                  {cycleWaves.length} vague(s) · plafond {maxParallel} en parallèle
                </span>
              </div>
              <div className="wf-waves-pipeline">
                {cycleWaves.map((w, idx) => {
                  const isWaveRunning = w.pulses.some((p) => p.ticket.status === "running");
                  const isWaveDone = w.pulses.every((p) => p.ticket.status === "done");
                  const isWaveFail = w.pulses.some((p) => p.ticket.status === "failed");
                  const waveCls = isWaveRunning ? "running" : isWaveFail ? "failed" : isWaveDone ? "done" : "pending";
                  return (
                    <div key={w.index} className="wf-wave-stage">
                      {idx > 0 && (
                        <div className={`wf-wave-arrow ${waveCls}`} aria-hidden="true">
                          →
                        </div>
                      )}
                      <div className={`wf-wave-col ${waveCls} ${w.pulses.length > 1 ? "is-parallel" : ""}`}>
                        <div className="wf-wave-meta">
                          <b>Vague {w.index}</b>
                          <span className={`wf-wave-badge ${w.pulses.length > 1 ? "parallel" : "serial"}`}>
                            {w.pulses.length > 1 ? `∥ ×${w.pulses.length}` : "Série"}
                          </span>
                        </div>
                        <div className="wf-wave-reason" title={w.reason}>{w.reason}</div>
                        <div className="wf-wave-lanes">
                          {w.pulses.map((p) => (
                            <button
                              key={p.ticket.id}
                              type="button"
                              className={`wf-wave-card st-${p.ticket.status}`}
                              onClick={() => onOpenTicket?.(p.ticket)}
                              title={`${p.ticket.id} · ${p.ticket.title} — ${STATUS_LABELS[p.ticket.status]}`}
                            >
                              <div className="wf-wave-card-top">
                                <span className={`dot ${p.ticket.status}`} />
                                <b>{p.ticket.id}</b>
                                <span className="wf-wave-card-st">{STATUS_LABELS[p.ticket.status]}</span>
                              </div>
                              <div className="wf-wave-card-title">{p.ticket.title}</div>
                              {p.p1Files.length > 0 && (
                                <div className="wf-wave-files">
                                  {p.p1Files.slice(0, 3).map((f) => (
                                    <code key={f}>{f.split("/").pop()}</code>
                                  ))}
                                  {p.p1Files.length > 3 && <code>+{p.p1Files.length - 3}</code>}
                                </div>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="wf-map-canvas" ref={canvasRef}>
            {retryArcs.length > 0 && svgSize.h > 0 && (
              <svg className="wf-retry-overlay" width={svgSize.w} height={svgSize.h} aria-hidden="true">
                {retryArcs.map((arc) => {
                  const gutterX = Math.max(12, Math.min(arc.fromX, arc.toX) - 24 - arc.lane * 16);
                  const d = `M ${arc.fromX} ${arc.fromY} C ${gutterX} ${arc.fromY}, ${gutterX} ${arc.toY}, ${arc.toX - 5} ${arc.toY}`;
                  const arrow = `${arc.toX - 7},${arc.toY - 4} ${arc.toX},${arc.toY} ${arc.toX - 7},${arc.toY + 4}`;
                  return (
                    <g key={arc.key} className={`wf-retry-arc ${arc.active ? "active" : ""} ${arc.failed ? "failed" : ""}`}>
                      <path className="wf-retry-track" d={d} />
                      <path className="wf-retry-flow" d={d} />
                      <polygon className="wf-retry-head" points={arrow} />
                    </g>
                  );
                })}
              </svg>
            )}

            {activeWf!.steps.map((step, i) => {
              const st = stepState(step);
              const parallel = step.length > 1;
              const stepExits = branches.exits.filter((ex) => step.some((n) => n.key === ex.from));
              const exitFailed = stepExits.some((ex) => {
                const n = step.find((x) => x.key === ex.from);
                return n && resolveStatus(n) === "failed";
              });
              return (
                <div key={i} className={`wf-map-col is-${st}`}>
                  {i > 0 && <Conduit state={st} />}
                  <div className="wf-map-tier">
                    <div className={`wf-map-group ${parallel ? "parallel" : ""} is-${st}`}>
                      <span className="wf-map-step-idx">
                        {String(i + 1).padStart(2, "0")}
                        {parallel && <em> · ×{step.length}</em>}
                      </span>
                      <div className="wf-map-stack">{step.map((n) => renderNode(n))}</div>
                    </div>

                    {stepExits.length > 0 && (
                      <div className={`wf-exit-branch ${exitFailed ? "triggered" : ""}`} title="Sortie en cas d'échec persistant">
                        <svg className="wf-exit-link" viewBox="0 0 34 16" aria-hidden="true">
                          <line className="wf-exit-line" x1="0" y1="8" x2="27" y2="8" />
                          <polygon className="wf-exit-head" points="25,4.5 33,8 25,11.5" />
                        </svg>
                        <div className="wf-exit-card">
                          <span className="wf-exit-kicker">⏻ EXIT · FAIL</span>
                          <span className="wf-exit-label">{stepExits[0].label}</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {activeWf!.extras.length > 0 && (
              <div className={`wf-map-col extras is-${stepState(activeWf!.extras)}`}>
                <Conduit state={stepState(activeWf!.extras)} extra />
                <div className={`wf-map-group parallel extra is-${stepState(activeWf!.extras)}`}>
                  <span className="wf-map-step-idx">+ EXTRA</span>
                  <div className="wf-map-stack">{activeWf!.extras.map((n) => renderNode(n, true))}</div>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="wf-map-empty">
          <div className="wf-empty-core" aria-hidden="true">◇</div>
          <span>Aucun workflow structuré pour ce projet (mode prompt direct).</span>
        </div>
      )}

      {selectedNode && selectedStatus && (
        <div className={`wf-map-inspector is-${selectedStatus}`}>
          <span className="wf-insp-name">{selectedNode.name}</span>
          <span className="wf-insp-status">{STATUS_LABEL[selectedStatus]}</span>
          {selectedNode.opus && <span className="wf-badge opus">OPUS</span>}
          {selectedNode.attempts > 1 && <span className="wf-badge retry">↻{selectedNode.attempts - 1}</span>}
          <span className="wf-insp-note">{selectedNote ?? "En attente de télémétrie…"}</span>
          <button type="button" className="wf-insp-close" onClick={() => setSelectedKey(null)} aria-label="Fermer l'inspecteur">
            ×
          </button>
        </div>
      )}
    </div>
  );
}

function tNodeHasRetry(node: WNode | undefined): boolean {
  return (node?.attempts ?? 0) > 1;
}
