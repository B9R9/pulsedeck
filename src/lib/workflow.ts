import type { SessionRecord, Ticket } from "./types";

// Suivi des workflows Claude Code /wf-* à partir du flux stream-json d'une session.
//
// Les schémas ci-dessous reprennent ceux de ~/.claude/skills/wf-*/SKILL.md.
// Chaque étape est une liste de nœuds exécutés en parallèle ; un nom finissant par « ? »
// est conditionnel (il peut être sauté sans que ce soit une erreur).
// Un agent lancé par Claude mais absent du schéma apparaît quand même (« extras »).

// ---------- normalisation des sources ----------
//
// Deux sources possibles pour une session :
//  - le flux stream-json (sessions lancées par PulseDeck) : messages, appels d'outils, résultats ;
//  - les hooks Claude Code (toutes les sessions, y compris Terminal) : PreToolUse / PostToolUse…
// Quand le flux est là, il fait foi (les hooks feraient doublon).

export type SessionEvent =
  | { kind: "text"; text: string }
  | { kind: "use"; id: string; name: string; input: any }
  | { kind: "result"; id: string; isError: boolean; text: string }
  | { kind: "end"; isError: boolean; text: string };

export function sessionEvents(session: SessionRecord | undefined): SessionEvent[] {
  if (!session) return [];
  const parsed: any[] = [];
  for (const l of session.lines) {
    try {
      parsed.push(JSON.parse(l));
    } catch {
      /* ligne non JSON */
    }
  }
  const hasStream = parsed.some((j) => j.type === "assistant" || j.type === "system" || j.event === "step_update");
  const out: SessionEvent[] = [];
  const pending = new Map<string, string[]>();
  const keyOf = (j: any) => `${j.tool_name}:${JSON.stringify(j.tool_input ?? {})}`;
  let n = 0;
  for (const j of parsed) {
    if (j.type === "assistant") {
      for (const c of j.message?.content ?? []) {
        if (c.type === "text") out.push({ kind: "text", text: String(c.text ?? "") });
        else if (c.type === "tool_use") out.push({ kind: "use", id: c.id, name: c.name, input: c.input ?? {} });
      }
    } else if (j.type === "user") {
      for (const c of j.message?.content ?? []) {
        if (c.type !== "tool_result") continue;
        const text = Array.isArray(c.content) ? c.content.map((x: any) => x.text ?? "").join(" ") : String(c.content ?? "");
        out.push({ kind: "result", id: c.tool_use_id, isError: !!c.is_error, text });
      }
    } else if (j.type === "result") {
      out.push({ kind: "end", isError: !!j.is_error, text: String(j.result ?? "") });
    } else if (j.event === "step_update") {
      // Flux Antigravity (agy) : un événement par étape, ACTIVE puis DONE.
      const u = j.step_update ?? {};
      if (u.step_type === "agent_response" && u.text_delta) out.push({ kind: "text", text: String(u.text_delta) });
      else if (u.step_type === "tool" && u.tool_info) {
        const id = `${u.conversation_id}:${u.step_index}`;
        const params = u.tool_info.parameters ?? {};
        if (u.state === "ACTIVE") {
          const label = String(Object.values(params).find((v) => typeof v === "string" && v.length < 80) ?? "") + " " + JSON.stringify(params).slice(0, 400);
          // ponytail: noms de paramètres d'agy non documentés, on cherche le nœud dans tout le JSON ; affiner si des faux positifs apparaissent.
          if (u.tool_name === "invoke_subagent") out.push({ kind: "use", id, name: "Task", input: { subagent_type: label } });
          else if (u.tool_name === "run_workflow") out.push({ kind: "use", id, name: "Skill", input: { skill: label } });
          else if (u.tool_name === "run_command") out.push({ kind: "use", id, name: "Bash", input: { command: String(params.CommandLine ?? "") } });
        } else if (u.state === "DONE") {
          const o = String(u.tool_info.output ?? "");
          out.push({ kind: "result", id, isError: /exited with code [1-9]/.test(o), text: o });
        }
      }
    } else if (j.event === "result") {
      const r = j.result ?? {};
      out.push({ kind: "end", isError: r.status !== "SUCCESS", text: String(r.response ?? "") });
    } else if (j.type === "hook" && !hasStream) {
      const ev = j.hook_event_name;
      if (ev === "PreToolUse") {
        const id = j.tool_use_id ?? `h${n++}`;
        const k = keyOf(j);
        pending.set(k, [...(pending.get(k) ?? []), id]);
        out.push({ kind: "use", id, name: j.tool_name, input: j.tool_input ?? {} });
      } else if (ev === "PostToolUse") {
        const k = keyOf(j);
        const q = pending.get(k) ?? [];
        const id = j.tool_use_id ?? q.shift() ?? `h${n++}`;
        if (j.tool_use_id) pending.set(k, q.filter((x) => x !== id));
        const resp = typeof j.tool_response === "string" ? j.tool_response : JSON.stringify(j.tool_response ?? "");
        out.push({ kind: "result", id, isError: /"is_error":\s*true|"error"/.test(resp) && !/"success":\s*true/.test(resp), text: resp });
      } else if (ev === "UserPromptSubmit" && typeof j.prompt === "string") {
        out.push({ kind: "text", text: j.prompt });
      }
    }
  }
  return out;
}

