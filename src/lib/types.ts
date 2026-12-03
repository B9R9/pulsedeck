export type TicketType = "feature" | "cycle" | "pulse" | "bug";
export type Status = "todo" | "running" | "testing" | "done" | "failed";
export type RunMode = "auto" | "human";
export type PermissionMode = "default" | "acceptEdits" | "plan" | "bypassPermissions";

export const LINK_TYPES = ["blocks", "depends_on", "related", "duplicate"] as const;
export type LinkType = (typeof LINK_TYPES)[number];

export const LINK_LABELS: Record<LinkType, string> = {
  blocks: "bloque",
  depends_on: "dépend de",
  related: "lié à",
  duplicate: "doublon de",
};

export const STATUS_LABELS: Record<Status, string> = {
  todo: "À faire",
  running: "En cours",
  testing: "Testing",
  done: "Terminé",
  failed: "Échec",
};

/**
 * Noms affichés des types de ticket. Pour renommer le type « bug », change UNIQUEMENT `bug` ici
 * (l'identifiant interne reste « bug » et les fichiers existants ne changent pas).
 */
export const TYPE_LABELS: Record<TicketType, string> = {
  feature: "Feature",
  cycle: "Cycle",
  pulse: "Pulse",
  bug: "Fix",
};

/** Cause d'un bug : connue → /wf-fix, inconnue → /wf-debug (lecture seule). */
export type BugCause = "known" | "unknown";

/** Ticket feuille : une session Claude Code travaille dessus (pulse ou bug). */
export const isLeaf = (t: { type: TicketType }) => t.type === "pulse" || t.type === "bug";

/** Déclencheurs dont les consignes/prompts sont configurables (globalement ou par projet). */
export type PromptTrigger =
  | "session_feature"
  | "session_cycle_plan"
  | "session_cycle_run"
  | "session_pulse"
  | "session_bug"
  | "ai_propose_cycles"
  | "ai_propose_pulses"
  | "ai_suggest_ticket"
  | "agent_architecture"
  | "agent_security"
  | "agent_limits"
  | "agent_strengths_weaknesses"
  | "agent_audit"
  | "agent_tests_impact";

export type PromptTemplates = Partial<Record<PromptTrigger, string>>;

export interface Project {
  slug: string;
  name: string;
  prefix: string;
  /** Dossier du code sur lequel Claude Code travaille (facultatif). */
  repo: string;
  mode: RunMode;
  permissionMode: PermissionMode;
  /** Workflow Claude Code utilisé pour chaque pulse (ex. « wf-pulse »), ou « none ». */
  workflow: string;
  /** Pulses lancées en parallèle par wf-cycle (défaut 2). */
  maxParallel?: number;
  /** Carnet de suivi rempli par les agents (chemin absolu ou relatif au dossier du code). Vide = détection automatique. */
  notebook: string;
  /** Fichier CSV de synchronisation des tickets (chemin absolu ou relatif au dossier du code). Vide = détection automatique. */
  ticketsCsv: string;
  /** Codes d'identifiant personnalisés par type de ticket (ex. FEAT, CYCL, PULS). */
  ticketCodes?: Partial<Record<TicketType, string>>;
  /** Surcharges de prompts par déclencheur (prioritaires sur les réglages globaux). */
  prompts?: PromptTemplates;
  body: string;
}

export interface Ticket {
  id: string;
  project: string;
  type: TicketType;
  title: string;
  status: Status;
  parent: string | null;
  order: number;
  links: Partial<Record<LinkType, string[]>>;
  /** Bug uniquement : cause connue ou non (choisit le workflow). */
  cause?: BugCause;
  /** Workflow imposé à ce ticket (ex. « wf-cycle »), prioritaire sur celui du projet. Vide = automatique. */
  workflow?: string;
  created: string;
  body: string;
  /** Chemin relatif au vault. */
  path: string;
}

export type AiEngine = "claude" | "agy";

export interface Settings {
  engine: AiEngine;
  claudePath: string;
  agyPath: string;
  terminalApp: "integrated" | "terminal" | "iterm";
  /** window = une fenêtre par lancement ; project = une fenêtre par projet, un onglet par ticket ; tabs = une seule fenêtre. */
  terminalGroup: "window" | "project" | "tabs";
  terminalFocus: boolean;
  /** Ferme l'onglet quand la session se termine. */
  terminalAutoClose: boolean;
  /** Prompts par défaut par déclencheur (surchargeables par projet). */
  prompts?: PromptTemplates;
}

export interface SessionMeta {
  sessionId: string;
  ticketId: string;
  project: string;
  title: string;
  cwd: string;
  startedAt: number;
}

export interface SessionRecord {
  meta: SessionMeta;
  lines: string[];
  running: boolean;
  exitCode: number | null;
}
