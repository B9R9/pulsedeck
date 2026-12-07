import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { api, type VaultStatus } from "../lib/api";
import { checkAllClis, cliWarningFor, verifyProjectConfig, type CliStatus, type ConfigCheckItem } from "../lib/configCheck";
import { BRANCH_GROUP_LABEL, PR_GROUP_LABEL, matchTicketGit, useGhOverview } from "../lib/ghTicket";
import { calibrateFeatureFriction, reviewPrompt, suggestTicket, type CycleProposal, type PulseProposal, type TicketSuggestion } from "../lib/ai";
import { computePulseAlerts, computeTicketEstimate } from "../lib/pulseEngine";
import { useStore } from "../lib/store";
import { analyzeTickets, exportTicketMapHtml } from "../lib/ticketMap";
import { TicketsMapCanvas } from "./TicketsMapCanvas";
import type {
  AiEngine,
  CycleGateStatus,
  FrictionScore,
  LinkType,
  PermissionMode,
  Project,
  PromptContract,
  PromptLimits,
  PromptTemplates,
  PromptTrigger,
  PulseExecutionMode,
  PulseWeight,
  RunMode,
  Settings,
  Status,
  Ticket,
  TicketType,
} from "../lib/types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS, TYPE_LABELS } from "../lib/types";
import { PROMPT_TRIGGERS, cleanPromptLimits, cleanPromptTemplates, estimateTokens } from "../lib/promptsConfig";
import { WORKFLOW_LABELS, workflowAllowed } from "../lib/workflow";
import { addLink, deleteTicket, newTicket, draftFromDetection, saveProject, saveSettings, saveTicket, slugify } from "../lib/vault";

