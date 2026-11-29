import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { SessionRecord, Ticket } from "../lib/types";
import { sessionEvents } from "../lib/workflow";

type Change = { old: string; next: string };
export type FileEntry = { path: string; kind: "created" | "edited" | "read"; changes: Change[] };

/** Fichiers vus par les sessions + leurs modifications, reconstruites depuis les appels Edit/Write (pas de git). */
export function collectFiles(sessions: SessionRecord[]): FileEntry[] {
  const map = new Map<string, FileEntry>();
  for (const s of sessions) {
    for (const ev of sessionEvents(s)) {
      if (ev.kind !== "use") continue;
      const path = ev.input?.file_path ?? ev.input?.notebook_path;
      if (typeof path !== "string") continue;
      const e = map.get(path) ?? { path, kind: "read", changes: [] };
      if (ev.name === "Write") {
        e.kind = e.kind === "read" ? "created" : e.kind;
        e.changes.push({ old: "", next: String(ev.input.content ?? "") });
      } else if (ev.name === "Edit") {
        e.kind = e.kind === "created" ? "created" : "edited";
        e.changes.push({ old: String(ev.input.old_string ?? ""), next: String(ev.input.new_string ?? "") });
      } else if (ev.name === "MultiEdit") {
        e.kind = e.kind === "created" ? "created" : "edited";
        for (const x of ev.input.edits ?? []) e.changes.push({ old: String(x.old_string ?? ""), next: String(x.new_string ?? "") });
      }
      map.set(path, e);
    }
  }
  return [...map.values()];
}

// ---------- démo : une session factice, au même format que le flux stream-json ----------

const DEMO_FULL: Record<string, string> = {
  "src/components/Hud.tsx": 'import { useMemo } from "react";\nimport { FilesView } from "./FilesView";\nimport { Reactor } from "./Reactor";\n\nexport function Hud() {\n  const featureSessions = useSessions();\n  return <FilesView sessions={featureSessions} />;\n}\n',
  "src/components/FilesView.tsx": 'export function FilesView() {\n  return <div className="files-view" />;\n}\n',
  "src/styles.css": ".stage-area { position: relative; }\n.files-view { position: absolute; inset: 34px 0 0 0; }\n.legend { bottom: 4px; }\n",
};

/** Arbre factice de la démo : 1 feature, 2 cycles, 5 pulses. */
const dt = (id: string, type: Ticket["type"], parent: string | null, title: string, order: number): Ticket => ({
  id, project: "demo", type, title, status: type === "pulse" ? "running" : "todo", parent, order, links: {}, created: "", body: "", path: "",
});
export const DEMO_TICKETS: Ticket[] = [
  dt("DEMO-F", "feature", null, "Feature démo", 0),
  dt("DEMO-C1", "cycle", "DEMO-F", "Cycle A", 0),
  dt("DEMO-C2", "cycle", "DEMO-F", "Cycle B", 1),
  dt("DEMO-P1", "pulse", "DEMO-C1", "Pulse 1", 0),
  dt("DEMO-P2", "pulse", "DEMO-C1", "Pulse 2", 1),
  dt("DEMO-P3", "pulse", "DEMO-C1", "Pulse 3", 2),
  dt("DEMO-P4", "pulse", "DEMO-C2", "Pulse 4", 0),
  dt("DEMO-P5", "pulse", "DEMO-C2", "Pulse 5", 1),
];

/** Session factice par pulse (index i) : fichier propre, fichiers partagés (Hud.tsx écrit par 2 pulses = conflit, types.ts lu par tous). */
export function demoSession(ticketId: string, i = 0): SessionRecord {
  const use = (id: string, name: string, input: object) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
  const own = `src/components/Part${i + 1}.tsx`;
  const lines = [
    JSON.stringify({ type: "system", subtype: "init" }),
    use("d0", "Read", { file_path: "src/lib/types.ts" }),
    ...(i % 3 === 0 ? [use("d1", "Edit", { file_path: "src/components/Hud.tsx", old_string: 'import { Graph } from "./Graph";', new_string: 'import { FilesView } from "./FilesView";' })] : []),
    ...(i % 3 === 1 ? [use("d1", "Edit", { file_path: "src/components/Hud.tsx", old_string: "<Graph feature={feature} />", new_string: "<FilesView sessions={featureSessions} />" })] : []),
    ...(i % 3 === 2 ? [use("d1", "Edit", { file_path: "src/styles.css", old_string: ".graph { position: absolute; }", new_string: ".files-view { position: absolute; inset: 34px 0 0 0; }" })] : []),
    use("d2", "Write", { file_path: own, content: `export function Part${i + 1}() {\n  return null;\n}\n` }),
  ];
  return { meta: { sessionId: `demo-${i}`, ticketId, project: "", title: "Démo", cwd: "", startedAt: 0 }, lines, running: true, exitCode: null };
}

