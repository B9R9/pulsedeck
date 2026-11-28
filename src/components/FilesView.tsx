import { useMemo, useState } from "react";
import type { SessionRecord } from "../lib/types";
import { sessionEvents } from "../lib/workflow";

type Change = { old: string; next: string };
type FileEntry = { path: string; kind: "created" | "edited" | "read"; changes: Change[] };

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

const DEMO: FileEntry[] = [
  { path: "src/components/Hud.tsx", kind: "edited", changes: [
    { old: 'import { Graph } from "./Graph";', next: 'import { FilesView } from "./FilesView";' },
    { old: "<Graph feature={feature} />", next: "<FilesView sessions={featureSessions} />" },
  ] },
  { path: "src/components/FilesView.tsx", kind: "created", changes: [{ old: "", next: "export function FilesView() {\n  return <div className=\"files-view\" />;\n}" }] },
  { path: "src/styles.css", kind: "edited", changes: [{ old: ".graph { position: absolute; }", next: ".files-view { position: absolute; inset: 34px 0 0 0; }" }] },
  { path: "src/lib/types.ts", kind: "read", changes: [] },
];

const LABEL = { created: "créé", edited: "modifié", read: "lu" } as const;
const lines = (s: string) => (s ? s.split("\n") : []);

function Diff({ changes }: { changes: Change[] }) {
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

export function FilesView({ sessions }: { sessions: SessionRecord[] }) {
  const [demo, setDemo] = useState(false);
  const real = useMemo(() => collectFiles(sessions), [sessions]);
  const all = demo ? DEMO : real;
  const [showRead, setShowRead] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const shown = all.filter((f) => showRead || f.kind !== "read");
  const cur = all.find((f) => f.path === sel) ?? shown[0];
  const nRead = all.length - all.filter((f) => f.kind !== "read").length;

  return (
    <div className="files-view">
      <button className={`wf-demo-btn files-demo ${demo ? "on" : ""}`} onClick={() => { setDemo(!demo); setSel(null); }}>
        {demo ? "■ Quitter démo" : "▶ Démo"}
      </button>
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
      <div className="files-detail">
        {cur ? (
          <>
            <div className="files-path">{cur.path}</div>
            {cur.changes.length ? <Diff changes={cur.changes} /> : <div className="files-empty">Fichier lu, non modifié.</div>}
          </>
        ) : null}
      </div>
    </div>
  );
}
