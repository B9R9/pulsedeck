export type TicketType = "flow" | "feature" | "cycle" | "pulse" | "bug";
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
  flow: "Flow",
  feature: "Feature",
  cycle: "Cycle",
  pulse: "Pulse",
  bug: "Fix",
};

/** Cause d'un bug : connue → /wf-fix, inconnue → /wf-debug (lecture seule). */
export type BugCause = "known" | "unknown";

// ---------- Méthodologie PULSE ----------

export type FrictionScore = 1 | 2 | 3 | 4 | 5;
export type PulseWeight = "LIGHT" | "STANDARD" | "HEAVY";
export type PulseExecutionMode = "AUTOPILOT" | "COPILOT";
export type CycleGateStatus = "PENDING" | "SHAPING" | "IN_FLOW" | "GATE_READY" | "APPROVED" | "PATCH_REQUIRED";
export type GateDecision = "GO" | "PATCH" | "RECALIBRATE";
export type SkillMaturity = "DRAFT" | "VERIFIED" | "DEPRECATED";
export type PulseRitualType = "PHASE_CALIBRATION" | "PULSE_SHAPING" | "PULSE_DIGEST" | "GATE_REVIEW" | "DRIFT_AUDIT";
export type PulseRitualStatus = "PENDING" | "DRAFT_GENERATED" | "VALIDATED" | "SKIPPED";

export interface PromptContract {
  contextFiles: string[];
  objective: string;
  constraints: string[];
  doneCriteria: string;
}

export interface ProjectSkill {
  id: string;
  slug: string;
  name: string;
  description: string;
  instructionsMd: string;
  allowedFilePatterns: string[];
  verificationCommand?: string;
  maturity: SkillMaturity;
  usageCount: number;
  avgRetryRate: number;
  updatedAt: string;
}

export interface PulseRitual {
  id: string;
  project: string;
  featureId: string;
  cycleId?: string;
  type: PulseRitualType;
  status: PulseRitualStatus;
  payload: Record<string, unknown>;
  decision?: GateDecision;
  validatedAt?: string;
  createdAt: string;
}

/** Ticket feuille : une session Claude Code travaille dessus (pulse ou bug). */
export const isLeaf = (t: { type: TicketType }) => t.type === "pulse" || t.type === "bug";

/** Déclencheurs dont les consignes/prompts sont configurables (globalement ou par projet). */
export type PromptTrigger =
  | "session_flow"
  | "session_feature"
  | "session_cycle_plan"
  | "session_cycle_run"
  | "session_pulse"
  | "session_bug"
  | "session_executor_role"
  | "session_mode_auto"
  | "session_mode_manual"
  | "session_debug_note"
  | "session_consigne_no_wf"
  | "session_consigne_hitl"
  | "session_consigne_summary"
  | "session_reply_followup"
  | "ai_propose_features"
  | "ai_propose_cycles"
  | "ai_propose_cycles_with_pulses"
  | "ai_propose_cycles_no_pulses"
  | "ai_propose_pulses"
  | "ai_suggest_ticket"
  | "ai_calibrate_friction"
  | "ai_meeting_chronicler"
  | "ai_pr_review"
  | "ai_pr_testing"
  | "ai_pr_security"
  | "ai_pr_summary"
  | "ai_pr_fix"
  | "ai_forgejo_audit_pr"
  | "ai_forgejo_audit_branches"
  | "ai_forgejo_audit_commit"
  | "ai_forgejo_ci_diagnostic"
  | "ai_forgejo_doc_sync"
  | "ai_forgejo_obsidian_brain"
  | "ai_codemap_analysis"
  | "ai_grounding"
  | "agent_grounding"
  | "agent_output_format"
  | "agent_architecture"
  | "agent_security"
  | "agent_limits"
  | "agent_strengths_weaknesses"
  | "agent_audit"
  | "agent_tests_impact";

export type PromptTemplates = Partial<Record<PromptTrigger, string>>;

