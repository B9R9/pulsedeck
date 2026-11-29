import type { Ticket } from "./types";
import { STATUS_LABELS } from "./types";

/** Lignes du bloc de consignes injecté selon le type du ticket et son workflow. children = enfants directs triés. */
export function consignes(ticket: Ticket, wf: string | null, children: Ticket[]): string[] {
  const out: string[] = [];
  if (ticket.type === "feature") {
    out.push(
      "Découpe cette feature en cycles (tickets type=cycle) avec contrats partagés et dépendances. N'écris aucun code.",
      "Termine en demandant « Veux-tu lancer le cycle <id du premier cycle sans dépendance> ? » sans le lancer.",
    );
  } else if (ticket.type === "cycle") {
    out.push(
      children.length
        ? `Pulses du cycle :\n${children.map((c) => `- ${c.id} ${c.title} — ${STATUS_LABELS[c.status]}`).join("\n")}\nExécute les pulses non terminées.`
        : "Aucune pulse : découpe d'abord le cycle en pulses, puis exécute-les.",
      "Respecte les « Points critiques » de la description du cycle.",
    );
  } else if (!wf) {
    out.push("Réalise uniquement cette tâche, sans déborder sur les suivantes du plan.", "Appuie-toi sur le code existant du dépôt et ses conventions.");
  }
  if (wf) {
    out.unshift(`Exécute ce ticket avec le workflow /${wf}, en suivant ses étapes.`);
    if (wf === "wf-debug") out.push("Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.");
    out.push("La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.");
  } else out.push("Termine par un résumé court : ce qui a été fait, fichiers modifiés, points à vérifier, ce qui reste.");
  return out;
}
