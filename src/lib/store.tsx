import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { checkAllClis, type CliStatus } from "./configCheck";
import { buildSessionPrompt } from "./prompt";
import { canLaunchParallelCycle, workflowFor } from "./workflow";
import { resolvePrompt } from "./promptsConfig";
import type { HudActionPayload, HudSyncPayload } from "./multiscreen";
import { proposeCycles, proposeFeatures, proposePulses } from "./ai";
import {
  appendTraceLog,
  classifyAiError,
  detectSessionEngine,
  detectSessionFailure,
  detectSessionModel,
  extractSessionResumeId,
  extractSessionTokens,
  extractSessionToolStats,
  modelForSettings,
  recordAiEvent,
  recordTokenUsage,
  saveSessionPromptLog,
  saveSessionRawLog,
} from "./aiTelemetry";
import { attachMcpBridge } from "./mcpBridge";
import { say } from "./voice";
import type { AgentDefinition, Project, ProjectSkill, PulseRitual, RunMode, SessionRecord, Settings, Ticket } from "./types";
import { isLeaf } from "./types";
import {
  computeProximityFromGraph,
  extractMentionedPaths,
  upsertProximityInBody,
  type CodeGraphJson,
} from "./proximity";
import {
  addLink,
  childrenOf,
  engineBin,
  initVault,
  loadProjects,
  loadProjectAgents,
  loadProjectSkills,
  loadPulseRituals,
  loadSettings,
  loadTickets,
  watchTickets,
  projectCwd,
  pulsesUnder,
  rollupStatuses,
  newTicket,
  saveProjectAgents,
  saveProjectSkills,
  savePulseRituals,
  saveTicket,
  writeJournal,
} from "./vault";

function appendFailureNote(body: string, reason: string): string {
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const clean = reason.trim().slice(0, 400) || "Session terminée en erreur.";
  const note = `## Note d'échec (${stamp})\n\n${clean}`;
  return body.trim() ? `${body.trim()}\n\n${note}` : note;
}

export interface ActiveRunEntry {
  ticketId: string;
  sessionId: string;
  cwd: string;
  mode: RunMode;
  worktree?: boolean;
}

export interface RunState {
  project: string | null;
  mode: RunMode;
  /** Pulses restant à exécuter, dans l'ordre. */
  queue: string[];
  current: { ticketId: string; sessionId: string } | null;
  /** Sessions actives en parallèle (ex. plusieurs cycles isolés dans des git worktrees). */
  activeRuns?: ActiveRunEntry[];
  /** Mode humain : pulse terminée qui attend la validation avant la suite. */
  awaiting: string | null;
  error: string | null;
  /** Dernier ticket en échec (permet de proposer un bouton Relancer clair). */
  failedTicketId?: string | null;
}

export type RunnerCommand = "validate" | "validate-stop" | "retry" | "stop" | "pause" | "resume";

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
  skills: ProjectSkill[];
  reloadSkills: () => Promise<void>;
  saveSkill: (skill: ProjectSkill) => Promise<void>;
  deleteSkill: (id: string) => Promise<void>;
  agents: AgentDefinition[];
  reloadAgents: () => Promise<void>;
  saveAgent: (agent: AgentDefinition) => Promise<void>;
  deleteAgent: (id: string) => Promise<void>;
  rituals: PulseRitual[];
  reloadRituals: () => Promise<void>;
  saveRitual: (ritual: PulseRitual) => Promise<void>;
  run: RunState;
  launch: (ticket: Ticket, mode: RunMode) => Promise<void>;
  /** Envoie une réponse humaine à la dernière session d'un ticket (reprise native --resume si disponible). */
  replyToSession: (ticket: Ticket, replyText: string, parentSession?: SessionRecord | null) => Promise<void>;
  command: (c: RunnerCommand) => Promise<void>;
  openInTerminal: (ticket: Ticket) => Promise<void>;
  /** Terminal sans prompt : shell nu ou moteur (claude / agy) vide. */
  openBlankTerminal: (launch: "shell" | "claude") => Promise<void>;
  /** Ordre en langage naturel : crée la feature, la planifie avec Claude et la lance. */
  build: (request: string) => Promise<void>;
  /** Découpe une feature ou un cycle avec Claude, sans lancer l'exécution. */
  plan: (ticket: Ticket, opts?: PlanOptions) => Promise<void>;
  /** Feature en cours de planification par Claude (null sinon). */
  planning: string | null;
  /** Détail de l'étape en cours pendant `planning`. */
  planningStep: string | null;
  /** Horodatage de début de `planning` (ms). */
  planningStartedAt: number | null;
  focus: string | null;
  setFocus: (featureId: string | null) => void;
  error: string | null;
  setError: (e: string | null) => void;
  /** Message d'information (non bloquant). */
  info: string | null;
  setInfo: (m: string | null) => void;
  /** Ouvre le vault, ou une note (chemin relatif au vault), dans Obsidian. */
  openInObsidian: (path?: string) => Promise<void>;
  /** Disponibilité des CLI IA (claude / agy). */
  cliStatus: CliStatus;
  recheckCli: () => Promise<CliStatus>;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore hors du StoreProvider");
  return s;
};

/** Racine de l'arbre d'un ticket (feature, ou cycle / pulse / bug posé seul). */
const rootOf = (all: Ticket[], t: Ticket): string | null => {
  const byId = new Map(all.map((x) => [x.id, x]));
  let cur: Ticket = t;
  while (cur.parent && byId.has(cur.parent)) cur = byId.get(cur.parent)!;
  return cur.id;
};

export interface PlanOptions {
  withPulses?: boolean;
}

export const needsPlanning = (all: Ticket[], t: Ticket, opts: PlanOptions = {}): boolean => {
  if (t.type === "flow") {
    const feats = childrenOf(all, t.id).filter((x) => x.type === "feature");
    if (opts.withPulses === false) return !feats.length;
    return !feats.length || feats.some((f) => needsPlanning(all, f, opts));
  }
  if (t.type === "feature" && opts.withPulses === false) {
    return !childrenOf(all, t.id).some((x) => x.type === "cycle");
  }
  const cycles = t.type === "feature" ? childrenOf(all, t.id).filter((x) => x.type === "cycle") : [t];
  return !cycles.length || cycles.some((c) => !childrenOf(all, c.id).some(isLeaf));
};

