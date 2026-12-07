import type { Project, PromptTrigger, Settings, Ticket } from "./types";
import { MAX_PARALLEL_PULSES } from "./workflow";
import { overridePromptFor, resolvePrompt } from "./promptsConfig";

function consignesTriggerFor(ticket: Ticket, childrenCount: number): PromptTrigger {
  if (ticket.type === "flow") return "session_flow";
  if (ticket.type === "feature") return "session_feature";
  if (ticket.type === "cycle") return childrenCount ? "session_cycle_run" : "session_cycle_plan";
  if (ticket.type === "bug") return "session_bug";
  return "session_pulse";
}

/** Lignes du bloc de consignes injecté en mode repli selon le type du ticket et son workflow. */
export function consignes(
  ticket: Ticket,
  wf: string | null,
  children: Ticket[],
  max = MAX_PARALLEL_PULSES,
  project?: Project | null,
  settings?: Settings | null,
): string[] {
  const out: string[] = [];
  const trigger = consignesTriggerFor(ticket, children.length);
  const hasOverride = !!overridePromptFor(trigger, project, settings);
  if (hasOverride) {
    const text = resolvePrompt(trigger, project, settings, {
      ticketId: ticket.id,
      maxParallel: wf === "wf-pulse" ? 1 : max,
    });
    const cleaned = text.replace(/\{\{\w+\}\}/g, "").trim();
    if (cleaned) out.push(cleaned);
  }
  if (ticket.type !== "flow" && ticket.type !== "feature" && ticket.type !== "cycle" && !wf) {
    out.push("Réalise uniquement cette tâche, sans déborder sur les suivantes du plan.", "Appuie-toi sur le code existant du dépôt et ses conventions.");
  }
  if (wf) {
    if (wf === "wf-debug") out.push("Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé.");
    out.push("La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.");
  } else out.push("Termine par un résumé court : ce qui a été fait, fichiers modifiés, points à vérifier, ce qui reste.");
  return out;
}