export const WORKFLOWS: Record<string, string[][]> = {
  "wf-pulse": [
    ["pre-scout"], ["scout"], ["coder-hydrogen"], ["verify-fast"], ["format-fix"], ["guard"],
    ["reviewer?"], ["verify-tests"], ["métriques"], ["HITL"],
  ],
  "wf-cycle": [
    ["pre-scout"], ["scout"], ["planner"], ["coder-1", "coder-hydrogen"], ["verify-fast"], ["format-fix"],
    ["test-writer"], ["guard"], ["verify-tests"], ["qa-tester"], ["audit-static"], ["reviewer"],
    ["auditor?"], ["verify-full"], ["doc-sync"], ["métriques"], ["HITL"],
  ],
  "wf-feat": [
    ["pre-scout"], ["scout", "doc-researcher"], ["task-dispatcher"], ["planner"], ["boilerplate"],
    ["coder-1", "coder-hydrogen", "coder-argon"], ["verify-fast"], ["format-fix"], ["test-writer"],
    ["verify-tests"], ["qa-tester"], ["audit-static"], ["reviewer", "auditor?"], ["verify-full"],
    ["doc-sync"], ["diff-i18n"], ["translator"], ["HITL"],
  ],
  "wf-fix": [
    ["pre-scout"], ["find-callers"], ["test-writer"], ["coder-hydrogen", "coder-argon?"], ["verify-fast"],
    ["format-fix"], ["verify-tests"], ["audit-static"], ["reviewer?"], ["HITL"],
  ],
  "wf-debug": [["repro"], ["find-callers", "scout?"], ["hypothèses"], ["planner?"], ["rapport"]],
  "wf-hotfix": [
    ["triage"], ["pre-scout"], ["test-writer"], ["coder"], ["verify-fast"], ["format-fix"], ["verify-tests"],
    ["verify-full"], ["reviewer"], ["CONFIRM 1"], ["CONFIRM 2"], ["smoke-prod"], ["CONFIRM 3"],
  ],
  "wf-release": [
    ["release-readiness"], ["verify-full"], ["changelog"], ["checklist"], ["bump"], ["CONFIRM 1"],
    ["CONFIRM 2"], ["smoke-prod"],
  ],
};

const WORKFLOW_BY_TYPE: Record<string, string> = { flow: "wf-feat", feature: "wf-feat", cycle: "wf-cycle", pulse: "wf-pulse" };

/** wf-hotfix et wf-release sont interdits partout : ils auront leur propre onglet (« none » reste libre). */
const NOT_FROM_TICKET = ["wf-hotfix", "wf-release"];

