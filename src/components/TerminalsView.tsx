import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api } from "../lib/api";
import type { SessionRecord } from "../lib/types";
import { SessionLog } from "./SessionLog";

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Un terminal xterm branché sur le pty d'une session. Reste monté (caché) pour garder son écran. */
function TermPane({ sid, active }: { sid: string; active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal>();
  const fit = useRef<FitAddon>();

  useEffect(() => {
    const t = new Terminal({
      fontFamily: "ui-monospace, Menlo, monospace",
      fontSize: 12,
      cursorBlink: true,
      scrollback: 5000,
      theme: { background: "#070d18" },
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    term.current = t;
    fit.current = f;

    // ponytail: un chunk émis entre l'écoute et la lecture du tampon peut s'afficher deux fois ; rare, sans gravité.
    let pending: Uint8Array[] | null = [];
    const un = [
      listen<{ sessionId: string; data: string }>("pty-data", (e) => {
        if (e.payload.sessionId !== sid) return;
        const d = bytes(e.payload.data);
        if (pending) pending.push(d);
        else t.write(d);
      }),
      listen<{ sessionId: string }>("pty-exit", (e) => {
        if (e.payload.sessionId === sid) t.write("\r\n\x1b[2m[processus terminé]\x1b[0m\r\n");
      }),
    ];
    api.ptyRead(sid).then((s) => {
      if (s) t.write(bytes(s));
      pending?.forEach((d) => t.write(d));
      pending = null;
    });
    const d1 = t.onData((d) => api.ptyWrite(sid, d).catch(() => {}));
    const d2 = t.onResize(({ cols, rows }) => api.ptyResize(sid, cols, rows).catch(() => {}));
    const ro = new ResizeObserver(() => {
      if (host.current && host.current.offsetWidth > 0) f.fit();
    });
    ro.observe(host.current!);
    return () => {
      ro.disconnect();
      d1.dispose();
      d2.dispose();
      un.forEach((p) => p.then((x) => x()));
      t.dispose();
    };
  }, [sid]);

  useEffect(() => {
    if (!active) return;
    fit.current?.fit();
    term.current?.focus();
  }, [active]);

  return <div ref={host} className="term-host" style={{ display: active ? "block" : "none" }} />;
}

const isTerminal = (s: SessionRecord) => s.meta.title.endsWith("(Terminal)");

/** Vue « Terminaux » : sessions interactives, leur écran réel (pty intégré) et leur activité (hooks). */
export function TerminalsView({ sessions }: { sessions: SessionRecord[] }) {
  const [ptyIds, setPtyIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [log, setLog] = useState(true);

  useEffect(() => {
    const refresh = () => api.ptyList().then(setPtyIds).catch(() => {});
    refresh();
    const un = [
      listen("pty-opened", async () => {
        const ids = await api.ptyList();
        setPtyIds(ids);
        const newest = sessions.filter((s) => ids.includes(s.meta.sessionId)).sort((a, b) => b.meta.startedAt - a.meta.startedAt)[0];
        setSelected((cur) => newest?.meta.sessionId ?? ids[ids.length - 1] ?? cur);
      }),
      listen("sessions-changed", refresh),
    ];
    return () => un.forEach((p) => p.then((f) => f()));
  }, [sessions]);

  const list = sessions.filter(isTerminal).sort((a, b) => b.meta.startedAt - a.meta.startedAt);
  const sel = list.find((s) => s.meta.sessionId === selected) ?? list[0];
  const selId = sel?.meta.sessionId;
  const embedded = !!selId && ptyIds.includes(selId);

  const close = async (s: SessionRecord) => {
    const id = s.meta.sessionId;
    await api.closeTerminal(id).catch(() => {});
    setPtyIds(await api.ptyList());
  };

  return (
    <div className="terms">
      <aside className="terms-list">
        {list.length === 0 && <p className="muted">Aucun terminal. « ⌨ Terminal » sur un ticket en ouvre un ici.</p>}
        {list.map((s) => (
          <div
            key={s.meta.sessionId}
            className={`term-item ${s.meta.sessionId === selId ? "on" : ""}`}
            onClick={() => setSelected(s.meta.sessionId)}
          >
            <span className={`dot ${s.running ? "running" : s.exitCode === 0 ? "done" : "failed"}`} />
            <span className="term-name">
              <strong>{s.meta.ticketId}</strong> {s.meta.title.replace(/ \(Terminal\)$/, "")}
            </span>
            <button className="small" title="Fermer le terminal" onClick={(e) => { e.stopPropagation(); close(s); }}>
              ×
            </button>
          </div>
        ))}
      </aside>

      <div className="terms-main">
        {ptyIds.map((id) => (
          <TermPane key={id} sid={id} active={id === selId} />
        ))}
        {sel && !embedded && (
          <div className="term-external">
            <p>Ce terminal est ouvert dans une application externe.</p>
            <button onClick={() => api.focusTerminal(sel.meta.sessionId).catch(() => {})}>Voir le terminal</button>
          </div>
        )}
      </div>

      {sel && (
        <aside className={`terms-log ${log ? "" : "closed"}`}>
          <button className="small" onClick={() => setLog(!log)} title="Activité détectée par les hooks">
            {log ? "Activité ▸" : "◂"}
          </button>
          {log && <SessionLog lines={sel.lines} />}
        </aside>
      )}
    </div>
  );
}
