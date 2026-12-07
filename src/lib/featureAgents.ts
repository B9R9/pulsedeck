import type { Project, PromptTrigger, Settings, Ticket } from "./types";
import { STATUS_LABELS, TYPE_LABELS } from "./types";
import { classifyAiError, modelForSettings, recordAiEvent } from "./aiTelemetry";
import { askAi, projectCwd } from "./vault";
import { resolvePrompt } from "./promptsConfig";
import { resolveAggregatedProximity, resolvePromptProximity } from "./proximity";

export interface FeatureAgent {
  id: string;
  label: string;
  icon: string;
  description: string;
  /** Modèle de consigne par défaut (personnalisable ultérieurement). */
  defaultPrompt: string;
}

const compactBody = (s: string, max: number) => {
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max).trimEnd()}\n… [tronqué, ${t.length} car.]`;
};

const GROUNDING =
  "Consulte en priorité .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --query <mot>`) et n'ouvre que les fichiers concernés (P1/P2). Ne modifie aucun fichier.";

export const FEATURE_AGENTS: FeatureAgent[] = [
  {
    id: "architecture",
    label: "Architecture",
    icon: "🏛",
    description: "Structure technique, modules impactés, contrats partagés et intégration.",
    defaultPrompt: [
      "Tu es un architecte logiciel senior.",
      "Analyse cette feature par rapport au code existant :",
      "1. Modules / fichiers à créer ou modifier et responsabilités de chacun.",
      "2. Contrats partagés (types, API, schémas, événements) à poser avant de coder.",
      "3. Choix structurants et couplages à éviter.",
      "4. Découpage recommandé en étapes (cycles) sans écrire de code.",
    ].join("\n"),
  },
  {
    id: "security",
    label: "Sécurité",
    icon: "🛡",
    description: "Surface d'attaque, permissions, validation des entrées et données sensibles.",
    defaultPrompt: [
      "Tu es un auditeur sécurité applicative.",
      "Analyse cette feature sous l'angle sécurité :",
      "1. Surface d'attaque introduite (entrées utilisateur, IPC, réseau, fichiers, prompts).",
      "2. Contrôles d'accès, permissions et validations indispensables.",
      "3. Risques d'injection, fuite de secrets ou contournement.",
      "4. Mesures concrètes à intégrer dans la spec avant implémentation.",
    ].join("\n"),
  },
  {
    id: "limits",
    label: "Limites",
    icon: "🚧",
    description: "Cas limites, erreurs, concurrence, volumétrie et modes dégradés.",
    defaultPrompt: [
      "Tu es un ingénieur QA / fiabilité.",
      "Identifie toutes les limites et cas limites de cette feature :",
      "1. États vides, données invalides, timeouts et pannes partielles.",
      "2. Concurrence, race conditions, double-clic ou annulation en cours.",
      "3. Limites de volumétrie / performance et comportement dégradé attendu.",
      "4. Cas limites à transformer en critères d'acceptation explicites.",
    ].join("\n"),
  },
  {
    id: "strengths_weaknesses",
    label: "Forces / Faiblesses",
    icon: "⚖",
    description: "Points forts, points faibles, risques cachés et alternatives plus simples.",
    defaultPrompt: [
      "Tu es un staff engineer critique et pragmatique.",
      "Évalue les points forts et les points faibles de cette feature telle que décrite :",
      "1. Points forts : ce qui est clair, bien aligné avec le produit et le code.",
      "2. Points faibles : zones floues, sur-ingénierie ou dettes potentielles.",
      "3. Angles morts et hypothèses implicites à valider.",
      "4. Alternatives plus simples ou gains rapides possibles.",
    ].join("\n"),
  },
  {
    id: "audit",
    label: "Audit spec",
    icon: "🔎",
    description: "Complétude de la spec, ambiguïtés, prérequis et critères d'acceptation.",
    defaultPrompt: [
      "Tu es un tech lead qui relit une spécification avant lancement.",
      "Audite la complétude de cette feature :",
      "1. Ambiguïtés ou décisions produit non tranchées.",
      "2. Prérequis techniques ou dépendances manquantes.",
      "3. Critères d'acceptation mesurables (Definition of Done) à ajouter.",
      "4. Verdict : prête à découper ou points bloquants à clarifier d'abord.",
    ].join("\n"),
  },
  {
    id: "tests_impact",
    label: "Impact & Tests",
    icon: "🧪",
    description: "Effets de bord sur l'existant et stratégie de tests ciblée.",
    defaultPrompt: [
      "Tu es un spécialiste qualité et tests.",
      "Évalue l'impact de cette feature et sa stratégie de vérification :",
      "1. Fonctionnalités existantes risquant une régression.",
      "2. Tests unitaires, d'intégration ou E2E à prévoir (cas nominaux + erreurs).",
      "3. Données ou mocks nécessaires pour tester sereinement.",
    ].join("\n"),
  },
];