/** Workflows interdits par type de ticket. Un override interdit est ignoré. */
const WORKFLOWS_DENIED: Record<string, string[]> = {
  flow: ["wf-cycle", "wf-pulse", "wf-fix", "wf-debug", ...NOT_FROM_TICKET],
  feature: ["wf-cycle", "wf-pulse", "wf-fix", "wf-debug", ...NOT_FROM_TICKET],
  cycle: ["wf-feat", "wf-fix", "wf-debug", ...NOT_FROM_TICKET],
  pulse: ["wf-feat", "wf-cycle", "wf-fix", "wf-debug", ...NOT_FROM_TICKET],
  bug: ["wf-feat", "wf-cycle", "wf-pulse", ...NOT_FROM_TICKET],
};

/** Ce workflow est-il permis pour ce type de ticket ? (sert au sélecteur et à workflowFor) */
export const workflowAllowed = (type: string, wf: string): boolean => !WORKFLOWS_DENIED[type]?.includes(wf);

/** Nombre max de pulses lancées en parallèle par wf-cycle (injecté dans le prompt). */
export const MAX_PARALLEL_PULSES = 2;

export interface CycleWavePulse {
  ticket: Ticket;
  p1Files: string[];
  dependsOn: string[];
}

export interface CycleWave {
  index: number;
  pulses: CycleWavePulse[];
  reason: string;
}

const FINAL_PHASE_RE = /\b(recette|v[ée]rif(?:ier|ication)\s+(?:finale?|compl[èe]te|globale)|audit\s+final|doc(?:umentation)?\s+finale?)\b/i;