/** Éditeur réutilisable des prompts par déclencheur (global ou surcharge projet) en vue maître-détail. */
function PromptsEditor({
  project,
  settings,
  value,
  fallback,
  limits,
  resetLabel,
  onChange,
  onLimitsChange,
  note,
}: {
  project: Project;
  settings: Settings;
  value: PromptTemplates | undefined;
  fallback?: PromptTemplates | undefined;
  limits?: PromptLimits;
  resetLabel: string;
  onChange: (next: PromptTemplates | undefined) => void;
  onLimitsChange?: (next: PromptLimits | undefined) => void;
  note?: (key: PromptTrigger) => string | null;
}) {
  const [selected, setSelected] = useState<PromptTrigger>(PROMPT_TRIGGERS[0].key);
  const active = PROMPT_TRIGGERS.find((t) => t.key === selected) ?? PROMPT_TRIGGERS[0];
  const cur = value?.[active.key] ?? "";
  const ph = fallback?.[active.key]?.trim() || active.defaultValue;
  const effectiveText = cur.trim() ? cur : ph;
  const tokenCount = estimateTokens(effectiveText);
  const activeLimit = limits?.[active.key];
  const isOverLimit = activeLimit !== undefined && tokenCount > activeLimit;

  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewResult, setReviewResult] = useState<{ before: string; critique: string; proposal: string } | null>(null);
  const reviewReqIdRef = useRef(0);

  // Changer de prompt, de portée, de limite ou éditer le texte invalide toute proposition en cours ou affichée.
  useEffect(() => {
    reviewReqIdRef.current += 1;
    setReviewing(false);
    setReviewResult(null);
    setReviewError(null);
  }, [selected, effectiveText, resetLabel, activeLimit]);

  const runReview = async () => {
    if (!effectiveText.trim()) return;
    const reqId = ++reviewReqIdRef.current;
    const beforeSnapshot = effectiveText;
    setReviewing(true);
    setReviewError(null);
    setReviewResult(null);
    try {
      const res = await reviewPrompt(project, settings, active.key, beforeSnapshot, activeLimit);
      if (reqId !== reviewReqIdRef.current) return;
      setReviewResult({ before: beforeSnapshot, critique: res.critique, proposal: res.proposal });
    } catch (e) {
      if (reqId !== reviewReqIdRef.current) return;
      setReviewError(e instanceof Error ? e.message : String(e));
    } finally {
      if (reqId === reviewReqIdRef.current) {
        setReviewing(false);
      }
    }
  };

  const applyReview = () => {
    if (!reviewResult) return;
    const nextProposal = reviewResult.proposal;
    reviewReqIdRef.current += 1;
    setReviewResult(null);
    setReviewError(null);
    setOne(active.key, nextProposal);
  };

  const ignoreReview = () => {
    reviewReqIdRef.current += 1;
    setReviewResult(null);
    setReviewError(null);
  };

  const setOne = (key: PromptTrigger, v: string) => {
    const next: PromptTemplates = { ...(value ?? {}) };
    if (v) next[key] = v;
    else delete next[key];
    onChange(Object.keys(next).length ? next : undefined);
  };

  const setLimit = (key: PromptTrigger, raw: string) => {
    if (!onLimitsChange) return;
    const next: PromptLimits = { ...(limits ?? {}) };
    if (raw.trim() === "") {
      delete next[key];
    } else {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        next[key] = parsed;
      } else {
        delete next[key];
      }
    }
    onLimitsChange(Object.keys(next).length ? next : undefined);
  };

  const groups: { title: string; items: typeof PROMPT_TRIGGERS }[] = [
    { title: "Sessions d'exécution", items: PROMPT_TRIGGERS.filter((t) => t.key.startsWith("session_")) },
    { title: "Actions IA", items: PROMPT_TRIGGERS.filter((t) => t.key.startsWith("ai_")) },
    { title: "Actions & Agents", items: PROMPT_TRIGGERS.filter((t) => t.key.startsWith("agent_")) },
  ];

  return (
    <div style={{ display: "grid", gridTemplateColumns: "220px 1fr", gap: 14, alignItems: "start" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, borderRight: "1px solid var(--line)", paddingRight: 12, maxHeight: 520, overflowY: "auto" }}>
        {groups.map((g) => (
          <div key={g.title} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 2 }}>
              {g.title}
            </div>
            {g.items.map((t) => {
              const isOn = t.key === active.key;
              const isCustom = !!value?.[t.key]?.trim();
              const itemRaw = value?.[t.key];
              const itemEffective = itemRaw?.trim() ? itemRaw : fallback?.[t.key]?.trim() || t.defaultValue;
              const itemLimit = limits?.[t.key];
              const isOver = itemLimit !== undefined && estimateTokens(itemEffective) > itemLimit;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSelected(t.key)}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 6,
                    textAlign: "left",
                    padding: "7px 9px",
                    borderRadius: 6,
                    border: isOn ? "1px solid var(--accent)" : "1px solid transparent",
                    background: isOn ? "var(--bg-2, rgba(255,255,255,0.06))" : "transparent",
                    color: isOn ? "var(--text)" : "var(--muted)",
                    cursor: "pointer",
                    fontSize: 12,
                  }}
                >
                  <span>{t.label}</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                    {isOver && (
                      <span
                        title={`Dépassement (${estimateTokens(itemEffective)} / ${itemLimit} tokens)`}
                        aria-label="En dépassement"
                        style={{ color: "var(--fail)", fontSize: 11, fontWeight: 700 }}
                      >
                        ⚠
                      </span>
                    )}
                    {isCustom && <span style={{ color: "var(--accent)", fontSize: 10 }} title="Personnalisé">●</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <strong>{active.label}</strong>
            <div className="muted" style={{ fontSize: 12 }}>{active.hint}</div>
            {active.key.startsWith("session_") && !active.key.includes("_mode_") && !active.key.includes("_consigne_") && !active.key.includes("_executor_") && !active.key.includes("_debug_") && !active.key.includes("_reply_") && (
              <div className="muted" style={{ fontSize: 11 }}>
                Modèle complet : conserve <code>{"{{taskSection}}"}</code> ou <code>{"{{projectName}}"}</code> pour garder ce gabarit, sinon le repli standard s'applique dans <code>## Consignes</code>.
              </div>
            )}
            {note?.(active.key) && <div style={{ fontSize: 12, color: "var(--accent)" }}>{note(active.key)}</div>}
          </div>
          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              onClick={runReview}
              disabled={reviewing || !effectiveText.trim()}
            >
              {reviewing ? "Revue en cours…" : "Revue IA"}
            </button>
            {cur ? (
              <button type="button" onClick={() => setOne(active.key, "")}>
                {resetLabel}
              </button>
            ) : (
              <button type="button" onClick={() => setOne(active.key, ph)}>
                Modifier ce modèle
              </button>
            )}
          </div>
        </div>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span className="muted" style={{ fontSize: 12, fontFamily: "var(--mono, monospace)" }}>
            ≈ {tokenCount} tokens{activeLimit !== undefined ? ` / ${activeLimit} max` : ""}
          </span>
          {onLimitsChange && (
            <label htmlFor="prompt-max-tokens" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <span className="muted">Maximum</span>
              <input
                id="prompt-max-tokens"
                type="number"
                min={1}
                step={1}
                placeholder="Aucune"
                value={activeLimit ?? ""}
                onChange={(e) => setLimit(active.key, e.target.value)}
                style={{ width: 96, padding: "3px 6px", fontSize: 12 }}
              />
            </label>
          )}
        </div>
        {isOverLimit && (
          <div
            role="alert"
            style={{
              fontSize: 12,
              color: "var(--fail)",
              border: "1px solid var(--fail)",
              borderRadius: 6,
              padding: "6px 10px",
              background: "rgb(var(--fail-rgb) / 0.08)",
            }}
          >
            ⚠ Dépassement de la limite : ≈ {tokenCount} tokens pour un maximum de {activeLimit} (+{tokenCount - activeLimit}). Le texte n'est pas tronqué et reste enregistrable.
          </div>
        )}
        <textarea
          rows={active.key.startsWith("session_") ? 18 : 12}
          style={{
            minHeight: active.key.startsWith("session_") ? 340 : 230,
            lineHeight: 1.45,
            fontFamily: active.key.startsWith("session_") ? "var(--mono, monospace)" : undefined,
            fontSize: active.key.startsWith("session_") ? 12 : undefined,
          }}
          value={cur}
          placeholder={ph}
          onChange={(e) => setOne(active.key, e.target.value)}
        />
        {reviewing && (
          <div className="muted" role="status" style={{ fontSize: 12 }}>
            Analyse et optimisation du prompt en cours…
          </div>
        )}
        {reviewError && (
          <div
            role="alert"
            style={{
              fontSize: 12,
              color: "var(--fail)",
              border: "1px solid var(--fail)",
              borderRadius: 6,
              padding: "6px 10px",
              background: "rgb(var(--fail-rgb) / 0.08)",
            }}
          >
            Revue IA impossible : {reviewError}
          </div>
        )}
        {reviewResult && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              border: "1px solid var(--accent)",
              borderRadius: 8,
              padding: 12,
              background: "var(--bg-2, rgba(255,255,255,0.03))",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <strong style={{ fontSize: 12 }}>Critique IA</strong>
              <div style={{ fontSize: 12, lineHeight: 1.45 }}>
                {reviewResult.critique || "Aucune critique détaillée fournie."}
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div className="row" style={{ justifyContent: "space-between", fontSize: 11 }}>
                  <strong>Avant</strong>
                  <span className="muted" style={{ fontFamily: "var(--mono, monospace)" }}>
                    ≈ {estimateTokens(reviewResult.before)} tokens
                  </span>
                </div>
                <textarea
                  readOnly
                  rows={8}
                  aria-label="Prompt avant revue"
                  value={reviewResult.before}
                  style={{
                    minHeight: 160,
                    lineHeight: 1.4,
                    fontFamily: active.key.startsWith("session_") ? "var(--mono, monospace)" : undefined,
                    fontSize: 12,
                    opacity: 0.85,
                  }}
                />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div className="row" style={{ justifyContent: "space-between", fontSize: 11 }}>
                  <strong>Après</strong>
                  <span className="muted" style={{ fontFamily: "var(--mono, monospace)" }}>
                    ≈ {estimateTokens(reviewResult.proposal)} tokens
                    {activeLimit !== undefined ? ` / ${activeLimit} max` : ""}
                  </span>
                </div>
                <textarea
                  readOnly
                  rows={8}
                  aria-label="Prompt après revue"
                  value={reviewResult.proposal}
                  style={{
                    minHeight: 160,
                    lineHeight: 1.4,
                    fontFamily: active.key.startsWith("session_") ? "var(--mono, monospace)" : undefined,
                    fontSize: 12,
                  }}
                />
              </div>
            </div>
            <div className="row end" style={{ gap: 8 }}>
              <button type="button" onClick={ignoreReview}>
                Ignorer
              </button>
              <button type="button" className="primary" onClick={applyReview}>
                Appliquer
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Édition des prompts depuis la barre principale. Un brouillon par portée ; « Enregistrer » écrit les deux. */
export function PromptsModal({
  project,
  onClose,
  guardCloseRef,
  inline,
}: {
  project: Project;
  onClose: () => void;
  guardCloseRef?: MutableRefObject<(() => boolean) | null>;
  inline?: boolean;
}) {
  const { settings, setSettings, reloadProjects, setError } = useStore();
  const [scope, setScope] = useState<"global" | "project">("global");
  const [globalDraft, setGlobalDraft] = useState(settings.prompts);
  const [limitsDraft, setLimitsDraft] = useState(settings.promptLimits);
  const [projectDraft, setProjectDraft] = useState(project.prompts);
  const isGlobal = scope === "global";
  const [confirmClose, setConfirmClose] = useState(false);

  // Comparaison sur la forme nettoyée : revenir au texte d'origine n'est pas un changement.
  const norm = (p: PromptTemplates | undefined) => JSON.stringify(cleanPromptTemplates(p));
  const normLimits = (l: PromptLimits | undefined) => JSON.stringify(cleanPromptLimits(l));
  const dirty =
    norm(globalDraft) !== norm(settings.prompts) ||
    normLimits(limitsDraft) !== normLimits(settings.promptLimits) ||
    norm(projectDraft) !== norm(project.prompts);
  // ✕ et clic extérieur ne font qu'armer l'avertissement : seul « Fermer sans enregistrer » abandonne.
  const requestClose = () => (dirty ? setConfirmClose(true) : onClose());
  const confirming = confirmClose && dirty;

  useEffect(() => {
    if (!guardCloseRef) return;
    guardCloseRef.current = () => {
      if (!dirty) return true;
      setConfirmClose(true);
      return false;
    };
    return () => {
      guardCloseRef.current = null;
    };
  }, [guardCloseRef, dirty]);

  // Même priorité que resolvePrompt (projet > global > défaut), appliquée aux brouillons affichés.
  const sourceNote = (key: PromptTrigger) => {
    const inProject = !!projectDraft?.[key]?.trim();
    if (isGlobal) return inProject ? `Le projet ${project.name} surcharge ce prompt : sa version est prioritaire.` : null;
    return `Source effective : ${inProject ? "projet" : globalDraft?.[key]?.trim() ? "global" : "défaut"}`;
  };

  const save = async () => {
    try {
      const promptsChanged = norm(globalDraft) !== norm(settings.prompts);
      const limitsChanged = normLimits(limitsDraft) !== normLimits(settings.promptLimits);
      if (promptsChanged || limitsChanged) {
        const next: Settings = {
          ...settings,
          prompts: globalDraft,
          promptLimits: cleanPromptLimits(limitsDraft),
        };
        await saveSettings(next);
        setSettings(next);
      }
      if (projectDraft !== project.prompts) {
        await saveProject({ ...project, prompts: projectDraft });
        await reloadProjects();
      }
      onClose();
    } catch (e) {
      setError(String(e));
    }
  };

  const content = (
    <>
      {confirming && (
        <p role="alert" style={{ marginTop: 0, color: "var(--accent)" }}>
          Modifications non enregistrées. Enregistre-les, ou utilise « Fermer sans enregistrer » en bas.
        </p>
      )}
      <div className="modal-tabs" role="tablist" aria-label="Portée des prompts">
        <button type="button" role="tab" aria-selected={isGlobal} className={isGlobal ? "on" : ""} onClick={() => setScope("global")}>
          Global
        </button>
        <button type="button" role="tab" aria-selected={!isGlobal} className={isGlobal ? "" : "on"} onClick={() => setScope("project")}>
          Projet · {project.name}
        </button>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        {isGlobal ? "Prompts par défaut de tous les projets." : "Vide = hérite du réglage global."}
      </p>
      <PromptsEditor
        project={project}
        settings={settings}
        value={isGlobal ? globalDraft : projectDraft}
        fallback={isGlobal ? undefined : globalDraft}
        limits={limitsDraft}
        resetLabel={isGlobal ? "Réinitialiser" : "Hériter du global"}
        onChange={(next) => {
          setConfirmClose(false);
          (isGlobal ? setGlobalDraft : setProjectDraft)(next);
        }}
        onLimitsChange={
          isGlobal
            ? (next) => {
                setConfirmClose(false);
                setLimitsDraft(next);
              }
            : undefined
        }
        note={sourceNote}
      />
      <div className="actions">
        {!inline && <button onClick={confirming ? onClose : requestClose}>{confirming ? "Fermer sans enregistrer" : "Fermer"}</button>}
        <button className="primary" onClick={save}>
          Enregistrer
        </button>
      </div>
    </>
  );

  if (inline) return <div className="ps-page">{content}</div>;
  return (
    <Modal title="Prompts" onClose={requestClose} wide>
      {content}
    </Modal>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="ghost" onClick={onClose}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function ProjectModal({
  initial,
  draft,
  detected,
  autoCheck,
  onClose,
  onSettings,
}: {
  initial?: Project;
  /** Nouveau projet pré-rempli (dossier déjà choisi dans le Finder). */
  draft?: Project;
  detected?: string[];
  autoCheck?: boolean;
  onClose: () => void;
  onSettings?: () => void;
}) {
  const { projects, settings, reloadProjects, reloadTickets, selectProject, setError } = useStore();
  const [tab, setTab] = useState<"general" | "context" | "tracking" | "run" | "diag">(autoCheck ? "diag" : "general");
  const [summary, setSummary] = useState<string[]>(detected ?? []);
  const [checks, setChecks] = useState<ConfigCheckItem[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [p, setP] = useState<Project>(
    initial ?? draft ?? { slug: "", name: "", prefix: "", repo: "", mode: "auto", permissionMode: "acceptEdits", workflow: "wf-pulse", notebook: "", ticketsCsv: "", body: "" },
  );
  const runCheck = async () => {
    setTab("diag");
    setChecking(true);
    try {
      setChecks(await verifyProjectConfig(p, settings));
    } catch (e) {
      setError(String(e));
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    if (autoCheck) runCheck();
  }, []);
  // Choisit un dossier dans le Finder ; un nouveau projet est pré-rempli, un projet existant ne change que de dossier.
  const pick = async () => {
    try {
      const dir = await api.pickFolder("Choisis le dossier du projet", p.repo || undefined);
      if (!dir) return;
      const d = draftFromDetection(await api.detectProject(dir));
      setSummary(d.summary);
      setP((cur) => (initial ? { ...cur, repo: d.project.repo } : { ...d.project, mode: cur.mode, permissionMode: cur.permissionMode }));
    } catch (e) {
      setError(String(e));
    }
  };
  const pickCsv = async () => {
    try {
      const start = p.ticketsCsv.trim()
        ? p.ticketsCsv.startsWith("/") || p.ticketsCsv.startsWith("~")
          ? p.ticketsCsv
          : p.repo
            ? `${p.repo.replace(/\/+$/, "")}/${p.ticketsCsv}`
            : undefined
        : p.repo || undefined;
      const file = await api.pickFile("Choisis le fichier CSV des tickets", start);
      if (!file) return;
      const repoClean = p.repo.trim().replace(/\/+$/, "");
      const rel = repoClean && file.startsWith(`${repoClean}/`) ? file.slice(repoClean.length + 1) : file;
      set({ ticketsCsv: rel });
    } catch (e) {
      setError(String(e));
    }
  };
  const set = (k: Partial<Project>) => setP((cur) => ({ ...cur, ...k }));
  const save = async () => {
    if (!p.name.trim()) return;
    let slug = p.slug || slugify(p.name);
    if (!initial) {
      let n = 2;
      const base = slug;
      while (projects.some((x) => x.slug === slug)) slug = `${base}-${n++}`;
    }
    const prefix = (p.prefix.trim() || p.name.replace(/[^A-Za-z]/g, "").slice(0, 3) || "PD").toUpperCase();
    try {
      await saveProject({ ...p, slug, prefix });
      await reloadProjects();
      selectProject(slug);
      await reloadTickets();
      onClose();
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <Modal title={initial ? "Modifier le projet" : "Nouveau projet"} onClose={onClose}>
      <div className="modal-tabs" role="tablist" aria-label="Thèmes des réglages du projet">
        {(
          [
            ["general", "Projet"],
            ["context", "Contexte"],
            ["tracking", "Tickets & Carnet"],
            ["run", "Exécution"],
            ["diag", "Diagnostic"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "general" && (
        <>
          <label>
            Nom
            <input autoFocus value={p.name} onChange={(e) => set({ name: e.target.value })} placeholder="Mon projet" />
          </label>
          <div className="row">
            {(
              [
                ["feature", "Code Feature", "feat"],
                ["cycle", "Code Cycle", "cycl"],
                ["pulse", "Code Pulse", "puls"],
                ["bug", "Code Fix", "bug"],
              ] as const
            ).map(([t, label, ph]) => (
              <label key={t}>
                {label}
                <input
                  value={p.ticketCodes?.[t] ?? ""}
                  onChange={(e) => {
                    const v = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "");
                    const next = { ...(p.ticketCodes ?? {}), [t]: v };
                    if (!v) delete next[t];
                    set({ ticketCodes: Object.keys(next).length ? next : undefined });
                  }}
                  placeholder={ph}
                />
              </label>
            ))}
          </div>
          <label>
            Dossier du code (où l'agent travaille)
            <div className="row">
              <input value={p.repo} onChange={(e) => set({ repo: e.target.value })} placeholder="/Users/baptiste/mon-projet (facultatif)" />
              <button type="button" className="primary pick" onClick={pick}>
                📁 Choisir dans le Finder…
              </button>
            </div>
          </label>
          {summary.length > 0 && (
            <div className="detected">
              Détecté : {summary.map((x) => (
                <span key={x} className="chip">{x}</span>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "context" && (
        <>
          <label>
            Contexte additionnel du projet (facultatif, Markdown, [[liens]] vers le cerveau)
            <textarea
              rows={12}
              style={{ minHeight: 230, lineHeight: 1.45 }}
              value={p.body}
              onChange={(e) => set({ body: e.target.value })}
              placeholder="Vide = s'appuie uniquement sur CLAUDE.md / les notes [[liées]]"
            />
          </label>
          <p className="muted">
            CLAUDE.md reste prioritaire. Les prompts se modifient via « Prompts » dans la barre principale.
          </p>
        </>
      )}

      {tab === "tracking" && (
        <>
          <label>
            Fichier de synchro des tickets (CSV)
            <div className="row">
              <input
                value={p.ticketsCsv}
                onChange={(e) => set({ ticketsCsv: e.target.value })}
                placeholder=".pulsesdeck/tickets/tickets.csv (auto si vide)"
              />
              <button type="button" onClick={pickCsv}>
                📄 Choisir…
              </button>
            </div>
          </label>
          <p className="muted">
            Source de vérité des tickets dans le dossier du code (versionnable avec Git). Laissez vide pour la détection automatique.
          </p>
          <label>
            Carnet de suivi des agents
            <input
              value={p.notebook}
              onChange={(e) => set({ notebook: e.target.value })}
              placeholder="docs/runs/run-AAAAMMJJ-HHMMSS.md"
            />
          </label>
          <p className="muted">
            Motif suivi en direct pendant les sessions. <code>AAAAMMJJ-HHMMSS</code> ou <code>*</code> cible le fichier le plus récent du run.
          </p>
        </>
      )}

      {tab === "run" && (
        <>
          <h4 className="muted">Workflow</h4>
          <label>
            Workflow pour chaque pulse
            <select value={p.workflow} onChange={(e) => set({ workflow: e.target.value })}>
              {Object.entries(WORKFLOW_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "row", alignItems: "flex-start", gap: 8, cursor: "pointer", marginTop: 4 }}>
            <input
              type="checkbox"
              checked={Boolean(p.scriptedWorkflow)}
              onChange={(e) => set({ scriptedWorkflow: e.target.checked })}
              style={{ width: "auto", marginTop: 3 }}
            />
            <span style={{ fontSize: 12, lineHeight: 1.35 }}>
              <b>⚡ Runner scripté déterministe (wf-pulse &amp; wf-cycle parallèle)</b>
              <br />
              <span className="muted">
                Exécute la plomberie à <b>0 token</b> et ordonnance les pulses d'un cycle en vagues parallèles (jusqu'à <code>maxParallel</code>) uniquement quand leurs fichiers P1 sont disjoints.
              </span>
            </span>
          </label>
          <h4 className="muted">Enchaînement</h4>
          <label>
            Mode d'exécution
            <select value={p.mode} onChange={(e) => set({ mode: e.target.value as RunMode })}>
              <option value="auto">Auto : les pulses s'enchaînent</option>
              <option value="human">Pause : je valide après chaque pulse</option>
            </select>
          </label>
          <label>
            Pulses en parallèle (wf-cycle)
            <input type="number" min={1} max={8} value={p.maxParallel ?? 2} onChange={(e) => set({ maxParallel: Math.max(1, Math.floor(Number(e.target.value)) || 1) })} />
          </label>
          <h4 className="muted">Permissions</h4>
          <label>
            Permissions de l'agent dans les sessions lancées par PulseDeck
            <select value={p.permissionMode} onChange={(e) => set({ permissionMode: e.target.value as PermissionMode })}>
              <option value="acceptEdits">Accepte les modifications de fichiers (recommandé)</option>
              <option value="default">Par défaut (les actions non autorisées échouent)</option>
              <option value="plan">Plan uniquement (aucune modification)</option>
              <option value="bypassPermissions">Tout autoriser (commandes comprises)</option>
            </select>
          </label>
        </>
      )}

      {tab === "diag" && (
        <>
          {checks ? (
            <div className="diag">
              {checks.map((c) => {
                const icon = c.status === "ok" ? "✓" : c.status === "warn" ? "⚠" : "✗";
                return (
                  <div key={c.key}>
                    <span className={c.status}>{icon}</span> <strong>{c.label}</strong> : {c.detail}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="muted">
              Vérifie l'accès au dossier du code, au carnet de suivi, au fichier CSV des tickets, au vault Obsidian, au moteur IA et au workflow.
            </p>
          )}
        </>
      )}

      <div className="actions">
        <button type="button" onClick={runCheck} disabled={checking}>
          {checking ? "Vérification…" : "✓ Vérifier la config"}
        </button>
        {onSettings && <button onClick={onSettings}>Réglages du moteur IA…</button>}
        <span className="spacer" />
        <button onClick={onClose}>Annuler</button>
        <button className="primary" onClick={save} disabled={!p.name.trim()}>
          Enregistrer
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

export function TicketModal({ ticket, onClose }: { ticket: Ticket; onClose: () => void }) {
  const { project, tickets, skills, run, planning, settings, reloadTickets, setError, launch, openInTerminal, openInObsidian } = useStore();
  const gh = useGhOverview(project?.repo);
  const { branch, pr } = matchTicketGit(ticket.id, gh);
  const [t, setT] = useState<Ticket>({ ...ticket, links: { ...ticket.links } });
  const [linkType, setLinkType] = useState<LinkType>("depends_on");
  const [linkTarget, setLinkTarget] = useState("");
  const set = (k: Partial<Ticket>) => setT((cur) => ({ ...cur, ...k }));
  const others = tickets.filter((x) => x.id !== t.id);

  const save = async () => {
    try {
      await saveTicket(t);
      await reloadTickets();
      onClose();
    } catch (e) {
      setError(String(e));
    }
  };
  const [confirmDel, setConfirmDel] = useState(false);
  const kids = tickets.filter((x) => x.parent === t.id);
  const remove = async () => {
    if (!confirmDel) return setConfirmDel(true);
    await deleteTicket(t);
    await reloadTickets();
    onClose();
  };

  const [busy, setBusy] = useState(false);
  const [calibrating, setCalibrating] = useState(false);
  const [calibReason, setCalibReason] = useState<string | null>(null);
  const [before, setBefore] = useState<{ title: string; body: string } | null>(null);

  const estimate = useMemo(
    () => computeTicketEstimate(t, tickets.map((x) => (x.id === t.id ? t : x)), skills),
    [t, tickets, skills],
  );
  const ticketAlerts = useMemo(
    () =>
      computePulseAlerts(tickets.map((x) => (x.id === t.id ? t : x)), skills, project).filter(
        (a) => a.ticketId === t.id || a.featureId === t.id || a.cycleId === t.id,
      ),
    [t, tickets, skills, project],
  );

  const calibrateWithAi = async () => {
    if (!project || t.type !== "feature") return;
    setCalibrating(true);
    try {
      const cycles = tickets.filter((x) => x.type === "cycle" && x.parent === t.id);
      const cycleIds = new Set(cycles.map((c) => c.id));
      const pulses = tickets.filter((x) => (x.type === "pulse" || x.type === "bug") && x.parent && cycleIds.has(x.parent));
      const res = await calibrateFeatureFriction(project, t, cycles, pulses, settings);
      set({ frictionScore: res.frictionScore, appetiteMaxCycles: res.appetiteMaxCycles });
      setCalibReason(res.justification || `Friction F${res.frictionScore}, Appetite ${res.appetiteMaxCycles} cycles.`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setCalibrating(false);
    }
  };
  const improve = async () => {
    if (!project) return;
    setBusy(true);
    try {
      const r = await suggestTicket(project, tickets, t.type, t.title, t.body, tickets.find((x) => x.id === t.parent), settings, skills);
      setBefore({ title: t.title, body: t.body });
      set({
        title: r.title,
        body: r.description,
        ...(r.cause && t.type === "bug" ? { cause: r.cause } : {}),
        ...(r.frictionScore !== undefined ? { frictionScore: r.frictionScore } : {}),
        ...(r.appetiteMaxCycles !== undefined ? { appetiteMaxCycles: r.appetiteMaxCycles } : {}),
        ...(r.retryBudget !== undefined ? { retryBudget: r.retryBudget } : {}),
        ...(r.humanReviewMinutes !== undefined ? { humanReviewMinutes: r.humanReviewMinutes } : {}),
        ...(r.weight ? { weight: r.weight } : {}),
        ...(r.executionMode ? { executionMode: r.executionMode } : {}),
        ...(r.skillIds?.length ? { skillIds: r.skillIds } : {}),
        ...(r.promptContract ? { promptContract: r.promptContract } : {}),
      });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };
  const nLinks = LINK_TYPES.reduce((n, lt) => n + (t.links[lt] ?? []).length, 0);

  return (
    <Modal title={`${TYPE_LABELS[t.type]} ${t.id}`} onClose={onClose} wide>
      <div className="nt">
        <input className="nt-title" value={t.title} onChange={(e) => set({ title: e.target.value })} placeholder="Titre" />
        <textarea
          className="nt-body"
          rows={12}
          value={t.body}
          onChange={(e) => set({ body: e.target.value })}
          placeholder="Description (Markdown — un [[lien]] vers une note du cerveau l'ajoute au contexte de la session)"
        />
        <div className="row end">
          {before && (
            <button className="ghost" disabled={busy} onClick={() => { set(before); setBefore(null); }}>
              ↶ Revenir à mon texte
            </button>
          )}
          <button disabled={busy || !(t.title.trim() || t.body.trim())} onClick={improve} title="L'IA relit le ticket, explore le code, reformule et complète">
            {busy ? "…" : "✨ Améliorer avec l'IA"}
          </button>
        </div>

        {/* Estimation temporelle PULSE + Friction (Feature) + Alertes */}
        <div style={{ border: "1px solid var(--line)", borderRadius: 6, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
            <span>
              ⏱ <b>Estimation :</b> 🤖 {estimate.agentMinutes}m Agent{" "}
              <span className="muted">(init {estimate.agentInitialMinutes}m)</span> · 🧠 {estimate.humanMinutes}m Humain
              {estimate.driftMinutes !== 0 && (
                <span style={{ color: estimate.driftMinutes > 0 ? "#f59e0b" : undefined }}>
                  {" "}· Dérive {estimate.driftMinutes > 0 ? `+${estimate.driftMinutes}m` : `${estimate.driftMinutes}m`}
                </span>
              )}
            </span>
            {t.type === "feature" && (
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <select
                  aria-label="Indice de Friction"
                  value={t.frictionScore ?? 2}
                  onChange={(e) => set({ frictionScore: Number(e.target.value) as FrictionScore })}
                >
                  <option value={1}>F1 (×1.0)</option>
                  <option value={2}>F2 (×1.2)</option>
                  <option value={3}>F3 (×1.5)</option>
                  <option value={4}>F4 (×1.9)</option>
                  <option value={5}>F5 (×2.5)</option>
                </select>
                <button
                  type="button"
                  disabled={calibrating}
                  onClick={calibrateWithAi}
                  title="Demander à l'agent Calibrator d'évaluer la Friction (1–5) et l'Appetite"
                >
                  {calibrating ? "Calibration…" : "✨ Friction IA"}
                </button>
              </div>
            )}
          </div>
          {calibReason && <div className="muted">Calibrator : {calibReason}</div>}
          {ticketAlerts.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {ticketAlerts.map((a) => (
                <div
                  key={a.id}
                  style={{
                    color: a.severity === "alert" ? "#f59e0b" : "var(--accent, #818cf8)",
                    fontSize: 11,
                  }}
                >
                  {a.severity === "alert" ? "⚠" : "⚡"} <b>{a.title}</b> — {a.detail}
                </div>
              ))}
            </div>
          )}
        </div>

        <details className="nt-opts">
          <summary>Options · {STATUS_LABELS[t.status]}</summary>
          <div className="row">
            <label>
              Statut
              <select value={t.status} onChange={(e) => set({ status: e.target.value as Status })}>
                {(Object.keys(STATUS_LABELS) as Status[]).map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            {t.type !== "feature" && t.type !== "cycle" && (
              <label>
                Workflow
                <select value={t.workflow && workflowAllowed(t.type, t.workflow) ? t.workflow : ""} onChange={(e) => set({ workflow: e.target.value || undefined })}>
                  <option value="">Automatique (selon le type)</option>
                  {Object.entries(WORKFLOW_LABELS).filter(([k]) => workflowAllowed(t.type, k)).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {t.type === "bug" && (
            <label>
              Cause du {TYPE_LABELS.bug.toLowerCase()}
              <select value={t.cause ?? "known"} onChange={(e) => set({ cause: e.target.value as "known" | "unknown" })}>
                <option value="known">Connue ou plausible → /wf-fix</option>
                <option value="unknown">Inconnue → /wf-debug (lecture seule)</option>
              </select>
            </label>
          )}
        </details>
        <details className="nt-opts">
          <summary>
            PULSE Shaping
            {t.type === "feature" && ` · Friction F${t.frictionScore ?? 2}`}
            {t.type === "cycle" && ` · Gate ${t.gateStatus ?? "PENDING"}`}
            {(t.type === "pulse" || t.type === "bug") && ` · ${t.weight ?? "STANDARD"} · ${t.executionMode ?? "AUTOPILOT"}`}
          </summary>
          {t.type === "feature" && (
            <div className="row">
              <label>
                Indice de Friction (1–5)
                <select
                  value={t.frictionScore ?? 2}
                  onChange={(e) => set({ frictionScore: Number(e.target.value) as FrictionScore })}
                >
                  <option value={1}>F1 — Déterministe (×1.0)</option>
                  <option value={2}>F2 — Structurée (×1.2)</option>
                  <option value={3}>F3 — Exploratoire (×1.5)</option>
                  <option value={4}>F4 — Complexe (×1.9)</option>
                  <option value={5}>F5 — R&D / Inconnue (×2.5)</option>
                </select>
              </label>
              <label>
                Appetite (max Cycles)
                <input
                  type="number"
                  min={1}
                  value={t.appetiteMaxCycles ?? ""}
                  placeholder="ex: 3"
                  onChange={(e) => set({ appetiteMaxCycles: e.target.value ? Math.max(1, Number(e.target.value)) : undefined })}
                />
              </label>
            </div>
          )}
          {t.type === "cycle" && (
            <div className="row">
              <label>
                Statut de Gate
                <select
                  value={t.gateStatus ?? "PENDING"}
                  onChange={(e) => set({ gateStatus: e.target.value as CycleGateStatus })}
                >
                  {(["PENDING", "SHAPING", "IN_FLOW", "GATE_READY", "APPROVED", "PATCH_REQUIRED"] as CycleGateStatus[]).map((gs) => (
                    <option key={gs} value={gs}>
                      {gs}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Budget Retries
                <input
                  type="number"
                  min={0}
                  value={t.retryBudget ?? 5}
                  onChange={(e) => set({ retryBudget: Math.max(0, Number(e.target.value) || 0) })}
                />
              </label>
              <label>
                Temps Gate (min)
                <input
                  type="number"
                  min={0}
                  value={t.humanReviewMinutes ?? 20}
                  onChange={(e) => set({ humanReviewMinutes: Math.max(0, Number(e.target.value) || 0) })}
                />
              </label>
            </div>
          )}
          {(t.type === "pulse" || t.type === "bug") && (() => {
            const contract: PromptContract = t.promptContract ?? {
              contextFiles: [],
              objective: "",
              constraints: [],
              doneCriteria: "",
            };
            const updateContract = (patch: Partial<PromptContract>) => {
              const next = { ...contract, ...patch };
              const empty = !next.contextFiles.length && !next.constraints.length && !next.objective.trim() && !next.doneCriteria.trim();
              set({ promptContract: empty ? undefined : next });
            };
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
                <div className="row">
                  <label>
                    Poids
                    <select value={t.weight ?? "STANDARD"} onChange={(e) => set({ weight: e.target.value as PulseWeight })}>
                      <option value="LIGHT">LIGHT (5 min)</option>
                      <option value="STANDARD">STANDARD (15 min)</option>
                      <option value="HEAVY">HEAVY (35 min)</option>
                    </select>
                  </label>
                  <label>
                    Mode
                    <select value={t.executionMode ?? "AUTOPILOT"} onChange={(e) => set({ executionMode: e.target.value as PulseExecutionMode })}>
                      <option value="AUTOPILOT">AUTOPILOT</option>
                      <option value="COPILOT">COPILOT (+10 min humain)</option>
                    </select>
                  </label>
                </div>
                {skills.length > 0 && (
                  <div>
                    <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>Skills attachés</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {skills.map((sk) => {
                        const checked = (t.skillIds ?? []).includes(sk.id) || (t.skillIds ?? []).includes(sk.slug);
                        return (
                          <label key={sk.id} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const cur = (t.skillIds ?? []).filter((x) => x !== sk.id && x !== sk.slug);
                                const next = e.target.checked ? [...cur, sk.slug] : cur;
                                set({ skillIds: next.length ? next : undefined });
                              }}
                            />
                            {sk.slug} ({sk.maturity})
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
                <label>
                  Objectif du Contrat
                  <input
                    value={contract.objective}
                    placeholder="Livrable précis attendu…"
                    onChange={(e) => updateContract({ objective: e.target.value })}
                  />
                </label>
                <label>
                  Fichiers de contexte autorisés (1 par ligne)
                  <textarea
                    rows={2}
                    value={contract.contextFiles.join("\n")}
                    placeholder={"src/lib/pulseEngine.ts\nsrc/lib/types.ts"}
                    onChange={(e) =>
                      updateContract({
                        contextFiles: e.target.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
                      })
                    }
                  />
                </label>
                <label>
                  Contraintes strictes (1 par ligne)
                  <textarea
                    rows={2}
                    value={contract.constraints.join("\n")}
                    placeholder="Pas de breaking change sur tickets.csv"
                    onChange={(e) =>
                      updateContract({
                        constraints: e.target.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
                      })
                    }
                  />
                </label>
                <label>
                  Critère de sortie déterministe (Done Criteria)
                  <input
                    value={contract.doneCriteria}
                    placeholder="ex: npm run build && node --test scripts/pulseEngine.test.mjs"
                    onChange={(e) => updateContract({ doneCriteria: e.target.value })}
                  />
                </label>
              </div>
            );
          })()}
        </details>
      </div>
      {gh && (
        <div className="ticket-git-info">
          <span>
            <b>Branche :</b>{" "}
            {branch ? (
              <>
                <code>{branch.name}</code> ({BRANCH_GROUP_LABEL[branch.group]})
              </>
            ) : (
              <span className="faint">Non créée</span>
            )}
          </span>
          <span>
            <b>PR :</b>{" "}
            {pr ? (
              <>
                <button
                  type="button"
                  className="ghost"
                  style={{ padding: "0 4px", textDecoration: "underline" }}
                  onClick={() => project?.repo && api.ghOpenPr(project.repo, pr.number).catch((e) => setError(String(e)))}
                >
                  #{pr.number}
                </button>{" "}
                · {PR_GROUP_LABEL[pr.group]} (
                {{ none: "aucune CI", pending: "CI en cours", passing: "CI ok", failing: "CI en échec" }[pr.ci]})
              </>
            ) : (
              <span className="faint">Aucune PR</span>
            )}
          </span>
        </div>
      )}
      <details className="links nt-opts" open={nLinks > 0}>
        <summary>Liens{nLinks ? ` · ${nLinks}` : ""}</summary>
        {LINK_TYPES.flatMap((lt) =>
          (t.links[lt] ?? []).map((id) => (
            <span key={lt + id} className="chip">
              {LINK_LABELS[lt]} {id}
              <button
                className="ghost"
                onClick={() => set({ links: { ...t.links, [lt]: (t.links[lt] ?? []).filter((x) => x !== id) } })}
              >
                ✕
              </button>
            </span>
          )),
        )}
        <div className="row">
          <select value={linkType} onChange={(e) => setLinkType(e.target.value as LinkType)}>
            {LINK_TYPES.map((lt) => (
              <option key={lt} value={lt}>
                {LINK_LABELS[lt]}
              </option>
            ))}
          </select>
          <select value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)}>
            <option value="">— ticket —</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id} · {o.title}
              </option>
            ))}
          </select>
          <button
            disabled={!linkTarget}
            onClick={() => {
              const copy = { ...t, links: { ...t.links } };
              addLink(copy, linkType, linkTarget);
              setT(copy);
              setLinkTarget("");
            }}
          >
            Ajouter
          </button>
        </div>
      </details>
      <div className="actions">
        <button className="danger" onClick={remove}>
          {confirmDel ? (kids.length ? `Confirmer (${kids.length} enfant(s) orphelin(s))` : "Confirmer la suppression") : "Supprimer"}
        </button>
        <button onClick={() => openInObsidian(t.path)}>Ouvrir dans Obsidian</button>
        <button
          disabled={!!run.current || !!run.awaiting || !!planning || !project}
          onClick={() => {
            if (!project) return;
            onClose();
            launch(t, project.mode);
          }}
          title={`Lancer le moteur IA (${settings.engine === "agy" ? "AGY" : settings.engine === "local" ? "Local" : "Claude"}) sur ce ticket`}
        >
          ⚡ Lancer ({settings.engine === "agy" ? "AGY" : settings.engine === "local" ? "Local" : "Claude"})
        </button>
        <button onClick={() => openInTerminal(t)} title="Session interactive dans le Terminal, suivie en direct dans PulseDeck">
          ⌨ Terminal
        </button>
        <span className="spacer" />
        <button onClick={onClose}>Annuler</button>
        <button className="primary" onClick={save}>
          Enregistrer
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

/** Aperçu des propositions de l'IA : on coche ce qu'on garde avant création. */
export function ProposalModal({
  title,
  cycles,
  pulses,
  onAccept,
  onClose,
}: {
  title: string;
  cycles?: CycleProposal[];
  pulses?: PulseProposal[];
  onAccept: (cycles: CycleProposal[], pulses: PulseProposal[]) => Promise<void>;
  onClose: () => void;
}) {
  const [cs, setCs] = useState(() => (cycles ?? []).map((c) => ({ ...c, on: true, pulses: c.pulses.map((p) => ({ ...p, on: true })) })));
  const [ps, setPs] = useState(() => (pulses ?? []).map((p) => ({ ...p, on: true })));
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    await onAccept(
      cs.filter((c) => c.on).map((c) => ({ ...c, pulses: c.pulses.filter((p) => p.on) })),
      ps.filter((p) => p.on),
    );
    setBusy(false);
    onClose();
  };
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="proposal">
        {cs.map((c, i) => (
          <div key={i} className="prop-cycle">
            <label className="check">
              <input
                type="checkbox"
                checked={c.on}
                onChange={(e) => setCs(cs.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))}
              />
              <strong>{c.title}</strong>
            </label>
            <div className="muted pre">{c.description}</div>
            {c.pulses.map((p, k) => (
              <label key={k} className="check prop-pulse">
                <input
                  type="checkbox"
                  checked={p.on && c.on}
                  disabled={!c.on}
                  onChange={(e) =>
                    setCs(
                      cs.map((x, j) =>
                        j === i ? { ...x, pulses: x.pulses.map((y, l) => (l === k ? { ...y, on: e.target.checked } : y)) } : x,
                      ),
                    )
                  }
                />
                <span>
                  {p.title}
                  <span className="muted pre"> — {p.description}</span>
                </span>
              </label>
            ))}
          </div>
        ))}
        {ps.map((p, k) => (
          <label key={k} className="check prop-pulse">
            <input
              type="checkbox"
              checked={p.on}
              onChange={(e) => setPs(ps.map((y, l) => (l === k ? { ...y, on: e.target.checked } : y)))}
            />
            <span>
              {p.title}
              <span className="muted pre"> — {p.description}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="actions">
        <button onClick={onClose}>Annuler</button>
        <button className="primary" onClick={accept} disabled={busy}>
          Créer la sélection
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

const LOCAL_PROVIDERS = [
  { id: "ollama", label: "Ollama", url: "http://localhost:11434/v1/chat/completions", model: "qwen2.5-coder:7b" },
  { id: "lmstudio", label: "LM Studio", url: "http://localhost:1234/v1/chat/completions", model: "local-model" },
  { id: "llamacpp", label: "llama.cpp (llama-server)", url: "http://localhost:8080/v1/chat/completions", model: "local-model" },
  { id: "vllm", label: "vLLM", url: "http://localhost:8000/v1/chat/completions", model: "Qwen/Qwen2.5-Coder-7B-Instruct" },
  { id: "localai", label: "LocalAI", url: "http://localhost:8080/v1/chat/completions", model: "gpt-4" },
  { id: "custom", label: "Autre (API compatible OpenAI)", url: "", model: "" },
] as const;

export function SettingsModal({ onClose, initialTab = "vault" }: { onClose: () => void; initialTab?: "vault" | "engine" | "local" | "forge" }) {
  const { settings, setSettings, vaultRoot, openInObsidian, setError, cliStatus } = useStore();
  const [tab, setTab] = useState<"vault" | "engine" | "local" | "forge">(initialTab);
  const [engine, setEngine] = useState(settings.engine);
  const [claudePath, setClaudePath] = useState(settings.claudePath);
  const [agyPath, setAgyPath] = useState(settings.agyPath);
  const [localAiProvider, setLocalAiProvider] = useState(settings.localAiProvider ?? "ollama");
  const [localAiUrl, setLocalAiUrl] = useState(settings.localAiUrl ?? "http://localhost:11434/v1/chat/completions");
  const [localAiModel, setLocalAiModel] = useState(settings.localAiModel ?? "qwen2.5-coder:7b");
  const [llamaAutoStart, setLlamaAutoStart] = useState(settings.llamaAutoStart ?? true);
  const [llamaModelPath, setLlamaModelPath] = useState(settings.llamaModelPath ?? "~/.config/llama-server/start-router.sh");
  const [llamaPort, setLlamaPort] = useState(settings.llamaPort ?? 8080);
  const [llamaExtraArgs, setLlamaExtraArgs] = useState(settings.llamaExtraArgs ?? "");
  const [llamaStatusMsg, setLlamaStatusMsg] = useState<string | null>(null);
  const [llamaBusy, setLlamaBusy] = useState(false);
  const [ggufList, setGgufList] = useState<string[]>([]);
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [localTestMsg, setLocalTestMsg] = useState<string | null>(null);
  const [testingLocal, setTestingLocal] = useState(false);
  const [forgejoUrl, setForgejoUrl] = useState(settings.forgejoUrl ?? "http://localhost:3000");
  const [forgejoToken, setForgejoToken] = useState(settings.forgejoToken ?? "");
  const [forgeTestMsg, setForgeTestMsg] = useState<string | null>(null);
  const [testingForge, setTestingForge] = useState(false);
  const [terminalApp, setTerminalApp] = useState(settings.terminalApp);
  const [terminalGroup, setTerminalGroup] = useState(settings.terminalGroup);
  const [terminalFocus, setTerminalFocus] = useState(settings.terminalFocus);
  const [terminalAutoClose, setTerminalAutoClose] = useState(settings.terminalAutoClose);
  const [vault, setVault] = useState(vaultRoot);
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [cliDiag, setCliDiag] = useState<CliStatus>(cliStatus);
  const [checkingCli, setCheckingCli] = useState(false);
  const refresh = () => api.vaultStatus().then(setStatus).catch(() => setStatus(null));
  const refreshCli = async (cPath = claudePath, aPath = agyPath) => {
    setCheckingCli(true);
    try {
      setCliDiag(await checkAllClis(cPath, aPath));
    } finally {
      setCheckingCli(false);
    }
  };
  useEffect(() => {
    refresh();
  }, []);
  useEffect(() => {
    if (tab === "engine") refreshCli();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const fetchLocalModels = async (urlToUse = localAiUrl) => {
    setLoadingModels(true);
    try {
      const list = await api.listLocalModels(urlToUse);
      setLocalModels(list);
      if (list.length > 0 && !list.includes(localAiModel)) {
        setLocalAiModel(list[0]);
      }
    } catch {
      setLocalModels([]);
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (tab !== "local") return;
    api.listLlamaGgufModels().then(setGgufList).catch(() => setGgufList([]));
    const t = setTimeout(() => void fetchLocalModels(localAiUrl), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, localAiUrl]);
  const ok = (v: boolean) => <span className={v ? "ok" : "ko"}>{v ? "✓" : "✗"}</span>;
  const pickVault = async () => {
    const dir = await api.pickFolder("Choisis le dossier du vault (cerveau)", vault || undefined).catch((e) => (setError(String(e)), null));
    if (dir) setVault(dir);
  };
  return (
    <Modal title="Réglages" onClose={onClose}>
      <div className="modal-tabs" role="tablist" aria-label="Thèmes des réglages">
        <button type="button" role="tab" aria-selected={tab === "vault"} className={tab === "vault" ? "on" : ""} onClick={() => setTab("vault")}>
          Vault Obsidian
        </button>
        <button type="button" role="tab" aria-selected={tab === "engine"} className={tab === "engine" ? "on" : ""} onClick={() => setTab("engine")}>
          Moteur IA
        </button>
        <button type="button" role="tab" aria-selected={tab === "local"} className={tab === "local" ? "on" : ""} onClick={() => setTab("local")}>
          Modèle local
        </button>
        <button type="button" role="tab" aria-selected={tab === "forge"} className={tab === "forge" ? "on" : ""} onClick={() => setTab("forge")}>
          Forgejo
        </button>
      </div>

      {tab === "vault" && (
        <>
          <label>
            Vault Obsidian (cerveau : tickets, notes, journal)
            <div className="row">
              <input value={vault} onChange={(e) => setVault(e.target.value)} />
              <button type="button" onClick={pickVault}>
                📁 Choisir…
              </button>
            </div>
          </label>
          {vault !== vaultRoot && (
            <div className="actions" style={{ marginTop: 0 }}>
              <span className="faint">Les tickets déjà créés restent dans l'ancien dossier (rien n'est déplacé).</span>
              <button
                className="primary"
                onClick={async () => {
                  await api.setVault(vault).catch((e) => setError(String(e)));
                  window.location.reload();
                }}
              >
                Utiliser ce vault et recharger
              </button>
            </div>
          )}
          {status && (
            <div className="diag">
              <div>{ok(status.vaultExists)} Dossier du vault : {status.vault} ({status.noteCount} notes Markdown)</div>
              <div>{ok(status.installed)} Obsidian installé{status.running ? " · ouvert en ce moment" : ""}</div>
              <div>{ok(status.registered)} Vault connu d'Obsidian{status.registered ? "" : " (sera ajouté automatiquement au premier clic sur « Ouvrir dans Obsidian »)"}</div>
              <button
                onClick={async () => {
                  await openInObsidian();
                  setTimeout(refresh, 800);
                }}
              >
                🧠 Ouvrir le vault dans Obsidian
              </button>
            </div>
          )}
        </>
      )}

      {tab === "engine" && (
        <>
          <label>
            Moteur IA
            <select value={engine} onChange={(e) => setEngine(e.target.value as AiEngine)}>
              <option value="claude">Claude Code (claude)</option>
              <option value="agy">Antigravity (agy)</option>
              <option value="local">Local (Ollama / llama-server)</option>
            </select>
          </label>
          {engine === "agy" ? (
            <>
              <label>
                Commande Antigravity
                <input value={agyPath} onChange={(e) => setAgyPath(e.target.value)} placeholder="agy" />
              </label>
              <p className="muted">
                « agy » suffit si la commande marche dans ton terminal. Sinon, mets le chemin complet (résultat de{" "}
                <code>which agy</code>).
              </p>
            </>
          ) : engine === "local" ? (
            <p className="muted">
              Utilise le modèle local configuré dans l'onglet{" "}
              <button type="button" className="ghost" onClick={() => setTab("local")} style={{ padding: 0, textDecoration: "underline" }}>
                Local
              </button>{" "}
              ({localAiModel || "qwen2.5-coder:7b"}) pour les actions IA directes.
            </p>
          ) : (
            <>
              <label>
                Commande Claude Code
                <input value={claudePath} onChange={(e) => setClaudePath(e.target.value)} placeholder="claude" />
              </label>
              <p className="muted">
                « claude » suffit si la commande marche dans ton terminal. Sinon, mets le chemin complet (résultat de{" "}
                <code>which claude</code>).
              </p>
            </>
          )}
          <div className="diag">
            <div>
              {ok(!!cliDiag.claude?.found)} Claude Code (<code>{cliDiag.claude?.bin ?? (claudePath.trim() || "claude")}</code>) :{" "}
              {cliDiag.claude?.found ? cliDiag.claude.resolvedPath ?? "trouvé" : "introuvable dans le PATH"}
            </div>
            <div>
              {ok(!!cliDiag.agy?.found)} Antigravity (<code>{cliDiag.agy?.bin ?? (agyPath.trim() || "agy")}</code>) :{" "}
              {cliDiag.agy?.found ? cliDiag.agy.resolvedPath ?? "trouvé" : "introuvable dans le PATH"}
            </div>
            {(() => {
              const warn = cliWarningFor(cliDiag, { engine });
              return warn ? <div className="warn">⚠ {warn.title} — {warn.detail}</div> : null;
            })()}
            <button type="button" disabled={checkingCli} onClick={() => refreshCli()}>
              {checkingCli ? "Vérification…" : "🔍 Recontrôler les CLI"}
            </button>
          </div>
          <label>
            Application terminal
            <select value={terminalApp} onChange={(e) => setTerminalApp(e.target.value as "integrated" | "terminal" | "iterm")}>
              <option value="integrated">Intégré à PulseDeck (vue Terminaux)</option>
              <option value="terminal">Terminal (macOS)</option>
              <option value="iterm">iTerm2</option>
            </select>
          </label>
          <label>
            Organisation des sessions
            <select value={terminalGroup} onChange={(e) => setTerminalGroup(e.target.value as "window" | "project" | "tabs")}>
              <option value="project">Une fenêtre par projet, un onglet par ticket</option>
              <option value="tabs">Une seule fenêtre, un onglet par ticket</option>
              <option value="window">Une fenêtre par lancement</option>
            </select>
          </label>
          <label>
            <input type="checkbox" checked={terminalFocus} onChange={(e) => setTerminalFocus(e.target.checked)} /> Mettre le
            terminal au premier plan au lancement
          </label>
          <label>
            <input type="checkbox" checked={terminalAutoClose} onChange={(e) => setTerminalAutoClose(e.target.checked)} /> Fermer
            l'onglet quand la session se termine
          </label>
        </>
      )}

      {tab === "local" && (
        <>
          <label>
            Provider local
            <select
              value={localAiProvider}
              onChange={(e) => {
                const pid = e.target.value;
                setLocalAiProvider(pid);
                setCustomModelMode(false);
                const preset = LOCAL_PROVIDERS.find((p) => p.id === pid);
                if (preset && preset.url) {
                  setLocalAiUrl(preset.url);
                  if (preset.model) setLocalAiModel(preset.model);
                }
              }}
            >
              {LOCAL_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            URL API du modèle local (OpenAI-compatible)
            <input value={localAiUrl} onChange={(e) => setLocalAiUrl(e.target.value)} placeholder="http://localhost:11434/v1/chat/completions" />
          </label>
          <label>
            Nom du modèle local
            <div className="row" style={{ alignItems: "center", gap: 6 }}>
              {!customModelMode ? (
                <select
                  style={{ flex: 1 }}
                  value={localAiModel}
                  onChange={(e) => {
                    if (e.target.value === "__custom__") {
                      setCustomModelMode(true);
                    } else {
                      setLocalAiModel(e.target.value);
                    }
                  }}
                >
                  {localModels.length === 0 && (
                    <option value={localAiModel}>{localAiModel} (serveur non détecté)</option>
                  )}
                  {localModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                  {localModels.length > 0 && !localModels.includes(localAiModel) && localAiModel && (
                    <option value={localAiModel}>{localAiModel}</option>
                  )}
                  <option value="__custom__">✎ Saisir un nom manuellement…</option>
                </select>
              ) : (
                <input
                  style={{ flex: 1 }}
                  value={localAiModel}
                  onChange={(e) => setLocalAiModel(e.target.value)}
                  placeholder="qwen2.5-coder:7b"
                />
              )}
              <button
                type="button"
                disabled={loadingModels}
                onClick={() => {
                  setCustomModelMode(false);
                  void fetchLocalModels(localAiUrl);
                }}
                title="Rafraîchir la liste des modèles disponibles"
              >
                {loadingModels ? "…" : "↻"}
              </button>
            </div>
          </label>
          <div className="diag">
            <button
              type="button"
              disabled={testingLocal}
              onClick={async () => {
                setTestingLocal(true);
                setLocalTestMsg(null);
                try {
                  const res = await api.localAiAsk(
                    localAiUrl.trim() || "http://localhost:11434/v1/chat/completions",
                    localAiModel.trim() || "qwen2.5-coder:7b",
                    "Réponds uniquement par: OK",
                  );
                  setLocalTestMsg(`✓ Modèle local prêt (${res.slice(0, 40)})`);
                } catch (e) {
                  setLocalTestMsg(`✗ ${e instanceof Error ? e.message : String(e)}`);
                } finally {
                  setTestingLocal(false);
                }
              }}
            >
              {testingLocal ? "Test en cours…" : "🔍 Tester le modèle local"}
            </button>
            {localTestMsg && (
              <div className={localTestMsg.startsWith("✓") ? "ok" : "warn"}>{localTestMsg}</div>
            )}
          </div>
          <div className="diag">
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <input type="checkbox" checked={llamaAutoStart} onChange={(e) => setLlamaAutoStart(e.target.checked)} />
                Démarrer <code>llama-server</code> automatiquement au lancement de PulseDeck
              </label>
              <label>
                Modèle <code>llama-server</code> (chemin <code>.gguf</code> ou dépôt HuggingFace <code>owner/repo</code>)
                <div className="row" style={{ gap: 6 }}>
                  <input
                    style={{ flex: 1 }}
                    value={llamaModelPath}
                    onChange={(e) => setLlamaModelPath(e.target.value)}
                    placeholder="ex: ~/models/qwen2.5-coder-7b.gguf ou Qwen/Qwen2.5-Coder-7B-Instruct-GGUF"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await api.pickFile("Choisir un fichier .gguf").catch(() => null);
                      if (picked) setLlamaModelPath(picked);
                    }}
                  >
                    📁 Parcourir
                  </button>
                </div>
                {ggufList.length > 0 && (
                  <select
                    value={ggufList.includes(llamaModelPath) ? llamaModelPath : ""}
                    onChange={(e) => e.target.value && setLlamaModelPath(e.target.value)}
                    style={{ marginTop: 4 }}
                  >
                    <option value="">Modèles .gguf détectés ({ggufList.length})…</option>
                    {ggufList.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              <div className="row" style={{ gap: 8 }}>
                <label style={{ width: 110 }}>
                  Port
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={llamaPort}
                    onChange={(e) => setLlamaPort(Number(e.target.value) || 8080)}
                  />
                </label>
                <label style={{ flex: 1 }}>
                  Options CLI supplémentaires
                  <input
                    value={llamaExtraArgs}
                    onChange={(e) => setLlamaExtraArgs(e.target.value)}
                    placeholder="ex: -ngl 99 -c 8192"
                  />
                </label>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  disabled={llamaBusy}
                  onClick={async () => {
                    setLlamaBusy(true);
                    try {
                      const msg = await api.startLlamaServer(llamaModelPath, llamaPort, llamaExtraArgs);
                      setLlamaStatusMsg(`✓ ${msg}`);
                    } catch (e) {
                      setLlamaStatusMsg(`✗ ${e instanceof Error ? e.message : String(e)}`);
                    } finally {
                      setLlamaBusy(false);
                    }
                  }}
                >
                  ▶ Démarrer llama-server
                </button>
                <button
                  type="button"
                  disabled={llamaBusy}
                  onClick={async () => {
                    setLlamaBusy(true);
                    try {
                      const msg = await api.stopLlamaServer();
                      setLlamaStatusMsg(msg);
                    } catch (e) {
                      setLlamaStatusMsg(`✗ ${e instanceof Error ? e.message : String(e)}`);
                    } finally {
                      setLlamaBusy(false);
                    }
                  }}
                >
                  ■ Arrêter
                </button>
                <button
                  type="button"
                  disabled={llamaBusy}
                  onClick={async () => {
                    const st = await api.llamaServerStatus(llamaPort);
                    setLlamaStatusMsg(st.running ? `✓ Actif sur le port ${st.port}${st.managedPid ? ` (PID ${st.managedPid})` : ""}` : `✗ Inactif sur le port ${st.port}`);
                  }}
                >
                  Statut
                </button>
              </div>
              {llamaStatusMsg && <div className={llamaStatusMsg.startsWith("✓") ? "ok" : "muted"}>{llamaStatusMsg}</div>}
            </div>
          </div>
          <p className="muted">
            Utilisé pour les audits de PRs, branches, commits, CI/CD, Doc Sync et Cerveau Obsidian sans consommer de quota Claude.
          </p>
        </>
      )}

      {tab === "forge" && (
        <>
          <label>
            URL Forgejo (Docker local ou serveur)
            <input value={forgejoUrl} onChange={(e) => setForgejoUrl(e.target.value)} placeholder="http://localhost:3000" />
          </label>
          <label>
            Token API Forgejo
            <input type="password" value={forgejoToken} onChange={(e) => setForgejoToken(e.target.value)} placeholder="Généré dans Forgejo → Paramètres → Applications" />
          </label>
          <div className="diag">
            <button
              type="button"
              disabled={testingForge}
              onClick={async () => {
                setTestingForge(true);
                setForgeTestMsg(null);
                try {
                  const list = await api.forgejoListRepos(forgejoUrl.trim() || "http://localhost:3000", forgejoToken.trim());
                  setForgeTestMsg(`✓ Connecté à ${forgejoUrl.trim() || "http://localhost:3000"} (${list.length} dépôt${list.length > 1 ? "s" : ""})`);
                } catch (e) {
                  setForgeTestMsg(`✗ ${e instanceof Error ? e.message : String(e)}`);
                } finally {
                  setTestingForge(false);
                }
              }}
            >
              {testingForge ? "Test en cours…" : "🔍 Tester la connexion Forgejo"}
            </button>
            {forgeTestMsg && (
              <div className={forgeTestMsg.startsWith("✓") ? "ok" : "warn"}>{forgeTestMsg}</div>
            )}
          </div>
          <p className="muted">
            Permissions requises pour le jeton : <code>repository</code> (lecture/écriture), <code>issue</code> (lecture/écriture) et <code>user</code> (lecture).
          </p>
        </>
      )}

      <div className="actions">
        <button onClick={onClose}>Annuler</button>
        <button
          className="primary"
          onClick={async () => {
            const s = {
              ...settings,
              engine,
              claudePath: claudePath.trim() || "claude",
              agyPath: agyPath.trim() || "agy",
              terminalApp,
              terminalGroup,
              terminalFocus,
              terminalAutoClose,
              localAiProvider,
              localAiUrl: localAiUrl.trim() || "http://localhost:11434/v1/chat/completions",
              localAiModel: localAiModel.trim() || "qwen2.5-coder:7b",
              llamaAutoStart,
              llamaModelPath: llamaModelPath.trim() || undefined,
              llamaPort,
              llamaExtraArgs: llamaExtraArgs.trim() || undefined,
              forgejoUrl: forgejoUrl.trim() || "http://localhost:3000",
              forgejoToken: forgejoToken.trim(),
            };
            await saveSettings(s);
            setSettings(s);
            onClose();
          }}
        >
          Enregistrer
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

/** Création d'un ticket : titre + description libre, puis « Suggestion IA » qui relit, regarde le code et complète. */
export function NewTicketModal({
  type,
  parent: parentId,
  onClose,
  onCreated,
}: {
  type: TicketType;
  parent: string | null;
  onClose: () => void;
  onCreated: (t: Ticket) => void;
}) {
  const { project, tickets, skills, settings, reloadTickets, setError, openInTerminal } = useStore();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [parent, setParent] = useState<string>(parentId ?? "");
  const [cause, setCause] = useState<"known" | "unknown">("known");
  const [frictionScore, setFrictionScore] = useState<FrictionScore | undefined>(undefined);
  const [appetiteMaxCycles, setAppetiteMaxCycles] = useState<number | undefined>(type === "feature" ? 5 : undefined);
  const [sugg, setSugg] = useState<TicketSuggestion | null>(null);
  const [withPlan, setWithPlan] = useState(true);
  const [busy, setBusy] = useState(false);
  const [before, setBefore] = useState<{ title: string; body: string } | null>(null);
  if (!project) return null;

  const parentType: TicketType | null =
    type === "feature" ? "flow" : type === "cycle" ? "feature" : type === "pulse" || type === "bug" ? "cycle" : null;
  const parents = parentType ? tickets.filter((t) => t.type === parentType) : [];

  const suggest = async () => {
    setBusy(true);
    try {
      const r = await suggestTicket(project, tickets, type, title, body, tickets.find((t) => t.id === parent), settings, skills);
      setBefore({ title, body });
      setTitle(r.title);
      setBody(r.description);
      if (r.cause) setCause(r.cause);
      if (r.frictionScore !== undefined) setFrictionScore(r.frictionScore);
      if (r.appetiteMaxCycles !== undefined) setAppetiteMaxCycles(r.appetiteMaxCycles);
      setSugg(r);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const create = async (andLaunch = false) => {
    const name = title.trim() || (body.trim().split("\n")[0] ?? "").slice(0, 80);
    if (!name) return;
    setBusy(true);
    try {
      const all = [...tickets];
      const t = newTicket(project, all, type, { title: name, body, parent: parent || null });
      if (type === "bug") t.cause = cause;
      const effectiveFriction = frictionScore ?? sugg?.frictionScore;
      if (effectiveFriction !== undefined) t.frictionScore = effectiveFriction;
      const effectiveAppetite = appetiteMaxCycles ?? sugg?.appetiteMaxCycles;
      if (effectiveAppetite !== undefined) t.appetiteMaxCycles = effectiveAppetite;
      if (sugg?.retryBudget !== undefined) t.retryBudget = sugg.retryBudget;
      if (sugg?.humanReviewMinutes !== undefined) t.humanReviewMinutes = sugg.humanReviewMinutes;
      if (sugg?.weight) t.weight = sugg.weight;
      if (sugg?.executionMode) t.executionMode = sugg.executionMode;
      if (sugg?.skillIds?.length) t.skillIds = sugg.skillIds;
      if (sugg?.promptContract) t.promptContract = sugg.promptContract;
      for (const l of sugg?.links ?? []) {
        if ((LINK_TYPES as readonly string[]).includes(l.type)) {
          const lt = l.type as LinkType;
          t.links[lt] = [...(t.links[lt] ?? []), l.id];
        }
      }
      await saveTicket(t);
      all.push(t);
      if (type === "feature" && withPlan) {
        for (const c of sugg?.cycles ?? []) {
          const ct = newTicket(project, all, "cycle", { title: c.title, body: c.description, parent: t.id });
          if (c.retryBudget !== undefined) ct.retryBudget = c.retryBudget;
          if (c.humanReviewMinutes !== undefined) ct.humanReviewMinutes = c.humanReviewMinutes;
          await saveTicket(ct);
          all.push(ct);
          for (const p of c.pulses) {
            const pt = newTicket(project, all, "pulse", { title: p.title, body: p.description, parent: ct.id });
            if (p.weight) pt.weight = p.weight;
            if (p.executionMode) pt.executionMode = p.executionMode;
            if (p.skillIds?.length) pt.skillIds = p.skillIds;
            if (p.promptContract) pt.promptContract = p.promptContract;
            await saveTicket(pt);
            all.push(pt);
          }
        }
      }
      await reloadTickets();
      onCreated(t);
      onClose();
      if (andLaunch) await openInTerminal(t);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  const pulseCount = (sugg?.cycles ?? []).reduce((n, c) => n + c.pulses.length, 0);
  const hasText = !!(title.trim() || body.trim());
  return (
    <Modal title={`Nouveau · ${TYPE_LABELS[type]}`} onClose={onClose} wide>
      <div className="nt">
        <input
          className="nt-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Titre (optionnel — généré par l'IA si vide)"
        />
        <textarea
          className="nt-body"
          autoFocus
          rows={sugg ? 9 : 6}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Décris ce que tu veux, comme ça vient. L'IA lit le code et rédige le titre, la description et le découpage."
        />
        <details className="nt-opts">
          <summary>Options</summary>
          <div className="nt-opts-grid">
            {type === "feature" && (
              <>
                <label>
                  Indice de Friction (1–5)
                  <select
                    value={frictionScore ?? ""}
                    onChange={(e) =>
                      setFrictionScore(e.target.value ? (Number(e.target.value) as FrictionScore) : undefined)
                    }
                  >
                    <option value="">— Décidée par l'IA (auto) —</option>
                    <option value={1}>F1 — Déterministe (×1.0)</option>
                    <option value={2}>F2 — Structurée (×1.2)</option>
                    <option value={3}>F3 — Exploratoire (×1.5)</option>
                    <option value={4}>F4 — Complexe (×1.9)</option>
                    <option value={5}>F5 — R&amp;D / Inconnue (×2.5)</option>
                  </select>
                </label>
                <label>
                  Appetite (max Cycles)
                  <input
                    type="number"
                    min={1}
                    value={appetiteMaxCycles ?? ""}
                    placeholder="5"
                    onChange={(e) =>
                      setAppetiteMaxCycles(e.target.value ? Math.max(1, Number(e.target.value)) : undefined)
                    }
                  />
                </label>
              </>
            )}
            {parentType && (
              <label>
                {TYPE_LABELS[parentType]} parent
                <select value={parent} onChange={(e) => setParent(e.target.value)}>
                  <option value="">— aucun, élément libre —</option>
                  {parents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id} · {p.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {type === "bug" && (
              <label>
                Cause
                <select value={cause} onChange={(e) => setCause(e.target.value as "known" | "unknown")}>
                  <option value="known">Connue ou plausible → /wf-fix</option>
                  <option value="unknown">Inconnue → /wf-debug (lecture seule)</option>
                </select>
              </label>
            )}
          </div>
        </details>
      </div>
      {sugg && (
        <div className="suggest">
          {sugg.links.length > 0 && (
            <div>
              <span className="label">Liens proposés</span>{" "}
              {sugg.links.map((l) => (
                <span key={l.type + l.id} className="chip">
                  {LINK_LABELS[l.type as LinkType] ?? l.type} {l.id}
                </span>
              ))}
            </div>
          )}
          {sugg.cycles.length > 0 && (
            <div>
              <label className="check">
                <input type="checkbox" checked={withPlan} onChange={(e) => setWithPlan(e.target.checked)} />
                Créer aussi le découpage proposé : {sugg.cycles.length} cycles, {pulseCount} pulses
              </label>
              <ol className="suggest-plan">
                {sugg.cycles.map((c, i) => (
                  <li key={i}>
                    <b>{c.title}</b>
                    <ul>
                      {c.pulses.map((p, j) => (
                        <li key={j}>{p.title}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div className="faint">Suggestion appliquée : relis et modifie avant de créer.</div>
        </div>
      )}
      <div className="row end">
        {before && (
          <button
            className="ghost"
            disabled={busy}
            onClick={() => {
              setTitle(before.title);
              setBody(before.body);
              setSugg(null);
              setBefore(null);
            }}
          >
            ↶ Revenir à mon texte
          </button>
        )}
        <button className="ghost" disabled={busy} onClick={onClose}>
          Annuler
        </button>
        <button
          className={sugg ? "" : "primary"}
          disabled={busy || !hasText}
          onClick={suggest}
          title="L'IA relit ton texte, explore le code et complète le ticket"
        >
          {busy ? "…" : sugg ? "✨ Régénérer" : "✨ Compléter avec l'IA"}
        </button>
        <button disabled={busy || !hasText} onClick={() => create(false)}>
          Créer
        </button>
        <button
          className={sugg ? "primary" : ""}
          disabled={busy || !hasText}
          onClick={() => create(true)}
          title="Créer et lancer dans le Terminal"
        >
          ▶ Créer et lancer
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

export function TicketsMapModal({
  onClose,
  onFocusFeature,
  onOpenTicket,
}: {
  onClose: () => void;
  onFocusFeature: (featureId: string) => void;
  onOpenTicket: (t: Ticket) => void;
}) {
  const { project, tickets } = useStore();
  const [view, setView] = useState<"2d" | "list">("2d");
  const analysis = useMemo(() => analyzeTickets(tickets), [tickets]);
  const maxTotal = Math.max(...analysis.featureStats.map((f) => f.total), 1);
  const topF = analysis.featureStats[0];

  const downloadHtml = () => {
    const html = exportTicketMapHtml(project?.name ?? "PulseDeck", analysis);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project?.slug ?? "tickets"}-map.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal title={`Carte des tickets · ${project?.name ?? ""}`} onClose={onClose} wide>
      <div className="map-kpis">
        <div className="map-kpi">
          <div className="v">{analysis.total}</div>
          <div className="l">Tickets</div>
        </div>
        <div className="map-kpi">
          <div className="v">{analysis.featureStats.length}</div>
          <div className="l">Features</div>
        </div>
        <div className="map-kpi">
          <div className="v">{topF ? `${topF.feature.id} (${topF.total})` : "—"}</div>
          <div className="l">Feature la + chargée</div>
        </div>
        <div className="map-kpi">
          <div className="v">{analysis.blockedCount}</div>
          <div className="l">Bloqués</div>
        </div>
        <div className="map-kpi">
          <div className="v">{analysis.crossFeatureLinks.length}</div>
          <div className="l">Liens inter-features</div>
        </div>
        <div className="map-kpi">
          <div className="v">{analysis.brokenLinks.length + analysis.orphans.length}</div>
          <div className="l">Anomalies</div>
        </div>
      </div>

      {view === "2d" ? (
        <TicketsMapCanvas
          tickets={tickets}
          analysis={analysis}
          onFocusFeature={(id) => {
            onFocusFeature(id);
            onClose();
          }}
          onOpenTicket={(t) => {
            onOpenTicket(t);
            onClose();
          }}
        />
      ) : (
        <>
          <div className="map-section">Carte proportionnelle des features (clic sur une feature pour la cibler)</div>
          <div className="map-treemap">
            {analysis.featureStats.map((fs) => {
              const flex = Math.max(1, Math.round((fs.total / maxTotal) * 5));
              const t = Math.max(fs.total, 1);
              return (
                <div key={fs.feature.id} className="map-fcard" style={{ flex: `${flex} 1 210px` }}>
                  <div
                    className="map-fhead"
                    onClick={() => {
                      onFocusFeature(fs.feature.id);
                      onClose();
                    }}
                  >
                    <span className="map-fid">{fs.feature.id}</span>
                    <span className="map-ftitle">{fs.feature.title}</span>
                    <span className="map-fcount">{fs.total} · {fs.pct}%</span>
                  </div>
                  <div className="map-bar">
                    <i className="s-done" style={{ width: `${(fs.counts.done / t) * 100}%` }} />
                    <i className="s-running" style={{ width: `${(fs.counts.running / t) * 100}%` }} />
                    <i className="s-review" style={{ width: `${(fs.counts.testing / t) * 100}%` }} />
                    <i className="s-failed" style={{ width: `${(fs.counts.failed / t) * 100}%` }} />
                  </div>
                  <div className="faint" style={{ fontSize: 11 }}>
                    {fs.cycles} cycles · {fs.leaves} pulses/fix ({fs.bugs} fix)
                  </div>
                  <div className="map-pills">
                    {fs.descendants.slice(0, 18).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        className={`map-pill ${d.status}`}
                        title={`${d.id} · ${d.title}`}
                        onClick={() => {
                          onOpenTicket(d);
                          onClose();
                        }}
                      >
                        {d.id}
                      </button>
                    ))}
                    {fs.descendants.length > 18 && <span className="map-pill">+{fs.descendants.length - 18}</span>}
                  </div>
                </div>
              );
            })}
            {analysis.featureStats.length === 0 && <div className="faint">Aucune feature détectée dans ce projet.</div>}
          </div>

          <div className="map-grid2">
            <div className="map-box">
              <div className="map-section" style={{ marginTop: 0 }}>Goulots d'étranglement (tickets bloquants)</div>
              {analysis.topBlockers.length === 0 ? (
                <div className="faint">Aucun blocage actif.</div>
              ) : (
                analysis.topBlockers.map((b) => (
                  <div key={b.ticket.id} className="map-row" onClick={() => { onOpenTicket(b.ticket); onClose(); }}>
                    <span className="map-fid">{b.ticket.id}</span>
                    <span className="map-row-title">{b.ticket.title}</span>
                    <span className="tree-link-badge lt-blocks">⛔ {b.count}</span>
                  </div>
                ))
              )}
            </div>
            <div className="map-box">
              <div className="map-section" style={{ marginTop: 0 }}>Liens inter-features</div>
              {analysis.crossFeatureLinks.length === 0 ? (
                <div className="faint">Aucun lien entre features distinctes.</div>
              ) : (
                analysis.crossFeatureLinks.slice(0, 12).map((l, i) => (
                  <div key={i} className="map-row">
                    <span className="map-fid">{l.from}</span>
                    <span className={`tree-link-badge lt-${l.type}`}>{LINK_LABELS[l.type]}</span>
                    <span className="map-fid">{l.to}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      <div className="actions">
        <button type="button" onClick={() => setView((v) => (v === "2d" ? "list" : "2d"))}>
          {view === "2d" ? "☰ Vue détaillée / tableaux" : "🗺 Vue carte 2D"}
        </button>
        <button type="button" onClick={downloadHtml}>
          ⬇ Exporter HTML
        </button>
        <span className="spacer" />
        <button className="primary" onClick={onClose}>
          Fermer
        </button>
      </div>
    </Modal>
  );
}
