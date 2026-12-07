import { computeDriftAuditReport, computeProjectWip, computePulseAlerts, computePulseSpan } from "./pulseEngine";
import type { Project, ProjectSkill, PulseRitualType, Settings, Ticket } from "./types";
import { STATUS_LABELS } from "./types";
import { askAi, projectCwd } from "./vault";

export interface MeetingActionItem {
  id: string;
  label: string;
  priority: "high" | "medium" | "low";
  done: boolean;
}

export interface MeetingBrief {
  type: PulseRitualType;
  label: string;
  participants: string;
  summary: string;
  markdownDoc: string;
  analysis: string[];
  actions: MeetingActionItem[];
}

export const MEETING_META: Record<PulseRitualType, { label: string; participants: string; purpose: string }> = {
  PHASE_CALIBRATION: {
    label: "1. Phase Calibration",
    participants: "Product / Tech Lead + Calibrator",
    purpose: "Fixer l'intention, l'Appetite, l'Indice de Friction (1–5) et découper en Cycles.",
  },
  PULSE_SHAPING: {
    label: "2. Pulse Shaping",
    participants: "Tech Lead / Dev + Calibrator",
    purpose: "Verrouiller les contrats techniques, sélectionner les Skills et calibrer les Pulses.",
  },
  PULSE_DIGEST: {
    label: "3. Pulse Digest",
    participants: "Équipe / Pilotage (Chronicler)",
    purpose: "Lire l'état réel des graphes, les retries consommés et le Loop Drift en < 90s.",
  },
  GATE_REVIEW: {
    label: "4. Gate Review",
    participants: "Dev / Reviewer + Sentinel / Chronicler",
    purpose: "Inspecter les preuves, valider les tests/diffs et décider : GO, PATCH ou RECALIBRATE.",
  },
  DRIFT_AUDIT: {
    label: "5. Drift Audit",
    participants: "Équipe / Pilotage + Chronicler",
    purpose: "Analyser les boucles/retries et mettre à jour les Skills et Prompts du projet.",
  },
};

export interface PrepareMeetingInput {
  type: PulseRitualType;
  project: Project;
  feature?: Ticket | null;
  cycle?: Ticket | null;
  tickets: Ticket[];
  skills: ProjectSkill[];
}

/**
 * Prépare la documentation Markdown, l'analyse factuelle et les actions à mener
 * pour un des 5 rituels/meetings PULSE à partir de l'état réel du projet.
 */
