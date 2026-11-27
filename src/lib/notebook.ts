import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { Project, SessionRecord } from "./types";
import { normalize, sessionEvents, type WorkflowState } from "./workflow";

// Carnet de suivi rempli par les agents pendant un workflow.
// Par défaut : docs/runs/run-AAAAMMJJ-HHMMSS.md dans le dossier du code (un fichier par run).
// Le motif se règle par projet ; AAAAMMJJ-HHMMSS (ou *) désigne l'horodatage du run :
// PulseDeck suit le fichier le plus récent qui correspond, créé ou modifié pendant la session.

export const DEFAULT_NOTEBOOK = "docs/runs/run-AAAAMMJJ-HHMMSS.md";

export interface NotebookEntry {
  n: number;
  text: string;
  /** Nœud du workflow auquel l'entrée se rattache (agent cité dans la ligne ou dans le titre de section). */
  node: string | null;
  heading: boolean;
  /** Ligne de tableau markdown : cellules (sans l'en-tête, qui n'est pas affichée). */
  cells?: string[];
}

const NOTEBOOK_RE = /(runs\/run-|carnet|suivi|journal|notebook|wf-log|progress)[^/]*\.(md|txt|log|jsonl?)$/i;

/** Fichier de carnet qu'un agent écrit pendant la session (repli si le motif ne trouve rien). */
export function detectNotebook(session: SessionRecord | undefined): string | null {
  for (const ev of sessionEvents(session)) {
    if (ev.kind !== "use") continue;
    const fp = ev.input?.file_path;
    if (typeof fp === "string" && /Edit|Write/.test(ev.name) && NOTEBOOK_RE.test(fp)) return fp;
    const cmd = ev.input?.command;
    if (typeof cmd === "string") {
      const m = cmd.match(/>>?\s*["']?([^\s"';|&]+)/);
      if (m && NOTEBOOK_RE.test(m[1])) return m[1];
    }
  }
  return null;
}

const absolute = (p: string, repo: string) => (p.startsWith("/") || p.startsWith("~") ? p : `${repo.replace(/\/$/, "")}/${p}`);

/** Résout le motif réglé (avec horodatage) vers le fichier du run en cours. */
async function resolvePattern(pattern: string, repo: string, since: number): Promise<string | null> {
  const full = absolute(pattern, repo);
  const m = full.match(/^(.*)\/([^/]*?)(AAAAMMJJ-HHMMSS|YYYYMMDD-HHMMSS|\*)([^/]*)$/);
  if (!m) return full;
  const found = await api.latestFile(m[1], m[2], m[4]).catch(() => null);
  if (!found) return null;
  // Le carnet doit appartenir à ce run (marge d'une minute).
  return found[1] >= since - 60_000 ? found[0] : null;
}

function parse(text: string, nodes: string[]): NotebookEntry[] {
  const keys = nodes.map((n) => ({ n, k: normalize(n) })).sort((a, b) => b.k.length - a.k.length);
  const find = (s: string) => {
    const t = normalize(s);
    return keys.find((x) => t.includes(x.k))?.n ?? null;
  };
  let section: string | null = null;
  const out: NotebookEntry[] = [];
  const rows = text.split(/\r?\n/);
  const isSep = (x: string | undefined) => !!x && /^\|?[\s:-]+\|[\s|:-]*$/.test(x.trim());
  rows.forEach((raw, i) => {
    const l = raw.trim();
    if (!l || /^-{3,}$/.test(l) || isSep(l)) return;
    if (l.startsWith("|")) {
      if (isSep(rows[i + 1])) return; // ligne d'en-tête : inutile à l'écran
      const cells = l.replace(/^\|\s*|\s*\|$/g, "").split(/\s*\|\s*/);
      out.push({ n: i, text: cells.join(" · "), node: find(cells.join(" ")) ?? section, heading: false, cells });
      return;
    }
    const h = l.match(/^#{1,6}\s+(.*)$/);
    if (h) {
      section = find(h[1]);
      out.push({ n: i, text: h[1], node: section, heading: true });
      return;
    }
    let line = l;
    let node: string | null = null;
    if (l.startsWith("{")) {
      try {
        const o = JSON.parse(l);
        node = o.node ?? o.agent ?? o.step ?? null;
        line = [o.ts ?? o.time, o.status ?? o.event, o.msg ?? o.message ?? o.text].filter(Boolean).join(" · ") || l;
      } catch {
        /* pas du JSON */
      }
    }
    node = node ?? find(line) ?? section;
    let t = line.replace(/^([-*>]|\d+\.)\s+/, "").replace(/^\|\s*|\s*\|$/g, "").replace(/\s*\|\s*/g, " · ");
    if (node && normalize(t).startsWith(normalize(node))) t = t.slice(node.length).replace(/^\s*[:\-–—·]\s*/, "") || t;
    out.push({ n: i, text: t, node, heading: false });
  });
  return out;
}

/** Suit le carnet pendant une session : relu toutes les 2 s. */
export function useNotebook(project: Project | null, session: SessionRecord | undefined, wf: WorkflowState | null) {
  const [entries, setEntries] = useState<NotebookEntry[]>([]);
  const [path, setPath] = useState<string | null>(null);
  const resolved = useRef<{ sid: string; path: string | null }>({ sid: "", path: null });
  const pattern = project?.notebook?.trim() || DEFAULT_NOTEBOOK;
  const repo = project?.repo || "";
  const detected = detectNotebook(session);
  const nodesKey = wf ? [...wf.steps.flat(), ...wf.extras].map((n) => n.name).join("|") : "";
  const sid = session?.meta.sessionId ?? "";
  const since = session?.meta.startedAt ?? 0;
  const running = !!session?.running;

  useEffect(() => {
    if (!project || !session) {
      setEntries([]);
      setPath(null);
      return;
    }
    let alive = true;
    const read = async () => {
      if (resolved.current.sid !== sid) resolved.current = { sid, path: null };
      // Tant que le fichier du run n'est pas trouvé, on le recherche (il est créé en cours de route).
      if (!resolved.current.path) {
        resolved.current.path = (await resolvePattern(pattern, repo, since)) ?? (detected ? absolute(detected, repo) : null);
      }
      const p = resolved.current.path;
      if (!alive) return;
      setPath(p);
      if (!p) return setEntries([]);
      const text = (await api.readAbs(p).catch(() => null)) ?? "";
      if (!alive) return;
      setEntries(parse(text, nodesKey ? nodesKey.split("|") : []).slice(-120));
    };
    read();
    const t = running ? setInterval(read, 2000) : undefined;
    return () => {
      alive = false;
      if (t) clearInterval(t);
    };
  }, [sid, running, pattern, repo, since, detected, nodesKey, !!project, !!session]);

  return { path, pattern, entries };
}
