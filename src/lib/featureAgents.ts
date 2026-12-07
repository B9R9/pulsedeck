import type { AgentCwdMode, AgentDefinition, AgentKind, Project, PromptTrigger, Settings, Ticket, TicketType } from "./types";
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

export interface AgentValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_TICKET_TYPES: readonly TicketType[] = ["flow", "feature", "cycle", "pulse", "bug"];
const VALID_AGENT_KINDS: readonly AgentKind[] = ["ai", "script"];
const VALID_CWD_MODES: readonly AgentCwdMode[] = ["project", "repo", "workspace"];
const DEFAULT_AGENT_TICKET_TYPES: readonly TicketType[] = ["feature", "cycle", "pulse"];

const compactBody = (s: string, max: number) => {
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max).trimEnd()}\n… [tronqué, ${t.length} car.]`;
};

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

/** Agents d'analyse IA par défaut dérivés de FEATURE_AGENTS pour initialiser le registre. */
export const DEFAULT_AGENTS: AgentDefinition[] = FEATURE_AGENTS.map((a) => ({
  ...a,
  kind: "ai",
  ticketTypes: [...DEFAULT_AGENT_TICKET_TYPES],
  promptTemplate: resolvePrompt(`agent_${a.id}` as PromptTrigger),
}));

/** Normalise un identifiant d'agent en slug sûr (`[a-z0-9_-]`). */
export function normalizeAgentId(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
}

function normalizeTicketTypes(raw: unknown): TicketType[] {
  if (raw === undefined) return [...DEFAULT_AGENT_TICKET_TYPES];
  if (!Array.isArray(raw)) return [];
  const seen = new Set<TicketType>();
  for (const item of raw) {
    if (typeof item === "string" && VALID_TICKET_TYPES.includes(item as TicketType)) {
      seen.add(item as TicketType);
    }
  }
  return [...seen];
}

/** Normalise une définition d'agent (slug d'id, valeurs par défaut et champs selon kind). */
export function normalizeAgentDefinition(input: Partial<AgentDefinition>): AgentDefinition {
  const kind: AgentKind = input.kind === "script" ? "script" : "ai";
  const labelRaw = typeof input.label === "string" ? input.label.trim() : "";
  const id = normalizeAgentId(typeof input.id === "string" ? input.id : "") || normalizeAgentId(labelRaw);
  const label = labelRaw || id;
  const icon = (typeof input.icon === "string" ? input.icon.trim() : "") || (kind === "script" ? "⚙" : "🤖");
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const ticketTypes = normalizeTicketTypes(input.ticketTypes);

  if (kind === "script") {
    const scriptCommand = typeof input.scriptCommand === "string" ? input.scriptCommand.trim() : "";
    const args = Array.isArray(input.args)
      ? input.args.map((a) => String(a).trim()).filter(Boolean)
      : [];
    const cwdMode: AgentCwdMode =
      typeof input.cwdMode === "string" && VALID_CWD_MODES.includes(input.cwdMode as AgentCwdMode)
        ? (input.cwdMode as AgentCwdMode)
        : "project";
    return {
      id,
      label,
      icon,
      description,
      kind,
      ticketTypes,
      scriptCommand,
      args,
      cwdMode,
    };
  }

  const promptTemplate = typeof input.promptTemplate === "string" ? input.promptTemplate.trim() : "";
  return {
    id,
    label,
    icon,
    description,
    kind,
    ticketTypes,
    promptTemplate,
  };
}

/** Normalise et déduplique par `id` une liste brute d'agents (ignore les entrées sans id). */
export function normalizeAgents(items: Partial<AgentDefinition>[]): AgentDefinition[] {
  const byId = new Map<string, AgentDefinition>();
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const normalized = normalizeAgentDefinition(item);
    if (!normalized.id) continue;
    byId.set(normalized.id, normalized);
  }
  return [...byId.values()];
}

/** Valide une définition d'agent selon son `kind` ('ai' vs 'script'). */
export function validateAgentDefinition(agent: Partial<AgentDefinition>): AgentValidationResult {
  const errors: string[] = [];
  const id = normalizeAgentId(typeof agent.id === "string" ? agent.id : "");
  const label = typeof agent.label === "string" ? agent.label.trim() : "";

  if (!id) errors.push("Identifiant (id) obligatoire.");
  if (!label) errors.push("Nom (label) obligatoire.");

  if (!agent.kind || !VALID_AGENT_KINDS.includes(agent.kind)) {
    errors.push("Type d'agent invalide (attendu 'ai' ou 'script').");
  }

  if (!Array.isArray(agent.ticketTypes) || agent.ticketTypes.length === 0) {
    errors.push("Sélectionne au moins un type de ticket.");
  } else {
    const invalid = agent.ticketTypes.filter((t) => !VALID_TICKET_TYPES.includes(t));
    if (invalid.length > 0) {
      errors.push(`Type(s) de ticket invalide(s) : ${invalid.join(", ")}.`);
    }
  }

  if (agent.kind === "ai") {
    const prompt = typeof agent.promptTemplate === "string" ? agent.promptTemplate.trim() : "";
    if (!prompt) errors.push("Le template de prompt est obligatoire pour un agent IA.");
  } else if (agent.kind === "script") {
    const cmd = typeof agent.scriptCommand === "string" ? agent.scriptCommand.trim() : "";
    if (!cmd) {
      errors.push("La commande script est obligatoire pour un agent script.");
    } else if (/[\r\n\0]/.test(cmd)) {
      errors.push("La commande script ne doit pas contenir de retour à la ligne ou d'octet nul.");
    }
    if (agent.cwdMode !== undefined && !VALID_CWD_MODES.includes(agent.cwdMode)) {
      errors.push("Mode de répertoire (cwdMode) invalide.");
    }
    if (agent.args !== undefined && (!Array.isArray(agent.args) || agent.args.some((a) => typeof a !== "string"))) {
      errors.push("Les arguments (args) doivent être une liste de chaînes.");
    }
  }

  return { valid: errors.length === 0, errors };
}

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

  const grounding = resolvePrompt("agent_grounding", project, settings);
  const outputFormat = resolvePrompt("agent_output_format", project, settings);
  return [
    grounding,
    instruction,
    `Projet : ${project.name}\n${compactBody(project.body || "(pas de description projet)", 1200)}`,
    ...(parentBlock ? [parentBlock] : []),
    `${ticketHeader}\n${compactBody(ticket.body || "(pas de description)", 5000)}${childrenBlock}`,
    ...(proximityBlock ? [proximityBlock] : []),
    outputFormat,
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
