import YAML from "yaml";
import { api, type DetectedProject } from "./api";
import type {
  AgentDefinition,
  CycleGateStatus,
  FrictionScore,
  LinkType,
  Project,
  ProjectSkill,
  PromptContract,
  PulseExecutionMode,
  PulseRitual,
  PulseWeight,
  Settings,
  Status,
  Ticket,
  TicketType,
} from "./types";
import { LINK_TYPES, isLeaf } from "./types";
import { STD_COLS, normType, normStatus, normalizeHeader, normalizeRow, parseCsv, toCsv } from "./csv";
import { DEFAULT_AGENTS, normalizeAgents } from "./featureAgents";
import { cleanPromptLimits, cleanPromptTemplates } from "./promptsConfig";

// Le vault est la source de vérité : un fichier Markdown + frontmatter YAML par élément.
//
//   ~/PulseDeck/
//     projects/<slug>/project.md
//     projects/<slug>/features/<ID>.md
//     projects/<slug>/cycles/<ID>.md
//     projects/<slug>/pulses/<ID>.md
//     brain/…            notes libres (injectées si un ticket les cite en [[lien]])
//     brain/journal/…    journal automatique des sessions

let vaultRoot = "";
export const getVaultRoot = () => vaultRoot;

export async function initVault(): Promise<string> {
  const info = await api.vaultInit();
  vaultRoot = info.root;
  return vaultRoot;
}

// ---------- frontmatter ----------

export function parseMd(content: string): { data: Record<string, unknown>; body: string } {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: content };
  let data: Record<string, unknown> = {};
  try {
    data = (YAML.parse(m[1]) as Record<string, unknown>) ?? {};
  } catch {
    data = {};
  }
  return { data, body: m[2].replace(/^\n+/, "") };
}

export function serializeMd(data: Record<string, unknown>, body: string): string {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    clean[k] = v;
  }
  return `---\n${YAML.stringify(clean).trimEnd()}\n---\n\n${body.trim()}\n`;
}

const unlink = (v: unknown): string => String(v ?? "").replace(/^\[\[|\]\]$/g, "").trim();
const link = (id: string) => `[[${id}]]`;

// ---------- réglages ----------

const SETTINGS_PATH = ".pulsedeck/settings.json";
const DEFAULT_SETTINGS: Settings = {
  engine: "claude", claudePath: "claude", agyPath: "agy",
  terminalApp: "integrated",
  terminalGroup: "project",
  terminalFocus: true,
  terminalAutoClose: false,
};

export const engineBin = (s: Settings): string => (s.engine === "agy" ? s.agyPath || "agy" : s.claudePath || "claude");

export const engineLabel = (engine: Settings["engine"], short = false): string => {
  if (engine === "agy") return short ? "AGY" : "Antigravity";
  if (engine === "local") return short ? "LOCAL" : "Local";
  return short ? "CLAUDE" : "Claude";
};

export const askAi = (cwd: string, prompt: string, s: Settings): Promise<string> => {
  if (s.engine === "local") {
    return api.localAiAsk(
      s.localAiUrl?.trim() || "http://localhost:11434/v1/chat/completions",
      s.localAiModel?.trim() || "qwen2.5-coder:7b",
      prompt,
      cwd,
      true,
    );
  }
  return api.aiAsk(cwd, prompt, engineBin(s), s.engine);
};

