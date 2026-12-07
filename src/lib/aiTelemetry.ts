import { api } from "./api";
import type { AiEngine, Project, Settings } from "./types";
import { getVaultRoot, projectCwd } from "./vault";

export type AiErrorType = "json_parse" | "cli_error" | "timeout" | "empty" | "quota" | "interrupted" | "unknown";

export interface AiCallEvent {
  id: string;
  ts: string;
  project: string;
  ticketId?: string;
  action: string;
  engine: AiEngine;
  model?: string;
  durationMs: number;
  ok: boolean;
  errorType?: AiErrorType;
  errorMessage?: string;
  promptChars?: number;
  outputChars?: number;
}

const MAX_EVENTS = 200;
const REL_PATH = ".pulsesdeck/ai-events.json";

const lsKey = (slug: string) => `pulsedeck.aiEvents.${slug}`;

export function classifyAiError(err: unknown): { errorType: AiErrorType; errorMessage: string } {
  const msg = err instanceof Error ? err.message : String(err);
  const low = msg.toLowerCase();
  if (low.includes("quota") || low.includes("resource_exhausted") || low.includes("429") || low.includes("rate limit")) {
    return { errorType: "quota", errorMessage: msg.slice(0, 400) };
  }
  if (low.includes("interrompue") || low.includes("stop manuel")) {
    return { errorType: "interrupted", errorMessage: msg.slice(0, 400) };
  }
  if (low.includes("pas de json") || low.includes("json") || low.includes("unexpected token")) {
    return { errorType: "json_parse", errorMessage: msg.slice(0, 400) };
  }
  if (low.includes("timeout") || low.includes("expir")) {
    return { errorType: "timeout", errorMessage: msg.slice(0, 400) };
  }
  if (low.includes("vide") || low.includes("empty")) {
    return { errorType: "empty", errorMessage: msg.slice(0, 400) };
  }
  if (low.includes("introuvable") || low.includes("enoent") || low.includes("exit") || low.includes("code ") || low.includes("cli")) {
    return { errorType: "cli_error", errorMessage: msg.slice(0, 400) };
  }
  return { errorType: "unknown", errorMessage: msg.slice(0, 400) };
}

const projectSlug = (project?: Project | null) => project?.slug || "_global";
const telemetryCwd = (project?: Project | null) => (project ? projectCwd(project) : getVaultRoot());

function eventsFilePath(project?: Project | null): string | null {
  const cwd = telemetryCwd(project);
  return cwd ? `${cwd}/${REL_PATH}` : null;
}

