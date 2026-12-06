import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api } from "../lib/api";
import type { AiEngine, SessionRecord, Ticket } from "../lib/types";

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

/** Hors composant : survit au démontage de la vue quand on change d'onglet. */
const closedIds = new Set<string>();
const isTerminal =(s: SessionRecord) => s.meta.title.endsWith("(Terminal)");

/** Vue « Terminaux » : terminal intégré en plein espace + description de la pulse liée. La sélection vient de l'arbre (tag ⌨). */
export function TerminalsView({ sessions, tickets, selected, engine, onSelect, onOpen }: { sessions: SessionRecord[]; tickets: Ticket[]; selected: string | null; engine: AiEngine; onSelect: (id: string) => void; onOpen: (launch: "shell" | "claude") => void }) {
  const [ptyIds, setPtyIds] = useState<string[]>([]);
  const [, bump] = useState(0);
  const [briefOpen, setBriefOpen] = useState(true);

  useEffect(() => {
    const refresh = () => api.ptyList().then(setPtyIds).catch(() => {});
    refresh();
    const un = [
      listen("pty-opened", async () => {
        const ids = await api.ptyList();
        setPtyIds(ids);
        const newest = sessions.filter((s) => ids.includes(s.meta.sessionId)).sort((a, b) => b.meta.startedAt - a.meta.startedAt)[0];
        const id = newest?.meta.sessionId ?? ids[ids.length - 1];
        if (id) onSelect(id);
      }),
      listen("sessions-changed", refresh),
    ];
    return () => un.forEach((p) => p.then((f) => f()));
  }, [sessions, onSelect]);

  const list = sessions.filter((s) => isTerminal(s) && !closedIds.has(s.meta.sessionId)).sort((a, b) => b.meta.startedAt - a.meta.startedAt);
  const sel = list.find((s) => s.meta.sessionId === selected) ?? list[0];
  const selId = sel?.meta.sessionId;
  const embedded = !!selId && ptyIds.includes(selId);

  const ticket = sel && tickets.find((t) => t.id === sel.meta.ticketId);

  const close = async (s: SessionRecord) => {
    await api.closeTerminal(s.meta.sessionId).catch(() => {});
    closedIds.add(s.meta.sessionId);
    bump((n) => n + 1);
    setPtyIds(await api.ptyList());
  };

  return (
    <div className="terms">
      {sel && (
        <div className="term-brief">
          <div className="term-brief-head">
            <strong>{sel.meta.ticketId}</strong>
            <span className="term-brief-title">{ticket?.title ?? sel.meta.title.replace(/ \(Terminal\)$/, "")}</span>
            <span className="muted">{ticket?.status ?? (sel.running ? "en cours" : "terminé")}</span>
            {ticket && (
              <button className="small" onClick={() => setBriefOpen(!briefOpen)} title="Replier la description">
                {briefOpen ? "▴" : "▾"}
              </button>
            )}
            <button className="small" title="Fermer le terminal" onClick={() => close(sel)}>×</button>
          </div>
          {ticket && briefOpen && <pre className="term-brief-body">{ticket.body.trim() || "(pas de description)"}</pre>}
        </div>
      )}

      <div className="terms-main">
        {list.length === 0 && (
          <div className="term-external">
            <p>Aucun terminal ouvert.</p>
            <button onClick={() => onOpen("shell")}>⌨ Terminal vide</button>{" "}
            <button onClick={() => onOpen("claude")}>
              ✦ Lancer {engine === "agy" ? "Antigravity" : engine === "local" ? "Local" : "Claude"}
            </button>
          </div>
        )}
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
    </div>
  );
}
