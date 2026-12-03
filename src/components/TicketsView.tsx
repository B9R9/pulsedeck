import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { BRANCH_GROUP_LABEL, PR_GROUP_LABEL, matchTicketGit, useGhOverview } from "../lib/ghTicket";
import { needsPlanning, useStore } from "../lib/store";
import type { LinkType, Project, SessionRecord, Status, Ticket } from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS, TYPE_LABELS } from "../lib/types";
import { useNotebook } from "../lib/notebook";
import { childrenOf, pulsesUnder, rollupStatuses, saveTicket } from "../lib/vault";
import { generateSessionPrompt, getPromptOverride, setPromptOverride } from "../lib/prompt";
import { WORKFLOW_LABELS, workflowAllowed, workflowFor, workflowNotice } from "../lib/workflow";
import { CarnetView } from "./CarnetView";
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
  const hasWorkflowChoice = ticket.type !== "feature" && ticket.type !== "cycle";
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

/** Onglet Tickets : fiche du ticket choisi + parents, enfants, même parent et liens (cliquables). */
export function TicketsView({ ticket, tickets, sessions, project, onSelect, onEdit }: { ticket: Ticket | null; tickets: Ticket[]; sessions: SessionRecord[]; project: Project | null; onSelect: (id: string) => void; onEdit: (t: Ticket) => void }) {
  const { run, planning, settings, launch, plan, openInTerminal, reloadTickets } = useStore();
  const gh = useGhOverview(project?.repo);
  // Sessions du ticket (et, pour un cycle ou une feature, de ses pulses), la plus récente d'abord.
  const mine = useMemo(() => {
    if (!ticket) return [];
    const ids = new Set([ticket.id, ...pulsesUnder(tickets, ticket).map((t) => t.id)]);
    return sessions.filter((x) => ids.has(x.meta.ticketId)).sort((a, b) => b.meta.startedAt - a.meta.startedAt);
  }, [sessions, tickets, ticket]);
  const [pick, setPick] = useState<string | null>(null);
  const [flux, setFlux] = useState(false);
  const cur = mine.find((x) => x.meta.sessionId === pick) ?? mine[0];
  const notebook = useNotebook(project, cur, null);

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
  const engineLabel = settings.engine === "agy" ? "AGY" : "Claude";
  const hasWorkflowChoice = ticket.type !== "feature" && ticket.type !== "cycle";
  const canSplitCycle = ticket.type === "cycle" && needsPlanning(tickets, ticket);
  const setStatus = async (status: Status) => {
    if (ticket.status === status) return;
    const next = tickets.map((x) => (x.id === ticket.id ? { ...x, status } : x));
    await saveTicket(next.find((x) => x.id === ticket.id)!);
    for (const p of rollupStatuses(next)) await saveTicket(p);
    await reloadTickets();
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
            disabled={busy || !project}
            onClick={() => project && launch(ticket, project.mode)}
            title={`Lancer le moteur IA (${engineLabel}) sur ce ticket`}
          >
            ⚡ LANCER ({engineLabel.toUpperCase()})
          </button>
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
        </div>
      </div>
      <div className="tv-split">
        <div className="tv-sec">
          <div className="tv-h"><span>Description</span></div>
          {ticket.body.trim() ? <pre className="tv-body">{ticket.body.trim()}</pre> : <div className="tv-none">Aucune description</div>}
        </div>
        {project &&
          (ticket.type === "feature" || ticket.type === "cycle" || ticket.type === "pulse" ? (
            <FeatureAgentsPanel project={project} ticket={ticket} tickets={tickets} children={kids} />
          ) : (
            <PromptEditor ticket={ticket} tickets={tickets} project={project} />
          ))}
      </div>
      <ProximityPanel project={project} ticket={ticket} tickets={tickets} />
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
      <div className="tv-grid">
        {section("Parents", parents.map((t) => chip(t)), "Aucun parent : ticket posé seul")}
        {section("Enfants", kids.map((t) => chip(t)), "Aucun enfant")}
        {ticket.parent && section("Même parent", siblings.map((t) => chip(t)), "Aucun autre ticket")}
        {section("Liens", links.map((l) => chip(l.t, l.label)), "Aucun lien (bloque, dépend de, lié à…)")}
      </div>
    </div>
  );
}
