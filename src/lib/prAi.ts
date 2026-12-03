import { api, type GhPrDetail, type GhPrRow } from "./api";
import type { Project, Settings } from "./types";
import { engineBin } from "./vault";

export interface PrAiAction {
  id: string;
  label: string;
  icon: string;
  description: string;
  /** True si l'action est pensée pour modifier le code / résoudre dans un terminal interactif. */
  interactiveDefault?: boolean;
  instruction: string;
}

export const PR_AI_ACTIONS: PrAiAction[] = [
  {
    id: "review",
    label: "Review",
    icon: "🔍",
    description: "Revue de code complète : bugs, cas limites, lisibilité, architecture et verdict.",
    instruction: [
      "Tu es un reviewer senior exigeant et pragmatique.",
      "Réalise une revue de code approfondie de cette Pull Request :",
      "1. Commence par récupérer le diff complet avec `gh pr diff <PR_NUMBER>` et inspecte les fichiers modifiés si besoin.",
      "2. Identifie les bugs potentiels, régressions, cas limites non gérés et problèmes de concurrence.",
      "3. Signale les problèmes de lisibilité, duplication, typage ou dette technique (avec fichier et ligne précise).",
      "4. Termine par un verdict clair : APPROVE, REQUEST_CHANGES ou COMMENT, avec la liste priorisée des points bloquants vs suggestions.",
      "Ne modifie aucun fichier.",
    ].join("\n"),
  },
  {
    id: "testing",
    label: "Tests",
    icon: "🧪",
    description: "Vérifie la couverture de test, lance les tests pertinents et liste les cas manquants.",
    instruction: [
      "Tu es un ingénieur QA / test automation.",
      "Évalue et vérifie les tests de cette Pull Request :",
      "1. Inspecte le diff via `gh pr diff <PR_NUMBER>` et repère les comportements ajoutés ou modifiés.",
      "2. Exécute les commandes de test / build du projet si disponibles (sans modifier de fichiers) et rapporte les résultats exacts.",
      "3. Liste les scénarios non couverts : cas nominaux, cas limites, erreurs, et propose des tests concrets (fichier + cas à ajouter).",
      "Ne modifie aucun fichier.",
    ].join("\n"),
  },
  {
    id: "security",
    label: "Sécurité",
    icon: "🛡",
    description: "Audit sécurité du diff : injections, permissions, validation des entrées et secrets.",
    instruction: [
      "Tu es un auditeur sécurité applicative.",
      "Audite les changements de cette Pull Request (`gh pr diff <PR_NUMBER>`) :",
      "1. Contrôle les entrées utilisateur, commandes shell/IPC, chemins de fichiers, requêtes et permissions.",
      "2. Vérifie l'absence de secrets, tokens, fuites d'informations ou contournements de garde-fous.",
      "3. Classe les constats par sévérité (Critique / Élevée / Moyenne / RAS) avec remédiation concrète.",
      "Ne modifie aucun fichier.",
    ].join("\n"),
  },
  {
    id: "summary",
    label: "Résumé & Impact",
    icon: "📝",
    description: "Synthèse claire des changements réels, modules impactés et risques avant merge.",
    instruction: [
      "Tu es un tech lead qui prépare un merge.",
      "Résume fidèlement cette Pull Request à partir de `gh pr diff <PR_NUMBER>` :",
      "1. Ce que fait concrètement la PR (en 3-5 puces claires, au-delà du titre).",
      "2. Modules, contrats ou APIs impactés et effets de bord possibles.",
      "3. Prérequis ou risques avant merge (migrations, config, conflits, checks CI).",
      "Ne modifie aucun fichier.",
    ].join("\n"),
  },
  {
    id: "fix",
    label: "Corriger",
    icon: "🔧",
    description: "Résout les retours de review, checks CI en échec ou conflits sur la branche de la PR.",
    interactiveDefault: true,
    instruction: [
      "Tu es un développeur senior chargé de finaliser cette Pull Request.",
      "1. Vérifie l'état de la PR (`gh pr view <PR_NUMBER>`, commentaires, checks en échec, conflits éventuels).",
      "2. Place-toi sur la branche de la PR (`gh pr checkout <PR_NUMBER>` si nécessaire et si le working tree est propre).",
      "3. Corrige les problèmes demandés / checks en échec / conflits, puis lance les tests et le build pour valider.",
    ].join("\n"),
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

export function buildPrAiPrompt(action: PrAiAction, pr: GhPrRow, detail: GhPrDetail | null): string {
  const failingChecks = detail?.checks
    .filter((c) => /fail|error|timed_out|action_required|cancelled/i.test(c.state))
    .map((c) => `- ${c.name} (${c.state})`) ?? [];
  const comments = detail?.comments
    .slice(-8)
    .map((c) => `- ${c.author}: ${c.body.slice(0, 400)}`) ?? [];
  const files = detail?.files.slice(0, 40).map((f) => `- ${f.path} (+${f.additions} −${f.deletions})`) ?? [];

  const parts = [
    action.instruction.replace(/<PR_NUMBER>/g, String(pr.number)),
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
): Promise<string> {
  const prompt = buildPrAiPrompt(action, pr, detail);
  const out = await api.aiAsk(repo, prompt, engineBin(settings), settings.engine);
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
  const prompt = buildPrAiPrompt(action, pr, detail);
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
