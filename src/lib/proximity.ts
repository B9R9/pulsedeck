import { api } from "./api";
import type { Project, Ticket } from "./types";
import { projectCwd } from "./vault";

export type ProximityLevel = "p1" | "p2" | "p3" | "create";

export interface ProximityEntry {
  path: string;
  note?: string;
}

export interface ProximityScope {
  p1: ProximityEntry[];
  p2: ProximityEntry[];
  p3: ProximityEntry[];
  create: ProximityEntry[];
  p4Note?: string;
}

export interface CodeGraphNode {
  exports?: string[];
  imports?: string[];
  importedBy?: string[];
}

export interface CodeGraphJson {
  sha?: string | null;
  generatedAt?: string;
  nodes: Record<string, CodeGraphNode>;
}

const HEADER_RE = /^#{1,4}\s*(?:Périmètre\s*&\s*Proximité|Proximité|Fichiers\s+concernés)\s*$/i;

function parseEntry(rawLine: string): ProximityEntry | null {
  const cleaned = rawLine.replace(/^\s*[-*]\s*/, "").trim();
  if (!cleaned || /^\*\(.*\)\*$/.test(cleaned)) return null;
  // Format attendu : `chemin/fichier.ts` (note optionnelle) ou chemin/fichier.ts (note)
  const bt = cleaned.match(/^`([^`]+)`(?:\s*\(([^)]+)\)|\s*[—–-]\s*(.+))?$/);
  if (bt) {
    return { path: bt[1].trim(), note: (bt[2] ?? bt[3])?.trim() || undefined };
  }
  const plain = cleaned.match(/^([^\s(]+)(?:\s*\(([^)]+)\)|\s*[—–-]\s*(.+))?$/);
  if (plain && (plain[1].includes("/") || plain[1].includes("."))) {
    return { path: plain[1].trim(), note: (plain[2] ?? plain[3])?.trim() || undefined };
  }
  return null;
}

function ownTicketProximity(ticket: Ticket): ProximityScope | null {
  const parsed = parseProximity(ticket.body);
  if (parsed) return parsed;
  const ctx = ticket.promptContract?.contextFiles?.filter(Boolean) ?? [];
  if (ctx.length) {
    return {
      p1: ctx.map((path) => ({ path, note: "contrat pulse" })),
      p2: [],
      p3: [],
      create: [],
    };
  }
  return null;
}

/** Extrait la section `## Périmètre & Proximité` (ou des lignes inline `**P1** : ...`) depuis la description d'un ticket. */
export function parseProximity(body: string): ProximityScope | null {
  if (!body.trim()) return null;
  const lines = body.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => HEADER_RE.test(l.trim()));

  const scope: ProximityScope = { p1: [], p2: [], p3: [], create: [] };
  const addInline = (lvl: ProximityLevel, rest: string) => {
    for (const p of extractMentionedPaths(rest)) {
      if (!scope[lvl].some((x) => x.path === p)) scope[lvl].push({ path: p });
    }
  };

  if (startIdx === -1) {
    for (const line of lines) {
      const t = line.trim();
      let m = t.match(/^[-*]?\s*\*\*P1[^*]*\*\*\s*[:：]\s*(.+)$/i);
      if (m) { addInline("p1", m[1]); continue; }
      m = t.match(/^[-*]?\s*\*\*P2[^*]*\*\*\s*[:：]\s*(.+)$/i);
      if (m) { addInline("p2", m[1]); continue; }
      m = t.match(/^[-*]?\s*\*\*P3[^*]*\*\*\s*[:：]\s*(.+)$/i);
      if (m) { addInline("p3", m[1]); continue; }
      m = t.match(/^[-*]?\s*\*\*[ÀA]\s+créer[^*]*\*\*\s*[:：]\s*(.+)$/i);
      if (m) { addInline("create", m[1]); continue; }
    }
    const totalInline = scope.p1.length + scope.p2.length + scope.p3.length + scope.create.length;
    return totalInline > 0 ? scope : null;
  }

  let current: ProximityLevel | "p4" | null = null;

  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{1,3}\s+/.test(line.trim())) break; // Section suivante

    const trimmed = line.trim();
    if (/^[-*]?\s*\*\*P1\b/i.test(trimmed)) {
      current = "p1";
      const rest = trimmed.replace(/^[-*]?\s*\*\*P1[^*]*\*\*\s*[:：]?\s*/i, "");
      if (rest) addInline("p1", rest);
      continue;
    }
    if (/^[-*]?\s*\*\*P2\b/i.test(trimmed)) {
      current = "p2";
      const rest = trimmed.replace(/^[-*]?\s*\*\*P2[^*]*\*\*\s*[:：]?\s*/i, "");
      if (rest) addInline("p2", rest);
      continue;
    }
    if (/^[-*]?\s*\*\*P3\b/i.test(trimmed)) {
      current = "p3";
      const rest = trimmed.replace(/^[-*]?\s*\*\*P3[^*]*\*\*\s*[:：]?\s*/i, "");
      if (rest) addInline("p3", rest);
      continue;
    }
    if (/^[-*]?\s*\*\*À créer\b/i.test(trimmed) || /^[-*]?\s*\*\*A créer\b/i.test(trimmed)) {
      current = "create";
      const rest = trimmed.replace(/^[-*]?\s*\*\*[ÀA]\s+créer[^*]*\*\*\s*[:：]?\s*/i, "");
      if (rest) addInline("create", rest);
      continue;
    }
    const p4Match = trimmed.match(/^[-*]?\s*\*\*P4[^*]*\*\*\s*[:：]?\s*(.*)$/i);
    if (p4Match) {
      current = "p4";
      if (p4Match[1]?.trim()) scope.p4Note = p4Match[1].trim();
      continue;
    }

    if (!current || current === "p4") continue;
    if (/^\s*[-*]\s+/.test(line)) {
      const entry = parseEntry(line);
      if (entry) scope[current].push(entry);
    }
  }

  const total = scope.p1.length + scope.p2.length + scope.p3.length + scope.create.length;
  return total > 0 || scope.p4Note ? scope : null;
}