export async function loadAiEvents(project?: Project | null): Promise<AiCallEvent[]> {
  const slug = projectSlug(project);
  const file = eventsFilePath(project);
  if (file) {
    try {
      const raw = await api.readAbs(file, 2_000_000);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      /* fallback localStorage */
    }
  }
  try {
    const raw = localStorage.getItem(lsKey(slug));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function recordAiEvent(
  project: Project | null | undefined,
  event: Omit<AiCallEvent, "id" | "ts" | "project">,
): Promise<void> {
  try {
    const slug = projectSlug(project);
    const existing = await loadAiEvents(project);
    const full: AiCallEvent = {
      ...event,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: new Date().toISOString(),
      project: slug,
    };
    const next = [full, ...existing].slice(0, MAX_EVENTS);
    const json = JSON.stringify(next, null, 2) + "\n";
    const file = eventsFilePath(project);
    if (file) {
      await api.writeAbs(file, json).catch(() => {});
    }
    try {
      localStorage.setItem(lsKey(slug), json);
    } catch {
      /* ignore */
    }
    const inEst = Math.ceil((event.promptChars ?? 0) / 4);
    const outEst = Math.ceil((event.outputChars ?? 0) / 4);
    await appendTraceLog(project, {
      kind: "ai_call",
      action: event.action,
      ticketId: event.ticketId,
      engine: event.engine,
      model: event.model,
      durationMs: event.durationMs,
      ok: event.ok,
      errorType: event.errorType,
      errorMessage: event.errorMessage,
      estInputTokens: inEst,
      estOutputTokens: outEst,
    });
    if (inEst > 0 || outEst > 0) {
      await recordTokenUsage(project, {
        source: "ai_call",
        action: event.action,
        ticketId: event.ticketId,
        engine: event.engine,
        model: event.model,
        durationSec: Math.round(event.durationMs / 1000),
        inputTokens: inEst,
        outputTokens: outEst,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        totalTokens: inEst + outEst,
        exact: false,
        ok: event.ok,
      });
    }
  } catch {
    /* telemetry must never break the caller */
  }
}

export async function clearAiEvents(project?: Project | null): Promise<void> {
  const file = eventsFilePath(project);
  if (file) await api.writeAbs(file, "[]\n").catch(() => {});
  try {
    localStorage.removeItem(lsKey(projectSlug(project)));
  } catch {
    /* ignore */
  }
}

export function modelForSettings(settings: Settings): string | undefined {
  return settings.engine === "local" ? settings.localAiModel?.trim() || undefined : undefined;
}

// ---------- Logs bruts (.pulsesdeck/logs/) & Comptabilité Tokens (.pulsesdeck/token-ledger.json) ----------

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  costUsd?: number;
  exact: boolean;
}

export interface TokenLedgerEntry extends TokenUsage {
  id: string;
  ts: string;
  project: string;
  source: "session" | "terminal" | "ai_call";
  action: string;
  ticketId?: string;
  engine: string;
  model?: string;
  durationSec?: number;
  sessionId?: string;
  ok: boolean;
  errorReason?: string;
  toolCount?: number;
  bashCount?: number;
  duplicateReads?: number;
  peakContextTokens?: number;
}

export interface SessionToolStats {
  toolCount: number;
  bashCount: number;
  duplicateReads: number;
  peakContextTokens: number;
}

const TRACE_REL = ".pulsesdeck/logs/trace.jsonl";
const LEDGER_REL = ".pulsesdeck/token-ledger.json";
const MAX_LEDGER = 500;
const ledgerLsKey = (slug: string) => `pulsedeck.tokenLedger.${slug}`;

/** Extrait la consommation exacte de tokens depuis les lignes stream-json (Claude Code ou AGY). */
export function extractSessionTokens(lines: string[]): TokenUsage | null {
  let lastResult: any = null;
  let sumIn = 0;
  let sumOut = 0;
  let sumCacheRead = 0;
  let sumCacheCreate = 0;
  let hasStepUsage = false;

  for (const l of lines) {
    let j: any;
    try {
      j = JSON.parse(l);
    } catch {
      continue;
    }
    const resObj = j?.event === "result" && j?.result && typeof j.result === "object" ? j.result : j;
    if (j?.type === "result" || j?.event === "result" || (typeof resObj?.status === "string" && resObj?.usage)) {
      lastResult = resObj;
    }
    const u =
      j?.type === "assistant"
        ? j?.message?.usage
        : j?.event === "step_update" && j?.step_update?.state === "DONE"
          ? j?.step_update?.usage
          : null;
    if (u && typeof u === "object") {
      hasStepUsage = true;
      sumIn += Number(u.input_tokens) || 0;
      sumOut += (Number(u.output_tokens) || 0) + (Number(u.thinking_tokens) || 0);
      sumCacheRead += Number(u.cache_read_input_tokens ?? u.cache_read_tokens) || 0;
      sumCacheCreate += Number(u.cache_creation_input_tokens) || 0;
    }
  }

  const ru = lastResult?.usage;
  if (ru && typeof ru === "object") {
    const inputTokens = Number(ru.input_tokens) || 0;
    const outputTokens = (Number(ru.output_tokens) || 0) + (Number(ru.thinking_tokens) || 0);
    const cacheReadTokens = Number(ru.cache_read_input_tokens ?? ru.cache_read_tokens) || 0;
    const cacheCreationTokens = Number(ru.cache_creation_input_tokens) || 0;
    const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens;
    return {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
      totalTokens,
      costUsd: typeof lastResult.total_cost_usd === "number" ? lastResult.total_cost_usd : undefined,
      exact: true,
    };
  }

  if (hasStepUsage) {
    return {
      inputTokens: sumIn,
      outputTokens: sumOut,
      cacheReadTokens: sumCacheRead,
      cacheCreationTokens: sumCacheCreate,
      totalTokens: sumIn + sumOut + sumCacheRead + sumCacheCreate,
      costUsd: typeof lastResult?.total_cost_usd === "number" ? lastResult.total_cost_usd : undefined,
      exact: true,
    };
  }

  return null;
}

/** Extrait le nombre d'outils, de commandes shell, de relectures et le pic de contexte d'une session. */
export function extractSessionToolStats(lines: string[]): SessionToolStats {
  let toolCount = 0;
  let bashCount = 0;
  let duplicateReads = 0;
  let peakContextTokens = 0;
  const readPaths = new Set<string>();

  for (const l of lines) {
    let j: any;
    try {
      j = JSON.parse(l);
    } catch {
      continue;
    }
    if (j?.event === "step_update") {
      const u = j.step_update;
      const ctx = Number(u?.usage?.cache_read_tokens) || 0;
      if (ctx > peakContextTokens) peakContextTokens = ctx;
      if (u?.step_type === "tool" && u?.state === "DONE") {
        toolCount++;
        const name = String(u.tool_name ?? "");
        if (name === "run_command" || name === "Bash") bashCount++;
        if (name === "read_file" || name === "view_file" || name === "Read") {
          const p = String(u.tool_info?.parameters?.Path ?? u.tool_info?.parameters?.file_path ?? "").trim();
          const sLine = u.tool_info?.parameters?.StartLine ?? "";
          const eLine = u.tool_info?.parameters?.EndLine ?? "";
          if (p) {
            const key = `${p}:${sLine}-${eLine}`;
            if (readPaths.has(key)) duplicateReads++;
            else readPaths.add(key);
          }
        }
      }
    } else if (j?.type === "assistant") {
      const ctx = Number(j?.message?.usage?.cache_read_input_tokens) || 0;
      if (ctx > peakContextTokens) peakContextTokens = ctx;
      for (const c of j?.message?.content ?? []) {
        if (c?.type !== "tool_use") continue;
        toolCount++;
        if (c.name === "Bash" || c.name === "run_command") bashCount++;
        if (c.name === "Read" || c.name === "read_file") {
          const p = String(c.input?.file_path ?? c.input?.Path ?? "").trim();
          const sLine = c.input?.StartLine ?? c.input?.offset ?? "";
          const eLine = c.input?.EndLine ?? c.input?.limit ?? "";
          if (p) {
            const key = `${p}:${sLine}-${eLine}`;
            if (readPaths.has(key)) duplicateReads++;
            else readPaths.add(key);
          }
        }
      }
    }
  }
  return { toolCount, bashCount, duplicateReads, peakContextTokens };
}

/** Détecte si une session a échoué (code != 0, jetski auto-denied, status != SUCCESS, is_error) et retourne la raison. */
export function detectSessionFailure(lines: string[], exitCode: number | null): string | null {
  // 1) Vraie erreur du moteur d'abord (AGY_ERROR en stderr, ex. quota 429), avant le texte de réponse tronqué.
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l || !l.includes("AGY_ERROR")) continue;
    try {
      const j = JSON.parse(l);
      const m = String(j?.text ?? "").match(/AGY_ERROR:\s*(\{.*\})/s);
      if (m) {
        const e = JSON.parse(m[1]);
        if (typeof e?.short_error === "string" && e.short_error.trim()) return e.short_error.trim().slice(0, 300);
      }
    } catch {
      /* ignore */
    }
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l) continue;
    try {
      const j = JSON.parse(l);
      if (j?.event === "result" && j?.result && j.result.status && j.result.status !== "SUCCESS") {
        const msg =
          typeof j.result.error === "string" && j.result.error.trim()
            ? j.result.error.trim()
            : typeof j.result.response === "string" && j.result.response.trim()
              ? j.result.response.trim()
              : String(j.result.status);
        return msg.slice(0, 300);
      }
      if (j?.type === "result" && j?.is_error) {
        const msg = typeof j.result === "string" && j.result.trim() ? j.result.trim() : "Erreur retournée par l'agent";
        return msg.slice(0, 300);
      }
      if (j?.type === "stderr" && typeof j.text === "string" && /jetski: no output produced|auto-denied/i.test(j.text)) {
        return j.text.trim().slice(0, 300);
      }
    } catch {
      /* ignore */
    }
  }
  if (exitCode !== null && exitCode !== 0) {
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const j = JSON.parse(lines[i]);
        if (j?.type === "stderr" && typeof j.text === "string" && j.text.trim()) {
          return `Code ${exitCode} — ${j.text.trim().slice(0, 260)}`;
        }
      } catch {
        /* ignore */
      }
    }
    return `Code de sortie ${exitCode}`;
  }
  if (exitCode === null) return "Session interrompue (STOP manuel ou signal), sans résultat final.";
  return null;
}