export async function loadSettings(): Promise<Settings> {
  const raw = await api.readText(SETTINGS_PATH);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      prompts: cleanPromptTemplates(parsed.prompts),
      promptLimits: cleanPromptLimits(parsed.promptLimits),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export const saveSettings = (s: Settings) =>
  api.writeText(
    SETTINGS_PATH,
    JSON.stringify(
      {
        ...s,
        prompts: cleanPromptTemplates(s.prompts),
        promptLimits: cleanPromptLimits(s.promptLimits),
      },
      null,
      2,
    ) + "\n",
  );

// ---------- projets ----------

export function slugify(s: string): string {
  return (
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "projet"
  );
}

const projectIndex = new Map<string, Project>();

export async function loadProjects(): Promise<Project[]> {
  const slugs = await api.listDirs("projects");
  const out: Project[] = [];
  for (const slug of slugs) {
    const raw = await api.readText(`projects/${slug}/project.md`);
    if (!raw) continue;
    const { data, body } = parseMd(raw);
    const rawCodes = data.ticket_codes as Record<string, unknown> | undefined;
    const ticketCodes: Partial<Record<TicketType, string>> | undefined =
      rawCodes && typeof rawCodes === "object"
        ? TYPES.reduce<Partial<Record<TicketType, string>>>((acc, t) => {
            const v = rawCodes[t];
            if (typeof v === "string" && v.trim()) acc[t] = v.trim().toUpperCase();
            return acc;
          }, {})
        : undefined;
    out.push({
      slug,
      name: String(data.name ?? slug),
      prefix: String(data.prefix ?? slug.slice(0, 3).toUpperCase()),
      repo: String(data.repo ?? ""),
      mode: data.mode === "human" ? "human" : "auto",
      permissionMode: (data.permission_mode as Project["permissionMode"]) ?? "acceptEdits",
      workflow: String(data.workflow ?? "wf-pulse"),
      scriptedWorkflow: data.scripted_workflow === true,
      maxParallel: Math.max(1, Math.floor(Number(data.max_parallel)) || 2),
      notebook: String(data.notebook ?? ""),
      ticketsCsv: String(data.tickets_csv ?? ""),
      ticketCodes: ticketCodes && Object.keys(ticketCodes).length ? ticketCodes : undefined,
      prompts: cleanPromptTemplates(data.prompts),
      forgejoUrl: data.forgejo_url ? String(data.forgejo_url) : undefined,
      forgejoRepos: Array.isArray(data.forgejo_repos) ? data.forgejo_repos.map(String).filter(Boolean) : undefined,
      forgejoAutoSync: data.forgejo_auto_sync === true,
      maxParallelAutopilotCycles: optInt(data.max_parallel_autopilot_cycles),
      maxParallelCopilotCycles: optInt(data.max_parallel_copilot_cycles),
      body,
    });
  }
  projectIndex.clear();
  for (const p of out) projectIndex.set(p.slug, p);
  return out;
}

export async function saveProject(p: Project): Promise<void> {
  const cleanCodes: Record<string, string> = {};
  for (const t of TYPES) {
    const v = p.ticketCodes?.[t]?.trim().toUpperCase();
    if (v) cleanCodes[t] = v;
  }
  const cleanPrompts = cleanPromptTemplates(p.prompts);
  const content = serializeMd(
    {
      type: "project",
      name: p.name,
      prefix: p.prefix,
      repo: p.repo,
      mode: p.mode,
      permission_mode: p.permissionMode,
      workflow: p.workflow,
      scripted_workflow: p.scriptedWorkflow || undefined,
      max_parallel: p.maxParallel ?? 2,
      notebook: p.notebook,
      tickets_csv: p.ticketsCsv,
      ticket_codes: Object.keys(cleanCodes).length ? cleanCodes : undefined,
      prompts: cleanPrompts,
      forgejo_url: p.forgejoUrl || undefined,
      forgejo_repos: p.forgejoRepos?.length ? p.forgejoRepos : undefined,
      forgejo_auto_sync: p.forgejoAutoSync || undefined,
      max_parallel_autopilot_cycles: p.maxParallelAutopilotCycles,
      max_parallel_copilot_cycles: p.maxParallelCopilotCycles,
    },
    p.body,
  );
  await api.writeText(`projects/${p.slug}/project.md`, content);
  projectIndex.set(p.slug, p);
}

/** Dossier où tournent les sessions : le repo du projet, sinon le dossier du projet dans le vault. */
export const projectCwd = (p: Project) => p.repo.trim() || `${vaultRoot}/projects/${p.slug}`;

/** Brouillon de projet pré-rempli à partir d'un dossier (nom, préfixe, pile, git, workflows…). */
export function draftFromDetection(d: DetectedProject): { project: Project; summary: string[] } {
  const bits: string[] = [];
  if (d.stack.length) bits.push(`Pile : ${d.stack.join(", ")}.`);
  if (d.isGit) bits.push(`Dépôt git${d.branch ? ` (branche ${d.branch})` : ""}.`);
  if (d.hasClaudeMd) bits.push("Les conventions du projet sont dans CLAUDE.md, que l'agent lit seul.");
  const body = [d.description, bits.join(" ")].filter(Boolean).join("\n\n");
  const summary = [
    ...d.stack,
    d.isGit ? `git${d.branch ? ` · ${d.branch}` : ""}` : "pas de git",
    d.hasClaudeMd ? "CLAUDE.md" : "",
    d.workflows.length ? `${d.workflows.length} workflows /wf` : "aucun workflow /wf",
    d.hasRunsDir ? "docs/runs ✓" : "",
  ].filter(Boolean);
  return {
    summary,
    project: {
      slug: "",
      name: d.name,
      prefix: d.prefix,
      repo: d.path,
      mode: "auto",
      permissionMode: "acceptEdits",
      workflow: "wf-pulse",
      notebook: "",
      ticketsCsv: "",
      body,
    },
  };
}

// ---------- tickets ----------

const FOLDER: Record<TicketType, string> = { flow: "flows", feature: "features", cycle: "cycles", pulse: "pulses", bug: "bugs" };
const TYPES = Object.keys(FOLDER) as TicketType[];

const optInt = (v: unknown): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
};

