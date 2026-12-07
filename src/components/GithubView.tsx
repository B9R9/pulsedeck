import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { GhBranchGroup, GhCi, GhOverview, GhPrAction, GhPrDetail, GhPrGroup, GhPrRow } from "../lib/api";
import { getPrAiResult, openPrAiInTerminal, PR_AI_ACTIONS, runPrAiAction, setPrAiResult, type PrAiAction } from "../lib/prAi";
import type { Project, Settings } from "../lib/types";

const FALLBACK_SETTINGS: Settings = {
  engine: "claude",
  claudePath: "",
  agyPath: "",
  terminalApp: "integrated",
  terminalGroup: "project",
  terminalFocus: true,
  terminalAutoClose: false,
};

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

const REVIEW_LABEL: Record<string, string> = {
  APPROVED: "Approuvée",
  CHANGES_REQUESTED: "Changements demandés",
  REVIEW_REQUIRED: "Review requise",
};

const REVIEWER_ICON: Record<string, string> = {
  APPROVED: "✓",
  CHANGES_REQUESTED: "✗",
  COMMENTED: "💬",
  PENDING: "⏳",
  DISMISSED: "—",
};

const MERGE_ACTION_LABELS: Record<GhPrAction, { label: string; busy: string }> = {
  ready: { label: "Marquer prête", busy: "Passage en prête…" },
  merge: { label: "Merger", busy: "Merge en cours…" },
  squash: { label: "Squash", busy: "Squash en cours…" },
  rebase: { label: "Rebase", busy: "Rebase en cours…" },
  close: { label: "Fermer", busy: "Fermeture…" },
};

function mergeBadge(detail: GhPrDetail): { label: string; cls: "ok" | "fail" | "warn" | "muted" } {
  const m = detail.mergeable.toUpperCase();
  const s = detail.mergeStateStatus.toUpperCase();
  if (m === "CONFLICTING" || s === "DIRTY") return { label: "Conflits à résoudre", cls: "fail" };
  if (m === "MERGEABLE" && (s === "CLEAN" || s === "HAS_HOOKS")) return { label: "Prête à merger", cls: "ok" };
  if (s === "BEHIND") return { label: "Branche en retard", cls: "warn" };
  if (s === "BLOCKED") return { label: "Merge bloqué", cls: "warn" };
  if (s === "UNSTABLE") return { label: "Checks instables", cls: "warn" };
  if (m === "MERGEABLE") return { label: "Mergeable", cls: "ok" };
  return { label: "Statut merge en calcul…", cls: "muted" };
}

function checkClass(state: string): string {
  if (/success|pass|neutral|skipped/i.test(state)) return "passing";
  if (/fail|error|timed_out|cancelled|action_required/i.test(state)) return "failing";
  if (/pending|queued|in_progress|expected|waiting/i.test(state)) return "pending";
  return "";
}

/** « 03/12 · 10:20:32 » pour l'horodatage du dernier rafraîchissement. */
function formatDateTime(d: Date): string {
  const date = d.toLocaleDateString([], { day: "2-digit", month: "2-digit" });
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return `${date} · ${time}`;
}

/** « il y a 3 j » depuis une date ISO ou des secondes epoch. */
function ago(from: string | number): string {
  const ms = typeof from === "number" ? from * 1000 : Date.parse(from);
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (m < 60) return `il y a ${m} min`;
  if (m < 1440) return `il y a ${Math.floor(m / 60)} h`;
  return `il y a ${Math.floor(m / 1440)} j`;
}

