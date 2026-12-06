import type { Project, ProjectSkill, PromptTrigger, Settings, Ticket } from "./types";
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
      `- **Colonnes CSV** : \`id,type,parent,title,description,status,order,links,cause,workflow,created,updated,pulse_friction,pulse_appetite,pulse_horizon,pulse_review_min,pulse_retry_budget,pulse_cb_tripped,pulse_gate_status,pulse_weight,pulse_mode,pulse_skills,pulse_retries,pulse_duration_s,pulse_contract\``,
      `- **Valeurs attendues (${childType})** : \`type=${childType}\`, \`parent=${ticket.id}\`, \`status=todo\`, \`workflow=${childWf}\`, \`links\` au format \`depends_on:<id>\` séparés par \`;\``,
    );
  }
  lines.push(`- **Skills PULSE** : \`.pulsesdeck/skills.json\``);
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

/**
 * Assemble le contexte d'exécution PULSE dans l'ordre strict :
 * [1. System Role: Executor]
 * [2. Active Skills: instructions_md des skill_ids attachés]
 * [3. Minimal Context: context_files du prompt_contract]
 * [4. Pulse Objective & Constraints + Done Criteria]
 */
export function assemblePulseExecutionContext(ticket: Ticket, skills: ProjectSkill[]): string {
  const attachedIds = new Set(ticket.skillIds ?? []);
  const activeSkills = skills.filter((s) => attachedIds.has(s.id) || attachedIds.has(s.slug));
  const contract = ticket.promptContract;
  if (!activeSkills.length && !contract) return "";

  const blocks: string[] = [];

  blocks.push(
    [
      "### [1. System Role: Executor]",
      `Tu exécutes le ticket atomique \`${ticket.id}\` (${ticket.title}) en mode \`${ticket.executionMode ?? "AUTOPILOT"}\` (poids \`${ticket.weight ?? "STANDARD"}\`).`,
      "Respecte strictement le périmètre de fichiers autorisés et les critères de sortie ci-dessous.",
    ].join("\n"),
  );

  if (activeSkills.length) {
    const skillLines = activeSkills.map((s) => {
      const patterns = s.allowedFilePatterns.length ? `\n- Périmètre autorisé : \`${s.allowedFilePatterns.join("`, `")}\`` : "";
      const verify = s.verificationCommand ? `\n- Commande de vérification : \`${s.verificationCommand}\`` : "";
      return `#### Skill \`${s.slug}\` (${s.maturity})${patterns}${verify}\n\n${s.instructionsMd.trim()}`;
    });
    blocks.push(`### [2. Active Skills]\n\n${skillLines.join("\n\n")}`);
  }

  if (contract?.contextFiles.length) {
    blocks.push(
      `### [3. Minimal Context — Fichiers autorisés]\n\n${contract.contextFiles.map((f) => `- \`${f}\``).join("\n")}`,
    );
  }

  if (contract && (contract.objective || contract.constraints.length || contract.doneCriteria)) {
    const parts = ["### [4. Pulse Objective, Constraints & Done Criteria]"];
    if (contract.objective) parts.push(`- **Objectif :** ${contract.objective}`);
    if (contract.constraints.length) {
      parts.push(`- **Contraintes strictes :**\n${contract.constraints.map((c) => `  - ${c}`).join("\n")}`);
    }
    if (contract.doneCriteria) parts.push(`- **Critère de sortie (Done Criteria) :** \`${contract.doneCriteria}\``);
    blocks.push(parts.join("\n"));
  }

  return section("Contexte d'Exécution PULSE", blocks.join("\n\n")).trimEnd();
}

/** Prompt réellement envoyé : celui modifié par l'utilisateur, sinon le prompt généré. */
export async function buildSessionPrompt(
  project: Project,
  all: Ticket[],
  ticket: Ticket,
  settings?: Settings | null,
  skills?: ProjectSkill[],
): Promise<string> {
  return getPromptOverride(ticket) ?? generateSessionPrompt(project, all, ticket, settings, skills);
}

function sessionTriggerFor(ticket: Ticket, childrenCount: number): PromptTrigger {
  if (ticket.type === "feature") return "session_feature";
  if (ticket.type === "cycle") return childrenCount ? "session_cycle_run" : "session_cycle_plan";
  return ticket.type === "bug" ? "session_bug" : "session_pulse";
}

/** Construit le prompt injecté dans la session Claude Code pour un ticket. */
export async function generateSessionPrompt(
  project: Project,
  all: Ticket[],
  ticket: Ticket,
  settings?: Settings | null,
  skills: ProjectSkill[] = [],
): Promise<string> {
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

  const fjUrl = (project.forgejoUrl || settings?.forgejoUrl || "http://localhost:3000").trim().replace(/\/+$/, "");
  const fjRepos = project.forgejoRepos?.filter(Boolean) ?? [];
  const forgejoSection = fjRepos.length
    ? [
        "### Dépôts Forgejo du projet (multi-dépôts)",
        `- Instance Forgejo : ${fjUrl}`,
        ...fjRepos.map((r) => `- \`${r}\` → \`${fjUrl}/${r}.git\``),
        "- Règle de push :",
        "  - Si ta tâche concerne le dépôt principal lié à ce dossier (`git remote get-url forgejo`), commite et pousse normalement (`git push forgejo <branche>`).",
        "  - Si ta tâche concerne un **autre dépôt** du projet (ex. documentation, module auth, etc.), **ne modifie jamais** le remote `forgejo` de ce dossier et n'y pousse pas son historique. Utilise l'outil backend PulseDeck **`forgejo_publish`** (via MCP `forgejo_publish`, ou `POST http://127.0.0.1:<port>/mcp/rpc` en lisant `~/.pulsedeck-runtime.json` avec `{ \"method\": \"forgejo_publish\", \"params\": { \"targetRepo\": \"owner/repo\", \"branch\": \"...\", \"commitMessage\": \"...\", \"files\": [{ \"path\": \"...\", \"content\": \"...\" }], \"prTitle\": \"...\" } }`). Le backend PulseDeck gère le clone persistant, l'authentification, le commit, le push et la PR automatiquement.",
      ].join("\n")
    : "";

  const projectContextBody = [project.body.trim(), forgejoSection].filter(Boolean).join("\n\n");
  const projectContextSection = section("Contexte du projet", projectContextBody).trimEnd();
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

  const taskBody = [ticket.body || "(pas de description)", assemblePulseExecutionContext(ticket, skills)].filter(Boolean).join("\n\n");
  const taskSection = section(`${ticket.id} — ${ticket.title} (ta tâche)`, taskBody).trimEnd();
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
