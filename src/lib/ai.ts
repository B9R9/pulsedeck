import { api } from "./api";
import type { Project, Settings, Ticket } from "./types";
import { engineBin, projectCwd } from "./vault";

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
  if (start < 0 || end < start) throw new Error("Pas de JSON dans la réponse de l'IA :\n" + text);
  return JSON.parse(src.slice(start, end + 1));
}

const GROUNDING =
  "Avant de répondre, explore le code du dossier courant (structure, fichiers concernés, conventions) " +
  "pour que ta proposition colle à l'existant. Ne modifie aucun fichier.";

/** Construit le prompt de découpe d'une feature en cycles (et optionnellement en pulses). */
export function buildProposeCyclesPrompt(project: Project, feature: Ticket, withPulses = true): string {
  const pulsePart = withPulses
    ? `\nUne pulse est une unité de travail réalisable par une seule session IA (1 à 2 heures), avec un résultat vérifiable.\nPrévois en général 2 à 5 cycles et 2 à 6 pulses par cycle.`
    : `\nPrévois en général 2 à 5 cycles (sans détailler les pulses).`;
  const schema = withPulses
    ? `[{"title": "...", "description": "objectif de l'étape, critère de fin", "pulses": [{"title": "...", "description": "ce qu'il faut faire, fichiers probables, critère d'acceptation"}]}]`
    : `[{"title": "...", "description": "objectif de l'étape, critère de fin"}]`;
  return `${GROUNDING}

Projet : ${project.name}
${project.body}

Feature ${feature.id} : ${feature.title}
${feature.body}

Découpe cette feature en cycles. Un cycle est une ÉTAPE de la feature (pas un sprint) : un lot ordonné de pulses.${pulsePart} Rédige en français.

Réponds UNIQUEMENT avec un tableau JSON, sans texte autour :
${schema}`;
}

/** Demande à Claude de découper une feature en cycles (étapes) et, optionnellement, en pulses ordonnées. */
export async function proposeCycles(
  project: Project,
  feature: Ticket,
  settings: Settings,
  withPulses = true,
): Promise<CycleProposal[]> {
  const prompt = buildProposeCyclesPrompt(project, feature, withPulses);
  const out = await api.aiAsk(projectCwd(project), prompt, engineBin(settings), settings.engine);
  const data = extractJson(out);
  if (!Array.isArray(data)) throw new Error("Réponse inattendue : " + out);
  return data.map((c: any) => ({
    title: String(c.title ?? "Cycle"),
    description: String(c.description ?? ""),
    pulses:
      withPulses && Array.isArray(c.pulses)
        ? c.pulses.map((p: any) => ({ title: String(p.title ?? "Pulse"), description: String(p.description ?? "") }))
        : [],
  }));
}

/** Construit le prompt de découpe d'un cycle existant en pulses. */
export function buildProposePulsesPrompt(
  project: Project,
  feature: Ticket | undefined,
  cycle: Ticket,
  existing: Ticket[],
): string {
  return `${GROUNDING}

Projet : ${project.name}
${feature ? `Feature ${feature.id} : ${feature.title}\n${feature.body}\n` : ""}
Cycle ${cycle.id} : ${cycle.title}
${cycle.body}

Pulses déjà prévues dans ce cycle :
${existing.map((p) => `- ${p.title}`).join("\n") || "(aucune)"}

Propose les pulses manquantes, dans l'ordre d'exécution. Une pulse = une session IA, résultat vérifiable. En français.
Réponds UNIQUEMENT avec un tableau JSON : [{"title": "...", "description": "..."}]`;
}

