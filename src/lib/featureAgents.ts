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
  },
  {
    id: "security",
    label: "Sécurité",
    icon: "🛡",
    description: "Surface d'attaque, permissions, validation des entrées et données sensibles.",
  },
  {
    id: "limits",
    label: "Limites",
    icon: "🚧",
    description: "Cas limites, erreurs, concurrence, volumétrie et modes dégradés.",
  },
  {
    id: "strengths_weaknesses",
    label: "Forces / Faiblesses",
    icon: "⚖",
    description: "Points forts, points faibles, risques cachés et alternatives plus simples.",
  },
  {
    id: "audit",
    label: "Audit spec",
    icon: "🔎",
    description: "Complétude de la spec, ambiguïtés, prérequis et critères d'acceptation.",
  },
  {
    id: "tests_impact",
    label: "Impact & Tests",
    icon: "🧪",
    description: "Effets de bord sur l'existant et stratégie de tests ciblée.",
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
