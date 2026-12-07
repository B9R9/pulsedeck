import { api } from "./api";
import type { AiEngine, Project, Settings } from "./types";
import { projectCwd } from "./vault";

export type AiErrorType = "json_parse" | "cli_error" | "timeout" | "empty" | "unknown";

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

function eventsFilePath(project: Project): string | null {
  const cwd = projectCwd(project);
  return cwd ? `${cwd}/${REL_PATH}` : null;
}

export async function loadAiEvents(project: Project): Promise<AiCallEvent[]> {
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
    const raw = localStorage.getItem(lsKey(project.slug));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function recordAiEvent(project: Project, event: Omit<AiCallEvent, "id" | "ts" | "project">): Promise<void> {
  try {
    const existing = await loadAiEvents(project);
    const full: AiCallEvent = {
      ...event,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: new Date().toISOString(),
      project: project.slug,
    };
    const next = [full, ...existing].slice(0, MAX_EVENTS);
    const json = JSON.stringify(next, null, 2) + "\n";
    const file = eventsFilePath(project);
    if (file) {
      await api.writeAbs(file, json).catch(() => {});
    }
    try {
      localStorage.setItem(lsKey(project.slug), json);
    } catch {
      /* ignore */
    }
  } catch {
    /* telemetry must never break the caller */
  }
}

export async function clearAiEvents(project: Project): Promise<void> {
  const file = eventsFilePath(project);
  if (file) await api.writeAbs(file, "[]\n").catch(() => {});
  try {
    localStorage.removeItem(lsKey(project.slug));
  } catch {
    /* ignore */
  }
}

export function modelForSettings(settings: Settings): string | undefined {
  return settings.engine === "local" ? settings.localAiModel?.trim() || undefined : undefined;
}
