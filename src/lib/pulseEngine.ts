import type { AiCallEvent } from "./aiTelemetry";
import type { FrictionScore, Project, ProjectSkill, PulseCalibration, PulseWeight, SessionRecord, Ticket } from "./types";

export const PULSE_WEIGHT_MINUTES: Record<PulseWeight, number> = {
  LIGHT: 5,
  STANDARD: 15,
  HEAVY: 35,
};

export const FRICTION_MULTIPLIER: Record<FrictionScore, number> = {
  1: 1.0,
  2: 1.2,
  3: 1.5,
  4: 1.9,
  5: 2.5,
};

export const VERIFIED_SKILL_FACTOR = 0.9;
export const COPILOT_HUMAN_OVERHEAD_MINUTES = 10;
export const DEFAULT_HUMAN_REVIEW_MINUTES = 20;
export const DEFAULT_RETRY_BUDGET = 5;
export const DEFAULT_MAX_PARALLEL_AUTOPILOT = 2;
export const DEFAULT_MAX_PARALLEL_COPILOT = 1;

export interface PulseSpanItem {
  ticketId: string;
  weight: PulseWeight;
  baseMinutes: number;
  initialMinutes: number;
  projectedMinutes: number;
  humanMinutes: number;
  retryCount: number;
  isDone: boolean;
}

export interface CycleSpan {
  cycleId: string;
  frictionScore: FrictionScore;
  skillFactor: number;
  agentInitialMinutes: number;
  agentMinutes: number;
  humanMinutes: number;
  driftMinutes: number;
  driftRatio: number;
  retriesUsed: number;
  retryBudget: number;
  driftWarning: boolean;
  circuitBreakerTripped: boolean;
  pulses: PulseSpanItem[];
}

export interface WipStatus {
  activeAutopilotCycles: number;
  maxParallelAutopilotCycles: number;
  activeCopilotCycles: number;
  maxParallelCopilotCycles: number;
  autopilotOverLimit: boolean;
  copilotOverLimit: boolean;
}

export interface FeatureSpanResult {
  featureId: string;
  frictionScore: FrictionScore;
  frictionMultiplier: number;
  agentInitialMinutes: number;
  agentMinutes: number;
  humanMinutes: number;
  driftMinutes: number;
  retriesUsed: number;
  retryBudget: number;
  anyDriftWarning: boolean;
  anyCircuitBreakerTripped: boolean;
  appetiteMaxCycles: number | null;
  appetiteExceeded: boolean;
  cycles: CycleSpan[];
}

export function weightMinutes(weight: PulseWeight, cal?: PulseCalibration): number {
  const custom = cal?.weights?.[weight];
  return typeof custom === "number" && Number.isFinite(custom) && custom > 0 ? custom : PULSE_WEIGHT_MINUTES[weight];
}

export function frictionMultiplier(score: FrictionScore, cal?: PulseCalibration): number {
  const custom = cal?.frictions?.[score];
  return typeof custom === "number" && Number.isFinite(custom) && custom > 0 ? custom : FRICTION_MULTIPLIER[score];
}

