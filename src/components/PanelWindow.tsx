import { useEffect, useMemo, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { api } from "../lib/api";
import {
  PANEL_BY_ID,
  useMultiscreen,
  type HudActionPayload,
  type HudSyncPayload,
  type PanelId,
} from "../lib/multiscreen";
import { useNotebook } from "../lib/notebook";
import { applyJournal, inferActive, workflowFor, workflowState } from "../lib/workflow";
import { CarnetView } from "./CarnetView";
import { CodeMapView } from "./CodeMapView";
import { GithubView } from "./GithubView";
import { SessionLog } from "./SessionLog";
import { RunnerBar, useSessions } from "./Sessions";
import { TerminalsView } from "./TerminalsView";
import { TicketsBoardView } from "./TicketsBoardView";
import { WorkflowMap } from "./WorkflowMap";
import { WorkflowTrack } from "./WorkflowTrack";

function useHudSync() {
  const [sync, setSync] = useState<HudSyncPayload | null>(null);
  useEffect(() => {
    const un = listen<HudSyncPayload>("hud-sync", (e) => setSync(e.payload));
    emit("hud-sync-request").catch(() => {});
    return () => {
      un.then((f) => f());
    };
  }, []);
  return sync;
}

function sendAction(action: HudActionPayload) {
  emit("hud-action", action).catch(() => {});
}

export function PanelWindow({ panelId }: { panelId: Exclude<PanelId, "sessions"> }) {
  const def = PANEL_BY_ID[panelId];
  const sync = useHudSync();
  const sessions = useSessions();
  const { monitors, windows } = useMultiscreen();
  const [termSel, setTermSel] = useState<string | null>(null);
  const [fluxTab, setFluxTab] = useState<"split" | "flux" | "carnet">("split");

  const project = sync?.project ?? null;
  const tickets = sync?.tickets ?? [];
  const run = sync?.run ?? null;
  const settings = sync?.settings ?? {
    engine: "claude" as const,
    claudePath: "",
    agyPath: "",
    terminalApp: "integrated" as const,
    terminalGroup: "project" as const,
    terminalFocus: true,
    terminalAutoClose: false,
  };

  const session = useMemo(() => {
    if (run?.current) return sessions.find((x) => x.meta.sessionId === run.current!.sessionId);
    return sessions[sessions.length - 1];
  }, [sessions, run?.current]);

  const currentId = run?.current?.ticketId ?? run?.awaiting ?? null;
  const current = tickets.find((t) => t.id === currentId) ?? null;
  const sessionTicket = session ? tickets.find((t) => t.id === session.meta.ticketId) : undefined;
  const wfHint = workflowFor(project, sessionTicket);
  const wfBase = useMemo(() => workflowState(session, wfHint), [session, wfHint]);
  const notebook = useNotebook(project, session, wfBase);
  const live = !!(run?.current || session?.running);
  const wf = useMemo(
    () =>
      inferActive(
        applyJournal(
          wfBase,
          notebook.entries.flatMap((e) => (e.cells ? [e.cells] : [])),
        ),
        live,
      ),
    [wfBase, notebook.entries, live],
  );
  const lastNote = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of notebook.entries) if (e.node) m.set(e.node, e.text);
    return m;
  }, [notebook.entries]);

  const selfWin = windows.find((w) => w.label === def.windowLabel);
  const currentMonitor = selfWin?.monitorIndex ?? 0;

  useEffect(() => {
    document.title = project ? `${def.title} · ${project.name}` : def.title;
  }, [def.title, project?.name]);

  return (
    <div className="panel-window">
      <header className="panel-win-header">
        <div className="logo">
          PULSE<span>DECK</span>
        </div>
        <span className="panel-win-badge">{def.label}</span>
        {project && (
          <span className="panel-win-project">
            {project.prefix} · {project.name}
          </span>
        )}
        {session?.running && <span className="live-dot" title="Session en cours" />}
        <span className="spacer" />
        {panelId === "flux" && (
          <div className="panel-win-subtabs">
            <button className={fluxTab === "split" ? "on" : ""} onClick={() => setFluxTab("split")}>
              Côte à côte
            </button>
            <button className={fluxTab === "flux" ? "on" : ""} onClick={() => setFluxTab("flux")}>
              Flux
            </button>
            <button className={fluxTab === "carnet" ? "on" : ""} onClick={() => setFluxTab("carnet")}>
              Carnet {notebook.entries.length ? `(${notebook.entries.length})` : ""}
            </button>
          </div>
        )}
        {monitors.length > 1 && (
          <select
            className="panel-win-screen-select"
            value={currentMonitor}
            title="Déplacer cette fenêtre vers un autre écran"
            onChange={(e) => api.moveWindowToMonitor(def.windowLabel, Number(e.target.value), false)}
          >
            {monitors.map((m) => (
              <option key={m.index} value={m.index}>
                Écran {m.index + 1} · {m.name} ({m.width}×{m.height})
              </option>
            ))}
          </select>
        )}
        <button
          className="hud-btn"
          title="Agrandir sur cet écran"
          onClick={() => api.moveWindowToMonitor(def.windowLabel, currentMonitor, !selfWin?.isMaximized)}
        >
          {selfWin?.isMaximized ? "⊡ Restaurer" : "⊞ Plein écran"}
        </button>
        <button
          className="hud-btn"
          title="Fermer cette fenêtre et revenir à la fenêtre principale"
          onClick={() => api.closePanelWindow(def.windowLabel)}
        >
          ↩ Rattacher
        </button>
      </header>

      {run && <RunnerBar run={run} onCommand={(command) => sendAction({ type: "runner-command", command })} />}

      <div className="panel-win-body">
        {!sync ? (
          <div className="empty">Synchronisation avec la fenêtre principale…</div>
        ) : panelId === "flux" ? (
          <div className={`panel-flux-grid mode-${fluxTab}`}>
            {(fluxTab === "split" || fluxTab === "flux") && (
              <section className="panel-flux-col">
                <div className="hud-title">
                  FLUX {session ? `· ${session.meta.ticketId}` : ""}
                  {session?.running && <span className="live-dot" />}
                </div>
                {session ? (
                  <SessionLog lines={session.lines} />
                ) : (
                  <div className="faint">Le flux de la session apparaîtra ici.</div>
                )}
              </section>
            )}
            {(fluxTab === "split" || fluxTab === "carnet") && (
              <section className="panel-flux-col">
                <div className="hud-title">
                  CARNET {notebook.entries.length ? `· ${notebook.entries.length}` : ""}
                </div>
                <div className="carnet">
                  <div className="faint carnet-path">
                    {notebook.path ?? `En attente du carnet (${notebook.pattern}).`}
                  </div>
                  <CarnetView entries={notebook.entries} />
                </div>
              </section>
            )}
          </div>
        ) : panelId === "terminals" ? (
          <TerminalsView
            sessions={sessions}
            tickets={tickets}
            selected={termSel}
            engine={settings.engine}
            onSelect={setTermSel}
            onOpen={(launch) => sendAction({ type: "open-blank-terminal", launch })}
          />
        ) : panelId === "workflow" ? (
          <div className="panel-workflow-wrap">
            {wf && wf.steps.length + wf.extras.length > 0 && (
              <WorkflowTrack
                wf={wf}
                notes={lastNote}
                awaiting={!!run?.awaiting}
                validated={current?.status === "done"}
              />
            )}
            <WorkflowMap
              wf={wf}
              notes={lastNote}
              awaiting={!!run?.awaiting}
              validated={current?.status === "done"}
              current={current}
            />
          </div>
        ) : panelId === "board" ? (
          <TicketsBoardView
            tickets={tickets}
            onSelectTicket={(ticketId) => sendAction({ type: "select-ticket", ticketId })}
            onEditTicket={(t) => sendAction({ type: "select-ticket", ticketId: t.id })}
            onOpenMap={() => sendAction({ type: "open-stage", stage: "map" })}
            onCreateTicket={() => sendAction({ type: "open-stage", stage: "board" })}
          />
        ) : panelId === "github" ? (
          <GithubView repo={project?.repo ?? ""} project={project} settings={settings} />
        ) : (
          <CodeMapView project={project} settings={settings} />
        )}
      </div>
    </div>
  );
}