export type PromptLimits = Partial<Record<PromptTrigger, number>>;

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
  /** Exécute wf-pulse via le runner déterministe Node (0 token sur la plomberie). */
  scriptedWorkflow?: boolean;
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
  /** URL d'instance Forgejo (ex. http://localhost:3000) si différente du réglage global. */
  forgejoUrl?: string;
  /** Token API Forgejo spécifique au projet (facultatif). */
  forgejoToken?: string;
  /** Dépôts Forgejo attribués à ce projet (ex. ["baptiste/pulsedeck"]). */
  forgejoRepos?: string[];
  /** Synchronisation automatique des commits locaux vers Forgejo (toutes les 30 s). */
  forgejoAutoSync?: boolean;
  /** Limite WIP PULSE : cycles Autopilot parallèles max (défaut 2). */
  maxParallelAutopilotCycles?: number;
  /** Limite WIP PULSE : cycles Co-pilot parallèles max (défaut 1). */
  maxParallelCopilotCycles?: number;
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
  /** URL d'instance Forgejo (ex. http://localhost:3000) si différente du réglage global. */
  forgejoUrl?: string;
  /** Token API Forgejo spécifique au projet (facultatif). */
  forgejoToken?: string;
  /** Dépôts Forgejo attribués à ce projet (ex. ["baptiste/pulsedeck"]). */
  forgejoRepos?: string[];
  /** Synchronisation automatique des commits locaux vers Forgejo (toutes les 30 s). */
  forgejoAutoSync?: boolean;
  // --- Champs PULSE (optionnels selon le type de ticket) ---
  /** Feature : indice de friction 1–5 (défaut 2). */
  frictionScore?: FrictionScore;
  /** Feature : appetite max en cycles. */
  appetiteMaxCycles?: number;
  /** Feature : horizon initial estimé en minutes. */
  initialHorizonMinutes?: number;
  /** Cycle : temps d'attention humaine estimé à la Gate en minutes (défaut 20). */
  humanReviewMinutes?: number;
  /** Cycle : budget de retries avant déclenchement du Circuit Breaker (défaut 5). */
  retryBudget?: number;
  /** Cycle : indique si le Circuit Breaker a sauté. */
  circuitBreakerTripped?: boolean;
  /** Cycle : statut de la Gate PULSE. */
  gateStatus?: CycleGateStatus;
  /** Pulse : poids d'exécution (LIGHT | STANDARD | HEAVY, défaut STANDARD). */
  weight?: PulseWeight;
  /** Pulse : mode d'exécution (AUTOPILOT | COPILOT, défaut AUTOPILOT). */
  executionMode?: PulseExecutionMode;
  /** Pulse : identifiants ou slugs des Skills attachés. */
  skillIds?: string[];
  /** Pulse : nombre de retries consommés (défaut 0). */
  retryCount?: number;
  /** Pulse : durée réelle mesurée en secondes. */
  actualDurationSeconds?: number;
  /** Pulse : contrat de prompt structuré en 4 blocs. */
  promptContract?: PromptContract;
  body: string;
  /** Chemin relatif au vault. */
  path: string;
}

export type AiEngine = "claude" | "agy" | "local";

export interface PulseCalibration {
  weights?: Partial<Record<PulseWeight, number>>;
  frictions?: Partial<Record<FrictionScore, number>>;
}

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
  /** Limite maximale de tokens (approximative) par déclencheur de prompt. */
  promptLimits?: PromptLimits;
  /** Provider du modèle local (ollama, lmstudio, vllm, llamacpp, localai, custom). */
  localAiProvider?: string;
  /** URL API compatible OpenAI pour l'agent local (Ollama / LM Studio). */
  localAiUrl?: string;
  /** Modèle utilisé par l'agent local (ex. qwen2.5-coder:7b). */
  localAiModel?: string;
  /** Démarrer llama-server automatiquement au lancement de l'app. */
  llamaAutoStart?: boolean;
  /** Chemin vers le fichier .gguf ou dépôt HuggingFace (-hf) pour llama-server. */
  llamaModelPath?: string;
  /** Port d'écoute de llama-server (défaut 8080). */
  llamaPort?: number;
  /** Arguments supplémentaires passés à llama-server (ex. -ngl 99 -c 8192). */
  llamaExtraArgs?: string;
  /** URL de l'instance Forgejo (ex. http://localhost:3000 pour Docker local). */
  forgejoUrl?: string;
  /** Token API Forgejo (généré dans Forgejo → Paramètres → Applications). */
  forgejoToken?: string;
  /** Calibration personnalisée des poids (minutes) et multiplicateurs de friction PULSE. */
  pulseCalibration?: PulseCalibration;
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

// ---------- Registre unifié des agents ----------

/** Nature d'un agent : requête IA ou script shell local. */
export type AgentKind = "ai" | "script";

/** Répertoire de travail résolu pour l'exécution d'un agent. */
export type AgentCwdMode = "project" | "repo" | "workspace";

/** Définition unifiée d'un agent configurable (IA ou script). */
export interface AgentDefinition {
  id: string;
  label: string;
  icon: string;
  description: string;
  kind: AgentKind;
  ticketTypes: TicketType[];
  promptTemplate?: string;
  scriptCommand?: string;
  args?: string[];
  cwdMode?: AgentCwdMode;
}
