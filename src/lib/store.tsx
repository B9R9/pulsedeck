import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { buildSessionPrompt } from "./prompt";
import type { Project, RunMode, Settings, Ticket } from "./types";
import {
  initVault,
  loadProjects,
  loadSettings,
  loadTickets,
  projectCwd,
  pulsesUnder,
  rollupStatuses,
  saveTicket,
  writeJournal,
} from "./vault";

export interface RunState {
  project: string | null;
  mode: RunMode;
  /** Pulses restant à exécuter, dans l'ordre. */
  queue: string[];
  current: { ticketId: string; sessionId: string } | null;
  /** Mode humain : pulse terminée qui attend la validation avant la suite. */
  awaiting: string | null;
  error: string | null;
}

export type RunnerCommand = "validate" | "validate-stop" | "retry" | "stop";

const IDLE: RunState = { project: null, mode: "human", queue: [], current: null, awaiting: null, error: null };

interface Store {
  ready: boolean;
  vaultRoot: string;
  settings: Settings;
  setSettings: (s: Settings) => void;
  projects: Project[];
  project: Project | null;
  selectProject: (slug: string | null) => void;
  reloadProjects: () => Promise<void>;
  tickets: Ticket[];
  reloadTickets: () => Promise<void>;
  run: RunState;
  launch: (ticket: Ticket, mode: RunMode) => Promise<void>;
  command: (c: RunnerCommand) => Promise<void>;
  openInTerminal: (ticket: Ticket) => Promise<void>;
  error: string | null;
  setError: (e: string | null) => void;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore hors du StoreProvider");
  return s;
};

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [vaultRoot, setVaultRoot] = useState("");
  const [settings, setSettings] = useState<Settings>({ claudePath: "claude" });
  const [projects, setProjects] = useState<Project[]>([]);
  const [slug, setSlug] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [run, setRunState] = useState<RunState>(IDLE);
  const [error, setError] = useState<string | null>(null);

  // Références pour les callbacks d'événements (évite les closures périmées).
  const runRef = useRef(run);
  const projectsRef = useRef(projects);
  const settingsRef = useRef(settings);
  const slugRef = useRef(slug);
  const results = useRef(new Map<string, any>());
  projectsRef.current = projects;
  settingsRef.current = settings;
  slugRef.current = slug;

  const setRun = useCallback((r: RunState) => {
    runRef.current = r;
    setRunState(r);
    emit("runner-state", r).catch(() => {});
  }, []);

  const project = projects.find((p) => p.slug === slug) ?? null;

  const reloadProjects = useCallback(async () => {
    const ps = await loadProjects();
    setProjects(ps);
  }, []);

  const reloadTickets = useCallback(async () => {
    if (!slugRef.current) return setTickets([]);
    setTickets(await loadTickets(slugRef.current));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        setVaultRoot(await initVault());
        setSettings(await loadSettings());
        const ps = await loadProjects();
        setProjects(ps);
        const last = localStorage.getItem("pulsedeck.project");
        setSlug(ps.find((p) => p.slug === last)?.slug ?? ps[0]?.slug ?? null);
      } catch (e) {
        setError(errMsg(e));
      } finally {
        setReady(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (slug) localStorage.setItem("pulsedeck.project", slug);
    reloadTickets().catch((e) => setError(errMsg(e)));
  }, [slug, reloadTickets]);

  // ---------- exécution ----------

  const startPulse = useCallback(
    async (pulseId: string, base: RunState) => {
      const p = projectsRef.current.find((x) => x.slug === base.project);
      if (!p) throw new Error("projet introuvable");
      const all = await loadTickets(p.slug);
      const pulse = all.find((t) => t.id === pulseId);
      if (!pulse) throw new Error(`pulse ${pulseId} introuvable`);
      const prompt = await buildSessionPrompt(p, all, pulse);
      const sessionId = crypto.randomUUID();
      pulse.status = "running";
      await saveTicket(pulse);
      for (const t of rollupStatuses(all)) await saveTicket(t);
      setRun({ ...base, current: { ticketId: pulseId, sessionId }, awaiting: null, error: null });
      if (slugRef.current === p.slug) setTickets(all);
      await api.startSession({
        sessionId,
        ticketId: pulse.id,
        project: p.slug,
        title: pulse.title,
        cwd: projectCwd(p),
        prompt,
        permissionMode: p.permissionMode,
        claudePath: settingsRef.current.claudePath,
      });
    },
    [setRun],
  );

  /** Lance la prochaine pulse de la file, ou termine l'exécution. */
  const next = useCallback(
    async (base: RunState) => {
      const [head, ...rest] = base.queue;
      if (!head) return setRun({ ...base, queue: [], current: null, awaiting: null });
      try {
        await startPulse(head, { ...base, queue: rest });
      } catch (e) {
        setRun({ ...base, queue: [], current: null, error: errMsg(e) });
      }
    },
    [setRun, startPulse],
  );

  const launch = useCallback(
    async (ticket: Ticket, mode: RunMode) => {
      if (runRef.current.current) return setError("Une exécution est déjà en cours. Arrête-la avant d'en lancer une autre.");
      const all = await loadTickets(ticket.project);
      const t = all.find((x) => x.id === ticket.id) ?? ticket;
      const queue = pulsesUnder(all, t)
        .filter((x) => x.status !== "done")
        .map((x) => x.id);
      if (!queue.length) return setError("Aucune pulse à exécuter (toutes terminées, ou aucune pulse créée).");
      await next({ project: ticket.project, mode, queue, current: null, awaiting: null, error: null });
    },
    [next],
  );

  const finishPulse = useCallback(
    async (sessionId: string, code: number | null) => {
      const r = runRef.current;
      if (!r.current || r.current.sessionId !== sessionId) return;
      const res = results.current.get(sessionId);
      const success = code === 0 && !!res && !res.is_error;
      const all = await loadTickets(r.project!);
      const pulse = all.find((t) => t.id === r.current!.ticketId);
      if (pulse) {
        pulse.status = success ? (r.mode === "auto" ? "done" : "review") : "failed";
        await saveTicket(pulse);
        for (const t of rollupStatuses(all)) await saveTicket(t);
        const byId = new Map(all.map((t) => [t.id, t]));
        const cycle = pulse.parent ? byId.get(pulse.parent) : undefined;
        const feature = cycle?.parent ? byId.get(cycle.parent) : undefined;
        await writeJournal({
          ticket: pulse,
          feature,
          sessionId,
          success,
          result: String(res?.result ?? ""),
          cost: typeof res?.total_cost_usd === "number" ? res.total_cost_usd : undefined,
        }).catch(() => {});
      }
      if (slugRef.current === r.project) setTickets(all);
      const base = { ...r, current: null };
      if (!success) {
        setRun({ ...base, queue: [], error: `La pulse ${r.current.ticketId} a échoué (voir la session).` });
      } else if (r.mode === "auto") {
        await next(base);
      } else {
        setRun({ ...base, awaiting: r.current.ticketId });
      }
    },
    [next, setRun],
  );

  const command = useCallback(
    async (c: RunnerCommand) => {
      const r = runRef.current;
      if (c === "stop") {
        if (r.current) {
          setRun({ ...r, queue: [] });
          await api.stopSession(r.current.sessionId);
        } else setRun({ ...r, queue: [], awaiting: null });
        return;
      }
      if (!r.awaiting || !r.project) return;
      const all = await loadTickets(r.project);
      const pulse = all.find((t) => t.id === r.awaiting);
      if (c === "retry") return next({ ...r, awaiting: null, queue: [r.awaiting, ...r.queue] });
      if (pulse) {
        pulse.status = "done";
        await saveTicket(pulse);
        for (const t of rollupStatuses(all)) await saveTicket(t);
        if (slugRef.current === r.project) setTickets(all);
      }
      if (c === "validate") await next({ ...r, awaiting: null });
      else setRun({ ...r, awaiting: null, queue: [] });
    },
    [next, setRun],
  );

  const openInTerminal = useCallback(async (ticket: Ticket) => {
    const p = projectsRef.current.find((x) => x.slug === ticket.project);
    if (!p) return;
    const all = await loadTickets(p.slug);
    const prompt = await buildSessionPrompt(p, all, all.find((t) => t.id === ticket.id) ?? ticket);
    await api.openInTerminal(projectCwd(p), prompt, settingsRef.current.claudePath);
  }, []);

  // Événements du backend et de la fenêtre Sessions.
  useEffect(() => {
    const un = [
      listen<{ sessionId: string; line: string }>("session-event", (e) => {
        try {
          const j = JSON.parse(e.payload.line);
          if (j.type === "result") results.current.set(e.payload.sessionId, j);
        } catch {
          /* ligne non JSON */
        }
      }),
      listen<{ sessionId: string; code: number | null }>("session-exit", (e) => {
        finishPulse(e.payload.sessionId, e.payload.code).catch((err) => setError(errMsg(err)));
      }),
      listen<RunnerCommand>("runner-command", (e) => {
        command(e.payload).catch((err) => setError(errMsg(err)));
      }),
      listen("runner-state-request", () => {
        emit("runner-state", runRef.current).catch(() => {});
      }),
    ];
    return () => un.forEach((p) => p.then((f) => f()));
  }, [finishPulse, command]);

  const value: Store = {
    ready,
    vaultRoot,
    settings,
    setSettings,
    projects,
    project,
    selectProject: setSlug,
    reloadProjects,
    tickets,
    reloadTickets,
    run,
    launch: (t, m) => launch(t, m).catch((e) => setError(errMsg(e))),
    command,
    openInTerminal: (t) => openInTerminal(t).catch((e) => setError(errMsg(e))),
    error,
    setError,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
