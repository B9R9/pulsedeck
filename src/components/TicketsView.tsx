import { useEffect, useMemo, useState } from "react";
import { detectSessionEngine, engineDisplayName, extractSessionResumeId, extractSessionTokens } from "../lib/aiTelemetry";
import { api } from "../lib/api";
import { calibrateFeatureFriction } from "../lib/ai";
import { BRANCH_GROUP_LABEL, PR_GROUP_LABEL, matchTicketGit, useGhOverview } from "../lib/ghTicket";
import { computePulseAlerts, computeTicketEstimate } from "../lib/pulseEngine";
import { needsPlanning, useStore } from "../lib/store";
import type { FrictionScore, LinkType, Project, SessionRecord, Status, Ticket } from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS, TYPE_LABELS } from "../lib/types";
import { useNotebook } from "../lib/notebook";
import { childrenOf, pulsesUnder, rollupStatuses, saveTicket } from "../lib/vault";
import { generateSessionPrompt, getPromptOverride, setPromptOverride } from "../lib/prompt";
import { WORKFLOW_LABELS, canLaunchParallelCycle, workflowAllowed, workflowFor, workflowNotice } from "../lib/workflow";
import { sessionEvents } from "../lib/workflow";
import { CarnetView } from "./CarnetView";
import { collectFiles } from "./FilesView";
import { FeatureAgentsPanel } from "./FeatureAgentsPanel";
import { ProximityPanel } from "./ProximityPanel";
import { SessionLog } from "./SessionLog";

