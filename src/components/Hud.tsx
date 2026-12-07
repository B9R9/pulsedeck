import { CarnetView } from "./CarnetView";
import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "../lib/api";
import { useStore } from "../lib/store";
import type { AiEngine, Project, Ticket, TicketType } from "../lib/types";
import { cliWarningFor, type CliWarning } from "../lib/configCheck";
import { childrenOf, draftFromDetection, engineLabel, pulsesUnder, saveProject, saveSettings, slugify } from "../lib/vault";
import { setVoiceEnabled, voiceEnabled } from "../lib/voice";
import { NewTicketModal, ProjectModal, PromptsModal, SettingsModal, TicketModal, TicketsMapModal } from "./Modals";
import { MultiscreenModal } from "./MultiscreenModal";
import { PulseFlowView } from "./PulseFlowView";
import { SkillsRegistryModal } from "./SkillsRegistryModal";
import { detachPanel, type HudActionPayload, type PanelId } from "../lib/multiscreen";
import { Graph, fileConflicts } from "./Graph";
import { FileViewer, collectFiles } from "./FilesView";
import { Reactor, type ReactorState } from "./Reactor";
import { SessionLog } from "./SessionLog";
import { useSessions } from "./Sessions";
import { WorkflowTrack } from "./WorkflowTrack";
import { WorkflowMap } from "./WorkflowMap";
import { Tree } from "./Tree";
import { TicketsView } from "./TicketsView";
import { TicketsBoardView, DEMO_TICKETS } from "./TicketsBoardView";
import { TerminalsView } from "./TerminalsView";
import { GithubView } from "./GithubView";
import { ForgejoView } from "./ForgejoView";
import { CodeMapView } from "./CodeMapView";
import { PageTutorialModal, type TutorialPageId } from "./PageTutorialModal";
import { computePulseAlerts } from "../lib/pulseEngine";
import { activeNodes, applyJournal, inferActive, workflowFor, workflowState } from "../lib/workflow";
import { TYPE_LABELS } from "../lib/types";
import { useNotebook } from "../lib/notebook";

function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Dernière phrase prononcée par l'assistant, affichée en sous-titre. */
function useAssistantLine() {
  const [line, setLine] = useState("Prêt. Dis-moi ce qu'on construit.");
  useEffect(() => {
    const h = (e: Event) => setLine((e as CustomEvent<string>).detail);
    window.addEventListener("pulsedeck-say", h);
    return () => window.removeEventListener("pulsedeck-say", h);
  }, []);
  return line;
}

const COMMANDS: Record<string, "pause" | "resume" | "stop" | "validate" | "retry"> = {
  pause: "pause",
  stop: "stop",
  arrête: "stop",
  arrete: "stop",
  go: "resume",
  continue: "resume",
  reprends: "resume",
  valide: "validate",
  ok: "validate",
  relance: "retry",
};

