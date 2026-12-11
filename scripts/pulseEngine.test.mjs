import assert from "node:assert/strict";
import test from "node:test";
import { computeDriftAuditReport, computeProjectWip, computePulseAlerts, computePulseSpan, computeTicketEstimate } from "../src/lib/pulseEngine.ts";
import { canLaunchParallelCycle } from "../src/lib/workflow.ts";

const makeTicket = (overrides) => ({
  id: "id-1",
  project: "demo",
  type: "pulse",
  title: "Ticket",
  status: "todo",
  parent: null,
  order: 1,
  links: {},
  created: "2026-12-06",
  body: "",
  path: "projects/demo/pulses/id-1.md",
  ...overrides,
});

const verifiedSkill = {
  id: "sk-1",
  slug: "skill-ts",
  name: "TypeScript",
  description: "Strict TS",
  instructionsMd: "No any",
  allowedFilePatterns: ["src/**/*.ts"],
  maturity: "VERIFIED",
  usageCount: 3,
  avgRetryRate: 0.2,
  updatedAt: "2026-12-06",
};

test("computePulseSpan computes baseline with defaults and friction 2", () => {
  const feature = makeTicket({ id: "feat-1", type: "feature", frictionScore: 2, appetiteMaxCycles: 2 });
  const cycle = makeTicket({ id: "cycl-1", type: "cycle", parent: "feat-1" });
  const p1 = makeTicket({ id: "puls-1", type: "pulse", parent: "cycl-1", weight: "LIGHT" });
  const p2 = makeTicket({ id: "puls-2", type: "pulse", parent: "cycl-1", weight: "STANDARD", executionMode: "COPILOT" });

  const res = computePulseSpan({ feature, cycles: [cycle], pulses: [p1, p2] });
  assert.equal(res.frictionMultiplier, 1.2);
  assert.equal(res.agentInitialMinutes, 24);
  assert.equal(res.agentMinutes, 24);
  assert.equal(res.humanMinutes, 30);
  assert.equal(res.driftMinutes, 0);
  assert.equal(res.appetiteExceeded, false);
  assert.equal(res.anyDriftWarning, false);
  assert.equal(res.anyCircuitBreakerTripped, false);
});

test("computePulseSpan applies verified skill factor and actual duration for done pulses", () => {
  const feature = makeTicket({ id: "feat-1", type: "feature", frictionScore: 1 });
  const cycle = makeTicket({ id: "cycl-1", type: "cycle", parent: "feat-1", humanReviewMinutes: 15 });
  const p1 = makeTicket({
    id: "puls-1",
    type: "pulse",
    parent: "cycl-1",
    weight: "STANDARD",
    skillIds: ["skill-ts"],
    status: "done",
    actualDurationSeconds: 600,
  });
  const p2 = makeTicket({
    id: "puls-2",
    type: "pulse",
    parent: "cycl-1",
    weight: "HEAVY",
    skillIds: ["sk-1"],
  });

  const res = computePulseSpan({ feature, cycles: [cycle], pulses: [p1, p2], skills: [verifiedSkill] });
  assert.equal(res.cycles[0].skillFactor, 0.9);
  assert.equal(res.agentInitialMinutes, 45);
  assert.equal(res.agentMinutes, 41.5);
  assert.equal(res.humanMinutes, 15);
  assert.equal(res.driftMinutes, -3.5);
});

test("computePulseSpan triggers driftWarning and circuitBreakerTripped on retries", () => {
  const feature = makeTicket({ id: "feat-1", type: "feature", frictionScore: 3, appetiteMaxCycles: 1 });
  const c1 = makeTicket({ id: "cycl-1", type: "cycle", parent: "feat-1", retryBudget: 4 });
  const c2 = makeTicket({ id: "cycl-2", type: "cycle", parent: "feat-1", order: 2 });
  const p1 = makeTicket({ id: "puls-1", type: "pulse", parent: "cycl-1", weight: "STANDARD", retryCount: 5 });

  const res = computePulseSpan({ feature, cycles: [c1, c2], pulses: [p1] });
  assert.equal(res.appetiteExceeded, true);
  assert.equal(res.cycles[0].driftWarning, true);
  assert.equal(res.cycles[0].circuitBreakerTripped, true);
  assert.equal(res.anyCircuitBreakerTripped, true);
  assert.equal(res.cycles[0].agentMinutes, 60);
});