/** Prompt qui sera envoyé + workflow choisi, modifiables avant le lancement (tickets feuilles). */
function PromptEditor({ ticket, tickets, project }: { ticket: Ticket; tickets: Ticket[]; project: Project }) {
  const { settings } = useStore();
  const [text, setText] = useState("");
  const [custom, setCustom] = useState(false);
  const wf = workflowFor(project, ticket);
  const notice = workflowNotice(ticket, wf, childrenOf(tickets, ticket.id).length, project.maxParallel);
  useEffect(() => {
    let off = false;
    const o = getPromptOverride(ticket);
    setCustom(o !== null);
    if (o !== null) {
      setText(o);
      return;
    }
    generateSessionPrompt(project, tickets, ticket, settings).then((p) => !off && setText(p)).catch((e) => !off && setText(`Erreur : ${e}`));
    return () => { off = true; };
  }, [ticket, tickets, project, settings]);

  const setWorkflow = async (v: string) => {
    setPromptOverride(ticket, null); // le prompt dépend du workflow : on le régénère
    await saveTicket({ ...ticket, workflow: v || undefined });
  };
  const hasWorkflowChoice = ticket.type !== "flow" && ticket.type !== "feature" && ticket.type !== "cycle";
  return (
    <div className="tv-sec">
      <div className="tv-h"><span>Prompt injecté{custom ? " · modifié" : ""}</span><span>{wf ?? "aucun workflow"}</span></div>
      {hasWorkflowChoice && (
        <select value={ticket.workflow && workflowAllowed(ticket.type, ticket.workflow) ? ticket.workflow : ""} onChange={(e) => setWorkflow(e.target.value)} style={{ width: "100%", marginBottom: 8 }}>
          <option value="">Automatique ({wf ?? "aucun"})</option>
          {Object.entries(WORKFLOW_LABELS).filter(([k]) => workflowAllowed(ticket.type, k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      )}
      {notice && (
        <div className="tv-chip" style={{ display: "block", marginBottom: 8, whiteSpace: "normal" }}>
          {notice.level === "block" ? "⛔" : "⚠"} {notice.text}
        </div>
      )}
      <textarea className="tv-body tv-prompt" rows={14} value={text} spellCheck={false} onChange={(e) => { setText(e.target.value); setCustom(true); setPromptOverride(ticket, e.target.value); }} />
      {custom && <button className="tv-chip" onClick={() => { setPromptOverride(ticket, null); setCustom(false); generateSessionPrompt(project, tickets, ticket, settings).then(setText); }}>Réinitialiser le prompt généré</button>}
    </div>
  );
}

/** Synthèse de ce qui a été réalisé sur le ticket (avancement, bilan agent, fichiers touchés, commandes). */
function TicketDoneSummary({
  ticket,
  tickets,
  sessions,
  repo,
  onSelect,
}: {
  ticket: Ticket;
  tickets: Ticket[];
  sessions: SessionRecord[];
  repo?: string;
  onSelect: (id: string) => void;
}) {
  const [showAllFiles, setShowAllFiles] = useState(false);
  const [showRawCmds, setShowRawCmds] = useState(false);

  const summary = useMemo(() => {
    const under = pulsesUnder(tickets, ticket);
    const donePulses = under.filter((p) => p.status === "done");
    const files = collectFiles(sessions);
    const touched = files.filter((f) => f.kind === "created" || f.kind === "edited");
    const readCount = files.length - touched.length;

    const commands: string[] = [];
    const seenCmd = new Set<string>();
    const cmdBuckets = { explore: 0, testBuild: 0, git: 0, wf: 0, other: 0 };
    let failedCmds = 0;
    let lastReport = "";
    const engines = new Set<string>();
    let tokIn = 0;
    let tokOut = 0;
    let tokCache = 0;
    let costUsd = 0;
    for (const s of sessions) {
      const eng = detectSessionEngine(s.lines);
      if (eng !== "—") engines.add(engineDisplayName(eng));
      const tok = extractSessionTokens(s.lines);
      if (tok) {
        tokIn += tok.inputTokens;
        tokOut += tok.outputTokens;
        tokCache += tok.cacheReadTokens + tok.cacheCreationTokens;
        costUsd += tok.costUsd ?? 0;
      }
      const evs = sessionEvents(s);
      if (!lastReport) {
        for (let i = evs.length - 1; i >= 0; i--) {
          const ev = evs[i];
          if (ev.kind === "text" && ev.text.trim()) {
            lastReport = ev.text.trim();
            break;
          }
        }
      }
      for (const ev of evs) {
        if (ev.kind === "result" && ev.isError) failedCmds++;
        if (ev.kind !== "use") continue;
        if (ev.name !== "Bash" && ev.name !== "run_command") continue;
        const cmd = typeof ev.input?.command === "string" ? ev.input.command.trim() : "";
        if (!cmd) continue;
        if (/\b(npm run|tsc|vitest|jest|node --test|cargo test)\b/.test(cmd)) cmdBuckets.testBuild++;
        else if (/\.claude\/wf\//.test(cmd)) cmdBuckets.wf++;
        else if (/\bgit\b/.test(cmd)) cmdBuckets.git++;
        else if (/\b(grep|rg|ls|cat|head|tail|find)\b/.test(cmd)) cmdBuckets.explore++;
        else cmdBuckets.other++;
        if (!seenCmd.has(cmd)) {
          seenCmd.add(cmd);
          commands.push(cmd);
        }
      }
    }
    return {
      under,
      donePulses,
      touched,
      readCount,
      commands,
      cmdBuckets,
      failedCmds,
      lastReport,
      engines: [...engines],
      tokIn,
      tokOut,
      tokCache,
      tokTotal: tokIn + tokOut + tokCache,
      costUsd,
    };
  }, [ticket, tickets, sessions]);

  const relPath = (p: string) => {
    if (!repo) return p;
    const prefix = repo.endsWith("/") ? repo : `${repo}/`;
    return p.startsWith(prefix) ? p.slice(prefix.length) : p;
  };

  const hasChildrenProgress = (ticket.type === "flow" || ticket.type === "feature" || ticket.type === "cycle") && summary.under.length > 0;
  const hasAny =
    hasChildrenProgress ||
    summary.touched.length > 0 ||
    summary.commands.length > 0 ||
    !!summary.lastReport;

  const visibleFiles = showAllFiles ? summary.touched : summary.touched.slice(0, 8);

  return (
    <div className="tv-sec tv-done-sec">
      <div className="tv-h">
        <span>Ce qui a été fait</span>
        <span>
          {hasChildrenProgress ? `${summary.donePulses.length}/${summary.under.length} pulses` : ""}
          {hasChildrenProgress && summary.touched.length ? " · " : ""}
          {summary.touched.length ? `${summary.touched.length} fichier${summary.touched.length > 1 ? "s" : ""}` : ""}
        </span>
      </div>

      {!hasAny ? (
        <div className="tv-none">Aucune action enregistrée pour le moment sur ce ticket.</div>
      ) : (
        <div className="tv-done-grid">
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 11, gridColumn: "1 / -1" }}>
            <span className="tv-chip">
              ⏱ Réel ({ticket.id}) :{" "}
              <b>
                {ticket.actualDurationSeconds
                  ? `${Math.round(ticket.actualDurationSeconds / 60)}m (${ticket.actualDurationSeconds}s)`
                  : "—"}
              </b>
            </span>
            <span className="tv-chip">
              🤖 Moteur : <b>{summary.engines.length ? summary.engines.join(" / ") : "—"}</b>
            </span>
            <span className="tv-chip">
              🪙 Tokens ({ticket.id}) :{" "}
              <b>
                {summary.tokTotal > 0
                  ? `${summary.tokIn.toLocaleString()} in · ${summary.tokOut.toLocaleString()} out${summary.tokCache > 0 ? ` · ${summary.tokCache.toLocaleString()} cache` : ""}`
                  : "—"}
              </b>
            </span>
            {summary.costUsd > 0 && (
              <span className="tv-chip">
                💵 Coût : <b>{summary.costUsd.toFixed(2)} $</b>
              </span>
            )}
            <span className="tv-chip">
              🔄 Retries : <b>{ticket.retryCount ?? 0}</b>
            </span>
          </div>
          {hasChildrenProgress && (
            <div className="tv-done-block">
              <div className="tv-done-sub">
                Pulses réalisées ({summary.donePulses.length}/{summary.under.length})
              </div>
              {summary.donePulses.length ? (
                summary.donePulses.map((p) => (
                  <button key={p.id} className={`tv-chip ${p.type}`} onClick={() => onSelect(p.id)}>
                    <span className={`dot ${p.status}`} />
                    <b>{p.id}</b>
                    <span>{p.title}</span>
                    <i>{STATUS_LABELS[p.status]}</i>
                  </button>
                ))
              ) : (
                <div className="tv-none">Aucune pulse terminée pour l'instant.</div>
              )}
            </div>
          )}

          {summary.lastReport && (
            <div className="tv-done-block">
              <div className="tv-done-sub">Dernier bilan de l'agent</div>
              <pre className="tv-body tv-done-report">{summary.lastReport}</pre>
            </div>
          )}

          {summary.touched.length > 0 && (
            <div className="tv-done-block">
              <div className="tv-done-sub">
                Fichiers créés / modifiés ({summary.touched.length})
                {summary.readCount > 0 ? ` · ${summary.readCount} lu${summary.readCount > 1 ? "s" : ""}` : ""}
              </div>
              <div className="tv-done-files">
                {visibleFiles.map((f) => (
                  <div key={f.path} className="tv-done-file" title={f.path}>
                    <span className={`tv-done-badge ${f.kind}`}>{f.kind === "created" ? "créé" : "modifié"}</span>
                    <code>{relPath(f.path)}</code>
                    {f.changes.length > 0 && <i>{f.changes.length}×</i>}
                  </div>
                ))}
                {summary.touched.length > 8 && (
                  <button type="button" className="tv-chip" onClick={() => setShowAllFiles(!showAllFiles)}>
                    {showAllFiles ? "Réduire la liste" : `Voir les ${summary.touched.length - 8} autres fichiers`}
                  </button>
                )}
              </div>
            </div>
          )}

          {summary.commands.length > 0 && (
            <div className="tv-done-block">
              <div className="tv-done-sub" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <span>Commandes exécutées ({summary.commands.length})</span>
                <button type="button" className="tv-chip" onClick={() => setShowRawCmds((v) => !v)}>
                  {showRawCmds ? "Masquer le détail brut" : "Voir le détail brut"}
                </button>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 11, marginBottom: showRawCmds ? 6 : 0 }}>
                {summary.cmdBuckets.explore > 0 && <span className="tv-chip">🔍 Exploration : {summary.cmdBuckets.explore}</span>}
                {summary.cmdBuckets.testBuild > 0 && <span className="tv-chip">🧪 Build/Tests : {summary.cmdBuckets.testBuild}</span>}
                {summary.cmdBuckets.git > 0 && <span className="tv-chip">🔀 Git : {summary.cmdBuckets.git}</span>}
                {summary.cmdBuckets.wf > 0 && <span className="tv-chip">⚙ Scripts wf : {summary.cmdBuckets.wf}</span>}
                {summary.cmdBuckets.other > 0 && <span className="tv-chip">🔧 Autres : {summary.cmdBuckets.other}</span>}
                {summary.failedCmds > 0 && (
                  <span className="tv-chip" style={{ color: "#f87171", borderColor: "rgba(248,113,113,0.45)" }}>
                    ✗ Rejetées / en erreur : {summary.failedCmds}
                  </span>
                )}
              </div>
              {showRawCmds && (
                <div className="tv-done-cmds">
                  {summary.commands.slice(0, 12).map((cmd, i) => (
                    <code key={i} className="tv-done-cmd" title={cmd}>
                      $ {cmd.length > 140 ? `${cmd.slice(0, 137)}…` : cmd}
                    </code>
                  ))}
                  {summary.commands.length > 12 && (
                    <div className="tv-none">+{summary.commands.length - 12} autre(s) commande(s)</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Onglet Tickets : fiche du ticket choisi + parents, enfants, même parent et liens (cliquables). */
export function TicketsView({
  ticket,
  tickets,
  sessions,
  project,
  onSelect,
  onEdit,
  onOpenPulse,
  onOpenExec,
  onOpenGit,
  onOpenConfig,
}: {
  ticket: Ticket | null;
  tickets: Ticket[];
  sessions: SessionRecord[];
  project: Project | null;
  onSelect: (id: string) => void;
  onEdit: (t: Ticket) => void;
  onOpenPulse?: () => void;
  onOpenExec?: () => void;
  onOpenGit?: () => void;
  onOpenConfig?: (sub: "prompts" | "skills") => void;
}) {
  const { run, planning, settings, skills, launch, replyToSession, plan, openInTerminal, reloadTickets, setError, setInfo } = useStore();
  const [calibrating, setCalibrating] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const gh = useGhOverview(project?.repo);
  // Sessions du ticket (et, pour un cycle ou une feature, de ses pulses), la plus récente d'abord.
  const mine = useMemo(() => {
    if (!ticket) return [];
    const ids = new Set([ticket.id, ...pulsesUnder(tickets, ticket).map((t) => t.id)]);
    return sessions.filter((x) => ids.has(x.meta.ticketId)).sort((a, b) => b.meta.startedAt - a.meta.startedAt);
  }, [sessions, tickets, ticket]);
  const [pick, setPick] = useState<string | null>(null);
  const [flux, setFlux] = useState(false);
  const [tab, setTab] = useState<"overview" | "exec" | "details">("overview");
  const cur = mine.find((x) => x.meta.sessionId === pick) ?? mine[0];
  const notebook = useNotebook(project, cur, null);
  const replyTarget = cur ?? mine[0] ?? null;
  const replyResumeId = replyTarget ? extractSessionResumeId(replyTarget.lines) : null;
  const replyEng = replyTarget ? detectSessionEngine(replyTarget.lines) : "—";

  const sendReply = async () => {
    if (!ticket || !replyText.trim() || sendingReply || !!run.current) return;
    setSendingReply(true);
    try {
      const msg = replyText.trim();
      setReplyText("");
      setTab("exec");
      await replyToSession(ticket, msg, replyTarget);
    } finally {
      setSendingReply(false);
    }
  };

  if (!ticket) return <div className="faint tv-empty">Choisis un ticket dans la colonne de gauche.</div>;

  const byId = new Map(tickets.map((t) => [t.id, t]));
  const parents: Ticket[] = [];
  for (let p = ticket.parent ? byId.get(ticket.parent) : undefined; p && !parents.includes(p); p = p.parent ? byId.get(p.parent) : undefined) parents.unshift(p);
  const kids = childrenOf(tickets, ticket.id);
  const siblings = ticket.parent ? childrenOf(tickets, ticket.parent).filter((t) => t.id !== ticket.id) : [];
  const links: { label: string; t: Ticket }[] = [];
  for (const lt of LINK_TYPES as readonly LinkType[]) {
    for (const id of ticket.links[lt] ?? []) if (byId.has(id)) links.push({ label: LINK_LABELS[lt], t: byId.get(id)! });
    for (const o of tickets) if (o.links[lt]?.includes(ticket.id)) links.push({ label: `${LINK_LABELS[lt]} · entrant`, t: o });
  }

  const chip = (t: Ticket, tag?: string) => (
    <button key={`${tag}${t.id}`} className={`tv-chip ${t.type}`} onClick={() => onSelect(t.id)} title={`${TYPE_LABELS[t.type]} · ${STATUS_LABELS[t.status]}`}>
      <span className={`dot ${t.status}`} />
      <b>{t.id}</b>
      <span>{t.title}</span>
      <i>{tag ?? TYPE_LABELS[t.type]}</i>
    </button>
  );
  const section = (title: string, items: React.ReactNode[], empty: string) => (
    <div className="tv-sec">
      <div className="tv-h"><span>{title}</span><span>{items.length || ""}</span></div>
      {items.length ? items : <div className="tv-none">{empty}</div>}
    </div>
  );

  const { branch, pr } = matchTicketGit(ticket.id, gh);
  const busy = !!run.current || !!run.awaiting || !!planning;
  const activeRuns = run.activeRuns ?? (run.current ? [run.current] : []);
  const canLaunchParallel =
    !!project &&
    ticket.type === "cycle" &&
    !run.awaiting &&
    !planning &&
    canLaunchParallelCycle(ticket, tickets, activeRuns, project.mode, {
      autopilot: project.maxParallelAutopilotCycles,
      copilot: project.maxParallelCopilotCycles,
    }).ok;
  const launchDisabled = !project || (busy && !canLaunchParallel);
  const engineLabel = settings.engine === "agy" ? "AGY" : settings.engine === "local" ? "Local" : "Claude";
  const hasWorkflowChoice = ticket.type !== "flow" && ticket.type !== "feature" && ticket.type !== "cycle";
  const canSplitCycle = ticket.type === "cycle" && needsPlanning(tickets, ticket);
  const setStatus = async (status: Status) => {
    if (ticket.status === status) return;
    const next = tickets.map((x) => (x.id === ticket.id ? { ...x, status } : x));
    await saveTicket(next.find((x) => x.id === ticket.id)!);
    for (const p of rollupStatuses(next)) await saveTicket(p);
    await reloadTickets();
  };

  const estimate = computeTicketEstimate(ticket, tickets, skills);
  const ticketAlerts = computePulseAlerts(tickets, skills, project).filter(
    (a) => a.ticketId === ticket.id || a.featureId === ticket.id || a.cycleId === ticket.id,
  );
  const setFriction = async (frictionScore: FrictionScore) => {
    await saveTicket({ ...ticket, frictionScore });
    await reloadTickets();
  };
  const calibrateAi = async () => {
    if (!project || ticket.type !== "feature") return;
    setCalibrating(true);
    try {
      const cycles = tickets.filter((x) => x.type === "cycle" && x.parent === ticket.id);
      const cycleIds = new Set(cycles.map((c) => c.id));
      const pulses = tickets.filter((x) => (x.type === "pulse" || x.type === "bug") && x.parent && cycleIds.has(x.parent));
      const res = await calibrateFeatureFriction(project, ticket, cycles, pulses, settings);
      await saveTicket({ ...ticket, frictionScore: res.frictionScore, appetiteMaxCycles: res.appetiteMaxCycles });
      await reloadTickets();
      setInfo(`Friction F${res.frictionScore} (Appetite ${res.appetiteMaxCycles} cycles) : ${res.justification}`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setCalibrating(false);
    }
  };

  return (
    <div className="tv">
      <div className={`tv-head ${ticket.type}`}>
        <div className="tv-kicker">
          <span className={`dot ${ticket.status}`} />
          <span>{TYPE_LABELS[ticket.type]} {ticket.id}</span>
          <div className="tv-status-pills" role="group" aria-label="Statut du ticket">
            {(["todo", "running", "testing", "done", "failed"] as Status[]).map((st) => (
              <button
                key={st}
                type="button"
                className={`tv-st-pill ${st} ${ticket.status === st ? "on" : ""}`}
                onClick={() => void setStatus(st)}
              >
                {STATUS_LABELS[st]}
              </button>
            ))}
          </div>
        </div>
        <div className="tv-title" title="Modifier la fiche" onClick={() => onEdit(ticket)}>{ticket.title}</div>
        <div className="tv-meta">
          <span>CRÉÉ <b>{ticket.created.slice(0, 10) || "—"}</b></span>
          <span>
            ESTIMATION <b>🤖 {estimate.agentMinutes}m · 🧠 {estimate.humanMinutes}m</b>
            {estimate.driftMinutes !== 0 && (
              <b style={{ color: estimate.driftMinutes > 0 ? "#f59e0b" : undefined }}>
                {" "}({estimate.driftMinutes > 0 ? `+${estimate.driftMinutes}m` : `${estimate.driftMinutes}m`})
              </b>
            )}
          </span>
          {ticket.type === "feature" && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              FRICTION{" "}
              <select
                aria-label="Indice de Friction"
                value={ticket.frictionScore ?? 2}
                onChange={(e) => void setFriction(Number(e.target.value) as FrictionScore)}
                style={{ fontSize: 11, padding: "1px 4px" }}
              >
                <option value={1}>F1</option>
                <option value={2}>F2</option>
                <option value={3}>F3</option>
                <option value={4}>F4</option>
                <option value={5}>F5</option>
              </select>
              <button
                type="button"
                className="ghost"
                disabled={calibrating}
                onClick={() => void calibrateAi()}
                style={{ fontSize: 11, padding: "1px 5px" }}
                title="Évaluer la Friction (1–5) avec l'agent Calibrator"
              >
                {calibrating ? "…" : "✨ IA"}
              </button>
            </span>
          )}
          {hasWorkflowChoice && ticket.workflow && workflowAllowed(ticket.type, ticket.workflow) && <span>WORKFLOW <b>{ticket.workflow}</b></span>}
          {ticket.type === "bug" && ticket.cause && <span>CAUSE <b>{ticket.cause === "known" ? "connue" : "inconnue"}</b></span>}
          {gh && (
            <>
              <span>
                BRANCHE{" "}
                <b>{branch ? `${branch.name} (${BRANCH_GROUP_LABEL[branch.group]})` : "non créée"}</b>
              </span>
              <span>
                PR{" "}
                {pr ? (
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 0, textDecoration: "underline", font: "inherit" }}
                    onClick={() => project?.repo && api.ghOpenPr(project.repo, pr.number).catch(() => {})}
                  >
                    <b>#{pr.number} · {PR_GROUP_LABEL[pr.group]}</b>
                  </button>
                ) : (
                  <b>aucune</b>
                )}
              </span>
            </>
          )}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            className="hud-btn primary"
            disabled={launchDisabled}
            onClick={() => project && launch(ticket, project.mode)}
            title={
              ticket.type === "cycle"
                ? project?.scriptedWorkflow
                  ? `Lancer /wf-cycle via le Runner scripté parallèle 0-token (${engineLabel})`
                  : `Lancer /wf-cycle directement sur ce cycle (${engineLabel})`
                : project?.scriptedWorkflow && workflowFor(project, ticket) === "wf-pulse"
                  ? `Lancer via le Runner scripté déterministe 0-token (${engineLabel})`
                  : `Lancer le moteur IA (${engineLabel}) sur ce ticket`
            }
          >
            {ticket.type === "cycle"
              ? project?.scriptedWorkflow
                ? `⚡ LANCER RUNNER WF-CYCLE (${engineLabel.toUpperCase()})`
                : `⚡ LANCER WF-CYCLE (${engineLabel.toUpperCase()})`
              : project?.scriptedWorkflow && workflowFor(project, ticket) === "wf-pulse"
                ? `⚡ LANCER RUNNER (${engineLabel.toUpperCase()})`
                : `⚡ LANCER (${engineLabel.toUpperCase()})`}
          </button>
          {ticket.type === "flow" && (
            <>
              <button
                className="hud-btn"
                disabled={busy || !project || kids.some((k) => k.type === "feature")}
                onClick={() => plan(ticket, { withPulses: false })}
                title={kids.some((k) => k.type === "feature") ? "Déjà découpé en features" : "Découper ce Flow en Features PULSE"}
              >
                ✨ DÉCOUPER EN FEATURES
              </button>
              <button
                className="hud-btn"
                disabled={busy || !project || kids.some((k) => k.type === "feature")}
                onClick={() => plan(ticket)}
                title="Découper en cascade : Features → Cycles → Pulses"
              >
                ✨ DÉCOUPER TOUT
              </button>
            </>
          )}
          {ticket.type === "cycle" && (
            <button
              className="hud-btn"
              disabled={busy || !project || !canSplitCycle}
              onClick={() => plan(ticket)}
              title={canSplitCycle ? "Découper le cycle en pulses" : "Déjà découpé"}
            >
              ✨ DÉCOUPER EN PULSES
            </button>
          )}
          <button
            className="hud-btn"
            disabled={busy || !project || workflowNotice(ticket, workflowFor(project, ticket), kids.length)?.level === "block"}
            onClick={() => openInTerminal(ticket)}
            title="Session interactive dans le Terminal, suivie en direct dans PulseDeck"
          >
            ⌨ TERMINAL
          </button>
          <button className="hud-btn" onClick={() => onEdit(ticket)}>
            ✎ MODIFIER
          </button>
          {onOpenExec && (
            <button type="button" className="hud-btn" onClick={onOpenExec} title="Basculer vers l'espace Exécution (Workflow, Fichiers, Terminaux)">
              Exécution →
            </button>
          )}
          {onOpenGit && (
            <button type="button" className="hud-btn" onClick={onOpenGit} title="Basculer vers Git & Code (Forgejo, GitHub, Carte)">
              Git &amp; Code →
            </button>
          )}
        </div>
      </div>
      {ticketAlerts.length > 0 && (
        <div className="tv-sec" style={{ borderColor: "rgba(245,158,11,0.45)", background: "rgba(245,158,11,0.06)" }}>
          <div className="tv-h">
            <span>⚡ Actions & Alertes PULSE ({ticketAlerts.length})</span>
            {onOpenPulse && (
              <button type="button" className="ghost" onClick={onOpenPulse} style={{ fontSize: 11, padding: 0, textDecoration: "underline" }}>
                Ouvrir PULSE →
              </button>
            )}
          </div>
          {ticketAlerts.map((a) => (
            <div key={a.id} style={{ fontSize: 12, marginTop: 4 }}>
              {a.severity === "alert" ? "⚠" : "⚡"} <b>{a.title}</b> — <span className="muted">{a.detail}</span>
            </div>
          ))}
        </div>
      )}
      <div className="tv-tabs" role="tablist" aria-label="Sections de la fiche ticket">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "overview"}
          className={`tv-tab ${tab === "overview" ? "on" : ""}`}
          onClick={() => setTab("overview")}
        >
          Aperçu
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "exec"}
          className={`tv-tab ${tab === "exec" ? "on" : ""}`}
          onClick={() => setTab("exec")}
        >
          Exécution &amp; Logs{mine.length ? ` (${mine.length})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "details"}
          className={`tv-tab ${tab === "details" ? "on" : ""}`}
          onClick={() => setTab("details")}
        >
          Détails &amp; Outils
        </button>
      </div>

      {tab === "overview" && (
        <>
          <div className="tv-sec">
            <div className="tv-h"><span>Description</span></div>
            {ticket.body.trim() ? <pre className="tv-body">{ticket.body.trim()}</pre> : <div className="tv-none">Aucune description</div>}
          </div>
          {kids.length > 0 && section("Enfants", kids.map((t) => chip(t)), "Aucun enfant")}
          {mine.length > 0 && (
            <>
              <div className="tv-sec" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13 }}>
                  <b>{mine.length} session{mine.length > 1 ? "s" : ""}</b> enregistrée{mine.length > 1 ? "s" : ""} sur ce ticket
                  {ticket.actualDurationSeconds ? ` · ⏱ ${Math.round(ticket.actualDurationSeconds / 60)}m (${ticket.actualDurationSeconds}s)` : ""}
                  {(ticket.retryCount ?? 0) > 0 ? ` · 🔄 ${ticket.retryCount} retry(s)` : ""}
                </div>
                <button type="button" className="hud-btn" onClick={() => setTab("exec")}>
                  Voir stats, carnet &amp; logs →
                </button>
              </div>
              {!busy && (
                <div className="tv-sec" style={{ borderColor: "rgba(34,211,238,0.35)", background: "rgba(34,211,238,0.04)" }}>
                  <div className="tv-h">
                    <span>💬 Répondre à l'agent</span>
                    <span className="faint" style={{ fontSize: 11 }}>
                      {replyResumeId
                        ? `Reprise directe (${replyEng !== "—" ? engineDisplayName(replyEng) : engineLabel})`
                        : "Suivi contextualisé"}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginTop: 6 }}>
                    <textarea
                      rows={2}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          void sendReply();
                        }
                      }}
                      placeholder="Réponds aux questions de l'agent (ex. « 1. Oui passe en done, 2. Non laisse hors commit »)…  Cmd+Entrée pour envoyer"
                      style={{
                        flex: 1,
                        resize: "vertical",
                        minHeight: 48,
                        padding: "8px 10px",
                        borderRadius: 6,
                        border: "1px solid var(--border)",
                        background: "rgba(2, 6, 23, 0.55)",
                        color: "var(--ink)",
                        font: "inherit",
                        fontSize: 12.5,
                      }}
                    />
                    <button
                      type="button"
                      className="hud-btn primary"
                      disabled={!replyText.trim() || sendingReply || busy}
                      onClick={() => void sendReply()}
                    >
                      {sendingReply ? "Envoi…" : "Envoyer →"}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {tab === "exec" && (
        <>
          <TicketDoneSummary ticket={ticket} tickets={tickets} sessions={mine} repo={project?.repo} onSelect={onSelect} />
          {mine.length > 0 && !busy && (
            <div className="tv-sec" style={{ borderColor: "rgba(34,211,238,0.35)", background: "rgba(34,211,238,0.04)" }}>
              <div className="tv-h">
                <span>💬 Répondre à l'agent</span>
                <span className="faint" style={{ fontSize: 11 }}>
                  {replyResumeId
                    ? `Reprise directe (${replyEng !== "—" ? engineDisplayName(replyEng) : engineLabel}) · ${replyResumeId.slice(0, 8)}`
                    : "Suivi contextualisé"}
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginTop: 6 }}>
                <textarea
                  rows={2}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void sendReply();
                    }
                  }}
                  placeholder="Réponds aux questions de l'agent (ex. « 1. Oui passe en done, 2. Non laisse hors commit »)…  Cmd+Entrée pour envoyer"
                  style={{
                    flex: 1,
                    resize: "vertical",
                    minHeight: 48,
                    padding: "8px 10px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "rgba(2, 6, 23, 0.55)",
                    color: "var(--ink)",
                    font: "inherit",
                    fontSize: 12.5,
                  }}
                />
                <button
                  type="button"
                  className="hud-btn primary"
                  disabled={!replyText.trim() || sendingReply || busy}
                  onClick={() => void sendReply()}
                >
                  {sendingReply ? "Envoi…" : "Envoyer →"}
                </button>
              </div>
            </div>
          )}
          <div className="tv-sec">
            <div className="tv-h"><span>Sessions</span><span>{mine.length || ""}</span></div>
            {mine.length ? mine.map((x) => (
              <button key={x.meta.sessionId} className={`tv-chip ${x === cur ? "on" : ""}`} onClick={() => setPick(x.meta.sessionId)} title={x.meta.sessionId}>
                <span className={`dot ${x.running ? "running" : x.exitCode ? "failed" : "done"}`} />
                <b>{x.meta.ticketId}</b>
                <span>{x.meta.title}</span>
                <i>{x.running ? "en cours" : `code ${x.exitCode ?? "—"}`} · {new Date(x.meta.startedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} · {x.meta.sessionId.slice(0, 8)}</i>
              </button>
            )) : <div className="tv-none">Aucune session lancée sur ce ticket</div>}
          </div>
          {cur && (
            <div className="tv-sec">
              <div className="tv-h"><span>Carnet de suivi</span><span>{notebook.entries.length || ""}</span></div>
              {notebook.entries.length ? <CarnetView entries={notebook.entries} /> : <div className="tv-none">Carnet vide ou introuvable pour cette session</div>}
              <button className="tv-chip" onClick={() => setFlux(!flux)}>{flux ? "Masquer le flux" : "Voir le flux en détail"}</button>
              {flux && <div className="tv-flux"><SessionLog lines={cur.lines} /></div>}
            </div>
          )}
        </>
      )}

      {tab === "details" && (
        <>
          {onOpenConfig && (
            <div className="tv-sec" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 13 }}>Personnaliser les prompts injectés ou les skills PULSE du projet :</span>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="hud-btn" onClick={() => onOpenConfig("prompts")}>
                  Prompts →
                </button>
                <button type="button" className="hud-btn" onClick={() => onOpenConfig("skills")}>
                  Skills →
                </button>
              </div>
            </div>
          )}
          <ProximityPanel project={project} ticket={ticket} tickets={tickets} />
          {project &&
            (ticket.type === "feature" || ticket.type === "cycle" || ticket.type === "pulse" ? (
              <FeatureAgentsPanel project={project} ticket={ticket} tickets={tickets} children={kids} />
            ) : (
              <PromptEditor ticket={ticket} tickets={tickets} project={project} />
            ))}
          <div className="tv-grid">
            {section("Parents", parents.map((t) => chip(t)), "Aucun parent : ticket posé seul")}
            {section("Enfants", kids.map((t) => chip(t)), "Aucun enfant")}
            {ticket.parent && section("Même parent", siblings.map((t) => chip(t)), "Aucun autre ticket")}
            {section("Liens", links.map((l) => chip(l.t, l.label)), "Aucun lien (bloque, dépend de, lié à…)")}
          </div>
        </>
      )}
    </div>
  );
}
