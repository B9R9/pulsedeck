import type { Project, Ticket } from "./types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS } from "./types";
import { linkedBrainNotes, projectCwd } from "./vault";
import { workflowFor } from "./workflow";

const section = (title: string, body: string) => (body.trim() ? `## ${title}\n\n${body.trim()}\n\n` : "");

const key = (t: Ticket) => `pulsedeck.prompt.${t.project}.${t.id}`;
/** Prompt modifié à la main pour ce ticket (null = prompt généré). ponytail: localStorage, pas dans le CSV. */
export const getPromptOverride = (t: Ticket): string | null => {
  try { return localStorage.getItem(key(t)); } catch { return null; }
};
export const setPromptOverride = (t: Ticket, v: string | null) => {
  try { if (v === null) localStorage.removeItem(key(t)); else localStorage.setItem(key(t), v); } catch { /* ignore */ }
};

/** Prompt réellement envoyé : celui modifié par l'utilisateur, sinon le prompt généré. */
export async function buildSessionPrompt(project: Project, all: Ticket[], ticket: Ticket): Promise<string> {
  return getPromptOverride(ticket) ?? generateSessionPrompt(project, all, ticket);
}

/** Construit le prompt injecté dans la session Claude Code pour un ticket. */
export async function generateSessionPrompt(project: Project, all: Ticket[], ticket: Ticket): Promise<string> {
  const byId = new Map(all.map((t) => [t.id, t]));
  const chain: Ticket[] = [];
  for (let cur: Ticket | undefined = ticket; cur; cur = cur.parent ? byId.get(cur.parent) : undefined) {
    chain.unshift(cur);
  }
  const feature = chain.find((t) => t.type === "feature");
  const cycle = chain.find((t) => t.type === "cycle");

  let p = `Tu travailles sur le projet « ${project.name} » dans le dossier ${projectCwd(project)}.\n`;
  p += `Ta tâche : ${ticket.type} ${ticket.id} « ${ticket.title} »`;
  if (cycle && cycle !== ticket) p += `, dans le cycle ${cycle.id} « ${cycle.title} »`;
  if (feature && feature !== ticket) p += ` de la feature ${feature.id} « ${feature.title} »`;
  p += ".\n\n";

  p += section("Contexte du projet", project.body);
  if (feature && feature !== ticket) p += section(`Feature ${feature.id} — ${feature.title}`, feature.body);
  if (cycle && cycle !== ticket) {
    const siblings = all.filter((t) => t.parent === cycle.id).sort((a, b) => a.order - b.order);
    const plan = siblings
      .map((s) => `${s.order}. ${s.id} ${s.title} — ${STATUS_LABELS[s.status]}${s.id === ticket.id ? "  ← toi" : ""}`)
      .join("\n");
    p += section(`Cycle ${cycle.id} — ${cycle.title}`, `${cycle.body}\n\nPlan du cycle :\n${plan}`);
  }
  p += section(`${ticket.id} — ${ticket.title} (ta tâche)`, ticket.body || "(pas de description)");

  const links = LINK_TYPES.flatMap((lt) =>
    (ticket.links[lt] ?? []).map((id) => {
      const t = byId.get(id);
      return `- ${LINK_LABELS[lt]} ${id}${t ? ` « ${t.title} » (${STATUS_LABELS[t.status]})` : ""}`;
    }),
  ).join("\n");
  p += section("Liens", links);

  const notes = await linkedBrainNotes(chain.map((t) => t.body).concat(project.body));
  for (const n of notes) p += section(`Note du cerveau : ${n.name}`, n.content);

  const wf = workflowFor(project, ticket);
  if (wf) {
    p += section(
      "Consignes PulseDeck",
      [
        `Exécute ce ticket avec le workflow /${wf}, en suivant ses étapes.`,
        ...(wf === "wf-debug" ? ["Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé."] : []),
        "La validation humaine finale (HITL) se fait dans PulseDeck après la session : termine par ton rapport HITL, sans attendre de réponse.",
        "Ne commit pas et ne push pas.",
      ].join("\n"),
    );
    // Le prompt commence par la commande du workflow pour que Claude Code la déclenche.
    return `/${wf} ${p}`;
  }
  p += section(
    "Consignes",
    [
      "Réalise uniquement cette tâche, sans déborder sur les suivantes du plan.",
      "Appuie-toi sur le code existant du dépôt et ses conventions.",
      "Termine par un résumé court : ce qui a été fait, fichiers modifiés, points à vérifier, ce qui reste.",
    ].join("\n"),
  );
  return p;
}