test("computeProjectWip detects autopilot and copilot WIP limits", () => {
  const project = {
    slug: "demo",
    name: "Demo",
    prefix: "DEM",
    repo: "",
    mode: "auto",
    permissionMode: "acceptEdits",
    workflow: "wf-pulse",
    notebook: "",
    ticketsCsv: "",
    maxParallelAutopilotCycles: 1,
    maxParallelCopilotCycles: 1,
    body: "",
  };
  const c1 = makeTicket({ id: "cycl-1", type: "cycle", gateStatus: "IN_FLOW" });
  const c2 = makeTicket({ id: "cycl-2", type: "cycle", status: "running" });
  const c3 = makeTicket({ id: "cycl-3", type: "cycle", gateStatus: "IN_FLOW" });
  const p1 = makeTicket({ id: "puls-1", type: "pulse", parent: "cycl-1", executionMode: "AUTOPILOT" });
  const p2 = makeTicket({ id: "puls-2", type: "pulse", parent: "cycl-2", executionMode: "AUTOPILOT" });
  const p3 = makeTicket({ id: "puls-3", type: "pulse", parent: "cycl-3", executionMode: "COPILOT" });

  const wip = computeProjectWip(project, [c1, c2, c3, p1, p2, p3]);
  assert.equal(wip.activeAutopilotCycles, 2);
  assert.equal(wip.activeCopilotCycles, 1);
  assert.equal(wip.autopilotOverLimit, true);
  assert.equal(wip.copilotOverLimit, false);
});

test("computeDriftAuditReport ranks top retry pulses and aggregates skill findings", () => {
  const feature = makeTicket({ id: "feat-1", type: "feature", frictionScore: 2 });
  const c1 = makeTicket({ id: "cycl-1", type: "cycle", parent: "feat-1", retryBudget: 2 });
  const p1 = makeTicket({ id: "puls-1", type: "pulse", parent: "cycl-1", retryCount: 1, skillIds: ["skill-ts"] });
  const p2 = makeTicket({ id: "puls-2", type: "pulse", parent: "cycl-1", retryCount: 3, skillIds: ["skill-ts"] });

  const audit = computeDriftAuditReport({ feature, cycles: [c1], pulses: [p1, p2], skills: [verifiedSkill] });
  assert.equal(audit.totalRetries, 4);
  assert.equal(audit.circuitBreakerTripped, true);
  assert.equal(audit.topRetryPulses[0].pulseId, "puls-2");
  assert.equal(audit.skillFindings.length, 1);
  assert.equal(audit.skillFindings[0].totalRetries, 4);
  assert.equal(audit.skillFindings[0].avgRetryRate, 2);
});

test("computeTicketEstimate and computePulseAlerts report estimates, gates, contracts and drift", () => {
  const feature = makeTicket({ id: "feat-1", type: "feature", frictionScore: 3, appetiteMaxCycles: 2 });
  const c1 = makeTicket({ id: "cycl-1", type: "cycle", parent: "feat-1", gateStatus: "GATE_READY", retryBudget: 4 });
  const p1 = makeTicket({ id: "puls-1", type: "pulse", parent: "cycl-1", status: "done", weight: "STANDARD", actualDurationSeconds: 900 });
  const p2 = makeTicket({ id: "puls-2", type: "pulse", parent: "cycl-1", status: "todo", weight: "LIGHT", executionMode: "COPILOT" });

  const all = [feature, c1, p1, p2];
  const estFeature = computeTicketEstimate(feature, all);
  assert.equal(estFeature.agentMinutes, 22.5); // 15 + 5 * 1.5
  assert.equal(estFeature.humanMinutes, 30); // 20 review + 10 copilot

  const estPulse = computeTicketEstimate(p2, all);
  assert.equal(estPulse.agentMinutes, 7.5); // 5 * 1.5
  assert.equal(estPulse.humanMinutes, 10);

  const alerts = computePulseAlerts(all);
  assert.ok(alerts.some((a) => a.kind === "GATE_READY" && a.cycleId === "cycl-1"));
  assert.ok(alerts.some((a) => a.kind === "MISSING_CONTRACT" && a.ticketId === "puls-2"));
});