function collectDescendants(all: Ticket[], rootId: string): Ticket[] {
  const out: Ticket[] = [];
  const queue = [rootId];
  const seen = new Set<string>([rootId]);
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const t of all) {
      if (t.parent === id && !seen.has(t.id)) {
        seen.add(t.id);
        out.push(t);
        queue.push(t.id);
      }
    }
  }
  return out;
}

/** Retourne le périmètre propre du ticket, ou agrégé depuis ses descendants (feature / cycle). */
export function resolveTicketProximity(
  ticket: Ticket,
  allTickets: Ticket[],
): { scope: ProximityScope | null; inheritedFromCount: number } {
  const own = ownTicketProximity(ticket);
  if (own) return { scope: own, inheritedFromCount: 0 };

  if (ticket.type !== "flow" && ticket.type !== "feature" && ticket.type !== "cycle") {
    return { scope: null, inheritedFromCount: 0 };
  }

  const descendants = collectDescendants(allTickets, ticket.id);
  const rank = new Map<string, { level: ProximityLevel; note?: string }>();
  const priority: Record<ProximityLevel, number> = { p1: 4, create: 3, p2: 2, p3: 1 };
  let contributors = 0;

  for (const child of descendants) {
    const childScope = ownTicketProximity(child);
    if (!childScope) continue;
    contributors++;
    for (const lvl of ["p1", "create", "p2", "p3"] as const) {
      for (const entry of childScope[lvl]) {
        const existing = rank.get(entry.path);
        if (!existing || priority[lvl] > priority[existing.level]) {
          rank.set(entry.path, { level: lvl, note: entry.note ?? child.id });
        }
      }
    }
  }

  if (!rank.size) return { scope: null, inheritedFromCount: 0 };

  const aggregated: ProximityScope = { p1: [], p2: [], p3: [], create: [] };
  for (const [filePath, info] of Array.from(rank.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    aggregated[info.level].push({ path: filePath, note: info.note });
  }
  return { scope: aggregated, inheritedFromCount: contributors };
}

/** Extrait des chemins de fichiers probables mentionnés dans un texte (description du ticket). */
export function extractMentionedPaths(text: string): string[] {
  const found = new Set<string>();
  const re = /(?:^|[\s`(])([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+\.[a-zA-Z0-9]+)/g;
  for (const m of text.matchAll(re)) {
    found.add(m[1]);
  }
  return Array.from(found);
}

/** Calcule P1/P2/P3/P4 côté client depuis `.pulsesdeck/code-graph.json`. */
export function computeProximityFromGraph(
  graph: CodeGraphJson,
  seeds: string[],
  maxDepth = 2,
): ProximityScope {
  const distance = new Map<string, number>();
  const reason = new Map<string, string>();
  const queue: string[] = [];

  for (const s of seeds) {
    if (!graph.nodes[s]) continue;
    distance.set(s, 0);
    reason.set(s, "cible directe");
    queue.push(s);
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const d = distance.get(cur)!;
    if (d >= maxDepth) continue;
    const node = graph.nodes[cur];
    for (const imp of node?.imports ?? []) {
      if (!distance.has(imp) && graph.nodes[imp]) {
        distance.set(imp, d + 1);
        reason.set(imp, `importé par ${cur}`);
        queue.push(imp);
      }
    }
    for (const by of node?.importedBy ?? []) {
      if (!distance.has(by) && graph.nodes[by]) {
        distance.set(by, d + 1);
        reason.set(by, `importe ${cur}`);
        queue.push(by);
      }
    }
  }

  const scope: ProximityScope = { p1: [], p2: [], p3: [], create: [] };
  let p4Count = 0;

  for (const f of Object.keys(graph.nodes).sort()) {
    const d = distance.get(f);
    if (d === 0) scope.p1.push({ path: f });
    else if (d === 1) scope.p2.push({ path: f, note: reason.get(f) });
    else if (d !== undefined && d >= 2) scope.p3.push({ path: f, note: reason.get(f) });
    else p4Count++;
  }

  for (const s of seeds) {
    if (!graph.nodes[s]) scope.create.push({ path: s, note: "absent du graphe" });
  }
  scope.p4Note = `${p4Count} fichiers ignorés`;
  return scope;
}

export function formatProximityMarkdown(scope: ProximityScope): string {
  const lines = ["## Périmètre & Proximité"];
  lines.push("- **P1 (Direct — à modifier)** :");
  if (scope.p1.length) scope.p1.forEach((x) => lines.push(`  - \`${x.path}\`${x.note ? ` (${x.note})` : ""}`));
  else lines.push("  - *(aucun)*");

  lines.push("- **P2 (Impact — appelants / contrats)** :");
  if (scope.p2.length) scope.p2.forEach((x) => lines.push(`  - \`${x.path}\`${x.note ? ` (${x.note})` : ""}`));
  else lines.push("  - *(aucun)*");

  lines.push("- **P3 (Périphérie — contexte / tests)** :");
  if (scope.p3.length) scope.p3.forEach((x) => lines.push(`  - \`${x.path}\`${x.note ? ` (${x.note})` : ""}`));
  else lines.push("  - *(aucun)*");

  lines.push("- **À créer** :");
  if (scope.create.length) scope.create.forEach((x) => lines.push(`  - \`${x.path}\`${x.note ? ` (${x.note})` : ""}`));
  else lines.push("  - *(à compléter si besoin)*");

  if (scope.p4Note) lines.push(`- **P4 (Hors périmètre)** : ${scope.p4Note}`);
  return lines.join("\n");
}

/**
 * Retourne le bloc Markdown « Périmètre & Proximité » agrégé depuis les descendants
 * (uniquement si le ticket ne contient pas déjà sa propre section).
 */
export function resolveAggregatedProximity(ticket: Ticket, allTickets: Ticket[]): string {
  const { scope, inheritedFromCount } = resolveTicketProximity(ticket, allTickets);
  if (!scope || inheritedFromCount === 0) return "";
  return formatProximityMarkdown(scope);
}

/**
 * Résout le bloc « Périmètre & Proximité » à injecter dans un prompt :
 * - si le ticket a déjà sa propre section, retourne "" (déjà présente dans `ticket.body`) ;
 * - sinon, retourne le périmètre agrégé depuis les sous-tickets ;
 * - sinon, tente de le calculer à la volée depuis `.pulsesdeck/code-graph.json` à partir des chemins mentionnés.
 */
export async function resolvePromptProximity(
  project: Project,
  ticket: Ticket,
  allTickets: Ticket[],
  extraText = "",
): Promise<string> {
  if (parseProximity(ticket.body)) return "";
  const { scope, inheritedFromCount } = resolveTicketProximity(ticket, allTickets);
  if (scope && inheritedFromCount > 0) return formatProximityMarkdown(scope);

  const seeds = Array.from(
    new Set([
      ...(ticket.promptContract?.contextFiles ?? []),
      ...extractMentionedPaths(`${ticket.title}\n${ticket.body}\n${extraText}`),
    ]),
  );
  if (!seeds.length) return "";
  try {
    const raw = await api.readAbs(`${projectCwd(project)}/.pulsesdeck/code-graph.json`, 2_000_000);
    if (!raw) return "";
    const graph = JSON.parse(raw) as CodeGraphJson;
    const computed = computeProximityFromGraph(graph, seeds, 2);
    if (!computed.p1.length && !computed.create.length) return "";
    return formatProximityMarkdown(computed);
  } catch {
    return "";
  }
}

/** Insère ou remplace la section `## Périmètre & Proximité` dans le corps d'un ticket. */
export function upsertProximityInBody(body: string, scope: ProximityScope): string {
  const block = formatProximityMarkdown(scope);
  const lines = body.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => HEADER_RE.test(l.trim()));
  if (startIdx === -1) {
    return body.trim() ? `${body.trim()}\n\n${block}` : block;
  }
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^#{1,3}\s+/.test(lines[i].trim())) {
      endIdx = i;
      break;
    }
  }
  const before = lines.slice(0, startIdx).join("\n").trimEnd();
  const after = lines.slice(endIdx).join("\n").trimStart();
  return [before, block, after].filter(Boolean).join("\n\n");
}