const optFriction = (v: unknown): FrictionScore | undefined => {
  const n = optInt(v);
  return n !== undefined && n >= 1 && n <= 5 ? (n as FrictionScore) : undefined;
};

const optWeight = (v: unknown): PulseWeight | undefined => {
  const s = String(v ?? "").trim().toUpperCase();
  return s === "LIGHT" || s === "STANDARD" || s === "HEAVY" ? s : undefined;
};

const optMode = (v: unknown): PulseExecutionMode | undefined => {
  const s = String(v ?? "").trim().toUpperCase();
  return s === "AUTOPILOT" || s === "COPILOT" ? s : undefined;
};

const GATE_STATUSES = new Set<CycleGateStatus>(["PENDING", "SHAPING", "IN_FLOW", "GATE_READY", "APPROVED", "PATCH_REQUIRED"]);
const optGateStatus = (v: unknown): CycleGateStatus | undefined => {
  const s = String(v ?? "").trim().toUpperCase() as CycleGateStatus;
  return GATE_STATUSES.has(s) ? s : undefined;
};

const optBool = (v: unknown): boolean | undefined => {
  if (v === true || v === "true" || v === "1") return true;
  if (v === false || v === "false" || v === "0") return false;
  return undefined;
};

const optSkills = (v: unknown): string[] | undefined => {
  if (Array.isArray(v)) {
    const arr = v.map(String).map((s) => s.trim()).filter(Boolean);
    return arr.length ? arr : undefined;
  }
  if (typeof v === "string" && v.trim()) {
    const arr = v.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
    return arr.length ? arr : undefined;
  }
  return undefined;
};