/** Premier clic : « Confirmer ? » pendant 4 s ; second clic : exécute (verrouillé si disabled/loading). */
function Confirm({
  label,
  busyLabel,
  loading,
  disabled,
  onConfirm,
  danger,
}: {
  label: string;
  busyLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  danger?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed || disabled || loading) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed, disabled, loading]);

  useEffect(() => {
    if (disabled || loading) setArmed(false);
  }, [disabled, loading]);

  const cls = loading ? "gh-busy" : armed ? "gh-armed" : danger ? "gh-danger" : "";
  return (
    <button
      className={cls}
      disabled={disabled || loading}
      onClick={(e) => {
        e.stopPropagation();
        if (disabled || loading) return;
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
    >
      {loading ? (
        <>
          <span className="gh-spinner" aria-hidden="true" /> {busyLabel ?? "En cours…"}
        </>
      ) : armed ? (
        "Confirmer ?"
      ) : (
        label
      )}
    </button>
  );
}

export function GithubView({
  repo,
  project = null,
  settings = null,
}: {
  repo: string;
  project?: Project | null;
  settings?: Settings | null;
}) {
  const [ov, setOv] = useState<GhOverview | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionInfo, setActionInfo] = useState("");
  const [loading, setLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [openPr, setOpenPr] = useState<number | null>(null);
  const [detail, setDetail] = useState<GhPrDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Verrou anti-double-clic + indicateur de travail en cours sur les actions GitHub.
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [deleteAfterMerge, setDeleteAfterMerge] = useState(true);

  // Actions IA sur la PR ouverte.
  const [aiActionId, setAiActionId] = useState<string>("review");
  const [aiBusyKey, setAiBusyKey] = useState<string | null>(null);
  const [aiResults, setAiResults] = useState<Record<string, string>>({});

  const effectiveSettings = settings ?? FALLBACK_SETTINGS;

  const loadDetail = useCallback(
    async (prNumber: number) => {
      setDetailLoading(true);
      try {
        setDetail(await api.ghPrDetail(repo, prNumber));
      } catch (e) {
        setActionError(String(e));
      } finally {
        setDetailLoading(false);
      }
    },
    [repo],
  );

  useEffect(() => {
    setDetail(null);
    if (openPr === null) return;
    void loadDetail(openPr);
    const cached: Record<string, string> = {};
    for (const a of PR_AI_ACTIONS) {
      const val = getPrAiResult(repo, openPr, a.id);
      if (val) cached[`${openPr}:${a.id}`] = val;
    }
    setAiResults((prev) => ({ ...prev, ...cached }));
  }, [repo, openPr, loadDetail]);

  const load = useCallback(async () => {
    if (!repo.trim()) return;
    setLoading(true);
    try {
      setOv(await api.ghOverview(repo));
      setLastUpdated(new Date());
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
  if (!ov) {
    return (
      <div className="gh" aria-busy="true" aria-label="Chargement GitHub">
        <div className="gh-cols">
          {[0, 1].map((col) => (
            <section key={col} className="gh-col">
              <div className="gh-col-head">
                <span className="gh-skel gh-skel-title" />
                <span className="gh-skel gh-skel-btn" />
              </div>
              {[0, 1, 2, 3].map((item) => (
                <div key={item} className="gh-row gh-skel-card">
                  <span className="gh-skel gh-skel-line" style={{ width: `${78 - item * 9}%` }} />
                  <span className="gh-skel gh-skel-line sm" style={{ width: `${55 + item * 6}%` }} />
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    );
  }

  const count = `${ov.prs.length}${ov.prsTruncated ? "+" : ""}`;

  /** Exécute une action verrouillée par clé, recharge l'overview ; l'erreur s'affiche dans la vue. */
  const act = async (key: string, fn: () => Promise<void>, infoMsg?: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyKey(key);
    setActionError("");
    setActionInfo("");
    try {
      await fn();
      if (infoMsg) setActionInfo(infoMsg);
    } catch (e) {
      setActionError(String(e));
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
    await load();
  };

  const runAi = async (pr: GhPrRow, action: PrAiAction, mode: "inline" | "terminal") => {
    const key = `${pr.number}:${action.id}`;
    if (aiBusyKey) return;
    setAiActionId(action.id);
    setAiBusyKey(key);
    setActionError("");
    try {
      if (mode === "terminal") {
        await openPrAiInTerminal(repo, action, pr, detail, project, effectiveSettings);
        setActionInfo(`Terminal lancé pour #${pr.number} (${action.label}).`);
      } else {
        const out = await runPrAiAction(repo, action, pr, detail, effectiveSettings, project);
        setAiResults((prev) => ({ ...prev, [key]: out }));
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusyKey(null);
    }
  };

  const row = (p: GhPrRow) => {
    const prBusy = busyKey?.startsWith(`pr-${p.number}-`) ?? false;
    const isActionBusy = (a: string) => busyKey === `pr-${p.number}-${a}`;
    const activeAi = PR_AI_ACTIONS.find((a) => a.id === aiActionId) ?? PR_AI_ACTIONS[0];
    const activeAiKey = `${p.number}:${activeAi.id}`;
    const activeAiResult = aiResults[activeAiKey] ?? null;
    const isAiRunning = aiBusyKey === activeAiKey;
    const anyAiRunning = aiBusyKey !== null;
    const mBadge = detail ? mergeBadge(detail) : null;

    return (
      <li key={p.number} className="gh-row click" onClick={() => setOpenPr(openPr === p.number ? null : p.number)}>
        <div className="gh-title">
          <b>#{p.number}</b> {p.title}
        </div>
        <div className="gh-meta">
          {p.author} · <code>{p.headRef}</code> → <code>{p.baseRef}</code> · +{p.additions} −{p.deletions} · {p.changedFiles} fichiers ·{" "}
          <span className={`gh-ci ${p.ci}`}>{CI_LABEL[p.ci]}</span>
          {p.reviewDecision ? (
            <>
              {" "}
              · <span className={`gh-rev ${p.reviewDecision}`}>{REVIEW_LABEL[p.reviewDecision] ?? p.reviewDecision}</span>
            </>
          ) : null}{" "}
          · {ago(p.updatedAt)}
        </div>
        {openPr === p.number && (
          <div className="gh-detail" onClick={(e) => e.stopPropagation()}>
            <div className="gh-actions">
              <button disabled={prBusy} onClick={() => void act(`pr-${p.number}-open`, () => api.ghOpenPr(repo, p.number))}>
                Ouvrir dans le navigateur
              </button>
              {p.group === "draft" ? (
                <Confirm
                  label={MERGE_ACTION_LABELS.ready.label}
                  busyLabel={MERGE_ACTION_LABELS.ready.busy}
                  loading={isActionBusy("ready")}
                  disabled={prBusy}
                  onConfirm={() =>
                    void act(
                      `pr-${p.number}-ready`,
                      () => api.ghPrAction(repo, p.number, "ready"),
                      `PR #${p.number} marquée prête.`,
                    )
                  }
                />
              ) : (
                (["merge", "squash", "rebase"] as const).map((a) => (
                  <Confirm
                    key={a}
                    label={MERGE_ACTION_LABELS[a].label}
                    busyLabel={MERGE_ACTION_LABELS[a].busy}
                    loading={isActionBusy(a)}
                    disabled={prBusy}
                    danger
                    onConfirm={() =>
                      void act(
                        `pr-${p.number}-${a}`,
                        () => api.ghPrAction(repo, p.number, a, deleteAfterMerge),
                        `PR #${p.number} mergée (${a})${deleteAfterMerge ? " · branche supprimée" : ""}.`,
                      )
                    }
                  />
                ))
              )}
              <Confirm
                label={MERGE_ACTION_LABELS.close.label}
                busyLabel={MERGE_ACTION_LABELS.close.busy}
                loading={isActionBusy("close")}
                disabled={prBusy}
                danger
                onConfirm={() =>
                  void act(
                    `pr-${p.number}-close`,
                    () => api.ghPrAction(repo, p.number, "close"),
                    `PR #${p.number} fermée.`,
                  )
                }
              />
              {p.group !== "draft" && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={deleteAfterMerge}
                  className={`toggle gh-del-toggle ${deleteAfterMerge ? "on" : ""}`}
                  disabled={prBusy}
                  title="Passe --delete-branch à gh pr merge pour supprimer la branche après le merge"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteAfterMerge((v) => !v);
                  }}
                >
                  <span className="knob" />
                  <span>SUPPR. BRANCHE</span>
                  <b className="gh-del-state">{deleteAfterMerge ? "ON" : "OFF"}</b>
                </button>
              )}
            </div>

            {prBusy && (
              <div className="gh-working">
                <span className="gh-spinner" aria-hidden="true" /> Opération GitHub en cours sur #{p.number}, patientez…
              </div>
            )}

            {detailLoading && !detail ? (
              <div className="gh-detail-skel" aria-busy="true">
                <div className="gh-detail-meta">
                  <span className="gh-skel gh-skel-pill" />
                  <span className="gh-skel gh-skel-pill" />
                  <span className="gh-skel gh-skel-line sm" style={{ width: "140px" }} />
                </div>
                <div className="gh-skel-block">
                  <span className="gh-skel gh-skel-line" style={{ width: "92%" }} />
                  <span className="gh-skel gh-skel-line" style={{ width: "78%" }} />
                  <span className="gh-skel gh-skel-line" style={{ width: "61%" }} />
                </div>
                <div className="gh-skel-block">
                  <span className="gh-skel gh-skel-line sm" style={{ width: "44%" }} />
                  <span className="gh-skel gh-skel-line sm" style={{ width: "52%" }} />
                </div>
              </div>
            ) : detail ? (
              <>
                <div className="gh-detail-meta">
                  {mBadge && <span className={`gh-pill ${mBadge.cls}`}>{mBadge.label}</span>}
                  <span className="gh-pill muted">
                    {detail.commitsCount} commit{detail.commitsCount > 1 ? "s" : ""}
                  </span>
                  <span className="gh-meta">
                    créée {ago(p.createdAt)} · maj {ago(p.updatedAt)}
                  </span>
                  {detail.labels.map((lbl) => (
                    <span key={lbl} className="gh-pill label">
                      {lbl}
                    </span>
                  ))}
                </div>

                {detail.reviewers.length > 0 && (
                  <div className="gh-reviewers">
                    {detail.reviewers.map((r) => (
                      <span key={r.author} className={`gh-pill reviewer ${r.state}`}>
                        {REVIEWER_ICON[r.state] ?? "•"} {r.author}
                      </span>
                    ))}
                  </div>
                )}

                <pre className="gh-body">{detail.body.trim() || "(pas de description)"}</pre>

                <div className="gh-ai">
                  <div className="gh-ai-head">
                    <h4>Actions IA</h4>
                    <div className="gh-actions">
                      {PR_AI_ACTIONS.map((a) => {
                        const isSel = activeAi.id === a.id;
                        const isThisBusy = aiBusyKey === `${p.number}:${a.id}`;
                        const hasRes = !!aiResults[`${p.number}:${a.id}`];
                        return (
                          <button
                            key={a.id}
                            className={`${isSel ? "gh-ai-active" : ""} ${isThisBusy ? "gh-busy" : ""}`.trim()}
                            title={a.description}
                            disabled={anyAiRunning}
                            onClick={() => {
                              setAiActionId(a.id);
                              if (a.interactiveDefault) {
                                void runAi(p, a, "terminal");
                              } else if (!aiResults[`${p.number}:${a.id}`]) {
                                void runAi(p, a, "inline");
                              }
                            }}
                          >
                            {isThisBusy ? (
                              <>
                                <span className="gh-spinner" aria-hidden="true" /> {a.label}…
                              </>
                            ) : (
                              <>
                                {a.icon} {a.label}
                                {hasRes ? " •" : ""}
                              </>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {isAiRunning && (
                    <div className="gh-ai-loading" aria-busy="true">
                      <div className="gh-working">
                        <span className="gh-spinner" aria-hidden="true" /> Analyse IA « {activeAi.label} » en cours sur #{p.number}…
                      </div>
                      <div className="gh-skel-block">
                        <span className="gh-skel gh-skel-line" style={{ width: "88%" }} />
                        <span className="gh-skel gh-skel-line" style={{ width: "74%" }} />
                        <span className="gh-skel gh-skel-line" style={{ width: "56%" }} />
                      </div>
                    </div>
                  )}

                  {!isAiRunning && activeAiResult && (
                    <div className="gh-ai-result">
                      <div className="gh-ai-toolbar">
                        <span className="gh-meta">
                          {activeAi.icon} {activeAi.label}
                        </span>
                        <div className="gh-actions">
                          <button disabled={anyAiRunning} onClick={() => void runAi(p, activeAi, "inline")}>
                            ↻ Relancer
                          </button>
                          <button disabled={anyAiRunning} onClick={() => void runAi(p, activeAi, "terminal")}>
                            ⌘ Terminal
                          </button>
                          <button
                            onClick={() => {
                              navigator.clipboard
                                ?.writeText(activeAiResult)
                                .then(() => setActionInfo("Rapport IA copié."))
                                .catch(() => {});
                            }}
                          >
                            Copier
                          </button>
                          <Confirm
                            label="Poster sur la PR"
                            busyLabel="Envoi…"
                            loading={isActionBusy("comment")}
                            disabled={prBusy}
                            onConfirm={() =>
                              void act(
                                `pr-${p.number}-comment`,
                                async () => {
                                  await api.ghPrComment(
                                    repo,
                                    p.number,
                                    `### ${activeAi.icon} ${activeAi.label} (IA)\n\n${activeAiResult}`,
                                  );
                                  await loadDetail(p.number);
                                },
                                `Commentaire posté sur #${p.number}.`,
                              )
                            }
                          />
                          <button
                            onClick={() => {
                              setPrAiResult(repo, p.number, activeAi.id, null);
                              setAiResults((prev) => {
                                const next = { ...prev };
                                delete next[activeAiKey];
                                return next;
                              });
                            }}
                          >
                            Effacer
                          </button>
                        </div>
                      </div>
                      <pre className="gh-body gh-ai-body">{activeAiResult}</pre>
                    </div>
                  )}

                  {!isAiRunning && !activeAiResult && !activeAi.interactiveDefault && (
                    <div className="gh-meta gh-ai-hint">
                      {activeAi.description}{" "}
                      <button disabled={anyAiRunning} onClick={() => void runAi(p, activeAi, "inline")}>
                        Lancer
                      </button>{" "}
                      <button disabled={anyAiRunning} onClick={() => void runAi(p, activeAi, "terminal")}>
                        ⌘ Terminal
                      </button>
                    </div>
                  )}
                </div>

                {detail.files.length > 0 && (
                  <details className="gh-files">
                    <summary>Fichiers modifiés ({detail.files.length})</summary>
                    <div className="gh-files-list">
                      {detail.files.map((f) => (
                        <div key={f.path} className="gh-meta gh-file-row">
                          <code>{f.path}</code>
                          <span>
                            +{f.additions} −{f.deletions}
                          </span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                <h4>Checks ({detail.checks.length})</h4>
                {detail.checks.length === 0 && <div className="gh-empty">Aucune CI</div>}
                {detail.checks.map((c, i) => (
                  <div key={i} className={`gh-meta gh-ci ${checkClass(c.state)}`}>
                    {c.name} — {c.state || "?"}
                  </div>
                ))}

                <h4>Commentaires ({detail.comments.length})</h4>
                {detail.comments.length === 0 && <div className="gh-empty">Aucun commentaire</div>}
                {detail.comments.map((c, i) => (
                  <div key={i} className="gh-comment">
                    <div className="gh-meta">
                      {c.author} · {ago(c.createdAt)}
                    </div>
                    <pre className="gh-body">{c.body}</pre>
                  </div>
                ))}
              </>
            ) : null}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="gh">
      {actionError && (
        <div className="gh-error" onClick={() => setActionError("")} title="Cliquer pour fermer">
          {actionError}
        </div>
      )}
      {actionInfo && (
        <div className="gh-info" onClick={() => setActionInfo("")} title="Cliquer pour fermer">
          {actionInfo}
        </div>
      )}
      <div className="gh-cols">
      <section className="gh-col">
        <div className="gh-col-head">
          <h3>PRs ({count})</h3>
          <div className="gh-refresh">
            {lastUpdated && (
              <span className="gh-meta" title={`Dernier rafraîchissement : ${lastUpdated.toLocaleString()}`}>
                {formatDateTime(lastUpdated)}
              </span>
            )}
            <button
              className="gh-icon-btn"
              disabled={loading}
              title="Rafraîchir les PRs et branches"
              aria-label="Rafraîchir"
              onClick={() => void load()}
            >
              <span className={loading ? "gh-spin-icon" : ""}>↻</span>
            </button>
          </div>
        </div>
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
        <div className="gh-col-head">
          <h3>Branches ({ov.branches.length})</h3>
          <span className="gh-meta">
            défaut : <code>{ov.defaultBranch}</code>
          </span>
        </div>
        {BRANCH_SECTIONS.map(({ group, label }) => {
          const list = ov.branches.filter((b) => b.group === group);
          if (!list.length) return null;
          const body = (
            <ul>
              {list.map((b) => {
                const brBusy = busyKey?.startsWith(`branch-${b.name}-`) ?? false;
                return (
                  <li key={b.name} className="gh-row">
                    <div className="gh-title">{b.name}</div>
                    <div className="gh-meta">
                      {b.author} · {ago(b.lastCommit)}
                    </div>
                    {!b.hasOpenPr && (
                      <div className="gh-actions">
                        {group === "archived" ? (
                          <button
                            disabled={brBusy}
                            onClick={() => void act(`branch-${b.name}-archive`, () => api.ghArchiveBranch(repo, b.name, false))}
                          >
                            {busyKey === `branch-${b.name}-archive` ? "…" : "Désarchiver"}
                          </button>
                        ) : group !== "merged" ? (
                          <button
                            disabled={brBusy}
                            onClick={() => void act(`branch-${b.name}-archive`, () => api.ghArchiveBranch(repo, b.name, true))}
                          >
                            {busyKey === `branch-${b.name}-archive` ? "…" : "Archiver"}
                          </button>
                        ) : null}
                        {group !== "active" && (
                          <Confirm
                            label="Supprimer"
                            busyLabel="Suppression…"
                            loading={busyKey === `branch-${b.name}-delete`}
                            disabled={brBusy}
                            danger
                            onConfirm={() => void act(`branch-${b.name}-delete`, () => api.ghDeleteBranch(repo, b.name))}
                          />
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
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
    </div>
  );
}
