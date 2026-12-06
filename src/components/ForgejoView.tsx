import { useCallback, useEffect, useState } from "react";
import {
  api,
  type ForgejoCommitRow,
  type ForgejoOverview,
  type ForgejoPrDetail,
  type ForgejoRepoRow,
} from "../lib/api";
import type { Project, Settings } from "../lib/types";
import { useStore } from "../lib/store";
import { askAi, projectCwd, saveProject } from "../lib/vault";

interface Props {
  project: Project | null;
  settings: Settings;
  onOpenSettings: () => void;
}

type FjTab = "repos" | "prs" | "branches" | "commits" | "agents";
type AgentBackend = "cli" | "local";

function parseAiOutput(raw: string): string {
  const t = raw.trim();
  try {
    const parsed = JSON.parse(t) as { result?: string; text?: string };
    return parsed.result ?? parsed.text ?? t;
  } catch {
    return t;
  }
}

export function ForgejoView({ project, settings, onOpenSettings }: Props) {
  const { reloadProjects } = useStore();
  const cwd = project ? projectCwd(project) : "";
  const fjUrl = (project?.forgejoUrl || settings.forgejoUrl || "http://localhost:3000").trim();
  const fjToken = (project?.forgejoToken || settings.forgejoToken || "").trim();
  const localUrl = settings.localAiUrl || "http://localhost:11434/v1/chat/completions";
  const localModel = settings.localAiModel || "qwen2.5-coder:7b";

  const [tab, setTab] = useState<FjTab>("repos");
  const [backend, setBackend] = useState<AgentBackend>("local");
  const [overview, setOverview] = useState<ForgejoOverview | null>(null);
  const [repos, setRepos] = useState<ForgejoRepoRow[]>([]);
  const [activeRepo, setActiveRepo] = useState<string | null>(null);
  const [linkedRemoteRepo, setLinkedRemoteRepo] = useState<string | null>(null);
  const [notLinked, setNotLinked] = useState(false);
  const [newRepoName, setNewRepoName] = useState(project?.slug ?? "");
  const [newRepoDesc, setNewRepoDesc] = useState("");
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [newRepoPush, setNewRepoPush] = useState(false);
  const [confirmDelRepo, setConfirmDelRepo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [selPr, setSelPr] = useState<number | null>(null);
  const [prDetail, setPrDetail] = useState<ForgejoPrDetail | null>(null);
  const [aiOutput, setAiOutput] = useState<string>("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState<string | null>(null);

  const [ciCmd, setCiCmd] = useState("npm run build");
  const [ciLog, setCiLog] = useState<{ ok: boolean; code: number; output: string } | null>(null);
  const [newBranchName, setNewBranchName] = useState("");
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const autoSync = Boolean(project?.forgejoAutoSync);

  const assignedRepoNames = Array.from(
    new Set([...(project?.forgejoRepos ?? []), ...(linkedRemoteRepo ? [linkedRemoteRepo] : [])]),
  );

  const loadOverview = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotLinked(false);
    try {
      const repoList = await api.forgejoListRepos(fjUrl, fjToken);
      setRepos(repoList);

      let localLinked: string | null = linkedRemoteRepo;
      if (cwd && !activeRepo) {
        try {
          const localOv = await api.forgejoOverview(cwd, fjUrl, fjToken);
          localLinked = `${localOv.owner}/${localOv.repoName}`;
          setLinkedRemoteRepo(localLinked);
          setOverview(localOv);
          setTab((prev) => (prev === "repos" && localOv.prs.length > 0 ? "prs" : prev));
          return;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (!msg.includes("NO_FORGEJO_REMOTE")) {
            setOverview(null);
            setError(msg);
            return;
          }
          localLinked = null;
          setLinkedRemoteRepo(null);
        }
      }

      const target = activeRepo || project?.forgejoRepos?.[0] || null;
      if (!target) {
        setOverview(null);
        setNotLinked(true);
        if (!cwd) return;
        setTab("repos");
        return;
      }

      const ov = await api.forgejoOverview(cwd, fjUrl, fjToken, target);
      setOverview(ov);
      setTab((prev) => (prev === "repos" && ov.prs.length > 0 ? "prs" : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setOverview(null);
    } finally {
      setBusy(false);
    }
  }, [cwd, fjUrl, fjToken, activeRepo, linkedRemoteRepo, project?.forgejoRepos]);

  useEffect(() => {
    setNewRepoName(project?.slug ?? "");
    setActiveRepo(null);
    setLinkedRemoteRepo(null);
    setNewRepoPush(Boolean(cwd) && (project?.forgejoRepos?.length ?? 0) === 0);
  }, [project?.slug, cwd, project?.forgejoRepos?.length]);

  useEffect(() => {
    setSelPr(null);
    setPrDetail(null);
    setAiOutput("");
    void loadOverview();
  }, [loadOverview]);

  const toggleAutoSync = async () => {
    if (!project) return;
    const next = !autoSync;
    await saveProject({ ...project, forgejoAutoSync: next });
    await reloadProjects();
    setAiStatus(next ? "Auto-Sync Forgejo activé (synchro immédiate + au retour sur la fenêtre)." : "Auto-Sync Forgejo désactivé.");
  };

  // Synchronisation automatique locale -> Forgejo (au chargement, à l'activation et au retour sur la fenêtre, sans polling)
  useEffect(() => {
    if (!autoSync || !cwd || !overview || !linkedRemoteRepo) return;
    if (`${overview.owner}/${overview.repoName}` !== linkedRemoteRepo) return;
    let cancelled = false;

    const syncAllBranches = async () => {
      try {
        const check = await api.runLocalShell(
          cwd,
          `git for-each-ref --format='%(refname:short) %(objectname)' refs/heads | while read b sha; do rsha=$(git rev-parse --verify "refs/remotes/forgejo/$b" 2>/dev/null || echo ""); if [ "$sha" != "$rsha" ]; then echo "$b"; fi; done`,
        );
        const dirtyBranches = check.stdout.trim().split("\n").filter(Boolean);
        if (dirtyBranches.length > 0 && !cancelled) {
          const pushRes = await api.runLocalShell(cwd, `git push forgejo --all`);
          if (pushRes.ok && !cancelled) {
            const now = new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
            setLastSyncAt(now);
            setAiStatus(`Auto-Sync : ${dirtyBranches.join(", ")} synchronisée(s) vers Forgejo (${now}).`);
            void loadOverview();
          }
        }
      } catch {
        /* silencieux */
      }
    };

    void syncAllBranches();
    const onFocus = () => void syncAllBranches();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [autoSync, cwd, overview, linkedRemoteRepo, loadOverview]);

  const handleCreateBranch = async () => {
    const name = newBranchName.trim().replace(/\s+/g, "-");
    if (!name || !cwd) return;
    setBusy(true);
    setAiStatus(`Création de la branche « ${name} » en local + sur Forgejo…`);
    try {
      const res = await api.runLocalShell(cwd, `git checkout -b "${name}" && git push -u forgejo "${name}"`);
      if (!res.ok) {
        throw new Error(res.stderr || res.stdout || "Échec création branche");
      }
      setNewBranchName("");
      setAiStatus(`Branche « ${name} » créée en local et poussée sur Forgejo.`);
      await loadOverview();
    } catch (e) {
      setAiStatus(`Erreur branche : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const openPr = async (num: number) => {
    setSelPr(num);
    setPrDetail(null);
    try {
      const d = await api.forgejoPrDetail(cwd, fjUrl, fjToken, num, activeRepo ?? undefined);
      setPrDetail(d);
    } catch (e) {
      setAiStatus(`Erreur lecture PR #${num} : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const askAgent = async (label: string, prompt: string): Promise<string | null> => {
    setAiBusy(true);
    setAiStatus(`${label} (${backend === "local" ? `Local · ${localModel}` : settings.engine.toUpperCase()})…`);
    try {
      const res =
        backend === "local"
          ? await api.localAiAsk(localUrl, localModel, prompt, cwd, true)
          : parseAiOutput(await askAi(cwd, prompt, settings));
      setAiOutput(res);
      setAiStatus(`${label} terminé.`);
      return res;
    } catch (e) {
      setAiStatus(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      setAiBusy(false);
    }
  };

  const auditPr = async (kind: "review" | "security" | "tests") => {
    if (!prDetail) return;
    const role =
      kind === "review"
        ? "Revue de code senior : bugs, cas limites, architecture, verdict (APPROVE / REQUEST_CHANGES)."
        : kind === "security"
          ? "Audit sécurité : injections, secrets, permissions, validation des entrées."
          : "Audit QA & tests : scénarios manquants, cas limites, tests à ajouter.";
    const diffSlice = prDetail.diff.slice(0, 14_000);
    const prompt = [
      `Tu audites la Pull Request Forgejo #${prDetail.number} : "${prDetail.title}" (${prDetail.headRef} -> ${prDetail.baseRef}).`,
      `Mission : ${role}`,
      "Réponds en français structuré (Markdown concis).",
      "Diff :",
      "```diff",
      diffSlice || "(diff vide)",
      "```",
    ].join("\n");
    await askAgent(`Audit ${kind} PR #${prDetail.number}`, prompt);
  };

  const postPrComment = async () => {
    if (!prDetail || !aiOutput.trim()) return;
    try {
      await api.forgejoPrComment(cwd, fjUrl, fjToken, prDetail.number, aiOutput, activeRepo ?? undefined);
      setAiStatus(`Rapport publié en commentaire sur PR #${prDetail.number}.`);
      await openPr(prDetail.number);
    } catch (e) {
      setAiStatus(`Erreur publication commentaire : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const auditBranches = async () => {
    if (!overview) return;
    const shell = await api.runLocalShell(cwd, "git branch -vv --sort=-committerdate").catch(() => null);
    const list = overview.branches
      .map((b) => `- ${b.name} (${b.group}${b.isDefault ? ", défaut" : ""}${b.openPr ? `, PR #${b.openPr}` : ""}) · ${b.lastAuthor} · ${b.lastCommitAt}`)
      .join("\n");
    const prompt = [
      `Tu audites les branches du dépôt Forgejo ${overview.owner}/${overview.repoName} (branche par défaut : ${overview.defaultBranch}).`,
      "Branches Forgejo :",
      list,
      shell?.stdout ? `\nDétail git branch -vv :\n${shell.stdout.slice(0, 4000)}` : "",
      "\nDonne un plan d'action clair en français : branches à merger, branches à rebaser, branches obsolètes à supprimer.",
    ].join("\n");
    await askAgent("Audit des branches", prompt);
  };

  const auditCommit = async (c: ForgejoCommitRow) => {
    const shell = await api.runLocalShell(cwd, `git show ${c.sha} --stat -p`).catch(() => null);
    const patch = (shell?.stdout ?? "").slice(0, 14_000);
    const prompt = [
      `Tu audites le commit ${c.shortSha} ("${c.message}" par ${c.author}).`,
      "Vérifie : 1) bugs ou régressions potentiels, 2) secrets/données sensibles, 3) qualité & maintenabilité.",
      "```diff",
      patch || "(diff indisponible en local)",
      "```",
    ].join("\n");
    await askAgent(`Audit commit ${c.shortSha}`, prompt);
  };

  const runCiAgent = async () => {
    if (!cwd || !ciCmd.trim()) return;
    setAiBusy(true);
    setAiStatus(`Exécution CI : ${ciCmd}…`);
    try {
      const res = await api.runLocalShell(cwd, ciCmd);
      const combined = [res.stdout, res.stderr].filter(Boolean).join("\n").trim();
      setCiLog({ ok: res.ok, code: res.code, output: combined });
      if (res.ok) {
        setAiStatus(`CI réussie (code 0).`);
        setAiBusy(false);
        return;
      }
      const prompt = [
        `La commande CI "${ciCmd}" a échoué (code ${res.code}) sur le projet ${project?.name ?? cwd}.`,
        "Analyse l'erreur, identifie la cause racine et propose le correctif exact :",
        "```",
        combined.slice(-10_000),
        "```",
      ].join("\n");
      await askAgent("Diagnostic CI/CD", prompt);
    } catch (e) {
      setAiStatus(`Erreur CI : ${e instanceof Error ? e.message : String(e)}`);
      setAiBusy(false);
    }
  };

  const runDocSyncAgent = async () => {
    if (!cwd) return;
    const diffRes = await api.runLocalShell(cwd, "git diff HEAD~1 --stat && git status -s").catch(() => null);
    const prompt = [
      `Tu es l'agent Doc Sync du projet ${project?.name ?? cwd}.`,
      "À partir des changements récents ci-dessous, rédige les mises à jour nécessaires pour README.md et docs/ (sections impactées, nouvelles commandes ou comportements).",
      "```",
      (diffRes?.stdout ?? "(aucun diff)").slice(0, 8000),
      "```",
    ].join("\n");
    await askAgent("Agent Doc Sync", prompt);
  };

  const runObsidianBrainAgent = async () => {
    if (!cwd || !project) return;
    const logRes = await api.runLocalShell(cwd, "git log -n 8 --oneline").catch(() => null);
    const prompt = [
      `Tu es l'agent Cerveau Obsidian du projet ${project.name} (${project.prefix}).`,
      "Produis une note Markdown synthétique et actionnable pour Obsidian (architecture actuelle, décisions récentes, points de vigilance, liens utiles).",
      "Commits récents :",
      logRes?.stdout ?? "",
      overview ? `PRs ouvertes : ${overview.prs.length}, Branches : ${overview.branches.length}` : "",
    ].join("\n");

    const md = await askAgent("Agent Cerveau Obsidian", prompt);
    if (md) {
      const notePath = `brain/projects/${project.slug}-cerveau.md`;
      const content = `---\nproject: ${project.slug}\nupdated: ${new Date().toISOString()}\n---\n\n# Cerveau · ${project.name}\n\n${md}\n`;
      await api.writeText(notePath, content);
      setAiStatus(`Cerveau Obsidian mis à jour : ${notePath}`);
    }
  };

  const setProjectRepos = async (nextRepos: string[]) => {
    if (!project) return;
    const unique = Array.from(new Set(nextRepos.filter(Boolean)));
    await saveProject({ ...project, forgejoRepos: unique });
    await reloadProjects();
  };

  const assignRepo = async (fullName: string) => {
    const cur = project?.forgejoRepos ?? [];
    if (!cur.includes(fullName)) {
      await setProjectRepos([...cur, fullName]);
      setAiStatus(`Dépôt ${fullName} attribué au projet ${project?.name}.`);
    }
  };

  const unassignRepo = async (fullName: string) => {
    const cur = project?.forgejoRepos ?? [];
    await setProjectRepos(cur.filter((x) => x !== fullName));
    setAiStatus(`Dépôt ${fullName} retiré du projet ${project?.name}.`);
  };

  const trimmedNewName = newRepoName.trim() || project?.slug || "nouveau-repo";
  const repoAlreadyExists = repos.some(
    (r) => r.name.toLowerCase() === trimmedNewName.toLowerCase(),
  );

  const handleCreateRepo = async () => {
    if (repoAlreadyExists) {
      setAiStatus(`⚠ Le dépôt « ${trimmedNewName} » existe déjà sur Forgejo.`);
      return;
    }
    const name = trimmedNewName;
    setBusy(true);
    setAiStatus(`Création du dépôt « ${name} » sur Forgejo…`);
    try {
      const created = await api.forgejoCreateRepo({
        url: fjUrl,
        token: fjToken,
        name,
        description: newRepoDesc,
        private: newRepoPrivate,
        localRepoDir: cwd || undefined,
        linkAndPush: Boolean(cwd && newRepoPush),
      });
      setNewRepoDesc("");
      await assignRepo(created.fullName);
      if (cwd && newRepoPush) {
        setLinkedRemoteRepo(created.fullName);
      }
      setActiveRepo(created.fullName);
      setAiStatus(`Dépôt ${created.fullName} créé, attribué au projet${cwd && newRepoPush ? " et poussé" : ""}.`);
      await loadOverview();
      setTab(cwd && newRepoPush ? "prs" : "repos");
    } catch (e) {
      setAiStatus(`Erreur création dépôt : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleLinkRepo = async (r: ForgejoRepoRow, push: boolean) => {
    if (!cwd) return;
    setBusy(true);
    try {
      const msg = await api.forgejoLinkRepo(cwd, r.cloneUrl, push);
      setLinkedRemoteRepo(r.fullName);
      setActiveRepo(r.fullName);
      await assignRepo(r.fullName);
      setAiStatus(msg);
      await loadOverview();
    } catch (e) {
      setAiStatus(`Erreur liaison : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRepo = async (r: ForgejoRepoRow) => {
    if (confirmDelRepo !== r.fullName) {
      setConfirmDelRepo(r.fullName);
      return;
    }
    setBusy(true);
    setConfirmDelRepo(null);
    try {
      await api.forgejoDeleteRepo(fjUrl, fjToken, r.owner, r.name);
      setAiStatus(`Dépôt ${r.fullName} supprimé de Forgejo.`);
      await loadOverview();
    } catch (e) {
      setAiStatus(`Erreur suppression : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fj-root">
      <header className="fj-header">
        <div className="fj-brand">
          <b>FORGEJO</b>
          <span className="fj-url">{fjUrl}</span>
          {assignedRepoNames.length > 1 ? (
            <select
              className="cm-select"
              value={overview ? `${overview.owner}/${overview.repoName}` : activeRepo ?? assignedRepoNames[0]}
              onChange={(e) => {
                setSelPr(null);
                setPrDetail(null);
                setActiveRepo(e.target.value);
              }}
              title="Changer le dépôt Forgejo inspecté pour ce projet"
            >
              {assignedRepoNames.map((name) => (
                <option key={name} value={name}>
                  {name}{linkedRemoteRepo === name ? " (remote local)" : ""}
                </option>
              ))}
            </select>
          ) : overview ? (
            <code className="fj-repo-pill ok">{overview.owner}/{overview.repoName}</code>
          ) : (
            <code className="fj-repo-pill">Non lié</code>
          )}
        </div>

        <nav className="fj-tabs">
          <button className={`cm-tab ${tab === "repos" ? "on" : ""}`} onClick={() => setTab("repos")}>
            Dépôts ({repos.length})
          </button>
          <button className={`cm-tab ${tab === "prs" ? "on" : ""}`} onClick={() => setTab("prs")} disabled={!overview}>
            PRs {overview ? `(${overview.prs.length})` : ""}
          </button>
          <button className={`cm-tab ${tab === "branches" ? "on" : ""}`} onClick={() => setTab("branches")} disabled={!overview}>
            Branches {overview ? `(${overview.branches.length})` : ""}
          </button>
          <button className={`cm-tab ${tab === "commits" ? "on" : ""}`} onClick={() => setTab("commits")} disabled={!overview}>
            Commits {overview ? `(${overview.commits.length})` : ""}
          </button>
          <button className={`cm-tab ${tab === "agents" ? "on" : ""}`} onClick={() => setTab("agents")}>
            ⚡ Agents IA & CI
          </button>
        </nav>

        <div className="fj-controls">
          <button
            className={`hud-btn ${autoSync ? "primary" : ""}`}
            onClick={toggleAutoSync}
            disabled={!project}
            title="Synchroniser automatiquement les branches et commits vers Forgejo dès qu'il y a du changement"
          >
            {autoSync ? `⟳ Auto-Sync ON${lastSyncAt ? ` · ${lastSyncAt}` : ""}` : "⟳ Auto-Sync OFF"}
          </button>
          <select
            className="cm-select"
            value={backend}
            onChange={(e) => setBackend(e.target.value as AgentBackend)}
            title="Moteur utilisé pour les audits et agents Forgejo"
          >
            <option value="local">🤖 Local ({localModel})</option>
            <option value="cli">✦ {settings.engine === "agy" ? "Antigravity" : settings.engine === "local" ? "Local" : "Claude Code"}</option>
          </select>
          <button className="hud-btn" onClick={loadOverview} disabled={busy} title="Rafraîchir">
            {busy ? "…" : "↻"}
          </button>
          <button className="hud-btn" onClick={onOpenSettings} title="Configurer URL/Token Forgejo et LLM Local">
            ⚙ Config
          </button>
        </div>
      </header>

      {!fjToken && (
        <div className="fj-banner warn">
          <span>
            <b>Token Forgejo manquant :</b> colle ton jeton d'accès dans <b>⚙ Config</b> puis clique <b>Enregistrer</b>.
          </span>
          <button className="hud-btn primary" onClick={onOpenSettings}>
            ⚙ Coller le token
          </button>
        </div>
      )}

      {fjToken && notLinked && !error && (
        <div className="fj-banner info">
          <span>
            Ce dossier local n'est pas encore lié à un dépôt sur <b>{fjUrl}</b> (tes dépôts GitHub restent séparés).
          </span>
          {cwd && !repoAlreadyExists && (
            <button className="hud-btn primary" disabled={busy} onClick={handleCreateRepo}>
              + Créer « {trimmedNewName} » & pousser
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="fj-banner warn">
          <span>
            <b>Erreur Forgejo :</b> {error}
          </span>
          <button className="hud-btn" onClick={onOpenSettings}>
            ⚙ Config
          </button>
        </div>
      )}

      {aiStatus && <div className="cm-status">{aiStatus}</div>}

      <div className="fj-split">
        <div className="fj-main">
          {tab === "repos" && (
            <div className="fj-section">
              <div className="fj-card">
                <div className="fj-card-title">+ Créer un dépôt sur Forgejo</div>
                <div className="fj-form-grid">
                  <label className="fj-field">
                    <span>Nom du dépôt</span>
                    <input
                      className="fj-input"
                      value={newRepoName}
                      onChange={(e) => setNewRepoName(e.target.value)}
                      placeholder="ex: pulsesdeck"
                    />
                  </label>
                  <label className="fj-field">
                    <span>Description (facultatif)</span>
                    <input
                      className="fj-input"
                      value={newRepoDesc}
                      onChange={(e) => setNewRepoDesc(e.target.value)}
                      placeholder="Description courte du dépôt"
                    />
                  </label>
                </div>
                <div className="fj-form-foot">
                  <div className="fj-checks">
                    <label className="fj-check">
                      <input type="checkbox" checked={newRepoPrivate} onChange={(e) => setNewRepoPrivate(e.target.checked)} />
                      <span>Dépôt privé</span>
                    </label>
                    {cwd && (
                      <label className="fj-check">
                        <input type="checkbox" checked={newRepoPush} onChange={(e) => setNewRepoPush(e.target.checked)} />
                        <span>Lier & pousser ce projet</span>
                      </label>
                    )}
                  </div>
                  <div className="fj-btn-row">
                    {repoAlreadyExists && (
                      <span className="fj-dup-warn">⚠ « {trimmedNewName} » existe déjà</span>
                    )}
                    <button
                      className="hud-btn primary"
                      disabled={busy || !fjToken || repoAlreadyExists}
                      onClick={handleCreateRepo}
                      title={repoAlreadyExists ? "Ce nom de dépôt existe déjà sur Forgejo" : "Créer le dépôt sur Forgejo"}
                    >
                      + Créer sur Forgejo
                    </button>
                  </div>
                </div>
              </div>

              {(() => {
                const currentOverviewFull = overview ? `${overview.owner}/${overview.repoName}` : null;
                const assignedSet = new Set([...(project?.forgejoRepos ?? []), ...(linkedRemoteRepo ? [linkedRemoteRepo] : [])]);
                const assignedRepos = repos.filter((r) => assignedSet.has(r.fullName));
                const otherRepos = repos.filter((r) => !assignedSet.has(r.fullName));

                const renderRepoCard = (r: ForgejoRepoRow, isAssigned: boolean) => {
                  const isLinked = linkedRemoteRepo === r.fullName;
                  const isInspecting = currentOverviewFull === r.fullName;
                  return (
                    <div key={r.id} className={`fj-item ${isInspecting ? "linked" : ""}`}>
                      <div className="fj-item-info">
                        <div className="fj-item-top">
                          <b>{r.fullName}</b>
                          {r.private && <em className="fj-tag">privé</em>}
                          {isLinked && <em className="fj-tag ok">remote lié</em>}
                          {isInspecting && !isLinked && <em className="fj-tag ok">inspecté</em>}
                          <em className="fj-tag">{r.openPrsCount} PR</em>
                        </div>
                        <span className="fj-item-sub">{r.description || r.cloneUrl}</span>
                      </div>
                      <div className="fj-item-actions">
                        {isAssigned ? (
                          <>
                            <button
                              className={`hud-btn ${isInspecting ? "" : "primary"}`}
                              disabled={busy || isInspecting}
                              onClick={() => {
                                setSelPr(null);
                                setPrDetail(null);
                                setActiveRepo(r.fullName);
                              }}
                              title="Afficher les PRs, branches et commits de ce dépôt"
                            >
                              {isInspecting ? "Actif ✓" : "Inspecter"}
                            </button>
                            {cwd && (
                              <button
                                className={`hud-btn ${isLinked ? "primary" : ""}`}
                                disabled={busy}
                                onClick={() => handleLinkRepo(r, true)}
                                title={
                                  isLinked
                                    ? "Envoyer la branche locale actuelle (git push) vers ce dépôt Forgejo"
                                    : "Pointer le remote 'forgejo' de ce dossier local vers ce dépôt et pousser"
                                }
                              >
                                {isLinked ? "Sync → Forgejo" : "Lier ce dossier"}
                              </button>
                            )}
                            {!isLinked && (
                              <button className="hud-btn" disabled={busy} onClick={() => unassignRepo(r.fullName)}>
                                Retirer
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            <button className="hud-btn" disabled={busy} onClick={() => assignRepo(r.fullName)}>
                              + Attribuer
                            </button>
                            {cwd && (
                              <button
                                className="hud-btn primary"
                                disabled={busy}
                                onClick={() => handleLinkRepo(r, true)}
                                title="Envoyer les commits locaux vers ce dépôt Forgejo"
                              >
                                Lier & Sync
                              </button>
                            )}
                          </>
                        )}
                        <button className="hud-btn danger" disabled={busy} onClick={() => handleDeleteRepo(r)}>
                          {confirmDelRepo === r.fullName ? "Confirmer ?" : "Supprimer"}
                        </button>
                      </div>
                    </div>
                  );
                };

                return (
                  <>
                    <div className="fj-section-head">
                      <span>Dépôts de « {project?.name ?? "ce projet"} » ({assignedRepos.length})</span>
                      {otherRepos.length > 0 && (
                        <select
                          className="cm-select fj-attach-select"
                          value=""
                          onChange={(e) => {
                            if (e.target.value) void assignRepo(e.target.value);
                          }}
                          title="Rattacher un dépôt Forgejo existant à ce projet"
                        >
                          <option value="">+ Rattacher un dépôt…</option>
                          {otherRepos.map((r) => (
                            <option key={r.id} value={r.fullName}>
                              {r.fullName}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div className="fj-list">
                      {assignedRepos.map((r) => renderRepoCard(r, true))}
                      {assignedRepos.length === 0 && (
                        <div className="tv-none">
                          Aucun dépôt attribué à « {project?.name ?? "ce projet"} ». Crée-en un ci-dessus ou rattache un dépôt existant.
                        </div>
                      )}
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {tab === "prs" && (
            <div className="fj-list-detail">
              <div className="fj-list">
                {(overview?.prs ?? []).map((pr) => (
                  <button
                    key={pr.number}
                    className={`fj-pr-btn ${selPr === pr.number ? "on" : ""}`}
                    onClick={() => openPr(pr.number)}
                  >
                    <b>#{pr.number} · {pr.title}</b>
                    <span>{pr.headRef} → {pr.baseRef} · CI: {pr.ci}</span>
                  </button>
                ))}
                {overview && overview.prs.length === 0 && (
                  <div className="tv-none">Aucune Pull Request ouverte sur Forgejo.</div>
                )}
              </div>

              {prDetail ? (
                <div className="fj-detail">
                  <div className="fj-detail-head">
                    <div>
                      <b>#{prDetail.number} · {prDetail.title}</b>
                      <span>{prDetail.headRef} → {prDetail.baseRef} · {prDetail.author} · CI: {prDetail.ci}</span>
                    </div>
                    <div className="fj-btn-row">
                      <button className="hud-btn primary" onClick={() => api.forgejoPrAction(cwd, fjUrl, fjToken, prDetail.number, "merge", false, activeRepo ?? undefined).then(loadOverview)}>
                        Merge
                      </button>
                      <button className="hud-btn" onClick={() => api.forgejoPrAction(cwd, fjUrl, fjToken, prDetail.number, "squash", false, activeRepo ?? undefined).then(loadOverview)}>
                        Squash
                      </button>
                      <button className="hud-btn" onClick={() => api.forgejoPrAction(cwd, fjUrl, fjToken, prDetail.number, "close", false, activeRepo ?? undefined).then(loadOverview)}>
                        Fermer
                      </button>
                    </div>
                  </div>

                  <div className="fj-btn-row">
                    <button className="hud-btn" disabled={aiBusy} onClick={() => auditPr("review")}>🔍 Audit Review</button>
                    <button className="hud-btn" disabled={aiBusy} onClick={() => auditPr("security")}>🛡 Audit Sécurité</button>
                    <button className="hud-btn" disabled={aiBusy} onClick={() => auditPr("tests")}>🧪 Audit Tests</button>
                    {aiOutput && (
                      <button className="hud-btn primary" onClick={postPrComment}>
                        💬 Poster sur Forgejo
                      </button>
                    )}
                  </div>

                  {prDetail.body && <pre className="tv-body">{prDetail.body}</pre>}
                  {prDetail.diff && <pre className="fj-diff">{prDetail.diff.slice(0, 8000)}</pre>}
                </div>
              ) : (
                <div className="tv-none">Sélectionne une PR à gauche pour voir le diff et lancer un audit IA.</div>
              )}
            </div>
          )}

          {tab === "branches" && (
            <div className="fj-section">
              <div className="fj-section-head">
                <span>{overview?.branches.length ?? 0} branche(s) sur Forgejo</span>
                <div className="fj-btn-row">
                  <input
                    className="fj-input"
                    style={{ width: 190 }}
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="Nouvelle branche…"
                    onKeyDown={(e) => e.key === "Enter" && handleCreateBranch()}
                  />
                  <button className="hud-btn" disabled={busy || !newBranchName.trim() || !overview} onClick={handleCreateBranch}>
                    + Créer & Sync
                  </button>
                  <button className="hud-btn primary" disabled={aiBusy || !overview} onClick={auditBranches}>
                    ✨ Auditer
                  </button>
                </div>
              </div>
              <div className="fj-list">
                {(overview?.branches ?? []).map((b) => (
                  <div key={b.name} className="fj-item">
                    <div className="fj-item-info">
                      <div className="fj-item-top">
                        <b>{b.name}</b>
                        {b.isDefault && <em className="fj-tag ok">défaut</em>}
                        {b.isCurrent && <em className="fj-tag">courante</em>}
                        {b.openPr && <em className="fj-tag">PR #{b.openPr}</em>}
                      </div>
                      <span className="fj-item-sub">{b.lastAuthor} · {b.lastCommitAt}</span>
                    </div>
                    <div className="fj-item-actions">
                      {!b.isDefault && !b.isCurrent && !b.openPr && (
                        <button
                          className="hud-btn danger"
                          onClick={() => api.forgejoDeleteBranch(cwd, fjUrl, fjToken, b.name, activeRepo ?? undefined).then(loadOverview)}
                        >
                          Supprimer
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "commits" && (
            <div className="fj-list">
              {(overview?.commits ?? []).map((c) => (
                <div key={c.sha} className="fj-item">
                  <div className="fj-item-info">
                    <div className="fj-item-top">
                      <code>{c.shortSha}</code>
                      <b>{c.message}</b>
                    </div>
                    <span className="fj-item-sub">{c.author} · {c.date}</span>
                  </div>
                  <div className="fj-item-actions">
                    <button className="hud-btn" disabled={aiBusy} onClick={() => auditCommit(c)}>
                      🔍 Auditer
                    </button>
                  </div>
                </div>
              ))}
              {overview && overview.commits.length === 0 && (
                <div className="tv-none">Aucun commit sur ce dépôt Forgejo.</div>
              )}
            </div>
          )}

          {tab === "agents" && (
            <div className="fj-section">
              <div className="fj-card">
                <div className="fj-card-title">🤖 Agent CI/CD (Local ou Claude)</div>
                <p className="fj-card-desc">Exécute la commande de build/test en local et diagnostique automatiquement les échecs.</p>
                <div className="fj-inline-form">
                  <input
                    className="fj-input"
                    value={ciCmd}
                    onChange={(e) => setCiCmd(e.target.value)}
                    placeholder="npm run build && npm test"
                  />
                  <button className="hud-btn primary" disabled={aiBusy || !cwd} onClick={runCiAgent}>
                    ▶ Lancer CI + Diagnostic
                  </button>
                </div>
                {ciLog && (
                  <pre className={`fj-ci-log ${ciLog.ok ? "ok" : "ko"}`}>
                    {ciLog.ok ? "✓ SUCCÈS" : `✗ ÉCHEC (code ${ciLog.code})`}\n{ciLog.output.slice(-2500)}
                  </pre>
                )}
              </div>

              <div className="fj-card">
                <div className="fj-card-title">📚 Agent Doc Sync</div>
                <p className="fj-card-desc">Analyse le diff récent du dépôt et génère les mises à jour pour README.md et docs/.</p>
                <div>
                  <button className="hud-btn primary" disabled={aiBusy || !cwd} onClick={runDocSyncAgent}>
                    ✨ Synchroniser la documentation
                  </button>
                </div>
              </div>

              <div className="fj-card">
                <div className="fj-card-title">🧠 Agent Cerveau Obsidian</div>
                <p className="fj-card-desc">Met à jour automatiquement la fiche cerveau du projet dans ~/PulseDeck/brain/projects/.</p>
                <div>
                  <button className="hud-btn primary" disabled={aiBusy || !cwd} onClick={runObsidianBrainAgent}>
                    🧠 Mettre à jour le Cerveau Obsidian
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="fj-side">
          <div className="tv-h">
            <span>Sortie Agent IA</span>
            {aiOutput && (
              <div className="fj-btn-row">
                <button
                  className="hud-btn"
                  onClick={() => {
                    navigator.clipboard?.writeText(aiOutput);
                    setAiStatus("Sortie copiée dans le presse-papiers.");
                  }}
                >
                  📋 Copier
                </button>
                <button className="hud-btn" onClick={() => setAiOutput("")}>
                  Effacer
                </button>
              </div>
            )}
          </div>
          {aiOutput ? (
            <pre className="fj-ai-out">{aiOutput}</pre>
          ) : (
            <div className="tv-none">
              Sélectionne un dépôt, une PR, une branche, un commit ou lance un agent CI/CD, Doc Sync ou Cerveau Obsidian.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
