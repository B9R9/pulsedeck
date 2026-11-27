import { api } from "./api";
import type { Project, Settings, Ticket } from "./types";
import { projectCwd } from "./vault";

export interface PulseProposal {
  title: string;
  description: string;
}
export interface CycleProposal {
  title: string;
  description: string;
  pulses: PulseProposal[];
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const src = fenced ? fenced[1] : text;
  const start = src.search(/[[{]/);
  const end = Math.max(src.lastIndexOf("]"), src.lastIndexOf("}"));
  if (start < 0 || end < start) throw new Error("Pas de JSON dans la réponse de Claude :\n" + text);
  return JSON.parse(src.slice(start, end + 1));
}

const GROUNDING =
  "Avant de répondre, explore le code du dossier courant (structure, fichiers concernés, conventions) " +
  "pour que ta proposition colle à l'existant. Ne modifie aucun fichier.";

/** Demande à Claude de découper une feature en cycles (étapes) et pulses ordonnées. */
export async function proposeCycles(project: Project, feature: Ticket, settings: Settings): Promise<CycleProposal[]> {
  const prompt = `${GROUNDING}

Projet : ${project.name}
${project.body}

Feature ${feature.id} : ${feature.title}
${feature.body}

Découpe cette feature en cycles. Un cycle est une ÉTAPE de la feature (pas un sprint) : un lot ordonné de pulses.
Une pulse est une unité de travail réalisable par une seule session Claude Code (1 à 2 heures), avec un résultat vérifiable.
Prévois en général 2 à 5 cycles et 2 à 6 pulses par cycle. Rédige en français.

Réponds UNIQUEMENT avec un tableau JSON, sans texte autour :
[{"title": "...", "description": "objectif de l'étape, critère de fin", "pulses": [{"title": "...", "description": "ce qu'il faut faire, fichiers probables, critère d'acceptation"}]}]`;
  const out = await api.aiAsk(projectCwd(project), prompt, settings.claudePath);
  const data = extractJson(out);
  if (!Array.isArray(data)) throw new Error("Réponse inattendue : " + out);
  return data.map((c: any) => ({
    title: String(c.title ?? "Cycle"),
    description: String(c.description ?? ""),
    pulses: Array.isArray(c.pulses)
      ? c.pulses.map((p: any) => ({ title: String(p.title ?? "Pulse"), description: String(p.description ?? "") }))
      : [],
  }));
}

/** Demande à Claude les pulses d'un cycle existant. */
export async function proposePulses(
  project: Project,
  feature: Ticket | undefined,
  cycle: Ticket,
  existing: Ticket[],
  settings: Settings,
): Promise<PulseProposal[]> {
  const prompt = `${GROUNDING}

Projet : ${project.name}
${feature ? `Feature ${feature.id} : ${feature.title}\n${feature.body}\n` : ""}
Cycle ${cycle.id} : ${cycle.title}
${cycle.body}

Pulses déjà prévues dans ce cycle :
${existing.map((p) => `- ${p.title}`).join("\n") || "(aucune)"}

Propose les pulses manquantes, dans l'ordre d'exécution. Une pulse = une session Claude Code, résultat vérifiable. En français.
Réponds UNIQUEMENT avec un tableau JSON : [{"title": "...", "description": "..."}]`;
  const out = await api.aiAsk(projectCwd(project), prompt, settings.claudePath);
  const data = extractJson(out);
  if (!Array.isArray(data)) throw new Error("Réponse inattendue : " + out);
  return data.map((p: any) => ({ title: String(p.title ?? "Pulse"), description: String(p.description ?? "") }));
}