/** Construit le prompt complet envoyé à l'agent pour une feature, un cycle ou une pulse. */
export function buildFeatureAgentPrompt(
  agent: FeatureAgent,
  project: Project,
  ticket: Ticket,
  children: Ticket[],
  customInstruction?: string,
  parent?: Ticket,
  settings?: Settings | null,
  proximityOverride?: string,
): string {
  const isCycle = ticket.type === "cycle";
  const isPulse = ticket.type === "pulse";
  const trigger = `agent_${agent.id}` as PromptTrigger;
  const resolved = customInstruction ?? resolvePrompt(trigger, project, settings, { ticketId: ticket.id });
  const hasOverride = !!(customInstruction || project.prompts?.[trigger]?.trim() || settings?.prompts?.[trigger]?.trim());
  let instruction = resolved.trim();
  if (isCycle && !hasOverride) {
    instruction = instruction
      .replace(/cette feature telle que décrite/g, "ce cycle tel que décrit")
      .replace(/cette feature/g, "ce cycle")
      .replace(/en étapes \(cycles\)/g, "en étapes (pulses)");
  } else if (isPulse && !hasOverride) {
    instruction = instruction
      .replace(/cette feature telle que décrite/g, "cette pulse telle que décrite")
      .replace(/cette feature/g, "cette pulse")
      .replace(/Découpage recommandé en étapes \(cycles\) sans écrire de code\./g, "Étapes d'implémentation recommandées sans écrire de code.");
  }
  const childrenLabel = isCycle ? "Pulses déjà prévues" : "Cycles déjà prévus";
  const childrenBlock = children.length
    ? `\n\n${childrenLabel} :\n${children.map((c) => `- ${c.id} ${c.title} (${STATUS_LABELS[c.status]})`).join("\n")}`
    : "";
  const parentBlock =
    (isCycle || isPulse) && parent
      ? `${TYPE_LABELS[parent.type]} parent ${parent.id} — ${parent.title}\n${compactBody(parent.body || "(pas de description)", 2500)}`
      : null;
  const ticketHeader = `${TYPE_LABELS[ticket.type]} ${ticket.id} — ${ticket.title}`;
  const proximityBlock = proximityOverride ?? resolveAggregatedProximity(ticket, children);

  return [
    GROUNDING,
    instruction,
    `Projet : ${project.name}\n${compactBody(project.body || "(pas de description projet)", 1200)}`,
    ...(parentBlock ? [parentBlock] : []),
    `${ticketHeader}\n${compactBody(ticket.body || "(pas de description)", 5000)}${childrenBlock}`,
    ...(proximityBlock ? [proximityBlock] : []),
    "Réponds en français, de façon structurée, concise et actionnable (listes courtes, fichiers exacts si trouvés).",
  ].join("\n\n");
}

const resultKey = (projectSlug: string, ticketId: string, agentId: string) =>
  `pulsedeck.featAgent.${projectSlug}.${ticketId}.${agentId}`;

export function getFeatureAgentResult(projectSlug: string, ticketId: string, agentId: string): string | null {
  try {
    return localStorage.getItem(resultKey(projectSlug, ticketId, agentId));
  } catch {
    return null;
  }
}

export function setFeatureAgentResult(projectSlug: string, ticketId: string, agentId: string, value: string | null) {
  try {
    const k = resultKey(projectSlug, ticketId, agentId);
    if (value === null) localStorage.removeItem(k);
    else localStorage.setItem(k, value);
  } catch {
    /* ignore */
  }
}

/** Exécute un agent d'analyse sur une feature, un cycle ou une pulse via aiAsk et mémorise le résultat. */
export async function runFeatureAgent(
  agent: FeatureAgent,
  project: Project,
  ticket: Ticket,
  children: Ticket[],
  settings: Settings,
  customInstruction?: string,
  parent?: Ticket,
): Promise<string> {
  const proximity = await resolvePromptProximity(project, ticket, children, parent?.body ?? "");
  const prompt = buildFeatureAgentPrompt(agent, project, ticket, children, customInstruction, parent, settings, proximity);
  const t0 = Date.now();
  try {
    const out = await askAi(projectCwd(project), prompt, settings);
    const trimmed = out.trim();
    await recordAiEvent(project, {
      ticketId: ticket.id,
      action: `agent:${agent.id}`,
      engine: settings.engine,
      model: modelForSettings(settings),
      durationMs: Date.now() - t0,
      ok: true,
      promptChars: prompt.length,
      outputChars: trimmed.length,
    });
    setFeatureAgentResult(project.slug, ticket.id, agent.id, trimmed);
    return trimmed;
  } catch (err) {
    const { errorType, errorMessage } = classifyAiError(err);
    await recordAiEvent(project, {
      ticketId: ticket.id,
      action: `agent:${agent.id}`,
      engine: settings.engine,
      model: modelForSettings(settings),
      durationMs: Date.now() - t0,
      ok: false,
      errorType,
      errorMessage,
      promptChars: prompt.length,
      outputChars: 0,
    });
    throw err;
  }
}