/** Demande à Claude les cycles et/ou pulses manquants sous un ticket, et les crée. */
async function planInto(
  p: Project,
  all: Ticket[],
  t: Ticket,
  settings: Settings,
  opts: PlanOptions = {},
  skills: ProjectSkill[] = [],
  onStep?: (step: string) => void,
): Promise<Ticket[]> {
  const withPulses = opts.withPulses ?? true;
  let graph: CodeGraphJson | null = null;
  const cwd = projectCwd(p);
  if (cwd) {
    try {
      const raw = await api.readAbs(`${cwd}/.pulsesdeck/code-graph.json`, 2_000_000);
      if (raw) graph = JSON.parse(raw) as CodeGraphJson;
    } catch {
      /* ignore */
    }
  }
  const enrichBodyWithProximity = (title: string, body: string, explicitFiles: string[] = []): string => {
    const seeds = Array.from(new Set([...explicitFiles, ...extractMentionedPaths(`${title}\n${body}`)]));
    if (!seeds.length) return body;
    if (graph) {
      const scope = computeProximityFromGraph(graph, seeds, 2);
      return upsertProximityInBody(body, scope);
    }
    if (/##\s*Périmètre\s*&\s*Proximité/i.test(body)) return body;
    return upsertProximityInBody(body, {
      p1: seeds.map((path) => ({ path })),
      p2: [],
      p3: [],
      create: [],
    });
  };
  const add = async (
    type: "feature" | "cycle" | "pulse",
    title: string,
    body: string,
    parent: string,
    extra: Partial<Ticket> = {},
    explicitFiles: string[] = [],
  ) => {
    const enrichedBody = enrichBodyWithProximity(title, body, [
      ...explicitFiles,
      ...(extra.promptContract?.contextFiles ?? []),
    ]);
    const x: Ticket = { ...newTicket(p, all, type, { title: title, body: enrichedBody, parent }), ...extra };
    await saveTicket(x);
    all.push(x);
    return x;
  };
  if (t.type === "flow" && !childrenOf(all, t.id).some((x) => x.type === "feature")) {
    onStep?.(`Analyse du Flow ${t.id} & découpe en Features…`);
    const proposedFeatures = await proposeFeatures(p, t, settings, skills);
    const created: Ticket[] = [];
    for (const f of proposedFeatures) {
      onStep?.(`Enregistrement de la feature « ${f.title} »…`);
      const ft = await add(
        "feature",
        f.title,
        f.description,
        t.id,
        {
          ...(f.frictionScore !== undefined ? { frictionScore: f.frictionScore } : {}),
          ...(f.appetiteMaxCycles !== undefined ? { appetiteMaxCycles: f.appetiteMaxCycles } : {}),
          ...(f.initialHorizonMinutes !== undefined ? { initialHorizonMinutes: f.initialHorizonMinutes } : {}),
        },
        f.files ?? [],
      );
      created.push(ft);
    }
    for (const [idx, f] of proposedFeatures.entries()) {
      const ft = created[idx];
      if (!ft || !f.dependsOnIndices?.length) continue;
      for (const depIdx of f.dependsOnIndices) {
        const dep = created[depIdx];
        if (dep && dep.id !== ft.id) addLink(ft, "depends_on", dep.id);
      }
      await saveTicket(ft);
    }
  }
  const featuresToSplit =
    t.type === "flow"
      ? withPulses
        ? childrenOf(all, t.id).filter((x) => x.type === "feature")
        : []
      : t.type === "feature"
        ? [t]
        : [];
  for (const feat of featuresToSplit) {
    if (!childrenOf(all, feat.id).some((x) => x.type === "cycle")) {
      onStep?.(`Analyse du dépôt & découpe de ${feat.id} en cycles…`);
      const proposedCycles = await proposeCycles(p, feat, settings, withPulses, skills);
      for (const c of proposedCycles) {
        onStep?.(`Enregistrement du cycle « ${c.title} »…`);
        const ct = await add(
          "cycle",
          c.title,
          c.description,
          feat.id,
          {
            ...(c.retryBudget !== undefined ? { retryBudget: c.retryBudget } : {}),
            ...(c.humanReviewMinutes !== undefined ? { humanReviewMinutes: c.humanReviewMinutes } : {}),
          },
          c.files ?? [],
        );
        if (withPulses) {
          for (const ps of c.pulses) {
            await add("pulse", ps.title, ps.description, ct.id, {
              ...(ps.weight ? { weight: ps.weight } : {}),
              ...(ps.executionMode ? { executionMode: ps.executionMode } : {}),
              ...(ps.skillIds?.length ? { skillIds: ps.skillIds } : {}),
              ...(ps.promptContract ? { promptContract: ps.promptContract } : {}),
            });
          }
        }
      }
    }
  }
  if (t.type === "cycle" || withPulses) {
    const cycles =
      t.type === "flow"
        ? featuresToSplit.flatMap((feat) => childrenOf(all, feat.id).filter((x) => x.type === "cycle"))
        : t.type === "feature"
          ? childrenOf(all, t.id).filter((x) => x.type === "cycle")
          : [t];
    for (const [idx, c] of cycles.entries()) {
      if (childrenOf(all, c.id).some(isLeaf)) continue;
      const parentFeat = all.find((x) => x.id === c.parent);
      onStep?.(`Découpe du cycle ${idx + 1}/${cycles.length} (« ${c.title} ») en pulses…`);
      for (const ps of await proposePulses(p, parentFeat, c, [], settings, skills)) {
        await add("pulse", ps.title, ps.description, c.id, {
          ...(ps.weight ? { weight: ps.weight } : {}),
          ...(ps.executionMode ? { executionMode: ps.executionMode } : {}),
          ...(ps.skillIds?.length ? { skillIds: ps.skillIds } : {}),
          ...(ps.promptContract ? { promptContract: ps.promptContract } : {}),
        });
      }
    }
  }
  onStep?.("Synchronisation des tickets…");
  return loadTickets(p.slug);
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [vaultRoot, setVaultRoot] = useState("");
  const [settings, setSettings] = useState<Settings>({
    engine: "claude",
    claudePath: "claude",
    agyPath: "agy",
    terminalApp: "integrated",
    terminalGroup: "project",
    terminalFocus: true,
    terminalAutoClose: false,
  });
  const [projects, setProjects] = useState<Project[]>([]);
  const [slug, setSlug] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [skills, setSkills] = useState<ProjectSkill[]>([]);
  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [rituals, setRituals] = useState<PulseRitual[]>([]);
  const [run, setRunState] = useState<RunState>(IDLE);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  const [planningStep, setPlanningStep] = useState<string | null>(null);
  const [planningStartedAt, setPlanningStartedAt] = useState<number | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [cliStatus, setCliStatus] = useState<CliStatus>({ checked: false, claude: null, agy: null });

  // Références pour les callbacks d'événements (évite les closures périmées).
  const runRef = useRef(run);
  const projectsRef = useRef(projects);
  const settingsRef = useRef(settings);
  const skillsRef = useRef(skills);
  const agentsRef = useRef(agents);
  const slugRef = useRef(slug);
  const results = useRef(new Map<string, any>());
  projectsRef.current = projects;
  settingsRef.current = settings;
  skillsRef.current = skills;
  agentsRef.current = agents;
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

  const reloadSkills = useCallback(async () => {
    if (!slugRef.current) return setSkills([]);
    setSkills(await loadProjectSkills(slugRef.current));
  }, []);

  const saveSkill = useCallback(async (skill: ProjectSkill) => {
    if (!slugRef.current) return;
    const current = await loadProjectSkills(slugRef.current);
    const idx = current.findIndex((s) => s.id === skill.id);
    const next = idx >= 0 ? current.map((s) => (s.id === skill.id ? skill : s)) : [...current, skill];
    await saveProjectSkills(slugRef.current, next);
    setSkills(next);
  }, []);

  const deleteSkill = useCallback(async (id: string) => {
    if (!slugRef.current) return;
    const current = await loadProjectSkills(slugRef.current);
    const next = current.filter((s) => s.id !== id);
    await saveProjectSkills(slugRef.current, next);
    setSkills(next);
  }, []);

  const reloadAgents = useCallback(async () => {
    if (!slugRef.current) return setAgents([]);
    setAgents(await loadProjectAgents(slugRef.current));
  }, []);

  const saveAgent = useCallback(async (agent: AgentDefinition) => {
    if (!slugRef.current) return;
    const current = await loadProjectAgents(slugRef.current);
    const idx = current.findIndex((a) => a.id === agent.id);
    const next = idx >= 0 ? current.map((a) => (a.id === agent.id ? agent : a)) : [...current, agent];
    await saveProjectAgents(slugRef.current, next);
    setAgents(next);
  }, []);

  const deleteAgent = useCallback(async (id: string) => {
    if (!slugRef.current) return;
    const current = await loadProjectAgents(slugRef.current);
    const next = current.filter((a) => a.id !== id);
    await saveProjectAgents(slugRef.current, next);
    setAgents(next);
  }, []);

  const reloadRituals = useCallback(async () => {
    if (!slugRef.current) return setRituals([]);
    setRituals(await loadPulseRituals(slugRef.current));
  }, []);

  const saveRitual = useCallback(async (ritual: PulseRitual) => {
    if (!slugRef.current) return;
    const current = await loadPulseRituals(slugRef.current);
    const idx = current.findIndex((r) => r.id === ritual.id);
    const next = idx >= 0 ? current.map((r) => (r.id === ritual.id ? ritual : r)) : [ritual, ...current];
    await savePulseRituals(slugRef.current, next);
    setRituals(next);
  }, []);

  const recheckCli = useCallback(async () => {
    const s = settingsRef.current;
    const status = await checkAllClis(s.claudePath, s.agyPath);
    setCliStatus(status);
    return status;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        setVaultRoot(await initVault());
        const loadedSettings = await loadSettings();
        setSettings(loadedSettings);
        if (loadedSettings.llamaAutoStart !== false) {
          api
            .startLlamaServer(loadedSettings.llamaModelPath ?? "", loadedSettings.llamaPort ?? 8080, loadedSettings.llamaExtraArgs)
            .catch(() => {});
        }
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
    if (!ready) return;
    recheckCli().catch(() => {});
  }, [ready, settings.claudePath, settings.agyPath, recheckCli]);

  useEffect(() => {
    if (slug) localStorage.setItem("pulsedeck.project", slug);
    reloadTickets().catch((e) => setError(errMsg(e)));
    reloadSkills().catch((e) => setError(errMsg(e)));
    reloadAgents().catch((e) => setError(errMsg(e)));
    reloadRituals().catch((e) => setError(errMsg(e)));
  }, [slug, reloadTickets, reloadSkills, reloadAgents, reloadRituals]);

  // Synchro : le CSV du projet peut changer hors de l'app (agent, git pull, éditeur).
  useEffect(() => {
    if (!slug) return;
    return watchTickets(slug, () => reloadTickets().catch((e) => setError(errMsg(e))));
  }, [slug, reloadTickets]);

  // Bridge MCP local (pilotage des tickets depuis un client MCP externe).
  useEffect(() => {
    return attachMcpBridge({
      getProjects: () => projectsRef.current,
      getActiveSlug: () => slugRef.current,
      getSettings: () => settingsRef.current,
      onTicketsChanged: (projectSlug, next) => {
        if (slugRef.current === projectSlug) setTickets(next);
      },
    });
  }, []);

  // ---------- exécution ----------

  const forgejoEnv = (p: Project, s: Settings): Record<string, string> => {
    const env: Record<string, string> = {};
    const fjUrl = (p.forgejoUrl || s.forgejoUrl || "http://localhost:3000").trim().replace(/\/+$/, "");
    const fjToken = (p.forgejoToken || s.forgejoToken || "").trim();
    if (fjUrl) env.FORGEJO_URL = fjUrl;
    if (fjToken) env.FORGEJO_TOKEN = fjToken;
    if (p.forgejoRepos?.length) env.FORGEJO_REPOS = p.forgejoRepos.join(",");
    return env;
  };

  const startPulse = useCallback(
    async (pulseId: string, base: RunState, customCwd?: string, useWorktree = false) => {
      const p = projectsRef.current.find((x) => x.slug === base.project);
      if (!p) throw new Error("projet introuvable");
      const all = await loadTickets(p.slug);
      const pulse = all.find((t) => t.id === pulseId);
      if (!pulse) throw new Error(`pulse ${pulseId} introuvable`);
      const prompt = await buildSessionPrompt(p, all, pulse, settingsRef.current, skillsRef.current);
      const sessionId = crypto.randomUUID();
      void saveSessionPromptLog(p, pulse.id, sessionId, prompt);
      pulse.status = "running";
      await saveTicket(pulse);
      for (const t of rollupStatuses(all, pulse.id)) await saveTicket(t);
      const repoCwd = projectCwd(p);
      const runCwd = customCwd ?? repoCwd;
      const prevActive = (runRef.current.activeRuns ?? (runRef.current.current ? [{ ...runRef.current.current, cwd: repoCwd, mode: runRef.current.mode }] : []));
      const entry: ActiveRunEntry = { ticketId: pulseId, sessionId, cwd: runCwd, mode: base.mode, worktree: useWorktree };
      const nextActive = [...prevActive.filter((x) => x.sessionId !== sessionId), entry];
      setRun({ ...base, current: { ticketId: pulseId, sessionId }, activeRuns: nextActive, awaiting: null, error: null });
      setFocus(rootOf(all, pulse));
      if (slugRef.current === p.slug) setTickets(all);
      const effWf = workflowFor(p, pulse);
      const scriptedRunner = Boolean(
        p.scriptedWorkflow &&
          (effWf === "wf-pulse" || effWf === "wf-cycle") &&
          settingsRef.current.engine !== "local",
      );
      const csvRelOrAbs = p.ticketsCsv.trim() || ".pulsesdeck/tickets/tickets.csv";
      const ticketsCsvAbs =
        useWorktree && !csvRelOrAbs.startsWith("/") ? `${repoCwd}/${csvRelOrAbs}` : csvRelOrAbs;
      await api.startSession({
        sessionId,
        ticketId: pulse.id,
        project: p.slug,
        title: scriptedRunner ? `${pulse.title} (Runner${useWorktree ? " · WT" : ""})` : pulse.title,
        cwd: runCwd,
        prompt,
        permissionMode: p.permissionMode,
        claudePath: engineBin(settingsRef.current),
        engine: settingsRef.current.engine,
        env: forgejoEnv(p, settingsRef.current),
        localAiUrl: settingsRef.current.localAiUrl,
        localAiModel: settingsRef.current.localAiModel,
        scriptedRunner,
        runMode: base.mode,
        workflow: effWf ?? "wf-pulse",
        maxParallel: p.maxParallel ?? 2,
        ticketsCsv: ticketsCsvAbs,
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
      const p = projectsRef.current.find((x) => x.slug === ticket.project);
      if (!p) return setError("Projet introuvable.");
      let all = await loadTickets(ticket.project);
      const t = all.find((x) => x.id === ticket.id) ?? ticket;
      const curActive =
        runRef.current.activeRuns ??
        (runRef.current.current ? [{ ...runRef.current.current, cwd: projectCwd(p), mode: runRef.current.mode }] : []);

      if (curActive.length > 0) {
        if (t.type !== "cycle") {
          return setError("Une exécution est déjà en cours. Arrête-la avant d'en lancer une autre.");
        }
        const gate = canLaunchParallelCycle(t, all, curActive, mode, {
          autopilot: p.maxParallelAutopilotCycles,
          copilot: p.maxParallelCopilotCycles,
        });
        if (!gate.ok) return setError(gate.reason);
        const wtCwd = await api.prepareCycleWorktree(projectCwd(p), t.id, t.title);
        setInfo(`Cycle ${t.id} lancé en parallèle dans un worktree isolé (.pulsesdeck/worktrees/${t.id}).`);
        await startPulse(
          t.id,
          { project: ticket.project, mode, queue: runRef.current.queue, current: runRef.current.current, activeRuns: curActive, awaiting: null, error: null },
          wtCwd,
          true,
        );
        return;
      }

      // Un cycle lance directement /wf-cycle (qui orchestre lui-même ses pulses en parallèle + gate + audit).
      if (t.type === "cycle") {
        await next({ project: ticket.project, mode, queue: [t.id], current: null, activeRuns: [], awaiting: null, error: null });
        return;
      }
      // Découpage automatique : feature → cycles → pulses.
      if (!isLeaf(t) && needsPlanning(all, t)) {
        setPlanning(t.id);
        say("J'analyse le code et je découpe le travail en pulses.");
        try {
          all = await planInto(p, all, t, settingsRef.current, {}, skillsRef.current);
        } finally {
          setPlanning(null);
        }
        if (slugRef.current === p.slug) setTickets(all);
        const n = pulsesUnder(all, t).length;
        say(`Plan prêt : ${n} pulse${n > 1 ? "s" : ""}. Je lance.`);
      }
      const queue = pulsesUnder(all, t)
        .filter((x) => x.status !== "done")
        .map((x) => x.id);
      if (!queue.length) return setError("Aucune pulse à exécuter : tout est déjà terminé.");
      await next({ project: ticket.project, mode, queue, current: null, awaiting: null, error: null });
    },
    [next],
  );

  const replyToSession = useCallback(
    async (ticket: Ticket, replyText: string, parentSession?: SessionRecord | null) => {
      const cleanReply = replyText.trim();
      if (!cleanReply) return;
      if (runRef.current.current) {
        return setError("Une exécution est déjà en cours. Attends la fin ou arrête-la avant de répondre.");
      }
      const p = projectsRef.current.find((x) => x.slug === ticket.project);
      if (!p) return setError("Projet introuvable.");
      let parent = parentSession ?? null;
      if (!parent) {
        const allSessions = await api.listSessions();
        const matching = allSessions
          .filter((x) => x.meta.ticketId === ticket.id && x.meta.project === p.slug)
          .sort((a, b) => b.meta.startedAt - a.meta.startedAt);
        parent = matching[0] ?? null;
      }
      const resumeId = parent ? extractSessionResumeId(parent.lines) : null;
      const parentEng = parent ? detectSessionEngine(parent.lines) : "—";
      const targetEngine: Settings["engine"] =
        parentEng === "agy" || parentEng === "claude" ? parentEng : settingsRef.current.engine;
      const useNativeResume = Boolean(resumeId && (targetEngine === "agy" || targetEngine === "claude"));
      const prompt = useNativeResume
        ? cleanReply
        : resolvePrompt("session_reply_followup", p, settingsRef.current, {
            ticketId: ticket.id,
            ticketTitle: ticket.title,
            replyText: cleanReply,
          });

      const all = await loadTickets(p.slug);
      const pulse = all.find((t) => t.id === ticket.id);
      if (pulse) {
        pulse.status = "running";
        await saveTicket(pulse);
        for (const t of rollupStatuses(all, pulse.id)) await saveTicket(t);
        if (slugRef.current === p.slug) setTickets(all);
      }
      const sessionId = crypto.randomUUID();
      const prev = runRef.current;
      const nextBase: RunState = {
        project: p.slug,
        mode: prev.project === p.slug ? prev.mode : p.mode,
        queue: prev.project === p.slug ? prev.queue : [],
        current: { ticketId: ticket.id, sessionId },
        awaiting: null,
        error: null,
        failedTicketId: null,
      };
      setRun(nextBase);
      if (pulse) setFocus(rootOf(all, pulse));
      setInfo(
        useNativeResume
          ? `Réponse envoyée à ${targetEngine === "agy" ? "Antigravity" : "Claude"} (reprise directe de la conversation).`
          : "Réponse envoyée à l'agent (suivi contextualisé).",
      );
      await api.startSession({
        sessionId,
        ticketId: ticket.id,
        project: p.slug,
        title: `${ticket.title} (Réponse)`,
        cwd: projectCwd(p),
        prompt,
        permissionMode: p.permissionMode,
        claudePath: engineBin({ ...settingsRef.current, engine: targetEngine }),
        engine: targetEngine,
        env: forgejoEnv(p, settingsRef.current),
        localAiUrl: settingsRef.current.localAiUrl,
        localAiModel: settingsRef.current.localAiModel,
        resumeSessionId: useNativeResume ? resumeId! : undefined,
      });
    },
    [setRun],
  );

  const finishPulse = useCallback(
    async (sessionId: string, code: number | null) => {
      const r = runRef.current;
      const activeList =
        r.activeRuns && r.activeRuns.length > 0
          ? r.activeRuns
          : r.current
            ? [{ ...r.current, cwd: "", mode: r.mode, worktree: false }]
            : [];
      const finishedRun = activeList.find((x) => x.sessionId === sessionId);
      if (!finishedRun) return;
      const res = results.current.get(sessionId);
      const rec = (await api.listSessions()).find((x) => x.meta.sessionId === sessionId);
      const stderrFailure = (rec?.lines ?? [])
        .map((l) => {
          try {
            const j = JSON.parse(l);
            return j?.type === "stderr" && typeof j.text === "string" ? j.text : "";
          } catch {
            return l;
          }
        })
        .find((txt) => /jetski: no output produced|auto-denied/i.test(txt));
      const success = code === 0 && !stderrFailure && (res ? !res.is_error : true);
      const all = await loadTickets(r.project!);
      const pulse = all.find((t) => t.id === finishedRun.ticketId);
      if (pulse) {
        const proj = r.project ? projectsRef.current.find((x) => x.slug === r.project) : undefined;
        if (proj) {
          const lines = rec?.lines ?? [];
          const logPath = await saveSessionRawLog(proj, pulse.id, sessionId, lines);
          const tok = extractSessionTokens(lines);
          await appendTraceLog(proj, {
            kind: "session",
            ticketId: pulse.id,
            sessionId,
            engine: settingsRef.current.engine,
            success,
            code,
            costUsd: tok?.costUsd ?? (typeof res?.total_cost_usd === "number" ? res.total_cost_usd : undefined),
            tokens: tok ?? undefined,
            logPath: logPath ?? undefined,
          });
          const detEng = detectSessionEngine(lines);
          const resolvedEng = (detEng === "agy" || detEng === "claude" || detEng === "local" ? detEng : settingsRef.current.engine) as Settings["engine"];
          const detModel = detectSessionModel(lines) ?? modelForSettings(settingsRef.current);
          const toolStats = extractSessionToolStats(lines);
          const durMs = rec?.meta.startedAt ? Math.max(1000, Date.now() - rec.meta.startedAt) : 0;
          const dur = durMs > 0 ? Math.max(1, Math.round(durMs / 1000)) : undefined;
          const failReason = !success
            ? (stderrFailure || detectSessionFailure(lines, code) || String(res?.result ?? "") || `Code de sortie ${code ?? "inconnu"}.`)
            : undefined;
          await recordTokenUsage(proj, {
            source: "session",
            action: `session:${pulse.type}`,
            ticketId: pulse.id,
            engine: resolvedEng,
            model: detModel,
            durationSec: dur,
            sessionId,
            ok: success,
            errorReason: failReason?.slice(0, 300),
            inputTokens: tok?.inputTokens ?? 0,
            outputTokens: tok?.outputTokens ?? 0,
            cacheReadTokens: tok?.cacheReadTokens ?? 0,
            cacheCreationTokens: tok?.cacheCreationTokens ?? 0,
            totalTokens: tok?.totalTokens ?? 0,
            costUsd: tok?.costUsd,
            exact: !!tok,
            ...toolStats,
          });
          await recordAiEvent(proj, {
            action: `session:${pulse.type}`,
            ticketId: pulse.id,
            engine: resolvedEng,
            model: detModel,
            durationMs: durMs,
            ok: success,
            ...(failReason ? classifyAiError(failReason) : {}),
          });
        }
        const elapsedSec = rec?.meta.startedAt
          ? Math.max(1, Math.round((Date.now() - rec.meta.startedAt) / 1000))
          : undefined;
        if (elapsedSec !== undefined) {
          pulse.actualDurationSeconds = (pulse.actualDurationSeconds ?? 0) + elapsedSec;
        }
        if (!success) {
          pulse.retryCount = (pulse.retryCount ?? 0) + 1;
        }
        pulse.status = success ? (r.mode === "auto" ? "done" : "testing") : "failed";
        if (!success) {
          const reason = stderrFailure || String(res?.result ?? "") || `Code de sortie ${code ?? "inconnu"}.`;
          pulse.body = appendFailureNote(pulse.body, reason);
        }
        await saveTicket(pulse);
        // Si un cycle se termine avec succès, synchroniser ses pulses enfants non terminées (done en auto, testing en HITL)
        // pour que le graphe reflète immédiatement les pulses réalisées par /wf-cycle.
        if (success && pulse.type === "cycle") {
          const childTargetStatus = r.mode === "auto" ? "done" : "testing";
          for (const ch of childrenOf(all, pulse.id).filter(isLeaf)) {
            if (ch.status !== "done" && ch.status !== "failed" && ch.status !== childTargetStatus) {
              ch.status = childTargetStatus;
              await saveTicket(ch);
            }
          }
        }
        for (const t of rollupStatuses(all, pulse.id)) await saveTicket(t);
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
      const remaining = activeList.filter((x) => x.sessionId !== sessionId);
      if (finishedRun.worktree && pulse) {
        const proj = r.project ? projectsRef.current.find((x) => x.slug === r.project) : undefined;
        if (proj) api.cleanupCycleWorktree(projectCwd(proj), pulse.id).catch(() => {});
      }
      const nextCurrent = remaining[0] ? { ticketId: remaining[0].ticketId, sessionId: remaining[0].sessionId } : null;
      const base = { ...r, current: nextCurrent, activeRuns: remaining };
      if (!success) {
        const reason = stderrFailure || String(res?.result ?? "") || `Code de sortie ${code ?? "inconnu"}.`;
        setRun({
          ...base,
          queue: [],
          error: `Échec sur ${finishedRun.ticketId} : ${reason.slice(0, 260)}`,
          failedTicketId: finishedRun.ticketId,
        });
        say(`Échec sur ${pulse?.title ?? finishedRun.ticketId}. J'attends tes instructions.`);
      } else if (remaining.length > 0) {
        setRun(base);
        say(`${pulse?.title ?? finishedRun.ticketId} terminé (${remaining.length} autre cycle toujours en cours).`);
      } else if (r.mode === "auto") {
        if (!base.queue.length) say("Feature terminée. Tout est livré.");
        await next(base);
      } else {
        setRun({ ...base, awaiting: finishedRun.ticketId });
        say(`${pulse?.title ?? "Pulse"} terminée. J'attends ton feu vert.`);
      }
    },
    [next, setRun],
  );

  // Session ouverte dans le Terminal (hors exécuteur) : le verdict de la session met à jour le ticket.
  const finishTerminal = useCallback(async (sessionId: string, code: number | null) => {
    const rec = (await api.listSessions()).find((x) => x.meta.sessionId === sessionId);
    if (!rec) return;
    if (settingsRef.current.terminalAutoClose) api.closeTerminal(sessionId).catch(() => {});
    const lastResult = [...rec.lines]
      .reverse()
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .find((j) => j?.type === "result" || typeof j?.status === "string");
    const isErr = lastResult?.is_error || (typeof lastResult?.status === "string" && lastResult.status !== "SUCCESS");
    const success = code === 0 && !isErr;
    const all = await loadTickets(rec.meta.project);
    const t = all.find((x) => x.id === rec.meta.ticketId);
    if (!t || t.status === "done") return;
    const p = projectsRef.current.find((x) => x.slug === rec.meta.project);
    if (p) {
      const logPath = await saveSessionRawLog(p, t.id, sessionId, rec.lines);
      const tok = extractSessionTokens(rec.lines);
      await appendTraceLog(p, {
        kind: "terminal",
        ticketId: t.id,
        sessionId,
        engine: settingsRef.current.engine,
        success,
        code,
        costUsd: tok?.costUsd,
        tokens: tok ?? undefined,
        logPath: logPath ?? undefined,
      });
      const detEng = detectSessionEngine(rec.lines);
      const resolvedEng = (detEng === "agy" || detEng === "claude" || detEng === "local" ? detEng : settingsRef.current.engine) as Settings["engine"];
      const detModel = detectSessionModel(rec.lines) ?? modelForSettings(settingsRef.current);
      const toolStats = extractSessionToolStats(rec.lines);
      const durMs = rec.meta.startedAt ? Math.max(1000, Date.now() - rec.meta.startedAt) : 0;
      const dur = durMs > 0 ? Math.max(1, Math.round(durMs / 1000)) : undefined;
      const failReason = !success
        ? (detectSessionFailure(rec.lines, code) || String(lastResult?.result ?? "") || `Session terminal en échec (code ${code ?? "inconnu"}).`)
        : undefined;
      await recordTokenUsage(p, {
        source: "terminal",
        action: `terminal:${t.type}`,
        ticketId: t.id,
        engine: resolvedEng,
        model: detModel,
        durationSec: dur,
        sessionId,
        ok: success,
        errorReason: failReason?.slice(0, 300),
        inputTokens: tok?.inputTokens ?? 0,
        outputTokens: tok?.outputTokens ?? 0,
        cacheReadTokens: tok?.cacheReadTokens ?? 0,
        cacheCreationTokens: tok?.cacheCreationTokens ?? 0,
        totalTokens: tok?.totalTokens ?? 0,
        costUsd: tok?.costUsd,
        exact: !!tok,
        ...toolStats,
      });
      await recordAiEvent(p, {
        action: `terminal:${t.type}`,
        ticketId: t.id,
        engine: resolvedEng,
        model: detModel,
        durationMs: durMs,
        ok: success,
        ...(failReason ? classifyAiError(failReason) : {}),
      });
    }
    const elapsedSec = rec.meta.startedAt
      ? Math.max(1, Math.round((Date.now() - rec.meta.startedAt) / 1000))
      : undefined;
    if (elapsedSec !== undefined) {
      t.actualDurationSeconds = (t.actualDurationSeconds ?? 0) + elapsedSec;
    }
    if (!success) {
      t.retryCount = (t.retryCount ?? 0) + 1;
    }
    t.status = success ? (p?.mode === "auto" ? "done" : "testing") : "failed";
    if (!success) {
      t.body = appendFailureNote(t.body, String(lastResult?.result ?? "") || `Session terminal terminée en échec (code ${code ?? "inconnu"}).`);
      setError(`Échec sur ${t.id} (${t.title}) dans le Terminal (code ${code ?? "inconnu"}).`);
      say(`Échec sur ${t.title}. Vérifie la session.`);
    }
    await saveTicket(t);
    for (const x of rollupStatuses(all, t.id)) await saveTicket(x);
    if (slugRef.current === rec.meta.project) setTickets(all);
  }, []);

  const command = useCallback(
    async (c: RunnerCommand) => {
      const r = runRef.current;
      if (c === "pause") return setRun({ ...r, mode: "human" });
      if (c === "resume") {
        if (r.awaiting) return next({ ...r, mode: "auto", awaiting: null, ...(await markDone(r)) });
        return setRun({ ...r, mode: "auto" });
      }
      if (c === "stop") {
        const active = r.activeRuns?.length ? r.activeRuns : r.current ? [r.current] : [];
        if (active.length) {
          setRun({ ...r, queue: [], error: null, failedTicketId: null });
          for (const ar of active) await api.stopSession(ar.sessionId);
        } else setRun({ ...r, queue: [], awaiting: null, error: null, failedTicketId: null });
        return;
      }
      if (!r.awaiting || !r.project) return;
      const all = await loadTickets(r.project);
      const pulse = all.find((t) => t.id === r.awaiting);
      if (c === "retry") return next({ ...r, awaiting: null, queue: [r.awaiting, ...r.queue] });
      if (pulse) {
        pulse.status = "done";
        await saveTicket(pulse);
        if (pulse.type === "cycle") {
          for (const ch of childrenOf(all, pulse.id).filter(isLeaf)) {
            if (ch.status !== "done") {
              ch.status = "done";
              await saveTicket(ch);
            }
          }
        }
        for (const t of rollupStatuses(all, pulse.id)) await saveTicket(t);
        if (slugRef.current === r.project) setTickets(all);
      }
      if (c === "validate") await next({ ...r, awaiting: null });
      else setRun({ ...r, awaiting: null, queue: [] });
    },
    [next, setRun],
  );

  /** Marque la pulse en attente comme terminée. */
  const markDone = async (r: RunState) => {
    if (!r.awaiting || !r.project) return {};
    const all = await loadTickets(r.project);
    const pulse = all.find((t) => t.id === r.awaiting);
    if (pulse) {
      pulse.status = "done";
      await saveTicket(pulse);
      if (pulse.type === "cycle") {
        for (const ch of childrenOf(all, pulse.id).filter(isLeaf)) {
          if (ch.status !== "done") {
            ch.status = "done";
            await saveTicket(ch);
          }
        }
      }
      for (const t of rollupStatuses(all, pulse.id)) await saveTicket(t);
      if (slugRef.current === r.project) setTickets(all);
    }
    return {};
  };

  const plan = useCallback(async (ticket: Ticket, opts: PlanOptions = {}) => {
    const p = projectsRef.current.find((x) => x.slug === ticket.project);
    if (!p || isLeaf(ticket)) return;
    const all = await loadTickets(p.slug);
    const t = all.find((x) => x.id === ticket.id) ?? ticket;
    if (!needsPlanning(all, t, opts)) return setError(`${t.id} est déjà découpé. Supprime ses enfants pour le redécouper, ou ajoute-les à la main.`);
    setPlanning(t.id);
    setPlanningStartedAt(Date.now());
    setPlanningStep("Préparation du contexte…");
    say("Je découpe le travail.");
    try {
      const next = await planInto(p, all, t, settingsRef.current, opts, skillsRef.current, setPlanningStep);
      if (slugRef.current === p.slug) setTickets(next);
      if (t.type === "feature" && opts.withPulses === false) {
        const cycles = childrenOf(next, t.id).filter((x) => x.type === "cycle").length;
        say(`Plan prêt : ${cycles} cycle${cycles > 1 ? "s" : ""}.`);
      } else {
        say(`Plan prêt : ${pulsesUnder(next, t).length} pulses.`);
      }
    } finally {
      setPlanning(null);
      setPlanningStep(null);
      setPlanningStartedAt(null);
    }
  }, []);

  const build = useCallback(
    async (request: string) => {
      const p = projectsRef.current.find((x) => x.slug === slugRef.current);
      if (!p) throw new Error("Choisis ou crée un projet d'abord.");
      const text = request.trim();
      if (!text) return;
      const firstLine = text.split(/\n|(?<=[.!?])\s/)[0];
      const title = firstLine.length > 80 ? firstLine.slice(0, 77) + "…" : firstLine;
      const all = await loadTickets(p.slug);
      const feature = newTicket(p, all, "feature", { title, body: text });
      await saveTicket(feature);
      setTickets([...all, feature]);
      setFocus(feature.id);
      say("Bien reçu.");
      if (runRef.current.current) return setError("Feature créée. Une exécution est déjà en cours : lance-la quand elle sera finie.");
      await launch(feature, p.mode);
    },
    [launch],
  );

  const openInTerminal = useCallback(async (ticket: Ticket) => {
    const p = projectsRef.current.find((x) => x.slug === ticket.project);
    if (!p) return;
    const all = await loadTickets(p.slug);
    const prompt = await buildSessionPrompt(
      p,
      all,
      all.find((t) => t.id === ticket.id) ?? ticket,
      settingsRef.current,
      skillsRef.current,
    );
    if (settingsRef.current.engine === "local") {
      setError("Le moteur Local gère les actions IA directes. Bascule vers Claude ou AGY pour ouvrir une session CLI.");
      return;
    }
    await api.openInTerminal({
      sessionId: crypto.randomUUID(),
      ticketId: ticket.id,
      project: p.slug,
      title: `${ticket.title} (Terminal)`,
      cwd: projectCwd(p),
      prompt,
      claudePath: engineBin(settingsRef.current),
      engine: settingsRef.current.engine,
      terminalApp: settingsRef.current.terminalApp,
      terminalGroup: settingsRef.current.terminalGroup,
      terminalFocus: settingsRef.current.terminalFocus,
      env: forgejoEnv(p, settingsRef.current),
    });
  }, []);

  const openBlankTerminal = useCallback(async (launch: "shell" | "claude") => {
    const p = projectsRef.current.find((x) => x.slug === slugRef.current);
    if (!p) return;
    if (launch !== "shell" && settingsRef.current.engine === "local") {
      setError("Le moteur Local gère les actions IA directes. Bascule vers Claude ou AGY pour ouvrir un terminal CLI.");
      return;
    }
    await api.openInTerminal({
      sessionId: crypto.randomUUID(),
      ticketId: "terminal",
      project: p.slug,
      title: `${launch === "shell" ? "Shell" : settingsRef.current.engine === "agy" ? "Antigravity" : "Claude"} (Terminal)`,
      cwd: projectCwd(p),
      prompt: "",
      claudePath: engineBin(settingsRef.current),
      engine: settingsRef.current.engine,
      terminalApp: settingsRef.current.terminalApp,
      terminalGroup: settingsRef.current.terminalGroup,
      terminalFocus: settingsRef.current.terminalFocus,
      launch,
      env: forgejoEnv(p, settingsRef.current),
    });
  }, []);

  const syncRef = useRef<HudSyncPayload>({
    project,
    tickets,
    focus,
    settings,
    run,
    planning,
  });
  syncRef.current = { project, tickets, focus, settings, run, planning };

  useEffect(() => {
    emit("hud-sync", syncRef.current).catch(() => {});
  }, [project, tickets, focus, settings, run, planning]);

  // Événements du backend et des fenêtres détachées.
  useEffect(() => {
    const un = [
      listen<{ sessionId: string; line: string }>("session-event", (e) => {
        try {
          const j = JSON.parse(e.payload.line);
          if (j.type === "result") {
            results.current.set(e.payload.sessionId, j);
          } else if (j.event === "result" && j.result && typeof j.result === "object") {
            results.current.set(e.payload.sessionId, {
              ...j.result,
              is_error: j.result.status !== "SUCCESS",
              result: j.result.response ?? j.result.text ?? "",
            });
          } else if (typeof j.status === "string" && (j.response !== undefined || j.usage !== undefined)) {
            results.current.set(e.payload.sessionId, {
              ...j,
              is_error: j.status !== "SUCCESS",
              result: j.response ?? j.text ?? "",
            });
          }
        } catch {
          /* ligne non JSON */
        }
      }),
      listen<{ sessionId: string; code: number | null }>("session-exit", (e) => {
        const { sessionId, code } = e.payload;
        const r = runRef.current;
        const isManagedRun = r.current?.sessionId === sessionId || Boolean(r.activeRuns?.some((x) => x.sessionId === sessionId));
        const p = isManagedRun ? finishPulse(sessionId, code) : finishTerminal(sessionId, code);
        p.catch((err) => setError(errMsg(err)));
      }),
      listen<RunnerCommand>("runner-command", (e) => {
        command(e.payload).catch((err) => setError(errMsg(err)));
      }),
      listen("runner-state-request", () => {
        emit("runner-state", runRef.current).catch(() => {});
      }),
      listen("hud-sync-request", () => {
        emit("hud-sync", syncRef.current).catch(() => {});
      }),
      listen<HudActionPayload>("hud-action", (e) => {
        const a = e.payload;
        if (a.type === "runner-command") command(a.command).catch((err) => setError(errMsg(err)));
        else if (a.type === "open-blank-terminal") openBlankTerminal(a.launch).catch((err) => setError(errMsg(err)));
        else if (a.type === "reload-tickets") reloadTickets().catch((err) => setError(errMsg(err)));
        else if (a.type === "focus-feature") setFocus(a.featureId);
      }),
    ];
    return () => un.forEach((p) => p.then((f) => f()));
  }, [finishPulse, finishTerminal, command, openBlankTerminal, reloadTickets]);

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
    skills,
    reloadSkills,
    saveSkill,
    deleteSkill,
    agents,
    reloadAgents,
    saveAgent,
    deleteAgent,
    rituals,
    reloadRituals,
    saveRitual,
    run,
    launch: (t, m) => launch(t, m).catch((e) => setError(errMsg(e))),
    replyToSession: (t, txt, parent) => replyToSession(t, txt, parent).catch((e) => setError(errMsg(e))),
    command,
    openInTerminal: (t) => openInTerminal(t).catch((e) => setError(errMsg(e))),
    openBlankTerminal: (l) => openBlankTerminal(l).catch((e) => setError(errMsg(e))),
    build: (r) => build(r).catch((e) => setError(errMsg(e))),
    plan: (t, opts) => plan(t, opts).catch((e) => setError(errMsg(e))),
    planning,
    planningStep,
    planningStartedAt,
    focus,
    setFocus,
    error,
    setError,
    info,
    setInfo,
    openInObsidian: async (path?: string) => {
      try {
        setInfo(await api.openInObsidian(path));
      } catch (e) {
        setError(errMsg(e));
      }
    },
    cliStatus,
    recheckCli,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