function extractP1ForWave(t: Ticket): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const clean = s.trim().replace(/^\.\/+/, "").replace(/^\/+/, "").split("#")[0].split(":")[0];
    if (!clean || clean.includes(" ") || (!clean.includes(".") && !clean.includes("/")) || /\*\(/.test(clean)) return;
    out.add(clean);
  };
  for (const f of t.promptContract?.contextFiles ?? []) add(f);
  const p1 = t.body.match(/\*\*P1[^*\n]*\*\*\s*:\s*([^\n]+|\n(?:\s*-\s*[^\n]+\n?)+)/i);
  if (p1) for (const m of p1[0].matchAll(/`([^`\n]+)`/g)) add(m[1]);
  if (!out.size) {
    for (const m of t.body.matchAll(/`((?:src|scripts|src-tauri|docs|app|lib|packages|tests?)\/[a-zA-Z0-9_./-]+)`/g)) add(m[1]);
  }
  return [...out].sort();
}

function p1Collide(a: string, b: string): boolean {
  if (a === b) return true;
  const ba = a.split("/").pop();
  const bb = b.split("/").pop();
  return (!a.includes("/") || !b.includes("/")) && !!ba && ba === bb;
}

/** Calcule les vagues parallèles d'un cycle (miroir exact de `planParallelWaves` dans wf-runner.mjs). */
export function computeCycleWaves(cycle: Ticket, children: Ticket[], maxParallel = MAX_PARALLEL_PULSES): CycleWave[] {
  const forceSerial = /ex[ée]cution\s+en\s+s[ée]rie/i.test(cycle.body);
  const cap = forceSerial ? 1 : Math.max(1, Math.floor(maxParallel) || 1);
  const items = children
    .filter((t) => t.type === "pulse" || t.type === "bug")
    .map((t) => ({
      ticket: t,
      p1Files: extractP1ForWave(t),
      dependsOn: [...(t.links.depends_on ?? [])],
      isFinal: FINAL_PHASE_RE.test(t.title),
    }))
    .sort((a, b) => a.ticket.order - b.ticket.order);
  const implIds = items.filter((i) => !i.isFinal).map((i) => i.ticket.id);
  for (const it of items) if (it.isFinal && !it.dependsOn.length && implIds.length) it.dependsOn = implIds;

  const ids = new Set(items.map((i) => i.ticket.id));
  const placed = new Set<string>();
  const waves: CycleWave[] = [];
  while (placed.size < items.length) {
    const ready = items.filter((i) => !placed.has(i.ticket.id) && i.dependsOn.every((d) => !ids.has(d) || placed.has(d)));
    if (!ready.length) {
      const next = items.find((i) => !placed.has(i.ticket.id));
      if (!next) break;
      placed.add(next.ticket.id);
      waves.push({ index: waves.length + 1, pulses: [next], reason: "dépendance circulaire" });
      continue;
    }
    const wave: CycleWavePulse[] = [];
    const reserved: string[] = [];
    const conflictFiles = new Set<string>();
    let reason = "";
    for (const cand of ready) {
      if (wave.length >= cap) break;
      if (!cand.p1Files.length) {
        if (!wave.length) { wave.push(cand); reason = "P1 non précisé"; break; }
        continue;
      }
      const hit = cand.p1Files.find((f) => reserved.some((rf) => p1Collide(f, rf)));
      if (hit) {
        conflictFiles.add(hit.split("/").pop() ?? hit);
        continue;
      }
      wave.push(cand);
      reserved.push(...cand.p1Files);
    }
    if (!wave.length) wave.push(ready[0]);
    for (const p of wave) placed.add(p.ticket.id);
    if (conflictFiles.size) {
      reason = `collision P1 (${[...conflictFiles].slice(0, 2).join(", ")})`;
    }
    waves.push({
      index: waves.length + 1,
      pulses: wave,
      reason: wave.length > 1 ? `∥ ${wave.length} en parallèle` : forceSerial ? "série imposée" : reason || "série",
    });
  }
  return waves;
}

/** Vérifie si un cycle peut être lancé en parallèle d'autres runs actifs selon les limites WIP PULSE et `depends_on`. */
export function canLaunchParallelCycle(
  cycle: Ticket,
  allTickets: Ticket[],
  activeRuns: { ticketId: string; mode?: string }[],
  mode: "auto" | "human",
  limits: { autopilot?: number; copilot?: number } = {},
): { ok: true } | { ok: false; reason: string } {
  if (cycle.type !== "cycle") {
    return { ok: false, reason: "Seuls plusieurs cycles peuvent tourner en parallèle dans des worktrees isolés." };
  }
  if (activeRuns.some((r) => r.ticketId === cycle.id)) {
    return { ok: false, reason: `Le cycle ${cycle.id} est déjà en cours d'exécution.` };
  }
  const byId = new Map(allTickets.map((t) => [t.id, t]));
  for (const depId of cycle.links.depends_on ?? []) {
    const dep = byId.get(depId);
    if (dep && dep.status !== "done") {
      return { ok: false, reason: `${cycle.id} dépend de ${depId} (statut : ${dep.status}).` };
    }
  }
  const maxActive = mode === "auto" ? Math.max(1, limits.autopilot ?? 2) : Math.max(1, limits.copilot ?? 1);
  if (activeRuns.length >= maxActive) {
    return {
      ok: false,
      reason: `Limite WIP PULSE atteinte (${activeRuns.length}/${maxActive} cycle${maxActive > 1 ? "s" : ""} en parallèle en mode ${mode === "auto" ? "Autopilot" : "Co-pilot"}).`,
    };
  }
  return { ok: true };
}

