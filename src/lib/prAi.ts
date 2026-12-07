import { api, type GhPrDetail, type GhPrRow } from "./api";
import { resolvePrompt } from "./promptsConfig";
import type { Project, PromptTrigger, Settings } from "./types";
import { askAi, engineBin } from "./vault";

export interface PrAiAction {
  id: string;
  label: string;
  icon: string;
  description: string;
  /** True si l'action est pensée pour modifier le code / résoudre dans un terminal interactif. */
  interactiveDefault?: boolean;
}

export const PR_AI_ACTIONS: PrAiAction[] = [
  {
    id: "review",
    label: "Review",
    icon: "🔍",
    description: "Revue de code complète : bugs, cas limites, lisibilité, architecture et verdict.",
  },
  {
    id: "testing",
    label: "Tests",
    icon: "🧪",
    description: "Vérifie la couverture de test, lance les tests pertinents et liste les cas manquants.",
  },
  {
    id: "security",
    label: "Sécurité",
    icon: "🛡",
    description: "Audit sécurité du diff : injections, permissions, validation des entrées et secrets.",
  },
  {
    id: "summary",
    label: "Résumé & Impact",
    icon: "📝",
    description: "Synthèse claire des changements réels, modules impactés et risques avant merge.",
  },
  {
    id: "fix",
    label: "Corriger",
    icon: "🔧",
    description: "Résout les retours de review, checks CI en échec ou conflits sur la branche de la PR.",
    interactiveDefault: true,
  },
];

function storageKey(repo: string, prNumber: number, actionId: string): string {
  return `pulsesdeck.prAi.${repo}.${prNumber}.${actionId}`;
}

export function getPrAiResult(repo: string, prNumber: number, actionId: string): string | null {
  try {
    return localStorage.getItem(storageKey(repo, prNumber, actionId));
  } catch {
    return null;
  }
}

export function setPrAiResult(repo: string, prNumber: number, actionId: string, value: string | null): void {
  try {
    const k = storageKey(repo, prNumber, actionId);
    if (value === null) localStorage.removeItem(k);
    else localStorage.setItem(k, value);
  } catch {
    // quota ou mode privé : non bloquant
  }
}

export function buildPrAiPrompt(
  action: PrAiAction,
  pr: GhPrRow,
  detail: GhPrDetail | null,
  project?: Project | null,
  settings?: Settings | null,
): string {
  const failingChecks = detail?.checks
    .filter((c) => /fail|error|timed_out|action_required|cancelled/i.test(c.state))
    .map((c) => `- ${c.name} (${c.state})`) ?? [];
  const comments = detail?.comments
    .slice(-8)
    .map((c) => `- ${c.author}: ${c.body.slice(0, 400)}`) ?? [];
  const files = detail?.files.slice(0, 40).map((f) => `- ${f.path} (+${f.additions} −${f.deletions})`) ?? [];

  const trigger = `ai_pr_${action.id}` as PromptTrigger;
  const instruction = resolvePrompt(trigger, project, settings, { prNumber: pr.number })
    .replace(/<PR_NUMBER>/g, () => String(pr.number));

  const parts = [
    instruction,
    "",
    `PR #${pr.number} : ${pr.title}`,
    `Auteur : ${pr.author} | Branches : ${pr.headRef} -> ${pr.baseRef} | Groupe : ${pr.group} | CI : ${pr.ci}`,
    `Diff : +${pr.additions} -${pr.deletions} (${pr.changedFiles} fichiers)`,
  ];

  if (detail) {
    if (detail.mergeable || detail.mergeStateStatus) {
      parts.push(`Mergeability : ${detail.mergeable || "?"} (${detail.mergeStateStatus || "?"})`);
    }
    if (detail.reviewDecision) parts.push(`Review decision : ${detail.reviewDecision}`);
    if (detail.body.trim()) parts.push(`\nDescription :\n${detail.body.trim().slice(0, 2000)}`);
    if (files.length) parts.push(`\nFichiers modifiés :\n${files.join("\n")}`);
    if (failingChecks.length) parts.push(`\nChecks en échec :\n${failingChecks.join("\n")}`);
    if (comments.length) parts.push(`\nDerniers commentaires :\n${comments.join("\n")}`);
  }

  return parts.join("\n");
}

export async function runPrAiAction(
  repo: string,
  action: PrAiAction,
  pr: GhPrRow,
  detail: GhPrDetail | null,
  settings: Settings,
  project?: Project | null,
): Promise<string> {
  const prompt = buildPrAiPrompt(action, pr, detail, project, settings);
  const out = await askAi(repo, prompt, settings);
  setPrAiResult(repo, pr.number, action.id, out);
  return out;
}

export async function openPrAiInTerminal(
  repo: string,
  action: PrAiAction,
  pr: GhPrRow,
  detail: GhPrDetail | null,
  project: Project | null,
  settings: Settings,
): Promise<void> {
  const prompt = buildPrAiPrompt(action, pr, detail, project, settings);
  await api.openInTerminal({
    sessionId: crypto.randomUUID(),
    ticketId: `pr-${pr.number}`,
    project: project?.slug ?? "github",
    title: `PR #${pr.number} · ${action.label}`,
    cwd: repo,
    prompt,
    claudePath: engineBin(settings),
    engine: settings.engine,
    terminalApp: settings.terminalApp,
    terminalGroup: settings.terminalGroup,
    terminalFocus: settings.terminalFocus,
  });
}