export function prepareMeetingBrief(input: PrepareMeetingInput): MeetingBrief {
  const { type, project, tickets, skills } = input;
  const meta = MEETING_META[type];
  const today = new Date().toISOString().slice(0, 10);
  const features = tickets.filter((t) => t.type === "feature");
  const feature = input.feature ?? features[0] ?? null;

  const featureCycles = feature
    ? tickets.filter((t) => t.type === "cycle" && t.parent === feature.id).sort((a, b) => a.order - b.order)
    : [];
  const cycle = input.cycle ?? featureCycles[0] ?? null;
  const cycleIds = new Set(featureCycles.map((c) => c.id));
  const featurePulses = tickets.filter((t) => (t.type === "pulse" || t.type === "bug") && t.parent && cycleIds.has(t.parent));
  const cyclePulses = cycle ? featurePulses.filter((p) => p.parent === cycle.id).sort((a, b) => a.order - b.order) : [];

  const span = feature ? computePulseSpan({ feature, cycles: featureCycles, pulses: featurePulses, skills }) : null;
  const wip = computeProjectWip(project, tickets);
  const alerts = computePulseAlerts(tickets, skills, project);

  const analysis: string[] = [];
  const actions: MeetingActionItem[] = [];
  let markdownDoc = "";
  let summary = "";

  if (type === "PHASE_CALIBRATION") {
    const fId = feature?.id ?? "FEATURE";
    const fTitle = feature?.title ?? "Nouvelle Feature";
    const friction = feature?.frictionScore ?? 2;
    const appetite = feature?.appetiteMaxCycles ?? (featureCycles.length || 3);
    const cycleLines = featureCycles.length
      ? featureCycles.map((c, i) => `${i + 1}. **${c.id} — ${c.title}** | Gate : ${c.gateStatus ?? "PENDING"}`).join("\n")
      : "1. **Cycle 1 — À définir** | Gate : PENDING";

    markdownDoc = [
      `# [${fId}] ${fTitle}`,
      `- **Date :** ${today}`,
      `- **Indice de Friction :** F${friction} (×${span?.frictionMultiplier ?? 1.2})`,
      `- **Appetite & Circuit Breaker :** Max ${appetite} Cycles`,
      `- **Projected Span Global :** ~${span?.agentMinutes ?? 0}m Agent Compute / ~${span?.humanMinutes ?? 0}m Human Attention`,
      "",
      "## Intention & Description",
      feature?.body.trim() || "(à compléter)",
      "",
      "## Découpage en Cycles",
      cycleLines,
    ].join("\n");

    analysis.push(
      `Feature ${fId} calibrée en Friction F${friction} avec ${featureCycles.length} cycle(s) pour un appetite de ${appetite}.`,
      `Projection initiale : ${span?.agentInitialMinutes ?? 0} min Agent Compute et ${span?.humanMinutes ?? 0} min d'attention humaine.`,
    );
    if (!featureCycles.length) {
      actions.push({ id: "cal-split", label: "Découper la Feature en Cycles ordonnés (✨ Découper)", priority: "high", done: false });
    }
    if (span?.appetiteExceeded) {
      actions.push({ id: "cal-appetite", label: `Réduire le périmètre (${featureCycles.length} > ${appetite} cycles) ou relever l'Appetite`, priority: "high", done: false });
    }
    actions.push({ id: "cal-skills", label: "Associer les Skills pertinents du registre avant le Pulse Shaping", priority: "medium", done: false });
    summary = `Calibration ${fId} : F${friction}, ${featureCycles.length} cycle(s), ~${span?.agentMinutes ?? 0}m Agent / ~${span?.humanMinutes ?? 0}m Humain.`;
  } else if (type === "PULSE_SHAPING") {
    const cId = cycle?.id ?? "CYCLE";
    const cTitle = cycle?.title ?? "Cycle";
    const missingContracts = cyclePulses.filter((p) => !p.promptContract?.doneCriteria?.trim());
    const usedSkills = Array.from(new Set(cyclePulses.flatMap((p) => p.skillIds ?? [])));
    const rows = cyclePulses.length
      ? cyclePulses
          .map(
            (p) =>
              `| ${p.id} | ${p.title} | ${p.weight ?? "STANDARD"} | ${p.executionMode ?? "AUTOPILOT"} | ${(p.skillIds ?? []).join(", ") || "—"} | ${p.promptContract?.doneCriteria || "⚠ À définir"} |`,
          )
          .join("\n")
      : "| — | Aucun pulse | — | — | — | — |";

    markdownDoc = [
      `# Cycle ${cId} : ${cTitle}`,
      `- **Feature parente :** ${feature?.id ?? "—"}`,
      `- **Skills injectés :** ${usedSkills.length ? usedSkills.map((s) => `\`${s}\``).join(", ") : "(aucun)"}`,
      `- **Budget de Retries (Circuit Breaker) :** ${cycle?.retryBudget ?? 5} retries max`,
      `- **Temps de Gate estimé :** ${cycle?.humanReviewMinutes ?? 20} min`,
      "",
      "## Liste des Pulses (Contrats atomiques)",
      "| ID | Titre | Mass | Mode | Skills | Critère de sortie |",
      "| :--- | :--- | :--- | :--- | :--- | :--- |",
      rows,
    ].join("\n");

    analysis.push(
      `${cyclePulses.length} pulse(s) dans ${cId}, ${missingContracts.length} sans critère de sortie (promptContract).`,
      `Skills actifs : ${usedSkills.length ? usedSkills.join(", ") : "aucun skill attaché"}.`,
    );
    if (missingContracts.length) {
      actions.push({
        id: "shape-contracts",
        label: `Compléter le promptContract de ${missingContracts.map((p) => p.id).join(", ")}`,
        priority: "high",
        done: false,
      });
    }
    if (!usedSkills.length) {
      actions.push({ id: "shape-skills", label: "Attacher au moins un Skill vérifié aux pulses du Cycle", priority: "medium", done: false });
    }
    actions.push({ id: "shape-flow", label: `Passer ${cId} en statut IN_FLOW une fois les contrats verrouillés`, priority: "low", done: false });
    summary = `Shaping ${cId} : ${cyclePulses.length} pulse(s), ${missingContracts.length} contrat(s) à compléter.`;
  } else if (type === "PULSE_DIGEST") {
    const allPulses = tickets.filter((t) => t.type === "pulse" || t.type === "bug");
    const firstTry = allPulses.filter((p) => p.status === "done" && (p.retryCount ?? 0) === 0);
    const afterRetry = allPulses.filter((p) => p.status === "done" && (p.retryCount ?? 0) > 0);
    const inProgress = allPulses.filter((p) => p.status === "running" || p.status === "testing");
    const relevantAlerts = alerts.filter((a) => a.severity === "alert" || a.kind === "GATE_READY");

    markdownDoc = [
      `## ⚡ Pulse Digest — ${project.name} | ${today}`,
      `**WIP :** Autopilot ${wip.activeAutopilotCycles}/${wip.maxParallelAutopilotCycles} · Co-pilot ${wip.activeCopilotCycles}/${wip.maxParallelCopilotCycles}`,
      feature && span
        ? `**Feature focus :** \`${feature.id}\` (F${span.frictionScore}) · Span ${span.agentMinutes}m (init ${span.agentInitialMinutes}m, dérive ${span.driftMinutes >= 0 ? `+${span.driftMinutes}m` : `${span.driftMinutes}m`})`
        : "",
      "",
      "### 1. Pulses consolidés",
      `* ✅ **Passés du 1er coup :** ${firstTry.map((p) => p.id).join(", ") || "aucun"}`,
      `* 🔄 **Passés après retry :** ${afterRetry.map((p) => `${p.id} (${p.retryCount})`).join(", ") || "aucun"}`,
      `* ⏳ **En cours :** ${inProgress.map((p) => `${p.id} [${STATUS_LABELS[p.status]}]`).join(", ") || "aucun"}`,
      "",
      "### 2. Alertes & Décisions humaines",
      relevantAlerts.length
        ? relevantAlerts.map((a) => `* ${a.severity === "alert" ? "⚠️" : "🚦"} **${a.title}** : ${a.detail}`).join("\n")
        : "* Aucune action humaine bloquante — flux nominal.",
    ]
      .filter(Boolean)
      .join("\n");

    analysis.push(
      `${firstTry.length} pulse(s) validé(s) du 1er coup, ${afterRetry.length} après retry, ${inProgress.length} en cours.`,
      `${relevantAlerts.length} alerte(s) / gate(s) en attente d'attention humaine.`,
    );
    for (const a of relevantAlerts.slice(0, 4)) {
      actions.push({ id: `dig-${a.id}`, label: `${a.title} — ${a.detail}`, priority: a.severity === "alert" ? "high" : "medium", done: false });
    }
    if (!actions.length) {
      actions.push({ id: "dig-ok", label: "Flux nominal : poursuivre l'exécution Autopilot", priority: "low", done: false });
    }
    summary = `Digest ${today} : ${firstTry.length + afterRetry.length} terminés, ${inProgress.length} en cours, ${relevantAlerts.length} alerte(s)/gate(s).`;
  } else if (type === "GATE_REVIEW") {
    const cId = cycle?.id ?? "CYCLE";
    const cIdx = featureCycles.findIndex((c) => c.id === cId);
    const cSpan = cIdx >= 0 && span ? span.cycles[cIdx] : null;
    const doneCount = cyclePulses.filter((p) => p.status === "done").length;

    markdownDoc = [
      `## 🚦 Gate Review — \`${cId} : ${cycle?.title ?? ""}\``,
      `**Feature :** ${feature?.id ?? "—"} | **Date :** ${today}`,
      "",
      "### 1. Bilan d'exécution du Cycle",
      `* **Pulses :** ${doneCount}/${cyclePulses.length} validés | **Retries totaux :** ${cSpan?.retriesUsed ?? 0} / ${cSpan?.retryBudget ?? 5}`,
      `* **Agent Compute :** ${cSpan?.agentMinutes ?? 0} min *(estimé : ${cSpan?.agentInitialMinutes ?? 0} min)*`,
      `* **Attention Humaine :** ${cSpan?.humanMinutes ?? 20} min`,
      "",
      "### 2. Décision de Gate",
      "* [ ] **🟢 GO** — Cycle validé. Ouverture du Cycle suivant.",
      "* [ ] **🟡 PATCH** — Micro-pulse correctif ciblé.",
      "* [ ] **🔴 RECALIBRATE** — Revoir la Friction et le découpage.",
    ].join("\n");

    analysis.push(
      `Cycle ${cId} : ${doneCount}/${cyclePulses.length} pulses terminés, ${cSpan?.retriesUsed ?? 0}/${cSpan?.retryBudget ?? 5} retries.`,
      cSpan?.circuitBreakerTripped
        ? "Circuit Breaker déclenché : recommandation RECALIBRATE ou PATCH."
        : doneCount === cyclePulses.length && cyclePulses.length > 0
          ? "Tous les pulses sont verts : recommandation GO."
          : "Pulses encore incomplets avant clôture de Gate.",
    );
    if (cSpan?.circuitBreakerTripped) {
      actions.push({ id: "gate-recal", label: `Décider RECALIBRATE ou PATCH sur ${cId}`, priority: "high", done: false });
    } else if (doneCount === cyclePulses.length && cyclePulses.length > 0) {
      actions.push({ id: "gate-go", label: `Valider la Gate Review (${cId}) en GO pour débloquer le Cycle suivant`, priority: "high", done: false });
    } else {
      actions.push({ id: "gate-finish", label: `Terminer les ${cyclePulses.length - doneCount} pulse(s) restant(s) avant la Gate`, priority: "medium", done: false });
    }
    summary = `Gate ${cId} : ${doneCount}/${cyclePulses.length} pulses, ${cSpan?.retriesUsed ?? 0}/${cSpan?.retryBudget ?? 5} retries.`;
  } else {
    // DRIFT_AUDIT
    const audit = feature
      ? computeDriftAuditReport({ feature, cycles: featureCycles, pulses: featurePulses, skills })
      : null;

    markdownDoc = [
      `## 🔍 Drift Audit — ${feature?.id ?? project.name} | ${today}`,
      `- **Retries cumulés :** ${audit?.totalRetries ?? 0}`,
      `- **Dérive totale :** ${audit ? (audit.totalDriftMinutes >= 0 ? `+${audit.totalDriftMinutes}m` : `${audit.totalDriftMinutes}m`) : "0m"}`,
      `- **Circuit Breaker :** ${audit?.circuitBreakerTripped ? "Déclenché" : "Nominal"}`,
      "",
      "### Pulses à plus fort taux de retry",
      audit?.topRetryPulses.length
        ? audit.topRetryPulses.map((p) => `- **${p.pulseId}** (${p.cycleId}) : ${p.retryCount} retry(s) — ${p.title}`).join("\n")
        : "- Aucun retry enregistré.",
      "",
      "### Skills à capitaliser",
      audit?.skillFindings.length
        ? audit.skillFindings.map((s) => `- \`${s.slug}\` : ${s.usageCount} usage(s), ${s.totalRetries} retry(s) (moy. ${s.avgRetryRate})`).join("\n")
        : "- Aucun skill lié aux pulses.",
    ].join("\n");

    analysis.push(
      `Audit de ${feature?.id ?? project.name} : ${audit?.totalRetries ?? 0} retry(s) cumulés, dérive ${audit?.totalDriftMinutes ?? 0} min.`,
      `${audit?.topRetryPulses.length ?? 0} pulse(s) avec retries identifié(s).`,
    );
    if (audit?.skillFindings.length) {
      actions.push({
        id: "audit-cap",
        label: `Capitaliser les leçons dans \`${audit.skillFindings[0].slug}\` et promouvoir en VERIFIED`,
        priority: "high",
        done: false,
      });
    }
    if (audit?.circuitBreakerTripped) {
      actions.push({ id: "audit-fric", label: "Revoir l'Indice de Friction de la Feature à la hausse", priority: "high", done: false });
    }
    actions.push({ id: "audit-save", label: "Archiver le Drift Audit dans les rituels du projet", priority: "medium", done: false });
    summary = `Drift Audit ${feature?.id ?? project.name} : ${audit?.totalRetries ?? 0} retry(s), ${audit?.skillFindings.length ?? 0} skill(s) analysé(s).`;
  }

  return {
    type,
    label: meta.label,
    participants: meta.participants,
    summary,
    markdownDoc,
    analysis,
    actions,
  };
}