/** Message affiché sous le sélecteur : block = lancement impossible, warn = recommandation. children = pulses du ticket. */
export function workflowNotice(ticket: { type: string }, wf: string | null, children: number, max = MAX_PARALLEL_PULSES):{ level: "block" | "warn"; text: string } | null {
  if (ticket.type !== "cycle") return null;
  if (wf === "wf-pulse")
    return children
      ? { level: "warn", text: "wf-pulse sur un cycle : lance toutes les pulses une par une, ou une pulse précise via son propre ticket. Pour paralléliser, choisis wf-cycle." }
      : { level: "block", text: "Aucune pulse : wf-pulse ne peut pas se lancer. Crée d'abord les pulses, via ce ticket (wf-cycle découpe) ou à la main." };
  if (wf === "wf-cycle" && children)
    return { level: "warn", text: `wf-cycle lance les pulses indépendantes en parallèle. Limite du projet : ${max} pulse${max > 1 ? "s" : ""} à la fois (réglable dans le projet), demandée à l'agent dans le prompt.` };
  return null;
}

/** Workflow d'un ticket : override, puis bug (/wf-fix cause connue, /wf-debug inconnue), puis son type (feature, cycle, pulse), puis le workflow du projet. */
export function workflowFor(project: { workflow: string } | null, ticket: { type: string; cause?: string; workflow?: string } | undefined): string | null {
  if (ticket?.workflow && workflowAllowed(ticket.type, ticket.workflow)) return ticket.workflow === "none" ? null : ticket.workflow;
  if (ticket?.type === "bug") return ticket.cause === "unknown" ? "wf-debug" : "wf-fix";
  if (ticket && WORKFLOW_BY_TYPE[ticket.type]) return WORKFLOW_BY_TYPE[ticket.type];
  return project && project.workflow !== "none" ? project.workflow : null;
}

export const WORKFLOW_LABELS: Record<string, string> = {
  "wf-pulse": "/wf-pulse : micro-tâche, 1 à 3 fichiers",
  "wf-cycle": "/wf-cycle : tâche moyenne avec plan",
  "wf-feat": "/wf-feat : feature multi-domaines",
  "wf-fix": "/wf-fix : bug à cause plausible",
  "wf-debug": "/wf-debug : bug à cause inconnue (lecture seule)",
  "wf-hotfix": "/wf-hotfix : correctif prod urgent",
  "wf-release": "/wf-release : mise en production",
  none: "Aucun : prompt direct à l'agent",
};

export interface WorkflowBranchInfo {
  retries: Array<{ from: string; to: string }>;
  exits: Array<{ from: string; label: string }>;
}

const WORKFLOW_BRANCHES: Record<string, WorkflowBranchInfo> = {
  "wf-pulse": {
    retries: [
      { from: "verify-fast", to: "coder-hydrogen" },
      { from: "verify-tests", to: "coder-hydrogen" },
    ],
    exits: [{ from: "coder-hydrogen", label: "Alerte échec Pulse" }],
  },
  "wf-cycle": {
    retries: [
      { from: "verify-fast", to: "coder-hydrogen" },
      { from: "verify-tests", to: "test-writer" },
      { from: "qa-tester", to: "test-writer" },
      { from: "reviewer", to: "coder-1" },
    ],
    exits: [{ from: "verify-full", label: "Alerte échec Cycle" }],
  },
  "wf-feat": {
    retries: [
      { from: "verify-fast", to: "coder-hydrogen" },
      { from: "verify-tests", to: "test-writer" },
      { from: "qa-tester", to: "test-writer" },
      { from: "reviewer", to: "coder-1" },
    ],
    exits: [{ from: "verify-full", label: "Alerte échec Feat" }],
  },
  "wf-fix": {
    retries: [
      { from: "verify-fast", to: "coder-hydrogen" },
      { from: "verify-tests", to: "coder-hydrogen" },
    ],
    exits: [{ from: "audit-static", label: "Alerte échec Fix" }],
  },
  "wf-hotfix": {
    retries: [
      { from: "verify-fast", to: "coder" },
      { from: "verify-tests", to: "coder" },
      { from: "verify-full", to: "coder" },
    ],
    exits: [{ from: "smoke-prod", label: "Rollback / Alerte" }],
  },
  "wf-release": {
    retries: [],
    exits: [
      { from: "verify-full", label: "Annulation Release" },
      { from: "smoke-prod", label: "Rollback Release" },
    ],
  },
};

