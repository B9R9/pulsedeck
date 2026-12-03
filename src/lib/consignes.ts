import type { Project, Settings, Ticket } from "./types";
import { MAX_PARALLEL_PULSES } from "./workflow";
import { resolvePrompt } from "./promptsConfig";

/** Lignes du bloc de consignes injecté selon le type du ticket et son workflow. children = enfants directs triés. */
export function consignes(
  ticket: Ticket,
  wf: string | null,
  children: Ticket[],
  max = MAX_PARALLEL_PULSES,
  project?: Project | null,
  settings?: Settings | null,
): string[] {
  const out: string[] = [];
  if (ticket.type === "feature") {
    out.push(resolvePrompt("session_feature", project, settings, { ticketId: ticket.id }));
  } else if (ticket.type === "cycle") {
    if (!children.length) {
      out.push(resolvePrompt("session_cycle_plan", project, settings, { ticketId: ticket.id }));
    } else {
      out.push(resolvePrompt("session_cycle_run", project, settings, { ticketId: ticket.id, maxParallel: wf === "wf-pulse" ? 1 : max }));
    }
  } else {
    out.push(resolvePrompt(ticket.type === "bug" ? "session_bug" : "session_pulse", project, settings, { ticketId: ticket.id }));
    if (!wf) {
      out.push("Réalise uniquement cette tâche, sans déborder sur les suivantes du plan.", "Appuie-toi sur le code existant du dépôt et ses conventions.");
    }
  }
  if (wf) {
    if (wf === "wf-debug") out.push("Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.");
    out.push("La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.");
  } else out.push("Termine par un résumé court : ce qui a été fait, fichiers modifiés, points à vérifier, ce qui reste.");
  return out;
}