// ---------- panneau fichier : diff / fichier complet ----------

const LABEL = { created: "créé", edited: "modifié", read: "lu" } as const;
const lines = (s: string) => (s ? s.split("\n") : []);

function Diff({ changes }: { changes: Change[] }) {
  if (!changes.length) return <div className="files-empty">Fichier lu, non modifié.</div>;
  return (
    <pre className="files-diff">
      {changes.map((c, i) => (
        <div key={i} className="files-hunk">
          {lines(c.old).map((l, k) => (
            <div key={`o${k}`} className="d-del">- {l}</div>
          ))}
          {lines(c.next).slice(0, 400).map((l, k) => (
            <div key={`n${k}`} className="d-add">+ {l}</div>
          ))}
        </div>
      ))}
    </pre>
  );
}

function FullFile({ file }: { file: FileEntry }) {
  const [text, setText] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setText(undefined);
    if (DEMO_FULL[file.path]) return setText(DEMO_FULL[file.path]);
    api.readAbs(file.path, 2_000_000).then(setText).catch(() => setText(null));
  }, [file.path]);
  // Lignes ajoutées par la session : surlignées dans le fichier complet.
  const added = useMemo(() => new Set(file.changes.flatMap((c) => lines(c.next)).filter((l) => l.trim())), [file]);
  if (text === undefined) return <div className="files-empty">Chargement…</div>;
  if (text === null) return <div className="files-empty">Fichier introuvable (supprimé, ou chemin relatif).</div>;
  return (
    <pre className="files-diff files-full">
      {text.split("\n").map((l, i) => (
        <div key={i} className={added.has(l) ? "d-add" : ""}>
          <span className="ln">{i + 1}</span>
          {l}
        </div>
      ))}
    </pre>
  );
}

/** Panneau flottant : onglets Diff / Fichier complet. */
export function FileViewer({ file, onClose }: { file: FileEntry; onClose?: () => void }) {
  const [tab, setTab] = useState<"diff" | "full">("diff");
  return (
    <div className="files-detail">
      <div className="files-head">
        <span className="files-path" title={file.path}>
          <b className={`files-tag ${file.kind}`}>{LABEL[file.kind]}</b> {file.path}
        </span>
        <span className="files-tabs">
          <button className={tab === "diff" ? "on" : ""} onClick={() => setTab("diff")}>Diff</button>
          <button className={tab === "full" ? "on" : ""} onClick={() => setTab("full")}>Fichier complet</button>
          {onClose && <button onClick={onClose} aria-label="Fermer">✕</button>}
        </span>
      </div>
      {tab === "diff" ? <Diff changes={file.changes} /> : <FullFile file={file} />}
    </div>
  );
}

/** Onglet Fichiers : liste + panneau. */
export function FilesView({ sessions }: { sessions: SessionRecord[] }) {
  const all = useMemo(() => collectFiles(sessions), [sessions]);
  const [showRead, setShowRead] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const shown = all.filter((f) => showRead || f.kind !== "read");
  const cur = all.find((f) => f.path === sel) ?? shown[0];
  const nRead = all.length - all.filter((f) => f.kind !== "read").length;

  return (
    <div className="files-view">
      <div className="files-list">
        {shown.length === 0 && <div className="files-empty">Aucun fichier créé ou modifié pour l'instant.</div>}
        {shown.map((f) => (
          <button key={f.path} className={`files-row ${f.kind} ${cur?.path === f.path ? "on" : ""}`} onClick={() => setSel(f.path)} title={f.path}>
            <span className="files-tag">{LABEL[f.kind]}</span>
            <span className="files-name">{f.path.split("/").pop()}</span>
            <span className="files-dir">{f.path.split("/").slice(-3, -1).join("/")}</span>
          </button>
        ))}
        {nRead > 0 && (
          <label className="files-toggle">
            <input type="checkbox" checked={showRead} onChange={(e) => setShowRead(e.target.checked)} /> afficher les {nRead} fichiers lus
          </label>
        )}
      </div>
      {cur && <FileViewer file={cur} />}
    </div>
  );
}
