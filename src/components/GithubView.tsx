import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import type { GhBranchGroup, GhCi, GhOverview, GhPrGroup, GhPrRow } from "../lib/api";

const PR_SECTIONS: { group: GhPrGroup; label: string }[] = [
  { group: "ready", label: "Prêtes à relire" },
  { group: "changesRequested", label: "Changements demandés" },
  { group: "ciFailed", label: "CI en échec" },
  { group: "approved", label: "Approuvées" },
  { group: "draft", label: "Brouillons" },
];

const BRANCH_SECTIONS: { group: GhBranchGroup; label: string }[] = [
  { group: "merged", label: "Mergées (à supprimer)" },
  { group: "stale", label: "Inactives (à archiver)" },
  { group: "active", label: "Actives" },
  { group: "archived", label: "Archivées" },
];

const CI_LABEL: Record<GhCi, string> = {
  none: "aucune CI",
  pending: "CI en cours",
  passing: "CI ok",
  failing: "CI en échec",
};

/** « il y a 3 j » depuis une date ISO ou des secondes epoch. */
function ago(from: string | number): string {
  const ms = typeof from === "number" ? from * 1000 : Date.parse(from);
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (m < 60) return `il y a ${m} min`;
  if (m < 1440) return `il y a ${Math.floor(m / 60)} h`;
  return `il y a ${Math.floor(m / 1440)} j`;
}

export function GithubView({ repo }: { repo: string }) {
  const [ov, setOv] = useState<GhOverview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!repo.trim()) return;
    setLoading(true);
    try {
      setOv(await api.ghOverview(repo));
      setError("");
    } catch (e) {
      setOv(null);
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [repo]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 60_000);
    return () => clearInterval(id);
  }, [load]);

  if (!repo.trim()) return <div className="gh gh-msg">Ce projet n'a pas de dossier de code</div>;
  if (error) {
    return (
      <div className="gh gh-msg">
        <div>{error}</div>
        <button onClick={() => void load()}>Réessayer</button>
      </div>
    );
  }
  if (!ov) return <div className="gh gh-msg">{loading ? "Chargement…" : ""}</div>;

  const count = `${ov.prs.length}${ov.prsTruncated ? "+" : ""}`;
  const row = (p: GhPrRow) => (
    <li key={p.number} className="gh-row">
      <div className="gh-title">
        <b>#{p.number}</b> {p.title}
      </div>
      <div className="gh-meta">
        {p.author} · <code>{p.headRef}</code> · +{p.additions} −{p.deletions} · {p.changedFiles} fichiers ·{" "}
        <span className={`gh-ci ${p.ci}`}>{CI_LABEL[p.ci]}</span> · {ago(p.updatedAt)}
      </div>
    </li>
  );

  return (
    <div className="gh">
      <section className="gh-col">
        <h3>
          PRs ({count}) <button onClick={() => void load()}>{loading ? "…" : "Rafraîchir"}</button>
        </h3>
        {ov.prs.length === 0 && <div className="gh-empty">Aucune PR ouverte</div>}
        {PR_SECTIONS.map(({ group, label }) => {
          const list = ov.prs.filter((p) => p.group === group);
          return list.length ? (
            <div key={group}>
              <h4>
                {label} ({list.length})
              </h4>
              <ul>{list.map(row)}</ul>
            </div>
          ) : null;
        })}
      </section>
      <section className="gh-col">
        <h3>Branches</h3>
        {BRANCH_SECTIONS.map(({ group, label }) => {
          const list = ov.branches.filter((b) => b.group === group);
          if (!list.length) return null;
          const body = (
            <ul>
              {list.map((b) => (
                <li key={b.name} className="gh-row">
                  <div className="gh-title">{b.name}</div>
                  <div className="gh-meta">
                    {b.author} · {ago(b.lastCommit)}
                  </div>
                </li>
              ))}
            </ul>
          );
          return group === "archived" ? (
            <details key={group}>
              <summary>
                {label} ({list.length})
              </summary>
              {body}
            </details>
          ) : (
            <div key={group}>
              <h4>
                {label} ({list.length})
              </h4>
              {body}
            </div>
          );
        })}
      </section>
    </div>
  );
}