/** Détecte l'ID de conversation/session natif (AGY conversation_id ou Claude session_id) pour --resume. */
export function extractSessionResumeId(lines: string[]): string | null {
  for (const l of lines) {
    if (!l || (!l.includes("conversation_id") && !l.includes("session_id"))) continue;
    try {
      const j = JSON.parse(l);
      if (typeof j?.conversation_id === "string" && j.conversation_id.trim()) return j.conversation_id.trim();
      if (typeof j?.result?.conversation_id === "string" && j.result.conversation_id.trim()) {
        return j.result.conversation_id.trim();
      }
      if (typeof j?.step_update?.conversation_id === "string" && j.step_update.conversation_id.trim()) {
        return j.step_update.conversation_id.trim();
      }
      if (typeof j?.session_id === "string" && j.session_id.trim()) return j.session_id.trim();
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** Détecte le moteur IA depuis les lignes d'une session (agy, claude ou local). */
export function detectSessionEngine(lines: string[]): string {
  for (const l of lines) {
    if (l.includes('"event":"step_update"') || l.includes('"event":"result"')) return "agy";
    if (l.includes('"type":"system"') || l.includes('"type":"assistant"')) return "claude";
  }
  return "—";
}

/** Détecte le modèle IA utilisé dans une session (Claude model, AGY model, etc.). */
export function detectSessionModel(lines: string[]): string | undefined {
  for (const l of lines) {
    try {
      const j = JSON.parse(l);
      if (j?.type === "system" && typeof j.model === "string" && j.model) return j.model;
      if (j?.type === "assistant" && typeof j.message?.model === "string" && j.message.model) return j.message.model;
      if (j?.event === "result" && typeof j.result?.model === "string" && j.result.model) return j.result.model;
      if (typeof j?.model === "string" && j.model) return j.model;
    } catch {
      /* ignore */
    }
    const m = l.match(/AGY_MODEL=([a-zA-Z0-9._-]+)/);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

/** Ajoute une ligne JSONL dans `.pulsesdeck/logs/trace.jsonl` (log pur et dur). */
export async function appendTraceLog(
  project: Project | null | undefined,
  entry: Record<string, unknown>,
): Promise<void> {
  const cwd = telemetryCwd(project);
  if (!cwd) return;
  const path = `${cwd}/${TRACE_REL}`;
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry });
  try {
    const prev = (await api.readAbs(path, 5_000_000)) ?? "";
    const next = prev ? `${prev.replace(/\n$/, "")}\n${line}\n` : `${line}\n`;
    await api.writeAbs(path, next);
  } catch {
    /* ignore */
  }
}

/** Sauvegarde le prompt exact envoyé au démarrage d'une session dans `.pulsesdeck/logs/sessions/`. */
export async function saveSessionPromptLog(
  project: Project,
  ticketId: string,
  sessionId: string,
  prompt: string,
): Promise<string | null> {
  const cwd = projectCwd(project);
  if (!cwd || !prompt.trim()) return null;
  const day = new Date().toISOString().slice(0, 10);
  const safeTicket = ticketId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeSid = sessionId.slice(0, 8).replace(/[^a-zA-Z0-9_-]/g, "_");
  const path = `${cwd}/.pulsesdeck/logs/sessions/${day}-${safeTicket}-${safeSid}.prompt.md`;
  try {
    await api.writeAbs(path, prompt);
    return path;
  } catch {
    return null;
  }
}

/** Sauvegarde les lignes brutes complètes d'une session dans `.pulsesdeck/logs/sessions/`. */
export async function saveSessionRawLog(
  project: Project,
  ticketId: string,
  sessionId: string,
  lines: string[],
): Promise<string | null> {
  const cwd = projectCwd(project);
  if (!cwd || !lines.length) return null;
  const day = new Date().toISOString().slice(0, 10);
  const safeTicket = ticketId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeSid = sessionId.slice(0, 8).replace(/[^a-zA-Z0-9_-]/g, "_");
  const path = `${cwd}/.pulsesdeck/logs/sessions/${day}-${safeTicket}-${safeSid}.jsonl`;
  try {
    await api.writeAbs(path, lines.join("\n") + "\n");
    return path;
  } catch {
    return null;
  }
}

export async function loadTokenLedger(project?: Project | null): Promise<TokenLedgerEntry[]> {
  const slug = projectSlug(project);
  const cwd = telemetryCwd(project);
  if (cwd) {
    try {
      const raw = await api.readAbs(`${cwd}/${LEDGER_REL}`, 4_000_000);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      /* fallback */
    }
  }
  try {
    const raw = localStorage.getItem(ledgerLsKey(slug));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function recordTokenUsage(
  project: Project | null | undefined,
  entry: Omit<TokenLedgerEntry, "id" | "ts" | "project">,
): Promise<void> {
  try {
    const slug = projectSlug(project);
    const existing = await loadTokenLedger(project);
    const full: TokenLedgerEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: new Date().toISOString(),
      project: slug,
    };
    const next = [full, ...existing].slice(0, MAX_LEDGER);
    const json = JSON.stringify(next, null, 2) + "\n";
    const cwd = telemetryCwd(project);
    if (cwd) await api.writeAbs(`${cwd}/${LEDGER_REL}`, json).catch(() => {});
    try {
      localStorage.setItem(ledgerLsKey(slug), json);
    } catch {
      /* ignore */
    }
  } catch {
    /* ignore */
  }
}

export async function clearTokenLedger(project?: Project | null): Promise<void> {
  const cwd = telemetryCwd(project);
  if (cwd) await api.writeAbs(`${cwd}/${LEDGER_REL}`, "[]\n").catch(() => {});
  try {
    localStorage.removeItem(ledgerLsKey(projectSlug(project)));
  } catch {
    /* ignore */
  }
}

export interface TokenBucketRow {
  key: string;
  label: string;
  sub?: string;
  input: number;
  output: number;
  cache: number;
  total: number;
  costUsd: number;
  durationSec: number;
  calls: number;
  okCount: number;
  exactCount: number;
}

export function engineDisplayName(engine: string): string {
  const e = engine.trim().toLowerCase();
  if (e === "agy") return "Antigravity (AGY)";
  if (e === "claude") return "Claude Code";
  if (e === "local") return "Local";
  return engine || "—";
}

export function aggregateTokensByScope(
  ledger: TokenLedgerEntry[],
  tickets: Array<{ id: string; type: string; title: string; parent: string | null }>,
): {
  byFlow: TokenBucketRow[];
  byFeature: TokenBucketRow[];
  byCycle: TokenBucketRow[];
  byPulse: TokenBucketRow[];
  byEngine: TokenBucketRow[];
  byModel: TokenBucketRow[];
  byAgent: TokenBucketRow[];
  bySession: TokenLedgerEntry[];
} {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const addTo = (map: Map<string, TokenBucketRow>, key: string, label: string, e: TokenLedgerEntry, sub?: string) => {
    const cur = map.get(key) ?? {
      key,
      label,
      sub,
      input: 0,
      output: 0,
      cache: 0,
      total: 0,
      costUsd: 0,
      durationSec: 0,
      calls: 0,
      okCount: 0,
      exactCount: 0,
    };
    cur.input += e.inputTokens;
    cur.output += e.outputTokens;
    cur.cache += e.cacheReadTokens + e.cacheCreationTokens;
    cur.total += e.totalTokens;
    cur.costUsd += e.costUsd ?? 0;
    cur.durationSec += e.durationSec ?? 0;
    cur.calls += 1;
    if (e.ok) cur.okCount += 1;
    if (e.exact) cur.exactCount += 1;
    map.set(key, cur);
  };

  const flows = new Map<string, TokenBucketRow>();
  const features = new Map<string, TokenBucketRow>();
  const cycles = new Map<string, TokenBucketRow>();
  const pulses = new Map<string, TokenBucketRow>();
  const engines = new Map<string, TokenBucketRow>();
  const models = new Map<string, TokenBucketRow>();
  const agents = new Map<string, TokenBucketRow>();

  for (const e of ledger) {
    const engKey = e.engine.toLowerCase();
    addTo(engines, engKey, engineDisplayName(engKey), e);
    const modKey = e.model?.trim() || `${engKey} (défaut)`;
    addTo(models, `${engKey}:${modKey}`, modKey, e, engineDisplayName(engKey));
    addTo(agents, `${engKey}:${e.action}`, e.action, e, engineDisplayName(engKey));

    if (!e.ticketId) continue;
    let cur = byId.get(e.ticketId);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.type === "flow") addTo(flows, cur.id, `${cur.id} — ${cur.title}`, e);
      else if (cur.type === "feature") addTo(features, cur.id, `${cur.id} — ${cur.title}`, e);
      else if (cur.type === "cycle") addTo(cycles, cur.id, `${cur.id} — ${cur.title}`, e);
      else addTo(pulses, cur.id, `${cur.id} — ${cur.title}`, e, cur.type);
      cur = cur.parent ? byId.get(cur.parent) : undefined;
    }
    if (!byId.has(e.ticketId)) {
      addTo(pulses, e.ticketId, e.ticketId, e);
    }
  }

  const sortDesc = (m: Map<string, TokenBucketRow>) => [...m.values()].sort((a, b) => b.total - a.total);
  return {
    byFlow: sortDesc(flows),
    byFeature: sortDesc(features),
    byCycle: sortDesc(cycles),
    byPulse: sortDesc(pulses),
    byEngine: sortDesc(engines),
    byModel: sortDesc(models),
    byAgent: sortDesc(agents),
    bySession: ledger.slice(0, 60),
  };
}
