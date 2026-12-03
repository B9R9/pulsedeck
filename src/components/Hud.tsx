import { CarnetView } from "./CarnetView";
import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "../lib/api";
import { useStore } from "../lib/store";
import type { AiEngine, Project, Ticket, TicketType } from "../lib/types";
import { cliWarningFor, type CliWarning } from "../lib/configCheck";
import { childrenOf, draftFromDetection, pulsesUnder, saveProject, saveSettings, slugify } from "../lib/vault";
import { setVoiceEnabled, voiceEnabled } from "../lib/voice";
import { NewTicketModal, ProjectModal, SettingsModal, TicketModal, TicketsMapModal } from "./Modals";
import { MultiscreenModal } from "./MultiscreenModal";
import { detachPanel, useMultiscreen, type HudActionPayload, type PanelId } from "../lib/multiscreen";
import { Graph, fileConflicts } from "./Graph";
import { DEMO_TICKETS, FileViewer, collectFiles, demoSession } from "./FilesView";
import { Reactor, type ReactorState } from "./Reactor";
import { SessionLog } from "./SessionLog";
import { useSessions } from "./Sessions";
import { WorkflowTrack } from "./WorkflowTrack";
import { WorkflowMap } from "./WorkflowMap";
import { Tree } from "./Tree";
import { TicketsView } from "./TicketsView";
import { TicketsBoardView } from "./TicketsBoardView";
import { TerminalsView } from "./TerminalsView";
import { GithubView } from "./GithubView";
import { CodeMapView } from "./CodeMapView";
import { PageTutorialModal, type TutorialPageId } from "./PageTutorialModal";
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
  const { project, projects, tickets, run, planning, focus } = s;
  const sessions = useSessions();
  const clock = useClock();
  const line = useAssistantLine();
  const [input, setInput] = useState("");
  const [editing, setEditing] = useState<Ticket | null>(null);
  const [creating, setCreating] = useState<{ parent: string | null; type: TicketType } | null>(null);
  const [modal, setModal] = useState<"project" | "check" | "new-project" | "settings" | "settings-engine" | "map" | "multiscreen" | "tutorial" | null>(null);
  const ms = useMultiscreen();
  const [dismissedCliWarnKey, setDismissedCliWarnKey] = useState<string | null>(null);
  const cliWarn = cliWarningFor(s.cliStatus, s.settings);
  const [voice, setVoice] = useState(voiceEnabled());
  const [stageView, setStageView] = useState<"files" | "workflow" | "terminals" | "ticket" | "board" | "github" | "map">("files");
  const [demo, setDemo] = useState<TicketType | null>(null);
  const [demoMenu, setDemoMenu] = useState(false);
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [folderDraft, setFolderDraft] = useState<{ project: Project; summary: string[] } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [ticketSel, setTicketSel] = useState<string | null>(null);
  const [termSel, setTermSel] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(() => {
    try {
      return localStorage.getItem("pulsesdeck.drawer") !== "0";
    } catch {
      return true;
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
  // Démo : arbre factice, centre = premier ticket du type choisi.
  const gt = demo ? DEMO_TICKETS : tickets;
  const demoCenter = demo ? DEMO_TICKETS.find((t) => t.type === demo) : undefined;
  const feature = demoCenter ?? focused ?? fallbackRoot;
  const pulses = feature ? pulsesUnder(gt, feature) : [];
  const done = pulses.filter((p) => p.status === "done").length;
  const currentId = run.current?.ticketId ?? run.awaiting;
  const current = tickets.find((t) => t.id === currentId) ?? null;
  const cycle = current?.parent ? tickets.find((t) => t.id === current.parent) : undefined;
  const cycles = feature?.type === "feature" ? childrenOf(gt, feature.id).filter((t) => t.type === "cycle") : [];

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

  const status = {
    idle: "EN VEILLE",
    planning: "PLANIFICATION",
    running: "EXÉCUTION",
    awaiting: "EN ATTENTE DE VALIDATION",
    error: "INTERVENTION REQUISE",
    done: "MISSION ACCOMPLIE",
  }[state];

  const session = useMemo(() => {
    if (run.current) return sessions.find((x) => x.meta.sessionId === run.current!.sessionId);
    return sessions[sessions.length - 1];
  }, [sessions, run.current]);

  const featureSessions = useMemo(() => {
    const ids = new Set(feature ? [feature.id, ...childrenOf(gt, feature.id).map((t) => t.id), ...pulses.map((t) => t.id)] : []);
    if (demo && feature) return (pulses.length ? pulses : [feature]).map((p, i) => demoSession(p.id, i));
    return sessions.filter((x) => ids.has(x.meta.ticketId));
  }, [sessions, gt, feature, pulses, demo]);
  const conflicts = useMemo(() => fileConflicts(featureSessions), [featureSessions]);
  const openEntry = useMemo(() => collectFiles(featureSessions).find((f) => f.path === openFile), [featureSessions, openFile]);

  const sessionTicket = session ? tickets.find((t) => t.id === session.meta.ticketId) : undefined;
  const wfHint = workflowFor(project, sessionTicket);
  const wfBase = useMemo(() => workflowState(session, wfHint), [session, wfHint]);
  const notebook = useNotebook(project, session, wfBase);
  const live = !!(run.current || session?.running);
  const wf = useMemo(() => inferActive(applyJournal(wfBase, notebook.entries.flatMap((e) => (e.cells ? [e.cells] : []))), live), [wfBase, notebook.entries, live]);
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

  const menuHandlerRef = useRef<(id: string) => void>(() => {});
  menuHandlerRef.current = (id: string) => {
    if (id === "settings") setModal("settings");
    else if (id === "new-project") setModal("new-project");
    else if (id === "open-folder") openFolder();
    else if (id === "project" && project) setModal("project");
    else if (id === "check" && project) setModal("check");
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

  if (!project) return <Onboarding />;

  const cycleIndex = cycle ? cycles.findIndex((c) => c.id === cycle.id) : -1;

  const isGeneralTab = stageView === "board" || stageView === "github" || stageView === "map";

  return (
    <div className={`hud ${drawerOpen ? "" : "drawer-closed"} ${isGeneralTab ? "general-full" : ""}`}>
      <div className="hud-grid" />

      <header className="hud-top">
        <div
          className="logo"
          style={{ cursor: isGeneralTab ? "pointer" : undefined }}
          title={isGeneralTab ? "Revenir à la vue principale" : undefined}
          onClick={() => isGeneralTab && setStageView("files")}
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
        <span className={`status-tag ${state}`}>{status}</span>
        <nav data-tuto="nav-views" className="top-general-nav" aria-label="Vues générales du projet">
          <button
            className={stageView === "board" ? "on" : ""}
            onClick={() => setStageView(stageView === "board" ? "files" : "board")}
            title="Vue globale des tickets et de leurs statuts (recliquer pour fermer)"
          >
            Tickets
          </button>
          <button
            className={stageView === "github" ? "on" : ""}
            onClick={() => setStageView(stageView === "github" ? "files" : "github")}
            title="Veille GitHub : PRs et branches du dépôt (recliquer pour fermer)"
          >
            GitHub
          </button>
          <button
            className={stageView === "map" ? "on" : ""}
            onClick={() => setStageView(stageView === "map" ? "files" : "map")}
            title="Carte 3D du code, exploration et fonctions clefs (recliquer pour fermer)"
          >
            Carte
          </button>
        </nav>
        <span className="spacer" />
        <button
          data-tuto="engine-toggle"
          className={`toggle ${s.settings.engine === "agy" ? "on" : ""}`}
          title={`Moteur IA : ${s.settings.engine === "agy" ? "Antigravity (agy)" : "Claude Code (claude)"} — cliquer pour basculer`}
          onClick={() => {
            const next = { ...s.settings, engine: (s.settings.engine === "agy" ? "claude" : "agy") as "claude" | "agy" };
            s.setSettings(next);
            saveSettings(next).catch((e) => s.setError(String(e)));
          }}
        >
          <span className="knob" />
          <span style={{ display: "inline-block", minWidth: "4.8em", textAlign: "left" }}>
            {s.settings.engine === "agy" ? "AGY" : "CLAUDE"}
          </span>
        </button>
        <button
          data-tuto="auto-toggle"
          className={`toggle ${project.mode === "auto" ? "on" : ""}`}
          title="Auto : les pulses s'enchaînent. Désactivé : je m'arrête après chaque pulse pour ta validation."
          onClick={async () => {
            const mode = project.mode === "auto" ? "human" : "auto";
            await saveProject({ ...project, mode });
            await s.reloadProjects();
            if (run.current || run.awaiting) s.command(mode === "auto" ? "resume" : "pause");
          }}
        >
          <span className="knob" /> AUTO
        </button>
        <button
          data-tuto="multiscreen-btn"
          className={`hud-btn ms-top-btn ${ms.detachedCount > 0 ? "on" : ""}`}
          onClick={() => setModal("multiscreen")}
          title={`Gestion multi-écran (${ms.monitors.length} ${ms.monitors.length > 1 ? "écrans" : "écran"}, ${ms.detachedCount} détachée${ms.detachedCount > 1 ? "s" : ""})`}
        >
          ⊞ Écrans{ms.monitors.length > 1 ? ` (${ms.monitors.length})` : ""}
          {ms.detachedCount > 0 ? ` · ${ms.detachedCount}` : ""}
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
        {!isGeneralTab && !drawerOpen && (
          <button className="hud-btn drawer-open" onClick={toggleDrawer} title="Afficher le flux et le carnet">
            ◂ FLUX / CARNET
          </button>
        )}
        {!isGeneralTab && (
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
          {!isGeneralTab ? (
          <div className="stage-switch" role="tablist" aria-label="Vues spécifiques au ticket">
            <button
              role="tab"
              aria-selected={stageView === "files"}
              className={stageView === "files" ? "on" : ""}
              onClick={() => setStageView("files")}
              title="Arbre du ticket au centre, fichiers touchés, diff et fichier complet"
            >
              Fichiers
            </button>
            <button
              role="tab"
              aria-selected={stageView === "workflow"}
              className={stageView === "workflow" ? "on" : ""}
              onClick={() => setStageView("workflow")}
              title="Carte du workflow et des agents"
            >
              Workflow
            </button>
            <button
              role="tab"
              aria-selected={stageView === "terminals"}
              className={stageView === "terminals" ? "on" : ""}
              onClick={() => setStageView("terminals")}
              title="Terminaux ouverts et leur activité"
            >
              Terminaux
            </button>
            <button
              role="tab"
              aria-selected={stageView === "ticket"}
              className={stageView === "ticket" ? "on" : ""}
              onClick={() => setStageView("ticket")}
              title="Fiche du ticket sélectionné, parents, liens et session"
            >
              Ticket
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
              <button
                className="stage-close-btn"
                title="Fermer cette vue et revenir à la page principale"
                onClick={() => setStageView("files")}
              >
                ✕ Fermer
              </button>
            </div>
          )}

          {stageView === "files" && feature && (
            <div className="files-demo-wrap">
              <button className={`wf-demo-btn files-demo ${demo ? "on" : ""}`} onClick={() => { if (demo) { setDemo(null); setOpenFile(null); } else setDemoMenu(!demoMenu); }}>
                {demo ? "■ Quitter démo" : "▶ Démo"}
              </button>
              {demoMenu && !demo && (
                <div className="demo-menu">
                  {(["feature", "cycle", "pulse"] as TicketType[]).map((k) => (
                    <button key={k} className="wf-demo-btn" onClick={() => { setDemo(k); setDemoMenu(false); setOpenFile(null); }}>
                      {TYPE_LABELS[k]}
                    </button>
                  ))}
                </div>
              )}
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
                  tickets={gt}
                  sessions={featureSessions}
                  currentId={currentId ?? null}
                  agents={session?.running ? agents : []}
                  onOpen={(t) => {
                    if (demo) return;
                    setTicketSel(t.id);
                    setStageView("ticket");
                  }}
                  onOpenFile={setOpenFile}
                  core={
              <div
                className={`core-slot ${""}`}
                onClick={() => {
                  if (!feature || demo) return;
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
              <div className={`core-slot ${feature ? "" : "alone"}`} onClick={() => feature && !demo && setEditing(feature)}>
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
            <TicketsView ticket={tickets.find((t) => t.id === ticketSel) ?? null} tickets={tickets} sessions={sessions} project={project} onSelect={setTicketSel} onEdit={setEditing} />
          ) : stageView === "board" ? (
            <TicketsBoardView
              tickets={tickets}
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
          ) : stageView === "map" ? (
            <CodeMapView project={project} settings={s.settings} />
          ) : (
            <WorkflowMap
              wf={wf}
              notes={lastNote}
              awaiting={!!run.awaiting}
              validated={current?.status === "done"}
              current={current ?? null}
            />
          )}
        </div>

        {!isGeneralTab && (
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
      {(modal === "settings" || modal === "settings-engine") && (
        <SettingsModal initialTab={modal === "settings-engine" ? "engine" : "vault"} onClose={() => setModal(null)} />
      )}
      {modal === "map" && <TicketsMapModal onClose={() => setModal(null)} onFocusFeature={(id) => s.setFocus(id)} onOpenTicket={setEditing} />}
      {modal === "multiscreen" && <MultiscreenModal onClose={() => setModal(null)} />}
      {modal === "tutorial" && (
        <PageTutorialModal
          initialPage={
            (stageView === "board" || stageView === "github" || stageView === "map"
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
