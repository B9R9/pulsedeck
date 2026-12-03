import type { Project, PromptTrigger, Settings, Ticket } from "./types";
import { LINK_LABELS, LINK_TYPES, STATUS_LABELS } from "./types";
import { linkedBrainNotes, projectCwd } from "./vault";
import { consignes } from "./consignes";
import { resolvePrompt } from "./promptsConfig";
import { resolvePromptProximity } from "./proximity";
import { MAX_PARALLEL_PULSES, workflowFor } from "./workflow";

const section = (title: string, body: string) => (body.trim() ? `## ${title}\n\n${body.trim()}\n\n` : "");

/** Calcule le prochain ID libre (ex. `cycle-4`, `pulse-7`) en respectant le préfixe du projet. */
function nextIdFor(all: Ticket[], project: Project, childType: "cycle" | "pulse"): string {
  const prefix = (project.ticketCodes?.[childType]?.trim() || childType).toLowerCase();
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d+)$`, "i");
  let max = 0;
  for (const t of all) {
    const m = t.id.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${max + 1}`;
}

/** Section `## Documentation` regroupant les notes liées (extensible aux futures sources de doc). */
function buildDocumentationSection(notes: { name: string; content: string }[]): string {
  if (!notes.length) return "";
  const body = notes.map((n) => `### Note : ${n.name}\n\n${n.content.trim()}`).join("\n\n");
  return section("Documentation", body);
}

/** Section listant les enfants existants (cycles d'une feature, pulses d'un cycle) + prochain ID libre. */
function childrenSection(all: Ticket[], ticket: Ticket, children: Ticket[], project: Project): string {
  if (ticket.type !== "feature" && ticket.type !== "cycle") return "";
  const isFeature = ticket.type === "feature";
  const childType = isFeature ? "cycle" : "pulse";
  const emptyLabel = isFeature ? "*(aucun cycle existant)*" : "*(aucune pulse existante)*";
  const lines = children.length
    ? children.map((c) => {
        const deps = c.links.depends_on?.length ? ` (depends_on: ${c.links.depends_on.join(", ")})` : "";
        return `- ${c.id} — ${c.title} [${STATUS_LABELS[c.status]}]${deps}`;
      })
    : [`- ${emptyLabel}`];
  lines.push("", `Prochain ID libre suggéré : \`${nextIdFor(all, project, childType)}\``);
  return section(isFeature ? "Cycles existants & Prochain ID" : "Pulses existantes & Prochain ID", lines.join("\n"));
}

/** Repères fichiers & formats PulseDeck utiles aux workflows (non connus des skills génériques). */
function pulseDeckRefsSection(project: Project, ticket: Ticket): string {
  const csvPath = project.ticketsCsv.trim() || ".pulsesdeck/tickets/tickets.csv";
  const lines = [`- **Fichier tickets** : \`${csvPath}\``];
  if (ticket.type === "feature" || ticket.type === "cycle") {
    const childType = ticket.type === "feature" ? "cycle" : "pulse";
    const childWf = ticket.type === "feature" ? "wf-cycle" : "wf-pulse";
    lines.push(
      `- **Colonnes CSV** : \`id,type,parent,title,description,status,order,links,cause,workflow,created,updated\``,
      `- **Valeurs attendues (${childType})** : \`type=${childType}\`, \`parent=${ticket.id}\`, \`status=todo\`, \`workflow=${childWf}\`, \`links\` au format \`depends_on:<id>\` séparés par \`;\``,
    );
  }
  lines.push(`- **Graphe de code** : \`.pulsesdeck/code-graph.json\` (ou \`node scripts/code-graph.mjs --around <fichier> --ticket-block\`)`);
  return section("Repères techniques PulseDeck", lines.join("\n"));
}

const key = (t: Ticket) => `pulsedeck.prompt.${t.project}.${t.id}`;
/** Prompt modifié à la main pour ce ticket (null = prompt généré). ponytail: localStorage, pas dans le CSV. */
export const getPromptOverride = (t: Ticket): string | null => {
  try { return localStorage.getItem(key(t)); } catch { return null; }
};
export const setPromptOverride = (t: Ticket, v: string | null) => {
  try { if (v === null) localStorage.removeItem(key(t)); else localStorage.setItem(key(t), v); } catch { /* ignore */ }
};

/** Prompt réellement envoyé : celui modifié par l'utilisateur, sinon le prompt généré. */
export async function buildSessionPrompt(project: Project, all: Ticket[], ticket: Ticket, settings?: Settings | null): Promise<string> {
  return getPromptOverride(ticket) ?? generateSessionPrompt(project, all, ticket, settings);
}

function sessionTriggerFor(ticket: Ticket, childrenCount: number): PromptTrigger {
  if (ticket.type === "feature") return "session_feature";
  if (ticket.type === "cycle") return childrenCount ? "session_cycle_run" : "session_cycle_plan";
  return ticket.type === "bug" ? "session_bug" : "session_pulse";
}