/** Demande à Claude les pulses d'un cycle existant. */
export async function proposePulses(
  project: Project,
  feature: Ticket | undefined,
  cycle: Ticket,
  existing: Ticket[],
  settings: Settings,
): Promise<PulseProposal[]> {
  const prompt = buildProposePulsesPrompt(project, feature, cycle, existing);
  const out = await api.aiAsk(projectCwd(project), prompt, engineBin(settings), settings.engine);
  const data = extractJson(out);
  if (!Array.isArray(data)) throw new Error("Réponse inattendue : " + out);
  return data.map((p: any) => ({ title: String(p.title ?? "Pulse"), description: String(p.description ?? "") }));
}

export interface TicketSuggestion {
  title: string;
  description: string;
  cause?: "known" | "unknown";
  links: { type: string; id: string }[];
  cycles: CycleProposal[];
}

/** Relit ce que l'utilisateur a tapé, explore le code et complète le ticket (titre, description, critères, liens, découpage). */
export async function suggestTicket(
  project: Project,
  all: Ticket[],
  type: "feature" | "cycle" | "pulse" | "bug",
  title: string,
  body: string,
  parent: Ticket | undefined,
  settings: Settings,
): Promise<TicketSuggestion> {
  const known = all.slice(0, 80).map((t) => `- ${t.id} (${t.type}) ${t.title}`).join("\n") || "(aucun)";
  const kind = { feature: "feature", cycle: "cycle (étape d'une feature)", pulse: "pulse (une session IA)", bug: "fix (correction d'un défaut)" }[type];
  const prompt = `${GROUNDING}

Projet : ${project.name}
${project.body}

${parent ? `Parent : ${parent.id} ${parent.title}\n${parent.body}\n` : ""}
L'utilisateur crée un ticket de type ${kind}. Il a écrit :
Titre : ${title || "(vide)"}
Description :
${body || "(vide)"}

Tickets existants (pour les liens) :
${known}

Relis ce qu'il a écrit, explore le code pour le confirmer et le préciser, puis complète le ticket. Garde son intention, ne l'élargis pas. Rédige en français.
La description est en Markdown avec ces sections : "## Objectif", "## Critères d'acceptation" (liste à cocher), "## Fichiers et zones concernés" (chemins réels trouvés dans le code), "## Points d'attention".
Liens : uniquement des identifiants de la liste ci-dessus, type parmi related, depends_on, blocks, duplicate. Aucun lien si rien n'est pertinent.
${type === "bug" ? 'Ajoute "cause": "known" si la cause est identifiée ou plausible, sinon "unknown".\n' : ""}${
    type === "feature"
      ? 'Ajoute "cycles" : le découpage en cycles (étapes) et pulses ordonnées, 2 à 5 cycles, 2 à 6 pulses par cycle, chaque pulse = une session IA au résultat vérifiable.\n'
      : ""
  }
Réponds UNIQUEMENT avec un objet JSON :
{"title": "titre amélioré, court", "description": "markdown", "links": [{"type": "related", "id": "XXX-1"}], "cause": "known", "cycles": [{"title": "...", "description": "...", "pulses": [{"title": "...", "description": "..."}]}]}`;
  const out = await api.aiAsk(projectCwd(project), prompt, engineBin(settings), settings.engine);
  const d: any = extractJson(out);
  if (!d || Array.isArray(d)) throw new Error("Réponse inattendue : " + out);
  const ids = new Set(all.map((t) => t.id));
  return {
    title: String(d.title ?? title),
    description: String(d.description ?? body),
    cause: d.cause === "unknown" ? "unknown" : d.cause === "known" ? "known" : undefined,
    links: (Array.isArray(d.links) ? d.links : []).filter((l: any) => l && ids.has(String(l.id))).map((l: any) => ({ type: String(l.type), id: String(l.id) })),
    cycles: type === "feature" && Array.isArray(d.cycles)
      ? d.cycles.map((c: any) => ({
          title: String(c.title ?? "Cycle"),
          description: String(c.description ?? ""),
          pulses: Array.isArray(c.pulses) ? c.pulses.map((p: any) => ({ title: String(p.title ?? "Pulse"), description: String(p.description ?? "") })) : [],
        }))
      : [],
  };
}