const optContract = (v: unknown): PromptContract | undefined => {
  let raw = v;
  if (typeof raw === "string") {
    if (!raw.trim()) return undefined;
    try {
      raw = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const contextFiles = Array.isArray(o.contextFiles)
    ? o.contextFiles.map(String)
    : Array.isArray(o.context_files)
      ? o.context_files.map(String)
      : [];
  const constraints = Array.isArray(o.constraints) ? o.constraints.map(String) : [];
  const objective = String(o.objective ?? "");
  const doneCriteria = String(o.doneCriteria ?? o.done_criteria ?? "");
  if (!contextFiles.length && !constraints.length && !objective && !doneCriteria) return undefined;
  return { contextFiles, objective, constraints, doneCriteria };
};

function toTicket(project: string, path: string, content: string): Ticket | null {
  const { data, body } = parseMd(content);
  const type = data.type as TicketType;
  if (!TYPES.includes(type)) return null;
  const links: Ticket["links"] = {};
  for (const lt of LINK_TYPES) {
    const v = data[lt];
    if (Array.isArray(v)) links[lt] = v.map(unlink).filter(Boolean);
  }
  return {
    id: String(data.id ?? path.split("/").pop()!.replace(/\.md$/, "")),
    project,
    type,
    title: String(data.title ?? "Sans titre"),
    status: (data.status as Status) ?? "todo",
    parent: data.parent ? unlink(data.parent) : null,
    order: Number(data.order ?? 0),
    links,
    cause: type === "bug" ? (data.cause === "unknown" ? "unknown" : "known") : undefined,
    workflow: data.workflow ? String(data.workflow) : undefined,
    created: String(data.created ?? ""),
    frictionScore: optFriction(data.friction_score),
    appetiteMaxCycles: optInt(data.appetite_max_cycles),
    initialHorizonMinutes: optInt(data.initial_horizon_minutes),
    humanReviewMinutes: optInt(data.human_review_minutes),
    retryBudget: optInt(data.retry_budget),
    circuitBreakerTripped: optBool(data.circuit_breaker_tripped),
    gateStatus: optGateStatus(data.gate_status),
    weight: optWeight(data.weight),
    executionMode: optMode(data.execution_mode),
    skillIds: optSkills(data.skill_ids),
    retryCount: optInt(data.retry_count),
    actualDurationSeconds: optInt(data.actual_duration_seconds),
    promptContract: optContract(data.prompt_contract),
    body,
    path,
  };
}

async function loadTicketsMd(slug: string): Promise<Ticket[]> {
  const out: Ticket[] = [];
  for (const t of TYPES) {
    const files = await api.listMd(`projects/${slug}/${FOLDER[t]}`);
    for (const f of files) {
      const tk = toTicket(slug, f.path, f.content);
      if (tk) out.push(tk);
    }
  }
  return out.sort((a, b) => a.order - b.order || idNum(a.id) - idNum(b.id));
}

const idNum = (id: string) => Number(id.split("-").pop()) || 0;

export const DEFAULT_TYPE_CODE: Partial<Record<TicketType, string>> = {
  flow: "flow",
  feature: "feat",
  cycle: "cycl",
  pulse: "puls",
  bug: "bug",
};

/** Préfixe d'identifiant selon le type de ticket (réglage projet, sinon défaut du type, sinon préfixe du projet). */
export const ticketPrefix = (project: Project, type: TicketType): string => {
  const custom = project.ticketCodes?.[type]?.trim();
  if (custom) return custom.toLowerCase();
  return DEFAULT_TYPE_CODE[type] ?? project.prefix;
};

/** Génère le prochain identifiant `<CODE>-<N>` pour un type de ticket donné. */
export function nextTicketId(project: Project, type: TicketType, existingIds: Iterable<string>): string {
  const code = ticketPrefix(project, type);
  const head = `${code}-`;
  let max = 0;
  for (const id of existingIds) {
    if (id.startsWith(head)) max = Math.max(max, idNum(id));
  }
  return `${code}-${max + 1}`;
}

async function saveTicketMd(t: Ticket): Promise<void> {
  const data: Record<string, unknown> = {
    id: t.id,
    type: t.type,
    title: t.title,
    status: t.status,
    parent: t.parent ? link(t.parent) : undefined,
    order: t.order,
    created: t.created,
    cause: t.type === "bug" ? (t.cause ?? "known") : undefined,
    workflow: t.workflow || undefined,
    friction_score: t.frictionScore,
    appetite_max_cycles: t.appetiteMaxCycles,
    initial_horizon_minutes: t.initialHorizonMinutes,
    human_review_minutes: t.humanReviewMinutes,
    retry_budget: t.retryBudget,
    circuit_breaker_tripped: t.circuitBreakerTripped,
    gate_status: t.gateStatus,
    weight: t.weight,
    execution_mode: t.executionMode,
    skill_ids: t.skillIds?.length ? t.skillIds : undefined,
    retry_count: t.retryCount,
    actual_duration_seconds: t.actualDurationSeconds,
    prompt_contract: t.promptContract,
    // Pour Obsidian : titre lisible dans la recherche et les [[liens]], filtre par étiquette.
    aliases: [t.title],
    tags: [`pulsedeck/${t.type}`],
  };
  for (const lt of LINK_TYPES) {
    const v = t.links[lt];
    if (v && v.length) data[lt] = v.map(link);
  }
  await api.writeText(t.path, serializeMd(data, t.body));
}

export function newTicket(
  project: Project,
  all: Ticket[],
  type: TicketType,
  fields: { title: string; body?: string; parent?: string | null },
): Ticket {
  const id = nextTicketId(project, type, all.map((t) => t.id));
  const siblings = all.filter((t) => sameKind(t.type, type) && (t.parent ?? null) === (fields.parent ?? null));
  return {
    id,
    project: project.slug,
    type,
    title: fields.title,
    status: "todo",
    parent: fields.parent ?? null,
    order: siblings.reduce((m, t) => Math.max(m, t.order), 0) + 1,
    links: {},
    created: new Date().toISOString().slice(0, 10),
    body: fields.body ?? "",
    path: `projects/${project.slug}/${FOLDER[type]}/${id}.md`,
  };
}

/** Pulses et bugs partagent le même ordre d'exécution. */
export const sameKind = (a: TicketType, b: TicketType) => a === b || (isLeaf({ type: a }) && isLeaf({ type: b }));


export const childrenOf = (all: Ticket[], id: string) =>
  all.filter((t) => t.parent === id).sort((a, b) => a.order - b.order);

/** Pulses d'un flow, d'une feature ou d'un cycle, dans l'ordre d'exécution. */
export function pulsesUnder(all: Ticket[], t: Ticket): Ticket[] {
  if (isLeaf(t)) return [t];
  if (t.type === "cycle") return childrenOf(all, t.id).filter(isLeaf);
  if (t.type === "flow") {
    return childrenOf(all, t.id).flatMap((c) => pulsesUnder(all, c));
  }
  return childrenOf(all, t.id)
    .filter((x) => x.type === "cycle")
    .flatMap((c) => childrenOf(all, c.id).filter(isLeaf));
}

/** Recalcule le statut des cycles, features et flows à partir de leurs enfants. Retourne les tickets modifiés. */
export function rollupStatuses(all: Ticket[], preserveId?: string): Ticket[] {
  const changed: Ticket[] = [];
  const derive = (kids: Ticket[]): Status | null => {
    if (!kids.length) return null;
    if (kids.every((k) => k.status === "done")) return "done";
    if (kids.some((k) => k.status === "failed")) return "failed";
    if (kids.some((k) => k.status === "running")) return "running";
    if (kids.some((k) => k.status === "testing")) return "testing";
    if (kids.some((k) => k.status === "done")) return "running";
    return "todo";
  };
  for (const type of ["cycle", "feature", "flow"] as TicketType[]) {
    for (const t of all.filter((x) => x.type === type)) {
      if (preserveId && t.id === preserveId) continue;
      const s = derive(childrenOf(all, t.id));
      if (s && s !== t.status) {
        t.status = s;
        changed.push(t);
      }
    }
  }
  return changed;
}

export function addLink(t: Ticket, type: LinkType, target: string) {
  const cur = t.links[type] ?? [];
  if (!cur.includes(target)) t.links = { ...t.links, [type]: [...cur, target] };
}

// ---------- cerveau ----------

export const wikilinks = (text: string) =>
  [...text.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => m[1].trim());

/** Notes du cerveau citées en [[lien]] dans les textes donnés (hors tickets). */
export async function linkedBrainNotes(texts: string[]): Promise<{ name: string; content: string }[]> {
  const names = new Set(texts.flatMap(wikilinks));
  if (!names.size) return [];
  const files = await api.listMd("brain", true);
  const out: { name: string; content: string }[] = [];
  for (const f of files) {
    const name = f.path.split("/").pop()!.replace(/\.md$/, "");
    if (names.has(name)) out.push({ name, content: f.content });
  }
  return out;
}

export async function writeJournal(entry: {
  ticket: Ticket;
  feature?: Ticket;
  sessionId: string;
  success: boolean;
  result: string;
  cost?: number;
}) {
  const date = new Date();
  const day = date.toISOString().slice(0, 10);
  const time = date.toTimeString().slice(0, 5);
  const path = `brain/journal/${day}-${entry.ticket.id}-${entry.sessionId.slice(0, 6)}.md`;
  const data = {
    type: "session",
    ticket: link(entry.ticket.id),
    feature: entry.feature ? link(entry.feature.id) : undefined,
    project: entry.ticket.project,
    date: day,
    status: entry.success ? "success" : "failed",
    cost_usd: entry.cost,
  };
  const body = `# Session ${entry.ticket.id} — ${entry.ticket.title}\n\n${day} ${time} · ${
    entry.success ? "réussie" : "échouée"
  }\n\n## Résultat\n\n${entry.result || "_(pas de résumé)_"}\n`;
  await api.writeText(path, serializeMd(data, body));
}

// ---------- tickets du projet : CSV dans le dossier du projet ----------
//
// Si le projet a un dossier de code, ses tickets vivent dans <dossier>/.pulsesdeck/tickets/tickets.csv (source de vérité,
// versionnable avec le code). Un fichier existant à un emplacement connu est repris tel quel. Le vault ne garde qu'un
// miroir Markdown (pour Obsidian et les [[liens]]), reconstruit depuis le CSV. Sans dossier de code : Markdown seul.

const CSV_CANDIDATES = [
  ".pulsesdeck/tickets/tickets.csv",
  ".pulsedeck/tickets/tickets.csv",
  ".pulsedeck/tickets.csv",
  ".pulsesdeck/tickets.csv",
  ".tickets/tickets.csv",
  "docs/tickets.csv",
  "tickets.csv",
];
const CSV_READ_MAX = 50_000_000;

const csvRoot = (p: Project) => p.repo.trim().replace(/\/+$/, "");

/** Chemin du CSV du projet : fichier choisi par l'utilisateur, sinon le premier emplacement connu qui existe, sinon par défaut. */
export async function csvPathFor(p: Project): Promise<{ path: string | null; autoDetected: boolean }> {
  const root = csvRoot(p);
  const custom = p.ticketsCsv.trim();
  if (custom) {
    if (custom.startsWith("/") || custom.startsWith("~")) return { path: custom, autoDetected: false };
    return { path: root ? `${root}/${custom.replace(/^\/+/, "")}` : null, autoDetected: false };
  }
  if (!root) return { path: null, autoDetected: false };
  for (const c of CSV_CANDIDATES) {
    if ((await api.readAbs(`${root}/${c}`, 1)) !== null) return { path: `${root}/${c}`, autoDetected: true };
  }
  return { path: `${root}/${CSV_CANDIDATES[0]}`, autoDetected: false };
}

const lastSeen = new Map<string, string>(); // chemin CSV → dernier contenu lu ou écrit (pour détecter les changements externes)
const mirrored = new Map<string, string>(); // chemin md → dernier contenu miroir écrit
const queues = new Map<string, Promise<unknown>>();
const serial = <T,>(key: string, fn: () => Promise<T>): Promise<T> => {
  const next = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
  queues.set(key, next.catch(() => undefined));
  return next;
};

const normLinkType = (raw: string): LinkType => {
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((LINK_TYPES as readonly string[]).includes(s)) return s as LinkType;
  if (s === "bloque" || s === "block") return "blocks";
  if (s === "depend" || s === "depends" || s === "dépend_de" || s === "depend_de") return "depends_on";
  if (s === "doublon" || s === "doublon_de" || s === "dup") return "duplicate";
  return "related";
};

const parseLinks = (v: string): Ticket["links"] => {
  const out: Ticket["links"] = {};
  for (const part of v.split(/[;,\n]/).map((x) => x.trim()).filter(Boolean)) {
    const [a, b] = part.includes(":") ? part.split(":", 2) : ["related", part];
    const lt = normLinkType(a);
    const target = b.trim();
    if (target && !(out[lt] ?? []).includes(target)) (out[lt] ??= []).push(target);
  }
  return out;
};
const linksToString = (l: Ticket["links"]) =>
  LINK_TYPES.flatMap((lt) => (l[lt] ?? []).map((id) => `${lt}:${id}`)).join(";");

function rowToTicket(p: Project, row: Record<string, string>, id: string): Ticket {
  const type = normType(row.type ?? "");
  return {
    id,
    project: p.slug,
    type,
    title: (row.title ?? "").trim() || "Sans titre",
    status: normStatus(row.status ?? ""),
    parent: (row.parent ?? "").trim() || null,
    order: Number(row.order) || 0,
    links: parseLinks(row.links ?? ""),
    cause: type === "bug" ? (row.cause === "unknown" ? "unknown" : "known") : undefined,
    workflow: row.workflow?.trim() || undefined,
    created: row.created ?? "",
    frictionScore: optFriction(row.pulse_friction),
    appetiteMaxCycles: optInt(row.pulse_appetite),
    initialHorizonMinutes: optInt(row.pulse_horizon),
    humanReviewMinutes: optInt(row.pulse_review_min),
    retryBudget: optInt(row.pulse_retry_budget),
    circuitBreakerTripped: optBool(row.pulse_cb_tripped),
    gateStatus: optGateStatus(row.pulse_gate_status),
    weight: optWeight(row.pulse_weight),
    executionMode: optMode(row.pulse_mode),
    skillIds: optSkills(row.pulse_skills),
    retryCount: optInt(row.pulse_retries),
    actualDurationSeconds: optInt(row.pulse_duration_s),
    promptContract: optContract(row.pulse_contract),
    body: row.description ?? "",
    path: `projects/${p.slug}/${FOLDER[type]}/${id}.md`,
  };
}

function ticketToRow(t: Ticket, base: Record<string, string> = {}): Record<string, string> {
  return {
    ...base,
    id: t.id,
    type: t.type,
    parent: t.parent ?? "",
    title: t.title,
    description: t.body,
    status: t.status,
    order: String(t.order),
    links: linksToString(t.links),
    cause: t.type === "bug" ? (t.cause ?? "known") : "",
    workflow: t.workflow ?? "",
    created: t.created,
    updated: base.updated ?? "",
    pulse_friction: t.frictionScore !== undefined ? String(t.frictionScore) : "",
    pulse_appetite: t.appetiteMaxCycles !== undefined ? String(t.appetiteMaxCycles) : "",
    pulse_horizon: t.initialHorizonMinutes !== undefined ? String(t.initialHorizonMinutes) : "",
    pulse_review_min: t.humanReviewMinutes !== undefined ? String(t.humanReviewMinutes) : "",
    pulse_retry_budget: t.retryBudget !== undefined ? String(t.retryBudget) : "",
    pulse_cb_tripped: t.circuitBreakerTripped !== undefined ? String(t.circuitBreakerTripped) : "",
    pulse_gate_status: t.gateStatus ?? "",
    pulse_weight: t.weight ?? "",
    pulse_mode: t.executionMode ?? "",
    pulse_skills: t.skillIds?.length ? t.skillIds.join(";") : "",
    pulse_retries: t.retryCount !== undefined ? String(t.retryCount) : "",
    pulse_duration_s: t.actualDurationSeconds !== undefined ? String(t.actualDurationSeconds) : "",
    pulse_contract: t.promptContract ? JSON.stringify(t.promptContract) : "",
  };
}

interface CsvFile {
  header: string[];
  rows: Record<string, string>[];
  text: string | null;
}

async function readCsv(path: string): Promise<CsvFile> {
  const text = await api.readAbs(path, CSV_READ_MAX);
  if (text === null) return { header: [...STD_COLS], rows: [], text: null };
  const t = parseCsv(text);
  const header = normalizeHeader(t.header);
  const rows = t.rows.map(normalizeRow);
  // Colonnes inconnues du fichier : on les garde après les colonnes standard.
  for (const r of rows) for (const k of Object.keys(r)) if (!header.includes(k)) header.push(k);
  // Valeurs canoniques. Sans type renseigné : un ticket qui a des enfants est une feature (ou un cycle s'il a un parent), sinon une pulse.
  const parents = new Set(rows.map((r) => (r.parent ?? "").trim()).filter(Boolean));
  for (const r of rows) {
    r.type = (r.type ?? "").trim() ? normType(r.type) : parents.has((r.id ?? "").trim()) ? ((r.parent ?? "").trim() ? "cycle" : "feature") : "pulse";
    r.status = normStatus(r.status ?? "");
  }
  return { header, rows, text };
}

async function writeCsv(path: string, f: CsvFile): Promise<void> {
  const text = toCsv(f.header, f.rows);
  if (text === f.text) return;
  await api.writeAbs(path, text);
  lastSeen.set(path, text);
}

/** Écrit (si besoin) le miroir Markdown d'un ticket dans le vault. */
async function mirror(t: Ticket): Promise<void> {
  const before = mirrored.get(t.path);
  const sig = JSON.stringify(t);
  if (before === sig) return;
  await saveTicketMd(t);
  mirrored.set(t.path, sig);
}

export async function loadTickets(slug: string): Promise<Ticket[]> {
  const p = projectIndex.get(slug);
  const path = p ? (await csvPathFor(p)).path : null;
  if (!p || !path) return loadTicketsMd(slug);
  return serial(path, async () => {
    const f = await readCsv(path);
    let tickets: Ticket[];
    if (f.text === null) {
      // Pas de CSV : on le crée, en y migrant les tickets déjà présents dans le vault.
      tickets = await loadTicketsMd(slug);
      const now = new Date().toISOString();
      f.rows = tickets.map((t) => ({ ...ticketToRow(t), updated: now }));
      await writeCsv(path, f);
    } else {
      const existingIds = f.rows.map((r) => (r.id ?? "").trim()).filter(Boolean);
      let fixed = false;
      const byId = new Map<string, Ticket>();
      for (const r of f.rows) {
        if (!r.id?.trim() && !(r.title ?? "").trim()) continue;
        if (!r.id?.trim()) {
          r.id = nextTicketId(p, normType(r.type ?? ""), existingIds);
          existingIds.push(r.id);
          fixed = true;
        }
        const id = r.id.trim();
        byId.set(id, rowToTicket(p, r, id));
      }
      tickets = [...byId.values()];
      if (fixed) await writeCsv(path, f);
      else lastSeen.set(path, f.text);
    }
    tickets.forEach((t, i) => t.order || (t.order = i + 1));
    for (const t of tickets) await mirror(t);
    return tickets.sort((a, b) => a.order - b.order || idNum(a.id) - idNum(b.id));
  });
}

export async function saveTicket(t: Ticket): Promise<void> {
  const p = projectIndex.get(t.project);
  const path = p ? (await csvPathFor(p)).path : null;
  if (!p || !path) return saveTicketMd(t);
  await serial(path, async () => {
    const f = await readCsv(path); // relecture : on ne perd pas ce qui a changé hors de l'app
    const i = f.rows.findIndex((r) => r.id === t.id);
    const row = ticketToRow(t, i >= 0 ? f.rows[i] : {});
    const same = i >= 0 && STD_COLS.every((c) => c === "updated" || (f.rows[i][c] ?? "") === (row[c] ?? ""));
    if (!same) {
      row.updated = new Date().toISOString();
      if (i >= 0) f.rows[i] = row;
      else f.rows.push(row);
      await writeCsv(path, f);
    }
    await mirror(t);
  });
}

export async function deleteTicket(t: Ticket): Promise<void> {
  const p = projectIndex.get(t.project);
  const path = p ? (await csvPathFor(p)).path : null;
  if (p && path) {
    await serial(path, async () => {
      const f = await readCsv(path);
      f.rows = f.rows.filter((r) => r.id !== t.id);
      await writeCsv(path, f);
    });
    mirrored.delete(t.path);
  }
  await api.trashFile(t.path);
}

/** Surveille le CSV du projet : appelle onChange quand il est modifié hors de l'app (agent, git pull, éditeur…). */
export function watchTickets(slug: string, onChange: () => void): () => void {
  let stop = false;
  const tick = async () => {
    if (stop) return;
    try {
      const p = projectIndex.get(slug);
      const path = p ? (await csvPathFor(p)).path : null;
      if (path) {
        const text = await api.readAbs(path, CSV_READ_MAX);
        const seen = lastSeen.get(path);
        if (text !== null) {
          if (seen === undefined) {
            lastSeen.set(path, text);
          } else if (text !== seen) {
            lastSeen.set(path, text);
            onChange();
          }
        }
      }
    } catch {
      /* fichier en cours d'écriture : on réessaie au prochain tour */
    }
  };
  const id = setInterval(tick, 2000);
  return () => {
    stop = true;
    clearInterval(id);
  };
}

// ---------- PULSE Skills & Rituels ----------

async function readProjectJson<T>(slug: string, filename: string, fallback: T): Promise<T> {
  const p = projectIndex.get(slug);
  const raw = p?.repo.trim()
    ? await api.readAbs(`${p.repo.replace(/\/+$/, "")}/.pulsesdeck/${filename}`)
    : await api.readText(`projects/${slug}/${filename}`);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeProjectJson<T>(slug: string, filename: string, data: T): Promise<void> {
  const p = projectIndex.get(slug);
  const json = JSON.stringify(data, null, 2) + "\n";
  if (p?.repo.trim()) {
    await api.writeAbs(`${p.repo.replace(/\/+$/, "")}/.pulsesdeck/${filename}`, json);
  } else {
    await api.writeText(`projects/${slug}/${filename}`, json);
  }
}

export const loadProjectSkills = (slug: string) => readProjectJson<ProjectSkill[]>(slug, "skills.json", []);
export const saveProjectSkills = (slug: string, skills: ProjectSkill[]) => writeProjectJson(slug, "skills.json", skills);
export const loadPulseRituals = (slug: string) => readProjectJson<PulseRitual[]>(slug, "rituals.json", []);
export const savePulseRituals = (slug: string, rituals: PulseRitual[]) => writeProjectJson(slug, "rituals.json", rituals);

// ---------- Registre unifié des agents ----------

const AGENTS_FILE = "agents.json";

const cloneDefaultAgents = (): AgentDefinition[] => normalizeAgents(DEFAULT_AGENTS);

/** Charge les agents du projet depuis `.pulsesdeck/agents.json` (seed idempotent si absent ou vide). */
export async function loadProjectAgents(slug: string): Promise<AgentDefinition[]> {
  const raw = await readProjectJson<unknown>(slug, AGENTS_FILE, null);
  if (raw === null || (Array.isArray(raw) && raw.length === 0)) {
    const seeded = cloneDefaultAgents();
    await writeProjectJson(slug, AGENTS_FILE, seeded);
    return seeded;
  }
  if (!Array.isArray(raw)) {
    return cloneDefaultAgents();
  }
  const normalized = normalizeAgents(raw as Partial<AgentDefinition>[]);
  if (normalized.length === 0) {
    return cloneDefaultAgents();
  }
  return normalized;
}

/** Enregistre la liste normalisée des agents du projet dans `.pulsesdeck/agents.json`. */
export async function saveProjectAgents(slug: string, agents: AgentDefinition[]): Promise<void> {
  await writeProjectJson(slug, AGENTS_FILE, normalizeAgents(agents));
}
