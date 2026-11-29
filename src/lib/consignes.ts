import type { Ticket } from "./types";
import { STATUS_LABELS } from "./types";
import { MAX_PARALLEL_PULSES } from "./workflow";

/** Lignes du bloc de consignes injecté selon le type du ticket et son workflow. children = enfants directs triés. */
export function consignes(ticket: Ticket, wf: string | null, children: Ticket[], max = MAX_PARALLEL_PULSES): string[] {
  const out: string[] = [];
  if (ticket.type === "feature") {
    out.push(
      "Découpe cette feature en cycles (tickets type=cycle) avec contrats partagés et dépendances. N'écris aucun code.",
      "Utilise d'abord .pulsesdeck/code-graph.json (ou `node scripts/code-graph.mjs --around <fichier> --ticket-block`) pour renseigner dans chaque cycle une section « ## Périmètre & Proximité » (P1 Direct, P2 Impact, P3 Périphérie, À créer).",
      "Ne lance aucun cycle. Termine par « Prochaine étape : lancer le cycle <id du premier cycle sans dépendance> ».",
    );
  } else if (ticket.type === "cycle") {
    if (!children.length) {
      out.push(
        "Aucune pulse : découpe le cycle en pulses (tickets type=pulse) avec contrats partagés et dépendances. N'écris aucun code.",
        "Pour chaque pulse, renseigne « ## Périmètre & Proximité » (P1 Direct, P2 Impact, P3 Périphérie, À créer) à partir de .pulsesdeck/code-graph.json afin d'éviter toute ré-exploration.",
        "Arrête-toi après le plan : n'exécute aucune pulse.",
        `Termine par « Prochaine étape : lancer le cycle ${ticket.id} ».`,
      );
    } else {
      out.push(`Pulses du cycle :\n${children.map((c) => `- ${c.id} ${c.title} — ${STATUS_LABELS[c.status]}`).join("\n")}`);
      out.push(
        wf === "wf-pulse"
          ? "Exécute les pulses non terminées une par une, sans parallélisme."
          : `Exécute les pulses non terminées, ${max} pulse${max > 1 ? "s" : ""} maximum en parallèle à la fois (limite stricte du projet : coupe les vagues plus grandes).`,
      );
    }
    out.push("Respecte les « Points critiques » de la description du cycle.");
  } else {
    out.push(
      "Lis en priorité les fichiers P1 (à modifier) et les contrats P2 (impactés) de la section « Périmètre & Proximité » du ticket (ou interroge `node scripts/code-graph.mjs --around <fichier>`) au lieu de scanner tout le dépôt.",
    );
    if (!wf) {
      out.push("Réalise uniquement cette tâche, sans déborder sur les suivantes du plan.", "Appuie-toi sur le code existant du dépôt et ses conventions.");
    }
  }
  if (wf) {
    out.unshift(`Exécute ce ticket avec le workflow /${wf}, en suivant ses étapes.`);
    if (wf === "wf-debug") out.push("Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.");
    out.push("La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.");
  } else out.push("Termine par un résumé court : ce qui a été fait, fichiers modifiés, points à vérifier, ce qui reste.");
  return out;
}
