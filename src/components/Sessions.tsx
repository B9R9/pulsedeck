import { useEffect, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { api } from "../lib/api";
import type { RunState, RunnerCommand } from "../lib/store";
import type { SessionRecord } from "../lib/types";
import { SessionLog } from "./SessionLog";

/** Liste des sessions + flux en direct (fonctionne dans n'importe quelle fenêtre). */
export function useSessions() {
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  useEffect(() => {
    let alive = true;
    const refresh = () => api.listSessions().then((s) => alive && setSessions(s));
    refresh();
    const un = [
      listen("sessions-changed", refresh),
      listen<{ sessionId: string; line: string }>("session-event", (e) => {
        setSessions((cur) =>
          cur.map((s) => (s.meta.sessionId === e.payload.sessionId ? { ...s, lines: [...s.lines, e.payload.line] } : s)),
        );
      }),
    ];
    return () => {
      alive = false;
      un.forEach((p) => p.then((f) => f()));
    };
  }, []);
  return sessions;
}

export function RunnerBar({ run, onCommand }: { run: RunState; onCommand: (c: RunnerCommand) => void }) {
  if (!run.current && !run.awaiting && !run.error) return null;
  return (
    <div className={`runner ${run.awaiting ? "awaiting" : ""} ${run.error ? "error" : ""}`}>
      <span className="pill">{run.mode === "auto" ? "Mode auto" : "Mode humain"}</span>
      {run.current && (
        <span>
          En cours : <strong>{run.current.ticketId}</strong>
          {run.queue.length > 0 && ` · ${run.queue.length} pulse(s) ensuite`}
        </span>
      )}
      {run.awaiting && (
        <span>
          <strong>{run.awaiting}</strong> est terminée et attend ta validation
          {run.queue.length > 0 ? ` · prochaine : ${run.queue[0]}` : " · c'était la dernière"}
        </span>
      )}
      {run.error && <span>{run.error}</span>}
      <span className="spacer" />
      {run.awaiting && (
        <>
          <button className="primary" onClick={() => onCommand("validate")}>
            {run.queue.length ? "Valider et lancer la suivante" : "Valider"}
          </button>
          {run.queue.length > 0 && <button onClick={() => onCommand("validate-stop")}>Valider et s'arrêter</button>}
          <button onClick={() => onCommand("retry")}>Relancer la pulse</button>
        </>
      )}
      {(run.current || run.awaiting) && (
        <button className="danger" onClick={() => onCommand("stop")}>
          Arrêter
        </button>
      )}
    </div>
  );
}

export function SessionsPane({ sessions }: { sessions: SessionRecord[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const latest = sessions[sessions.length - 1];
  const sel = sessions.find((s) => s.meta.sessionId === selected) ?? latest;
  useEffect(() => {
    // Suit automatiquement la session la plus récente quand une nouvelle démarre.
    if (latest?.running) setSelected(latest.meta.sessionId);
  }, [latest?.meta.sessionId, latest?.running]);

  if (!sessions.length)
    return <div className="empty">Aucune session pour l'instant. Lance une pulse, un cycle ou une feature avec ▶.</div>;
  return (
    <div className="sessions">
      <div className="session-tabs">
        {[...sessions].reverse().map((s) => (
          <button
            key={s.meta.sessionId}
            className={s === sel ? "active" : ""}
            onClick={() => setSelected(s.meta.sessionId)}
            title={s.meta.title}
          >
            <span className={`dot ${s.running ? "running" : s.exitCode === 0 ? "done" : "failed"}`} />
            {s.meta.ticketId}
          </button>
        ))}
      </div>
      {sel && (
        <div className="session-body">
          <div className="session-head">
            <strong>
              {sel.meta.ticketId} — {sel.meta.title}
            </strong>
            <span className="muted">{sel.meta.cwd}</span>
            <span className="spacer" />
            {/* ponytail: détecte une session terminal par son titre ; un champ dédié si ça gêne */}
            {sel.meta.title.endsWith("(Terminal)") && (
              <button className="small" onClick={() => api.focusTerminal(sel.meta.sessionId).catch(() => {})}>
                Voir le terminal
              </button>
            )}
            {sel.running && (
              <button className="danger small" onClick={() => api.stopSession(sel.meta.sessionId)}>
                Stop
              </button>
            )}
          </div>
          <SessionLog lines={sel.lines} />
        </div>
      )}
    </div>
  );
}

/** Fenêtre « Sessions » séparée (pour l'autre écran). */
export function SessionsWindow() {
  const sessions = useSessions();
  const [run, setRun] = useState<RunState | null>(null);
  useEffect(() => {
    const un = listen<RunState>("runner-state", (e) => setRun(e.payload));
    emit("runner-state-request").catch(() => {});
    return () => {
      un.then((f) => f());
    };
  }, []);
  return (
    <div className="sessions-window">
      {run && <RunnerBar run={run} onCommand={(c) => emit("runner-command", c)} />}
      <SessionsPane sessions={sessions} />
    </div>
  );
}
