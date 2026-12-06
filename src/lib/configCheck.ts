import { api, type CliCheck } from "./api";
import { parseCsv } from "./csv";
import { DEFAULT_NOTEBOOK } from "./notebook";
import type { AiEngine, Project, Settings } from "./types";
import { csvPathFor } from "./vault";

export interface CliStatus {
  checked: boolean;
  claude: CliCheck | null;
  agy: CliCheck | null;
}

export interface CliWarning {
  /** Clé stable pour mémoriser un éventuel masquage tant que l'état ne change pas. */
  key: string;
  /** "neither" si aucun CLI n'est trouvé, "active" si seul le moteur actif manque. */
  kind: "neither" | "active";
  title: string;
  detail: string;
  /** Moteur de repli disponible si l'autre CLI est installé. */
  fallbackEngine?: AiEngine;
}

/** Vérifie la disponibilité des deux CLI (Claude Code et Antigravity) en parallèle. */
export async function checkAllClis(claudePath: string, agyPath: string): Promise<CliStatus> {
  const safe = (bin: string): CliCheck => ({ bin, found: false, resolvedPath: null });
  const [claude, agy] = await Promise.all([
    api.checkCli(claudePath, "claude").catch(() => safe(claudePath.trim() || "claude")),
    api.checkCli(agyPath, "agy").catch(() => safe(agyPath.trim() || "agy")),
  ]);
  return { checked: true, claude, agy };
}

/**
 * Construit un avertissement si le CLI du moteur actif (ou les deux CLI) est introuvable.
 * Retourne null tant que le contrôle initial n'a pas fini ou si le moteur actif est opérationnel.
 */
export function cliWarningFor(status: CliStatus, settings: Pick<Settings, "engine">): CliWarning | null {
  if (!status.checked || settings.engine === "local") return null;
  const claudeOk = !!status.claude?.found;
  const agyOk = !!status.agy?.found;
  const activeOk = settings.engine === "agy" ? agyOk : claudeOk;
  if (activeOk) return null;

  const key = `${settings.engine}:${claudeOk ? 1 : 0}:${agyOk ? 1 : 0}`;
  if (!claudeOk && !agyOk) {
    return {
      key,
      kind: "neither",
      title: "Aucun CLI IA détecté (Claude Code ou Antigravity)",
      detail:
        "Ni « claude » ni « agy » n'est installé ou accessible dans le PATH. PulseDeck ne fonctionnera pas au mieux : les sessions, la planification et les actions IA seront indisponibles.",
    };
  }

  const missingLabel = settings.engine === "agy" ? "Antigravity" : "Claude Code";
  const missingBin = settings.engine === "agy" ? (status.agy?.bin ?? "agy") : (status.claude?.bin ?? "claude");
  const fallbackEngine: AiEngine = settings.engine === "agy" ? "claude" : "agy";
  const fallbackLabel = fallbackEngine === "agy" ? "Antigravity (agy)" : "Claude Code (claude)";

  return {
    key,
    kind: "active",
    title: `CLI ${missingLabel} (« ${missingBin} ») introuvable`,
    detail: `Le moteur actif ne fonctionnera pas au mieux sans son CLI installé. ${fallbackLabel} est en revanche disponible.`,
    fallbackEngine,
  };
}

export type CheckStatus = "ok" | "warn" | "ko";