test("canLaunchParallelCycle enforces WIP limits, depends_on and duplicate cycle guard", () => {
  const c1 = makeTicket({ id: "cycl-1", type: "cycle", status: "running" });
  const c2 = makeTicket({ id: "cycl-2", type: "cycle", status: "todo" });
  const c3 = makeTicket({ id: "cycl-3", type: "cycle", status: "todo", links: { depends_on: ["cycl-1"] } });
  const p1 = makeTicket({ id: "puls-1", type: "pulse", status: "todo" });
  const all = [c1, c2, c3, p1];

  // Auto: plafond 2 -> cycl-2 OK quand cycl-1 tourne
  assert.deepEqual(canLaunchParallelCycle(c2, all, [{ ticketId: "cycl-1" }], "auto", { autopilot: 2 }), { ok: true });
  // Co-pilot (human): plafond 1 -> bloqué
  assert.equal(canLaunchParallelCycle(c2, all, [{ ticketId: "cycl-1" }], "human", { copilot: 1 }).ok, false);
  // Déjà actif -> bloqué
  assert.equal(canLaunchParallelCycle(c1, all, [{ ticketId: "cycl-1" }], "auto", { autopilot: 2 }).ok, false);
  // Dépendance non terminée -> bloqué
  assert.equal(canLaunchParallelCycle(c3, all, [{ ticketId: "cycl-1" }], "auto", { autopilot: 2 }).ok, false);
  // Ticket non-cycle -> bloqué
  assert.equal(canLaunchParallelCycle(p1, all, [{ ticketId: "cycl-1" }], "auto", { autopilot: 2 }).ok, false);
});

test("computeTicketEstimate cascades flow -> features -> cycles -> pulses", () => {
  const flow = makeTicket({ id: "flow-1", type: "flow" });
  const emptyFlow = makeTicket({ id: "flow-empty", type: "flow" });
  const feat1 = makeTicket({ id: "feat-1", type: "feature", parent: "flow-1", frictionScore: 1 });
  const feat2 = makeTicket({ id: "feat-2", type: "feature", parent: "flow-1", frictionScore: 2 });
  const cyc1 = makeTicket({ id: "cycl-1", type: "cycle", parent: "feat-1", humanReviewMinutes: 20 });
  const cyc2 = makeTicket({ id: "cycl-2", type: "cycle", parent: "feat-2", humanReviewMinutes: 15 });
  const p1 = makeTicket({ id: "puls-1", type: "pulse", parent: "cycl-1", weight: "STANDARD" }); // 15 * 1.0 = 15
  const p2 = makeTicket({ id: "puls-2", type: "pulse", parent: "cycl-2", weight: "LIGHT" }); // 5 * 1.2 = 6

  const all = [flow, emptyFlow, feat1, feat2, cyc1, cyc2, p1, p2];
  const estEmpty = computeTicketEstimate(emptyFlow, all);
  assert.equal(estEmpty.agentMinutes, 0);
  assert.equal(estEmpty.humanMinutes, 0);

  const estFlow = computeTicketEstimate(flow, all);
  assert.equal(estFlow.agentMinutes, 21); // 15 + 6
  assert.equal(estFlow.humanMinutes, 35); // 20 + 15
});