export function Hud() {
  const s = useStore();
  const { project, projects, tickets, run, planning, planningStep, planningStartedAt, focus } = s;
  const [planElapsed, setPlanElapsed] = useState(0);
  useEffect(() => {
    if (!planning || !planningStartedAt) {
      setPlanElapsed(0);
      return;
    }
    const update = () => setPlanElapsed(Math.max(0, Math.floor((Date.now() - planningStartedAt) / 1000)));
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [planning, planningStartedAt]);
  const planningTicket = planning ? tickets.find((t) => t.id === planning) : null;
  const planTimer = `${String(Math.floor(planElapsed / 60)).padStart(2, "0")}:${String(planElapsed % 60).padStart(2, "0")}`;
  const sessions = useSessions();
  const clock = useClock();
  const line = useAssistantLine();
  const [input, setInput] = useState("");
  const [hitlReply, setHitlReply] = useState("");
  const [editing, setEditing] = useState<Ticket | null>(null);
  const [creating, setCreating] = useState<{ parent: string | null; type: TicketType } | null>(null);
  const [modal, setModal] = useState<"project" | "check" | "new-project" | "settings" | "settings-engine" | "settings-forge" | "map" | "multiscreen" | "tutorial" | "skills" | "prompts" | null>(null);
  const [dismissedCliWarnKey, setDismissedCliWarnKey] = useState<string | null>(null);
  const cliWarn = cliWarningFor(s.cliStatus, s.settings);
  const [voice, setVoice] = useState(voiceEnabled());
  const [stageView, setStageView] = useState<"files" | "workflow" | "terminals" | "ticket" | "board" | "github" | "forgejo" | "map" | "pulse" | "prompts" | "skills">("ticket");
  const [ticketsDemo, setTicketsDemo] = useState(false);
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [folderDraft, setFolderDraft] = useState<{ project: Project; summary: string[] } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [ticketSel, setTicketSel] = useState<string | null>(null);
  const [termSel, setTermSel] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(() => {
    try {
      return localStorage.getItem("pulsesdeck.drawer") === "1";
    } catch {
      return false;
    }
  });
  const toggleDrawer = () => {
    setDrawerOpen(!drawerOpen);
    try {
      localStorage.setItem("pulsesdeck.drawer", drawerOpen ? "0" : "1");
    } catch {}
  };
  // ticketId → session terminal vivante la plus récente
  const termByTicket: Record<string, string> = {};
  for (const x of [...sessions].sort((a, b) => a.meta.startedAt - b.meta.startedAt)) {
    if (x.running && x.meta.title.endsWith("(Terminal)")) termByTicket[x.meta.ticketId] = x.meta.sessionId;
  }

  useEffect(() => inputRef.current?.focus(), [project?.slug]);

  // Un terminal intégré vient de s'ouvrir : on affiche la vue Terminaux.
  useEffect(() => {
    const un1 = listen("pty-opened", () => setStageView("terminals"));
    const un2 = listen<HudActionPayload>("hud-action", (e) => {
      const a = e.payload;
      if (a.type === "select-ticket") {
        setTicketSel(a.ticketId);
        setStageView("ticket");
      } else if (a.type === "open-stage") {
        setStageView(a.stage);
      }
    });
    return () => {
      un1.then((f) => f());
      un2.then((f) => f());
    };
  }, []);

  // Les messages d'information disparaissent seuls.
  useEffect(() => {
    if (!s.info) return;
    const t = setTimeout(() => s.setInfo(null), 9000);
    return () => clearTimeout(t);
  }, [s.info]);

  // Racine affichée au centre : feature, ou cycle / pulse / bug posé seul (hiérarchie facultative).
  const ids = new Set(tickets.map((t) => t.id));
  const roots = tickets.filter((t) => !t.parent || !ids.has(t.parent));
  const focused = tickets.find((t) => t.id === focus);
  const fallbackRoot = roots.find((f) => f.status !== "done") ?? roots[roots.length - 1];
  const feature = focused ?? fallbackRoot;
  const pulses = feature ? pulsesUnder(tickets, feature) : [];
  const done = pulses.filter((p) => p.status === "done").length;
  const currentId = run.current?.ticketId ?? run.awaiting;
  const current = tickets.find((t) => t.id === currentId) ?? null;
  const cycle = current?.parent ? tickets.find((t) => t.id === current.parent) : undefined;
  const childFeatures = feature?.type === "flow" ? childrenOf(tickets, feature.id).filter((t) => t.type === "feature") : [];
  const cycles =
    feature?.type === "flow"
      ? [
          ...childrenOf(tickets, feature.id).filter((t) => t.type === "cycle"),
          ...childFeatures.flatMap((f) => childrenOf(tickets, f.id).filter((t) => t.type === "cycle")),
        ]
      : feature?.type === "feature"
        ? childrenOf(tickets, feature.id).filter((t) => t.type === "cycle")
        : [];

  const state: ReactorState = planning
    ? "planning"
    : run.error
      ? "error"
      : run.awaiting
        ? "awaiting"
        : run.current
          ? "running"
          : feature && pulses.length && done === pulses.length
            ? "done"
            : "idle";

  const session = useMemo(() => {
    if (run.current) return sessions.find((x) => x.meta.sessionId === run.current!.sessionId);
    return sessions[sessions.length - 1];
  }, [sessions, run.current]);

  const featureSessions = useMemo(() => {
    const ids = new Set(
      feature
        ? [
            feature.id,
            ...childFeatures.map((t) => t.id),
            ...cycles.map((t) => t.id),
            ...childrenOf(tickets, feature.id).map((t) => t.id),
            ...pulses.map((t) => t.id),
          ]
        : [],
    );
    return sessions.filter((x) => ids.has(x.meta.ticketId));
  }, [sessions, tickets, feature, childFeatures, cycles, pulses]);
  const conflicts = useMemo(() => fileConflicts(featureSessions), [featureSessions]);
  const openEntry = useMemo(() => collectFiles(featureSessions).find((f) => f.path === openFile), [featureSessions, openFile]);

  const sessionTicket = session ? tickets.find((t) => t.id === session.meta.ticketId) : undefined;
  const wfHint = workflowFor(project, sessionTicket);
  const wfBase = useMemo(() => workflowState(session, wfHint), [session, wfHint]);
  const notebook = useNotebook(project, session, wfBase);
  const live = !!(run.current || session?.running);
  const wf = useMemo(() => inferActive(applyJournal(wfBase, notebook.entries.flatMap((e) => (e.cells ? [e.cells] : []))), live), [wfBase, notebook.entries, live]);
  const awaitingTicket = run.awaiting ? tickets.find((t) => t.id === run.awaiting) ?? null : null;
  const failedTicket = run.failedTicketId ? tickets.find((t) => t.id === run.failedTicketId) ?? null : null;
  const failedWfStep = useMemo(
    () => (wf ? [...wf.steps.flat(), ...wf.extras].find((n) => n.status === "failed") ?? null : null),
    [wf],
  );
  const [panel, setPanel] = useState<"flux" | "carnet">("flux");
  const lastNote = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of notebook.entries) if (e.node) m.set(e.node, e.text);
    return m;
  }, [notebook.entries]);
  const agents = useMemo(() => {
    let list = activeNodes(wf);
    if (!list.length && wf && session?.running) {
      const all = [...wf.steps.flat(), ...wf.extras].filter((n) => n.seenAt >= 0);
      const last = all.sort((a, b) => b.seenAt - a.seenAt)[0];
      if (last) list = [last];
    }
    return list.map((n) => ({ name: n.name, status: n.status, opus: n.opus, attempts: n.attempts, note: lastNote.get(n.name) }));
  }, [wf, session?.running, lastNote]);

  const submit = async () => {
    const text = input.trim();
    if (!text) return;
    const cmd = COMMANDS[text.toLowerCase()];
    setInput("");
    if (cmd) return s.command(cmd);
    await s.build(text);
  };

  // Finder : choisit un dossier ; si c'est déjà un projet connu on l'ouvre, sinon on propose de le créer pré-rempli.
  const openFolder = async () => {
    try {
      const dir = await api.pickFolder("Choisis le dossier du projet", project?.repo || undefined);
      if (!dir) return;
      const known = projects.find((p) => p.repo.replace(/\/$/, "") === dir.replace(/\/$/, ""));
      if (known) return s.selectProject(known.slug);
      setFolderDraft(draftFromDetection(await api.detectProject(dir)));
      setModal("new-project");
    } catch (e) {
      s.setError(String(e));
    }
  };

  const promptsGuardRef = useRef<(() => boolean) | null>(null);
  const canLeavePrompts = () => modal !== "prompts" || !promptsGuardRef.current || promptsGuardRef.current();

  const menuHandlerRef = useRef<(id: string) => void>(() => {});
  menuHandlerRef.current = (id: string) => {
    if (
      (id === "settings" ||
        id === "new-project" ||
        id === "open-folder" ||
        (id === "project" && project) ||
        (id === "check" && project) ||
        (id === "map" && project) ||
        id === "multiscreen") &&
      !canLeavePrompts()
    ) {
      return;
    }
    if (id === "settings") setModal("settings");
    else if (id === "new-project") setModal("new-project");
    else if (id === "open-folder") openFolder();
    else if (id === "project" && project) setModal("project");
    else if (id === "check" && project) setModal("check");
    else if (id === "view-files") setStageView("files");
    else if (id === "view-board") setStageView("board");
    else if (id === "view-github") setStageView("github");
    else if (id === "view-forgejo") setStageView("forgejo");
    else if (id === "view-map") setStageView("map");
    else if (id === "map" && project) setModal("map");
    else if (id === "obsidian") s.openInObsidian();
    else if (id === "sessions") api.openSessionsWindow();
    else if (id === "multiscreen") setModal("multiscreen");
    else if (id === "recall-windows") api.recallAllWindows().catch((e) => s.setError(String(e)));
    else if (id === "toggle-voice") {
      setVoiceEnabled(!voice);
      setVoice(!voice);
    }
  };
  useEffect(() => {
    const unlisten = listen<string>("menu-action", (e) => menuHandlerRef.current(e.payload));
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const [pulseAlertsCount, pulseAlertsTitle] = useMemo(() => {
    const list = computePulseAlerts(tickets, s.skills, project);
    return [list.length, list.slice(0, 4).map((a) => `• ${a.title}`).join("\n")];
  }, [tickets, s.skills, project]);

  if (!project) return <Onboarding />;

  const cycleIndex = cycle ? cycles.findIndex((c) => c.id === cycle.id) : -1;
  const space: "tickets" | "exec" | "git" | "pulse" | "config" =
    stageView === "ticket" || stageView === "board"
      ? "tickets"
      : stageView === "workflow" || stageView === "files" || stageView === "terminals"
        ? "exec"
        : stageView === "forgejo" || stageView === "github" || stageView === "map"
          ? "git"
          : stageView === "prompts" || stageView === "skills"
            ? "config"
            : "pulse";
  const isGeneralTab =
    stageView === "board" ||
    stageView === "github" ||
    stageView === "forgejo" ||
    stageView === "map" ||
    stageView === "pulse" ||
    stageView === "prompts" ||
    stageView === "skills";

  return (
    <div className={`hud ${drawerOpen ? "" : "drawer-closed"} ${isGeneralTab ? "general-full" : ""}`}>
      <div className="hud-grid" />

      <header className="hud-top">
        <div
          className="logo"
          style={{ cursor: "pointer" }}
          title="Revenir aux Tickets"
          onClick={() => setStageView("ticket")}
        >
          PULSE<span>DECK</span>
        </div>
        <select data-tuto="project-switch" className="project-switch" value={project.slug} onChange={(e) => (e.target.value === "+" ? setModal("new-project") : e.target.value === "#" ? openFolder() : s.selectProject(e.target.value))}>
          {projects.map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.prefix} · {p.name}
            </option>
          ))}
          <option value="#">📁 Ouvrir un dossier (Finder)…</option>
          <option value="+">+ Nouveau projet…</option>
        </select>
        <nav data-tuto="nav-views" className="top-general-nav" aria-label="Espaces principaux">
          <button
            className={space === "tickets" ? "on" : ""}
            onClick={() => setStageView("ticket")}
            title="Gestion des tickets (Arbre élargi, Fiche et Board)"
          >
            Tickets
          </button>
          <button
            className={space === "exec" ? "on" : ""}
            onClick={() => setStageView("workflow")}
            title="Exécution en direct : Workflow, Fichiers/Graphe et Terminaux"
          >
            {(run.current || run.awaiting) && <span className={`dot ${run.awaiting ? "testing" : "running"}`} style={{ marginRight: 6 }} />}
            Exécution
          </button>
          <button
            className={space === "git" ? "on" : ""}
            onClick={() => setStageView(space === "git" ? stageView : "forgejo")}
            title="Git & Code : Forgejo, GitHub et Carte du code"
          >
            Git &amp; Code
          </button>
          <button
            className={space === "pulse" ? "on" : ""}
            onClick={() => setStageView("pulse")}
            title={pulseAlertsTitle || "Pilotage PULSE : Digest, Meetings, Tokens, Plantages et Calibration"}
          >
            PULSE{pulseAlertsCount > 0 ? ` (${pulseAlertsCount})` : ""}
          </button>
          <button
            className={space === "config" ? "on" : ""}
            onClick={() => setStageView(space === "config" ? stageView : "prompts")}
            title="Prompts IA (Global/Projet) & Skills PULSE en pleine page"
          >
            Prompts &amp; Skills
          </button>
        </nav>
        <span className="spacer" />
        <button
          data-tuto="engine-toggle"
          className={`toggle ${s.settings.engine !== "claude" ? "on" : ""}`}
          title={`Moteur IA : ${engineLabel(s.settings.engine)} — cliquer pour basculer (Claude → AGY → Local)`}
          onClick={() => {
            const order: AiEngine[] = ["claude", "agy", "local"];
            const nextEngine = order[(order.indexOf(s.settings.engine) + 1) % order.length];
            const next = { ...s.settings, engine: nextEngine };
            s.setSettings(next);
            saveSettings(next).catch((e) => s.setError(String(e)));
          }}
        >
          <span className="knob" />
          <span style={{ display: "inline-block", minWidth: "4.8em", textAlign: "left" }}>
            {engineLabel(s.settings.engine, true)}
          </span>
        </button>
        <button
          className={`hud-btn ${modal === "tutorial" ? "on" : ""}`}
          onClick={() => setModal("tutorial")}
          title="Tutoriel pas-à-pas de la page active"
        >
          ? Tuto
        </button>
        <span className="clock">{clock}</span>
      </header>

      {!isGeneralTab && (
      <aside data-tuto="left-tickets" className="hud-left">
        <Tree
          focus={feature?.id ?? null}
          onEdit={setEditing}
          selected={stageView === "ticket" ? ticketSel : null}
          onSelect={(t) => {
            setTicketSel(t.id);
            setStageView("ticket");
          }}
          onCreate={(parent, type) => setCreating({ parent, type })}
          terminals={termByTicket}
          onLaunched={() => setStageView("terminals")}
          onOpenTerminal={(sid) => {
            setTermSel(sid);
            setStageView("terminals");
          }}
        />
        <div className="hud-title muted-title">
          {project.repo ? project.repo.split("/").slice(-2).join("/") : "aucun dossier de code"}
        </div>
      </aside>
      )}

      <main data-tuto="stage-center" className="hud-center">
        {planning && (
          <div className="pulse-activity-bar" role="status" aria-live="polite">
            <span className="pulse-orb" aria-hidden="true" />
            <div className="pulse-activity-body">
              <div className="pulse-activity-head">
                <span className="pulse-activity-tag">PULSE · IA EN COURS</span>
                <span className="pulse-activity-ticket">
                  {planning}
                  {planningTicket ? ` — ${planningTicket.title}` : ""}
                </span>
              </div>
              <div className="pulse-activity-step">
                {planningStep ?? "Découpe en cours…"}
              </div>
            </div>
            <div className="pulse-activity-meta">
              <span>{s.settings.engine === "agy" ? "AGY" : s.settings.engine === "local" ? "Local" : "Claude"}</span>
              <span className="pulse-activity-time">{planTimer}</span>
            </div>
          </div>
        )}
        {(run.activeRuns?.length ?? 0) > 1 && (
          <div className="pulse-activity-bar" role="status" style={{ borderColor: "rgba(34,211,238,0.45)" }}>
            <div className="pulse-activity-body" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="pulse-activity-tag">⚡ {run.activeRuns!.length} CYCLES EN PARALLÈLE</span>
              {run.activeRuns!.map((ar) => (
                <button
                  key={ar.sessionId}
                  type="button"
                  className="hud-btn"
                  style={{ padding: "2px 8px", fontSize: 11 }}
                  onClick={() => {
                    setTicketSel(ar.ticketId);
                    s.setFocus(ar.ticketId);
                    setStageView("workflow");
                  }}
                >
                  {ar.ticketId}
                  {ar.worktree ? " · WT" : ""}
                </button>
              ))}
            </div>
          </div>
        )}
        {awaitingTicket && (
          <div className="hitl-banner" role="alert">
            <div className="hitl-banner-body">
              <div className="hitl-banner-head">
                <span className="hitl-banner-tag">⏸ VALIDATION HUMAINE REQUISE (HITL)</span>
                <span className="hitl-banner-title">
                  {awaitingTicket.id} — {awaitingTicket.title}
                </span>
              </div>
              <div className="hitl-banner-desc">
                {awaitingTicket.promptContract?.doneCriteria
                  ? `À vérifier : ${awaitingTicket.promptContract.doneCriteria}`
                  : "Vérifie les fichiers modifiés et le bilan de l'agent, puis valide pour passer à la suite."}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const msg = hitlReply.trim();
                  if (!msg) return;
                  setHitlReply("");
                  void s.replyToSession(awaitingTicket, msg);
                }}
                style={{ display: "flex", gap: 6, marginTop: 8, alignItems: "center" }}
              >
                <input
                  type="text"
                  value={hitlReply}
                  onChange={(e) => setHitlReply(e.target.value)}
                  placeholder="💬 Répondre directement aux questions de l'agent…"
                  style={{
                    flex: 1,
                    minWidth: 220,
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid rgba(34,211,238,0.35)",
                    background: "rgba(2, 6, 23, 0.65)",
                    color: "var(--ink)",
                    fontSize: 12.5,
                  }}
                />
                <button type="submit" className="hud-btn primary" disabled={!hitlReply.trim()}>
                  Répondre →
                </button>
              </form>
            </div>
            <div className="hitl-banner-actions">
              <button
                type="button"
                className="hud-btn"
                onClick={() => {
                  setTicketSel(awaitingTicket.id);
                  setStageView("ticket");
                }}
              >
                Voir fiche
              </button>
              <button type="button" className="hud-btn" onClick={() => setStageView("files")}>
                Voir fichiers
              </button>
              <button type="button" className="hud-btn primary" onClick={() => s.command("validate")}>
                ✓ VALIDER {run.queue.length ? `(+${run.queue.length})` : ""}
              </button>
              <button type="button" className="hud-btn" onClick={() => s.command("resume")}>
                ⟫ AUTO
              </button>
              <button type="button" className="hud-btn" onClick={() => s.command("retry")}>
                ↻ RETRY
              </button>
              <button type="button" className="hud-btn danger" onClick={() => s.command("stop")}>
                ■ STOP
              </button>
            </div>
          </div>
        )}
        {run.error && (
          <div className="wf-error-banner" role="alert">
            <div className="hitl-banner-body">
              <div className="hitl-banner-head">
                <span className="wf-error-tag">✗ ÉCHEC DU WORKFLOW</span>
                {failedWfStep && <span className="wf-error-step">Étape : {failedWfStep.name}</span>}
                {failedTicket && (
                  <span className="hitl-banner-title">
                    {failedTicket.id} — {failedTicket.title}
                  </span>
                )}
              </div>
              <div className="hitl-banner-desc">{run.error}</div>
            </div>
            <div className="hitl-banner-actions">
              {failedTicket && (
                <>
                  <button
                    type="button"
                    className="hud-btn"
                    onClick={() => {
                      setTicketSel(failedTicket.id);
                      setStageView("ticket");
                    }}
                  >
                    Voir fiche
                  </button>
                  <button
                    type="button"
                    className="hud-btn primary"
                    onClick={() => s.launch(failedTicket, project.mode)}
                  >
                    ↻ RELANCER {failedTicket.id}
                  </button>
                  <button
                    type="button"
                    className="hud-btn"
                    onClick={() => {
                      s.openInTerminal(failedTicket);
                      if (s.settings.terminalApp === "integrated") setStageView("terminals");
                    }}
                  >
                    ⌨ TERMINAL
                  </button>
                </>
              )}
              <button type="button" className="hud-btn" onClick={() => s.command("stop")} title="Fermer l'alerte">
                ✕
              </button>
            </div>
          </div>
        )}
        {space === "exec" && !drawerOpen && (
          <button className="hud-btn drawer-open" onClick={toggleDrawer} title="Afficher le flux et le carnet">
            ◂ FLUX / CARNET
          </button>
        )}
        {space === "exec" && (
        <div className="focus">
          {current ? (
            <>
              <div className="focus-kicker">
                {cycle && cycleIndex >= 0 ? `ÉTAPE ${cycleIndex + 1}/${cycles.length} · ${cycle.title}` : "PULSE"}
              </div>
              <div className="focus-title" onClick={() => setEditing(current)}>
                {current.title}
              </div>
            </>
          ) : feature ? (
            <>
              <div className="focus-kicker">
                {TYPE_LABELS[feature.type].toUpperCase()} {feature.id}
              </div>
              <div className="focus-title" onClick={() => setEditing(feature)}>
                {feature.title}
              </div>
            </>
          ) : null}
          <div className="assistant-line">{line}</div>
        </div>
        )}

        <div className="stage-area">
          {space === "tickets" ? (
            <div className="stage-switch" role="tablist" aria-label="Vue Tickets">
              <button
                role="tab"
                aria-selected={stageView === "ticket"}
                className={stageView === "ticket" ? "on" : ""}
                onClick={() => setStageView("ticket")}
              >
                Arbre &amp; Fiche
              </button>
              <button
                role="tab"
                aria-selected={stageView === "board"}
                className={stageView === "board" ? "on" : ""}
                onClick={() => setStageView("board")}
              >
                Board
              </button>
            </div>
          ) : space === "exec" ? (
            <div className="stage-switch" role="tablist" aria-label="Vue Exécution">
              <button
                role="tab"
                aria-selected={stageView === "workflow"}
                className={stageView === "workflow" ? "on" : ""}
                onClick={() => setStageView("workflow")}
              >
                Workflow
              </button>
              <button
                role="tab"
                aria-selected={stageView === "files"}
                className={stageView === "files" ? "on" : ""}
                onClick={() => setStageView("files")}
              >
                Fichiers &amp; Graphe
              </button>
              <button
                role="tab"
                aria-selected={stageView === "terminals"}
                className={stageView === "terminals" ? "on" : ""}
                onClick={() => setStageView("terminals")}
              >
                Terminaux
              </button>
              {(stageView === "workflow" || stageView === "terminals") && (
                <button
                  className="stage-detach-btn"
                  title="Détacher cette vue dans une fenêtre séparée (multi-écran)"
                  onClick={() => {
                    const id = stageView as PanelId;
                    detachPanel(id).catch((e) => s.setError(String(e)));
                  }}
                >
                  ↗
                </button>
              )}
            </div>
          ) : space === "git" ? (
            <div className="stage-switch general-detach" role="tablist" aria-label="Git et Code">
              <button
                role="tab"
                aria-selected={stageView === "forgejo"}
                className={stageView === "forgejo" ? "on" : ""}
                onClick={() => setStageView("forgejo")}
              >
                Forgejo
              </button>
              <button
                role="tab"
                aria-selected={stageView === "github"}
                className={stageView === "github" ? "on" : ""}
                onClick={() => setStageView("github")}
              >
                GitHub
              </button>
              <button
                role="tab"
                aria-selected={stageView === "map"}
                className={stageView === "map" ? "on" : ""}
                onClick={() => setStageView("map")}
              >
                Carte du code
              </button>
              <button
                className="stage-detach-btn"
                title="Détacher cette vue dans une fenêtre séparée (multi-écran)"
                onClick={() => {
                  const id = stageView as PanelId;
                  detachPanel(id).catch((e) => s.setError(String(e)));
                }}
              >
                ↗
              </button>
            </div>
          ) : space === "config" ? (
            <div className="stage-switch general-detach" role="tablist" aria-label="Prompts et Skills">
              <button
                role="tab"
                aria-selected={stageView === "prompts"}
                className={stageView === "prompts" ? "on" : ""}
                onClick={() => setStageView("prompts")}
              >
                Prompts (Global / Projet)
              </button>
              <button
                role="tab"
                aria-selected={stageView === "skills"}
                className={stageView === "skills" ? "on" : ""}
                onClick={() => setStageView("skills")}
              >
                Skills PULSE ({s.skills.length})
              </button>
            </div>
          ) : (
            <div className="stage-switch general-detach">
              <button
                className="stage-detach-btn"
                title="Détacher cette vue dans une fenêtre séparée (multi-écran)"
                onClick={() => {
                  const id = stageView as PanelId;
                  detachPanel(id).catch((e) => s.setError(String(e)));
                }}
              >
                ↗
              </button>
            </div>
          )}

          {stageView === "files" && conflicts.length > 0 && (
            <div className="conflict-alert" role="alert">
              <div className="ca-head">⚠ CONFLIT · même fichier modifié par plusieurs pulses</div>
              {conflicts.map((c) => (
                <div key={c.path} className="ca-row" title={c.path}>
                  <b>{c.path.split("/").pop()}</b>
                  <span>{c.tickets.join(" · ")}</span>
                </div>
              ))}
            </div>
          )}
          {stageView === "files" ? (
            <>
              {feature && (
                <Graph
                  feature={feature}
                  tickets={tickets}
                  sessions={featureSessions}
                  currentId={currentId ?? null}
                  agents={session?.running ? agents : []}
                  onOpen={(t) => {
                    setTicketSel(t.id);
                    setStageView("ticket");
                  }}
                  onOpenFile={setOpenFile}
                  core={
              <div
                className={`core-slot ${""}`}
                onClick={() => {
                  if (!feature) return;
                  setTicketSel(feature.id);
                  setStageView("ticket");
                }}
              >
                <Reactor
                  state={state}
                  progress={pulses.length ? done / pulses.length : 0}
                  label={state === "planning" ? "…" : pulses.length ? `${done}/${pulses.length}` : "◇"}
                  sub={state === "planning" ? "planification" : pulses.length ? "pulses" : undefined}
                />
              </div>
                  }
                />
              )}
              {!feature && (
              <div className={`core-slot ${feature ? "" : "alone"}`} onClick={() => feature && setEditing(feature)}>
                <Reactor
                  state={state}
                  progress={pulses.length ? done / pulses.length : 0}
                  label={state === "planning" ? "…" : pulses.length ? `${done}/${pulses.length}` : "◇"}
                  sub={state === "planning" ? "planification" : pulses.length ? "pulses" : undefined}
                />
              </div>
              )}
              {feature && (
                <div className="legend">
                  <span><i className="lg flow tier-feature" style={{ background: "#38bdf8" }} /> flow → feature</span>
                  <span><i className="lg flow tier-cycle" /> feature → cycle</span>
                  <span><i className="lg flow tier-pulse" /> cycle → pulse</span>
                  <span><i className="lg flow tier-file" /> pulse → fichier</span>
                  <span><i className="lg flow tier-active" /> agent au travail</span>
                  <span><i className="lg flow tier-conflict" /> conflit</span>
                  <span><i className="lg file" /> fichier lu</span>
                  <span><i className="lg file write" /> fichier modifié (clic = diff)</span>
                  <span><i className="lg note" /> note du cerveau</span>
                  <span><i className="lg link" /> lien entre tickets</span>
                </div>
              )}
              {openEntry && (
                <div className="file-drawer">
                  <FileViewer file={openEntry} onClose={() => setOpenFile(null)} />
                </div>
              )}
            </>
          ) : stageView === "terminals" ? (
            <TerminalsView sessions={sessions} tickets={tickets} selected={termSel} engine={s.settings.engine} onSelect={setTermSel} onOpen={s.openBlankTerminal} />
          ) : stageView === "ticket" ? (
            <TicketsView
              ticket={(ticketsDemo ? DEMO_TICKETS : tickets).find((t) => t.id === ticketSel) ?? feature ?? null}
              tickets={ticketsDemo ? DEMO_TICKETS : tickets}
              sessions={sessions}
              project={project}
              onSelect={setTicketSel}
              onEdit={setEditing}
              onOpenPulse={() => setStageView("pulse")}
              onOpenExec={() => setStageView("workflow")}
              onOpenGit={() => setStageView("forgejo")}
              onOpenConfig={(sub) => setStageView(sub)}
            />
          ) : stageView === "board" ? (
            <TicketsBoardView
              tickets={ticketsDemo ? DEMO_TICKETS : tickets}
              demo={ticketsDemo}
              onToggleDemo={() => {
                setTicketsDemo((v) => {
                  if (v && ticketSel?.startsWith("DEMO-")) setTicketSel(null);
                  return !v;
                });
              }}
              onSelectTicket={(id) => {
                setTicketSel(id);
                setStageView("ticket");
              }}
              onEditTicket={setEditing}
              onOpenMap={() => setModal("map")}
              onCreateTicket={(type) => setCreating({ parent: null, type })}
            />
          ) : stageView === "github" ? (
            <GithubView repo={project?.repo ?? ""} project={project} settings={s.settings} />
          ) : stageView === "forgejo" ? (
            <ForgejoView project={project} settings={s.settings} onOpenSettings={() => setModal("settings-forge")} />
          ) : stageView === "map" ? (
            <CodeMapView project={project} settings={s.settings} />
          ) : stageView === "prompts" ? (
            <PromptsModal key={project.slug} project={project} inline onClose={() => s.setInfo("Prompts enregistrés.")} />
          ) : stageView === "skills" ? (
            <SkillsRegistryModal inline onClose={() => setStageView("ticket")} />
          ) : stageView === "pulse" ? (
            <PulseFlowView
              focusFeatureId={feature?.id ?? null}
              onSelectFeature={(id) => s.setFocus(id)}
              onEditTicket={setEditing}
              onOpenSkills={() => setStageView("skills")}
              onOpenTutorial={() => setModal("tutorial")}
            />
          ) : (
            <WorkflowMap
              wf={wf}
              notes={lastNote}
              awaiting={!!run.awaiting}
              validated={current?.status === "done"}
              current={current ?? cycle ?? null}
              tickets={tickets}
              maxParallel={project?.maxParallel ?? 2}
              onOpenTicket={(t) => {
                setTicketSel(t.id);
                setStageView("ticket");
              }}
            />
          )}
        </div>

        {space === "exec" && (
        <div data-tuto="command-bar" className="command-zone">
          {stageView !== "terminals" && wf && wf.steps.length + wf.extras.length > 0 && (
            <WorkflowTrack wf={wf} notes={lastNote} awaiting={!!run.awaiting} validated={current?.status === "done"} />
          )}
          {(run.awaiting || run.error || run.current) && (
            <div className="chips">
              {run.awaiting && (
                <>
                  <button className="hud-btn primary" onClick={() => s.command("validate")}>
                    ✓ VALIDER {run.queue.length ? "ET CONTINUER" : ""}
                  </button>
                  <button className="hud-btn" onClick={() => s.command("resume")}>
                    ⟫ VALIDER ET PASSER EN AUTO
                  </button>
                  <button className="hud-btn" onClick={() => s.command("retry")}>
                    ↻ RELANCER
                  </button>
                </>
              )}
              {run.current && project.mode === "auto" && run.mode === "auto" && (
                <button className="hud-btn" onClick={() => s.command("pause")}>
                  ❚❚ PAUSE APRÈS CETTE PULSE
                </button>
              )}
              {run.current && run.mode === "human" && <span className="faint">Pause prévue après cette pulse.</span>}
              {run.error && current && (
                <button className="hud-btn" onClick={() => s.openInTerminal(current)}>
                  ↻ RELANCER {current.id}
                </button>
              )}
              {(run.current || run.awaiting) && (
                <button className="hud-btn danger" onClick={() => s.command("stop")}>
                  ■ STOP
                </button>
              )}
            </div>
          )}
          {stageView !== "terminals" && (
          <div className={`command ${planning ? "busy" : ""}`}>
            <span className="prompt-mark">›</span>
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              disabled={!!planning}
              placeholder={planning ? "L'IA prépare le plan…" : "Que construit-on ?  ex. « ajoute un système d'inventaire avec sauvegarde »"}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <button className="hud-btn primary" disabled={!input.trim() || !!planning} onClick={submit}>
              EXÉCUTER
            </button>
          </div>
          )}
        </div>
        )}
      </main>

      {!isGeneralTab && drawerOpen && (
      <aside data-tuto="right-panel" className="hud-right">
        <div className="hud-title tabs">
          <button onClick={toggleDrawer} title="Masquer le flux et le carnet">▸</button>
          <button className={panel === "flux" ? "on" : ""} onClick={() => setPanel("flux")}>
            FLUX {session ? `· ${session.meta.ticketId}` : ""}
          </button>
          <button className={panel === "carnet" ? "on" : ""} onClick={() => setPanel("carnet")}>
            CARNET {notebook.entries.length ? `· ${notebook.entries.length}` : ""}
          </button>
          {session?.running && <span className="live-dot" />}
          <span className="spacer" />
          <button
            className="drawer-detach-btn"
            title="Détacher Flux & Carnet sur un autre écran"
            onClick={() => {
              detachPanel("flux")
                .then(() => {
                  if (drawerOpen) toggleDrawer();
                })
                .catch((e) => s.setError(String(e)));
            }}
          >
            ↗
          </button>
        </div>
        {panel === "flux" ? (
          session ? (
            <SessionLog lines={session.lines} />
          ) : (
            <div className="faint">Le flux de la session apparaîtra ici.</div>
          )
        ) : (
          <div className="carnet">
            <div className="faint carnet-path">{notebook.path ?? `En attente du carnet du run (${notebook.pattern}). Motif réglable dans ⚙.`}</div>
            <CarnetView entries={notebook.entries} />
          </div>
        )}
      </aside>
      )}

      {cliWarn && dismissedCliWarnKey !== cliWarn.key && !s.error && (
        <CliWarningBanner
          warning={cliWarn}
          onOpenSettings={() => setModal("settings-engine")}
          onRecheck={() => s.recheckCli()}
          onSwitchEngine={(eng) => {
            const next = { ...s.settings, engine: eng };
            s.setSettings(next);
            saveSettings(next).catch((e) => s.setError(String(e)));
          }}
          onDismiss={() => setDismissedCliWarnKey(cliWarn.key)}
        />
      )}
      {s.info && !s.error && (
        <div className="hud-info" onClick={() => s.setInfo(null)}>
          <span className="pre">{s.info}</span>
        </div>
      )}
      {s.error && (
        <div className="hud-error" onClick={() => s.setError(null)}>
          <span className="pre">{s.error}</span>
          <span className="faint">cliquer pour fermer</span>
        </div>
      )}

      {creating && (
        <NewTicketModal
          type={creating.type}
          parent={creating.parent}
          onClose={() => setCreating(null)}
          onCreated={(t) => !t.parent && s.setFocus(t.id)}
        />
      )}
      {editing && <TicketModal ticket={editing} onClose={() => setEditing(null)} />}
      {(modal === "project" || modal === "check") && (
        <ProjectModal initial={project} autoCheck={modal === "check"} onClose={() => setModal(null)} onSettings={() => setModal("settings")} />
      )}
      {modal === "new-project" && (
        <ProjectModal
          draft={folderDraft?.project}
          detected={folderDraft?.summary}
          onClose={() => {
            setModal(null);
            setFolderDraft(null);
          }}
        />
      )}
      {(modal === "settings" || modal === "settings-engine" || modal === "settings-forge") && (
        <SettingsModal
          initialTab={modal === "settings-engine" ? "engine" : modal === "settings-forge" ? "forge" : "vault"}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "map" && <TicketsMapModal onClose={() => setModal(null)} onFocusFeature={(id) => s.setFocus(id)} onOpenTicket={setEditing} />}
      {modal === "multiscreen" && <MultiscreenModal onClose={() => setModal(null)} />}
      {modal === "skills" && <SkillsRegistryModal onClose={() => setModal(null)} />}
      {modal === "prompts" && (
        <PromptsModal key={project.slug} project={project} guardCloseRef={promptsGuardRef} onClose={() => setModal(null)} />
      )}
      {modal === "tutorial" && (
        <PageTutorialModal
          initialPage={
            (stageView === "board" || stageView === "github" || stageView === "map" || stageView === "pulse"
              ? stageView
              : "main") as TutorialPageId
          }
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

function CliWarningBanner({
  warning,
  onOpenSettings,
  onRecheck,
  onSwitchEngine,
  onDismiss,
  inline = false,
}: {
  warning: CliWarning;
  onOpenSettings: () => void;
  onRecheck: () => void;
  onSwitchEngine?: (engine: AiEngine) => void;
  onDismiss?: () => void;
  inline?: boolean;
}) {
  return (
    <div className={inline ? "hud-warn inline" : "hud-warn"} role="alert">
      <div className="hud-warn-head">
        <strong>⚠ {warning.title}</strong>
        {onDismiss && (
          <button type="button" className="hud-warn-close" onClick={onDismiss} title="Masquer cet avertissement">
            ✕
          </button>
        )}
      </div>
      <div className="hud-warn-detail">{warning.detail}</div>
      <div className="hud-warn-actions">
        {warning.fallbackEngine && onSwitchEngine && (
          <button type="button" onClick={() => onSwitchEngine(warning.fallbackEngine!)}>
            Basculer vers {warning.fallbackEngine === "agy" ? "Antigravity (agy)" : "Claude Code (claude)"}
          </button>
        )}
        <button type="button" onClick={onOpenSettings}>
          ⚙ Réglages CLI
        </button>
        <button type="button" onClick={onRecheck}>
          Recontrôler
        </button>
      </div>
    </div>
  );
}

/** Premier lancement : on choisit le dossier du projet dans le Finder, le reste est détecté. */
function Onboarding() {
  const s = useStore();
  const [name, setName] = useState("");
  const [draft, setDraft] = useState<{ project: Project; summary: string[] } | null>(null);
  const [repo, setRepo] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const cliWarn = cliWarningFor(s.cliStatus, s.settings);
  const pick = async () => {
    try {
      const dir = await api.pickFolder("Choisis le dossier de ton projet");
      if (!dir) return;
      const d = draftFromDetection(await api.detectProject(dir));
      setDraft(d);
      setName(d.project.name);
      setRepo(d.project.repo);
    } catch (e) {
      s.setError(String(e));
    }
  };
  const create = async () => {
    if (!name.trim()) return;
    const slug = slugify(name);
    const base: Project = draft?.project ?? {
      slug: "", name: "", prefix: (name.replace(/[^A-Za-z]/g, "").slice(0, 3) || "PD").toUpperCase(), repo: "",
      mode: "auto", permissionMode: "acceptEdits", workflow: "wf-pulse", notebook: "", ticketsCsv: "", body: "",
    };
    await saveProject({ ...base, slug, name: name.trim(), repo: repo.trim() });
    await s.reloadProjects();
    s.selectProject(slug);
  };
  return (
    <div className="hud onboarding">
      <div className="hud-grid" />
      <Reactor state="idle" progress={0} label="◇" />
      <div className="focus">
        <div className="focus-kicker">INITIALISATION</div>
        <div className="focus-title">Sur quel projet travaille-t-on ?</div>
      </div>
      <div className="onboard-form">
        {cliWarn && (
          <CliWarningBanner
            inline
            warning={cliWarn}
            onOpenSettings={() => setShowSettings(true)}
            onRecheck={() => s.recheckCli()}
            onSwitchEngine={(eng) => {
              const next = { ...s.settings, engine: eng };
              s.setSettings(next);
              saveSettings(next).catch((e) => s.setError(String(e)));
            }}
          />
        )}
        <button className="hud-btn primary" onClick={pick}>
          📁 CHOISIR LE DOSSIER DANS LE FINDER
        </button>
        {draft && (
          <div className="detected">
            Détecté : {draft.summary.map((x) => (
              <span key={x} className="chip">{x}</span>
            ))}
          </div>
        )}
        <input placeholder="Nom du projet" value={name} onChange={(e) => setName(e.target.value)} />
        <input
          placeholder="Dossier du code (ou tape le chemin)"
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
        />
        <button className="hud-btn" disabled={!name.trim()} onClick={create}>
          INITIALISER
        </button>
      </div>
      {showSettings && <SettingsModal initialTab="engine" onClose={() => setShowSettings(false)} />}
    </div>
  );
}