export interface ComputePulseSpanInput {
  feature: Ticket;
  cycles: Ticket[];
  pulses: Ticket[];
  skills?: ProjectSkill[];
  calibration?: PulseCalibration;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function computeSkillFactor(cyclePulses: Ticket[], skillsById: Map<string, ProjectSkill>): number {
  if (!cyclePulses.length || !skillsById.size) return 1.0;
  let hasAnySkill = false;
  for (const p of cyclePulses) {
    const ids = p.skillIds ?? [];
    if (!ids.length) return 1.0;
    hasAnySkill = true;
    for (const id of ids) {
      const s = skillsById.get(id);
      if (!s || s.maturity !== "VERIFIED") return 1.0;
    }
  }
  return hasAnySkill ? VERIFIED_SKILL_FACTOR : 1.0;
}

/**
 * Calcule le Projected Span (Agent Compute, Human Attention, Loop Drift, Circuit Breaker)
 * pour une Feature et ses Cycles selon la méthodologie PULSE.
 */
export function computePulseSpan(input: ComputePulseSpanInput): FeatureSpanResult {
  const frictionScore: FrictionScore = input.feature.frictionScore ?? 2;
  const kF = frictionMultiplier(frictionScore, input.calibration);
  const skillsById = new Map<string, ProjectSkill>();
  for (const s of input.skills ?? []) {
    skillsById.set(s.id, s);
    skillsById.set(s.slug, s);
  }

  const pulsesByCycle = new Map<string, Ticket[]>();
  for (const p of input.pulses) {
    if (!p.parent) continue;
    const list = pulsesByCycle.get(p.parent) ?? [];
    list.push(p);
    pulsesByCycle.set(p.parent, list);
  }

  const sortedCycles = [...input.cycles].sort((a, b) => a.order - b.order);
  const cycleSpans: CycleSpan[] = sortedCycles.map((cycle) => {
    const cyclePulses = [...(pulsesByCycle.get(cycle.id) ?? [])].sort((a, b) => a.order - b.order);
    const sC = computeSkillFactor(cyclePulses, skillsById);
    const retryBudget = cycle.retryBudget ?? DEFAULT_RETRY_BUDGET;
    const reviewMinutes = cycle.humanReviewMinutes ?? DEFAULT_HUMAN_REVIEW_MINUTES;

    let agentInitial = 0;
    let agentActualOrProjected = 0;
    let copilotHuman = 0;
    let retriesUsed = 0;

    const pulseItems: PulseSpanItem[] = cyclePulses.map((p) => {
      const weight: PulseWeight = p.weight ?? "STANDARD";
      const base = weightMinutes(weight, input.calibration);
      const initial = base * kF * sC;
      const retries = Math.max(0, p.retryCount ?? 0);
      const isDone = p.status === "done";
      const projected =
        isDone && p.actualDurationSeconds !== undefined
          ? p.actualDurationSeconds / 60
          : initial + retries * 0.5 * base;
      const human = (p.executionMode ?? "AUTOPILOT") === "COPILOT" ? COPILOT_HUMAN_OVERHEAD_MINUTES : 0;

      agentInitial += initial;
      agentActualOrProjected += projected;
      copilotHuman += human;
      retriesUsed += retries;

      return {
        ticketId: p.id,
        weight,
        baseMinutes: base,
        initialMinutes: round2(initial),
        projectedMinutes: round2(projected),
        humanMinutes: human,
        retryCount: retries,
        isDone,
      };
    });

    const driftMinutes = agentActualOrProjected - agentInitial;
    const driftRatio = agentInitial > 0 ? driftMinutes / agentInitial : 0;
    const driftWarning = driftRatio > 0.25 || (retryBudget > 0 && retriesUsed >= 0.8 * retryBudget);
    const circuitBreakerTripped = Boolean(cycle.circuitBreakerTripped) || retriesUsed > retryBudget;

    return {
      cycleId: cycle.id,
      frictionScore,
      skillFactor: sC,
      agentInitialMinutes: round2(agentInitial),
      agentMinutes: round2(agentActualOrProjected),
      humanMinutes: round2(reviewMinutes + copilotHuman),
      driftMinutes: round2(driftMinutes),
      driftRatio: round2(driftRatio),
      retriesUsed,
      retryBudget,
      driftWarning,
      circuitBreakerTripped,
      pulses: pulseItems,
    };
  });

  const agentInitialMinutes = round2(cycleSpans.reduce((s, c) => s + c.agentInitialMinutes, 0));
  const agentMinutes = round2(cycleSpans.reduce((s, c) => s + c.agentMinutes, 0));
  const humanMinutes = round2(cycleSpans.reduce((s, c) => s + c.humanMinutes, 0));
  const driftMinutes = round2(agentMinutes - agentInitialMinutes);
  const retriesUsed = cycleSpans.reduce((s, c) => s + c.retriesUsed, 0);
  const retryBudget = cycleSpans.reduce((s, c) => s + c.retryBudget, 0);
  const appetiteMaxCycles = input.feature.appetiteMaxCycles ?? null;

  return {
    featureId: input.feature.id,
    frictionScore,
    frictionMultiplier: kF,
    agentInitialMinutes,
    agentMinutes,
    humanMinutes,
    driftMinutes,
    retriesUsed,
    retryBudget,
    anyDriftWarning: cycleSpans.some((c) => c.driftWarning),
    anyCircuitBreakerTripped: cycleSpans.some((c) => c.circuitBreakerTripped),
    appetiteMaxCycles,
    appetiteExceeded: appetiteMaxCycles !== null && sortedCycles.length > appetiteMaxCycles,
    cycles: cycleSpans,
  };
}

/**
 * Évalue les limites WIP (cycles Autopilot et Co-pilot actifs simultanément) d'un projet.
 */
export function computeProjectWip(project: Project, tickets: Ticket[]): WipStatus {
  const maxAutopilot = project.maxParallelAutopilotCycles ?? DEFAULT_MAX_PARALLEL_AUTOPILOT;
  const maxCopilot = project.maxParallelCopilotCycles ?? DEFAULT_MAX_PARALLEL_COPILOT;

  const activeCycles = tickets.filter(
    (t) => t.type === "cycle" && (t.gateStatus === "IN_FLOW" || t.status === "running"),
  );
  const pulsesByCycle = new Map<string, Ticket[]>();
  for (const t of tickets) {
    if ((t.type === "pulse" || t.type === "bug") && t.parent) {
      const list = pulsesByCycle.get(t.parent) ?? [];
      list.push(t);
      pulsesByCycle.set(t.parent, list);
    }
  }

  let activeAutopilotCycles = 0;
  let activeCopilotCycles = 0;
  for (const c of activeCycles) {
    const childPulses = pulsesByCycle.get(c.id) ?? [];
    const hasCopilot = childPulses.some((p) => (p.executionMode ?? "AUTOPILOT") === "COPILOT");
    if (hasCopilot) activeCopilotCycles++;
    else activeAutopilotCycles++;
  }

  return {
    activeAutopilotCycles,
    maxParallelAutopilotCycles: maxAutopilot,
    activeCopilotCycles,
    maxParallelCopilotCycles: maxCopilot,
    autopilotOverLimit: activeAutopilotCycles > maxAutopilot,
    copilotOverLimit: activeCopilotCycles > maxCopilot,
  };
}

export interface DriftPulseFinding {
  pulseId: string;
  cycleId: string;
  title: string;
  retryCount: number;
  skillIds: string[];
  weight: PulseWeight;
}

export interface DriftSkillFinding {
  skillId: string;
  slug: string;
  name: string;
  usageCount: number;
  totalRetries: number;
  avgRetryRate: number;
}

export interface DriftAuditReport {
  featureId: string;
  totalRetries: number;
  totalDriftMinutes: number;
  circuitBreakerTripped: boolean;
  topRetryPulses: DriftPulseFinding[];
  skillFindings: DriftSkillFinding[];
}

/**
 * Analyse les retries et la dérive d'une Feature pour préparer le Drift Audit (Chronicler).
 */
export function computeDriftAuditReport(input: ComputePulseSpanInput): DriftAuditReport {
  const span = computePulseSpan(input);
  const cycleIds = new Set(input.cycles.map((c) => c.id));
  const featurePulses = input.pulses.filter((p) => p.parent && cycleIds.has(p.parent));

  const topRetryPulses: DriftPulseFinding[] = featurePulses
    .filter((p) => (p.retryCount ?? 0) > 0)
    .sort((a, b) => (b.retryCount ?? 0) - (a.retryCount ?? 0))
    .slice(0, 5)
    .map((p) => ({
      pulseId: p.id,
      cycleId: p.parent!,
      title: p.title,
      retryCount: p.retryCount ?? 0,
      skillIds: p.skillIds ?? [],
      weight: p.weight ?? "STANDARD",
    }));

  const skillsByKey = new Map<string, ProjectSkill>();
  for (const s of input.skills ?? []) {
    skillsByKey.set(s.id, s);
    skillsByKey.set(s.slug, s);
  }

  const agg = new Map<string, { skill: ProjectSkill; uses: number; retries: number }>();
  for (const p of featurePulses) {
    const retries = p.retryCount ?? 0;
    for (const ref of p.skillIds ?? []) {
      const sk = skillsByKey.get(ref);
      if (!sk) continue;
      const cur = agg.get(sk.id) ?? { skill: sk, uses: 0, retries: 0 };
      cur.uses += 1;
      cur.retries += retries;
      agg.set(sk.id, cur);
    }
  }

  const skillFindings: DriftSkillFinding[] = Array.from(agg.values())
    .map(({ skill, uses, retries }) => ({
      skillId: skill.id,
      slug: skill.slug,
      name: skill.name,
      usageCount: uses,
      totalRetries: retries,
      avgRetryRate: round2(retries / uses),
    }))
    .sort((a, b) => b.totalRetries - a.totalRetries);

  return {
    featureId: input.feature.id,
    totalRetries: span.retriesUsed,
    totalDriftMinutes: span.driftMinutes,
    circuitBreakerTripped: span.anyCircuitBreakerTripped,
    topRetryPulses,
    skillFindings,
  };
}

export interface TicketTimeEstimate {
  ticketId: string;
  agentMinutes: number;
  agentInitialMinutes: number;
  humanMinutes: number;
  driftMinutes: number;
  retriesUsed: number;
  retryBudget: number | null;
}

/**
 * Calcule l'estimation de temps (Agent Compute, Attention Humaine, Dérive) pour n'importe quel ticket
 * (feature, cycle, pulse ou bug) en s'appuyant sur sa hiérarchie.
 */
export function computeTicketEstimate(
  ticket: Ticket,
  allTickets: Ticket[],
  skills: ProjectSkill[] = [],
): TicketTimeEstimate {
  if (ticket.type === "flow") {
    const children = allTickets.filter((t) => t.parent === ticket.id);
    if (!children.length) {
      return {
        ticketId: ticket.id,
        agentMinutes: 0,
        agentInitialMinutes: 0,
        humanMinutes: 0,
        driftMinutes: 0,
        retriesUsed: 0,
        retryBudget: null,
      };
    }
    let agentMinutes = 0;
    let agentInitialMinutes = 0;
    let humanMinutes = 0;
    let retriesUsed = 0;
    let retryBudget = 0;
    let hasBudget = false;
    for (const ch of children) {
      const e = computeTicketEstimate(ch, allTickets, skills);
      agentMinutes += e.agentMinutes;
      agentInitialMinutes += e.agentInitialMinutes;
      humanMinutes += e.humanMinutes;
      retriesUsed += e.retriesUsed;
      if (e.retryBudget !== null) {
        retryBudget += e.retryBudget;
        hasBudget = true;
      }
    }
    return {
      ticketId: ticket.id,
      agentMinutes: round2(agentMinutes),
      agentInitialMinutes: round2(agentInitialMinutes),
      humanMinutes: round2(humanMinutes),
      driftMinutes: round2(agentMinutes - agentInitialMinutes),
      retriesUsed,
      retryBudget: hasBudget ? retryBudget : null,
    };
  }

  if (ticket.type === "feature") {
    const cycles = allTickets.filter((t) => t.type === "cycle" && t.parent === ticket.id);
    const cycleIds = new Set(cycles.map((c) => c.id));
    const pulses = allTickets.filter((t) => (t.type === "pulse" || t.type === "bug") && t.parent && cycleIds.has(t.parent));
    const directLeaves = allTickets.filter((t) => (t.type === "pulse" || t.type === "bug") && t.parent === ticket.id);
    const span = computePulseSpan({ feature: ticket, cycles, pulses, skills });
    let agentMinutes = span.agentMinutes;
    let agentInitialMinutes = span.agentInitialMinutes;
    let humanMinutes = span.humanMinutes;
    let retriesUsed = span.retriesUsed;
    for (const leaf of directLeaves) {
      const e = computeTicketEstimate(leaf, allTickets, skills);
      agentMinutes += e.agentMinutes;
      agentInitialMinutes += e.agentInitialMinutes;
      humanMinutes += e.humanMinutes;
      retriesUsed += e.retriesUsed;
    }
    return {
      ticketId: ticket.id,
      agentMinutes: round2(agentMinutes),
      agentInitialMinutes: round2(agentInitialMinutes),
      humanMinutes: round2(humanMinutes),
      driftMinutes: round2(agentMinutes - agentInitialMinutes),
      retriesUsed,
      retryBudget: span.retryBudget,
    };
  }

  if (ticket.type === "cycle") {
    const parentFeature = ticket.parent ? allTickets.find((t) => t.id === ticket.parent) : undefined;
    const dummyFeature: Ticket = parentFeature ?? { ...ticket, type: "feature", frictionScore: 2 };
    const pulses = allTickets.filter((t) => (t.type === "pulse" || t.type === "bug") && t.parent === ticket.id);
    const span = computePulseSpan({ feature: dummyFeature, cycles: [ticket], pulses, skills });
    const cSpan = span.cycles[0];
    return {
      ticketId: ticket.id,
      agentMinutes: cSpan?.agentMinutes ?? 0,
      agentInitialMinutes: cSpan?.agentInitialMinutes ?? 0,
      humanMinutes: cSpan?.humanMinutes ?? (ticket.humanReviewMinutes ?? DEFAULT_HUMAN_REVIEW_MINUTES),
      driftMinutes: cSpan?.driftMinutes ?? 0,
      retriesUsed: cSpan?.retriesUsed ?? 0,
      retryBudget: cSpan?.retryBudget ?? (ticket.retryBudget ?? DEFAULT_RETRY_BUDGET),
    };
  }

  // Pulse ou Bug
  const parentCycle = ticket.parent ? allTickets.find((t) => t.id === ticket.parent) : undefined;
  const parentFeature = parentCycle?.parent ? allTickets.find((t) => t.id === parentCycle.parent) : undefined;
  const friction: FrictionScore = parentFeature?.frictionScore ?? 2;
  const kF = FRICTION_MULTIPLIER[friction];
  const skillsById = new Map<string, ProjectSkill>();
  for (const s of skills) {
    skillsById.set(s.id, s);
    skillsById.set(s.slug, s);
  }
  const sC = computeSkillFactor([ticket], skillsById);
  const weight: PulseWeight = ticket.weight ?? "STANDARD";
  const base = PULSE_WEIGHT_MINUTES[weight];
  const initial = base * kF * sC;
  const retries = Math.max(0, ticket.retryCount ?? 0);
  const projected =
    ticket.status === "done" && ticket.actualDurationSeconds !== undefined
      ? ticket.actualDurationSeconds / 60
      : initial + retries * 0.5 * base;
  const human = (ticket.executionMode ?? "AUTOPILOT") === "COPILOT" ? COPILOT_HUMAN_OVERHEAD_MINUTES : 0;

  return {
    ticketId: ticket.id,
    agentMinutes: round2(projected),
    agentInitialMinutes: round2(initial),
    humanMinutes: human,
    driftMinutes: round2(projected - initial),
    retriesUsed: retries,
    retryBudget: null,
  };
}

export type PulseAlertKind =
  | "CIRCUIT_BREAKER"
  | "DRIFT_WARNING"
  | "APPETITE_EXCEEDED"
  | "WIP_EXCEEDED"
  | "GATE_READY"
  | "MISSING_CONTRACT"
  | "DRIFT_AUDIT_READY";

export interface PulseAlert {
  id: string;
  severity: "alert" | "action";
  kind: PulseAlertKind;
  ticketId: string;
  featureId?: string;
  cycleId?: string;
  title: string;
  detail: string;
}

/**
 * Détecte toutes les alertes et actions PULSE à traiter sur le projet (ou filtrables par ticket).
 */
export function computePulseAlerts(
  tickets: Ticket[],
  skills: ProjectSkill[] = [],
  project?: Project | null,
): PulseAlert[] {
  const alerts: PulseAlert[] = [];
  const features = tickets.filter((t) => t.type === "feature");

  if (project) {
    const wip = computeProjectWip(project, tickets);
    if (wip.autopilotOverLimit) {
      alerts.push({
        id: "wip-autopilot",
        severity: "alert",
        kind: "WIP_EXCEEDED",
        ticketId: project.slug,
        title: "Limite WIP Autopilot dépassée",
        detail: `${wip.activeAutopilotCycles}/${wip.maxParallelAutopilotCycles} cycles Autopilot actifs simultanément.`,
      });
    }
    if (wip.copilotOverLimit) {
      alerts.push({
        id: "wip-copilot",
        severity: "alert",
        kind: "WIP_EXCEEDED",
        ticketId: project.slug,
        title: "Limite WIP Co-pilot dépassée",
        detail: `${wip.activeCopilotCycles}/${wip.maxParallelCopilotCycles} cycles Co-pilot actifs simultanément.`,
      });
    }
  }

  for (const f of features) {
    const cycles = tickets.filter((t) => t.type === "cycle" && t.parent === f.id).sort((a, b) => a.order - b.order);
    const cycleIds = new Set(cycles.map((c) => c.id));
    const pulses = tickets.filter((t) => (t.type === "pulse" || t.type === "bug") && t.parent && cycleIds.has(t.parent));
    const span = computePulseSpan({ feature: f, cycles, pulses, skills });

    if (span.appetiteExceeded) {
      alerts.push({
        id: `appetite-${f.id}`,
        severity: "alert",
        kind: "APPETITE_EXCEEDED",
        ticketId: f.id,
        featureId: f.id,
        title: `Appetite dépassé sur ${f.id}`,
        detail: `${cycles.length} cycles planifiés pour un appetite max de ${span.appetiteMaxCycles}.`,
      });
    }

    for (let i = 0; i < cycles.length; i++) {
      const c = cycles[i];
      const cSpan = span.cycles[i];
      const cPulses = pulses.filter((p) => p.parent === c.id);
      if (cSpan.circuitBreakerTripped) {
        alerts.push({
          id: `cb-${c.id}`,
          severity: "alert",
          kind: "CIRCUIT_BREAKER",
          ticketId: c.id,
          featureId: f.id,
          cycleId: c.id,
          title: `Circuit Breaker déclenché (${c.id})`,
          detail: `${cSpan.retriesUsed}/${cSpan.retryBudget} retries consommés. Recalibrage ou Patch requis.`,
        });
      } else if (cSpan.driftWarning) {
        alerts.push({
          id: `drift-${c.id}`,
          severity: "alert",
          kind: "DRIFT_WARNING",
          ticketId: c.id,
          featureId: f.id,
          cycleId: c.id,
          title: `Loop Drift détecté (${c.id})`,
          detail: `Dérive +${cSpan.driftMinutes}m (${Math.round(cSpan.driftRatio * 100)}%) · ${cSpan.retriesUsed}/${cSpan.retryBudget} retries.`,
        });
      }

      const allDone = cPulses.length > 0 && cPulses.every((p) => p.status === "done");
      if ((c.gateStatus === "GATE_READY" || allDone) && c.gateStatus !== "APPROVED") {
        alerts.push({
          id: `gate-${c.id}`,
          severity: "action",
          kind: "GATE_READY",
          ticketId: c.id,
          featureId: f.id,
          cycleId: c.id,
          title: `Gate Review prête (${c.id})`,
          detail: `Tous les pulses de ${c.id} sont terminés. Valider GO / PATCH / RECALIBRATE.`,
        });
      }
    }

    const allCyclesApproved = cycles.length > 0 && cycles.every((c) => c.gateStatus === "APPROVED" || c.status === "done");
    if (allCyclesApproved || span.anyCircuitBreakerTripped) {
      alerts.push({
        id: `audit-${f.id}`,
        severity: "action",
        kind: "DRIFT_AUDIT_READY",
        ticketId: f.id,
        featureId: f.id,
        title: `Drift Audit recommandé (${f.id})`,
        detail: span.anyCircuitBreakerTripped
          ? "Un Circuit Breaker a sauté : capitaliser l'apprentissage dans les Skills."
          : "Feature terminée : lancer le Drift Audit Chronicler.",
      });
    }
  }

  for (const p of tickets) {
    if (p.type !== "pulse" || p.status === "done") continue;
    const c = p.parent ? tickets.find((t) => t.id === p.parent) : undefined;
    const f = c?.parent ? tickets.find((t) => t.id === c.parent) : undefined;
    const friction = f?.frictionScore ?? 2;
    if (friction >= 2 && !p.promptContract?.doneCriteria?.trim()) {
      alerts.push({
        id: `contract-${p.id}`,
        severity: "action",
        kind: "MISSING_CONTRACT",
        ticketId: p.id,
        featureId: f?.id,
        cycleId: c?.id,
        title: `Contrat manquant (${p.id})`,
        detail: `Friction F${friction} : définir le promptContract (critère de sortie) avant exécution.`,
      });
    }
  }

  return alerts;
}

// ---------- Analytics & Calibration PULSE (temps réel, frictions, workflows, moteurs) ----------

export interface WeightStat {
  weight: PulseWeight;
  count: number;
  doneCount: number;
  timedCount: number;
  estimatedMin: number;
  avgActualMin: number | null;
  avgRetries: number;
  failedCount: number;
}

export interface FrictionStat {
  friction: FrictionScore;
  multiplier: number;
  featureCount: number;
  pulseCount: number;
  doneTimedCount: number;
  avgEstimatedMin: number | null;
  avgActualMin: number | null;
  retriesTotal: number;
  bugsCount: number;
  cbTrippedCount: number;
}

export interface WorkflowStat {
  workflow: string;
  ticketCount: number;
  doneCount: number;
  failedCount: number;
  avgActualMin: number | null;
  avgRetries: number;
  sessionCount: number;
  sessionErrorCount: number;
  failingSteps: Array<{ step: string; count: number }>;
}

export interface EngineStat {
  engine: string;
  totalCalls: number;
  successCount: number;
  errorCount: number;
  avgDurationMs: number | null;
  errorsByType: Record<string, number>;
}

/** Retourne la friction de la feature parente (directe ou via cycle). */
function resolveFrictionForTicket(t: Ticket, byId: Map<string, Ticket>): FrictionScore {
  if (t.frictionScore) return t.frictionScore;
  let cur: Ticket | undefined = t;
  while (cur?.parent) {
    const p = byId.get(cur.parent);
    if (!p) break;
    if (p.frictionScore) return p.frictionScore;
    cur = p;
  }
  return 2;
}

export function computeWeightAndFrictionStats(
  tickets: Ticket[],
  cal?: PulseCalibration,
): { weights: WeightStat[]; frictions: FrictionStat[] } {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const leaves = tickets.filter((t) => t.type === "pulse" || t.type === "bug");

  const weights: WeightStat[] = (["LIGHT", "STANDARD", "HEAVY"] as PulseWeight[]).map((w) => {
    const items = leaves.filter((t) => (t.weight ?? "STANDARD") === w);
    const done = items.filter((t) => t.status === "done");
    const timed = items.filter((t) => t.actualDurationSeconds !== undefined && t.actualDurationSeconds > 0);
    const avgActualMin = timed.length
      ? round2(timed.reduce((a, t) => a + (t.actualDurationSeconds ?? 0) / 60, 0) / timed.length)
      : null;
    const avgRetries = items.length
      ? round2(items.reduce((a, t) => a + Math.max(0, t.retryCount ?? 0), 0) / items.length)
      : 0;
    return {
      weight: w,
      count: items.length,
      doneCount: done.length,
      timedCount: timed.length,
      estimatedMin: weightMinutes(w, cal),
      avgActualMin,
      avgRetries,
      failedCount: items.filter((t) => t.status === "failed").length,
    };
  });

  const features = tickets.filter((t) => t.type === "feature" || t.type === "flow");
  const cycles = tickets.filter((t) => t.type === "cycle");

  const frictions: FrictionStat[] = ([1, 2, 3, 4, 5] as FrictionScore[]).map((f) => {
    const mult = frictionMultiplier(f, cal);
    const fFeats = features.filter((t) => (t.frictionScore ?? 2) === f);
    const fLeaves = leaves.filter((t) => resolveFrictionForTicket(t, byId) === f);
    const fCycles = cycles.filter((c) => resolveFrictionForTicket(c, byId) === f);
    const timed = fLeaves.filter((t) => t.actualDurationSeconds !== undefined && t.actualDurationSeconds > 0);
    const avgEstimatedMin = fLeaves.length
      ? round2(
          fLeaves.reduce((a, t) => a + weightMinutes(t.weight ?? "STANDARD", cal) * mult, 0) / fLeaves.length,
        )
      : null;
    const avgActualMin = timed.length
      ? round2(timed.reduce((a, t) => a + (t.actualDurationSeconds ?? 0) / 60, 0) / timed.length)
      : null;
    return {
      friction: f,
      multiplier: mult,
      featureCount: fFeats.length,
      pulseCount: fLeaves.length,
      doneTimedCount: timed.length,
      avgEstimatedMin,
      avgActualMin,
      retriesTotal: fLeaves.reduce((a, t) => a + Math.max(0, t.retryCount ?? 0), 0),
      bugsCount: fLeaves.filter((t) => t.type === "bug").length,
      cbTrippedCount: fCycles.filter((c) => c.circuitBreakerTripped).length,
    };
  });

  return { weights, frictions };
}

/** Propose des poids (min) recalibrés à partir de la moyenne réelle des pulses chronométrées. */
export function suggestWeightCalibration(tickets: Ticket[], cal?: PulseCalibration): Record<PulseWeight, number> {
  const { weights } = computeWeightAndFrictionStats(tickets, cal);
  const out = {
    LIGHT: weightMinutes("LIGHT", cal),
    STANDARD: weightMinutes("STANDARD", cal),
    HEAVY: weightMinutes("HEAVY", cal),
  };
  for (const w of weights) {
    if (w.timedCount >= 2 && w.avgActualMin !== null) {
      out[w.weight] = Math.max(2, Math.round(w.avgActualMin));
    }
  }
  return out;
}

export function computeWorkflowAndEngineStats(
  tickets: Ticket[],
  sessions: SessionRecord[],
  aiEvents: AiCallEvent[],
  extractSteps?: (session: SessionRecord, wf: string) => Array<{ step: string; status: string }>,
): { workflows: WorkflowStat[]; engines: EngineStat[] } {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const wfNames = new Set<string>();
  for (const t of tickets) if (t.workflow?.trim()) wfNames.add(t.workflow.trim());
  for (const wf of ["wf-pulse", "wf-cycle", "wf-feat", "wf-fix", "wf-debug"]) wfNames.add(wf);

  const sessionsByWf = new Map<string, SessionRecord[]>();
  for (const s of sessions) {
    const tk = byId.get(s.meta.ticketId);
    const wf = tk?.workflow?.trim() || (tk?.type === "bug" ? (tk.cause === "unknown" ? "wf-debug" : "wf-fix") : tk?.type === "cycle" ? "wf-cycle" : tk?.type === "feature" || tk?.type === "flow" ? "wf-feat" : "wf-pulse");
    const list = sessionsByWf.get(wf) ?? [];
    list.push(s);
    sessionsByWf.set(wf, list);
  }

  const workflows: WorkflowStat[] = [...wfNames]
    .map((wf) => {
      const tks = tickets.filter((t) => {
        const eff = t.workflow?.trim() || (t.type === "bug" ? (t.cause === "unknown" ? "wf-debug" : "wf-fix") : t.type === "cycle" ? "wf-cycle" : t.type === "feature" || t.type === "flow" ? "wf-feat" : "wf-pulse");
        return eff === wf;
      });
      const timed = tks.filter((t) => t.actualDurationSeconds !== undefined && t.actualDurationSeconds > 0);
      const sess = sessionsByWf.get(wf) ?? [];
      let sessionErrorCount = 0;
      const stepFailCounts = new Map<string, number>();

      for (const s of sess) {
        if (!s.running && s.exitCode !== null && s.exitCode !== 0) sessionErrorCount++;
        if (extractSteps) {
          for (const st of extractSteps(s, wf)) {
            if (st.status === "error" || st.status === "failed") {
              stepFailCounts.set(st.step, (stepFailCounts.get(st.step) ?? 0) + 1);
            }
          }
        }
      }

      return {
        workflow: wf,
        ticketCount: tks.length,
        doneCount: tks.filter((t) => t.status === "done").length,
        failedCount: tks.filter((t) => t.status === "failed").length,
        avgActualMin: timed.length
          ? round2(timed.reduce((a, t) => a + (t.actualDurationSeconds ?? 0) / 60, 0) / timed.length)
          : null,
        avgRetries: tks.length
          ? round2(tks.reduce((a, t) => a + Math.max(0, t.retryCount ?? 0), 0) / tks.length)
          : 0,
        sessionCount: sess.length,
        sessionErrorCount,
        failingSteps: [...stepFailCounts.entries()]
          .map(([step, count]) => ({ step, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 4),
      };
    })
    .filter((w) => w.ticketCount > 0 || w.sessionCount > 0)
    .sort((a, b) => b.ticketCount + b.sessionCount - (a.ticketCount + a.sessionCount));

  const engineNames = new Set<string>(["claude", "agy", "local"]);
  for (const ev of aiEvents) engineNames.add(ev.engine);
  const engines: EngineStat[] = [...engineNames]
    .map((eng) => {
      const evs = aiEvents.filter((e) => e.engine === eng);
      const errorsByType: Record<string, number> = {};
      for (const e of evs) {
        if (!e.ok) {
          const k = e.errorType ?? "unknown";
          errorsByType[k] = (errorsByType[k] ?? 0) + 1;
        }
      }
      return {
        engine: eng,
        totalCalls: evs.length,
        successCount: evs.filter((e) => e.ok).length,
        errorCount: evs.filter((e) => !e.ok).length,
        avgDurationMs: evs.length
          ? Math.round(evs.reduce((a, e) => a + e.durationMs, 0) / evs.length)
          : null,
        errorsByType,
      };
    })
    .filter((e) => e.totalCalls > 0);

  return { workflows, engines };
}