export function workflowBranches(workflow: string | null): WorkflowBranchInfo {
  return (workflow && WORKFLOW_BRANCHES[workflow]) || { retries: [], exits: [] };
}

export type NodeStatus = "pending" | "running" | "done" | "failed" | "skipped" | "waiting";

/** script = scripts/*.sh déterministe ; human = validation humaine ; agent = sous-agent Claude. */
export type NodeKind = "agent" | "script" | "human";

const SCRIPT_KEYS = new Set([
  "pre-scout", "verify-fast", "format-fix", "verify-tests", "verify-full", "guard", "audit-static", "find-callers",
  "diff-i18n", "run-metrics", "metriques", "changelog", "release-readiness", "smoke-prod", "doc-sync",
]);
export const nodeKind = (key: string): NodeKind =>
  SCRIPT_KEYS.has(key) ? "script" : /^(hitl|confirm)/.test(key) ? "human" : "agent";

export interface WNode {
  key: string;
  kind: NodeKind;
  name: string;
  optional: boolean;
  status: NodeStatus;
  attempts: number;
  opus: boolean;
  /** Ordre d'apparition dans le flux (pour savoir ce qui vient de se passer). */
  seenAt: number;
}

export interface WorkflowState {
  workflow: string | null;
  steps: WNode[][];
  extras: WNode[];
}

const ALIASES: Record<string, string[]> = {
  metriques: ["run-metrics", "metrics"],
  hitl: ["hitl", "validation humaine"],
  hypotheses: ["hypothese"],
};

export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\?$/, "")
    .replace(/^wf[-_:]/, "")
    .trim();

function mentions(text: string, key: string): boolean {
  const t = normalize(text);
  const keys = [key, ...(ALIASES[key] ?? [])];
  return keys.some((k) => new RegExp(`(^|[^a-z0-9-])${k.replace(/[-]/g, "[-_ ]")}([^a-z0-9-]|$)`).test(t));
}

function detectWorkflow(text: string): string | null {
  const m = text.match(/\/?(wf-(?:pulse|cycle|feat|fix|debug|hotfix|release))\b/);
  return m ? m[1] : null;
}

