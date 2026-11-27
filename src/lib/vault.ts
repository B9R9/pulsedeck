import YAML from "yaml";
import { api, type DetectedProject } from "./api";
import type { LinkType, Project, Settings, Status, Ticket, TicketType } from "./types";
import { LINK_TYPES, isLeaf } from "./types";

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
const DEFAULT_SETTINGS: Settings = { claudePath: "claude" };

export async function loadSettings(): Promise<Settings> {
  const raw = await api.readText(SETTINGS_PATH);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export const saveSettings = (s: Settings) => api.writeText(SETTINGS_PATH, JSON.stringify(s, null, 2) + "\n");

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

export async function loadProjects(): Promise<Project[]> {
  const slugs = await api.listDirs("projects");
  const out: Project[] = [];
  for (const slug of slugs) {
    const raw = await api.readText(`projects/${slug}/project.md`);
    if (!raw) continue;
    const { data, body } = parseMd(raw);
    out.push({
      slug,
      name: String(data.name ?? slug),
      prefix: String(data.prefix ?? slug.slice(0, 3).toUpperCase()),
      repo: String(data.repo ?? ""),
      mode: data.mode === "human" ? "human" : "auto",
      permissionMode: (data.permission_mode as Project["permissionMode"]) ?? "acceptEdits",
      workflow: String(data.workflow ?? "wf-pulse"),
      notebook: String(data.notebook ?? ""),
      body,
    });
  }
  return out;
}

export async function saveProject(p: Project): Promise<void> {
  const content = serializeMd(
    { type: "project", name: p.name, prefix: p.prefix, repo: p.repo, mode: p.mode, permission_mode: p.permissionMode, workflow: p.workflow, notebook: p.notebook },
    p.body || `# ${p.name}\n\nDescription du projet, conventions, liens vers les notes du [[README|cerveau]].`,
  );
  await api.writeText(`projects/${p.slug}/project.md`, content);
}

/** Dossier où tournent les sessions : le repo du projet, sinon le dossier du projet dans le vault. */
export const projectCwd = (p: Project) => p.repo.trim() || `${vaultRoot}/projects/${p.slug}`;

/** Brouillon de projet pré-rempli à partir d'un dossier (nom, préfixe, pile, git, workflows…). */
export function draftFromDetection(d: DetectedProject): { project: Project; summary: string[] } {
  const bits: string[] = [];
  if (d.stack.length) bits.push(`Pile : ${d.stack.join(", ")}.`);
  if (d.isGit) bits.push(`Dépôt git${d.branch ? ` (branche ${d.branch})` : ""}.`);
  if (d.hasClaudeMd) bits.push("Les conventions du projet sont dans CLAUDE.md, que Claude Code lit seul.");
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
      workflow: d.workflows.includes("wf-pulse") ? "wf-pulse" : "none",
      notebook: "",
      body,
    },
  };
}

// ---------- tickets ----------

const FOLDER: Record<TicketType, string> = { feature: "features", cycle: "cycles", pulse: "pulses", bug: "bugs" };
const TYPES = Object.keys(FOLDER) as TicketType[];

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
    created: String(data.created ?? ""),
    body,
    path,
  };
}

export async function loadTickets(slug: string): Promise<Ticket[]> {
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

export async function saveTicket(t: Ticket): Promise<void> {
  const data: Record<string, unknown> = {
    id: t.id,
    type: t.type,
    title: t.title,
    status: t.status,
    parent: t.parent ? link(t.parent) : undefined,
    order: t.order,
    created: t.created,
    cause: t.type === "bug" ? (t.cause ?? "known") : undefined,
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
  const max = all.reduce((m, t) => Math.max(m, idNum(t.id)), 0);
  const id = `${project.prefix}-${max + 1}`;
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

export const deleteTicket = (t: Ticket) => api.trashFile(t.path);

export const childrenOf = (all: Ticket[], id: string) =>
  all.filter((t) => t.parent === id).sort((a, b) => a.order - b.order);

/** Pulses d'une feature ou d'un cycle, dans l'ordre d'exécution (cycle par cycle). */
export function pulsesUnder(all: Ticket[], t: Ticket): Ticket[] {
  if (isLeaf(t)) return [t];
  if (t.type === "cycle") return childrenOf(all, t.id).filter(isLeaf);
  return childrenOf(all, t.id)
    .filter((x) => x.type === "cycle")
    .flatMap((c) => childrenOf(all, c.id).filter(isLeaf));
}

/** Recalcule le statut des cycles et features à partir de leurs pulses. Retourne les tickets modifiés. */
export function rollupStatuses(all: Ticket[]): Ticket[] {
  const changed: Ticket[] = [];
  const derive = (kids: Ticket[]): Status | null => {
    if (!kids.length) return null;
    if (kids.every((k) => k.status === "done")) return "done";
    if (kids.some((k) => k.status === "failed")) return "failed";
    if (kids.some((k) => k.status === "running")) return "running";
    if (kids.some((k) => k.status === "review")) return "review";
    if (kids.some((k) => k.status === "done")) return "running";
    return "todo";
  };
  for (const type of ["cycle", "feature"] as TicketType[]) {
    for (const t of all.filter((x) => x.type === type)) {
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