/** Construit le prompt injecté dans la session Claude Code pour un ticket. */
export async function generateSessionPrompt(project: Project, all: Ticket[], ticket: Ticket, settings?: Settings | null): Promise<string> {
  const byId = new Map(all.map((t) => [t.id, t]));
  const chain: Ticket[] = [];
  for (let cur: Ticket | undefined = ticket; cur; cur = cur.parent ? byId.get(cur.parent) : undefined) {
    chain.unshift(cur);
  }
  const feature = chain.find((t) => t.type === "feature");
  const cycle = chain.find((t) => t.type === "cycle");
  const children = all.filter((t) => t.parent === ticket.id).sort((x, y) => x.order - y.order);
  const wf = workflowFor(project, ticket);

  let hierarchyContext = "";
  if (cycle && cycle !== ticket) hierarchyContext += `, dans le cycle ${cycle.id} « ${cycle.title} »`;
  if (feature && feature !== ticket) hierarchyContext += ` de la feature ${feature.id} « ${feature.title} »`;

  const projectContextSection = section("Contexte du projet", project.body).trimEnd();
  const parentFeatureSection =
    feature && feature !== ticket ? section(`Feature ${feature.id} — ${feature.title}`, feature.body).trimEnd() : "";

  let parentCycleSection = "";
  if (cycle && cycle !== ticket) {
    const siblings = all.filter((t) => t.parent === cycle.id).sort((a, b) => a.order - b.order);
    const plan = siblings
      .map((s) => `${s.order}. ${s.id} ${s.title} — ${STATUS_LABELS[s.status]}${s.id === ticket.id ? "  ← toi" : ""}`)
      .join("\n");
    parentCycleSection = section(`Cycle ${cycle.id} — ${cycle.title}`, `${cycle.body}\n\nPlan du cycle :\n${plan}`).trimEnd();
  }

  const taskSection = section(`${ticket.id} — ${ticket.title} (ta tâche)`, ticket.body || "(pas de description)").trimEnd();
  const childrenSec = childrenSection(all, ticket, children, project).trimEnd();
  const proximitySection = (await resolvePromptProximity(project, ticket, all, chain.map((t) => t.body).join("\n"))).trimEnd();

  const links = LINK_TYPES.flatMap((lt) =>
    (ticket.links[lt] ?? []).map((id) => {
      const t = byId.get(id);
      return `- ${LINK_LABELS[lt]} ${id}${t ? ` « ${t.title} » (${STATUS_LABELS[t.status]})` : ""}`;
    }),
  ).join("\n");
  const linksSection = section("Liens", links).trimEnd();

  const notes = await linkedBrainNotes(chain.map((t) => t.body).concat(project.body));
  const documentationSection = buildDocumentationSection(notes).trimEnd();

  const csvPath = project.ticketsCsv.trim() || ".pulsesdeck/tickets/tickets.csv";
  const modeNote =
    project.mode === "auto"
      ? `Mode AUTO : va jusqu'au bout — mets à jour le statut dans ${csvPath} (running → testing pendant les vérifications → done une fois validé) et crée la Pull Request si tout est vert (sinon passe à failed avec une note d'échec).`
      : `Mode MANUEL : mets à jour le statut dans ${csvPath} (running → testing avant ton rapport HITL) et attends la validation humaine avant de passer à done ou créer la PR.`;
  const trigger = sessionTriggerFor(ticket, children.length);
  const resolved = resolvePrompt(trigger, project, settings, {
    wfPrefix: wf ? `/${wf} ` : "",
    projectName: project.name,
    cwd: projectCwd(project),
    ticketType: ticket.type,
    ticketId: ticket.id,
    ticketTitle: ticket.title,
    hierarchyContext,
    projectContextSection,
    parentFeatureSection,
    parentCycleSection,
    taskSection,
    childrenSection: childrenSec,
    proximitySection,
    linksSection,
    documentationSection,
    ticketsCsv: csvPath,
    maxParallel: wf === "wf-pulse" ? 1 : project.maxParallel ?? MAX_PARALLEL_PULSES,
    debugNote: wf === "wf-debug" ? "Cause inconnue : diagnostique sans rien modifier, et termine par la cause racine et le correctif proposé." : "",
    modeNote,
  });

  // Modèle complet (éditable dans Réglages → Prompts) : on normalise simplement les lignes vides des sections absentes.
  if (resolved.includes(taskSection) || resolved.includes(project.name)) {
    return resolved.replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  // Rétrocompatibilité si une ancienne surcharge courte (sans {{taskSection}}) est enregistrée.
  const body = [
    `Tu travailles sur le projet « ${project.name} » dans le dossier ${projectCwd(project)}.`,
    `Ta tâche : ${ticket.type} ${ticket.id} « ${ticket.title} »${hierarchyContext}.`,
    "",
    projectContextSection,
    parentFeatureSection,
    parentCycleSection,
    taskSection,
    childrenSec,
    proximitySection,
    linksSection,
    documentationSection,
    pulseDeckRefsSection(project, ticket).trimEnd(),
    section(wf ? "Consignes PulseDeck" : "Consignes", consignes(ticket, wf, children, project.maxParallel, project, settings).join("\n")).trimEnd(),
  ]
    .filter(Boolean)
    .join("\n\n");
  return wf ? `/${wf} ${body}` : body;
}