export interface ConfigCheckItem {
  key: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

const isAbs = (p: string) => p.startsWith("/") || p.startsWith("~");

const resolveRepoPath = (p: string, repo: string) =>
  isAbs(p) ? p : `${repo.replace(/\/+$/, "")}/${p.replace(/^\/+/, "")}`;

const parentDir = (p: string) => {
  const i = p.lastIndexOf("/");
  return i > 0 ? p.slice(0, i) : "/";
};

/**
 * Vérifie l'ensemble de la configuration d'un projet :
 * dossier du code, accès au carnet, suivi des tickets (CSV), vault Obsidian, moteur IA et workflow.
 */
export async function verifyProjectConfig(project: Project, settings: Settings): Promise<ConfigCheckItem[]> {
  const items: ConfigCheckItem[] = [];
  const repo = project.repo.trim();

  // 1. Dossier du code
  let repoOk = false;
  let repoWritable = false;
  if (!repo) {
    items.push({
      key: "repo",
      label: "Dossier du code",
      status: "warn",
      detail: "Aucun dossier configuré (mode Markdown seul dans le vault)",
    });
  } else {
    const c = await api.checkPath(repo);
    if (!c.exists || !c.isDir) {
      items.push({ key: "repo", label: "Dossier du code", status: "ko", detail: `Dossier introuvable : ${c.resolved}` });
    } else if (!c.readable) {
      items.push({ key: "repo", label: "Dossier du code", status: "ko", detail: `Dossier non lisible : ${c.resolved}` });
    } else {
      repoOk = true;
      repoWritable = c.writable;
      items.push({
        key: "repo",
        label: "Dossier du code",
        status: c.writable ? "ok" : "warn",
        detail: c.writable ? c.resolved : `${c.resolved} (lecture seule)`,
      });
    }
  }

  // 2. Accès au carnet de suivi des agents
  const pattern = project.notebook.trim() || DEFAULT_NOTEBOOK;
  if (!isAbs(pattern) && !repo) {
    items.push({
      key: "notebook",
      label: "Accès au carnet",
      status: "warn",
      detail: `Chemin relatif (${pattern}) sans dossier de code`,
    });
  } else {
    const full = resolveRepoPath(pattern, repo);
    const m = full.match(/^(.*)\/([^/]*?)(AAAAMMJJ-HHMMSS|YYYYMMDD-HHMMSS|\*)([^/]*)$/);
    if (m) {
      const [dirCheck, latest] = await Promise.all([
        api.checkPath(m[1]),
        api.latestFile(m[1], m[2], m[4]).catch(() => null),
      ]);
      if (dirCheck.exists && dirCheck.isDir && dirCheck.readable) {
        const last = latest ? latest[0].split("/").pop() : null;
        items.push({
          key: "notebook",
          label: "Accès au carnet",
          status: "ok",
          detail: last
            ? `${dirCheck.resolved} · dernier carnet : ${last}`
            : `${dirCheck.resolved} · dossier accessible (aucun carnet pour l'instant)`,
        });
      } else if (dirCheck.exists && !dirCheck.isDir) {
        items.push({
          key: "notebook",
          label: "Accès au carnet",
          status: "ko",
          detail: `N'est pas un dossier : ${dirCheck.resolved}`,
        });
      } else if (repoOk) {
        items.push({
          key: "notebook",
          label: "Accès au carnet",
          status: "warn",
          detail: `Dossier absent : ${dirCheck.resolved} (sera créé au premier run, ou vérifier le chemin)`,
        });
      } else {
        items.push({
          key: "notebook",
          label: "Accès au carnet",
          status: "ko",
          detail: `Dossier inaccessible : ${dirCheck.resolved}`,
        });
      }
    } else {
      const fileCheck = await api.checkPath(full);
      if (fileCheck.exists && fileCheck.isFile) {
        items.push({
          key: "notebook",
          label: "Accès au carnet",
          status: fileCheck.readable ? "ok" : "ko",
          detail: fileCheck.readable ? `Fichier accessible : ${fileCheck.resolved}` : `Fichier non lisible : ${fileCheck.resolved}`,
        });
      } else if (fileCheck.exists && fileCheck.isDir) {
        items.push({
          key: "notebook",
          label: "Accès au carnet",
          status: "ko",
          detail: `Pointe vers un dossier au lieu d'un fichier : ${fileCheck.resolved}`,
        });
      } else {
        const pCheck = await api.checkPath(parentDir(full));
        if (pCheck.exists && pCheck.isDir && pCheck.readable) {
          items.push({
            key: "notebook",
            label: "Accès au carnet",
            status: "warn",
            detail: `Fichier absent : ${fileCheck.resolved} (dossier parent accessible)`,
          });
        } else {
          items.push({
            key: "notebook",
            label: "Accès au carnet",
            status: "ko",
            detail: `Fichier et dossier parent introuvables : ${fileCheck.resolved}`,
          });
        }
      }
    }
  }

  // 3. Suivi des tickets (CSV)
  const csv = await csvPathFor(project);
  if (!csv.path) {
    items.push({
      key: "tickets",
      label: "Suivi des tickets",
      status: "warn",
      detail: "Suivi Markdown uniquement dans le vault (aucun dossier de code)",
    });
  } else {
    const csvCheck = await api.checkPath(csv.path);
    if (csvCheck.exists && csvCheck.isFile) {
      if (!csvCheck.readable) {
        items.push({
          key: "tickets",
          label: "Suivi des tickets",
          status: "ko",
          detail: `Fichier CSV non lisible : ${csvCheck.resolved}`,
        });
      } else {
        const text = await api.readAbs(csv.path, 5_000_000).catch(() => null);
        if (text === null) {
          items.push({
            key: "tickets",
            label: "Suivi des tickets",
            status: "ko",
            detail: `Impossible de lire le CSV : ${csvCheck.resolved}`,
          });
        } else {
          const table = parseCsv(text);
          const tag = csv.autoDetected ? " (auto-détecté)" : "";
          if (!table.header.length) {
            items.push({
              key: "tickets",
              label: "Suivi des tickets",
              status: "warn",
              detail: `${csvCheck.resolved}${tag} · fichier vide (en-têtes absents)`,
            });
          } else if (!csvCheck.writable) {
            items.push({
              key: "tickets",
              label: "Suivi des tickets",
              status: "warn",
              detail: `${csvCheck.resolved}${tag} · ${table.rows.length} ticket(s) (lecture seule)`,
            });
          } else {
            items.push({
              key: "tickets",
              label: "Suivi des tickets",
              status: "ok",
              detail: `${csvCheck.resolved}${tag} · ${table.rows.length} ticket(s)`,
            });
          }
        }
      }
    } else if (csvCheck.exists && csvCheck.isDir) {
      items.push({
        key: "tickets",
        label: "Suivi des tickets",
        status: "ko",
        detail: `Pointe vers un dossier : ${csvCheck.resolved}`,
      });
    } else {
      const pCheck = await api.checkPath(parentDir(csv.path));
      const canCreate = (pCheck.exists && pCheck.isDir && pCheck.writable) || (repoOk && repoWritable && !isAbs(project.ticketsCsv.trim()));
      items.push({
        key: "tickets",
        label: "Suivi des tickets",
        status: canCreate ? "warn" : "ko",
        detail: canCreate
          ? `Fichier absent : ${csvCheck.resolved} (sera créé automatiquement)`
          : `Chemin inaccessible : ${csvCheck.resolved}`,
      });
    }
  }

  // 4. Vault Obsidian + 5. Moteur IA (en parallèle)
  const isLocal = settings.engine === "local";
  const bin = settings.engine === "agy" ? settings.agyPath : settings.claudePath;
  const defBin = settings.engine === "agy" ? "agy" : "claude";
  const [vault, cli] = await Promise.all([
    api.vaultStatus().catch(() => null),
    isLocal ? Promise.resolve(null) : api.checkCli(bin, defBin).catch(() => null),
  ]);

  if (!vault) {
    items.push({ key: "vault", label: "Vault Obsidian", status: "ko", detail: "Impossible de vérifier le vault" });
  } else if (!vault.vaultExists) {
    items.push({ key: "vault", label: "Vault Obsidian", status: "ko", detail: `Dossier introuvable : ${vault.vault}` });
  } else {
    items.push({
      key: "vault",
      label: "Vault Obsidian",
      status: "ok",
      detail: `${vault.vault} (${vault.noteCount} notes Markdown)`,
    });
  }

  if (isLocal) {
    const localUrl = settings.localAiUrl?.trim() || "http://127.0.0.1:11434";
    const localModel = settings.localAiModel?.trim() || "qwen2.5-coder:7b";
    items.push({
      key: "cli",
      label: "Moteur IA (local)",
      status: "ok",
      detail: `${localModel} @ ${localUrl}`,
    });
  } else if (!cli) {
    items.push({ key: "cli", label: `Moteur IA (${defBin})`, status: "ko", detail: "Impossible de vérifier la commande" });
  } else if (!cli.found) {
    items.push({
      key: "cli",
      label: `Moteur IA (${defBin})`,
      status: "ko",
      detail: `Commande « ${cli.bin} » introuvable dans le PATH`,
    });
  } else {
    items.push({
      key: "cli",
      label: `Moteur IA (${defBin})`,
      status: "ok",
      detail: cli.resolvedPath ?? cli.bin,
    });
  }

  // 6. Workflow
  if (project.workflow === "none") {
    items.push({ key: "workflow", label: "Workflow", status: "ok", detail: "Aucun workflow (session directe)" });
  } else if (repoOk) {
    const det = await api.detectProject(repo).catch(() => null);
    if (det) {
      const has = det.workflows.includes(project.workflow);
      items.push({
        key: "workflow",
        label: "Workflow",
        status: has ? "ok" : "warn",
        detail: has ? `/${project.workflow} détecté` : `/${project.workflow} non trouvé dans .claude ou ~/.claude`,
      });
    }
  }

  return items;
}