/** Reconstruit l'état du workflow à partir des lignes d'une session. */
export function workflowState(session: SessionRecord | undefined, hint?: string | null): WorkflowState | null {
  if (!session) return null;
  let workflow: string | null = hint ?? null;
  const steps: WNode[][] = [];
  const extras: WNode[] = [];
  const byKey = new Map<string, WNode>();
  const build = (wf: string) => {
    steps.length = 0;
    byKey.clear();
    for (const step of WORKFLOWS[wf] ?? []) {
      steps.push(
        step.map((n) => {
          const node: WNode = { key: normalize(n), kind: nodeKind(normalize(n)), name: n.replace(/\?$/, ""), optional: n.endsWith("?"), status: "pending", attempts: 0, opus: false, seenAt: -1 };
          byKey.set(node.key, node);
          return node;
        }),
      );
    }
  };
  if (workflow) build(workflow);

  const toolNode = new Map<string, WNode>();
  let tick = 0;
  let finished = false;
  let failed = false;

  const findNode = (text: string): WNode | undefined => {
    const k = normalize(text);
    if (byKey.has(k)) return byKey.get(k);
    for (const node of byKey.values()) if (mentions(text, node.key)) return node;
    return undefined;
  };
  const start = (node: WNode, toolId?: string) => {
    if (node.status !== "running") node.attempts += 1;
    node.status = "running";
    node.seenAt = tick;
    if (toolId) toolNode.set(toolId, node);
  };

  for (const ev of sessionEvents(session)) {
    tick++;
    if (ev.kind === "text") {
      if (!workflow) {
        const wf = detectWorkflow(ev.text);
        if (wf) build((workflow = wf));
      }
      if (/ESCALADE_OPUS/.test(ev.text)) for (const n of byKey.values()) if (n.status === "running") n.opus = true;
    } else if (ev.kind === "use") {
      const input = ev.input ?? {};
      if (ev.name === "Skill" || ev.name === "SlashCommand") {
        const wf = detectWorkflow(String(input.skill ?? input.command ?? input.name ?? ""));
        if (wf && wf !== workflow) build((workflow = wf));
        continue;
      }
      if (ev.name === "Task" || ev.name === "Agent") {
        const label = String(input.subagent_type ?? input.description ?? "agent");
        let node = findNode(label);
        if (!node) {
          const key = normalize(label);
          node = extras.find((x) => x.key === key);
          if (!node) {
            node = { key, kind: "agent", name: label.replace(/^wf-/, ""), optional: false, status: "pending", attempts: 0, opus: false, seenAt: -1 };
            extras.push(node);
          }
        }
        start(node, ev.id);
        if (/opus/i.test(String(input.model ?? ""))) node.opus = true;
        continue;
      }
      if (ev.name === "Bash") {
        const cmd = String(input.command ?? "");
        // Seuls les scripts du workflow (scripts/X.sh, wf-log.sh) comptent comme des nœuds ;
        // un simple « echo … >> carnet » qui cite un agent n'en est pas un.
        if (!/\.sh\b|wf-log/.test(cmd) || /^\s*(echo|printf|cat)\b/.test(cmd) || /wf-decision/.test(cmd)) continue;
        const node = findNode(cmd);
        if (!node) continue;
        if (/wf-log/.test(cmd)) {
          if (/\b(fail|failed|error|ko|echec)\b/i.test(cmd)) node.status = "failed";
          else if (/\b(skip|skipped)\b/i.test(cmd)) node.status = "skipped";
          else if (/\b(done|end|ok|pass|passed|success|fin)\b/i.test(cmd)) node.status = "done";
          else start(node);
          node.seenAt = tick;
        } else start(node, ev.id);
      }
    } else if (ev.kind === "result") {
      const node = toolNode.get(ev.id);
      if (!node) continue;
      if (/ESCALADE_OPUS/.test(ev.text)) node.opus = true;
      node.status = ev.isError ? "failed" : "done";
      toolNode.delete(ev.id);
    } else if (ev.kind === "end") {
      finished = true;
      failed = ev.isError;
      if (!workflow) {
        const wf = detectWorkflow(ev.text);
        if (wf) build((workflow = wf));
      }
    }
  }

  // Inférences : une étape plus loin a démarré, donc les nœuds non vus avant elle ont été sautés,
  // et un nœud « running » sans résultat explicite est terminé.
  const flat = steps.flat();
  const lastSeen = flat.reduce((m, n, i) => (n.seenAt >= 0 ? i : m), -1);
  flat.forEach((n, i) => {
    if (i < lastSeen && n.status === "pending") n.status = "skipped";
    if (i < lastSeen && n.status === "running" && flat.slice(i + 1).some((x) => x.seenAt > n.seenAt && x.status !== "pending"))
      n.status = n.status === "running" && !toolNodeHas(toolNode, n) ? "done" : n.status;
  });
  if (finished) {
    for (const n of [...flat, ...extras]) if (n.status === "running") n.status = failed ? "failed" : "done";
    const hitl = byKey.get("hitl");
    if (hitl && !failed) {
      for (const n of flat) if (n.status === "pending" && n !== hitl) n.status = "skipped";
      hitl.status = "waiting";
    }
  }
  if (!workflow && !extras.length) return null;
  return { workflow, steps, extras };
}

function toolNodeHas(m: Map<string, WNode>, n: WNode) {
  for (const v of m.values()) if (v === n) return true;
  return false;
}

/** Nœuds actuellement en cours (agents actifs). */
export const activeNodes = (w: WorkflowState | null) =>
  w ? [...w.steps.flat(), ...w.extras].filter((n) => n.status === "running") : [];