export interface AiMeetingAnalysis {
  summary: string;
  analysis: string[];
  actions: string[];
}

/** Construit le prompt pur de Chronicler pour analyser la documentation d'un meeting PULSE. */
export function buildMeetingAnalysisPrompt(
  type: PulseRitualType,
  markdownDoc: string,
  project: Project,
): string {
  const meta = MEETING_META[type];
  return `Tu es **Chronicler**, l'agent de synthèse et d'observabilité PULSE pour le projet **${project.name}**.
On prépare le meeting : **${meta.label}** (${meta.purpose}).

Voici la documentation préparée :
${markdownDoc}

Produis :
1. Un résumé exécutif court (< 3 phrases, factuel, zéro blabla).
2. 2 à 4 points d'analyse concrets (risques, dérives, goulots).
3. 2 à 4 actions prioritaires à mener.

Réponds UNIQUEMENT avec un objet JSON valide :
{"summary": "...", "analysis": ["..."], "actions": ["..."]}`;
}

/**
 * Demande à Chronicler / Calibrator (IA) d'analyser la documentation préparée
 * pour un meeting PULSE et de proposer un résumé + des actions concrètes.
 */
export async function analyzeMeetingWithAi(
  type: PulseRitualType,
  markdownDoc: string,
  project: Project,
  settings: Settings,
): Promise<AiMeetingAnalysis> {
  const prompt = buildMeetingAnalysisPrompt(type, markdownDoc, project);

  const out = await askAi(projectCwd(project), prompt, settings);
  const fenced = out.match(/```(?:json)?\s*([\s\S]*?)```/);
  const src = fenced ? fenced[1] : out;
  const start = src.indexOf("{");
  const end = src.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("Réponse IA invalide : " + out);
  const d = JSON.parse(src.slice(start, end + 1)) as Record<string, unknown>;
  return {
    summary: String(d.summary ?? "").trim(),
    analysis: Array.isArray(d.analysis) ? d.analysis.map(String).filter(Boolean) : [],
    actions: Array.isArray(d.actions) ? d.actions.map(String).filter(Boolean) : [],
  };
}
