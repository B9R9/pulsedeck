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
    out.push(...resolvePrompt("session_consigne_no_wf", project, settings).split("\n").filter(Boolean));
  }
  if (wf) {
    if (wf === "wf-debug") out.push(resolvePrompt("session_debug_note", project, settings));
    out.push(resolvePrompt("session_consigne_hitl", project, settings));
  } else out.push(resolvePrompt("session_consigne_summary", project, settings));
  return out;
}