/** Id d'étape du carnet (wf-log.sh) → clé du nœud de la carte. */
const JOURNAL_KEYS: Record<string, string> = {
  code_scout: "scout", planner_neon: "planner", boilerplate_writer: "boilerplate", coder1: "coder-1",
  check_fast: "verify-fast", check1: "verify-fast", check2: "verify-fast", run_tests: "verify-tests",
  neon_reviewer: "reviewer", code_auditor: "auditor", hydrogen_doc_sync: "doc-sync", metrics: "metriques",
  validation_finale: "hitl",
};
const JOURNAL_STATUS: Record<string, NodeStatus> = { "▶": "running", "✅": "done", "❌": "failed", "⏭": "skipped", "⛔": "failed" };

/**
 * Le carnet fait foi : le dernier résultat journalisé d'une étape fixe l'état de son nœud (et le nombre d'essais),
 * la dernière question sans réponse met la validation humaine en attente, la livraison la termine.
 * rows = lignes de tableau du carnet (cellules).
 */
export function applyJournal(wf: WorkflowState | null, rows: string[][]): WorkflowState | null {
  if (!wf || !rows.length) return wf;
  const clone = (n: WNode): WNode => ({ ...n });
  const steps = wf.steps.map((st) => st.map(clone));
  const extras = wf.extras.map(clone);
  const byKey = new Map([...steps.flat(), ...extras].map((n) => [n.key, n]));
  const timed = rows.filter((c) => /^\d\d:\d\d/.test(c[0]));
  let seen = 0;
  for (const c of timed.filter((r) => r.length === 4)) {
    const m = c[1].match(/\(([a-z0-9_]+)\)$/);
    const id = m?.[1] ?? c[1];
    const node = byKey.get(JOURNAL_KEYS[id] ?? normalize(id.replace(/_/g, "-")));
    if (!node) continue;
    node.status = JOURNAL_STATUS[c[2].split(" ")[0]] ?? node.status;
    // Un START précède chaque essai ; sans START (anciens carnets) on compte les résultats.
    const mine = timed.filter((r) => r.length === 4 && r[1] === c[1]);
    const starts = mine.filter((r) => r[2].startsWith("▶")).length;
    node.attempts = starts || mine.length;
    node.seenAt = Math.max(node.seenAt, ++seen);
  }
  const hitl = byKey.get("hitl");
  if (hitl) {
    const last = timed.filter((r) => r.length === 3 && /^(QUESTION|DECISION|AUTO)$/.test(r[1])).pop();
    const shipped = timed.some((r) => r.length === 4 && /\(ship\)$/.test(r[1]) && r[2].startsWith("✅"));
    if (shipped || (last && last[1] !== "QUESTION")) hitl.status = "done";
    else if (last) hitl.status = "waiting";
  }
  return { ...wf, steps, extras };
}

/**
 * Le carnet n'écrit qu'à la fin d'une étape : tant qu'une session tourne et qu'aucun nœud n'est « en cours »,
 * l'étape qui suit la dernière terminée est celle qui travaille (les agents d'une étape parallèle s'allument ensemble).
 */
export function inferActive(wf: WorkflowState | null, live: boolean): WorkflowState | null {
  if (!wf || !live) return wf;
  const all = [...wf.steps.flat(), ...wf.extras];
  if (all.some((n) => n.status === "running" || n.status === "waiting")) return wf;
  const lastDone = wf.steps.reduce((m, st, i) => (st.some((n) => n.status === "done" || n.status === "failed") ? i : m), -1);
  const i = wf.steps.findIndex((st, k) => k > lastDone && st.some((n) => n.status === "pending" && n.kind !== "human"));
  if (i < 0) return wf;
  const steps = wf.steps.map((st, k) => (k === i ? st.map((n) => (n.status === "pending" && !n.optional ? { ...n, status: "running" as const, attempts: Math.max(n.attempts, 1) } : n)) : st));
  return { ...wf, steps };
}
