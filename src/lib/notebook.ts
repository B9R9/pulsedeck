import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { Project, SessionRecord } from "./types";
import { normalize, sessionEvents, type WorkflowState } from "./workflow";

// Carnet de suivi rempli par les agents pendant un workflow.
// Chemin réglé dans le projet, sinon détecté : premier fichier dont le nom évoque un carnet
// (carnet, suivi, journal, notebook, log) qu'un agent écrit pendant la session.

export interface NotebookEntry {
  n: number;
  text: string;
  /** Nœud du workflow auquel l'entrée se rattache (nom d'agent cité dans la ligne). */
  node: string | null;
}

const NOTEBOOK_RE = /(carnet|suivi|journal|notebook|wf-log|progress|log)[^/]*\.(md|txt|log|jsonl?)$/i;

export function detectNotebook(session: SessionRecord | undefined): string | null {
  for (const ev of sessionEvents(session)) {
    if (ev.kind !== "use") continue;
    const fp = ev.input?.file_path;
    if (typeof fp === "string" && /Edit|Write/.test(ev.name) && NOTEBOOK_RE.test(fp)) return fp;
    const cmd = ev.input?.command;
    if (typeof cmd === "string") {
      const m = cmd.match(/>>\s*["']?([^\s"';|&]+)/);
      if (m && NOTEBOOK_RE.test(m[1])) return m[1];
    }
  }
  return null;
}

function resolvePath(p: string, repo: string) {
  if (p.startsWith("/") || p.startsWith("~")) return p;
  return `${repo.replace(/\/$/, "")}/${p}`;
}

function parse(text: string, nodes: string[]): NotebookEntry[] {
  const keys = nodes.map((n) => ({ n, k: normalize(n) }));
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^-{3,}$/.test(l))
    .map((l, i) => {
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
      if (!node) {
        const t = normalize(line);
        node = keys.find((x) => t.includes(x.k))?.n ?? null;
      }
      let text = line.replace(/^[-*#>\s]+/, "");
      if (node && normalize(text).startsWith(normalize(node))) text = text.slice(node.length).replace(/^\s*[:\-–—]\s*/, "");
      return { n: i, text, node };
    });
}

/** Suit le carnet pendant une session : relu toutes les 2 s, seules les lignes ajoutées depuis le début de la session comptent. */
export function useNotebook(project: Project | null, session: SessionRecord | undefined, wf: WorkflowState | null) {
  const [entries, setEntries] = useState<NotebookEntry[]>([]);
  const [path, setPath] = useState<string | null>(null);
  const baseline = useRef<{ sid: string; path: string; len: number } | null>(null);
  const configured = project?.notebook?.trim();
  const detected = detectNotebook(session);
  const raw = configured || detected;
  const full = raw && project ? resolvePath(raw, project.repo || "") : null;
  const nodeNames = wf ? [...wf.steps.flat(), ...wf.extras].map((n) => n.name) : [];
  const nodesKey = nodeNames.join("|");
  const sid = session?.meta.sessionId ?? "";
  const running = !!session?.running;

  useEffect(() => {
    setPath(full);
    if (!full) {
      setEntries([]);
      return;
    }
    let alive = true;
    const read = async () => {
      const text = (await api.readAbs(full).catch(() => null)) ?? "";
      if (!alive) return;
      const b = baseline.current;
      if (!b || b.sid !== sid || b.path !== full) {
        // Fichier déjà connu avant la session : on ne garde que la suite. Détecté en cours de route : tout.
        baseline.current = { sid, path: full, len: configured && running ? text.length : 0 };
      }
      const fresh = text.slice(Math.min(baseline.current!.len, text.length));
      const list = parse(fresh || text, nodesKey ? nodesKey.split("|") : []);
      setEntries(list.slice(-80));
    };
    read();
    const t = running ? setInterval(read, 2000) : undefined;
    return () => {
      alive = false;
      if (t) clearInterval(t);
    };
  }, [full, sid, running, nodesKey, configured]);

  return { path, entries };
}
